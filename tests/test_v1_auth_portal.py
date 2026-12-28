import io
import os
import sqlite3
import tempfile
import threading
import unittest
import zipfile
from unittest import mock

import app_server
import auth_otp_service
import config
import migrations
import portal_service
import relay
from identity import owner_ref_of
from tests.support import DemoServer


def _build_xlsx(rows):
    """用标准库构造最小有效 .xlsx 字节流用于白名单导入测试。"""
    sheet_rows = []
    for r_idx, row in enumerate(rows, 1):
        cells = []
        for c_idx, val in enumerate(row):
            col_letter = chr(ord("A") + c_idx)
            safe = (
                str(val)
                .replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
            )
            cells.append(f'<c r="{col_letter}{r_idx}" t="inlineStr"><is><t>{safe}</t></is></c>')
        sheet_rows.append(f'<row r="{r_idx}">{"".join(cells)}</row>')
    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetData>{"".join(sheet_rows)}</sheetData>'
        '</worksheet>'
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            "</Types>",
        )
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


class V1AuthAndPortalTests(unittest.TestCase):
    def test_otp_prod_closed_without_smtp_and_dev_lockout_and_admission_flow(self):
        # 生产默认（无 SMTP 且未设 OTP_DEV_MODE=1）绝不放开万能验证码
        with DemoServer(env_overrides={"OTP_DEV_CODE": "668822"}) as server:
            code, cfg = server.get("/api/v1/config")
            self.assertEqual(code, 200, cfg)
            self.assertEqual(cfg["productName"], "浣溪AI Lab")
            self.assertEqual([m["id"] for m in cfg["allowedModels"]], [m["id"] for m in config.V1_ALLOWED_MODELS])
            suffixes = {c["slug"]: c["emailSuffix"] for c in cfg["colleges"]}
            self.assertEqual(suffixes["hust-software"], "@hust.edu.cn")
            self.assertEqual(suffixes["whu-cs"], "@whu.edu.cn")

            code, denied = server.post("/api/v1/auth/email/send-code", {
                "orgSlug": "hust-software",
                "email": "alice@hust.edu.cn",
            })
            self.assertEqual(code, 503, denied)

            code, sq = server.get("/api/v1/public/square")
            self.assertEqual(code, 200, sq)
            self.assertGreaterEqual(len(sq["works"]), 1)
            self.assertGreaterEqual(len(sq["tutorials"]), 1)

        # 开启 OTP_DEV_MODE=1 验证后缀校验、60s 防重发、5 次错码作废锁 60s、白名单秒发 vs 待核验隔离
        with DemoServer(env_overrides={"OTP_DEV_MODE": "1", "OTP_DEV_CODE": "654321"}) as server:
            admin = server.admin_token()
            # 1) 后缀不匹配 -> 400
            code, bad_domain = server.post("/api/v1/auth/email/send-code", {
                "orgSlug": "hust-software",
                "email": "alice@whu.edu.cn",
            })
            self.assertEqual(code, 400, bad_domain)

            # 2) 先导入白名单 alice@hust.edu.cn（XLSX）
            xlsx_bytes = _build_xlsx([
                ["邮箱", "姓名", "学历"],
                ["alice@hust.edu.cn", "爱丽丝", "研究生"],
            ])
            code, imp = server.request(
                "POST",
                "/api/v1/ops/whitelist/import",
                raw=xlsx_bytes,
                token=admin,
                content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
            self.assertEqual(code, 200, imp)
            self.assertEqual(imp["importedCount"], 1)

            # 3) 发送验证码 + 60s 冷却
            code, sent = server.post("/api/v1/auth/email/send-code", {
                "orgSlug": "hust-software",
                "email": "alice@hust.edu.cn",
            })
            self.assertEqual(code, 200, sent)
            self.assertEqual(sent["cooldownSeconds"], 60)

            code, too_fast = server.post("/api/v1/auth/email/send-code", {
                "orgSlug": "hust-software",
                "email": "alice@hust.edu.cn",
            })
            self.assertEqual(code, 429, too_fast)

            # 4) 错 5 次锁定 60s 并作废该 OTP
            for i in range(4):
                code, err = server.post("/api/v1/auth/email/verify", {
                    "orgSlug": "hust-software",
                    "email": "alice@hust.edu.cn",
                    "code": "000000",
                })
                self.assertEqual(code, 401, (i, err))
            code, locked = server.post("/api/v1/auth/email/verify", {
                "orgSlug": "hust-software",
                "email": "alice@hust.edu.cn",
                "code": "000000",
            })
            self.assertEqual(code, 429, locked)
            # 锁定期内即使填对也被拒绝
            code, still_locked = server.post("/api/v1/auth/email/verify", {
                "orgSlug": "hust-software",
                "email": "alice@hust.edu.cn",
                "code": "654321",
            })
            self.assertEqual(code, 429, still_locked)

            # 5) 另一位白名单外同校学生 bob@hust.edu.cn -> pending_review（零额度、零 Key、零泄露）
            code, _ = server.post("/api/v1/auth/email/send-code", {
                "orgSlug": "hust-software",
                "email": "bob@hust.edu.cn",
            })
            self.assertEqual(code, 200)
            code, bob_auth = server.post("/api/v1/auth/email/verify", {
                "orgSlug": "hust-software",
                "email": "bob@hust.edu.cn",
                "code": "654321",
                "rememberMe": True,
                "requestId": "bob-verify-1",
            })
            self.assertEqual(code, 200, bob_auth)
            self.assertIsNone(bob_auth["initialPlainKey"])
            self.assertEqual(bob_auth["user"]["admissionStatus"], "pending_review")
            bob_token = bob_auth["token"]

            code, bob_ov = server.get("/api/v1/portal/overview", bob_token)
            self.assertEqual(code, 200, bob_ov)
            self.assertEqual(bob_ov["admissionStatus"], "pending_review")
            self.assertIsNone(bob_ov["quota"])
            self.assertIsNone(bob_ov["key"])
            self.assertIsNone(bob_ov["kpi"])
            self.assertIsNone(bob_ov["telemetry"])

            # pending_review 硬拦截 reveal / rotate
            code, _ = server.post("/api/v1/key/reveal", {}, bob_token)
            self.assertEqual(code, 403)
            code, _ = server.post("/api/v1/key/rotate", {"requestId": "bob-rot"}, bob_token)
            self.assertEqual(code, 403)

            # 6) 通过 CSV 补导 bob@hust.edu.cn 自动转正并发放 1,000,000 初始额度
            csv_body = "email,name,degree\nbob@hust.edu.cn,鲍勃,本科\n".encode("utf-8")
            code, imp_bob = server.request(
                "POST", "/api/v1/ops/whitelist/import", raw=csv_body, token=admin,
                content_type="text/csv; charset=utf-8",
            )
            self.assertEqual(code, 200, imp_bob)
            self.assertEqual(imp_bob["importedCount"], 1)
            self.assertEqual(imp_bob["promotedCount"], 1)

            code, bob_ov2 = server.get("/api/v1/portal/overview", bob_token)
            self.assertEqual(code, 200, bob_ov2)
            self.assertEqual(bob_ov2["admissionStatus"], "active")
            self.assertEqual(bob_ov2["quota"]["initialGranted"], 1_000_000)
            self.assertEqual(bob_ov2["quota"]["totalGranted"], 1_000_000)
            self.assertEqual(bob_ov2["key"]["state"], "active")

            # 再次用新验证码登录（或补导）幂等不重复发 1,000,000
            with sqlite3.connect(server.db_path) as conn:
                conn.execute("UPDATE email_otp_codes SET created_at = created_at - 120")
                conn.commit()
            code, _ = server.post("/api/v1/auth/email/send-code", {
                "orgSlug": "hust-software",
                "email": "bob@hust.edu.cn",
            })
            self.assertEqual(code, 200)
            code, bob_relogin = server.post("/api/v1/auth/email/verify", {
                "orgSlug": "hust-software",
                "email": "bob@hust.edu.cn",
                "code": "654321",
                "requestId": "bob-verify-2",
            })
            self.assertEqual(code, 200, bob_relogin)
            code, bob_ov3 = server.get("/api/v1/portal/overview", bob_relogin["token"])
            self.assertEqual(bob_ov3["quota"]["totalGranted"], 1_000_000)

    def test_admin_colleges_staff_roles_cross_tenant_and_risk_appeal_flow(self):
        with DemoServer(env_overrides={"OTP_DEV_MODE": "1", "OTP_DEV_CODE": "112233"}) as server:
            admin = server.admin_token()
            # 1) 平台端开通新学院并生成 dean_* / ops_* 初始口令
            code, created = server.post("/api/v1/admin/colleges", {
                "name": "中国科学技术大学计算机学院",
                "slug": "ustc-cs",
                "emailSuffix": "@ustc.edu.cn",
                "quotaLimit": 120_000_000,
                "initialMemberQuota": 1_000_000,
                "dailyMemberLimit": 200_000,
            }, admin)
            self.assertEqual(code, 201, created)
            ustc_id = created["college"]["orgId"]
            dean_cred = created["initialCredentials"]["dean"]
            ops_cred = created["initialCredentials"]["ops"]
            self.assertEqual(dean_cred["username"], "dean_ustc_cs")
            self.assertEqual(ops_cred["username"], "ops_ustc_cs")

            # 2) 重置某学院校方账号口令并登录验证
            code, reset_res = server.post(
                f"/api/v1/admin/colleges/{ustc_id}/reset-staff-password",
                {"username": ops_cred["username"]},
                admin,
            )
            self.assertEqual(code, 200, reset_res)
            self.assertNotEqual(reset_res["password"], ops_cred["password"])

            # 旧密码被拒，新密码成功
            code, _ = server.post("/api/v1/auth/staff/login", {
                "username": ops_cred["username"],
                "password": ops_cred["password"],
            })
            self.assertEqual(code, 401)
            code, ops_login = server.post("/api/v1/auth/staff/login", {
                "username": ops_cred["username"],
                "password": reset_res["password"],
            })
            self.assertEqual(code, 200, ops_login)
            ops_token = ops_login["token"]

            code, dean_login = server.post("/api/v1/auth/staff/login", {
                "username": dean_cred["username"],
                "password": dean_cred["password"],
            })
            self.assertEqual(code, 200, dean_login)
            dean_token = dean_login["token"]

            # 3) college_viewer 纯只读，校内运营与平台管理写接口一律 403
            for path in ("/api/v1/ops/admissions", "/api/v1/admin/colleges", "/api/v1/admin/risk/alerts"):
                code, _ = server.get(path, dean_token)
                self.assertEqual(code, 403, path)
            code, _ = server.post("/api/v1/ops/whitelist/import", {"rows": []}, dean_token)
            self.assertEqual(code, 403)

            # 4) org_operator 不能访问平台管理接口
            code, _ = server.get("/api/v1/admin/colleges", ops_token)
            self.assertEqual(code, 403)
            code, _ = server.put_res if hasattr(server, "put_res") else server.request(
                "PUT", f"/api/v1/admin/colleges/{ustc_id}/policy", {"dailyMemberLimit": 150_000}, ops_token
            )
            self.assertEqual(code, 403)

            # 5) 华科待审核学生 vs 科大 ops 跨租户越权防护
            server.post("/api/v1/auth/email/send-code", {"orgSlug": "hust-software", "email": "carol@hust.edu.cn"})
            code, carol = server.post("/api/v1/auth/email/verify", {
                "orgSlug": "hust-software",
                "email": "carol@hust.edu.cn",
                "code": "112233",
                "requestId": "carol-1",
            })
            self.assertEqual(code, 200, carol)
            carol_id = carol["user"]["userId"]
            carol_token = carol["token"]

            # 科大 ops 不能看/审批华科学生（403）
            code, _ = server.get(f"/api/v1/ops/admissions?orgId={config.PILOT_ORG['id']}", ops_token)
            self.assertEqual(code, 403)
            code, _ = server.post(f"/api/v1/ops/admissions/{carol_id}/approve", {}, ops_token)
            self.assertEqual(code, 403)

            # 平台管理员审批通过华科学生
            code, approved = server.post(
                f"/api/v1/ops/admissions/{carol_id}/approve",
                {"orgId": config.PILOT_ORG["id"]},
                admin,
            )
            self.assertEqual(code, 200, approved)
            self.assertEqual(approved["initialGranted"], 1_000_000)

            # 学生轮换 key 6 次触发高危告警
            for idx in range(6):
                code, rot = server.post("/api/v1/key/rotate", {"requestId": f"rot-{idx}"}, carol_token)
                self.assertEqual(code, 200, rot)
                self.assertTrue(rot["key"])

            code, alerts = server.get("/api/v1/admin/risk/alerts", admin)
            self.assertEqual(code, 200, alerts)
            self.assertTrue(any(a["userId"] == carol_id and a["level"] == "high" for a in alerts["alerts"]))

            # 6) 管理员冻结 -> 学生 reveal/rotate 被 423 硬拦截 -> 提交申诉 -> 管理员查看到申诉 -> 解冻恢复
            code, frz = server.post(
                f"/api/v1/admin/risk/users/{carol_id}/freeze",
                {"reason": "检测到 7 天内高频重置密钥"},
                admin,
            )
            self.assertEqual(code, 200, frz)
            code, _ = server.post("/api/v1/key/reveal", {}, carol_token)
            self.assertEqual(code, 423)
            code, _ = server.post("/api/v1/key/rotate", {"requestId": "rot-blocked"}, carol_token)
            self.assertEqual(code, 423)

            # 申诉长度校验
            code, _ = server.post("/api/v1/key/appeal", {"content": "太短"}, carol_token)
            self.assertEqual(code, 400)
            code, app_res = server.post("/api/v1/key/appeal", {
                "content": "本人在机房和宿舍切换网络调试毕业设计项目，确系本人操作",
            }, carol_token)
            self.assertEqual(code, 200, app_res)

            code, alerts2 = server.get("/api/v1/admin/risk/alerts", admin)
            carol_alert = next(a for a in alerts2["alerts"] if a["userId"] == carol_id)
            self.assertEqual(carol_alert["appealStatus"], "pending")
            self.assertIn("毕业设计", carol_alert["appealContent"])

            code, unfrz = server.post(f"/api/v1/admin/risk/users/{carol_id}/unfreeze", {}, admin)
            self.assertEqual(code, 200, unfrz)
            code, rot_ok = server.post("/api/v1/key/rotate", {"requestId": "rot-after-unfreeze"}, carol_token)
            self.assertEqual(code, 200, rot_ok)

            code, logs = server.get("/api/v1/admin/audit-events", admin)
            self.assertEqual(code, 200, logs)
            actions = {e["action"] for e in logs["events"]}
            self.assertIn("risk.user_frozen", actions)
            self.assertIn("risk.user_unfrozen", actions)

    def test_daily_200k_cap_and_next_day_auto_recovery(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "main.sqlite")
            relay_path = os.path.join(tmp, "relay.sqlite")
            migrations.migrate(db_path)
            relay.init(relay_path)
            lock = threading.Lock()

            def db_fn():
                return migrations.connect(db_path)

            email = "dave@hust.edu.cn"
            owner_ref = owner_ref_of("email", email)
            with db_fn() as conn:
                conn.execute("BEGIN IMMEDIATE")
                conn.execute(
                    "INSERT INTO org_whitelist_entries (org_id, email_norm, name, degree, created_at) "
                    "VALUES (?, ?, '大卫', '本科', 1)",
                    (config.PILOT_ORG["id"], email),
                )
                conn.execute(
                    "INSERT INTO users (id, display_name, created_at) VALUES ('u_dave', '大卫', 1)"
                )
                conn.execute(
                    "INSERT INTO org_memberships (org_id, user_id, role, admission_status, external_ref, email, name, joined_at) "
                    "VALUES (?, 'u_dave', 'org_member', 'active', 'email:dave', ?, '大卫', 1)",
                    (config.PILOT_ORG["id"], email),
                )
                conn.execute(
                    "INSERT INTO students (owner_ref, mode, identity, pw_salt, pw_hash, balance, spent, "
                    "created_at, user_id, org_id, degree, risk_status) "
                    "VALUES (?, 'email', ?, '00', '00', 1000000, 0, 1, 'u_dave', ?, '本科', 'normal')",
                    (owner_ref, email, config.PILOT_ORG["id"]),
                )
                conn.execute("COMMIT")

            with mock.patch.object(portal_service, "_get_owner_telemetry", return_value={
                "today_tokens": 205_000, "distinct_ips_24h": 12,
            }):
                portal_service.evaluate_risk_and_daily_caps(db_fn, lock, relay_path)

            with db_fn() as conn:
                stu = conn.execute("SELECT risk_status FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
                alert = conn.execute("SELECT alert_type, status FROM risk_alerts WHERE user_id = 'u_dave'").fetchone()
                self.assertEqual(stu["risk_status"], "daily_capped")
                self.assertEqual(alert["alert_type"], "疑似 Key 倒卖 / 多人共享")
                self.assertEqual(alert["status"], "open")

            # 次日 today_tokens 归零后自动恢复为 normal
            with mock.patch.object(portal_service, "_get_owner_telemetry", return_value={
                "today_tokens": 0, "distinct_ips_24h": 1,
            }):
                portal_service.evaluate_risk_and_daily_caps(db_fn, lock, relay_path)

            with db_fn() as conn:
                stu = conn.execute("SELECT risk_status FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
                self.assertEqual(stu["risk_status"], "normal")

    def test_key_reveal_rate_limit_multipart_import_and_reject_and_config_host(self):
        with DemoServer(env_overrides={
            "OTP_DEV_MODE": "1",
            "OTP_DEV_CODE": "998877",
            "PUBLIC_RELAY_BASE_URL": "http://14.103.80.52/v1",
        }) as server:
            admin = server.admin_token()
            code, cfg = server.get("/api/v1/config")
            self.assertEqual(code, 200)
            self.assertEqual(cfg["relayBaseUrl"], "http://14.103.80.52/v1")

            # multipart/form-data 导入白名单
            boundary = "----HuanxiBoundary123"
            csv_payload = "email,name,degree\neve@whu.edu.cn,伊芙,博士\n".encode("utf-8")
            mp_body = (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="file"; filename="roster.csv"\r\n'
                f"Content-Type: text/csv\r\n\r\n"
            ).encode("utf-8") + csv_payload + f"\r\n--{boundary}--\r\n".encode("utf-8")
            whu_id = next(c["orgId"] for c in cfg["colleges"] if c["slug"] == "whu-cs")
            code, mp_res = server.request(
                "POST",
                f"/api/v1/ops/whitelist/import?orgId={whu_id}",
                raw=mp_body,
                token=admin,
                content_type=f"multipart/form-data; boundary={boundary}",
            )
            self.assertEqual(code, 200, mp_res)
            self.assertEqual(mp_res["importedCount"], 1)

            # eve 登录并测试 /api/v1/ops/admissions 统计及 reject 流程
            server.post("/api/v1/auth/email/send-code", {"orgSlug": "whu-cs", "email": "eve@whu.edu.cn"})
            code, eve = server.post("/api/v1/auth/email/verify", {
                "orgSlug": "whu-cs",
                "email": "eve@whu.edu.cn",
                "code": "998877",
                "requestId": "eve-1",
            })
            self.assertEqual(code, 200, eve)
            self.assertEqual(eve["user"]["admissionStatus"], "active")
            eve_id = eve["user"]["userId"]

            # 待核验用户 frank@whu.edu.cn 被 reject 后会话立即失效
            server.post("/api/v1/auth/email/send-code", {"orgSlug": "whu-cs", "email": "frank@whu.edu.cn"})
            code, frank = server.post("/api/v1/auth/email/verify", {
                "orgSlug": "whu-cs",
                "email": "frank@whu.edu.cn",
                "code": "998877",
                "requestId": "frank-1",
            })
            self.assertEqual(code, 200, frank)
            frank_id = frank["user"]["userId"]

            code, adm_list = server.get(f"/api/v1/ops/admissions?orgId={whu_id}", admin)
            self.assertEqual(code, 200, adm_list)
            self.assertEqual(adm_list["stats"]["activeCount"], 1)
            self.assertEqual(adm_list["stats"]["pendingCount"], 1)
            self.assertEqual(adm_list["stats"]["pgCount"], 1)

            code, rej = server.post(
                f"/api/v1/ops/admissions/{frank_id}/reject",
                {"orgId": whu_id},
                admin,
            )
            self.assertEqual(code, 200, rej)
            code, _ = server.get("/api/v1/portal/overview", frank["token"])
            self.assertEqual(code, 401)

            # PUT policy 更新
            code, pol = server.request(
                "PUT",
                f"/api/v1/admin/colleges/{whu_id}/policy",
                body={"initialMemberQuota": 1_500_000, "dailyMemberLimit": 300_000},
                token=admin,
            )
            self.assertEqual(code, 200, pol)
            self.assertEqual(pol["policy"]["dailyMemberLimit"], 300_000)

            # 实测 /api/v1/key/reveal 真实取钥成功，且连续第 11 次触发 10 次/分限流 (429)
            code, rev1 = server.post("/api/v1/key/reveal", {}, eve["token"])
            self.assertEqual(code, 200, rev1)
            self.assertEqual(rev1["key"], eve["initialPlainKey"])

            for _ in range(9):
                rc, rdata = server.post("/api/v1/key/reveal", {}, eve["token"])
                self.assertEqual(rc, 200, rdata)
                self.assertEqual(rdata["key"], eve["initialPlainKey"])
            rc11, rdata11 = server.post("/api/v1/key/reveal", {}, eve["token"])
            self.assertEqual(rc11, 429, rdata11)
            with sqlite3.connect(server.db_path) as conn:
                meta = conn.execute(
                    "SELECT metadata_json FROM audit_events WHERE actor_user_id = ? AND action = 'key.reveal' LIMIT 1",
                    (eve_id,),
                ).fetchone()[0]
                self.assertNotIn(eve["initialPlainKey"], meta)

    def test_full_stack_hard_quota_telemetry_rotate_freeze_appeal_e2e(self):
        import time
        import relay_telemetry
        with DemoServer(env_overrides={
            "OTP_DEV_MODE": "1",
            "OTP_DEV_CODE": "246810",
            "NEW_API_HARD_QUOTA": "1",
            "NEW_API_ALLOWED_MODELS": "deepseek-flash,deepseek-v4-pro",
        }) as server:
            admin = server.admin_token()
            email = "zhao@hust.edu.cn"
            owner_ref = owner_ref_of("email", email)

            # 1) 导入白名单并 OTP 登录：发放 1,000,000 硬限额 DeepSeek Key
            code, imp = server.post("/api/v1/ops/whitelist/import", {
                "rows": [{"email": email, "name": "赵同学", "degree": "本科"}],
            }, admin)
            self.assertEqual(code, 200, imp)
            self.assertEqual(imp["importedCount"], 1)

            code, _ = server.post("/api/v1/auth/email/send-code", {
                "orgSlug": "hust-software",
                "email": email,
            })
            self.assertEqual(code, 200)
            code, verified = server.post("/api/v1/auth/email/verify", {
                "orgSlug": "hust-software",
                "email": email,
                "code": "246810",
                "requestId": "zhao-verify-1",
            })
            self.assertEqual(code, 200, verified)
            token = verified["token"]
            user_id = verified["user"]["userId"]
            plain1 = verified["initialPlainKey"]
            self.assertTrue(plain1)

            with sqlite3.connect(server.relay_path) as rconn:
                rconn.row_factory = sqlite3.Row
                krow = rconn.execute(
                    "SELECT token_name, provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'",
                    (owner_ref,),
                ).fetchone()
            token_name = krow["token_name"]
            pid1 = int(krow["provider_token_id"])
            upstream1 = server.new_api.tokens[pid1]
            self.assertFalse(upstream1["unlimited_quota"])
            self.assertEqual(upstream1["remain_quota"], 1_000_000)
            self.assertTrue(upstream1["model_limits_enabled"])
            self.assertEqual(upstream1["model_limits"], "deepseek-flash,deepseek-v4-pro")

            # 2) FakeNewApi 写入真实消耗与调用日志，执行 relay_telemetry.sync_once
            now_ts = int(time.time())
            with server.new_api.lock:
                server.new_api.tokens[pid1]["used_quota"] = 120_000
                server.new_api.tokens[pid1]["remain_quota"] = 880_000
            server.new_api.add_log(
                token_name=token_name, model_name="deepseek-flash",
                prompt_tokens=60_000, completion_tokens=20_000, quota=80_000,
                ip="202.114.1.10", use_time=120, created_at=now_ts,
            )
            server.new_api.add_log(
                token_name=token_name, model_name="deepseek-v4-pro",
                prompt_tokens=30_000, completion_tokens=10_000, quota=40_000,
                ip="202.114.1.11", use_time=240, created_at=now_ts,
            )

            old_env = {k: os.environ.get(k) for k in ("NEW_API_ENABLED", "NEW_API_BASE_URL", "NEW_API_TOKEN", "NEW_API_USER_ID", "NEW_API_HARD_QUOTA")}
            try:
                os.environ.update({
                    "NEW_API_ENABLED": "1",
                    "NEW_API_BASE_URL": server.new_api.base_url,
                    "NEW_API_TOKEN": server.new_api.token,
                    "NEW_API_USER_ID": "1",
                    "NEW_API_HARD_QUOTA": "1",
                })
                sync_res = relay_telemetry.sync_once(server.relay_path)
            finally:
                for k, v in old_env.items():
                    if v is None:
                        os.environ.pop(k, None)
                    else:
                        os.environ[k] = v
            self.assertEqual(sync_res["newapi_events"], 2)

            # 3) /api/v1/portal/overview 读出真实扣减、小时柱状图、模型分布及健康条
            code, ov = server.get("/api/v1/portal/overview", token)
            self.assertEqual(code, 200, ov)
            self.assertEqual(ov["quota"]["totalGranted"], 1_000_000)
            self.assertEqual(ov["quota"]["totalUsed"], 120_000)
            self.assertEqual(ov["quota"]["remaining"], 880_000)
            self.assertEqual(ov["quota"]["todayUsed"], 120_000)
            self.assertEqual(ov["kpi"]["todayRequests"], 2)
            self.assertEqual(ov["kpi"]["todayTokens"], 120_000)
            self.assertEqual(len(ov["telemetry"]["hourlyToday"]), 24)
            self.assertEqual(len(ov["telemetry"]["daily7d"]), 7)
            self.assertEqual(len(ov["telemetry"]["recentHealth"]), 2)
            models = {m["model"]: m for m in ov["telemetry"]["modelBreakdown"]}
            self.assertEqual(models["deepseek-flash"]["tokens"], 80_000)
            self.assertEqual(models["deepseek-v4-pro"]["tokens"], 40_000)

            # 4) /api/v1/key/reveal 返回当前明文 Key
            code, rev = server.post("/api/v1/key/reveal", {}, token)
            self.assertEqual(code, 200, rev)
            self.assertEqual(rev["key"], plain1)

            # 5) /api/v1/key/rotate 归档旧钥 120,000 消耗，新 Key 继承剩余 880,000 额度（防白嫖）
            code, rot = server.post("/api/v1/key/rotate", {"requestId": "zhao-rot-1"}, token)
            self.assertEqual(code, 200, rot)
            plain2 = rot["key"]
            self.assertNotEqual(plain2, plain1)

            with sqlite3.connect(server.relay_path) as rconn:
                rconn.row_factory = sqlite3.Row
                k2 = rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'",
                    (owner_ref,),
                ).fetchone()
                acc = rconn.execute(
                    "SELECT archived_used_quota FROM relay_accounts WHERE owner_ref = ?",
                    (owner_ref,),
                ).fetchone()
            self.assertEqual(acc["archived_used_quota"], 120_000)
            pid2 = int(k2["provider_token_id"])
            self.assertEqual(server.new_api.tokens[pid2]["remain_quota"], 880_000)
            self.assertFalse(server.new_api.tokens[pid2]["unlimited_quota"])

            # 6) 冻结 -> 上游 status=2 & 阻断 reveal/rotate -> 提交申诉 -> 解冻 -> 上游 status=1
            code, frz = server.post(f"/api/v1/admin/risk/users/{user_id}/freeze", {"reason": "集成联调风控冻结"}, admin)
            self.assertEqual(code, 200, frz)
            self.assertEqual(server.new_api.tokens[pid2]["status"], 2)

            code, _ = server.post("/api/v1/key/reveal", {}, token)
            self.assertEqual(code, 423)

            code, ap = server.post("/api/v1/key/appeal", {"content": "本人在机房和寝室切换网络调试 DeepSeek 工具"}, token)
            self.assertEqual(code, 200, ap)

            code, unfrz = server.post(f"/api/v1/admin/risk/users/{user_id}/unfreeze", {}, admin)
            self.assertEqual(code, 200, unfrz)
            self.assertEqual(server.new_api.tokens[pid2]["status"], 1)

            code, rev2 = server.post("/api/v1/key/reveal", {}, token)
            self.assertEqual(code, 200, rev2)
            self.assertEqual(rev2["key"], plain2)

    def test_resend_send_code_success_and_failure_rollback(self):
        import http.server
        import json
        import re

        state = {"status": 200, "requests": []}

        class _ResendHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length) if length > 0 else b"{}"
                state["requests"].append({
                    "path": self.path,
                    "auth": self.headers.get("Authorization"),
                    "ua": self.headers.get("User-Agent"),
                    "body": json.loads(raw.decode("utf-8")),
                })
                code_out = state["status"]
                resp_bytes = json.dumps({"id": "em_v1_1"} if code_out < 300 else {"message": "fail"}).encode("utf-8")
                self.send_response(code_out)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp_bytes)))
                self.end_headers()
                self.wfile.write(resp_bytes)

        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _ResendHandler)
        port = httpd.server_address[1]
        th = threading.Thread(target=httpd.serve_forever, daemon=True)
        th.start()
        try:
            resend_base = f"http://127.0.0.1:{port}"
            secret_key = "re_portal_secret_456"
            with DemoServer(env_overrides={
                "RESEND_API_KEY": secret_key,
                "RESEND_FROM": "Huanxi Lab <noreply@aihuanxi.ai>",
                "RESEND_API_BASE": resend_base,
            }) as server:
                code, sc = server.post("/api/v1/auth/email/send-code", {
                    "orgSlug": "hust-software",
                    "email": "alice.resend@hust.edu.cn",
                })
                self.assertEqual(code, 200, sc)
                self.assertEqual(sc["deliveryMode"], "resend")
                req_ok = state["requests"][-1]
                self.assertEqual(req_ok["path"], "/emails")
                self.assertEqual(req_ok["auth"], "Bearer " + secret_key)
                self.assertEqual(req_ok["ua"], "Huanxi-Campus-OTP/1.0")
                self.assertEqual(req_ok["body"]["to"], ["alice.resend@hust.edu.cn"])
                self.assertTrue(req_ok["body"]["html"])
                otp_code = re.search(r"\b(\d{6})\b", req_ok["body"]["text"]).group(1)

                code, ver = server.post("/api/v1/auth/email/verify", {
                    "orgSlug": "hust-software",
                    "email": "alice.resend@hust.edu.cn",
                    "code": otp_code,
                })
                self.assertEqual(code, 200, ver)

                # Resend 失败 -> 503 且回滚 email_otp_codes；恢复后立即重试成功
                state["status"] = 500
                code, fail_sc = server.post("/api/v1/auth/email/send-code", {
                    "orgSlug": "hust-software",
                    "email": "bob.resend@hust.edu.cn",
                })
                self.assertEqual(code, 503, fail_sc)
                self.assertNotIn(secret_key, json.dumps(fail_sc))
                with sqlite3.connect(server.db_path) as conn:
                    cnt = conn.execute(
                        "SELECT COUNT(*) FROM email_otp_codes WHERE email_norm = 'bob.resend@hust.edu.cn'"
                    ).fetchone()[0]
                self.assertEqual(cnt, 0)

                state["status"] = 200
                code, retry_sc = server.post("/api/v1/auth/email/send-code", {
                    "orgSlug": "hust-software",
                    "email": "bob.resend@hust.edu.cn",
                })
                self.assertEqual(code, 200, retry_sc)
                self.assertEqual(retry_sc["deliveryMode"], "resend")

            # 配置了 RESEND_API_KEY 但缺失发件人时，不静默降级到 OTP_DEV_MODE
            with DemoServer(env_overrides={
                "RESEND_API_KEY": secret_key,
                "RESEND_FROM": "",
                "SMTP_FROM": "",
                "OTP_DEV_MODE": "1",
            }) as server:
                code, inc = server.post("/api/v1/auth/email/send-code", {
                    "orgSlug": "hust-software",
                    "email": "carol.resend@hust.edu.cn",
                })
                self.assertEqual(code, 503, inc)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_staff_login_lockless_scrypt(self):
        class _TrackingLock:
            def __init__(self):
                self._inner = threading.RLock()
                self.held = False

            def __enter__(self):
                self._inner.acquire()
                self.held = True
                return self

            def __exit__(self, *args):
                self.held = False
                self._inner.release()

        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "main.sqlite")
            migrations.migrate(db_path)

            def db_fn():
                conn = sqlite3.connect(db_path, timeout=15)
                conn.row_factory = sqlite3.Row
                conn.isolation_level = None
                return conn

            lock = _TrackingLock()
            salt = b"\x01" * 16
            pw_hash = relay.digest(salt.hex() + ":staffpass")
            conn = db_fn()
            try:
                conn.execute("INSERT INTO users (id, display_name, created_at) VALUES ('u_staff1', '运营员', 1000)")
                conn.execute("INSERT INTO platform_admins (user_id, created_at) VALUES ('u_staff1', 1000)")
                conn.execute(
                    "INSERT INTO user_credentials (user_id, username, pw_salt, pw_hash, updated_at) "
                    "VALUES ('u_staff1', 'ops_staff', ?, ?, 1000)",
                    (salt.hex(), pw_hash),
                )
                conn.commit()
            finally:
                conn.close()

            hash_calls = []

            def tracked_hash(pw, s):
                hash_calls.append(lock.held)
                return relay.digest(s.hex() + ":" + pw)

            code, res = auth_otp_service.staff_login(
                db_fn, lock, "ops_staff", "staffpass", tracked_hash, relay.digest,
                admin_username="", admin_password="", admin_session_seconds=3600,
            )
            self.assertEqual(code, 200, res)
            self.assertEqual(hash_calls, [False])


if __name__ == "__main__":
    unittest.main()
