"""课程算力平台 tp-relay 核心新增机制测试。"""
import contextlib
import json
import os
import sqlite3
import tempfile
import time
import unittest
from unittest import mock

import migrations
import relay
import relay_telemetry
from tests.fake_new_api import FakeNewApi


@contextlib.contextmanager
def hard_quota_env(fake, **extra):
    values = {
        "NEW_API_ENABLED": "1",
        "NEW_API_BASE_URL": fake.base_url,
        "NEW_API_TOKEN": fake.token,
        "NEW_API_USER_ID": "1",
        "NEW_API_TIMEOUT": "2",
        "NEW_API_HARD_QUOTA": "1",
        "NEW_API_ALLOWED_MODELS": "deepseek-chat,deepseek-reasoner",
    }
    values.update(extra)
    with mock.patch.dict(os.environ, values, clear=False):
        yield


class TpRelayTests(unittest.TestCase):
    def test_fold_relay_email_case_preserves_course_member(self):
        with tempfile.TemporaryDirectory() as tmp:
            relay_db = os.path.join(tmp, "relay.sqlite")
            relay.init(relay_db)
            conn = sqlite3.connect(relay_db)
            try:
                conn.execute(
                    "INSERT INTO relay_accounts (owner_ref, mode, identity, name, updated_at) "
                    "VALUES ('tpk_0123456789abcdef', 'course_member', 'CLS01:2024001', '课程学生', 1000)"
                )
                conn.execute(
                    "INSERT INTO relay_keys (id, owner_ref, key_hash, key_hint, channel_id, status, state, "
                    "issue_request_id, token_name, created_at) "
                    "VALUES ('rk_tpk1', 'tpk_0123456789abcdef', ?, 'sk-1…abcd', 'ch-newapi', 'active', 'active', "
                    "'req1', 'campus:tpk_0123456789abcdef:req1', 1000)",
                    (relay.digest("sk-course-1"),),
                )
                conn.execute(
                    "INSERT INTO relay_accounts (owner_ref, mode, identity, name, updated_at) "
                    "VALUES ('stu_old_upper', 'email', 'Bob@Example.EDU', 'Bob', 1000)"
                )
                conn.commit()
            finally:
                conn.close()

            moved = migrations.fold_relay_email_case(relay_db)
            self.assertEqual(moved, 1)

            conn = sqlite3.connect(relay_db)
            conn.row_factory = sqlite3.Row
            try:
                tp_acc = conn.execute(
                    "SELECT owner_ref, mode, identity FROM relay_accounts WHERE mode = 'course_member'"
                ).fetchone()
                self.assertIsNotNone(tp_acc)
                self.assertEqual(tp_acc["owner_ref"], "tpk_0123456789abcdef")
                self.assertEqual(tp_acc["identity"], "CLS01:2024001")
                tp_key = conn.execute("SELECT owner_ref FROM relay_keys WHERE id = 'rk_tpk1'").fetchone()
                self.assertEqual(tp_key["owner_ref"], "tpk_0123456789abcdef")
                email_acc = conn.execute("SELECT identity FROM relay_accounts WHERE mode = 'email'").fetchone()
                self.assertEqual(email_acc["identity"], "bob@example.edu")
            finally:
                conn.close()

    def test_1based_pagination_and_search_fallback(self):
        with FakeNewApi() as fake, hard_quota_env(fake):
            for idx in range(105):
                fake.add_token("campus:pg:%03d" % idx, 1000)
                fake.add_log("campus:pg:%03d" % idx, created_at=1700000000 + idx)

            client = relay.client_from_env()
            tokens = client.list_tokens()
            self.assertEqual(len(tokens), 105)
            self.assertEqual(len({t["name"] for t in tokens}), 105)

            page1 = client.list_logs(start_timestamp=0, page=1, size=100)
            page2 = client.list_logs(start_timestamp=0, page=2, size=100)
            self.assertEqual(len(page1), 100)
            self.assertEqual(len(page2), 5)
            self.assertEqual({l["id"] for l in page1} & {l["id"] for l in page2}, set())

            # find_token 优先走 /api/token/search
            before_list = fake.list_count
            found = client.find_token("campus:pg:104")
            self.assertIsNotNone(found)
            self.assertEqual(found["name"], "campus:pg:104")
            self.assertEqual(fake.search_count, 1)
            self.assertEqual(fake.list_count, before_list)

            # 不支持 /api/token/search 时自动回退 list_tokens
            fake.disable_search = True
            fallback_found = client.find_token("campus:pg:104")
            self.assertIsNotNone(fallback_found)
            self.assertEqual(fallback_found["name"], "campus:pg:104")
            self.assertGreater(fake.list_count, before_list)

    def test_exhausted_status4_two_step_put_resurrection(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            db_path = os.path.join(tmp, "relay.sqlite")
            relay.init(db_path)
            owner = "tpk_1111222233334444"
            relay.issue_key(db_path, owner, "r1", quota=1000)
            tname = relay.token_name(owner, "r1")
            tok = fake.token_by_name(tname)

            # 模拟 New-API 耗尽锁定 status=4
            fake.set_quota(tname, remaining=0, used=1000, status=4)
            client = relay.client_from_env()

            # 直接单步 PUT status=1 必须被拒绝
            with self.assertRaises(relay.NewApiError):
                client.update_token(tok["id"], remain_quota=500, status=1)

            # 场景 A：耗尽同步后 local_upstream_status=4，再加额 -> 自动两步复活到 status=1
            exhausted_sync = relay.sync_owner_quota(db_path, owner, 1000)
            self.assertEqual(exhausted_sync["remaining"], 0)
            self.assertEqual(exhausted_sync["upstream_status"], 4)

            revived = relay.sync_owner_quota(db_path, owner, 1800)
            self.assertEqual(revived["remaining"], 800)
            self.assertEqual(revived["upstream_status"], 1)
            self.assertEqual(fake.token_by_name(tname)["remain_quota"], 800)
            self.assertEqual(fake.token_by_name(tname)["status"], 1)

            # 场景 B：desired_enabled=False 时只加额不启用
            fake.set_quota(tname, remaining=0, used=1800, status=4)
            paused_sync = relay.sync_owner_quota(db_path, owner, 2500, desired_enabled=False)
            self.assertEqual(paused_sync["remaining"], 700)
            self.assertNotEqual(paused_sync["upstream_status"], 1)
            self.assertNotEqual(fake.token_by_name(tname)["status"], 1)

    def test_allowed_models_update_and_revoke_and_archive_owner(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            db_path = os.path.join(tmp, "relay.sqlite")
            relay.init(db_path)
            owner = "tpk_aaaa1111bbbb2222"
            relay.upsert_account(db_path, owner, "course_member", "CLS1:2024002", "李四")

            issued = relay.issue_key(db_path, owner, "r1", quota=5000, allowed_models=["deepseek-chat"])
            self.assertEqual(issued["status"], "active")
            tname1 = relay.token_name(owner, "r1")
            t1 = fake.token_by_name(tname1)
            self.assertTrue(t1["model_limits_enabled"])
            self.assertEqual(t1["model_limits"], "deepseek-chat")

            # 动态更新课程模型白名单
            updated = relay.update_owner_models(db_path, owner, ["deepseek-chat", "deepseek-reasoner"])
            self.assertTrue(updated["updated"])
            self.assertEqual(updated["allowed_models"], "deepseek-chat,deepseek-reasoner")
            self.assertEqual(fake.token_by_name(tname1)["model_limits"], "deepseek-chat,deepseek-reasoner")

            # 消费一部分并轮换，再模拟结课归档与 delete_fail 补偿
            fake.set_quota(tname1, remaining=4200, used=800)
            relay.rotate_key(db_path, owner, "r2", quota=5000, allowed_models="deepseek-reasoner")
            tname2 = relay.token_name(owner, "r2")
            self.assertEqual(fake.token_by_name(tname2)["model_limits"], "deepseek-reasoner")
            fake.set_quota(tname2, remaining=3700, used=500)

            fake.fail_mode = "delete_fail"
            archived = relay.revoke_and_archive_owner(db_path, owner)
            self.assertTrue(archived["revoked"])
            self.assertEqual(archived["total_used"], 1300)
            # 重复调用绝不重复累加
            archived_again = relay.revoke_and_archive_owner(db_path, owner)
            self.assertEqual(archived_again["total_used"], 1300)

            # 恢复网络后 retry_due 清理上游 token 槽位，且不重复累加
            fake.fail_mode = None
            conn = sqlite3.connect(db_path)
            conn.execute("UPDATE relay_keys SET next_attempt_at = 0 WHERE owner_ref = ?", (owner,))
            conn.commit()
            conn.close()
            relay.retry_due(db_path, owner_ref=owner, limit_revoking=1)
            self.assertIsNone(fake.token_by_name(tname2))
            self.assertEqual(relay.revoke_and_archive_owner(db_path, owner)["total_used"], 1300)

    def test_course_member_and_class_telemetry(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            db_path = os.path.join(tmp, "relay.sqlite")
            nginx_log = os.path.join(tmp, "nginx_v1.jsonl")
            relay.init(db_path)
            relay_telemetry.init_telemetry(db_path)

            o1 = "tpk_stu0000000000001"
            o2 = "tpk_stu0000000000002"
            k1 = relay.issue_key(db_path, o1, "r1", quota=100_000)
            k2 = relay.issue_key(db_path, o2, "r1", quota=100_000)
            sha1 = relay.digest(k1["plaintext"])[:16]
            t1_name = relay.token_name(o1, "r1")
            t2_name = relay.token_name(o2, "r1")

            base_now = int(time.time())
            lt = time.localtime(base_now)
            now_ts = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 12, 0, 0, lt.tm_wday, lt.tm_yday, lt.tm_isdst)))
            yesterday_ts = now_ts - 86400
            # 插入 >100 条日志以顺便覆盖 sync_once 1-based 分页
            for i in range(103):
                fake.add_log(
                    t1_name,
                    model_name="deepseek-chat",
                    prompt_tokens=10,
                    completion_tokens=5,
                    quota=15,
                    created_at=yesterday_ts + i,
                    ua="Cursor/0.45.0" if i == 102 else None,
                )
            fake.add_log(
                t1_name,
                model_name="deepseek-reasoner",
                prompt_tokens=200,
                completion_tokens=100,
                quota=300,
                created_at=now_ts - 10,
            )
            fake.add_log(
                t2_name,
                model_name="deepseek-chat",
                prompt_tokens=40,
                completion_tokens=60,
                quota=100,
                created_at=now_ts - 5,
                ua="claude-code/1.0",
            )
            with open(nginx_log, "w", encoding="utf-8") as handle:
                handle.write(json.dumps({
                    "ts": now_ts - 10, "status": 200, "key_sha16": sha1, "ua": "python-httpx/0.27"
                }) + "\n")
                handle.write(json.dumps({
                    "ts": now_ts - 2, "status": 429, "key_sha16": sha1,
                    "latency_ms": 18, "model": "deepseek-chat", "ua": "Cursor/0.45.0"
                }) + "\n")

            sync_res = relay_telemetry.sync_once(db_path, nginx_v1_log_path=nginx_log)
            self.assertEqual(sync_res["newapi_events"], 105)
            self.assertEqual(sync_res["nginx_failures"], 1)

            m1 = relay_telemetry.get_course_member_telemetry(db_path, o1, now=now_ts, recent_limit=5)
            self.assertEqual(m1["used_tokens"], 103 * 15 + 300)
            self.assertEqual(m1["prompt_tokens_total"], 103 * 10 + 200)
            self.assertEqual(m1["completion_tokens_total"], 103 * 5 + 100)
            self.assertEqual(m1["today_used_tokens"], 300)
            self.assertEqual(m1["call_count"], 104)
            self.assertIsInstance(m1["last_call_at"], float)
            self.assertEqual(len(m1["daily_trend_14d"]), 14)
            self.assertEqual(m1["daily_trend_14d"][-1]["prompt"], 200)
            self.assertEqual(m1["daily_trend_14d"][-1]["completion"], 100)
            self.assertEqual(m1["model_usage"]["deepseek-chat"]["calls"], 103)
            self.assertEqual(m1["model_usage"]["deepseek-reasoner"]["tokens"], 300)
            self.assertEqual(len(m1["recent_calls"]), 5)
            self.assertIn("429", m1["recent_calls"][0]["status"])
            self.assertEqual(m1["recent_calls"][0]["clientApp"], "Cursor")
            self.assertEqual(m1["recent_calls"][1]["status"], "200 OK")
            self.assertEqual(m1["recent_calls"][1]["clientApp"], "Python")
            self.assertEqual(m1["recent_calls"][2]["clientApp"], "Cursor")

            cls = relay_telemetry.get_class_telemetry(db_path, [o1, o2, "tpk_empty"], now=now_ts)
            self.assertEqual(cls["per_owner"][o1]["used_tokens"], 103 * 15 + 300)
            self.assertEqual(cls["per_owner"][o2]["today_used_tokens"], 100)
            self.assertIsNone(cls["per_owner"]["tpk_empty"]["last_call_at"])
            self.assertEqual(len(cls["class_daily_trend_14d"]), 14)
            self.assertEqual(cls["class_daily_trend_14d"][-1]["activeStudents"], 2)
            self.assertEqual(cls["class_model_usage"]["deepseek-chat"], 103 * 15 + 100)
            self.assertEqual(cls["class_model_usage"]["deepseek-reasoner"], 300)

            empty_cls = relay_telemetry.get_class_telemetry(db_path, [], now=now_ts)
            self.assertEqual(empty_cls["per_owner"], {})
            self.assertEqual(len(empty_cls["class_daily_trend_14d"]), 14)


if __name__ == "__main__":
    unittest.main()
