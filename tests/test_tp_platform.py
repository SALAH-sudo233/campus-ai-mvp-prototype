import json
import os
import sqlite3
import tempfile
import time
import unittest
from unittest import mock

import app_server
import migrations
import pg_transfer
import relay_telemetry
import tp_service
from tests.support import DemoServer


def _assert_pool_invariants(testcase, server, teacher_token):
    code, boot = server.get("/api/tp/v1/teacher/bootstrap", token=teacher_token)
    testcase.assertEqual(code, 200, boot)
    ps = boot["poolStats"]
    testcase.assertGreaterEqual(ps["poolAvailable"], 0)
    testcase.assertEqual(
        ps["poolAvailable"],
        ps["grantedTotal"] - ps["activeAllocated"] - ps["archivedConsumed"],
    )
    with server.connect("main") as conn:
        tid = boot["teacher"]["id"]
        ledger_sum = conn.execute(
            "SELECT COALESCE(SUM(delta_tokens), 0) FROM tp_pool_ledger WHERE teacher_id = ?",
            (tid,),
        ).fetchone()[0]
    testcase.assertEqual(ps["poolAvailable"], ledger_sum)
    return boot


class TpPlatformTests(unittest.TestCase):
    def test_invite_code_and_demo_approve_gates(self):
        with DemoServer(env_overrides={
            "TP_TEACHER_INVITE_CODE": "CAMPUS2026",
            "TP_ALLOW_DEMO_SELF_APPROVE": "0",
            "TP_DEFAULT_TRIAL_QUOTA": "3000000",
        }) as server:
            code, cfg = server.get("/api/tp/v1/config")
            self.assertEqual(code, 200, cfg)
            self.assertTrue(cfg["requireTeacherInviteCode"])
            self.assertFalse(cfg["allowDemoSelfApprove"])
            self.assertEqual(cfg["defaultTrialQuota"], 3000000)

            # 缺邀请码或错误邀请码 -> 403
            code, bad = server.post("/api/tp/v1/teacher/register", {
                "name": "李老师", "title": "讲师", "school": "华中科技大学",
                "email": "li@hust.edu.cn", "password": "pass1234", "inviteCode": "WRONG",
            })
            self.assertEqual(code, 403, bad)

            # 正确邀请码 -> 201 + 300万试用池
            code, reg = server.post("/api/tp/v1/teacher/register", {
                "name": "李老师", "title": "副教授", "school": "华中科技大学",
                "email": "li@hust.edu.cn", "password": "pass1234", "inviteCode": "CAMPUS2026",
            })
            self.assertEqual(code, 201, reg)
            t_tok = reg["token"]
            boot = _assert_pool_invariants(self, server, t_tok)
            self.assertEqual(boot["poolStats"]["grantedTotal"], 3000000)

            # 申请扩容，默认关闭教师自批 -> 403
            code, app_res = server.post("/api/tp/v1/teacher/pool/applications", {
                "requestedTokens": 1000000, "reason": "课程实验扩容", "requestId": "req-app-1",
            }, token=t_tok)
            self.assertEqual(code, 201, app_res)
            app_id = app_res["application"]["id"]

            code, demo_deny = server.post(f"/api/tp/v1/teacher/pool/applications/{app_id}/demo-approve", {}, token=t_tok)
            self.assertEqual(code, 403, demo_deny)

    def test_pool_invariants_admin_approve_isolation_and_overshoot_settle(self):
        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            admin_tok = server.admin_token()
            # 注册教师 A 与教师 B
            code, reg_a = server.post("/api/tp/v1/teacher/register", {
                "name": "周明哲", "title": "副教授", "school": "华中科技大学",
                "email": "zhou@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, reg_a)
            tok_a = reg_a["token"]

            code, reg_b = server.post("/api/tp/v1/teacher/register", {
                "name": "王老师", "title": "讲师", "school": "武汉大学",
                "email": "wang@whu.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, reg_b)
            tok_b = reg_b["token"]

            # 教师 A 申请扩容 +10,000,000 -> 平台管理员审批通过
            code, app_res = server.post("/api/tp/v1/teacher/pool/applications", {
                "requestedTokens": 10000000, "reason": "软件工程大班教学", "requestId": "app-1",
            }, token=tok_a)
            self.assertEqual(code, 201, app_res)
            app_id = app_res["application"]["id"]

            # 教师 token 不可调平台管理员接口
            code, deny_adm = server.get("/api/tp/v1/admin/applications", token=tok_a)
            self.assertEqual(code, 401, deny_adm)

            code, apps_list = server.get("/api/tp/v1/admin/applications", token=admin_tok)
            self.assertEqual(code, 200, apps_list)
            self.assertEqual(len(apps_list["applications"]), 1)
            self.assertEqual(apps_list["applications"][0]["id"], app_id)

            code, appr = server.post(f"/api/tp/v1/admin/applications/{app_id}/approve", {
                "reviewNote": "同意扩容",
            }, token=admin_tok)
            self.assertEqual(code, 200, appr)
            boot = _assert_pool_invariants(self, server, tok_a)
            self.assertEqual(boot["poolStats"]["grantedTotal"], 15000000)

            # 建班并导入 3 名学生（每人 1,000,000），pending_claim 绝不在 New-API 建 Key
            code, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "软件工程", "className": "软工2401", "termLabel": "2026 秋季",
                "suggestedPerStudent": 1000000, "dailyLimitPerStudent": 300000,
            }, token=tok_a)
            self.assertEqual(code, 201, cls_res)
            cid = cls_res["cls"]["id"]
            claim_code = cls_res["cls"]["claimCode"]
            self.assertEqual(len(claim_code), 6)

            # 跨教师越权 403
            code, cross = server.get(f"/api/tp/v1/teacher/classes/{cid}", token=tok_b)
            self.assertEqual(code, 403, cross)

            code, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "202401001,张三\n202401002,李四\n202401003,王五",
                "mode": "allocate", "perStudentQuota": 1000000, "requestId": "imp-1",
            }, token=tok_a)
            self.assertEqual(code, 200, imp)
            self.assertEqual(len(server.new_api.tokens), 0)
            _assert_pool_invariants(self, server, tok_a)

            code, csv_pending = server.get(f"/api/tp/v1/teacher/classes/{cid}/export.csv", token=tok_a)
            self.assertEqual(code, 200)
            csv_pending_text = csv_pending.decode("utf-8")
            self.assertIn("待认领", csv_pending_text)
            self.assertNotIn("pending_claim", csv_pending_text)

            # 未认领撤回：1 名清零保留，验证恒等式
            m3_id = imp["members"][2]["id"]
            code, rec = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{m3_id}/reclaim-unclaimed", {
                "mode": "zero",
            }, token=tok_a)
            self.assertEqual(code, 200, rec)
            self.assertEqual(rec["refunded"], 1000000)
            boot = _assert_pool_invariants(self, server, tok_a)
            self.assertEqual(boot["poolStats"]["activeAllocated"], 2000000)

            # 注册学生 1、学生 2 并认领
            code, s1_reg = server.post("/api/tp/v1/student/register", {
                "studentNo": "202401001", "name": "张三", "school": "华中科技大学",
                "email": "zs@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, s1_reg)
            s1_tok = s1_reg["token"]
            code, s2_reg = server.post("/api/tp/v1/student/register", {
                "studentNo": "202401002", "name": "李四", "school": "华中科技大学",
                "email": "ls@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, s2_reg)
            s2_tok = s2_reg["token"]

            code, c1 = server.post("/api/tp/v1/student/claim", {"claimCode": claim_code}, token=s1_tok)
            self.assertEqual(code, 200, c1)
            self.assertTrue(c1["initialPlainKey"].startswith("sk-"))
            code, c2 = server.post("/api/tp/v1/student/claim", {"claimCode": claim_code}, token=s2_tok)
            self.assertEqual(code, 200, c2)
            self.assertEqual(len(server.new_api.tokens), 2)

            # 批量对齐 + 实验奖励 + 单人调减
            m1_id = imp["members"][0]["id"]
            m2_id = imp["members"][1]["id"]
            code, ba = server.post(f"/api/tp/v1/teacher/classes/{cid}/quota/batch-align", {
                "targetBase": 1200000, "memberIds": [m1_id, m2_id],
            }, token=tok_a)
            self.assertEqual(code, 200, ba)
            _assert_pool_invariants(self, server, tok_a)

            code, rw = server.post(f"/api/tp/v1/teacher/classes/{cid}/quota/lab-reward", {
                "memberIds": [m1_id], "rewardTokens": 300000, "reason": "实验 1 优秀",
            }, token=tok_a)
            self.assertEqual(code, 200, rw)
            _assert_pool_invariants(self, server, tok_a)

            code, adj = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{m2_id}/adjust", {
                "newBaseQuota": 800000,
            }, token=tok_a)
            self.assertEqual(code, 200, adj)
            _assert_pool_invariants(self, server, tok_a)

            # 模拟中转站实时 token used_quota 领先于 /api/log/ 遥测，验证缓存单调不回退
            with server.connect("relay") as rconn:
                rkeys = rconn.execute("SELECT owner_ref, provider_token_id FROM relay_keys WHERE state='active'").fetchall()
                by_ref = {r["owner_ref"]: int(r["provider_token_id"]) for r in rkeys}
            ref_s1 = tp_service.course_owner_ref_of(cid, "202401001")
            ref_s2 = tp_service.course_owner_ref_of(cid, "202401002")
            with server.new_api.lock:
                server.new_api.tokens[by_ref[ref_s1]]["used_quota"] = 123456
                server.new_api.tokens[by_ref[ref_s1]]["remain_quota"] = 1500000 - 123456
            code, sc1 = server.get(f"/api/tp/v1/student/courses/{cid}", token=s1_tok)
            self.assertEqual(code, 200, sc1)
            self.assertEqual(sc1["member"]["usedTokens"], 123456)
            code, tc1 = server.get(f"/api/tp/v1/teacher/classes/{cid}", token=tok_a)
            self.assertEqual(code, 200, tc1)
            m1_row = [r for r in tc1["roster"] if r["id"] == m1_id][0]
            self.assertEqual(m1_row["usedTokens"], 123456)

            code, md1 = server.get(f"/api/tp/v1/teacher/classes/{cid}/members/{m1_id}", token=tok_a)
            self.assertEqual(code, 200, md1)
            m1_log_types = {item["entryType"] for item in md1["quotaLogs"]}
            self.assertTrue({"initial_base", "adjust", "lab_reward"}.issubset(m1_log_types))
            self.assertEqual(len(md1["rewardRecords"]), 1)
            self.assertIsInstance(md1["recentCalls"], list)

            code, csv_mid = server.get(f"/api/tp/v1/teacher/classes/{cid}/export.csv", token=tok_a)
            self.assertEqual(code, 200)
            csv_mid_text = csv_mid.decode("utf-8")
            self.assertIn("已认领活跃", csv_mid_text)
            self.assertIn("待配发 0 额度", csv_mid_text)
            self.assertNotIn("pending_claim", csv_mid_text)

            # 模拟中转站消费：张三 500,000，李四极端流式超耗 950,000（高于 800,000）
            with server.new_api.lock:
                server.new_api.tokens[by_ref[ref_s1]]["used_quota"] = 500000
                server.new_api.tokens[by_ref[ref_s1]]["remain_quota"] = 1000000
                server.new_api.tokens[by_ref[ref_s2]]["used_quota"] = 950000
                server.new_api.tokens[by_ref[ref_s2]]["remain_quota"] = 0

            # 结课回收：张三回收 1,000,000，李四超耗收敛为 settled_used=800,000 (reclaimed=0)
            code, settle = server.post(f"/api/tp/v1/teacher/classes/{cid}/archive-settle", {}, token=tok_a)
            self.assertEqual(code, 200, settle)
            self.assertEqual(settle["reclaimedTotal"], 1000000)
            self.assertEqual(len(server.new_api.tokens), 0)
            boot = _assert_pool_invariants(self, server, tok_a)
            self.assertEqual(boot["poolStats"]["activeAllocated"], 0)
            self.assertEqual(boot["poolStats"]["archivedConsumed"], 500000 + 800000)
            self.assertEqual(boot["poolStats"]["poolAvailable"], 15000000 - 1300000)

            # CSV 导出使用中文状态标签，不含原始枚举
            code, csv_cls = server.get(f"/api/tp/v1/teacher/classes/{cid}/export.csv", token=tok_a)
            self.assertEqual(code, 200)
            csv_cls_text = csv_cls.decode("utf-8")
            self.assertIn("202401001", csv_cls_text)
            self.assertIn("已结课停用", csv_cls_text)
            self.assertNotIn("archived", csv_cls_text)
            self.assertNotIn("pending_claim", csv_cls_text)
            code, csv_led = server.get("/api/tp/v1/teacher/pool/ledger.csv", token=tok_a)
            self.assertEqual(code, 200)
            self.assertIn("class_settle_reclaim", csv_led.decode("utf-8"))

            # 已结课 Key 不可 reveal / rotate (403)
            code, rev_arch = server.post(f"/api/tp/v1/student/courses/{cid}/key/reveal", {}, token=s1_tok)
            self.assertEqual(code, 403, rev_arch)
            code, rot_arch = server.post(f"/api/tp/v1/student/courses/{cid}/key/rotate", {}, token=s1_tok)
            self.assertEqual(code, 403, rot_arch)

    def test_anti_spoof_multi_course_keys_and_reveal_rotate_pause(self):
        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            _, reg_t = server.post("/api/tp/v1/teacher/register", {
                "name": "陈老师", "title": "教授", "school": "华中科技大学",
                "email": "chen@hust.edu.cn", "password": "pass1234",
            })
            t_tok = reg_t["token"]
            _, c1 = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "操作系统", "className": "OS-1班",
                "suggestedPerStudent": 500000, "dailyLimitPerStudent": 100000,
                "allowedModels": ["deepseek-flash"],
            }, token=t_tok)
            _, c2 = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "编译原理", "className": "CP-1班",
                "suggestedPerStudent": 600000, "dailyLimitPerStudent": 100000,
            }, token=t_tok)
            c1_id, c1_code = c1["cls"]["id"], c1["cls"]["claimCode"]
            c2_id, c2_code = c2["cls"]["id"], c2["cls"]["claimCode"]

            _, imp1 = server.post(f"/api/tp/v1/teacher/classes/{c1_id}/roster/import", {
                "rows": [{"studentNo": "202401009", "name": "陈俊杰"}],
                "mode": "allocate", "perStudentQuota": 500000,
            }, token=t_tok)
            server.post(f"/api/tp/v1/teacher/classes/{c2_id}/roster/import", {
                "rows": [{"studentNo": "202401009", "name": "陈俊杰"}],
                "mode": "allocate", "perStudentQuota": 600000,
            }, token=t_tok)
            m1_id = imp1["members"][0]["id"]

            # 冒领学生（同班无此人或学号相同但姓名不符）-> 403
            _, spoof_reg = server.post("/api/tp/v1/student/register", {
                "studentNo": "202401999", "name": "陈俊杰", "school": "华中科技大学",
                "email": "spoof@hust.edu.cn", "password": "pass1234",
            })
            code, spoof_claim = server.post("/api/tp/v1/student/claim", {"claimCode": c1_code}, token=spoof_reg["token"])
            self.assertEqual(code, 403, spoof_claim)

            # 真学生登录 & 自动发现 2 门待认领课程
            _, s_reg = server.post("/api/tp/v1/student/register", {
                "studentNo": "202401009", "name": "陈俊杰", "school": "华中科技大学",
                "email": "cjj@hust.edu.cn", "password": "pass1234",
            })
            s_tok = s_reg["token"]
            code, s_boot = server.get("/api/tp/v1/student/bootstrap", token=s_tok)
            self.assertEqual(code, 200, s_boot)
            self.assertEqual(len(s_boot["pendingCourses"]), 2)

            code, cl1 = server.post("/api/tp/v1/student/claim", {"claimCode": c1_code}, token=s_tok)
            self.assertEqual(code, 200, cl1)
            code, cl2 = server.post("/api/tp/v1/student/claim", {"claimCode": c2_code}, token=s_tok)
            self.assertEqual(code, 200, cl2)
            self.assertNotEqual(cl1["initialPlainKey"], cl2["initialPlainKey"])
            self.assertEqual(len(server.new_api.tokens), 2)

            # reveal 与 rotate 正常，且不同课完全隔离
            code, rev1 = server.post(f"/api/tp/v1/student/courses/{c1_id}/key/reveal", {}, token=s_tok)
            self.assertEqual(code, 200, rev1)
            self.assertEqual(rev1["key"], cl1["initialPlainKey"])

            # 验证学生端单课详情、/me、学号/邮箱登录、登出失效
            code, course_detail = server.get(f"/api/tp/v1/student/courses/{c1_id}", token=s_tok)
            self.assertEqual(code, 200, course_detail)
            self.assertEqual(course_detail["member"]["totalQuota"], 500000)
            self.assertEqual(len(course_detail["quotaLogs"]), 1)

            code, me_res = server.get("/api/tp/v1/me", token=s_tok)
            self.assertEqual(code, 200, me_res)
            self.assertEqual(me_res["role"], "student")

            code, s_login = server.post("/api/tp/v1/student/login", {
                "identity": "202401009", "password": "pass1234",
            })
            self.assertEqual(code, 200, s_login)
            code, _ = server.post("/api/tp/v1/logout", {}, token=s_login["token"])
            self.assertEqual(code, 200)
            code, after_logout = server.get("/api/tp/v1/me", token=s_login["token"])
            self.assertEqual(code, 401, after_logout)

            code, rot1 = server.post(f"/api/tp/v1/student/courses/{c1_id}/key/rotate", {}, token=s_tok)
            self.assertEqual(code, 200, rot1)
            self.assertNotEqual(rot1["key"], cl1["initialPlainKey"])

            # 教师手动暂停 c1 成员 -> c1 reveal/rotate 被 423 拦截，c2 不受影响
            code, pause_res = server.post(f"/api/tp/v1/teacher/classes/{c1_id}/members/{m1_id}/toggle-pause", {}, token=t_tok)
            self.assertEqual(code, 200, pause_res)
            self.assertEqual(pause_res["status"], "paused")
            self.assertEqual(pause_res["pauseReason"], "manual")

            code, rev_paused = server.post(f"/api/tp/v1/student/courses/{c1_id}/key/reveal", {}, token=s_tok)
            self.assertEqual(code, 423, rev_paused)
            code, rot_paused = server.post(f"/api/tp/v1/student/courses/{c1_id}/key/rotate", {}, token=s_tok)
            self.assertEqual(code, 423, rot_paused)

            code, rev2 = server.post(f"/api/tp/v1/student/courses/{c2_id}/key/reveal", {}, token=s_tok)
            self.assertEqual(code, 200, rev2)

            # reveal 限流：第 1、2 次已消耗，继续 8 次正常，第 11 次触发 429
            for _ in range(8):
                c_ok, _ = server.post(f"/api/tp/v1/student/courses/{c2_id}/key/reveal", {}, token=s_tok)
                self.assertEqual(c_ok, 200)
            c_rl, _ = server.post(f"/api/tp/v1/student/courses/{c2_id}/key/reveal", {}, token=s_tok)
            self.assertEqual(c_rl, 429)

            # 更新护栏模型配置
            code, guard_res = server.request("PUT", f"/api/tp/v1/teacher/classes/{c2_id}/guardrails", {
                "dailyLimitPerStudent": 200000, "lowBalanceWarnPct": 20, "allowedModels": ["deepseek-flash"],
            }, token=t_tok)
            self.assertEqual(code, 200, guard_res)
            self.assertEqual(guard_res["cls"]["allowedModels"], ["deepseek-flash"])

    def test_manual_pause_vs_daily_cap_recovery_and_pg_schema_compat(self):
        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            _, reg_t = server.post("/api/tp/v1/teacher/register", {
                "name": "赵老师", "title": "讲师", "school": "华中科技大学",
                "email": "zhao@hust.edu.cn", "password": "pass1234",
            })
            t_tok = reg_t["token"]
            _, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "计算机网络", "className": "网工1班",
                "suggestedPerStudent": 500000, "dailyLimitPerStudent": 1000,
            }, token=t_tok)
            cid = cls_res["cls"]["id"]
            ccode = cls_res["cls"]["claimCode"]

            _, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "202402001,甲同学\n202402002,乙同学",
                "mode": "allocate", "perStudentQuota": 500000,
            }, token=t_tok)
            m1_id, m2_id = imp["members"][0]["id"], imp["members"][1]["id"]

            _, s1 = server.post("/api/tp/v1/student/register", {
                "studentNo": "202402001", "name": "甲同学", "school": "华中科技大学",
                "email": "s1@hust.edu.cn", "password": "pass1234",
            })
            _, s2 = server.post("/api/tp/v1/student/register", {
                "studentNo": "202402002", "name": "乙同学", "school": "华中科技大学",
                "email": "s2@hust.edu.cn", "password": "pass1234",
            })
            server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s1["token"])
            server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s2["token"])

            # 教师手动暂停乙同学（manual）
            code, p_res = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{m2_id}/toggle-pause", {}, token=t_tok)
            self.assertEqual(code, 200, p_res)
            self.assertEqual(p_res["pauseReason"], "manual")

            # 为甲同学注入今日消费日志 >= 1000
            ref_1 = tp_service.course_owner_ref_of(cid, "202402001")
            with server.connect("relay") as rconn:
                rrow = rconn.execute("SELECT token_name FROM relay_keys WHERE owner_ref = ? AND state='active'", (ref_1,)).fetchone()
                tname_1 = rrow["token_name"]
            now = int(time.time())
            with server.new_api.lock:
                server.new_api.logs.append({
                    "id": 9001, "type": 2, "created_at": now,
                    "token_name": tname_1, "model_name": "deepseek-flash",
                    "prompt_tokens": 800, "completion_tokens": 500, "quota": 1300,
                })

            with mock.patch.dict(os.environ, {
                "NEW_API_ENABLED": "1",
                "NEW_API_BASE_URL": server.new_api.base_url,
                "NEW_API_TOKEN": server.new_api.token,
                "NEW_API_USER_ID": "1",
            }):
                relay_telemetry.sync_once(server.relay_path)

                res1 = tp_service.evaluate_daily_caps(server.db_path, server.relay_path, now=now)
                self.assertEqual(res1["paused"], 1)

                with server.connect("main") as conn:
                    m1 = conn.execute("SELECT status, pause_reason FROM tp_class_members WHERE id = ?", (m1_id,)).fetchone()
                    m2 = conn.execute("SELECT status, pause_reason FROM tp_class_members WHERE id = ?", (m2_id,)).fetchone()
                self.assertEqual((m1["status"], m1["pause_reason"]), ("paused", "daily_cap"))
                self.assertEqual((m2["status"], m2["pause_reason"]), ("paused", "manual"))

                code, csv_paused = server.get(f"/api/tp/v1/teacher/classes/{cid}/export.csv", token=t_tok)
                self.assertEqual(code, 200)
                csv_paused_text = csv_paused.decode("utf-8")
                self.assertIn("202402001,甲同学,已暂停（单日防刷）,", csv_paused_text)
                self.assertIn("202402002,乙同学,已暂停,", csv_paused_text)
                self.assertNotIn("paused", csv_paused_text)

                # 跨自然日：甲同学（daily_cap）自动恢复，乙同学（manual）绝不误恢复
                res2 = tp_service.evaluate_daily_caps(server.db_path, server.relay_path, now=now + 86400)
                self.assertEqual(res2["recovered"], 1)
            with server.connect("main") as conn:
                m1 = conn.execute("SELECT status, pause_reason FROM tp_class_members WHERE id = ?", (m1_id,)).fetchone()
                m2 = conn.execute("SELECT status, pause_reason FROM tp_class_members WHERE id = ?", (m2_id,)).fetchone()
                gp_ledger = conn.execute(
                    "SELECT COUNT(*) FROM tp_pool_ledger WHERE entry_type = 'guardrail_pause'"
                ).fetchone()[0]
                gp_qlogs = conn.execute(
                    "SELECT COUNT(*) FROM tp_member_quota_logs WHERE entry_type = 'guardrail_pause'"
                ).fetchone()[0]
                audit_actions = [
                    r["action"]
                    for r in conn.execute(
                        "SELECT action FROM audit_events WHERE action IN ('tp.member.pause', 'tp.member.resume')"
                    ).fetchall()
                ]
            self.assertEqual((m1["status"], m1["pause_reason"]), ("active", None))
            self.assertEqual((m2["status"], m2["pause_reason"]), ("paused", "manual"))
            self.assertEqual(gp_ledger, 0)
            self.assertEqual(gp_qlogs, 0)
            self.assertIn("tp.member.pause", audit_actions)
            self.assertIn("tp.member.resume", audit_actions)

            # 验证所有 tp_* 表均可通过 pg_transfer DDL 提取转换，零 PostgreSQL 16 兼容问题
            with sqlite3.connect(server.db_path) as sconn:
                tables, indexes, _ = pg_transfer._schema(sconn)
                tp_tables = [name for name in tables if name.startswith("tp_")]
                self.assertEqual(len(tp_tables), 9)
                for name in tp_tables:
                    ddl, _ = pg_transfer._table_ddl(name, tables[name])
                    self.assertIn("CREATE TABLE", ddl)
                self.assertTrue(any("idx_tp_" in idx for idx in indexes))

    def test_full_stack_relay_e2e_exhaust_revive_rotate_settle_and_fold(self):
        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            code, reg_t = server.post("/api/tp/v1/teacher/register", {
                "name": "周明哲", "title": "副教授", "school": "华中科技大学",
                "email": "zhou.e2e@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, reg_t)
            t_tok = reg_t["token"]

            code, c_a = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "课程A", "className": "A班",
                "suggestedPerStudent": 200000, "dailyLimitPerStudent": 500000,
                "allowedModels": ["deepseek-flash"],
            }, token=t_tok)
            self.assertEqual(code, 201, c_a)
            code, c_b = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "课程B", "className": "B班",
                "suggestedPerStudent": 300000, "dailyLimitPerStudent": 500000,
                "allowedModels": ["deepseek-flash", "deepseek-v4-pro"],
            }, token=t_tok)
            self.assertEqual(code, 201, c_b)
            cid_a, code_a = c_a["cls"]["id"], c_a["cls"]["claimCode"]
            cid_b, code_b = c_b["cls"]["id"], c_b["cls"]["claimCode"]

            code, imp_a = server.post(f"/api/tp/v1/teacher/classes/{cid_a}/roster/import", {
                "rawText": "202401001,周子昂", "mode": "allocate", "perStudentQuota": 200000,
            }, token=t_tok)
            self.assertEqual(code, 200, imp_a)
            code, imp_b = server.post(f"/api/tp/v1/teacher/classes/{cid_b}/roster/import", {
                "rawText": "202401001,周子昂", "mode": "allocate", "perStudentQuota": 300000,
            }, token=t_tok)
            self.assertEqual(code, 200, imp_b)
            m_a_id = imp_a["members"][0]["id"]
            self.assertEqual(len(server.new_api.tokens), 0)

            code, s_reg = server.post("/api/tp/v1/student/register", {
                "studentNo": "202401001", "name": "周子昂", "school": "华中科技大学",
                "email": "zza@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, s_reg)
            s_tok = s_reg["token"]

            code, cl_a = server.post("/api/tp/v1/student/claim", {"claimCode": code_a}, token=s_tok)
            self.assertEqual(code, 200, cl_a)
            code, cl_b = server.post("/api/tp/v1/student/claim", {"claimCode": code_b}, token=s_tok)
            self.assertEqual(code, 200, cl_b)
            self.assertEqual(len(server.new_api.tokens), 2)

            ref_a = tp_service.course_owner_ref_of(cid_a, "202401001")
            ref_b = tp_service.course_owner_ref_of(cid_b, "202401001")
            with server.connect("relay") as rconn:
                tid_a = int(rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'", (ref_a,)
                ).fetchone()[0])
                tid_b = int(rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'", (ref_b,)
                ).fetchone()[0])

            with server.new_api.lock:
                tok_a = server.new_api.tokens[tid_a]
                tok_b = server.new_api.tokens[tid_b]
                self.assertFalse(tok_a["unlimited_quota"])
                self.assertEqual(tok_a["model_limits"], "deepseek-flash")
                self.assertEqual(tok_a["remain_quota"], 200000)
                self.assertFalse(tok_b["unlimited_quota"])
                self.assertEqual(tok_b["model_limits"], "deepseek-flash,deepseek-v4-pro")
                self.assertEqual(tok_b["remain_quota"], 300000)
                # 模拟课程 A Token 耗尽变 status=4
                tok_a["used_quota"] = 200000
                tok_a["remain_quota"] = 0
                tok_a["status"] = 4

            # 教师发放 +100,000 实验奖励 -> 两步 PUT 自动复活为 status=1, remain_quota=100,000
            code, rw = server.post(f"/api/tp/v1/teacher/classes/{cid_a}/quota/lab-reward", {
                "memberIds": [m_a_id], "rewardTokens": 100000, "reason": "实验满分激励",
            }, token=t_tok)
            self.assertEqual(code, 200, rw)
            with server.new_api.lock:
                self.assertEqual(server.new_api.tokens[tid_a]["status"], 1)
                self.assertEqual(server.new_api.tokens[tid_a]["remain_quota"], 100000)

            # 轮换课程 A 密钥：归档 200,000 消耗，新 Token 仅剩 100,000（防白嫖）
            code, rot = server.post(f"/api/tp/v1/student/courses/{cid_a}/key/rotate", {}, token=s_tok)
            self.assertEqual(code, 200, rot)
            with server.connect("relay") as rconn:
                tid_a_new = int(rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'", (ref_a,)
                ).fetchone()[0])
                archived_used = int(rconn.execute(
                    "SELECT archived_used_quota FROM relay_accounts WHERE owner_ref = ?", (ref_a,)
                ).fetchone()[0])
            self.assertEqual(archived_used, 200000)
            self.assertNotEqual(tid_a_new, tid_a)
            with server.new_api.lock:
                self.assertNotIn(tid_a, server.new_api.tokens)
                self.assertEqual(server.new_api.tokens[tid_a_new]["remain_quota"], 100000)
                self.assertEqual(server.new_api.tokens[tid_a_new]["model_limits"], "deepseek-flash")
                # 模拟新 Key 又消费 20,000
                server.new_api.tokens[tid_a_new]["used_quota"] = 20000
                server.new_api.tokens[tid_a_new]["remain_quota"] = 80000

            # 结课回收课程 A：DELETE 软删除 A Token、未用 80,000 退回总池，课程 B Token 依然 status=1 完好
            code, settle = server.post(f"/api/tp/v1/teacher/classes/{cid_a}/archive-settle", {}, token=t_tok)
            self.assertEqual(code, 200, settle)
            self.assertEqual(settle["reclaimedTotal"], 80000)
            with server.new_api.lock:
                self.assertNotIn(tid_a_new, server.new_api.tokens)
                self.assertIn(tid_b, server.new_api.tokens)
                self.assertEqual(server.new_api.tokens[tid_b]["status"], 1)
                self.assertEqual(server.new_api.tokens[tid_b]["remain_quota"], 300000)

            boot = _assert_pool_invariants(self, server, t_tok)
            self.assertEqual(boot["poolStats"]["grantedTotal"], 5000000)
            self.assertEqual(boot["poolStats"]["activeAllocated"], 300000)
            self.assertEqual(boot["poolStats"]["archivedConsumed"], 220000)
            self.assertEqual(boot["poolStats"]["poolAvailable"], 4480000)

            # 模拟服务重启调用 fold_relay_email_case：两门课 tpk_* 账户绝不被改写或报错
            migrations.fold_relay_email_case(server.relay_path)
            with server.connect("relay") as rconn:
                accs = rconn.execute(
                    "SELECT owner_ref, mode FROM relay_accounts WHERE owner_ref IN (?, ?)", (ref_a, ref_b)
                ).fetchall()
            self.assertEqual({(r["owner_ref"], r["mode"]) for r in accs}, {(ref_a, "course_member"), (ref_b, "course_member")})

    def test_zero_quota_claim_batch_align_and_pending_self_heal_e2e(self):
        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            server.new_api.raw_key_without_sk_prefix = True
            server.new_api.disable_get_key = True
            _, reg_t = server.post("/api/tp/v1/teacher/register", {
                "name": "林老师", "title": "讲师", "school": "华中科技大学",
                "email": "lin.zero@hust.edu.cn", "password": "pass1234",
            })
            t_tok = reg_t["token"]
            _, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "算法设计", "className": "ALG-1",
                "suggestedPerStudent": 500000, "dailyLimitPerStudent": 100000,
            }, token=t_tok)
            cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]
            _, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "202408001,一同学\n202408002,二同学", "mode": "zero",
            }, token=t_tok)
            m1_id, m2_id = imp["members"][0]["id"], imp["members"][1]["id"]

            _, s1_reg = server.post("/api/tp/v1/student/register", {
                "studentNo": "202408001", "name": "一同学", "school": "华中科技大学",
                "email": "y1@hust.edu.cn", "password": "pass1234",
            })
            _, s2_reg = server.post("/api/tp/v1/student/register", {
                "studentNo": "202408002", "name": "二同学", "school": "华中科技大学",
                "email": "y2@hust.edu.cn", "password": "pass1234",
            })
            s1_tok, s2_tok = s1_reg["token"], s2_reg["token"]

            # 0 额度认领 + sk- 前缀补全 + batch-align 到 500,000
            code, c1 = server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s1_tok)
            self.assertEqual(code, 200, c1)
            self.assertTrue((c1["initialPlainKey"] or "").startswith("sk-"))
            self.assertTrue((c1["apiKeyMasked"] or "").startswith("sk-"))

            # 故障导致 s2 卡在 pending，随后恢复并用 batch-align + get_course + reveal 自愈
            server.new_api.fail_mode = "http_500"
            code, c2 = server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s2_tok)
            self.assertEqual(code, 200, c2)
            self.assertIsNone(c2["apiKeyMasked"])
            server.new_api.fail_mode = None

            code, ba = server.post(f"/api/tp/v1/teacher/classes/{cid}/quota/batch-align", {
                "targetBase": 500000, "memberIds": [m1_id, m2_id],
            }, token=t_tok)
            self.assertEqual(code, 200, ba)

            for sno in ("202408001", "202408002"):
                ref = tp_service.course_owner_ref_of(cid, sno)
                with server.connect("relay") as rconn:
                    rk = rconn.execute("SELECT state, token_name FROM relay_keys WHERE owner_ref = ?", (ref,)).fetchone()
                self.assertEqual(rk["state"], "active")
                tok = server.new_api.token_by_name(rk["token_name"])
                self.assertEqual(tok["remain_quota"], 500000)
                self.assertEqual(tok["status"], 1)

            code, sc2 = server.get(f"/api/tp/v1/student/courses/{cid}", token=s2_tok)
            self.assertEqual(code, 200, sc2)
            self.assertTrue((sc2["member"]["apiKeyMasked"] or "").startswith("sk-"))
            code, rev2 = server.post(f"/api/tp/v1/student/courses/{cid}/key/reveal", {}, token=s2_tok)
            self.assertEqual(code, 200, rev2)
            self.assertTrue(rev2["key"].startswith("sk-"))


if __name__ == "__main__":
    unittest.main()
