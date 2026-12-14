"""Course QA admission, current-snapshot merge and routing regressions."""
import os
import unittest
from unittest.mock import patch

import teaching_api
import teaching_core
import teaching_retrieval
import teaching_usage
from tests import test_teaching_materials as fixtures


def piece(doc, text):
    return dict(doc_id=doc, chunk_id=doc + "-1", title=text, section="", text=text)


class RoutingTests(unittest.TestCase):
    def test_requires_a_missing_topic(self):
        a = piece("a", "如何分配内存，怎么释放内存？")
        b = piece("b", "另一课的文件读写和错误判断")
        rule = teaching_retrieval.reason
        self.assertEqual(rule("如何分配内存，怎么释放内存？", [a], [a, b]), "covered")
        self.assertEqual(rule("如何分配内存，怎么判断文件读写错误？", [a], [a, b]), "compound")
        self.assertEqual(rule("结合两份课件说明", [a], [a, b]), "explicit")
        self.assertEqual(rule("结合两份课件说明", [], [a, b]), "empty")
        self.assertEqual(rule("结合两份课件说明", [a], [a]), "one_document")
        self.assertEqual(rule("跨课件查证", [a, b], [a, b]), "diverse")

    def test_merge_only_authorized_distinct_supplements(self):
        a, b, c = [piece(x, x) for x in "abc"]
        b["embedding"] = b"private"
        merged = teaching_retrieval.merge([a], [a, b, c], ["other", "b-1", "b-1", "c-1"], 2)
        self.assertEqual([x["doc_id"] for x in merged], ["a", "b"])
        self.assertNotIn("embedding", merged[1])


class SnapshotTests(unittest.TestCase):
    setUp = fixtures.MaterialsTests.setUp
    person = fixtures.MaterialsTests.person
    upload = fixtures.MaterialsTests.upload
    run_action = fixtures.MaterialsTests.run_action

    def setup_classroom(self):
        teaching_usage.migrate(self.conn)
        self.a = self.upload("pointer pointer", shared=True)
        self.b = self.upload("memory", shared=True)
        self.private = self.upload("private pointer")
        self.upload("other class pointer", course_id="two", shared=True)
        self.request = dict(course_id="one", query="pointer 跨课件", top_k=3, qa=True)
        self.conn.execute("""INSERT INTO teaching_quota_allocations
            VALUES ('alloc','org','one','student',100,'teacher',1,0)""")
        self.conn.commit()
        env = patch.dict(os.environ, CAMPUS_JEV_API_KEY="mock")
        env.start()
        self.addCleanup(env.stop)

    def test_search_real_dispatch_and_revocation_between_hops(self):
        self.setup_classroom()
        def score(query, rows, authorize):
            self.assertFalse(self.conn.in_transaction)
            self.assertTrue(authorize())
            self.assertEqual({r["doc_id"] for r in rows}, {self.a, self.b})
            picked = next(r["chunk_id"] for r in rows if r["doc_id"] == self.b)
            self.run_action("material-withdraw", doc_id=self.b)
            self.assertFalse(authorize())
            return [picked]
        with patch("teaching_sag.search", side_effect=score) as hook:
            result = teaching_api.dispatch(self.conn, self.s, "search", self.request)
            hook.assert_called_once()
        self.assertEqual([r["doc_id"] for r in result["hits"]], [self.a])
        self.assertFalse(result["supplemented"])

    def test_supplement_uses_current_identifiers_only(self):
        self.setup_classroom()
        def score(query, rows, authorize):
            self.assertTrue(authorize())
            return [next(r["chunk_id"] for r in rows if r["doc_id"] == self.b)]
        with patch("teaching_sag.search", side_effect=score):
            result = teaching_api.dispatch(self.conn, self.s, "search", self.request)
        self.assertTrue(result["supplemented"])
        self.assertEqual([r["doc_id"] for r in result["hits"]], [self.a, self.b])
        self.assertTrue(all("embedding" not in r for r in result["hits"]))

    def test_removing_student_while_scoring_stops_result(self):
        self.setup_classroom()
        def score(query, rows, authorize):
            self.conn.execute("DELETE FROM course_members WHERE owner_ref='student'")
            self.conn.commit()
            authorize()
            self.fail("revoked course")
        with patch("teaching_sag.search", side_effect=score), self.assertRaises(teaching_core.Problem) as err:
            teaching_api.dispatch(self.conn, self.s, "search", self.request)
        self.assertEqual(err.exception.status, 403)

    def test_budget_invalid_arguments_and_non_qa_search(self):
        self.setup_classroom()
        self.conn.execute("DELETE FROM teaching_quota_allocations")
        self.conn.commit()
        with patch("teaching_sag.search") as hook, patch("rag_service.embedding_result", return_value=(None, "keyword-only")) as embed:
            for changes in ({}, {"assignment_id":"a"}, {"top_k":True}, {"qa":"true"}):
                with self.assertRaises(teaching_core.Problem):
                    teaching_api.dispatch(self.conn, self.s, "search", {**self.request, **changes})
            embed.assert_not_called()
            visible = teaching_api.dispatch(self.conn, self.s, "search", {**self.request,"qa":False})
            self.assertNotIn("qa_evidence", visible)
            hook.assert_not_called()
