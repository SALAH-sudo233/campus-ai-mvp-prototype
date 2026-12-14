"""RAG 知识库服务：课件切块 + 嵌入 + 余弦/关键词混合检索。

设计口径（用户拍板）：
- 检索是 DSH workspace 内按需工具，不是前置强制环。
- 向量用归一化 float32 存 BLOB，余弦相似度=归一化点积（numpy 矩阵乘）。
- 混合检索：语义向量召回 + 关键词命中兜底，合并排序。
- 固化来源索引：命中返回 doc 标题 + source_path + chunk_index，作出处锚点。
- 嵌入模型：原型用本地确定性伪嵌入（哈希），模型名配置化；网关 embedding 就绪即切。
- grounding 只做提示词约束，不做回答强校验（用户拍板）。
生产迁移：embedding BLOB → pgvector vector(dim)，_search 的 numpy 点积 → PG <=> 算子。
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import sqlite3
import time
import urllib.request
import uuid
from pathlib import Path
from typing import Any

import numpy as np

import model_routing

PSEUDO_DIM = 256          # 本地伪嵌入维度（离线兜底）
GATEWAY_DIM = 1024        # qwen3.7-text-embedding* 维度
EMBED_DIM = PSEUDO_DIM    # 兼容旧引用；真实维度以每 chunk 的 embedding_dim 列为准
MIN_SCORE = 0.29          # 低于此混合分视为未命中，支撑超纲拒答（按真实 1024d embedding 标定：命中最低 0.35 / 超纲最高 0.23）
GATEWAY_URL = os.environ.get("CAMPUS_GATEWAY_URL", "https://models.aihuanxi.ai/v1")
KEYFILE = Path(os.environ.get("CAMPUS_DEV_KEYFILE") or os.devnull)
# 关掉网关嵌入、强制本地伪嵌入（离线/测试）：CAMPUS_EMBED_OFFLINE=1
EMBED_OFFLINE = os.environ.get("CAMPUS_EMBED_OFFLINE") == "1"
_LOG = logging.getLogger("campus.rag")
CHUNK_CHARS = 900
CHUNK_OVERLAP = 150
_TOKEN_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]+|[\u4e00-\u9fff]+")


def _now() -> int:
    return int(time.time())


def _tokens(text: str) -> list[str]:
    out: list[str] = []
    for m in _TOKEN_RE.findall(text.lower()):
        if re.fullmatch(r"[\u4e00-\u9fff]+", m):
            # 中文按 2-gram 切，提升关键词召回
            out.extend(m[i:i + 2] for i in range(max(1, len(m) - 1)))
        else:
            out.append(m)
    return out


def _pseudo_embed(text: str) -> np.ndarray:
    """确定性伪嵌入：token 哈希散列到固定维度 + L2 归一化。离线/兜底用。"""
    vec = np.zeros(PSEUDO_DIM, dtype=np.float32)
    toks = _tokens(text)
    if not toks:
        return vec
    for tok in toks:
        h = hashlib.sha1(tok.encode("utf-8")).digest()
        idx = int.from_bytes(h[:4], "little") % PSEUDO_DIM
        sign = 1.0 if h[4] & 1 else -1.0
        vec[idx] += sign
    norm = float(np.linalg.norm(vec))
    return vec / norm if norm > 0 else vec


class _NoEmbeddingRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _request_embedding(text: str, model: str, key: str, base_url: str) -> np.ndarray | None:
    payload = json.dumps({"model": model, "input": text}).encode("utf-8")
    req = urllib.request.Request(
        base_url.rstrip("/") + "/embeddings", data=payload,
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    try:
        with urllib.request.build_opener(_NoEmbeddingRedirect()).open(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        vec = np.asarray(data["data"][0]["embedding"], dtype=np.float32)
        if vec.ndim != 1 or not vec.size or not np.isfinite(vec).all():
            return None
        norm = float(np.linalg.norm(vec))
        return vec / norm if norm > 0 and np.isfinite(norm) else None
    except Exception:
        # Do not log upstream errors: they can contain request headers or content.
        _LOG.warning("embedding unavailable; using keyword retrieval")
        return None


def _gateway_embed(text: str, model: str) -> np.ndarray | None:
    """Legacy demo gateway; formal coursework never calls this credential reader."""
    try:
        key = KEYFILE.read_text(encoding="utf-8").strip()
    except OSError:
        return None
    return _request_embedding(text, model, key, GATEWAY_URL) if key else None


def embedding_result(text: str, model: str | None = None, *,
                     formal: bool = False) -> tuple[np.ndarray | None, str]:
    """Return actual backend label. Formal failure means keyword-only, never hash.

    Formal credentials and URL must be explicitly injected by the service; no
    developer key file, credential discovery or gateway call without both.
    """
    model = model or model_routing.EMBEDDING_MODEL
    if formal:
        key = os.environ.get("CAMPUS_EMBEDDING_API_KEY", "")
        base_url = os.environ.get("CAMPUS_GATEWAY_URL", "")
        vec = (_request_embedding(text, model, key, base_url)
               if key and base_url and not EMBED_OFFLINE else None)
        return (vec, model) if vec is not None else (None, "keyword-only")
    if not EMBED_OFFLINE:
        vec = _gateway_embed(text, model)
        if vec is not None:
            return vec, model
    return _pseudo_embed(text), "local-hash-dev"


def embed(text: str, model: str | None = None) -> np.ndarray:
    """Legacy demo embedding, retaining deterministic offline behavior."""
    return embedding_result(text, model)[0]


def active_embedding_model() -> str:
    """Configured demo backend; actual stored labels come from embedding_result."""
    return "local-hash-dev" if EMBED_OFFLINE else model_routing.EMBEDDING_MODEL


def _chunk(text: str) -> list[str]:
    text = text.replace("\r\n", "\n")
    paras = re.split(r"\n\s*\n", text)
    chunks: list[str] = []
    buf = ""
    for para in paras:
        para = para.strip()
        if not para:
            continue
        if len(buf) + len(para) + 1 <= CHUNK_CHARS:
            buf = (buf + "\n" + para) if buf else para
        else:
            if buf:
                chunks.append(buf)
            if len(para) <= CHUNK_CHARS:
                buf = para
            else:
                for i in range(0, len(para), CHUNK_CHARS - CHUNK_OVERLAP):
                    chunks.append(para[i:i + CHUNK_CHARS])
                buf = ""
    if buf:
        chunks.append(buf)
    return chunks or [text[:CHUNK_CHARS]]


def ingest(conn: sqlite3.Connection, scope: str, title: str, source_path: str,
           content: str, uploaded_by: str) -> dict[str, Any]:
    """课件入库：切块 → 嵌入 → 落 rag_documents / rag_chunks。幂等按 content_sha256。"""
    model = active_embedding_model()
    sha = hashlib.sha256(content.encode("utf-8")).hexdigest()
    existing = conn.execute(
        "SELECT id, chunk_count FROM rag_documents WHERE scope = ? AND content_sha256 = ?",
        (scope, sha)).fetchone()
    if existing:
        return {"doc_id": existing[0], "chunk_count": existing[1], "reused": True}

    doc_id = "doc-" + uuid.uuid4().hex[:12]
    chunks = _chunk(content)
    conn.execute(
        "INSERT INTO rag_documents (id, scope, title, source_path, content_sha256, "
        "chunk_count, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (doc_id, scope, title, source_path, sha, len(chunks), uploaded_by, _now()))
    for i, chunk_text in enumerate(chunks):
        vec, actual_model = embedding_result(chunk_text, model)
        vec = np.ascontiguousarray(vec, dtype=np.float32)
        conn.execute(
            "INSERT INTO rag_chunks (id, doc_id, scope, chunk_index, text, embedding, "
            "embedding_dim, embedding_model, source_path, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("chk-" + uuid.uuid4().hex[:12], doc_id, scope, i, chunk_text,
             vec.tobytes(), int(vec.shape[0]), actual_model, source_path, _now()))
    return {"doc_id": doc_id, "chunk_count": len(chunks), "reused": False}


def rank_chunks(chunks: list[dict[str, Any]], query: str,
                vector: np.ndarray | None, model: str, top_k: int = 5) -> list[dict[str, Any]]:
    """Rank an already-authorized set; incompatible or failed vectors use keywords.

    Never stack heterogeneous vectors or compare different backend spaces. An old
    256d vector falsely labeled as the 1024d gateway cannot influence semantics.
    """
    qtoks = set(_tokens(query))
    scored = []
    for c in chunks:
        kw = len(qtoks & set(_tokens(c["text"]))) / (len(qtoks) or 1)
        cosine = 0.0
        compatible = False
        try:
            stored = np.frombuffer(c.get("embedding", b""), dtype=np.float32)
            compatible = (vector is not None and c.get("embedding_model") == model
                          and stored.size == vector.size and stored.size > 0
                          and c.get("embedding_dim", stored.size) == stored.size
                          and np.isfinite(stored).all() and np.isfinite(vector).all())
            if compatible:
                cosine = float(np.dot(stored, vector))
        except (TypeError, ValueError):
            compatible = False
        # Keep the established hybrid threshold; keyword-only uses full weight.
        score = 0.7 * cosine + 0.3 * kw if compatible else kw
        scored.append((score, cosine, kw, c))
    scored.sort(key=lambda item: (-item[0], item[3]["chunk_id"]))
    out = []
    for score, cosine, kw, c in scored[:max(0, min(top_k, 50))]:
        if score < MIN_SCORE:
            continue
        item = {k: v for k, v in c.items()
                if k not in ("embedding", "embedding_dim", "embedding_model")}
        item.update(score=round(score, 4), cosine=round(cosine, 4), keyword=round(kw, 4))
        out.append(item)
    return out


def _has_formal_materials(conn):
    return any(r[1] == "course_id" for r in conn.execute("PRAGMA table_info(rag_documents)"))


def search(conn: sqlite3.Connection, query: str, scope: str | None = None,
           top_k: int = 5) -> list[dict[str, Any]]:
    """Legacy demo search. Formal entry filters course and visibility separately."""
    sql = ("SELECT c.id, c.doc_id, c.chunk_index, c.text, c.embedding, c.source_path, "
           "c.embedding_dim, c.embedding_model, d.title FROM rag_chunks c "
           "JOIN rag_documents d ON d.id = c.doc_id")
    legacy = " AND d.course_id IS NULL" if _has_formal_materials(conn) else ""
    sql += " WHERE (c.scope = ? OR c.scope = 'global')" if scope else " WHERE 1=1"
    rows = conn.execute(sql + legacy, (scope,) if scope else ()).fetchall()
    if not rows:
        return []
    chunks = [dict(zip(("chunk_id", "doc_id", "chunk_index", "text", "embedding",
                        "source_path", "embedding_dim", "embedding_model", "title"), r)) for r in rows]
    vector, model = embedding_result(query)
    return rank_chunks(chunks, query, vector, model, top_k)


def export_index(conn: sqlite3.Connection, scope: str | None) -> dict[str, Any]:
    """导出某 scope 的检索索引（文本 + 向量 base64 + 固化来源）到可序列化 dict。

    用于把课件检索能力下放到 DSH workspace：kernel 把索引写进 workspace 内的本地
    文件，kb-search 读本地文件检索，agent 沙箱无需访问业务库（更安全、更自洽）。
    """
    import base64
    sql = ("SELECT c.id,c.doc_id,c.chunk_index,c.text,c.embedding,c.source_path,c.embedding_model,c.embedding_dim "
           "FROM rag_chunks c JOIN rag_documents d ON d.id=c.doc_id WHERE 1=1")
    if scope:
        sql += " AND (c.scope=? OR c.scope='global')"
    if _has_formal_materials(conn):
        sql += " AND d.course_id IS NULL"
    rows = conn.execute(sql, (scope,) if scope else ()).fetchall()
    titles = {}
    entries = []
    for r in rows:
        if r[1] not in titles:
            tr = conn.execute("SELECT title FROM rag_documents WHERE id = ?", (r[1],)).fetchone()
            titles[r[1]] = tr[0] if tr else r[1]
        entries.append({
            "chunk_id": r[0], "doc_id": r[1], "title": titles[r[1]],
            "chunk_index": r[2], "text": r[3],
            "embedding_b64": base64.b64encode(r[4]).decode("ascii"),
            "source_path": r[5], "embedding_model": r[6], "embedding_dim": r[7],
        })
    dimensions = {entry["embedding_dim"] for entry in entries}
    dim = next(iter(dimensions)) if len(dimensions) == 1 else (0 if dimensions else EMBED_DIM)
    return {"scope": scope, "dim": dim, "chunk_count": len(entries), "chunks": entries}


def search_index(index: dict[str, Any], query: str, top_k: int = 5) -> list[dict[str, Any]]:
    """Legacy local index search with the same mixed-dimension safeguards."""
    import base64
    chunks = []
    for c in index.get("chunks") or []:
        item = dict(c)
        try:
            item["embedding"] = base64.b64decode(item.pop("embedding_b64"), validate=True)
        except (ValueError, TypeError):
            item.pop("embedding_b64", None)
            item["embedding"] = b""
        chunks.append(item)
    if not chunks:
        return []
    vector, model = embedding_result(query)
    return rank_chunks(chunks, query, vector, model, top_k)
