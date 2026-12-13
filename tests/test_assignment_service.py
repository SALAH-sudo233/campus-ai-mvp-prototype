import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import assignment_service as svc


class AssignmentChatTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        patches = [
            mock.patch.object(svc, "JOBS_DIR", Path(self.tmp.name)),
            mock.patch.object(svc, "ASSIGNMENT_DIR", Path(self.tmp.name) / "assignments"),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.addCleanup(self.tmp.cleanup)
        
        # 创建测试作业
        assignment_dir = svc.ASSIGNMENT_DIR / "test-task"
        assignment_dir.mkdir(parents=True, exist_ok=True)
        (assignment_dir / "task.md").write_text("# 测试作业\n写一个简单的程序", encoding="utf-8")

    def test_start_attempt_creates_workspace(self):
        result = svc.start_attempt("stu_test", "test-task")
        self.assertIn("attempt_id", result)
        self.assertEqual(result["assignment"]["id"], "test-task")
        
        # 验证 workspace 已创建
        attempt_dir = svc._attempt_dir(result["attempt_id"])
        self.assertTrue((attempt_dir / "workspace").is_dir())
        
        # 验证 state.json
        state = svc._load_attempt(result["attempt_id"])
        self.assertEqual(state["owner_ref"], "stu_test")
        self.assertEqual(state["assignment_id"], "test-task")

    def test_chat_records_prompt_journal(self):
        with mock.patch.object(svc, "_execute_dsh") as mock_dsh:
            mock_dsh.return_value = {
                "events": [
                    {"type": "text", "content": "好的，我来帮你写程序。"},
                    {"type": "final", "sessionId": "sess-123", "reason": {"kind": "completed"}},
                ],
                "session_id": "sess-123",
                "reason_kind": "completed",
                "exit_code": 0,
            }
            
            result = svc.start_attempt("stu_test", "test-task")
            attempt_id = result["attempt_id"]
            
            chat_result = svc.chat("stu_test", attempt_id, "写一个 hello world")
            
            self.assertIn("response", chat_result)
            self.assertIn("好的", chat_result["response"])
            
            # 验证 prompt_journal 包含用户和 agent 消息
            state = svc._load_attempt(attempt_id)
            self.assertEqual(len(state["prompt_journal"]), 2)
            self.assertEqual(state["prompt_journal"][0]["role"], "user")
            self.assertEqual(state["prompt_journal"][1]["role"], "assistant")

    def test_generate_bundle_creates_four_parts(self):
        with mock.patch.object(svc, "_execute_dsh") as mock_dsh:
            mock_dsh.return_value = {
                "events": [{"type": "text", "content": "完成"}],
                "session_id": "sess-123",
                "reason_kind": "completed",
                "exit_code": 0,
            }
            
            result = svc.start_attempt("stu_test", "test-task")
            attempt_id = result["attempt_id"]
            
            # 创建一个产物文件
            workspace = svc._attempt_dir(attempt_id) / "workspace"
            (workspace / "output.txt").write_text("test output", encoding="utf-8")
            
            svc.chat("stu_test", attempt_id, "写一个文件")
            
            bundle_result = svc.generate_bundle("stu_test", attempt_id)
            
            self.assertIn("bundle_sha256", bundle_result)
            self.assertIn("artifact_count", bundle_result)
            
            # 验证四部分都已创建
            bundle_dir = svc._attempt_dir(attempt_id) / "bundle"
            self.assertTrue((bundle_dir / "manifest.json").is_file())
            self.assertTrue((bundle_dir / "prompt_journal.json").is_file())
            self.assertTrue((bundle_dir / "trace.json").is_file())
            self.assertTrue((bundle_dir / "artifacts").is_dir())

    def test_other_owner_cannot_access(self):
        result = svc.start_attempt("stu_test", "test-task")
        attempt_id = result["attempt_id"]
        
        with self.assertRaises(svc.AssignmentError) as ctx:
            svc.chat("stu_other", attempt_id, "hello")
        self.assertEqual(ctx.exception.status, 403)

    def test_artifact_path_traversal_rejected(self):
        result = svc.start_attempt("stu_test", "test-task")
        attempt_id = result["attempt_id"]
        
        with self.assertRaises(svc.AssignmentError):
            svc.get_artifact("stu_test", attempt_id, "../state.json")


if __name__ == "__main__":
    unittest.main()
