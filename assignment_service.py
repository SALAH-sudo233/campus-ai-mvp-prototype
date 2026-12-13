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
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.path.dirname(os.path.abspath(os.environ.get("DEMO_DB", "demo-backend.sqlite"))))
JOBS_DIR = DATA_DIR / "assignment-jobs"
ASSIGNMENT_DIR = ROOT / "assignment-data"
KEYFILE = Path("/opt/codex-tasks/controller/credentials/unified-models-key")

RUNNER_ROOT = Path(os.environ.get(
    "DSH_RUNNER_ROOT", "/opt/codex-tasks/controller/campus-harness-eval-20261208/runner"))
DSH_ROOT = RUNNER_ROOT / "node_modules" / "@deepseek-ai" / "dsh"
DSH_BIN = DSH_ROOT / "lib" / "bin.js"
DSH_PROFILE_SRC = RUNNER_ROOT / "profile" / "profiles"

MODEL = "deepseek/deepseek-v4.1-flash"
BASE_URL = "https://models.aihuanxi.ai/v1"
WALL_TIMEOUT_S = int(os.environ.get("ASSIGNMENT_WALL_TIMEOUT_S", "600"))
MAX_CONTINUATIONS = int(os.environ.get("ASSIGNMENT_MAX_CONTINUATIONS", "2"))
MAX_PROMPT_CHARS = 6000

RUN_LOCK = threading.Lock()

CONTINUATION_PROMPT = (
    "上一条回复因为单步输出达到 max-tokens 上限而被截断。请从截断处继续，"
    "不要重复已写入文件的内容；优先把完整成果写入工作区文件，再补全回复。"
    "如果文件已经写完，直接回复完成并结束。"
)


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


def token_name(owner_ref: str, request_id: str) -> str:
    """对齐 relay.py::token_name 的确定性命名。"""
    raw = "campus:%s:%s" % (owner_ref, request_id)
    if len(raw) <= 50 and raw.isascii():
        return raw
    owner_hash = hashlib.sha256(str(owner_ref).encode("utf-8")).hexdigest()[:14]
    request_hash = hashlib.sha256(str(request_id).encode("utf-8")).hexdigest()[:16]
    return "campus:%s:%s" % (owner_hash, request_hash)


def _member_key() -> str:
    """占位发钥客户端：从 0600 凭据文件读入，仅返回给调用方内存使用。"""
    key = KEYFILE.read_text(encoding="utf-8").strip()
    if not key:
        raise AssignmentError("成员密钥源为空，无法执行作业", 500)
    return key


def dsh_version() -> str:
    try:
        return _read_json(DSH_ROOT / "package.json")["version"]
    except (OSError, KeyError, json.JSONDecodeError):
        return "unknown"


def list_assignments() -> list[dict[str, Any]]:
    """只读作业列表：从 assignment-data/ 读取题目清单。"""
    items = []
    if not ASSIGNMENT_DIR.is_dir():
        return items
    for task_md in sorted(ASSIGNMENT_DIR.glob("*/task.md")):
        text = task_md.read_text(encoding="utf-8")
        title = next((line.lstrip("# ").strip() for line in text.splitlines()
                      if line.startswith("# ")), task_md.parent.name)
        input_dir = task_md.parent / "input"
        files = sorted(p.name for p in input_dir.iterdir() if p.is_file()) if input_dir.is_dir() else []
        items.append({
            "id": task_md.parent.name,
            "title": title,
            "prompt": text,
            "inputFiles": files,
        })
    return items


def _assignment(assignment_id: str) -> dict[str, Any]:
    for a in list_assignments():
        if a["id"] == assignment_id:
            return a
    raise AssignmentError("作业不存在", 404)


def _attempt_dir(attempt_id: str) -> Path:
    return JOBS_DIR / attempt_id


def _load_attempt(attempt_id: str) -> dict[str, Any]:
    state_file = _attempt_dir(attempt_id) / "state.json"
    if not state_file.is_file():
        raise AssignmentError("作业运行不存在", 404)
    return _read_json(state_file)


def _save_attempt(attempt_dir: Path, state: dict[str, Any]) -> None:
    _write_json(attempt_dir / "state.json", state)


def start_attempt(owner_ref: str, assignment_id: str) -> dict[str, Any]:
    """创建新的作业 attempt。"""
    assignment = _assignment(assignment_id)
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
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "prompt_journal": [],
        "trace": [],
        "session_id": None,
    }
    _save_attempt(attempt_dir, state)
    
    return {"attempt_id": attempt_id, "assignment": assignment}


def chat(owner_ref: str, attempt_id: str, message: str) -> dict[str, Any]:
    """对话流接口：接收学生消息，调用 DSH，返回 agent 回复。"""
    state = _load_attempt(attempt_id)
    if state["owner_ref"] != owner_ref:
        raise AssignmentError("无权访问此作业", 403)
    
    attempt_dir = _attempt_dir(attempt_id)
    workspace = attempt_dir / "workspace"
    home = attempt_dir / "home"
    home.mkdir(exist_ok=True)
    
    # 准备 DSH profile
    profile_dir = home / ".deepseek"
    profile_dir.mkdir(parents=True, exist_ok=True)
    for src in DSH_PROFILE_SRC.glob("*"):
        if src.is_file():
            shutil.copy2(src, profile_dir / src.name)
    
    # 记录到 prompt_journal
    prompt_entry = {
        "role": "user",
        "content": message,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "sha256": _sha256_bytes(message.encode("utf-8")),
    }
    state["prompt_journal"].append(prompt_entry)
    
    # 执行 DSH
    with RUN_LOCK:
        result = _execute_dsh(workspace, home, message, state.get("session_id"))
    
    # 更新 session_id
    if result.get("session_id"):
        state["session_id"] = result["session_id"]
    
    # 记录 trace
    state["trace"].extend(result.get("events", []))
    
    # 记录 agent 回复到 prompt_journal
    response_text = _extract_response_text(result.get("events", []))
    response_entry = {
        "role": "assistant",
        "content": response_text,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "sha256": _sha256_bytes(response_text.encode("utf-8")),
    }
    state["prompt_journal"].append(response_entry)
    
    # 收集产物
    artifacts = _collect_artifacts(workspace)
    
    _save_attempt(attempt_dir, state)
    
    return {
        "response": response_text,
        "artifacts": [a["path"] for a in artifacts],
        "session_id": state.get("session_id"),
    }


def _execute_dsh(workspace: Path, home: Path, prompt: str, session_id: str = None) -> dict[str, Any]:
    """执行 DSH，返回事件流和结果。"""
    member_key = _member_key()
    
    env = os.environ.copy()
    env["OPENAI_API_KEY"] = member_key
    env["OPENAI_BASE_URL"] = BASE_URL
    env["HOME"] = str(home)
    
    args = [
        "node", str(DSH_BIN),
        "--model", MODEL,
        "--cwd", str(workspace),
        "--timeout", str(WALL_TIMEOUT_S * 1000),
    ]
    
    if session_id:
        args.extend(["--session-id", session_id])
    
    args.append(prompt)
    
    output_file = workspace.parent / ("dsh-output-" + uuid.uuid4().hex[:8] + ".jsonl")
    
    try:
        proc = subprocess.run(
            args,
            env=env,
            cwd=str(workspace),
            capture_output=True,
            timeout=WALL_TIMEOUT_S + 10,
        )
        
        # 解析 stderr 中的 JSONL 事件
        events = []
        for line in proc.stderr.decode("utf-8", errors="replace").splitlines():
            line = line.strip()
            if line.startswith("{"):
                try:
                    event = json.loads(line)
                    # 字段白名单过滤
                    filtered = _filter_event(event)
                    if filtered:
                        events.append(filtered)
                except json.JSONDecodeError:
                    pass
        
        session_id_found = None
        reason_kind = "completed"
        
        for event in events:
            if event.get("type") == "session" and event.get("sessionId"):
                session_id_found = event["sessionId"]
            if event.get("type") == "final":
                reason = event.get("reason", {})
                reason_kind = reason.get("kind", "completed")
        
        return {
            "events": events,
            "session_id": session_id_found,
            "reason_kind": reason_kind,
            "exit_code": proc.returncode,
            "timed_out": False,
            "elapsed_ms": 0,
        }
    
    except subprocess.TimeoutExpired:
        return {
            "events": [],
            "session_id": None,
            "reason_kind": "timeout",
            "exit_code": -1,
            "timed_out": True,
            "elapsed_ms": WALL_TIMEOUT_S * 1000,
        }


def _filter_event(event: dict[str, Any]) -> dict[str, Any] | None:
    """字段白名单过滤：丢弃敏感信息。"""
    event_type = event.get("type")
    
    # 基础字段白名单
    allowed = ["type", "sessionId", "phase", "usage", "reason", "content", "name", "args", "result"]
    filtered = {k: v for k, v in event.items() if k in allowed}
    
    # 检查内容中是否有敏感字段（虽然实测 DSH 不回传 Authorization/Cookie）
    if "content" in filtered and isinstance(filtered["content"], str):
        content = filtered["content"]
        # 如果内容过长（>10000字符），截断
        if len(content) > 10000:
            filtered["content"] = content[:10000] + "... [truncated]"
    
    return filtered if filtered else None


def _extract_response_text(events: list[dict[str, Any]]) -> str:
    """从事件流中提取 agent 文本回复。"""
    texts = []
    for event in events:
        if event.get("type") == "text" and event.get("content"):
            texts.append(event["content"])
    return "".join(texts) if texts else "执行完成"


def _collect_artifacts(workspace: Path) -> list[dict[str, Any]]:
    """收集工作区产物。"""
    artifacts = []
    if not workspace.is_dir():
        return artifacts
    
    for path in workspace.rglob("*"):
        if path.is_file():
            rel = path.relative_to(workspace)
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


def secrets_token() -> str:
    return hashlib.sha256(os.urandom(16)).hexdigest()[:8]
