"""Offline, explicitly stopped-writer transfer of the main and relay databases.

No service configuration is changed. A successful return is the pair's verified
receipt; callers must never switch either service on a failed/unknown outcome.
Pass explicit DSNs and SQLite paths. Reverse export uses an upgraded SQLite
schema template (its rows are ignored), including after PostgreSQL-only writes.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import uuid
from contextlib import ExitStack, contextmanager, suppress


class TransferError(RuntimeError):
    """Transfer failed; neither service may be switched."""


class CommitOutcomeUnknown(TransferError):
    """One commit may have succeeded. Inspect both targets before any retry."""


def _q(name):
    return '"' + name.replace('"', '""') + '"'


# Keep literals and quoted identifiers intact; substitutions operate on tokens.
_TOKEN = re.compile(r"--[^\n]*|/\*.*?\*/|'(?:''|[^'])*'|\"(?:\"\"|[^\"])*\"|`[^`]*`|\[[^\]]*\]|[A-Za-z_][A-Za-z_0-9]*|\d+(?:\.\d+)?|[^\s]", re.S)


def _tokens(sql):
    return [x for x in _TOKEN.findall(sql) if not x.startswith(('--', '/*'))]


def _pg_tokens(tokens):
    return ' '.join(_q(t[1:-1]) if t.startswith(('`', '[')) else t for t in tokens)


def _parts(tokens):
    parts, part, depth = [], [], 0
    for token in tokens:
        if token == ',' and depth == 0:
            parts.append(part)
            part = []
            continue
        part.append(token)
        depth += (token == '(') - (token == ')')
    if part:
        parts.append(part)
    return parts


def _open_sqlite(path, writable=False):
    path = Path(path).resolve(strict=True)
    conn = sqlite3.connect(path.as_uri() + ('?mode=rw' if writable else '?mode=ro'),
                           uri=True, isolation_level=None, timeout=2)
    conn.execute('BEGIN IMMEDIATE' if writable else 'BEGIN')
    return conn


def _schema(conn):
    objects = conn.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()
    if any(kind not in ('table', 'index') for kind, _, _ in objects):
        raise TransferError('Views/triggers require an explicit migration; source unchanged')
    tables = {}
    for kind, name, ddl in objects:
        if kind != 'table':
            continue
        if not ddl or 'VIRTUAL' in [t.upper() for t in _tokens(ddl)[:3]]:
            raise TransferError('Unsupported virtual table')
        columns = conn.execute('PRAGMA table_info(' + _q(name) + ')').fetchall()
        extended = conn.execute('PRAGMA table_xinfo(' + _q(name) + ')').fetchall()
        if len(columns) != len(extended) or any(c[6] for c in extended):
            raise TransferError('Generated/hidden columns require an explicit migration')
        tables[name] = {'sql': ddl, 'columns': columns,
                        'fks': conn.execute('PRAGMA foreign_key_list(' + _q(name) + ')').fetchall()}
    if not tables:
        raise TransferError('Empty source/template')
    indexes = [ddl for kind, _, ddl in objects if kind == 'index' and ddl]
    seq = {}
    if conn.execute("SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'").fetchone():
        seq = dict(conn.execute('SELECT name,seq FROM sqlite_sequence'))
    if conn.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
        raise TransferError('Source/template integrity check failed')
    return tables, indexes, seq


def _affinity(declared):
    declared = declared.upper()
    if 'INT' in declared:
        return 'BIGINT'
    if any(t in declared for t in ('CHAR', 'CLOB', 'TEXT')):
        return 'TEXT'
    if not declared or 'BLOB' in declared:
        return 'BYTEA'
    if any(t in declared for t in ('REAL', 'FLOA', 'DOUB')):
        return 'DOUBLE PRECISION'
    raise TransferError('Unsupported SQLite column affinity: ' + declared)


def _table_ddl(name, table):
    tokens = _tokens(table['sql'])
    start = tokens.index('(')
    end = len(tokens) - 1
    while end > start and tokens[end] != ')':
        end -= 1
    # Unsupported suffixes must not silently change table semantics.
    suffix = [x.upper() for x in tokens[end + 1:] if x != ';']
    if suffix not in ([], ['WITHOUT', 'ROWID'], ['STRICT']):
        raise TransferError('Unsupported table suffix')
    columns = {c[1]: c for c in table['columns']}
    single_pk = [c for c in table['columns'] if c[5]]
    identities, definitions = [], []
    constraint_words = {'NOT', 'NULL', 'PRIMARY', 'UNIQUE', 'CHECK', 'DEFAULT', 'COLLATE', 'REFERENCES', 'CONSTRAINT', 'GENERATED'}
    for part in _parts(tokens[start + 1:end]):
        upper = [x.upper() for x in part]
        if upper[0] in ('FOREIGN', 'CONSTRAINT'):
            if 'FOREIGN' in upper:
                continue  # all foreign keys installed after all tables and rows
            if upper[0] == 'CONSTRAINT' and len(upper) < 4:
                raise TransferError('Invalid table constraint')
        if upper[0] in ('PRIMARY', 'UNIQUE', 'CHECK', 'CONSTRAINT'):
            definitions.append(_pg_tokens(part))
            continue
        col_name = part[0].strip('"`[]').replace('""', '"')
        col = columns[col_name]
        pos = 1
        while pos < len(part) and upper[pos] not in constraint_words:
            pos += 1
        constraints = part[pos:]
        ups = [t.upper() for t in constraints]
        if 'COLLATE' in ups or 'CONFLICT' in ups:
            raise TransferError('Collation/conflict policy requires an explicit migration')
        if 'REFERENCES' in ups:
            ref = ups.index('REFERENCES')
            tail = ref + 2
            if tail < len(constraints) and constraints[tail] == '(':
                depth = 0
                while tail < len(constraints):
                    t = constraints[tail]
                    depth += (t == '(') - (t == ')')
                    tail += 1
                    if depth == 0:
                        break
            # Consume optional FK actions, MATCH, and deferrability.
            while tail < len(constraints):
                word = constraints[tail].upper()
                if word == 'ON':
                    tail += 3
                    if constraints[tail - 1].upper() in ('SET', 'NO'):
                        tail += 1
                elif word == 'MATCH':
                    tail += 2
                elif word in ('DEFERRABLE', 'INITIALLY'):
                    tail += 1 if word == 'DEFERRABLE' else 2
                elif word == 'NOT' and tail + 1 < len(constraints) and constraints[tail + 1].upper() == 'DEFERRABLE':
                    tail += 2
                else:
                    break
            constraints = constraints[:ref] + constraints[tail:]
        identity = len(single_pk) == 1 and col[5] and col[2].upper() == 'INTEGER' and suffix != ['WITHOUT', 'ROWID']
        constraints = [t for t in constraints if t.upper() != 'AUTOINCREMENT']
        kind = _affinity(col[2])
        if identity:
            if col[4] is not None:
                raise TransferError('Rowid default requires an explicit migration')
            kind += ' GENERATED BY DEFAULT AS IDENTITY'
            identities.append(col_name)
        definitions.append(_q(col_name) + ' ' + kind + ' ' + _pg_tokens(constraints))
    return 'CREATE TABLE ' + _q(name) + ' (' + ', '.join(definitions) + ')', identities


def _fk_ddl(name, table):
    groups = {}
    for row in table['fks']:
        groups.setdefault(row[0], []).append(row)
    for group in groups.values():
        group.sort(key=lambda r: r[1])
        first = group[0]
        remote = [r[4] for r in group]
        target_cols = '' if all(c is None for c in remote) else ' (' + ','.join(_q(c) for c in remote) + ')'
        yield ('ALTER TABLE ' + _q(name) + ' ADD FOREIGN KEY (' + ','.join(_q(r[3]) for r in group) + ') REFERENCES ' +
               _q(first[2]) + target_cols + ' ON UPDATE ' + first[5] + ' ON DELETE ' + first[6] +
               ' DEFERRABLE INITIALLY IMMEDIATE')


def _digest(rows, columns):
    # Disk-backed sorting bounds memory even for large telemetry/history tables.
    spool = sqlite3.connect('')
    count = 0
    try:
        spool.execute('PRAGMA temp_store=FILE')
        spool.execute('CREATE TABLE hashes(value BLOB NOT NULL)')
        for row in rows:
            values = []
            for value in row:
                if value is None:
                    values.append(['null'])
                elif isinstance(value, (bytes, bytearray, memoryview)):
                    values.append(['bytes', bytes(value).hex()])
                elif isinstance(value, float):
                    values.append(['float', (0.0 if value == 0 else value).hex()])
                elif isinstance(value, int):
                    values.append(['int', str(value)])
                elif isinstance(value, str):
                    values.append(['text', value])
                else:
                    raise TransferError('Unsupported stored value type')
            row_hash = hashlib.sha256(json.dumps(values, ensure_ascii=True, separators=(',', ':')).encode()).digest()
            spool.execute('INSERT INTO hashes VALUES (?)', (row_hash,))
            count += 1
        digest = hashlib.sha256(json.dumps(columns).encode())
        for (row_hash,) in spool.execute('SELECT value FROM hashes ORDER BY value'):
            digest.update(row_hash)
        return {'rows': count, 'sha256': digest.hexdigest(), 'columns': columns}
    finally:
        spool.close()


def _rows(conn, name, cols, pg=False):
    query = 'SELECT ' + ','.join(_q(c) for c in cols) + ' FROM ' + _q(name)
    cur = conn.cursor(name='campus_transfer_' + uuid.uuid4().hex) if pg else conn.execute(query)
    if pg:
        cur.execute(query)
    try:
        while True:
            batch = cur.fetchmany(1000)
            if not batch:
                break
            yield from batch
    finally:
        cur.close()


def _summary(conn, schema, pg=False):
    return {name: _digest(_rows(conn, name, [c[1] for c in table['columns']], pg),
                           [c[1] for c in table['columns']]) for name, table in schema.items()}


def _pg_connect(dsn):
    import psycopg2
    conn = psycopg2.connect(dsn, connect_timeout=5)
    with conn.cursor() as cur:
        cur.execute('SET LOCAL search_path TO public')
        cur.execute("SET LOCAL lock_timeout TO '3s'")
        cur.execute("SET LOCAL statement_timeout TO '120s'")
    return conn


def _pg_tables(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")
        return [r[0] for r in cur.fetchall()]


def _target_empty(conn):
    with conn.cursor() as cur:
        cur.execute('SELECT pg_advisory_xact_lock(785121432)')
        cur.execute("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                    "WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' "
                    "AND n.nspname NOT LIKE 'pg_temp%' LIMIT 1")
        if cur.fetchone():
            raise TransferError('PostgreSQL target is not empty')
        cur.execute("SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') "
                    "AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%' LIMIT 1")
        if cur.fetchone():
            raise TransferError('PostgreSQL target has an existing user schema')
        cur.execute("SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' "
                    "UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' LIMIT 1")
        if cur.fetchone():
            raise TransferError('PostgreSQL target has existing types/functions')


def _distinct_pg(connections):
    identities = []
    for conn in connections:
        with conn.cursor() as cur:
            cur.execute('SELECT current_database(),pg_postmaster_start_time()::text')
            identities.append(cur.fetchone())
    if identities[0] == identities[1]:
        raise TransferError('Main and relay must use distinct databases')


def _copy_to_pg(source, target, schema):
    tables, indexes, source_sequences = schema
    identities = {}
    with target.cursor() as cur:
        for name, table in tables.items():
            ddl, identities[name] = _table_ddl(name, table)
            cur.execute(ddl)
        for name, table in tables.items():
            cols = [c[1] for c in table['columns']]
            sql = 'INSERT INTO ' + _q(name) + ' (' + ','.join(_q(c) for c in cols) + ') VALUES (' + ','.join(['%s'] * len(cols)) + ')'
            for row in _rows(source, name, cols):
                cur.execute(sql, tuple(row))
        for name, table in tables.items():
            for ddl in _fk_ddl(name, table):
                cur.execute(ddl)
        for ddl in indexes:
            cur.execute(_pg_tokens(_tokens(ddl)))
        cur.execute('SET CONSTRAINTS ALL IMMEDIATE')
        for name, cols in identities.items():
            for col in cols:
                cur.execute('SELECT MAX(' + _q(col) + ') FROM ' + _q(name))
                maximum = cur.fetchone()[0]
                high = max(maximum or 0, source_sequences.get(name, 0))
                cur.execute('SELECT pg_get_serial_sequence(%s,%s)', (_q(name), col))
                sequence = cur.fetchone()[0]
                cur.execute('SELECT setval(%s,%s,%s)', (sequence, max(high, 1), high >= 1))
    expected, actual = _summary(source, tables), _summary(target, tables, True)
    if expected != actual:
        raise TransferError('Table digest mismatch; both targets rolled back')
    return actual


def import_pair(main_sqlite, relay_sqlite, main_dsn, relay_dsn, *, writers_stopped=False):
    """Import only into two empty PG databases. Never changes service routing.

    Writers must already be stopped for both services and associated files.
    SQLite write locks are held until both imports have been verified. All DDL
    and data roll back on precommit errors. PG has no cross-database atomic
    commit without prepared transactions: a commit error is explicitly UNKNOWN,
    never a success receipt, and callers must inspect targets before retrying.
    """
    if not writers_stopped:
        raise TransferError('Explicit stopped-writer acknowledgement is required')
    if os.path.samefile(main_sqlite, relay_sqlite):
        raise TransferError('Main and relay SQLite sources must differ')
    with ExitStack() as stack:
        sources = [stack.enter_context(_closing_sqlite(p, True)) for p in (main_sqlite, relay_sqlite)]
        targets = [stack.enter_context(_closing_pg(d)) for d in (main_dsn, relay_dsn)]
        _distinct_pg(targets)
        for target in targets:
            _target_empty(target)
        schemas = [_schema(source) for source in sources]
        result = {role: _copy_to_pg(source, target, schema) for role, source, target, schema in
                  zip(('main', 'relay'), sources, targets, schemas)}
        try:
            for target in targets:
                target.commit()
        except BaseException as exc:
            raise CommitOutcomeUnknown('Commit outcome unknown; keep services stopped and inspect BOTH targets; do not retry blindly') from exc
        return {'verified': True, 'direction': 'sqlite-to-postgresql', 'tables': result}


@contextmanager
def _closing_sqlite(path, writable=False):
    conn = _open_sqlite(path, writable)
    try:
        yield conn
    finally:
        conn.rollback()
        conn.close()


@contextmanager
def _closing_pg(dsn):
    conn = _pg_connect(dsn)
    try:
        yield conn
    finally:
        # Preserve UNKNOWN/the original error even if the connection was lost.
        with suppress(Exception):
            conn.rollback()
        conn.close()


def _copy_to_sqlite(source, target, schema):
    tables, indexes, _ = schema
    if _pg_tables(source) != sorted(tables):
        raise TransferError('Template table set differs from PostgreSQL; use an upgraded template')
    with source.cursor() as cur:
        for name, table in tables.items():
            cur.execute('LOCK TABLE ' + _q(name) + ' IN SHARE MODE')
            cur.execute('SELECT * FROM ' + _q(name) + ' LIMIT 0')
            # Historical ALTERs can change ordinal position. All reads and
            # writes below explicitly name columns in the template order.
            if {d.name for d in cur.description} != {c[1] for c in table['columns']}:
                raise TransferError('Template columns differ from PostgreSQL')
    target.execute('PRAGMA foreign_keys=OFF')
    target.execute('BEGIN IMMEDIATE')
    for name, table in tables.items():
        target.execute(table['sql'])
    for name, table in tables.items():
        cols = [c[1] for c in table['columns']]
        sql = 'INSERT INTO ' + _q(name) + ' (' + ','.join(_q(c) for c in cols) + ') VALUES (' + ','.join(['?'] * len(cols)) + ')'
        for row in _rows(source, name, cols, True):
            target.execute(sql, tuple(bytes(v) if isinstance(v, memoryview) else v for v in row))
        # Preserve a deleted high-water ID as well as every surviving row.
        if 'AUTOINCREMENT' in [t.upper() for t in _tokens(table['sql'])]:
            pk = next(c[1] for c in table['columns'] if c[5])
            with source.cursor() as cur:
                cur.execute('SELECT pg_get_serial_sequence(%s,%s)', (_q(name), pk))
                sequence = cur.fetchone()[0]
                if not sequence:
                    raise TransferError('Missing PG sequence for SQLite AUTOINCREMENT')
                # pg_get_serial_sequence returns a server-quoted qualified identifier.
                cur.execute('SELECT last_value,is_called FROM ' + sequence)
                value, called = cur.fetchone()
            if called:
                target.execute('DELETE FROM sqlite_sequence WHERE name=?', (name,))
                target.execute('INSERT INTO sqlite_sequence(name,seq) VALUES (?,?)', (name, value))
    for ddl in indexes:
        target.execute(ddl)
    if target.execute('PRAGMA foreign_key_check').fetchone():
        raise TransferError('Reverse export foreign key check failed')
    if target.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
        raise TransferError('Reverse export integrity check failed')
    expected, actual = _summary(source, tables, True), _summary(target, tables)
    if expected != actual:
        raise TransferError('Reverse export digest mismatch')
    target.commit()
    return actual


def export_pair(main_dsn, relay_dsn, main_template, relay_template, main_sqlite, relay_sqlite, *, writers_stopped=False):
    """Export current PG data to NEW files, removing only own outputs on failure.

    Templates contain the current SQLite schema, e.g. obtained by running the
    existing migrations against temporary empty SQLite databases. No template
    data is copied. Both final files are usable only after a success receipt.
    """
    if not writers_stopped:
        raise TransferError('Explicit stopped-writer acknowledgement is required')
    outputs = [Path(p).absolute() for p in (main_sqlite, relay_sqlite)]
    if outputs[0].resolve() == outputs[1].resolve():
        raise TransferError('Distinct output paths required')
    created = []
    try:
        with ExitStack() as stack:
            templates = [stack.enter_context(_closing_sqlite(p)) for p in (main_template, relay_template)]
            schemas = [_schema(t) for t in templates]
            sources = [stack.enter_context(_closing_pg(d)) for d in (main_dsn, relay_dsn)]
            _distinct_pg(sources)
            # Acquire both databases' locks before reading either database's rows.
            for source in sources:
                with source.cursor() as cur:
                    for table in _pg_tables(source):
                        cur.execute('LOCK TABLE ' + _q(table) + ' IN SHARE MODE')
            targets = []
            for output in outputs:
                fd = os.open(output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
                os.close(fd)
                created.append(output)
                target = sqlite3.connect(output, isolation_level=None)
                stack.callback(target.close)
                targets.append(target)
            result = {role: _copy_to_sqlite(source, target, schema) for role, source, target, schema in
                      zip(('main', 'relay'), sources, targets, schemas)}
        return {'verified': True, 'direction': 'postgresql-to-sqlite', 'tables': result}
    except BaseException:
        for output in created:
            output.unlink()
        raise


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('direction', choices=('import', 'export'))
    parser.add_argument('--main-sqlite', required=True)
    parser.add_argument('--relay-sqlite', required=True)
    parser.add_argument('--main-template')
    parser.add_argument('--relay-template')
    parser.add_argument('--writers-stopped', action='store_true')
    args = parser.parse_args(argv)
    # DSNs come from the caller environment, never command arguments or logs.
    dsns = (os.environ.get('CAMPUS_MAIN_DSN'), os.environ.get('CAMPUS_RELAY_DSN'))
    if not all(dsns):
        parser.error('Both CAMPUS_MAIN_DSN and CAMPUS_RELAY_DSN are required')
    if args.direction == 'export' and not (args.main_template and args.relay_template):
        parser.error('Export requires both upgraded SQLite schema templates')
    try:
        if args.direction == 'import':
            receipt = import_pair(args.main_sqlite, args.relay_sqlite, *dsns, writers_stopped=args.writers_stopped)
        else:
            receipt = export_pair(*dsns, args.main_template, args.relay_template, args.main_sqlite, args.relay_sqlite,
                                  writers_stopped=args.writers_stopped)
    except CommitOutcomeUnknown:
        print('UNKNOWN: keep both services stopped; inspect both targets before recovery')
        return 2
    except Exception:
        # Database exceptions can contain parameter values, DSNs or data.
        print('FAILED: no verified pair; keep both services stopped; inspect privately')
        return 1
    print(json.dumps(receipt, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
