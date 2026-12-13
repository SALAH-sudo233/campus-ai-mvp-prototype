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
KEYFILE = Path(os.environ.get("CAMPUS_DEV_KEYFILE",
                             "/opt/codex-tasks/controller/credentials/unified-models-key"))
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


def _gateway_embed(text: str, model: str) -> np.ndarray | None:
    """调用统一网关 /v1/embeddings 取真实语义向量并 L2 归一化。失败返回 None。

    凭据只在本调用内存在，不落库/日志（A13）。网关不可用时上层回退伪嵌入。
    """
    try:
        key = KEYFILE.read_text(encoding="utf-8").strip()
    except OSError:
        return None
    if not key:
        return None
    payload = json.dumps({"model": model, "input": text}).encode("utf-8")
    req = urllib.request.Request(
        GATEWAY_URL.rstrip("/") + "/embeddings", data=payload,
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        vec = np.asarray(data["data"][0]["embedding"], dtype=np.float32)
    except Exception as exc:  # 网络/解析/配额等
        _LOG.warning("网关 embedding 调用失败，回退伪嵌入: %s", exc)
        return None
    norm = float(np.linalg.norm(vec))
    return vec / norm if norm > 0 else vec


def embed(text: str, model: str | None = None) -> np.ndarray:
    """取文本向量：优先网关真实 embedding（语义），失败/离线回退本地伪嵌入。

    返回的向量维度随后端不同（网关 1024 / 伪嵌入 256）。同一 scope 的入库与检索
    必须用同一后端，才能同维做点积；embedding_model/embedding_dim 列记录实际后端。
    """
    model = model or model_routing.EMBEDDING_MODEL
    if not EMBED_OFFLINE:
        vec = _gateway_embed(text, model)
        if vec is not None:
            return vec
    return _pseudo_embed(text)


def active_embedding_model() -> str:
    """当前实际生效的 embedding 后端名，写进 rag_chunks.embedding_model。"""
    if EMBED_OFFLINE:
        return "local-hash-dev"
    return model_routing.EMBEDDING_MODEL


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
        vec = embed(chunk_text, model)
        vec = np.ascontiguousarray(vec, dtype=np.float32)
        conn.execute(
            "INSERT INTO rag_chunks (id, doc_id, scope, chunk_index, text, embedding, "
            "embedding_dim, embedding_model, source_path, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("chk-" + uuid.uuid4().hex[:12], doc_id, scope, i, chunk_text,
             vec.tobytes(), int(vec.shape[0]), model, source_path, _now()))
    return {"doc_id": doc_id, "chunk_count": len(chunks), "reused": False}


def search(conn: sqlite3.Connection, query: str, scope: str | None = None,
           top_k: int = 5) -> list[dict[str, Any]]:
    """混合检索：余弦向量召回 + 关键词命中，合并排序。返回命中文本 + 固化来源。"""
    if scope:
        rows = conn.execute(
            "SELECT id, doc_id, chunk_index, text, embedding, source_path FROM rag_chunks "
            "WHERE scope = ? OR scope = 'global'", (scope,)).fetchall()
    else:
        rows = conn.execute(
            "SELECT id, doc_id, chunk_index, text, embedding, source_path FROM rag_chunks"
        ).fetchall()
    if not rows:
        return []

    qvec = embed(query)
    mat = np.stack([np.frombuffer(r[4], dtype=np.float32) for r in rows])
    cos = mat @ qvec if float(np.linalg.norm(qvec)) > 0 else np.zeros(len(rows), dtype=np.float32)

    qtoks = set(_tokens(query))
    titles = {r[0]: r for r in rows}
    scored = []
    for i, r in enumerate(rows):
        ctoks = set(_tokens(r[3]))
        overlap = len(qtoks & ctoks)
        kw = overlap / (len(qtoks) or 1)
        score = 0.7 * float(cos[i]) + 0.3 * kw
        scored.append((score, float(cos[i]), kw, r))
    scored.sort(key=lambda x: x[0], reverse=True)

    out = []
    for score, cos_s, kw, r in scored[:top_k]:
        if score < MIN_SCORE:
            continue
        title_row = conn.execute("SELECT title FROM rag_documents WHERE id = ?", (r[1],)).fetchone()
        out.append({
            "chunk_id": r[0],
            "doc_id": r[1],
            "title": title_row[0] if title_row else r[1],
            "chunk_index": r[2],
            "text": r[3],
            "source_path": r[5],
            "score": round(score, 4),
            "cosine": round(cos_s, 4),
            "keyword": round(kw, 4),
        })
    return out


def export_index(conn: sqlite3.Connection, scope: str | None) -> dict[str, Any]:
    """导出某 scope 的检索索引（文本 + 向量 base64 + 固化来源）到可序列化 dict。

    用于把课件检索能力下放到 DSH workspace：kernel 把索引写进 workspace 内的本地
    文件，kb-search 读本地文件检索，agent 沙箱无需访问业务库（更安全、更自洽）。
    """
    import base64
    if scope:
        rows = conn.execute(
            "SELECT id, doc_id, chunk_index, text, embedding, source_path, embedding_model "
            "FROM rag_chunks WHERE scope = ? OR scope = 'global'", (scope,)).fetchall()
    else:
        rows = conn.execute(
            "SELECT id, doc_id, chunk_index, text, embedding, source_path, embedding_model "
            "FROM rag_chunks").fetchall()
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
            "source_path": r[5], "embedding_model": r[6],
        })
    dim = len(np.frombuffer(__import__("base64").b64decode(entries[0]["embedding_b64"]), dtype=np.float32)) if entries else EMBED_DIM
    return {"scope": scope, "dim": dim, "chunk_count": len(entries), "chunks": entries}


def search_index(index: dict[str, Any], query: str, top_k: int = 5) -> list[dict[str, Any]]:
    """在导出的本地索引上做余弦+关键词混合检索（与 search 同口径，无需数据库）。"""
    import base64
    chunks = index.get("chunks") or []
    if not chunks:
        return []
    qvec = embed(query)
    mat = np.stack([np.frombuffer(base64.b64decode(c["embedding_b64"]), dtype=np.float32)
                    for c in chunks])
    cos = mat @ qvec if float(np.linalg.norm(qvec)) > 0 else np.zeros(len(chunks), dtype=np.float32)
    qtoks = set(_tokens(query))
    scored = []
    for i, c in enumerate(chunks):
        ctoks = set(_tokens(c["text"]))
        kw = len(qtoks & ctoks) / (len(qtoks) or 1)
        score = 0.7 * float(cos[i]) + 0.3 * kw
        scored.append((score, float(cos[i]), kw, c))
    scored.sort(key=lambda x: x[0], reverse=True)
    out = []
    for score, cos_s, kw, c in scored[:top_k]:
        if score < MIN_SCORE:
            continue
        out.append({"chunk_id": c["chunk_id"], "doc_id": c["doc_id"], "title": c["title"],
                    "chunk_index": c["chunk_index"], "text": c["text"],
                    "source_path": c["source_path"], "score": round(score, 4),
                    "cosine": round(cos_s, 4), "keyword": round(kw, 4)})
    return out
