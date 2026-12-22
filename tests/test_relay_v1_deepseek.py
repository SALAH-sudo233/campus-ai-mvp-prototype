"""V1 DeepSeek 硬限额、防白嫖轮换、受控取钥与遥测增量同步测试。"""
import contextlib
import json
import os
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest import mock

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
        "NEW_API_ALLOWED_MODELS": "deepseek-flash,deepseek-v4-pro",
    }
    values.update(extra)
    with mock.patch.dict(os.environ, values, clear=False):
        yield


class V1DeepSeekRelayTests(unittest.TestCase):
    def test_hard_quota_model_lock_and_client_methods(self):
        with FakeNewApi() as fake, hard_quota_env(fake):
            client = relay.client_from_env()
            created = client.create_and_get("campus:u1:r1", 1_000_000)
            self.assertFalse(fake.last_create_payload["unlimited_quota"])
            self.assertEqual(fake.last_create_payload["remain_quota"], 1_000_000)
            self.assertTrue(fake.last_create_payload["model_limits_enabled"])
            self.assertEqual(fake.last_create_payload["model_limits"], "deepseek-flash,deepseek-v4-pro")

            tok = client.get_token(created["id"])
            self.assertEqual(tok["id"], created["id"])
            self.assertFalse(tok["unlimited_quota"])
            self.assertEqual(tok["model_limits"], "deepseek-flash,deepseek-v4-pro")

            # 405 回退到 list_tokens
            fake.disable_get_token = True
            tok_fallback = client.get_token(created["id"])
            self.assertEqual(tok_fallback["name"], "campus:u1:r1")
            fake.disable_get_token = False

            updated = client.update_token(created["id"], remain_quota=750_000, status=2)
            self.assertEqual(updated["remain_quota"], 750_000)
            self.assertEqual(updated["status"], 2)
            self.assertEqual(fake.token_by_name("campus:u1:r1")["status"], 2)

            self.assertEqual(client.list_models(), ["deepseek-flash", "deepseek-v4-pro"])
            fake.fail_mode = "models_500"
            self.assertEqual(client.list_models(), ["deepseek-flash", "deepseek-v4-pro"])
            fake.fail_mode = None

            fake.add_log("campus:u1:r1", model_name="deepseek-flash", prompt_tokens=10, completion_tokens=20)
            logs = client.list_logs(start_timestamp=0, page=0, size=10)
            self.assertEqual(len(logs), 1)
            self.assertEqual(logs[0]["model_name"], "deepseek-flash")

    def test_model_limits_only_mode_preserves_unlimited_quota(self):
        with FakeNewApi() as fake, hard_quota_env(
            fake,
            NEW_API_HARD_QUOTA="0",
            NEW_API_MODEL_LIMITS_ENABLED="1",
            NEW_API_ALLOWED_MODELS="deepseek-flash",
        ):
            client = relay.client_from_env()
            client.create_and_get("campus:u1:ml", 500_000)
            self.assertTrue(fake.last_create_payload["unlimited_quota"])
            self.assertEqual(fake.last_create_payload["remain_quota"], 0)
            self.assertTrue(fake.last_create_payload["model_limits_enabled"])
            self.assertEqual(fake.last_create_payload["model_limits"], "deepseek-flash")

    def test_rotate_archives_used_quota_and_prevents_free_riding(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            path = os.path.join(tmp, "relay.sqlite")
            relay.init(path)
            relay.upsert_account(path, "stu_1", "email", "a@hust.edu.cn", "张三", user_id="u_1", org_id="org_1")

            first = relay.issue_key(path, "stu_1", "r1", quota=1_000_000)
            self.assertTrue(first["plaintext"])
            t1_name = relay.token_name("stu_1", "r1")
            fake.set_quota(t1_name, remaining=700_000, used=300_000)

            second = relay.rotate_key(path, "stu_1", "r2", quota=1_000_000)
            self.assertTrue(second["plaintext"])
            self.assertIsNone(fake.token_by_name(t1_name))
            t2 = fake.token_by_name(relay.token_name("stu_1", "r2"))
            self.assertIsNotNone(t2)
            self.assertFalse(t2["unlimited_quota"])
            self.assertEqual(t2["remain_quota"], 700_000)

            # 同步一次使本地缓存记录 200_000，再模拟 get_token 失败时走本地回退归档
            fake.set_quota(t2["name"], remaining=500_000, used=200_000)
            synced = relay.sync_owner_quota(path, "stu_1", 1_000_000)
            self.assertEqual(synced["archived_used"], 300_000)
            self.assertEqual(synced["active_used"], 200_000)
            self.assertEqual(synced["total_used"], 500_000)
            self.assertEqual(synced["remaining"], 500_000)

            fake.fail_mode = "get_token_500"
            third = relay.rotate_key(path, "stu_1", "r3", quota=1_000_000)
            fake.fail_mode = None
            t3 = fake.token_by_name(relay.token_name("stu_1", "r3"))
            self.assertEqual(t3["remain_quota"], 500_000)

            conn = sqlite3.connect(path)
            conn.row_factory = sqlite3.Row
            try:
                acc = conn.execute("SELECT archived_used_quota FROM relay_accounts WHERE owner_ref = 'stu_1'").fetchone()
                active_row = conn.execute(
                    "SELECT key_prefix_hash FROM relay_keys WHERE owner_ref = 'stu_1' AND state = 'active'"
                ).fetchone()
                self.assertEqual(acc["archived_used_quota"], 500_000)
                self.assertEqual(active_row["key_prefix_hash"], relay.digest(third["plaintext"])[:16])
                # 绝不存明文
                dump = " ".join(str(x) for row in conn.execute("SELECT * FROM relay_keys").fetchall() for x in row)
                self.assertNotIn(third["plaintext"], dump)
            finally:
                conn.close()

    def test_reveal_sync_and_freeze_status(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            path = os.path.join(tmp, "relay.sqlite")
            relay.init(path)
            issued = relay.issue_key(path, "stu_2", "r1", quota=1_000_000)
            revealed = relay.reveal_active_key(path, "stu_2")
            self.assertEqual(revealed["key"], issued["plaintext"])
            self.assertEqual(revealed["upstream_status"], 1)

            # 激励增额到 1_200_000，消耗 100_000 -> sync_owner_quota 对齐远端 remain_quota=1_100_000
            tname = relay.token_name("stu_2", "r1")
            fake.set_quota(tname, remaining=900_000, used=100_000)
            synced = relay.sync_owner_quota(path, "stu_2", 1_200_000)
            self.assertEqual(synced["remaining"], 1_100_000)
            self.assertEqual(fake.token_by_name(tname)["remain_quota"], 1_100_000)

            # 冻结与解冻
            relay.set_owner_key_status(path, "stu_2", False)
            self.assertEqual(fake.token_by_name(tname)["status"], 2)
            self.assertEqual(relay.reveal_active_key(path, "stu_2")["upstream_status"], 2)

            relay.set_owner_key_status(path, "stu_2", True)
            self.assertEqual(fake.token_by_name(tname)["status"], 1)

        # 未启用 New-API 时 reveal 抛 RelayUnavailable，sync 降级返回本地 0
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {"NEW_API_ENABLED": "0"}, clear=False):
            path = os.path.join(tmp, "relay.sqlite")
            relay.init(path)
            with self.assertRaises(relay.RelayUnavailable):
                relay.reveal_active_key(path, "stu_missing")
            offline_sync = relay.sync_owner_quota(path, "stu_missing", 500_000)
            self.assertEqual(offline_sync["remaining"], 500_000)
            self.assertEqual(offline_sync["active_used"], 0)

    def test_telemetry_sync_nginx_and_background(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            db_path = os.path.join(tmp, "relay.sqlite")
            nginx_log = os.path.join(tmp, "v1_gateway.jsonl")
            relay.init(db_path)
            relay_telemetry.init_telemetry(db_path)

            issued = relay.issue_key(db_path, "stu_t1", "r1", quota=1_000_000)
            tname = relay.token_name("stu_t1", "r1")
            key_sha16 = relay.digest(issued["plaintext"])[:16]

            now_ts = int(time.time())
            lt = time.localtime(now_ts)
            today_10 = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 10, 15, 0, lt.tm_wday, lt.tm_yday, lt.tm_isdst)))
            today_02 = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 2, 30, 0, lt.tm_wday, lt.tm_yday, lt.tm_isdst)))
            yesterday = today_10 - 86400

            fake.add_log(tname, model_name="deepseek-flash", prompt_tokens=100, completion_tokens=50,
                         quota=150, ip="1.1.1.1", use_time=0.4, created_at=today_10)
            fake.add_log(tname, model_name="deepseek-v4-pro", prompt_tokens=200, completion_tokens=100,
                         quota=300, ip="2.2.2.2", use_time=0.8, created_at=today_10 + 5)
            # 凌晨时段（若 today_02 在 now_ts 之前则计入 24h 夜间消耗，否则放昨天凌晨或调整 now）
            night_ts = today_02 if today_02 <= now_ts else (today_02 - 86400)
            fake.add_log(tname, model_name="deepseek-flash", prompt_tokens=40, completion_tokens=10,
                         quota=50, ip="1.1.1.1", use_time=0.2, created_at=night_ts)
            fake.add_log(tname, model_name="deepseek-flash", prompt_tokens=300, completion_tokens=100,
                         quota=400, ip="3.3.3.3", use_time=0.5, created_at=yesterday)

            with open(nginx_log, "w", encoding="utf-8") as handle:
                handle.write(json.dumps({
                    "ts": today_10 + 10, "status": 429, "key_sha16": key_sha16,
                    "latency_ms": 12, "model": "deepseek-flash",
                }) + "\n")
                handle.write(json.dumps({
                    "ts": today_10 + 11, "status": 200, "key_sha16": key_sha16, "latency_ms": 50,
                }) + "\n")

            res1 = relay_telemetry.sync_once(db_path, nginx_v1_log_path=nginx_log)
            self.assertEqual(res1["newapi_events"], 4)
            self.assertEqual(res1["nginx_failures"], 1)

            # 幂等重跑不重复计入
            res2 = relay_telemetry.sync_once(db_path, nginx_v1_log_path=nginx_log)
            self.assertEqual(res2["newapi_events"], 0)
            self.assertEqual(res2["nginx_failures"], 0)

            tel = relay_telemetry.get_owner_telemetry(db_path, "stu_t1", now=max(now_ts, today_10 + 60))
            self.assertEqual(tel["tokens_7d"], 900)
            self.assertEqual(tel["ok_requests_7d"], 4)
            self.assertEqual(tel["fail_requests_7d"], 1)
            self.assertEqual(tel["total_requests_7d"], 5)
            self.assertEqual(tel["success_rate_pct"], 80.0)
            self.assertEqual(tel["today_peak_hour"], "10:00")
            self.assertEqual(len(tel["hourly_today"]), 24)
            self.assertEqual(len(tel["daily_7d"]), 7)
            self.assertEqual(tel["recent_health"][-1]["status"], 429)
            self.assertEqual(len(tel["model_breakdown"]), 2)
            self.assertEqual(tel["model_breakdown"][0]["model"], "deepseek-flash")
            self.assertGreaterEqual(tel["distinct_ips_24h"], 2)
            self.assertGreaterEqual(tel["night_tokens_24h"], 50)

            # 后台守护线程测试
            ticks = threading.Event()
            worker = relay_telemetry.start_background_sync(
                db_path, interval_sec=0.1, nginx_v1_log_path=nginx_log, on_tick=ticks.set
            )
            self.assertTrue(ticks.wait(timeout=3))
            worker.stop()
            worker.join(timeout=3)


if __name__ == "__main__":
    unittest.main()
