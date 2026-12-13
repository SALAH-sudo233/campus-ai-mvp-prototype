"""Portable client regression tests: temporary files, injected DSH, no models."""
import base64
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import campus_install
from campus_local import LocalClient, LocalStore, LocalError, PlatformClient, resolve_token
import dsh_kernel

FAKE_PAT = 'cpat_' + 'test' * 10
FAKE_KEY = 'sk-' + 'fake' * 10


class Platform:
    base_url = 'https://school.example'
    token = FAKE_PAT

    def __init__(self):
        self.calls = []
        self.user = dict(user_id='u1', org_id='school', owner_ref='o1', role='org_member')
        self.fail_usage = False
        self.denied = False
        self.drop_submit = False
        self.used = set()

    def bootstrap(self):
        return {'user': self.user, 'courses': [{'id': 'c1', 'is_teacher': False}],
                'assignments': [{'id': 'a1', 'course_id': 'c1', 'attachments': ['d1']}]}

    def preflight(self, *args):
        if self.denied:
            raise LocalError('quota', 409)
        return {'ok': True, 'model': 'approved/model'}

    def post(self, action, data):
        self.calls.append((action, data))
        if action == 'search':
            return {'results': [{'text': 'authorized material'}]}
        if action == 'usage':
            self.used.add(data['request_id'])
            if self.fail_usage:
                raise LocalError('lost receipt', 503)
        if action == 'submit':
            if self.drop_submit:
                raise LocalError('lost receipt', 503)
            return {'received': True, 'submission': {'id': 's1'}}
        return {'ok': True}

    def download_attachment(self, cid, doc, aid=None):
        self.calls.append(('material-download', {'assignment_id': aid, 'doc_id': doc}))
        return b'attachment', 'spec with spaces.pdf'


def runner(workspace, home, prompt, key, **kwargs):
    (workspace / 'main.py').write_text("print('ok')\n")
    return {'events': [{'type': 'final', 'text': 'Try the edge case.'}],
            'session_id': 'session-1', 'exit_code': 0, 'timed_out': False,
            'usage': {'input': 11, 'output': 7}}


class ClientTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.platform = Platform()
        self.store = LocalStore(self.temp.name)
        self.runner = mock.Mock(side_effect=runner)
        self.client = LocalClient(self.platform, self.store, self.runner, lambda: FAKE_KEY)

    def run_round(self):
        return self.client.run_assignment('c1', 'a1', 'How do I debug this?')

    def workspace(self):
        return self.store.workspace('assignment', 'c1', 'a1')

    def test_model_context_usage_and_no_draft_upload(self):
        self.run_round()
        args, kwargs = self.runner.call_args
        self.assertEqual(kwargs['model'], 'approved/model')
        self.assertTrue(kwargs['local_mode'])
        self.assertIsNone(kwargs['session_id'])
        self.assertIn('authorized material', args[2])
        usage = next(v for a, v in self.platform.calls if a == 'usage')
        self.assertEqual((usage['input_tokens'], usage['output_tokens']), (11, 7))
        self.assertNotIn('main.py', json.dumps(self.platform.calls))
        self.assertNotIn('How do I debug this?', json.dumps(self.platform.calls))
        self.assertNotIn(FAKE_KEY, self.store.session_path('assignment', 'c1', 'a1').read_text())

    def test_qa_followup_includes_previous_answer_but_resets_after_scope_change(self):
        self.client.run_qa('c1','第一问','栈')
        self.client.run_qa('c1','解释第二步')
        prompt = self.runner.call_args.args[2]
        self.assertIn('Try the edge case.',prompt)
        self.assertIn('第一问',prompt)
        self.assertEqual(next(v for a,v in self.platform.calls if a=='qa-log')['knowledge_point'],'栈')
        original = self.platform.post
        self.platform.post = lambda a,d: {'materials':[{'id':'different'}]} if a=='materials' else original(a,d)
        self.client.run_qa('c1','换个问题')
        self.assertNotIn('第一问',self.runner.call_args.args[2])

    def test_failed_review_report_survives_restart_stops_next_student_and_retries_once(self):
        import campus_review
        task = dict(id='a1',course_id='c1',rubric={},state='published',description='实验')
        self.platform.bootstrap = lambda: {'user': self.platform.user, 'assignments':[task]}
        rows = [dict(attempt_id=i,is_current=True,final_score=None,
                package={'files':[], 'dialogue':[], 'events':[]}) for i in ('s1','s2')]
        post = self.platform.post
        self.platform.post = lambda a,d: {'submissions':rows} if a=='submissions' else post(a,d)
        self.platform.fail_usage = True
        def factory(platform,store):
            return LocalClient(platform,store,self.runner,lambda:FAKE_KEY)
        for _ in range(2):
            with self.assertRaises(LocalError):
                campus_review.review(self.platform,'a1',client_factory=factory,store=LocalStore(self.temp.name))
        self.assertEqual(self.runner.call_count,1)
        self.assertFalse(self.runner.call_args.args[0].exists())
        self.platform.fail_usage = False
        resumed = factory(self.platform,LocalStore(self.temp.name))
        self.assertEqual(resumed.retry_reports('teacher','c1')['pending'],0)
        self.assertEqual(len(self.platform.used),1)
        self.assertEqual(len([a for a,d in self.platform.calls if a=='usage']),3)

    def test_accounts_sites_roles_schools_and_classes_isolated(self):
        self.run_round()
        first = self.workspace()
        for key in ('user_id', 'org_id', 'role'):
            old = self.platform.user[key]
            self.platform.user[key] = old + '-other'
            self.run_round()
            self.assertNotEqual(first, self.workspace())
            self.platform.user[key] = old
        self.platform.base_url = 'https://another.example'
        self.run_round()
        self.assertNotEqual(first, self.workspace())
        self.assertNotEqual(self.workspace(), self.store.workspace('teacher', 'c1'))
        self.assertNotEqual(self.workspace(), self.store.workspace('assignment', 'c2', 'a1'))

    def test_usage_lost_receipt_reuses_id(self):
        self.platform.fail_usage = True
        result = self.run_round()
        self.assertEqual(result['pending_reports'], 1)
        self.platform.fail_usage = False
        self.assertEqual(self.client.retry_reports('assignment', 'c1', 'a1')['pending'], 0)
        calls = [v for a,v in self.platform.calls if a == 'usage']
        self.assertEqual(calls[0], calls[1])
        self.assertEqual(len(self.platform.used), 1)

    def test_preflight_denial_never_runs_dsh(self):
        self.platform.denied = True
        with self.assertRaises(LocalError): self.run_round()
        self.runner.assert_not_called()

    def test_file_presence_does_not_fake_edit(self):
        self.run_round()
        with self.assertRaisesRegex(LocalError, 'student_edit'): self.client.build_preview('c1', 'a1')
        state = self.store.load_session('assignment', 'c1', 'a1')
        self.assertEqual(state['events'], [])

    def test_manual_edit_binary_hidden_symlink_and_attachment(self):
        self.client.fetch_task('c1', 'a1')
        self.run_round()
        ws = self.workspace()
        (ws / 'main.py').write_text('print(42)')
        binary = b'\x00\xff\x80\x00'
        (ws / 'image.bin').write_bytes(binary)
        (ws / '.private').mkdir()
        (ws / '.private' / 'x').write_text('hidden')
        (ws / 'id_rsa').write_text('key')
        (ws / 'link').symlink_to(ws / 'main.py')
        preview = self.client.build_preview('c1', 'a1')
        files = {f['name']: base64.b64decode(f['content_base64']) for f in preview['package']['files']}
        self.assertEqual(set(files), {'main.py', 'image.bin'})
        self.assertEqual(files['image.bin'], binary)
        self.assertTrue(any(e['type'] == 'edit' for e in preview['package']['events']))
        self.assertNotIn('submit', [a for a,v in self.platform.calls])
        download = next(v for a,v in self.platform.calls if a == 'material-download')
        self.assertEqual(download['assignment_id'], 'a1')

    def test_followup_allows_preview_without_fake_edit(self):
        self.run_round(); self.run_round()
        preview = self.client.build_preview('c1', 'a1')
        self.assertEqual(preview['package']['events'], [])

    def test_file_count_size_and_secret_limits(self):
        self.run_round()
        ws = self.workspace()
        (ws / 'too-big.bin').write_bytes(b'x' * (1024 * 1024 + 1))
        with self.assertRaises(LocalError) as result: self.client.build_preview('c1', 'a1')
        self.assertEqual(result.exception.status, 413)
        (ws / 'too-big.bin').unlink()
        (ws / 'leak.txt').write_text(FAKE_KEY)
        with self.assertRaisesRegex(LocalError, 'sensitive'): self.client.build_preview('c1', 'a1')
        (ws / 'leak.txt').unlink()
        for i in range(20): (ws / str(i)).write_text('x')
        with self.assertRaises(LocalError) as result: self.client.build_preview('c1', 'a1')
        self.assertEqual(result.exception.status, 413)

    def test_submit_retry_preserves_request_and_previous(self):
        self.run_round(); self.run_round()
        self.platform.drop_submit = True
        with self.assertRaises(LocalError): self.client.submit_assignment('c1', 'a1', previous_id='old')
        self.platform.drop_submit = False
        self.client.submit_assignment('c1', 'a1')
        calls = [v for a,v in self.platform.calls if a == 'submit']
        self.assertEqual(calls[0], calls[1])

    def test_offline_edit_and_preview_across_cli_objects(self):
        self.client.fetch_task('c1', 'a1')
        (self.workspace() / 'main.py').write_text('print(2)')
        offline = LocalClient(self.platform, LocalStore(self.temp.name), self.runner, lambda: FAKE_KEY)
        with mock.patch.object(self.platform, 'bootstrap', side_effect=LocalError('offline', 503)):
            preview = offline.build_preview('c1', 'a1')
            self.assertEqual(preview['file_count'], 1)
            with self.assertRaises(LocalError): offline.run_assignment('c1', 'a1', 'hi')

    def test_real_command_records_output(self):
        self.client.fetch_task('c1', 'a1')
        (self.workspace() / 'main.py').write_text('print(42)')
        result = self.client.run_command('c1', 'a1', '/usr/bin/python3 main.py')
        self.assertEqual(result['exit_code'], 0)
        self.assertEqual(result['output'].strip(), '42')
        events = self.client.build_preview('c1', 'a1')['package']['events']
        self.assertEqual(events[-1]['type'], 'run')

    def test_concurrent_task_busy(self):
        self.client._bind()
        with self.store.lock('assignment', 'c1', 'a1'):
            with self.assertRaisesRegex(LocalError, 'task_busy'): self.run_round()

    def test_identifier_and_symlink_boundary(self):
        self.client._bind()
        with self.assertRaises(LocalError): self.store.workspace('qa', '../other')
        target = self.store.task_dir('qa', 'c1')
        target.parent.mkdir(parents=True)
        target.symlink_to(Path(self.temp.name))
        with self.assertRaises(LocalError): self.store.workspace('qa', 'c1')

    def test_teacher_and_qa_use_dsh(self):
        self.client.run_teacher('c1', 'Prepare a lesson')
        self.assertEqual(self.runner.call_args.kwargs['purpose'], 'problem_gen')
        self.client.run_qa('c1', 'What is recursion?')
        self.assertIn('qa-log', [a for a,v in self.platform.calls])


class KernelTests(unittest.TestCase):
    def test_pinned_install_path_and_clean_initialization(self):
        info = campus_install.check_dsh()
        self.assertIn(str(dsh_kernel.LOCAL_INSTALL_ROOT), info['install_command'])
        self.assertEqual(info['binary'], str(dsh_kernel.LOCAL_DSH_BIN))
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch('shutil.copytree', side_effect=AssertionError('must not copy host')):
                campus_install.init_local_home(tmp)
                campus_install.init_local_home(tmp)

    def test_install_is_private_and_version_pinned(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(campus_install.shutil, "which", return_value="npm"), \
                mock.patch.object(campus_install.subprocess, "run") as run, \
                mock.patch.object(dsh_kernel, "LOCAL_INSTALL_ROOT", Path(tmp)), \
                mock.patch.object(dsh_kernel, "LOCAL_DSH_BIN", Path(tmp)/"bin.js"), \
                mock.patch.object(dsh_kernel, "dsh_version", side_effect=["unknown"]+[dsh_kernel.PINNED_VERSION]*4):
            run.side_effect = lambda *a, **kw: (Path(tmp)/"bin.js").touch()
            campus_install.install(tmp)
            campus_install.install(tmp)
            run.assert_called_once()
            argv = run.call_args.args[0]
            self.assertIn(campus_install.NPM_PACKAGE, argv)
            self.assertIn(str(tmp), argv)
            self.assertNotIn("CAMPUS_PAT", run.call_args.kwargs["env"])

    def test_usage_real_dsh_event_fields(self):
        result = dsh_kernel._usage_from_events([
            {'type': 'status', 'phase': 'step_end', 'usage': {'inputTokens': 11, 'outputTokens': 7}},
            {'type': 'status', 'phase': 'step_end', 'usage': {'inputTokens': 3, 'outputTokens': 2}}])
        self.assertEqual((result['input'], result['output'], result['total']), (14, 9, 23))

    def test_partial_unknown_usage_is_not_a_partial_charge(self):
        result = dsh_kernel._usage_from_events([
            {'type': 'status', 'phase': 'step_end', 'usage': {'inputTokens': 11, 'outputTokens': 7}},
            {'type': 'status', 'phase': 'step_end'}])
        self.assertEqual(result['status'], 'unknown')
        self.assertIsNone(result['input'])

    def test_bad_token_and_no_bridge(self):
        for token in ('', 'Bearer example', 'cpat_space value'):
            with self.assertRaises(LocalError): resolve_token(token)
        import campus_local
        self.assertFalse(hasattr(campus_local, 'LoopbackBridge'))
        with self.assertRaises(LocalError): PlatformClient('https://user:pass@example.test', FAKE_PAT)

    def test_local_profile_no_secrets_or_read_tools(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(dsh_kernel, 'LOCAL_DSH_ROOT', dsh_kernel.DSH_ROOT):
            if not dsh_kernel.DSH_ROOT.is_dir(): self.skipTest('pinned artifact not installed')
            profile = dsh_kernel._prepare_local_profile(Path(tmp), 'approved/model')
            rows = json.loads((profile / 'profiles/headless/cordis.patch.yml').read_text())
            self.assertNotIn("tool-executor-native", [r['id'] for r in rows if r.get('disabled')])
            self.assertTrue(next(r for r in rows if r['id'] == 'tool-fs')['disabled'])
            self.assertTrue(next(r for r in rows if r['id'] == 'tool-bash')['disabled'])
            self.assertTrue(next(r for r in rows if r['id'] == 'credentials')['disabled'])
            self.assertIn('approved/model', json.dumps(rows))
            self.assertNotIn(FAKE_KEY, json.dumps(rows))


if __name__ == '__main__': unittest.main()
