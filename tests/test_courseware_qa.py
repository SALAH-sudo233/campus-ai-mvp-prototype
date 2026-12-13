import sqlite3
import unittest

import authz
import config
from tests.support import DemoServer, register

PILOT = config.PILOT_ORG["id"]


class CoursewareQaTests(unittest.TestCase):
    def setUp(self):
        self.server = DemoServer({"CAMPUS_COURSEWORK_DEMO":"1", "CAMPUS_EMBED_OFFLINE":"1"})
        self.server.__enter__()
        self.addCleanup(self.server.__exit__, None, None, None)
        self.platform = self.server.admin_token()
        code, self.account = register(self.server, "2024001090")
        self.assertEqual(code, 201, self.account)
        self.token = self.account["token"]
        with sqlite3.connect(self.server.db_path) as conn:
            self.user_id = conn.execute(
                "SELECT user_id FROM students WHERE identity = '2024001090'").fetchone()[0]
            conn.execute(
                "UPDATE org_memberships SET admission_status = 'active' WHERE user_id = ?",
                (self.user_id,))

    def set_role(self, role):
        code, body = self.server.patch(
            "/api/orgs/%s/members/%s" % (PILOT, self.user_id), {"role": role}, self.platform)
        self.assertIn(code, (200, 204), body)

    def test_student_cannot_upload_courseware(self):
        self.set_role(authz.ORG_MEMBER)
        code, body = self.server.post("/api/courseware/upload", {
            "title": "t", "content": "x", "scope": "course:cs-c"}, self.token)
        self.assertEqual(code, 403, body)

    def test_teacher_uploads_courseware_and_chunks_land(self):
        self.set_role(authz.ORG_OPERATOR)
        doc = ("# 内存管理\n\nmalloc 分配堆内存，使用后必须 free，否则内存泄漏。\n"
               "检测可用 valgrind 或 AddressSanitizer。\n")
        code, body = self.server.post("/api/courseware/upload", {
            "title": "内存管理教案", "content": doc,
            "scope": "course:cs-c", "source_path": "courseware/cs-c/memory.md"}, self.token)
        self.assertEqual(code, 200, body)
        self.assertGreaterEqual(body["chunk_count"], 1)
        with sqlite3.connect(self.server.db_path) as conn:
            docs = conn.execute("SELECT scope, title FROM rag_documents").fetchall()
            chunks = conn.execute("SELECT COUNT(*) FROM rag_chunks WHERE scope='course:cs-c'").fetchone()[0]
        self.assertEqual(docs[0][0], "course:cs-c")
        self.assertGreaterEqual(chunks, 1)

    def test_courseware_upload_idempotent(self):
        self.set_role(authz.ORG_OPERATOR)
        doc = "# 标题\n\n一段内容用于测试幂等。\n"
        payload = {"title": "幂等教案", "content": doc, "scope": "course:se"}
        a = self.server.post("/api/courseware/upload", payload, self.token)[1]
        b = self.server.post("/api/courseware/upload", payload, self.token)[1]
        self.assertEqual(a["doc_id"], b["doc_id"])
        self.assertTrue(b["reused"])

    def test_teacher_lists_courseware(self):
        self.set_role(authz.ORG_OPERATOR)
        self.server.post("/api/courseware/upload", {
            "title": "列表教案", "content": "# h\n\n内容。\n", "scope": "course:cs-c"}, self.token)
        code, body = self.server.get("/api/courseware", self.token)
        self.assertEqual(code, 200, body)
        self.assertTrue(any(d["title"] == "列表教案" for d in body["documents"]))

    def test_teacher_dispatches_assignment_student_sees_it(self):
        self.set_role(authz.ORG_OPERATOR)
        code, body = self.server.post("/api/assignment/dispatch", {
            "title": "指针作业", "description": "实现一个动态数组并避免内存泄漏。",
            "kb_scope": "course:cs-c"}, self.token)
        self.assertEqual(code, 200, body)
        asg_id = body["id"]
        self.assertTrue(asg_id.startswith("asg-"))
        code, listing = self.server.get("/api/assignments", self.token)
        self.assertEqual(code, 200, listing)
        dispatched = [a for a in listing["assignments"] if a["id"] == asg_id]
        self.assertEqual(len(dispatched), 1)
        self.assertEqual(dispatched[0]["source"], "dispatched")
        self.assertEqual(dispatched[0]["kb_scope"], "course:cs-c")

    def test_student_cannot_dispatch(self):
        self.set_role(authz.ORG_MEMBER)
        code, body = self.server.post("/api/assignment/dispatch", {
            "title": "x", "description": "y"}, self.token)
        self.assertEqual(code, 403, body)

    def test_past_due_assignment_rejected_on_start(self):
        self.set_role(authz.ORG_OPERATOR)
        code, body = self.server.post("/api/assignment/dispatch", {
            "title": "过期作业", "description": "已经截止。", "due_at": 1}, self.token)
        self.assertEqual(code, 200, body)
        asg_id = body["id"]
        code, started = self.server.post("/api/assignment/start",
                                         {"assignment_id": asg_id}, self.token)
        self.assertEqual(code, 409, started)

    def test_cross_org_assignment_start_blocked(self):
        # 教师布置到本 org
        self.set_role(authz.ORG_OPERATOR)
        code, body = self.server.post("/api/assignment/dispatch", {
            "title": "本组织作业", "description": "内容。", "kb_scope": "course:cs-c"}, self.token)
        self.assertEqual(code, 200, body)
        asg_id = body["id"]
        # 构造另一个 org 的作业行，直接插库，模拟跨组织
        import sqlite3, time, uuid
        other_asg = "asg-" + uuid.uuid4().hex[:12]
        with sqlite3.connect(self.server.db_path) as conn:
            conn.execute("INSERT INTO assignments (id, org_id, title, description, rubric_config, due_at, created_by, created_at) "
                         "VALUES (?,?,?,?,?,?,?,?)",
                         (other_asg, "org-other", "他组织作业", "x", "{}", None, "t-other", int(time.time())))
        # 本 org 学生尝试起跑他组织作业 → 403
        self.set_role(authz.ORG_MEMBER)
        code, started = self.server.post("/api/assignment/start",
                                         {"assignment_id": other_asg}, self.token)
        self.assertEqual(code, 403, started)

    def test_pending_review_student_cannot_start(self):
        # 待复核学生（非 active）不能起跑作业
        self.set_role(authz.ORG_MEMBER)
        code, body = self.server.post("/api/assignment/dispatch", {
            "title": "x", "description": "y"}, self.token)  # 学生无权布置，403 预期
        self.assertEqual(code, 403, body)
        import sqlite3
        with sqlite3.connect(self.server.db_path) as conn:
            conn.execute("UPDATE org_memberships SET admission_status='pending_review' WHERE user_id=?",
                         (self.user_id,))
        code, started = self.server.post("/api/assignment/start",
                                         {"assignment_id": "cs-c-sample"}, self.token)
        self.assertIn(code, (403, 404), started)

    def test_active_student_can_start_builtin_assignment(self):
        # 回归：学生(ORG_MEMBER)必须有 assignments.submit 权限，能对内置样例题起跑。
        self.set_role(authz.ORG_MEMBER)
        code, listing = self.server.get("/api/assignments", self.token)
        self.assertEqual(code, 200, listing)
        builtin = [a for a in listing["assignments"] if a.get("source") == "builtin"]
        if not builtin:
            self.skipTest("无内置样例题")
        code, started = self.server.post("/api/assignment/start",
                                         {"assignment_id": builtin[0]["id"]}, self.token)
        self.assertEqual(code, 200, started)
        self.assertTrue(started.get("attempt_id"))


if __name__ == "__main__":
    unittest.main()
