"""Real DemoServer + real PATs + injected DSH, using temporary teaching data only."""
import base64
import contextlib
import io
import os
import json
from pathlib import Path
import sqlite3
import tempfile
import time
import unittest
from unittest import mock

import config
import dsh_kernel
from campus_local import LocalClient, LocalStore, PlatformClient, LocalError, main
from tests.support import DemoServer, register
from tests.test_campus_local import runner, FAKE_KEY


class TeachingClientHTTPTests(unittest.TestCase):
    def test_student_teacher_attachments_revocation_quota_and_receipts(self):
        with DemoServer(env_overrides={'CAMPUS_EMBED_OFFLINE': '1'}) as server, tempfile.TemporaryDirectory() as tmp:
            sessions = []
            for identity in ('2024001001', '2024001002', '2024001199'):
                status, account = register(server, identity)
                self.assertEqual(status, 201)
                sessions.append(account['token'])
            student_session, other_session, teacher_session = sessions
            status, me = server.get('/api/me', teacher_session)
            self.assertEqual(status, 200)
            with sqlite3.connect(server.db_path) as conn:
                conn.row_factory = sqlite3.Row
                teacher = conn.execute("SELECT s.user_id,s.org_id,s.owner_ref FROM students s JOIN org_memberships m ON m.user_id=s.user_id AND m.org_id=s.org_id WHERE m.student_id=?", ('2024001199',)).fetchone()
                conn.execute("INSERT INTO teacher_qualifications(org_id,user_id,status,actor_id,updated_at) VALUES(?,?,'active','test',?)", (teacher['org_id'], teacher['user_id'], int(time.time())))

            def action(name, data, token=teacher_session, expected=200):
                status, body = server.post('/api/coursework/' + name, data, token)
                self.assertEqual(status, expected, str(body.get('error', 'unexpected status')))
                return body

            course = action('course', {'name': 'Client class', 'term': '2026'})
            cid = course['id']
            action('join', {'join_code': course['join_code']}, student_session)
            action('join', {'join_code': course['join_code']}, other_session)
            long_text = ('lab instructions original' + ' a' * 14500 + ' MIDDLE_SCOPE_CHECK check_shift_49' +
                         ' b' * 14200 + ' LAST_REQUIREMENT').encode()
            doc = action('material-upload', {'course_id': cid, 'title': 'Lab v1', 'filename': 'spec v1.md',
                'shared': True, 'content_base64': base64.b64encode(long_text).decode()})
            did = doc.get('id') or doc.get('material', {}).get('id')
            self.assertTrue(did)
            assignment = action('publish', {'course_id': cid, 'title': 'Lab task', 'description': 'Practice',
                'state': 'published', 'due_at': int(time.time()) + 3600, 'attachments': [did], 'rubric': {}})
            aid = assignment['id']
            # Publishing a newer material must not replace the task's pinned original.
            action('material-upload', {'course_id': cid, 'title': 'Lab v2', 'filename': 'spec v2.md',
                'shared': True, 'previous_id': did, 'content_base64': base64.b64encode(b'Lab task new instructions').decode()})
            admin = server.admin_token()
            action('pool', {'course_id': cid, 'total': 10000}, admin)
            with sqlite3.connect(server.db_path) as conn:
                owner = conn.execute("SELECT s.owner_ref FROM students s JOIN org_memberships m ON m.user_id=s.user_id AND m.org_id=s.org_id WHERE m.student_id=?", ('2024001001',)).fetchone()[0]
            action('allocate', {'course_id': cid, 'owner_ref': owner, 'amount': 18})
            action('allocate', {'course_id': cid, 'owner_ref': teacher['owner_ref'], 'amount': 1000}, admin)
            pats = []
            for index, session in enumerate(sessions):
                status, issued = server.post('/api/me/tokens', {'requestId': 'client-test-' + str(index), 'label': 'test'}, session)
                self.assertEqual(status, 201)
                pats.append(issued['token'])
            student = LocalClient(PlatformClient(server.base, pats[0]), LocalStore(tmp), mock.Mock(side_effect=runner), lambda: FAKE_KEY)
            output = io.StringIO()
            with mock.patch.dict(os.environ, {'CAMPUS_PAT': pats[0]}), contextlib.redirect_stdout(output):
                code = main(['fetch-task', '--base-url', server.base, '--local-home', tmp,
                             '--course-id', cid, '--assignment-id', aid])
            self.assertEqual(code, 0)
            fetched = json.loads(output.getvalue())
            self.assertNotIn(pats[0], output.getvalue())
            student._bind()
            self.assertEqual(Path(fetched['attachments'][0]).read_bytes(), long_text)
            self.assertTrue(student.search(cid, 'Lab task')['hits'])
            original_post = student.platform.post
            def lost_usage_receipt(action, payload):
                result = original_post(action, payload)
                if action == 'usage':
                    raise LocalError('lost receipt', 503)
                return result
            with mock.patch.object(student.platform, 'post', side_effect=lost_usage_receipt):
                round_result = student.run_assignment(cid, aid, 'Explain the lab and MIDDLE_SCOPE_CHECK and 最后一步')
            self.assertEqual(round_result['pending_reports'], 1)
            self.assertEqual(student.retry_reports('assignment', cid, aid)['pending'], 0)
            prompt = student.runner.call_args.args[2]
            self.assertIn("lab instructions original", prompt)
            self.assertIn("LAST_REQUIREMENT",prompt)
            self.assertIn("check_shift_49",prompt)
            self.assertLess(len(prompt), 34000)
            self.assertNotIn("new instructions", prompt)
            # Exactly 18 tokens consumed. Local editing/packing/submitting still works.
            ws = Path(fetched['workspace'])
            (ws / 'main.py').write_text('print(42)')
            binary = b'\x00\xffbinary\x80'
            (ws / 'result.bin').write_bytes(binary)
            with self.assertRaises(LocalError): student.run_assignment(cid, aid, 'One more question')
            preview = student.build_preview(cid, aid)
            self.assertNotIn('attachments', json.dumps(preview['package']))
            self.assertEqual(action('submissions', {'course_id': cid, 'assignment_id': aid}, student_session)['submissions'], [])
            first = student.submit_assignment(cid, aid)
            replay = student.submit_assignment(cid, aid)
            self.assertTrue(first['received'])
            self.assertTrue(replay['replayed'])
            self.assertEqual(first['submission']['attempt_id'], replay['submission']['attempt_id'])
            other = LocalClient(PlatformClient(server.base, pats[1]), LocalStore(tmp), mock.Mock(side_effect=runner), lambda: FAKE_KEY)
            other.fetch_task(cid, aid)
            self.assertNotEqual(student.store.workspace('assignment', cid, aid), other.store.workspace('assignment', cid, aid))
            teach_runner = mock.Mock(side_effect=runner)
            teach = LocalClient(PlatformClient(server.base, pats[2]), LocalStore(tmp), teach_runner, lambda: FAKE_KEY)
            teach.run_teacher(cid, 'Prepare guidance')
            self.assertEqual(teach_runner.call_args.kwargs['purpose'], 'problem_gen')
            action('material-share', {'course_id': cid, 'doc_id': did, 'shared': False})
            with self.assertRaises(LocalError): student.fetch_attachment(cid, aid, did)
            action('allocate', {'course_id': cid, 'owner_ref':owner,'amount':36,'previous_amount':18})
            student.run_assignment(cid,aid,'Can I see the handout?')
            prompt = student.runner.call_args.args[2]
            self.assertNotIn("lab instructions original", prompt)
            self.assertNotIn("LAST_REQUIREMENT",prompt)
            self.assertNotIn("new instructions", prompt)
            action('archive', {'course_id': cid})
            with self.assertRaises(LocalError): student.submit_assignment(cid, aid)
            with sqlite3.connect(server.db_path) as conn:
                self.assertEqual(conn.execute('SELECT count(*) FROM teaching_usage_events WHERE course_id=? AND owner_ref=?', (cid, owner)).fetchone()[0], 2)


if __name__ == '__main__': unittest.main()
