"""共享 DSH 执行内核：作业工作台与问答 Agent 复用同一内核，运行时严格隔离。

对齐 runner/harnesses/dsh.py 已验证的真实调用方式：
- 命令：node bin.js --profile <p> --json --permission-mode workspace-write --approval-policy never -
- prompt 走 stdin，事件流在 stdout（JSONL）
- 模型/网关由 profile 的 cordis.patch.yml 配置，凭据经 env UNIFIED_MODELS_KEY 注入
- 多模型路由在 profile 层：route(purpose) 决定 default model

隔离边界（作业 vs 问答）：
- session 不共享：各自独立 DSH session
- workspace 物理隔离：不同目录，互不读写
- 落库分离：作业→assignment_*；问答→qa_sessions
- 共享面仅检索工具（只读课件知识库）
"""
from __future__ import annotations

import json
import os
import re
import shutil
import signal
import subprocess
import time
from pathlib import Path
from typing import Any

import model_routing

ROOT = Path(__file__).resolve().parent
RUNNER_ROOT = Path(os.environ.get(
    "DSH_RUNNER_ROOT", "/opt/codex-tasks/controller/campus-harness-eval-20261208/runner"))
DSH_ROOT = RUNNER_ROOT / "node_modules" / "@deepseek-ai" / "dsh"
DSH_BIN = DSH_ROOT / "lib" / "bin.js"
DSH_PROFILE_SRC = RUNNER_ROOT / "profile"

BASE_URL = os.environ.get("CAMPUS_GATEWAY_URL", "https://models.aihuanxi.ai/v1")
WALL_TIMEOUT_S = int(os.environ.get("ASSIGNMENT_WALL_TIMEOUT_S", "600"))

# 事件字段白名单：丢弃可能含敏感信息的字段，trace 只留必要项。
_ALLOWED_EVENT_FIELDS = ("type", "sessionId", "phase", "usage", "reason",
                         "content", "text", "name", "args", "result")


def dsh_version() -> str:
    try:
        return json.loads((DSH_ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    except (OSError, KeyError, json.JSONDecodeError):
        return "unknown"


def _now_ms() -> int:
    return int(time.monotonic() * 1000)


def _prepare_profile(home: Path, purpose: str) -> Path:
    """把 runner profile 拷进隔离 HOME，并按 purpose 覆盖 default model。

    多模型路由落点：route(purpose) 选定模型后，改写 profile 里 agent-default-model
    的 model 字段。复制而非共享，保证并发会话互不干扰。
    """
    profile_home = home / "dsh-profile"
    if profile_home.exists():
        shutil.rmtree(profile_home)
    shutil.copytree(DSH_PROFILE_SRC, profile_home)
    model_routing.apply_profile_model(profile_home, purpose)
    return profile_home


def _terminate_group(proc: subprocess.Popen) -> None:
    """杀掉整个进程组，避免 node 派生的 shell 子进程变孤儿残留。

    execute() 用 start_new_session=True 建了独立进程组，这里按进程组发信号。
    """
    try:
        pgid = os.getpgid(proc.pid)
    except (ProcessLookupError, OSError):
        return
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(pgid, sig)
        except (ProcessLookupError, OSError):
            return
        try:
            proc.wait(timeout=15)
            return
        except subprocess.TimeoutExpired:
            continue


_SECRET_PATTERNS = [
    re.compile(r"sk-[A-Za-z0-9_\-]{10,}"),
    re.compile(r"(?i)authorization\s*[:=]\s*\S+"),
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-]{10,}"),
    re.compile(r"(?i)(api[_-]?key|token|secret)\s*[:=]\s*\S{8,}"),
]


def _scrub(value):
    """按值脱敏：即便上游产物混入 key/Authorization，也不写进 trace/作业包（纵深防御）。"""
    if isinstance(value, str):
        out = value
        for pat in _SECRET_PATTERNS:
            out = pat.sub("[REDACTED]", out)
        return out
    if isinstance(value, list):
        return [_scrub(v) for v in value]
    if isinstance(value, dict):
        return {k: _scrub(v) for k, v in value.items()}
    return value


def _filter_event(event: dict[str, Any]) -> dict[str, Any] | None:
    filtered = {k: _scrub(v) for k, v in event.items() if k in _ALLOWED_EVENT_FIELDS}
    content = filtered.get("content")
    if isinstance(content, str) and len(content) > 10000:
        filtered["content"] = content[:10000] + "... [truncated]"
    return filtered or None


def _install_kb_tool(workspace: Path, kb_index: dict) -> None:
    """把 kb-search 工具 + 本地检索索引装进 workspace，agent 用 shell 按需调用（只读课件）。

    关键隔离修复（实测）：DSH agent 的 shell 工具跑在沙箱里，既不继承主进程 env，
    也看不到 workspace 之外的业务库。故主进程先把该 scope 的课件索引（文本+向量+固化
    来源）导出成 workspace 内的 .kb-index.json，kb-search 只读这个本地索引检索。
    agent 永远接触不到业务数据库，更安全也更自洽。
    """
    workspace.mkdir(parents=True, exist_ok=True)
    tool_src = ROOT / "kb_tools" / "kb_search.py"
    (workspace / ".kb-index.json").write_text(
        json.dumps(kb_index, ensure_ascii=False), encoding="utf-8")
    dest = workspace / "kb-search"
    wrapper = (
        "#!/usr/bin/env bash\n"
        "idx=\"$(cd \"$(dirname \"$0\")\" && pwd)/.kb-index.json\"\n"
        "exec python3 %s --index \"$idx\" --app-root %s \"$@\"\n"
    ) % (str(tool_src), str(ROOT))
    dest.write_text(wrapper, encoding="utf-8")
    dest.chmod(0o755)


def execute(workspace: Path, home: Path, prompt: str, member_key: str,
            purpose: str = "assignment", session_id: str | None = None,
            add_dirs: list[Path] | None = None,
            kb_index: dict | None = None) -> dict[str, Any]:
    """执行一次 DSH 任务。member_key 仅进子进程 env，不落库/日志（A13）。

    kb_index 非空时，在 workspace 装入课件检索工具 kb-search + 本地索引，agent 按需调用；
    这是作业与问答共享的唯一面（只读知识库），会话状态仍严格隔离。

    返回 events / session_id / reason_kind / exit_code / timed_out / elapsed_ms / usage。
    """
    home.mkdir(parents=True, exist_ok=True)
    profile_home = _prepare_profile(home, purpose)
    if kb_index is not None:
        _install_kb_tool(workspace, kb_index)

    env = dict(os.environ)
    env["UNIFIED_MODELS_KEY"] = member_key
    env["OPENAI_API_KEY"] = member_key
    env["LLM_API_KEY"] = member_key
    env["OPENAI_BASE_URL"] = BASE_URL
    env["LLM_BASE_URL"] = BASE_URL
    env["HOME"] = str(home)
    env["DSH_HOME"] = str(profile_home)
    env["PYTHONUNBUFFERED"] = "1"
    env["CAMPUS_APP_ROOT"] = str(ROOT)

    cmd = ["node", str(DSH_BIN), "--profile", "headless", "--json",
           "--permission-mode", "workspace-write", "--approval-policy", "never"]
    if session_id:
        cmd += ["--session-id", session_id]
    for extra in (add_dirs or []):
        cmd += ["--add-dir", str(extra)]
    cmd.append("-")

    stdout_path = workspace.parent / "dsh-stdout.jsonl"
    stderr_path = workspace.parent / "dsh-stderr.log"
    started = _now_ms()
    timed_out = False
    with stdout_path.open("wb") as out, stderr_path.open("wb") as err:
        proc = subprocess.Popen(cmd, cwd=str(workspace), env=env, stdin=subprocess.PIPE,
                                stdout=out, stderr=err, start_new_session=True)
        proc.stdin.write(prompt.encode("utf-8"))
        proc.stdin.close()
        try:
            proc.wait(timeout=WALL_TIMEOUT_S)
        except subprocess.TimeoutExpired:
            timed_out = True
            _terminate_group(proc)
    elapsed_ms = _now_ms() - started
    rc = None if timed_out else proc.returncode

    events: list[dict[str, Any]] = []
    for line in stdout_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            filtered = _filter_event(json.loads(line))
        except json.JSONDecodeError:
            continue
        if filtered:
            events.append(filtered)

    found_session = next((e.get("sessionId") for e in events
                          if e.get("type") in ("session", "final") and e.get("sessionId")), None)
    final = next((e for e in reversed(events) if e.get("type") == "final"), None)
    reason_kind = (final or {}).get("reason", {}).get("kind", "timeout" if timed_out else "completed")

    return {
        "events": events,
        "session_id": found_session,
        "reason_kind": reason_kind,
        "exit_code": rc,
        "timed_out": timed_out,
        "elapsed_ms": elapsed_ms,
        "usage": _usage_from_events(events),
        "normally_terminated": bool(final is not None and rc == 0),
    }


def _usage_from_events(events: list[dict[str, Any]]) -> dict[str, Any]:
    samples = [e.get("usage") for e in events
               if e.get("type") == "status" and e.get("phase") == "step_end"
               and isinstance(e.get("usage"), dict)]
    if not samples:
        return {"status": "unknown", "input": None, "output": None, "total": None}
    keys = ["inputTokens", "outputTokens", "totalTokens", "cacheReadTokens",
            "cacheWriteTokens", "reasoningTokens"]
    sums: dict[str, int | None] = {}
    for key in keys:
        vals = [s.get(key) for s in samples]
        sums[key] = sum(vals) if all(isinstance(v, int) for v in vals) else None
    total = sums["totalTokens"]
    if total is None and None not in (sums["inputTokens"], sums["outputTokens"]):
        total = sums["inputTokens"] + sums["outputTokens"] + (sums["cacheReadTokens"] or 0)
    return {"status": "native", "input": sums["inputTokens"], "output": sums["outputTokens"],
            "total": total, "cache_read": sums["cacheReadTokens"],
            "reasoning": sums["reasoningTokens"], "steps_with_usage": len(samples)}


def extract_response_text(events: list[dict[str, Any]]) -> str:
    """提取 agent 最终答复。DSH 最终文本在 final.text；text 事件用 text 或 content 字段。"""
    final = next((e for e in reversed(events) if e.get("type") == "final"), None)
    if final and isinstance(final.get("text"), str) and final["text"].strip():
        return final["text"]
    texts = [e.get("text") or e.get("content") for e in events
             if e.get("type") == "text" and (e.get("text") or e.get("content"))]
    return "".join(t for t in texts if isinstance(t, str)) if texts else "执行完成"
