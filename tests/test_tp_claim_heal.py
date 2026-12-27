"""回归测试：并发/上游故障导致认领建钥失败后，读路径（取钥/打开课程）即时补发自愈。

复现 #37：认领时 New-API 建出了 token 但响应丢失（500），影子记录卡在
pending/failed，旧逻辑只在 state=='none' 时重建，学生取钥长期 503。修复后
reveal 与 student_get_course 调用 manual_reissue 即时补发，学生无需人工 rotate。
"""
import contextlib
import os
import sqlite3
import tempfile
import threading
import unittest
from unittest import mock

import relay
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
    }
    values.update(extra)
    with mock.patch.dict(os.environ, values, clear=False):
        yield


class TpClaimHealTests(unittest.TestCase):
    def _bootstrap(self, tmp, db_fn, lock):
        hash_pw = lambda pw, salt: relay.digest(salt.hex() + ":" + pw)
        digest_fn = relay.digest
        conn = db_fn()
        try:
            conn.execute(
                "CREATE TABLE IF NOT EXISTS audit_events ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, actor_user_id TEXT, actor_role TEXT, org_id TEXT, "
                "action TEXT, resource_type TEXT, resource_id TEXT, request_id TEXT, metadata_json TEXT, created_at REAL)"
            )
            tp_service.ensure_tables(conn)
        finally:
            conn.close()
        _, t_reg = tp_service.teacher_register(db_fn, lock, hash_pw, digest_fn, {
            "name": "张老师", "title": "副教授", "school": "华中科技大学",
            "email": "zhang.heal@hust.edu.cn", "password": "pass1234",
        })
        t_user = tp_service.require_tp_user(db_fn, digest_fn, t_reg["token"], expected_role="teacher")
        _, cls_res = tp_service.teacher_create_class(db_fn, lock, t_user, {
            "courseName": "数据结构", "className": "DS-1",
            "suggestedPerStudent": 100000, "dailyLimitPerStudent": 100000,
        })
        cid = cls_res["cls"]["id"]
        claim_code = cls_res["cls"]["claimCode"]
        tp_service.teacher_import_roster(db_fn, lock, t_user, cid, {
            "rawText": "202409001,甲", "mode": "allocate", "perStudentQuota": 100000,
        })
        _, r = tp_service.student_register(db_fn, lock, hash_pw, digest_fn, {
            "studentNo": "202409001", "name": "甲", "school": "华中科技大学",
            "email": "s1.heal@hust.edu.cn", "password": "pass1234",
        })
        s1 = tp_service.require_tp_user(db_fn, digest_fn, r["token"], expected_role="student")
        return t_user, cid, claim_code, s1

    def test_reveal_heals_stuck_key_after_dropped_create_response(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            relay_db = os.path.join(tmp, "relay.sqlite")
            main_db = os.path.join(tmp, "main.sqlite")
            relay.init(relay_db)

            def db_fn():
                conn = sqlite3.connect(main_db, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            lock = threading.RLock()
            _, cid, claim_code, s1 = self._bootstrap(tmp, db_fn, lock)

            # 认领时上游建出 token 但响应 500 丢失 -> key 卡住，claim 无明文。
            fake.fail_mode = "drop_create_response_once"
            code, c1 = tp_service.student_claim(db_fn, lock, relay_db, s1, {"claimCode": claim_code})
            self.assertEqual(code, 200)
            self.assertIsNone(c1["initialPlainKey"])
            self.assertIn(c1.get("keyStatus"), ("provisioning", "failed"))
            self.assertNotEqual(relay.status_for_owner(relay_db, _owner(relay_db)), "active")

            # 学生取钥：读路径即时补发，拿到可用 sk- 明文。
            code, rev = tp_service.student_reveal_key(db_fn, lock, relay_db, s1, cid)
            self.assertEqual(code, 200, rev)
            self.assertTrue(rev["key"].startswith("sk-"))
            self.assertEqual(relay.status_for_owner(relay_db, _owner(relay_db)), "active")

    def test_get_course_heals_stuck_key(self):
        with FakeNewApi() as fake, tempfile.TemporaryDirectory() as tmp, hard_quota_env(fake):
            relay_db = os.path.join(tmp, "relay.sqlite")
            main_db = os.path.join(tmp, "main.sqlite")
            relay.init(relay_db)

            def db_fn():
                conn = sqlite3.connect(main_db, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            lock = threading.RLock()
            _, cid, claim_code, s1 = self._bootstrap(tmp, db_fn, lock)

            fake.fail_mode = "drop_create_response_once"
            tp_service.student_claim(db_fn, lock, relay_db, s1, {"claimCode": claim_code})
            self.assertNotEqual(relay.status_for_owner(relay_db, _owner(relay_db)), "active")

            # 打开课程详情即触发惰性补发。
            code, _course = tp_service.student_get_course(db_fn, relay_db, s1, cid)
            self.assertEqual(code, 200)
            self.assertEqual(relay.status_for_owner(relay_db, _owner(relay_db)), "active")
            # 补发后取钥成功。
            code, rev = tp_service.student_reveal_key(db_fn, lock, relay_db, s1, cid)
            self.assertEqual(code, 200, rev)
            self.assertTrue(rev["key"].startswith("sk-"))


def _owner(relay_db):
    conn = sqlite3.connect(relay_db)
    conn.row_factory = sqlite3.Row
    try:
        row = conn.execute("SELECT owner_ref FROM relay_accounts LIMIT 1").fetchone()
        return row["owner_ref"] if row else None
    finally:
        conn.close()


if __name__ == "__main__":
    unittest.main()
