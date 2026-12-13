"""学生作业工作台原型：对话流 + 真实 DSH 执行内核 + 作业包导出。

对齐用户拍板口径：
- 对话流形式：学生以正常对话完成任务，迭代轨迹/作业包后台保存。
- 每壳单学生、不并发；固定模型 deepseek/deepseek-v4.1-flash、统一网关。
- 消费路径 A：成员 token 明文仅内存，不落盘、不进日志、不进作业包（A13）。
- 用量记账以壳自报 usage 为权威（Q8 结论，见主 Issue #31）。
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import sqlite3
import db_backend
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import relay

import dsh_kernel
import model_routing
import rag_service

ROOT = Path(__file__).resolve().parent
DB_PATH = os.environ.get("DEMO_DB", "demo-backend.sqlite")
RELAY_DB = os.environ.get("DEMO_RELAY_DB", str(Path(DB_PATH).resolve().parent / "demo-relay.sqlite"))
DATA_DIR = Path(os.path.dirname(os.path.abspath(DB_PATH)))
JOBS_DIR = DATA_DIR / "assignment-jobs"
ASSIGNMENT_DIR = ROOT / "assignment-data"
KEYFILE = Path(os.environ.get("CAMPUS_DEV_KEYFILE") or os.devnull)
# 生产 fail-closed：默认禁用共享 dev key 回退。仅显式置 1 的开发态允许回退。
ALLOW_SHARED_KEY = os.environ.get("CAMPUS_ALLOW_SHARED_KEY") == "1"

MODEL = model_routing.model_for("assignment")
BASE_URL = dsh_kernel.BASE_URL

_LOG = logging.getLogger("campus.assignment")

# 按 attempt 加锁：覆盖同一 attempt 的读-改-写，避免并发 chat 丢数据；
# 不同 attempt 可并行，不再全局串行化所有学生。
_ATTEMPT_LOCKS: dict[str, threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()


def _attempt_lock(attempt_id: str) -> threading.Lock:
    with _LOCKS_GUARD:
        lock = _ATTEMPT_LOCKS.get(attempt_id)
        if lock is None:
            lock = threading.Lock()
            _ATTEMPT_LOCKS[attempt_id] = lock
        return lock


class AssignmentError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _db():
    return db_backend.connect(DB_PATH)


def _now() -> int:
    return int(time.time())


def _record_attempt_row(attempt_id: str, assignment_id: str, owner_ref: str) -> None:
    """落库 assignment_attempts：打通数据库环。连接失败记日志，不静默。"""
    try:
        conn = _db()
    except sqlite3.Error as exc:
        _LOG.error("assignment_attempts 连接失败 attempt=%s: %s", attempt_id, exc)
        return
    try:
        row = conn.execute(
            "SELECT COALESCE(MAX(attempt_number), 0) AS n FROM assignment_attempts "
            "WHERE assignment_id = ? AND owner_ref = ?",
            (assignment_id, owner_ref)).fetchone()
        attempt_number = int(row["n"]) + 1 if row else 1
        conn.execute(
            "INSERT OR IGNORE INTO assignment_attempts "
            "(id, assignment_id, owner_ref, attempt_number, started_at, status) "
            "VALUES (?, ?, ?, ?, ?, 'in_progress')",
            (attempt_id, assignment_id, owner_ref, attempt_number, _now()))
    except sqlite3.Error as exc:
        _LOG.error("assignment_attempts 落库失败 attempt=%s: %s", attempt_id, exc)
    finally:
        conn.close()


def _record_bundle_row(attempt_id: str, bundle_dir: Path, manifest: dict[str, Any]) -> None:
    """落库 assignment_bundles 并把 attempt 置 submitted：打通数据库环。"""
    try:
        conn = _db()
    except sqlite3.Error as exc:
        _LOG.error("assignment_bundles 连接失败 attempt=%s: %s", attempt_id, exc)
        return
    try:
        files = manifest.get("bundle_files", {})
        conn.execute(
            "INSERT INTO assignment_bundles "
            "(id, attempt_id, manifest_sha256, prompt_journal_sha256, trace_sha256, "
            "artifacts_sha256, bundle_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(attempt_id) DO UPDATE SET id=excluded.id,manifest_sha256=excluded.manifest_sha256,"
            "prompt_journal_sha256=excluded.prompt_journal_sha256,trace_sha256=excluded.trace_sha256,"
            "artifacts_sha256=excluded.artifacts_sha256,bundle_path=excluded.bundle_path,created_at=excluded.created_at",
            ("bnd-" + uuid.uuid4().hex[:12], attempt_id,
             _sha256_file(bundle_dir / "manifest.json"),
             files.get("prompt_journal_sha256"), files.get("trace_sha256"),
             manifest.get("artifacts_sha256"), str(bundle_dir), _now()))
        conn.execute(
            "UPDATE assignment_attempts SET status = 'submitted', submitted_at = ? "
            "WHERE id = ? AND status = 'in_progress'",
            (_now(), attempt_id))
    except sqlite3.Error as exc:
        _LOG.error("assignment_bundles 落库失败 attempt=%s: %s", attempt_id, exc)
    finally:
        conn.close()


def token_name(owner_ref: str, request_id: str) -> str:
    """对齐 relay.py::token_name 的确定性命名。"""
    raw = "campus:%s:%s" % (owner_ref, request_id)
    if len(raw) <= 50 and raw.isascii():
        return raw
    owner_hash = hashlib.sha256(str(owner_ref).encode("utf-8")).hexdigest()[:14]
    request_hash = hashlib.sha256(str(request_id).encode("utf-8")).hexdigest()[:16]
    return "campus:%s:%s" % (owner_hash, request_hash)


def _member_key(owner_ref: str | None = None) -> str:
    """取学生在统一网关下的 New-API 明文密钥，仅返回给调用方内存使用。

    网关环：走 relay.reveal_active_key，按 owner_ref 实时向 New-API 取该学生当前
    active 密钥明文，绝不落库/日志/作业包（A13）。

    生产 fail-closed：relay 不可用或该生无 active key 时，默认直接报错，不悄悄用
    共享 dev key（否则用量归属会乱、A13 面扩大）。仅当 CAMPUS_ALLOW_SHARED_KEY=1
    的显式开发态，才回退本机 KEYFILE，且回退会记日志。
    """
    if owner_ref:
        try:
            return relay.reveal_active_key(RELAY_DB, owner_ref)["key"]
        except (relay.RelayUnavailable, sqlite3.Error) as exc:
            if not ALLOW_SHARED_KEY:
                raise AssignmentError("网关密钥不可用，作业执行暂停（relay: %s）" % exc, 503)
            _LOG.warning("relay 取钥失败，按开发态回退共享 KEYFILE owner=%s: %s", owner_ref, exc)
    elif not ALLOW_SHARED_KEY:
        raise AssignmentError("缺少学生标识，无法取网关密钥", 500)
    key = KEYFILE.read_text(encoding="utf-8").strip()
    if not key:
        raise AssignmentError("成员密钥源为空，无法执行作业", 500)
    return key


def dsh_version() -> str:
    return dsh_kernel.dsh_version()


def list_assignments(org_id: str | None = None) -> list[dict[str, Any]]:
    """作业列表：assignments 表（教师布置，权威）优先，静态 assignment-data/ 作兜底。

    适配层：师生双端联动的布置→接收走数据库；静态目录是内置样例题，表为空时兜底，
    两者按 id 去重（表优先）。
    """
    items: dict[str, dict[str, Any]] = {}
    # 1) 静态目录样例题（兜底）
    if ASSIGNMENT_DIR.is_dir():
        for task_md in sorted(ASSIGNMENT_DIR.glob("*/task.md")):
            text = task_md.read_text(encoding="utf-8")
            title = next((line.lstrip("# ").strip() for line in text.splitlines()
                          if line.startswith("# ")), task_md.parent.name)
            input_dir = task_md.parent / "input"
            files = (sorted(fp.name for fp in input_dir.iterdir() if fp.is_file())
                     if input_dir.is_dir() else [])
            items[task_md.parent.name] = {
                "id": task_md.parent.name, "title": title, "prompt": text,
                "inputFiles": files, "source": "builtin", "kb_scope": None,
            }
    # 2) 数据库布置的作业（权威，覆盖同名）
    try:
        conn = _db()
    except sqlite3.Error:
        conn = None
    if conn is not None:
        try:
            sql = ("SELECT id, org_id, title, description, rubric_config, due_at "
                   "FROM assignments")
            params: tuple = ()
            if org_id:
                sql += " WHERE org_id = ?"
                params = (org_id,)
            for row in conn.execute(sql, params).fetchall():
                cfg = {}
                try:
                    cfg = json.loads(row["rubric_config"] or "{}")
                except (json.JSONDecodeError, TypeError):
                    cfg = {}
                items[row["id"]] = {
                    "id": row["id"], "title": row["title"],
                    "prompt": row["description"], "inputFiles": [],
                    "source": "dispatched", "org_id": row["org_id"],
                    "due_at": row["due_at"],
                    "kb_scope": cfg.get("kb_scope"),
                }
        except sqlite3.Error:
            pass
        finally:
            conn.close()
    return list(items.values())


def _assignment(assignment_id: str) -> dict[str, Any]:
    for a in list_assignments():
        if a["id"] == assignment_id:
            return a
    raise AssignmentError("作业不存在", 404)


def create_assignment(org_id: str, title: str, description: str, created_by: str,
                      kb_scope: str | None = None, due_at: int | None = None,
                      rubric_config: dict | None = None) -> dict[str, Any]:
    """教师布置作业：写入 assignments 表（权威）。师生双端联动的最小通路。"""
    if not title.strip() or not description.strip():
        raise AssignmentError("作业标题与说明不能为空", 400)
    assignment_id = "asg-" + uuid.uuid4().hex[:12]
    cfg = dict(rubric_config or {})
    if kb_scope:
        cfg["kb_scope"] = kb_scope
    conn = _db()
    try:
        conn.execute(
            "INSERT INTO assignments (id, org_id, title, description, rubric_config, "
            "due_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (assignment_id, org_id, title.strip(), description.strip(),
             json.dumps(cfg, ensure_ascii=False), due_at, created_by, _now()))
    finally:
        conn.close()
    return {"id": assignment_id, "title": title.strip(), "kb_scope": kb_scope,
            "due_at": due_at, "source": "dispatched"}


def _attempt_dir(attempt_id: str) -> Path:
    return JOBS_DIR / attempt_id


def _load_attempt(attempt_id: str) -> dict[str, Any]:
    state_file = _attempt_dir(attempt_id) / "state.json"
    if not state_file.is_file():
        raise AssignmentError("作业运行不存在", 404)
    return _read_json(state_file)


def _save_attempt(attempt_dir: Path, state: dict[str, Any]) -> None:
    _write_json(attempt_dir / "state.json", state)


def start_attempt(owner_ref: str, assignment_id: str,
                  org_id: str | None = None) -> dict[str, Any]:
    """创建新的作业 attempt。超过截止日期拒收（用户拍板）。

    org 归属校验：数据库布置的作业（source=dispatched）必须属于学生所在组织，
    堵跨组织 IDOR。内置样例题（source=builtin）无 org 维度，放行。
    """
    assignment = _assignment(assignment_id)
    if assignment.get("source") == "dispatched":
        asg_org = assignment.get("org_id")
        if org_id is not None and asg_org is not None and asg_org != org_id:
            raise AssignmentError("无权访问此作业", 403)
    due_at = assignment.get("due_at")
    if due_at and _now() > int(due_at):
        raise AssignmentError("作业已过截止时间，拒收", 409)
    attempt_id = "att-" + uuid.uuid4().hex[:12]
    attempt_dir = _attempt_dir(attempt_id)
    attempt_dir.mkdir(parents=True, exist_ok=True)
    
    workspace = attempt_dir / "workspace"
    workspace.mkdir(exist_ok=True)
    
    # 复制输入文件
    input_dir = ASSIGNMENT_DIR / assignment_id / "input"
    if input_dir.is_dir():
        for src in input_dir.iterdir():
            if src.is_file():
                shutil.copy2(src, workspace / src.name)
    
    request_id = "req-" + uuid.uuid4().hex[:8]
    state = {
        "attempt_id": attempt_id,
        "assignment_id": assignment_id,
        "owner_ref": owner_ref,
        "request_id": request_id,
        "token_name": token_name(owner_ref, request_id),
        "model": MODEL,
        "base_url": BASE_URL,
        "harness_version": dsh_version(),
        "kb_scope": assignment.get("kb_scope"),
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "prompt_journal": [],
        "trace": [],
        "session_id": None,
    }
    _save_attempt(attempt_dir, state)
    _record_attempt_row(attempt_id, assignment_id, owner_ref)
    
    return {"attempt_id": attempt_id, "assignment": assignment}


def chat(owner_ref: str, attempt_id: str, message: str) -> dict[str, Any]:
    """作业对话流：接收学生消息，调用共享 DSH 内核，返回 agent 回复。

    与问答会话严格隔离：作业有自己的 workspace/home/session，落 assignment_* 表。
    作业对话也可挂课件检索工具（按需），但 scope 来自作业绑定的课程。
    """
    # 按 attempt 加锁，覆盖读-改-写全程：避免同一 attempt 并发 chat 互相覆盖丢数据。
    # 不同 attempt 用不同锁，不再全局串行化所有学生。
    with _attempt_lock(attempt_id):
        state = _load_attempt(attempt_id)
        if state["owner_ref"] != owner_ref:
            raise AssignmentError("无权访问此作业", 403)

        attempt_dir = _attempt_dir(attempt_id)
        workspace = attempt_dir / "workspace"
        home = attempt_dir / "home"

        state["prompt_journal"].append({
            "role": "user",
            "content": message,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "sha256": _sha256_bytes(message.encode("utf-8")),
        })

        kb_index = _kb_index_for_scope(state.get("kb_scope"))
        result = dsh_kernel.execute(
            workspace, home, message, _member_key(owner_ref),
            purpose="assignment", session_id=state.get("session_id"),
            kb_index=kb_index)

        if result.get("session_id"):
            state["session_id"] = result["session_id"]
        state["trace"].extend(result.get("events", []))

        # 持久化超限/异常状态，超时不得伪装成“执行完成”（可追溯）。
        timed_out = bool(result.get("timed_out"))
        reason_kind = result.get("reason_kind")
        exit_code = result.get("exit_code")
        state["last_run"] = {
            "timed_out": timed_out, "reason_kind": reason_kind,
            "exit_code": exit_code, "elapsed_ms": result.get("elapsed_ms"),
            "usage": result.get("usage"),
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        if timed_out:
            response_text = "本轮执行超过时间上限（%ss）被中止，未正常完成。已保存当前进度，可继续。" % dsh_kernel.WALL_TIMEOUT_S
        elif exit_code not in (0, None):
            response_text = "本轮执行异常结束（exit=%s, reason=%s）。已保存当前进度，可重试。" % (exit_code, reason_kind)
        else:
            response_text = dsh_kernel.extract_response_text(result.get("events", []))

        state["prompt_journal"].append({
            "role": "assistant",
            "content": response_text,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "sha256": _sha256_bytes(response_text.encode("utf-8")),
        })

        artifacts = _collect_artifacts(workspace)
        _save_attempt(attempt_dir, state)

    return {
        "response": response_text,
        "artifacts": [a["path"] for a in artifacts],
        "session_id": state.get("session_id"),
        "usage": result.get("usage"),
        "timed_out": timed_out,
        "reason_kind": reason_kind,
    }


def _kb_index_for_scope(scope: str | None) -> dict | None:
    """导出某 scope 的课件检索索引供 workspace 内 kb-search 使用；无课件返回 None。"""
    if not scope:
        return None
    try:
        conn = _db()
    except sqlite3.Error:
        return None
    try:
        index = rag_service.export_index(conn, scope)
    except sqlite3.Error:
        return None
    finally:
        conn.close()
    return index if index.get("chunk_count") else None


# 作业包/产物排除项：课件检索工具与本地索引是系统注入物，不是学生产物。
# 排除可防止整课知识库(.kb-index.json)和服务器绝对路径(kb-search)外泄进每个学生作业包。
_ARTIFACT_EXCLUDE = {"kb-search", ".kb-index.json", ".kb-config.json"}


def _is_student_artifact(rel: Path) -> bool:
    parts = rel.parts
    if not parts:
        return False
    if parts[0] in _ARTIFACT_EXCLUDE:
        return False
    # 排除所有点文件/点目录（.kb-*, .git 等系统物）
    if any(part.startswith(".") for part in parts):
        return False
    return True


def _collect_artifacts(workspace: Path) -> list[dict[str, Any]]:
    """收集工作区产物。"""
    artifacts = []
    if not workspace.is_dir():
        return artifacts
    
    for path in workspace.rglob("*"):
        if path.is_file():
            rel = path.relative_to(workspace)
            if not _is_student_artifact(rel):
                continue
            artifacts.append({
                "path": str(rel),
                "size": path.stat().st_size,
                "sha256": _sha256_file(path),
            })
    
    return artifacts


def generate_bundle(owner_ref: str, attempt_id: str) -> dict[str, Any]:
    """产出作业包：manifest + prompt_journal + trace + artifacts。"""
    state = _load_attempt(attempt_id)
    if state["owner_ref"] != owner_ref:
        raise AssignmentError("无权访问此作业", 403)
    
    attempt_dir = _attempt_dir(attempt_id)
    workspace = attempt_dir / "workspace"
    bundle_dir = attempt_dir / "bundle"
    bundle_dir.mkdir(exist_ok=True)
    
    # 1. prompt_journal
    journal = {
        "source": "campus-assignment-workbench",
        "schema_version": 1,
        "turns": state["prompt_journal"],
        "prompt_sha256": _sha256_bytes(json.dumps(state["prompt_journal"], ensure_ascii=False).encode("utf-8")),
    }
    _write_json(bundle_dir / "prompt_journal.json", journal)
    
    # 2. trace
    trace = {
        "source": "dsh",
        "schema_version": 1,
        "events": state["trace"],
    }
    _write_json(bundle_dir / "trace.json", trace)
    
    # 3. artifacts
    artifacts_dir = bundle_dir / "artifacts"
    artifacts_dir.mkdir(exist_ok=True)
    artifact_index = []
    
    if workspace.is_dir():
        for src in workspace.rglob("*"):
            if src.is_file():
                rel = src.relative_to(workspace)
                if not _is_student_artifact(rel):
                    continue
                dst = artifacts_dir / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
                artifact_index.append({
                    "path": str(rel),
                    "size": dst.stat().st_size,
                    "sha256": _sha256_file(dst),
                })
    
    # 4. manifest
    manifest = {
        "schema_version": 1,
        "attempt_id": attempt_id,
        "assignment_id": state["assignment_id"],
        "owner_ref": state["owner_ref"],
        "token_name": state["token_name"],
        "model": state["model"],
        "base_url": state["base_url"],
        "kernel": "dsh",
        "harness_version": state["harness_version"],
        "session_id": state.get("session_id"),
        "created_at": state["created_at"],
        "bundle_files": {
            "prompt_journal_sha256": _sha256_file(bundle_dir / "prompt_journal.json"),
            "trace_sha256": _sha256_file(bundle_dir / "trace.json"),
        },
        "artifact_index": artifact_index,
    }
    _write_json(bundle_dir / "manifest.json", manifest)
    _record_bundle_row(attempt_id, bundle_dir, manifest)
    
    # 计算 bundle sha256
    bundle_sha256 = hashlib.sha256()
    for item in sorted([bundle_dir / "manifest.json", bundle_dir / "prompt_journal.json", bundle_dir / "trace.json"]):
        bundle_sha256.update(item.read_bytes())
    
    return {
        "bundle_sha256": bundle_sha256.hexdigest(),
        "artifact_count": len(artifact_index),
        "elapsed_ms": 0,
    }


def get_artifact(owner_ref: str, attempt_id: str, rel_path: str) -> str:
    """读取产物文件内容。"""
    state = _load_attempt(attempt_id)
    if state["owner_ref"] != owner_ref:
        raise AssignmentError("无权访问此作业", 403)
    
    if not rel_path or ".." in rel_path.split("/"):
        raise AssignmentError("非法文件路径", 400)
    
    attempt_dir = _attempt_dir(attempt_id)
    target = (attempt_dir / "workspace" / rel_path).resolve()
    root = (attempt_dir / "workspace").resolve()
    
    if not target.is_file() or not str(target).startswith(str(root) + os.sep):
        raise AssignmentError("产物不存在", 404)
    
    return target.read_text(encoding="utf-8", errors="replace")
