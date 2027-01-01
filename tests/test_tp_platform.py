import json
import os
import sqlite3
import tempfile
import time
import unittest
import urllib.error
import urllib.request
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
            "DEMO_ALLOW_LOGIN": "1",
        }) as server:
            code, cfg = server.get("/api/tp/v1/config")
            self.assertEqual(code, 200, cfg)
            self.assertTrue(cfg["requireTeacherInviteCode"])
            self.assertFalse(cfg["allowDemoSelfApprove"])
            self.assertNotIn("defaultTrialQuota", cfg)

            # 缺邀请码或错误邀请码 -> 403
            code, bad = server.post("/api/tp/v1/teacher/register", {
                "name": "李老师", "title": "讲师", "school": "华中科技大学",
                "email": "li@hust.edu.cn", "password": "pass1234", "inviteCode": "WRONG",
            })
            self.assertEqual(code, 403, bad)

            # 正确邀请码 -> 201，初始余额为 0 且无 trial_grant 流水
            code, reg = server.post("/api/tp/v1/teacher/register", {
                "name": "李老师", "title": "副教授", "school": "华中科技大学",
                "email": "li@hust.edu.cn", "password": "pass1234", "inviteCode": "CAMPUS2026",
            })
            self.assertEqual(code, 201, reg)
            t_tok = reg["token"]
            boot = _assert_pool_invariants(self, server, t_tok)
            self.assertEqual(boot["poolStats"]["grantedTotal"], 0)
            self.assertEqual(boot["ledgerLogs"], [])

            # 申请扩容，默认关闭教师自批 -> 403
            code, app_res = server.post("/api/tp/v1/teacher/pool/applications", {
                "requestedTokens": 1000000, "reason": "课程实验扩容", "requestId": "req-app-1",
            }, token=t_tok)
            self.assertEqual(code, 201, app_res)
            app_id = app_res["application"]["id"]

            code, demo_deny = server.post(f"/api/tp/v1/teacher/pool/applications/{app_id}/demo-approve", {}, token=t_tok)
            self.assertEqual(code, 403, demo_deny)

            # Demo 管理员会话不可调用 /grant-quota -> 403
            code, demo_adm = server.post("/api/demo/login", {"role": "platform_admin"})
            self.assertEqual(code, 200, demo_adm)
            code, demo_grant_deny = server.post(
                f"/api/tp/v1/admin/teachers/{reg['teacher']['id']}/grant-quota",
                {"deltaTokens": 100000},
                token=demo_adm["token"],
            )
            self.assertEqual(code, 403, demo_grant_deny)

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
            self.assertEqual(boot["poolStats"]["grantedTotal"], 10000000)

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
                "rawText": "zs@hust.edu.cn,张三\nls@hust.edu.cn,李四\nww@hust.edu.cn,王五",
                "mode": "allocate", "perStudentQuota": 1000000, "requestId": "imp-1",
            }, token=tok_a)
            self.assertEqual(code, 200, imp)
            self.assertEqual(len(server.new_api.tokens), 0)
            _assert_pool_invariants(self, server, tok_a)

            # 非邮箱行（如旧学号格式）应返回 400
            code, bad_imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "202401001,王梓轩",
                "mode": "allocate", "perStudentQuota": 1000000,
            }, token=tok_a)
            self.assertEqual(code, 400, bad_imp)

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

            # 注册学生 1、学生 2（无学号，不发生 UNIQUE 冲突）并认领
            code, s1_reg = server.post("/api/tp/v1/student/register", {
                "name": "张三", "school": "华中科技大学",
                "email": "zs@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, s1_reg)
            s1_tok = s1_reg["token"]
            code, s2_reg = server.post("/api/tp/v1/student/register", {
                "name": "李四", "school": "华中科技大学",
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
            ref_s1 = tp_service.course_owner_ref_of(cid, "zs@hust.edu.cn")
            ref_s2 = tp_service.course_owner_ref_of(cid, "ls@hust.edu.cn")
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
            self.assertEqual(boot["poolStats"]["poolAvailable"], 10000000 - 1300000)

            # CSV 导出使用中文状态标签，不含原始枚举
            code, csv_cls = server.get(f"/api/tp/v1/teacher/classes/{cid}/export.csv", token=tok_a)
            self.assertEqual(code, 200)
            csv_cls_text = csv_cls.decode("utf-8")
            self.assertIn("zs@hust.edu.cn", csv_cls_text)
            self.assertIn("已结课停用", csv_cls_text)
            self.assertNotIn("archived", csv_cls_text)
            self.assertNotIn("pending_claim", csv_cls_text)
            code, csv_led = server.get("/api/tp/v1/teacher/pool/ledger.csv", token=tok_a)
            self.assertEqual(code, 200)
            csv_led_text = csv_led.decode("utf-8")
            self.assertIn("时间,收支方向,流水类型,所属班级/总池,涉及对象,总池变动(Token),操作人,备注", csv_led_text)
            self.assertIn("总池收入", csv_led_text)
            self.assertIn("总池支出", csv_led_text)
            self.assertIn("扩容入账", csv_led_text)
            self.assertIn("班级拨款", csv_led_text)
            self.assertIn("批量追加", csv_led_text)
            self.assertIn("撤回/调减退回", csv_led_text)
            self.assertIn("结课余量回收", csv_led_text)
            self.assertNotIn("初始赠送", csv_led_text)
            self.assertNotIn("class_settle_reclaim", csv_led_text)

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
            server.post(f"/api/tp/v1/admin/teachers/{reg_t['teacher']['id']}/grant-quota", {
                "deltaTokens": 5000000,
            }, token=server.admin_token())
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
                "rows": [{"email": "cjj@hust.edu.cn", "name": "陈俊杰"}],
                "mode": "allocate", "perStudentQuota": 500000,
            }, token=t_tok)
            server.post(f"/api/tp/v1/teacher/classes/{c2_id}/roster/import", {
                "rows": [{"email": "cjj@hust.edu.cn", "name": "陈俊杰"}],
                "mode": "allocate", "perStudentQuota": 600000,
            }, token=t_tok)
            m1_id = imp1["members"][0]["id"]

            # 冒领学生（同班无此邮箱，即使姓名相同）-> 403
            _, spoof_reg = server.post("/api/tp/v1/student/register", {
                "name": "陈俊杰", "school": "华中科技大学",
                "email": "spoof@hust.edu.cn", "password": "pass1234",
            })
            code, spoof_claim = server.post("/api/tp/v1/student/claim", {"claimCode": c1_code}, token=spoof_reg["token"])
            self.assertEqual(code, 403, spoof_claim)

            # 真学生登录 & 自动发现 2 门待认领课程（不泄露 6 位认领码）
            _, s_reg = server.post("/api/tp/v1/student/register", {
                "name": "陈俊杰", "school": "华中科技大学",
                "email": "cjj@hust.edu.cn", "password": "pass1234",
            })
            s_tok = s_reg["token"]
            code, s_boot = server.get("/api/tp/v1/student/bootstrap", token=s_tok)
            self.assertEqual(code, 200, s_boot)
            self.assertEqual(len(s_boot["pendingCourses"]), 2)
            for pc in s_boot["pendingCourses"]:
                self.assertEqual(pc["claimCode"], "")

            # 错误认领码 -> 404
            code, wrong_claim = server.post("/api/tp/v1/student/claim", {"claimCode": "BAD999"}, token=s_tok)
            self.assertEqual(code, 404, wrong_claim)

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

            code, s_login_no = server.post("/api/tp/v1/student/login", {
                "identity": "202401009", "password": "pass1234",
            })
            self.assertEqual(code, 400, s_login_no)

            code, s_login = server.post("/api/tp/v1/student/login", {
                "email": "cjj@hust.edu.cn", "password": "pass1234",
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

            # 更新模型与预警配置（无需传 dailyLimitPerStudent，统一置 0）
            code, guard_res = server.request("PUT", f"/api/tp/v1/teacher/classes/{c2_id}/guardrails", {
                "lowBalanceWarnPct": 20, "allowedModels": ["deepseek-flash"],
            }, token=t_tok)
            self.assertEqual(code, 200, guard_res)
            self.assertEqual(guard_res["cls"]["allowedModels"], ["deepseek-flash"])
            self.assertEqual(guard_res["cls"]["dailyLimitPerStudent"], 0)

    def test_manual_pause_vs_daily_cap_recovery_and_pg_schema_compat(self):
        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            _, reg_t = server.post("/api/tp/v1/teacher/register", {
                "name": "赵老师", "title": "讲师", "school": "华中科技大学",
                "email": "zhao@hust.edu.cn", "password": "pass1234",
            })
            t_tok = reg_t["token"]
            server.post(f"/api/tp/v1/admin/teachers/{reg_t['teacher']['id']}/grant-quota", {
                "deltaTokens": 5000000,
            }, token=server.admin_token())
            _, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "计算机网络", "className": "网工1班",
                "suggestedPerStudent": 500000,
            }, token=t_tok)
            self.assertEqual(cls_res["cls"]["dailyLimitPerStudent"], 0)
            cid = cls_res["cls"]["id"]
            ccode = cls_res["cls"]["claimCode"]

            # 保存配置不传 dailyLimitPerStudent 正常生效且保持 0
            code, g_save = server.put(f"/api/tp/v1/teacher/classes/{cid}/guardrails", {
                "lowBalanceWarnPct": 25, "allowedModels": ["deepseek-flash", "deepseek-v4-pro"],
            }, token=t_tok)
            self.assertEqual(code, 200, g_save)
            self.assertEqual(g_save["cls"]["dailyLimitPerStudent"], 0)

            _, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "s1@hust.edu.cn,甲同学\n乙同学 s2@hust.edu.cn",
                "mode": "allocate", "perStudentQuota": 500000,
            }, token=t_tok)
            m1_id, m2_id = imp["members"][0]["id"], imp["members"][1]["id"]

            _, s1 = server.post("/api/tp/v1/student/register", {
                "name": "甲同学", "school": "华中科技大学",
                "email": "s1@hust.edu.cn", "password": "pass1234",
            })
            _, s2 = server.post("/api/tp/v1/student/register", {
                "name": "乙同学", "school": "华中科技大学",
                "email": "s2@hust.edu.cn", "password": "pass1234",
            })
            server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s1["token"])
            server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s2["token"])

            # 教师手动暂停乙同学（manual）
            code, p_res = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{m2_id}/toggle-pause", {}, token=t_tok)
            self.assertEqual(code, 200, p_res)
            self.assertEqual(p_res["pauseReason"], "manual")

            # 为甲同学注入大额单日消费日志（200,000），验证不再触发单日防刷熔断
            ref_1 = tp_service.course_owner_ref_of(cid, "s1@hust.edu.cn")
            with server.connect("relay") as rconn:
                rrow = rconn.execute("SELECT token_name FROM relay_keys WHERE owner_ref = ? AND state='active'", (ref_1,)).fetchone()
                tname_1 = rrow["token_name"]
            now = int(time.time())
            with server.new_api.lock:
                server.new_api.logs.append({
                    "id": 9001, "type": 2, "created_at": now,
                    "token_name": tname_1, "model_name": "deepseek-flash",
                    "prompt_tokens": 120000, "completion_tokens": 80000, "quota": 200000,
                })

            with mock.patch.dict(os.environ, {
                "NEW_API_ENABLED": "1",
                "NEW_API_BASE_URL": server.new_api.base_url,
                "NEW_API_TOKEN": server.new_api.token,
                "NEW_API_USER_ID": "1",
            }):
                relay_telemetry.sync_once(server.relay_path)

                res1 = tp_service.evaluate_daily_caps(server.db_path, server.relay_path, now=now)
                self.assertEqual(res1["paused"], 0)

                with server.connect("main") as conn:
                    m1 = conn.execute("SELECT status, pause_reason FROM tp_class_members WHERE id = ?", (m1_id,)).fetchone()
                    m2 = conn.execute("SELECT status, pause_reason FROM tp_class_members WHERE id = ?", (m2_id,)).fetchone()
                self.assertEqual((m1["status"], m1["pause_reason"]), ("active", None))
                self.assertEqual((m2["status"], m2["pause_reason"]), ("paused", "manual"))

                code, csv_paused = server.get(f"/api/tp/v1/teacher/classes/{cid}/export.csv", token=t_tok)
                self.assertEqual(code, 200)
                csv_paused_text = csv_paused.decode("utf-8")
                self.assertIn("甲同学,s1@hust.edu.cn,已认领活跃,", csv_paused_text)
                self.assertIn("乙同学,s2@hust.edu.cn,已暂停,", csv_paused_text)
                self.assertNotIn("已暂停（单日防刷）", csv_paused_text)
                self.assertNotIn("paused", csv_paused_text)

                # 注入历史残留 daily_cap 暂停状态，验证巡检自动恢复且绝不误恢复 manual
                with server.connect("main") as conn:
                    conn.execute(
                        "UPDATE tp_class_members SET status = 'paused', pause_reason = 'daily_cap' WHERE id = ?",
                        (m1_id,),
                    )
                    conn.commit()
                tp_service._relay_set_owner_key_status(server.relay_path, ref_1, False)

                res2 = tp_service.evaluate_daily_caps(server.db_path, server.relay_path, now=now + 86400)
                self.assertEqual(res2["paused"], 0)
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
                self.assertEqual(len(tp_tables), 12)
                self.assertTrue({"tp_edu_domains", "tp_email_whitelist", "tp_email_otps"}.issubset(set(tp_tables)))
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
            code, _ = server.post(f"/api/tp/v1/admin/teachers/{reg_t['teacher']['id']}/grant-quota", {
                "deltaTokens": 5000000,
            }, token=server.admin_token())
            self.assertEqual(code, 200)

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
                "rawText": "zza@hust.edu.cn,周子昂", "mode": "allocate", "perStudentQuota": 200000,
            }, token=t_tok)
            self.assertEqual(code, 200, imp_a)
            code, imp_b = server.post(f"/api/tp/v1/teacher/classes/{cid_b}/roster/import", {
                "rawText": "zza@hust.edu.cn,周子昂", "mode": "allocate", "perStudentQuota": 300000,
            }, token=t_tok)
            self.assertEqual(code, 200, imp_b)
            m_a_id = imp_a["members"][0]["id"]
            self.assertEqual(len(server.new_api.tokens), 0)

            code, s_reg = server.post("/api/tp/v1/student/register", {
                "name": "周子昂", "school": "华中科技大学",
                "email": "zza@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, s_reg)
            s_tok = s_reg["token"]

            code, cl_a = server.post("/api/tp/v1/student/claim", {"claimCode": code_a}, token=s_tok)
            self.assertEqual(code, 200, cl_a)
            code, cl_b = server.post("/api/tp/v1/student/claim", {"claimCode": code_b}, token=s_tok)
            self.assertEqual(code, 200, cl_b)
            self.assertEqual(len(server.new_api.tokens), 2)

            ref_a = tp_service.course_owner_ref_of(cid_a, "zza@hust.edu.cn")
            ref_b = tp_service.course_owner_ref_of(cid_b, "zza@hust.edu.cn")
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
            code, g_res = server.post(f"/api/tp/v1/admin/teachers/{reg_t['teacher']['id']}/grant-quota", {
                "deltaTokens": 5000000,
            }, token=server.admin_token())
            self.assertEqual(code, 200, g_res)
            _, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "算法设计", "className": "ALG-1",
                "suggestedPerStudent": 500000, "dailyLimitPerStudent": 100000,
            }, token=t_tok)
            cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]
            _, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "y1@hust.edu.cn,一同学\ny2@hust.edu.cn,二同学", "mode": "zero",
            }, token=t_tok)
            m1_id, m2_id = imp["members"][0]["id"], imp["members"][1]["id"]

            _, s1_reg = server.post("/api/tp/v1/student/register", {
                "name": "一同学", "school": "华中科技大学",
                "email": "y1@hust.edu.cn", "password": "pass1234",
            })
            _, s2_reg = server.post("/api/tp/v1/student/register", {
                "name": "二同学", "school": "华中科技大学",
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

            for semail in ("y1@hust.edu.cn", "y2@hust.edu.cn"):
                ref = tp_service.course_owner_ref_of(cid, semail)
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

    def test_admission_otp_reset_and_huanxi_admin_console(self):
        with tempfile.TemporaryDirectory() as tmp:
            sink_path = os.path.join(tmp, "smtp_sink.jsonl")
            with DemoServer(env_overrides={
                "TP_ENFORCE_ADMISSION": "1",
                "TP_REQUIRE_EMAIL_OTP": "1",
                "TP_SMTP_SINK_FILE": sink_path,
                "NEW_API_HARD_QUOTA": "1",
            }) as server:
                def read_codes():
                    with open(sink_path, "r", encoding="utf-8") as fh:
                        return [json.loads(line) for line in fh if line.strip()]

                admin_tok = server.admin_token()
                code, cfg = server.get("/api/tp/v1/config")
                self.assertEqual(code, 200, cfg)
                self.assertTrue(cfg["enforceAdmission"])
                self.assertTrue(cfg["requireEmailOtp"])
                self.assertEqual(cfg["eduDomains"], [])

                # 管理员添加 @bjtu.edu.cn（默认 600万）与个人白名单 vip@163.com（特批 800万）
                code, bad_dom = server.post("/api/tp/v1/admin/edu-domains", {
                    "domainSuffix": "@edu.cn", "schoolName": "公共后缀",
                }, token=admin_tok)
                self.assertEqual(code, 400, bad_dom)

                code, dom_res = server.post("/api/tp/v1/admin/edu-domains", {
                    "domainSuffix": "@bjtu.edu.cn", "schoolName": "北京交通大学",
                    "defaultTrialQuota": 6000000, "note": "首批合作高校",
                }, token=admin_tok)
                self.assertEqual(code, 201, dom_res)
                dom_id = dom_res["eduDomain"]["id"]

                code, wl_res = server.post("/api/tp/v1/admin/whitelist", {
                    "email": "vip@163.com", "targetRole": "teacher",
                    "presetName": "特聘教授", "presetSchool": "北京交通大学",
                    "customTrialQuota": 8000000,
                }, token=admin_tok)
                self.assertEqual(code, 201, wl_res)
                wl_id = wl_res["whitelist"]["id"]

                code, wl_batch = server.post("/api/tp/v1/admin/whitelist", {
                    "rawText": "helper1@qq.com,张助教,北交大\nvip@163.com,重复跳过",
                }, token=admin_tok)
                self.assertEqual(code, 201, wl_batch)
                self.assertEqual(wl_batch["createdCount"], 1)
                self.assertEqual(wl_batch["skippedCount"], 1)
                self.assertEqual(wl_batch["items"][0]["targetRole"], "teacher")

                # 测试 SMTP 发信通道
                code, smtp_res = server.post("/api/tp/v1/admin/smtp/test", {
                    "toEmail": "ops@bjtu.edu.cn",
                }, token=admin_tok)
                self.assertEqual(code, 200, smtp_res)
                self.assertEqual(read_codes()[-1]["purpose"], "smtp_test")

                # 即使 @bjtu.edu.cn 已在 tp_edu_domains 中，未加入 tp_email_whitelist 的教师仍必须被 403 拒绝
                code, deny_t = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_register", "email": "random@gmail.com",
                })
                self.assertEqual(code, 403, deny_t)
                code, deny_sub = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_register", "email": "prof@mail.bjtu.edu.cn",
                })
                self.assertEqual(code, 403, deny_sub)
                code, deny_reg = server.post("/api/tp/v1/teacher/register", {
                    "name": "陈教授", "title": "教授", "school": "北京交通大学",
                    "email": "prof@mail.bjtu.edu.cn", "password": "pass1234", "emailCode": "000000",
                })
                self.assertEqual(code, 403, deny_reg)

                # 将 prof@mail.bjtu.edu.cn 加入教师白名单（省略 targetRole 默认为 teacher）后可发码 + 注册
                code, wl_prof = server.post("/api/tp/v1/admin/whitelist", {
                    "email": "prof@mail.bjtu.edu.cn",
                    "presetName": "陈教授", "presetSchool": "北京交通大学",
                    "customTrialQuota": 6000000,
                }, token=admin_tok)
                self.assertEqual(code, 201, wl_prof)
                self.assertEqual(wl_prof["whitelist"]["targetRole"], "teacher")

                code, sc1 = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_register", "email": "prof@mail.bjtu.edu.cn",
                })
                self.assertEqual(code, 200, sc1)
                otp_t1 = read_codes()[-1]["code"]
                # 60s 冷却期内重复发送 -> 429
                code, cool = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_register", "email": "prof@mail.bjtu.edu.cn",
                })
                self.assertEqual(code, 429, cool)

                # 错误验证码会持久化 attempts 计数器并返回 400
                code, bad_otp = server.post("/api/tp/v1/teacher/register", {
                    "name": "陈教授", "title": "教授", "school": "北京交通大学",
                    "email": "prof@mail.bjtu.edu.cn", "password": "pass1234", "emailCode": "000000",
                })
                self.assertEqual(code, 400, bad_otp)
                with server.connect("main") as conn:
                    att = conn.execute(
                        "SELECT attempts FROM tp_email_otps WHERE email_norm = 'prof@mail.bjtu.edu.cn' "
                        "AND purpose = 'teacher_register'"
                    ).fetchone()[0]
                self.assertEqual(att, 1)

                code, reg_t1 = server.post("/api/tp/v1/teacher/register", {
                    "name": "陈教授", "title": "教授", "school": "北京交通大学",
                    "email": "prof@mail.bjtu.edu.cn", "password": "pass1234", "emailCode": otp_t1,
                })
                self.assertEqual(code, 201, reg_t1)
                t1_tok = reg_t1["token"]
                t1_id = reg_t1["teacher"]["id"]
                boot1 = _assert_pool_invariants(self, server, t1_tok)
                self.assertEqual(boot1["poolStats"]["grantedTotal"], 0)
                self.assertEqual(boot1["ledgerLogs"], [])

                code, sc2 = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_register", "email": "vip@163.com",
                })
                self.assertEqual(code, 200, sc2)
                otp_t2 = read_codes()[-1]["code"]
                code, reg_t2 = server.post("/api/tp/v1/teacher/register", {
                    "name": "特聘教授", "title": "教授", "school": "北京交通大学",
                    "email": "vip@163.com", "password": "pass1234", "emailCode": otp_t2,
                })
                self.assertEqual(code, 201, reg_t2)
                boot2 = _assert_pool_invariants(self, server, reg_t2["token"])
                self.assertEqual(boot2["poolStats"]["grantedTotal"], 0)

                # 管理后台主动发放 Token：负数/0 返回 400、正数发放成功、requestId 幂等不重发
                code, g_neg = server.post(f"/api/tp/v1/admin/teachers/{t1_id}/grant-quota", {
                    "deltaTokens": -500000, "reason": "尝试调减",
                }, token=admin_tok)
                self.assertEqual(code, 400, g_neg)
                code, g_zero = server.post(f"/api/tp/v1/admin/teachers/{t1_id}/grant-quota", {
                    "deltaTokens": 0,
                }, token=admin_tok)
                self.assertEqual(code, 400, g_zero)

                code, g_ok = server.post(f"/api/tp/v1/admin/teachers/{t1_id}/grant-quota", {
                    "deltaTokens": 6000000, "reason": "课程试点发放", "requestId": "adm-grant-1",
                }, token=admin_tok)
                self.assertEqual(code, 200, g_ok)
                self.assertEqual(g_ok["deltaTokens"], 6000000)
                self.assertEqual(g_ok["teacher"]["grantedTotal"], 6000000)

                # 相同 requestId 幂等不重发
                code, g_dup = server.post(f"/api/tp/v1/admin/teachers/{t1_id}/grant-quota", {
                    "deltaTokens": 6000000, "reason": "重复点击", "requestId": "adm-grant-1",
                }, token=admin_tok)
                self.assertEqual(code, 200, g_dup)
                self.assertEqual(g_dup["teacher"]["grantedTotal"], 6000000)
                boot1 = _assert_pool_invariants(self, server, t1_tok)
                self.assertEqual(boot1["poolStats"]["grantedTotal"], 6000000)

                # 教师建班并导入学生名单（roster.stu@163.com, 李明）
                code, cls_res = server.post("/api/tp/v1/teacher/classes", {
                    "courseName": "数据结构", "className": "DS-01",
                    "suggestedPerStudent": 500000, "dailyLimitPerStudent": 200000,
                }, token=t1_tok)
                self.assertEqual(code, 201, cls_res)
                cid = cls_res["cls"]["id"]
                code, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                    "rawText": "roster.stu@163.com,李明", "mode": "allocate", "perStudentQuota": 500000,
                }, token=t1_tok)
                self.assertEqual(code, 200, imp)

                # 学生准入校验：不在名单 -> 403；姓名不符 -> 403；名单内学生可用非白名单个人邮箱注册 + OTP
                code, s_deny1 = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "student_register",
                    "name": "路人", "email": "202499999@163.com",
                })
                self.assertEqual(code, 403, s_deny1)
                code, s_deny1_reg = server.post("/api/tp/v1/student/register", {
                    "name": "路人", "school": "北京交通大学",
                    "email": "202499999@163.com", "password": "stud1234", "emailCode": "000000",
                })
                self.assertEqual(code, 403, s_deny1_reg)
                code, s_deny2 = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "student_register",
                    "name": "李华", "email": "roster.stu@163.com",
                })
                self.assertEqual(code, 403, s_deny2)

                code, s_sc = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "student_register",
                    "name": "李明", "email": "roster.stu@163.com",
                })
                self.assertEqual(code, 200, s_sc)
                otp_s = read_codes()[-1]["code"]
                code, s_reg = server.post("/api/tp/v1/student/register", {
                    "name": "李明", "school": "北京交通大学",
                    "email": "roster.stu@163.com", "password": "stud1234", "emailCode": otp_s,
                })
                self.assertEqual(code, 201, s_reg)

                # 学生登录与重置密码仅允许邮箱：学号登录/发码/重置均返回 400，邮箱均成功 200
                code, s_no_login = server.post("/api/tp/v1/student/login", {
                    "identity": "202401001", "password": "stud1234",
                })
                self.assertEqual(code, 400, s_no_login)
                code, s_ok_login = server.post("/api/tp/v1/student/login", {
                    "email": "roster.stu@163.com", "password": "stud1234",
                })
                self.assertEqual(code, 200, s_ok_login)
                s_old_tok = s_ok_login["token"]

                code, s_rst_no_sc = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "student_reset", "identity": "202401001",
                })
                self.assertEqual(code, 400, s_rst_no_sc)
                code, s_rst_no_ok = server.post("/api/tp/v1/auth/reset-password", {
                    "role": "student", "identity": "202401001",
                    "emailCode": "000000", "newPassword": "studnew999",
                })
                self.assertEqual(code, 400, s_rst_no_ok)

                code, s_rst_sc = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "student_reset", "email": "roster.stu@163.com",
                })
                self.assertEqual(code, 200, s_rst_sc)
                otp_s_rst = read_codes()[-1]["code"]
                code, s_rst_ok = server.post("/api/tp/v1/auth/reset-password", {
                    "role": "student", "email": "roster.stu@163.com",
                    "emailCode": otp_s_rst, "newPassword": "studnew999",
                })
                self.assertEqual(code, 200, s_rst_ok)
                code, s_old_me = server.get("/api/tp/v1/me", token=s_old_tok)
                self.assertEqual(code, 401, s_old_me)
                code, s_new_login = server.post("/api/tp/v1/student/login", {
                    "email": "roster.stu@163.com", "password": "studnew999",
                })
                self.assertEqual(code, 200, s_new_login)

                # 教师提交扩容申请，管理员按自定义 approvedTokens 审批入账（600万 -> 900万）
                code, app_res = server.post("/api/tp/v1/teacher/pool/applications", {
                    "requestedTokens": 5000000, "reason": "扩展大模型实验课", "requestId": "app-custom-1",
                }, token=t1_tok)
                self.assertEqual(code, 201, app_res)
                app_id = app_res["application"]["id"]
                code, appr = server.post(f"/api/tp/v1/admin/applications/{app_id}/approve", {
                    "approvedTokens": 3000000, "reviewNote": "按实际人数核准 300 万",
                }, token=admin_tok)
                self.assertEqual(code, 200, appr)
                self.assertEqual(appr["application"]["approvedTokens"], 3000000)
                boot1 = _assert_pool_invariants(self, server, t1_tok)
                self.assertEqual(boot1["poolStats"]["grantedTotal"], 9000000)

                # 总池流水查询与 CSV 导出校验：放开 admin_grant（「平台发放」），继续屏蔽 admin_deduct / guardrail_pause / 0 变动
                with server.connect("main") as conn:
                    tp_service._append_pool_ledger(
                        conn, t1_id, "admin_deduct", "历史额度调减", -100000, "浣溪后台", note="legacy",
                    )
                    tp_service._append_pool_ledger(
                        conn, t1_id, "admin_grant", "对冲历史调减", 100000, "浣溪后台", note="legacy-offset",
                    )
                    tp_service._append_pool_ledger(
                        conn, t1_id, "guardrail_pause", "风控暂停", 0, "陈教授", note="zero-delta",
                    )
                    tp_service._append_pool_ledger(
                        conn, t1_id, "class_settle_reclaim", "零回收结课", 0, "陈教授", note="zero-reclaim",
                    )
                    conn.commit()
                boot_clean = _assert_pool_invariants(self, server, t1_tok)
                ledger_types = {item["type"] for item in boot_clean["ledgerLogs"]}
                self.assertTrue({"admin_grant", "wallet_approved", "batch_alloc"}.issubset(ledger_types))
                self.assertNotIn("trial_grant", ledger_types)
                self.assertNotIn("admin_deduct", ledger_types)
                self.assertNotIn("guardrail_pause", ledger_types)
                self.assertTrue(all(item["deltaTokens"] != 0 for item in boot_clean["ledgerLogs"]))

                code, csv_clean = server.get("/api/tp/v1/teacher/pool/ledger.csv", token=t1_tok)
                self.assertEqual(code, 200)
                csv_clean_text = csv_clean.decode("utf-8")
                self.assertIn("时间,收支方向,流水类型,所属班级/总池,涉及对象,总池变动(Token),操作人,备注", csv_clean_text)
                self.assertIn("总池收入", csv_clean_text)
                self.assertIn("总池支出", csv_clean_text)
                self.assertIn("平台发放", csv_clean_text)
                self.assertIn("扩容入账", csv_clean_text)
                self.assertIn("班级拨款", csv_clean_text)
                self.assertNotIn("初始赠送", csv_clean_text)
                for forbidden in ("admin_deduct", "guardrail_pause", "历史额度调减", "风控暂停", "零回收结课"):
                    self.assertNotIn(forbidden, csv_clean_text)

                # 管理员停用教师 -> 旧会话 403 & 登录 403 & 停用期间禁止发放(409)；恢复 -> 正常登录
                code, dis = server.post(f"/api/tp/v1/admin/teachers/{t1_id}/toggle-status", {}, token=admin_tok)
                self.assertEqual(code, 200, dis)
                self.assertEqual(dis["status"], "disabled")
                code, g_dis = server.post(f"/api/tp/v1/admin/teachers/{t1_id}/grant-quota", {
                    "deltaTokens": 100000,
                }, token=admin_tok)
                self.assertEqual(code, 409, g_dis)
                code, me_dis = server.get("/api/tp/v1/teacher/bootstrap", token=t1_tok)
                self.assertIn(code, (401, 403), me_dis)
                code, login_dis = server.post("/api/tp/v1/teacher/login", {
                    "email": "prof@mail.bjtu.edu.cn", "password": "pass1234",
                })
                self.assertEqual(code, 403, login_dis)

                code, ena = server.post(f"/api/tp/v1/admin/teachers/{t1_id}/toggle-status", {}, token=admin_tok)
                self.assertEqual(code, 200, ena)
                self.assertEqual(ena["status"], "active")
                code, login_ok = server.post("/api/tp/v1/teacher/login", {
                    "email": "prof@mail.bjtu.edu.cn", "password": "pass1234",
                })
                self.assertEqual(code, 200, login_ok)
                old_tok = login_ok["token"]

                # 忘记密码 OTP 重置 -> 旧会话失效，新密码登录成功
                code, rst_sc = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_reset", "email": "prof@mail.bjtu.edu.cn",
                })
                self.assertEqual(code, 200, rst_sc)
                otp_rst = read_codes()[-1]["code"]
                code, rst_ok = server.post("/api/tp/v1/auth/reset-password", {
                    "role": "teacher", "identity": "prof@mail.bjtu.edu.cn",
                    "emailCode": otp_rst, "newPassword": "newpass999",
                })
                self.assertEqual(code, 200, rst_ok)
                code, old_sess = server.get("/api/tp/v1/me", token=old_tok)
                self.assertEqual(code, 401, old_sess)
                code, new_login = server.post("/api/tp/v1/teacher/login", {
                    "email": "prof@mail.bjtu.edu.cn", "password": "newpass999",
                })
                self.assertEqual(code, 200, new_login)

                # 管理员 bootstrap & PUT/DELETE 校验
                code, aboot = server.get("/api/tp/v1/admin/bootstrap", token=admin_tok)
                self.assertEqual(code, 200, aboot)
                self.assertEqual(aboot["overview"]["totalTeachers"], 2)
                self.assertTrue(aboot["smtpStatus"]["configured"])
                self.assertNotIn("SMTP_PASSWORD", json.dumps(aboot))

                code, put_dom = server.put(f"/api/tp/v1/admin/edu-domains/{dom_id}", {
                    "schoolName": "北京交通大学（新版）", "defaultTrialQuota": 5500000, "status": "active",
                }, token=admin_tok)
                self.assertEqual(code, 200, put_dom)
                code, del_wl = server.delete(f"/api/tp/v1/admin/whitelist/{wl_id}", token=admin_tok)
                self.assertEqual(code, 200, del_wl)

    def test_unified_single_bucket_adjust_optional_reward_and_csv(self):
        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            code, reg_t = server.post("/api/tp/v1/teacher/register", {
                "name": "刘老师", "title": "副教授", "school": "华中科技大学",
                "email": "liu.single@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, reg_t)
            t_tok = reg_t["token"]
            server.post(f"/api/tp/v1/admin/teachers/{reg_t['teacher']['id']}/grant-quota", {
                "deltaTokens": 5000000,
            }, token=server.admin_token())

            code, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "编译技术", "className": "编译01班",
                "suggestedPerStudent": 500000, "dailyLimitPerStudent": 300000,
            }, token=t_tok)
            self.assertEqual(code, 201, cls_res)
            cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]

            code, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "wy@hust.edu.cn,王一", "mode": "allocate", "perStudentQuota": 500000,
            }, token=t_tok)
            self.assertEqual(code, 200, imp)
            mid = imp["members"][0]["id"]

            code, s_reg = server.post("/api/tp/v1/student/register", {
                "name": "王一", "school": "华中科技大学",
                "email": "wy@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, s_reg)
            code, cl = server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s_reg["token"])
            self.assertEqual(code, 200, cl)
            _assert_pool_invariants(self, server, t_tok)

            # 1) /quota/lab-reward 支持不传 reason（可选备注）且过长(>300字)返回 400
            code, rw_long = server.post(f"/api/tp/v1/teacher/classes/{cid}/quota/lab-reward", {
                "memberIds": [mid], "rewardTokens": 100000, "reason": "长" * 301,
            }, token=t_tok)
            self.assertEqual(code, 400, rw_long)

            code, rw_opt = server.post(f"/api/tp/v1/teacher/classes/{cid}/quota/lab-reward", {
                "memberIds": [mid], "rewardTokens": 200000,
            }, token=t_tok)
            self.assertEqual(code, 200, rw_opt)
            _assert_pool_invariants(self, server, t_tok)

            code, md_rw = server.get(f"/api/tp/v1/teacher/classes/{cid}/members/{mid}", token=t_tok)
            self.assertEqual(code, 200, md_rw)
            self.assertEqual(md_rw["member"]["baseQuota"], 500000)
            self.assertEqual(md_rw["member"]["rewardQuotaTotal"], 200000)
            self.assertEqual(md_rw["member"]["totalQuota"], 700000)
            rw_logs = [x for x in md_rw["quotaLogs"] if x["entryType"] == "lab_reward"]
            self.assertEqual(len(rw_logs), 1)
            self.assertEqual(rw_logs[0]["typeLabel"], "批量追加配额")
            self.assertEqual(rw_logs[0]["reason"], "教师批量追加配额")

            # 模拟已消耗 150,000
            ref = tp_service.course_owner_ref_of(cid, "wy@hust.edu.cn")
            with server.connect("relay") as rconn:
                tid_relay = int(rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'", (ref,)
                ).fetchone()[0])
            with server.new_api.lock:
                server.new_api.tokens[tid_relay]["used_quota"] = 150000
                server.new_api.tokens[tid_relay]["remain_quota"] = 550000

            # 2) newTotalQuota 低于已消耗 -> 400；超出总池 -> 409
            code, adj_low = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{mid}/adjust", {
                "newTotalQuota": 100000,
            }, token=t_tok)
            self.assertEqual(code, 400, adj_low)

            code, adj_over = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{mid}/adjust", {
                "newTotalQuota": 50000000,
            }, token=t_tok)
            self.assertEqual(code, 409, adj_over)

            # 3) newTotalQuota 调减并合并双桶（700,000 -> 400,000）
            code, adj_down = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{mid}/adjust", {
                "newTotalQuota": 400000,
            }, token=t_tok)
            self.assertEqual(code, 200, adj_down)
            self.assertEqual(adj_down["member"]["baseQuota"], 400000)
            self.assertEqual(adj_down["member"]["rewardQuotaTotal"], 0)
            self.assertEqual(adj_down["member"]["totalQuota"], 400000)
            boot_down = _assert_pool_invariants(self, server, t_tok)
            self.assertEqual(boot_down["poolStats"]["activeAllocated"], 400000)

            # 4) newTotalQuota 调增（400,000 -> 650,000）
            code, adj_up = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{mid}/adjust", {
                "newTotalQuota": 650000,
            }, token=t_tok)
            self.assertEqual(code, 200, adj_up)
            self.assertEqual(adj_up["member"]["baseQuota"], 650000)
            self.assertEqual(adj_up["member"]["rewardQuotaTotal"], 0)
            self.assertEqual(adj_up["member"]["totalQuota"], 650000)
            boot_up = _assert_pool_invariants(self, server, t_tok)
            self.assertEqual(boot_up["poolStats"]["activeAllocated"], 650000)

            # 5) CSV 导出为干净单桶表头（无基础配额/实验奖励拆列）
            code, csv_bytes = server.get(f"/api/tp/v1/teacher/classes/{cid}/export.csv", token=t_tok)
            self.assertEqual(code, 200)
            csv_text = csv_bytes.decode("utf-8-sig")
            first_line = csv_text.splitlines()[0]
            self.assertEqual(
                first_line,
                "班级,姓名,邮箱,状态,总配额,累计已消耗,今日消耗,剩余可用额度,调用次数,结课回收余量",
            )
            self.assertNotIn("基础配额", csv_text)
            self.assertNotIn("实验奖励", csv_text)
            self.assertIn("编译01班,王一,wy@hust.edu.cn,已认领活跃,650000,150000,0,500000,0,0", csv_text)

            code, csv_led = server.get("/api/tp/v1/teacher/pool/ledger.csv", token=t_tok)
            self.assertEqual(code, 200)
            csv_led_text = csv_led.decode("utf-8")
            self.assertIn("时间,收支方向,流水类型,所属班级/总池,涉及对象,总池变动(Token),操作人,备注", csv_led_text)
            for label in ("总池收入", "总池支出", "平台发放", "班级拨款", "批量追加", "撤回/调减退回", "单人增拨"):
                self.assertIn(label, csv_led_text)

    def test_pure_email_import_claim_flow_and_legacy_db_backfill(self):
        with tempfile.TemporaryDirectory() as tmp:
            sink_path = os.path.join(tmp, "smtp_sink.jsonl")
            with DemoServer(env_overrides={
                "TP_ENFORCE_ADMISSION": "1",
                "TP_REQUIRE_EMAIL_OTP": "1",
                "TP_SMTP_SINK_FILE": sink_path,
                "NEW_API_HARD_QUOTA": "1",
            }) as server:
                def read_codes():
                    with open(sink_path, "r", encoding="utf-8") as fh:
                        return [json.loads(line) for line in fh if line.strip()]

                admin_tok = server.admin_token()
                code, _ = server.post("/api/tp/v1/admin/whitelist", {
                    "email": "teacher.pure@bjtu.edu.cn",
                    "presetName": "纯邮箱测试教师", "presetSchool": "北京交通大学",
                }, token=admin_tok)
                self.assertEqual(code, 201)
                server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_register", "email": "teacher.pure@bjtu.edu.cn",
                })
                otp_t = read_codes()[-1]["code"]
                code, reg_t = server.post("/api/tp/v1/teacher/register", {
                    "name": "纯邮箱教师", "title": "教授", "school": "北京交通大学",
                    "email": "teacher.pure@bjtu.edu.cn", "password": "pass1234", "emailCode": otp_t,
                })
                self.assertEqual(code, 201, reg_t)
                t_tok = reg_t["token"]
                server.post(f"/api/tp/v1/admin/teachers/{reg_t['teacher']['id']}/grant-quota", {
                    "deltaTokens": 5000000,
                }, token=admin_tok)

                code, cls_res = server.post("/api/tp/v1/teacher/classes", {
                    "courseName": "人工智能导论", "className": "AI-1班",
                    "suggestedPerStudent": 400000, "dailyLimitPerStudent": 100000,
                }, token=t_tok)
                self.assertEqual(code, 201, cls_res)
                cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]

                # 教师仅粘贴纯邮箱列表（无姓名）+ 姓名,邮箱混合
                code, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                    "rawText": "pure1@163.com\n林思语 pure2@bjtu.edu.cn",
                    "mode": "allocate", "perStudentQuota": 400000,
                }, token=t_tok)
                self.assertEqual(code, 200, imp)
                self.assertEqual(imp["members"][0]["email"], "pure1@163.com")
                self.assertEqual(imp["members"][0]["name"], "")
                self.assertEqual(imp["members"][1]["email"], "pure2@bjtu.edu.cn")
                self.assertEqual(imp["members"][1]["name"], "林思语")

                # 非邮箱行被拒绝 400
                code, bad_imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                    "rawText": "202401001,王梓轩", "mode": "allocate", "perStudentQuota": 400000,
                }, token=t_tok)
                self.assertEqual(code, 400, bad_imp)

                # 未在名单中的学生邮箱发送验证码被 403 拦截
                code, deny_sc = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "student_register", "email": "outsider@163.com", "name": "外部人员",
                })
                self.assertEqual(code, 403, deny_sc)

                # 纯邮箱导入的学生无需预设姓名即可发送 OTP 并注册，注册后自动回填班级名单姓名
                code, sc1 = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "student_register", "email": "pure1@163.com", "name": "王梓轩",
                })
                self.assertEqual(code, 200, sc1)
                otp_s1 = read_codes()[-1]["code"]
                code, reg_s1 = server.post("/api/tp/v1/student/register", {
                    "name": "王梓轩", "school": "北京交通大学",
                    "email": "pure1@163.com", "password": "stud1234", "emailCode": otp_s1,
                })
                self.assertEqual(code, 201, reg_s1)
                s1_tok = reg_s1["token"]

                # 第二个学生 pure2 注册，验证多学生无 studentNo 时不碰撞 UNIQUE 约束
                code, sc2 = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "student_register", "email": "pure2@bjtu.edu.cn", "name": "林思语",
                })
                self.assertEqual(code, 200, sc2)
                otp_s2 = read_codes()[-1]["code"]
                code, reg_s2 = server.post("/api/tp/v1/student/register", {
                    "name": "林思语", "school": "北京交通大学",
                    "email": "pure2@bjtu.edu.cn", "password": "stud1234", "emailCode": otp_s2,
                })
                self.assertEqual(code, 201, reg_s2)

                # 教师端名单已自动回填 pure1 的真实姓名 "王梓轩"
                code, cls_detail = server.get(f"/api/tp/v1/teacher/classes/{cid}", token=t_tok)
                self.assertEqual(code, 200, cls_detail)
                by_email = {m["email"]: m for m in cls_detail["roster"]}
                self.assertEqual(by_email["pure1@163.com"]["name"], "王梓轩")

                # student_bootstrap 发现待认领课程，但绝不泄露 6 位认领码
                code, s1_boot = server.get("/api/tp/v1/student/bootstrap", token=s1_tok)
                self.assertEqual(code, 200, s1_boot)
                self.assertEqual(len(s1_boot["pendingCourses"]), 1)
                self.assertEqual(s1_boot["pendingCourses"][0]["claimCode"], "")

                # 错误认领码 -> 404；正确认领码 -> 200 签发 Key
                code, bad_cl = server.post("/api/tp/v1/student/claim", {"claimCode": "WRONG6"}, token=s1_tok)
                self.assertEqual(code, 404, bad_cl)
                code, ok_cl = server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s1_tok)
                self.assertEqual(code, 200, ok_cl)
                self.assertTrue((ok_cl["initialPlainKey"] or "").startswith("sk-"))

        # 独立验证旧库迁移与回填（tp_class_members 原无 student_email 列，保留既有 course_owner_ref）
        with tempfile.TemporaryDirectory() as tmp:
            legacy_db = os.path.join(tmp, "legacy.sqlite")
            conn = sqlite3.connect(legacy_db)
            conn.row_factory = sqlite3.Row
            try:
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
                    "INSERT INTO tp_students VALUES ('stu_1', '2024001', '2024001', '旧生A', 'HUST', 'oldA@hust.edu.cn', 'olda@hust.edu.cn', 's', 'h', ?, ?)",
                    (now, now),
                )
                conn.execute(
                    "INSERT INTO tp_students VALUES ('stu_2', '2024002', '2024002', '旧生B', 'HUST', 'oldB@hust.edu.cn', 'oldb@hust.edu.cn', 's', 'h', ?, ?)",
                    (now, now),
                )
                # 行 1：通过 student_user_id 关联；行 2：未认领但通过 student_no_norm 关联；行 3：student_no 本身是邮箱
                conn.execute(
                    "INSERT INTO tp_class_members (id, class_id, student_no, student_no_norm, student_name, student_user_id, course_owner_ref, status, created_at, updated_at) "
                    "VALUES ('m1', 'c1', '2024001', '2024001', '旧生A', 'stu_1', 'tpk_keep_38', 'active', ?, ?)",
                    (now, now),
                )
                conn.execute(
                    "INSERT INTO tp_class_members (id, class_id, student_no, student_no_norm, student_name, student_user_id, course_owner_ref, status, created_at, updated_at) "
                    "VALUES ('m2', 'c1', '2024002', '2024002', '旧生B', NULL, 'tpk_keep_39', 'pending_claim', ?, ?)",
                    (now, now),
                )
                conn.execute(
                    "INSERT INTO tp_class_members (id, class_id, student_no, student_no_norm, student_name, student_user_id, course_owner_ref, status, created_at, updated_at) "
                    "VALUES ('m3', 'c1', 'Direct@Example.COM', 'direct@example.com', '直填邮箱', NULL, 'tpk_keep_40', 'pending_claim', ?, ?)",
                    (now, now),
                )
                conn.commit()
                # 连续调用两次 ensure_tables 验证幂等性
                tp_service.ensure_tables(conn)
                tp_service.ensure_tables(conn)
                conn.commit()

                m1 = conn.execute("SELECT student_email, student_email_norm, course_owner_ref FROM tp_class_members WHERE id = 'm1'").fetchone()
                m2 = conn.execute("SELECT student_email, student_email_norm, course_owner_ref FROM tp_class_members WHERE id = 'm2'").fetchone()
                m3 = conn.execute("SELECT student_email, student_email_norm, course_owner_ref FROM tp_class_members WHERE id = 'm3'").fetchone()
                self.assertEqual((m1["student_email"], m1["student_email_norm"], m1["course_owner_ref"]), ("oldA@hust.edu.cn", "olda@hust.edu.cn", "tpk_keep_38"))
                self.assertEqual((m2["student_email"], m2["student_email_norm"], m2["course_owner_ref"]), ("oldB@hust.edu.cn", "oldb@hust.edu.cn", "tpk_keep_39"))
                self.assertEqual((m3["student_email"], m3["student_email_norm"], m3["course_owner_ref"]), ("Direct@Example.COM", "direct@example.com", "tpk_keep_40"))
            finally:
                conn.close()

    def test_internal_relay_401_classify_and_protocol_envelopes(self):
        def _classify(server, headers):
            req = urllib.request.Request(
                server.base + "/internal/relay-401-classify",
                headers=headers,
                method="GET",
            )
            try:
                with urllib.request.urlopen(req, timeout=10) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as exc:
                return exc.code, json.loads(exc.read().decode("utf-8"))

        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            _, reg_t = server.post("/api/tp/v1/teacher/register", {
                "name": "高老师", "title": "副教授", "school": "华中科技大学",
                "email": "gao.401@hust.edu.cn", "password": "pass1234",
            })
            t_tok = reg_t["token"]
            server.post(f"/api/tp/v1/admin/teachers/{reg_t['teacher']['id']}/grant-quota", {
                "deltaTokens": 5000000,
            }, token=server.admin_token())
            _, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "机器学习", "className": "ML-01", "suggestedPerStudent": 500000,
            }, token=t_tok)
            cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]

            # 导入两位学生：s_zero 为 0 额度，s_ok 为 500,000 额度
            _, imp_z = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "zero.401@hust.edu.cn,零额度", "mode": "zero",
            }, token=t_tok)
            _, imp_ok = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "ok.401@hust.edu.cn,正常生", "mode": "allocate", "perStudentQuota": 500000,
            }, token=t_tok)
            m_ok_id = imp_ok["members"][0]["id"]

            _, s_z = server.post("/api/tp/v1/student/register", {
                "name": "零额度", "school": "华中科技大学",
                "email": "zero.401@hust.edu.cn", "password": "pass1234",
            })
            _, s_ok = server.post("/api/tp/v1/student/register", {
                "name": "正常生", "school": "华中科技大学",
                "email": "ok.401@hust.edu.cn", "password": "pass1234",
            })
            _, cl_z = server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s_z["token"])
            _, cl_ok = server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s_ok["token"])
            key_zero = cl_z["initialPlainKey"]
            key_ok = cl_ok["initialPlainKey"]

            # 1) 缺 Key -> 401 missing_api_key（Anthropic & OpenAI 双信封）
            code, body = _classify(server, {"X-Original-URI": "/v1/messages?beta=true"})
            self.assertEqual(code, 401)
            self.assertEqual(body["type"], "error")
            self.assertEqual(body["error"]["code"], "missing_api_key")

            code, body = _classify(server, {"X-Original-URI": "/v1/chat/completions"})
            self.assertEqual(code, 401)
            self.assertNotIn("type", body)
            self.assertEqual(body["error"]["code"], "missing_api_key")
            self.assertEqual(body["error"]["param"], "")

            # 2) 无效 Key -> 401 invalid_api_key
            code, body = _classify(server, {
                "Authorization": "Bearer sk-not-exist-key",
                "X-Original-URI": "/v1/chat/completions",
            })
            self.assertEqual(code, 401)
            self.assertEqual(body["error"]["code"], "invalid_api_key")

            # 3) 0 额度（X-Api-Key + /v1/messages）-> 402 insufficient_quota
            code, body = _classify(server, {
                "X-Api-Key": key_zero,
                "X-Original-URI": "/v1/messages",
            })
            self.assertEqual(code, 402, body)
            self.assertEqual(body["type"], "error")
            self.assertEqual(body["error"]["type"], "insufficient_quota")
            self.assertEqual(body["error"]["code"], "insufficient_quota")

            # 4) 额度耗尽（New-API status=4 / remain_quota=0）-> 402 insufficient_quota（含 OpenAI 与不带 sk- 前缀兼容）
            ref_ok = tp_service.course_owner_ref_of(cid, "ok.401@hust.edu.cn")
            with server.connect("relay") as rconn:
                pid_ok = int(rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'",
                    (ref_ok,),
                ).fetchone()[0])
            with server.new_api.lock:
                server.new_api.tokens[pid_ok]["remain_quota"] = 0
                server.new_api.tokens[pid_ok]["status"] = 4

            code, body = _classify(server, {
                "Authorization": "Bearer " + key_ok,
                "X-Original-URI": "/v1/chat/completions",
            })
            self.assertEqual(code, 402, body)
            self.assertEqual(body["error"]["code"], "insufficient_quota")
            self.assertEqual(body["error"]["param"], "")

            # 不带 sk- 前缀也应兼容命中哈希
            code, body_no_prefix = _classify(server, {
                "X-Api-Key": key_ok.removeprefix("sk-"),
                "X-Original-URI": "/v1/messages",
            })
            self.assertEqual(code, 402, body_no_prefix)
            self.assertEqual(body_no_prefix["error"]["code"], "insufficient_quota")

            # 5) 教师手动暂停 -> 403 key_paused
            code, p_res = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{m_ok_id}/toggle-pause", {}, token=t_tok)
            self.assertEqual(code, 200, p_res)
            code, body = _classify(server, {
                "Authorization": "Bearer " + key_ok,
                "X-Original-URI": "/v1/messages",
            })
            self.assertEqual(code, 403, body)
            self.assertEqual(body["error"]["type"], "permission_error")
            self.assertEqual(body["error"]["code"], "key_paused")

            # 恢复后轮换密钥 -> 旧 Key 返回 401 key_revoked
            code, r_res = server.post(f"/api/tp/v1/teacher/classes/{cid}/members/{m_ok_id}/toggle-pause", {}, token=t_tok)
            self.assertEqual(code, 200, r_res)
            code, rot = server.post(f"/api/tp/v1/student/courses/{cid}/key/rotate", {}, token=s_ok["token"])
            self.assertEqual(code, 200, rot)
            new_key_ok = rot["key"]
            self.assertNotEqual(new_key_ok, key_ok)

            code, body = _classify(server, {
                "Authorization": "Bearer " + key_ok,
                "X-Original-URI": "/v1/chat/completions",
            })
            self.assertEqual(code, 401, body)
            self.assertEqual(body["error"]["code"], "key_revoked")

            # 6) 课程结课归档 -> 新 Key 返回 403 course_archived
            code, arch = server.post(f"/api/tp/v1/teacher/classes/{cid}/archive-settle", {}, token=t_tok)
            self.assertEqual(code, 200, arch)
            code, body = _classify(server, {
                "X-Api-Key": new_key_ok,
                "X-Original-URI": "/v1/messages",
            })
            self.assertEqual(code, 403, body)
            self.assertEqual(body["error"]["code"], "course_archived")

            # 7) 非回环来源调用 /internal/relay-401-classify -> 404
            fake_handler = mock.MagicMock()
            fake_handler.client_address = ("10.0.0.99", 51234)
            fake_handler.path = "/internal/relay-401-classify"
            fake_handler.headers = {}
            app_server.Handler.do_GET(fake_handler)
            fake_handler._send.assert_called_once_with(404, {"error": "not found"})

    def test_seven_models_create_guardrails_and_relay_sync(self):
        expected_seven = [
            "deepseek-flash",
            "deepseek-v4-pro",
            "deepseek-v4.1-flash-1214",
            "deepseek-v4.1-flash-1017",
            "glm-5.4",
            "glm-5.3",
            "glm-5.3-flash",
        ]
        with DemoServer(env_overrides={"NEW_API_HARD_QUOTA": "1"}) as server:
            code, cfg = server.get("/api/tp/v1/config")
            self.assertEqual(code, 200, cfg)
            self.assertEqual(cfg["allowedModels"], expected_seven)

            _, reg_t = server.post("/api/tp/v1/teacher/register", {
                "name": "林老师", "title": "教授", "school": "华中科技大学",
                "email": "lin.models@hust.edu.cn", "password": "pass1234",
            })
            t_tok = reg_t["token"]
            server.post(f"/api/tp/v1/admin/teachers/{reg_t['teacher']['id']}/grant-quota", {
                "deltaTokens": 5000000,
            }, token=server.admin_token())
            chosen_create = ["deepseek-v4.1-flash-1214", "glm-5.4", "glm-5.3-flash"]
            code, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "多模型工程实训", "className": "LLM-01",
                "suggestedPerStudent": 500000, "allowedModels": chosen_create,
            }, token=t_tok)
            self.assertEqual(code, 201, cls_res)
            self.assertEqual(cls_res["cls"]["allowedModels"], chosen_create)
            cid, ccode = cls_res["cls"]["id"], cls_res["cls"]["claimCode"]

            _, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "stu.m7@hust.edu.cn,马七", "mode": "allocate", "perStudentQuota": 500000,
            }, token=t_tok)
            self.assertEqual(imp["importedCount"], 1)
            _, s_reg = server.post("/api/tp/v1/student/register", {
                "name": "马七", "school": "华中科技大学",
                "email": "stu.m7@hust.edu.cn", "password": "pass1234",
            })
            code, cl = server.post("/api/tp/v1/student/claim", {"claimCode": ccode}, token=s_reg["token"])
            self.assertEqual(code, 200, cl)

            ref = tp_service.course_owner_ref_of(cid, "stu.m7@hust.edu.cn")
            with server.connect("relay") as rconn:
                pid = int(rconn.execute(
                    "SELECT provider_token_id FROM relay_keys WHERE owner_ref = ? AND state = 'active'", (ref,)
                ).fetchone()[0])
            with server.new_api.lock:
                self.assertEqual(server.new_api.tokens[pid]["model_limits"], ",".join(chosen_create))

            # 更新班级配置为另外一组新增模型 -> 同步到 Relay 令牌 model_limits
            chosen_update = ["deepseek-v4.1-flash-1017", "glm-5.3", "glm-5.4"]
            code, g_res = server.put(f"/api/tp/v1/teacher/classes/{cid}/guardrails", {
                "lowBalanceWarnPct": 20, "allowedModels": chosen_update,
            }, token=t_tok)
            self.assertEqual(code, 200, g_res)
            self.assertEqual(g_res["cls"]["allowedModels"], chosen_update)
            with server.new_api.lock:
                self.assertEqual(server.new_api.tokens[pid]["model_limits"], ",".join(chosen_update))

    def test_resend_otp_email_delivery_status_and_rollback(self):
        import http.server
        import re
        import threading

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
                    "ctype": self.headers.get("Content-Type"),
                    "body": json.loads(raw.decode("utf-8")),
                })
                code_out = state["status"]
                resp_bytes = json.dumps({"id": "em_mock_1"} if code_out < 300 else {"message": "rejected"}).encode("utf-8")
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
            secret_key = "re_test_secret_123"
            with mock.patch.dict(os.environ, {
                "RESEND_API_KEY": secret_key,
                "RESEND_FROM": "",
                "SMTP_FROM": "",
                "DEMO_ALLOW_RESET": "0",
            }, clear=False):
                st_incomplete = tp_service._smtp_status()
                self.assertFalse(st_incomplete["configured"])
                self.assertEqual(st_incomplete["provider"], "")
                err_incomplete = tp_service._send_tp_otp_email("u@hust.edu.cn", "teacher_register", "123456")
                self.assertEqual(err_incomplete[0], 503)

            with DemoServer(env_overrides={
                "DEMO_ALLOW_RESET": "0",
                "TP_ENFORCE_ADMISSION": "1",
                "TP_REQUIRE_EMAIL_OTP": "1",
                "RESEND_API_KEY": secret_key,
                "RESEND_FROM": "浣溪 AI Lab <otp@mail.aihuanxi.ai>",
                "RESEND_API_BASE": resend_base,
            }) as server:
                admin_tok = server.admin_token()
                code, aboot = server.get("/api/tp/v1/admin/bootstrap", token=admin_tok)
                self.assertEqual(code, 200, aboot)
                smtp_st = aboot["smtpStatus"]
                self.assertTrue(smtp_st["configured"])
                self.assertEqual(smtp_st["provider"], "resend")
                self.assertEqual(smtp_st["hostMasked"], "api.resend.com")
                self.assertEqual(smtp_st["port"], 443)
                self.assertEqual(smtp_st["tlsMode"], "https")
                self.assertEqual(smtp_st["fromMasked"], "浣溪 AI Lab <ot***@mail.aihuanxi.ai>")
                self.assertNotIn(secret_key, json.dumps(aboot))

                code, wl = server.post("/api/tp/v1/admin/whitelist", {
                    "email": "resend.prof@hust.edu.cn",
                    "presetName": "严教授",
                    "presetSchool": "华中科技大学",
                }, token=admin_tok)
                self.assertEqual(code, 201, wl)

                code, sc = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_register", "email": "resend.prof@hust.edu.cn",
                })
                self.assertEqual(code, 200, sc)
                req_reg = state["requests"][-1]
                self.assertEqual(req_reg["path"], "/emails")
                self.assertEqual(req_reg["auth"], "Bearer " + secret_key)
                self.assertEqual(req_reg["ua"], "Huanxi-Campus-OTP/1.0")
                self.assertEqual(req_reg["body"]["from"], "浣溪 AI Lab <otp@mail.aihuanxi.ai>")
                self.assertEqual(req_reg["body"]["to"], ["resend.prof@hust.edu.cn"])
                self.assertTrue(req_reg["body"]["subject"])
                self.assertTrue(req_reg["body"]["text"])
                self.assertIn("<div", req_reg["body"]["html"])
                otp_match = re.search(r"\b(\d{6})\b", req_reg["body"]["text"])
                self.assertIsNotNone(otp_match)
                otp_code = otp_match.group(1)

                code, reg = server.post("/api/tp/v1/teacher/register", {
                    "name": "严教授", "title": "教授", "school": "华中科技大学",
                    "email": "resend.prof@hust.edu.cn", "password": "pass1234",
                    "emailCode": otp_code,
                })
                self.assertEqual(code, 201, reg)

                # 后台自检接口走 Resend
                code, smtp_test = server.post("/api/tp/v1/admin/smtp/test", {
                    "toEmail": "ops@hust.edu.cn",
                }, token=admin_tok)
                self.assertEqual(code, 200, smtp_test)
                self.assertEqual(smtp_test["provider"], "resend")
                req_test = state["requests"][-1]
                self.assertEqual(req_test["path"], "/emails")
                self.assertEqual(req_test["body"]["to"], ["ops@hust.edu.cn"])
                self.assertTrue(req_test["body"]["html"])

                # Resend 返回 422 时返回 502（不泄露密钥），回滚 OTP 后恢复 200 可立即重试
                state["status"] = 422
                code, fail_sc = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_reset", "email": "resend.prof@hust.edu.cn",
                })
                self.assertEqual(code, 502, fail_sc)
                self.assertNotIn(secret_key, json.dumps(fail_sc))
                with server.connect("main") as conn:
                    cnt = conn.execute(
                        "SELECT COUNT(*) FROM tp_email_otps WHERE email_norm = 'resend.prof@hust.edu.cn' "
                        "AND purpose = 'teacher_reset'"
                    ).fetchone()[0]
                self.assertEqual(cnt, 0)

                state["status"] = 200
                code, retry_sc = server.post("/api/tp/v1/auth/send-code", {
                    "purpose": "teacher_reset", "email": "resend.prof@hust.edu.cn",
                })
                self.assertEqual(code, 200, retry_sc)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_forged_xff_cannot_bypass_otp_ip_rate_limit(self):
        import auth_otp_service
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("OTP_MAX_PER_IP_WINDOW", None)
            self.assertEqual(tp_service._otp_max_per_ip_window(), 120)
            self.assertEqual(auth_otp_service._otp_max_per_ip_window(), 120)

        with tempfile.TemporaryDirectory() as sink_dir:
            sink_file = os.path.join(sink_dir, "otp.jsonl")
            with DemoServer(env_overrides={
                "TP_ENFORCE_ADMISSION": "1",
                "TP_REQUIRE_EMAIL_OTP": "1",
                "TP_SMTP_SINK_FILE": sink_file,
                "OTP_MAX_PER_IP_WINDOW": "15",
            }) as server:
                admin_tok = server.admin_token()
                wl_lines = "\n".join(f"ip{i}@hust.edu.cn,测试{i}" for i in range(1, 17))
                code, wl = server.post("/api/tp/v1/admin/whitelist", {"rawText": wl_lines}, token=admin_tok)
                self.assertEqual(code, 201, wl)

                for i in range(1, 16):
                    req = urllib.request.Request(
                        server.base + "/api/tp/v1/auth/send-code",
                        data=json.dumps({"purpose": "teacher_register", "email": f"ip{i}@hust.edu.cn"}).encode("utf-8"),
                        headers={
                            "Content-Type": "application/json",
                            "X-Forwarded-For": f"198.51.100.{i}",
                        },
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=10) as resp:
                        self.assertEqual(resp.status, 200)

                # 第 16 次伪造全新 X-Forwarded-For 仍受真实 client_ip (127.0.0.1) 限流 -> 429
                req16 = urllib.request.Request(
                    server.base + "/api/tp/v1/auth/send-code",
                    data=json.dumps({"purpose": "teacher_register", "email": "ip16@hust.edu.cn"}).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "X-Forwarded-For": "203.0.113.99",
                    },
                    method="POST",
                )
                try:
                    with urllib.request.urlopen(req16, timeout=10) as resp:
                        self.fail(f"expected 429, got {resp.status}")
                except urllib.error.HTTPError as exc:
                    self.assertEqual(exc.code, 429)

    def test_lockless_scrypt_login_lockout_and_disabled(self):
        import threading
        import relay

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

        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {
            "TP_ENFORCE_ADMISSION": "0",
            "TP_REQUIRE_EMAIL_OTP": "0",
        }, clear=False):
            main_db = os.path.join(tmp, "main.sqlite")
            migrations.migrate(main_db)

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

            lock = _TrackingLock()
            hash_calls = []

            def tracked_hash(pw, salt):
                hash_calls.append(lock.held)
                return relay.digest(salt.hex() + ":" + pw)

            _, t_reg = tp_service.teacher_register(db_fn, lock, tracked_hash, relay.digest, {
                "name": "锁测试老师", "title": "教授", "school": "华中科技大学",
                "email": "lock.t@hust.edu.cn", "password": "pass1234",
            })
            tid = t_reg["teacher"]["id"]
            hash_calls.clear()

            # 正确登录时 scrypt 在锁外计算
            c_ok, r_ok = tp_service.teacher_login(db_fn, lock, tracked_hash, relay.digest, {
                "email": "lock.t@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(c_ok, 200, r_ok)
            self.assertEqual(hash_calls, [False])

            # 停用拦截（正确密码 -> 403）
            conn = db_fn()
            try:
                conn.execute("UPDATE tp_teachers SET status = 'disabled' WHERE id = ?", (tid,))
                conn.commit()
            finally:
                conn.close()
            c_dis, _ = tp_service.teacher_login(db_fn, lock, tracked_hash, relay.digest, {
                "email": "lock.t@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(c_dis, 403)

            # 恢复后 5 次错密触发 429 锁定，且 scrypt 全程无锁
            conn = db_fn()
            try:
                conn.execute("UPDATE tp_teachers SET status = 'active' WHERE id = ?", (tid,))
                conn.commit()
            finally:
                conn.close()
            hash_calls.clear()
            for _ in range(5):
                c_bad, _ = tp_service.teacher_login(db_fn, lock, tracked_hash, relay.digest, {
                    "email": "lock.t@hust.edu.cn", "password": "wrong",
                })
                self.assertEqual(c_bad, 401)
            self.assertEqual(hash_calls, [False] * 5)
            c_lock, _ = tp_service.teacher_login(db_fn, lock, tracked_hash, relay.digest, {
                "email": "lock.t@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(c_lock, 429)

            # 学生登录无锁 scrypt + 锁定校验
            _, cls_res = tp_service.teacher_create_class(db_fn, lock, tp_service.require_tp_user(
                db_fn, relay.digest, r_ok["token"], expected_role="teacher"
            ), {"courseName": "C", "className": "C1", "suggestedPerStudent": 1000})
            tp_service.teacher_import_roster(db_fn, lock, tp_service.require_tp_user(
                db_fn, relay.digest, r_ok["token"], expected_role="teacher"
            ), cls_res["cls"]["id"], {"rawText": "lock.s@hust.edu.cn,生", "mode": "zero"})
            tp_service.student_register(db_fn, lock, tracked_hash, relay.digest, {
                "name": "生", "school": "华中科技大学", "email": "lock.s@hust.edu.cn", "password": "stud1234",
            })
            hash_calls.clear()
            c_sok, _ = tp_service.student_login(db_fn, lock, tracked_hash, relay.digest, {
                "email": "lock.s@hust.edu.cn", "password": "stud1234",
            })
            self.assertEqual(c_sok, 200)
            self.assertEqual(hash_calls, [False])

    def test_relay_base_url_respects_x_forwarded_proto_https(self):
        import portal_service
        with mock.patch.dict(os.environ, {"PUBLIC_RELAY_BASE_URL": ""}, clear=False):
            self.assertEqual(
                portal_service.relay_base_url({"Host": "xiaoyuanxing.chaozhu.vip", "X-Forwarded-Proto": "https"}),
                "https://xiaoyuanxing.chaozhu.vip/v1",
            )
            self.assertEqual(
                portal_service.relay_base_url({"Host": "127.0.0.1:8080"}),
                "http://127.0.0.1/v1",
            )

    def test_admin_teacher_and_class_detail_drilldown(self):
        with DemoServer(env_overrides={
            "DEMO_ALLOW_LOGIN": "1",
            "TP_ENFORCE_ADMISSION": "0",
            "TP_REQUIRE_EMAIL_OTP": "0",
        }) as server:
            admin_tok = server.admin_token()

            code, reg = server.post("/api/tp/v1/teacher/register", {
                "name": "陈教授", "title": "教授", "school": "华中科技大学",
                "email": "chen@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, reg)
            tid = reg["teacher"]["id"]
            t_tok = reg["token"]

            # 申请扩容并由管理员审批，产生 applications + ledger 记录
            code, app_res = server.post("/api/tp/v1/teacher/pool/applications", {
                "requestedTokens": 5000000, "reason": "大模型实训课程", "requestId": "adm-detail-app-1",
            }, token=t_tok)
            self.assertEqual(code, 201, app_res)
            app_id = app_res["application"]["id"]
            code, appr = server.post(f"/api/tp/v1/admin/applications/{app_id}/approve", {
                "reviewNote": "同意发放",
            }, token=admin_tok)
            self.assertEqual(code, 200, appr)

            # 创建在开班级并导入学生，1 名认领并产生消费，1 名待认领
            code, cls_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "深度学习导论", "className": "智算2401", "termLabel": "2026 秋季",
                "suggestedPerStudent": 500000, "dailyLimitPerStudent": 100000,
                "allowedModels": ["deepseek-flash", "glm-5.4"],
            }, token=t_tok)
            self.assertEqual(code, 201, cls_res)
            cid = cls_res["cls"]["id"]
            claim_code = cls_res["cls"]["claimCode"]

            code, imp = server.post(f"/api/tp/v1/teacher/classes/{cid}/roster/import", {
                "rawText": "s1@hust.edu.cn,学生甲\ns2@hust.edu.cn,学生乙",
                "mode": "allocate", "perStudentQuota": 500000, "requestId": "adm-detail-imp-1",
            }, token=t_tok)
            self.assertEqual(code, 200, imp)
            m1_id = imp["members"][0]["id"]
            m2_id = imp["members"][1]["id"]

            code, s1_reg = server.post("/api/tp/v1/student/register", {
                "name": "学生甲", "school": "华中科技大学",
                "email": "s1@hust.edu.cn", "password": "pass1234",
            })
            self.assertEqual(code, 201, s1_reg)
            code, c1 = server.post("/api/tp/v1/student/claim", {"claimCode": claim_code}, token=s1_reg["token"])
            self.assertEqual(code, 200, c1)

            with server.connect("relay") as rconn:
                rk = rconn.execute(
                    "SELECT provider_token_id, token_name FROM relay_keys WHERE owner_ref = ? AND state = 'active'",
                    (tp_service.course_owner_ref_of(cid, "s1@hust.edu.cn"),),
                ).fetchone()
            self.assertIsNotNone(rk)
            with server.new_api.lock:
                server.new_api.tokens[int(rk["provider_token_id"])]["used_quota"] = 12000
                server.new_api.tokens[int(rk["provider_token_id"])]["remain_quota"] = 500000 - 12000
                server.new_api.logs.append({
                    "id": 9901,
                    "type": 2,
                    "created_at": int(time.time()),
                    "token_name": rk["token_name"],
                    "model_name": "deepseek-flash",
                    "prompt_tokens": 7000,
                    "completion_tokens": 5000,
                    "quota": 12000,
                })

            # 再创建一个班级并归档，校验在开优先排序与归档汇总字段
            code, cls2_res = server.post("/api/tp/v1/teacher/classes", {
                "courseName": "已结课程", "className": "旧班", "termLabel": "2026 春季",
                "suggestedPerStudent": 200000, "dailyLimitPerStudent": 50000,
            }, token=t_tok)
            self.assertEqual(code, 201, cls2_res)
            cid2 = cls2_res["cls"]["id"]
            code, imp2 = server.post(f"/api/tp/v1/teacher/classes/{cid2}/roster/import", {
                "rawText": "s3@hust.edu.cn,学生丙",
                "mode": "allocate", "perStudentQuota": 200000, "requestId": "adm-detail-imp-2",
            }, token=t_tok)
            self.assertEqual(code, 200, imp2)
            code, arch = server.post(f"/api/tp/v1/teacher/classes/{cid2}/archive-settle", {}, token=t_tok)
            self.assertEqual(code, 200, arch)

            # 1) 教师详情钻取 200
            code, td = server.get(f"/api/tp/v1/admin/teachers/{tid}", token=admin_tok)
            self.assertEqual(code, 200, td)
            self.assertEqual(td["teacher"]["id"], tid)
            self.assertEqual(td["teacher"]["grantedTotal"], 5000000)
            self.assertEqual(td["teacher"]["classCount"], 2)
            self.assertEqual(td["teacher"]["activeClassCount"], 1)
            self.assertEqual(td["teacher"]["realConsumedTotal"], 12000)
            self.assertEqual(len(td["classes"]), 2)
            # active 班级排在 archived 班级之前
            self.assertEqual(td["classes"][0]["id"], cid)
            self.assertEqual(td["classes"][0]["lifecycle"], "active")
            self.assertEqual(td["classes"][0]["studentCount"], 2)
            self.assertEqual(td["classes"][0]["claimedCount"], 1)
            self.assertEqual(td["classes"][0]["activeMemberCount"], 1)
            self.assertEqual(td["classes"][0]["pausedCount"], 0)
            self.assertEqual(td["classes"][0]["pendingCount"], 1)
            self.assertEqual(td["classes"][0]["allocatedTotal"], 1000000)
            self.assertEqual(td["classes"][0]["consumedTotal"], 12000)
            self.assertEqual(td["classes"][0]["todayConsumed"], 12000)
            self.assertEqual(td["classes"][0]["callCountTotal"], 1)
            self.assertEqual(td["classes"][0]["allowedModels"], ["deepseek-flash", "glm-5.4"])
            self.assertEqual(td["classes"][1]["id"], cid2)
            self.assertEqual(td["classes"][1]["lifecycle"], "archived")
            self.assertEqual(td["classes"][1]["todayConsumed"], 0)
            self.assertEqual(td["classes"][1]["allocatedTotal"], 200000)
            self.assertEqual(td["classes"][1]["reclaimedOnArchive"], 200000)

            self.assertGreaterEqual(len(td["ledgerLogs"]), 4)
            for log in td["ledgerLogs"]:
                for k in ("id", "entryType", "typeLabel", "classId", "className",
                          "targetSummary", "deltaTokens", "operatorName", "note", "createdAt"):
                    self.assertIn(k, log)
            self.assertEqual(len(td["applications"]), 1)
            self.assertEqual(td["applications"][0]["id"], app_id)
            self.assertEqual(td["applications"][0]["approvedTokens"], 5000000)
            self.assertEqual(td["applications"][0]["status"], "approved")

            # 2) 班级详情钻取 200
            code, cd = server.get(f"/api/tp/v1/admin/classes/{cid}", token=admin_tok)
            self.assertEqual(code, 200, cd)
            self.assertEqual(cd["teacher"]["id"], tid)
            self.assertEqual(cd["teacher"]["email"], "chen@hust.edu.cn")
            self.assertEqual(cd["classInfo"]["id"], cid)
            self.assertEqual(cd["classInfo"]["consumedTotal"], 12000)
            self.assertEqual(len(cd["roster"]), 2)
            by_id = {m["id"]: m for m in cd["roster"]}
            self.assertEqual(by_id[m1_id]["status"], "active")
            self.assertEqual(by_id[m1_id]["usedTokens"], 12000)
            self.assertEqual(by_id[m1_id]["callCount"], 1)
            self.assertTrue(by_id[m1_id]["apiKeyMasked"])
            self.assertEqual(by_id[m2_id]["status"], "pending_claim")
            for k in ("id", "name", "email", "status", "pauseReason", "totalQuota",
                      "usedTokens", "todayUsedTokens", "callCount", "lastCallAt",
                      "claimedAt", "apiKeyMasked", "reclaimedQuota"):
                self.assertIn(k, by_id[m1_id])

            # 3) 未知 ID -> 404
            code, nf_t = server.get("/api/tp/v1/admin/teachers/tpt_nonexistent", token=admin_tok)
            self.assertEqual(code, 404, nf_t)
            code, nf_c = server.get("/api/tp/v1/admin/classes/tpc_nonexistent", token=admin_tok)
            self.assertEqual(code, 404, nf_c)

            # 4) 权限拦截：教师 token -> 401；demo 管理员 token -> 403
            code, deny_t = server.get(f"/api/tp/v1/admin/teachers/{tid}", token=t_tok)
            self.assertEqual(code, 401, deny_t)
            code, deny_c = server.get(f"/api/tp/v1/admin/classes/{cid}", token=t_tok)
            self.assertEqual(code, 401, deny_c)

            code, demo_adm = server.post("/api/demo/login", {"role": "platform_admin"})
            self.assertEqual(code, 200, demo_adm)
            code, demo_deny_t = server.get(f"/api/tp/v1/admin/teachers/{tid}", token=demo_adm["token"])
            self.assertEqual(code, 403, demo_deny_t)
            code, demo_deny_c = server.get(f"/api/tp/v1/admin/classes/{cid}", token=demo_adm["token"])
            self.assertEqual(code, 403, demo_deny_c)


if __name__ == "__main__":
    unittest.main()
