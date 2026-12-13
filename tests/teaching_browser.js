'use strict';
// All business actions use visible controls. API reads verify persisted results.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');

async function run(config) {
  const base = new URL(config.base);
  assert(['127.0.0.1', 'localhost'].includes(base.hostname), 'temporary localhost only');
  const browser = await chromium.launch({executablePath: '/usr/bin/google-chrome',
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage']});
  const results = [], errors = [], contexts = [];
  let teacher, student, courseId, assignmentId, firstId;
  const b = (p, name) => p.getByRole('button', {name, exact: true});
  async function visible(locator) { await locator.waitFor({state: 'visible'}); }
  async function call(p, action, body = {}) {
    return p.evaluate(async ({action, body}) => window.teachingAPI.api(action, body), {action, body});
  }
  async function action(p, name, click) {
    const response = p.waitForResponse(r => new URL(r.url()).pathname === '/api/coursework/' + name);
    await click();
    const r = await response.catch(() => { throw Error(`${name}: 未收到真实接口响应`); });
    const data = await r.json();
    assert(r.ok(), `${name}: HTTP ${r.status()} ${data.error || ''}`);
    return data;
  }
  async function check(name, test, dependency = true) {
    if (!dependency) { results.push({name, status: 'SKIP', reason: '前置场景未通过'}); return false; }
    try { await test(); results.push({name, status: 'PASS'}); return true; }
    catch (e) {
      // Never print request headers, storage, full response bodies or credential values.
      let message = String(e.message).split('\nCall log:')[0];
      for (const a of Object.values(config.accounts)) message = message.split(a.token).join('[redacted]');
      results.push({name, status: 'FAIL', reason: message.slice(0, 1200)});
      return false;
    }
  }
  async function session(role, mobile = false) {
    const context = await browser.newContext({viewport: mobile ? {width:390,height:844} : {width:1280,height:900},
      isMobile: mobile, hasTouch: mobile});
    contexts.push(context);
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === base.origin ? route.continue() : route.abort();
    });
    await context.addInitScript(({token}) => {
      sessionStorage.setItem('hx_v1_student_token', token);
    }, {token: config.accounts[role].token});
    const p = await context.newPage();
    p.setDefaultTimeout(6000);
    p.on('pageerror', e => errors.push({role, message: e.message}));
    await p.goto(base.origin + '/coursework/index.html');
    await visible(p.getByRole('heading', {name:'我的教学班',exact:true}));
    return p;
  }
  async function enter(p) {
    await p.goto(base.origin + '/coursework/index.html');
    await b(p,'进入教学班').click();
    await visible(p.getByRole('heading',{name:'浏览器教学班',exact:true}));
  }
  async function detail(p, isTeacher) {
    await enter(p);
    await b(p,isTeacher ? '批改作业' : '进入实验').click();
    await visible(p.locator('.cr-title'));
  }
  async function editFile(p, text, create) {
    if (create) {
      p.once('dialog', d => d.accept('main.py'));
      await b(p,'新建文件').click();
    }
    await p.locator('.cr-file textarea').fill(text);
    await p.locator('.cr-file textarea').dispatchEvent('change');
  }
  try {
    const entered = await check('师生真实入口、教师建班、学生凭码加入', async () => {
      teacher = await session('teacher'); student = await session('student');
      await teacher.getByLabel('课程与班级名称',{exact:true}).fill('浏览器教学班');
      await teacher.getByLabel('学期',{exact:true}).fill('2026 秋');
      const created = await action(teacher,'course',() => b(teacher,'创建教学班').click());
      courseId = created.id;
      await student.getByLabel('班级码',{exact:true}).fill(created.join_code);
      await action(student,'join',() => b(student,'加入班级').click());
      await enter(teacher); await enter(student);
    });
    const published = await check('教师从页面发布作业，学生只读正式任务', async () => {
      await b(teacher,'布置作业').click();
      await teacher.getByLabel('作业名称',{exact:true}).fill('浏览器实验');
      await teacher.getByLabel('实验说明',{exact:true}).fill('手动编写程序并提交。');
      const deadline = new Date(Date.now()+86400000).toISOString().slice(0,16);
      await teacher.getByLabel('截止时间',{exact:true}).fill(deadline);
      await action(teacher,'publish',() => b(teacher,'发布作业').click());
      const state = await call(teacher,'bootstrap');
      assignmentId = state.assignments.find(a => a.title === '浏览器实验').id;
      await detail(student,false);
      assert.equal(await b(student,'布置作业').count(),0);
    },entered);
    const submitted = await check('学生新建编辑、预览不登记、明确提交、回执与文件一致', async () => {
      const writes = [];
      const listener = req => { if (req.method() !== 'GET' && new URL(req.url()).pathname.startsWith('/api/coursework/')) writes.push(new URL(req.url()).pathname); };
      student.on('request',listener);
      try {
        await editFile(student,'print(42)\n',true);
        await b(student,'刷新预览').click();
        await visible(student.locator('pre.cr-mono').filter({hasText:'print(42)'}).first());
        assert.deepEqual(writes,[], '草稿与预览不得发出教学写请求');
      } finally { student.off('request',listener); }
      assert.equal((await call(student,'submissions',{assignment_id:assignmentId})).submissions.length,0);
      const sent = student.waitForRequest(req => new URL(req.url()).pathname === '/api/coursework/submit');
      const r = await action(student,'submit',() => b(student,'提交作业').click());
      firstId = r.submission.attempt_id;
      const requestId = (await sent).postDataJSON().request_id;
      const receipt = await call(student,'receipt',{assignment_id:assignmentId,request_id:requestId});
      assert.equal(receipt.received,true);
      assert.equal(receipt.submission.attempt_id,firstId);
      await visible(student.getByText('提交成功，版本 #1',{exact:false}));
      const list = await call(teacher,'submissions',{assignment_id:assignmentId,include_package:true});
      assert.equal(list.submissions.length,1);
      assert.equal(Buffer.from(list.submissions[0].package.files[0].content_base64,'base64').toString(),'print(42)\n');
    },published);
    await check('提交成功即显示奖励入口（不应依赖定分）',async () => {
      await visible(b(student,'领取奖励'));
    },submitted);
    const graded = await check('教师定分80，学生立即在详情和成绩册可见',async () => {
      await detail(teacher,true);
      await b(teacher,'定分').click();
      await teacher.getByLabel('最终分',{exact:true}).fill('80');
      await action(teacher,'grade',() => b(teacher,'确认登记').click());
      await detail(student,false);
      await visible(student.getByText('最终分已登记：80',{exact:true}));
      await b(student,'成绩').click();
      await visible(student.getByText(/80 分/).first());
      const book = await call(student,'gradebook',{course_id:courseId});
      assert.equal(book.assignments[0].students[0].final_score,80);
    },submitted);
    await check('学生手动奖励只到账一次',async () => {
      await detail(student,false);
      const one = await action(student,'reward',() => b(student,'领取奖励').click());
      const two = await action(student,'reward',() => b(student,'领取奖励').click());
      assert.equal(one.duplicate,false); assert.equal(two.duplicate,true);
      assert.equal(one.balance,two.balance);
    },graded);
    const returned = await check('教师退回后未重交与重交失败仍保留80分',async () => {
      await visible(b(teacher,'退回该提交'));
      await action(teacher,'return',() => b(teacher,'退回该提交').click());
      await detail(student,false);
      assert.equal((await call(student,'gradebook',{course_id:courseId})).assignments[0].students[0].final_score,80);
      await b(student,'提交作业').click(); // empty local package is rejected, no server registration
      await visible(student.getByText('至少需要 1 个文件。',{exact:true}));
      assert.equal((await call(student,'gradebook',{course_id:courseId})).assignments[0].students[0].final_score,80);
    },graded);
    await check('重交成功转待批改，旧分随原版本留档',async () => {
      await editFile(student,'print(43)\n',true);
      const r = await action(student,'submit',() => b(student,'提交作业').click());
      assert.notEqual(r.submission.attempt_id,firstId);
      const history = (await call(student,'submissions',{assignment_id:assignmentId,history:true})).submissions;
      assert.equal(history.length,2);
      assert.equal(history.find(s => s.is_current).final_score,null);
      assert.equal(history.find(s => s.attempt_id === firstId).final_score,80);
      assert.equal((await call(student,'gradebook',{course_id:courseId})).assignments[0].students[0].final_score,null);
    },returned);
    await check('教学资料默认私有、共享后学生可下载检索、撤回即时生效',async () => {
      await enter(teacher); await b(teacher,'课件').click();
      async function upload(name, content) {
        await teacher.locator('input.cm-file-input').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(content)});
        await visible(teacher.getByRole('dialog'));
        await visible(teacher.getByRole('dialog').locator('.cm-preview-text').filter({hasText:content}));
        const r = await action(teacher,'material-upload',() => b(teacher,'上传').click());
        await teacher.getByRole('dialog').waitFor({state:'hidden'});
        return r.doc_id;
      }
      const privateId = await upload('教师参考.txt','privateanswer teacheronly');
      const sharedId = await upload('共享讲义.txt','malloc memory example');
      const sharedRow = teacher.locator('.cm-row').filter({hasText:'共享讲义'});
      await action(teacher,'material-share',() => sharedRow.getByRole('button',{name:'共享《共享讲义》',exact:true}).click());
      await enter(student); await b(student,'课件').click();
      await visible(student.locator('.cm-row').filter({hasText:'共享讲义'}));
      assert.equal(await student.locator('.cm-row').filter({hasText:'教师参考'}).count(),0);
      const response = await action(student,'material-download',() => student.getByRole('button',{name:'预览《共享讲义》',exact:true}).click());
      assert.equal(Buffer.from(response.content_base64,'base64').toString(),'malloc memory example');
      await student.getByRole('button',{name:'关闭',exact:true}).click();
      await student.getByLabel('检索课件内容').fill('malloc');
      const hits = await action(student,'search',() => b(student,'检索').click());
      assert(hits.hits.some(h => h.doc_id === sharedId));
      assert(!hits.hits.some(h => h.doc_id === privateId));
      await action(teacher,'material-withdraw',async () => {
        await sharedRow.getByRole('button',{name:'收回《共享讲义》',exact:true}).click();
        await teacher.getByRole('dialog').getByRole('button',{name:/确认|收回共享/}).click();
      });
      assert.equal((await call(student,'search',{course_id:courseId,query:'malloc'})).hits.length,0);
    },entered);
    await check('移动端390px真实入口、课堂、作业与编辑控件可用',async () => {
      const mobile = await session('student',true);
      await enter(mobile); await b(mobile,'进入实验').click();
      await visible(b(mobile,'新建文件'));
      await editFile(mobile,'print("mobile")',true);
      await b(mobile,'刷新预览').click();
      const width = await mobile.evaluate(() => ({page:document.documentElement.scrollWidth,viewport:innerWidth}));
      assert(width.page <= width.viewport+1,`移动页面横向溢出 ${width.page}/${width.viewport}`);
    },published);
    await check('浏览器无未捕获脚本异常',async () => assert.deepEqual(errors,[]));
  } finally {
    await Promise.all(contexts.map(c => c.close()));
    await browser.close();
  }
  console.log(JSON.stringify({results},null,2));
  return results.some(r => r.status !== 'PASS') ? 1 : 0;
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end',async () => {
  try { process.exitCode = await run(JSON.parse(input)); }
  catch (e) { console.error('teaching browser setup failed:', e.name); process.exitCode = 1; }
});
