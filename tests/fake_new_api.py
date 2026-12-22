"""测试用 New-API 协议桩。只实现 token 管理与故障注入，不记录或输出凭据。"""
import json
import secrets
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class FakeNewApi:
    def __init__(self):
        self.token = "test-" + secrets.token_urlsafe(18)
        self.lock = threading.Lock()
        self.tokens = {}
        self.logs = []
        self.models = ["deepseek-flash", "deepseek-v4-pro"]
        self.next_id = 1
        self.next_log_id = 1
        self.fail_mode = None
        self.timeout_sleep = 1.1
        self.create_count = 0
        self.list_count = 0
        self.key_fetch_count = 0
        self.delete_count = 0
        self.update_count = 0
        self.last_create_payload = None
        self.last_update_payload = None
        self.last_key_method = None
        self.disable_get_key = False
        self.disable_get_token = False
        self.disable_search = False
        self.raw_key_without_sk_prefix = False
        self.search_count = 0
        self.server = None
        self.thread = None

    @property
    def base_url(self):
        return "http://127.0.0.1:%d" % self.server.server_address[1]

    def __enter__(self):
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                return

            def _authorized(self):
                return self.headers.get("Authorization") == "Bearer " + fake.token

            def _json(self, code, payload):
                body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                try:
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def _body(self):
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                    return json.loads(self.rfile.read(length) or b"{}")
                except (ValueError, json.JSONDecodeError):
                    return {}

            def _fail(self, mode):
                if mode == "timeout":
                    time.sleep(fake.timeout_sleep)
                    return True
                if mode == "http_500":
                    self._json(500, {"success": False, "message": "upstream error"})
                    return True
                if mode == "auth_failed":
                    self._json(401, {"success": False, "message": "unauthorized"})
                    return True
                if mode == "rate_limited":
                    self._json(429, {"success": False, "message": "rate limited"})
                    return True
                if mode == "quota":
                    self._json(200, {"success": False, "message": "insufficient quota"})
                    return True
                if mode == "token_limit":
                    self._json(200, {"success": False, "message": "maximum number of tokens reached"})
                    return True
                if mode == "phantom_success":
                    self._json(200, {"success": True, "message": "", "data": None})
                    return True
                return False

            def do_GET(self):
                if not self._authorized():
                    return self._json(401, {"success": False, "message": "unauthorized"})
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path == "/api/token":
                    self.send_response(307)
                    self.send_header("Location", "/api/token/")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if parsed.path == "/api/token/":
                    with fake.lock:
                        fake.list_count += 1
                        values = list(fake.tokens.values())
                    query = urllib.parse.parse_qs(parsed.query)
                    page = max(int((query.get("p") or ["1"])[0]), 1)
                    size = min(max(int((query.get("page_size") or query.get("size") or ["10"])[0]), 1), 100)
                    begin = (page - 1) * size
                    batch = [self._masked(item) for item in values[begin:begin + size]]
                    return self._json(200, {"success": True, "message": "",
                                            "data": {"page": page, "page_size": size, "total": len(values),
                                                     "items": batch}})
                if parsed.path == "/api/token/search":
                    if fake.disable_search:
                        return self._json(404, {"success": False, "message": "not found"})
                    query = urllib.parse.parse_qs(parsed.query)
                    keyword = (query.get("keyword") or [""])[0]
                    with fake.lock:
                        fake.search_count += 1
                        values = [item for item in fake.tokens.values() if keyword in item["name"]]
                    return self._json(200, {"success": True, "message": "",
                                            "data": {"items": [self._masked(item) for item in values],
                                                     "total": len(values)}})
                if parsed.path in ("/api/log/", "/api/log"):
                    if fake.fail_mode == "logs_500":
                        return self._json(500, {"success": False, "message": "upstream error"})
                    query = urllib.parse.parse_qs(parsed.query)
                    page = max(int((query.get("p") or ["1"])[0]), 1)
                    size = min(max(int((query.get("page_size") or query.get("size") or ["100"])[0]), 1), 500)
                    log_type = int((query.get("type") or ["2"])[0])
                    start_ts = int((query.get("start_timestamp") or ["0"])[0])
                    token_name = (query.get("token_name") or [""])[0]
                    with fake.lock:
                        filtered = [
                            dict(entry) for entry in fake.logs
                            if int(entry.get("type", 2)) == log_type
                            and int(entry.get("created_at", 0)) >= start_ts
                            and (not token_name or entry.get("token_name") == token_name)
                        ]
                    filtered.sort(key=lambda e: (int(e.get("created_at", 0)), int(e.get("id", 0))))
                    begin = (page - 1) * size
                    batch = filtered[begin:begin + size]
                    return self._json(200, {"success": True, "message": "",
                                            "data": {"page": page, "page_size": size, "total": len(filtered),
                                                     "items": batch}})
                if parsed.path == "/api/user/models":
                    if fake.fail_mode == "models_500":
                        return self._json(500, {"success": False, "message": "upstream error"})
                    with fake.lock:
                        models = list(fake.models)
                    return self._json(200, {"success": True, "message": "", "data": models})
                parts = parsed.path.strip("/").split("/")
                if len(parts) == 3 and parts[:2] == ["api", "token"]:
                    if fake.disable_get_token:
                        return self._json(405, {"success": False, "message": "method not allowed"})
                    if fake.fail_mode == "get_token_500":
                        return self._json(500, {"success": False, "message": "upstream error"})
                    try:
                        token_id = int(parts[2])
                    except ValueError:
                        return self._json(400, {"success": False, "message": "bad token id"})
                    with fake.lock:
                        item = fake.tokens.get(token_id)
                        if item is None:
                            return self._json(404, {"success": False, "message": "not found"})
                        payload = self._masked(item)
                    return self._json(200, {"success": True, "message": "", "data": payload})
                if len(parts) == 4 and parts[:2] == ["api", "token"] and parts[3] == "key":
                    if fake.disable_get_key:
                        return self._json(405, {"success": False, "message": "method not allowed"})
                    try:
                        token_id = int(parts[2])
                    except ValueError:
                        return self._json(400, {"success": False, "message": "bad token id"})
                    with fake.lock:
                        item = fake.tokens.get(token_id)
                        if item is None:
                            return self._json(404, {"success": False, "message": "not found"})
                        fake.key_fetch_count += 1
                        fake.last_key_method = "GET"
                        key = item["key"]
                        if fake.raw_key_without_sk_prefix and key.startswith("sk-"):
                            key = key[3:]
                    return self._json(200, {"success": True, "message": "", "data": {"key": key}})
                return self._json(404, {"success": False, "message": "not found"})

            def do_POST(self):
                if not self._authorized():
                    return self._json(401, {"success": False, "message": "unauthorized"})
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path == "/api/token":
                    self.send_response(307)
                    self.send_header("Location", "/api/token/")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if parsed.path == "/api/token/":
                    mode = fake.fail_mode
                    if self._fail(mode):
                        return None
                    data = self._body()
                    name = str(data.get("name") or "")
                    with fake.lock:
                        fake.create_count += 1
                        fake.last_create_payload = dict(data)
                        if mode == "create_conflict_once":
                            fake.fail_mode = None
                            item = fake._add(
                                name, int(data.get("remain_quota") or 0),
                                bool(data.get("unlimited_quota")),
                                model_limits_enabled=bool(data.get("model_limits_enabled")),
                                model_limits=str(data.get("model_limits") or ""),
                                allow_ips=str(data.get("allow_ips") or ""),
                                group=str(data.get("group") or ""),
                            )
                            return self._json(409, {"success": False, "message": "duplicate token name",
                                                    "data": {"id": item["id"]}})
                        if mode == "drop_create_response_once":
                            fake.fail_mode = None
                            fake._add(
                                name, int(data.get("remain_quota") or 0),
                                bool(data.get("unlimited_quota")),
                                model_limits_enabled=bool(data.get("model_limits_enabled")),
                                model_limits=str(data.get("model_limits") or ""),
                                allow_ips=str(data.get("allow_ips") or ""),
                                group=str(data.get("group") or ""),
                            )
                            return self._json(500, {"success": False, "message": "upstream error"})
                        item = fake._add(
                            name, int(data.get("remain_quota") or 0),
                            bool(data.get("unlimited_quota")),
                            model_limits_enabled=bool(data.get("model_limits_enabled")),
                            model_limits=str(data.get("model_limits") or ""),
                            allow_ips=str(data.get("allow_ips") or ""),
                            group=str(data.get("group") or ""),
                        )
                    return self._json(200, {"success": True, "message": "", "data": {"id": item["id"]}})
                parts = parsed.path.strip("/").split("/")
                if len(parts) == 4 and parts[:2] == ["api", "token"] and parts[3] == "key":
                    try:
                        token_id = int(parts[2])
                    except ValueError:
                        return self._json(400, {"success": False, "message": "bad token id"})
                    with fake.lock:
                        item = fake.tokens.get(token_id)
                        if item is None:
                            return self._json(404, {"success": False, "message": "not found"})
                        fake.key_fetch_count += 1
                        fake.last_key_method = "POST"
                        key = item["key"]
                        if fake.raw_key_without_sk_prefix and key.startswith("sk-"):
                            key = key[3:]
                    return self._json(200, {"success": True, "message": "", "data": {"key": key}})
                return self._json(404, {"success": False, "message": "not found"})

            def do_PUT(self):
                if not self._authorized():
                    return self._json(401, {"success": False, "message": "unauthorized"})
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path == "/api/token":
                    self.send_response(307)
                    self.send_header("Location", "/api/token/")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if parsed.path == "/api/token/":
                    if fake.fail_mode == "update_token_500":
                        return self._json(500, {"success": False, "message": "upstream error"})
                    query = urllib.parse.parse_qs(parsed.query)
                    status_only = (query.get("status_only") or [""])[0].lower() == "true"
                    data = self._body()
                    try:
                        token_id = int(data.get("id"))
                    except (TypeError, ValueError):
                        return self._json(400, {"success": False, "message": "bad token id"})
                    with fake.lock:
                        item = fake.tokens.get(token_id)
                        if item is None:
                            return self._json(404, {"success": False, "message": "not found"})
                        fake.update_count += 1
                        fake.last_update_payload = dict(data)
                        if status_only:
                            if "status" in data and data["status"] is not None:
                                target_status = int(data["status"])
                                if (
                                    target_status == 1
                                    and not item.get("unlimited_quota", False)
                                    and int(item.get("remain_quota") or 0) <= 0
                                ):
                                    return self._json(
                                        200,
                                        {
                                            "success": False,
                                            "message": "Token quota is exhausted and cannot be enabled",
                                        },
                                    )
                                item["status"] = target_status
                            payload = self._masked(item)
                            return self._json(200, {"success": True, "message": "", "data": payload})
                        if (
                            (
                                int(item.get("status", 1)) == 4
                                or (
                                    not item.get("unlimited_quota", False)
                                    and int(item.get("remain_quota") or 0) <= 0
                                )
                            )
                            and data.get("status") is not None
                            and int(data["status"]) == 1
                        ):
                            return self._json(
                                200,
                                {
                                    "success": False,
                                    "message": "Token quota is exhausted and cannot be enabled",
                                },
                            )
                        if "name" in data and data["name"]:
                            item["name"] = str(data["name"])
                        if "status" in data and data["status"] is not None:
                            item["status"] = int(data["status"])
                        if "remain_quota" in data and data["remain_quota"] is not None:
                            item["remain_quota"] = int(data["remain_quota"])
                        if "unlimited_quota" in data and data["unlimited_quota"] is not None:
                            item["unlimited_quota"] = bool(data["unlimited_quota"])
                        if "model_limits_enabled" in data and data["model_limits_enabled"] is not None:
                            item["model_limits_enabled"] = bool(data["model_limits_enabled"])
                        if "model_limits" in data and data["model_limits"] is not None:
                            item["model_limits"] = str(data["model_limits"])
                        if "expired_time" in data and data["expired_time"] is not None:
                            item["expired_time"] = int(data["expired_time"])
                        if "allow_ips" in data and data["allow_ips"] is not None:
                            item["allow_ips"] = str(data["allow_ips"])
                        if "group" in data and data["group"] is not None:
                            item["group"] = str(data["group"])
                        payload = self._masked(item)
                    return self._json(200, {"success": True, "message": "", "data": payload})
                return self._json(404, {"success": False, "message": "not found"})

            def do_DELETE(self):
                if not self._authorized():
                    return self._json(401, {"success": False, "message": "unauthorized"})
                parsed = urllib.parse.urlparse(self.path)
                parts = parsed.path.strip("/").split("/")
                if len(parts) == 3 and parts[:2] == ["api", "token"]:
                    try:
                        token_id = int(parts[2])
                    except ValueError:
                        return self._json(400, {"success": False, "message": "bad token id"})
                    with fake.lock:
                        if fake.fail_mode == "delete_fail":
                            return self._json(500, {"success": False, "message": "delete failed"})
                        item = fake.tokens.pop(token_id, None)
                        if item is None:
                            return self._json(404, {"success": False, "message": "not found"})
                        fake.delete_count += 1
                    return self._json(200, {"success": True, "message": ""})
                return self._json(404, {"success": False, "message": "not found"})

            def _masked(self, item):
                key = item["key"]
                masked = "********" if len(key) <= 8 else key[:4] + "**********" + key[-4:]
                return {"id": item["id"], "name": item["name"], "status": item.get("status", 1), "key": masked,
                        "remain_quota": item["remain_quota"], "used_quota": item["used_quota"],
                        "unlimited_quota": item["unlimited_quota"],
                        "model_limits_enabled": item.get("model_limits_enabled", False),
                        "model_limits": item.get("model_limits", ""),
                        "allow_ips": item.get("allow_ips", ""),
                        "group": item.get("group", ""),
                        "expired_time": item.get("expired_time", -1),
                        "created_time": item["created_time"]}

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        return self

    def _add(self, name, quota=0, unlimited=False, model_limits_enabled=False, model_limits="",
             status=1, allow_ips="", group=""):
        item = {"id": self.next_id, "name": name, "key": "sk-test-" + secrets.token_urlsafe(24),
                "status": int(status), "remain_quota": int(quota), "used_quota": 0,
                "unlimited_quota": bool(unlimited), "model_limits_enabled": bool(model_limits_enabled),
                "model_limits": str(model_limits or ""), "allow_ips": str(allow_ips or ""),
                "group": str(group or ""), "expired_time": -1, "created_time": int(time.time())}
        self.next_id += 1
        self.tokens[item["id"]] = item
        return item

    def add_token(self, name, quota=0, unlimited=False, model_limits_enabled=False, model_limits="", status=1):
        with self.lock:
            return dict(self._add(name, quota, unlimited, model_limits_enabled=model_limits_enabled,
                                  model_limits=model_limits, status=status))

    def add_log(self, token_name, model_name="deepseek-flash", prompt_tokens=100, completion_tokens=50,
                quota=None, ip="10.0.0.1", use_time=1, created_at=None, log_type=2, ua=None, client_app=None):
        total = int(prompt_tokens) + int(completion_tokens)
        entry = {
            "id": self.next_log_id,
            "type": int(log_type),
            "token_name": str(token_name),
            "model_name": str(model_name),
            "prompt_tokens": int(prompt_tokens),
            "completion_tokens": int(completion_tokens),
            "quota": int(total if quota is None else quota),
            "ip": str(ip),
            "use_time": use_time,
            "created_at": int(time.time() if created_at is None else created_at),
        }
        if ua is not None:
            entry["ua"] = str(ua)
        if client_app is not None:
            entry["client_app"] = str(client_app)
        with self.lock:
            self.next_log_id += 1
            self.logs.append(entry)
        return dict(entry)

    def token_by_name(self, name):
        with self.lock:
            for item in self.tokens.values():
                if item["name"] == name:
                    return dict(item)
        return None

    def set_quota(self, name, remaining=None, used=None, status=None):
        with self.lock:
            for item in self.tokens.values():
                if item["name"] == name:
                    if remaining is not None:
                        item["remain_quota"] = int(remaining)
                    if used is not None:
                        item["used_quota"] = int(used)
                    if status is not None:
                        item["status"] = int(status)
                    return

    def __exit__(self, exc_type, exc, tb):
        if self.server:
            self.server.shutdown()
            self.server.server_close()
        if self.thread:
            self.thread.join(timeout=5)
