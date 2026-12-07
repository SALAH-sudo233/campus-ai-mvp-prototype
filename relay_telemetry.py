"""New-API 消费日志与网关错误日志增量遥测同步模块。

纯 Python 3 标准库 + SQLite WAL 参数化查询，绝不存储或打印 API Key 明文。
"""
import datetime
import json
import os
import sqlite3
import threading
import time

import relay


TELEMETRY_SCHEMA = """
CREATE TABLE IF NOT EXISTS relay_usage_events (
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
  status_code INTEGER NOT NULL DEFAULT 200,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  synced_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_owner_time ON relay_usage_events(owner_ref, created_at);

CREATE TABLE IF NOT EXISTS relay_hourly_rollups (
  owner_ref TEXT NOT NULL,
  hour_ts INTEGER NOT NULL,
  model TEXT NOT NULL,
  total_reqs INTEGER NOT NULL DEFAULT 0,
  ok_reqs INTEGER NOT NULL DEFAULT 0,
  fail_reqs INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_ref, hour_ts, model)
);
CREATE INDEX IF NOT EXISTS idx_hourly_owner_ts ON relay_hourly_rollups(owner_ref, hour_ts);

CREATE TABLE IF NOT EXISTS relay_recent_health (
  id TEXT PRIMARY KEY,
  owner_ref TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'newapi'
);
CREATE INDEX IF NOT EXISTS idx_health_owner_time ON relay_recent_health(owner_ref, created_at DESC);

CREATE TABLE IF NOT EXISTS relay_sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
"""

RECENT_HEALTH_LIMIT = 20


def init_telemetry(relay_db):
    """幂等初始化遥测相关 SQLite 表与索引。"""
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
        conn.executescript(TELEMETRY_SCHEMA)
    finally:
        conn.close()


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


def _extract_latency_ms(item):
    for field in ("latency_ms", "latencyMs", "elapsed_time"):
        val = item.get(field)
        if val is not None:
            try:
                return max(0, int(float(val)))
            except (TypeError, ValueError):
                pass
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
        "ORDER BY created_at DESC, rowid DESC LIMIT ?)",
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


def sync_once(relay_db, nginx_v1_log_path=None):
    """增量同步 New-API 消费日志与可选 Nginx 429/5xx JSON 日志。"""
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
        page = 0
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

    newapi_count = 0
    nginx_count = 0
    touched_owners = set()
    now_ts = time.time()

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
            status_code = int(item.get("status_code") or item.get("status") or 200)
            latency_ms = _extract_latency_ms(item)
            upstream_log_id = str(item.get("id")) if item.get("id") is not None else None

            cur = conn.execute(
                "INSERT OR IGNORE INTO relay_usage_events "
                "(id, source, upstream_log_id, owner_ref, token_name, model, prompt_tokens, "
                "completion_tokens, total_tokens, quota, client_ip, status_code, latency_ms, created_at, synced_at) "
                "VALUES (?, 'newapi', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (event_id, upstream_log_id, owner_ref, tname, model, prompt_tokens, completion_tokens,
                 total_tokens, quota_delta, client_ip, status_code, latency_ms, created_at, now_ts),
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
                    "(id, owner_ref, status_code, latency_ms, created_at, source) "
                    "VALUES (?, ?, ?, ?, ?, 'newapi')",
                    ("h:" + event_id, owner_ref, status_code, latency_ms, created_at),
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
                if status_code != 429 and not (500 <= status_code < 600):
                    continue
                key_sha16 = str(entry.get("key_sha16") or "").strip()
                owner_ref = prefix_map.get(key_sha16)
                if not owner_ref:
                    continue
                created_at = _parse_timestamp(
                    entry.get("ts") or entry.get("time") or entry.get("created_at"), fallback=now_ts
                )
                latency_ms = _extract_latency_ms(entry)
                model = str(entry.get("model") or "").strip()
                health_id = "nginx:" + relay.digest(
                    "%d:%d:%d:%s:%d" % (inode_val, line_start, created_at, key_sha16, status_code)
                )[:24]
                cur = conn.execute(
                    "INSERT OR IGNORE INTO relay_recent_health "
                    "(id, owner_ref, status_code, latency_ms, created_at, source) "
                    "VALUES (?, ?, ?, ?, ?, 'nginx')",
                    (health_id, owner_ref, status_code, latency_ms, created_at),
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
            "WHERE owner_ref = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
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
