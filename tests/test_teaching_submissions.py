"""Temporary databases only; no gateway/model or application data access."""
import base64
import copy
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

import migrate as legacy
import teaching_core as core
import teaching_submissions as service


class TeachingSubmissionsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = str(Path(self.temp.name) / 'test.sqlite')
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        self.addCleanup(patch.stopall)
        patch.object(service, 'data_root', return_value=Path(self.temp.name) / 'objects').start()
        patch.object(service, 'now', return_value=1000).start()
        legacy.migrate_assignments(self.conn)
        legacy.migrate_courses(self.conn)
        # Minimal real authority tables, containing only fake identities.
        self.conn.execute('CREATE TABLE users(id TEXT PRIMARY KEY,disabled_at INTEGER)')
        self.conn.execute('CREATE TABLE organizations(id TEXT PRIMARY KEY,status TEXT)')
        self.conn.execute('CREATE TABLE org_memberships(user_id TEXT,org_id TEXT,role TEXT,'
                          'admission_status TEXT,left_at INTEGER)')
        core.migrate(self.conn)
        service.migrate(self.conn)
        self.teacher = self.person('t', 'org_member')
        self.teacher2 = self.person('t2', 'org_member')
        self.student = self.person('s', 'org_member')
        self.student2 = self.person('s2', 'org_member')
        self.other = self.person('outside', 'org_member', 'other-org')
        for teacher in (self.teacher, self.teacher2):
            self.conn.execute('INSERT INTO teacher_qualifications '
                              '(org_id,user_id,status) VALUES (?,?,?)', ('org', teacher['user_id'], 'active'))
        self.conn.execute('INSERT INTO courses(id,org_id,code,join_code,name,teacher_id,created_at,teaching) '
                          'VALUES (?,?,?,?,?,?,?,?)', ('c', 'org', 'CS', 'ABC', 'Fake class', 't', 1, 1))
        for teacher in ('t', 't2'):
            self.conn.execute('INSERT INTO course_teachers VALUES (?,?)', ('c', teacher))
        for student in ('s', 's2'):
            self.conn.execute('INSERT INTO course_members(id,course_id,owner_ref,joined_at) '
                              'VALUES (?,?,?,?)', (student, 'c', student, 1))
        self.assignment('a')
        self.package = {'files': [{'name': 'src/main.py', 'content_base64':
                                   base64.b64encode(b'print(42)').decode()}],
                        'dialogue': [{'role': 'user', 'content': 'Help me understand loops'}],
                        'events': [{'type': 'edit', 'path': 'src/main.py'}]}

    def connect(self):
        conn = sqlite3.connect(self.db, isolation_level=None, timeout=5)
        conn.row_factory = sqlite3.Row
        return conn

    def person(self, user, role, org='org'):
        self.conn.execute('INSERT INTO users(id) VALUES (?)', (user,))
        self.conn.execute('INSERT OR IGNORE INTO organizations VALUES (?,?)', (org, 'active'))
        self.conn.execute('INSERT INTO org_memberships VALUES (?,?,?,?,?)', (user, org, role, 'active', None))
        return {'user_id': user, 'owner_ref': user, 'org_id': org, 'role': role}

    def assignment(self, name, audience='all'):
        self.conn.execute('INSERT INTO assignments '
                          '(id,org_id,title,created_by,created_at,course_id,state,audience,due_at) '
                          'VALUES (?,?,?,?,?,?,?,?,?)', (name, 'org', name, 't', 1, 'c', 'published', audience, 2000))

    def call(self, action, data, p=None, conn=None):
        conn = conn or self.conn
        conn.execute('BEGIN IMMEDIATE')
        try:
            result = service.handle(conn, p or self.student, action, data)
            conn.commit()
            return result
        except Exception:
            conn.rollback()
            raise

    def submit(self, request='r1', previous='', p=None, assignment='a', **kwargs):
        data = {'assignment_id': assignment, 'request_id': request, 'previous_id': previous,
                'package': copy.deepcopy(self.package)}
        data.update(kwargs)
        return self.call('submit', data, p)['submission']['attempt_id']

    def grade(self, attempt, score=80, p=None):
        return self.call('grade', {'attempt_id': attempt, 'score': score}, p or self.teacher)

    def book(self, p=None):
        return self.call('gradebook', {'course_id': 'c'}, p or self.teacher)['assignments']

    def rejects(self, status, action, data, p=None):
        with self.assertRaises(core.Problem) as raised:
            self.call(action, data, p)
        self.assertEqual(raised.exception.status, status)

    def test_migration_is_incremental_and_does_not_commit(self):
        attempt = self.submit()
        self.conn.execute('BEGIN IMMEDIATE')
        service.migrate(self.conn)
        self.assertTrue(self.conn.in_transaction)
        self.conn.rollback()
        self.assertEqual(self.conn.execute('SELECT id FROM assignment_attempts').fetchone()[0], attempt)

    def test_receipt_retry_and_package_review(self):
        self.assertFalse(self.call('receipt', {'assignment_id': 'a', 'request_id': 'r1'})['received'])
        attempt = self.submit()
        patch.object(service, 'now', return_value=3000).start()
        self.assertEqual(self.submit(), attempt)  # lost receipt retry after deadline
        self.assertTrue(service.has_submission(self.conn, 'a', 's'))
        self.assertEqual(self.conn.execute('SELECT count(*) FROM assignment_attempts').fetchone()[0], 1)
        review = self.call('submissions', {'assignment_id': 'a', 'include_package': True}, self.teacher)
        self.assertEqual(review['submissions'][0]['package'], self.package)
        self.assertNotIn('bundle_path', json.dumps(review))
        self.assertFalse(self.call('receipt', {'assignment_id': 'a', 'request_id': 'r1'}, self.student2)['received'])

    def test_same_request_changed_payload_conflicts(self):
        self.submit()
        changed = copy.deepcopy(self.package)
        changed['dialogue'][0]['content'] = 'A different question'
        self.rejects(409, 'submit', {'assignment_id': 'a', 'request_id': 'r1', 'package': changed})

    def test_ungraded_resubmit_requires_current_version(self):
        old = self.submit()
        self.rejects(409, 'submit', {'assignment_id': 'a', 'request_id': 'r2', 'package': self.package})
        new = self.submit('r2', old)
        self.assertNotEqual(old, new)
        self.rejects(409, 'grade', {'attempt_id': old, 'score': 80}, self.teacher)
        self.assertEqual(self.call('submissions', {'assignment_id': 'a'})['submissions'][0]['attempt_id'], new)
        self.assertEqual(len(self.call('submissions', {'assignment_id': 'a', 'history': True})['submissions']), 2)

    def test_return_keeps_grade_until_successful_resubmit(self):
        old = self.submit()
        self.grade(old)
        self.rejects(409, 'submit', {'assignment_id': 'a', 'request_id': 'r2',
                                   'previous_id': old, 'package': self.package})
        returned = self.call('return', {'attempt_id': old, 'reason': 'Please revise'}, self.teacher2)
        self.assertEqual(returned['submission']['returned_by'], self.teacher2['user_id'])
        self.assertEqual(self.book()[0]['students'][0]['final_score'], 80)
        self.assertEqual(self.book(self.student)[0]['students'][0]['final_score'], 80)
        with patch.object(service, '_store', side_effect=core.Problem(503, 'Fake storage failure')):
            self.rejects(503, 'submit', {'assignment_id': 'a', 'request_id': 'r2',
                                       'previous_id': old, 'package': self.package})
        self.assertEqual(self.book()[0]['students'][0]['final_score'], 80)
        new = self.submit('r2', old)
        self.assertIsNone(self.book()[0]['students'][0]['final_score'])
        self.assertEqual(self.book()[0]['students'][0]['attempt_id'], new)
        self.assertEqual(self.conn.execute('SELECT final_score FROM assignment_attempts WHERE id=?',
                                           (old,)).fetchone()[0], 80)
        self.rejects(409, 'grade', {'attempt_id': old, 'score': 90}, self.teacher)

    def test_return_does_not_extend_deadline(self):
        old = self.submit()
        self.grade(old)
        self.call('return', {'attempt_id': old}, self.teacher)
        patch.object(service, 'now', return_value=2000).start()
        self.rejects(409, 'submit', {'assignment_id': 'a', 'request_id': 'r2',
                                   'previous_id': old, 'package': self.package})
        self.assertEqual(self.book()[0]['students'][0]['final_score'], 80)

    def test_zero_is_valid_invalid_scores_never_fill(self):
        attempt = self.submit()
        for score in (None, '', '80', True, float('nan'), float('inf'), -1, 101, 10 ** 400):
            self.rejects(400, 'grade', {'attempt_id': attempt, 'score': score}, self.teacher)
        self.grade(attempt, 0)
        self.assertEqual(self.book(self.student)[0]['students'][0]['final_score'], 0)
        self.grade(attempt, 0, self.teacher2)  # idempotent teacher retry
        self.rejects(409, 'grade', {'attempt_id': attempt, 'score': 80}, self.teacher)
        out = self.call('suggest', {'attempt_id': attempt, 'state': 'routine', 'score': 95}, self.teacher)
        self.assertTrue(out['skipped'])
        self.assertEqual(self.book()[0]['students'][0]['final_score'], 0)

    def test_batch_42_routine_6_review_2_failed(self):
        for index in range(50):
            student = self.person('extra' + str(index), 'org_member')
            self.conn.execute('INSERT INTO course_members(id,course_id,owner_ref,joined_at) '
                              'VALUES (?,?,?,?)', (student['user_id'], 'c', student['owner_ref'], 1))
            attempt = self.submit(p=student)
            state = 'routine' if index < 42 else 'review' if index < 48 else 'failed'
            self.call('suggest', {'attempt_id': attempt, 'state': state,
                                 'score': (0 if index == 0 else 75) if state != 'failed' else None}, self.teacher)
        output = self.call('grade-batch', {'assignment_id': 'a'}, self.teacher2)
        self.assertEqual(len(output['confirmed']), 42)
        self.assertEqual(len(output['skipped']), 8)
        self.assertTrue(any(r['final_score'] == 0 for r in output['confirmed']))
        again = self.call('grade-batch', {'assignment_id': 'a'}, self.teacher)
        self.assertEqual(len(again['confirmed']), 0)
        self.assertEqual(len(again['skipped']), 50)

    def test_suggestions_are_private_and_manual_resolves_failure(self):
        attempt = self.submit()
        self.call('suggest', {'attempt_id': attempt, 'state': 'review', 'score': 78}, self.teacher)
        student = self.call('submissions', {'assignment_id': 'a'})['submissions'][0]
        self.assertNotIn('suggestion_score', student)
        self.assertIsNone(student['final_score'])
        self.call('suggest', {'attempt_id': attempt, 'state': 'failed', 'score': None}, self.teacher)
        self.grade(attempt, 87)
        self.assertEqual(self.book(self.student)[0]['students'][0]['final_score'], 87)

    def test_missing_invalid_suggestion_not_auto_graded(self):
        attempt = self.submit()
        out = self.call('grade-batch', {'assignment_id': 'a'}, self.teacher)
        self.assertEqual(out['confirmed'], [])
        self.conn.execute('UPDATE assignment_attempts SET suggestion_state=?,suggestion_score=? WHERE id=?',
                          ('routine', 101, attempt))
        out = self.call('grade-batch', {'assignment_id': 'a'}, self.teacher)
        self.assertEqual(out['skipped'][0]['reason'], 'invalid_score')

    def test_assignment_targets_and_deleted_data(self):
        self.conn.execute("UPDATE assignments SET audience='selected' WHERE id=?", ('a',))
        self.conn.execute('INSERT INTO assignment_targets VALUES (?,?)', ('a', 's'))
        self.submit()
        self.rejects(404, 'submit', {'assignment_id': 'a', 'request_id': 'r', 'package': self.package}, self.student2)
        self.assertEqual(self.book()[0]['expected_count'], 1)
        self.assertEqual(self.book()[0]['submission_rate'], 1)
        self.assertEqual(self.book(self.student2), [])
        self.conn.execute("UPDATE assignments SET state='deleted' WHERE id=?", ('a',))
        self.assertEqual(self.book(), [])
        self.assertFalse(service.has_submission(self.conn, 'a', 's'))
        self.rejects(404, 'submissions', {'assignment_id': 'a'}, self.teacher)

    def test_select_10_of_50_8_submitted_denominator(self):
        self.conn.execute("UPDATE assignments SET audience='selected' WHERE id=?", ('a',))
        for index in range(50):
            user = self.person('u' + str(index), 'org_member')
            self.conn.execute('INSERT INTO course_members(id,course_id,owner_ref,joined_at) '
                              'VALUES (?,?,?,?)', (user['user_id'], 'c', user['owner_ref'], 1))
            if index < 10:
                self.conn.execute('INSERT INTO assignment_targets VALUES (?,?)', ('a', user['owner_ref']))
            if index < 8:
                self.submit(p=user)
        book = self.book()[0]
        self.assertEqual((book['expected_count'], book['submitted_count'], book['submission_rate']), (10, 8, .8))

    def test_cross_class_school_student_and_teacher_revocation(self):
        attempt = self.submit()
        self.rejects(404, 'submissions', {'assignment_id': 'a'}, self.other)
        self.rejects(403, 'grade', {'attempt_id': attempt, 'score': 80}, self.student)
        self.assertEqual(self.call('submissions', {'assignment_id': 'a', 'attempt_id': attempt}, self.student2),
                         {'submissions': []})
        self.conn.execute('DELETE FROM course_teachers WHERE user_id=?', ('t2',))
        self.rejects(403, 'grade', {'attempt_id': attempt, 'score': 80}, self.teacher2)
        self.grade(attempt, 80)
        self.conn.execute("UPDATE teacher_qualifications SET status='revoked' WHERE user_id=?", ('t',))
        self.rejects(403, 'submissions', {'assignment_id': 'a'}, self.teacher)

    def test_archived_read_only(self):
        attempt = self.submit()
        self.conn.execute('UPDATE courses SET archived=1 WHERE id=?', ('c',))
        self.assertTrue(self.call('receipt', {'assignment_id': 'a', 'request_id': 'r1'})['received'])
        self.assertEqual(len(self.book()), 1)
        for action, data, p in (
            ('submit', {'assignment_id': 'a', 'request_id': 'r2', 'previous_id': attempt, 'package': self.package}, self.student),
            ('grade', {'attempt_id': attempt, 'score': 80}, self.teacher),
            ('return', {'attempt_id': attempt}, self.teacher),
            ('suggest', {'attempt_id': attempt, 'state': 'routine', 'score': 80}, self.teacher),
            ('grade-batch', {'assignment_id': 'a'}, self.teacher)):
            self.rejects(409, action, data, p)

    def test_package_validation_and_student_participation(self):
        bad_names = ['../x', '/x', 'a/../x', 'C:/x', 'a\\x', '.env', 'x/.git/config', 'x//y', 'x\x00y', 'id_rsa']
        for name in bad_names:
            package = copy.deepcopy(self.package)
            package['files'][0]['name'] = name
            self.rejects(400, 'submit', {'assignment_id': 'a', 'request_id': 'r', 'package': package})
        for invalid in (None, {}, {'files': [], 'events': []}):
            self.rejects(400, 'submit', {'assignment_id': 'a', 'request_id': 'r', 'package': invalid})
        package = copy.deepcopy(self.package)
        package['events'] = []
        self.rejects(400, 'submit', {'assignment_id': 'a', 'request_id': 'r', 'package': package})
        package['dialogue'].append({'role': 'user', 'content': 'Why this branch?'})
        self.submit(package=package)

    def test_sensitive_content_and_size(self):
        for content in (b'api_key="' + b'x' * 25 + b'"', b'-----BEGIN PRIVATE KEY-----'):
            package = copy.deepcopy(self.package)
            package['files'][0]['content_base64'] = base64.b64encode(content).decode()
            self.rejects(400, 'submit', {'assignment_id': 'a', 'request_id': 'r', 'package': package})
        package = copy.deepcopy(self.package)
        package['files'][0]['content_base64'] = base64.b64encode(b'x' * (1024 * 1024 + 1)).decode()
        self.rejects(413, 'submit', {'assignment_id': 'a', 'request_id': 'r', 'package': package})
        self.assertFalse(service.has_submission(self.conn, 'a', 's'))

    def test_database_failure_after_file_storage_has_no_receipt(self):
        self.conn.execute("CREATE TRIGGER fake_failure BEFORE INSERT ON assignment_bundles "
                          "BEGIN SELECT RAISE(ABORT, 'fake database write failure'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            self.submit()
        self.assertFalse(self.call('receipt', {'assignment_id': 'a', 'request_id': 'r1'})['received'])
        self.assertFalse(service.has_submission(self.conn, 'a', 's'))
        self.assertEqual(len(list((Path(self.temp.name) / 'objects' / 'teaching-submissions').glob('*.json'))), 1)
        self.conn.execute('DROP TRIGGER fake_failure')
        self.submit()
        self.assertEqual(len(list((Path(self.temp.name) / 'objects' / 'teaching-submissions').glob('*.json'))), 1)

    def test_parallel_retry_creates_one_successful_attempt(self):
        results, errors = [], []
        gate = threading.Barrier(2)

        def worker():
            conn = self.connect()
            try:
                gate.wait(timeout=3)
                results.append(self.call('submit', {'assignment_id': 'a', 'request_id': 'same',
                                                   'package': self.package}, conn=conn))
            except Exception as exc:
                errors.append(exc)
            finally:
                conn.close()

        threads = [threading.Thread(target=worker) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=7)
        self.assertEqual(errors, [])
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]['submission']['attempt_id'], results[1]['submission']['attempt_id'])
        self.assertEqual(sum(r['replayed'] for r in results), 1)

    def test_stale_or_foreign_batch_rejects_all(self):
        one = self.submit()
        self.assignment('b')
        two = self.submit(assignment='b')
        self.call('suggest', {'attempt_id': one, 'state': 'routine', 'score': 70}, self.teacher)
        self.rejects(400, 'grade-batch', {'assignment_id': 'a', 'attempt_ids': [one, two]}, self.teacher)
        self.assertIsNone(self.book()[0]['students'][0]['final_score'])

    def test_teaching_one_class_does_not_grant_another(self):
        self.conn.execute('INSERT INTO courses(id,org_id,code,join_code,name,teacher_id,created_at,teaching) '
                          'VALUES (?,?,?,?,?,?,?,?)', ('other-class', 'org', 'CS2', 'DEF', 'Other', 't2', 1, 1))
        self.conn.execute('INSERT INTO course_teachers VALUES (?,?)', ('other-class', 't2'))
        self.assignment('b')
        self.conn.execute('UPDATE assignments SET course_id=? WHERE id=?', ('other-class', 'b'))
        self.rejects(403, 'submissions', {'assignment_id': 'b'}, self.teacher)
        self.rejects(403, 'gradebook', {'course_id': 'other-class'}, self.teacher)
        self.assertEqual(self.call('submissions', {'assignment_id': 'b'}, self.teacher2), {'submissions': []})

    def test_concurrent_grade_and_resubmit_cannot_grade_wrong_version(self):
        old = self.submit()
        results, errors = {}, {}
        gate = threading.Barrier(2)

        def worker(action, data, principal):
            conn = self.connect()
            try:
                gate.wait(timeout=3)
                results[action] = self.call(action, data, principal, conn)
            except core.Problem as exc:
                errors[action] = exc.status
            finally:
                conn.close()

        threads = [
            threading.Thread(target=worker, args=('grade', {'attempt_id': old, 'score': 80}, self.teacher)),
            threading.Thread(target=worker, args=('submit', {'assignment_id': 'a', 'request_id': 'new',
                'previous_id': old, 'package': self.package}, self.student)),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=7)
        self.assertEqual(len(results), 1)
        self.assertEqual(list(errors.values()), [409])
        current = self.book()[0]['students'][0]
        if 'submit' in results:
            self.assertNotEqual(current['attempt_id'], old)
            self.assertIsNone(current['final_score'])
        else:
            self.assertEqual(current['attempt_id'], old)
            self.assertEqual(current['final_score'], 80)


if __name__ == '__main__':
    unittest.main()
