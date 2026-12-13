"""课内答疑记录、学情汇总与任务进度模块。

本模块只导出统一后端接口：

    migrate(conn)
        增量创建 teaching_qa_logs、teaching_progress 及索引；只新增，不删旧数据。
        由 owner 在既有迁移之后调用。

    handle(conn, p, action, data) -> dict
        action 对应 POST /api/coursework/<action>，不含前缀。data 为 JSON 对象，
        字段使用 snake_case。p 为 app_server 的 principal（user_id/org_id/
        owner_ref/role/display_name）。owner 负责事务、提交和连接生命周期。

错误统一抛 teaching_core.Problem(status, message)。

动作与精确字段
--------------
qa-log
    data = {course_id, request_id, question, answer_summary, knowledge_point}
    仅本班学生可写。request_id 在同一课程、同一学生下幂等；重复请求返回原记录，
    不覆盖内容。只保存答疑摘要，不接收代码、正文或对话全文。
    返回 {"log": {...}, "duplicate": bool}。

qa-logs
    data = {course_id, limit?, offset?, knowledge_point?, owner_ref?}
    任课教师可看本班全部实名记录；学生只能看自己的记录。owner_ref 过滤仅对教师
    生效。返回 {"logs": [{id, course_id, owner_ref, display_name, question,
    answer_summary, knowledge_point, asked_at}], "viewer": "teacher"|"student"}。

learning
    data = {course_id}
    按本班知识点汇总答疑数量、参与学生数和最近提问时间，并汇总各作业的当前进度。
    任课教师额外得到 students 明细；学生只得到自己的 self 明细和班级聚合，不会
    看到其他学生身份或表现。无记录时返回真实空结果，不生成模拟数据，也不产生分数。
    返回 {viewer, advisory: true, knowledge_points, assignments, students?, self?}。

progress
    data = {assignment_id, request_id, version, stage}
    version 为 >0 的整数；stage 为 started/edited/packed。仅定向学生可写。
    只保存版本、阶段和时间，不接收代码、正文或对话。同一学生同一作业只有一条
    当前进度：较旧 version 不得覆盖较新 version；同 version 阶段只前进不后退；
    更高 version 可重新从 started 开始。重复/迟到请求幂等。
    返回 {"progress": {...}, "updated": bool}。

progress-list
    data = {course_id, assignment_id?, limit?, offset?}
    任课教师可看本班全部学生进度；学生只能看到自己的进度。已删除作业的残留进度
    不返回。返回 {"progress": [{assignment_id, title, owner_ref, display_name,
    version, stage, updated_at}], "viewer": "teacher"|"student"}。

课程归档后上述写动作拒绝；查询动作仍可读取既有记录。跨课程访问由
require_course/require_assignment 统一拦截，本模块不自行放宽教学身份。
"""
from __future__ import annotations

import sqlite3
from typing import Any

from teaching_core import (
    Problem,
    need_text,
    new_id,
    now,
    require_assignment,
    require_course,
)


STAGE_RANK = {"started": 1, "edited": 2, "packed": 3}
QA_LIMIT_DEFAULT = 100
QA_LIMIT_MAX = 500
PROGRESS_LIMIT_DEFAULT = 200
PROGRESS_LIMIT_MAX = 1000


def migrate(conn: sqlite3.Connection) -> None:
    """增量创建答疑与进度表；可重复执行，不删除或改写旧数据。"""
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS teaching_qa_logs (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,
            course_id TEXT NOT NULL,
            owner_ref TEXT NOT NULL,
            display_name TEXT NOT NULL,
            request_id TEXT NOT NULL,
            question TEXT NOT NULL,
            answer_summary TEXT NOT NULL,
            knowledge_point TEXT NOT NULL,
            asked_at INTEGER NOT NULL,
            UNIQUE (course_id, owner_ref, request_id)
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS teaching_progress (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,
            course_id TEXT NOT NULL,
            assignment_id TEXT NOT NULL,
            owner_ref TEXT NOT NULL,
            display_name TEXT NOT NULL,
            request_id TEXT NOT NULL,
            version INTEGER NOT NULL CHECK (version > 0),
            stage TEXT NOT NULL CHECK (stage IN ('started', 'edited', 'packed')),
            updated_at INTEGER NOT NULL,
            UNIQUE (assignment_id, owner_ref)
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_teaching_qa_course_time "
        "ON teaching_qa_logs(course_id, asked_at DESC)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_teaching_qa_course_kp "
        "ON teaching_qa_logs(course_id, knowledge_point)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_teaching_qa_owner "
        "ON teaching_qa_logs(course_id, owner_ref, asked_at DESC)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_teaching_progress_course "
        "ON teaching_progress(course_id, assignment_id, updated_at DESC)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_teaching_progress_owner "
        "ON teaching_progress(course_id, owner_ref, updated_at DESC)"
    )


def handle(conn: sqlite3.Connection, p: dict[str, Any], action: str,
           data: dict[str, Any]) -> dict[str, Any]:
    """路由入口；owner 负责事务，本函数不提交、不关闭连接。"""
    if not isinstance(data, dict):
        raise Problem(400, "data 必须是对象")
    handlers = {
        "qa-log": _qa_log,
        "qa-logs": _qa_logs,
        "learning": _learning,
        "progress": _progress,
        "progress-list": _progress_list,
    }
    handler = handlers.get(action)
    if handler is None:
        raise Problem(404, "未知的答疑/进度动作")
    return handler(conn, p or {}, data)


def _owner_ref(p: dict[str, Any]) -> str:
    ref = str((p or {}).get("owner_ref") or "").strip()
    if not ref:
        raise Problem(403, "缺少学生标识")
    return ref


def _optional_text(data: dict[str, Any], key: str, limit: int) -> str | None:
    value = data.get(key)
    if value is None:
        return None
    if not isinstance(value, str):
        raise Problem(400, "%s 必须是字符串" % key)
    value = value.strip()
    if not value:
        return None
    if len(value) > limit:
        raise Problem(400, "%s 过长" % key)
    return value


def _positive_int(data: dict[str, Any], key: str, default: int, maximum: int) -> int:
    value = data.get(key)
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, int):
        raise Problem(400, "%s 必须是正整数" % key)
    if value < 1 or value > maximum:
        raise Problem(400, "%s 超出范围" % key)
    return value


def _offset(data: dict[str, Any]) -> int:
    value = data.get("offset")
    if value is None:
        return 0
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise Problem(400, "offset 必须是非负整数")
    return value


def _display_name(conn: sqlite3.Connection, p: dict[str, Any]) -> str:
    name = str((p or {}).get("display_name") or "").strip()
    if name:
        return name[:100]
    ref = str((p or {}).get("owner_ref") or "").strip()
    org_id = (p or {}).get("org_id")
    if ref and org_id:
        row = conn.execute(
            "SELECT u.display_name AS user_name, m.name AS member_name "
            "FROM students s LEFT JOIN users u ON u.id = s.user_id "
            "LEFT JOIN org_memberships m ON m.user_id = s.user_id AND m.org_id = ? "
            "WHERE s.owner_ref = ?",
            (org_id, ref),
        ).fetchone()
        if row is not None:
            for key in ("user_name", "member_name"):
                value = row[key]
                if value is not None and str(value).strip():
                    return str(value).strip()[:100]
    return ref or "未命名用户"


def _is_teacher(conn: sqlite3.Connection, p: dict[str, Any], course_id: str) -> bool:
    """以 teaching_core 的教师判定为准，避免本模块复制一套教学授权规则。"""
    try:
        require_course(conn, p, course_id, role="teacher")
        return True
    except Problem as exc:
        if exc.status == 403:
            return False
        raise


def _qa_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "course_id": row["course_id"],
        "owner_ref": row["owner_ref"],
        "display_name": row["display_name"],
        "question": row["question"],
        "answer_summary": row["answer_summary"],
        "knowledge_point": row["knowledge_point"],
        "asked_at": int(row["asked_at"]),
    }


def _progress_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "course_id": row["course_id"],
        "assignment_id": row["assignment_id"],
        "owner_ref": row["owner_ref"],
        "display_name": row["display_name"],
        "version": int(row["version"]),
        "stage": row["stage"],
        "updated_at": int(row["updated_at"]),
    }


def _qa_log(conn: sqlite3.Connection, p: dict[str, Any],
            data: dict[str, Any]) -> dict[str, Any]:
    course_id = need_text(data, "course_id", 100)
    request_id = need_text(data, "request_id", 100)
    question = need_text(data, "question", 4000)
    answer_summary = need_text(data, "answer_summary", 8000)
    knowledge_point = need_text(data, "knowledge_point", 100)
    course = require_course(conn, p, course_id, role="student", write=True)
    owner_ref = _owner_ref(p)
    display_name = _display_name(conn, p)
    log_id = new_id("qal")
    cur = conn.execute(
        "INSERT OR IGNORE INTO teaching_qa_logs "
        "(id, org_id, course_id, owner_ref, display_name, request_id, question, "
        " answer_summary, knowledge_point, asked_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (log_id, course["org_id"], course_id, owner_ref, display_name, request_id,
         question, answer_summary, knowledge_point, now()),
    )
    row = conn.execute(
        "SELECT * FROM teaching_qa_logs "
        "WHERE course_id = ? AND owner_ref = ? AND request_id = ?",
        (course_id, owner_ref, request_id),
    ).fetchone()
    if row is None:
        raise Problem(500, "答疑记录写入失败")
    return {"log": _qa_dict(row), "duplicate": cur.rowcount == 0}


def _qa_logs(conn: sqlite3.Connection, p: dict[str, Any],
             data: dict[str, Any]) -> dict[str, Any]:
    course_id = need_text(data, "course_id", 100)
    require_course(conn, p, course_id, role="any")
    teacher = _is_teacher(conn, p, course_id)
    sql = "SELECT * FROM teaching_qa_logs WHERE course_id = ?"
    params: list[Any] = [course_id]
    if not teacher:
        sql += " AND owner_ref = ?"
        params.append(_owner_ref(p))
    elif data.get("owner_ref") is not None:
        sql += " AND owner_ref = ?"
        params.append(need_text(data, "owner_ref", 100))
    knowledge_point = _optional_text(data, "knowledge_point", 100)
    if knowledge_point:
        sql += " AND knowledge_point = ?"
        params.append(knowledge_point)
    sql += " ORDER BY asked_at DESC, id DESC LIMIT ? OFFSET ?"
    limit = _positive_int(data, "limit", QA_LIMIT_DEFAULT, QA_LIMIT_MAX)
    params.extend([limit, _offset(data)])
    rows = conn.execute(sql, tuple(params)).fetchall()
    return {
        "logs": [_qa_dict(row) for row in rows],
        "viewer": "teacher" if teacher else "student",
    }


def _learning(conn: sqlite3.Connection, p: dict[str, Any],
              data: dict[str, Any]) -> dict[str, Any]:
    course_id = need_text(data, "course_id", 100)
    require_course(conn, p, course_id, role="any")
    teacher = _is_teacher(conn, p, course_id)

    own_clause = "" if teacher else "AND owner_ref=? "
    scope = (course_id,) if teacher else (course_id,_owner_ref(p))
    kp_rows = conn.execute(
        "SELECT knowledge_point, COUNT(*) AS question_count, "
        "COUNT(DISTINCT owner_ref) AS student_count, MAX(asked_at) AS latest_asked_at "
        "FROM teaching_qa_logs WHERE course_id = ? " + own_clause +
        "GROUP BY knowledge_point ORDER BY question_count DESC, knowledge_point",
        scope,
    ).fetchall()
    knowledge_points = [
        {
            "knowledge_point": row["knowledge_point"],
            "question_count": int(row["question_count"]),
            "student_count": int(row["student_count"]),
            "latest_asked_at": int(row["latest_asked_at"]),
        }
        for row in kp_rows
    ]

    assignment_rows = conn.execute(
        "SELECT id, title, due_at FROM assignments "
        "WHERE course_id = ? AND COALESCE(state, 'published') != 'deleted' "
        "ORDER BY COALESCE(due_at, 0), id",
        (course_id,),
    ).fetchall()
    progress_rows = conn.execute(
        "SELECT p.* FROM teaching_progress p "
        "JOIN assignments a ON a.id = p.assignment_id "
        "WHERE p.course_id = ? AND COALESCE(a.state, 'published') != 'deleted' "
        + own_clause + "ORDER BY p.assignment_id, p.updated_at, p.owner_ref",
        scope,
    ).fetchall()
    by_assignment: dict[str, list[sqlite3.Row]] = {}
    for row in progress_rows:
        by_assignment.setdefault(row["assignment_id"], []).append(row)
    assignments = []
    for row in assignment_rows:
        if not teacher:
            try:
                require_assignment(conn, p, row["id"], role="student")
            except Problem as exc:
                if exc.status == 404:
                    continue
                raise
        items = by_assignment.get(row["id"], [])
        stage_counts = {"started": 0, "edited": 0, "packed": 0}
        for item in items:
            stage_counts[item["stage"]] += 1
        assignments.append({
            "assignment_id": row["id"],
            "title": row["title"],
            "due_at": int(row["due_at"]) if row["due_at"] is not None else None,
            "student_count": len(items),
            "stage_counts": stage_counts,
            "max_version": max((int(item["version"]) for item in items), default=0),
        })

    qa_by_owner: dict[str, dict[str, Any]] = {}
    owner_rows = conn.execute(
        "SELECT owner_ref, MAX(display_name) AS display_name, COUNT(*) AS qa_count, "
        "MAX(asked_at) AS latest_asked_at FROM teaching_qa_logs "
        "WHERE course_id = ? GROUP BY owner_ref ORDER BY owner_ref",
        (course_id,),
    ).fetchall()
    for row in owner_rows:
        qa_by_owner[row["owner_ref"]] = {
            "owner_ref": row["owner_ref"],
            "display_name": row["display_name"],
            "qa_count": int(row["qa_count"]),
            "latest_asked_at": int(row["latest_asked_at"]),
            "knowledge_points": [],
            "progress": [],
        }
    kp_owner_rows = conn.execute(
        "SELECT owner_ref, knowledge_point, COUNT(*) AS question_count "
        "FROM teaching_qa_logs WHERE course_id = ? "
        "GROUP BY owner_ref, knowledge_point ORDER BY owner_ref, question_count DESC, knowledge_point",
        (course_id,),
    ).fetchall()
    for row in kp_owner_rows:
        student = qa_by_owner.get(row["owner_ref"])
        if student is not None:
            student["knowledge_points"].append({
                "knowledge_point": row["knowledge_point"],
                "question_count": int(row["question_count"]),
            })
    for row in progress_rows:
        student = qa_by_owner.setdefault(row["owner_ref"], {
            "owner_ref":row["owner_ref"], "display_name":row["display_name"], "qa_count":0,
            "latest_asked_at":None, "knowledge_points":[], "progress":[]})
        student["progress"].append({
            "assignment_id": row["assignment_id"],
            "version": int(row["version"]),
            "stage": row["stage"],
            "updated_at": int(row["updated_at"]),
        })

    result: dict[str, Any] = {
        "viewer": "teacher" if teacher else "student",
        "advisory": True,
        "knowledge_points": knowledge_points,
        "assignments": assignments,
    }
    if teacher:
        result["students"] = [qa_by_owner[key] for key in sorted(qa_by_owner)]
    else:
        owner_ref = _owner_ref(p)
        own = qa_by_owner.get(owner_ref)
        if own is None:
            for row in progress_rows:
                if row["owner_ref"] == owner_ref:
                    own = {
                        "owner_ref": owner_ref,
                        "display_name": row["display_name"],
                        "qa_count": 0,
                        "latest_asked_at": None,
                        "knowledge_points": [],
                        "progress": [],
                    }
                    break
        if own is None:
            own = {
                "owner_ref": owner_ref,
                "display_name": _display_name(conn, p),
                "qa_count": 0,
                "latest_asked_at": None,
                "knowledge_points": [],
                "progress": [],
            }
        else:
            own = dict(own)
            own["knowledge_points"] = list(own["knowledge_points"])
            own["progress"] = list(own["progress"])
        result["self"] = own
    return result


def _version(data: dict[str, Any]) -> int:
    value = data.get("version")
    if isinstance(value, bool) or not isinstance(value, int):
        raise Problem(400, "version 必须是正整数")
    if value < 1 or value > 1_000_000_000:
        raise Problem(400, "version 必须是正整数")
    return value


def _progress(conn: sqlite3.Connection, p: dict[str, Any],
              data: dict[str, Any]) -> dict[str, Any]:
    assignment_id = need_text(data, "assignment_id", 100)
    request_id = need_text(data, "request_id", 100)
    version = _version(data)
    stage = data.get("stage")
    if not isinstance(stage, str) or stage not in STAGE_RANK:
        raise Problem(400, "stage 必须是 started/edited/packed")
    assignment = require_assignment(conn, p, assignment_id, role="student", write=True)
    if "state" in assignment.keys() and assignment["state"] not in (None, "published"):
        raise Problem(404, "作业不存在")
    owner_ref = _owner_ref(p)
    display_name = _display_name(conn, p)

    row = conn.execute(
        "SELECT * FROM teaching_progress WHERE assignment_id = ? AND owner_ref = ?",
        (assignment_id, owner_ref),
    ).fetchone()
    updated = False
    if row is None:
        progress_id = new_id("prg")
        conn.execute(
            "INSERT INTO teaching_progress "
            "(id, org_id, course_id, assignment_id, owner_ref, display_name, "
            " request_id, version, stage, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (progress_id, assignment["org_id"], assignment["course_id"], assignment_id,
             owner_ref, display_name, request_id, version, stage, now()),
        )
        updated = True
    else:
        advanced = version > int(row["version"]) or (
            version == int(row["version"])
            and STAGE_RANK[stage] > STAGE_RANK[row["stage"]]
        )
        if advanced:
            conn.execute(
                "UPDATE teaching_progress SET display_name = ?, request_id = ?, "
                "version = ?, stage = ?, updated_at = ? WHERE id = ?",
                (display_name, request_id, version, stage, now(), row["id"]),
            )
            updated = True

    current = conn.execute(
        "SELECT * FROM teaching_progress WHERE assignment_id = ? AND owner_ref = ?",
        (assignment_id, owner_ref),
    ).fetchone()
    if current is None:
        raise Problem(500, "进度写入失败")
    return {"progress": _progress_dict(current), "updated": updated}


def _progress_list(conn: sqlite3.Connection, p: dict[str, Any],
                   data: dict[str, Any]) -> dict[str, Any]:
    course_id = need_text(data, "course_id", 100)
    require_course(conn, p, course_id, role="any")
    teacher = _is_teacher(conn, p, course_id)
    sql = (
        "SELECT tp.*, a.title FROM teaching_progress tp "
        "JOIN assignments a ON a.id = tp.assignment_id "
        "WHERE tp.course_id = ? AND COALESCE(a.state, 'published') != 'deleted'"
    )
    params: list[Any] = [course_id]
    if not teacher:
        sql += " AND tp.owner_ref = ?"
        params.append(_owner_ref(p))
    else:
        owner_filter = _optional_text(data, "owner_ref", 100)
        if owner_filter:
            sql += " AND tp.owner_ref = ?"
            params.append(owner_filter)
    assignment_id = _optional_text(data, "assignment_id", 100)
    if assignment_id:
        require_assignment(conn, p, assignment_id, role="any")
        sql += " AND tp.assignment_id = ?"
        params.append(assignment_id)
    sql += " ORDER BY tp.updated_at DESC, tp.assignment_id, tp.owner_ref LIMIT ? OFFSET ?"
    limit = _positive_int(data, "limit", PROGRESS_LIMIT_DEFAULT, PROGRESS_LIMIT_MAX)
    params.extend([limit, _offset(data)])
    rows = conn.execute(sql, tuple(params)).fetchall()
    return {
        "progress": [
            {
                "assignment_id": row["assignment_id"],
                "title": row["title"],
                "owner_ref": row["owner_ref"],
                "display_name": row["display_name"],
                "version": int(row["version"]),
                "stage": row["stage"],
                "updated_at": int(row["updated_at"]),
            }
            for row in rows
        ],
        "viewer": "teacher" if teacher else "student",
    }
