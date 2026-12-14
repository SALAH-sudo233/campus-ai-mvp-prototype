"""Versioned coursework originals and permission-filtered, rebuildable RAG indexes.

Interfaces (caller owns transactions; no commit/close/executescript here):
  migrate(conn): additive extension of migrate.migrate_rag's existing tables.
  prepare(conn,p,action,data): upload parsing/embedding or search query embedding,
    OUTSIDE the write transaction. Returns an opaque server-only object.
  handle(conn,p,action,data,prepared=None) -> dict: rechecks current authorization.
    Actions: material-upload(title,filename,content_base64,shared=False,previous_id?),
    materials(include_history=False), material-share(doc_ids,shared),
    material-withdraw(doc_ids), material-download(doc_id,assignment_id?), search(query).
    All require course_id. A single doc_id is also accepted for share/withdraw.
    Upload optionally accepts request_id (replay returns same version; changed input
    conflicts). Upload/search require the matching prepare object, never JSON input.
  validate_attachments(conn,course_id,doc_ids): current shared versions at publication.
  copy_materials(conn,source_course_id,target_course_id,p) -> old/new doc_id mapping:
    copies current nonwithdrawn originals/indexes only; checks both teaching grants.

Original bytes live in rag_documents.original_content, atomically with their version
and derived index. Legacy demo rows remain untouched (course_id IS NULL). No local
index export or developer credential reader is used by these formal endpoints.
Ordinary student browsing/search sees only current shared versions. A pinned old
version is downloadable only via an authorized published assignment and remains
subject to withdrawal/sharing revocation. No filesystem path is returned.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import io
import json
import os
import re
import sqlite3
import zipfile
from dataclasses import dataclass
from pathlib import PurePath
from xml.etree import ElementTree as ET

import numpy as np

import rag_service
import teaching_retrieval
import teaching_usage
from teaching_core import require_active, Problem, require_course, require_assignment, need_text, new_id, now, is_teacher

MAX_BYTES = 12 * 1024 * 1024
MAX_TEXT = 200_000
MAX_CHUNKS = 400
_DOC_FIELDS = ("id", "title", "filename", "version", "previous_id", "shared",
               "withdrawn", "is_current", "chunk_count", "created_at")


def migrate(conn):
    """Add columns without relabeling, publishing or deleting any legacy data."""
    additions = {
        "course_id": "TEXT", "series_id": "TEXT", "version": "INTEGER DEFAULT 1",
        "previous_id": "TEXT", "is_current": "INTEGER DEFAULT 1",
        "shared": "INTEGER DEFAULT 0", "withdrawn": "INTEGER DEFAULT 0",
        "filename": "TEXT", "original_content": "BLOB", "upload_key": "TEXT", "upload_digest": "TEXT",
    }
    columns = {r[1] for r in conn.execute("PRAGMA table_info(rag_documents)")}
    for name, definition in additions.items():
        if name not in columns:
            conn.execute(f"ALTER TABLE rag_documents ADD COLUMN {name} {definition}")
    columns = {r[1] for r in conn.execute("PRAGMA table_info(rag_chunks)")}
    for name, definition in {"page_number": "INTEGER", "section": "TEXT"}.items():
        if name not in columns:
            conn.execute(f"ALTER TABLE rag_chunks ADD COLUMN {name} {definition}")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_material_course ON rag_documents(course_id, is_current)")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_material_upload ON rag_documents(course_id, upload_key) WHERE course_id IS NOT NULL")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_material_current ON rag_documents(series_id) WHERE course_id IS NOT NULL AND is_current=1")


def _teacher(conn, p, course):
    return is_teacher(conn, p, course["id"])


def _bool(data, key, default=False):
    value = data.get(key, default)
    if type(value) is not bool:
        raise Problem(400, key + " 必须为布尔值")
    return value


def _ids(data):
    ids = data.get("doc_ids", [data["doc_id"]] if "doc_id" in data else None)
    if not isinstance(ids, list) or not ids or len(ids) > 200 or any(
            not isinstance(x, str) or not x.strip() or len(x) > 200 for x in ids):
        raise Problem(400, "doc_ids 必须为 1–200 个资料 ID")
    return list(dict.fromkeys(ids))


def _doc(conn, course_id, doc_id):
    row = conn.execute("SELECT * FROM rag_documents WHERE id=? AND course_id=?",
                       (doc_id, course_id)).fetchone()
    if row is None:
        raise Problem(404, "资料不存在")
    return row


def _public(row):
    out = {key: row[key] for key in _DOC_FIELDS}
    for key in ("shared", "withdrawn", "is_current"):
        out[key] = bool(out[key])
    out["doc_id"] = row["id"]
    out["size_bytes"] = row["size_bytes"] if "size_bytes" in row.keys() else len(row["original_content"] or b"")
    return out


def _signature(p, action, data):
    # The opaque object is bound to the authenticated user AND the whole input.
    body = json.dumps(data, sort_keys=True, ensure_ascii=True, separators=(",", ":"))
    return hashlib.sha256((str(p.get("user_id")) + "\0" + str(p.get("org_id")) +
                           "\0" + action + "\0" + body).encode()).hexdigest()


@dataclass
class _Prepared:
    signature: str
    value: dict


def _xml(blob):
    if b"<!DOCTYPE" in blob or b"<!ENTITY" in blob:
        raise Problem(400, "不支持带实体定义的文档")
    return ET.fromstring(blob)


def _sections(raw, filename):
    """Yield (page/slide number, heading, extracted text), retaining anchors."""
    ext = PurePath(filename).suffix.lower()
    if ext == ".pdf":
        try:
            import pymupdf as fitz
        except ImportError:
            raise Problem(415, "当前环境缺少 PDF 解析器") from None
        with fitz.open(stream=raw, filetype="pdf") as doc:
            if doc.needs_pass or len(doc) > 500:
                raise Problem(400, "PDF 加密或页数过多")
            result, chars = [], 0
            for i, page in enumerate(doc):
                text = page.get_text()
                chars += len(text)
                if chars > MAX_TEXT:
                    raise Problem(400, "文档文本过长")
                result.append((i + 1, "", text))
            return result
    if ext in (".docx", ".pptx"):
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            infos = archive.infolist()
            if len(infos) > 2000 or sum(i.file_size for i in infos) > 48 * 1024 * 1024:
                raise Problem(400, "文档解压后过大")
            if ext == ".docx":
                root = _xml(archive.read("word/document.xml"))
                ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
                sections, text, heading = [], [], ""
                for para in root.findall(".//w:body//w:p", ns):
                    value = "".join(n.text or "" for n in para.findall(".//w:t", ns))
                    style = para.find("w:pPr/w:pStyle", ns)
                    is_heading = style is not None and re.search(r"heading|标题", next(iter(style.attrib.values()), ""), re.I)
                    if is_heading:
                        if text:
                            sections.append((None, heading, "\n".join(text)))
                        heading, text = value, []
                    text.append(value)
                if text:
                    sections.append((None, heading, "\n".join(text)))
                return sections
            # Presentation ordering follows sldId relationships, not ZIP ordering.
            root = _xml(archive.read("ppt/presentation.xml"))
            rels = _xml(archive.read("ppt/_rels/presentation.xml.rels"))
            targets = {r.get("Id"): r.get("Target") for r in rels if r.get("TargetMode") != "External"}
            result = []
            for i, slide in enumerate(root.findall(".//{*}sldId")):
                rid = slide.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
                target = targets.get(rid, "")
                path = target.lstrip("/") if target.startswith("/") else "ppt/" + target
                if ".." in path.split("/") or not path.startswith("ppt/slides/"):
                    raise Problem(400, "无效幻灯片路径")
                slide_xml = _xml(archive.read(path))
                paras = ["".join(t.text or "" for t in para.findall(".//{*}t"))
                         for para in slide_xml.findall(".//{*}p")]
                result.append((i + 1, paras[0] if paras else "", "\n".join(paras)))
            return result
    if ext not in (".txt", ".md", ".csv", ".py", ".c", ".cpp", ".json", ".rst", ".log"):
        raise Problem(415, "仅支持 PDF、PPTX、DOCX 和 UTF-8 文本")
    text = raw.decode("utf-8-sig")
    if "\0" in text:
        raise Problem(400, "文件不是文本")
    result, heading, buf = [], "", []
    for line in text.splitlines():
        if re.match(r"^#{1,6}\s", line):
            if buf:
                result.append((None, heading, "\n".join(buf)))
            heading, buf = line.lstrip("# "), []
        buf.append(line)
    if buf:
        result.append((None, heading, "\n".join(buf)))
    return result


def prepare(conn, p, action, data):
    """No writes. Must be called before acquiring the caller's write lock."""
    if action not in ("material-upload", "search"):
        return None
    course_id = need_text(data, "course_id")
    require_course(conn, p, course_id, role="teacher" if action == "material-upload" else "any",
                   write=action == "material-upload")
    if action == "search":
        query = need_text(data, "query", limit=2000)
        qa = _bool(data, "qa")
        top_k = data.get("top_k", 3 if qa else 5)
        if type(top_k) is not int or not 1 <= top_k <= 20:
            raise Problem(400, "top_k 必须为 1–20 的整数")
        if qa and data.get("assignment_id") is not None:
            raise Problem(400, "作业与课程答疑不能混用")
        if qa:
            _authorize_qa(conn, p, course_id)
        rows = _search_rows(conn, p, course_id, data.get("assignment_id"), shared_only=qa)
        vec, model = rag_service.embedding_result(query, formal=True) if rows else (None, "keyword-only")
        value = dict(vector=vec, model=model, top_k=min(top_k, 3) if qa else top_k, qa=qa)
        if qa and rows and value["top_k"] > 1:
            _supplement(conn, p, course_id, query, value)
        return _Prepared(_signature(p, action, data), value)
    title = need_text(data, "title")
    filename = need_text(data, "filename")
    if filename != PurePath(filename).name or "\\" in filename or any(ord(c) < 32 for c in filename):
        raise Problem(400, "文件名无效")
    shared = _bool(data, "shared")
    previous = data.get("previous_id")
    if previous is not None and (not isinstance(previous, str) or not previous.strip()):
        raise Problem(400, "previous_id 无效")
    if previous:
        _doc(conn, course_id, previous)
    encoded = data.get("content_base64")
    if not isinstance(encoded, str) or len(encoded) > ((MAX_BYTES + 2) // 3) * 4:
        raise Problem(400, "原件缺失或超过 12 MB")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise Problem(400, "content_base64 无效") from None
    if not raw or len(raw) > MAX_BYTES:
        raise Problem(400, "原件为空或超过 12 MB")
    try:
        sections = _sections(raw, filename)
    except Problem:
        raise
    except Exception:
        raise Problem(400, "无法解析该文档") from None
    if sum(len(x[2]) for x in sections) > MAX_TEXT:
        raise Problem(400, "文档文本过长")
    pieces = [(page, heading, chunk) for page, heading, text in sections if text.strip()
              for chunk in rag_service._chunk(text)]
    if not pieces or len(pieces) > MAX_CHUNKS:
        raise Problem(400, "文档无可检索文本或切块过多")
    chunks = []
    failed = False
    for page, heading, text in pieces:
        vec, model = (None, "keyword-only") if failed else rag_service.embedding_result(text, formal=True)
        failed = failed or vec is None
        chunks.append((page, heading, text, vec, model))
    sha = hashlib.sha256(raw).hexdigest()
    upload_key = hashlib.sha256(json.dumps([title, filename, sha, shared, previous], ensure_ascii=True).encode()).hexdigest()
    digest = upload_key
    if "request_id" in data:
        request_id = need_text(data, "request_id")
        upload_key = "request:" + hashlib.sha256((p["user_id"] + "\0" + request_id).encode()).hexdigest()
    return _Prepared(_signature(p, action, data), dict(title=title, filename=filename,
        raw=raw, sha=sha, shared=shared, previous=previous, chunks=chunks,
        upload_key=upload_key, upload_digest=digest))


def _authorize_qa(conn, p, course_id):
    require_active(conn, p)
    require_course(conn, p, course_id, role="student", write=True)
    teaching_usage.check_budget(conn, p, course_id, "qa")


def _snapshot(rows):
    # Original and chunk IDs are immutable within an uploaded version.
    return frozenset((r["doc_id"], r["version"], r["chunk_id"]) for r in rows)


def _supplement(conn, p, course_id, query, value):
    # Outside the transaction. Authorization may change while embedding or
    # scoring; never reuse a decision made over a different visible corpus.
    def current():
        _authorize_qa(conn, p, course_id)
        return _search_rows(conn, p, course_id, shared_only=True)

    rows = [dict(r) for r in current()]
    hits = rag_service.rank_chunks(rows, query, value["vector"], value["model"], value["top_k"])
    reason = teaching_retrieval.reason(query, hits, rows)
    value["reason"] = reason
    if reason not in ("compound", "explicit") or not os.environ.get("CAMPUS_JEV_API_KEY"):
        return
    import teaching_sag
    scope = _snapshot(rows)
    selected = teaching_sag.search(query, rows, lambda: _snapshot(current()) == scope)
    value.update(scope=scope, selected=selected)


def _search_rows(conn, p, course_id, assignment_id=None, *, shared_only=False):
    course = require_course(conn, p, course_id)
    teacher = _teacher(conn, p, course)
    # Published attachment snapshots are supplied separately by preflight.
    # Exclude newer editions of the same series from tutoring context.
    condition, extra = "", []
    if assignment_id is not None:
        task = require_assignment(conn, p, assignment_id, "student")
        if task["course_id"] != course_id:
            raise Problem(404, "班级与作业不匹配")
        extra = json.loads(task["attachments"])
        if extra:
            condition = (" AND d.series_id NOT IN (SELECT series_id FROM rag_documents WHERE id IN ("
                         + ",".join("?" for _ in extra) + "))")
    return conn.execute(
        "SELECT c.id AS chunk_id,c.doc_id,c.chunk_index,c.text,c.embedding,c.embedding_dim,"
        "c.embedding_model,c.page_number,c.section,d.title,d.filename,d.version,d.shared "
        "FROM rag_chunks c JOIN rag_documents d ON d.id=c.doc_id "
        "WHERE d.course_id=? AND d.is_current=1 AND d.withdrawn=0 AND (?=1 OR d.shared=1)" + condition,
        (course_id, int(teacher and not shared_only), *extra)).fetchall()


def pinned_context(conn, assignment):
    """Return authorized excerpts of the published versions for local tutoring.

    Assignment and class access have already been checked in this transaction.
    Revoking a series also revokes access from old tasks. Do not substitute v2
    for pinned v1 or return private text, even if a previous download exists.
    """
    ids = json.loads(assignment["attachments"])
    result = []
    per_document = 24000 // max(1, len(ids))
    for doc_id in ids:
        doc = conn.execute("""SELECT id,title,filename,version,shared,withdrawn FROM rag_documents
            WHERE id=? AND course_id=?""", (doc_id,assignment["course_id"])).fetchone()
        if not doc or doc["withdrawn"] or not doc["shared"]:
            result.append({"doc_id":doc_id, "unavailable":True})
            continue
        remaining = per_document
        chunks = []
        for row in conn.execute("""SELECT text,page_number,section FROM rag_chunks
                WHERE doc_id=? ORDER BY chunk_index""", (doc_id,)):
            if remaining <= 0:
                break
            text = row["text"][:remaining]
            chunks.append({"text":text, "page":row["page_number"], "section":row["section"]})
            remaining -= len(text)
        result.append({"doc_id":doc_id,"filename":doc["filename"],"version":doc["version"],
                       "chunks":chunks,"truncated":remaining <= 0})
    return result


def validate_attachments(conn, course_id, doc_ids):
    if not isinstance(doc_ids, list) or len(doc_ids) > 200 or any(not isinstance(x, str) for x in doc_ids):
        raise Problem(400, "attachments 必须是资料 ID 列表")
    for doc_id in doc_ids:
        row = _doc(conn, course_id, doc_id)
        if not row["shared"] or row["withdrawn"] or not row["is_current"] or row["original_content"] is None:
            raise Problem(409, "附件必须为本班当前共享的资料版本")
    return list(dict.fromkeys(doc_ids))


def handle(conn, p, action, data, prepared=None):
    course_id = need_text(data, "course_id")
    writing = action in ("material-upload", "material-share", "material-withdraw")
    course = require_course(conn, p, course_id, role="teacher" if writing else "any", write=writing)
    teacher = _teacher(conn, p, course)
    if action in ("material-upload", "search"):
        if not isinstance(prepared, _Prepared) or prepared.signature != _signature(p, action, data):
            raise Problem(400, "该操作须由服务端先调用 prepare")
        value = prepared.value
    if action == "material-upload":
        existing = conn.execute("SELECT * FROM rag_documents WHERE course_id=? AND upload_key=?",
                                (course_id, value["upload_key"])).fetchone()
        if existing:
            if existing["upload_digest"] != value["upload_digest"]:
                raise Problem(409, "同一请求编号不能用于不同上传内容")
            return {"material": _public(existing), "doc_id": existing["id"], "reused": True}
        previous = _doc(conn, course_id, value["previous"]) if value["previous"] else None
        if previous is not None and (not previous["is_current"] or previous["withdrawn"]):
            raise Problem(409, "资料版本已更新或撤回，请刷新后重试")
        doc_id = new_id("doc")
        if previous is not None:
            conn.execute("UPDATE rag_documents SET is_current=0 WHERE id=?", (previous["id"],))
        conn.execute(
            "INSERT INTO rag_documents(id,scope,title,source_path,content_sha256,chunk_count,uploaded_by,created_at,"
            "course_id,series_id,version,previous_id,is_current,shared,withdrawn,filename,original_content,upload_key,upload_digest) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,0,?,?,?,?)",
            (doc_id, "teaching:" + course_id, value["title"], value["filename"], value["sha"],
             len(value["chunks"]), p["user_id"], now(), course_id,
             previous["series_id"] if previous is not None else doc_id,
             previous["version"] + 1 if previous is not None else 1,
             previous["id"] if previous is not None else None, int(value["shared"]),
             value["filename"], value["raw"], value["upload_key"], value["upload_digest"]))
        for i, (page, section, text, vec, model) in enumerate(value["chunks"]):
            blob = np.ascontiguousarray(vec, dtype=np.float32).tobytes() if vec is not None else b""
            conn.execute(
                "INSERT INTO rag_chunks(id,doc_id,scope,chunk_index,text,embedding,embedding_dim,embedding_model,"
                "source_path,created_at,page_number,section) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (new_id("chk"), doc_id, "teaching:" + course_id, i, text, blob,
                 len(blob) // 4, model, value["filename"], now(), page, section))
        return {"material": _public(_doc(conn, course_id, doc_id)), "doc_id": doc_id, "reused": False}
    if action == "materials":
        history = _bool(data, "include_history") and teacher
        rows = conn.execute("SELECT " + ",".join(_DOC_FIELDS) + ",length(original_content) AS size_bytes FROM rag_documents WHERE course_id=? AND (?=1 OR is_current=1) "
                            "AND (?=1 OR (shared=1 AND withdrawn=0)) ORDER BY created_at,id",
                            (course_id, int(history), int(teacher))).fetchall()
        return {"materials": [_public(r) for r in rows]}
    if action in ("material-share", "material-withdraw"):
        ids = _ids(data)
        rows = [_doc(conn, course_id, doc_id) for doc_id in ids]
        shared = _bool(data, "shared") if action == "material-share" else False
        if action == "material-share" and any(r["withdrawn"] for r in rows):
            raise Problem(409, "已撤回资料不能重新共享")
        for row in rows:
            # Revocation covers the whole revision chain: old pinned attachments
            # must not retain a back door to now-teacher-only information.
            if action == "material-withdraw":
                conn.execute("UPDATE rag_documents SET withdrawn=1,shared=0 WHERE course_id=? AND series_id=?",
                             (course_id, row["series_id"]))
            elif not shared:
                conn.execute("UPDATE rag_documents SET shared=0 WHERE course_id=? AND series_id=?",
                             (course_id, row["series_id"]))
            else:
                conn.execute("UPDATE rag_documents SET shared=1 WHERE id=?", (row["id"],))
        return {"materials": [_public(_doc(conn, course_id, x)) for x in ids]}
    if action == "material-download":
        row = _doc(conn, course_id, need_text(data, "doc_id"))
        assignment_id = data.get("assignment_id")
        pinned = False
        if assignment_id is not None:
            assignment = require_assignment(conn, p, need_text(data, "assignment_id"))
            if assignment["course_id"] != course_id or assignment["state"] != "published":
                raise Problem(404, "作业附件不存在")
            pinned = row["id"] in json.loads(assignment["attachments"] or "[]")
            if not pinned:
                raise Problem(404, "作业附件不存在")
        if not teacher and (row["withdrawn"] or not row["shared"] or (not row["is_current"] and not pinned)):
            raise Problem(404, "资料不可用")
        if row["original_content"] is None:
            raise Problem(404, "原件不可用")
        if _bool(data, "text_only"):
            if not pinned:
                raise Problem(400, "文本片段需要指定作业附件")
            parts = conn.execute("""SELECT text,page_number AS page,section FROM rag_chunks
                WHERE doc_id=? ORDER BY chunk_index""", (row["id"],))
            return {"doc_id":row["id"], "version":row["version"], "chunks":list(map(dict, parts))}
        return {"material": _public(row), "filename": row["filename"],
                "content_base64": base64.b64encode(row["original_content"]).decode("ascii")}
    if action == "search":
        query = need_text(data, "query", limit=2000)
        qa = value["qa"]
        if qa:
            _authorize_qa(conn, p, course_id)
        rows = [dict(r) for r in _search_rows(conn, p, course_id, data.get("assignment_id"), shared_only=qa)]
        hits = rag_service.rank_chunks(rows, query, value["vector"], value["model"], value["top_k"])
        extra = {}
        if qa:
            selected = value.get("selected") if value.get("scope") == _snapshot(rows) else None
            original = hits
            hits = teaching_retrieval.merge(hits, rows, selected, value["top_k"])
            extra = {"qa_evidence": True, "supplemented": hits != original,
                     "route": value.get("reason", "rag")}
        for hit in hits:
            hit["shared"] = bool(hit["shared"])
            hit["location"] = ("第 " + str(hit["page_number"]) + " 页" if hit["page_number"] else hit["section"] or hit["filename"])
        return {**extra, "hits": hits, "mode": "hybrid" if value["vector"] is not None and any(
            r["embedding_model"] == value["model"] and r["embedding_dim"] == len(value["vector"])
            for r in rows) else "keyword-only"}
    raise Problem(404, "未知资料操作")


def copy_materials(conn, source_course_id, target_course_id, p):
    require_course(conn, p, source_course_id, role="teacher")
    require_course(conn, p, target_course_id, role="teacher", write=True)
    if source_course_id == target_course_id:
        raise Problem(400, "不能复制到原班")
    mapping = {}
    rows = conn.execute("SELECT * FROM rag_documents WHERE course_id=? AND is_current=1 AND withdrawn=0",
                        (source_course_id,)).fetchall()
    for row in rows:
        # A retry in the same target course returns the existing independent copy.
        copy_key = "copy:" + row["id"]
        old = conn.execute("SELECT id FROM rag_documents WHERE course_id=? AND upload_key=?",
                           (target_course_id, copy_key)).fetchone()
        if old:
            mapping[row["id"]] = old[0]
            continue
        doc_id = new_id("doc")
        conn.execute(
            "INSERT INTO rag_documents(id,scope,title,source_path,content_sha256,chunk_count,uploaded_by,created_at,"
            "course_id,series_id,version,is_current,shared,withdrawn,filename,original_content,upload_key) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,1,1,?,0,?,?,?)",
            (doc_id, "teaching:" + target_course_id, row["title"], row["filename"], row["content_sha256"],
             row["chunk_count"], p["user_id"], now(), target_course_id, doc_id, row["shared"],
             row["filename"], row["original_content"], copy_key))
        for c in conn.execute("SELECT * FROM rag_chunks WHERE doc_id=? ORDER BY chunk_index", (row["id"],)).fetchall():
            conn.execute(
                "INSERT INTO rag_chunks(id,doc_id,scope,chunk_index,text,embedding,embedding_dim,embedding_model,"
                "source_path,created_at,page_number,section) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (new_id("chk"), doc_id, "teaching:" + target_course_id, c["chunk_index"], c["text"],
                 c["embedding"], c["embedding_dim"], c["embedding_model"], row["filename"], now(),
                 c["page_number"], c["section"]))
        mapping[row["id"]] = doc_id
    return mapping
