"""New-API 消费日志与网关错误日志增量遥测同步模块。

纯 Python 3 标准库 + SQLite WAL 参数化查询，绝不存储或打印 API Key 明文。
"""
import datetime
import json
import os
import sqlite3
import threading
import time

import config
import db_backend
import relay


_INIT_LOCK = threading.Lock()
_INITIALIZED_TELEMETRY_DBS = set()
_SYNC_LOCK = threading.Lock()
_LAST_SYNC_AT = {}


def _default_model_ids():
    return [m["id"] for m in getattr(config, "V1_ALLOWED_MODELS", ())] or ["deepseek-flash", "deepseek-v4-pro"]


def _telemetry_cache_key(relay_db):
    pair = db_backend.targets()
    if pair is not None:
        return ("pg", str(pair[1]))
    abs_path = os.path.abspath(str(relay_db))
    try:
        st_ino = int(os.stat(abs_path).st_ino)
    except OSError:
        return None
    return ("sqlite", abs_path, st_ino)


TELEMETRY_STATEMENTS = [
    """CREATE TABLE IF NOT EXISTS relay_usage_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'newapi',
  upstream_log_id TEXT,
  owner_ref TEXT NOT NULL,
  token_name TEXT,
  model TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  quota INTEGER NOT NULL DEFAULT 0,
  client_ip TEXT,
  client_app TEXT,
  status_code INTEGER NOT NULL DEFAULT 200,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  synced_at REAL NOT NULL
)""",
    "CREATE INDEX IF NOT EXISTS idx_usage_owner_time ON relay_usage_events(owner_ref, created_at)",
    """CREATE TABLE IF NOT EXISTS relay_hourly_rollups (
  owner_ref TEXT NOT NULL,
  hour_ts INTEGER NOT NULL,
  model TEXT NOT NULL,
  total_reqs INTEGER NOT NULL DEFAULT 0,
  ok_reqs INTEGER NOT NULL DEFAULT 0,
  fail_reqs INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_ref, hour_ts, model)
)""",
    "CREATE INDEX IF NOT EXISTS idx_hourly_owner_ts ON relay_hourly_rollups(owner_ref, hour_ts)",
    """CREATE TABLE IF NOT EXISTS relay_recent_health (
  id TEXT PRIMARY KEY,
  owner_ref TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'newapi',
  model TEXT,
  client_app TEXT
)""",
    "CREATE INDEX IF NOT EXISTS idx_health_owner_time ON relay_recent_health(owner_ref, created_at DESC)",
    """CREATE TABLE IF NOT EXISTS relay_sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
)""",
]

TELEMETRY_SCHEMA = ";\n".join(TELEMETRY_STATEMENTS) + ";"

RECENT_HEALTH_LIMIT = 20
DEFAULT_CLIENT_APP = "OpenAI SDK / API"


def _ensure_column(conn, table, column, ddl_type):
    cols = {row[1] for row in conn.execute("PRAGMA table_info(%s)" % table).fetchall()}
    if column not in cols:
        conn.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, column, ddl_type))


def init_telemetry(relay_db):
    """幂等初始化遥测相关数据库表与索引（进程内缓存去重，兼容 SQLite 文件重建与 PG）。"""
    key = _telemetry_cache_key(relay_db)
    if key is not None:
        with _INIT_LOCK:
            if key in _INITIALIZED_TELEMETRY_DBS:
                return
    with _INIT_LOCK:
        key = _telemetry_cache_key(relay_db)
        if key is not None and key in _INITIALIZED_TELEMETRY_DBS:
            return
        conn = relay.connect(relay_db)
        try:
            has_keys = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'relay_keys'"
            ).fetchone()
        finally:
            conn.close()
        if has_keys is None:
            relay.init(relay_db)
        conn = relay.connect(relay_db)
        try:
            for stmt in TELEMETRY_STATEMENTS:
                conn.execute(stmt)
            _ensure_column(conn, "relay_usage_events", "client_app", "TEXT")
            _ensure_column(conn, "relay_recent_health", "model", "TEXT")
            _ensure_column(conn, "relay_recent_health", "client_app", "TEXT")
        finally:
            conn.close()
        new_key = _telemetry_cache_key(relay_db)
        if new_key is not None:
            _INITIALIZED_TELEMETRY_DBS.add(new_key)


def _meta_get(conn, key, default=None):
    row = conn.execute("SELECT value FROM relay_sync_meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row is not None else default


def _meta_set(conn, key, value):
    conn.execute(
        "INSERT INTO relay_sync_meta (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, str(value)),
    )


def _resolve_owner_from_token_name(token_name, token_map):
    if not token_name:
        return None, None
    key_info = token_map.get(token_name)
    if key_info is not None:
        return key_info[0], key_info[1]
    if str(token_name).startswith(relay.KEY_PREFIX):
        rest = str(token_name)[len(relay.KEY_PREFIX):]
        owner = rest.split(":", 1)[0].strip()
        if owner:
            return owner, None
    return None, None


def _parse_other_json(item):
    if not isinstance(item, dict):
        return None
    raw = item.get("other")
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return None
        try:
            parsed = json.loads(text)
            return parsed if isinstance(parsed, dict) else None
        except ValueError:
            return None
    return None


def _detect_client_app(item, default=DEFAULT_CLIENT_APP):
    if not isinstance(item, dict):
        return default
    explicit = str(item.get("client_app") or item.get("clientApp") or "").strip()
    if explicit:
        return explicit
    other_obj = _parse_other_json(item)
    if other_obj is not None:
        explicit_other = str(other_obj.get("client_app") or other_obj.get("clientApp") or "").strip()
        if explicit_other:
            return explicit_other
    ua = str(item.get("ua") or item.get("user_agent") or "").strip()
    if not ua and other_obj is not None:
        ua = str(other_obj.get("ua") or other_obj.get("user_agent") or "").strip()
    ua_low = ua.lower()
    if ua_low:
        if "cursor" in ua_low:
            return "Cursor"
        if "claude" in ua_low or "anthropic" in ua_low:
            return "Claude Code"
        if "vscode" in ua_low or "vs code" in ua_low or "cline" in ua_low or "continue" in ua_low:
            return "VS Code"
        if "python" in ua_low or "openai-python" in ua_low or "httpx" in ua_low or "requests" in ua_low or "aiohttp" in ua_low:
            return "Python"
    if other_obj is not None:
        req_path = str(other_obj.get("request_path") or "").strip().lower()
        if req_path == "/v1/messages" or req_path.startswith("/v1/messages/") or req_path.startswith("/v1/messages?"):
            return "Claude Code"
        req_conv = other_obj.get("request_conversion")
        if isinstance(req_conv, (list, tuple)):
            for conv in req_conv:
                conv_low = str(conv or "").lower()
                if "claude" in conv_low or "anthropic" in conv_low:
                    return "Claude Code"
        elif isinstance(req_conv, str):
            conv_low = req_conv.lower()
            if "claude" in conv_low or "anthropic" in conv_low:
                return "Claude Code"
    return default


def _extract_latency_ms(item):
    if not isinstance(item, dict):
        return 0
    for field in ("latency_ms", "latencyMs", "elapsed_time"):
        val = item.get(field)
        if val is not None:
            try:
                return max(0, int(float(val)))
            except (TypeError, ValueError):
                pass
    other_obj = _parse_other_json(item)
    if other_obj is not None:
        admin_info = other_obj.get("admin_info")
        if isinstance(admin_info, dict):
            policy = admin_info.get("request_policy")
            if isinstance(policy, list):
                last_positive = None
                preferred_positive = None
                for entry in policy:
                    if not isinstance(entry, dict):
                        continue
                    raw_ms = entry.get("elapsed_ms")
                    if raw_ms is None:
                        continue
                    try:
                        ms_val = float(raw_ms)
                    except (TypeError, ValueError):
                        continue
                    if ms_val <= 0:
                        continue
                    ms_int = int(ms_val)
                    last_positive = ms_int
                    decision = entry.get("decision")
                    if isinstance(decision, dict):
                        action = str(decision.get("action") or "").strip().lower()
                        if action in ("success", "request_completed"):
                            preferred_positive = ms_int
                if preferred_positive is not None:
                    return preferred_positive
                if last_positive is not None:
                    return last_positive
    if item.get("request_time") is not None:
        try:
            return max(0, int(float(item["request_time"]) * 1000))
        except (TypeError, ValueError):
            pass
    if item.get("use_time") is not None:
        try:
            val = float(item["use_time"])
            return max(0, int(val * 1000))
        except (TypeError, ValueError):
            pass
    return 0


def _parse_timestamp(value, fallback=None):
    if value is None or value == "":
        return int(time.time() if fallback is None else fallback)
    if isinstance(value, (int, float)):
        return int(value)
    text = str(value).strip()
    try:
        return int(float(text))
    except ValueError:
        pass
    try:
        iso = text[:-1] + "+00:00" if text.endswith("Z") else text
        return int(datetime.datetime.fromisoformat(iso).timestamp())
    except ValueError:
        return int(time.time() if fallback is None else fallback)


def _upsert_hourly(conn, owner_ref, hour_ts, model, total_reqs=0, ok_reqs=0, fail_reqs=0, tokens=0):
    conn.execute(
        "INSERT INTO relay_hourly_rollups (owner_ref, hour_ts, model, total_reqs, ok_reqs, fail_reqs, tokens) "
        "VALUES (?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(owner_ref, hour_ts, model) DO UPDATE SET "
        "total_reqs = relay_hourly_rollups.total_reqs + excluded.total_reqs, "
        "ok_reqs = relay_hourly_rollups.ok_reqs + excluded.ok_reqs, "
        "fail_reqs = relay_hourly_rollups.fail_reqs + excluded.fail_reqs, "
        "tokens = relay_hourly_rollups.tokens + excluded.tokens",
        (owner_ref, int(hour_ts), str(model), int(total_reqs), int(ok_reqs), int(fail_reqs), int(tokens)),
    )


def _trim_recent_health(conn, owner_ref):
    conn.execute(
        "DELETE FROM relay_recent_health "
        "WHERE owner_ref = ? AND id NOT IN ("
        "SELECT id FROM relay_recent_health WHERE owner_ref = ? "
        "ORDER BY created_at DESC, id DESC LIMIT ?)",
        (owner_ref, owner_ref, RECENT_HEALTH_LIMIT),
    )


def _event_id_for_newapi_log(item):
    if item.get("id") is not None and str(item.get("id")).strip() != "":
        return "newapi:%s" % str(item["id"]).strip()
    raw = json.dumps(
        {
            "t": item.get("token_name"),
            "m": item.get("model_name") or item.get("model"),
            "c": item.get("created_at"),
            "p": item.get("prompt_tokens"),
            "o": item.get("completion_tokens"),
            "q": item.get("quota"),
            "i": item.get("ip") or item.get("client_ip"),
        },
        sort_keys=True,
        ensure_ascii=False,
    )
    return "newapi_h:" + relay.digest(raw)[:24]


def sync_once(relay_db, nginx_v1_log_path=None, min_interval_sec=0.0, non_blocking=False):
    """增量同步 New-API 消费日志与可选 Nginx 429/5xx JSON 日志（支持进程内节流与防重入）。"""
    sync_key = str(relay_db)
    try:
        min_iv = max(0.0, float(min_interval_sec or 0.0))
    except (TypeError, ValueError):
        min_iv = 0.0

    if min_iv > 0:
        last_at = _LAST_SYNC_AT.get(sync_key)
        if last_at is not None and (time.monotonic() - last_at) < min_iv:
            return {"skipped": True, "reason": "throttled"}

    acquired = _SYNC_LOCK.acquire(blocking=not bool(non_blocking))
    if not acquired:
        return {"skipped": True, "reason": "in_progress"}

    try:
        if min_iv > 0:
            last_at = _LAST_SYNC_AT.get(sync_key)
            if last_at is not None and (time.monotonic() - last_at) < min_iv:
                return {"skipped": True, "reason": "throttled"}
        res = _sync_once_impl(relay_db, nginx_v1_log_path=nginx_v1_log_path)
        _LAST_SYNC_AT[sync_key] = time.monotonic()
        return res
    finally:
        _SYNC_LOCK.release()


def _sync_once_impl(relay_db, nginx_v1_log_path=None):
    init_telemetry(relay_db)

    conn = relay.connect(relay_db)
    try:
        cursor_str = _meta_get(conn, "newapi_log_cursor", "0")
        try:
            cursor = max(0, int(cursor_str))
        except (TypeError, ValueError):
            cursor = 0
        key_rows = conn.execute(
            "SELECT id, owner_ref, token_name, key_prefix_hash FROM relay_keys ORDER BY created_at ASC"
        ).fetchall()
    finally:
        conn.close()

    token_map = {}
    prefix_map = {}
    for row in key_rows:
        if row["token_name"]:
            token_map[row["token_name"]] = (row["owner_ref"], row["id"])
        if row["key_prefix_hash"]:
            prefix_map[row["key_prefix_hash"]] = row["owner_ref"]

    client = relay._client()
    fetched_logs = []
    sync_error = None
    if client.config.enabled:
        page = 1
        page_size = 100
        try:
            while page <= 100:
                batch = client.list_logs(start_timestamp=cursor, page=page, size=page_size)
                if not batch:
                    break
                fetched_logs.extend(batch)
                if len(batch) < page_size:
                    break
                page += 1
        except relay.NewApiError as exc:
            sync_error = exc.category

    nginx_entries = []
    nginx_meta = None
    if nginx_v1_log_path and os.path.exists(nginx_v1_log_path):
        try:
            st = os.stat(nginx_v1_log_path)
            inode = int(st.st_ino)
            file_size = int(st.st_size)
        except OSError:
            st = None
        if st is not None:
            inode_key = "nginx_inode:%s" % nginx_v1_log_path
            offset_key = "nginx_offset:%s" % nginx_v1_log_path
            conn = relay.connect(relay_db)
            try:
                saved_inode = int(_meta_get(conn, inode_key, "0") or 0)
                saved_offset = int(_meta_get(conn, offset_key, "0") or 0)
            except (TypeError, ValueError):
                saved_inode = 0
                saved_offset = 0
            finally:
                conn.close()

            offset = 0 if (saved_inode != inode or saved_offset > file_size or saved_offset < 0) else saved_offset
            if offset < file_size:
                new_offset = offset
                with open(nginx_v1_log_path, "rb") as handle:
                    handle.seek(offset)
                    while True:
                        line_start = handle.tell()
                        raw_line = handle.readline()
                        if not raw_line:
                            break
                        text = raw_line.decode("utf-8", errors="replace").strip()
                        if not text:
                            new_offset = handle.tell()
                            continue
                        try:
                            parsed = json.loads(text)
                        except ValueError:
                            if not raw_line.endswith(b"\n"):
                                break
                            new_offset = handle.tell()
                            continue
                        new_offset = handle.tell()
                        if isinstance(parsed, dict):
                            nginx_entries.append((line_start, parsed))
                nginx_meta = (inode_key, inode, offset_key, new_offset)
            else:
                nginx_meta = (inode_key, inode, offset_key, offset)

    now_ts = time.time()
    nginx_apps_by_owner = {}
    if nginx_meta is not None:
        for _, entry in nginx_entries:
            key_sha16 = str(entry.get("key_sha16") or "").strip()
            owner_ref = prefix_map.get(key_sha16)
            if not owner_ref:
                continue
            detected = _detect_client_app(entry, default="")
            if detected:
                ts_val = _parse_timestamp(entry.get("ts") or entry.get("time") or entry.get("created_at"), fallback=now_ts)
                nginx_apps_by_owner.setdefault(owner_ref, []).append((ts_val, detected))

    newapi_count = 0
    nginx_count = 0
    touched_owners = set()

    conn = relay.connect(relay_db)
    try:
        conn.execute("BEGIN IMMEDIATE")
        max_seen_ts = cursor
        for item in fetched_logs:
            tname = str(item.get("token_name") or "").strip()
            owner_ref, key_id = _resolve_owner_from_token_name(tname, token_map)
            created_at = _parse_timestamp(item.get("created_at"), fallback=now_ts)
            if created_at > max_seen_ts:
                max_seen_ts = created_at
            if not owner_ref:
                continue

            event_id = _event_id_for_newapi_log(item)
            model = str(item.get("model_name") or item.get("model") or "unknown").strip() or "unknown"
            prompt_tokens = max(0, int(item.get("prompt_tokens") or 0))
            completion_tokens = max(0, int(item.get("completion_tokens") or 0))
            total_tokens = int(item.get("total_tokens") or 0)
            if total_tokens <= 0:
                total_tokens = prompt_tokens + completion_tokens
            quota_val = item.get("quota")
            quota_delta = max(0, int(quota_val)) if quota_val is not None else total_tokens
            client_ip = str(item.get("ip") or item.get("client_ip") or "").strip()
            client_app = _detect_client_app(item, default="")
            if not client_app and owner_ref in nginx_apps_by_owner:
                best = min(
                    (
                        (abs(nts - created_at), app)
                        for nts, app in nginx_apps_by_owner[owner_ref]
                        if abs(nts - created_at) <= 5
                    ),
                    default=None,
                )
                if best is not None:
                    client_app = best[1]
            if not client_app:
                client_app = DEFAULT_CLIENT_APP
            status_code = int(item.get("status_code") or item.get("status") or 200)
            latency_ms = _extract_latency_ms(item)
            upstream_log_id = str(item.get("id")) if item.get("id") is not None else None

            cur = conn.execute(
                "INSERT OR IGNORE INTO relay_usage_events "
                "(id, source, upstream_log_id, owner_ref, token_name, model, prompt_tokens, "
                "completion_tokens, total_tokens, quota, client_ip, client_app, status_code, latency_ms, created_at, synced_at) "
                "VALUES (?, 'newapi', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (event_id, upstream_log_id, owner_ref, tname, model, prompt_tokens, completion_tokens,
                 total_tokens, quota_delta, client_ip, client_app, status_code, latency_ms, created_at, now_ts),
            )
            if cur.rowcount == 1:
                newapi_count += 1
                hour_ts = created_at - (created_at % 3600)
                is_ok = 1 if status_code < 400 else 0
                is_fail = 0 if is_ok else 1
                _upsert_hourly(conn, owner_ref, hour_ts, model, total_reqs=1, ok_reqs=is_ok,
                               fail_reqs=is_fail, tokens=total_tokens)
                if key_id is not None and quota_delta > 0:
                    conn.execute(
                        "UPDATE relay_keys SET used_quota = COALESCE(used_quota, 0) + ? WHERE id = ?",
                        (quota_delta, key_id),
                    )
                conn.execute(
                    "INSERT OR IGNORE INTO relay_recent_health "
                    "(id, owner_ref, status_code, latency_ms, created_at, source, model, client_app) "
                    "VALUES (?, ?, ?, ?, ?, 'newapi', ?, ?)",
                    ("h:" + event_id, owner_ref, status_code, latency_ms, created_at, model, client_app),
                )
                touched_owners.add(owner_ref)

        if fetched_logs and max_seen_ts >= cursor:
            _meta_set(conn, "newapi_log_cursor", str(max_seen_ts))

        if nginx_meta is not None:
            inode_key, inode_val, offset_key, new_offset = nginx_meta
            for line_start, entry in nginx_entries:
                try:
                    status_code = int(entry.get("status") or entry.get("status_code") or 0)
                except (TypeError, ValueError):
                    continue
                key_sha16 = str(entry.get("key_sha16") or "").strip()
                owner_ref = prefix_map.get(key_sha16)
                if not owner_ref:
                    continue
                created_at = _parse_timestamp(
                    entry.get("ts") or entry.get("time") or entry.get("created_at"), fallback=now_ts
                )
                detected_app = _detect_client_app(entry, default="")
                if status_code == 200:
                    if detected_app:
                        conn.execute(
                            "UPDATE relay_usage_events SET client_app = ? "
                            "WHERE owner_ref = ? AND (client_app IS NULL OR client_app = '' OR client_app = ?) "
                            "AND created_at >= ? AND created_at <= ?",
                            (detected_app, owner_ref, DEFAULT_CLIENT_APP, created_at - 5, created_at + 5),
                        )
                    continue
                if status_code != 429 and not (500 <= status_code < 600):
                    continue
                latency_ms = _extract_latency_ms(entry)
                model = str(entry.get("model") or "").strip()
                app_label = detected_app or DEFAULT_CLIENT_APP
                health_id = "nginx:" + relay.digest(
                    "%d:%d:%d:%s:%d" % (inode_val, line_start, created_at, key_sha16, status_code)
                )[:24]
                cur = conn.execute(
                    "INSERT OR IGNORE INTO relay_recent_health "
                    "(id, owner_ref, status_code, latency_ms, created_at, source, model, client_app) "
                    "VALUES (?, ?, ?, ?, ?, 'nginx', ?, ?)",
                    (health_id, owner_ref, status_code, latency_ms, created_at, model, app_label),
                )
                if cur.rowcount == 1:
                    nginx_count += 1
                    hour_ts = created_at - (created_at % 3600)
                    _upsert_hourly(conn, owner_ref, hour_ts, model, total_reqs=1, ok_reqs=0, fail_reqs=1, tokens=0)
                    touched_owners.add(owner_ref)
            _meta_set(conn, inode_key, str(inode_val))
            _meta_set(conn, offset_key, str(new_offset))

        for owner in touched_owners:
            _trim_recent_health(conn, owner)

        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()

    return {
        "newapi_events": newapi_count,
        "nginx_failures": nginx_count,
        "error": sync_error,
    }


def _local_midnight(ts):
    lt = time.localtime(ts)
    return int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, lt.tm_wday, lt.tm_yday, lt.tm_isdst)))


def get_owner_telemetry(relay_db, owner_ref, now=None):
    """查询指定用户的今日/7日聚合遥测、20格健康条、模型分布及 24h 风控统计。"""
    init_telemetry(relay_db)
    now_ts = int(time.time() if now is None else now)
    today_start = _local_midnight(now_ts)
    today_end = today_start + 86400
    window_7d_start = today_start - 6 * 86400
    window_24h_start = now_ts - 86400

    conn = relay.connect(relay_db)
    try:
        rollup_rows = conn.execute(
            "SELECT hour_ts, model, total_reqs, ok_reqs, fail_reqs, tokens "
            "FROM relay_hourly_rollups WHERE owner_ref = ? AND hour_ts >= ? AND hour_ts < ?",
            (owner_ref, window_7d_start, today_end),
        ).fetchall()
        health_rows = conn.execute(
            "SELECT status_code, created_at, latency_ms FROM relay_recent_health "
            "WHERE owner_ref = ? ORDER BY created_at DESC, id DESC LIMIT ?",
            (owner_ref, RECENT_HEALTH_LIMIT),
        ).fetchall()
        events_24h = conn.execute(
            "SELECT client_ip, total_tokens, created_at FROM relay_usage_events "
            "WHERE owner_ref = ? AND created_at >= ? AND created_at <= ?",
            (owner_ref, window_24h_start, now_ts),
        ).fetchall()
    finally:
        conn.close()

    hourly_buckets = [
        {"label": "%02d:00" % h, "totalReqs": 0, "okReqs": 0, "failReqs": 0, "tokens": 0}
        for h in range(24)
    ]
    day_starts = [today_start - (6 - i) * 86400 for i in range(7)]
    daily_buckets = []
    for ds in day_starts:
        dlt = time.localtime(ds)
        daily_buckets.append({
            "label": "%02d-%02d" % (dlt.tm_mon, dlt.tm_mday),
            "totalReqs": 0,
            "okReqs": 0,
            "failReqs": 0,
            "tokens": 0,
        })

    model_agg = {}
    today_tokens = 0
    today_requests = 0
    tokens_7d = 0
    total_requests_7d = 0
    ok_requests_7d = 0
    fail_requests_7d = 0

    for row in rollup_rows:
        hts = int(row["hour_ts"])
        t_reqs = int(row["total_reqs"] or 0)
        o_reqs = int(row["ok_reqs"] or 0)
        f_reqs = int(row["fail_reqs"] or 0)
        toks = int(row["tokens"] or 0)
        model = str(row["model"] or "")

        tokens_7d += toks
        total_requests_7d += t_reqs
        ok_requests_7d += o_reqs
        fail_requests_7d += f_reqs

        day_idx = (hts - window_7d_start) // 86400
        if 0 <= day_idx < 7:
            daily_buckets[day_idx]["totalReqs"] += t_reqs
            daily_buckets[day_idx]["okReqs"] += o_reqs
            daily_buckets[day_idx]["failReqs"] += f_reqs
            daily_buckets[day_idx]["tokens"] += toks

        if today_start <= hts < today_end:
            hour_idx = (hts - today_start) // 3600
            if 0 <= hour_idx < 24:
                hourly_buckets[hour_idx]["totalReqs"] += t_reqs
                hourly_buckets[hour_idx]["okReqs"] += o_reqs
                hourly_buckets[hour_idx]["failReqs"] += f_reqs
                hourly_buckets[hour_idx]["tokens"] += toks
            today_tokens += toks
            today_requests += t_reqs

        if model:
            stat = model_agg.setdefault(model, {"requests": 0, "tokens": 0})
            stat["requests"] += t_reqs
            stat["tokens"] += toks

    today_peak_hour = None
    if today_requests > 0:
        peak_idx = max(
            range(24),
            key=lambda h: (hourly_buckets[h]["tokens"], hourly_buckets[h]["totalReqs"], -h),
        )
        today_peak_hour = hourly_buckets[peak_idx]["label"]

    success_rate_pct = round(ok_requests_7d * 100.0 / total_requests_7d, 1) if total_requests_7d > 0 else 100.0

    total_model_tokens = sum(v["tokens"] for v in model_agg.values())
    total_model_reqs = sum(v["requests"] for v in model_agg.values())
    model_breakdown = []
    for model, stat in sorted(model_agg.items(), key=lambda kv: (-kv[1]["tokens"], -kv[1]["requests"], kv[0])):
        if total_model_tokens > 0:
            share = round(stat["tokens"] * 100.0 / total_model_tokens, 1)
        elif total_model_reqs > 0:
            share = round(stat["requests"] * 100.0 / total_model_reqs, 1)
        else:
            share = 0.0
        model_breakdown.append({
            "model": model,
            "requests": stat["requests"],
            "tokens": stat["tokens"],
            "sharePct": share,
        })

    recent_health = [
        {
            "status": int(r["status_code"]),
            "time": int(r["created_at"]),
            "latencyMs": int(r["latency_ms"] or 0),
        }
        for r in reversed(health_rows)
    ]

    ips = set()
    night_tokens_24h = 0
    for ev in events_24h:
        ip = str(ev["client_ip"] or "").strip()
        if ip:
            ips.add(ip)
        ev_lt = time.localtime(int(ev["created_at"]))
        if 0 <= ev_lt.tm_hour < 6:
            night_tokens_24h += int(ev["total_tokens"] or 0)

    return {
        "today_tokens": today_tokens,
        "today_requests": today_requests,
        "today_peak_hour": today_peak_hour,
        "tokens_7d": tokens_7d,
        "total_requests_7d": total_requests_7d,
        "ok_requests_7d": ok_requests_7d,
        "fail_requests_7d": fail_requests_7d,
        "success_rate_pct": success_rate_pct,
        "recent_health": recent_health,
        "model_breakdown": model_breakdown,
        "hourly_today": hourly_buckets,
        "daily_7d": daily_buckets,
        "distinct_ips_24h": len(ips),
        "night_tokens_24h": night_tokens_24h,
    }


def _status_label(status_code):
    code = int(status_code or 0)
    if code == 200:
        return "200 OK"
    return {
        429: "429 Too Many Requests",
        500: "500 Internal Error",
        502: "502 Bad Gateway",
        503: "503 Service Unavailable",
        504: "504 Gateway Timeout",
    }.get(code, "%d Error" % code if code >= 400 else str(code))


def _build_14d_calendar(today_start):
    days = []
    day_index = {}
    for i in range(14):
        ds = today_start - (13 - i) * 86400
        dlt = time.localtime(ds)
        days.append("%02d-%02d" % (dlt.tm_mon, dlt.tm_mday))
        day_index[(dlt.tm_year, dlt.tm_mon, dlt.tm_mday)] = i
    return days, day_index


def get_course_member_telemetry(relay_db, owner_ref, now=None, recent_limit=30):
    """查询课程成员 14 天 Prompt/Completion 趋势、模型分布与最近调用流水。"""
    init_telemetry(relay_db)
    now_ts = int(time.time() if now is None else now)
    today_start = _local_midnight(now_ts)
    today_end = today_start + 86400
    window_14d_start = today_start - 13 * 86400
    limit = max(0, int(recent_limit or 0))
    day_labels, day_index = _build_14d_calendar(today_start)

    conn = relay.connect(relay_db)
    try:
        agg_row = conn.execute(
            "SELECT COALESCE(SUM(total_tokens), 0) AS used_tokens, "
            "COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens_total, "
            "COALESCE(SUM(completion_tokens), 0) AS completion_tokens_total, "
            "COUNT(*) AS call_count, MAX(created_at) AS last_call_at "
            "FROM relay_usage_events WHERE owner_ref = ?",
            (owner_ref,),
        ).fetchone()
        today_row = conn.execute(
            "SELECT COALESCE(SUM(total_tokens), 0) AS today_used_tokens "
            "FROM relay_usage_events WHERE owner_ref = ? AND created_at >= ? AND created_at < ?",
            (owner_ref, today_start, today_end),
        ).fetchone()
        trend_rows = conn.execute(
            "SELECT prompt_tokens, completion_tokens, total_tokens, created_at "
            "FROM relay_usage_events WHERE owner_ref = ? AND created_at >= ? AND created_at < ?",
            (owner_ref, window_14d_start, today_end),
        ).fetchall()
        model_rows = conn.execute(
            "SELECT model, COALESCE(SUM(total_tokens), 0) AS tokens, COUNT(*) AS calls "
            "FROM relay_usage_events WHERE owner_ref = ? GROUP BY model",
            (owner_ref,),
        ).fetchall()
        if limit > 0:
            recent_events = conn.execute(
                "SELECT id, model, prompt_tokens, completion_tokens, total_tokens, client_app, "
                "status_code, latency_ms, created_at "
                "FROM relay_usage_events WHERE owner_ref = ? "
                "ORDER BY created_at DESC, id DESC LIMIT ?",
                (owner_ref, limit),
            ).fetchall()
            health_failures = conn.execute(
                "SELECT id, status_code, latency_ms, created_at, model, client_app "
                "FROM relay_recent_health WHERE owner_ref = ? AND status_code != 200 "
                "ORDER BY created_at DESC, id DESC LIMIT ?",
                (owner_ref, limit),
            ).fetchall()
        else:
            recent_events = []
            health_failures = []
    finally:
        conn.close()

    used_tokens = int(agg_row["used_tokens"] or 0) if agg_row is not None else 0
    prompt_total = int(agg_row["prompt_tokens_total"] or 0) if agg_row is not None else 0
    completion_total = int(agg_row["completion_tokens_total"] or 0) if agg_row is not None else 0
    call_count = int(agg_row["call_count"] or 0) if agg_row is not None else 0
    last_call_at = float(agg_row["last_call_at"]) if (agg_row is not None and agg_row["last_call_at"] is not None) else None
    today_used = int(today_row["today_used_tokens"] or 0) if today_row is not None else 0

    daily_trend_14d = [
        {"date": label, "prompt": 0, "completion": 0, "total": 0, "calls": 0}
        for label in day_labels
    ]
    for ev in trend_rows:
        lt = time.localtime(int(ev["created_at"]))
        idx = day_index.get((lt.tm_year, lt.tm_mon, lt.tm_mday))
        if idx is not None:
            bucket = daily_trend_14d[idx]
            bucket["prompt"] += int(ev["prompt_tokens"] or 0)
            bucket["completion"] += int(ev["completion_tokens"] or 0)
            bucket["total"] += int(ev["total_tokens"] or 0)
            bucket["calls"] += 1

    model_usage = {
        m: {"tokens": 0, "calls": 0, "sharePct": 0.0}
        for m in _default_model_ids()
    }
    for mr in model_rows:
        mname = str(mr["model"] or "").strip()
        if not mname:
            continue
        entry = model_usage.setdefault(mname, {"tokens": 0, "calls": 0, "sharePct": 0.0})
        entry["tokens"] += int(mr["tokens"] or 0)
        entry["calls"] += int(mr["calls"] or 0)
    total_model_tokens = sum(v["tokens"] for v in model_usage.values())
    total_model_calls = sum(v["calls"] for v in model_usage.values())
    for stat in model_usage.values():
        if total_model_tokens > 0:
            stat["sharePct"] = round(stat["tokens"] * 100.0 / total_model_tokens, 1)
        elif total_model_calls > 0:
            stat["sharePct"] = round(stat["calls"] * 100.0 / total_model_calls, 1)

    merged_calls = []
    seen_health_ids = set()
    for ev in recent_events:
        ts_val = int(ev["created_at"])
        seen_health_ids.add("h:" + str(ev["id"]))
        merged_calls.append({
            "_sort_key": (ts_val, 1, str(ev["id"])),
            "time": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts_val)),
            "ts": ts_val,
            "clientApp": str(ev["client_app"] or "").strip() or DEFAULT_CLIENT_APP,
            "model": str(ev["model"] or ""),
            "promptTokens": int(ev["prompt_tokens"] or 0),
            "completionTokens": int(ev["completion_tokens"] or 0),
            "totalTokens": int(ev["total_tokens"] or 0),
            "latencyMs": int(ev["latency_ms"] or 0),
            "status": _status_label(ev["status_code"]),
        })
    for hf in health_failures:
        if str(hf["id"]) in seen_health_ids:
            continue
        ts_val = int(hf["created_at"])
        merged_calls.append({
            "_sort_key": (ts_val, 0, str(hf["id"])),
            "time": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts_val)),
            "ts": ts_val,
            "clientApp": str(hf["client_app"] or "").strip() or DEFAULT_CLIENT_APP,
            "model": str(hf["model"] or ""),
            "promptTokens": 0,
            "completionTokens": 0,
            "totalTokens": 0,
            "latencyMs": int(hf["latency_ms"] or 0),
            "status": _status_label(hf["status_code"]),
        })
    merged_calls.sort(key=lambda item: item["_sort_key"], reverse=True)
    recent_calls = []
    for item in merged_calls[:limit]:
        item.pop("_sort_key", None)
        recent_calls.append(item)

    return {
        "used_tokens": used_tokens,
        "prompt_tokens_total": prompt_total,
        "completion_tokens_total": completion_total,
        "today_used_tokens": today_used,
        "call_count": call_count,
        "last_call_at": last_call_at,
        "daily_trend_14d": daily_trend_14d,
        "model_usage": model_usage,
        "recent_calls": recent_calls,
    }


def get_class_telemetry(relay_db, owner_refs, now=None):
    """对一组 owner_refs 批量聚合班级 14 天趋势、模型分布与每名成员汇总指标。"""
    init_telemetry(relay_db)
    now_ts = int(time.time() if now is None else now)
    today_start = _local_midnight(now_ts)
    today_end = today_start + 86400
    window_14d_start = today_start - 13 * 86400
    day_labels, day_index = _build_14d_calendar(today_start)

    refs = []
    seen = set()
    for ref in owner_refs or ():
        val = str(ref or "").strip()
        if val and val not in seen:
            seen.add(val)
            refs.append(val)

    default_models = _default_model_ids()
    per_owner = {
        ref: {
            "used_tokens": 0,
            "today_used_tokens": 0,
            "prompt_tokens_total": 0,
            "completion_tokens_total": 0,
            "call_count": 0,
            "last_call_at": None,
            "model_usage": {m: 0 for m in default_models},
        }
        for ref in refs
    }
    daily_active = [set() for _ in range(14)]
    class_daily_trend_14d = [
        {"date": label, "prompt": 0, "completion": 0, "total": 0, "activeStudents": 0, "calls": 0}
        for label in day_labels
    ]
    class_model_usage = {m: 0 for m in default_models}

    if not refs:
        return {
            "per_owner": per_owner,
            "class_daily_trend_14d": class_daily_trend_14d,
            "class_model_usage": class_model_usage,
        }

    conn = relay.connect(relay_db)
    try:
        for offset in range(0, len(refs), 500):
            chunk = refs[offset:offset + 500]
            placeholders = ",".join("?" for _ in chunk)
            chunk_tuple = tuple(chunk)

            agg_rows = conn.execute(
                "SELECT owner_ref, COALESCE(SUM(total_tokens), 0) AS used_tokens, "
                "COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens_total, "
                "COALESCE(SUM(completion_tokens), 0) AS completion_tokens_total, "
                "COUNT(*) AS call_count, MAX(created_at) AS last_call_at "
                "FROM relay_usage_events WHERE owner_ref IN (%s) GROUP BY owner_ref" % placeholders,
                chunk_tuple,
            ).fetchall()
            for r in agg_rows:
                entry = per_owner[r["owner_ref"]]
                entry["used_tokens"] = int(r["used_tokens"] or 0)
                entry["prompt_tokens_total"] = int(r["prompt_tokens_total"] or 0)
                entry["completion_tokens_total"] = int(r["completion_tokens_total"] or 0)
                entry["call_count"] = int(r["call_count"] or 0)
                entry["last_call_at"] = float(r["last_call_at"]) if r["last_call_at"] is not None else None

            today_rows = conn.execute(
                "SELECT owner_ref, COALESCE(SUM(total_tokens), 0) AS today_used_tokens "
                "FROM relay_usage_events WHERE owner_ref IN (%s) AND created_at >= ? AND created_at < ? "
                "GROUP BY owner_ref" % placeholders,
                chunk_tuple + (today_start, today_end),
            ).fetchall()
            for r in today_rows:
                per_owner[r["owner_ref"]]["today_used_tokens"] = int(r["today_used_tokens"] or 0)

            model_rows = conn.execute(
                "SELECT owner_ref, model, COALESCE(SUM(total_tokens), 0) AS tokens "
                "FROM relay_usage_events WHERE owner_ref IN (%s) GROUP BY owner_ref, model" % placeholders,
                chunk_tuple,
            ).fetchall()
            for r in model_rows:
                mname = str(r["model"] or "").strip()
                if not mname:
                    continue
                tok = int(r["tokens"] or 0)
                class_model_usage[mname] = class_model_usage.get(mname, 0) + tok
                owner_entry = per_owner.get(r["owner_ref"])
                if owner_entry is not None:
                    om = owner_entry["model_usage"]
                    om[mname] = om.get(mname, 0) + tok

            trend_rows = conn.execute(
                "SELECT owner_ref, prompt_tokens, completion_tokens, total_tokens, created_at "
                "FROM relay_usage_events WHERE owner_ref IN (%s) AND created_at >= ? AND created_at < ?" % placeholders,
                chunk_tuple + (window_14d_start, today_end),
            ).fetchall()
            for ev in trend_rows:
                lt = time.localtime(int(ev["created_at"]))
                idx = day_index.get((lt.tm_year, lt.tm_mon, lt.tm_mday))
                if idx is not None:
                    bucket = class_daily_trend_14d[idx]
                    bucket["prompt"] += int(ev["prompt_tokens"] or 0)
                    bucket["completion"] += int(ev["completion_tokens"] or 0)
                    bucket["total"] += int(ev["total_tokens"] or 0)
                    bucket["calls"] += 1
                    daily_active[idx].add(ev["owner_ref"])
    finally:
        conn.close()

    for idx, active_set in enumerate(daily_active):
        class_daily_trend_14d[idx]["activeStudents"] = len(active_set)

    return {
        "per_owner": per_owner,
        "class_daily_trend_14d": class_daily_trend_14d,
        "class_model_usage": class_model_usage,
    }


def start_background_sync(relay_db, interval_sec=30, nginx_v1_log_path=None, on_tick=None):
    """启动后台守护线程定时同步遥测并执行可选回调。"""
    init_telemetry(relay_db)
    stop_event = threading.Event()
    interval = max(0.1, float(interval_sec or 30))

    def _run():
        while not stop_event.is_set():
            try:
                sync_once(relay_db, nginx_v1_log_path=nginx_v1_log_path)
            except Exception:
                pass
            if on_tick is not None:
                try:
                    on_tick()
                except Exception:
                    pass
            if stop_event.wait(interval):
                break

    thread = threading.Thread(target=_run, name="relay-telemetry-sync", daemon=True)
    thread.stop = stop_event.set
    thread.start()
    return thread
