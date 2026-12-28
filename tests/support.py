import json
import os
import secrets
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request

from tests.fake_new_api import FakeNewApi

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEST_AUTH_VALUE = "test-" + secrets.token_urlsafe(16)
def free_port():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


def check_test_socket(socket_path):
    from pathlib import Path
    directory = Path(socket_path)
    marker = directory / "campus-test-only"
    if (not directory.is_absolute() or not marker.is_file()
            or marker.read_text().strip() != str(directory.resolve())
            or not (directory / ".s.PGSQL.5432").is_socket()):
        raise ValueError("CAMPUS_TEST_PG_SOCKET must name an isolated test cluster")


class DemoServer:
    def __init__(self, env_overrides=None, new_api_enabled=True):
        self.dir = tempfile.mkdtemp(prefix="campus-test-")
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        self.proc = None
        self.env_overrides = dict(env_overrides or {})
        self.new_api_enabled = new_api_enabled
        self.new_api = FakeNewApi()
        self.admin_user = "test-admin"
        self.admin_value = "test-" + secrets.token_urlsafe(24)
        self.dsns = ("", "")
        self._pg_databases = []
        self._pg_admin_dsn = None
        self._output_thread = None

    @property
    def db_path(self):
        return os.path.join(self.dir, "backend.sqlite")

    @property
    def relay_path(self):
        return os.path.join(self.dir, "relay.sqlite")

    def connect(self, role="main"):
        """Connect to this fixture only, never to inherited application DSNs."""
        if role not in ("main", "relay"):
            raise ValueError("unknown test database role")
        path = self.db_path if role == "main" else self.relay_path
        if self._pg_admin_dsn:
            import db_backend
            return db_backend.connect(path, role=role, timeout=30, dsns=self.dsns)
        conn = sqlite3.connect(path, timeout=30)
        conn.row_factory = sqlite3.Row
        return conn

    def _create_pg_databases(self, socket_path):
        # Only the owner-provided, isolated cluster is permitted for this drill.
        check_test_socket(socket_path)
        import psycopg2
        from psycopg2 import sql
        from psycopg2.extensions import make_dsn
        self._pg_admin_dsn = make_dsn(host=socket_path, port=5432, user="postgres",
                                      dbname="postgres", connect_timeout=5)
        admin = psycopg2.connect(self._pg_admin_dsn)
        try:
            admin.autocommit = True
            with admin.cursor() as cursor:
                names = []
                for role in ("main", "relay"):
                    name = "campus_test_" + secrets.token_hex(12) + "_" + role
                    cursor.execute(sql.SQL("CREATE DATABASE {} TEMPLATE template0").format(sql.Identifier(name)))
                    self._pg_databases.append(name)
                    names.append(make_dsn(host=socket_path, port=5432, user="postgres",
                                          dbname=name, connect_timeout=5))
                self.dsns = tuple(names)
        finally:
            admin.close()

    def _drop_pg_databases(self):
        if not self._pg_databases:
            return
        import psycopg2
        from psycopg2 import sql
        admin = psycopg2.connect(self._pg_admin_dsn)
        try:
            admin.autocommit = True
            with admin.cursor() as cursor:
                for name in list(self._pg_databases):
                    cursor.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))
                    self._pg_databases.remove(name)
        finally:
            admin.close()

    def __enter__(self):
        try:
            return self._start()
        except BaseException:
            self.__exit__(*sys.exc_info())
            raise

    def _start(self):
        self.new_api.__enter__()
        # Do not even copy a host DSN into the child. Explicit DSN overrides are
        # also rejected: opting into PG always allocates two new databases.
        if {"CAMPUS_MAIN_DSN", "CAMPUS_RELAY_DSN"} & self.env_overrides.keys():
            raise ValueError("use CAMPUS_TEST_PG_SOCKET instead of application DSNs")
        env = {key: value for key, value in os.environ.items()
               if key not in ("CAMPUS_MAIN_DSN", "CAMPUS_RELAY_DSN")}
        env.update({
            "DEMO_DB": self.db_path,
            "DEMO_RELAY_DB": self.relay_path,
            "ADMIN_USERNAME": self.admin_user,
            "ADMIN_PASSWORD": self.admin_value,
            "DEMO_ALLOW_RESET": "1",
            "DEMO_ALLOW_LOGIN": "0",
            "ALLOW_LEGACY_ROSTER_REGISTER": "1",
            "RELAY_TELEMETRY_SYNC_MIN_INTERVAL": "0",
            "TP_ENFORCE_ADMISSION": "0",
            "TP_REQUIRE_EMAIL_OTP": "0",
            "NEW_API_ENABLED": "1" if self.new_api_enabled else "0",
            "NEW_API_BASE_URL": self.new_api.base_url,
            "NEW_API_TOKEN": self.new_api.token,
            "NEW_API_USER_ID": "1",
            "NEW_API_TIMEOUT": "2",
            "HOST": "127.0.0.1",
            "PORT": str(self.port),
        })
        env.update({str(key): str(value) for key, value in self.env_overrides.items()})
        socket_path = env.get("CAMPUS_TEST_PG_SOCKET", "")
        if socket_path:
            self._create_pg_databases(socket_path)
        env["CAMPUS_MAIN_DSN"], env["CAMPUS_RELAY_DSN"] = self.dsns
        self.proc = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=env,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        ready = threading.Event()
        started = threading.Event()

        def drain_output():
            for line in self.proc.stdout:
                if line.startswith(b"prototype backend on http://"):
                    started.set()
                    ready.set()
            ready.set()  # EOF also wakes failed startup, without polling.

        self._output_thread = threading.Thread(target=drain_output, daemon=True)
        self._output_thread.start()
        if not ready.wait(20) or not started.is_set():
            raise RuntimeError("test server failed before its ready event")
        if self.get("/api/health")[0] != 200:
            raise RuntimeError("test server health check failed")
        return self

    def __exit__(self, exc_type, exc, tb):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5)
        if self._output_thread:
            self._output_thread.join(timeout=5)
        if self.proc and self.proc.stdout:
            self.proc.stdout.close()
        self.new_api.__exit__(exc_type, exc, tb)
        try:
            self._drop_pg_databases()
        finally:
            shutil.rmtree(self.dir, ignore_errors=True)

    def request(self, method, path, body=None, token=None, raw=None, content_type=None):
        data = None
        headers = {}
        if raw is not None:
            data = raw
            headers["Content-Type"] = content_type or "text/csv; charset=utf-8"
        elif body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if token:
            headers["Authorization"] = "Bearer " + token
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                content = resp.read()
                code = resp.status
                ctype = resp.headers.get("Content-Type", "")
        except urllib.error.HTTPError as exc:
            content = exc.read()
            code = exc.code
            ctype = exc.headers.get("Content-Type", "")
        if "application/json" in ctype:
            try:
                payload = json.loads(content.decode("utf-8"))
            except ValueError:
                payload = {}
        else:
            payload = content
        return code, payload

    def get(self, path, token=None):
        return self.request("GET", path, token=token)

    def post(self, path, body=None, token=None):
        return self.request("POST", path, body=body if body is not None else {}, token=token)

    def patch(self, path, body, token=None):
        return self.request("PATCH", path, body=body, token=token)

    def put(self, path, body=None, token=None):
        return self.request("PUT", path, body=body if body is not None else {}, token=token)

    def delete(self, path, token=None):
        return self.request("DELETE", path, token=token)

    def admin_token(self):
        code, data = self.post("/api/admin/login", {"username": self.admin_user, "password": self.admin_value})
        assert code == 200, data
        return data["token"]


def register(server, identity, password=None, mode="student", org_id=None, request_id=None):
    password = password or TEST_AUTH_VALUE
    body = {"mode": mode, "identity": identity, "password": password,
            "requestId": request_id or "reg-" + identity}
    if org_id:
        body["orgId"] = org_id
    return server.post("/api/register", body)


def login(server, identity, password=None, mode="student", org_id=None):
    password = password or TEST_AUTH_VALUE
    body = {"mode": mode, "identity": identity, "password": password, "requestId": "login-" + identity}
    if org_id:
        body["orgId"] = org_id
    return server.post("/api/login", body)
