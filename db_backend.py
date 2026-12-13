"""Campus SQL connection boundary. Paths still locate assets in PostgreSQL mode."""
import decimal
import os
import queue
import re
import sqlite3
import threading
from functools import lru_cache


def targets(dsns=None):
    main, relay = dsns if dsns is not None else (
        os.getenv("CAMPUS_MAIN_DSN", ""), os.getenv("CAMPUS_RELAY_DSN", ""))
    if not main and not relay:
        return None
    if not main or not relay:
        raise ValueError("Configure both campus databases together")
    from psycopg2.extensions import parse_dsn
    try:
        names = [parse_dsn(s).get("dbname") for s in (main, relay)]
    except Exception:
        raise ValueError("Invalid campus database configuration") from None
    if not all(names) or names[0] == names[1]:
        raise ValueError("Campus databases require distinct database names")
    return main, relay


# Only rewrite tokens outside comments, identifiers and quoted strings.
_TOKENS = re.compile(r"""'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|/\*.*?\*/|\?|\b(?:INTEGER PRIMARY KEY AUTOINCREMENT|INTEGER|REAL|BLOB)\b""", re.I | re.S)
_TYPES = {"INTEGER PRIMARY KEY AUTOINCREMENT": "BIGSERIAL PRIMARY KEY",
          "INTEGER": "BIGINT", "REAL": "DOUBLE PRECISION", "BLOB": "BYTEA"}


@lru_cache(maxsize=1024)
def _query(sql):
    sql = sql.strip()
    pragma = re.fullmatch(r"PRAGMA table_info\((\w+)\)", sql, re.I)
    if pragma:
        return ("SELECT ordinal_position-1 AS cid,column_name AS name FROM information_schema.columns "
                "WHERE table_schema=current_schema() AND table_name='" + pragma[1] + "' ORDER BY 1")
    if re.match(r"SELECT 1 FROM sqlite_master WHERE", sql, re.I):
        sql = re.sub(r"sqlite_master WHERE type\s*=\s*'table' AND name",
                     "information_schema.tables WHERE table_schema=current_schema() AND table_name", sql)
    if re.match(r"INSERT OR IGNORE INTO ", sql, re.I):
        sql = sql[len("INSERT OR IGNORE "):]
        sql = "INSERT " + sql.rstrip(";") + " ON CONFLICT DO NOTHING"
    sql = re.sub(r"date\(([\w.]+), 'unixepoch'\)", r"to_char(to_timestamp(\1) AT TIME ZONE 'UTC','YYYY-MM-DD')", sql)
    sql = sql.replace("LIMIT MAX(0,", "LIMIT GREATEST(0,")
    ddl = sql.upper().startswith(("CREATE ", "ALTER "))
    def rewrite(m):
        word = m[0]
        if word == "?":
            return "%s"
        return _TYPES.get(word.upper(), word) if ddl else word
    return _TOKENS.sub(rewrite, sql.replace("%", "%%"))


class _Pool:
    """One bounded pool per service database. Never reuse an open transaction."""
    def __init__(self, dsn):
        self.dsn = dsn
        self.idle = queue.LifoQueue(20)
        self.slots = threading.BoundedSemaphore(20)

    def acquire(self, timeout):
        import psycopg2
        if not self.slots.acquire(timeout=timeout):
            raise sqlite3.OperationalError("Campus connection pool timeout")
        try:
            try:
                raw = self.idle.get_nowait()
            except queue.Empty:
                raw = None
            if raw is None or raw.closed:
                raw = psycopg2.connect(self.dsn, connect_timeout=5)
                raw.autocommit = True
                with raw.cursor() as cur:
                    cur.execute("SET lock_timeout = '15s'")
                    cur.execute("SET idle_in_transaction_session_timeout = '60s'")
            return raw
        except Exception:
            self.slots.release()
            raise sqlite3.OperationalError("Campus database connection unavailable") from None

    def release(self, raw):
        try:
            if not raw.closed and raw.get_transaction_status() == 0:
                self.idle.put_nowait(raw)
            else:
                raw.close()
        finally:
            self.slots.release()


_pools = {}
_pool_lock = threading.Lock()


class _Row(tuple):
    def __new__(cls, names, values):
        row = super().__new__(cls, (bytes(v) if isinstance(v, memoryview) else
                                   int(v) if isinstance(v, decimal.Decimal) and v == int(v) else v
                                   for v in values))
        row.names = names
        return row

    def keys(self):
        return self.names

    def __getitem__(self, key):
        if isinstance(key, str):
            key = self.names.index(key)
        return super().__getitem__(key)


class _Result:
    def __init__(self, cur):
        self.rowcount = cur.rowcount
        self.description = cur.description
        self.names = tuple(col.name for col in cur.description or ())
        self.rows = iter(cur.fetchall() if self.names else ())

    def __iter__(self):
        return self

    def __next__(self):
        return _Row(self.names, next(self.rows))

    def fetchone(self):
        return next(self, None)

    def fetchall(self):
        return list(self)


class Postgres:
    def __init__(self, raw, pool):
        self.raw = raw
        self.pool = pool

    @property
    def in_transaction(self):
        return bool(self.raw.get_transaction_status())

    def begin_member_write(self, owner):
        # Membership, grading, allocation and course changes take the exclusive
        # lock. Different learners may submit/use their own quota concurrently.
        self.execute("BEGIN ISOLATION LEVEL READ COMMITTED")
        self.execute("SELECT pg_advisory_xact_lock_shared(3232001)")
        self.execute("SELECT pg_advisory_xact_lock(32, hashtext(?))", (owner,))

    def execute(self, sql, params=()):
        import psycopg2
        cmd = sql.strip().upper()
        try:
            with self.raw.cursor() as cur:
                if cmd == "BEGIN IMMEDIATE":
                    # Preserve SQLite's single writer across processes. Each DB
                    # has a separate lock namespace. Readers do not take this lock.
                    cur.execute("BEGIN")
                    cur.execute("SELECT pg_advisory_xact_lock(3232001)")
                elif cmd == "BEGIN":
                    cur.execute("BEGIN ISOLATION LEVEL REPEATABLE READ")
                else:
                    cur.execute(_query(sql), tuple(params))
                return _Result(cur)
        except psycopg2.Error as e:
            cls = sqlite3.IntegrityError if isinstance(e, psycopg2.IntegrityError) else sqlite3.OperationalError
            raise cls("PostgreSQL SQLSTATE " + str(e.pgcode)) from None

    def executescript(self, sql):
        return self.execute(sql)

    def executemany(self, sql, rows):
        for row in rows:
            self.execute(sql, row)

    def commit(self):
        if self.in_transaction:
            self.execute("COMMIT")

    def rollback(self):
        if self.in_transaction:
            self.execute("ROLLBACK")

    def close(self):
        if self.raw is not None:
            raw, self.raw = self.raw, None
            if self.pool is None:
                raw.close()
            else:
                self.pool.release(raw)

    def __enter__(self):
        return self

    def __exit__(self, typ, *_):
        try:
            self.rollback() if typ else self.commit()
        finally:
            self.close()


def connect(path, role="main", timeout=15, isolation_level=None, dsns=None):
    if role not in ("main", "relay"):
        raise ValueError("Invalid database role")
    pair = targets(dsns)
    if pair is None:
        db = sqlite3.connect(path, timeout=timeout, isolation_level=isolation_level)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("PRAGMA journal_mode = WAL")
        return db
    dsn = pair[role == "relay"]
    if dsns is not None:
        return Postgres(_Pool(dsn).acquire(timeout), None)
    with _pool_lock:
        pool = _pools.get(role)
        if pool is None or pool.dsn != dsn:
            pool = _pools[role] = _Pool(dsn)
    return Postgres(pool.acquire(timeout), pool)
