"""teaching_learning 的独立测试：临时 SQLite + 真实 teaching_core 权限内核。"""
import sqlite3
import unittest

import authz
import teaching_core
import teaching_learning

Problem = teaching_core.Problem


def make_db():
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("CREATE TABLE organizations (id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active')")
    conn.execute("CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, disabled_at REAL)")
    conn.execute(
        "CREATE TABLE org_memberships (org_id TEXT, user_id TEXT, role TEXT, admission_status TEXT, "
        "left_at REAL, PRIMARY KEY (org_id, user_id))")
    conn.execute(
        "CREATE TABLE students (owner_ref TEXT PRIMARY KEY, user_id TEXT, mode TEXT NOT NULL DEFAULT 'campus')")
    conn.execute(
        "CREATE TABLE courses (id TEXT PRIMARY KEY, org_id TEXT, code TEXT, join_code TEXT, name TEXT, "
        "term TEXT, kb_scope TEXT, teacher_id TEXT, created_at INTEGER)")
    conn.execute(
        "CREATE TABLE course_members (course_id TEXT, owner_ref TEXT, PRIMARY KEY (course_id, owner_ref))")
    conn.execute(
        "CREATE TABLE assignments (id TEXT PRIMARY KEY, org_id TEXT, title TEXT, description TEXT, "
        "rubric_config TEXT, due_at INTEGER, created_by TEXT, created_at INTEGER)")
    teaching_core.migrate(conn)
    teaching_learning.migrate(conn)
    conn.execute("INSERT INTO organizations (id) VALUES ('o1')")
    for user_id, name in (("u-teach", "张老师"), ("u-other", "别班老师"), ("u1", "学生甲"),
                          ("u2", "学生乙"), ("u3", "别班学生")):
        conn.execute("INSERT INTO users (id, display_name) VALUES (?, ?)", (user_id, name))
    for user_id, role in (("u-teach", authz.ORG_OPERATOR), ("u-other", authz.ORG_OPERATOR),
                          ("u1", authz.ORG_MEMBER), ("u2", authz.ORG_MEMBER),
                          ("u3", authz.ORG_MEMBER)):
        conn.execute(
            "INSERT INTO org_memberships (org_id, user_id, role, admission_status) "
            "VALUES ('o1', ?, ?, 'active')", (user_id, role))
    conn.execute("INSERT INTO students (owner_ref, user_id) VALUES ('s1', 'u1')")
    conn.execute("INSERT INTO students (owner_ref, user_id) VALUES ('s2', 'u2')")
    conn.execute("INSERT INTO students (owner_ref, user_id) VALUES ('s3', 'u3')")
    for user_id in ("u-teach", "u-other"):
        conn.execute(
            "INSERT INTO teacher_qualifications (org_id, user_id, status) VALUES ('o1', ?, 'active')",
            (user_id,))
    conn.execute(
        "INSERT INTO courses (id, org_id, code, join_code, name, term, teacher_id, created_at, teaching) "
        "VALUES ('c1', 'o1', 'CS1', 'AAAAAA', '课程一', '2026秋', 'u-teach', 1, 1)")
    conn.execute(
        "INSERT INTO courses (id, org_id, code, join_code, name, term, teacher_id, created_at, teaching) "
        "VALUES ('c2', 'o1', 'CS2', 'BBBBBB', '课程二', '2026秋', 'u-other', 1, 1)")
    conn.execute("INSERT INTO course_teachers VALUES ('c1', 'u-teach')")
    conn.execute("INSERT INTO course_teachers VALUES ('c2', 'u-other')")
    conn.execute("INSERT INTO course_members VALUES ('c1', 's1')")
    conn.execute("INSERT INTO course_members VALUES ('c1', 's2')")
    conn.execute("INSERT INTO course_members VALUES ('c2', 's3')")
    conn.execute(
        "INSERT INTO assignments (id, org_id, title, course_id, state) "
        "VALUES ('a1', 'o1', '作业一', 'c1', 'published')")
    conn.execute(
        "INSERT INTO assignments (id, org_id, title, course_id, state, audience) "
        "VALUES ('a2', 'o1', '作业二', 'c1', 'published', 'selected')")
    conn.execute(
        "INSERT INTO assignments (id, org_id, title, course_id, state) "
        "VALUES ('a3', 'o1', '别班作业', 'c2', 'published')")
    conn.execute("INSERT INTO assignment_targets VALUES ('a2', 's1')")
    conn.commit()
    return conn


TEACHER = {"user_id": "u-teach", "org_id": "o1", "role": authz.ORG_OPERATOR, "display_name": "张老师"}
S1 = {"user_id": "u1", "owner_ref": "s1", "org_id": "o1", "role": "org_member", "display_name": "学生甲"}
S2 = {"user_id": "u2", "owner_ref": "s2", "org_id": "o1", "role": "org_member", "display_name": "学生乙"}
S3 = {"user_id": "u3", "owner_ref": "s3", "org_id": "o1", "role": "org_member", "display_name": "别班学生"}


def call(conn, p, action, **data):
    return teaching_learning.handle(conn, p, action, data)


def qa_log(conn, p, request_id="r1", question="指针为什么越界", summary="检查数组边界", kp="数组边界", course_id="c1"):
    return call(conn, p, "qa-log", course_id=course_id, request_id=request_id,
                question=question, answer_summary=summary, knowledge_point=kp)


def progress(conn, p, version, stage, request_id=None, assignment_id="a1"):
    return call(conn, p, "progress", assignment_id=assignment_id,
                request_id=request_id or "p-%s-%s" % (version, stage),
                version=version, stage=stage)


class TeachingLearningTests(unittest.TestCase):
    def setUp(self):
        self.conn = make_db()
        self.addCleanup(self.conn.close)

    def assertProblem(self, status, fn):
        with self.assertRaises(Problem) as ctx:
            fn()
        self.assertEqual(ctx.exception.status, status)

    def test_migrate_is_idempotent_and_keeps_rows(self):
        self.conn.execute("INSERT INTO users (id, display_name) VALUES ('u-teach2', '李老师')")
        self.conn.execute(
            "INSERT INTO org_memberships (org_id, user_id, role, admission_status) "
            "VALUES ('o1', 'u-teach2', 'org_operator', 'active')")
        self.conn.execute(
            "INSERT INTO teacher_qualifications (org_id, user_id, status) "
            "VALUES ('o1', 'u-teach2', 'active')")
        self.conn.execute("INSERT INTO course_teachers VALUES ('c1', 'u-teach2')")
        qa_log(self.conn, S1)
        progress(self.conn, S1, 1, "started")
        teaching_learning.migrate(self.conn)
        teaching_learning.migrate(self.conn)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM teaching_qa_logs").fetchone()[0], 1)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM teaching_progress").fetchone()[0], 1)
        # 再次 migrate 不能清空或重建已有记录
        self.assertEqual(qa_log(self.conn, S1)["log"]["id"],
                         self.conn.execute("SELECT id FROM teaching_qa_logs").fetchone()[0])

    def test_qa_log_is_idempotent_and_never_overwrites(self):
        first = qa_log(self.conn, S1, question="第一次问题", summary="第一次摘要")
        second = qa_log(self.conn, S1, question="被忽略的新问题", summary="被忽略的新摘要")
        self.assertFalse(first["duplicate"])
        self.assertTrue(second["duplicate"])
        self.assertEqual(first["log"]["id"], second["log"]["id"])
        self.assertEqual(second["log"]["question"], "第一次问题")
        self.assertEqual(second["log"]["answer_summary"], "第一次摘要")
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM teaching_qa_logs").fetchone()[0], 1)

    def test_qa_log_stores_summary_only_and_rejects_missing_fields(self):
        result = qa_log(self.conn, S1)
        columns = set(result["log"])
        self.assertEqual(columns, {"id", "course_id", "owner_ref", "display_name", "question",
                                   "answer_summary", "knowledge_point", "asked_at"})
        for key in ("code", "dialogue", "content", "workspace"):
            self.assertNotIn(key, columns)
        self.assertProblem(400, lambda: call(self.conn, S1, "qa-log", course_id="c1",
                                             request_id="x", question="q",
                                             answer_summary="a", knowledge_point=""))

    def test_qa_write_requires_enrolled_student_and_unarchived_course(self):
        self.assertProblem(403, lambda: qa_log(self.conn, TEACHER, "tr1"))
        self.assertProblem(403, lambda: qa_log(self.conn, S3, "tr2"))
        self.conn.execute("UPDATE courses SET archived = 1 WHERE id = 'c1'")
        self.assertProblem(409, lambda: qa_log(self.conn, S1, "tr3"))

    def test_qa_logs_teacher_sees_course_all_students_see_only_self(self):
        qa_log(self.conn, S1, "r1", question="甲的问题")
        qa_log(self.conn, S2, "r2", question="乙的问题")
        qa_log(self.conn, S3, "r3", question="别班的问题", course_id="c2")
        teacher_logs = call(self.conn, TEACHER, "qa-logs", course_id="c1")
        self.assertEqual(teacher_logs["viewer"], "teacher")
        self.assertEqual({row["owner_ref"] for row in teacher_logs["logs"]}, {"s1", "s2"})
        filtered = call(self.conn, TEACHER, "qa-logs", course_id="c1", owner_ref="s2")
        self.assertEqual([row["owner_ref"] for row in filtered["logs"]], ["s2"])
        student_logs = call(self.conn, S1, "qa-logs", course_id="c1")
        self.assertEqual(student_logs["viewer"], "student")
        self.assertEqual([row["question"] for row in student_logs["logs"]], ["甲的问题"])
        # 学生传 owner_ref 不能越权看别人
        spoof = call(self.conn, S1, "qa-logs", course_id="c1", owner_ref="s2")
        self.assertEqual([row["owner_ref"] for row in spoof["logs"]], ["s1"])
        self.assertProblem(403, lambda: call(self.conn, S3, "qa-logs", course_id="c1"))

    def test_learning_is_real_empty_and_scoped_by_role(self):
        empty = call(self.conn, TEACHER, "learning", course_id="c1")
        self.assertEqual(empty["knowledge_points"], [])
        self.assertEqual([row["assignment_id"] for row in empty["assignments"]], ["a1", "a2"])
        self.assertEqual(empty["students"], [])
        self.assertTrue(empty["advisory"])

        qa_log(self.conn, S1, "k1", kp="数组边界")
        qa_log(self.conn, S2, "k2", kp="数组边界")
        qa_log(self.conn, S2, "k3", kp="内存释放")
        progress(self.conn, S1, 1, "started")
        teacher_view = call(self.conn, TEACHER, "learning", course_id="c1")
        self.assertEqual(teacher_view["knowledge_points"][0]["knowledge_point"], "数组边界")
        self.assertEqual(teacher_view["knowledge_points"][0]["question_count"], 2)
        self.assertEqual(teacher_view["knowledge_points"][0]["student_count"], 2)
        self.assertEqual({row["owner_ref"] for row in teacher_view["students"]}, {"s1", "s2"})
        self.assertEqual(teacher_view["assignments"][0]["stage_counts"]["started"], 1)
        self.assertNotIn("score", str(teacher_view).lower())

        student_view = call(self.conn, S1, "learning", course_id="c1")
        self.assertNotIn("students", student_view)
        self.assertEqual(student_view["self"]["owner_ref"], "s1")
        self.assertEqual(student_view["self"]["qa_count"], 1)
        self.assertNotIn("s2", str(student_view))
        self.assertProblem(403, lambda: call(self.conn, S3, "learning", course_id="c1"))

    def test_progress_monotonic_and_retry_safe(self):
        first = progress(self.conn, S1, 1, "started")
        self.assertTrue(first["updated"])
        later = progress(self.conn, S1, 2, "edited")
        self.assertTrue(later["updated"])
        packed = progress(self.conn, S1, 3, "packed")
        self.assertEqual((packed["progress"]["version"], packed["progress"]["stage"]), (3, "packed"))

        stale = progress(self.conn, S1, 2, "edited")
        self.assertFalse(stale["updated"])
        self.assertEqual((stale["progress"]["version"], stale["progress"]["stage"]), (3, "packed"))
        same_version_back = progress(self.conn, S1, 3, "started")
        self.assertFalse(same_version_back["updated"])
        self.assertEqual(same_version_back["progress"]["stage"], "packed")
        same = progress(self.conn, S1, 3, "packed")
        self.assertFalse(same["updated"])

        new_version = progress(self.conn, S1, 4, "started")
        self.assertTrue(new_version["updated"])
        self.assertEqual((new_version["progress"]["version"], new_version["progress"]["stage"]), (4, "started"))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM teaching_progress").fetchone()[0], 1)

    def test_progress_requires_targeted_student_and_valid_stage(self):
        self.assertProblem(404, lambda: progress(self.conn, S2, 1, "started", assignment_id="a2"))
        self.assertTrue(progress(self.conn, S1, 1, "started", assignment_id="a2")["updated"])
        self.assertProblem(403, lambda: progress(self.conn, S1, 1, "started", assignment_id="a3"))
        self.assertProblem(400, lambda: progress(self.conn, S1, 0, "started"))
        self.assertProblem(400, lambda: progress(self.conn, S1, 1, "submitted"))
        self.assertProblem(400, lambda: progress(self.conn, S1, "2", "edited"))
        self.assertProblem(403, lambda: progress(self.conn, TEACHER, 1, "started"))

    def test_progress_write_rejected_after_archive_and_deleted_assignment(self):
        self.conn.execute("UPDATE courses SET archived = 1 WHERE id = 'c1'")
        self.assertProblem(409, lambda: progress(self.conn, S1, 2, "edited"))
        self.conn.execute("UPDATE courses SET archived = 0 WHERE id = 'c1'")
        self.conn.execute("UPDATE assignments SET state = 'deleted' WHERE id = 'a1'")
        self.assertProblem(404, lambda: progress(self.conn, S1, 2, "edited"))

    def test_progress_list_roles_and_deleted_assignment_filtering(self):
        progress(self.conn, S1, 1, "started")
        progress(self.conn, S2, 2, "edited")
        progress(self.conn, S1, 1, "started", assignment_id="a2")
        teacher_list = call(self.conn, TEACHER, "progress-list", course_id="c1")
        self.assertEqual(teacher_list["viewer"], "teacher")
        self.assertEqual({row["owner_ref"] for row in teacher_list["progress"]}, {"s1", "s2"})
        only_s1 = call(self.conn, TEACHER, "progress-list", course_id="c1", owner_ref="s1")
        self.assertEqual({row["owner_ref"] for row in only_s1["progress"]}, {"s1"})
        student_list = call(self.conn, S2, "progress-list", course_id="c1")
        self.assertEqual([row["owner_ref"] for row in student_list["progress"]], ["s2"])
        spoof = call(self.conn, S2, "progress-list", course_id="c1", owner_ref="s1")
        self.assertEqual([row["owner_ref"] for row in spoof["progress"]], ["s2"])
        self.assertEqual(len(call(self.conn, S1, "progress-list", course_id="c1",
                                  assignment_id="a2")["progress"]), 1)
        self.assertProblem(403, lambda: call(self.conn, S1, "progress-list", course_id="c1",
                                             assignment_id="a3"))
        self.conn.execute("UPDATE assignments SET state = 'deleted' WHERE id = 'a1'")
        remaining = call(self.conn, TEACHER, "progress-list", course_id="c1")["progress"]
        self.assertEqual({row["assignment_id"] for row in remaining}, {"a2"})
        self.assertProblem(403, lambda: call(self.conn, S3, "progress-list", course_id="c1"))

    def test_unknown_action_and_bad_payload(self):
        self.assertProblem(404, lambda: teaching_learning.handle(self.conn, S1, "nope", {}))
        self.assertProblem(400, lambda: teaching_learning.handle(self.conn, S1, "qa-logs", []))


if __name__ == "__main__":
    unittest.main()
