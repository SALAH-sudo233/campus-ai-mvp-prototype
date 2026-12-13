"""Teaching HTTP actions share the authenticated portal, a connection and one transaction."""
import hashlib
import json
import sqlite3

import db_backend
import authz
import model_routing
import teaching_classes
import teaching_core
import teaching_learning
import teaching_materials
import teaching_submissions
import teaching_usage
from teaching_core import Problem, need_text, now, qualified, require_assignment, require_course

MATERIALS = {"material-upload", "materials", "material-share", "material-withdraw",
             "material-download", "search"}
SUBMISSIONS = {"submit", "receipt", "submissions", "suggest", "grade", "grade-batch", "return", "gradebook"}
USAGE = {"usage", "pool", "budget", "allocate", "reward"}
LEARNING = {"learning", "progress", "progress-list", "qa-log", "qa-logs"}
READ = {"bootstrap", "materials", "material-download", "search", "receipt", "submissions",
        "gradebook", "budget", "learning", "progress-list", "qa-logs", "directory", "roster", "preflight"}


def migrate(conn):
    for module in (teaching_core, teaching_materials, teaching_submissions, teaching_learning, teaching_usage):
        module.migrate(conn)


def bootstrap(conn, p):
    user = {key: p.get(key) for key in ("role", "org_id", "owner_ref", "user_id", "display_name")}
    out = {"user": user, "courses": [], "assignments": [], "live": True, "qaLogsByCourse": {},
           "availableModels": [model_routing.model_for("assignment")], "behaviorMeta": {},
           "platformMeta": {}, "rubricTemplates": [], "dshSimulatorData": {}, "globalAssistant": {}}
    if p["role"] == authz.PLATFORM_ADMIN:
        out["courses"] = [dict(c) for c in conn.execute(
            "SELECT id,org_id,name,term,archived FROM courses WHERE teaching=1 ORDER BY name")]
        for c in out["courses"]:
            c["teachers"] = [dict(t) for t in conn.execute("""SELECT s.owner_ref,u.display_name
                FROM course_teachers t JOIN students s ON s.user_id=t.user_id AND s.org_id=?
                JOIN users u ON u.id=t.user_id WHERE t.course_id=?""", (c["org_id"], c["id"]))]
        return out
    org, uid = p["org_id"], p["user_id"]
    q = conn.execute("SELECT status FROM teacher_qualifications WHERE org_id=? AND user_id=?", (org, uid)).fetchone()
    user["qualification"] = q[0] if q else None
    teacher = qualified(conn, org, uid)
    courses = conn.execute("""SELECT c.*, t.user_id IS NOT NULL AS is_teacher,
        (SELECT count(*) FROM course_members WHERE course_id=c.id) AS joined_count
        FROM courses c LEFT JOIN course_teachers t ON t.course_id=c.id AND t.user_id=? AND ?
        LEFT JOIN course_members m ON m.course_id=c.id AND m.owner_ref=? AND ?
        WHERE c.org_id=? AND c.teaching=1 AND (t.user_id IS NOT NULL OR m.id IS NOT NULL)
        ORDER BY archived,created_at DESC,c.id""",
        (uid, teacher, p["owner_ref"], p["role"] == authz.ORG_MEMBER, org))
    for row in courses:
        c = {k: row[k] for k in ("id","name","term","is_teacher","archived","joined_count")}
        if c["is_teacher"]:
            c.update(join_open=row["join_open"], join_code=row["join_code"])
        out["courses"].append(c)
        assignments = conn.execute("""SELECT * FROM assignments a
            WHERE a.org_id=? AND a.course_id=? AND a.state!='deleted' AND
            (? OR (a.state='published' AND (a.audience='all' OR EXISTS
            (SELECT 1 FROM assignment_targets WHERE assignment_id=a.id AND owner_ref=?))))
            ORDER BY a.created_at DESC,a.id""", (org, c["id"], c["is_teacher"], p["owner_ref"]))
        for a in assignments:
            task = {k: a[k] for k in ("id","course_id","title","description","state","due_at")}
            task["attachments"] = json.loads(a["attachments"])
            if c["is_teacher"]:
                task["rubric"] = json.loads(a["rubric_config"])
                if a["audience"] == "selected":
                    task["targets"] = [r[0] for r in conn.execute(
                        "SELECT owner_ref FROM assignment_targets WHERE assignment_id=?", (a["id"],))]
            out["assignments"].append(task)
    return out


def preflight(conn, p, data):
    cid = need_text(data, "course_id")
    kind = need_text(data, "kind")
    require_course(conn, p, cid, "teacher" if kind == "teacher" else "student", write=True)
    if kind == "assignment":
        a = require_assignment(conn, p, need_text(data, "assignment_id"), "student", True)
        if a["course_id"] != cid:
            raise Problem(404, "班级与作业不匹配")
        if a["due_at"] is not None and a["due_at"] <= now():
            raise Problem(409, "已截止")
    remaining = teaching_usage.check_budget(conn, p, cid, kind)
    purpose = {"qa": "qa_answer", "teacher": "problem_gen", "assignment": "assignment"}[kind]
    return {"ok": True, "remaining": remaining, "model": model_routing.model_for(purpose),
            "attachments": teaching_materials.pinned_context(conn, a) if kind == "assignment" else [],
            "server_time": now(), "purpose": purpose}


def _execute(conn, p, action, data, prepared):
    if action == "bootstrap":
        return bootstrap(conn, p)
    if action == "preflight":
        return preflight(conn, p, data)
    if action in MATERIALS:
        return teaching_materials.handle(conn, p, action, data, prepared)
    if action in SUBMISSIONS:
        return teaching_submissions.handle(conn, p, action, data)
    if action in USAGE:
        return teaching_usage.handle(conn, p, action, data)
    if action in LEARNING:
        return teaching_learning.handle(conn, p, action, data)
    return teaching_classes.handle(conn, p, action, data)


def dispatch(conn, p, action, data):
    if p["role"] == authz.PLATFORM_ADMIN and action not in {"pool","allocate","budget","bootstrap"}:
        raise Problem(403, "平台管理身份没有教学权限")
    if p.get("demo") and action not in READ:
        raise Problem(403, "演示账号不写入正式教学记录")
    prepared = None
    if action in ("material-upload", "search"):
        teaching_core.require_active(conn, p)
        prepared = teaching_materials.prepare(conn, p, action, data)
    try:
        if (isinstance(conn, db_backend.Postgres) and p.get("owner_ref") and
                action in {"progress", "usage", "qa-log", "submit", "reward", "join"}):
            conn.begin_member_write(p["owner_ref"])
        else:
            conn.execute("BEGIN" if action in READ else "BEGIN IMMEDIATE")
        teaching_core.require_active(conn, p)
        # Retry only metadata writes here. File submissions and usage have their own receipts.
        receipt = None
        if action in ("course", "publish") and "request_id" in data:
            receipt = (p["org_id"], p["user_id"], action, need_text(data, "request_id"))
            digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
            row = conn.execute("""SELECT digest,response FROM teaching_receipts
                WHERE org_id=? AND actor_id=? AND action=? AND request_id=?""", receipt).fetchone()
            if row:
                if row["digest"] != digest:
                    raise Problem(409, "请勿复用不同操作的请求编号")
                saved = json.loads(row["response"])
                require_course(conn, p, saved.get("course_id", saved["id"]), "teacher")
                conn.commit()
                return saved
        result = _execute(conn, p, action, data, prepared)
        if action == "submissions" and result["submissions"]:
            a = require_assignment(conn, p, data["assignment_id"])
            if teaching_core.is_teacher(conn, p, a["course_id"]):
                roster = teaching_classes.handle(conn,p,"roster",{"course_id":a["course_id"]})
                names = {r["owner_ref"]:r for r in roster["students"]}
                for item in result["submissions"]:
                    member = names.get(item["owner_ref"], {})
                    item.update(display_name=member.get("display_name"), student_id=member.get("student_id"))
        if receipt:
            conn.execute("INSERT INTO teaching_receipts VALUES(?,?,?,?,?,?)",
                         (*receipt, digest, json.dumps(result)))
        conn.commit()
        return result
    except Exception:
        conn.rollback()
        raise
