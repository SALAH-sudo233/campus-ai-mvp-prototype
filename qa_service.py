"""问答 Agent 服务：复用共享 DSH 内核 + 课件检索工具，与作业会话严格隔离。

跨入口共享：校内（作业工作台）与校外（AI Lab 门户）侧边栏都打 /api/qa/ask，
同一内核、同一检索工具，按 scope 过滤知识库（course:<id> 或 global）。

隔离边界（vs 作业会话）：
- 独立 DSH session（qa_sessions.dsh_session_id），不与作业 session 互通
- 独立 workspace（qa-sessions/<id>/workspace），物理隔离，不读写作业产物
- 独立落库（qa_sessions 表），不进作业包
- 共享面仅课件检索工具（只读课件知识库）

grounding：只做提示词约束（只用知识库/超纲拒答/注明出处），不做回答强校验（用户拍板）。
"""
from __future__ import annotations

import logging
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import dsh_kernel
import rag_service

ROOT = Path(__file__).resolve().parent
DB_PATH = os.environ.get("DEMO_DB", "demo-backend.sqlite")
DATA_DIR = Path(os.path.dirname(os.path.abspath(DB_PATH)))
QA_DIR = DATA_DIR / "qa-sessions"
KEYFILE = Path(os.environ.get("CAMPUS_DEV_KEYFILE",
                             "/opt/codex-tasks/controller/credentials/unified-models-key"))
ALLOW_SHARED_KEY = os.environ.get("CAMPUS_ALLOW_SHARED_KEY") == "1"
_LOG = logging.getLogger("campus.qa")

# 按会话加锁：同一问答会话的续问串行（续跑依赖 dsh_session_id 的读-改-写）；
# 不同会话并行。新建会话先按 owner_ref 串行以免并发建多会话。
_QA_LOCKS: dict[str, threading.Lock] = {}
_QA_LOCKS_GUARD = threading.Lock()


def _qa_lock(key: str) -> threading.Lock:
    with _QA_LOCKS_GUARD:
        lock = _QA_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _QA_LOCKS[key] = lock
        return lock

_ANSWER_SYSTEM = (
    "你是课程答疑助手。严格遵守：\n"
    "1. 只能依据课件知识库作答，严禁用自己的知识补充或编造。\n"
    "2. 工作区有命令行工具 ./kb-search \"查询词\"，返回课件相关片段（JSON，含 text 与 source_path）。\n"
    "   回答前必须先用 ./kb-search 检索。\n"
    "3. 回答模式：完整解答，并在结尾注明每条依据的出处 source_path。\n"
    "4. 若检索无命中，回答\"该问题超出课件范围\"，不要强行作答。\n"
)
_GUIDE_SYSTEM = (
    "你是课程引导助手。严格遵守：\n"
    "1. 只能依据课件知识库，严禁直接给出完整答案或可提交的代码。\n"
    "2. 工作区有命令行工具 ./kb-search \"查询词\"，返回课件相关片段（JSON，含 text 与 source_path）。\n"
    "   引导前必须先用 ./kb-search 检索。\n"
    "3. 引导模式：给思路、分解步骤、反问启发，帮学生自己想出答案，不替他写结论。\n"
    "4. 结尾注明参考出处 source_path。若检索无命中，回答\"该问题超出课件范围\"。\n"
)


class QaError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def _db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=15, isolation_level=None)
    conn.row_factory = sqlite3.Row
    return conn


def _now() -> int:
    return int(time.time())


def _member_key(owner_ref: str | None) -> str:
    """同 assignment_service：生产 fail-closed，relay 不可用默认报错，
    仅 CAMPUS_ALLOW_SHARED_KEY=1 的开发态回退共享 KEYFILE 并记日志。"""
    import relay
    if owner_ref:
        try:
            return relay.reveal_active_key(
                os.environ.get("DEMO_RELAY_DB",
                               str(DATA_DIR / "demo-relay.sqlite")), owner_ref)["key"]
        except (relay.RelayUnavailable, sqlite3.Error) as exc:
            if not ALLOW_SHARED_KEY:
                raise QaError("网关密钥不可用，问答暂停（relay: %s）" % exc, 503)
            _LOG.warning("relay 取钥失败，按开发态回退共享 KEYFILE owner=%s: %s", owner_ref, exc)
    elif not ALLOW_SHARED_KEY:
        raise QaError("缺少学生标识，无法取网关密钥", 500)
    key = KEYFILE.read_text(encoding="utf-8").strip()
    if not key:
        raise QaError("成员密钥源为空，无法问答", 500)
    return key


def _qa_dir(qa_id: str) -> Path:
    return QA_DIR / qa_id


def ask(owner_ref: str, message: str, scope: str = "global",
        mode: str = "answer", entry: str = "campus",
        qa_id: str | None = None) -> dict[str, Any]:
    """问答一轮。qa_id 为空则新建会话；带 qa_id 则在同一隔离会话内续问。"""
    if mode not in ("answer", "guide"):
        raise QaError("mode 必须是 answer 或 guide", 400)
    if entry not in ("campus", "ailab"):
        raise QaError("entry 必须是 campus 或 ailab", 400)

    conn = _db()
    try:
        if qa_id:
            row = conn.execute("SELECT * FROM qa_sessions WHERE id = ?", (qa_id,)).fetchone()
            if row is None:
                raise QaError("问答会话不存在", 404)
            if row["owner_ref"] != owner_ref:
                raise QaError("无权访问此问答会话", 403)
            scope = row["scope"]
            mode = row["mode"]
            entry = row["entry"]
            dsh_session = row["dsh_session_id"]
            turn = row["turn_count"]
        else:
            qa_id = "qa-" + uuid.uuid4().hex[:12]
            dsh_session = None
            turn = 0
            conn.execute(
                "INSERT INTO qa_sessions (id, owner_ref, scope, entry, mode, "
                "dsh_session_id, turn_count, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)",
                (qa_id, owner_ref, scope, entry, mode, _now(), _now()))
        kb_index = rag_service.export_index(conn, scope)
    finally:
        conn.close()

    workspace = _qa_dir(qa_id) / "workspace"
    workspace.mkdir(parents=True, exist_ok=True)
    home = _qa_dir(qa_id) / "home"

    system = _ANSWER_SYSTEM if mode == "answer" else _GUIDE_SYSTEM
    prompt = message if dsh_session else (system + "\n学生问题：" + message)

    with _qa_lock(qa_id):
        result = dsh_kernel.execute(
            workspace, home, prompt, _member_key(owner_ref),
            purpose="qa_answer" if mode == "answer" else "qa_guide",
            session_id=dsh_session,
            kb_index=kb_index if kb_index.get("chunk_count") else None)

        response = dsh_kernel.extract_response_text(result.get("events", []))
        new_session = result.get("session_id") or dsh_session
        timed_out = bool(result.get("timed_out"))
        failed = timed_out or result.get("exit_code") not in (0, None)
        if timed_out:
            response = "本轮问答超过时间上限被中止，请重试。"
        # 失败轮不计 turn（避免失败污染计数）；成功才 +1。
        new_turn = turn if failed else turn + 1
        conn = _db()
        try:
            conn.execute(
                "UPDATE qa_sessions SET dsh_session_id = ?, turn_count = ?, updated_at = ? WHERE id = ?",
                (new_session, new_turn, _now(), qa_id))
        finally:
            conn.close()

    return {
        "qa_id": qa_id,
        "mode": mode,
        "scope": scope,
        "entry": entry,
        "response": response,
        "usage": result.get("usage"),
        "grounded": kb_index.get("chunk_count", 0) > 0,
    }
