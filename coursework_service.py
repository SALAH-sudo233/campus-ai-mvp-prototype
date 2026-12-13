"""coursework 前端的后端数据适配层（集成模式 A）。

前端 app.js 启动时读 window.CAMPUS_COURSEWORK_DATA（8 个键）。本模块组装这个结构：
- 实时数据（来自真实库）：courses、assignments（含真实 attempt/bundle 统计）
- 配置类（静态，非业务数据）：availableModels、behaviorMeta、platformMeta、rubricTemplates
- dshSimulatorData / globalAssistant：前端交互脚手架，保留静态默认

学情聚类（behaviorType）由后端按真实过程参数（作业包 trace/usage）推导，前端只展示（用户拍板 A）。
"""
from __future__ import annotations

import json
import os
import sqlite3
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
DB_PATH = os.environ.get("DEMO_DB", "demo-backend.sqlite")
DATA_DIR = Path(os.path.dirname(os.path.abspath(DB_PATH)))
JOBS_DIR = DATA_DIR / "assignment-jobs"

AVAILABLE_MODELS = ["deepseek/deepseek-v4.1-flash", "deepseek/deepseek-r1-turbo"]

BEHAVIOR_META = {
    "self_decompose": {"key": "self_decompose", "label": "掌握扎实 · 自主主导",
                       "shortLabel": "掌握扎实", "tone": "green",
                       "desc": "自主提出思路与边界判断，AI 仅做核验补充，过程与提交高度一致"},
    "iterative_refine": {"key": "iterative_refine", "label": "基本掌握 · 迭代突破",
                         "shortLabel": "基本掌握", "tone": "blue",
                         "desc": "初期有真实卡点，能结合报错逐轮消化并独立收敛"},
    "high_repeat_long": {"key": "high_repeat_long", "label": "关键点薄弱 · 强依赖 AI",
                         "shortLabel": "薄弱/强依赖", "tone": "amber",
                         "desc": "核心概念反复追问、回避正确机制，关键修复多由 AI 推动，建议重点辅导"},
    "minimal_or_zero_trace": {"key": "minimal_or_zero_trace", "label": "过程缺失 · 待口头核验",
                              "shortLabel": "过程缺失", "tone": "slate",
                              "desc": "几乎无迭代轨迹，需老师口头核验真实掌握度"},
}

RUBRIC_TEMPLATES = [
    {"id": "tpl_balanced", "label": "均衡标准 · 0 对话不扣分仅标复核",
     "text": "功能与边界占 60 分，内存释放与安全占 25 分，排错思考参考 15 分；全程 0 轮对话但代码完整按质量给参考分并标【需复核】，不因无对话直接扣分。"},
    {"id": "tpl_strict_mem", "label": "严控内存泄漏红线（最高 62 分）",
     "text": "重点检查析构释放与边界防御；未释放动态内存或注释掉报错糊弄编译的最高 62 分；0 轮对话提交复杂代码标【需复核】。"},
    {"id": "tpl_code_only", "label": "纯看代码质量 · 不参考对话过程",
     "text": "100% 按源码功能完整性、边界用例与内存规范打分，不参考对话轮数。"},
]

PLATFORM_META = {
    "platformName": "创作平台 · 课内教学",
    "pilotTag": "高校课堂试点",
    "brandPoweredBy": "Powered by 浣溪 Labs",
    "rewardTokenRule": "完成并提交课内实验后，触发校外端 Token 学习激励",
    "schoolName": "华中科技大学",
    "collegeName": "计算机与软件学院",
    "term": "2026 秋季学期",
    "boundaryNotice": "个人 Token 额度来自统一网关；学生用定制版 DSH 输入课程码加入教学班、参与助教答疑并完成实验提交。",
}

# 过程参数 → 学情聚类的判定（后端唯一权威；前端只展示）
def classify_behavior(stats: dict[str, Any]) -> str:
    turns = stats.get("turnsCount", 0)
    repeat = stats.get("maxSameTopicRepeatAsk", 0)
    files = stats.get("filesChangedCount", 0)
    lines = stats.get("linesAdded", 0)
    if turns == 0 and files == 0:
        return "minimal_or_zero_trace"
    if repeat >= 3 and files <= 1:
        return "high_repeat_long"
    if turns <= 6 and repeat <= 1 and (files >= 2 or lines >= 80):
        return "self_decompose"
    return "iterative_refine"


def _db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=15, isolation_level=None)
    conn.row_factory = sqlite3.Row
    return conn


def _attempt_stats(attempt_id: str) -> dict[str, Any]:
    """从真实作业包过程数据推导 objectiveStats（无数据给保守 0 值）。"""
    state_file = JOBS_DIR / attempt_id / "state.json"
    stats = {"sessionsCount": 0, "turnsCount": 0, "totalTokens": 0,
             "inputTokens": 0, "outputTokens": 0, "maxSameTopicRepeatAsk": 0,
             "filesChangedCount": 0, "linesAdded": 0}
    if not state_file.is_file():
        return stats
    try:
        state = json.loads(state_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return stats
    journal = state.get("prompt_journal", [])
    stats["turnsCount"] = sum(1 for t in journal if t.get("role") == "user")
    last = state.get("last_run", {})
    usage = last.get("usage") or {}
    stats["totalTokens"] = usage.get("total") or 0
    stats["inputTokens"] = usage.get("input") or 0
    stats["outputTokens"] = usage.get("output") or 0
    stats["sessionsCount"] = 1 if state.get("session_id") else 0
    workspace = JOBS_DIR / attempt_id / "workspace"
    if workspace.is_dir():
        files = [p for p in workspace.rglob("*")
                 if p.is_file() and not any(x.startswith(".") for x in p.relative_to(workspace).parts)
                 and p.name != "kb-search"]
        stats["filesChangedCount"] = len(files)
        stats["linesAdded"] = sum(len(p.read_text(errors="replace").splitlines())
                                  for p in files if p.stat().st_size < 1 << 20)
    return stats


def bootstrap(owner_ref: str | None, org_id: str | None, role: str | None) -> dict[str, Any]:
    """组装 coursework 前端启动数据（真实库 + 静态配置）。"""
    courses_out = []
    assignments_out = []
    conn = _db()
    try:
        crows = conn.execute(
            "SELECT * FROM courses WHERE org_id = ? ORDER BY created_at DESC",
            (org_id,)).fetchall() if org_id else []
        for c in crows:
            joined = conn.execute(
                "SELECT COUNT(*) FROM course_members WHERE course_id = ?", (c["id"],)).fetchone()[0]
            courses_out.append({
                "id": c["id"], "code": c["code"], "courseCode": c["join_code"],
                "name": c["name"], "term": c["term"], "status": "active",
                "joinedCount": joined, "kbScope": c["kb_scope"],
                "inviteText": "打开定制版 DSH，输入课程码 %s 加入本课程。" % c["join_code"],
            })
            arows = conn.execute(
                "SELECT * FROM assignments WHERE org_id = ? ORDER BY created_at DESC",
                (org_id,)).fetchall()
            for a in arows:
                cfg = {}
                try:
                    cfg = json.loads(a["rubric_config"] or "{}")
                except (json.JSONDecodeError, TypeError):
                    cfg = {}
                if cfg.get("course_id") and cfg["course_id"] != c["id"]:
                    continue
                attempts = conn.execute(
                    "SELECT id, owner_ref, status FROM assignment_attempts WHERE assignment_id = ?",
                    (a["id"],)).fetchall()
                subs = []
                for at in attempts:
                    st = _attempt_stats(at["id"])
                    subs.append({
                        "attemptId": at["id"], "ownerRef": at["owner_ref"],
                        "status": at["status"], "objectiveStats": st,
                        "behaviorType": classify_behavior(st),
                    })
                assignments_out.append({
                    "id": a["id"], "courseId": c["id"], "title": a["title"],
                    "description": a["description"], "deadline": a["due_at"],
                    "status": "active", "totalCount": len(attempts),
                    "submittedCount": sum(1 for x in attempts if x["status"] == "submitted"),
                    "submissions": subs,
                })
    finally:
        conn.close()
    return {
        "availableModels": AVAILABLE_MODELS,
        "behaviorMeta": BEHAVIOR_META,
        "platformMeta": PLATFORM_META,
        "rubricTemplates": RUBRIC_TEMPLATES,
        "courses": courses_out,
        "assignments": assignments_out,
        "dshSimulatorData": {"defaultKey": "cpp_lab5"},
        "globalAssistant": {"enabled": True, "endpoint": "/api/qa/ask"},
        "live": True,
    }


def create_course(org_id: str, code: str, name: str, term: str,
                  teacher_id: str, kb_scope: str | None = None) -> dict[str, Any]:
    import uuid
    course_id = "crs-" + uuid.uuid4().hex[:10]
    join_code = _gen_join_code()
    conn = _db()
    try:
        conn.execute(
            "INSERT INTO courses (id, org_id, code, join_code, name, term, kb_scope, teacher_id, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (course_id, org_id, code, join_code, name, term, kb_scope, teacher_id, int(time.time())))
    finally:
        conn.close()
    return {"id": course_id, "code": code, "join_code": join_code, "name": name,
            "term": term, "kb_scope": kb_scope}


def join_course(owner_ref: str, join_code: str, class_label: str = "") -> dict[str, Any]:
    import uuid
    conn = _db()
    try:
        c = conn.execute("SELECT * FROM courses WHERE join_code = ?", (join_code,)).fetchone()
        if c is None:
            raise CourseError("课程码无效", 404)
        conn.execute(
            "INSERT OR IGNORE INTO course_members (id, course_id, owner_ref, class_label, joined_at) "
            "VALUES (?, ?, ?, ?, ?)",
            ("cm-" + uuid.uuid4().hex[:10], c["id"], owner_ref, class_label, int(time.time())))
    finally:
        conn.close()
    return {"course_id": c["id"], "name": c["name"], "kb_scope": c["kb_scope"]}


def _gen_join_code() -> str:
    import random
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(random.choice(alphabet) for _ in range(6))


class CourseError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status
