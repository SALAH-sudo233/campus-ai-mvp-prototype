"""teaching_usage 单元测试：临时 sqlite 库 + 真实 teaching_core 授权。"""
import sqlite3
from unittest import mock
import types
import unittest

import teaching_core
import teaching_usage
from teaching_core import Problem

PLATFORM = {"kind": "platform", "user_id": "admin1", "role": "platform_admin",
            "org_id": None, "owner_ref": None, "admission_status": None}
TEACHER = {"kind": "user", "user_id": "tea1", "role": "org_member", "org_id": "org1",
           "owner_ref": "tea1", "admission_status": "active"}
TEACHER2 = {"kind": "user", "user_id": "tea2", "role": "org_member", "org_id": "org1",
            "owner_ref": "tea2", "admission_status": "active"}
STUDENT = {"kind": "user", "user_id": "stu1", "role": "org_member", "org_id": "org1",
           "owner_ref": "stu1", "admission_status": "active"}
STUDENT2 = {"kind": "user", "user_id": "stu2", "role": "org_member", "org_id": "org1",
            "owner_ref": "stu2", "admission_status": "active"}


def _submission_module():
    module = types.ModuleType("teaching_submissions")
    module.SUBMITTED = set()

    def has_submission(conn, assignment_id, owner_ref):
        return (assignment_id, owner_ref) in module.SUBMITTED

    module.has_submission = has_submission
    return module


SUBMISSIONS = _submission_module()



def _schema(conn):
    conn.executescript("""
        CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, created_at REAL, disabled_at REAL);
        CREATE TABLE organizations (id TEXT PRIMARY KEY, status TEXT, quota_limit INTEGER);
        CREATE TABLE org_memberships (org_id TEXT, user_id TEXT, role TEXT, admission_status TEXT,
                                      external_ref TEXT, left_at REAL, PRIMARY KEY (org_id, user_id));
        CREATE TABLE teacher_qualifications (org_id TEXT, user_id TEXT, status TEXT, actor_id TEXT,
                                             updated_at INTEGER, PRIMARY KEY (org_id, user_id));
        CREATE TABLE courses (id TEXT PRIMARY KEY, org_id TEXT, code TEXT, join_code TEXT, name TEXT,
                              term TEXT, kb_scope TEXT, teacher_id TEXT, created_at INTEGER,
                              teaching INTEGER NOT NULL DEFAULT 1,
                              archived INTEGER NOT NULL DEFAULT 0,
                              join_open INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE course_teachers (course_id TEXT, user_id TEXT, PRIMARY KEY (course_id, user_id));
        CREATE TABLE course_members (id TEXT PRIMARY KEY, course_id TEXT, owner_ref TEXT,
                                     class_label TEXT, joined_at INTEGER, UNIQUE (course_id, owner_ref));
        CREATE TABLE assignments (id TEXT PRIMARY KEY, org_id TEXT, title TEXT, description TEXT,
                                  rubric_config TEXT, due_at INTEGER, created_by TEXT, created_at INTEGER,
                                  course_id TEXT, state TEXT NOT NULL DEFAULT 'draft',
                                  audience TEXT NOT NULL DEFAULT 'all',
                                  attachments TEXT NOT NULL DEFAULT '[]');
        CREATE TABLE assignment_targets (assignment_id TEXT, owner_ref TEXT,
                                          PRIMARY KEY (assignment_id, owner_ref));
        CREATE TABLE students (owner_ref TEXT PRIMARY KEY, user_id TEXT, org_id TEXT,
                               balance INTEGER NOT NULL DEFAULT 0, spent INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_ref TEXT, user_id TEXT,
                             org_id TEXT, title TEXT, amount INTEGER, kind TEXT, request_id TEXT,
                             created_at REAL, UNIQUE (owner_ref, request_id));
    """)


def _conn():
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    _schema(conn)
    conn.execute("INSERT INTO organizations VALUES ('org1', 'active', 100000)")
    conn.execute("INSERT INTO organizations VALUES ('org2', 'active', 100000)")
    for uid in ("admin1", "tea1", "tea2", "stu1", "stu2", "outsider"):
        conn.execute("INSERT INTO users (id, display_name, created_at) VALUES (?, ?, 0)", (uid, uid))
    for uid in ("tea1", "tea2", "stu1", "stu2"):
        conn.execute("INSERT INTO org_memberships VALUES ('org1', ?, 'org_member', 'active', ?, NULL)",
                     (uid, uid))
    conn.execute("INSERT INTO org_memberships VALUES ('org2', 'outsider', 'org_member', 'active', 'outsider', NULL)")
    for uid in ("tea1", "tea2"):
        conn.execute("INSERT INTO teacher_qualifications VALUES ('org1', ?, 'active', 'admin1', 0)", (uid,))
    conn.execute("INSERT INTO courses (id, org_id, teacher_id, teaching) VALUES ('c1', 'org1', 'tea1', 1)")
    conn.execute("INSERT INTO courses (id, org_id, teacher_id, teaching) VALUES ('c2', 'org1', 'tea2', 1)")
    conn.execute("INSERT INTO course_teachers VALUES ('c1', 'tea1')")
    conn.execute("INSERT INTO course_teachers VALUES ('c1', 'tea2')")
    conn.execute("INSERT INTO course_teachers VALUES ('c2', 'tea2')")
    for ref in ("stu1", "stu2"):
        conn.execute("INSERT INTO course_members VALUES ('m-' || ?, 'c1', ?, '', 0)", (ref, ref))
        conn.execute("INSERT INTO students (owner_ref, user_id, org_id) VALUES (?, ?, 'org1')", (ref, ref))
    for ref in ("tea1", "tea2"):
        conn.execute("INSERT INTO students (owner_ref, user_id, org_id) VALUES (?, ?, 'org1')", (ref, ref))
    conn.execute("""INSERT INTO assignments (id, org_id, title, created_by, created_at, course_id, state, audience)
                    VALUES ('a1', 'org1', 'A1', 'tea1', 0, 'c1', 'published', 'all')""")
    conn.execute("""INSERT INTO assignments (id, org_id, title, created_by, created_at, course_id, state, audience)
                    VALUES ('a2', 'org1', 'A2', 'tea1', 0, 'c1', 'published', 'selected')""")
    conn.execute("INSERT INTO assignment_targets VALUES ('a2', 'stu1')")
    teaching_usage.migrate(conn)
    return conn


def _run(conn, p, action, data):
    return teaching_usage.handle(conn, p, action, data)


class PlacementTests(unittest.TestCase):
    def setUp(self):
        self.conn = _conn()
        SUBMISSIONS.SUBMITTED.clear()

    def test_pool_only_platform_and_idempotent(self):
        with self.assertRaises(Problem) as ctx:
            _run(self.conn, TEACHER, "pool", {"course_id": "c1", "total": 5000})
        self.assertEqual(ctx.exception.status, 403)
        first = _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 5000})
        self.assertFalse(first["idempotent"])
        again = _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 5000})
        self.assertTrue(again["idempotent"])
        row = self.conn.execute("SELECT total FROM teaching_pools WHERE course_id = 'c1'").fetchone()
        self.assertEqual(row["total"], 5000)

    def test_pool_respects_org_limit(self):
        self.conn.execute("UPDATE organizations SET quota_limit = 8000 WHERE id = 'org1'")
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 5000})
        with self.assertRaises(Problem) as ctx:
            _run(self.conn, PLATFORM, "pool", {"course_id": "c2", "total": 4000})
        self.assertEqual(ctx.exception.status, 409)
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 6000})
        with self.assertRaises(Problem):
            _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 4000})

    def test_allocate_is_once_and_capped(self):
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 1000})
        _run(self.conn, TEACHER, "allocate", {"course_id": "c1", "owner_ref": "stu1", "amount": 600})
        with self.assertRaises(Problem) as ctx:
            _run(self.conn, TEACHER, "allocate", {"course_id": "c1", "owner_ref": "stu1", "amount": 100})
        self.assertEqual(ctx.exception.status, 409)
        with self.assertRaises(Problem):
            _run(self.conn, TEACHER, "allocate", {"course_id": "c1", "owner_ref": "stu2", "amount": 500})
        with self.assertRaises(Problem) as ctx:
            _run(self.conn, TEACHER, "allocate", {"course_id": "c2", "owner_ref": "stu2", "amount": 100})
        self.assertEqual(ctx.exception.status, 403)

    def test_teacher_quota_only_platform(self):
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 1000})
        with self.assertRaises(Problem):
            _run(self.conn, TEACHER, "allocate", {"course_id": "c1", "owner_ref": "tea2", "amount": 100})
        _run(self.conn, PLATFORM, "allocate", {"course_id": "c1", "owner_ref": "tea2", "amount": 100})
        row = self.conn.execute("SELECT amount FROM teaching_quota_allocations "
                                "WHERE course_id = 'c1' AND owner_ref = 'tea2'").fetchone()
        self.assertEqual(row["amount"], 100)

    def test_co_teacher_has_equal_rights(self):
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 1000})
        result = _run(self.conn, TEACHER2, "budget", {"course_id": "c1"})
        self.assertEqual(result["class"]["total"], 1000)
        _run(self.conn, TEACHER2, "allocate", {"course_id": "c1", "owner_ref": "stu1", "amount": 100})
        with self.assertRaises(Problem):
            _run(self.conn, TEACHER, "budget", {"course_id": "c2"})

    def test_outsider_cannot_allocate(self):
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 1000})
        outsider = dict(STUDENT, user_id="outsider", owner_ref="outsider")
        with self.assertRaises(Problem):
            _run(self.conn, outsider, "allocate", {"course_id": "c1", "owner_ref": "stu1", "amount": 10})


class UsageTests(unittest.TestCase):
    def setUp(self):
        self.conn = _conn()
        SUBMISSIONS.SUBMITTED.clear()
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 1000})

    def test_usage_idempotent_and_overrun_allowed(self):
        _run(self.conn, TEACHER, "allocate", {"course_id": "c1", "owner_ref": "stu1", "amount": 100})
        body = {"course_id": "c1", "request_id": "req-1", "kind": "qa",
                "input_tokens": 70, "output_tokens": 50}
        first = _run(self.conn, STUDENT, "usage", body)
        self.assertEqual(first["usage"]["total_tokens"], 120)
        self.assertEqual(first["personal"]["remaining"], -20)
        again = _run(self.conn, STUDENT, "usage", body)
        self.assertTrue(again["duplicate"])
        count = self.conn.execute("SELECT COUNT(*) AS n FROM teaching_usage_events").fetchone()["n"]
        self.assertEqual(count, 1)
        totals = self.conn.execute(
            "SELECT SUM(input_tokens + output_tokens) AS n FROM teaching_usage_events").fetchone()["n"]
        self.assertEqual(totals, 120)
        with self.assertRaises(Problem) as ctx:
            _run(self.conn, STUDENT, "usage", dict(body, kind="assignment", assignment_id="a1"))
        self.assertEqual(ctx.exception.status, 409)

    def test_usage_rejects_cross_class_and_missing_target(self):
        with self.assertRaises(Problem):
            _run(self.conn, STUDENT, "usage", {"course_id": "c2", "request_id": "r", "kind": "qa",
                                               "input_tokens": 1, "output_tokens": 1})
        with self.assertRaises(Problem):
            _run(self.conn, STUDENT2, "usage", {"course_id": "c1", "request_id": "r2", "kind": "assignment",
                                                "assignment_id": "a2", "input_tokens": 1, "output_tokens": 1})
        self.conn.execute("INSERT INTO users (id, display_name, created_at) VALUES ('stu3', 'stu3', 0)")
        self.conn.execute("INSERT INTO org_memberships VALUES ('org1', 'stu3', 'org_member', 'active', 'stu3', NULL)")
        outsider = dict(STUDENT, user_id="stu3", owner_ref="stu3")
        with self.assertRaises(Problem):
            _run(self.conn, outsider, "usage", {"course_id": "c1", "request_id": "r3",
                                                "kind": "assignment", "assignment_id": "a1",
                                                "input_tokens": 1, "output_tokens": 1})

    def test_usage_kind_rules(self):
        with self.assertRaises(Problem):
            _run(self.conn, STUDENT, "usage", {"course_id": "c1", "request_id": "t", "kind": "teacher",
                                               "input_tokens": 1, "output_tokens": 1})
        _run(self.conn, TEACHER, "usage", {"course_id": "c1", "request_id": "t2", "kind": "teacher",
                                           "input_tokens": 10, "output_tokens": 5})
        with self.assertRaises(Problem):
            _run(self.conn, STUDENT, "usage", {"course_id": "c1", "request_id": "x", "kind": "bad",
                                               "input_tokens": 1, "output_tokens": 1})

    def test_archived_course_reads_but_cannot_write(self):
        self.conn.execute("UPDATE courses SET archived = 1 WHERE id = 'c1'")
        _run(self.conn, STUDENT, "budget", {"course_id": "c1"})
        with self.assertRaises(Problem) as ctx:
            _run(self.conn, STUDENT, "usage", {"course_id": "c1", "request_id": "z", "kind": "qa",
                                               "input_tokens": 1, "output_tokens": 1})
        self.assertEqual(ctx.exception.status, 409)


@mock.patch.dict("sys.modules", {"teaching_submissions": SUBMISSIONS})
class RewardTests(unittest.TestCase):
    def setUp(self):
        self.conn = _conn()
        SUBMISSIONS.SUBMITTED.clear()

    def test_reward_requires_submission_and_pays_once(self):
        with self.assertRaises(Problem):
            _run(self.conn, STUDENT, "reward", {"assignment_id": "a1"})
        SUBMISSIONS.SUBMITTED.add(("a1", "stu1"))
        first = _run(self.conn, STUDENT, "reward", {"assignment_id": "a1"})
        self.assertEqual(first["amount"], 10000)
        self.assertFalse(first["duplicate"])
        self.assertEqual(first["balance"], 10000)
        second = _run(self.conn, STUDENT, "reward", {"assignment_id": "a1"})
        self.assertTrue(second["duplicate"])
        self.assertEqual(second["balance"], 10000)
        ledger = self.conn.execute("SELECT amount FROM ledger WHERE owner_ref = 'stu1'").fetchall()
        self.assertEqual([row["amount"] for row in ledger], [10000])
        with self.assertRaises(Problem):
            _run(self.conn, STUDENT2, "reward", {"assignment_id": "a1"})

    def test_reward_respects_archived(self):
        SUBMISSIONS.SUBMITTED.add(("a1", "stu1"))
        self.conn.execute("UPDATE courses SET archived = 1 WHERE id = 'c1'")
        with self.assertRaises(Problem) as ctx:
            _run(self.conn, STUDENT, "reward", {"assignment_id": "a1"})
        self.assertEqual(ctx.exception.status, 409)


class BudgetTests(unittest.TestCase):
    def setUp(self):
        self.conn = _conn()
        SUBMISSIONS.SUBMITTED.clear()

    def test_student_sees_only_self(self):
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 1000})
        _run(self.conn, TEACHER, "allocate", {"course_id": "c1", "owner_ref": "stu1", "amount": 300})
        _run(self.conn, TEACHER, "allocate", {"course_id": "c1", "owner_ref": "stu2", "amount": 200})
        view = _run(self.conn, STUDENT, "budget", {"course_id": "c1"})
        self.assertEqual(view["role"], "student")
        self.assertEqual(view["personal"]["allocated"], 300)
        self.assertNotIn("members", view)
        teacher_view = _run(self.conn, TEACHER, "budget", {"course_id": "c1"})
        self.assertEqual(teacher_view["class"]["allocated"], 500)
        self.assertEqual(len(teacher_view["members"]), 2)

    def test_check_budget(self):
        with self.assertRaises(Problem) as ctx:
            teaching_usage.check_budget(self.conn, STUDENT, "c1", "qa")
        self.assertEqual(ctx.exception.status, 409)
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 1000})
        _run(self.conn, TEACHER, "allocate", {"course_id": "c1", "owner_ref": "stu1", "amount": 100})
        self.assertEqual(teaching_usage.check_budget(self.conn, STUDENT, "c1", "qa"), 100)
        _run(self.conn, STUDENT, "usage", {"course_id": "c1", "request_id": "q", "kind": "qa",
                                           "input_tokens": 60, "output_tokens": 40})
        with self.assertRaises(Problem) as ctx:
            teaching_usage.check_budget(self.conn, STUDENT, "c1", "qa")
        self.assertEqual(ctx.exception.status, 409)

    def test_platform_budget_view(self):
        _run(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": 1000})
        view = _run(self.conn, PLATFORM, "budget", {"course_id": "c1"})
        self.assertEqual(view["role"], "platform_admin")
        self.assertEqual(view["class"]["remaining"], 1000)


class ValidationTests(unittest.TestCase):
    def setUp(self):
        self.conn = _conn()
        SUBMISSIONS.SUBMITTED.clear()

    def test_bad_input(self):
        with self.assertRaises(Problem):
            teaching_usage.handle(self.conn, STUDENT, "unknown", {})
        with self.assertRaises(Problem):
            teaching_usage.handle(self.conn, PLATFORM, "pool", ["not", "dict"])
        with self.assertRaises(Problem):
            teaching_usage.handle(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": -1})
        with self.assertRaises(Problem):
            teaching_usage.handle(self.conn, PLATFORM, "pool", {"course_id": "c1", "total": True})

    def test_migrate_is_idempotent(self):
        teaching_usage.migrate(self.conn)
        tables = {row["name"] for row in self.conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertTrue({"teaching_pools", "teaching_quota_allocations",
                         "teaching_usage_events", "teaching_rewards"} <= tables)


if __name__ == "__main__":
    unittest.main()
