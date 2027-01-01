"""课程算力管理平台（token-platform）独立后端业务引擎。

提供 8 张双引擎（SQLite + PostgreSQL 16）数据表、教师算力总池 4 项资金恒等式账本、
按课程隔离的 New-API Key 生命周期、防冒领实名认领、单日防刷熔断与平台管理员扩容审批。
"""
import contextlib
import csv
import hashlib
import hmac
import inspect
import io
import json
import os
import re
import secrets
import time
import urllib.parse

import authz
import config
import email_sender
import org_service
import portal_service
import relay

try:
    import relay_telemetry
except ImportError:
    relay_telemetry = None


CLAIM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
SUPPORTED_MODELS = (
    "deepseek-flash",
    "deepseek-v4-pro",
    "deepseek-v4.1-flash-1214",
    "deepseek-v4.1-flash-1017",
    "glm-5.4",
    "glm-5.3",
    "glm-5.3-flash",
)
LEGACY_MODEL_ALIASES = {
    "deepseek-chat": "deepseek-flash",
    "deepseek-reasoner": "deepseek-v4-pro",
}
MIN_TP_PASSWORD = 6
MIN_TP_PASSWORD_LEGACY = 4
MAX_TP_PASSWORD = 128
MAX_APPLICATIONS_LIMIT = 500
MAX_ROSTER_IMPORT = 5000
MAX_FAILURES = 5
LOCK_SECONDS = 60
TEACHER_SESSION_SECONDS = 7 * 86400
STUDENT_SESSION_SECONDS = 7 * 86400
REVEAL_RATE_LIMIT_PER_MIN = 10
OTP_TTL_SECONDS = 600
OTP_COOLDOWN_SECONDS = 60
OTP_WINDOW_SECONDS = 900
OTP_MAX_PER_EMAIL_WINDOW = 5
OTP_MAX_PER_IP_WINDOW = 120
OTP_MAX_ATTEMPTS = 5


def _otp_max_per_ip_window():
    raw = os.environ.get("OTP_MAX_PER_IP_WINDOW", "").strip()
    if raw:
        try:
            val = int(raw)
            if val > 0:
                return val
        except ValueError:
            pass
    return OTP_MAX_PER_IP_WINDOW
OTP_PURPOSES = ("teacher_register", "student_register", "teacher_reset", "student_reset")
BARE_PUBLIC_SUFFIXES = frozenset({
    "edu.cn", "ac.cn", "com.cn", "net.cn", "org.cn", "gov.cn", "mil.cn",
    "co.uk", "ac.uk", "edu.au", "edu.hk", "edu.tw", "edu.sg",
})


def _teacher_invite_code():
    return os.environ.get("TP_TEACHER_INVITE_CODE", "").strip()


def _enforce_admission():
    return os.environ.get("TP_ENFORCE_ADMISSION", "1").strip() == "1"


def _require_email_otp():
    return os.environ.get("TP_REQUIRE_EMAIL_OTP", "1").strip() == "1"


def _min_password_len():
    return MIN_TP_PASSWORD if (_enforce_admission() or _require_email_otp()) else MIN_TP_PASSWORD_LEGACY


def _allow_demo_self_approve():
    return os.environ.get("TP_ALLOW_DEMO_SELF_APPROVE", "0").strip() == "1"


def course_owner_ref_of(class_id, student_no):
    """生成课程成员在 Relay 中的唯一 20 位纯 ASCII 锚点。"""
    norm_no = str(student_no or "").strip().lower()
    digest = hashlib.sha256(("%s:%s" % (class_id, norm_no)).encode("utf-8")).hexdigest()[:16]
    return "tpk_" + digest


def _fmt_date(ts):
    if not ts:
        return None
    return time.strftime("%Y-%m-%d", time.localtime(float(ts)))


def _fmt_minute(ts):
    if not ts:
        return None
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(float(ts)))


def _valid_email(email):
    if not email or len(email) > 120 or "@" not in email:
        return False
    local, _, domain = email.partition("@")
    if not local or not domain or "." not in domain:
        return False
    return bool(re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", email))


def _check_password_len(password, minimum=None):
    min_len = _min_password_len() if minimum is None else int(minimum)
    if not isinstance(password, str) or len(password) < min_len:
        return "密码至少 %d 位" % min_len
    if len(password) > MAX_TP_PASSWORD:
        return "密码不能超过 %d 位" % MAX_TP_PASSWORD
    return None


def _normalize_domain_suffix(raw_suffix):
    s = str(raw_suffix or "").strip().lower()
    if not s:
        raise ValueError("请输入教育邮箱后缀（例如 @bjtu.edu.cn）")
    if not s.startswith("@"):
        s = "@" + s
    if len(s) > 100 or any(ch.isspace() for ch in s):
        raise ValueError("教育邮箱后缀格式不正确")
    host = s[1:]
    if not host or "@" in host or "." not in host:
        raise ValueError("教育邮箱后缀必须包含有效域名（例如 @bjtu.edu.cn）")
    if not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", host):
        raise ValueError("教育邮箱后缀仅支持字母、数字、连字符和点号")
    if host in BARE_PUBLIC_SUFFIXES:
        raise ValueError("不能将顶级公共后缀（如 %s）设为高校准入域名" % s)
    return s


def _email_matches_suffix(email_norm, domain_suffix):
    if not email_norm or "@" not in email_norm or not domain_suffix or not domain_suffix.startswith("@"):
        return False
    host = email_norm.split("@", 1)[1]
    suffix_host = domain_suffix[1:]
    return ("@" + host == domain_suffix) or host.endswith("." + suffix_host)


def _mask_email(email_str):
    return email_sender.mask_email(email_str)


def _mask_host(host_str):
    host = str(host_str or "").strip()
    if not host:
        return ""
    parts = host.split(".")
    if len(parts) >= 3:
        head = parts[0][:2] + "***" if len(parts[0]) > 2 else "***"
        return head + "." + ".".join(parts[1:])
    if len(parts) == 2:
        head = parts[0][:2] + "***" if len(parts[0]) > 2 else "***"
        return head + "." + parts[1]
    return host[:2] + "***" if len(host) > 2 else "***"


def _parse_int(val, label, minimum=None, maximum=None):
    if isinstance(val, bool) or val is None or str(val).strip() == "":
        raise ValueError("%s 必须是整数" % label)
    try:
        num = int(val)
    except (TypeError, ValueError):
        raise ValueError("%s 必须是整数" % label) from None
    if minimum is not None and num < minimum:
        raise ValueError("%s 不能小于 %d" % (label, minimum))
    if maximum is not None and num > maximum:
        raise ValueError("%s 不能大于 %d" % (label, maximum))
    return num


def _normalize_models(raw_models):
    if raw_models is None:
        return list(SUPPORTED_MODELS)
    if isinstance(raw_models, str):
        items = [x.strip() for x in raw_models.split(",") if x.strip()]
    elif isinstance(raw_models, (list, tuple)):
        items = [str(x).strip() for x in raw_models if str(x).strip()]
    else:
        raise ValueError("allowedModels 格式不正确")
    cleaned = []
    for m in items:
        if m not in SUPPORTED_MODELS:
            raise ValueError("不支持的模型：%s" % m)
        if m not in cleaned:
            cleaned.append(m)
    if not cleaned:
        raise ValueError("请至少选择 1 个可用模型")
    return cleaned


def _safe_csv_cell(val):
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return val
    s = "" if val is None else str(val)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def _make_csv(rows):
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    for row in rows:
        writer.writerow([_safe_csv_cell(cell) for cell in row])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


# ==============================================================================
# 双引擎表结构初始化（SQLite + PostgreSQL 16 兼容）
# ==============================================================================

_DDL_STATEMENTS = (
    """CREATE TABLE IF NOT EXISTS tp_teachers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '讲师',
        school TEXT NOT NULL,
        email TEXT NOT NULL,
        email_norm TEXT NOT NULL UNIQUE,
        pw_salt TEXT NOT NULL,
        pw_hash TEXT NOT NULL,
        wallet_granted_total INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS tp_students (
        id TEXT PRIMARY KEY,
        student_no TEXT NOT NULL UNIQUE,
        student_no_norm TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        school TEXT NOT NULL,
        email TEXT NOT NULL,
        email_norm TEXT NOT NULL UNIQUE,
        pw_salt TEXT NOT NULL,
        pw_hash TEXT NOT NULL,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS tp_sessions (
        token_hash TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        expires_at REAL NOT NULL,
        created_at REAL NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_tp_sessions_principal ON tp_sessions(role, principal_id)",
    """CREATE TABLE IF NOT EXISTS tp_quota_applications (
        id TEXT PRIMARY KEY,
        teacher_id TEXT NOT NULL,
        requested_tokens INTEGER NOT NULL,
        approved_tokens INTEGER,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        review_note TEXT,
        reviewed_by TEXT,
        request_id TEXT,
        created_at REAL NOT NULL,
        reviewed_at REAL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_tp_apps_teacher ON tp_quota_applications(teacher_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_tp_apps_req ON tp_quota_applications(teacher_id, request_id) WHERE request_id IS NOT NULL",
    """CREATE TABLE IF NOT EXISTS tp_classes (
        id TEXT PRIMARY KEY,
        teacher_id TEXT NOT NULL,
        course_name TEXT NOT NULL,
        class_name TEXT NOT NULL,
        term_label TEXT NOT NULL DEFAULT '2026 秋季',
        claim_code TEXT NOT NULL UNIQUE,
        lifecycle TEXT NOT NULL DEFAULT 'active',
        suggested_per_student INTEGER NOT NULL,
        daily_limit_per_student INTEGER NOT NULL,
        low_balance_warn_pct INTEGER NOT NULL DEFAULT 15,
        allowed_models_json TEXT NOT NULL,
        orig_allocated_snapshot INTEGER,
        reclaimed_on_archive INTEGER,
        archived_at REAL,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_tp_classes_teacher ON tp_classes(teacher_id, created_at)",
    """CREATE TABLE IF NOT EXISTS tp_class_members (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL,
        student_no TEXT NOT NULL,
        student_no_norm TEXT NOT NULL,
        student_email TEXT NOT NULL DEFAULT '',
        student_email_norm TEXT NOT NULL DEFAULT '',
        student_name TEXT NOT NULL,
        student_user_id TEXT,
        course_owner_ref TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending_claim',
        pause_reason TEXT,
        base_quota INTEGER NOT NULL DEFAULT 0,
        reward_quota_total INTEGER NOT NULL DEFAULT 0,
        total_quota INTEGER NOT NULL DEFAULT 0,
        used_tokens_cached INTEGER NOT NULL DEFAULT 0,
        today_used_cached INTEGER NOT NULL DEFAULT 0,
        prompt_tokens_cached INTEGER NOT NULL DEFAULT 0,
        completion_tokens_cached INTEGER NOT NULL DEFAULT 0,
        call_count_cached INTEGER NOT NULL DEFAULT 0,
        last_call_at REAL,
        orig_total_snapshot INTEGER,
        reclaimed_quota INTEGER NOT NULL DEFAULT 0,
        api_key_masked TEXT,
        claimed_at REAL,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_tp_members_class_no ON tp_class_members(class_id, student_no_norm)",
    "CREATE INDEX IF NOT EXISTS idx_tp_members_user ON tp_class_members(student_user_id)",
    "CREATE INDEX IF NOT EXISTS idx_tp_members_no ON tp_class_members(student_no_norm, status)",
    """CREATE TABLE IF NOT EXISTS tp_pool_ledger (
        id TEXT PRIMARY KEY,
        teacher_id TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        class_id TEXT,
        class_name TEXT NOT NULL DEFAULT '算力总池',
        target_summary TEXT NOT NULL,
        delta_tokens INTEGER NOT NULL,
        operator_name TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        request_id TEXT,
        created_at REAL NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_tp_ledger_teacher ON tp_pool_ledger(teacher_id, created_at)",
    """CREATE TABLE IF NOT EXISTS tp_member_quota_logs (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        type_label TEXT NOT NULL,
        delta_tokens INTEGER NOT NULL,
        reason TEXT NOT NULL,
        operator_name TEXT NOT NULL,
        request_id TEXT,
        created_at REAL NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_tp_qlogs_member ON tp_member_quota_logs(member_id, created_at)",
    """CREATE TABLE IF NOT EXISTS tp_idempotency (
        idem_key TEXT PRIMARY KEY,
        response_json TEXT NOT NULL,
        created_at REAL NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS tp_edu_domains (
        id TEXT PRIMARY KEY,
        domain_suffix TEXT NOT NULL UNIQUE,
        school_name TEXT NOT NULL,
        default_trial_quota INTEGER NOT NULL DEFAULT 5000000,
        status TEXT NOT NULL DEFAULT 'active',
        note TEXT NOT NULL DEFAULT '',
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS tp_email_whitelist (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        email_norm TEXT NOT NULL UNIQUE,
        target_role TEXT NOT NULL DEFAULT 'teacher',
        preset_name TEXT NOT NULL DEFAULT '',
        preset_school TEXT NOT NULL DEFAULT '',
        custom_trial_quota INTEGER,
        status TEXT NOT NULL DEFAULT 'active',
        activated_at REAL,
        note TEXT NOT NULL DEFAULT '',
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS tp_email_otps (
        id TEXT PRIMARY KEY,
        purpose TEXT NOT NULL,
        email_norm TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 5,
        client_ip TEXT NOT NULL DEFAULT '',
        expires_at REAL NOT NULL,
        consumed_at REAL,
        created_at REAL NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_tp_otps_email_purpose ON tp_email_otps(email_norm, purpose, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_tp_otps_ip ON tp_email_otps(client_ip, created_at)",
)


def _ensure_column(conn, table, column, ddl_type):
    cols = {row[1] for row in conn.execute("PRAGMA table_info(%s)" % table).fetchall()}
    if column not in cols:
        conn.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, column, ddl_type))


def ensure_tables(conn):
    """逐条执行建表与索引语句，严格兼容 SQLite 与 PostgreSQL 16。"""
    was_in_tx = bool(getattr(conn, "in_transaction", False))
    for stmt in _DDL_STATEMENTS:
        conn.execute(stmt)
    _ensure_column(conn, "tp_teachers", "status", "TEXT NOT NULL DEFAULT 'active'")
    _ensure_column(conn, "tp_quota_applications", "approved_tokens", "INTEGER")
    _ensure_column(conn, "tp_class_members", "student_email", "TEXT NOT NULL DEFAULT ''")
    _ensure_column(conn, "tp_class_members", "student_email_norm", "TEXT NOT NULL DEFAULT ''")

    # 幂等回填历史成员的 student_email / student_email_norm（不修改已有 course_owner_ref）
    stu_rows = conn.execute("SELECT id, student_no_norm, email, email_norm FROM tp_students").fetchall()
    by_stu_id = {}
    by_stu_no = {}
    for sr in stu_rows:
        sid, sno_norm, em, em_norm = sr[0], sr[1], sr[2], sr[3]
        em_str = str(em or "").strip()
        em_n = str(em_norm or em_str).strip().lower()
        if em_n:
            by_stu_id[sid] = (em_str or em_n, em_n)
            if sno_norm:
                by_stu_no[str(sno_norm).strip().lower()] = (em_str or em_n, em_n)

    member_rows = conn.execute(
        "SELECT id, class_id, student_user_id, student_no, student_no_norm, student_email_norm "
        "FROM tp_class_members ORDER BY created_at ASC, id ASC"
    ).fetchall()
    existing_class_emails = {
        (mr[1], str(mr[5]).strip().lower())
        for mr in member_rows
        if str(mr[5] or "").strip()
    }
    for mr in member_rows:
        mid, cid, suid, sno, sno_norm, cur_email_norm = mr[0], mr[1], mr[2], mr[3], mr[4], mr[5]
        if str(cur_email_norm or "").strip():
            continue
        resolved = None
        if suid and suid in by_stu_id:
            resolved = by_stu_id[suid]
        else:
            sno_key = str(sno_norm or "").strip().lower()
            if sno_key and sno_key in by_stu_no:
                resolved = by_stu_no[sno_key]
            elif _valid_email(sno_key):
                resolved = (str(sno or sno_key).strip() or sno_key, sno_key)
        if resolved:
            rem, rem_norm = resolved
            if rem_norm and (cid, rem_norm) not in existing_class_emails:
                conn.execute(
                    "UPDATE tp_class_members SET student_email = ?, student_email_norm = ? WHERE id = ?",
                    (rem, rem_norm, mid),
                )
                existing_class_emails.add((cid, rem_norm))

    conn.execute("CREATE INDEX IF NOT EXISTS idx_tp_members_email ON tp_class_members(student_email_norm, status)")
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_tp_members_class_email "
        "ON tp_class_members(class_id, student_email_norm) WHERE student_email_norm != ''"
    )
    if not was_in_tx and getattr(conn, "in_transaction", False):
        conn.commit()


# ==============================================================================
# Relay / Telemetry 优雅兼容封装
# ==============================================================================

def _relay_issue_key(relay_db, owner_ref, request_id, quota, allowed_models=None):
    fn = relay.issue_key
    kwargs = {"quota": int(quota or 0)}
    if "allowed_models" in inspect.signature(fn).parameters and allowed_models is not None:
        kwargs["allowed_models"] = list(allowed_models)
    try:
        return fn(relay_db, owner_ref, request_id, **kwargs)
    except relay.AlreadyIssued:
        return {"status": "active", "plaintext": None, "hint": relay.active_hint(relay_db, owner_ref)}


def _relay_rotate_key(relay_db, owner_ref, request_id, quota, allowed_models=None):
    fn = relay.rotate_key
    kwargs = {"quota": int(quota or 0)}
    if "allowed_models" in inspect.signature(fn).parameters and allowed_models is not None:
        kwargs["allowed_models"] = list(allowed_models)
    try:
        return fn(relay_db, owner_ref, request_id, **kwargs)
    except relay.AlreadyIssued:
        return {"status": "active", "plaintext": None, "hint": relay.active_hint(relay_db, owner_ref)}


def _relay_sync_owner_quota(relay_db, owner_ref, total_granted, desired_enabled=None):
    fn = getattr(relay, "sync_owner_quota", None)
    if callable(fn):
        params = inspect.signature(fn).parameters
        if "desired_enabled" in params:
            return fn(relay_db, owner_ref, int(total_granted or 0), desired_enabled=desired_enabled)
        res = fn(relay_db, owner_ref, int(total_granted or 0))
        if desired_enabled is not None:
            _relay_set_owner_key_status(relay_db, owner_ref, desired_enabled)
        return res
    return {"total_granted": int(total_granted or 0), "total_used": 0, "remaining": int(total_granted or 0), "upstream_status": 1}


def _relay_set_owner_key_status(relay_db, owner_ref, enabled):
    fn = getattr(relay, "set_owner_key_status", None)
    if callable(fn):
        try:
            return fn(relay_db, owner_ref, bool(enabled))
        except Exception:
            return None
    return None


def _relay_update_owner_models(relay_db, owner_ref, allowed_models):
    fn = getattr(relay, "update_owner_models", None)
    if callable(fn):
        try:
            return fn(relay_db, owner_ref, list(allowed_models))
        except Exception:
            return None
    return None


def _relay_reveal_active_key(relay_db, owner_ref):
    fn = getattr(relay, "reveal_active_key", None)
    if not callable(fn):
        raise relay.RelayUnavailable("中转站明文取钥能力尚未就绪")
    return fn(relay_db, owner_ref)


def _relay_revoke_and_archive_owner(relay_db, owner_ref, fallback_used=0):
    fn = getattr(relay, "revoke_and_archive_owner", None)
    if callable(fn):
        try:
            return fn(relay_db, owner_ref)
        except Exception:
            pass
    sync_res = {}
    try:
        sync_res = _relay_sync_owner_quota(relay_db, owner_ref, 0)
    except Exception:
        sync_res = {}
    total_used = int(sync_res.get("total_used") if sync_res.get("total_used") is not None else fallback_used or 0)
    try:
        relay.revoke_by_owner(relay_db, owner_ref)
    except Exception:
        pass
    return {"owner_ref": owner_ref, "total_used": total_used, "revoked": True}


def _sql_backfill_member_key_hint(conn, member_id, hint, now=None):
    if not hint:
        return
    conn.execute(
        "UPDATE tp_class_members SET api_key_masked = ?, updated_at = ? "
        "WHERE id = ? AND (api_key_masked IS NULL OR api_key_masked = '')",
        (hint, now or time.time(), member_id),
    )


def _backfill_member_key_hint(db_fn, relay_db, member_id, owner_ref, lock=None, hint=None):
    resolved = hint or relay.active_hint(relay_db, owner_ref)
    if not resolved:
        return None
    ctx = lock if lock is not None else contextlib.nullcontext()
    with ctx:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            _sql_backfill_member_key_hint(conn, member_id, resolved)
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()
    return resolved


def _heal_missing_member_hints(relay_db, members):
    backfill_hints = {}
    for m in members:
        if m["status"] in ("active", "paused") and not m["api_key_masked"]:
            owner_ref = m["course_owner_ref"]
            hint = None
            try:
                sres = _relay_sync_owner_quota(
                    relay_db, owner_ref, int(m["total_quota"] or 0), desired_enabled=(m["status"] == "active")
                )
                hint = (sres or {}).get("key_hint")
            except Exception:
                pass
            if not hint:
                try:
                    hint = relay.active_hint(relay_db, owner_ref)
                except Exception:
                    pass
            if hint:
                backfill_hints[m["id"]] = hint
    return backfill_hints


def _empty_14d_trend(now=None):
    now_ts = int(time.time() if now is None else now)
    lt = time.localtime(now_ts)
    today_start = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, lt.tm_wday, lt.tm_yday, lt.tm_isdst)))
    out = []
    for i in range(14):
        day_ts = today_start - (13 - i) * 86400
        dlt = time.localtime(day_ts)
        out.append({"date": "%02d-%02d" % (dlt.tm_mon, dlt.tm_mday), "prompt": 0, "completion": 0, "total": 0, "calls": 0})
    return out


def _empty_class_14d_trend(now=None):
    return [{**d, "activeStudents": 0} for d in _empty_14d_trend(now)]


def _normalize_model_usage(raw_mu):
    out = {m: 0 for m in SUPPORTED_MODELS}
    if isinstance(raw_mu, dict):
        for raw_key, val in raw_mu.items():
            key = str(raw_key or "").strip()
            target = LEGACY_MODEL_ALIASES.get(key, key)
            if target not in out:
                continue
            if isinstance(val, dict):
                out[target] += int(val.get("tokens") or 0)
            else:
                out[target] += int(val or 0)
    return out


def _telemetry_sync_min_interval():
    raw = os.environ.get("RELAY_TELEMETRY_SYNC_MIN_INTERVAL", "5").strip()
    if not raw:
        return 5.0
    try:
        return max(0.0, float(raw))
    except ValueError:
        return 5.0


def _telemetry_sync_once(relay_db, force=False):
    if relay_telemetry and callable(getattr(relay_telemetry, "sync_once", None)):
        try:
            fn = relay_telemetry.sync_once
            params = inspect.signature(fn).parameters
            if "min_interval_sec" in params:
                iv = 0.0 if force else _telemetry_sync_min_interval()
                return fn(
                    relay_db,
                    nginx_v1_log_path=os.environ.get("NGINX_V1_LOG_PATH"),
                    min_interval_sec=iv,
                    non_blocking=not force,
                )
            return fn(relay_db, nginx_v1_log_path=os.environ.get("NGINX_V1_LOG_PATH"))
        except Exception:
            pass
    return None


def _telemetry_get_course_member(relay_db, owner_ref, now=None, recent_limit=30):
    if relay_telemetry and callable(getattr(relay_telemetry, "get_course_member_telemetry", None)):
        try:
            data = relay_telemetry.get_course_member_telemetry(relay_db, owner_ref, now=now, recent_limit=recent_limit)
            return data
        except Exception:
            pass
    # 兼容基线 relay_telemetry（仅含 get_owner_telemetry）
    base_tel = {}
    if relay_telemetry and callable(getattr(relay_telemetry, "get_owner_telemetry", None)):
        try:
            base_tel = relay_telemetry.get_owner_telemetry(relay_db, owner_ref, now=now)
        except Exception:
            base_tel = {}
    used_tokens = 0
    try:
        sres = _relay_sync_owner_quota(relay_db, owner_ref, 0)
        used_tokens = int(sres.get("total_used") or 0)
    except Exception:
        used_tokens = 0
    model_usage = {}
    for item in base_tel.get("model_breakdown") or []:
        raw_mid = str(item.get("model") or "").strip()
        mid = LEGACY_MODEL_ALIASES.get(raw_mid, raw_mid)
        if mid in SUPPORTED_MODELS:
            entry = model_usage.setdefault(mid, {"tokens": 0, "calls": 0, "sharePct": 0.0})
            entry["tokens"] += int(item.get("tokens") or 0)
            entry["calls"] += int(item.get("requests") or 0)
            entry["sharePct"] = round(entry["sharePct"] + float(item.get("sharePct") or 0.0), 1)
    return {
        "used_tokens": used_tokens,
        "prompt_tokens_total": 0,
        "completion_tokens_total": 0,
        "today_used_tokens": int(base_tel.get("today_tokens") or 0),
        "call_count": int(base_tel.get("total_requests_7d") or 0),
        "last_call_at": None,
        "daily_trend_14d": _empty_14d_trend(now),
        "model_usage": model_usage,
        "recent_calls": [],
    }


def _telemetry_get_class(relay_db, owner_refs, now=None):
    if not owner_refs:
        return {
            "per_owner": {},
            "class_daily_trend_14d": _empty_class_14d_trend(now),
            "class_model_usage": {m: 0 for m in SUPPORTED_MODELS},
        }
    if relay_telemetry and callable(getattr(relay_telemetry, "get_class_telemetry", None)):
        try:
            data = relay_telemetry.get_class_telemetry(relay_db, list(owner_refs), now=now)
            if isinstance(data, dict):
                data = dict(data)
                data["class_model_usage"] = _normalize_model_usage(data.get("class_model_usage"))
            return data
        except Exception:
            pass
    per_owner = {}
    trend = _empty_class_14d_trend(now)
    model_totals = {m: 0 for m in SUPPORTED_MODELS}
    for ref in owner_refs:
        mt = _telemetry_get_course_member(relay_db, ref, now=now, recent_limit=0)
        per_owner[ref] = {
            "used_tokens": int(mt.get("used_tokens") or 0),
            "today_used_tokens": int(mt.get("today_used_tokens") or 0),
            "prompt_tokens_total": int(mt.get("prompt_tokens_total") or 0),
            "completion_tokens_total": int(mt.get("completion_tokens_total") or 0),
            "call_count": int(mt.get("call_count") or 0),
            "last_call_at": mt.get("last_call_at"),
            "model_usage": _normalize_model_usage(mt.get("model_usage")),
        }
        mu = _normalize_model_usage(mt.get("model_usage"))
        for m in SUPPORTED_MODELS:
            model_totals[m] += mu[m]
        for idx, day in enumerate(mt.get("daily_trend_14d") or []):
            if idx < len(trend):
                trend[idx]["prompt"] += int(day.get("prompt") or 0)
                trend[idx]["completion"] += int(day.get("completion") or 0)
                trend[idx]["total"] += int(day.get("total") or 0)
                trend[idx]["calls"] += int(day.get("calls") or 0)
                if int(day.get("total") or 0) > 0:
                    trend[idx]["activeStudents"] += 1
    return {
        "per_owner": per_owner,
        "class_daily_trend_14d": trend,
        "class_model_usage": model_totals,
    }


# ==============================================================================
# 实体序列化与账本核心计算
# ==============================================================================

def _teacher_dict(row):
    status = "active"
    try:
        if row["status"]:
            status = row["status"]
    except (KeyError, IndexError):
        pass
    return {
        "id": row["id"],
        "name": row["name"],
        "title": row["title"],
        "school": row["school"],
        "email": row["email"],
        "status": status,
        "walletGrantedTotal": int(row["wallet_granted_total"] or 0),
        "createdAt": _fmt_date(row["created_at"]),
    }


def _student_user_dict(row):
    return {
        "id": row["id"],
        "studentNo": row["email"] or row["student_no"],
        "name": row["name"],
        "school": row["school"],
        "email": row["email"],
        "createdAt": _fmt_date(row["created_at"]),
    }


def _application_dict(row):
    approved_val = None
    try:
        approved_val = row["approved_tokens"]
    except (KeyError, IndexError):
        approved_val = None
    if approved_val is not None:
        approved_tokens = int(approved_val)
    elif row["status"] == "approved":
        approved_tokens = int(row["requested_tokens"] or 0)
    else:
        approved_tokens = None
    return {
        "id": row["id"],
        "teacherId": row["teacher_id"],
        "requestedTokens": int(row["requested_tokens"] or 0),
        "approvedTokens": approved_tokens,
        "reason": row["reason"],
        "status": row["status"],
        "reviewNote": row["review_note"],
        "createdAt": _fmt_minute(row["created_at"]),
        "reviewedAt": _fmt_minute(row["reviewed_at"]),
        "approvedAt": _fmt_minute(row["reviewed_at"]) if row["status"] == "approved" else None,
    }


def _parse_allowed_models_json(raw_json):
    try:
        vals = json.loads(raw_json or "[]")
        if isinstance(vals, list) and vals:
            cleaned = []
            for v in vals:
                raw_id = str(v or "").strip()
                if not raw_id:
                    continue
                mapped = LEGACY_MODEL_ALIASES.get(raw_id, raw_id)
                if mapped not in cleaned:
                    cleaned.append(mapped)
            if cleaned:
                return cleaned
    except ValueError:
        pass
    return list(SUPPORTED_MODELS)


def _compute_pool_stats(conn, teacher_id):
    t_row = conn.execute(
        "SELECT wallet_granted_total FROM tp_teachers WHERE id = ?", (teacher_id,)
    ).fetchone()
    granted_total = int(t_row["wallet_granted_total"] or 0) if t_row else 0
    active_row = conn.execute(
        "SELECT COALESCE(SUM(m.total_quota), 0) AS total "
        "FROM tp_class_members m JOIN tp_classes c ON c.id = m.class_id "
        "WHERE c.teacher_id = ? AND c.lifecycle = 'active'",
        (teacher_id,),
    ).fetchone()
    archived_row = conn.execute(
        "SELECT COALESCE(SUM(m.total_quota), 0) AS total "
        "FROM tp_class_members m JOIN tp_classes c ON c.id = m.class_id "
        "WHERE c.teacher_id = ? AND c.lifecycle = 'archived'",
        (teacher_id,),
    ).fetchone()
    active_allocated = int(active_row["total"] or 0)
    archived_consumed = int(archived_row["total"] or 0)
    pool_available = granted_total - active_allocated - archived_consumed
    return {
        "grantedTotal": granted_total,
        "activeAllocated": active_allocated,
        "archivedConsumed": archived_consumed,
        "poolAvailable": pool_available,
    }


def _append_pool_ledger(conn, teacher_id, entry_type, target_summary, delta_tokens, operator_name,
                        note="", class_id=None, class_name="算力总池", request_id=None, now=None):
    lid = "tpl_" + secrets.token_hex(8)
    ts = float(now if now is not None else time.time())
    conn.execute(
        "INSERT INTO tp_pool_ledger (id, teacher_id, entry_type, class_id, class_name, "
        "target_summary, delta_tokens, operator_name, note, request_id, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (lid, teacher_id, entry_type, class_id, class_name, target_summary,
         int(delta_tokens), operator_name, note, request_id, ts),
    )
    return lid


def _append_member_quota_log(conn, class_id, member_id, entry_type, type_label, delta_tokens,
                             reason, operator_name, request_id=None, now=None):
    qid = "tpq_" + secrets.token_hex(8)
    ts = float(now if now is not None else time.time())
    conn.execute(
        "INSERT INTO tp_member_quota_logs (id, class_id, member_id, entry_type, type_label, "
        "delta_tokens, reason, operator_name, request_id, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (qid, class_id, member_id, entry_type, type_label, int(delta_tokens),
         reason, operator_name, request_id, ts),
    )
    return qid


def _member_email_of(row):
    em = str(row["student_email"] or "").strip() if "student_email" in row.keys() else ""
    if em:
        return em
    sno = str(row["student_no"] or "").strip()
    return sno if "@" in sno else ""


def _member_dict(row, cls_row=None, model_usage=None):
    used_tokens = int(row["used_tokens_cached"] or 0)
    total_quota = int(row["total_quota"] or 0)
    orig_total = row["orig_total_snapshot"]
    member_email = _member_email_of(row)
    return {
        "id": row["id"],
        "classId": row["class_id"],
        "email": member_email,
        "studentNo": member_email or row["student_no"],
        "name": row["student_name"] or "",
        "status": row["status"],
        "pauseReason": row["pause_reason"],
        "claimedAt": _fmt_minute(row["claimed_at"]),
        "baseQuota": int(row["base_quota"] or 0),
        "rewardQuotaTotal": int(row["reward_quota_total"] or 0),
        "totalQuota": total_quota,
        "usedTokens": used_tokens,
        "todayUsedTokens": int(row["today_used_cached"] or 0),
        "promptTokensTotal": int(row["prompt_tokens_cached"] or 0),
        "completionTokensTotal": int(row["completion_tokens_cached"] or 0),
        "callCount": int(row["call_count_cached"] or 0),
        "lastCallAt": _fmt_minute(row["last_call_at"]),
        "apiKeyMasked": row["api_key_masked"],
        "originalTotalQuota": int(orig_total) if orig_total is not None else total_quota,
        "reclaimedQuota": int(row["reclaimed_quota"] or 0),
        "modelUsage": model_usage if model_usage is not None else {m: 0 for m in SUPPORTED_MODELS},
    }


def _class_stats_from_members(cls_row, members):
    allocated = 0
    used = 0
    today_used = 0
    claimed_count = 0
    pending_count = 0
    zero_quota_count = 0
    zero_used_count = 0
    low_balance_count = 0
    paused_count = 0
    orig_allocated = 0
    reclaimed_total = 0
    warn_pct = int(cls_row["low_balance_warn_pct"] or 15)
    is_archived = cls_row["lifecycle"] == "archived"

    for m in members:
        tq = int(m["total_quota"] or 0)
        uq = int(m["used_tokens_cached"] or 0)
        today_q = int(m["today_used_cached"] or 0)
        orig_q = int(m["orig_total_snapshot"]) if m["orig_total_snapshot"] is not None else tq
        rec_q = int(m["reclaimed_quota"] or 0)
        allocated += tq
        used += uq
        today_used += today_q
        orig_allocated += orig_q
        reclaimed_total += rec_q

        if tq == 0 and not is_archived:
            zero_quota_count += 1
        if m["status"] == "pending_claim":
            pending_count += 1
        else:
            claimed_count += 1
            if m["status"] == "paused":
                paused_count += 1
            if m["status"] == "active" and uq == 0:
                zero_used_count += 1
            if m["status"] != "archived" and tq > 0:
                rem_pct = ((tq - uq) / tq) * 100.0
                if rem_pct < warn_pct:
                    low_balance_count += 1

    return {
        "allocated": allocated,
        "used": used,
        "todayUsed": today_used,
        "totalStudents": len(members),
        "claimedCount": claimed_count,
        "pendingCount": pending_count,
        "zeroQuotaCount": zero_quota_count,
        "zeroUsedCount": zero_used_count,
        "lowBalanceCount": low_balance_count,
        "pausedCount": paused_count,
        "originalAllocated": int(cls_row["orig_allocated_snapshot"]) if cls_row["orig_allocated_snapshot"] is not None else orig_allocated,
        "reclaimedTotal": int(cls_row["reclaimed_on_archive"]) if cls_row["reclaimed_on_archive"] is not None else reclaimed_total,
        "unconsumed": max(0, allocated - used),
    }


def _class_dict(cls_row, stats=None):
    data = {
        "id": cls_row["id"],
        "teacherId": cls_row["teacher_id"],
        "courseName": cls_row["course_name"],
        "className": cls_row["class_name"],
        "termLabel": cls_row["term_label"],
        "termTag": cls_row["term_label"],
        "claimCode": cls_row["claim_code"],
        "lifecycle": cls_row["lifecycle"],
        "suggestedPerStudent": int(cls_row["suggested_per_student"] or 0),
        "dailyLimitPerStudent": int(cls_row["daily_limit_per_student"] or 0),
        "lowBalanceWarnPct": int(cls_row["low_balance_warn_pct"] or 15),
        "allowedModels": _parse_allowed_models_json(cls_row["allowed_models_json"]),
        "createdAt": _fmt_date(cls_row["created_at"]),
        "archivedAt": _fmt_minute(cls_row["archived_at"]),
        "originalAllocatedBeforeArchive": cls_row["orig_allocated_snapshot"],
        "reclaimedOnArchive": cls_row["reclaimed_on_archive"],
    }
    if stats is not None:
        data["stats"] = stats
    return data


def _update_member_telemetry_cache(conn, member_id, used_tokens, today_used, prompt_tokens,
                                   completion_tokens, call_count, last_call_at):
    u = max(0, int(used_tokens or 0))
    conn.execute(
        "UPDATE tp_class_members SET "
        "used_tokens_cached = CASE WHEN ? > used_tokens_cached THEN ? ELSE used_tokens_cached END, "
        "today_used_cached = ?, prompt_tokens_cached = ?, completion_tokens_cached = ?, "
        "call_count_cached = ?, last_call_at = COALESCE(?, last_call_at) WHERE id = ?",
        (u, u, max(0, int(today_used or 0)), max(0, int(prompt_tokens or 0)),
         max(0, int(completion_tokens or 0)), max(0, int(call_count or 0)), last_call_at, member_id),
    )


def _sync_active_class_telemetry(db_fn, relay_db, class_rows):
    """从 Relay 批量拉取在开班级成员的实时用量并刷新本地缓存。"""
    active_cids = [c["id"] for c in class_rows if c["lifecycle"] == "active"]
    if not active_cids:
        return {}
    conn = db_fn()
    try:
        placeholders = ",".join("?" for _ in active_cids)
        members = conn.execute(
            "SELECT id, class_id, course_owner_ref, status FROM tp_class_members "
            "WHERE class_id IN (%s) AND status IN ('active', 'paused')" % placeholders,
            tuple(active_cids),
        ).fetchall()
    finally:
        conn.close()
    if not members:
        return {}

    _telemetry_sync_once(relay_db)
    by_class = {}
    for m in members:
        by_class.setdefault(m["class_id"], []).append(m)

    class_tel_map = {}
    updates = []
    for cid, mlist in by_class.items():
        refs = [m["course_owner_ref"] for m in mlist]
        ctel = _telemetry_get_class(relay_db, refs)
        class_tel_map[cid] = ctel
        per_owner = ctel.get("per_owner") or {}
        for m in mlist:
            ot = per_owner.get(m["course_owner_ref"])
            if ot:
                updates.append((
                    int(ot.get("used_tokens") or 0),
                    int(ot.get("today_used_tokens") or 0),
                    int(ot.get("prompt_tokens_total") or 0),
                    int(ot.get("completion_tokens_total") or 0),
                    int(ot.get("call_count") or 0),
                    ot.get("last_call_at"),
                    m["id"],
                ))
    if updates:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            for uq, tq, pq, cq, cc, lca, mid in updates:
                _update_member_telemetry_cache(conn, mid, uq, tq, pq, cq, cc, lca)
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()
    return class_tel_map


def _check_idempotency(conn, scope_key):
    row = conn.execute(
        "SELECT response_json FROM tp_idempotency WHERE idem_key = ?", (scope_key,)
    ).fetchone()
    if row is None:
        return None
    try:
        return json.loads(row["response_json"])
    except ValueError:
        return None


def _save_idempotency(conn, scope_key, payload, now):
    conn.execute(
        "INSERT OR IGNORE INTO tp_idempotency (idem_key, response_json, created_at) VALUES (?, ?, ?)",
        (scope_key, json.dumps(payload, ensure_ascii=False), float(now)),
    )


# ==============================================================================
# 公开配置、准入校验、邮件 OTP 与认证
# ==============================================================================

def public_config(db_fn=None, headers=None):
    return {
        "relayBaseUrl": portal_service.relay_base_url(headers),
        "allowedModels": [m["id"] for m in config.V1_ALLOWED_MODELS],
        "requireTeacherInviteCode": bool(_teacher_invite_code()),
        "allowDemoSelfApprove": _allow_demo_self_approve(),
        "requireEmailOtp": _require_email_otp(),
        "enforceAdmission": _enforce_admission(),
        "eduDomains": [],
    }


def _otp_code_hash(purpose, email_norm, code):
    payload = ("tp:%s:%s:%s" % (purpose, email_norm, code)).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _smtp_config():
    return email_sender.smtp_config()


def _smtp_sink_path():
    if os.environ.get("DEMO_ALLOW_RESET") == "1":
        return os.environ.get("TP_SMTP_SINK_FILE", "").strip()
    return ""


def _smtp_status():
    sink_ready = bool(_smtp_sink_path())
    api_key, resend_sender, _ = email_sender.resend_config()
    if api_key:
        resend_ready = bool(resend_sender)
        return {
            "configured": resend_ready or sink_ready,
            "provider": "resend" if resend_ready else ("sink" if sink_ready else ""),
            "hostMasked": "api.resend.com" if resend_ready else "",
            "fromMasked": _mask_email(resend_sender) if resend_ready else "",
            "userMasked": "",
            "port": 443,
            "tlsMode": "https",
        }

    host, port, tls_mode, user, password, sender = _smtp_config()
    smtp_ready = bool(host and sender and (not user or password))
    provider = "smtp" if smtp_ready else ("sink" if sink_ready else "")
    return {
        "configured": smtp_ready or sink_ready,
        "provider": provider,
        "hostMasked": _mask_host(host),
        "fromMasked": _mask_email(sender) if sender else "",
        "userMasked": _mask_email(user) if user else "",
        "port": port,
        "tlsMode": tls_mode,
    }


def _send_tp_otp_email(recipient, purpose, code):
    sink_path = _smtp_sink_path()
    if sink_path:
        parent = os.path.dirname(os.path.abspath(sink_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(sink_path, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"to": recipient, "purpose": purpose, "code": code}, ensure_ascii=False) + "\n")
        return None

    purpose_labels = {
        "teacher_register": "教师账号注册验证",
        "student_register": "学生账号注册验证",
        "teacher_reset": "教师密码重置验证",
        "student_reset": "学生密码重置验证",
        "smtp_test": "浣溪运营后台邮件发信自检",
    }
    label = purpose_labels.get(purpose, "邮箱验证")
    is_test = purpose == "smtp_test"
    subject, text_body, html_body = email_sender.render_otp_email(
        config.V1_PRODUCT_NAME, label, code=code, is_test=is_test
    )

    api_key, resend_sender, api_base = email_sender.resend_config()
    if api_key:
        if not resend_sender:
            return 503, {"error": "邮件验证码发信服务（Resend）配置不完整，请配置 RESEND_FROM 或 SMTP_FROM"}
        try:
            email_sender.send_via_resend(
                api_key, resend_sender, recipient, subject, text_body,
                html_body=html_body, api_base=api_base, timeout=10,
            )
        except email_sender.EmailSendError:
            return 502, {"error": "验证码邮件发送失败，请稍后重试或联系管理员检查 Resend 配置"}
        return None

    host, port, tls_mode, user, password, sender = _smtp_config()
    if not host or not sender or (user and not password):
        return 503, {"error": "邮件验证码发信服务尚未配置，请联系浣溪管理员配置 Resend 或 SMTP 发信通道"}

    try:
        email_sender.send_via_smtp(
            host, port, tls_mode, user, password, sender, recipient,
            subject, text_body, html_body=html_body, timeout=10,
        )
    except email_sender.EmailSendError:
        return 502, {"error": "验证码邮件发送失败，请稍后重试或联系管理员检查 SMTP 配置"}
    return None


def _match_active_edu_domain(conn, email_norm):
    rows = conn.execute(
        "SELECT * FROM tp_edu_domains WHERE status = 'active' ORDER BY LENGTH(domain_suffix) DESC"
    ).fetchall()
    for r in rows:
        if _email_matches_suffix(email_norm, r["domain_suffix"]):
            return r
    return None


def _match_active_whitelist(conn, email_norm, role):
    roles = ("teacher", "both") if role == "teacher" else ("student", "both")
    return conn.execute(
        "SELECT * FROM tp_email_whitelist WHERE email_norm = ? AND status = 'active' AND target_role IN (?, ?)",
        (email_norm, roles[0], roles[1]),
    ).fetchone()


def _verify_and_consume_otp(conn, purpose, email_norm, email_code, now):
    code = str(email_code or "").strip()
    if not code:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return 400, {"error": "请输入 6 位邮箱验证码"}
    otp = conn.execute(
        "SELECT * FROM tp_email_otps WHERE email_norm = ? AND purpose = ? AND consumed_at IS NULL "
        "ORDER BY created_at DESC LIMIT 1",
        (email_norm, purpose),
    ).fetchone()
    if not otp:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return 400, {"error": "请先获取邮箱验证码"}
    if float(otp["expires_at"]) < now:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return 400, {"error": "邮箱验证码已过期，请重新获取"}
    max_attempts = int(otp["max_attempts"] or OTP_MAX_ATTEMPTS)
    attempts = int(otp["attempts"] or 0)
    if attempts >= max_attempts:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return 429, {"error": "验证码错误次数过多，请重新获取验证码"}
    expected_hash = _otp_code_hash(purpose, email_norm, code)
    if not re.fullmatch(r"\d{6}", code) or not hmac.compare_digest(expected_hash, otp["code_hash"]):
        conn.execute(
            "UPDATE tp_email_otps SET attempts = ? WHERE id = ?",
            (attempts + 1, otp["id"]),
        )
        conn.execute("COMMIT")
        return 400, {"error": "邮箱验证码错误，请核对后重试"}
    conn.execute("UPDATE tp_email_otps SET consumed_at = ? WHERE id = ?", (now, otp["id"]))
    return None


def auth_send_code(db_fn, lock, data, client_ip=""):
    purpose = str((data or {}).get("purpose") or "").strip()
    if purpose not in OTP_PURPOSES:
        return 400, {"error": "不支持的验证码用途"}

    email_raw = str((data or {}).get("email") or "").strip()
    email_norm = email_raw.lower()
    name = str((data or {}).get("name") or "").strip()
    ip_str = str(client_ip or "").strip()[:64]

    if purpose == "teacher_register":
        if not _valid_email(email_norm):
            return 400, {"error": "请输入有效的教学邮箱"}
    elif purpose == "student_register":
        if not _valid_email(email_norm):
            return 400, {"error": "请输入有效的注册邮箱"}
        if len(name) > 60:
            return 400, {"error": "真实姓名不能超过 60 字"}
    elif purpose == "teacher_reset":
        email_norm = str((data or {}).get("email") or (data or {}).get("identity") or "").strip().lower()
        if not _valid_email(email_norm):
            return 400, {"error": "请输入有效的注册教学邮箱"}
    elif purpose == "student_reset":
        email_norm = str((data or {}).get("email") or (data or {}).get("identity") or "").strip().lower()
        if not _valid_email(email_norm):
            return 400, {"error": "请输入有效的注册邮箱"}

    now = time.time()
    otp_id = "tpo_" + secrets.token_hex(8)
    code = "%06d" % secrets.randbelow(1_000_000)

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if purpose == "teacher_register":
                if conn.execute("SELECT 1 FROM tp_teachers WHERE email_norm = ?", (email_norm,)).fetchone():
                    conn.execute("ROLLBACK")
                    return 409, {"error": "该邮箱已注册，请直接切换登录"}
                if _enforce_admission():
                    wl = _match_active_whitelist(conn, email_norm, "teacher")
                    if not wl:
                        conn.execute("ROLLBACK")
                        return 403, {"error": "该邮箱不在准入白名单中，请联系浣溪管理员添加邮箱白名单后再注册"}
                recipient = email_raw
            elif purpose == "student_register":
                if conn.execute(
                    "SELECT 1 FROM tp_students WHERE email_norm = ?",
                    (email_norm,),
                ).fetchone():
                    conn.execute("ROLLBACK")
                    return 409, {"error": "该邮箱已注册，请直接登录"}
                if _enforce_admission():
                    roster_rows = conn.execute(
                        "SELECT m.student_name FROM tp_class_members m "
                        "JOIN tp_classes c ON c.id = m.class_id "
                        "WHERE c.lifecycle = 'active' AND m.student_email_norm = ?",
                        (email_norm,),
                    ).fetchall()
                    if not roster_rows:
                        conn.execute("ROLLBACK")
                        return 403, {"error": "未查询到该邮箱在任何开课班级名单中，请先联系任课教师将您的邮箱导入班级名单后再注册"}
                    if (
                        name
                        and all((r["student_name"] or "").strip() for r in roster_rows)
                        and not any((r["student_name"] or "").strip() == name for r in roster_rows)
                    ):
                        conn.execute("ROLLBACK")
                        return 403, {"error": "真实姓名与任课教师导入的班级名单不一致，请核对后重试"}
                recipient = email_raw
            elif purpose == "teacher_reset":
                trow = conn.execute("SELECT * FROM tp_teachers WHERE email_norm = ?", (email_norm,)).fetchone()
                if not trow:
                    conn.execute("ROLLBACK")
                    return 404, {"error": "未找到该邮箱对应的教师账号"}
                if trow["status"] == "disabled":
                    conn.execute("ROLLBACK")
                    return 403, {"error": "该教师账号已被停用，请联系浣溪管理员"}
                recipient = trow["email"]
                email_norm = trow["email_norm"]
            else:
                srow = conn.execute(
                    "SELECT * FROM tp_students WHERE email_norm = ?",
                    (email_norm,),
                ).fetchone()
                if not srow:
                    conn.execute("ROLLBACK")
                    return 404, {"error": "未找到该邮箱对应的学生账号"}
                recipient = srow["email"]
                email_norm = srow["email_norm"]

            if not _smtp_status()["configured"]:
                conn.execute("ROLLBACK")
                return 503, {"error": "邮件验证码发信服务尚未配置，请联系浣溪管理员配置 Resend 或 SMTP 发信通道"}

            latest = conn.execute(
                "SELECT created_at FROM tp_email_otps WHERE email_norm = ? AND purpose = ? "
                "ORDER BY created_at DESC LIMIT 1",
                (email_norm, purpose),
            ).fetchone()
            if latest and (now - float(latest["created_at"])) < OTP_COOLDOWN_SECONDS:
                wait_s = int(OTP_COOLDOWN_SECONDS - (now - float(latest["created_at"]))) + 1
                conn.execute("ROLLBACK")
                return 429, {"error": "发送过于频繁，请 %d 秒后再试" % wait_s, "cooldownSeconds": wait_s}

            email_count = conn.execute(
                "SELECT COUNT(*) FROM tp_email_otps WHERE email_norm = ? AND created_at >= ?",
                (email_norm, now - OTP_WINDOW_SECONDS),
            ).fetchone()[0]
            if email_count >= OTP_MAX_PER_EMAIL_WINDOW:
                conn.execute("ROLLBACK")
                return 429, {"error": "15 分钟内请求验证码次数过多，请稍后再试"}

            if ip_str:
                ip_count = conn.execute(
                    "SELECT COUNT(*) FROM tp_email_otps WHERE client_ip = ? AND created_at >= ?",
                    (ip_str, now - OTP_WINDOW_SECONDS),
                ).fetchone()[0]
                if ip_count >= _otp_max_per_ip_window():
                    conn.execute("ROLLBACK")
                    return 429, {"error": "当前网络请求验证码过于频繁，请稍后再试"}

            conn.execute(
                "INSERT INTO tp_email_otps (id, purpose, email_norm, code_hash, attempts, max_attempts, "
                "client_ip, expires_at, consumed_at, created_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, NULL, ?)",
                (otp_id, purpose, email_norm, _otp_code_hash(purpose, email_norm, code),
                 OTP_MAX_ATTEMPTS, ip_str, now + OTP_TTL_SECONDS, now),
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    send_err = _send_tp_otp_email(recipient, purpose, code)
    if send_err:
        with lock:
            conn = db_fn()
            try:
                conn.execute("BEGIN IMMEDIATE")
                conn.execute("DELETE FROM tp_email_otps WHERE id = ?", (otp_id,))
                conn.execute("COMMIT")
            except BaseException:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
            finally:
                conn.close()
        return send_err

    return 200, {
        "ok": True,
        "maskedEmail": _mask_email(recipient),
        "cooldownSeconds": OTP_COOLDOWN_SECONDS,
        "expiresInSeconds": OTP_TTL_SECONDS,
    }


def auth_reset_password(db_fn, lock, hash_password_fn, data):
    role = str((data or {}).get("role") or "").strip().lower()
    if role not in ("teacher", "student"):
        return 400, {"error": "请指定账号角色（teacher 或 student）"}
    ident = str((data or {}).get("email") or (data or {}).get("identity") or "").strip().lower()
    if role == "student":
        if not _valid_email(ident):
            return 400, {"error": "请输入有效的注册邮箱"}
    elif not ident:
        return 400, {"error": "请填写注册邮箱"}
    new_password = (data or {}).get("newPassword")
    pw_err = _check_password_len(new_password, minimum=MIN_TP_PASSWORD)
    if pw_err:
        return 400, {"error": pw_err}
    email_code = (data or {}).get("emailCode")

    now = time.time()
    salt = secrets.token_bytes(16)
    pw_hash = hash_password_fn(new_password, salt)

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if role == "teacher":
                row = conn.execute("SELECT * FROM tp_teachers WHERE email_norm = ?", (ident,)).fetchone()
                if not row:
                    conn.execute("ROLLBACK")
                    return 404, {"error": "未找到该邮箱对应的教师账号"}
                if row["status"] == "disabled":
                    conn.execute("ROLLBACK")
                    return 403, {"error": "该教师账号已被停用，请联系浣溪管理员"}
                purpose = "teacher_reset"
                target_email_norm = row["email_norm"]
                table = "tp_teachers"
                fail_keys = ("tp_t:" + target_email_norm,)
                audit_role = "tp_teacher"
                audit_type = "tp_teacher"
            else:
                row = conn.execute(
                    "SELECT * FROM tp_students WHERE email_norm = ?",
                    (ident,),
                ).fetchone()
                if not row:
                    conn.execute("ROLLBACK")
                    return 404, {"error": "未找到该邮箱对应的学生账号"}
                purpose = "student_reset"
                target_email_norm = row["email_norm"]
                table = "tp_students"
                fail_keys = ("tp_s:" + row["student_no_norm"], "tp_s:" + target_email_norm)
                audit_role = "tp_student"
                audit_type = "tp_student"

            otp_err = _verify_and_consume_otp(conn, purpose, target_email_norm, email_code, now)
            if otp_err:
                return otp_err

            conn.execute(
                "UPDATE %s SET pw_salt = ?, pw_hash = ?, updated_at = ? WHERE id = ?" % table,
                (salt.hex(), pw_hash, now, row["id"]),
            )
            conn.execute(
                "DELETE FROM tp_sessions WHERE role = ? AND principal_id = ?",
                (role, row["id"]),
            )
            for fk in fail_keys:
                conn.execute("DELETE FROM login_failures WHERE owner_ref = ?", (fk,))
            org_service.audit(
                conn, row["id"], audit_role, None,
                "tp.password.reset", audit_type, row["id"],
            )
            conn.execute("COMMIT")
            return 200, {"ok": True}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def _new_tp_session(conn, role, principal_id, token_digest_fn, now, ttl):
    token = secrets.token_urlsafe(32)
    conn.execute("DELETE FROM tp_sessions WHERE expires_at < ?", (now,))
    conn.execute(
        "INSERT INTO tp_sessions (token_hash, role, principal_id, expires_at, created_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (token_digest_fn(token), role, principal_id, now + ttl, now),
    )
    return token


def _check_lockout(conn, fail_key, now):
    fail = conn.execute(
        "SELECT failures, locked_until FROM login_failures WHERE owner_ref = ?", (fail_key,)
    ).fetchone()
    if fail and float(fail["locked_until"] or 0) > now:
        wait_s = int(float(fail["locked_until"]) - now) + 1
        return 429, {"error": "尝试次数过多，请 %d 秒后再试" % wait_s}
    return None


def _record_login_failure(conn, fail_key, now):
    fail = conn.execute(
        "SELECT failures FROM login_failures WHERE owner_ref = ?", (fail_key,)
    ).fetchone()
    failures = (int(fail["failures"]) if fail else 0) + 1
    locked_until = now + LOCK_SECONDS if failures >= MAX_FAILURES else 0
    stored = 0 if locked_until else failures
    conn.execute(
        "INSERT INTO login_failures (owner_ref, failures, locked_until, updated_at) "
        "VALUES (?, ?, ?, ?) ON CONFLICT(owner_ref) DO UPDATE SET failures = ?, locked_until = ?, updated_at = ?",
        (fail_key, stored, locked_until, now, stored, locked_until, now),
    )


def require_tp_user(db_fn, token_digest_fn, token, expected_role=None):
    if not token:
        raise authz.AuthzError(401, "请先登录")
    conn = db_fn()
    try:
        sess = conn.execute(
            "SELECT role, principal_id, expires_at FROM tp_sessions WHERE token_hash = ?",
            (token_digest_fn(token),),
        ).fetchone()
        if not sess or float(sess["expires_at"]) < time.time():
            raise authz.AuthzError(401, "登录已失效，请重新登录")
        role = sess["role"]
        if expected_role and role != expected_role:
            raise authz.AuthzError(403, "当前账号角色无权访问该接口")
        if role == "teacher":
            row = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (sess["principal_id"],)).fetchone()
            if not row:
                raise authz.AuthzError(401, "教师账号不存在")
            if row["status"] == "disabled":
                raise authz.AuthzError(403, "该教师账号已被停用，请联系浣溪管理员")
            return {"role": "teacher", "id": row["id"], "row": row}
        if role == "student":
            row = conn.execute("SELECT * FROM tp_students WHERE id = ?", (sess["principal_id"],)).fetchone()
            if not row:
                raise authz.AuthzError(401, "学生账号不存在")
            return {"role": "student", "id": row["id"], "row": row}
        raise authz.AuthzError(401, "无效会话")
    finally:
        conn.close()


def get_me(db_fn, token_digest_fn, token):
    user = require_tp_user(db_fn, token_digest_fn, token)
    if user["role"] == "teacher":
        return 200, {"ok": True, "role": "teacher", "teacher": _teacher_dict(user["row"])}
    return 200, {"ok": True, "role": "student", "student": _student_user_dict(user["row"])}


def logout(db_fn, lock, token_digest_fn, token):
    if token:
        with lock:
            conn = db_fn()
            try:
                conn.execute("BEGIN IMMEDIATE")
                conn.execute("DELETE FROM tp_sessions WHERE token_hash = ?", (token_digest_fn(token),))
                conn.execute("COMMIT")
            except BaseException:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()
    return 200, {"ok": True}


def teacher_register(db_fn, lock, hash_password_fn, token_digest_fn, data):
    name = str((data or {}).get("name") or "").strip()
    title = str((data or {}).get("title") or "讲师").strip() or "讲师"
    school = str((data or {}).get("school") or "").strip()
    email = str((data or {}).get("email") or "").strip()
    email_norm = email.lower()
    password = (data or {}).get("password")
    invite_code = str((data or {}).get("inviteCode") or "").strip()
    email_code = (data or {}).get("emailCode")

    required_code = _teacher_invite_code()
    if required_code:
        if not invite_code or not hmac.compare_digest(invite_code, required_code):
            return 403, {"error": "请输入有效的合作教师邀请码"}

    if not name or len(name) > 60:
        return 400, {"error": "请填写有效的教师姓名"}
    if not school or len(school) > 100:
        return 400, {"error": "请填写学校与院系"}
    if not _valid_email(email_norm):
        return 400, {"error": "请输入有效的教学邮箱"}
    pw_err = _check_password_len(password)
    if pw_err:
        return 400, {"error": pw_err}

    now = time.time()
    salt = secrets.token_bytes(16)
    pw_hash = hash_password_fn(password, salt)
    tid = "tpt_" + secrets.token_hex(8)

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT 1 FROM tp_teachers WHERE email_norm = ?", (email_norm,)).fetchone():
                conn.execute("ROLLBACK")
                return 409, {"error": "该邮箱已注册，请直接切换登录"}
            wl = _match_active_whitelist(conn, email_norm, "teacher")
            if _enforce_admission() and not wl:
                conn.execute("ROLLBACK")
                return 403, {"error": "该邮箱不在准入白名单中，请联系浣溪管理员添加邮箱白名单后再注册"}
            if _require_email_otp():
                otp_err = _verify_and_consume_otp(conn, "teacher_register", email_norm, email_code, now)
                if otp_err:
                    return otp_err

            if wl:
                conn.execute(
                    "UPDATE tp_email_whitelist SET activated_at = COALESCE(activated_at, ?), updated_at = ? WHERE id = ?",
                    (now, now, wl["id"]),
                )
            conn.execute(
                "INSERT INTO tp_teachers (id, name, title, school, email, email_norm, pw_salt, pw_hash, "
                "wallet_granted_total, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?)",
                (tid, name, title[:40], school, email, email_norm, salt.hex(), pw_hash, now, now),
            )
            token = _new_tp_session(conn, "teacher", tid, token_digest_fn, now, TEACHER_SESSION_SECONDS)
            row = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (tid,)).fetchone()
            conn.execute("COMMIT")
            return 201, {"ok": True, "token": token, "role": "teacher", "teacher": _teacher_dict(row)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def teacher_login(db_fn, lock, hash_password_fn, token_digest_fn, data):
    email_norm = str((data or {}).get("email") or "").strip().lower()
    password = (data or {}).get("password")
    if not email_norm or not isinstance(password, str) or not password:
        return 401, {"error": "教师邮箱或密码错误"}
    fail_key = "tp_t:" + email_norm
    now = time.time()

    # 1) 无锁短读：校验锁定并取出盐值，关闭连接后再计算 scrypt
    conn = db_fn()
    try:
        locked = _check_lockout(conn, fail_key, now)
        if locked:
            return locked
        row_pre = conn.execute("SELECT pw_salt FROM tp_teachers WHERE email_norm = ?", (email_norm,)).fetchone()
    finally:
        conn.close()

    # 2) 在锁外且不持有任何 DB 连接时计算 scrypt
    salt = bytes.fromhex(row_pre["pw_salt"]) if row_pre else b"\x00" * 16
    candidate = hash_password_fn(password, salt)

    # 3) 短写事务：二次校验锁定与密码哈希，记失败或签发 session
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            locked = _check_lockout(conn, fail_key, now)
            if locked:
                conn.execute("ROLLBACK")
                return locked
            row = conn.execute("SELECT * FROM tp_teachers WHERE email_norm = ?", (email_norm,)).fetchone()
            if not row or not hmac.compare_digest(candidate, row["pw_hash"]):
                _record_login_failure(conn, fail_key, now)
                conn.execute("COMMIT")
                return 401, {"error": "教师邮箱或密码错误"}
            if row["status"] == "disabled":
                conn.execute("ROLLBACK")
                return 403, {"error": "该教师账号已被停用，请联系浣溪管理员"}
            conn.execute("DELETE FROM login_failures WHERE owner_ref = ?", (fail_key,))
            token = _new_tp_session(conn, "teacher", row["id"], token_digest_fn, now, TEACHER_SESSION_SECONDS)
            conn.execute("COMMIT")
            return 200, {"ok": True, "token": token, "role": "teacher", "teacher": _teacher_dict(row)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def student_register(db_fn, lock, hash_password_fn, token_digest_fn, data):
    name = str((data or {}).get("name") or "").strip()
    school = str((data or {}).get("school") or "").strip()
    email = str((data or {}).get("email") or "").strip()
    email_norm = email.lower()
    password = (data or {}).get("password")
    email_code = (data or {}).get("emailCode")

    if not name or len(name) > 60:
        return 400, {"error": "请填写真实姓名"}
    if not school or len(school) > 100:
        return 400, {"error": "请填写学校与院系"}
    if not _valid_email(email_norm):
        return 400, {"error": "请输入有效的注册邮箱"}
    pw_err = _check_password_len(password)
    if pw_err:
        return 400, {"error": pw_err}

    now = time.time()
    salt = secrets.token_bytes(16)
    pw_hash = hash_password_fn(password, salt)
    sid = "tps_" + secrets.token_hex(8)

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute(
                "SELECT 1 FROM tp_students WHERE email_norm = ?",
                (email_norm,),
            ).fetchone():
                conn.execute("ROLLBACK")
                return 409, {"error": "该邮箱已注册，请直接登录"}
            if _enforce_admission():
                roster_rows = conn.execute(
                    "SELECT m.student_name FROM tp_class_members m "
                    "JOIN tp_classes c ON c.id = m.class_id "
                    "WHERE c.lifecycle = 'active' AND m.student_email_norm = ?",
                    (email_norm,),
                ).fetchall()
                if not roster_rows:
                    conn.execute("ROLLBACK")
                    return 403, {"error": "未查询到该邮箱在任何开课班级名单中，请先联系任课教师将您的邮箱导入班级名单后再注册"}
                if (
                    all((r["student_name"] or "").strip() for r in roster_rows)
                    and not any((r["student_name"] or "").strip() == name for r in roster_rows)
                ):
                    conn.execute("ROLLBACK")
                    return 403, {"error": "真实姓名与任课教师导入的班级名单不一致，请核对后重试"}
            if _require_email_otp():
                otp_err = _verify_and_consume_otp(conn, "student_register", email_norm, email_code, now)
                if otp_err:
                    return otp_err

            conn.execute(
                "INSERT INTO tp_students (id, student_no, student_no_norm, name, school, email, email_norm, "
                "pw_salt, pw_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (sid, email_norm, email_norm, name, school, email, email_norm, salt.hex(), pw_hash, now, now),
            )
            conn.execute(
                "UPDATE tp_class_members SET student_name = ?, updated_at = ? "
                "WHERE student_email_norm = ? AND (student_name IS NULL OR student_name = '')",
                (name, now, email_norm),
            )
            token = _new_tp_session(conn, "student", sid, token_digest_fn, now, STUDENT_SESSION_SECONDS)
            row = conn.execute("SELECT * FROM tp_students WHERE id = ?", (sid,)).fetchone()
            conn.execute("COMMIT")
            return 201, {"ok": True, "token": token, "role": "student", "student": _student_user_dict(row)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def student_login(db_fn, lock, hash_password_fn, token_digest_fn, data):
    ident = str((data or {}).get("email") or (data or {}).get("identity") or "").strip().lower()
    password = (data or {}).get("password")
    if not ident or not isinstance(password, str) or not password:
        return 401, {"error": "学生邮箱或密码错误"}
    if not _valid_email(ident):
        return 400, {"error": "请使用注册邮箱登录"}
    fail_key = "tp_s:" + ident
    now = time.time()

    # 1) 无锁短读：校验锁定并取出盐值，关闭连接后再计算 scrypt
    conn = db_fn()
    try:
        locked = _check_lockout(conn, fail_key, now)
        if locked:
            return locked
        row_pre = conn.execute(
            "SELECT pw_salt FROM tp_students WHERE email_norm = ?",
            (ident,),
        ).fetchone()
    finally:
        conn.close()

    # 2) 在锁外且不持有任何 DB 连接时计算 scrypt
    salt = bytes.fromhex(row_pre["pw_salt"]) if row_pre else b"\x00" * 16
    candidate = hash_password_fn(password, salt)

    # 3) 短写事务：二次校验锁定与密码哈希，记失败或签发 session
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            locked = _check_lockout(conn, fail_key, now)
            if locked:
                conn.execute("ROLLBACK")
                return locked
            row = conn.execute(
                "SELECT * FROM tp_students WHERE email_norm = ?",
                (ident,),
            ).fetchone()
            if not row or not hmac.compare_digest(candidate, row["pw_hash"]):
                _record_login_failure(conn, fail_key, now)
                conn.execute("COMMIT")
                return 401, {"error": "学生邮箱或密码错误"}
            conn.execute("DELETE FROM login_failures WHERE owner_ref = ?", (fail_key,))
            token = _new_tp_session(conn, "student", row["id"], token_digest_fn, now, STUDENT_SESSION_SECONDS)
            conn.execute("COMMIT")
            return 200, {"ok": True, "token": token, "role": "student", "student": _student_user_dict(row)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


# ==============================================================================
# 教师端工作台、总池、班级与配额管理
# ==============================================================================

def _require_owned_class(conn, teacher_id, class_id):
    cls_row = conn.execute("SELECT * FROM tp_classes WHERE id = ?", (class_id,)).fetchone()
    if not cls_row:
        raise authz.AuthzError(404, "未找到该教学班级")
    if cls_row["teacher_id"] != teacher_id:
        raise authz.AuthzError(403, "无权访问其他教师的班级资源")
    return cls_row


def teacher_bootstrap(db_fn, relay_db, teacher_user, headers=None):
    tid = teacher_user["id"]
    conn = db_fn()
    try:
        class_rows = conn.execute(
            "SELECT * FROM tp_classes WHERE teacher_id = ? ORDER BY created_at DESC", (tid,)
        ).fetchall()
    finally:
        conn.close()

    _sync_active_class_telemetry(db_fn, relay_db, class_rows)

    conn = db_fn()
    try:
        teacher_row = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (tid,)).fetchone()
        class_rows = conn.execute(
            "SELECT * FROM tp_classes WHERE teacher_id = ? ORDER BY created_at DESC", (tid,)
        ).fetchall()
        pool_stats = _compute_pool_stats(conn, tid)
        classes = []
        for cls_row in class_rows:
            members = conn.execute(
                "SELECT * FROM tp_class_members WHERE class_id = ? ORDER BY created_at ASC, id ASC",
                (cls_row["id"],),
            ).fetchall()
            classes.append(_class_dict(cls_row, stats=_class_stats_from_members(cls_row, members)))

        ledger_rows = conn.execute(
            "SELECT * FROM tp_pool_ledger WHERE teacher_id = ? "
            "AND entry_type NOT IN ('admin_deduct', 'guardrail_pause') "
            "AND delta_tokens != 0 "
            "ORDER BY created_at DESC LIMIT 300",
            (tid,),
        ).fetchall()
        ledger_logs = [
            {
                "id": r["id"],
                "time": _fmt_minute(r["created_at"]),
                "teacherId": r["teacher_id"],
                "type": r["entry_type"],
                "classId": r["class_id"],
                "className": r["class_name"],
                "targetSummary": r["target_summary"],
                "deltaTokens": int(r["delta_tokens"] or 0),
                "operator": r["operator_name"],
                "note": r["note"],
            }
            for r in ledger_rows
        ]
        app_rows = conn.execute(
            "SELECT * FROM tp_quota_applications WHERE teacher_id = ? ORDER BY created_at DESC LIMIT 100",
            (tid,),
        ).fetchall()
        return 200, {
            "teacher": _teacher_dict(teacher_row),
            "poolStats": pool_stats,
            "classes": classes,
            "ledgerLogs": ledger_logs,
            "quotaApplications": [_application_dict(a) for a in app_rows],
            "relayBaseUrl": portal_service.relay_base_url(headers),
            "allowDemoSelfApprove": _allow_demo_self_approve(),
        }
    finally:
        conn.close()


def teacher_apply_pool(db_fn, lock, teacher_user, data):
    tid = teacher_user["id"]
    requested_tokens = _parse_int((data or {}).get("requestedTokens"), "申请追加额度", minimum=100_000, maximum=10_000_000_000)
    reason = str((data or {}).get("reason") or "").strip()
    if not reason or len(reason) > 500:
        return 400, {"error": "请填写 1~500 字的申请用途说明"}
    req_id = str((data or {}).get("requestId") or "").strip()[:64] or None
    now = time.time()
    app_id = "tpa_" + secrets.token_hex(8)

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if req_id:
                existing = conn.execute(
                    "SELECT * FROM tp_quota_applications WHERE teacher_id = ? AND request_id = ?",
                    (tid, req_id),
                ).fetchone()
                if existing:
                    conn.execute("COMMIT")
                    return 200, {"ok": True, "application": _application_dict(existing), "replayed": True}
            conn.execute(
                "INSERT INTO tp_quota_applications (id, teacher_id, requested_tokens, reason, status, request_id, created_at) "
                "VALUES (?, ?, ?, ?, 'pending', ?, ?)",
                (app_id, tid, requested_tokens, reason, req_id, now),
            )
            row = conn.execute("SELECT * FROM tp_quota_applications WHERE id = ?", (app_id,)).fetchone()
            conn.execute("COMMIT")
            return 201, {"ok": True, "application": _application_dict(row)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def teacher_demo_approve_application(db_fn, lock, teacher_user, app_id):
    if not _allow_demo_self_approve():
        return 403, {"error": "当前环境未开启教师演示自批扩容，请等待平台管理员审批"}
    tid = teacher_user["id"]
    now = time.time()
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            app = conn.execute("SELECT * FROM tp_quota_applications WHERE id = ?", (app_id,)).fetchone()
            if not app:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该扩容申请"}
            if app["teacher_id"] != tid:
                conn.execute("ROLLBACK")
                return 403, {"error": "无权操作其他教师的扩容申请"}
            if app["status"] == "approved":
                pool_stats = _compute_pool_stats(conn, tid)
                conn.execute("COMMIT")
                return 200, {"ok": True, "application": _application_dict(app), "poolStats": pool_stats}
            if app["status"] != "pending":
                conn.execute("ROLLBACK")
                return 409, {"error": "该申请已处理"}
            tokens = int(app["requested_tokens"])
            conn.execute(
                "UPDATE tp_quota_applications SET status = 'approved', approved_tokens = ?, "
                "review_note = '演示模式自动审批通过', reviewed_by = ?, reviewed_at = ? WHERE id = ?",
                (tokens, tid, now, app_id),
            )
            conn.execute(
                "UPDATE tp_teachers SET wallet_granted_total = wallet_granted_total + ?, updated_at = ? WHERE id = ?",
                (tokens, now, tid),
            )
            _append_pool_ledger(
                conn, tid, "wallet_approved",
                "总池扩容审批入账（%s）" % app_id, tokens, "演示审批",
                note="%s · 总池入账 +%s Token" % (app["reason"], f"{tokens:,}"),
                now=now,
            )
            updated = conn.execute("SELECT * FROM tp_quota_applications WHERE id = ?", (app_id,)).fetchone()
            pool_stats = _compute_pool_stats(conn, tid)
            conn.execute("COMMIT")
            return 200, {"ok": True, "application": _application_dict(updated), "poolStats": pool_stats}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def _generate_unique_claim_code(conn):
    for _ in range(80):
        code = "".join(secrets.choice(CLAIM_CODE_ALPHABET) for _ in range(6))
        if not conn.execute("SELECT 1 FROM tp_classes WHERE claim_code = ?", (code,)).fetchone():
            return code
    raise RuntimeError("无法生成唯一班级认领码")


def teacher_create_class(db_fn, lock, teacher_user, data):
    tid = teacher_user["id"]
    course_name = str((data or {}).get("courseName") or "").strip()
    class_name = str((data or {}).get("className") or "").strip()
    term_label = str((data or {}).get("termLabel") or (data or {}).get("termTag") or "2026 秋季").strip() or "2026 秋季"
    if not course_name or len(course_name) > 80:
        return 400, {"error": "请填写课程名称（不超过 80 字符）"}
    if not class_name or len(class_name) > 80:
        return 400, {"error": "请填写班级名称（不超过 80 字符）"}
    suggested = _parse_int((data or {}).get("suggestedPerStudent"), "建议人均配额", minimum=1, maximum=1_000_000_000)
    daily_limit = 0
    allowed_models = _normalize_models((data or {}).get("allowedModels"))

    now = time.time()
    cid = "tpc_" + secrets.token_hex(8)
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            claim_code = _generate_unique_claim_code(conn)
            conn.execute(
                "INSERT INTO tp_classes (id, teacher_id, course_name, class_name, term_label, claim_code, "
                "lifecycle, suggested_per_student, daily_limit_per_student, low_balance_warn_pct, "
                "allowed_models_json, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, 15, ?, ?, ?)",
                (cid, tid, course_name, class_name, term_label[:40], claim_code,
                 suggested, daily_limit, json.dumps(allowed_models), now, now),
            )
            cls_row = conn.execute("SELECT * FROM tp_classes WHERE id = ?", (cid,)).fetchone()
            conn.execute("COMMIT")
            return 201, {"ok": True, "cls": _class_dict(cls_row, stats=_class_stats_from_members(cls_row, []))}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def teacher_get_class(db_fn, relay_db, teacher_user, class_id):
    tid = teacher_user["id"]
    conn = db_fn()
    try:
        cls_row = _require_owned_class(conn, tid, class_id)
        members = conn.execute(
            "SELECT * FROM tp_class_members WHERE class_id = ? ORDER BY created_at ASC, id ASC", (class_id,)
        ).fetchall()
    finally:
        conn.close()

    claimed_refs = [m["course_owner_ref"] for m in members if m["status"] != "pending_claim"]
    backfill_hints = {}
    if cls_row["lifecycle"] == "active" and claimed_refs:
        backfill_hints = _heal_missing_member_hints(relay_db, members)
        _telemetry_sync_once(relay_db)
    ctel = _telemetry_get_class(relay_db, claimed_refs) if claimed_refs else {
        "per_owner": {},
        "class_daily_trend_14d": _empty_class_14d_trend(),
        "class_model_usage": {m: 0 for m in SUPPORTED_MODELS},
    }

    # 若仍在开课中，刷新缓存列，保证与汇总口径一致
    if cls_row["lifecycle"] == "active" and claimed_refs:
        per_owner = ctel.get("per_owner") or {}
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            for m in members:
                if m["id"] in backfill_hints:
                    _sql_backfill_member_key_hint(conn, m["id"], backfill_hints[m["id"]])
                ot = per_owner.get(m["course_owner_ref"])
                if ot:
                    _update_member_telemetry_cache(
                        conn, m["id"],
                        ot.get("used_tokens"), ot.get("today_used_tokens"),
                        ot.get("prompt_tokens_total"), ot.get("completion_tokens_total"),
                        ot.get("call_count"), ot.get("last_call_at"),
                    )
            members = conn.execute(
                "SELECT * FROM tp_class_members WHERE class_id = ? ORDER BY created_at ASC, id ASC", (class_id,)
            ).fetchall()
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    # 一次性通过 get_class_telemetry 获取全班成员汇总及各自模型分布（零 N+1 查询）
    per_owner = ctel.get("per_owner") or {}
    roster = []
    agg_models = {m: 0 for m in SUPPORTED_MODELS}
    for m in members:
        mu = None
        if m["status"] != "pending_claim":
            ot = per_owner.get(m["course_owner_ref"]) or {}
            mu = _normalize_model_usage(ot.get("model_usage"))
            for mk in SUPPORTED_MODELS:
                agg_models[mk] += mu[mk]
        roster.append(_member_dict(m, cls_row, model_usage=mu))

    model_usage = ctel.get("class_model_usage") or agg_models
    if cls_row["lifecycle"] == "archived":
        model_usage = agg_models

    stats = _class_stats_from_members(cls_row, members)
    zero_usage = [r for r in roster if r["status"] == "active" and r["usedTokens"] == 0]
    top_consumers = sorted(
        [r for r in roster if r["usedTokens"] > 0],
        key=lambda x: (-x["usedTokens"], x["email"]),
    )[:6]

    return 200, {
        "cls": _class_dict(cls_row, stats=stats),
        "stats": stats,
        "roster": roster,
        "classDailyTrend14d": ctel.get("class_daily_trend_14d") or _empty_class_14d_trend(),
        "modelUsage": _normalize_model_usage(model_usage),
        "zeroUsageStudents": zero_usage,
        "topConsumers": top_consumers,
    }


def _member_quota_logs_formatted(conn, member_id):
    rows = conn.execute(
        "SELECT * FROM tp_member_quota_logs WHERE member_id = ? ORDER BY created_at DESC, id DESC", (member_id,)
    ).fetchall()
    badge_map = {
        "initial_base": "is-info",
        "adjust": "is-approved",
        "lab_reward": "is-active",
        "reclaim": "is-warn",
        "settle_reclaim": "is-archived",
        "guardrail_pause": "is-paused",
    }
    reward_records = []
    quota_adjustments = []
    quota_logs = []
    for r in rows:
        t_str = _fmt_minute(r["created_at"])
        delta = int(r["delta_tokens"] or 0)
        etype = r["entry_type"]
        bcls = badge_map.get(etype, "is-info")
        if etype == "adjust" and delta < 0:
            bcls = "is-warn"
        quota_logs.append({
            "id": r["id"],
            "time": t_str,
            "entryType": etype,
            "typeLabel": r["type_label"],
            "badgeCls": bcls,
            "deltaTokens": delta,
            "reason": r["reason"],
            "operator": r["operator_name"],
        })
        if etype == "lab_reward":
            reward_records.append({
                "id": r["id"],
                "time": t_str,
                "amount": delta,
                "reason": r["reason"],
                "operator": r["operator_name"],
            })
        elif etype in ("adjust", "initial_base", "reclaim", "settle_reclaim"):
            quota_adjustments.append({
                "id": r["id"],
                "time": t_str,
                "typeLabel": r["type_label"],
                "deltaTokens": delta,
                "reason": r["reason"],
                "operator": r["operator_name"],
            })
    return quota_logs, reward_records, quota_adjustments


def teacher_get_member_detail(db_fn, relay_db, teacher_user, class_id, member_id):
    tid = teacher_user["id"]
    conn = db_fn()
    try:
        cls_row = _require_owned_class(conn, tid, class_id)
        member = conn.execute(
            "SELECT * FROM tp_class_members WHERE id = ? AND class_id = ?", (member_id, class_id)
        ).fetchone()
        if not member:
            return 404, {"error": "未找到该班级学生记录"}
        quota_logs, reward_records, quota_adjustments = _member_quota_logs_formatted(conn, member_id)
    finally:
        conn.close()

    if member["status"] == "pending_claim":
        tel = {
            "daily_trend_14d": _empty_14d_trend(),
            "model_usage": {},
            "recent_calls": [],
            "prompt_tokens_total": 0,
            "completion_tokens_total": 0,
            "call_count": 0,
        }
    else:
        if cls_row["lifecycle"] == "active":
            _telemetry_sync_once(relay_db)
        tel = _telemetry_get_course_member(relay_db, member["course_owner_ref"], recent_limit=30)

    mu = _normalize_model_usage(tel.get("model_usage"))
    m_obj = _member_dict(member, cls_row, model_usage=mu)
    return 200, {
        "cls": _class_dict(cls_row),
        "member": m_obj,
        "dailyTrend14d": tel.get("daily_trend_14d") or _empty_14d_trend(),
        "rewardRecords": reward_records,
        "quotaAdjustments": quota_adjustments,
        "quotaLogs": quota_logs,
        "recentCalls": tel.get("recent_calls") or [],
        "modelUsage": mu,
        "promptTokensTotal": int(tel.get("prompt_tokens_total") or m_obj["promptTokensTotal"]),
        "completionTokensTotal": int(tel.get("completion_tokens_total") or m_obj["completionTokensTotal"]),
        "callCount": int(tel.get("call_count") or m_obj["callCount"]),
    }


def _parse_roster_entries(data):
    rows = (data or {}).get("rows")
    raw_text = (data or {}).get("rawText")
    parsed = []
    if isinstance(rows, list) and rows:
        for idx, item in enumerate(rows, 1):
            if not isinstance(item, dict):
                raise ValueError("第 %d 条名单格式不正确" % idx)
            email = str(item.get("email") or "").strip()
            email_norm = email.lower()
            if not _valid_email(email_norm):
                raise ValueError("第 %d 条名单缺少有效邮箱" % idx)
            sname = str(item.get("name") or item.get("studentName") or "").strip()
            if len(sname) > 60:
                raise ValueError("第 %d 条名单姓名不能超过 60 字" % idx)
            parsed.append((email, email_norm, sname))
    elif isinstance(raw_text, str) and raw_text.strip():
        for idx, line in enumerate(raw_text.splitlines(), 1):
            line = line.strip()
            if not line:
                continue
            tokens = [p.strip() for p in re.split(r"[,，;；\t\s]+", line) if p.strip()]
            email_tokens = [(i, tok) for i, tok in enumerate(tokens) if _valid_email(tok.lower())]
            distinct_emails = {tok.lower() for _, tok in email_tokens}
            if len(email_tokens) == 0 or len(distinct_emails) > 1:
                raise ValueError("第 %d 行格式错误，请使用「邮箱,姓名」或每行一个有效邮箱" % idx)
            semail = email_tokens[0][1]
            semail_norm = semail.lower()
            email_indices = {i for i, _ in email_tokens}
            sname = " ".join(tok for i, tok in enumerate(tokens) if i not in email_indices).strip()
            if len(sname) > 60:
                raise ValueError("第 %d 行学生姓名不能超过 60 字" % idx)
            parsed.append((semail, semail_norm, sname))
    if not parsed:
        raise ValueError("请至少输入一名学生的邮箱")
    if len(parsed) > MAX_ROSTER_IMPORT:
        raise ValueError("单次导入不能超过 %d 人" % MAX_ROSTER_IMPORT)
    return parsed


def teacher_import_roster(db_fn, lock, teacher_user, class_id, data):
    tid = teacher_user["id"]
    teacher_name = teacher_user["row"]["name"]
    mode = str((data or {}).get("mode") or "allocate").strip().lower()
    if mode not in ("allocate", "zero"):
        return 400, {"error": "mode 必须为 allocate 或 zero"}
    per_student = 0 if mode == "zero" else _parse_int((data or {}).get("perStudentQuota"), "每人初始基础配额", minimum=1, maximum=1_000_000_000)
    parsed = _parse_roster_entries(data)
    req_id = str((data or {}).get("requestId") or "").strip()[:64] or None
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "已结课或正在归档的班级不可再导入学生"}
            if req_id:
                cached = _check_idempotency(conn, "import:%s:%s:%s" % (tid, class_id, req_id))
                if cached is not None:
                    conn.execute("COMMIT")
                    return 200, cached

            existing_emails = {
                r["student_email_norm"]
                for r in conn.execute(
                    "SELECT student_email_norm FROM tp_class_members WHERE class_id = ? AND student_email_norm != ''",
                    (class_id,),
                ).fetchall()
            }
            seen = set()
            for semail, semail_norm, _sname in parsed:
                if semail_norm in existing_emails or semail_norm in seen:
                    conn.execute("ROLLBACK")
                    return 409, {"error": "邮箱 %s 已存在于班级名单或本次重复" % semail}
                seen.add(semail_norm)

            need_pool = len(parsed) * per_student
            pool_stats = _compute_pool_stats(conn, tid)
            if need_pool > pool_stats["poolAvailable"]:
                conn.execute("ROLLBACK")
                return 409, {
                    "error": "本次共需拨付 %s Token，超出算力总池可用余额（%s）" % (
                        f"{need_pool:,}", f"{pool_stats['poolAvailable']:,}"
                    )
                }

            created_members = []
            for semail, semail_norm, sname in parsed:
                if not sname:
                    stu = conn.execute(
                        "SELECT name FROM tp_students WHERE email_norm = ?", (semail_norm,)
                    ).fetchone()
                    if stu and stu["name"]:
                        sname = str(stu["name"]).strip()
                mid = "tpm_" + secrets.token_hex(8)
                owner_ref = course_owner_ref_of(class_id, semail_norm)
                conn.execute(
                    "INSERT INTO tp_class_members (id, class_id, student_no, student_no_norm, "
                    "student_email, student_email_norm, student_name, "
                    "course_owner_ref, status, base_quota, reward_quota_total, total_quota, created_at, updated_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_claim', ?, 0, ?, ?, ?)",
                    (mid, class_id, semail_norm, semail_norm, semail, semail_norm, sname,
                     owner_ref, per_student, per_student, now, now),
                )
                if per_student > 0:
                    _append_member_quota_log(
                        conn, class_id, mid, "initial_base", "班级初始配额", per_student,
                        "教师导入名单时按 %s Token/人预配基础额度（%s）" % (f"{per_student:,}", cls_row["class_name"]),
                        teacher_name, request_id=req_id, now=now,
                    )
                row = conn.execute("SELECT * FROM tp_class_members WHERE id = ?", (mid,)).fetchone()
                created_members.append(_member_dict(row, cls_row))

            if need_pool > 0:
                names_preview = "、".join((m["name"] or m["email"]) for m in created_members[:3]) + ("等" if len(created_members) > 3 else "")
                _append_pool_ledger(
                    conn, tid, "batch_alloc",
                    "导入并拨付 %d 名学生（%s）" % (len(parsed), names_preview),
                    -need_pool, teacher_name,
                    note="从算力总池按 %s/人实发拨付基础额度，班级码 %s" % (f"{per_student:,}", cls_row["claim_code"]),
                    class_id=class_id, class_name=cls_row["class_name"], request_id=req_id, now=now,
                )

            new_pool = _compute_pool_stats(conn, tid)
            resp = {
                "ok": True,
                "importedCount": len(created_members),
                "totalCost": need_pool,
                "poolStats": new_pool,
                "members": created_members,
            }
            if req_id:
                _save_idempotency(conn, "import:%s:%s:%s" % (tid, class_id, req_id), resp, now)
            conn.execute("COMMIT")
            return 200, resp
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def _refresh_member_real_used(relay_db, member):
    if member["status"] in ("active", "paused"):
        try:
            res = _relay_sync_owner_quota(
                relay_db,
                member["course_owner_ref"],
                int(member["total_quota"] or 0),
                desired_enabled=(member["status"] == "active"),
            )
            return max(int(member["used_tokens_cached"] or 0), int(res.get("total_used") or 0))
        except Exception:
            pass
    return int(member["used_tokens_cached"] or 0)


def teacher_batch_align(db_fn, lock, relay_db, teacher_user, class_id, data):
    tid = teacher_user["id"]
    teacher_name = teacher_user["row"]["name"]
    target_base = _parse_int((data or {}).get("targetBase"), "基础配额基准", minimum=1, maximum=1_000_000_000)
    member_ids = (data or {}).get("memberIds")
    req_id = str((data or {}).get("requestId") or "").strip()[:64] or None
    now = time.time()

    # 在锁外先读取各已认领成员在 Relay 的实时消耗，防低估已用导致超扣
    conn = db_fn()
    try:
        cls_row = _require_owned_class(conn, tid, class_id)
        if cls_row["lifecycle"] != "active":
            return 409, {"error": "已结课或正在归档的班级不可调整额度"}
        members = conn.execute("SELECT * FROM tp_class_members WHERE class_id = ?", (class_id,)).fetchall()
    finally:
        conn.close()

    real_used_map = {}
    for m in members:
        if member_ids and m["id"] not in member_ids:
            continue
        real_used_map[m["id"]] = _refresh_member_real_used(relay_db, m)

    sync_targets = []
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "已结课或正在归档的班级不可调整额度"}
            if req_id:
                cached = _check_idempotency(conn, "batch_align:%s:%s:%s" % (tid, class_id, req_id))
                if cached is not None:
                    conn.execute("COMMIT")
                    return 200, cached

            members = conn.execute("SELECT * FROM tp_class_members WHERE class_id = ?", (class_id,)).fetchall()
            target_set = set(member_ids) if isinstance(member_ids, list) and member_ids else None
            affected = []
            net_delta = 0
            for m in members:
                if target_set is not None and m["id"] not in target_set:
                    continue
                real_used = real_used_map.get(m["id"], int(m["used_tokens_cached"] or 0))
                reward_total = int(m["reward_quota_total"] or 0)
                cur_base = int(m["base_quota"] or 0)
                if target_base + reward_total >= real_used and target_base != cur_base:
                    delta = target_base - cur_base
                    net_delta += delta
                    affected.append((m, delta, reward_total, real_used))
                elif m["status"] in ("active", "paused") and not m["api_key_masked"]:
                    sync_targets.append((
                        m["id"], m["course_owner_ref"], cur_base + reward_total,
                        m["status"] == "active", m["api_key_masked"],
                    ))

            pool_stats = _compute_pool_stats(conn, tid)
            if net_delta > pool_stats["poolAvailable"]:
                conn.execute("ROLLBACK")
                return 409, {
                    "error": "净增拨付 %s 超出算力总池可用余额（%s Token）" % (
                        f"{net_delta:,}", f"{pool_stats['poolAvailable']:,}"
                    )
                }

            for m, delta, reward_total, real_used in affected:
                new_total = target_base + reward_total
                conn.execute(
                    "UPDATE tp_class_members SET base_quota = ?, total_quota = ?, used_tokens_cached = ?, updated_at = ? WHERE id = ?",
                    (target_base, new_total, real_used, now, m["id"]),
                )
                _append_member_quota_log(
                    conn, class_id, m["id"], "adjust", "教师额度调整", delta,
                    "教师按基准批量对齐配额至 %s Token" % f"{target_base:,}",
                    teacher_name, request_id=req_id, now=now,
                )
                if m["status"] in ("active", "paused"):
                    sync_targets.append((
                        m["id"], m["course_owner_ref"], new_total, m["status"] == "active", m["api_key_masked"],
                    ))

            if affected and net_delta != 0:
                _append_pool_ledger(
                    conn, tid, "batch_alloc" if net_delta > 0 else "quota_refund",
                    "按基准批量对齐 %d 名学生" % len(affected),
                    -net_delta, teacher_name,
                    note="统一对齐配额至 %s Token" % f"{target_base:,}",
                    class_id=class_id, class_name=cls_row["class_name"], request_id=req_id, now=now,
                )

            new_pool = _compute_pool_stats(conn, tid)
            resp = {"ok": True, "updatedCount": len(affected), "netDelta": net_delta, "poolStats": new_pool}
            if req_id:
                _save_idempotency(conn, "batch_align:%s:%s:%s" % (tid, class_id, req_id), resp, now)
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    for member_id, owner_ref, total_q, desired_enabled, existing_masked in sync_targets:
        sres = _relay_sync_owner_quota(relay_db, owner_ref, total_q, desired_enabled=desired_enabled)
        if not existing_masked:
            _backfill_member_key_hint(
                db_fn, relay_db, member_id, owner_ref, lock=lock, hint=(sres or {}).get("key_hint"),
            )
    return 200, resp


def teacher_lab_reward(db_fn, lock, relay_db, teacher_user, class_id, data):
    tid = teacher_user["id"]
    teacher_name = teacher_user["row"]["name"]
    raw_ids = (data or {}).get("memberIds")
    if not isinstance(raw_ids, list) or not raw_ids:
        return 400, {"error": "请至少选择 1 名学生"}
    target_ids = list(dict.fromkeys(str(x).strip() for x in raw_ids if str(x).strip()))
    if not target_ids:
        return 400, {"error": "请至少选择 1 名学生"}
    reward_tokens = _parse_int((data or {}).get("rewardTokens"), "追加配额额度", minimum=1, maximum=1_000_000_000)
    reason = str((data or {}).get("reason") or "").strip() or "教师批量追加配额"
    if len(reason) > 300:
        return 400, {"error": "追加备注不能超过 300 字"}
    req_id = str((data or {}).get("requestId") or "").strip()[:64] or None
    now = time.time()

    sync_targets = []
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "已结课或正在归档的班级不可追加配额"}
            if req_id:
                cached = _check_idempotency(conn, "lab_reward:%s:%s:%s" % (tid, class_id, req_id))
                if cached is not None:
                    conn.execute("COMMIT")
                    return 200, cached

            placeholders = ",".join("?" for _ in target_ids)
            rows = conn.execute(
                "SELECT * FROM tp_class_members WHERE class_id = ? AND id IN (%s)" % placeholders,
                tuple([class_id] + target_ids),
            ).fetchall()
            if len(rows) != len(target_ids):
                conn.execute("ROLLBACK")
                return 404, {"error": "部分目标学生不属于该班级或不存在"}

            total_cost = len(rows) * reward_tokens
            pool_stats = _compute_pool_stats(conn, tid)
            if total_cost > pool_stats["poolAvailable"]:
                conn.execute("ROLLBACK")
                return 409, {
                    "error": "追加总额 %s 超出算力总池可用余额（%s Token）" % (
                        f"{total_cost:,}", f"{pool_stats['poolAvailable']:,}"
                    )
                }

            names = []
            for m in rows:
                new_reward = int(m["reward_quota_total"] or 0) + reward_tokens
                new_total = int(m["base_quota"] or 0) + new_reward
                conn.execute(
                    "UPDATE tp_class_members SET reward_quota_total = ?, total_quota = ?, updated_at = ? WHERE id = ?",
                    (new_reward, new_total, now, m["id"]),
                )
                _append_member_quota_log(
                    conn, class_id, m["id"], "lab_reward", "批量追加配额", reward_tokens,
                    reason, teacher_name, request_id=req_id, now=now,
                )
                names.append(m["student_name"])
                if m["status"] in ("active", "paused"):
                    sync_targets.append((
                        m["id"], m["course_owner_ref"], new_total, m["status"] == "active", m["api_key_masked"],
                    ))

            summary_names = "、".join(names[:3]) + (" 等" if len(names) > 3 else "")
            _append_pool_ledger(
                conn, tid, "lab_reward",
                "%s（%d 人）" % (summary_names, len(names)),
                -total_cost, teacher_name,
                note="%s，每人 +%s" % (reason, f"{reward_tokens:,}"),
                class_id=class_id, class_name=cls_row["class_name"], request_id=req_id, now=now,
            )

            new_pool = _compute_pool_stats(conn, tid)
            resp = {"ok": True, "rewardedCount": len(rows), "totalCost": total_cost, "poolStats": new_pool}
            if req_id:
                _save_idempotency(conn, "lab_reward:%s:%s:%s" % (tid, class_id, req_id), resp, now)
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    for member_id, owner_ref, total_q, desired_enabled, existing_masked in sync_targets:
        sres = _relay_sync_owner_quota(relay_db, owner_ref, total_q, desired_enabled=desired_enabled)
        if not existing_masked:
            _backfill_member_key_hint(
                db_fn, relay_db, member_id, owner_ref, lock=lock, hint=(sres or {}).get("key_hint"),
            )
    return 200, resp


def teacher_adjust_member(db_fn, lock, relay_db, teacher_user, class_id, member_id, data):
    tid = teacher_user["id"]
    teacher_name = teacher_user["row"]["name"]
    raw_new_total = (data or {}).get("newTotalQuota")
    use_total_mode = raw_new_total is not None
    if use_total_mode:
        target_total = _parse_int(raw_new_total, "调整后总配额", minimum=0, maximum=5_000_000_000)
    else:
        new_base = _parse_int((data or {}).get("newBaseQuota"), "新基础配额", minimum=0, maximum=1_000_000_000)
    custom_reason = str((data or {}).get("reason") or "").strip()[:300]
    req_id = str((data or {}).get("requestId") or "").strip()[:64] or None
    now = time.time()

    conn = db_fn()
    try:
        cls_row = _require_owned_class(conn, tid, class_id)
        if cls_row["lifecycle"] != "active":
            return 409, {"error": "已结课或正在归档的班级不可调整配额"}
        m_pre = conn.execute(
            "SELECT * FROM tp_class_members WHERE id = ? AND class_id = ?", (member_id, class_id)
        ).fetchone()
        if not m_pre:
            return 404, {"error": "未找到该班级学生记录"}
    finally:
        conn.close()

    real_used = _refresh_member_real_used(relay_db, m_pre)
    sync_target = None

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "已结课或正在归档的班级不可调整配额"}
            if req_id:
                cached = _check_idempotency(conn, "adjust:%s:%s:%s" % (tid, member_id, req_id))
                if cached is not None:
                    conn.execute("COMMIT")
                    return 200, cached

            m = conn.execute(
                "SELECT * FROM tp_class_members WHERE id = ? AND class_id = ?", (member_id, class_id)
            ).fetchone()
            if not m:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该班级学生记录"}

            if use_total_mode:
                cur_total = int(m["total_quota"] or 0)
                new_total = target_total
                delta = target_total - cur_total
            else:
                reward_total = int(m["reward_quota_total"] or 0)
                new_total = new_base + reward_total
                delta = new_base - int(m["base_quota"] or 0)

            if new_total < real_used:
                conn.execute("ROLLBACK")
                return 400, {
                    "error": "调整后总额（%s）不能低于该生累计已消耗量（%s）" % (
                        f"{new_total:,}", f"{real_used:,}"
                    )
                }

            pool_stats = _compute_pool_stats(conn, tid)
            if delta > pool_stats["poolAvailable"]:
                conn.execute("ROLLBACK")
                return 409, {
                    "error": "增加额度 %s 超出算力总池可用余额（%s Token）" % (
                        f"{delta:,}", f"{pool_stats['poolAvailable']:,}"
                    )
                }

            if use_total_mode:
                conn.execute(
                    "UPDATE tp_class_members SET base_quota = ?, reward_quota_total = 0, total_quota = ?, used_tokens_cached = ?, updated_at = ? WHERE id = ?",
                    (target_total, target_total, real_used, now, member_id),
                )
                inc_prefix = "任课教师增拨配额 +"
                inc_note = "从算力总池增拨配额 +%s（调整后总配额 %s）" % (f"{delta:,}", f"{target_total:,}")
                dec_note = "调减学生未消耗配额退回总池 +%s（调整后总配额 %s）" % (f"{abs(delta):,}", f"{target_total:,}")
            else:
                conn.execute(
                    "UPDATE tp_class_members SET base_quota = ?, total_quota = ?, used_tokens_cached = ?, updated_at = ? WHERE id = ?",
                    (new_base, new_total, real_used, now, member_id),
                )
                inc_prefix = "任课教师增拨基础配额 +"
                inc_note = "从算力总池增拨基础配额 +%s（调整后基础 %s）" % (f"{delta:,}", f"{new_base:,}")
                dec_note = "调减未消耗基础配额，差额 +%s 退回算力总池" % f"{abs(delta):,}"

            if delta != 0:
                reason = custom_reason or (
                    (inc_prefix if delta > 0 else "任课教师调减未消耗配额 -") + f"{abs(delta):,}"
                )
                _append_member_quota_log(
                    conn, class_id, member_id, "adjust", "教师额度调整", delta,
                    reason, teacher_name, request_id=req_id, now=now,
                )
                if delta > 0:
                    _append_pool_ledger(
                        conn, tid, "single_adjust",
                        "%s（%s）" % (m["student_name"] or _member_email_of(m), _member_email_of(m) or m["student_no"]),
                        -delta, teacher_name,
                        note=inc_note,
                        class_id=class_id, class_name=cls_row["class_name"], request_id=req_id, now=now,
                    )
                else:
                    _append_pool_ledger(
                        conn, tid, "quota_refund",
                        "%s（%s · 调减退回）" % (m["student_name"] or _member_email_of(m), _member_email_of(m) or m["student_no"]),
                        abs(delta), teacher_name,
                        note=dec_note,
                        class_id=class_id, class_name=cls_row["class_name"], request_id=req_id, now=now,
                    )

            if m["status"] in ("active", "paused"):
                sync_target = (
                    m["id"], m["course_owner_ref"], new_total, m["status"] == "active", m["api_key_masked"],
                )
            updated_m = conn.execute("SELECT * FROM tp_class_members WHERE id = ?", (member_id,)).fetchone()
            new_pool = _compute_pool_stats(conn, tid)
            resp = {"ok": True, "member": _member_dict(updated_m, cls_row), "poolStats": new_pool}
            if req_id:
                _save_idempotency(conn, "adjust:%s:%s:%s" % (tid, member_id, req_id), resp, now)
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    if sync_target:
        m_id, owner_ref, total_q, desired_enabled, existing_masked = sync_target
        sres = _relay_sync_owner_quota(relay_db, owner_ref, total_q, desired_enabled=desired_enabled)
        if not existing_masked:
            hint = _backfill_member_key_hint(
                db_fn, relay_db, m_id, owner_ref, lock=lock, hint=(sres or {}).get("key_hint"),
            )
            if hint:
                resp["member"]["apiKeyMasked"] = hint
    return 200, resp


def teacher_reclaim_unclaimed(db_fn, lock, teacher_user, class_id, member_id, data):
    tid = teacher_user["id"]
    teacher_name = teacher_user["row"]["name"]
    mode = str((data or {}).get("mode") or "zero").strip().lower()
    if mode not in ("zero", "remove"):
        return 400, {"error": "mode 必须为 zero 或 remove"}
    req_id = str((data or {}).get("requestId") or "").strip()[:64] or None
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "已结课或正在归档的班级不可操作"}
            if req_id:
                cached = _check_idempotency(conn, "reclaim:%s:%s:%s" % (tid, member_id, req_id))
                if cached is not None:
                    conn.execute("COMMIT")
                    return 200, cached

            m = conn.execute(
                "SELECT * FROM tp_class_members WHERE id = ? AND class_id = ?", (member_id, class_id)
            ).fetchone()
            if not m:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该班级学生记录"}
            if m["status"] != "pending_claim":
                conn.execute("ROLLBACK")
                return 409, {"error": "仅待认领状态的学生可执行撤回未认领配额"}

            refund = int(m["total_quota"] or 0)
            if refund > 0:
                _append_pool_ledger(
                    conn, tid, "quota_refund",
                    "%s（%s · 待认领撤回）" % (m["student_name"] or _member_email_of(m), _member_email_of(m) or m["student_no"]),
                    refund, teacher_name,
                    note="%s退回算力总池 +%s" % (
                        "撤回配额并移出名单，" if mode == "remove" else "撤回配额并保留名单，",
                        f"{refund:,}",
                    ),
                    class_id=class_id, class_name=cls_row["class_name"], request_id=req_id, now=now,
                )

            if mode == "remove":
                conn.execute("DELETE FROM tp_member_quota_logs WHERE member_id = ?", (member_id,))
                conn.execute("DELETE FROM tp_class_members WHERE id = ?", (member_id,))
            else:
                conn.execute(
                    "UPDATE tp_class_members SET base_quota = 0, reward_quota_total = 0, total_quota = 0, updated_at = ? WHERE id = ?",
                    (now, member_id),
                )
                if refund > 0:
                    _append_member_quota_log(
                        conn, class_id, member_id, "reclaim", "撤回配额", -refund,
                        "教师撤回未认领配额退回算力总池", teacher_name, request_id=req_id, now=now,
                    )

            new_pool = _compute_pool_stats(conn, tid)
            resp = {"ok": True, "refunded": refund, "mode": mode, "poolStats": new_pool}
            if req_id:
                _save_idempotency(conn, "reclaim:%s:%s:%s" % (tid, member_id, req_id), resp, now)
            conn.execute("COMMIT")
            return 200, resp
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def teacher_toggle_pause(db_fn, lock, relay_db, teacher_user, class_id, member_id):
    tid = teacher_user["id"]
    teacher_name = teacher_user["row"]["name"]
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "已结课或正在归档的班级不可切换 Key 状态"}
            m = conn.execute(
                "SELECT * FROM tp_class_members WHERE id = ? AND class_id = ?", (member_id, class_id)
            ).fetchone()
            if not m:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该班级学生记录"}
            if m["status"] == "pending_claim":
                conn.execute("ROLLBACK")
                return 409, {"error": "该生尚未认领激活，请使用撤回配额"}
            if m["status"] == "archived":
                conn.execute("ROLLBACK")
                return 409, {"error": "该生已结课归档"}

            if m["status"] == "active":
                new_status = "paused"
                new_reason = "manual"
                note = "教师手动暂停该生本课专属 API Key"
            else:
                new_status = "active"
                new_reason = None
                note = "教师核实后恢复该生本课专属 API Key"

            conn.execute(
                "UPDATE tp_class_members SET status = ?, pause_reason = ?, updated_at = ? WHERE id = ?",
                (new_status, new_reason, now, member_id),
            )
            org_service.audit(
                conn, tid, "tp_teacher", None,
                "tp.member.pause" if new_status == "paused" else "tp.member.resume",
                "tp_class_member", member_id,
                metadata={
                    "classId": class_id,
                    "studentEmail": _member_email_of(m) or m["student_no"],
                    "studentName": m["student_name"],
                    "status": new_status,
                    "pauseReason": new_reason,
                    "note": note,
                },
            )
            updated_m = conn.execute("SELECT * FROM tp_class_members WHERE id = ?", (member_id,)).fetchone()
            owner_ref = m["course_owner_ref"]
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    _relay_set_owner_key_status(relay_db, owner_ref, new_status == "active")
    return 200, {
        "ok": True,
        "status": new_status,
        "pauseReason": new_reason,
        "member": _member_dict(updated_m, cls_row),
    }


def teacher_update_guardrails(db_fn, lock, relay_db, teacher_user, class_id, data):
    tid = teacher_user["id"]
    daily_limit = 0
    warn_pct = _parse_int((data or {}).get("lowBalanceWarnPct", 15), "低余量预警阈值", minimum=5, maximum=50)
    allowed_models = _normalize_models((data or {}).get("allowedModels"))
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "已结课或正在归档的班级配置只读"}
            conn.execute(
                "UPDATE tp_classes SET daily_limit_per_student = ?, low_balance_warn_pct = ?, "
                "allowed_models_json = ?, updated_at = ? WHERE id = ?",
                (daily_limit, warn_pct, json.dumps(allowed_models), now, class_id),
            )
            claimed_refs = [
                r["course_owner_ref"]
                for r in conn.execute(
                    "SELECT course_owner_ref FROM tp_class_members WHERE class_id = ? AND status IN ('active', 'paused')",
                    (class_id,),
                ).fetchall()
            ]
            updated_cls = conn.execute("SELECT * FROM tp_classes WHERE id = ?", (class_id,)).fetchone()
            members = conn.execute("SELECT * FROM tp_class_members WHERE class_id = ?", (class_id,)).fetchall()
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    for owner_ref in claimed_refs:
        _relay_update_owner_models(relay_db, owner_ref, allowed_models)
    return 200, {"ok": True, "cls": _class_dict(updated_cls, stats=_class_stats_from_members(updated_cls, members))}


def teacher_archive_settle(db_fn, lock, relay_db, teacher_user, class_id, data=None):
    tid = teacher_user["id"]
    teacher_name = teacher_user["row"]["name"]
    req_id = str((data or {}).get("requestId") or "").strip()[:64] or None
    now = time.time()

    # 第 1 步：在锁内抢占进入 archiving 中间态，阻断并发新认领/轮换/调额并收集成员快照
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] == "archived":
                members = conn.execute("SELECT * FROM tp_class_members WHERE class_id = ?", (class_id,)).fetchall()
                pool_stats = _compute_pool_stats(conn, tid)
                conn.execute("COMMIT")
                return 200, {
                    "ok": True,
                    "alreadyArchived": True,
                    "reclaimedTotal": int(cls_row["reclaimed_on_archive"] or 0),
                    "originalAllocated": int(cls_row["orig_allocated_snapshot"] or 0),
                    "cls": _class_dict(cls_row, stats=_class_stats_from_members(cls_row, members)),
                    "poolStats": pool_stats,
                }
            if cls_row["lifecycle"] not in ("active", "archiving"):
                conn.execute("ROLLBACK")
                return 409, {"error": "当前班级状态不可结课归档"}
            if cls_row["lifecycle"] == "active":
                conn.execute(
                    "UPDATE tp_classes SET lifecycle = 'archiving', updated_at = ? WHERE id = ?",
                    (now, class_id),
                )
            members = conn.execute("SELECT * FROM tp_class_members WHERE class_id = ?", (class_id,)).fetchall()
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    # 第 2 步：触发遥测同步，并在锁外逐个读取最终用量 + 软删除 New-API Key
    _telemetry_sync_once(relay_db, force=True)
    real_used_by_member = {}
    for m in members:
        if m["status"] in ("active", "paused"):
            res = _relay_revoke_and_archive_owner(
                relay_db, m["course_owner_ref"], fallback_used=int(m["used_tokens_cached"] or 0)
            )
            real_used_by_member[m["id"]] = max(0, int(res.get("total_used") or 0))
        else:
            real_used_by_member[m["id"]] = 0

    # 第 3 步：事务内收敛 total_quota = settled_used，保证 4 项资金恒等式与流水代数和严格相等
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = _require_owned_class(conn, tid, class_id)
            if cls_row["lifecycle"] == "archived":
                members = conn.execute("SELECT * FROM tp_class_members WHERE class_id = ?", (class_id,)).fetchall()
                pool_stats = _compute_pool_stats(conn, tid)
                conn.execute("COMMIT")
                return 200, {
                    "ok": True,
                    "alreadyArchived": True,
                    "reclaimedTotal": int(cls_row["reclaimed_on_archive"] or 0),
                    "originalAllocated": int(cls_row["orig_allocated_snapshot"] or 0),
                    "cls": _class_dict(cls_row, stats=_class_stats_from_members(cls_row, members)),
                    "poolStats": pool_stats,
                }

            members = conn.execute("SELECT * FROM tp_class_members WHERE class_id = ?", (class_id,)).fetchall()
            total_orig = 0
            total_reclaimed = 0
            total_real_used = 0
            for m in members:
                orig_total = int(m["total_quota"] or 0)
                real_used = max(0, int(real_used_by_member.get(m["id"], int(m["used_tokens_cached"] or 0))))
                reclaimed = max(0, orig_total - real_used)
                settled_used = orig_total - reclaimed  # min(orig_total, real_used)
                total_orig += orig_total
                total_reclaimed += reclaimed
                total_real_used += real_used

                conn.execute(
                    "UPDATE tp_class_members SET orig_total_snapshot = ?, reclaimed_quota = ?, "
                    "total_quota = ?, used_tokens_cached = ?, today_used_cached = 0, "
                    "status = 'archived', pause_reason = NULL, updated_at = ? WHERE id = ?",
                    (orig_total, reclaimed, settled_used, real_used, now, m["id"]),
                )
                if reclaimed > 0:
                    _append_member_quota_log(
                        conn, class_id, m["id"], "settle_reclaim", "结课余量回收", -reclaimed,
                        "课程结课归档，未消耗余量退回教师算力总池", teacher_name, request_id=req_id, now=now,
                    )

            conn.execute(
                "UPDATE tp_classes SET lifecycle = 'archived', archived_at = ?, "
                "orig_allocated_snapshot = ?, reclaimed_on_archive = ?, updated_at = ? WHERE id = ?",
                (now, total_orig, total_reclaimed, now, class_id),
            )
            _append_pool_ledger(
                conn, tid, "class_settle_reclaim",
                "结课归档余量回收（%d 人 · 停用 Key）" % len(members),
                total_reclaimed, teacher_name,
                note="%s结课：原拨 %s，实际消耗 %s，未消耗余量 +%s 全额回收到总池" % (
                    cls_row["course_name"], f"{total_orig:,}", f"{total_real_used:,}", f"{total_reclaimed:,}"
                ),
                class_id=class_id, class_name=cls_row["class_name"], request_id=req_id, now=now,
            )
            updated_cls = conn.execute("SELECT * FROM tp_classes WHERE id = ?", (class_id,)).fetchone()
            updated_members = conn.execute("SELECT * FROM tp_class_members WHERE class_id = ?", (class_id,)).fetchall()
            pool_stats = _compute_pool_stats(conn, tid)
            conn.execute("COMMIT")
            return 200, {
                "ok": True,
                "reclaimedTotal": total_reclaimed,
                "originalAllocated": total_orig,
                "consumedTotal": total_real_used,
                "cls": _class_dict(updated_cls, stats=_class_stats_from_members(updated_cls, updated_members)),
                "poolStats": pool_stats,
            }
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def _member_status_label(member):
    status = str(member["status"] or "")
    if status == "pending_claim":
        return "待配发 0 额度" if int(member["total_quota"] or 0) <= 0 else "待认领"
    if status == "active":
        return "已认领活跃"
    if status == "paused":
        return "已暂停"
    if status == "archived":
        return "已结课停用"
    return status


def teacher_export_class_csv(db_fn, teacher_user, class_id):
    tid = teacher_user["id"]
    conn = db_fn()
    try:
        cls_row = _require_owned_class(conn, tid, class_id)
        members = conn.execute(
            "SELECT * FROM tp_class_members WHERE class_id = ? ORDER BY created_at ASC, id ASC", (class_id,)
        ).fetchall()
    finally:
        conn.close()

    rows = [["班级", "姓名", "邮箱", "状态", "总配额", "累计已消耗", "今日消耗", "剩余可用额度", "调用次数", "结课回收余量"]]
    for m in members:
        total_q = int(m["total_quota"] or 0)
        used_q = int(m["used_tokens_cached"] or 0)
        rows.append([
            cls_row["class_name"], m["student_name"] or "", _member_email_of(m), _member_status_label(m),
            total_q, used_q, int(m["today_used_cached"] or 0), max(0, total_q - used_q),
            int(m["call_count_cached"] or 0), int(m["reclaimed_quota"] or 0),
        ])
    filename = "%s-token-usage.csv" % cls_row["claim_code"]
    return _make_csv(rows), filename


_LEDGER_TYPE_LABELS = {
    "admin_grant": "平台发放",
    "trial_grant": "历史入账",
    "wallet_approved": "扩容入账",
    "batch_alloc": "班级拨款",
    "single_adjust": "单人增拨",
    "lab_reward": "批量追加",
    "quota_refund": "撤回/调减退回",
    "class_settle_reclaim": "结课余量回收",
}


def teacher_export_ledger_csv(db_fn, teacher_user):
    tid = teacher_user["id"]
    conn = db_fn()
    try:
        logs = conn.execute(
            "SELECT * FROM tp_pool_ledger WHERE teacher_id = ? "
            "AND entry_type NOT IN ('admin_deduct', 'guardrail_pause') "
            "AND delta_tokens != 0 "
            "ORDER BY created_at DESC",
            (tid,),
        ).fetchall()
    finally:
        conn.close()

    rows = [["时间", "收支方向", "流水类型", "所属班级/总池", "涉及对象", "总池变动(Token)", "操作人", "备注"]]
    for r in logs:
        delta = int(r["delta_tokens"] or 0)
        direction = "总池收入" if delta > 0 else "总池支出"
        etype = r["entry_type"] or ""
        type_label = _LEDGER_TYPE_LABELS.get(etype, etype)
        rows.append([
            _fmt_minute(r["created_at"]), direction, type_label, r["class_name"],
            r["target_summary"], delta, r["operator_name"], r["note"],
        ])
    return _make_csv(rows), "tp-pool-ledger.csv"


# ==============================================================================
# 学生端：实名认领、单课工作台、按需取明文、安全轮换
# ==============================================================================

def student_bootstrap(db_fn, relay_db, student_user, headers=None):
    srow = student_user["row"]
    sid = srow["id"]
    email_norm = srow["email_norm"]

    conn = db_fn()
    try:
        claimed_rows = conn.execute(
            "SELECT m.*, c.course_name, c.class_name, c.term_label, c.claim_code, c.lifecycle, "
            "c.daily_limit_per_student, c.low_balance_warn_pct, c.allowed_models_json, c.archived_at, "
            "t.name AS teacher_name, t.title AS teacher_title "
            "FROM tp_class_members m "
            "JOIN tp_classes c ON c.id = m.class_id "
            "JOIN tp_teachers t ON t.id = c.teacher_id "
            "WHERE m.student_user_id = ? AND m.status != 'pending_claim' "
            "ORDER BY m.claimed_at DESC, m.created_at DESC",
            (sid,),
        ).fetchall()
        pending_rows = conn.execute(
            "SELECT m.*, c.course_name, c.class_name, c.term_label, c.claim_code, c.lifecycle, "
            "c.daily_limit_per_student, c.low_balance_warn_pct, c.allowed_models_json, "
            "t.name AS teacher_name, t.title AS teacher_title "
            "FROM tp_class_members m "
            "JOIN tp_classes c ON c.id = m.class_id "
            "JOIN tp_teachers t ON t.id = c.teacher_id "
            "WHERE c.lifecycle = 'active' AND m.status = 'pending_claim' "
            "AND m.student_email_norm = ? "
            "ORDER BY m.created_at DESC",
            (email_norm,),
        ).fetchall()
    finally:
        conn.close()

    # 刷新学生已认领且未归档课程的实时遥测缓存（并按需自愈/回填缺失的密钥掩码）
    active_claimed = [r for r in claimed_rows if r["lifecycle"] == "active" and r["status"] in ("active", "paused")]
    active_refs = [r["course_owner_ref"] for r in active_claimed]
    if active_refs:
        backfill_hints = _heal_missing_member_hints(relay_db, active_claimed)
        _telemetry_sync_once(relay_db)
        tel_map = (_telemetry_get_class(relay_db, active_refs).get("per_owner") or {})
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            for r in claimed_rows:
                if r["id"] in backfill_hints:
                    _sql_backfill_member_key_hint(conn, r["id"], backfill_hints[r["id"]])
                ot = tel_map.get(r["course_owner_ref"])
                if ot and r["lifecycle"] == "active":
                    _update_member_telemetry_cache(
                        conn, r["id"],
                        ot.get("used_tokens"), ot.get("today_used_tokens"),
                        ot.get("prompt_tokens_total"), ot.get("completion_tokens_total"),
                        ot.get("call_count"), ot.get("last_call_at"),
                    )
            claimed_rows = conn.execute(
                "SELECT m.*, c.course_name, c.class_name, c.term_label, c.claim_code, c.lifecycle, "
                "c.daily_limit_per_student, c.low_balance_warn_pct, c.allowed_models_json, c.archived_at, "
                "t.name AS teacher_name, t.title AS teacher_title "
                "FROM tp_class_members m "
                "JOIN tp_classes c ON c.id = m.class_id "
                "JOIN tp_teachers t ON t.id = c.teacher_id "
                "WHERE m.student_user_id = ? AND m.status != 'pending_claim' "
                "ORDER BY m.claimed_at DESC, m.created_at DESC",
                (sid,),
            ).fetchall()
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    claimed_courses = []
    for r in claimed_rows:
        m_obj = _member_dict(r)
        claimed_courses.append({
            "classId": r["class_id"],
            "courseName": r["course_name"],
            "className": r["class_name"],
            "termLabel": r["term_label"],
            "termTag": r["term_label"],
            "claimCode": r["claim_code"],
            "lifecycle": r["lifecycle"],
            "archivedAt": _fmt_minute(r["archived_at"]),
            "dailyLimitPerStudent": int(r["daily_limit_per_student"] or 0),
            "lowBalanceWarnPct": int(r["low_balance_warn_pct"] or 15),
            "allowedModels": _parse_allowed_models_json(r["allowed_models_json"]),
            "teacherName": r["teacher_name"],
            "teacherTitle": r["teacher_title"],
            "member": m_obj,
        })

    pending_courses = [
        {
            "classId": r["class_id"],
            "courseName": r["course_name"],
            "className": r["class_name"],
            "termLabel": r["term_label"],
            "termTag": r["term_label"],
            "claimCode": "",
            "teacherName": r["teacher_name"],
            "teacherTitle": r["teacher_title"],
            "totalQuota": int(r["total_quota"] or 0),
            "baseQuota": int(r["base_quota"] or 0),
            "rewardQuotaTotal": int(r["reward_quota_total"] or 0),
        }
        for r in pending_rows
    ]

    return 200, {
        "student": _student_user_dict(srow),
        "relayBaseUrl": portal_service.relay_base_url(headers),
        "claimedCourses": claimed_courses,
        "pendingCourses": pending_courses,
    }


def student_claim(db_fn, lock, relay_db, student_user, data):
    srow = student_user["row"]
    sid = srow["id"]
    email_norm = srow["email_norm"]
    claim_code = str((data or {}).get("claimCode") or "").strip().upper()
    if not claim_code:
        return 400, {"error": "请输入 6 位班级认领码"}

    now = time.time()
    issue_args = None
    already_resp = None

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_row = conn.execute("SELECT * FROM tp_classes WHERE claim_code = ?", (claim_code,)).fetchone()
            if not cls_row:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到班级认领码「%s」，请向任课教师核实" % claim_code}
            if cls_row["lifecycle"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "「%s」正在结课或已归档，无法新认领" % cls_row["class_name"]}

            member = conn.execute(
                "SELECT * FROM tp_class_members WHERE class_id = ? AND student_email_norm = ?",
                (cls_row["id"], email_norm),
            ).fetchone()
            if not member:
                conn.execute("ROLLBACK")
                return 403, {
                    "error": "名单核验未通过：该班级名单中不存在您当前的注册邮箱（%s），请联系任课教师先导入您的邮箱" % srow["email"]
                }

            if member["status"] != "pending_claim":
                if member["student_user_id"] and member["student_user_id"] != sid:
                    conn.execute("ROLLBACK")
                    return 403, {"error": "该邮箱名额已被其他账户绑定"}
                already_resp = {
                    "ok": True,
                    "classId": cls_row["id"],
                    "initialPlainKey": None,
                    "apiKeyMasked": member["api_key_masked"],
                    "alreadyClaimed": True,
                }
                conn.execute("COMMIT")
            else:
                conn.execute(
                    "UPDATE tp_class_members SET status = 'active', student_user_id = ?, "
                    "student_name = COALESCE(NULLIF(student_name, ''), ?), claimed_at = ?, updated_at = ? "
                    "WHERE id = ? AND status = 'pending_claim'",
                    (sid, srow["name"], now, now, member["id"]),
                )
                issue_args = (
                    member["id"],
                    member["course_owner_ref"],
                    cls_row["id"],
                    member["student_email_norm"] or member["student_no"],
                    int(member["total_quota"] or 0),
                    _parse_allowed_models_json(cls_row["allowed_models_json"]),
                )
                conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    if already_resp is not None:
        return 200, already_resp

    member_id, owner_ref, class_id, member_identity, total_quota, allowed_models = issue_args
    relay.upsert_account(
        relay_db, owner_ref, "course_member", "%s:%s" % (class_id, member_identity),
        srow["name"], user_id=sid, org_id=class_id,
    )
    req_id = "tp-claim:%s:%s" % (class_id, member_id)
    key_res = _relay_issue_key(relay_db, owner_ref, req_id, quota=total_quota, allowed_models=allowed_models)
    if total_quota == 0 and key_res.get("status") == "active":
        _relay_sync_owner_quota(relay_db, owner_ref, 0, desired_enabled=True)

    masked = key_res.get("hint")
    plain = key_res.get("plaintext")
    compensate = None
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_now = conn.execute(
                "SELECT lifecycle FROM tp_classes WHERE id = ?", (class_id,)
            ).fetchone()
            m_now = conn.execute(
                "SELECT status, student_user_id FROM tp_class_members WHERE id = ?", (member_id,)
            ).fetchone()
            if (
                not cls_now
                or cls_now["lifecycle"] != "active"
                or not m_now
                or m_now["status"] == "archived"
                or (m_now["student_user_id"] and m_now["student_user_id"] != sid)
            ):
                conn.execute("ROLLBACK")
                compensate = "revoke"
            elif m_now["status"] == "paused":
                conn.execute("ROLLBACK")
                compensate = "pause"
            else:
                if masked:
                    conn.execute(
                        "UPDATE tp_class_members SET api_key_masked = ?, updated_at = ? WHERE id = ?",
                        (masked, time.time(), member_id),
                    )
                conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    if compensate == "revoke":
        _relay_revoke_and_archive_owner(relay_db, owner_ref)
        return 409, {"error": "班级已结课归档或名额已变更，认领已取消"}
    if compensate == "pause":
        _relay_set_owner_key_status(relay_db, owner_ref, False)
        return 403, {"error": "该课程专属 API Key 已被任课教师暂停，请联系任课教师确认"}

    return 200, {
        "ok": True,
        "classId": class_id,
        "initialPlainKey": plain,
        "apiKeyMasked": masked,
    }


def _require_student_course(conn, student_id, class_id):
    row = conn.execute(
        "SELECT m.*, c.course_name, c.class_name, c.term_label, c.claim_code, c.lifecycle, "
        "c.daily_limit_per_student, c.low_balance_warn_pct, c.allowed_models_json, c.archived_at, "
        "t.name AS teacher_name, t.title AS teacher_title "
        "FROM tp_class_members m "
        "JOIN tp_classes c ON c.id = m.class_id "
        "JOIN tp_teachers t ON t.id = c.teacher_id "
        "WHERE m.class_id = ? AND m.student_user_id = ? AND m.status != 'pending_claim'",
        (class_id, student_id),
    ).fetchone()
    if not row:
        raise authz.AuthzError(403, "未找到您已认领的该课程记录")
    return row


def student_get_course(db_fn, relay_db, student_user, class_id, headers=None):
    sid = student_user["id"]
    conn = db_fn()
    try:
        row = _require_student_course(conn, sid, class_id)
    finally:
        conn.close()

    owner_ref = row["course_owner_ref"]
    sync_total_used = 0
    backfill_hint = None
    if row["lifecycle"] == "active" and row["status"] in ("active", "paused"):
        _telemetry_sync_once(relay_db)
        try:
            sres = _relay_sync_owner_quota(
                relay_db, owner_ref, int(row["total_quota"] or 0), desired_enabled=(row["status"] == "active")
            )
            sync_total_used = int((sres or {}).get("total_used") or 0)
            if not row["api_key_masked"]:
                backfill_hint = (sres or {}).get("key_hint")
        except Exception:
            pass
        if not row["api_key_masked"] and not backfill_hint:
            try:
                backfill_hint = relay.active_hint(relay_db, owner_ref)
            except Exception:
                pass
    tel = _telemetry_get_course_member(relay_db, owner_ref, recent_limit=30)
    mu = _normalize_model_usage(tel.get("model_usage"))
    effective_used = max(sync_total_used, int(tel.get("used_tokens") or 0))

    if row["lifecycle"] == "active":
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if backfill_hint:
                _sql_backfill_member_key_hint(conn, row["id"], backfill_hint)
            _update_member_telemetry_cache(
                conn, row["id"], effective_used,
                tel.get("today_used_tokens"), tel.get("prompt_tokens_total"),
                tel.get("completion_tokens_total"), tel.get("call_count"), tel.get("last_call_at"),
            )
            row = _require_student_course(conn, sid, class_id)
            quota_logs, _, _ = _member_quota_logs_formatted(conn, row["id"])
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()
    else:
        conn = db_fn()
        try:
            quota_logs, _, _ = _member_quota_logs_formatted(conn, row["id"])
        finally:
            conn.close()

    member_obj = _member_dict(row, model_usage=mu)
    course_obj = {
        "id": row["class_id"],
        "classId": row["class_id"],
        "courseName": row["course_name"],
        "className": row["class_name"],
        "termLabel": row["term_label"],
        "termTag": row["term_label"],
        "claimCode": row["claim_code"],
        "lifecycle": row["lifecycle"],
        "archivedAt": _fmt_minute(row["archived_at"]),
        "dailyLimitPerStudent": int(row["daily_limit_per_student"] or 0),
        "lowBalanceWarnPct": int(row["low_balance_warn_pct"] or 15),
        "allowedModels": _parse_allowed_models_json(row["allowed_models_json"]),
        "teacherName": row["teacher_name"],
        "teacherTitle": row["teacher_title"],
        "relayBaseUrl": portal_service.relay_base_url(headers),
    }
    return 200, {
        "course": course_obj,
        "member": member_obj,
        "dailyTrend14d": tel.get("daily_trend_14d") or _empty_14d_trend(),
        "modelUsage": mu,
        "promptTokensTotal": int(tel.get("prompt_tokens_total") or member_obj["promptTokensTotal"]),
        "completionTokensTotal": int(tel.get("completion_tokens_total") or member_obj["completionTokensTotal"]),
        "callCount": int(tel.get("call_count") or member_obj["callCount"]),
        "recentCalls": tel.get("recent_calls") or [],
        "quotaLogs": quota_logs,
    }


def _check_active_course_key_or_error(row):
    if row["lifecycle"] != "active" or row["status"] == "archived":
        return 403, {"error": "该课程已结课归档或正在归档，本课专属 API Key 已停用"}
    if row["status"] == "paused":
        return 423, {"error": "该课程专属 API Key 已被任课教师暂停"}
    if row["status"] != "active":
        return 403, {"error": "当前课程 Key 状态不可用"}
    return None


def student_reveal_key(db_fn, lock, relay_db, student_user, class_id):
    sid = student_user["id"]
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = _require_student_course(conn, sid, class_id)
            blocked = _check_active_course_key_or_error(row)
            if blocked:
                conn.execute("ROLLBACK")
                return blocked
            recent = conn.execute(
                "SELECT COUNT(*) FROM audit_events WHERE actor_user_id = ? AND action = 'tp.key.reveal' AND created_at >= ?",
                (sid, now - 60),
            ).fetchone()[0]
            if recent >= REVEAL_RATE_LIMIT_PER_MIN:
                conn.execute("ROLLBACK")
                return 429, {"error": "获取密钥过于频繁，请 1 分钟后再试"}
            member_id = row["id"]
            owner_ref = row["course_owner_ref"]
            total_quota = int(row["total_quota"] or 0)
            allowed_models = _parse_allowed_models_json(row["allowed_models_json"])
            existing_masked = row["api_key_masked"]
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    try:
        revealed = _relay_reveal_active_key(relay_db, owner_ref)
    except relay.RelayUnavailable as exc:
        try:
            _relay_sync_owner_quota(relay_db, owner_ref, total_quota, desired_enabled=True)
            if relay.status_for_owner(relay_db, owner_ref) == "none":
                _relay_issue_key(
                    relay_db, owner_ref, "tp-heal:%s:%s" % (class_id, member_id),
                    quota=total_quota, allowed_models=allowed_models,
                )
            revealed = _relay_reveal_active_key(relay_db, owner_ref)
        except relay.RelayUnavailable as retry_exc:
            return 503, {"error": str(retry_exc)}
        except Exception:
            return 503, {"error": str(exc)}

    hint_to_backfill = None
    if not existing_masked:
        hint_to_backfill = revealed.get("hint") or relay.active_hint(relay_db, owner_ref)

    compensate = None
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_now = conn.execute(
                "SELECT lifecycle FROM tp_classes WHERE id = ?", (class_id,)
            ).fetchone()
            m_now = conn.execute(
                "SELECT status FROM tp_class_members WHERE id = ?", (member_id,)
            ).fetchone()
            if not cls_now or cls_now["lifecycle"] != "active" or not m_now or m_now["status"] == "archived":
                conn.execute("ROLLBACK")
                compensate = "revoke"
            elif m_now["status"] == "paused":
                conn.execute("ROLLBACK")
                compensate = "pause"
            else:
                if hint_to_backfill:
                    _sql_backfill_member_key_hint(conn, member_id, hint_to_backfill)
                org_service.audit(
                    conn, sid, "tp_student", None, "tp.key.reveal", "tp_class_member", member_id,
                    metadata={"classId": class_id, "hint": revealed.get("hint")},
                )
                conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    if compensate == "revoke":
        _relay_revoke_and_archive_owner(relay_db, owner_ref)
        return 403, {"error": "该课程已结课归档或名额已移除，本课专属 API Key 已停用"}
    if compensate == "pause":
        _relay_set_owner_key_status(relay_db, owner_ref, False)
        return 423, {"error": "该课程专属 API Key 已被任课教师暂停"}

    return 200, {"ok": True, "key": revealed["key"]}


def student_rotate_key(db_fn, lock, relay_db, student_user, class_id, data=None):
    sid = student_user["id"]
    rid = str((data or {}).get("requestId") or ("tprot-" + secrets.token_hex(8)))[:64]

    conn = db_fn()
    try:
        row = _require_student_course(conn, sid, class_id)
        blocked = _check_active_course_key_or_error(row)
        if blocked:
            return blocked
        owner_ref = row["course_owner_ref"]
        total_quota = int(row["total_quota"] or 0)
        allowed_models = _parse_allowed_models_json(row["allowed_models_json"])
        member_id = row["id"]
    finally:
        conn.close()

    key_res = _relay_rotate_key(
        relay_db, owner_ref, "tp-rotate:" + rid, quota=total_quota, allowed_models=allowed_models
    )
    if key_res.get("status") != "active" or not key_res.get("plaintext"):
        return 503, {"error": "密钥重置暂未就绪，请稍后重试", "status": key_res.get("status")}

    hint = key_res.get("hint")
    compensate = None
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cls_now = conn.execute(
                "SELECT lifecycle FROM tp_classes WHERE id = ?", (class_id,)
            ).fetchone()
            m_now = conn.execute(
                "SELECT status FROM tp_class_members WHERE id = ?", (member_id,)
            ).fetchone()
            if not cls_now or cls_now["lifecycle"] != "active" or not m_now or m_now["status"] == "archived":
                conn.execute("ROLLBACK")
                compensate = "revoke"
            elif m_now["status"] == "paused":
                conn.execute("ROLLBACK")
                compensate = "pause"
            else:
                conn.execute(
                    "UPDATE tp_class_members SET api_key_masked = ?, updated_at = ? WHERE id = ?",
                    (hint, time.time(), member_id),
                )
                org_service.audit(
                    conn, sid, "tp_student", None, "tp.key.rotate", "tp_class_member", member_id,
                    request_id=rid, metadata={"classId": class_id, "hint": hint},
                )
                conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    if compensate == "revoke":
        _relay_revoke_and_archive_owner(relay_db, owner_ref)
        return 409, {"error": "课程已结课归档或名额已移除，密钥轮换已取消"}
    if compensate == "pause":
        _relay_set_owner_key_status(relay_db, owner_ref, False)
        return 403, {"error": "该课程专属 API Key 已被任课教师暂停，密钥重置未生效"}

    return 200, {"ok": True, "key": key_res["plaintext"], "hint": hint}


# ==============================================================================
# 平台管理员：课程教师算力总池扩容审批收口
# ==============================================================================

def _require_platform_admin(principal):
    if not principal or principal.get("role") != authz.PLATFORM_ADMIN or principal.get("demo"):
        raise authz.AuthzError(403, "仅正式平台管理员可访问浣溪运营后台")


def _edu_domain_dict(row, teachers=None, students=None):
    suffix = row["domain_suffix"]
    t_cnt = sum(1 for t in (teachers or ()) if _email_matches_suffix(t["email_norm"], suffix))
    s_cnt = sum(1 for s in (students or ()) if _email_matches_suffix(s["email_norm"], suffix))
    return {
        "id": row["id"],
        "domainSuffix": suffix,
        "schoolName": row["school_name"],
        "defaultTrialQuota": int(row["default_trial_quota"] or 0),
        "status": row["status"],
        "note": row["note"] or "",
        "teacherCount": t_cnt,
        "studentCount": s_cnt,
        "createdAt": _fmt_date(row["created_at"]),
    }


def _whitelist_dict(row, teacher_emails=None, student_emails=None):
    en = row["email_norm"]
    tr = row["target_role"]
    is_reg = bool(row["activated_at"])
    if not is_reg:
        if tr in ("teacher", "both") and teacher_emails and en in teacher_emails:
            is_reg = True
        elif tr in ("student", "both") and student_emails and en in student_emails:
            is_reg = True
    return {
        "id": row["id"],
        "email": row["email"],
        "targetRole": tr,
        "presetName": row["preset_name"] or "",
        "presetSchool": row["preset_school"] or "",
        "customTrialQuota": int(row["custom_trial_quota"]) if row["custom_trial_quota"] is not None else None,
        "status": row["status"],
        "isRegistered": is_reg,
        "activatedAt": _fmt_minute(row["activated_at"]),
        "note": row["note"] or "",
        "createdAt": _fmt_date(row["created_at"]),
    }


def _teacher_admin_summary(row, classes, members_by_class):
    class_count = len(classes)
    active_class_count = 0
    student_count = 0
    active_allocated = 0
    archived_consumed = 0
    real_consumed = 0
    today_consumed = 0
    for c in classes:
        is_active = c["lifecycle"] == "active"
        if is_active:
            active_class_count += 1
        mlist = members_by_class.get(c["id"], ())
        student_count += len(mlist)
        for m in mlist:
            tq = int(m["total_quota"] or 0)
            if is_active:
                active_allocated += tq
                today_consumed += int(m["today_used_cached"] or 0)
            else:
                archived_consumed += tq
            real_consumed += int(m["used_tokens_cached"] or 0)
    granted_total = int(row["wallet_granted_total"] or 0)
    status = row["status"] if row["status"] else "active"
    return {
        "id": row["id"],
        "name": row["name"],
        "title": row["title"],
        "school": row["school"],
        "email": row["email"],
        "status": status,
        "classCount": class_count,
        "activeClassCount": active_class_count,
        "studentCount": student_count,
        "grantedTotal": granted_total,
        "activeAllocated": active_allocated,
        "archivedConsumed": archived_consumed,
        "realConsumedTotal": real_consumed,
        "todayConsumedTokens": today_consumed,
        "poolAvailable": granted_total - active_allocated - archived_consumed,
        "createdAt": _fmt_date(row["created_at"]),
    }


def _load_teacher_admin_summary(conn, teacher_row):
    classes = conn.execute(
        "SELECT * FROM tp_classes WHERE teacher_id = ?", (teacher_row["id"],)
    ).fetchall()
    members_by_class = {}
    if classes:
        cids = [c["id"] for c in classes]
        ph = ",".join("?" for _ in cids)
        mrows = conn.execute(
            "SELECT * FROM tp_class_members WHERE class_id IN (%s)" % ph, tuple(cids)
        ).fetchall()
        for m in mrows:
            members_by_class.setdefault(m["class_id"], []).append(m)
    return _teacher_admin_summary(teacher_row, classes, members_by_class)


def _admin_class_summary(cls_row, members):
    lifecycle = cls_row["lifecycle"]
    is_archived = lifecycle == "archived"
    claimed_count = 0
    active_member_count = 0
    paused_count = 0
    pending_count = 0
    allocated_sum = 0
    consumed_total = 0
    today_consumed = 0
    call_count_total = 0
    reclaimed_sum = 0

    for m in members:
        st = m["status"]
        if st == "pending_claim":
            pending_count += 1
        else:
            claimed_count += 1
            if st == "active":
                active_member_count += 1
            elif st == "paused":
                paused_count += 1
        allocated_sum += int(m["total_quota"] or 0)
        consumed_total += int(m["used_tokens_cached"] or 0)
        if not is_archived:
            today_consumed += int(m["today_used_cached"] or 0)
        call_count_total += int(m["call_count_cached"] or 0)
        reclaimed_sum += int(m["reclaimed_quota"] or 0)

    allocated_total = (
        int(cls_row["orig_allocated_snapshot"])
        if is_archived and cls_row["orig_allocated_snapshot"] is not None
        else allocated_sum
    )
    reclaimed_on_archive = (
        int(cls_row["reclaimed_on_archive"])
        if cls_row["reclaimed_on_archive"] is not None
        else reclaimed_sum
    )
    return {
        "id": cls_row["id"],
        "teacherId": cls_row["teacher_id"],
        "courseName": cls_row["course_name"],
        "className": cls_row["class_name"],
        "termLabel": cls_row["term_label"],
        "claimCode": cls_row["claim_code"],
        "lifecycle": lifecycle,
        "allowedModels": _parse_allowed_models_json(cls_row["allowed_models_json"]),
        "suggestedPerStudent": int(cls_row["suggested_per_student"] or 0),
        "dailyLimitPerStudent": int(cls_row["daily_limit_per_student"] or 0),
        "lowBalanceWarnPct": int(cls_row["low_balance_warn_pct"] or 15),
        "createdAt": _fmt_minute(cls_row["created_at"]),
        "archivedAt": _fmt_minute(cls_row["archived_at"]),
        "studentCount": len(members),
        "claimedCount": claimed_count,
        "activeMemberCount": active_member_count,
        "pausedCount": paused_count,
        "pendingCount": pending_count,
        "allocatedTotal": allocated_total,
        "consumedTotal": consumed_total,
        "todayConsumed": 0 if is_archived else today_consumed,
        "callCountTotal": call_count_total,
        "reclaimedOnArchive": reclaimed_on_archive,
    }


def admin_get_teacher_detail(db_fn, relay_db, principal, teacher_id):
    _require_platform_admin(principal)
    conn = db_fn()
    try:
        teacher_row = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (teacher_id,)).fetchone()
        if not teacher_row:
            return 404, {"error": "未找到该教师账号"}
        active_classes = conn.execute(
            "SELECT * FROM tp_classes WHERE teacher_id = ? AND lifecycle = 'active'",
            (teacher_id,),
        ).fetchall()
    finally:
        conn.close()

    try:
        _sync_active_class_telemetry(db_fn, relay_db, active_classes)
    except Exception:
        pass

    conn = db_fn()
    try:
        teacher_row = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (teacher_id,)).fetchone()
        if not teacher_row:
            return 404, {"error": "未找到该教师账号"}
        class_rows = conn.execute(
            "SELECT * FROM tp_classes WHERE teacher_id = ? "
            "ORDER BY CASE lifecycle WHEN 'active' THEN 0 ELSE 1 END, created_at DESC",
            (teacher_id,),
        ).fetchall()
        members_by_class = {}
        if class_rows:
            cids = [c["id"] for c in class_rows]
            ph = ",".join("?" for _ in cids)
            mrows = conn.execute(
                "SELECT * FROM tp_class_members WHERE class_id IN (%s) ORDER BY created_at ASC, id ASC" % ph,
                tuple(cids),
            ).fetchall()
            for m in mrows:
                members_by_class.setdefault(m["class_id"], []).append(m)

        ledger_rows = conn.execute(
            "SELECT * FROM tp_pool_ledger WHERE teacher_id = ? ORDER BY created_at DESC LIMIT 50",
            (teacher_id,),
        ).fetchall()
        app_rows = conn.execute(
            "SELECT * FROM tp_quota_applications WHERE teacher_id = ? ORDER BY created_at DESC LIMIT 50",
            (teacher_id,),
        ).fetchall()

        teacher_summary = _teacher_admin_summary(teacher_row, class_rows, members_by_class)
        classes = [_admin_class_summary(c, members_by_class.get(c["id"], ())) for c in class_rows]

        ledger_logs = []
        for r in ledger_rows:
            etype = r["entry_type"] or ""
            ledger_logs.append({
                "id": r["id"],
                "entryType": etype,
                "typeLabel": _LEDGER_TYPE_LABELS.get(etype, etype),
                "classId": r["class_id"],
                "className": r["class_name"],
                "targetSummary": r["target_summary"],
                "deltaTokens": int(r["delta_tokens"] or 0),
                "operatorName": r["operator_name"],
                "note": r["note"] or "",
                "createdAt": _fmt_minute(r["created_at"]),
            })

        applications = []
        for r in app_rows:
            approved_val = r["approved_tokens"]
            if approved_val is not None:
                approved_tokens = int(approved_val)
            elif r["status"] == "approved":
                approved_tokens = int(r["requested_tokens"] or 0)
            else:
                approved_tokens = None
            applications.append({
                "id": r["id"],
                "requestedTokens": int(r["requested_tokens"] or 0),
                "approvedTokens": approved_tokens,
                "reason": r["reason"],
                "status": r["status"],
                "reviewNote": r["review_note"],
                "createdAt": _fmt_minute(r["created_at"]),
                "reviewedAt": _fmt_minute(r["reviewed_at"]),
            })

        return 200, {
            "teacher": teacher_summary,
            "classes": classes,
            "ledgerLogs": ledger_logs,
            "applications": applications,
        }
    finally:
        conn.close()


def admin_get_class_detail(db_fn, relay_db, principal, class_id):
    _require_platform_admin(principal)
    conn = db_fn()
    try:
        cls_row = conn.execute("SELECT * FROM tp_classes WHERE id = ?", (class_id,)).fetchone()
        if not cls_row:
            return 404, {"error": "未找到该教学班级"}
    finally:
        conn.close()

    if cls_row["lifecycle"] == "active":
        try:
            _sync_active_class_telemetry(db_fn, relay_db, [cls_row])
        except Exception:
            pass

    conn = db_fn()
    try:
        cls_row = conn.execute("SELECT * FROM tp_classes WHERE id = ?", (class_id,)).fetchone()
        if not cls_row:
            return 404, {"error": "未找到该教学班级"}
        teacher_row = conn.execute(
            "SELECT * FROM tp_teachers WHERE id = ?", (cls_row["teacher_id"],)
        ).fetchone()
        members = conn.execute(
            "SELECT * FROM tp_class_members WHERE class_id = ? ORDER BY created_at ASC, id ASC",
            (class_id,),
        ).fetchall()

        teacher_info = None
        if teacher_row:
            teacher_info = {
                "id": teacher_row["id"],
                "name": teacher_row["name"],
                "title": teacher_row["title"],
                "school": teacher_row["school"],
                "email": teacher_row["email"],
                "status": teacher_row["status"] if teacher_row["status"] else "active",
            }
        return 200, {
            "teacher": teacher_info,
            "classInfo": _admin_class_summary(cls_row, members),
            "roster": [_member_dict(m, cls_row) for m in members],
        }
    finally:
        conn.close()


def admin_bootstrap(db_fn, relay_db, principal):
    _require_platform_admin(principal)
    conn = db_fn()
    try:
        active_classes = conn.execute("SELECT * FROM tp_classes WHERE lifecycle = 'active'").fetchall()
    finally:
        conn.close()
    try:
        _sync_active_class_telemetry(db_fn, relay_db, active_classes)
    except Exception:
        pass

    conn = db_fn()
    try:
        domain_rows = conn.execute("SELECT * FROM tp_edu_domains ORDER BY created_at DESC").fetchall()
        wl_rows = conn.execute("SELECT * FROM tp_email_whitelist ORDER BY created_at DESC").fetchall()
        teacher_rows = conn.execute("SELECT * FROM tp_teachers ORDER BY created_at DESC").fetchall()
        student_rows = conn.execute("SELECT id, email_norm FROM tp_students").fetchall()
        class_rows = conn.execute("SELECT * FROM tp_classes").fetchall()
        member_rows = conn.execute("SELECT * FROM tp_class_members").fetchall()
        app_rows = conn.execute(
            "SELECT a.*, t.name AS teacher_name, t.title AS teacher_title, t.email AS teacher_email, "
            "t.school AS teacher_school, t.wallet_granted_total AS current_granted_total "
            "FROM tp_quota_applications a "
            "JOIN tp_teachers t ON t.id = a.teacher_id "
            "ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at DESC LIMIT ?",
            (MAX_APPLICATIONS_LIMIT,),
        ).fetchall()

        classes_by_teacher = {}
        active_classes_cnt = 0
        archived_classes_cnt = 0
        for c in class_rows:
            classes_by_teacher.setdefault(c["teacher_id"], []).append(c)
            if c["lifecycle"] == "active":
                active_classes_cnt += 1
            else:
                archived_classes_cnt += 1

        members_by_class = {}
        claimed_student_ids = set()
        for m in member_rows:
            members_by_class.setdefault(m["class_id"], []).append(m)
            if m["student_user_id"] and m["status"] != "pending_claim":
                claimed_student_ids.add(m["student_user_id"])

        teacher_emails = {t["email_norm"] for t in teacher_rows}
        student_emails = {s["email_norm"] for s in student_rows}

        teachers = []
        teacher_map = {}
        for t in teacher_rows:
            summary = _teacher_admin_summary(t, classes_by_teacher.get(t["id"], ()), members_by_class)
            teachers.append(summary)
            teacher_map[t["id"]] = summary

        edu_domains = [_edu_domain_dict(d, teachers=teacher_rows, students=student_rows) for d in domain_rows]
        whitelist = [_whitelist_dict(w, teacher_emails=teacher_emails, student_emails=student_emails) for w in wl_rows]

        applications = []
        for r in app_rows:
            tsum = teacher_map.get(r["teacher_id"]) or {}
            approved_val = r["approved_tokens"]
            if approved_val is not None:
                approved_tokens = int(approved_val)
            elif r["status"] == "approved":
                approved_tokens = int(r["requested_tokens"] or 0)
            else:
                approved_tokens = None
            applications.append({
                "id": r["id"],
                "teacherId": r["teacher_id"],
                "teacherName": r["teacher_name"],
                "teacherTitle": r["teacher_title"],
                "teacherSchool": r["teacher_school"],
                "teacherEmail": r["teacher_email"],
                "currentGrantedTotal": int(r["current_granted_total"] or 0),
                "currentPoolAvailable": int(tsum.get("poolAvailable") or 0),
                "currentConsumedTotal": int(tsum.get("realConsumedTotal") or 0),
                "requestedTokens": int(r["requested_tokens"] or 0),
                "approvedTokens": approved_tokens,
                "reason": r["reason"],
                "status": r["status"],
                "reviewNote": r["review_note"],
                "createdAt": _fmt_minute(r["created_at"]),
                "reviewedAt": _fmt_minute(r["reviewed_at"]),
            })

        overview = {
            "totalEduDomains": len(edu_domains),
            "activeEduDomains": sum(1 for d in edu_domains if d["status"] == "active"),
            "totalWhitelist": len(whitelist),
            "totalTeachers": len(teachers),
            "activeTeachers": sum(1 for t in teachers if t["status"] == "active"),
            "activeClasses": active_classes_cnt,
            "archivedClasses": archived_classes_cnt,
            "claimedStudents": len(claimed_student_ids),
            "totalGrantedQuota": sum(t["grantedTotal"] for t in teachers),
            "activeAllocatedQuota": sum(t["activeAllocated"] for t in teachers),
            "totalConsumedTokens": sum(t["realConsumedTotal"] for t in teachers),
            "todayConsumedTokens": sum(t["todayConsumedTokens"] for t in teachers),
            "poolAvailableTotal": sum(t["poolAvailable"] for t in teachers),
        }
        return 200, {
            "overview": overview,
            "smtpStatus": _smtp_status(),
            "eduDomains": edu_domains,
            "whitelist": whitelist,
            "teachers": teachers,
            "applications": applications,
        }
    finally:
        conn.close()


def admin_create_edu_domain(db_fn, lock, principal, data):
    _require_platform_admin(principal)
    suffix = _normalize_domain_suffix((data or {}).get("domainSuffix"))
    school_name = str((data or {}).get("schoolName") or "").strip()
    if not school_name or len(school_name) > 100:
        return 400, {"error": "请填写高校或学院名称（1~100 字符）"}
    default_quota = 0
    note = str((data or {}).get("note") or "").strip()[:300]
    now = time.time()
    did = "tpd_" + secrets.token_hex(8)

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT 1 FROM tp_edu_domains WHERE domain_suffix = ?", (suffix,)).fetchone():
                conn.execute("ROLLBACK")
                return 409, {"error": "该高校教育邮箱后缀已存在"}
            conn.execute(
                "INSERT INTO tp_edu_domains (id, domain_suffix, school_name, default_trial_quota, status, note, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, 'active', ?, ?, ?)",
                (did, suffix, school_name, default_quota, note, now, now),
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.edu_domain.create", "tp_edu_domain", did,
                metadata={"domainSuffix": suffix, "schoolName": school_name},
            )
            row = conn.execute("SELECT * FROM tp_edu_domains WHERE id = ?", (did,)).fetchone()
            conn.execute("COMMIT")
            return 201, {"ok": True, "eduDomain": _edu_domain_dict(row)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_update_edu_domain(db_fn, lock, principal, domain_id, data):
    _require_platform_admin(principal)
    data = data or {}
    now = time.time()
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM tp_edu_domains WHERE id = ?", (domain_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该高校邮箱后缀配置"}
            suffix = row["domain_suffix"]
            if "domainSuffix" in data and data.get("domainSuffix") is not None and str(data.get("domainSuffix")).strip() != "":
                suffix = _normalize_domain_suffix(data.get("domainSuffix"))
                dup = conn.execute(
                    "SELECT 1 FROM tp_edu_domains WHERE domain_suffix = ? AND id != ?", (suffix, domain_id)
                ).fetchone()
                if dup:
                    conn.execute("ROLLBACK")
                    return 409, {"error": "该高校教育邮箱后缀已存在"}
            school_name = row["school_name"]
            if "schoolName" in data and data.get("schoolName") is not None:
                school_name = str(data.get("schoolName") or "").strip()
                if not school_name or len(school_name) > 100:
                    conn.execute("ROLLBACK")
                    return 400, {"error": "请填写高校或学院名称（1~100 字符）"}
            default_quota = 0
            status = row["status"]
            if "status" in data and data.get("status") is not None:
                status = str(data.get("status") or "").strip()
                if status not in ("active", "disabled"):
                    conn.execute("ROLLBACK")
                    return 400, {"error": "状态只能为 active 或 disabled"}
            note = row["note"] or ""
            if "note" in data and data.get("note") is not None:
                note = str(data.get("note") or "").strip()[:300]

            conn.execute(
                "UPDATE tp_edu_domains SET domain_suffix = ?, school_name = ?, default_trial_quota = ?, "
                "status = ?, note = ?, updated_at = ? WHERE id = ?",
                (suffix, school_name, default_quota, status, note, now, domain_id),
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.edu_domain.update", "tp_edu_domain", domain_id,
                metadata={"domainSuffix": suffix, "status": status},
            )
            updated = conn.execute("SELECT * FROM tp_edu_domains WHERE id = ?", (domain_id,)).fetchone()
            conn.execute("COMMIT")
            return 200, {"ok": True, "eduDomain": _edu_domain_dict(updated)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_delete_edu_domain(db_fn, lock, principal, domain_id):
    _require_platform_admin(principal)
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM tp_edu_domains WHERE id = ?", (domain_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该高校邮箱后缀配置"}
            conn.execute("DELETE FROM tp_edu_domains WHERE id = ?", (domain_id,))
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.edu_domain.delete", "tp_edu_domain", domain_id,
                metadata={"domainSuffix": row["domain_suffix"]},
            )
            conn.execute("COMMIT")
            return 200, {"ok": True}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_add_whitelist(db_fn, lock, principal, data):
    _require_platform_admin(principal)
    data = data or {}
    target_role = str(data.get("targetRole") or "").strip().lower() or "teacher"
    if target_role not in ("teacher", "student", "both"):
        return 400, {"error": "适用角色只能为 teacher、student 或 both"}
    custom_quota = None
    note = str(data.get("note") or "").strip()[:300]
    raw_text = str(data.get("rawText") or "").strip()
    now = time.time()

    if raw_text:
        entries = []
        seen_norms = set()
        for idx, raw_line in enumerate(raw_text.splitlines(), start=1):
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            parts = [p.strip() for p in re.split(r"[,，\t]+", line)]
            em = parts[0] if parts else ""
            em_norm = em.lower()
            if not _valid_email(em_norm):
                return 400, {"error": "第 %d 行邮箱格式无效：%s" % (idx, em)}
            if em_norm in seen_norms:
                continue
            seen_norms.add(em_norm)
            pname = (parts[1] if len(parts) > 1 else "")[:60]
            pschool = (parts[2] if len(parts) > 2 else "")[:100]
            entries.append((em, em_norm, pname, pschool))
        if not entries:
            return 400, {"error": "未解析到有效邮箱条目"}
        if len(entries) > 1000:
            return 400, {"error": "单次批量导入最多支持 1000 条邮箱"}

        with lock:
            conn = db_fn()
            try:
                conn.execute("BEGIN IMMEDIATE")
                existing = {
                    r["email_norm"]
                    for r in conn.execute("SELECT email_norm FROM tp_email_whitelist").fetchall()
                }
                created_items = []
                skipped_count = 0
                for em, em_norm, pname, pschool in entries:
                    if em_norm in existing:
                        skipped_count += 1
                        continue
                    wid = "tpw_" + secrets.token_hex(8)
                    conn.execute(
                        "INSERT INTO tp_email_whitelist "
                        "(id, email, email_norm, target_role, preset_name, preset_school, "
                        "custom_trial_quota, status, activated_at, note, created_at, updated_at) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?)",
                        (wid, em, em_norm, target_role, pname, pschool, custom_quota, note, now, now),
                    )
                    existing.add(em_norm)
                    row = conn.execute("SELECT * FROM tp_email_whitelist WHERE id = ?", (wid,)).fetchone()
                    created_items.append(_whitelist_dict(row))
                org_service.audit(
                    conn, principal.get("user_id"), principal["role"], None,
                    "tp.whitelist.batch_add", "tp_email_whitelist", "batch",
                    metadata={"created": len(created_items), "skipped": skipped_count, "targetRole": target_role},
                )
                conn.execute("COMMIT")
                return 201, {
                    "ok": True,
                    "createdCount": len(created_items),
                    "skippedCount": skipped_count,
                    "items": created_items,
                }
            except BaseException:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
            finally:
                conn.close()

    em = str(data.get("email") or "").strip()
    em_norm = em.lower()
    if not _valid_email(em_norm):
        return 400, {"error": "请输入有效的邮箱地址"}
    pname = str(data.get("presetName") or "").strip()[:60]
    pschool = str(data.get("presetSchool") or "").strip()[:100]
    wid = "tpw_" + secrets.token_hex(8)

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT 1 FROM tp_email_whitelist WHERE email_norm = ?", (em_norm,)).fetchone():
                conn.execute("ROLLBACK")
                return 409, {"error": "该邮箱已在白名单中"}
            conn.execute(
                "INSERT INTO tp_email_whitelist "
                "(id, email, email_norm, target_role, preset_name, preset_school, "
                "custom_trial_quota, status, activated_at, note, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?)",
                (wid, em, em_norm, target_role, pname, pschool, custom_quota, note, now, now),
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.whitelist.add", "tp_email_whitelist", wid,
                metadata={"email": em_norm, "targetRole": target_role},
            )
            row = conn.execute("SELECT * FROM tp_email_whitelist WHERE id = ?", (wid,)).fetchone()
            conn.execute("COMMIT")
            return 201, {"ok": True, "whitelist": _whitelist_dict(row)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_update_whitelist(db_fn, lock, principal, wl_id, data):
    _require_platform_admin(principal)
    data = data or {}
    now = time.time()
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM tp_email_whitelist WHERE id = ?", (wl_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该白名单记录"}
            em = row["email"]
            em_norm = row["email_norm"]
            if "email" in data and data.get("email") is not None and str(data.get("email")).strip() != "":
                em = str(data.get("email")).strip()
                em_norm = em.lower()
                if not _valid_email(em_norm):
                    conn.execute("ROLLBACK")
                    return 400, {"error": "请输入有效的邮箱地址"}
                if conn.execute(
                    "SELECT 1 FROM tp_email_whitelist WHERE email_norm = ? AND id != ?", (em_norm, wl_id)
                ).fetchone():
                    conn.execute("ROLLBACK")
                    return 409, {"error": "该邮箱已在白名单中"}
            target_role = row["target_role"] or "teacher"
            if "targetRole" in data and data.get("targetRole") is not None:
                target_role = str(data.get("targetRole") or "").strip().lower() or "teacher"
                if target_role not in ("teacher", "student", "both"):
                    conn.execute("ROLLBACK")
                    return 400, {"error": "适用角色只能为 teacher、student 或 both"}
            preset_name = row["preset_name"] or ""
            if "presetName" in data and data.get("presetName") is not None:
                preset_name = str(data.get("presetName") or "").strip()[:60]
            preset_school = row["preset_school"] or ""
            if "presetSchool" in data and data.get("presetSchool") is not None:
                preset_school = str(data.get("presetSchool") or "").strip()[:100]
            custom_quota = None
            status = row["status"]
            if "status" in data and data.get("status") is not None:
                status = str(data.get("status")).strip()
                if status not in ("active", "disabled"):
                    conn.execute("ROLLBACK")
                    return 400, {"error": "状态只能为 active 或 disabled"}
            note = row["note"] or ""
            if "note" in data and data.get("note") is not None:
                note = str(data.get("note") or "").strip()[:300]

            conn.execute(
                "UPDATE tp_email_whitelist SET email = ?, email_norm = ?, target_role = ?, preset_name = ?, "
                "preset_school = ?, custom_trial_quota = ?, status = ?, note = ?, updated_at = ? WHERE id = ?",
                (em, em_norm, target_role, preset_name, preset_school, custom_quota, status, note, now, wl_id),
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.whitelist.update", "tp_email_whitelist", wl_id,
                metadata={"email": em_norm, "targetRole": target_role, "status": status},
            )
            updated = conn.execute("SELECT * FROM tp_email_whitelist WHERE id = ?", (wl_id,)).fetchone()
            conn.execute("COMMIT")
            return 200, {"ok": True, "whitelist": _whitelist_dict(updated)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_delete_whitelist(db_fn, lock, principal, wl_id):
    _require_platform_admin(principal)
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM tp_email_whitelist WHERE id = ?", (wl_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该白名单记录"}
            conn.execute("DELETE FROM tp_email_whitelist WHERE id = ?", (wl_id,))
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.whitelist.delete", "tp_email_whitelist", wl_id,
                metadata={"email": row["email_norm"]},
            )
            conn.execute("COMMIT")
            return 200, {"ok": True}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_grant_teacher_quota(db_fn, lock, principal, teacher_id, data):
    _require_platform_admin(principal)
    data = data or {}
    raw_delta = data.get("deltaTokens") if data.get("deltaTokens") is not None else data.get("tokens")
    if isinstance(raw_delta, (bool, float)) or raw_delta is None or str(raw_delta).strip() == "":
        return 400, {"error": "发放额度必须为大于 0 的整数（仅支持发放 Token，不支持调减）"}
    try:
        delta = int(raw_delta)
    except (TypeError, ValueError):
        return 400, {"error": "发放额度必须为大于 0 的整数（仅支持发放 Token，不支持调减）"}
    if delta <= 0:
        return 400, {"error": "发放额度必须为大于 0 的整数（仅支持发放 Token，不支持调减）"}
    if delta > 10_000_000_000:
        return 400, {"error": "单次发放额度不能超过 10,000,000,000"}
    reason = str(data.get("reason") or "").strip()
    if len(reason) > 300:
        return 400, {"error": "发放备注不能超过 300 字"}
    if not reason:
        reason = "平台管理员主动发放算力"
    req_id = str(data.get("requestId") or "").strip()[:64] or None
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            scope_key = ("tp_admin_grant:%s:%s" % (teacher_id, req_id)) if req_id else None
            if scope_key:
                cached = _check_idempotency(conn, scope_key)
                if cached is not None:
                    conn.execute("COMMIT")
                    return 200, cached
            trow = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (teacher_id,)).fetchone()
            if not trow:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该教师账号"}
            if trow["status"] != "active":
                conn.execute("ROLLBACK")
                return 409, {"error": "该教师账号已停用，请先恢复账号后再发放 Token"}
            conn.execute(
                "UPDATE tp_teachers SET wallet_granted_total = wallet_granted_total + ?, updated_at = ? WHERE id = ?",
                (delta, now, teacher_id),
            )
            _append_pool_ledger(
                conn, teacher_id, "admin_grant", "平台主动发放算力", delta, "平台管理员",
                note=reason, request_id=req_id, now=now,
            )
            updated_row = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (teacher_id,)).fetchone()
            new_granted_total = int(updated_row["wallet_granted_total"] or 0)
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.teacher.grant_quota", "tp_teacher", teacher_id,
                request_id=req_id,
                metadata={"deltaTokens": delta, "reason": reason, "newGrantedTotal": new_granted_total},
            )
            resp = {
                "ok": True,
                "deltaTokens": delta,
                "teacher": _load_teacher_admin_summary(conn, updated_row),
            }
            if scope_key:
                _save_idempotency(conn, scope_key, resp, now)
            conn.execute("COMMIT")
            return 200, resp
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_toggle_teacher_status(db_fn, lock, principal, teacher_id):
    _require_platform_admin(principal)
    now = time.time()
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            trow = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (teacher_id,)).fetchone()
            if not trow:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该教师账号"}
            new_status = "disabled" if trow["status"] == "active" else "active"
            conn.execute(
                "UPDATE tp_teachers SET status = ?, updated_at = ? WHERE id = ?",
                (new_status, now, teacher_id),
            )
            if new_status == "disabled":
                conn.execute(
                    "DELETE FROM tp_sessions WHERE role = 'teacher' AND principal_id = ?",
                    (teacher_id,),
                )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.teacher.toggle_status", "tp_teacher", teacher_id,
                metadata={"status": new_status},
            )
            updated_row = conn.execute("SELECT * FROM tp_teachers WHERE id = ?", (teacher_id,)).fetchone()
            summary = _load_teacher_admin_summary(conn, updated_row)
            conn.execute("COMMIT")
            return 200, {"ok": True, "status": new_status, "teacher": summary}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_smtp_test(db_fn, lock, principal, data):
    _require_platform_admin(principal)
    to_email = str((data or {}).get("toEmail") or "").strip()
    if not _valid_email(to_email.lower()):
        return 400, {"error": "请输入有效的测试收件邮箱地址"}
    err = _send_tp_otp_email(to_email, "smtp_test", "TEST00")
    if err:
        return err
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.smtp.test", "smtp", _mask_email(to_email),
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()
    status = _smtp_status()
    provider_label = "Resend" if status.get("provider") == "resend" else "SMTP"
    return 200, {
        "ok": True,
        "provider": status.get("provider") or "",
        "message": "测试邮件已通过 %s 发送至 %s" % (provider_label, to_email),
    }


def admin_list_applications(db_fn, principal):
    _require_platform_admin(principal)
    conn = db_fn()
    try:
        rows = conn.execute(
            "SELECT a.*, t.name AS teacher_name, t.email AS teacher_email, "
            "t.school AS teacher_school, t.wallet_granted_total AS current_granted_total "
            "FROM tp_quota_applications a "
            "JOIN tp_teachers t ON t.id = a.teacher_id "
            "ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at DESC LIMIT ?",
            (MAX_APPLICATIONS_LIMIT,),
        ).fetchall()
        apps = []
        for r in rows:
            approved_val = r["approved_tokens"]
            if approved_val is not None:
                approved_tokens = int(approved_val)
            elif r["status"] == "approved":
                approved_tokens = int(r["requested_tokens"] or 0)
            else:
                approved_tokens = None
            apps.append({
                "id": r["id"],
                "teacherId": r["teacher_id"],
                "teacherName": r["teacher_name"],
                "teacherEmail": r["teacher_email"],
                "teacherSchool": r["teacher_school"],
                "currentGrantedTotal": int(r["current_granted_total"] or 0),
                "requestedTokens": int(r["requested_tokens"] or 0),
                "approvedTokens": approved_tokens,
                "reason": r["reason"],
                "status": r["status"],
                "reviewNote": r["review_note"],
                "createdAt": float(r["created_at"]),
                "reviewedAt": float(r["reviewed_at"]) if r["reviewed_at"] is not None else None,
            })
        return 200, {"applications": apps}
    finally:
        conn.close()


def admin_approve_application(db_fn, lock, principal, app_id, data=None):
    _require_platform_admin(principal)
    data = data or {}
    note = str(data.get("reviewNote") or "平台管理员审批通过").strip()[:300]
    raw_approved = data.get("approvedTokens")
    custom_approved = None
    if raw_approved is not None and str(raw_approved).strip() != "":
        custom_approved = _parse_int(raw_approved, "核准额度", minimum=1, maximum=10_000_000_000)
    reviewer = principal.get("user_id") or authz.PLATFORM_ADMIN
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            app = conn.execute("SELECT * FROM tp_quota_applications WHERE id = ?", (app_id,)).fetchone()
            if not app:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该扩容申请"}
            if app["status"] == "approved":
                conn.execute("COMMIT")
                return 200, {"ok": True, "application": _application_dict(app)}
            if app["status"] == "rejected":
                conn.execute("ROLLBACK")
                return 409, {"error": "该申请已被驳回，无法审批通过"}

            tokens = custom_approved if custom_approved is not None else int(app["requested_tokens"] or 0)
            conn.execute(
                "UPDATE tp_quota_applications SET status = 'approved', approved_tokens = ?, review_note = ?, "
                "reviewed_by = ?, reviewed_at = ? WHERE id = ?",
                (tokens, note, reviewer, now, app_id),
            )
            conn.execute(
                "UPDATE tp_teachers SET wallet_granted_total = wallet_granted_total + ?, updated_at = ? WHERE id = ?",
                (tokens, now, app["teacher_id"]),
            )
            _append_pool_ledger(
                conn, app["teacher_id"], "wallet_approved",
                "总池扩容审批入账（%s）" % app_id,
                tokens, "平台审核",
                note="%s · 总池入账 +%s Token" % (app["reason"], f"{tokens:,}"),
                now=now,
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.application_approved", "tp_quota_application", app_id,
                metadata={
                    "teacherId": app["teacher_id"],
                    "requestedTokens": int(app["requested_tokens"] or 0),
                    "approvedTokens": tokens,
                    "reviewNote": note,
                },
            )
            updated = conn.execute("SELECT * FROM tp_quota_applications WHERE id = ?", (app_id,)).fetchone()
            conn.execute("COMMIT")
            return 200, {"ok": True, "application": _application_dict(updated)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def admin_reject_application(db_fn, lock, principal, app_id, data=None):
    _require_platform_admin(principal)
    note = str((data or {}).get("reviewNote") or "平台管理员驳回本次扩容申请").strip()[:300]
    reviewer = principal.get("user_id") or authz.PLATFORM_ADMIN
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            app = conn.execute("SELECT * FROM tp_quota_applications WHERE id = ?", (app_id,)).fetchone()
            if not app:
                conn.execute("ROLLBACK")
                return 404, {"error": "未找到该扩容申请"}
            if app["status"] == "rejected":
                conn.execute("COMMIT")
                return 200, {"ok": True, "application": _application_dict(app)}
            if app["status"] == "approved":
                conn.execute("ROLLBACK")
                return 409, {"error": "该申请已审批入账，无法驳回"}

            conn.execute(
                "UPDATE tp_quota_applications SET status = 'rejected', review_note = ?, "
                "reviewed_by = ?, reviewed_at = ? WHERE id = ?",
                (note, reviewer, now, app_id),
            )
            org_service.audit(
                conn, principal.get("user_id"), principal["role"], None,
                "tp.application_rejected", "tp_quota_application", app_id,
                metadata={"teacherId": app["teacher_id"], "reviewNote": note},
            )
            updated = conn.execute("SELECT * FROM tp_quota_applications WHERE id = ?", (app_id,)).fetchone()
            conn.execute("COMMIT")
            return 200, {"ok": True, "application": _application_dict(updated)}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


# ==============================================================================
# 后台 30s 守护巡检：同步活跃/暂停成员用量遥测缓存，并一次性自动恢复历史残留 daily_cap（绝不误恢复 manual）
# ==============================================================================

def _resolve_db_fn(db_or_fn):
    if callable(db_or_fn):
        return db_or_fn
    import db_backend
    return lambda: db_backend.connect(db_or_fn)


def evaluate_daily_caps(db_or_fn, relay_db, lock=None, now=None):
    """巡检在开班级 active/paused 成员：同步遥测缓存，并一次性恢复历史残留 daily_cap（绝不误恢复 manual）。"""
    db_fn = _resolve_db_fn(db_or_fn)
    now_ts = time.time() if now is None else float(now)

    conn = db_fn()
    try:
        rows = conn.execute(
            "SELECT m.id, m.class_id, m.student_no, m.student_name, m.course_owner_ref, "
            "m.status, m.pause_reason, c.teacher_id, c.class_name, c.daily_limit_per_student "
            "FROM tp_class_members m "
            "JOIN tp_classes c ON c.id = m.class_id "
            "WHERE c.lifecycle = 'active' AND m.status IN ('active', 'paused')"
        ).fetchall()
    finally:
        conn.close()

    if not rows:
        return {"paused": 0, "recovered": 0}

    all_refs = [r["course_owner_ref"] for r in rows]
    ctel = _telemetry_get_class(relay_db, all_refs, now=now_ts)
    per_owner = ctel.get("per_owner") or {}

    toggles = []
    recovered_count = 0

    def _apply():
        nonlocal recovered_count
        wconn = db_fn()
        try:
            wconn.execute("BEGIN IMMEDIATE")
            for r in rows:
                ot = per_owner.get(r["course_owner_ref"])
                if ot:
                    today_used = int(ot.get("today_used_tokens") or 0)
                    total_used = int(ot.get("used_tokens") or 0)
                    _update_member_telemetry_cache(
                        wconn, r["id"], total_used, today_used,
                        ot.get("prompt_tokens_total"), ot.get("completion_tokens_total"),
                        ot.get("call_count"), ot.get("last_call_at"),
                    )

                fresh = wconn.execute(
                    "SELECT status, pause_reason FROM tp_class_members WHERE id = ?", (r["id"],)
                ).fetchone()
                if not fresh:
                    continue

                if fresh["status"] == "paused" and fresh["pause_reason"] == "daily_cap":
                    note = "单日防刷上限已下线，自动恢复本课专属 API Key"
                    wconn.execute(
                        "UPDATE tp_class_members SET status = 'active', pause_reason = NULL, updated_at = ? WHERE id = ?",
                        (now_ts, r["id"]),
                    )
                    org_service.audit(
                        wconn, "system", "tp_guardrail", None, "tp.member.resume", "tp_class_member", r["id"],
                        metadata={
                            "classId": r["class_id"],
                            "teacherId": r["teacher_id"],
                            "pauseReason": None,
                            "note": note,
                        },
                    )
                    toggles.append((r["course_owner_ref"], True))
                    recovered_count += 1
            wconn.execute("COMMIT")
        except BaseException:
            if wconn.in_transaction:
                wconn.execute("ROLLBACK")
            raise
        finally:
            wconn.close()

    if lock is not None:
        with lock:
            _apply()
    else:
        _apply()

    for owner_ref, enabled in toggles:
        _relay_set_owner_key_status(relay_db, owner_ref, enabled)

    return {"paused": 0, "recovered": recovered_count}


# ==============================================================================
# 内网网关 401 精确错误分类器（消除 New-API Invalid token 错误引导）
# ==============================================================================

def _classify_relay_err_resp(original_uri, http_code, err_type, err_code, message):
    path_only = urllib.parse.urlparse(str(original_uri or "").strip()).path
    if path_only.startswith("/v1/messages"):
        return http_code, {
            "type": "error",
            "error": {
                "type": err_type,
                "code": err_code,
                "message": message,
            },
        }
    return http_code, {
        "error": {
            "type": err_type,
            "code": err_code,
            "param": "",
            "message": message,
        },
    }


def _fetch_upstream_token_safe(provider_token_id):
    if provider_token_id is None:
        return None
    try:
        cfg = relay.NewApiConfig.from_env()
        if not cfg.enabled:
            return None
        cfg.timeout = min(float(cfg.timeout or 2.0), 2.0)
        client = relay.NewApiClient(cfg)
        return client.get_token(int(provider_token_id))
    except Exception:
        return None


def classify_relay_401(db_fn, relay_db, raw_key, original_uri=""):
    """对上游 New-API 返回 401 的请求按真实密钥/课程/额度状态给出精确错误码与协议信封。"""
    key_str = str(raw_key or "").strip()
    if not key_str:
        return _classify_relay_err_resp(
            original_uri, 401, "authentication_error", "missing_api_key",
            "缺少 API Key，请在请求头中提供课程专属密钥。",
        )

    candidate_hashes = [relay.digest(key_str)]
    if not key_str.startswith("sk-"):
        candidate_hashes.append(relay.digest("sk-" + key_str))

    rconn = relay.connect(relay_db)
    try:
        placeholders = ",".join("?" for _ in candidate_hashes)
        krow = rconn.execute(
            "SELECT id, owner_ref, status, state, upstream_status, provider_token_id, "
            "quota, remaining_quota, used_quota "
            "FROM relay_keys WHERE key_hash IN (%s) LIMIT 1" % placeholders,
            tuple(candidate_hashes),
        ).fetchone()
    finally:
        rconn.close()

    if not krow:
        return _classify_relay_err_resp(
            original_uri, 401, "authentication_error", "invalid_api_key",
            "API Key 无效，请检查是否完整复制了本课专属密钥。",
        )

    kstatus = str(krow["status"] or krow["state"] or "").lower()
    kstate = str(krow["state"] or "").lower()
    is_revoked = kstatus in ("revoked", "revoking") or kstate in ("revoked", "revoking")

    owner_ref = krow["owner_ref"]
    conn = db_fn()
    try:
        mrow = conn.execute(
            "SELECT m.id, m.status, m.pause_reason, m.total_quota, m.used_tokens_cached, c.lifecycle "
            "FROM tp_class_members m "
            "JOIN tp_classes c ON c.id = m.class_id "
            "WHERE m.course_owner_ref = ? "
            "ORDER BY m.created_at DESC LIMIT 1",
            (owner_ref,),
        ).fetchone()
        srow = None
        mship = None
        if not mrow and not is_revoked:
            srow = conn.execute(
                "SELECT owner_ref, user_id, org_id, balance, spent, risk_status "
                "FROM students WHERE owner_ref = ? LIMIT 1",
                (owner_ref,),
            ).fetchone()
            if srow and srow["user_id"] and srow["org_id"]:
                mship = conn.execute(
                    "SELECT admission_status FROM org_memberships WHERE user_id = ? AND org_id = ? LIMIT 1",
                    (srow["user_id"], srow["org_id"]),
                ).fetchone()
    finally:
        conn.close()

    if mrow and (mrow["lifecycle"] == "archived" or mrow["status"] == "archived"):
        return _classify_relay_err_resp(
            original_uri, 403, "permission_error", "course_archived",
            "该课程已结课归档，本课专属 API Key 已停用。",
        )

    if is_revoked:
        return _classify_relay_err_resp(
            original_uri, 401, "authentication_error", "key_revoked",
            "该 API Key 已重置失效，请登录学生端获取最新密钥。",
        )

    if kstatus == "active":
        if mrow:
            if mrow["status"] == "paused":
                return _classify_relay_err_resp(
                    original_uri, 403, "permission_error", "key_paused",
                    "当前课程 API Key 已被任课教师暂停使用，请联系任课教师确认。",
                )
            total_quota = int(mrow["total_quota"] or 0)
            if total_quota <= 0:
                return _classify_relay_err_resp(
                    original_uri, 402, "insufficient_quota", "insufficient_quota",
                    "当前课程尚未配发可用算力额度，请联系任课教师配发。",
                )
            tok = _fetch_upstream_token_safe(krow["provider_token_id"])
            if tok is not None:
                up_status = int(tok.get("status") or 0)
                unlimited = bool(tok.get("unlimited_quota"))
                remain_q = int(tok.get("remain_quota") or 0)
                if up_status == 4 or (not unlimited and remain_q <= 0):
                    return _classify_relay_err_resp(
                        original_uri, 402, "insufficient_quota", "insufficient_quota",
                        "当前课程算力配额已用尽，请联系任课教师补充配额。",
                    )
            else:
                if int(krow["upstream_status"] or 1) == 4 or (
                    krow["remaining_quota"] is not None and int(krow["remaining_quota"]) <= 0
                ):
                    return _classify_relay_err_resp(
                        original_uri, 402, "insufficient_quota", "insufficient_quota",
                        "当前课程算力配额已用尽，请联系任课教师补充配额。",
                    )
            if int(mrow["used_tokens_cached"] or 0) >= total_quota:
                return _classify_relay_err_resp(
                    original_uri, 402, "insufficient_quota", "insufficient_quota",
                    "当前课程算力配额已用尽，请联系任课教师补充配额。",
                )
        elif srow:
            adm = str(mship["admission_status"] or "") if mship else ""
            if adm == "disabled":
                return _classify_relay_err_resp(
                    original_uri, 403, "permission_error", "account_disabled",
                    "您的账号已被停用，请联系管理员处理。",
                )
            if adm == "pending_review":
                return _classify_relay_err_resp(
                    original_uri, 403, "permission_error", "pending_review",
                    "您的账号尚未通过准入审核，暂不可调用模型。",
                )
            rstatus = str(srow["risk_status"] or "normal")
            if rstatus == "frozen":
                return _classify_relay_err_resp(
                    original_uri, 403, "permission_error", "key_paused",
                    "当前 API Key 已被冻结，请联系管理员处理。",
                )
            tok = _fetch_upstream_token_safe(krow["provider_token_id"])
            if tok is not None:
                up_status = int(tok.get("status") or 0)
                unlimited = bool(tok.get("unlimited_quota"))
                remain_q = int(tok.get("remain_quota") or 0)
                if up_status == 4 or (not unlimited and remain_q <= 0):
                    return _classify_relay_err_resp(
                        original_uri, 402, "insufficient_quota", "insufficient_quota",
                        "当前算力配额已用尽，请联系管理员补充配额。",
                    )
            elif int(krow["upstream_status"] or 1) == 4 or (
                krow["remaining_quota"] is not None and int(krow["remaining_quota"]) <= 0
            ):
                return _classify_relay_err_resp(
                    original_uri, 402, "insufficient_quota", "insufficient_quota",
                    "当前算力配额已用尽，请联系管理员补充配额。",
                )
            if int(srow["balance"] or 0) - int(srow["spent"] or 0) <= 0:
                return _classify_relay_err_resp(
                    original_uri, 402, "insufficient_quota", "insufficient_quota",
                    "当前算力配额已用尽，请联系管理员补充配额。",
                )

    return _classify_relay_err_resp(
        original_uri, 401, "authentication_error", "invalid_api_key",
        "API Key 鉴权失败，请检查密钥状态或联系任课教师。",
    )
