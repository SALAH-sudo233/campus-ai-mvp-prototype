import sqlite3
import unittest

import authz
import config
from tests.support import DemoServer, register

PILOT = config.PILOT_ORG["id"]


class CourseworkTests(unittest.TestCase):
    def setUp(self):
        self.server = DemoServer({"CAMPUS_COURSEWORK_DEMO":"1", "CAMPUS_EMBED_OFFLINE":"1"})
        self.server.__enter__()
        self.addCleanup(self.server.__exit__, None, None, None)
        self.platform = self.server.admin_token()
        code, self.account = register(self.server, "2024001095")
        self.assertEqual(code, 201, self.account)
        self.token = self.account["token"]
        with sqlite3.connect(self.server.db_path) as conn:
            self.user_id = conn.execute(
                "SELECT user_id FROM students WHERE identity = '2024001095'").fetchone()[0]
            conn.execute(
                "UPDATE org_memberships SET admission_status = 'active' WHERE user_id = ?",
                (self.user_id,))

    def set_role(self, role):
        code, body = self.server.patch(
            "/api/orgs/%s/members/%s" % (PILOT, self.user_id), {"role": role}, self.platform)
        self.assertIn(code, (200, 204), body)

    def test_bootstrap_shape(self):
        self.set_role(authz.ORG_MEMBER)
        code, body = self.server.get("/api/coursework/bootstrap", self.token)
        self.assertEqual(code, 200, body)
        for key in ("availableModels", "behaviorMeta", "platformMeta", "rubricTemplates",
                    "courses", "assignments", "dshSimulatorData", "globalAssistant"):
            self.assertIn(key, body, "bootstrap 缺键 %s" % key)
        self.assertTrue(body.get("live"))

    def test_teacher_creates_course_student_joins(self):
        self.set_role(authz.ORG_OPERATOR)
        code, course = self.server.post("/api/coursework/course", {
            "code": "CS102", "name": "C++ 程序设计", "term": "2026秋",
            "kb_scope": "course:cs-cpp"}, self.token)
        self.assertEqual(code, 200, course)
        self.assertEqual(len(course["join_code"]), 6)
        join_code = course["join_code"]
        # 课程出现在 bootstrap
        code, body = self.server.get("/api/coursework/bootstrap", self.token)
        self.assertTrue(any(c["courseCode"] == join_code for c in body["courses"]))
        # 学生加入
        self.set_role(authz.ORG_MEMBER)
        code, joined = self.server.post("/api/coursework/join", {"join_code": join_code}, self.token)
        self.assertEqual(code, 200, joined)
        self.assertEqual(joined["kb_scope"], "course:cs-cpp")

    def test_student_cannot_create_course(self):
        self.set_role(authz.ORG_MEMBER)
        code, body = self.server.post("/api/coursework/course", {
            "code": "X", "name": "Y"}, self.token)
        self.assertEqual(code, 403, body)

    def test_invalid_join_code_rejected(self):
        self.set_role(authz.ORG_MEMBER)
        code, body = self.server.post("/api/coursework/join", {"join_code": "ZZZZZZ"}, self.token)
        self.assertEqual(code, 404, body)


if __name__ == "__main__":
    unittest.main()
