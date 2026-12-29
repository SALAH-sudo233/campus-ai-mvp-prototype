"""课程算力平台 tp-relay 核心新增机制测试。"""
import contextlib
import json
import os
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest import mock

import migrations
import relay
import relay_telemetry
import tp_service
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
        "TP_ENFORCE_ADMISSION": "0",
        "TP_REQUIRE_EMAIL_OTP": "0",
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

            issued = relay.issue_key(db_path, owner, "r1", quota=5000, allowed_models=["deepseek-flash"])
            self.assertEqual(issued["status"], "active")
            tname1 = relay.token_name(owner, "r1")
            t1 = fake.token_by_name(tname1)
            self.assertTrue(t1["model_limits_enabled"])
            self.assertEqual(t1["model_limits"], "deepseek-flash")

            # 动态更新课程模型白名单
            updated = relay.update_owner_models(db_path, owner, ["deepseek-flash", "deepseek-v4-pro"])
            self.assertTrue(updated["updated"])
            self.assertEqual(updated["allowed_models"], "deepseek-flash,deepseek-v4-pro")
            self.assertEqual(fake.token_by_name(tname1)["model_limits"], "deepseek-flash,deepseek-v4-pro")

            # 消费一部分并轮换，再模拟结课归档与 delete_fail 补偿
            fake.set_quota(tname1, remaining=4200, used=800)
            relay.rotate_key(db_path, owner, "r2", quota=5000, allowed_models="deepseek-v4-pro")
            tname2 = relay.token_name(owner, "r2")
            self.assertEqual(fake.token_by_name(tname2)["model_limits"], "deepseek-v4-pro")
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
                    model_name="deepseek-flash",
                    prompt_tokens=10,
                    completion_tokens=5,
                    quota=15,
                    created_at=yesterday_ts + i,
                    ua="Cursor/0.45.0" if i == 102 else None,
                )
            fake.add_log(
                t1_name,
                model_name="deepseek-v4-pro",
                prompt_tokens=200,
                completion_tokens=100,
                quota=300,
                created_at=now_ts - 10,
            )
            fake.add_log(
                t2_name,
                model_name="deepseek-flash",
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
                    "latency_ms": 18, "model": "deepseek-flash", "ua": "Cursor/0.45.0"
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
            self.assertEqual(m1["model_usage"]["deepseek-flash"]["calls"], 103)
            self.assertEqual(m1["model_usage"]["deepseek-v4-pro"]["tokens"], 300)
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
            self.assertEqual(cls["class_model_usage"]["deepseek-flash"], 103 * 15 + 100)
            self.assertEqual(cls["class_model_usage"]["deepseek-v4-pro"], 300)

            empty_cls = relay_telemetry.get_class_telemetry(db_path, [], now=now_ts)
            self.assertEqual(empty_cls["per_owner"], {})
            self.assertEqual(len(empty_cls["class_daily_trend_14d"]), 14)

    def test_trailing_slash_sk_prefix_zero_claim_and_self_heal(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            fake.raw_key_without_sk_prefix = True
            fake.disable_get_key = True
            relay_db = os.path.join(tmp, "relay.sqlite")
            main_db = os.path.join(tmp, "main.sqlite")
            relay.init(relay_db)

            def db_fn():
                conn = sqlite3.connect(main_db, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            conn = db_fn()
            try:
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS audit_events ("
                    "id INTEGER PRIMARY KEY AUTOINCREMENT, actor_user_id TEXT, actor_role TEXT, org_id TEXT, "
                    "action TEXT, resource_type TEXT, resource_id TEXT, request_id TEXT, metadata_json TEXT, created_at REAL)"
                )
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS login_failures ("
                    "owner_ref TEXT PRIMARY KEY, failures INTEGER NOT NULL, locked_until REAL NOT NULL, "
                    "updated_at REAL NOT NULL DEFAULT 0)"
                )
                tp_service.ensure_tables(conn)
            finally:
                conn.close()

            lock = threading.RLock()
            hash_pw = lambda pw, salt: relay.digest(salt.hex() + ":" + pw)
            digest_fn = relay.digest

            _, t_reg = tp_service.teacher_register(db_fn, lock, hash_pw, digest_fn, {
                "name": "张老师", "title": "副教授", "school": "华中科技大学",
                "email": "zhang.fix@hust.edu.cn", "password": "pass1234",
            })
            t_user = tp_service.require_tp_user(db_fn, digest_fn, t_reg["token"], expected_role="teacher")
            tp_service.admin_grant_teacher_quota(
                db_fn, lock, {"role": "platform_admin", "user_id": "adm"}, t_user["id"], {"deltaTokens": 5000000}
            )
            _, cls_res = tp_service.teacher_create_class(db_fn, lock, t_user, {
                "courseName": "数据结构", "className": "DS-1", "suggestedPerStudent": 500000,
            })
            self.assertEqual(cls_res["cls"]["dailyLimitPerStudent"], 0)
            cid = cls_res["cls"]["id"]
            claim_code = cls_res["cls"]["claimCode"]
            _, imp = tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                "rawText": "s1.fix@hust.edu.cn,甲\ns2.fix@hust.edu.cn,乙\ns3.fix@hust.edu.cn,丙", "mode": "zero",
            })
            m1_id, m2_id, m3_id = [m["id"] for m in imp["members"]]

            def reg_student(name, email):
                _, r = tp_service.student_register(db_fn, lock, hash_pw, digest_fn, {
                    "name": name, "school": "华中科技大学", "email": email, "password": "pass1234",
                })
                return tp_service.require_tp_user(db_fn, digest_fn, r["token"], expected_role="student")

            s1 = reg_student("甲", "s1.fix@hust.edu.cn")
            s2 = reg_student("乙", "s2.fix@hust.edu.cn")
            s3 = reg_student("丙", "s3.fix@hust.edu.cn")

            l_no_code, l_no_res = tp_service.student_login(db_fn, lock, hash_pw, digest_fn, {
                "identity": "202409001", "password": "pass1234",
            })
            self.assertEqual(l_no_code, 400, l_no_res)
            l_em_code, l_em_res = tp_service.student_login(db_fn, lock, hash_pw, digest_fn, {
                "email": "s1.fix@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(l_em_code, 200, l_em_res)

            # 1) 0 额度认领：POST /api/token/ + POST /key 无 sk- 前缀自动补齐 sk-，再 batch-align 到 500,000
            code, c1 = tp_service.student_claim(db_fn, lock, relay_db, s1, {"claimCode": claim_code})
            self.assertEqual(code, 200)
            self.assertTrue(c1["initialPlainKey"].startswith("sk-"))
            self.assertTrue(c1["apiKeyMasked"].startswith("sk-"))
            _, ba1 = tp_service.teacher_batch_align(db_fn, lock, relay_db, t_user, cid, {
                "targetBase": 500000, "memberIds": [m1_id],
            })
            self.assertEqual(ba1["updatedCount"], 1)
            ref1 = tp_service.course_owner_ref_of(cid, "s1.fix@hust.edu.cn")
            with sqlite3.connect(relay_db) as rconn:
                rconn.row_factory = sqlite3.Row
                rk1 = rconn.execute("SELECT state, remaining_quota FROM relay_keys WHERE owner_ref = ?", (ref1,)).fetchone()
                self.assertEqual(rk1["state"], "active")
                self.assertEqual(rk1["remaining_quota"], 500000)
            tok1 = fake.token_by_name(relay.token_name(ref1, "tp-claim:%s:%s" % (cid, m1_id)))
            self.assertEqual(tok1["remain_quota"], 500000)
            self.assertEqual(tok1["status"], 1)

            # 2) 上游故障导致认领卡在 pending 且 api_key_masked=NULL；恢复后 batch-align / get_course / reveal 自愈并回填掩码
            fake.fail_mode = "http_500"
            _, c2 = tp_service.student_claim(db_fn, lock, relay_db, s2, {"claimCode": claim_code})
            _, c3 = tp_service.student_claim(db_fn, lock, relay_db, s3, {"claimCode": claim_code})
            self.assertIsNone(c2["apiKeyMasked"])
            self.assertIsNone(c3["apiKeyMasked"])
            fake.fail_mode = None

            # s2 通过 batch-align 自愈到 active + remain_quota=500000 + 回填 api_key_masked
            tp_service.teacher_batch_align(db_fn, lock, relay_db, t_user, cid, {
                "targetBase": 500000, "memberIds": [m2_id],
            })
            _, sc2 = tp_service.student_get_course(db_fn, relay_db, s2, cid)
            self.assertTrue((sc2["member"]["apiKeyMasked"] or "").startswith("sk-"))
            ref2 = tp_service.course_owner_ref_of(cid, "s2.fix@hust.edu.cn")
            self.assertEqual(fake.token_by_name(relay.token_name(ref2, "tp-claim:%s:%s" % (cid, m2_id)))["remain_quota"], 500000)

            # s3 直接调 reveal_key：自愈并回填 api_key_masked + 返回 sk- 明文
            code, rev3 = tp_service.student_reveal_key(db_fn, lock, relay_db, s3, cid)
            self.assertEqual(code, 200)
            self.assertTrue(rev3["key"].startswith("sk-"))
            _, s3_boot = tp_service.student_bootstrap(db_fn, relay_db, s3)
            self.assertTrue((s3_boot["claimedCourses"][0]["member"]["apiKeyMasked"] or "").startswith("sk-"))

            # 3) 上游 update_token 失败及全断网（get_token + update_token 均失败）时不虚假写入 target_remain
            fake.fail_mode = "update_token_500"
            failed_sync = relay.sync_owner_quota(relay_db, ref2, 700000)
            self.assertEqual(failed_sync["remaining"], 500000)
            self.assertTrue((failed_sync["key_hint"] or "").startswith("sk-"))
            fake.fail_mode = None

            with mock.patch.dict(os.environ, {"NEW_API_TOKEN": "bad-token"}):
                outage_sync = relay.sync_owner_quota(relay_db, ref2, 900000)
            self.assertEqual(outage_sync["remaining"], 500000)
            with sqlite3.connect(relay_db) as rconn:
                rconn.row_factory = sqlite3.Row
                rk2 = rconn.execute("SELECT remaining_quota FROM relay_keys WHERE owner_ref = ?", (ref2,)).fetchone()
                self.assertEqual(rk2["remaining_quota"], 500000)

            # 4) 暂停成员在卡 pending 时触发 _refresh_member_real_used 自愈必须保持 status=2；
            # 且 local_upstream_status=2, desired_enabled=None 会把上游漂移的 status=1 拉回 2
            _, imp_p = tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                "rawText": "s4.fix@hust.edu.cn,丁", "mode": "allocate", "perStudentQuota": 200000,
            })
            m4_id = imp_p["members"][0]["id"]
            s4 = reg_student("丁", "s4.fix@hust.edu.cn")
            fake.fail_mode = "http_500"
            tp_service.student_claim(db_fn, lock, relay_db, s4, {"claimCode": claim_code})
            fake.fail_mode = None
            tp_service.teacher_toggle_pause(db_fn, lock, relay_db, t_user, cid, m4_id)
            code, bad_adj = tp_service.teacher_adjust_member(db_fn, lock, relay_db, t_user, cid, m4_id, {
                "newBaseQuota": 900000000,
            })
            self.assertEqual(code, 409)
            ref4 = tp_service.course_owner_ref_of(cid, "s4.fix@hust.edu.cn")
            t4_name = relay.token_name(ref4, "tp-claim:%s:%s" % (cid, m4_id))
            self.assertEqual(fake.token_by_name(t4_name)["status"], 2)

            fake.set_quota(t4_name, status=1)
            synced_paused = relay.sync_owner_quota(relay_db, ref4, 200000, desired_enabled=None)
            self.assertEqual(synced_paused["upstream_status"], 2)
            self.assertEqual(fake.token_by_name(t4_name)["status"], 2)

    def test_detect_client_app_and_latency_from_other_json(self):
        live_other = json.dumps({
            "admin_info": {
                "request_policy": [
                    {"attempt": 1, "elapsed_ms": 5, "decision": {"action": "attempt"}},
                    {
                        "attempt": 1,
                        "elapsed_ms": 1137,
                        "decision": {"action": "success", "reason": "request_completed", "source": "upstream"},
                    },
                ]
            },
            "request_path": "/v1/messages",
            "request_conversion": ["Claude Messages", "OpenAI Compatible"],
        })
        item = {"id": 501, "use_time": 1, "other": live_other}
        self.assertEqual(relay_telemetry._detect_client_app(item), "Claude Code")
        self.assertEqual(relay_telemetry._extract_latency_ms(item), 1137)

        # request_conversion 含 anthropic 也可识别；显式 UA 优先级不变
        self.assertEqual(
            relay_telemetry._detect_client_app({"other": {"request_conversion": ["Anthropic Messages"]}}),
            "Claude Code",
        )
        self.assertEqual(
            relay_telemetry._detect_client_app({"ua": "Cursor/0.45.0", "other": live_other}),
            "Cursor",
        )
        # 顶层 latency_ms 优先；无 success 时回退到最后正数 elapsed_ms
        self.assertEqual(relay_telemetry._extract_latency_ms({"latency_ms": 42, "other": live_other}), 42)
        fallback_other = {"admin_info": {"request_policy": [{"elapsed_ms": 12}, {"elapsed_ms": 234}, {"elapsed_ms": 0}]}}
        self.assertEqual(relay_telemetry._extract_latency_ms({"use_time": 2, "other": fallback_other}), 234)

    def test_tp_service_csv_pause_audit_and_deterministic_roster(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            relay_db = os.path.join(tmp, "relay.sqlite")
            main_db = os.path.join(tmp, "main.sqlite")
            relay.init(relay_db)

            def db_fn():
                conn = sqlite3.connect(main_db, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            conn = db_fn()
            try:
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS audit_events ("
                    "id INTEGER PRIMARY KEY AUTOINCREMENT, actor_user_id TEXT, actor_role TEXT, org_id TEXT, "
                    "action TEXT, resource_type TEXT, resource_id TEXT, request_id TEXT, metadata_json TEXT, created_at REAL)"
                )
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS login_failures ("
                    "owner_ref TEXT PRIMARY KEY, failures INTEGER NOT NULL, locked_until REAL NOT NULL, "
                    "updated_at REAL NOT NULL DEFAULT 0)"
                )
                tp_service.ensure_tables(conn)
            finally:
                conn.close()

            lock = threading.RLock()
            hash_pw = lambda pw, salt: relay.digest(salt.hex() + ":" + pw)
            _, t_reg = tp_service.teacher_register(db_fn, lock, hash_pw, relay.digest, {
                "name": "王老师", "title": "讲师", "school": "华中科技大学",
                "email": "wang.csv@hust.edu.cn", "password": "pass1234",
            })
            t_user = tp_service.require_tp_user(db_fn, relay.digest, t_reg["token"], expected_role="teacher")
            tp_service.admin_grant_teacher_quota(
                db_fn, lock, {"role": "platform_admin", "user_id": "adm"}, t_user["id"], {"deltaTokens": 5000000}
            )
            _, cls_res = tp_service.teacher_create_class(db_fn, lock, t_user, {
                "courseName": "编译原理", "className": "CP-1", "suggestedPerStudent": 200000, "dailyLimitPerStudent": 100000,
            })
            cid = cls_res["cls"]["id"]
            ccode = cls_res["cls"]["claimCode"]

            _, imp = tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                "rawText": "u1@hust.edu.cn,一\nu2@hust.edu.cn,二\nu3@hust.edu.cn,三", "mode": "allocate", "perStudentQuota": 200000,
            })
            m1_id, m2_id, m3_id = [m["id"] for m in imp["members"]]
            _, imp_z = tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                "rawText": "u4@hust.edu.cn,四", "mode": "zero",
            })
            m4_id = imp_z["members"][0]["id"]

            def reg_claim(name, email):
                _, r = tp_service.student_register(db_fn, lock, hash_pw, relay.digest, {
                    "name": name, "school": "华中科技大学", "email": email, "password": "pass1234",
                })
                su = tp_service.require_tp_user(db_fn, relay.digest, r["token"], expected_role="student")
                tp_service.student_claim(db_fn, lock, relay_db, su, {"claimCode": ccode})

            reg_claim("一", "u1@hust.edu.cn")
            reg_claim("二", "u2@hust.edu.cn")

            _, before_cls = tp_service.teacher_get_class(db_fn, relay_db, t_user, cid)
            before_order = [r["id"] for r in before_cls["roster"]]

            tp_service.teacher_lab_reward(db_fn, lock, relay_db, t_user, cid, {
                "memberIds": [m1_id], "rewardTokens": 50000, "reason": "实验满分",
            })
            tp_service.teacher_adjust_member(db_fn, lock, relay_db, t_user, cid, m1_id, {
                "newBaseQuota": 250000, "reason": "增配",
            })
            tp_service.teacher_toggle_pause(db_fn, lock, relay_db, t_user, cid, m2_id)
            tp_service.teacher_toggle_pause(db_fn, lock, relay_db, t_user, cid, m2_id)
            tp_service.teacher_toggle_pause(db_fn, lock, relay_db, t_user, cid, m2_id)

            _, after_cls = tp_service.teacher_get_class(db_fn, relay_db, t_user, cid)
            self.assertEqual([r["id"] for r in after_cls["roster"]], before_order)

            csv_bytes, _ = tp_service.teacher_export_class_csv(db_fn, t_user, cid)
            csv_text = csv_bytes.decode("utf-8")
            self.assertIn("一,u1@hust.edu.cn,已认领活跃,", csv_text)
            self.assertIn("二,u2@hust.edu.cn,已暂停,", csv_text)
            self.assertIn("三,u3@hust.edu.cn,待认领,", csv_text)
            self.assertIn("四,u4@hust.edu.cn,待配发 0 额度,", csv_text)
            for raw_enum in ("pending_claim", "active", "paused", "archived"):
                self.assertNotIn(raw_enum, csv_text)

            _, md1 = tp_service.teacher_get_member_detail(db_fn, relay_db, t_user, cid, m1_id)
            self.assertTrue({"initial_base", "adjust", "lab_reward"}.issubset({x["entryType"] for x in md1["quotaLogs"]}))
            self.assertEqual(len(md1["rewardRecords"]), 1)
            self.assertIsInstance(md1["recentCalls"], list)

            conn = db_fn()
            try:
                gp_ledger = conn.execute("SELECT COUNT(*) FROM tp_pool_ledger WHERE entry_type = 'guardrail_pause'").fetchone()[0]
                gp_qlogs = conn.execute("SELECT COUNT(*) FROM tp_member_quota_logs WHERE entry_type = 'guardrail_pause'").fetchone()[0]
                audits = [r[0] for r in conn.execute("SELECT action FROM audit_events ORDER BY id ASC").fetchall()]
            finally:
                conn.close()
            self.assertEqual(gp_ledger, 0)
            self.assertEqual(gp_qlogs, 0)
            self.assertEqual(audits, ["tp.teacher.grant_quota", "tp.member.pause", "tp.member.resume", "tp.member.pause"])

            tp_service.teacher_archive_settle(db_fn, lock, relay_db, t_user, cid)
            csv_arch_bytes, _ = tp_service.teacher_export_class_csv(db_fn, t_user, cid)
            csv_arch_text = csv_arch_bytes.decode("utf-8")
            self.assertIn("已结课停用", csv_arch_text)
            self.assertNotIn("archived", csv_arch_text)
            _, md3 = tp_service.teacher_get_member_detail(db_fn, relay_db, t_user, cid, m3_id)
            self.assertTrue({"initial_base", "settle_reclaim"}.issubset({x["entryType"] for x in md3["quotaLogs"]}))

    def test_legacy_model_aliases_fold_cleanly(self):
        expected_all = [
            "deepseek-flash",
            "deepseek-v4-pro",
            "deepseek-v4.1-flash-1214",
            "deepseek-v4.1-flash-1017",
            "glm-5.4",
            "glm-5.3",
            "glm-5.3-flash",
        ]
        self.assertEqual(
            tp_service._parse_allowed_models_json('["deepseek-chat", "deepseek-flash", "deepseek-reasoner"]'),
            ["deepseek-flash", "deepseek-v4-pro"],
        )
        self.assertEqual(tp_service._parse_allowed_models_json("[]"), expected_all)
        expected_usage = {m: 0 for m in expected_all}
        expected_usage["deepseek-flash"] = 2000
        expected_usage["deepseek-v4-pro"] = 450
        self.assertEqual(
            tp_service._normalize_model_usage({
                "deepseek-chat": {"tokens": 1200, "calls": 3},
                "deepseek-flash": {"tokens": 800, "calls": 2},
                "deepseek-reasoner": 450,
            }),
            expected_usage,
        )
        with self.assertRaises(ValueError):
            tp_service._normalize_models(["deepseek-chat"])

    def test_email_roster_pure_email_claim_and_legacy_backfill(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(
            fake,
            DEMO_ALLOW_RESET="1",
            TP_ENFORCE_ADMISSION="1",
            TP_REQUIRE_EMAIL_OTP="1",
            TP_SMTP_SINK_FILE=os.path.join(tmp, "sink.jsonl"),
        ):
            sink_path = os.path.join(tmp, "sink.jsonl")
            relay_db = os.path.join(tmp, "relay.sqlite")
            main_db = os.path.join(tmp, "main.sqlite")
            relay.init(relay_db)

            def read_codes():
                with open(sink_path, "r", encoding="utf-8") as fh:
                    return [json.loads(line) for line in fh if line.strip()]

            def db_fn():
                conn = sqlite3.connect(main_db, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            # 1) 构造旧库结构（tp_class_members 尚无 student_email 列）验证幂等迁移与回填
            conn = db_fn()
            try:
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS audit_events ("
                    "id INTEGER PRIMARY KEY AUTOINCREMENT, actor_user_id TEXT, actor_role TEXT, org_id TEXT, "
                    "action TEXT, resource_type TEXT, resource_id TEXT, request_id TEXT, metadata_json TEXT, created_at REAL)"
                )
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS login_failures ("
                    "owner_ref TEXT PRIMARY KEY, failures INTEGER NOT NULL, locked_until REAL NOT NULL, "
                    "updated_at REAL NOT NULL DEFAULT 0)"
                )
                conn.execute(
                    """CREATE TABLE tp_teachers (
                        id TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL DEFAULT '讲师',
                        school TEXT NOT NULL, email TEXT NOT NULL, email_norm TEXT NOT NULL UNIQUE,
                        pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL,
                        wallet_granted_total INTEGER NOT NULL DEFAULT 0,
                        created_at REAL NOT NULL, updated_at REAL NOT NULL
                    )"""
                )
                conn.execute(
                    """CREATE TABLE tp_students (
                        id TEXT PRIMARY KEY, student_no TEXT NOT NULL UNIQUE,
                        student_no_norm TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
                        school TEXT NOT NULL, email TEXT NOT NULL, email_norm TEXT NOT NULL UNIQUE,
                        pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL,
                        created_at REAL NOT NULL, updated_at REAL NOT NULL
                    )"""
                )
                conn.execute(
                    """CREATE TABLE tp_quota_applications (
                        id TEXT PRIMARY KEY, teacher_id TEXT NOT NULL, requested_tokens INTEGER NOT NULL,
                        reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
                        review_note TEXT, reviewed_by TEXT, request_id TEXT,
                        created_at REAL NOT NULL, reviewed_at REAL
                    )"""
                )
                conn.execute(
                    """CREATE TABLE tp_class_members (
                        id TEXT PRIMARY KEY, class_id TEXT NOT NULL,
                        student_no TEXT NOT NULL, student_no_norm TEXT NOT NULL,
                        student_name TEXT NOT NULL, student_user_id TEXT,
                        course_owner_ref TEXT NOT NULL UNIQUE,
                        status TEXT NOT NULL DEFAULT 'pending_claim', pause_reason TEXT,
                        base_quota INTEGER NOT NULL DEFAULT 0,
                        reward_quota_total INTEGER NOT NULL DEFAULT 0,
                        total_quota INTEGER NOT NULL DEFAULT 0,
                        used_tokens_cached INTEGER NOT NULL DEFAULT 0,
                        today_used_cached INTEGER NOT NULL DEFAULT 0,
                        prompt_tokens_cached INTEGER NOT NULL DEFAULT 0,
                        completion_tokens_cached INTEGER NOT NULL DEFAULT 0,
                        call_count_cached INTEGER NOT NULL DEFAULT 0,
                        last_call_at REAL, orig_total_snapshot INTEGER,
                        reclaimed_quota INTEGER NOT NULL DEFAULT 0,
                        api_key_masked TEXT, claimed_at REAL,
                        created_at REAL NOT NULL, updated_at REAL NOT NULL
                    )"""
                )
                now = time.time()
                conn.execute(
                    "INSERT INTO tp_students VALUES ('stu_legacy1', '2024001', '2024001', '旧生一', 'HUST', 'Leg1@Hust.edu.cn', 'leg1@hust.edu.cn', 'aa', 'bb', ?, ?)",
                    (now, now),
                )
                conn.execute(
                    "INSERT INTO tp_students VALUES ('stu_legacy2', '2024002', '2024002', '旧生二', 'HUST', 'Leg2@Hust.edu.cn', 'leg2@hust.edu.cn', 'aa', 'bb', ?, ?)",
                    (now, now),
                )
                conn.execute(
                    "INSERT INTO tp_class_members (id, class_id, student_no, student_no_norm, student_name, student_user_id, course_owner_ref, status, created_at, updated_at) "
                    "VALUES ('m_leg1', 'cls_leg', '2024001', '2024001', '旧生一', 'stu_legacy1', 'tpk_legacy_38', 'active', ?, ?)",
                    (now, now),
                )
                conn.execute(
                    "INSERT INTO tp_class_members (id, class_id, student_no, student_no_norm, student_name, student_user_id, course_owner_ref, status, created_at, updated_at) "
                    "VALUES ('m_leg2', 'cls_leg', '2024002', '2024002', '旧生二', NULL, 'tpk_legacy_39', 'pending_claim', ?, ?)",
                    (now, now),
                )
                tp_service.ensure_tables(conn)
                tp_service.ensure_tables(conn)
                lm1 = conn.execute("SELECT student_email, student_email_norm, course_owner_ref FROM tp_class_members WHERE id = 'm_leg1'").fetchone()
                lm2 = conn.execute("SELECT student_email, student_email_norm, course_owner_ref FROM tp_class_members WHERE id = 'm_leg2'").fetchone()
                self.assertEqual((lm1["student_email"], lm1["student_email_norm"], lm1["course_owner_ref"]), ("Leg1@Hust.edu.cn", "leg1@hust.edu.cn", "tpk_legacy_38"))
                self.assertEqual((lm2["student_email"], lm2["student_email_norm"], lm2["course_owner_ref"]), ("Leg2@Hust.edu.cn", "leg2@hust.edu.cn", "tpk_legacy_39"))
            finally:
                conn.close()

            lock = threading.RLock()
            hash_pw = lambda pw, salt: relay.digest(salt.hex() + ":" + pw)

            # 2) 白名单开教师 + 建班 + 纯邮箱/混合邮箱导入 + 非邮箱拒绝
            tp_service.admin_add_whitelist(db_fn, lock, {"role": "platform_admin", "user_id": "adm"}, {
                "email": "t.pure@bjtu.edu.cn", "targetRole": "teacher",
            })
            tp_service.auth_send_code(db_fn, lock, {"purpose": "teacher_register", "email": "t.pure@bjtu.edu.cn"})
            _, t_reg = tp_service.teacher_register(db_fn, lock, hash_pw, relay.digest, {
                "name": "纯邮箱教师", "title": "教授", "school": "北京交通大学",
                "email": "t.pure@bjtu.edu.cn", "password": "pass1234", "emailCode": read_codes()[-1]["code"],
            })
            t_user = tp_service.require_tp_user(db_fn, relay.digest, t_reg["token"], expected_role="teacher")
            tp_service.admin_grant_teacher_quota(
                db_fn, lock, {"role": "platform_admin", "user_id": "adm"}, t_user["id"], {"deltaTokens": 5000000}
            )
            _, cls_res = tp_service.teacher_create_class(db_fn, lock, t_user, {
                "courseName": "机器学习", "className": "ML-1",
                "suggestedPerStudent": 300000, "dailyLimitPerStudent": 100000,
            })
            cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]

            with self.assertRaises(ValueError):
                tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                    "rawText": "202401001,王梓轩", "mode": "allocate", "perStudentQuota": 300000,
                })

            code, imp = tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                "rawText": "pure_a@163.com\n林思语 pure_b@bjtu.edu.cn\npure_c@qq.com,陈浩",
                "mode": "allocate", "perStudentQuota": 300000,
            })
            self.assertEqual(code, 200, imp)
            self.assertEqual(imp["members"][0]["email"], "pure_a@163.com")
            self.assertEqual(imp["members"][0]["name"], "")
            self.assertEqual(imp["members"][1]["email"], "pure_b@bjtu.edu.cn")
            self.assertEqual(imp["members"][1]["name"], "林思语")

            # 3) 未导入邮箱注册被 403 拒绝；两名导入学生均无 studentNo 注册成功（不发生 UNIQUE 冲突）
            code, deny_sc = tp_service.auth_send_code(db_fn, lock, {
                "purpose": "student_register", "email": "not_in_roster@163.com", "name": "路人",
            })
            self.assertEqual(code, 403, deny_sc)

            code, sc_a = tp_service.auth_send_code(db_fn, lock, {
                "purpose": "student_register", "email": "pure_a@163.com", "name": "王梓轩",
            })
            self.assertEqual(code, 200, sc_a)
            code, reg_a = tp_service.student_register(db_fn, lock, hash_pw, relay.digest, {
                "name": "王梓轩", "school": "北京交通大学",
                "email": "pure_a@163.com", "password": "pass1234", "emailCode": read_codes()[-1]["code"],
            })
            self.assertEqual(code, 201, reg_a)
            sa = tp_service.require_tp_user(db_fn, relay.digest, reg_a["token"], expected_role="student")

            code, sc_b = tp_service.auth_send_code(db_fn, lock, {
                "purpose": "student_register", "email": "pure_b@bjtu.edu.cn", "name": "林思语",
            })
            self.assertEqual(code, 200, sc_b)
            code, reg_b = tp_service.student_register(db_fn, lock, hash_pw, relay.digest, {
                "name": "林思语", "school": "北京交通大学",
                "email": "pure_b@bjtu.edu.cn", "password": "pass1234", "emailCode": read_codes()[-1]["code"],
            })
            self.assertEqual(code, 201, reg_b)

            # 4) 纯邮箱学生注册后名单姓名已回填，pendingCourses 不泄露 claimCode，错误认领码 404，正确认领码 200
            _, cls_after = tp_service.teacher_get_class(db_fn, relay_db, t_user, cid)
            by_em = {r["email"]: r for r in cls_after["roster"]}
            self.assertEqual(by_em["pure_a@163.com"]["name"], "王梓轩")

            _, boot_a = tp_service.student_bootstrap(db_fn, relay_db, sa)
            self.assertEqual(len(boot_a["pendingCourses"]), 1)
            self.assertEqual(boot_a["pendingCourses"][0]["claimCode"], "")

            code, bad_cl = tp_service.student_claim(db_fn, lock, relay_db, sa, {"claimCode": "BAD999"})
            self.assertEqual(code, 404, bad_cl)
            code, ok_cl = tp_service.student_claim(db_fn, lock, relay_db, sa, {"claimCode": ccode})
            self.assertEqual(code, 200, ok_cl)
            self.assertTrue((ok_cl["initialPlainKey"] or "").startswith("sk-"))

    def test_classify_relay_401_offline_cached_and_personal_portal_fallback(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = os.path.join(tmpdir, "main.sqlite")
            relay_db = os.path.join(tmpdir, "relay.sqlite")
            migrations.migrate(db_path)
            relay.init(relay_db)

            def db_fn():
                conn = sqlite3.connect(db_path, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            now = time.time()

            # 注入课程成员：New-API 不可用时依据 used_tokens_cached >= total_quota 判 402
            conn = db_fn()
            try:
                tp_service.ensure_tables(conn)
                conn.execute(
                    "INSERT INTO tp_teachers (id, name, title, school, email, email_norm, pw_salt, pw_hash, created_at, updated_at) "
                    "VALUES ('t1', '周老师', '教授', 'HUST', 'z@hust.edu.cn', 'z@hust.edu.cn', 's', 'h', ?, ?)",
                    (now, now),
                )
                conn.execute(
                    "INSERT INTO tp_classes (id, teacher_id, course_name, class_name, term_label, claim_code, lifecycle, "
                    "suggested_per_student, daily_limit_per_student, low_balance_warn_pct, allowed_models_json, created_at, updated_at) "
                    "VALUES ('c1', 't1', 'OS', 'OS-1', '2026', 'ABC123', 'active', 1000, 0, 15, '[\"deepseek-flash\"]', ?, ?)",
                    (now, now),
                )
                conn.execute(
                    "INSERT INTO tp_class_members (id, class_id, student_no, student_no_norm, student_name, "
                    "course_owner_ref, status, total_quota, used_tokens_cached, created_at, updated_at) "
                    "VALUES ('m1', 'c1', 's@hust.edu.cn', 's@hust.edu.cn', '生1', 'tpk_c1_s1', 'active', 1000, 1000, ?, ?)",
                    (now, now),
                )
                # 个人门户兼容：被冻结账号 -> 403；余额耗尽 -> 402
                conn.execute(
                    "INSERT INTO students (owner_ref, mode, identity, pw_salt, pw_hash, balance, spent, created_at, risk_status) "
                    "VALUES ('portal_frozen', 'student', 'p1', 's', 'h', 5000, 100, ?, 'frozen')",
                    (now,),
                )
                conn.execute(
                    "INSERT INTO students (owner_ref, mode, identity, pw_salt, pw_hash, balance, spent, created_at, risk_status) "
                    "VALUES ('portal_empty', 'student', 'p2', 's', 'h', 500, 500, ?, 'normal')",
                    (now,),
                )
                conn.commit()
            finally:
                conn.close()

            rconn = relay.connect(relay_db)
            try:
                rconn.execute(
                    "INSERT INTO relay_keys (id, owner_ref, key_hash, key_hint, channel_id, status, state, upstream_status, "
                    "quota, remaining_quota, used_quota, issue_request_id, created_at) "
                    "VALUES ('rk_m1', 'tpk_c1_s1', ?, 'sk-m…1111', ?, 'active', 'active', 1, 1000, 100, 900, 'req1', ?)",
                    (relay.digest("sk-course-exhausted"), relay.NEWAPI_CHANNEL, now),
                )
                rconn.execute(
                    "INSERT INTO relay_keys (id, owner_ref, key_hash, key_hint, channel_id, status, state, upstream_status, "
                    "quota, remaining_quota, used_quota, issue_request_id, created_at) "
                    "VALUES ('rk_pf', 'portal_frozen', ?, 'sk-p…1111', ?, 'active', 'active', 1, 5000, 4900, 100, 'req2', ?)",
                    (relay.digest("sk-portal-frozen"), relay.NEWAPI_CHANNEL, now),
                )
                rconn.execute(
                    "INSERT INTO relay_keys (id, owner_ref, key_hash, key_hint, channel_id, status, state, upstream_status, "
                    "quota, remaining_quota, used_quota, issue_request_id, created_at) "
                    "VALUES ('rk_pe', 'portal_empty', ?, 'sk-p…2222', ?, 'active', 'active', 1, 500, 0, 500, 'req3', ?)",
                    (relay.digest("sk-portal-empty"), relay.NEWAPI_CHANNEL, now),
                )
                rconn.commit()
            finally:
                rconn.close()

            with mock.patch.dict(os.environ, {"NEW_API_ENABLED": "0"}):
                c1, b1 = tp_service.classify_relay_401(db_fn, relay_db, "sk-course-exhausted", "/v1/messages")
                self.assertEqual(c1, 402, b1)
                self.assertEqual(b1["error"]["code"], "insufficient_quota")

                c2, b2 = tp_service.classify_relay_401(db_fn, relay_db, "sk-portal-frozen", "/v1/chat/completions")
                self.assertEqual(c2, 403, b2)
                self.assertEqual(b2["error"]["code"], "key_paused")

                c3, b3 = tp_service.classify_relay_401(db_fn, relay_db, "sk-portal-empty", "/v1/chat/completions")
                self.assertEqual(c3, 402, b3)
                self.assertEqual(b3["error"]["code"], "insufficient_quota")

    def test_seven_models_relay_sync_and_telemetry_aggregation(self):
        new_five = [
            "deepseek-v4.1-flash-1214",
            "deepseek-v4.1-flash-1017",
            "glm-5.4",
            "glm-5.3",
            "glm-5.3-flash",
        ]
        all_seven = ["deepseek-flash", "deepseek-v4-pro"] + new_five
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(
            fake,
            NEW_API_ALLOWED_MODELS=",".join(all_seven),
        ):
            relay_db = os.path.join(tmp, "relay.sqlite")
            relay.init(relay_db)
            relay_telemetry.init_telemetry(relay_db)
            owner = "tpk_7models_s1"

            issued = relay.issue_key(relay_db, owner, "r1", quota=500000, allowed_models=new_five)
            self.assertEqual(issued["status"], "active")
            tname = relay.token_name(owner, "r1")
            self.assertEqual(fake.token_by_name(tname)["model_limits"], ",".join(new_five))

            relay.update_owner_models(relay_db, owner, ["glm-5.4", "glm-5.3-flash", "deepseek-v4.1-flash-1017"])
            self.assertEqual(
                fake.token_by_name(tname)["model_limits"],
                "glm-5.4,glm-5.3-flash,deepseek-v4.1-flash-1017",
            )

            now_ts = int(time.time())
            for idx, mname in enumerate(new_five, start=1):
                fake.add_log(
                    tname, model_name=mname,
                    prompt_tokens=100 * idx, completion_tokens=50 * idx, quota=150 * idx,
                    created_at=now_ts + idx,
                )
            relay_telemetry.sync_once(relay_db)

            mtel = relay_telemetry.get_course_member_telemetry(relay_db, owner, now=now_ts + 60)
            ctel = relay_telemetry.get_class_telemetry(relay_db, [owner], now=now_ts + 60)
            for idx, mname in enumerate(new_five, start=1):
                self.assertEqual(mtel["model_usage"][mname]["tokens"], 150 * idx)
                self.assertEqual(mtel["model_usage"][mname]["calls"], 1)
                self.assertEqual(ctel["class_model_usage"][mname], 150 * idx)
            self.assertEqual(set(ctel["class_model_usage"].keys()), set(all_seven))

    def test_claim_and_rotate_concurrent_archiving_or_pause_compensation(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            main_db = os.path.join(tmp, "main.sqlite")
            relay_db = os.path.join(tmp, "relay.sqlite")
            migrations.migrate(main_db)
            relay.init(relay_db)

            def db_fn():
                conn = sqlite3.connect(main_db, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            conn = db_fn()
            try:
                tp_service.ensure_tables(conn)
            finally:
                conn.close()

            lock = threading.RLock()
            hash_pw = lambda pw, salt: relay.digest(salt.hex() + ":" + pw)
            _, t_reg = tp_service.teacher_register(db_fn, lock, hash_pw, relay.digest, {
                "name": "陈老师", "title": "教授", "school": "华中科技大学",
                "email": "chen.race@hust.edu.cn", "password": "pass1234",
            })
            t_user = tp_service.require_tp_user(db_fn, relay.digest, t_reg["token"], expected_role="teacher")
            tp_service.admin_grant_teacher_quota(
                db_fn, lock, {"role": "platform_admin", "user_id": "adm"}, t_user["id"], {"deltaTokens": 5000000}
            )
            _, cls_res = tp_service.teacher_create_class(db_fn, lock, t_user, {
                "courseName": "并发系统", "className": "CONC-1", "suggestedPerStudent": 300000,
            })
            cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]

            _, imp = tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                "rawText": "race1@hust.edu.cn,竞态生1\nrace2@hust.edu.cn,竞态生2",
                "mode": "allocate", "perStudentQuota": 300000,
            })
            m1_id, m2_id = imp["members"][0]["id"], imp["members"][1]["id"]

            def reg_stu(name, email):
                _, sr = tp_service.student_register(db_fn, lock, hash_pw, relay.digest, {
                    "name": name, "school": "华中科技大学", "email": email, "password": "pass1234",
                })
                return tp_service.require_tp_user(db_fn, relay.digest, sr["token"], expected_role="student")

            s1 = reg_stu("竞态生1", "race1@hust.edu.cn")
            s2 = reg_stu("竞态生2", "race2@hust.edu.cn")

            # 1) student_claim 锁外发 Key 期间遇到班级进入 archiving -> 二次拦截 409、不返明文并补偿吊销上游 Key
            orig_issue = tp_service._relay_issue_key

            def _issue_then_archiving(*args, **kwargs):
                res = orig_issue(*args, **kwargs)
                c = db_fn()
                try:
                    c.execute("UPDATE tp_classes SET lifecycle = 'archiving' WHERE id = ?", (cid,))
                    c.commit()
                finally:
                    c.close()
                return res

            with mock.patch.object(tp_service, "_relay_issue_key", side_effect=_issue_then_archiving):
                c_claim, r_claim = tp_service.student_claim(db_fn, lock, relay_db, s1, {"claimCode": ccode})
            self.assertEqual(c_claim, 409, r_claim)
            self.assertNotIn("initialPlainKey", r_claim)
            self.assertEqual(len(fake.tokens), 0)
            ref1 = tp_service.course_owner_ref_of(cid, "race1@hust.edu.cn")
            self.assertEqual(relay.status_for_owner(relay_db, ref1), "none")
            with relay.connect(relay_db) as rconn:
                rk_states = [
                    r[0] for r in rconn.execute(
                        "SELECT state FROM relay_keys WHERE owner_ref = ?", (ref1,)
                    ).fetchall()
                ]
            self.assertEqual(rk_states, ["revoked"])

            # archiving 期间所有班级写操作一律阻断，但重试 archive_settle 可幂等收敛为 archived
            self.assertEqual(tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                "rawText": "race3@hust.edu.cn,竞态生3", "mode": "zero",
            })[0], 409)
            self.assertEqual(tp_service.teacher_lab_reward(db_fn, lock, relay_db, t_user, cid, {
                "memberIds": [m2_id], "rewardTokens": 1000,
            })[0], 409)
            c_settle, r_settle = tp_service.teacher_archive_settle(db_fn, lock, relay_db, t_user, cid)
            self.assertEqual(c_settle, 200, r_settle)
            self.assertEqual(r_settle["cls"]["lifecycle"], "archived")

            # 2) 新建班级 CONC-2 测试 student_claim 遇暂停 -> 403 且禁用上游 Key；student_rotate_key 遇暂停 -> 403 且禁用新 Key
            _, cls2 = tp_service.teacher_create_class(db_fn, lock, t_user, {
                "courseName": "并发系统2", "className": "CONC-2", "suggestedPerStudent": 300000,
            })
            cid2, ccode2 = cls2["cls"]["id"], cls2["cls"]["claimCode"]
            _, imp2 = tp_service.teacher_import_roster(db_fn, lock, t_user, cid2, {
                "rawText": "race1@hust.edu.cn,竞态生1\nrace2@hust.edu.cn,竞态生2",
                "mode": "allocate", "perStudentQuota": 300000,
            })
            m2_1_id, m2_2_id = imp2["members"][0]["id"], imp2["members"][1]["id"]

            def _issue_then_pause(*args, **kwargs):
                res = orig_issue(*args, **kwargs)
                c = db_fn()
                try:
                    c.execute("UPDATE tp_class_members SET status = 'paused', pause_reason = 'manual' WHERE id = ?", (m2_1_id,))
                    c.commit()
                finally:
                    c.close()
                return res

            with mock.patch.object(tp_service, "_relay_issue_key", side_effect=_issue_then_pause):
                c_pclaim, r_pclaim = tp_service.student_claim(db_fn, lock, relay_db, s1, {"claimCode": ccode2})
            self.assertEqual(c_pclaim, 403, r_pclaim)
            self.assertNotIn("initialPlainKey", r_pclaim)
            ref2_1 = tp_service.course_owner_ref_of(cid2, "race1@hust.edu.cn")
            with relay.connect(relay_db) as rconn:
                pid2_1 = int(rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'", (ref2_1,)
                ).fetchone()[0])
            self.assertEqual(fake.tokens[pid2_1]["status"], 2)

            # 竞态生2正常认领后，在 rotate 锁外期间被老师暂停 -> 403、不返新明文、不更新 masked、上游新 Key 被禁用
            c_ok2, r_ok2 = tp_service.student_claim(db_fn, lock, relay_db, s2, {"claimCode": ccode2})
            self.assertEqual(c_ok2, 200, r_ok2)
            old_masked = r_ok2["apiKeyMasked"]

            orig_rotate = tp_service._relay_rotate_key

            def _rotate_then_pause(*args, **kwargs):
                res = orig_rotate(*args, **kwargs)
                c = db_fn()
                try:
                    c.execute("UPDATE tp_class_members SET status = 'paused', pause_reason = 'manual' WHERE id = ?", (m2_2_id,))
                    c.commit()
                finally:
                    c.close()
                return res

            with mock.patch.object(tp_service, "_relay_rotate_key", side_effect=_rotate_then_pause):
                c_prot, r_prot = tp_service.student_rotate_key(db_fn, lock, relay_db, s2, cid2)
            self.assertEqual(c_prot, 403, r_prot)
            self.assertNotIn("key", r_prot)
            ref2_2 = tp_service.course_owner_ref_of(cid2, "race2@hust.edu.cn")
            with relay.connect(relay_db) as rconn:
                pid2_2 = int(rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'", (ref2_2,)
                ).fetchone()[0])
            self.assertEqual(fake.tokens[pid2_2]["status"], 2)
            c = db_fn()
            try:
                cur_masked = c.execute("SELECT api_key_masked FROM tp_class_members WHERE id = ?", (m2_2_id,)).fetchone()[0]
            finally:
                c.close()
            self.assertEqual(cur_masked, old_masked)

    def test_class_telemetry_no_n_plus_1_and_sync_throttle(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(
            fake,
            RELAY_TELEMETRY_SYNC_MIN_INTERVAL="0",
        ):
            main_db = os.path.join(tmp, "main.sqlite")
            relay_db = os.path.join(tmp, "relay.sqlite")
            migrations.migrate(main_db)
            relay.init(relay_db)

            def db_fn():
                conn = sqlite3.connect(main_db, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            conn = db_fn()
            try:
                tp_service.ensure_tables(conn)
            finally:
                conn.close()

            lock = threading.RLock()
            hash_pw = lambda pw, salt: relay.digest(salt.hex() + ":" + pw)
            _, t_reg = tp_service.teacher_register(db_fn, lock, hash_pw, relay.digest, {
                "name": "优化师", "title": "教授", "school": "华中科技大学",
                "email": "opt.cls@hust.edu.cn", "password": "pass1234",
            })
            t_user = tp_service.require_tp_user(db_fn, relay.digest, t_reg["token"], expected_role="teacher")
            tp_service.admin_grant_teacher_quota(
                db_fn, lock, {"role": "platform_admin", "user_id": "adm"}, t_user["id"], {"deltaTokens": 5000000}
            )
            _, cls_res = tp_service.teacher_create_class(db_fn, lock, t_user, {
                "courseName": "高性能系统", "className": "PERF-1", "suggestedPerStudent": 500000,
            })
            cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]
            _, imp = tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
                "rawText": "p1@hust.edu.cn,生1\np2@hust.edu.cn,生2",
                "mode": "allocate", "perStudentQuota": 500000,
            })

            for nm, em in (("生1", "p1@hust.edu.cn"), ("生2", "p2@hust.edu.cn")):
                _, sr = tp_service.student_register(db_fn, lock, hash_pw, relay.digest, {
                    "name": nm, "school": "华中科技大学", "email": em, "password": "pass1234",
                })
                su = tp_service.require_tp_user(db_fn, relay.digest, sr["token"], expected_role="student")
                tp_service.student_claim(db_fn, lock, relay_db, su, {"claimCode": ccode})

            ref1 = tp_service.course_owner_ref_of(cid, "p1@hust.edu.cn")
            ref2 = tp_service.course_owner_ref_of(cid, "p2@hust.edu.cn")
            with relay.connect(relay_db) as rconn:
                tname1 = rconn.execute("SELECT token_name FROM relay_keys WHERE owner_ref = ?", (ref1,)).fetchone()[0]
                tname2 = rconn.execute("SELECT token_name FROM relay_keys WHERE owner_ref = ?", (ref2,)).fetchone()[0]

            now_ts = int(time.time())
            fake.add_log(tname1, model_name="deepseek-flash", prompt_tokens=100, completion_tokens=50, quota=150, created_at=now_ts)
            fake.add_log(tname2, model_name="glm-5.4", prompt_tokens=300, completion_tokens=100, quota=400, created_at=now_ts + 1)

            # 1) 验证 sync_once 节流与强制刷新及并发非阻塞跳过
            r1 = relay_telemetry.sync_once(relay_db, min_interval_sec=5.0, non_blocking=True)
            self.assertEqual(r1["newapi_events"], 2)
            r2 = relay_telemetry.sync_once(relay_db, min_interval_sec=5.0, non_blocking=True)
            self.assertEqual(r2, {"skipped": True, "reason": "throttled"})

            fake.add_log(tname1, model_name="glm-5.3", prompt_tokens=40, completion_tokens=10, quota=50, created_at=now_ts + 2)
            r3 = relay_telemetry.sync_once(relay_db, min_interval_sec=0.0, non_blocking=False)
            self.assertEqual(r3["newapi_events"], 1)

            # 持 _SYNC_LOCK 时 non_blocking=True 立即返回 in_progress
            with relay_telemetry._SYNC_LOCK:
                r_busy = relay_telemetry.sync_once(relay_db, min_interval_sec=0.0, non_blocking=True)
            self.assertEqual(r_busy, {"skipped": True, "reason": "in_progress"})

            # 2) 验证 get_class_telemetry 聚合每成员 model_usage 且 teacher_get_class 零 N+1
            ctel = relay_telemetry.get_class_telemetry(relay_db, [ref1, ref2], now=now_ts + 10)
            self.assertEqual(ctel["per_owner"][ref1]["model_usage"]["deepseek-flash"], 150)
            self.assertEqual(ctel["per_owner"][ref1]["model_usage"]["glm-5.3"], 50)
            self.assertEqual(ctel["per_owner"][ref2]["model_usage"]["glm-5.4"], 400)

            with mock.patch.object(
                tp_service, "_telemetry_get_course_member",
                side_effect=AssertionError("teacher_get_class must not trigger N+1"),
            ):
                c_cls, d_cls = tp_service.teacher_get_class(db_fn, relay_db, t_user, cid)
            self.assertEqual(c_cls, 200)
            by_em = {r["email"]: r for r in d_cls["roster"]}
            self.assertEqual(by_em["p1@hust.edu.cn"]["modelUsage"]["deepseek-flash"], 150)
            self.assertEqual(by_em["p1@hust.edu.cn"]["modelUsage"]["glm-5.3"], 50)
            self.assertEqual(by_em["p2@hust.edu.cn"]["modelUsage"]["glm-5.4"], 400)
            self.assertEqual(d_cls["modelUsage"]["glm-5.4"], 400)

            # 归档后调用 teacher_get_class 同样零 N+1 查询
            tp_service.teacher_archive_settle(db_fn, lock, relay_db, t_user, cid)
            with mock.patch.object(
                tp_service, "_telemetry_get_course_member",
                side_effect=AssertionError("archived teacher_get_class must not trigger N+1"),
            ):
                c_arch, d_arch = tp_service.teacher_get_class(db_fn, relay_db, t_user, cid)
            self.assertEqual(c_arch, 200)
            self.assertEqual(d_arch["modelUsage"]["glm-5.4"], 400)

            # 3) init_telemetry 缓存命中，且删库重建后可自动重初始化
            with mock.patch.object(relay, "connect", wraps=relay.connect) as conn_spy:
                relay_telemetry.init_telemetry(relay_db)
                self.assertEqual(conn_spy.call_count, 0)
            for suffix in ("", "-wal", "-shm"):
                p = relay_db + suffix
                if os.path.exists(p):
                    os.remove(p)
            relay_telemetry.init_telemetry(relay_db)
            self.assertTrue(os.path.exists(relay_db))


if __name__ == "__main__":
    unittest.main()
