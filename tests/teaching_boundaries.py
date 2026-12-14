"""Owner HTTP burst drill for every formal coursework action with isolated fixtures."""
from tests.test_teaching_api import TeachingHTTP, package
from tests.coursework_load import Http, Metrics
import base64
import json
import os
import time
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
N = 36
metrics = Metrics()

def call(label, role, action, code=200, **data):

    def execute(i):
        status, out = http.action(action, data, TeachingHTTP.tokens[role], label, code)
        assert status == code, (action, label, status, code)
        return out
    with ThreadPoolExecutor(max_workers=N) as p:
        return list(p.map(execute, range(N)))

def same(rows, key):
    assert len(set((r[key] for r in rows))) == 1
    return rows[0][key]

def test():
    teacher = 'teacher'
    student = 'student'
    user = acct['applicant']['user_id']
    call('apply-retry', 'applicant', 'teacher-apply')
    call('approve-retry', 'ops', 'qualify', user_ids=[user], status='active')
    call('disable-retry', 'ops', 'qualify', user_ids=[user], status='disabled')
    call('directory', 'ops', 'directory')
    call('disabled-teacher', 'applicant', 'course', 403, name='被停用', term='秋')
    made = call('new-class-replay', teacher, 'course', name='同号建班', term='秋', request_id='first')
    cid = same(made, 'id')
    course = {'course_id': cid}
    who = {'user_id': acct['partner']['user_id']}
    call('same-permission', teacher, 'add-teacher', **who, **course)
    call('revoke', teacher, 'remove-teacher', **who, **course)
    call('old-session', 'partner', 'roster', 403, **course)
    call('class-code-closed', teacher, 'join-code', mode='close', **course)
    call('class-code-open', teacher, 'join-code', mode='open', **course)
    call('enrol-list', teacher, 'enrol', owner_refs=[acct['other']['owner_ref']], **course)
    call('remove', teacher, 'remove-student', owner_ref=acct['other']['owner_ref'], **course)
    joins = call('code-join', student, 'join', join_code=made[0]['join_code'])
    assert sum((r['added'] for r in joins)) == 1
    assert len(call('active-roster', teacher, 'roster', **course)[0]['students']) == 1
    call('pool', 'admin', 'pool', total=3000, **course)
    call('student-cap', teacher, 'allocate', amount=300, owner_ref=acct['student']['owner_ref'], **course)
    call('active', student, 'budget', **course)
    call('preflight', student, 'preflight', kind='qa', **course)
    call('one-round', student, 'usage', kind='qa', input_tokens=200, output_tokens=100, request_id='turn', **course)
    call('exhausted', student, 'preflight', 409, kind='qa', **course)
    call('question', student, 'qa-log', question='递归', answer_summary='边界', knowledge_point='函数', request_id='turn', **course)
    assert len(call('one-answer', teacher, 'qa-logs', **course)[0]['logs']) == 1
    doc = same(call('pin-once', teacher, 'material-upload', filename='intro.md', title='示范', content_base64=base64.b64encode('函数嵌套与递归'.encode()).decode(), request_id='doc', **course), 'doc_id')
    assert not call('private', student, 'materials', **course)[0]['materials']
    call('shared', teacher, 'material-share', doc_ids=[doc], shared=True, **course)
    assert call('shared-read', student, 'search', query='递归', **course)[0]['hits']
    attrs = dict(course, title='测试', description='递归函数', attachments=[doc])
    aid = same(call('draft', teacher, 'publish', state='draft', request_id='draft', **attrs), 'id')
    task = {'assignment_id': aid}
    call('invisible', student, 'submissions', 404, **task)
    same(call('publish', teacher, 'publish', state='published', request_id='published', **task, **attrs), 'id')
    call('published', student, 'bootstrap')
    call('pin-read', student, 'material-download', doc_id=doc, text_only=True, **task, **course)
    call('withdraw', teacher, 'material-withdraw', doc_ids=[doc], **course)
    call('pin-revoked', student, 'material-download', 404, doc_id=doc, text_only=True, **task, **course)
    for stage in ('started', 'edited', 'packed'):
        call(stage, student, 'progress', stage=stage, version=1, request_id=stage, **task)
    call('older-stage', student, 'progress', stage='started', version=1, request_id='old', **task)
    assert call('not-rolled-back', teacher, 'progress-list', **course)[0]['progress'][0]['stage'] == 'packed'
    call('summary', teacher, 'learning', **course)
    call('no-reward', student, 'reward', 409, **task)
    first = dict(task, package=package(0, 1, 'a'), request_id='first')
    rows = call('submit-once', student, 'submit', **first)
    assert sum((not r['replayed'] for r in rows)) == 1
    first_id = rows[0]['submission']['attempt_id']
    a = {'attempt_id': first_id}
    call('lost-receipt', student, 'receipt', request_id='first', **task)
    assert sum((not r['duplicate'] for r in call('reward', student, 'reward', **task))) == 1
    for status, score in [('failed', None), ('review', 60), ('routine', 0)]:
        call(status, teacher, 'suggest', state=status, score=score, **a)
        assert call('private-' + status, student, 'submissions', **task)[0]['submissions'][0]['final_score'] is None
    call('outdated-suggestion', teacher, 'grade-batch', 409, attempt_ids=[first_id], expected_scores={first_id: 92}, **task)
    assert sum((len(r['confirmed']) for r in call('confirmed-once', teacher, 'grade-batch', **task))) == 1
    call('confirmed-zero', teacher, 'grade', score=0, **a)
    call('overwrite-rejected', teacher, 'grade', 409, score=88, **a)
    second = dict(task, request_id='second', previous_id=first_id, package=package(0, 2, 'b'))
    call('locked-after-grading', student, 'submit', 409, **second)
    call('returned', teacher, 'return', **a)
    assert call('keeps-grade', student, 'gradebook', **course)[0]['assignments'][0]['students'][0]['final_score'] == 0
    assert sum((not r['replayed'] for r in call('retake', student, 'submit', **second))) == 1
    with s.connect(role='main') as db:
        db.execute('UPDATE assignments SET due_at=? WHERE id=?', (int(time.time()) - 1, aid))
    call('deadline-idempotence', student, 'submit', **second)
    call('expired', student, 'submit', 409, **dict(second, request_id='late'))
    call('delete-no-confirmation', teacher, 'delete', 400, **task)
    TeachingHTTP().call(teacher, 'delete', confirm=True, **task)
    call('deleted', student, 'receipt', 404, request_id='first', **task)
    assert not call('excludes-deleted', teacher, 'gradebook', **course)[0]['assignments']
    TeachingHTTP().call(teacher, 'archive', **course)
    call('read-only', teacher, 'archive', 409, **course)
    call('no-code-change', teacher, 'join-code', 409, mode='open', **course)
    call('reusable', teacher, 'course', source_course_id=cid, name='新班', term='春', request_id='copy')

def main(argv=None):
    global N, metrics, s, http, acct
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workers', type=int, default=int(os.environ.get('CLASSROOM_LOAD', '36')))
    parser.add_argument('--json-output', type=Path)
    args = parser.parse_args(argv)
    if args.workers < 1:
        parser.error('--workers must be positive')
    N = args.workers
    metrics = Metrics()
    completed = False
    try:
        TeachingHTTP.setUpClass()
        s = TeachingHTTP.server
        http = Http(s, metrics)
        acct = TeachingHTTP.people
        test()
        completed = True
    finally:
        TeachingHTTP.doClassCleanups()
        report = dict(workers=N, requests=len(metrics.samples), summary=metrics.summary(), actions=len({r.action for r in metrics.samples}), unexpected=len(metrics.unexpected()), completed=completed)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        if args.json_output:
            args.json_output.write_text(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if completed and (not metrics.unexpected()) else 1
if __name__ == '__main__':
    raise SystemExit(main())
