"""平台统一邮件发送公共模块：优先 Resend HTTP API，回退 SMTP（零第三方依赖）。"""
import email.message
import email.utils
import html
import json
import os
import smtplib
import urllib.error
import urllib.request


DEFAULT_RESEND_API_BASE = "https://api.resend.com"
DEFAULT_USER_AGENT = "Huanxi-Campus-OTP/1.0"


class EmailSendError(RuntimeError):
    """邮件发送失败异常（消息中绝不包含凭据或密钥）。"""


def mask_email(raw_email):
    """脱敏邮箱地址，兼容 '显示名 <user@domain.com>' 格式而不破坏尖括号。"""
    raw = str(raw_email or "").strip()
    if not raw:
        return ""
    display_name, addr = email.utils.parseaddr(raw)
    target = (addr or raw).strip()
    if "@" not in target:
        return "***"
    local, domain = target.split("@", 1)
    if len(local) <= 1:
        masked_local = (local or "*") + "***"
    elif len(local) == 2:
        masked_local = local[0] + "***"
    else:
        masked_local = local[:2] + "***"
    masked_addr = "%s@%s" % (masked_local, domain)
    if display_name:
        return "%s <%s>" % (display_name, masked_addr)
    return masked_addr


def resend_config():
    """读取 Resend 环境变量配置：(api_key, sender, api_base)。"""
    api_key = os.environ.get("RESEND_API_KEY", "").strip()
    sender = os.environ.get("RESEND_FROM", "").strip() or os.environ.get("SMTP_FROM", "").strip()
    api_base = (os.environ.get("RESEND_API_BASE", "").strip() or DEFAULT_RESEND_API_BASE).rstrip("/")
    return api_key, sender, api_base


def smtp_config():
    """读取传统 SMTP 环境变量配置：(host, port, tls_mode, user, password, sender)。"""
    host = os.environ.get("SMTP_HOST", "").strip()
    port_raw = os.environ.get("SMTP_PORT", "465").strip() or "465"
    try:
        port = int(port_raw)
    except ValueError:
        port = 465
    tls_mode = os.environ.get("SMTP_TLS_MODE", "").strip().lower()
    if tls_mode not in ("ssl", "starttls"):
        tls_mode = "starttls" if port == 587 else "ssl"
    user = os.environ.get("SMTP_USER", "").strip()
    password = os.environ.get("SMTP_PASSWORD", "").strip()
    sender = os.environ.get("SMTP_FROM", "").strip() or user
    return host, port, tls_mode, user, password, sender


def render_otp_email(product_name, label, code=None, is_test=False):
    """生成纯文本与简洁 HTML 验证码/自检邮件内容，对展示字段做 HTML 转义。"""
    prod_str = str(product_name or "浣溪 AI Lab").strip()
    label_str = str(label or "邮箱验证").strip()
    code_str = str(code or "").strip()

    safe_prod = html.escape(prod_str)
    safe_label = html.escape(label_str)
    safe_code = html.escape(code_str)

    if is_test:
        subject = "[%s] %s" % (prod_str, label_str)
        text_body = (
            "这是一封来自 %s（浣溪运营后台）的邮件通道测试邮件。\n"
            "如果您收到此邮件，说明邮件验证码发信通道已配置成功。\n" % prod_str
        )
        html_body = (
            '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;'
            'max-width:520px;margin:0 auto;padding:24px;color:#1e293b;background:#ffffff;'
            'border:1px solid #e2e8f0;border-radius:12px;">'
            '<div style="font-size:16px;font-weight:700;color:#4f46e5;margin-bottom:12px;">'
            '%s</div>'
            '<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">'
            '这是一封来自 <strong>%s</strong>（浣溪运营后台）的 <strong>%s</strong> 测试邮件。</p>'
            '<p style="margin:0;font-size:13px;color:#475569;line-height:1.6;">'
            '如果您收到此邮件，说明邮件验证码发信通道已配置成功。</p>'
            '</div>'
        ) % (safe_prod, safe_prod, safe_label)
        return subject, text_body, html_body

    subject = "[%s] %s验证码" % (prod_str, label_str)
    text_body = (
        "您正在进行「%s」。\n\n"
        "本次邮箱验证码为：%s\n"
        "有效期 10 分钟，请勿向他人泄露。\n" % (label_str, code_str)
    )
    html_body = (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;'
        'max-width:520px;margin:0 auto;padding:24px;color:#1e293b;background:#ffffff;'
        'border:1px solid #e2e8f0;border-radius:12px;">'
        '<div style="font-size:16px;font-weight:700;color:#4f46e5;margin-bottom:12px;">'
        '%s</div>'
        '<p style="margin:0 0 14px;font-size:14px;line-height:1.6;">'
        '您正在进行「<strong>%s</strong>」，本次邮箱验证码为：</p>'
        '<div style="margin:0 0 16px;padding:14px 18px;background:#f8fafc;'
        'border:1px solid #cbd5e1;border-radius:8px;text-align:center;'
        'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:28px;'
        'font-weight:700;letter-spacing:6px;color:#0f172a;">%s</div>'
        '<p style="margin:0;font-size:13px;color:#64748b;line-height:1.6;">'
        '验证码有效期为 10 分钟，如非本人操作请忽略本邮件，切勿向他人泄露。</p>'
        '</div>'
    ) % (safe_prod, safe_label, safe_code)
    return subject, text_body, html_body


def send_via_resend(api_key, sender, recipient, subject, text_body, html_body=None, api_base=None, timeout=10):
    """通过 Resend HTTP API 发送单封邮件；失败统一抛出 EmailSendError（绝不泄露密钥）。"""
    key = str(api_key or "").strip()
    from_addr = str(sender or "").strip()
    to_addr = str(recipient or "").strip()
    if not key or not from_addr or not to_addr:
        raise EmailSendError("Resend 发信参数不完整")

    base = (str(api_base or "").strip() or DEFAULT_RESEND_API_BASE).rstrip("/")
    url = base + "/emails"
    payload = {
        "from": from_addr,
        "to": [to_addr],
        "subject": str(subject or ""),
        "text": str(text_body or ""),
    }
    if html_body:
        payload["html"] = str(html_body)

    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body_bytes,
        headers={
            "Authorization": "Bearer " + key,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": DEFAULT_USER_AGENT,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = int(getattr(resp, "status", 200))
            raw = resp.read(65536)
    except urllib.error.HTTPError as exc:
        raise EmailSendError("Resend HTTP %d" % int(exc.code)) from None
    except (urllib.error.URLError, OSError, TimeoutError, ValueError) as exc:
        raise EmailSendError("Resend network error: %s" % type(exc).__name__) from None

    if status < 200 or status >= 300:
        raise EmailSendError("Resend HTTP %d" % status)
    if not raw:
        return {}
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return {}


def send_via_smtp(host, port, tls_mode, user, password, sender, recipient, subject, text_body, html_body=None, timeout=10):
    """通过传统 SMTP（SSL 或 STARTTLS）发送单封邮件；失败统一抛出 EmailSendError。"""
    msg = email.message.EmailMessage()
    msg["From"] = str(sender or "").strip()
    msg["To"] = str(recipient or "").strip()
    msg["Subject"] = str(subject or "")
    msg.set_content(str(text_body or ""))
    if html_body:
        msg.add_alternative(str(html_body), subtype="html")

    try:
        if str(tls_mode or "").lower() == "starttls":
            with smtplib.SMTP(host, int(port), timeout=timeout) as client:
                client.ehlo()
                client.starttls()
                client.ehlo()
                if user and password:
                    client.login(user, password)
                client.send_message(msg)
        else:
            with smtplib.SMTP_SSL(host, int(port), timeout=timeout) as client:
                if user and password:
                    client.login(user, password)
                client.send_message(msg)
    except (smtplib.SMTPException, OSError, TimeoutError) as exc:
        raise EmailSendError("SMTP send failed: %s" % type(exc).__name__) from None
