"""QA entrypoint regressions with injected platform and model; no services."""
import copy
import json
import tempfile
import unittest
from unittest import mock

from campus_local import LocalClient, LocalError, LocalStore
from tests.test_campus_local import FAKE_KEY, Platform


class HybridPlatform(Platform):
    def __init__(self):
        super().__init__()
        self.materials = [dict(id="d1", version=1, shared=True,
                               withdrawn=False, is_current=True)]
        self.context = {"qa_evidence": True, "hits": [dict(
            doc_id="d1", version=1, chunk_id="h1", chunk_index=0,
            text="已授权的栈讲义片段", title="栈", location="第 1 页")]}
        self.material_reads = 0
        self.on_materials = None
        self.on_usage = None
        self.fail_log = False

    def post(self, action, data):
        if action in ("materials", "search", "qa-log"):
            self.calls.append((action, copy.deepcopy(data)))
            if action == "materials":
                self.material_reads += 1
                if self.on_materials:
                    return self.on_materials(self.material_reads)
                return {"materials": copy.deepcopy(self.materials)}
            if action == "search":
                return copy.deepcopy(self.context)
            if self.fail_log:
                raise LocalError("log_unavailable", 503)
            return {"ok": True}
        result = super().post(action, data)
        if action == "usage" and self.on_usage:
            self.on_usage()
        return result


class HybridQATests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.platform = HybridPlatform()
        self.store = LocalStore(self.temp.name)
        self.answer = "先处理栈顶 [1]。"
        self.effect = None
        self.usage = {"input": 11, "output": 7}
        self.runner = mock.Mock(side_effect=self.model)
        self.key_provider = mock.Mock(return_value=FAKE_KEY)
        self.client = LocalClient(self.platform, self.store, self.runner, self.key_provider)

    def model(self, *args, **kwargs):
        if self.effect:
            self.effect()
        return {"events": [{"type": "final", "text": self.answer}],
                "session_id": "qa-session", "exit_code": 0, "timed_out": False,
                "usage": self.usage}

    def run_qa(self, message="栈是什么？", **kwargs):
        return self.client.run_qa("c1", message, **kwargs)

    def reports(self, action):
        return [data for name, data in self.platform.calls if name == action]

    def state(self):
        return self.store.load_session("qa", "c1")

    def assert_charged_without_log(self, result):
        self.assertFalse(result["ok"])
        self.assertEqual(len(self.reports("usage")), 1)
        self.assertEqual(self.reports("usage")[0]["input_tokens"], 11)
        self.assertFalse(self.reports("qa-log"))
        self.assertFalse(self.state()["dialogue"])

    def test_real_qa_entry_wires_flags_and_synthesizes_multiple_sources(self):
        self.platform.materials.append(dict(self.platform.materials[0], id="d2"))
        self.platform.context["hits"].append(dict(self.platform.context["hits"][0],
                                                doc_id="d2", chunk_id="h2", text="第二份讲义"))
        self.answer = "第一步 [1]，第二步 [2]；第三步资料不足。"
        result = self.run_qa("请按三个子问题说明")
        self.assertTrue(result["ok"])
        self.assertEqual(self.reports("search"), [dict(course_id="c1", query="请按三个子问题说明",
                                                       qa=True, top_k=3)])
        prompt = self.runner.call_args.args[2]
        for phrase in ("按子问题", "不要求存在完全同题", "缺少证据", '"citation": 1',
                       '"citation": 2', "第二份讲义"):
            self.assertIn(phrase, prompt)
        self.assertEqual(self.reports("qa-log")[0]["answer_summary"], self.answer)

    def test_empty_evidence_creates_no_model_round_usage_or_log(self):
        self.platform.context["hits"] = []
        result = self.run_qa()
        self.runner.assert_not_called()
        self.key_provider.assert_not_called()
        self.assertIn("资料不足", result["response_text"])
        self.assertEqual(result["usage"], {})
        self.assertIsNone(result["request_id"])
        self.assertIsNone(result["session_id"])
        self.assertFalse(self.state()["dialogue"])
        self.assertFalse(self.reports("usage"))
        self.assertFalse(self.reports("qa-log"))

    def test_private_withdrawn_old_and_wrong_version_hits_are_not_evidence(self):
        for change in ({"shared": False}, {"shared": 0}, {"withdrawn": True},
                       {"is_current": False}, {"version": 2}):
            with self.subTest(change=change):
                self.platform.materials = [dict(id="d1", version=1, shared=True,
                                                withdrawn=False, is_current=True)]
                self.platform.materials[0].update(change)
                self.assertIn("资料不足", self.run_qa()["response_text"])
        self.runner.assert_not_called()

    def test_empty_followup_uses_authorized_prior_and_guided_mode(self):
        self.run_qa("独特的第一问")
        self.platform.context["hits"] = []
        self.assertTrue(self.run_qa("再解释第二步", mode="guided")["ok"])
        prompt = self.runner.call_args.args[2]
        self.assertIn("独特的第一问", prompt)
        self.assertIn("先处理栈顶", prompt)
        self.assertIn("先给一个提示", prompt)
        self.assertEqual(self.runner.call_count, 2)

    def test_blank_model_answer_is_not_usable_history_for_empty_evidence(self):
        self.answer = ""
        self.run_qa()
        self.platform.context["hits"] = []
        self.assertIn("资料不足", self.run_qa("再解释一下")["response_text"])
        self.assertEqual(self.runner.call_count, 1)

    def test_version_change_invalidates_history_even_with_same_doc_id(self):
        self.run_qa("旧版独特问题")
        self.platform.materials[0]["version"] = 2
        self.platform.context["hits"][0]["version"] = 2
        self.run_qa("新问题")
        self.assertNotIn("旧版独特问题", self.runner.call_args.args[2])

    def test_revoked_prior_cannot_support_empty_followup(self):
        self.run_qa()
        self.platform.materials[0]["shared"] = False
        self.platform.context["hits"] = []
        self.assertIn("资料不足", self.run_qa()["response_text"])
        self.assertEqual(self.runner.call_count, 1)

    def test_revocation_immediately_before_model_prevents_call(self):
        def revoke_before_call():
            self.platform.materials[0]["shared"] = False
            return FAKE_KEY
        self.key_provider.side_effect = revoke_before_call
        with self.assertRaisesRegex(LocalError, "qa_materials_changed"):
            self.run_qa()
        self.runner.assert_not_called()
        self.assertFalse(self.reports("usage"))

    def test_revocation_during_model_suppresses_answer_but_charges_usage(self):
        self.effect = lambda: self.platform.materials.clear()
        self.answer = "不得上传的撤权内容 [1]"
        result = self.run_qa()
        self.assert_charged_without_log(result)
        self.assertNotIn("不得上传", json.dumps(self.platform.calls, ensure_ascii=False))
        self.assertNotIn("不得上传", result["response_text"])

    def test_post_model_permission_error_and_malformed_materials_keep_accounting(self):
        for malformed in (False, True):
            with self.subTest(malformed=malformed):
                self.platform.calls.clear()
                self.platform.material_reads = 0
                def check(number):
                    if number == 3:
                        if malformed:
                            return {"materials": [None]}
                        raise LocalError("permission_check_unavailable", 503)
                    return {"materials": copy.deepcopy(self.platform.materials)}
                self.platform.on_materials = check
                self.assert_charged_without_log(self.run_qa())

    def test_revoked_result_with_unknown_usage_blocks_further_calls(self):
        self.usage = {}
        self.effect = lambda: self.platform.materials.clear()
        result = self.run_qa()
        self.assertTrue(result["usage_unknown"])
        self.assertTrue(self.state()["usage_unknown"])
        self.assertFalse(self.reports("qa-log"))
        with self.assertRaisesRegex(LocalError, "pending_usage"):
            self.run_qa()
        self.assertEqual(self.runner.call_count, 1)

    def test_missing_citation_discards_claim_but_not_usage(self):
        self.answer = "栈总是后进先出。"
        self.assert_charged_without_log(self.run_qa())

    def test_unqualified_refusal_needs_no_citation(self):
        self.answer = "资料不足。"
        self.assertTrue(self.run_qa()["ok"])
        self.assertEqual(len(self.reports("usage")), 1)

    def test_pure_refusal_does_not_authorize_a_followup_without_hits(self):
        self.run_qa("有依据的第一问")
        self.answer = "资料不足。"
        self.assertTrue(self.run_qa("第二问")["ok"])
        self.platform.context["hits"] = []
        self.answer = "无根据的回答 [1]。"
        result = self.run_qa("继续")
        self.assertEqual(result["reason_kind"], "insufficient_evidence")
        self.assertNotIn("无根据", result["response_text"])
        self.assertEqual(self.runner.call_count, 2)
        self.assertEqual(len(self.reports("usage")), 2)
        self.assertEqual(len(self.reports("qa-log")), 2)

    def test_citations_do_not_turn_a_refusal_into_evidence(self):
        for n, reply in enumerate(("资料不足 [1]。", " **资料[1]不足** ",
                                   "所给片段[1]未涉及该内容，无法回答。", "[1]"), 1):
            with self.subTest(reply=reply):
                hits = self.platform.context["hits"]
                self.answer = reply
                self.run_qa()
                self.platform.context["hits"] = []
                self.answer = "猜测 [1]"
                self.assertEqual(self.run_qa("继续")["reason_kind"], "insufficient_evidence")
                self.assertEqual(self.runner.call_count, n)
                self.assertEqual(len(self.reports("usage")), n)
                self.platform.context["hits"] = hits

    def test_truncated_citation_is_not_available_to_empty_followup(self):
        self.answer = "结论" * 1100 + " [1]。"
        self.assertTrue(self.run_qa()["ok"])
        self.platform.context["hits"] = []
        self.assertEqual(self.run_qa("继续")["reason_kind"], "insufficient_evidence")
        self.assertEqual(self.runner.call_count, 1)

    def test_prior_numbers_never_rebound_to_a_different_handout(self):
        self.platform.materials.append(dict(self.platform.materials[0], id="d2"))
        first = self.run_qa("第一问")
        self.assertEqual(first["sources"][0]["doc_id"], "d1")
        self.platform.context["hits"][0].update(doc_id="d2", chunk_id="h2", title="队列", text="队首")
        self.answer = "先处理队首 [1]。"
        second = self.run_qa("第二问")
        self.assertEqual(second["sources"][0]["doc_id"], "d2")
        self.assertNotIn("先处理栈顶", self.runner.call_args.args[2])
        self.platform.context["hits"] = []
        third = self.run_qa("追问")
        self.assertEqual(second["sources"], third["sources"])
        prompt = self.runner.call_args.args[2]
        self.assertIn("先处理队首", prompt)
        self.assertNotIn("先处理栈顶", prompt)
        self.assertNotIn("第一问", prompt)

    def test_invalid_zero_ranges_and_huge_citations_keep_usage(self):
        for citation in ("[0]", "[2]", "[1-2]", "[2-1]", "[1, 99]", "[1][99]",
                         "[-1]", "[" + "9" * 5000 + "]"):
            with self.subTest(citation=citation[:20]):
                self.platform.calls.clear()
                self.answer = "结论 " + citation
                self.assert_charged_without_log(self.run_qa())

    def test_code_subscripts_inline_and_fenced_code_are_not_citations(self):
        self.answer = "读取 a[0] 与 matrix[0][9]，`[0]` 是代码。\n```python\na = [0]\n```\n依据 [1]。"
        self.assertTrue(self.run_qa()["ok"])

    def test_valid_grouped_and_range_citations(self):
        self.platform.context["hits"] *= 3
        self.answer = "组合 [1, 2，3]；范围 [1-3] 与 [1至2]。"
        self.assertTrue(self.run_qa()["ok"])

    def test_pending_log_revocation_is_checked_on_new_round_and_retry(self):
        for retry in (False, True):
            with self.subTest(retry=retry):
                state = self.state() if self.client.identity else None
                if state:
                    state["pending"] = []
                    self.store.save_session("qa", "c1", state)
                self.platform.materials[0]["version"] = 1
                self.platform.context["hits"][0]["version"] = 1
                self.platform.fail_log = True
                self.run_qa()
                self.assertEqual(self.state()["pending"][0]["action"], "qa-log")
                self.platform.calls.clear()
                self.platform.fail_log = False
                self.platform.materials[0]["version"] = 2
                self.platform.context["hits"][0]["version"] = 2
                if retry:
                    self.client.retry_reports("qa", "c1")
                    self.assertFalse(self.reports("qa-log"))
                else:
                    self.run_qa("新一轮问题")
                    self.assertEqual([x["question"] for x in self.reports("qa-log")], ["新一轮问题"])
                self.assertFalse(self.state()["pending"])

    def test_flush_rechecks_log_after_usage_delivery_revokes_access(self):
        self.platform.on_usage = lambda: self.platform.materials.clear()
        result = self.run_qa()
        self.assert_charged_without_log(result)
        self.assertNotIn("sources", result)
        self.assertNotIn("先处理栈顶", result["response_text"])
        self.assertFalse(self.state()["pending"])

    def test_recheck_before_showing_answer_after_log(self):
        def check(number):
            return {"materials": [] if number == 4 else copy.deepcopy(self.platform.materials)}
        self.platform.on_materials = check
        result = self.run_qa()
        self.assertFalse(result["ok"])
        self.assertNotIn("sources", result)
        self.assertNotIn("先处理栈顶", result["response_text"])
        self.assertFalse(self.state()["dialogue"])
        self.assertEqual(len(self.reports("usage")), 1)

    def test_reference_attached_to_english_word(self):
        self.answer = "队列采用 FIFO[2]，对照栈 [1]。"
        self.assert_charged_without_log(self.run_qa())

    def test_failed_usage_is_retained_and_retry_does_not_upload_revoked_log(self):
        self.platform.fail_usage = True
        self.run_qa()
        original = self.state()["pending"][0]["payload"]["request_id"]
        self.platform.fail_usage = False
        self.platform.materials.clear()
        self.platform.calls.clear()
        self.client.retry_reports("qa", "c1")
        self.assertEqual(self.reports("usage")[0]["request_id"], original)
        self.assertFalse(self.reports("qa-log"))

    def test_partial_model_failure_still_reports_known_usage(self):
        self.runner.side_effect = lambda *a, **kw: {
            "events": [{"type": "final", "text": "已完成的片段 [1]"}],
            "exit_code": 1, "timed_out": True, "reason_kind": "failed",
            "usage": {"input": 11, "output": 7}}
        result = self.run_qa()
        self.assertFalse(result["ok"])
        self.assertTrue(result["timed_out"])
        self.assertEqual(len(self.reports("usage")), 1)
        self.assertFalse(self.reports("qa-log"))
        self.assertFalse(self.state()["dialogue"])

    def test_missing_member_key_never_invokes_model_or_creates_usage(self):
        self.key_provider.side_effect = LocalError("missing_member_key", 401)
        with self.assertRaisesRegex(LocalError, "missing_member_key"):
            self.run_qa()
        self.runner.assert_not_called()
        self.assertFalse(self.reports("usage"))

    def test_teacher_private_material_keeps_existing_authorization(self):
        original = self.platform.bootstrap
        def teacher_bootstrap():
            boot = original()
            boot["courses"][0]["is_teacher"] = True
            return boot
        self.platform.bootstrap = teacher_bootstrap
        self.platform.materials[0]["shared"] = False
        self.assertTrue(self.run_qa()["ok"])

    def test_legacy_search_and_non_qa_calls_remain_compatible(self):
        self.platform.context = {"results": [{"text": "legacy material"}]}
        self.assertTrue(self.run_qa()["ok"])
        self.platform.calls.clear()
        self.client.search("c1", "explicit search")
        self.client.run_teacher("c1", "准备课程")
        self.client.run_assignment("c1", "a1", "不可上传的作业草稿")
        for query in self.reports("search"):
            self.assertNotIn("qa", query)
            self.assertNotIn("top_k", query)
        self.assertNotIn("不可上传的作业草稿", json.dumps(self.platform.calls, ensure_ascii=False))


if __name__ == "__main__":
    unittest.main()
