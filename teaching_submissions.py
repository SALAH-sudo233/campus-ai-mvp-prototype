"""Explicit teaching submissions; caller owns BEGIN IMMEDIATE/COMMIT/ROLLBACK.

POST /api/coursework/<action>, JSON snake_case fields:
* submit: assignment_id, request_id (<=200 chars), previous_id (empty/null on
  first submission), package={files:[{name,content_base64}],
  dialogue:[{role:'user'|'assistant',content}], events:[{type,...}]}.
  Events allow type/path/content/command/output/timestamp; at least one edit
  event or a second nonempty user message is required. No unsubmitted drafts.
  Limits: 20 files, 1 MiB/file, 20 MiB decoded total, 31 MiB JSON, 500 messages
  and 1000 events. Only relative POSIX file names, no hidden/credential files.
  Returns {received:true, submission:{...}, replayed:bool}. Same request and
  payload returns the original receipt, even after deadline; changed payload
  conflicts. previous_id is an optimistic version check, not an overwrite.
* receipt: assignment_id, request_id -> {received:bool, submission?:{...}}.
* submissions: assignment_id, optional attempt_id, history (bool, default false),
  include_package (bool, default false) -> {submissions:[...]}. Teachers see
  this assignment; students see only their own explicit submissions. A specific
  attempt_id may select a historical version. Package contents require this
  explicit flag, never include a server filesystem path.
* suggest: attempt_id, state ('routine'|'review'|'failed'), score (0..100 for
  routine/review, null for failed), optional feedback (<=20000 chars). Stores
  a teacher-supplied suggestion only; no model is called. Confirmed scores skip.
* grade: attempt_id, score (finite JSON number, 0..100), optional feedback.
  Confirms only the current version. Identical retries succeed; changing an
  already confirmed score conflicts. Manual grading may resolve review/failure.
* grade-batch: assignment_id, optional attempt_ids (<=5000 distinct strings).
  Confirms current routine valid suggestions only, atomically; returns
  {confirmed:[...], skipped:[{attempt_id,reason}]}. Missing suggestions never
  acquire a fallback score; explicit stale/foreign IDs reject the whole batch.
* return: attempt_id, optional reason (<=20000 chars). Enables a scored current
  submission to be replaced before its original deadline. Until replacement
  succeeds, both original submission and confirmed grade remain effective.
* gradebook: course_id -> {assignments:[{assignment_id,title,expected_count,
  submitted_count,submission_rate,students:[{owner_ref,attempt_id,status,
  final_score}]}]}. Teachers see assigned current members; students only their
  own targeted entries and no class-wide counts. Deleted/draft assignments and
  untargeted students are excluded. AI suggestions never enter student output.

Authoritative current version is the highest successful attempt_number joined
to assignment_bundles. Historical scores stay on their own attempts. Files are
immutable content-addressed JSON, never extracted/executed. A transaction that
rolls back after file storage can leave an unreferenced object, not a receipt;
retry reuses that object. No connection commits/closes or background cleanup.
has_submission(conn, assignment_id, owner_ref) serves reward eligibility.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import json
import math
import os
from pathlib import PurePosixPath
import re
import tempfile

from teaching_core import (Problem, require_course, require_assignment, data_root,
                           need_text, new_id, now)


def migrate(conn):
    """Incremental only; preserves all existing demo attempts and bundles."""
    columns = {r['name'] for r in conn.execute('PRAGMA table_info(assignment_attempts)')}
    additions = {
        'submission_request_id': 'TEXT', 'submission_sha256': 'TEXT',
        'previous_id': 'TEXT', 'final_score': 'REAL', 'graded_by': 'TEXT',
        'graded_at': 'INTEGER', 'grade_feedback': "TEXT NOT NULL DEFAULT ''",
        'returned_at': 'INTEGER', 'returned_by': 'TEXT', 'return_reason': "TEXT NOT NULL DEFAULT ''",
        'suggestion_score': 'REAL', 'suggestion_state': 'TEXT',
        'suggestion_feedback': "TEXT NOT NULL DEFAULT ''", 'suggestion_by': 'TEXT',
        'suggestion_at': 'INTEGER',
    }
    # Identifiers/types below are fixed module constants, never request values.
    for column, declaration in additions.items():
        if column not in columns:
            conn.execute(f'ALTER TABLE assignment_attempts ADD COLUMN {column} {declaration}')
    conn.execute('CREATE UNIQUE INDEX IF NOT EXISTS teaching_submission_request '
                 'ON assignment_attempts(assignment_id, owner_ref, submission_request_id) '
                 'WHERE submission_request_id IS NOT NULL')


def _current(conn, assignment_id, owner_ref):
    return conn.execute(
        'SELECT a.* FROM assignment_attempts a JOIN assignment_bundles b ON b.attempt_id=a.id '
        'WHERE a.assignment_id=? AND a.owner_ref=? AND a.submitted_at IS NOT NULL '
        'ORDER BY a.attempt_number DESC LIMIT 1', (assignment_id, owner_ref)).fetchone()


def has_submission(conn, assignment_id, owner_ref):
    return conn.execute(
        "SELECT 1 FROM assignment_attempts a JOIN assignment_bundles b ON b.attempt_id=a.id "
        "JOIN assignments s ON s.id=a.assignment_id WHERE a.assignment_id=? AND a.owner_ref=? "
        "AND a.submitted_at IS NOT NULL AND s.state='published' LIMIT 1",
        (assignment_id, owner_ref)).fetchone() is not None


def _text(data, key, limit=20000):
    value = data.get(key, '')
    if not isinstance(value, str) or len(value) > limit:
        raise Problem(400, f'Invalid {key}')
    return value


def _score(value):
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not 0 <= value <= 100 or not math.isfinite(value)):
        raise Problem(400, 'Score must be a finite number between 0 and 100')
    return value


def _flag(data, key):
    value = data.get(key, False)
    if not isinstance(value, bool):
        raise Problem(400, f'Invalid {key}')
    return value


_SENSITIVE = re.compile(
    r'-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|'
    r'\bcpat_[A-Za-z0-9_-]{12,}|\b(?:sk|ghp|github_pat)-[A-Za-z0-9_-]{16,}|\bghp_[A-Za-z0-9]{20,}|'
    r'\bgithub_pat_[A-Za-z0-9_]{20,}|'
    r'\b(?:api[_-]?key|access[_-]?token|secret|password)\s*[:=]\s*[\x22\x27]?[^\s\x22\x27]{8,}|'
    r'\bBearer\s+[A-Za-z0-9._~+/-]{16,}', re.I)


def _safe_path(name):
    if not isinstance(name, str) or not name or len(name) > 240:
        raise Problem(400, 'Invalid file name')
    path = PurePosixPath(name)
    if (path.is_absolute() or '\\' in name or ':' in name
            or any(ord(c) < 32 or ord(c) == 127 for c in name)
            or any(p in ('', '.', '..') or p.startswith('.') for p in name.split('/'))
            or path.name.lower() in ('id_rsa', 'id_ed25519', 'credentials',
                                     'credentials.json', 'secrets.json')):
        raise Problem(400, 'Unsafe file name')
    return name


def _package(value):
    if not isinstance(value, dict) or set(value) - {'files', 'dialogue', 'events'}:
        raise Problem(400, 'Invalid package fields')
    try:
        raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'),
                         allow_nan=False).encode('utf-8')
    except (TypeError, ValueError, UnicodeError, RecursionError):
        raise Problem(400, 'Invalid package JSON') from None
    if len(raw) > 31 * 1024 * 1024:
        raise Problem(413, 'Package exceeds 31 MiB')
    files, dialogue, events = (value.get(k, []) for k in ('files', 'dialogue', 'events'))
    if not isinstance(files, list) or not 1 <= len(files) <= 20:
        raise Problem(400, 'Provide 1 to 20 files')
    if not isinstance(dialogue, list) or len(dialogue) > 500:
        raise Problem(400, 'Invalid dialogue')
    if not isinstance(events, list) or len(events) > 1000:
        raise Problem(400, 'Invalid events')
    total, names = 0, set()
    for entry in files:
        if not isinstance(entry, dict) or set(entry) != {'name', 'content_base64'}:
            raise Problem(400, 'Invalid file fields')
        name = _safe_path(entry['name'])
        if name.casefold() in names:
            raise Problem(400, 'Duplicate file name')
        names.add(name.casefold())
        encoded = entry['content_base64']
        if not isinstance(encoded, str) or len(encoded) > 1400000:
            raise Problem(413, 'File exceeds 1 MiB')
        try:
            decoded = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            raise Problem(400, 'Invalid base64') from None
        total += len(decoded)
        if len(decoded) > 1024 * 1024 or total > 20 * 1024 * 1024:
            raise Problem(413, 'Decoded package exceeds file limits')
        if _SENSITIVE.search(decoded.decode('utf-8', errors='replace')):
            raise Problem(400, 'Remove sensitive content before submission')
    user_turns = 0
    for entry in dialogue:
        if (not isinstance(entry, dict) or set(entry) != {'role', 'content'}
                or entry['role'] not in ('user', 'assistant')):
            raise Problem(400, 'Invalid dialogue fields')
        content = _text(entry, 'content')
        if content.strip() and entry['role'] == 'user':
            user_turns += 1
    edited = False
    for entry in events:
        if (not isinstance(entry, dict) or not entry
                or set(entry) - {'type', 'path', 'content', 'command', 'output', 'timestamp'}):
            raise Problem(400, 'Invalid event fields')
        event_type = need_text(entry, 'type', limit=80)
        if 'path' in entry:
            _safe_path(entry['path'])
        for key in ('content', 'command', 'output'):
            if key in entry:
                _text(entry, key)
        if 'timestamp' in entry and (type(entry['timestamp']) is not int or entry['timestamp'] < 0):
            raise Problem(400, 'Invalid event timestamp')
        edited = edited or event_type == 'edit'
    if not edited and user_turns < 2:
        raise Problem(400, 'A student edit or follow-up question is required')
    if _SENSITIVE.search(raw.decode('utf-8')):
        raise Problem(400, 'Remove sensitive content before submission')
    return raw


def _store(raw):
    digest = hashlib.sha256(raw).hexdigest()
    directory = data_root() / 'teaching-submissions'
    target = directory / (digest + '.json')
    temp = None
    try:
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        if target.exists():
            if hashlib.sha256(target.read_bytes()).hexdigest() != digest:
                raise Problem(500, 'Submission storage integrity error')
            return target, digest
        with tempfile.NamedTemporaryFile(dir=directory, prefix='upload-', delete=False) as f:
            temp = f.name
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, target)
    except OSError:
        raise Problem(503, 'Submission storage unavailable; check receipt before retrying') from None
    finally:
        if temp and os.path.exists(temp):
            os.unlink(temp)  # Only this call's own temporary file.
    return target, digest


def _summary(conn, row, teacher=False, include_package=False):
    current = _current(conn, row['assignment_id'], row['owner_ref'])
    result = {k: row[k] for k in ('id', 'assignment_id', 'owner_ref', 'attempt_number',
              'submitted_at', 'status', 'previous_id', 'final_score', 'graded_at',
              'returned_at', 'return_reason')}
    result['attempt_id'] = result.pop('id')
    result['is_current'] = bool(current and current['id'] == row['id'])
    if teacher:
        result.update({k: row[k] for k in ('suggestion_score', 'suggestion_state',
                                         'suggestion_feedback', 'grade_feedback', 'suggestion_at', 'graded_by', 'returned_by')})
    if include_package:
        bundle = conn.execute('SELECT bundle_path,manifest_sha256 FROM assignment_bundles '
                              'WHERE attempt_id=?', (row['id'],)).fetchone()
        # Legacy bundles are directories, not this module's explicit packages.
        if not row['submission_sha256'] or not bundle:
            result['package'] = None
        else:
            target = data_root() / 'teaching-submissions' / (row['submission_sha256'] + '.json')
            try:
                raw = target.read_bytes()
            except OSError:
                raise Problem(503, 'Submission package unavailable') from None
            if hashlib.sha256(raw).hexdigest() != bundle['manifest_sha256']:
                raise Problem(500, 'Submission storage integrity error')
            result['package'] = json.loads(raw)
    return result


def _attempt(conn, p, data, write=True):
    attempt_id = need_text(data, 'attempt_id')
    row = conn.execute('SELECT * FROM assignment_attempts WHERE id=?', (attempt_id,)).fetchone()
    if row is None:
        raise Problem(404, 'Submission not found')
    require_assignment(conn, p, row['assignment_id'], role='teacher', write=write)
    current = _current(conn, row['assignment_id'], row['owner_ref'])
    if current is None or current['id'] != row['id']:
        raise Problem(409, 'Submission version is no longer current')
    return row


def _submit(conn, p, data):
    assignment_id = need_text(data, 'assignment_id')
    assignment = require_assignment(conn, p, assignment_id, role='student', write=True)
    if assignment['state'] != 'published':
        raise Problem(409, 'Assignment is not published')
    request_id = need_text(data, 'request_id')
    previous = data.get('previous_id')
    if previous is None:
        previous = ''
    if not isinstance(previous, str) or len(previous) > 200:
        raise Problem(400, 'Invalid previous_id')
    raw = _package(data.get('package'))
    digest = hashlib.sha256(raw).hexdigest()
    old = conn.execute('SELECT * FROM assignment_attempts WHERE assignment_id=? AND owner_ref=? '
                       'AND submission_request_id=?',
                       (assignment_id, p['owner_ref'], request_id)).fetchone()
    if old:
        if old['submission_sha256'] != digest or (old['previous_id'] or '') != previous:
            raise Problem(409, 'request_id was already used for different content')
        return {'received': True, 'submission': _summary(conn, old), 'replayed': True}
    if assignment['due_at'] is not None and now() >= assignment['due_at']:
        raise Problem(409, 'Assignment deadline has passed')
    current = _current(conn, assignment_id, p['owner_ref'])
    if (current['id'] if current else '') != previous:
        raise Problem(409, 'previous_id must identify the current submission')
    if current and current['final_score'] is not None and current['returned_at'] is None:
        raise Problem(409, 'Teacher must return the graded submission first')
    path, digest = _store(raw)
    attempt_id, timestamp = new_id('att'), now()
    number = conn.execute('SELECT COALESCE(MAX(attempt_number),0)+1 FROM assignment_attempts '
                          'WHERE assignment_id=? AND owner_ref=?',
                          (assignment_id, p['owner_ref'])).fetchone()[0]
    conn.execute('INSERT INTO assignment_attempts '
                 '(id,assignment_id,owner_ref,attempt_number,started_at,submitted_at,status,'
                 'submission_request_id,submission_sha256,previous_id) '
                 "VALUES (?,?,?,?,?,?,'submitted',?,?,?)",
                 (attempt_id, assignment_id, p['owner_ref'], number, timestamp, timestamp,
                  request_id, digest, previous or None))
    conn.execute('INSERT INTO assignment_bundles '
                 '(id,attempt_id,manifest_sha256,bundle_path,created_at) VALUES (?,?,?,?,?)',
                 (new_id('bnd'), attempt_id, digest, str(path), timestamp))
    row = conn.execute('SELECT * FROM assignment_attempts WHERE id=?', (attempt_id,)).fetchone()
    return {'received': True, 'submission': _summary(conn, row), 'replayed': False}


def _grade(conn, p, row, score, feedback=''):
    score = _score(score)
    if row['final_score'] is not None:
        if row['final_score'] != score:
            raise Problem(409, 'Confirmed grade cannot be overwritten')
        return _summary(conn, row, teacher=True)
    conn.execute("UPDATE assignment_attempts SET final_score=?,graded_by=?,graded_at=?,"
                 "grade_feedback=?,status='scored' WHERE id=? AND final_score IS NULL",
                 (score, p['user_id'], now(), feedback, row['id']))
    updated = conn.execute('SELECT * FROM assignment_attempts WHERE id=?', (row['id'],)).fetchone()
    return _summary(conn, updated, teacher=True)


def _submissions(conn, p, data):
    assignment_id = need_text(data, 'assignment_id')
    try:
        require_assignment(conn, p, assignment_id, role='teacher')
        teacher = True
    except Problem:
        require_assignment(conn, p, assignment_id, role='student')
        teacher = False
    history, package = _flag(data, 'history'), _flag(data, 'include_package')
    attempt_id = data.get('attempt_id')
    if attempt_id is not None and (not isinstance(attempt_id, str) or not attempt_id or len(attempt_id) > 200):
        raise Problem(400, 'Invalid attempt_id')
    rows = conn.execute('SELECT a.* FROM assignment_attempts a JOIN assignment_bundles b '
                        'ON b.attempt_id=a.id WHERE a.assignment_id=? AND a.submitted_at IS NOT NULL '
                        'ORDER BY a.owner_ref,a.attempt_number DESC', (assignment_id,)).fetchall()
    result, seen = [], set()
    for row in rows:
        if not teacher and row['owner_ref'] != p['owner_ref']:
            continue
        if attempt_id and row['id'] != attempt_id:
            continue
        if not history and not attempt_id and row['owner_ref'] in seen:
            continue
        seen.add(row['owner_ref'])
        result.append(_summary(conn, row, teacher, package))
    return {'submissions': result}


def _gradebook(conn, p, data):
    course_id = need_text(data, 'course_id')
    try:
        require_course(conn, p, course_id, role='teacher')
        teacher = True
    except Problem:
        require_course(conn, p, course_id, role='student')
        teacher = False
    assignments = conn.execute("SELECT * FROM assignments WHERE course_id=? AND state='published' "
                               'ORDER BY created_at,id', (course_id,)).fetchall()
    members = conn.execute('SELECT owner_ref FROM course_members WHERE course_id=? ORDER BY owner_ref',
                           (course_id,)).fetchall()
    result = []
    for assignment in assignments:
        targets = None
        if assignment['audience'] == 'selected':
            targets = {r['owner_ref'] for r in conn.execute(
                'SELECT owner_ref FROM assignment_targets WHERE assignment_id=?', (assignment['id'],))}
        students = []
        for member in members:
            owner = member['owner_ref']
            if (targets is not None and owner not in targets) or (not teacher and owner != p['owner_ref']):
                continue
            row = _current(conn, assignment['id'], owner)
            students.append({'owner_ref': owner, 'attempt_id': row['id'] if row else None,
                             'status': row['status'] if row else 'missing',
                             'final_score': row['final_score'] if row else None})
        if not teacher and not students:
            continue
        item = {'assignment_id': assignment['id'], 'title': assignment['title'], 'students': students}
        if teacher:
            submitted = sum(s['attempt_id'] is not None for s in students)
            item.update(expected_count=len(students), submitted_count=submitted,
                        submission_rate=submitted / len(students) if students else None)
        result.append(item)
    return {'assignments': result}


def handle(conn, p, action, data):
    if not isinstance(data, dict):
        raise Problem(400, 'Expected a JSON object')
    if action == 'submit':
        return _submit(conn, p, data)
    if action == 'receipt':
        assignment_id = need_text(data, 'assignment_id')
        require_assignment(conn, p, assignment_id, role='student')
        request_id = need_text(data, 'request_id')
        row = conn.execute('SELECT * FROM assignment_attempts WHERE assignment_id=? AND owner_ref=? '
                           'AND submission_request_id=?',
                           (assignment_id, p['owner_ref'], request_id)).fetchone()
        return {'received': bool(row), **({'submission': _summary(conn, row)} if row else {})}
    if action == 'submissions':
        return _submissions(conn, p, data)
    if action == 'gradebook':
        return _gradebook(conn, p, data)
    if action == 'suggest':
        row = _attempt(conn, p, data)
        if row['final_score'] is not None:
            return {'skipped': True, 'submission': _summary(conn, row, teacher=True)}
        state = data.get('state')
        if state not in ('routine', 'review', 'failed'):
            raise Problem(400, 'Invalid suggestion state')
        score = None if state == 'failed' else _score(data.get('score'))
        if state == 'failed' and data.get('score') is not None:
            raise Problem(400, 'Failed suggestion must not carry a score')
        feedback = _text(data, 'feedback')
        conn.execute('UPDATE assignment_attempts SET suggestion_score=?,suggestion_state=?, '
                     'suggestion_feedback=?,suggestion_by=?,suggestion_at=? WHERE id=?',
                     (score, state, feedback, p['user_id'], now(), row['id']))
        row = conn.execute('SELECT * FROM assignment_attempts WHERE id=?', (row['id'],)).fetchone()
        return {'skipped': False, 'submission': _summary(conn, row, teacher=True)}
    if action == 'grade':
        row = _attempt(conn, p, data)
        return {'submission': _grade(conn, p, row, data.get('score'), _text(data, 'feedback'))}
    if action == 'return':
        row = _attempt(conn, p, data)
        reason = _text(data, 'reason')
        if row['final_score'] is None:
            raise Problem(409, 'Only a confirmed submission may be returned')
        if row['returned_at'] is None:
            conn.execute("UPDATE assignment_attempts SET status='returned',returned_at=?,returned_by=?,return_reason=? "
                         'WHERE id=?', (now(), p['user_id'], reason, row['id']))
            row = conn.execute('SELECT * FROM assignment_attempts WHERE id=?', (row['id'],)).fetchone()
        return {'submission': _summary(conn, row, teacher=True)}
    if action == 'grade-batch':
        assignment_id = need_text(data, 'assignment_id')
        require_assignment(conn, p, assignment_id, role='teacher', write=True)
        ids = data.get('attempt_ids')
        if ids is not None and (not isinstance(ids, list) or len(ids) > 5000
                or any(not isinstance(i, str) or not i or len(i) > 200 for i in ids)
                or len(set(ids)) != len(ids)):
            raise Problem(400, 'Invalid attempt_ids')
        if ids is None:
            rows = conn.execute('SELECT * FROM assignment_attempts WHERE assignment_id=? '
                                'AND submitted_at IS NOT NULL ORDER BY owner_ref,attempt_number DESC',
                                (assignment_id,)).fetchall()
            seen, current_rows = set(), []
            for row in rows:
                if row['owner_ref'] not in seen:
                    current = _current(conn, assignment_id, row['owner_ref'])
                    if current:
                        current_rows.append(current)
                    seen.add(row['owner_ref'])
            rows = current_rows
        else:
            rows = [_attempt(conn, p, {'attempt_id': i}) for i in ids]
            if any(r['assignment_id'] != assignment_id for r in rows):
                raise Problem(400, 'Batch contains another assignment')
        expected = data.get('expected_scores')
        if expected is not None and (not isinstance(expected, dict) or any(
                r['suggestion_state'] != 'routine' or _score(expected.get(r['id'])) != r['suggestion_score']
                for r in rows)):
            raise Problem(409, '初评建议已更新，请刷新核对后再确认')
        confirmed, skipped = [], []
        for row in rows:
            reason = None
            if row['final_score'] is not None:
                reason = 'already_confirmed'
            elif row['suggestion_state'] != 'routine':
                reason = row['suggestion_state'] or 'missing_suggestion'
            else:
                try:
                    _score(row['suggestion_score'])
                except Problem:
                    reason = 'invalid_score'
            if reason:
                skipped.append({'attempt_id': row['id'], 'reason': reason})
            else:
                confirmed.append(_grade(conn, p, row, row['suggestion_score'], row['suggestion_feedback']))
        return {'confirmed': confirmed, 'skipped': skipped}
    raise Problem(404, 'Unknown submission action')
