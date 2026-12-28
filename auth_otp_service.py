"""教育邮箱 OTP 四态准入与后台员工账密登录服务。"""
import hashlib
import hmac
import os
import secrets
import time

import authz
import config
import email_sender
import org_service
from identity import normalize_identity, owner_ref_of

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
LOCK_SECONDS = 60
REMEMBER_SESSION_SECONDS = 30 * 86400
DEFAULT_SESSION_SECONDS = 8 * 3600


def _otp_hash(org_id, email_norm, code):
    payload = f"{org_id}:{email_norm}:{code}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _valid_email_format(email_norm):
    if not email_norm or len(email_norm) > 120 or email_norm.count("@") != 1:
        return False
    local, domain = email_norm.split("@", 1)
    return bool(local) and len(local) <= 64 and "." in domain and not domain.startswith(".") and not domain.endswith(".")


def _resolve_org_and_check_email(conn, org_slug, email_raw):
    slug = str(org_slug or "").strip().lower()
    email_norm = normalize_identity("email", str(email_raw or "").strip())
    org_row = conn.execute(
        "SELECT id, slug, name, status FROM organizations WHERE slug = ? AND status = 'active'",
        (slug,),
    ).fetchone()
    if not org_row:
        return None, email_norm, None, (404, {"error": "未找到所选合作学院"})
    domains = [
        r["domain_suffix"].lower()
        for r in conn.execute(
            "SELECT domain_suffix FROM org_email_domains WHERE org_id = ? ORDER BY domain_suffix",
            (org_row["id"],),
        ).fetchall()
    ]
    primary_suffix = domains[0] if domains else "@edu.cn"
    if not _valid_email_format(email_norm) or not any(
        email_norm.endswith(suffix) and len(email_norm) > len(suffix)
        for suffix in domains
    ):
        return None, email_norm, domains, (400, {"error": f"请使用所选学院的教育邮箱（{primary_suffix}）登录"})
    return org_row, email_norm, domains, None


def _smtp_config():
    host, port, _tls_mode, user, password, sender = email_sender.smtp_config()
    return host, port, user, password, sender


def _send_smtp_code(host, port, user, password, sender, recipient, org_name, code, tls_mode=None):
    subject, text_body, html_body = email_sender.render_otp_email(
        config.V1_PRODUCT_NAME, f"{org_name}邮箱登录", code=code
    )
    resolved_tls = tls_mode or ("starttls" if int(port) == 587 else "ssl")
    email_sender.send_via_smtp(
        host, port, resolved_tls, user, password, sender, recipient,
        subject, text_body, html_body=html_body, timeout=10,
    )


def _record_login_failure(conn, owner_ref, now):
    fail = conn.execute(
        "SELECT failures, locked_until FROM login_failures WHERE owner_ref = ?",
        (owner_ref,),
    ).fetchone()
    failures = (int(fail["failures"]) if fail else 0) + 1
    locked_until = now + LOCK_SECONDS if failures >= OTP_MAX_ATTEMPTS else 0
    stored = 0 if locked_until else failures
    conn.execute(
        "INSERT INTO login_failures (owner_ref, failures, locked_until, updated_at) "
        "VALUES (?, ?, ?, ?) ON CONFLICT(owner_ref) DO UPDATE SET failures = ?, "
        "locked_until = ?, updated_at = ?",
        (owner_ref, stored, locked_until, now, stored, locked_until, now),
    )
    return failures, locked_until


def send_code(db_fn, lock, org_slug, email, client_ip=None):
    resend_key, resend_from, resend_base = email_sender.resend_config()
    smtp_host, smtp_port, smtp_tls_mode, smtp_user, smtp_pass, smtp_from = email_sender.smtp_config()
    smtp_ready = bool(smtp_host and smtp_from and (not smtp_user or smtp_pass))
    dev_mode = os.environ.get("OTP_DEV_MODE", "").strip() == "1"

    if resend_key:
        if not resend_from:
            return 503, {"error": "邮件验证码发信服务（Resend）配置不完整，请配置 RESEND_FROM 或 SMTP_FROM"}
        target_channel = "resend"
    elif smtp_ready:
        target_channel = "smtp"
    elif dev_mode:
        target_channel = "dev"
    else:
        return 503, {"error": "邮件验证码服务尚未配置"}

    now = time.time()
    otp_id = "otp_" + secrets.token_hex(12)

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            org_row, email_norm, _, err = _resolve_org_and_check_email(conn, org_slug, email)
            if err:
                conn.execute("ROLLBACK")
                return err
            org_id = org_row["id"]
            latest = conn.execute(
                "SELECT created_at FROM email_otp_codes WHERE org_id = ? AND email_norm = ? "
                "ORDER BY created_at DESC LIMIT 1",
                (org_id, email_norm),
            ).fetchone()
            if latest and (now - float(latest["created_at"])) < OTP_COOLDOWN_SECONDS:
                wait_sec = int(OTP_COOLDOWN_SECONDS - (now - float(latest["created_at"]))) + 1
                conn.execute("ROLLBACK")
                return 429, {"error": f"发送过于频繁，请 {wait_sec} 秒后再试", "cooldownSeconds": wait_sec}

            email_count = conn.execute(
                "SELECT COUNT(*) FROM email_otp_codes WHERE org_id = ? AND email_norm = ? AND created_at >= ?",
                (org_id, email_norm, now - OTP_WINDOW_SECONDS),
            ).fetchone()[0]
            if email_count >= OTP_MAX_PER_EMAIL_WINDOW:
                conn.execute("ROLLBACK")
                return 429, {"error": "15 分钟内请求验证码次数过多，请稍后再试"}

            if client_ip:
                ip_count = conn.execute(
                    "SELECT COUNT(*) FROM email_otp_codes WHERE client_ip = ? AND created_at >= ?",
                    (client_ip, now - OTP_WINDOW_SECONDS),
                ).fetchone()[0]
                if ip_count >= _otp_max_per_ip_window():
                    conn.execute("ROLLBACK")
                    return 429, {"error": "当前网络请求验证码过于频繁，请稍后再试"}

            if target_channel in ("resend", "smtp"):
                code = f"{secrets.randbelow(1000000):06d}"
                delivery_mode = target_channel
            else:
                dev_code = os.environ.get("OTP_DEV_CODE", "").strip()
                code = dev_code if dev_code else f"{secrets.randbelow(1000000):06d}"
                delivery_mode = "dev"

            conn.execute(
                "INSERT INTO email_otp_codes (id, org_id, email_norm, code_hash, client_ip, attempts, "
                "expires_at, consumed_at, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?)",
                (otp_id, org_id, email_norm, _otp_hash(org_id, email_norm, code), client_ip,
                 now + OTP_TTL_SECONDS, now),
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    if delivery_mode in ("resend", "smtp"):
        try:
            if delivery_mode == "resend":
                subject, text_body, html_body = email_sender.render_otp_email(
                    config.V1_PRODUCT_NAME, f"{org_row['name']}邮箱登录", code=code
                )
                email_sender.send_via_resend(
                    resend_key, resend_from, email_norm, subject, text_body,
                    html_body=html_body, api_base=resend_base, timeout=10,
                )
            else:
                _send_smtp_code(
                    smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from,
                    email_norm, org_row["name"], code, tls_mode=smtp_tls_mode,
                )
        except Exception:
            with lock:
                conn = db_fn()
                try:
                    conn.execute("BEGIN IMMEDIATE")
                    conn.execute("DELETE FROM email_otp_codes WHERE id = ?", (otp_id,))
                    conn.execute("COMMIT")
                finally:
                    conn.close()
            return 503, {"error": "验证码邮件发送失败，请稍后重试"}

    return 200, {"ok": True, "cooldownSeconds": OTP_COOLDOWN_SECONDS, "deliveryMode": delivery_mode}


def _total_granted_for_owner(conn, owner_ref):
    row = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM ledger WHERE owner_ref = ? AND amount > 0",
        (owner_ref,),
    ).fetchone()
    return int(row["total"] or 0) if row else 0


def grant_initial_v1_quota(conn, org_id, user_id, owner_ref, now=None):
    """幂等发放 V1 初始额度（默认 1,000,000），返回实际新发放额度和当前总授权额度。"""
    now = now or time.time()
    policy = conn.execute(
        "SELECT initial_member_quota FROM org_policies WHERE org_id = ?",
        (org_id,),
    ).fetchone()
    initial_quota = int(policy["initial_member_quota"]) if policy and policy["initial_member_quota"] else config.V1_INITIAL_MEMBER_QUOTA
    grant_rid = "v1_init_grant:%s:%s" % (org_id, user_id)
    existing = conn.execute(
        "SELECT 1 FROM ledger WHERE owner_ref = ? AND request_id = ?",
        (owner_ref, grant_rid),
    ).fetchone()
    granted = 0
    if not existing:
        conn.execute(
            "UPDATE students SET balance = balance + ? WHERE owner_ref = ?",
            (initial_quota, owner_ref),
        )
        conn.execute(
            "INSERT INTO ledger (owner_ref, user_id, org_id, title, amount, kind, request_id, created_at) "
            "VALUES (?, ?, ?, '教育邮箱认证初始算力', ?, 'initial_grant', ?, ?)",
            (owner_ref, user_id, org_id, initial_quota, grant_rid, now),
        )
        granted = initial_quota
    return granted, _total_granted_for_owner(conn, owner_ref)


def verify_code(db_fn, lock, relay_db, issue_key_fn, sync_quota_fn, token_digest_fn,
                org_slug, email, code, remember_me=False, request_id=None):
    code_str = str(code or "").strip()
    now = time.time()

    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            org_row, email_norm, _, err = _resolve_org_and_check_email(conn, org_slug, email)
            if err:
                conn.execute("ROLLBACK")
                return err
            if not code_str or len(code_str) > 16:
                conn.execute("ROLLBACK")
                return 400, {"error": "请输入邮箱收到的 6 位验证码"}

            org_id = org_row["id"]
            owner_ref = owner_ref_of("email", email_norm)

            fail = conn.execute(
                "SELECT failures, locked_until FROM login_failures WHERE owner_ref = ?",
                (owner_ref,),
            ).fetchone()
            if fail and float(fail["locked_until"] or 0) > now:
                wait_sec = int(float(fail["locked_until"]) - now) + 1
                conn.execute("ROLLBACK")
                return 429, {"error": f"尝试次数过多，请 {wait_sec} 秒后再试"}

            otp_row = conn.execute(
                "SELECT * FROM email_otp_codes WHERE org_id = ? AND email_norm = ? "
                "AND consumed_at IS NULL AND expires_at >= ? ORDER BY created_at DESC LIMIT 1",
                (org_id, email_norm, now),
            ).fetchone()
            candidate_hash = _otp_hash(org_id, email_norm, code_str)
            matched = otp_row is not None and hmac.compare_digest(candidate_hash, otp_row["code_hash"])
            if not matched:
                if otp_row is not None:
                    attempts = int(otp_row["attempts"] or 0) + 1
                    if attempts >= OTP_MAX_ATTEMPTS:
                        conn.execute(
                            "UPDATE email_otp_codes SET attempts = ?, consumed_at = ? WHERE id = ?",
                            (attempts, now, otp_row["id"]),
                        )
                        conn.execute(
                            "INSERT INTO login_failures (owner_ref, failures, locked_until, updated_at) "
                            "VALUES (?, 0, ?, ?) ON CONFLICT(owner_ref) DO UPDATE SET failures = 0, "
                            "locked_until = ?, updated_at = ?",
                            (owner_ref, now + LOCK_SECONDS, now, now + LOCK_SECONDS, now),
                        )
                        conn.execute("COMMIT")
                        return 429, {"error": "验证码连续输错 5 次，已作废并锁定 60 秒，请稍后重新获取"}
                    conn.execute(
                        "UPDATE email_otp_codes SET attempts = ? WHERE id = ?",
                        (attempts, otp_row["id"]),
                    )
                _, locked_until = _record_login_failure(conn, owner_ref, now)
                conn.execute("COMMIT")
                if locked_until:
                    return 429, {"error": "尝试次数过多，请 60 秒后再试"}
                return 401, {"error": "验证码不正确或已过期"}

            # 核验成功，作废本次验证码并清理失败计数
            conn.execute("UPDATE email_otp_codes SET consumed_at = ? WHERE id = ?", (now, otp_row["id"]))
            conn.execute("DELETE FROM login_failures WHERE owner_ref = ?", (owner_ref,))

            wl_row = conn.execute(
                "SELECT * FROM org_whitelist_entries WHERE org_id = ? AND email_norm = ?",
                (org_id, email_norm),
            ).fetchone()
            ident_row = conn.execute(
                "SELECT user_id FROM user_identities WHERE kind = 'email' AND value_norm = ?",
                (email_norm,),
            ).fetchone()
            user_id = ident_row["user_id"] if ident_row else None

            if user_id:
                other_org = conn.execute(
                    "SELECT org_id FROM org_memberships WHERE user_id = ? AND org_id != ?",
                    (user_id, org_id),
                ).fetchone()
                membership = conn.execute(
                    "SELECT * FROM org_memberships WHERE org_id = ? AND user_id = ?",
                    (org_id, user_id),
                ).fetchone()
                if other_org and not membership:
                    conn.execute("ROLLBACK")
                    return 409, {"error": "该邮箱已关联其他学院账户"}
            else:
                membership = None

            if membership and membership["admission_status"] == "disabled":
                conn.execute("COMMIT")
                return 403, {"error": "该学院账户已被停用，请联系校内运营"}

            if membership and membership["admission_status"] == "active":
                admission_status = "active"
            elif wl_row is not None:
                admission_status = "active"
            else:
                admission_status = "pending_review"

            display_name = (
                (wl_row["name"] if wl_row and wl_row["name"] else None)
                or (membership["name"] if membership and membership["name"] else None)
                or email_norm.split("@", 1)[0]
            )
            student_row = conn.execute("SELECT * FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
            degree = (
                (wl_row["degree"] if wl_row and wl_row["degree"] else None)
                or (student_row["degree"] if student_row and "degree" in student_row.keys() and student_row["degree"] else None)
                or "本科"
            )

            if not user_id:
                user_id = "u_" + secrets.token_hex(12)
                conn.execute(
                    "INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)",
                    (user_id, display_name, now),
                )
                conn.execute(
                    "INSERT INTO user_identities (user_id, kind, value_norm, value_display, source, verified_at) "
                    "VALUES (?, 'email', ?, ?, 'otp', ?)",
                    (user_id, email_norm, email_norm, now),
                )

            if membership is None:
                ext_ref = "email:" + email_norm
                conn.execute(
                    "INSERT INTO org_memberships (org_id, user_id, role, admission_status, external_ref, "
                    "student_id, email, name, joined_at) VALUES (?, ?, 'org_member', ?, ?, ?, ?, ?, ?)",
                    (org_id, user_id, admission_status, ext_ref,
                     wl_row["student_id"] if wl_row else None, email_norm, display_name, now),
                )
            else:
                conn.execute(
                    "UPDATE org_memberships SET admission_status = ?, email = COALESCE(email, ?), "
                    "name = COALESCE(NULLIF(?, ''), name), "
                    "student_id = COALESCE(student_id, ?) WHERE org_id = ? AND user_id = ?",
                    (admission_status, email_norm, display_name,
                     wl_row["student_id"] if wl_row else None, org_id, user_id),
                )

            if student_row is None:
                conn.execute(
                    "INSERT INTO students (owner_ref, mode, identity, pw_salt, pw_hash, balance, spent, "
                    "created_at, user_id, org_id, degree, risk_status) "
                    "VALUES (?, 'email', ?, ?, ?, 0, 0, ?, ?, ?, ?, 'normal')",
                    (owner_ref, email_norm, secrets.token_hex(16), secrets.token_hex(32),
                     now, user_id, org_id, degree),
                )
            else:
                conn.execute(
                    "UPDATE students SET user_id = COALESCE(user_id, ?), org_id = COALESCE(org_id, ?), "
                    "degree = COALESCE(NULLIF(?, ''), degree) WHERE owner_ref = ?",
                    (user_id, org_id, degree, owner_ref),
                )

            if wl_row is not None and not wl_row["matched_user_id"]:
                conn.execute(
                    "UPDATE org_whitelist_entries SET matched_user_id = ? WHERE org_id = ? AND email_norm = ?",
                    (user_id, org_id, email_norm),
                )

            total_granted = 0
            if admission_status == "active":
                _, total_granted = grant_initial_v1_quota(conn, org_id, user_id, owner_ref, now=now)

            final_student = conn.execute(
                "SELECT degree, risk_status, risk_reason FROM students WHERE owner_ref = ?",
                (owner_ref,),
            ).fetchone()
            risk_status = final_student["risk_status"] if final_student else "normal"
            risk_reason = final_student["risk_reason"] if final_student else None
            final_degree = (final_student["degree"] if final_student and final_student["degree"] else degree)

            ttl = REMEMBER_SESSION_SECONDS if remember_me else DEFAULT_SESSION_SECONDS
            expires_at = now + ttl
            session_token = secrets.token_urlsafe(32)
            conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
            conn.execute(
                "INSERT INTO sessions (token_hash, owner_ref, user_id, org_id, expires_at, demo) "
                "VALUES (?, ?, ?, ?, ?, 0)",
                (token_digest_fn(session_token), owner_ref, user_id, org_id, expires_at),
            )
            org_service.audit(
                conn, user_id, authz.ORG_MEMBER, org_id, "auth.email_verified", "membership", user_id,
                request_id=request_id,
                metadata={"admissionStatus": admission_status, "rememberMe": bool(remember_me)},
            )
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    initial_plain_key = None
    if admission_status == "active":
        req_id = str(request_id or ("otp-" + secrets.token_hex(8)))[:64]
        key_res, admitted = issue_key_fn(
            owner_ref, req_id, "email", email_norm, user_id, org_id, quota_override=total_granted
        )
        if admitted:
            initial_plain_key = key_res.get("plaintext")
        if callable(sync_quota_fn):
            try:
                sync_quota_fn(relay_db, owner_ref, total_granted)
            except Exception:
                pass

    return 200, {
        "ok": True,
        "token": session_token,
        "expiresAt": expires_at,
        "initialPlainKey": initial_plain_key,
        "user": {
            "userId": user_id,
            "name": display_name,
            "email": email_norm,
            "degree": final_degree,
            "orgId": org_id,
            "orgSlug": org_row["slug"],
            "orgName": org_row["name"],
            "admissionStatus": admission_status,
            "riskStatus": risk_status,
            "riskReason": risk_reason,
        },
    }


def staff_login(db_fn, lock, username, password, hash_password_fn, token_digest_fn,
                admin_username, admin_password, admin_session_seconds):
    uname = str(username or "").strip()
    pwd = str(password or "")
    if not uname or not pwd:
        return 401, {"error": "账号或密码错误"}
    fail_key = "staff:" + uname.lower()
    now = time.time()

    # 1) 无锁短读：校验锁定并取出数据库凭据（关闭连接后再算 scrypt）
    env_admin_match = bool(
        admin_username
        and admin_password
        and hmac.compare_digest(uname, admin_username)
        and hmac.compare_digest(pwd, admin_password)
    )
    conn = db_fn()
    try:
        fail = conn.execute(
            "SELECT failures, locked_until FROM login_failures WHERE owner_ref = ?",
            (fail_key,),
        ).fetchone()
        if fail and float(fail["locked_until"] or 0) > now:
            wait_sec = int(float(fail["locked_until"]) - now) + 1
            return 429, {"error": f"尝试次数过多，请 {wait_sec} 秒后再试"}
        cred_pre = None if env_admin_match else conn.execute(
            "SELECT c.*, u.disabled_at FROM user_credentials c JOIN users u ON u.id = c.user_id "
            "WHERE c.username = ?",
            (uname,),
        ).fetchone()
    finally:
        conn.close()

    # 2) 在锁外且不持有任何 DB 连接时执行 scrypt
    candidate = None
    if not env_admin_match and cred_pre and not cred_pre["disabled_at"]:
        salt = bytes.fromhex(cred_pre["pw_salt"])
        candidate = hash_password_fn(pwd, salt)

    # 3) 短写事务：二次确认未锁定/未停用后落盘失败计数或签发 session
    with lock:
        conn = db_fn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            fail = conn.execute(
                "SELECT failures, locked_until FROM login_failures WHERE owner_ref = ?",
                (fail_key,),
            ).fetchone()
            if fail and float(fail["locked_until"] or 0) > now:
                wait_sec = int(float(fail["locked_until"]) - now) + 1
                conn.execute("ROLLBACK")
                return 429, {"error": f"尝试次数过多，请 {wait_sec} 秒后再试"}

            # 1) 环境变量平台管理员账号（优先或兼容匹配）
            if admin_username and admin_password:
                name_ok = hmac.compare_digest(uname, admin_username)
                pass_ok = hmac.compare_digest(pwd, admin_password)
                if name_ok and pass_ok:
                    token = secrets.token_urlsafe(32)
                    conn.execute("DELETE FROM admin_sessions WHERE expires_at < ?", (now,))
                    conn.execute(
                        "INSERT INTO admin_sessions (token_hash, user_id, role, expires_at, demo) "
                        "VALUES (?, NULL, ?, ?, 0)",
                        (token_digest_fn(token), authz.PLATFORM_ADMIN, now + admin_session_seconds),
                    )
                    conn.execute("DELETE FROM login_failures WHERE owner_ref = ?", (fail_key,))
                    conn.execute("COMMIT")
                    return 200, {
                        "ok": True,
                        "token": token,
                        "role": authz.PLATFORM_ADMIN,
                        "orgId": None,
                        "orgSlug": None,
                        "orgName": "浣溪平台管理中心",
                        "username": uname,
                    }

            # 2) 数据库内 staff 凭据（使用锁外预计算哈希）
            cred = conn.execute(
                "SELECT c.*, u.disabled_at FROM user_credentials c JOIN users u ON u.id = c.user_id "
                "WHERE c.username = ?",
                (uname,),
            ).fetchone()
            if cred and not cred["disabled_at"] and candidate is not None and hmac.compare_digest(candidate, cred["pw_hash"]):
                user_id = cred["user_id"]
                is_platform = conn.execute(
                    "SELECT 1 FROM platform_admins WHERE user_id = ?", (user_id,)
                ).fetchone() is not None
                if is_platform:
                    token = secrets.token_urlsafe(32)
                    conn.execute("DELETE FROM admin_sessions WHERE expires_at < ?", (now,))
                    conn.execute(
                        "INSERT INTO admin_sessions (token_hash, user_id, role, expires_at, demo) "
                        "VALUES (?, ?, ?, ?, 0)",
                        (token_digest_fn(token), user_id, authz.PLATFORM_ADMIN, now + admin_session_seconds),
                    )
                    conn.execute("DELETE FROM login_failures WHERE owner_ref = ?", (fail_key,))
                    conn.execute("COMMIT")
                    return 200, {
                        "ok": True,
                        "token": token,
                        "role": authz.PLATFORM_ADMIN,
                        "orgId": None,
                        "orgSlug": None,
                        "orgName": "浣溪平台管理中心",
                        "username": uname,
                    }
                membership = conn.execute(
                    "SELECT m.*, o.slug AS org_slug, o.name AS org_name FROM org_memberships m "
                    "JOIN organizations o ON o.id = m.org_id "
                    "WHERE m.user_id = ? AND m.admission_status = 'active' "
                    "AND m.role IN ('org_operator', 'org_admin', 'college_viewer') LIMIT 1",
                    (user_id,),
                ).fetchone()
                if membership:
                    owner_ref = "staff:" + user_id
                    student = conn.execute("SELECT 1 FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
                    if not student:
                        conn.execute(
                            "INSERT INTO students (owner_ref, mode, identity, pw_salt, pw_hash, balance, "
                            "spent, created_at, user_id, org_id) VALUES (?, 'staff', ?, ?, ?, 0, 0, ?, ?, ?)",
                            (owner_ref, uname, secrets.token_hex(16), secrets.token_hex(32),
                             now, user_id, membership["org_id"]),
                        )
                    token = secrets.token_urlsafe(32)
                    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
                    conn.execute(
                        "INSERT INTO sessions (token_hash, owner_ref, user_id, org_id, expires_at, demo) "
                        "VALUES (?, ?, ?, ?, ?, 0)",
                        (token_digest_fn(token), owner_ref, user_id, membership["org_id"],
                         now + DEFAULT_SESSION_SECONDS),
                    )
                    conn.execute("DELETE FROM login_failures WHERE owner_ref = ?", (fail_key,))
                    conn.execute("COMMIT")
                    return 200, {
                        "ok": True,
                        "token": token,
                        "role": membership["role"],
                        "orgId": membership["org_id"],
                        "orgSlug": membership["org_slug"],
                        "orgName": membership["org_name"],
                        "username": uname,
                    }

            _, locked_until = _record_login_failure(conn, fail_key, now)
            conn.execute("COMMIT")
            if locked_until:
                return 429, {"error": "尝试次数过多，请 60 秒后再试"}
            return 401, {"error": "账号或密码错误"}
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()
