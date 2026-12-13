"""Shared course authority. Membership and qualification are checked on every request."""
import json
import os
from pathlib import Path
import secrets
import time

import authz


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def now():
    return int(time.time())


def data_root():
    return Path(os.getenv("DEMO_DB", Path(__file__).with_name("demo-backend.sqlite"))).resolve().parent / "teaching"


def new_id(prefix):
    return prefix + secrets.token_hex(12)


def need_text(data, key, limit=200):
    value = data.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise Problem(400, f"{key} 缺失或长度不合法")
    return value.strip()


def require_active(conn, p):
    if p["role"] == authz.PLATFORM_ADMIN:
        return
    row = conn.execute("""
        SELECT m.role, m.admission_status FROM org_memberships m
        JOIN users u ON u.id=m.user_id AND u.disabled_at IS NULL
        JOIN organizations o ON o.id=m.org_id AND o.status='active'
        WHERE m.org_id=? AND m.user_id=? AND m.left_at IS NULL
    """, (p["org_id"], p["user_id"])).fetchone()
    if not row or row["role"] != p["role"] or row["admission_status"] != "active":
        raise Problem(403, "当前账号未获学校准入")


def qualified(conn, org_id, user_id):
    return bool(conn.execute("""
        SELECT 1 FROM teacher_qualifications q
        JOIN org_memberships m ON m.user_id=q.user_id AND m.org_id=q.org_id
        JOIN users u ON u.id=q.user_id
        WHERE q.org_id=? AND q.user_id=? AND q.status='active'
        AND m.role IN ('org_member','org_operator','org_admin')
        AND m.admission_status='active' AND m.left_at IS NULL AND u.disabled_at IS NULL
    """, (org_id, user_id)).fetchone())


def is_teacher(conn, p, course_id):
    return p["role"] != authz.PLATFORM_ADMIN and qualified(conn, p["org_id"], p["user_id"]) and bool(
        conn.execute("SELECT 1 FROM course_teachers WHERE course_id=? AND user_id=?",
                     (course_id, p["user_id"])).fetchone())


def require_course(conn, p, course_id, role="any", write=False):
    if not isinstance(course_id, str):
        raise Problem(400, "缺少教学班")
    c = conn.execute("SELECT * FROM courses WHERE id=? AND org_id=? AND teaching=1",
                     (course_id, p["org_id"])).fetchone()
    if not c:
        raise Problem(404, "教学班不存在")
    teacher = role in ("any", "teacher") and is_teacher(conn, p, course_id)
    student = role in ("any", "student") and p["role"] == authz.ORG_MEMBER and conn.execute(
        "SELECT 1 FROM course_members WHERE course_id=? AND owner_ref=?",
        (course_id, p["owner_ref"])).fetchone()
    if not (teacher or student):
        raise Problem(403, "没有该班级的操作权限")
    if write and c["archived"]:
        raise Problem(409, "教学班已归档")
    return c


def require_assignment(conn, p, assignment_id, role="any", write=False):
    if not isinstance(assignment_id, str):
        raise Problem(400, "缺少作业编号")
    a = conn.execute("""SELECT * FROM assignments WHERE id=? AND org_id=?
        AND course_id IS NOT NULL AND state IN ('published','draft')""",
        (assignment_id, p["org_id"])).fetchone()
    if not a:
        raise Problem(404, "作业不存在")
    require_course(conn, p, a["course_id"], role, write)
    if role == "student" or not is_teacher(conn, p, a["course_id"]):
        if a["state"] != "published" or (a["audience"] == "selected" and not conn.execute(
                "SELECT 1 FROM assignment_targets WHERE assignment_id=? AND owner_ref=?",
                (assignment_id, p["owner_ref"])).fetchone()):
            raise Problem(404, "作业不存在")
    return a


def migrate(conn):
    # Legacy courses remain demo-only. Only this release's create path opts into teaching.
    for table, definitions in {
        "courses": ("teaching INTEGER NOT NULL DEFAULT 0", "archived INTEGER NOT NULL DEFAULT 0",
                    "join_open INTEGER NOT NULL DEFAULT 1"),
        "assignments": ("course_id TEXT", "state TEXT NOT NULL DEFAULT 'draft'",
                        "audience TEXT NOT NULL DEFAULT 'all'", "attachments TEXT NOT NULL DEFAULT '[]'")
    }.items():
        cols = {r[1] for r in conn.execute("PRAGMA table_info(" + table + ")")}
        for definition in definitions:
            if definition.split()[0] not in cols:
                conn.execute("ALTER TABLE " + table + " ADD COLUMN " + definition)
    conn.execute("""CREATE TABLE IF NOT EXISTS teacher_qualifications(
        org_id TEXT, user_id TEXT, status TEXT NOT NULL, actor_id TEXT, updated_at INTEGER,
        PRIMARY KEY(org_id,user_id))""")
    conn.execute("""CREATE TABLE IF NOT EXISTS course_teachers(
        course_id TEXT, user_id TEXT, PRIMARY KEY(course_id,user_id))""")
    conn.execute("""CREATE TABLE IF NOT EXISTS assignment_targets(
        assignment_id TEXT, owner_ref TEXT, PRIMARY KEY(assignment_id,owner_ref))""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_assignments_class ON assignments(course_id,state)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_teaching_teacher ON course_teachers(user_id,course_id)")
    conn.execute("""CREATE TABLE IF NOT EXISTS teaching_receipts(
        org_id TEXT, actor_id TEXT, action TEXT, request_id TEXT, digest TEXT, response TEXT,
        PRIMARY KEY(org_id,actor_id,action,request_id))""")
