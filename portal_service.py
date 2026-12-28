"""V1 学生门户、校内运营准入/白名单导入、风控巡检与平台管理业务服务。"""
import csv
import io
import json
import os
import re
import secrets
import time
import xml.etree.ElementTree as ET
import zipfile
from email.parser import BytesParser
from email.policy import default as email_default_policy

import auth_otp_service
import authz
import config
import migrations
import org_service
import relay
import works_service
from identity import normalize_identity, owner_ref_of

try:
    import relay_telemetry
except ImportError:
    relay_telemetry = None

MAX_WHITELIST_ROWS = 10000

PUBLIC_TUTORIALS = [
    {
        "id": "l-2",
        "category": "Web 实战",
        "author": "程序员鱼皮",
        "duration": "12:02",
        "title": "用 AI 自动开发并上线 Web 项目",
        "summary": "不需要懂前端框架！通过对话自动完成开发、调试并上线一个可公网访问的 Web 应用。",
    },
    {
        "id": "l-3",
        "category": "AI 小应用",
        "author": "德林科沃",
        "duration": "07:00",
        "title": "3 大场景零基础玩转 Claude Code",
        "summary": "结合文档处理、自动化脚本与交互式小工具 3 个高频校园场景，零门槛上手 Agent 编程工作流。",
    },
    {
        "id": "l-4",
        "category": "Web 实战",
        "author": "头发正在努力生长",
        "duration": "28:06",
        "title": "手把手教你 Claude Code 避坑实战",
        "summary": "涵盖项目拆解、上下文管理、UI 审美约束与调试技巧，帮新手少走弯路、更省 Token。",
    },
    {
        "id": "l-1",
        "category": "效率技巧",
        "author": "浣溪精选 · 德林科沃",
        "duration": "07:00",
        "title": "用 1 句 Prompt 做出校园效率工具",
        "summary": "写好首轮需求 Prompt 的实用公式：对象 + 痛点 + 交互约束，减少返工、大幅节省 Token。",
    },
    {
        "id": "l-5",
        "category": "AI 小应用",
        "author": "图灵课堂",
        "duration": "111:11",
        "title": "AI 编程训练全攻略：5 步入门实战",
        "summary": "面向高校同学的 5 步系统实战指南：从学习辅助工具、番茄专注钟到科研效率小应用一站掌握。",
    },
    {
        "id": "l-6",
        "category": "培训回放",
        "author": "程序员黑梦",
        "duration": "179:39",
        "title": "Claude Code 全栈开发系统课合集",
        "summary": "适合黑客松备赛与课设进阶：从需求拆解、前后端联调到部署上线的完整全栈实操课程。",
    },
]


def _host_without_port(host_header):
    raw = str(host_header or "").strip()
    if not raw:
        return "127.0.0.1"
    if raw.startswith("["):
        end = raw.find("]")
        if end != -1:
            return raw[:end + 1]
    if ":" in raw:
        return raw.rsplit(":", 1)[0]
    return raw


def relay_base_url(headers=None):
    configured = os.environ.get("PUBLIC_RELAY_BASE_URL", "").strip()
    if configured:
        return configured.rstrip("/")
    host = _host_without_port(headers.get("Host") if headers else None)
    raw_proto = (headers.get("X-Forwarded-Proto") or headers.get("x-forwarded-proto") or "") if headers else ""
    proto = str(raw_proto).split(",")[0].strip().lower()
    scheme = "https" if proto == "https" else "http"
    return f"{scheme}://{host}/v1"


def _empty_telemetry():
    return {
        "today_tokens": 0,
        "today_requests": 0,
        "today_peak_hour": "--",
        "tokens_7d": 0,
        "total_requests_7d": 0,
        "ok_requests_7d": 0,
        "fail_requests_7d": 0,
        "success_rate_pct": 100.0,
        "recent_health": [],
        "model_breakdown": [],
        "hourly_today": [],
        "daily_7d": [],
        "distinct_ips_24h": 0,
        "night_tokens_24h": 0,
    }


def _get_owner_telemetry(relay_db, owner_ref):
    fn = getattr(relay_telemetry, "get_owner_telemetry", None) if relay_telemetry else None
    if callable(fn):
        try:
            data = fn(relay_db, owner_ref)
            if isinstance(data, dict):
                base = _empty_telemetry()
                base.update(data)
                return base
        except Exception:
            pass
    return _empty_telemetry()


def _sync_owner_quota(relay_db, owner_ref, total_granted, fallback_spent=0):
    fn = getattr(relay, "sync_owner_quota", None)
    if callable(fn):
        try:
            res = fn(relay_db, owner_ref, int(total_granted))
            if isinstance(res, dict):
                return res
        except Exception:
            pass
    total_used = int(fallback_spent or 0)
    return {
        "total_granted": int(total_granted),
        "archived_used": 0,
        "active_used": total_used,
        "total_used": total_used,
        "remaining": max(0, int(total_granted) - total_used),
        "upstream_status": 1,
    }


def _set_owner_key_status(relay_db, owner_ref, enabled):
    fn = getattr(relay, "set_owner_key_status", None)
    if callable(fn):
        try:
            return fn(relay_db, owner_ref, bool(enabled))
        except Exception:
            return None
    return None


def _reveal_active_key(relay_db, owner_ref):
    fn = getattr(relay, "reveal_active_key", None)
    if not callable(fn):
        raise relay.RelayUnavailable("中转站明文取钥能力尚未就绪")
    return fn(relay_db, owner_ref)


def _ledger_breakdown(conn, owner_ref):
    initial_granted = 0
    incentive_granted = 0
    rows = conn.execute(
        "SELECT amount, kind, request_id FROM ledger WHERE owner_ref = ? AND amount > 0",
        (owner_ref,),
    ).fetchall()
    for row in rows:
        amt = int(row["amount"] or 0)
        if row["kind"] == "initial_grant" or (
            row["kind"] == "grant" and str(row["request_id"] or "").startswith("grant:")
        ):
            initial_granted += amt
        else:
            incentive_granted += amt
    return initial_granted, incentive_granted, initial_granted + incentive_granted


def public_config(db_fn, headers=None):
    conn = db_fn()
    try:
        rows = conn.execute(
            "SELECT o.id, o.slug, o.name, o.status, d.domain_suffix "
            "FROM organizations o JOIN org_email_domains d ON d.org_id = o.id "
            "WHERE o.status = 'active' "
            "ORDER BY CASE o.slug WHEN 'hust-software' THEN 0 WHEN 'whu-cs' THEN 1 ELSE 2 END, "
            "o.created_at, o.name"
        ).fetchall()
        colleges = []
        seen = set()
        for row in rows:
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            colleges.append({
                "orgId": row["id"],
                "slug": row["slug"],
                "name": row["name"],
                "emailSuffix": row["domain_suffix"],
                "status": row["status"],
            })
        return {
            "productName": config.V1_PRODUCT_NAME,
            "relayBaseUrl": relay_base_url(headers),
            "allowedModels": list(config.V1_ALLOWED_MODELS),
            "colleges": colleges,
        }
    finally:
        conn.close()


def evaluate_risk_and_daily_caps(db_fn, lock, relay_db, target_owner_ref=None):
    """评估单日 200K 熔断（含次日自动恢复）及 24h 跨 IP 高危告警。"""
    now = time.time()
    conn = db_fn()
    try:
        sql = (
            "SELECT s.owner_ref, s.user_id, s.org_id, s.risk_status, s.risk_reason, "
            "COALESCE(p.daily_member_limit, ?) AS daily_limit, "
            "COALESCE(p.max_24h_ips, ?) AS max_ips "
            "FROM students s "
            "JOIN org_memberships m ON m.user_id = s.user_id AND m.org_id = s.org_id "
            "LEFT JOIN org_policies p ON p.org_id = s.org_id "
            "WHERE m.admission_status = 'active' AND s.mode != 'demo' "
        )
        params = [config.V1_DAILY_MEMBER_LIMIT, config.V1_MAX_24H_IPS]
        if target_owner_ref:
            sql += "AND s.owner_ref = ? "
            params.append(target_owner_ref)
        rows = conn.execute(sql, tuple(params)).fetchall()
    finally:
        conn.close()

    status_toggles = []
    for row in rows:
        owner_ref = row["owner_ref"]
        user_id = row["user_id"]
        org_id = row["org_id"]
        telemetry = _get_owner_telemetry(relay_db, owner_ref)
        today_tokens = int(telemetry.get("today_tokens") or 0)
        distinct_ips = int(telemetry.get("distinct_ips_24h") or 0)
        daily_limit = int(row["daily_limit"] or config.V1_DAILY_MEMBER_LIMIT)
        max_ips = int(row["max_ips"] or config.V1_MAX_24H_IPS)
        curr_risk = row["risk_status"] or "normal"

        new_risk = curr_risk
        new_reason = row["risk_reason"]
        toggle = None
        if curr_risk == "normal" and today_tokens >= daily_limit:
            new_risk = "daily_capped"
            new_reason = f"今日已消耗 {today_tokens:,} Token，触发单日 {daily_limit:,} 防刷上限，明日 00:00 自动恢复"
            toggle = False
        elif curr_risk == "daily_capped" and today_tokens < daily_limit:
            new_risk = "normal"
            new_reason = None
            toggle = True

        need_ip_alert = distinct_ips > max_ips
        if new_risk != curr_risk or need_ip_alert:
            with lock:
                wconn = db_fn()
                try:
                    wconn.execute("BEGIN IMMEDIATE")
                    fresh = wconn.execute(
                        "SELECT risk_status FROM students WHERE owner_ref = ?", (owner_ref,)
                    ).fetchone()
                    if fresh and fresh["risk_status"] == curr_risk and new_risk != curr_risk:
                        wconn.execute(
                            "UPDATE students SET risk_status = ?, risk_reason = ? WHERE owner_ref = ?",
                            (new_risk, new_reason, owner_ref),
                        )
                        action = "risk.daily_capped" if new_risk == "daily_capped" else "risk.daily_cap_recovered"
                        org_service.audit(
                            wconn, user_id, authz.ORG_MEMBER, org_id, action, "account", owner_ref,
                            metadata={"todayTokens": today_tokens, "dailyLimit": daily_limit},
                        )
                        status_toggles.append((owner_ref, toggle))
                    if need_ip_alert:
                        existing_alert = wconn.execute(
                            "SELECT 1 FROM risk_alerts WHERE user_id = ? AND alert_type = ? "
                            "AND status IN ('open', 'frozen') AND created_at >= ?",
                            (user_id, "疑似 Key 倒卖 / 多人共享", now - 86400),
                        ).fetchone()
                        if not existing_alert:
                            alert_id = "ra_" + secrets.token_hex(8)
                            evidence = f"24h 跨 {distinct_ips} 个来源 IP（阈值 {max_ips}）"
                            wconn.execute(
                                "INSERT INTO risk_alerts (id, user_id, org_id, owner_ref, level, alert_type, "
                                "evidence, status, created_at) VALUES (?, ?, ?, ?, 'high', ?, ?, 'open', ?)",
                                (alert_id, user_id, org_id, owner_ref, "疑似 Key 倒卖 / 多人共享", evidence, now),
                            )
                            org_service.audit(
                                wconn, user_id, authz.ORG_MEMBER, org_id, "risk.multi_ip_alert",
                                "risk_alert", alert_id, metadata={"distinctIps24h": distinct_ips, "threshold": max_ips},
                            )
                    wconn.execute("COMMIT")
                except BaseException:
                    if wconn.in_transaction:
                        wconn.execute("ROLLBACK")
                    raise
                finally:
                    wconn.close()

    for owner_ref, enabled in status_toggles:
        if enabled is not None:
            _set_owner_key_status(relay_db, owner_ref, enabled)


def portal_overview(db_fn, lock, relay_db, principal, headers=None):
    authz.require(principal, "profile", "read_self", owner_user_id=principal["user_id"])
    owner_ref = principal["owner_ref"]
    user_id = principal["user_id"]
    org_id = principal.get("org_id")
    admission_status = principal.get("admission_status") or "pending_review"

    if admission_status == "active":
        evaluate_risk_and_daily_caps(db_fn, lock, relay_db, target_owner_ref=owner_ref)

    conn = db_fn()
    try:
        student = conn.execute("SELECT * FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
        membership = conn.execute(
            "SELECT * FROM org_memberships WHERE user_id = ? AND org_id = ?",
            (user_id, org_id),
        ).fetchone()
        org_row = conn.execute("SELECT * FROM organizations WHERE id = ?", (org_id,)).fetchone()
        policy = conn.execute("SELECT * FROM org_policies WHERE org_id = ?", (org_id,)).fetchone()
        appeal_pending = conn.execute(
            "SELECT 1 FROM risk_appeals WHERE user_id = ? AND org_id = ? AND status = 'pending'",
            (user_id, org_id),
        ).fetchone() is not None

        risk_status = (student["risk_status"] if student and "risk_status" in student.keys() else None) or "normal"
        risk_reason = student["risk_reason"] if student and "risk_reason" in student.keys() else None
        degree = (student["degree"] if student and "degree" in student.keys() and student["degree"] else None) or "本科"
        email_addr = (membership["email"] if membership and membership["email"] else None) or (
            student["identity"] if student and student["mode"] == "email" else ""
        )
        display_name = (
            (membership["name"] if membership and membership["name"] else None)
            or principal.get("display_name")
            or (email_addr.split("@", 1)[0] if email_addr else "")
        )
        user_obj = {
            "userId": user_id,
            "name": display_name,
            "email": email_addr,
            "degree": degree,
            "orgId": org_id,
            "orgSlug": org_row["slug"] if org_row else "",
            "orgName": org_row["name"] if org_row else "",
            "admissionStatus": admission_status,
            "riskStatus": risk_status,
            "riskReason": risk_reason,
            "appealPending": appeal_pending,
        }
        base_url = relay_base_url(headers)
        if admission_status != "active":
            return {
                "user": user_obj,
                "admissionStatus": admission_status,
                "appealPending": appeal_pending,
                "relayBaseUrl": base_url,
                "allowedModels": list(config.V1_ALLOWED_MODELS),
                "quota": None,
                "key": None,
                "kpi": None,
                "telemetry": None,
            }

        initial_granted, incentive_granted, total_granted = _ledger_breakdown(conn, owner_ref)
        fallback_spent = int(student["spent"] or 0) if student else 0
        daily_limit = int(
            policy["daily_member_limit"] if policy and "daily_member_limit" in policy.keys() and policy["daily_member_limit"]
            else config.V1_DAILY_MEMBER_LIMIT
        )
    finally:
        conn.close()

    sync_res = _sync_owner_quota(relay_db, owner_ref, total_granted, fallback_spent=fallback_spent)
    telemetry = _get_owner_telemetry(relay_db, owner_ref)
    key_state = relay.key_view(relay_db, owner_ref)

    total_used = int(sync_res.get("total_used") or 0)
    remaining = max(0, int(sync_res.get("remaining") if sync_res.get("remaining") is not None else total_granted - total_used))
    remaining_pct = round((remaining / total_granted) * 100, 1) if total_granted > 0 else 0.0
    today_tokens = int(telemetry.get("today_tokens") or 0)

    return {
        "user": user_obj,
        "admissionStatus": admission_status,
        "appealPending": appeal_pending,
        "relayBaseUrl": base_url,
        "allowedModels": list(config.V1_ALLOWED_MODELS),
        "quota": {
            "initialGranted": initial_granted,
            "incentiveGranted": incentive_granted,
            "totalGranted": total_granted,
            "totalUsed": total_used,
            "remaining": remaining,
            "remainingPct": remaining_pct,
            "dailyLimit": daily_limit,
            "todayUsed": today_tokens,
        },
        "key": {
            "state": key_state["state"],
            "hint": key_state["hint"],
            "upstreamStatus": int(sync_res.get("upstream_status") or 1),
        },
        "kpi": {
            "successRatePct": telemetry["success_rate_pct"],
            "remainingPct": remaining_pct,
            "availableModelsCount": len(config.V1_ALLOWED_MODELS),
            "todayTokens": today_tokens,
            "todayRequests": int(telemetry["today_requests"] or 0),
            "todayPeakHour": telemetry["today_peak_hour"],
        },
        "telemetry": {
            "totalRequests7d": int(telemetry["total_requests_7d"] or 0),
            "okRequests7d": int(telemetry["ok_requests_7d"] or 0),
            "failRequests7d": int(telemetry["fail_requests_7d"] or 0),
            "tokens7d": int(telemetry["tokens_7d"] or 0),
            "recentHealth": telemetry["recent_health"],
            "modelBreakdown": telemetry["model_breakdown"],
            "hourlyToday": telemetry["hourly_today"],
            "daily7d": telemetry["daily_7d"],
        },
    }


def _check_normal_risk_or_423(conn, owner_ref):
    row = conn.execute("SELECT risk_status, risk_reason FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
    risk_status = (row["risk_status"] if row and "risk_status" in row.keys() else None) or "normal"
    if risk_status == "frozen":
        return 423, {"error": row["risk_reason"] or "密钥已被风控冻结，请提交解冻申诉"}
    if risk_status == "daily_capped":
        return 423, {"error": row["risk_reason"] or "已触发今日 200,000 Token 防刷上限，明日 00:00 自动恢复"}
    return None


def key_reveal(db_fn, lock, relay_db, principal):
    authz.require(principal, "keys", "reveal_self", owner_user_id=principal["user_id"])
    owner_ref = principal["owner_ref"]
    user_id = principal["user_id"]
    org_id = principal["org_id"]
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            blocked = _check_normal_risk_or_423(conn, owner_ref)
            if blocked:
                conn.execute("ROLLBACK")
                return blocked
            recent = conn.execute(
                "SELECT COUNT(*) FROM audit_events WHERE actor_user_id = ? AND action = 'key.reveal' AND created_at >= ?",
                (user_id, now - 60),
            ).fetchone()[0]
            if recent >= 10:
                conn.execute("ROLLBACK")
                return 429, {"error": "获取密钥过于频繁，请 1 分钟后再试"}
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    try:
        revealed = _reveal_active_key(relay_db, owner_ref)
    except relay.RelayUnavailable as exc:
        return 503, {"error": str(exc)}

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            org_service.audit(
                conn, user_id, principal["role"], org_id, "key.reveal", "relay_key", owner_ref,
                metadata={"hint": revealed.get("hint")},
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    return 200, {"ok": True, "key": revealed["key"]}


def key_rotate(db_fn, lock, relay_db, issue_key_fn, principal, request_id):
    authz.require(principal, "keys", "rotate_self", owner_user_id=principal["user_id"])
    if principal.get("demo"):
        return 403, {"error": "演示账号不发放真实成员 token"}
    owner_ref = principal["owner_ref"]
    user_id = principal["user_id"]
    org_id = principal["org_id"]
    now = time.time()

    conn = db_fn()
    try:
        blocked = _check_normal_risk_or_423(conn, owner_ref)
        if blocked:
            return blocked
        _, _, total_granted = _ledger_breakdown(conn, owner_ref)
    finally:
        conn.close()

    rid = str(request_id or ("v1rot-" + secrets.token_hex(8)))[:64]
    block, admitted = issue_key_fn(
        owner_ref, rid, user_id=user_id, org_id=org_id, rotate=True, quota_override=total_granted
    )
    if not admitted:
        return 403, {"error": authz.PENDING_REVIEW_MESSAGE}
    if block.get("status") != "active" or not block.get("plaintext"):
        return 503, {"error": "密钥重置暂未就绪，请稍后重试", "status": block.get("status")}

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            org_service.audit(
                conn, user_id, principal["role"], org_id, "key.rotate", "relay_key", owner_ref,
                request_id=rid, metadata={"hint": block.get("hint")},
            )
            rot_count = conn.execute(
                "SELECT COUNT(*) FROM audit_events WHERE actor_user_id = ? AND action = 'key.rotate' AND created_at >= ?",
                (user_id, now - 7 * 86400),
            ).fetchone()[0]
            if rot_count >= 6:
                existing = conn.execute(
                    "SELECT 1 FROM risk_alerts WHERE user_id = ? AND alert_type = '高频异常重置 Key' "
                    "AND status IN ('open', 'frozen') AND created_at >= ?",
                    (user_id, now - 86400),
                ).fetchone()
                if not existing:
                    alert_id = "ra_" + secrets.token_hex(8)
                    conn.execute(
                        "INSERT INTO risk_alerts (id, user_id, org_id, owner_ref, level, alert_type, "
                        "evidence, status, created_at) VALUES (?, ?, ?, ?, 'high', '高频异常重置 Key', ?, 'open', ?)",
                        (alert_id, user_id, org_id, owner_ref, f"7 天内重置密钥 {rot_count} 次", now),
                    )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    return 200, {"ok": True, "key": block["plaintext"], "hint": block.get("hint")}


def key_appeal(db_fn, lock, principal, content):
    authz.require(principal, "keys", "appeal_self", owner_user_id=principal["user_id"])
    text = str(content or "").strip()
    if len(text) < 5 or len(text) > 500:
        return 400, {"error": "申诉内容需为 5 到 500 字"}
    owner_ref = principal["owner_ref"]
    user_id = principal["user_id"]
    org_id = principal["org_id"]
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            student = conn.execute("SELECT risk_status FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
            risk_status = (student["risk_status"] if student and "risk_status" in student.keys() else None) or "normal"
            if risk_status != "frozen":
                conn.execute("ROLLBACK")
                return 409, {"error": "当前账户未处于风控冻结状态，无需申诉"}
            alert = conn.execute(
                "SELECT id FROM risk_alerts WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
                (user_id,),
            ).fetchone()
            appeal_id = "ap_" + secrets.token_hex(8)
            conn.execute(
                "INSERT INTO risk_appeals (id, alert_id, user_id, org_id, content, status, created_at) "
                "VALUES (?, ?, ?, ?, ?, 'pending', ?)",
                (appeal_id, alert["id"] if alert else None, user_id, org_id, text, now),
            )
            org_service.audit(
                conn, user_id, principal["role"], org_id, "key.appeal", "risk_appeal", appeal_id,
                metadata={"alertId": alert["id"] if alert else None},
            )
            conn.execute("COMMIT")
            return 200, {"ok": True, "appealId": appeal_id}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def public_square(db_fn):
    conn = db_fn()
    try:
        rows = conn.execute(
            "SELECT w.*, o.name AS org_name, "
            "CASE WHEN f.work_id IS NULL THEN 0 ELSE 1 END AS featured, "
            "(SELECT COUNT(*) FROM work_upvotes u WHERE u.work_id = w.work_id) AS upvote_count, "
            "(SELECT COUNT(*) FROM work_comments c WHERE c.work_id = w.work_id) AS comment_count "
            "FROM works w "
            "JOIN organizations o ON o.id = w.org_id "
            "LEFT JOIN featured_works f ON f.work_id = w.work_id AND f.org_id = w.org_id "
            "WHERE w.status = 'published' AND o.status = 'active' AND o.slug != 'four-end-demo' "
            "ORDER BY upvote_count DESC, featured DESC, w.published_at DESC, w.work_id LIMIT 60"
        ).fetchall()
        cards = works_service.attach_rewards(conn, [works_service._card(r) for r in rows])
        org_names = {r["work_id"]: r["org_name"] for r in rows}
        for card in cards:
            card["orgName"] = org_names.get(card["workId"], "")
        colleges_cnt = conn.execute(
            "SELECT COUNT(DISTINCT org_id) FROM org_email_domains"
        ).fetchone()[0]
        return {
            "works": cards,
            "tutorials": list(PUBLIC_TUTORIALS),
            "stats": {
                "totalWorks": len(cards),
                "collegesCount": int(colleges_cnt or 0),
            },
        }
    finally:
        conn.close()


def ops_admissions(db_fn, relay_db, principal, org_id):
    authz.require(principal, "admissions", "list", org_id=org_id)
    conn = db_fn()
    try:
        org_row = conn.execute("SELECT id, name FROM organizations WHERE id = ?", (org_id,)).fetchone()
        if not org_row:
            return 404, {"error": "未找到该组织"}
        rows = conn.execute(
            "SELECT m.user_id, m.admission_status, m.email, m.name, m.joined_at, "
            "s.owner_ref, s.degree, s.balance, s.spent, s.risk_status, "
            "(SELECT COUNT(*) FROM works w WHERE w.owner_user_id = m.user_id AND w.org_id = m.org_id) AS works_count "
            "FROM org_memberships m "
            "LEFT JOIN students s ON s.user_id = m.user_id AND s.org_id = m.org_id "
            "WHERE m.org_id = ? AND m.role = 'org_member' AND m.admission_status IN ('pending_review', 'active') "
            "AND (s.mode IS NULL OR s.mode != 'demo') "
            "ORDER BY m.joined_at DESC, m.user_id",
            (org_id,),
        ).fetchall()
        pending = []
        active = []
        ug_count = 0
        pg_count = 0
        for row in rows:
            degree = row["degree"] or "本科"
            email_addr = row["email"] or ""
            display_name = row["name"] or (email_addr.split("@", 1)[0] if email_addr else "")
            if row["admission_status"] == "pending_review":
                pending.append({
                    "userId": row["user_id"],
                    "email": email_addr,
                    "name": display_name,
                    "degree": degree,
                    "createdAt": row["joined_at"],
                })
            else:
                if "研" in degree or "硕" in degree or "博" in degree:
                    pg_count += 1
                else:
                    ug_count += 1
                owner_ref = row["owner_ref"]
                if owner_ref:
                    _, _, total_granted = _ledger_breakdown(conn, owner_ref)
                    sync_res = _sync_owner_quota(
                        relay_db, owner_ref, total_granted, fallback_spent=int(row["spent"] or 0)
                    )
                    telemetry = _get_owner_telemetry(relay_db, owner_ref)
                    key_state = relay.key_view(relay_db, owner_ref)
                    total_used = int(sync_res.get("total_used") or 0)
                    remaining = max(0, int(sync_res.get("remaining") if sync_res.get("remaining") is not None else total_granted - total_used))
                    today_used = int(telemetry.get("today_tokens") or 0)
                else:
                    total_granted, total_used, remaining, today_used = 0, 0, 0, 0
                    key_state = {"state": "none", "hint": None}
                active.append({
                    "userId": row["user_id"],
                    "email": email_addr,
                    "name": display_name,
                    "degree": degree,
                    "totalGranted": total_granted,
                    "totalUsed": total_used,
                    "remaining": remaining,
                    "todayUsed": today_used,
                    "riskStatus": row["risk_status"] or "normal",
                    "worksCount": int(row["works_count"] or 0),
                    "keyHint": key_state.get("hint"),
                    "keyState": key_state.get("state"),
                })
        return 200, {
            "orgId": org_row["id"],
            "orgName": org_row["name"],
            "pending": pending,
            "active": active,
            "stats": {
                "activeCount": len(active),
                "pendingCount": len(pending),
                "ugCount": ug_count,
                "pgCount": pg_count,
            },
        }
    finally:
        conn.close()


def ops_approve_admission(db_fn, lock, relay_db, issue_key_fn, principal, org_id, target_user_id):
    authz.require(principal, "admissions", "approve", org_id=org_id)
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            membership = conn.execute(
                "SELECT * FROM org_memberships WHERE org_id = ? AND user_id = ?",
                (org_id, target_user_id),
            ).fetchone()
            if not membership:
                conn.execute("ROLLBACK")
                return 403, {"error": "无权访问该资源"}
            if membership["admission_status"] == "disabled":
                conn.execute("ROLLBACK")
                return 409, {"error": "该成员已被停用"}
            email_norm = normalize_identity("email", membership["email"] or "")
            student = conn.execute(
                "SELECT * FROM students WHERE user_id = ? AND org_id = ?",
                (target_user_id, org_id),
            ).fetchone()
            if student:
                owner_ref = student["owner_ref"]
            elif email_norm:
                owner_ref = owner_ref_of("email", email_norm)
                existing_owner = conn.execute("SELECT * FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
                if not existing_owner:
                    conn.execute(
                        "INSERT INTO students (owner_ref, mode, identity, pw_salt, pw_hash, balance, spent, "
                        "created_at, user_id, org_id, degree, risk_status) "
                        "VALUES (?, 'email', ?, ?, ?, 0, 0, ?, ?, ?, '本科', 'normal')",
                        (owner_ref, email_norm, secrets.token_hex(16), secrets.token_hex(32),
                         now, target_user_id, org_id),
                    )
            else:
                owner_ref = "u:" + target_user_id
                conn.execute(
                    "INSERT OR IGNORE INTO students (owner_ref, mode, identity, pw_salt, pw_hash, balance, spent, "
                    "created_at, user_id, org_id, degree, risk_status) "
                    "VALUES (?, 'student', ?, ?, ?, 0, 0, ?, ?, ?, '本科', 'normal')",
                    (owner_ref, membership["student_id"] or target_user_id, secrets.token_hex(16),
                     secrets.token_hex(32), now, target_user_id, org_id),
                )

            conn.execute(
                "UPDATE org_memberships SET admission_status = 'active' WHERE org_id = ? AND user_id = ?",
                (org_id, target_user_id),
            )
            granted, total_granted = auth_otp_service.grant_initial_v1_quota(
                conn, org_id, target_user_id, owner_ref, now=now
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], org_id, "admission.approved",
                "membership", target_user_id, metadata={"initialGranted": granted},
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    req_id = f"approve-{org_id}-{target_user_id}"
    key_res, _ = issue_key_fn(
        owner_ref, req_id, "email" if email_norm else None, email_norm or None,
        target_user_id, org_id, quota_override=total_granted
    )
    return 200, {
        "ok": True,
        "userId": target_user_id,
        "admissionStatus": "active",
        "initialGranted": granted,
        "key": {"state": key_res.get("status"), "hint": key_res.get("hint")},
    }


def ops_reject_admission(db_fn, lock, relay_db, prepare_revocations_fn, finish_revocations_fn,
                         principal, org_id, target_user_id):
    authz.require(principal, "admissions", "reject", org_id=org_id)
    revoke_ids = []
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            membership = conn.execute(
                "SELECT * FROM org_memberships WHERE org_id = ? AND user_id = ?",
                (org_id, target_user_id),
            ).fetchone()
            if not membership:
                conn.execute("ROLLBACK")
                return 403, {"error": "无权访问该资源"}
            conn.execute(
                "UPDATE org_memberships SET admission_status = 'disabled' WHERE org_id = ? AND user_id = ?",
                (org_id, target_user_id),
            )
            conn.execute(
                "DELETE FROM sessions WHERE org_id = ? AND (user_id = ? OR owner_ref IN "
                "(SELECT owner_ref FROM students WHERE user_id = ? AND org_id = ?))",
                (org_id, target_user_id, target_user_id, org_id),
            )
            _, revoke_ids = prepare_revocations_fn(conn, target_user_id, org_id)
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], org_id, "admission.rejected",
                "membership", target_user_id,
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    if revoke_ids:
        finish_revocations_fn(revoke_ids, relay_db)
    return 200, {"ok": True, "userId": target_user_id, "admissionStatus": "disabled"}


def _col_index_from_ref(cell_ref):
    idx = 0
    for ch in str(cell_ref or ""):
        if ch.isalpha():
            idx = idx * 26 + (ord(ch.upper()) - ord("A") + 1)
        else:
            break
    return max(0, idx - 1)


def _parse_xlsx_rows(raw_bytes):
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_bytes))
    except zipfile.BadZipFile:
        raise ValueError("XLSX 文件损坏，无法解析")

    with zf:
        names = set(zf.namelist())
        shared_strings = []
        if "xl/sharedStrings.xml" in names:
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [t.text or "" for t in si.iter() if (t.tag.endswith("}t") or t.tag == "t")]
                    shared_strings.append("".join(parts))

        sheet_candidates = sorted(
            n for n in names if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        if not sheet_candidates:
            raise ValueError("XLSX 中未找到工作表")
        sheet_root = ET.fromstring(zf.read(sheet_candidates[0]))
        parsed_rows = []
        for row_el in sheet_root.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            row_cells = {}
            max_col = -1
            for c_el in row_el:
                if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                    continue
                ref = c_el.attrib.get("r", "")
                col_idx = _col_index_from_ref(ref) if ref else (max_col + 1)
                max_col = max(max_col, col_idx)
                ctype = c_el.attrib.get("t", "")
                val = ""
                if ctype == "s":
                    v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                    if v_el is not None and v_el.text is not None:
                        s_idx = int(v_el.text)
                        val = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else ""
                elif ctype == "inlineStr":
                    val = "".join(t.text or "" for t in c_el.iter() if t.tag.endswith("}t") or t.tag == "t")
                else:
                    v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                    if v_el is not None and v_el.text is not None:
                        val = v_el.text
                row_cells[col_idx] = str(val).strip()
            if row_cells:
                parsed_rows.append([row_cells.get(i, "") for i in range(max_col + 1)])
    return _rows_from_table(parsed_rows)


def _parse_csv_rows(raw_bytes):
    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError("CSV 文件必须是 UTF-8 编码")
    reader = csv.reader(io.StringIO(text, newline=""))
    table = [[str(c or "").strip() for c in r] for r in reader if r and any(str(c or "").strip() for c in r)]
    return _rows_from_table(table)


def _rows_from_table(table):
    if not table:
        return []
    header = [str(c or "").strip().lower() for c in table[0]]
    alias_map = {
        "email": "email", "邮箱": "email", "教育邮箱": "email", "校园邮箱": "email",
        "name": "name", "姓名": "name",
        "degree": "degree", "学历": "degree", "培养层次": "degree", "年级": "degree",
        "student_id": "student_id", "studentid": "student_id", "学号": "student_id",
    }
    col_map = {}
    for idx, h in enumerate(header):
        mapped = alias_map.get(h)
        if mapped and mapped not in col_map:
            col_map[mapped] = idx
    if "email" not in col_map:
        raise ValueError("表格表头缺少 email / 教育邮箱 列")
    start_row = 1
    rows = []
    for row_no, raw in enumerate(table[start_row:], 2):
        if len(rows) >= MAX_WHITELIST_ROWS:
            raise ValueError(f"单次导入不能超过 {MAX_WHITELIST_ROWS} 行")
        get_val = lambda key: (str(raw[col_map[key]]).strip() if key in col_map and col_map[key] < len(raw) else "")
        rows.append({
            "rowNo": row_no,
            "email": get_val("email"),
            "name": get_val("name"),
            "degree": get_val("degree") or "本科",
            "studentId": get_val("student_id"),
        })
    return rows


def _extract_import_rows(content_type, headers, raw_body):
    ctype = str(content_type or "").lower()
    if "application/json" in ctype:
        try:
            payload = json.loads((raw_body or b"{}").decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("JSON 格式不正确")
        raw_rows = payload.get("rows")
        if not isinstance(raw_rows, list):
            raise ValueError("请提供 rows 数组")
        if len(raw_rows) > MAX_WHITELIST_ROWS:
            raise ValueError(f"单次导入不能超过 {MAX_WHITELIST_ROWS} 行")
        rows = []
        for idx, item in enumerate(raw_rows, 1):
            if not isinstance(item, dict):
                continue
            rows.append({
                "rowNo": idx,
                "email": str(item.get("email") or "").strip(),
                "name": str(item.get("name") or "").strip(),
                "degree": str(item.get("degree") or "本科").strip() or "本科",
                "studentId": str(item.get("studentId") or item.get("student_id") or "").strip(),
            })
        return rows

    file_bytes = raw_body
    filename = str((headers.get("X-Filename") if headers else None) or "").strip().lower()
    if "multipart/form-data" in ctype:
        msg_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8") + raw_body
        msg = BytesParser(policy=email_default_policy).parsebytes(msg_bytes)
        found = None
        for part in msg.iter_parts():
            disp = part.get("Content-Disposition", "")
            if 'name="file"' in disp or part.get_filename():
                found = part.get_payload(decode=True)
                filename = str(part.get_filename() or filename).lower()
                break
        if found is None:
            raise ValueError("未找到上传文件字段 file")
        file_bytes = found

    if not file_bytes:
        raise ValueError("上传文件内容为空")
    if filename.endswith(".xlsx") or file_bytes[:2] == b"PK":
        return _parse_xlsx_rows(file_bytes)
    return _parse_csv_rows(file_bytes)


def ops_whitelist_import(db_fn, lock, relay_db, issue_key_fn, principal, org_id, content_type, headers, raw_body):
    authz.require(principal, "members", "import", org_id=org_id)
    parsed_rows = _extract_import_rows(content_type, headers, raw_body)

    now = time.time()
    batch_id = "wl_" + secrets.token_hex(8)
    imported_count = 0
    promoted_count = 0
    skipped_count = 0
    errors = []
    to_issue = []

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            domains = [
                r["domain_suffix"].lower()
                for r in conn.execute(
                    "SELECT domain_suffix FROM org_email_domains WHERE org_id = ?", (org_id,)
                ).fetchall()
            ]
            for item in parsed_rows:
                email_norm = normalize_identity("email", item["email"])
                if not auth_otp_service._valid_email_format(email_norm):
                    errors.append({"row": item["rowNo"], "reason": "邮箱格式不正确"})
                    continue
                if domains and not any(email_norm.endswith(s) and len(email_norm) > len(s) for s in domains):
                    errors.append({"row": item["rowNo"], "reason": f"邮箱后缀必须匹配学院域名（{domains[0]}）"})
                    continue
                name = item["name"] or email_norm.split("@", 1)[0]
                degree = item["degree"][:20] if item["degree"] else "本科"
                student_id = item["studentId"][:40] if item["studentId"] else None

                existing_wl = conn.execute(
                    "SELECT 1 FROM org_whitelist_entries WHERE org_id = ? AND email_norm = ?",
                    (org_id, email_norm),
                ).fetchone()
                if existing_wl:
                    skipped_count += 1
                    conn.execute(
                        "UPDATE org_whitelist_entries SET name = ?, degree = ?, student_id = COALESCE(?, student_id), "
                        "batch_id = ? WHERE org_id = ? AND email_norm = ?",
                        (name, degree, student_id, batch_id, org_id, email_norm),
                    )
                else:
                    imported_count += 1
                    conn.execute(
                        "INSERT INTO org_whitelist_entries (org_id, email_norm, student_id, name, degree, "
                        "batch_id, matched_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)",
                        (org_id, email_norm, student_id, name, degree, batch_id, now),
                    )

                # 检查是否已有 pending_review 的同院学生，自动转正并发额度/Key
                pending_mem = conn.execute(
                    "SELECT m.user_id, m.admission_status FROM org_memberships m "
                    "LEFT JOIN user_identities ui ON ui.user_id = m.user_id AND ui.kind = 'email' "
                    "WHERE m.org_id = ? AND (LOWER(COALESCE(m.email, '')) = ? OR ui.value_norm = ?)",
                    (org_id, email_norm, email_norm),
                ).fetchone()
                if pending_mem:
                    uid = pending_mem["user_id"]
                    conn.execute(
                        "UPDATE org_whitelist_entries SET matched_user_id = ? WHERE org_id = ? AND email_norm = ?",
                        (uid, org_id, email_norm),
                    )
                    if pending_mem["admission_status"] == "pending_review":
                        conn.execute(
                            "UPDATE org_memberships SET admission_status = 'active', name = ?, "
                            "student_id = COALESCE(student_id, ?) WHERE org_id = ? AND user_id = ?",
                            (name, student_id, org_id, uid),
                        )
                        owner_ref = owner_ref_of("email", email_norm)
                        stu = conn.execute("SELECT 1 FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
                        if not stu:
                            conn.execute(
                                "INSERT INTO students (owner_ref, mode, identity, pw_salt, pw_hash, balance, "
                                "spent, created_at, user_id, org_id, degree, risk_status) "
                                "VALUES (?, 'email', ?, ?, ?, 0, 0, ?, ?, ?, ?, 'normal')",
                                (owner_ref, email_norm, secrets.token_hex(16), secrets.token_hex(32),
                                 now, uid, org_id, degree),
                            )
                        else:
                            conn.execute(
                                "UPDATE students SET degree = ? WHERE owner_ref = ?",
                                (degree, owner_ref),
                            )
                        _, total_granted = auth_otp_service.grant_initial_v1_quota(
                            conn, org_id, uid, owner_ref, now=now
                        )
                        promoted_count += 1
                        to_issue.append((owner_ref, email_norm, uid, total_granted))

            org_service.audit(
                conn, principal.get("user_id"), principal["role"], org_id, "whitelist.import",
                "org_whitelist", batch_id,
                metadata={
                    "imported": imported_count, "promoted": promoted_count,
                    "skipped": skipped_count, "invalid": len(errors),
                },
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    for owner_ref, email_norm, uid, total_granted in to_issue:
        issue_key_fn(
            owner_ref, f"wl-promote-{org_id}-{uid}", "email", email_norm, uid, org_id,
            quota_override=total_granted,
        )

    return 200, {
        "ok": True,
        "batchId": batch_id,
        "importedCount": imported_count,
        "promotedCount": promoted_count,
        "skippedCount": skipped_count,
        "invalidCount": len(errors),
        "errors": errors[:100],
    }


def _college_item(conn, row):
    org_id = row["id"]
    slug_under = row["slug"].replace("-", "_")
    dean_default = "dean_" + slug_under
    ops_default = "ops_" + slug_under
    staff_rows = conn.execute(
        "SELECT m.role, c.username FROM org_memberships m "
        "JOIN user_credentials c ON c.user_id = m.user_id "
        "WHERE m.org_id = ? AND m.role IN ('college_viewer', 'org_operator', 'org_admin')",
        (org_id,),
    ).fetchall()
    dean_username = next((r["username"] for r in staff_rows if r["role"] == authz.COLLEGE_VIEWER), dean_default)
    ops_username = next(
        (r["username"] for r in staff_rows if r["role"] in (authz.ORG_OPERATOR, authz.ORG_ADMIN)), ops_default
    )
    student_count = conn.execute(
        "SELECT COUNT(*) FROM org_memberships WHERE org_id = ? AND role = 'org_member' AND admission_status = 'active'",
        (org_id,),
    ).fetchone()[0]
    works_count = conn.execute(
        "SELECT COUNT(*) FROM works WHERE org_id = ? AND status = 'published'", (org_id,)
    ).fetchone()[0]
    total_used = conn.execute(
        "SELECT COALESCE(SUM(spent), 0) FROM students WHERE org_id = ?", (org_id,)
    ).fetchone()[0]
    pool_issued = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) FROM ledger WHERE org_id = ? AND kind IN ('reward', 'grant') "
        "AND request_id NOT LIKE 'grant:%'",
        (org_id,),
    ).fetchone()[0]
    return {
        "orgId": org_id,
        "slug": row["slug"],
        "name": row["name"],
        "emailSuffix": row["domain_suffix"] or "",
        "status": row["status"],
        "studentCount": int(student_count or 0),
        "worksCount": int(works_count or 0),
        "quotaLimit": int(row["quota_limit"] or 0) if row["quota_limit"] is not None else 0,
        "initialMemberQuota": int(row["initial_member_quota"] or config.V1_INITIAL_MEMBER_QUOTA),
        "dailyMemberLimit": int(row["daily_member_limit"] or config.V1_DAILY_MEMBER_LIMIT),
        "incentivePoolTotal": int(row["incentive_pool_total"] or config.V1_INCENTIVE_POOL_TOTAL),
        "warnThresholdPct": int(row["warn_threshold_pct"] or config.V1_WARN_THRESHOLD_PCT),
        "max24hIps": int(row["max_24h_ips"] or config.V1_MAX_24H_IPS),
        "totalUsed": int(total_used or 0),
        "poolIssued": int(pool_issued or 0),
        "deanUsername": dean_username,
        "opsUsername": ops_username,
    }


def admin_list_colleges(db_fn, principal):
    authz.require(principal, "organizations", "list")
    conn = db_fn()
    try:
        rows = conn.execute(
            "SELECT o.*, d.domain_suffix, p.initial_member_quota, p.daily_member_limit, "
            "p.incentive_pool_total, p.warn_threshold_pct, p.max_24h_ips "
            "FROM organizations o "
            "LEFT JOIN org_email_domains d ON d.org_id = o.id "
            "LEFT JOIN org_policies p ON p.org_id = o.id "
            "WHERE o.slug != 'four-end-demo' "
            "ORDER BY CASE o.slug WHEN 'hust-software' THEN 0 WHEN 'whu-cs' THEN 1 ELSE 2 END, o.created_at"
        ).fetchall()
        return 200, {"colleges": [_college_item(conn, row) for row in rows]}
    finally:
        conn.close()


def _create_staff_account(conn, org_id, username, role, display_name, hash_password_fn, now):
    user_id = "u_staff_" + secrets.token_hex(8)
    password = secrets.token_urlsafe(9)
    salt = secrets.token_bytes(16)
    pw_hash = hash_password_fn(password, salt)
    conn.execute("INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)", (user_id, display_name, now))
    conn.execute(
        "INSERT INTO org_memberships (org_id, user_id, role, admission_status, external_ref, name, joined_at) "
        "VALUES (?, ?, ?, 'active', ?, ?, ?)",
        (org_id, user_id, role, "staff:" + username, display_name, now),
    )
    conn.execute(
        "INSERT INTO user_credentials (user_id, username, pw_salt, pw_hash, updated_at) VALUES (?, ?, ?, ?, ?)",
        (user_id, username, salt.hex(), pw_hash, now),
    )
    return {"username": username, "password": password, "userId": user_id}


def admin_create_college(db_fn, lock, hash_password_fn, principal, data):
    authz.require(principal, "organizations", "create")
    name = str(data.get("name") or "").strip()
    if not name or len(name) > 80:
        return 400, {"error": "学院名称必填且不超过 80 字符"}
    suffix_raw = str(data.get("emailSuffix") or "").strip().lower()
    if not suffix_raw:
        return 400, {"error": "教育邮箱后缀必填（如 @ustc.edu.cn）"}
    suffix = "@" + suffix_raw.lstrip("@")
    if not re.match(r"^@[a-z0-9.-]+\.[a-z]{2,20}$", suffix):
        return 400, {"error": "邮箱后缀格式不正确（例如 @ustc.edu.cn）"}
    slug = str(data.get("slug") or "").strip().lower()
    if not slug:
        slug = "col-" + secrets.token_hex(3)
    if not re.match(r"^[a-z0-9-]{2,60}$", slug):
        return 400, {"error": "slug 只能包含小写字母、数字和连字符"}

    def _int_opt(val, default, lo, hi, label):
        if val is None or str(val).strip() == "":
            return default
        if isinstance(val, bool):
            raise ValueError(f"{label} 必须是整数")
        num = int(val)
        if num < lo or num > hi:
            raise ValueError(f"{label} 超出有效范围")
        return num

    quota_limit = _int_opt(data.get("quotaLimit"), 150_000_000, 1, 10 ** 12, "总额度上限")
    init_quota = _int_opt(data.get("initialMemberQuota"), config.V1_INITIAL_MEMBER_QUOTA, 1, 10 ** 10, "初始额度")
    daily_limit = _int_opt(data.get("dailyMemberLimit"), config.V1_DAILY_MEMBER_LIMIT, 1, 10 ** 10, "单日限额")
    pool_total = _int_opt(data.get("incentivePoolTotal"), config.V1_INCENTIVE_POOL_TOTAL, 0, 10 ** 11, "激励池总额")
    warn_pct = _int_opt(data.get("warnThresholdPct"), config.V1_WARN_THRESHOLD_PCT, 1, 100, "预警阈值")

    now = time.time()
    slug_under = slug.replace("-", "_")
    dean_username = "dean_" + slug_under
    ops_username = "ops_" + slug_under

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT 1 FROM organizations WHERE slug = ?", (slug,)).fetchone():
                conn.execute("ROLLBACK")
                return 409, {"error": "该学院标识（slug）已存在"}
            if conn.execute("SELECT 1 FROM org_email_domains WHERE domain_suffix = ?", (suffix,)).fetchone():
                conn.execute("ROLLBACK")
                return 409, {"error": f"域名 {suffix} 已被其他学院绑定"}
            if conn.execute(
                "SELECT 1 FROM user_credentials WHERE username IN (?, ?)", (dean_username, ops_username)
            ).fetchone():
                conn.execute("ROLLBACK")
                return 409, {"error": "预设校方账号名冲突，请更换 slug"}

            org_id = migrations.ensure_org(conn, slug, name, quota_limit=quota_limit)
            conn.execute("INSERT INTO org_email_domains (org_id, domain_suffix) VALUES (?, ?)", (org_id, suffix))
            conn.execute(
                "UPDATE org_policies SET initial_member_quota = ?, daily_member_limit = ?, "
                "incentive_pool_total = ?, warn_threshold_pct = ?, updated_at = ? WHERE org_id = ?",
                (init_quota, daily_limit, pool_total, warn_pct, now, org_id),
            )
            dean_cred = _create_staff_account(
                conn, org_id, dean_username, authz.COLLEGE_VIEWER, f"{name}学院观察员", hash_password_fn, now
            )
            ops_cred = _create_staff_account(
                conn, org_id, ops_username, authz.ORG_OPERATOR, f"{name}校内运营", hash_password_fn, now
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], org_id, "college.created",
                "organization", org_id, metadata={"name": name, "slug": slug, "emailSuffix": suffix},
            )
            row = conn.execute(
                "SELECT o.*, d.domain_suffix, p.initial_member_quota, p.daily_member_limit, "
                "p.incentive_pool_total, p.warn_threshold_pct, p.max_24h_ips "
                "FROM organizations o LEFT JOIN org_email_domains d ON d.org_id = o.id "
                "LEFT JOIN org_policies p ON p.org_id = o.id WHERE o.id = ?",
                (org_id,),
            ).fetchone()
            college_obj = _college_item(conn, row)
            conn.execute("COMMIT")
            return 201, {
                "ok": True,
                "college": college_obj,
                "initialCredentials": {
                    "dean": {"username": dean_cred["username"], "password": dean_cred["password"]},
                    "ops": {"username": ops_cred["username"], "password": ops_cred["password"]},
                },
            }
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_reset_staff_password(db_fn, lock, hash_password_fn, principal, org_id, data):
    authz.require(principal, "staff", "reset_password")
    req_username = str(data.get("username") or "").strip()
    req_role = str(data.get("role") or "").strip()
    req_type = str(data.get("accountType") or "").strip().lower()
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            org_row = conn.execute("SELECT id, slug, name FROM organizations WHERE id = ?", (org_id,)).fetchone()
            if not org_row:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该学院"}
            slug_under = org_row["slug"].replace("-", "_")
            if req_username:
                cred = conn.execute(
                    "SELECT c.user_id, c.username, m.role FROM user_credentials c "
                    "JOIN org_memberships m ON m.user_id = c.user_id AND m.org_id = ? "
                    "WHERE c.username = ?",
                    (org_id, req_username),
                ).fetchone()
                if cred:
                    target_uid = cred["user_id"]
                    target_uname = cred["username"]
                elif req_username in ("dean_" + slug_under, "ops_" + slug_under):
                    role = authz.COLLEGE_VIEWER if req_username.startswith("dean_") else authz.ORG_OPERATOR
                    created = _create_staff_account(
                        conn, org_id, req_username, role,
                        f"{org_row['name']}{'学院观察员' if role == authz.COLLEGE_VIEWER else '校内运营'}",
                        hash_password_fn, now,
                    )
                    org_service.audit(
                        conn, principal.get("user_id"), principal["role"], org_id,
                        "staff.password_reset", "user", created["userId"],
                        metadata={"username": created["username"]},
                    )
                    conn.execute("COMMIT")
                    return 200, {"ok": True, "orgId": org_id, "username": created["username"], "password": created["password"]}
                else:
                    conn.execute("ROLLBACK")
                    return 404, {"error": "未找到该学院的对应管理员账号"}
            else:
                role = req_role or (authz.COLLEGE_VIEWER if req_type == "dean" else authz.ORG_OPERATOR)
                if role not in (authz.COLLEGE_VIEWER, authz.ORG_OPERATOR, authz.ORG_ADMIN):
                    conn.execute("ROLLBACK")
                    return 400, {"error": "请指定有效的校方账号或角色"}
                cred = conn.execute(
                    "SELECT c.user_id, c.username FROM user_credentials c "
                    "JOIN org_memberships m ON m.user_id = c.user_id AND m.org_id = ? "
                    "WHERE m.role = ? LIMIT 1",
                    (org_id, role),
                ).fetchone()
                if cred:
                    target_uid = cred["user_id"]
                    target_uname = cred["username"]
                else:
                    uname = ("dean_" if role == authz.COLLEGE_VIEWER else "ops_") + slug_under
                    created = _create_staff_account(
                        conn, org_id, uname, role,
                        f"{org_row['name']}{'学院观察员' if role == authz.COLLEGE_VIEWER else '校内运营'}",
                        hash_password_fn, now,
                    )
                    org_service.audit(
                        conn, principal.get("user_id"), principal["role"], org_id,
                        "staff.password_reset", "user", created["userId"],
                        metadata={"username": created["username"]},
                    )
                    conn.execute("COMMIT")
                    return 200, {"ok": True, "orgId": org_id, "username": created["username"], "password": created["password"]}

            new_pw = secrets.token_urlsafe(9)
            salt = secrets.token_bytes(16)
            pw_hash = hash_password_fn(new_pw, salt)
            conn.execute(
                "UPDATE user_credentials SET pw_salt = ?, pw_hash = ?, updated_at = ? WHERE user_id = ?",
                (salt.hex(), pw_hash, now, target_uid),
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], org_id,
                "staff.password_reset", "user", target_uid, metadata={"username": target_uname},
            )
            conn.execute("COMMIT")
            return 200, {"ok": True, "orgId": org_id, "username": target_uname, "password": new_pw}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_update_policy(db_fn, lock, principal, org_id, data):
    authz.require(principal, "policies", "update")
    now = time.time()
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            org_row = conn.execute("SELECT id, quota_limit FROM organizations WHERE id = ?", (org_id,)).fetchone()
            if not org_row:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该学院"}
            conn.execute(
                "INSERT OR IGNORE INTO org_policies (org_id, trend_days, updated_at) VALUES (?, 90, ?)",
                (org_id, now),
            )
            pol = conn.execute("SELECT * FROM org_policies WHERE org_id = ?", (org_id,)).fetchone()

            def _val(key, cur, lo, hi, label):
                raw = data.get(key)
                if raw is None or str(raw).strip() == "":
                    return int(cur)
                if isinstance(raw, bool):
                    raise ValueError(f"{label} 必须是整数")
                num = int(raw)
                if num < lo or num > hi:
                    raise ValueError(f"{label} 超出有效范围")
                return num

            init_q = _val("initialMemberQuota", pol["initial_member_quota"], 1, 10 ** 10, "初始额度")
            daily_cap = _val("dailyMemberLimit", pol["daily_member_limit"], 1, 10 ** 10, "单日限额")
            pool_total = _val("incentivePoolTotal", pol["incentive_pool_total"], 0, 10 ** 11, "激励池总额")
            warn_pct = _val("warnThresholdPct", pol["warn_threshold_pct"], 1, 100, "预警阈值")
            max_ips = _val("max24hIps", pol["max_24h_ips"], 1, 1000, "24h IP 阈值")
            quota_limit = (
                _val("quotaLimit", org_row["quota_limit"] or 100_000_000, 1, 10 ** 12, "学院总预算")
                if data.get("quotaLimit") is not None else org_row["quota_limit"]
            )

            conn.execute(
                "UPDATE org_policies SET initial_member_quota = ?, daily_member_limit = ?, "
                "incentive_pool_total = ?, warn_threshold_pct = ?, max_24h_ips = ?, updated_at = ? WHERE org_id = ?",
                (init_q, daily_cap, pool_total, warn_pct, max_ips, now, org_id),
            )
            if data.get("quotaLimit") is not None:
                conn.execute("UPDATE organizations SET quota_limit = ? WHERE id = ?", (quota_limit, org_id))
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], org_id, "college.policy_updated",
                "org_policy", org_id,
                metadata={
                    "initialMemberQuota": init_q, "dailyMemberLimit": daily_cap,
                    "quotaLimit": quota_limit, "warnThresholdPct": warn_pct,
                },
            )
            conn.execute("COMMIT")
            return 200, {
                "ok": True,
                "orgId": org_id,
                "policy": {
                    "initialMemberQuota": init_q,
                    "dailyMemberLimit": daily_cap,
                    "quotaLimit": int(quota_limit) if quota_limit is not None else None,
                    "incentivePoolTotal": pool_total,
                    "warnThresholdPct": warn_pct,
                    "max24hIps": max_ips,
                },
            }
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_risk_alerts(db_fn, lock, relay_db, principal):
    authz.require(principal, "risk", "read")
    evaluate_risk_and_daily_caps(db_fn, lock, relay_db)
    conn = db_fn()
    try:
        rows = conn.execute(
            "SELECT r.*, o.name AS org_name, m.email AS target_email, "
            "COALESCE(m.name, u.display_name, '') AS target_name, "
            "s.risk_status AS student_risk_status, "
            "ap.content AS appeal_content, ap.status AS appeal_status, ap.created_at AS appeal_created_at "
            "FROM risk_alerts r "
            "JOIN organizations o ON o.id = r.org_id "
            "JOIN users u ON u.id = r.user_id "
            "LEFT JOIN org_memberships m ON m.user_id = r.user_id AND m.org_id = r.org_id "
            "LEFT JOIN students s ON s.owner_ref = r.owner_ref "
            "LEFT JOIN risk_appeals ap ON ap.id = ("
            "  SELECT ap2.id FROM risk_appeals ap2 WHERE ap2.user_id = r.user_id "
            "  ORDER BY ap2.created_at DESC LIMIT 1"
            ") "
            "ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'frozen' THEN 1 ELSE 2 END, r.created_at DESC LIMIT 200"
        ).fetchall()
        alerts = []
        for row in rows:
            alerts.append({
                "id": row["id"],
                "userId": row["user_id"],
                "orgId": row["org_id"],
                "orgName": row["org_name"],
                "targetEmail": row["target_email"] or "",
                "targetName": row["target_name"] or "",
                "level": row["level"],
                "alertType": row["alert_type"],
                "evidence": row["evidence"],
                "status": row["status"],
                "riskStatus": row["student_risk_status"] or "normal",
                "appealContent": row["appeal_content"],
                "appealStatus": row["appeal_status"],
                "appealCreatedAt": row["appeal_created_at"],
                "createdAt": row["created_at"],
            })
        return 200, {"alerts": alerts}
    finally:
        conn.close()


def admin_freeze_user(db_fn, lock, relay_db, principal, target_user_id, data):
    authz.require(principal, "risk", "freeze")
    reason = str((data or {}).get("reason") or "平台风控中心核查异常调用，已临时冻结密钥").strip()[:300]
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            student = conn.execute(
                "SELECT owner_ref, org_id FROM students WHERE user_id = ? AND mode != 'demo' ORDER BY created_at LIMIT 1",
                (target_user_id,),
            ).fetchone()
            if not student:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该学生账户"}
            owner_ref = student["owner_ref"]
            org_id = student["org_id"]
            conn.execute(
                "UPDATE students SET risk_status = 'frozen', risk_reason = ?, frozen_at = ? WHERE owner_ref = ?",
                (reason, now, owner_ref),
            )
            open_alerts = conn.execute(
                "SELECT id FROM risk_alerts WHERE user_id = ? AND status = 'open'",
                (target_user_id,),
            ).fetchall()
            if open_alerts:
                conn.execute(
                    "UPDATE risk_alerts SET status = 'frozen' WHERE user_id = ? AND status = 'open'",
                    (target_user_id,),
                )
            else:
                conn.execute(
                    "INSERT INTO risk_alerts (id, user_id, org_id, owner_ref, level, alert_type, evidence, "
                    "status, created_at) VALUES (?, ?, ?, ?, 'high', '平台人工风控冻结', ?, 'frozen', ?)",
                    ("ra_" + secrets.token_hex(8), target_user_id, org_id, owner_ref, reason, now),
                )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], org_id, "risk.user_frozen",
                "user", target_user_id, metadata={"reason": reason, "ownerRef": owner_ref},
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    _set_owner_key_status(relay_db, owner_ref, False)
    return 200, {"ok": True, "userId": target_user_id, "riskStatus": "frozen", "riskReason": reason}


def admin_unfreeze_user(db_fn, lock, relay_db, principal, target_user_id, data):
    authz.require(principal, "risk", "unfreeze")
    note = str((data or {}).get("note") or "平台风控核查通过，已解除冻结").strip()[:300]
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            student = conn.execute(
                "SELECT owner_ref, org_id FROM students WHERE user_id = ? AND mode != 'demo' ORDER BY created_at LIMIT 1",
                (target_user_id,),
            ).fetchone()
            if not student:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该学生账户"}
            owner_ref = student["owner_ref"]
            org_id = student["org_id"]
            conn.execute(
                "UPDATE students SET risk_status = 'normal', risk_reason = NULL, frozen_at = NULL WHERE owner_ref = ?",
                (owner_ref,),
            )
            conn.execute(
                "UPDATE risk_alerts SET status = 'cleared', resolved_at = ?, resolved_by = ? "
                "WHERE user_id = ? AND status IN ('open', 'frozen')",
                (now, principal.get("user_id") or authz.PLATFORM_ADMIN, target_user_id),
            )
            conn.execute(
                "UPDATE risk_appeals SET status = 'approved', reviewer_id = ?, reviewer_note = ?, reviewed_at = ? "
                "WHERE user_id = ? AND status = 'pending'",
                (principal.get("user_id") or authz.PLATFORM_ADMIN, note, now, target_user_id),
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], org_id, "risk.user_unfrozen",
                "user", target_user_id, metadata={"note": note, "ownerRef": owner_ref},
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    _set_owner_key_status(relay_db, owner_ref, True)
    return 200, {"ok": True, "userId": target_user_id, "riskStatus": "normal"}


def admin_audit_events(db_fn, principal, scope=None, query=None, limit=100):
    if authz.scope_for(principal["role"], "audit", "read") != "all":
        raise authz.AuthzError(403, "无权访问该资源")
    authz.require(principal, "audit", "read")
    conn = db_fn()
    try:
        rows = conn.execute(
            "SELECT e.*, u.display_name AS actor_name, m.email AS actor_email "
            "FROM audit_events e "
            "LEFT JOIN users u ON u.id = e.actor_user_id "
            "LEFT JOIN org_memberships m ON m.user_id = e.actor_user_id AND m.org_id = e.org_id "
            "ORDER BY e.id DESC LIMIT ?",
            (min(500, max(1, int(limit or 100))),),
        ).fetchall()
        events = []
        q_norm = str(query or "").strip().lower()
        for row in rows:
            role = row["actor_role"] or ""
            ev_scope = (
                "浣溪平台端" if role == authz.PLATFORM_ADMIN
                else "校内运营端" if role in (authz.ORG_OPERATOR, authz.ORG_ADMIN, authz.COLLEGE_VIEWER)
                else "学生端"
            )
            if scope and scope != "all" and ev_scope != scope:
                continue
            actor_label = row["actor_email"] or row["actor_name"] or row["actor_user_id"] or role or "system"
            try:
                metadata = json.loads(row["metadata_json"] or "{}")
            except ValueError:
                metadata = {}
            detail = f"{row['action']} · {row['resource_type']}:{row['resource_id'] or ''}"
            res_label = str(metadata.get("result") or "成功")
            if q_norm and q_norm not in actor_label.lower() and q_norm not in detail.lower():
                continue
            events.append({
                "id": row["id"],
                "actorUserId": row["actor_user_id"],
                "actorRole": role,
                "actorLabel": actor_label,
                "orgId": row["org_id"],
                "scope": ev_scope,
                "action": row["action"],
                "resourceType": row["resource_type"],
                "resourceId": row["resource_id"],
                "detail": detail,
                "result": res_label,
                "metadata": metadata,
                "createdAt": row["created_at"],
            })
        return 200, {"events": events}
    finally:
        conn.close()
