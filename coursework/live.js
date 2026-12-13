/* Server-authoritative classroom. Local drafts and the static demo have separate entry points. */
(async function () {
  'use strict';
  if (!window.teachingAPI) return;
  const {portal, scope, api, id} = window.teachingAPI;
  const root = document.getElementById('app');
  root.className = 'cw';
  let state, course, assignment, page = '作业', revision = 0, timer;
  const notice = node('div','cw-notice');
  notice.setAttribute('role','status');
  const main = node('main','cw-page');
  function node(tag, cls, ...kids) {
    const el = document.createElement(tag);
    el.className = cls || '';
    for (const child of kids) if (child !== null && child !== undefined && child !== false) el.append(child);
    return el;
  }
  const row = (...kids) => node('div','cw-row',...kids);
  const line = (...kids) => node('div','cw-line cw-row',...kids);
  const box = (...kids) => node('section','cw-box',...kids);
  const info = text => node('p','cw-info',text);
  const chip = text => node('span','cw-chip',text);
  const title = text => node('h3','',text);
  function notify(text, error = false) {
    notice.textContent = text;
    notice.classList.toggle('error',error);
    clearTimeout(timer);
    timer = setTimeout(() => { notice.textContent = ''; },5000);
  }
  function link(label,path) {
    const a = node('a','cw-btn',label);
    a.href = path;
    return a;
  }
  function button(label, run, tone = '') {
    const b = node('button','cw-btn ' + tone,label);
    b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      try { await run(); }
      catch (e) { notify(e.message,true); }
      finally { b.disabled = false; }
    };
    return b;
  }
  function field(parent,label,initial = '',type = 'text') {
    const i = node(type === 'textarea' ? 'textarea' : 'input');
    if (type === 'textarea') i.rows = 5;
    else i.type = type;
    i.value = initial;
    parent.append(node('label','cw-field',label,i));
    return i;
  }
  function checks(parent,label,options,selected = []) {
    const list = node('div','cw-list');
    parent.append(info(label),list);
    for (const [value,text] of options) {
      const input = node('input');
      input.type = 'checkbox'; input.checked = selected.includes(value); input.value = value;
      list.append(node('label','cw-check',input,text));
    }
    return () => Array.from(list.querySelectorAll('input:checked'), e => e.value);
  }
  function login() {
    const panel = box(title('进入课内工作台'),info('请先使用学校账号登录，再返回这里。页面不会自动载入演示数据。'),
      row(link('学生与教师登录','../student-portal.html'),link('学校运营','../school-ops.html'),
          link('平台管理','../platform-admin.html')),info('已有会话'),scopes());
    panel.classList.add('cw-form');
    main.replaceChildren(panel);
    root.replaceChildren(notice,main);
  }
  function scopes() {
    return row(link('师生工作台','?scope=student'),link('学校工作台','?scope=ops'),
      link('额度核拨','?scope=admin'),link('原型演示','?demo=1'));
  }
  async function refresh() {
    const turn = ++revision;
    try {
      const result = await api('bootstrap');
      if (turn !== revision) return;
      if (!result.live || !result.user) throw Error('服务没有返回正式教学数据');
      state = result;
      course = state.courses.find(c => c.id === course?.id);
      assignment = state.assignments.find(a => a.id === assignment?.id && a.course_id === course?.id);
      const user = state.user;
      root.replaceChildren(notice,node('header','cw-row cw-head',node('div','cw-brand','课'),
        node('strong','','校园行 · 课内工作台'), user.display_name || '教学管理',
        button('刷新',refresh),button('退出',async () => { await portal.logout(); location.reload(); })),main);
      if (course) return await openPage(page);
      await home();
    } catch (e) {
      if (turn !== revision) return;
      login();
      if (e.status !== 401) notify(e.message,true);
    }
  }
  async function home() {
    const user = state.user;
    main.replaceChildren(row(node('h2','','我的教学班'),chip(state.courses.length + ' 个教学班')));
    const grid = node('div','cw-grid');
    for (const c of state.courses) {
      grid.append(box(row(chip(c.archived ? '已结课' : c.term),chip(user.role === 'platform_admin' ? '平台' : c.is_teacher ? '任课教师' : '学生')),
        node('h2','',c.name),info(c.joined_count != null ? c.joined_count + ' 名学生' : c.org_id),
        button(user.role === 'platform_admin' ? '管理额度' : '进入教学班',async () => {
          course = c;
          await openPage(user.role === 'platform_admin' ? '额度' : '作业');
        },'active')));
    }
    main.append(grid);
    const actions = node('div','cw-grid');
    if (user.role === 'org_member') {
      const join = box(title('加入教学班'));
      const code = field(join,'班级码');
      join.append(button('加入班级',async () => {
        await api('join',{join_code:code.value.trim()}); await refresh();
      },'active'));
      actions.append(join);
    }
    if (user.qualification === 'active' && ['org_member','org_operator','org_admin'].includes(user.role)) {
      const form = box(title('新建教学班'));
      const name = field(form,'课程与班级名称'), term = field(form,'学期');
      const picker = node('select');
      picker.add(new Option('不复用资料',''));
      state.courses.filter(c => c.is_teacher).forEach(c => picker.add(new Option(c.term + ' · ' + c.name,c.id)));
      form.append(node('label','cw-field','复用课件、知识库和作业模板',picker));
      const request = id();
      form.append(button('创建教学班',async () => {
        await api('course',{name:name.value,term:term.value,source_course_id:picker.value,request_id:request});
        await refresh();
      },'active'));
      actions.append(form);
    } else if (['org_member','org_operator','org_admin'].includes(user.role)) {
      actions.append(box(title('教师资格'),user.qualification === 'pending' ? info('等待学校审核') :
        button('申请教师资格',async () => {await api('teacher-apply',{}); await refresh();})));
    }
    main.append(actions);
    if (['org_operator','org_admin'].includes(user.role)) {
      const {members} = await api('directory');
      const panel = box(title('教师资格管理'));
      const selected = checks(panel,'选择本校成员，可批量开通或处理申请',members.filter(m => m.user_id !== user.user_id)
        .map(m => [m.user_id, person(m) + ' · ' + ({pending:'待审批',active:'已开通',denied:'已拒绝',disabled:'已停用'}[m.status] || '未申请')]));
      const list = field(panel,'批量导入教师名单 · 每行一个本校账号编号或学工号','','textarea');
      panel.append(button('匹配并勾选',() => {
        const keys = [...new Set(list.value.trim().split(/[\s,，]+/).filter(Boolean))];
        if (!keys.length) throw Error('请填写教师名单');
        const ids = keys.map(key => {
          const matches = members.filter(m => m.user_id !== user.user_id && (m.user_id === key || m.student_id === key));
          if (matches.length !== 1) throw Error('部分编号无法唯一匹配，请核对名单');
          return matches[0].user_id;
        });
        panel.querySelectorAll('input[type=checkbox]').forEach(i => {i.checked = ids.includes(i.value);});
        notify('匹配完成，请核对已勾选的教师后再开通');
      }));
      panel.append(row(...[['active','开通'],['denied','拒绝申请'],['disabled','停用']].map(([status,label]) =>
        button(label,async () => {
          if (!selected().length) throw Error('请先勾选成员');
          if (!confirm(label + ' ' + selected().length + ' 名成员的教师资格？')) return;
          await api('qualify',{user_ids:selected(),status}); await refresh();
        }))));
      main.append(panel);
    }
    main.append(scopes());
  }
  function person(m) { return [m.name || m.display_name || m.user_id, m.student_id].filter(Boolean).join(' · '); }
  async function openPage(name, task) {
    page = name;
    assignment = task || (name === '详情' ? assignment : null);
    if (!assignment && page === '详情') page = '作业';
    const teacher = !!course.is_teacher;
    const tabs = state.user.role === 'platform_admin' ? ['额度'] :
      ['作业','课件','成绩','答疑与学情','额度',...(teacher ? ['成员管理'] : []),'本机助手'];
    const content = node('div');
    main.replaceChildren(row(button('‹ 全部教学班',async () => {course = assignment = null; await refresh();}),
      node('h2','',course.name),chip(course.archived ? '已结课 · 只读' : course.term)),
      row(...tabs.map(tab => button(tab,() => openPage(tab), tab === page ? 'active' : ''))),content);
    const args = {root:content,api,course,teacher,refresh,assignment};
    if (page === '课件') return window.renderCourseMaterials(args);
    if (page === '详情') {
      content.append(box(title(assignment.title),info(assignment.description)));
      const tools = box(title(teacher ? '本机初评' : '本机实验'));
      if (!course.archived) {
        const args = '--course-id ' + course.id + ' --assignment-id ' + assignment.id;
        tools.append(info(teacher ? '初评只生成建议，确认后才计入成绩。可在本机运行下列命令，再刷新提交列表。' :
          '在本机运行第一条命令领取本次实验及其附件。打包后可在下方导入预览，再提交给老师。'),
          node('pre','cw-code', teacher ? 'python3 campus_review.py --assignment-id ' + assignment.id :
          'python3 campus_local.py fetch-task ' + args + '\npython3 campus_local.py assignment ' + args + ' --message "给我一个思路"\npython3 campus_local.py preview ' + args + ' > package.json'),
          button('本机助手设置',() => openPage('本机助手')));
        content.append(tools);
      }
      for (const [i,doc_id] of assignment.attachments.entries()) {
        const query = {course_id:course.id,assignment_id:assignment.id,doc_id};
        content.append(button('下载实验附件 ' + (i+1),async () => {
          const file = await api('material-download',query);
          const bytes = Uint8Array.from(atob(file.content_base64),c => c.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
          const anchor = link('',url); anchor.download = file.filename; anchor.click();
          setTimeout(() => URL.revokeObjectURL(url),5000);
        }));
      }
      const review = node('div');
      content.append(review);
      return window.renderCourseReview({...args,root:review});
    }
    if (page === '作业') return assignments(content,teacher);
    if (page === '成绩') return grades(content);
    if (page === '成员管理') return roster(content);
    if (page === '答疑与学情') return learning(content);
    if (page === '额度') return budget(content);
    content.append(box(title('本机教学助手'),info(teacher ? '使用本机客户端进行备课、出题和初评。发布作业与确认成绩仍由教师操作。' :
      '实验统一使用辅导模式。课程答疑会向任课教师展示你的姓名、提问、回复摘要、知识点和时间。未提交的实验草稿只保存在本机。'),
      link('下载本机客户端','./client.zip'),info('解压后在该目录打开终端。使用 Python 3.10 或更高版本，并按安装器提示配置 Node.js 与 DSH。通过受保护的环境提供校园行访问凭据和成员凭据，切勿粘贴到聊天或作业包。'),
      info('平台地址（CAMPUS_BASE_URL）　' + location.origin + PortalAPI.getBasePath()),
      node('pre','cw-code','python3 campus_install.py gui\npython3 campus_install.py doctor\npython3 campus_local.py ' +
        (teacher ? 'teacher' : 'qa') + ' --course-id ' + course.id + ' --message "' + (teacher ? '帮我准备本周的讨论题' : '如何理解递归？') + '"'),
      info('教学班编号　' + course.id),info('个人自由工作区请进入 AI Lab。')));
  }
  function assignments(content,teacher) {
    const tasks = state.assignments.filter(a => a.course_id === course.id);
    const header = line(title('课程作业'));
    if (teacher && !course.archived) header.append(button('布置作业',() => edit(content,{}),'active'));
    const list = box(header);
    if (!tasks.length) list.append(info('暂无作业'));
    for (const a of tasks) {
      const draft = a.state === 'draft';
      const label = draft ? '草稿' : a.due_at && a.due_at * 1000 <= Date.now() ? '已截止' : '已发布';
      const entry = line(node('div','',node('strong','',a.title),info(a.due_at ? new Date(a.due_at*1000).toLocaleString() + ' 截止' : '未设截止时间')),chip(label));
      if (draft && !course.archived) entry.append(button('编辑草稿',() => edit(content,a)));
      if (!draft) entry.append(button(teacher ? '批改作业' : '进入实验',() => openPage('详情',a),'active'));
      if (teacher && !course.archived) entry.append(button('删除',async () => {
        if (!confirm('确认删除《' + a.title + '》？学生任务和成绩汇总将同步移除，操作不可恢复。')) return;
        await api('delete',{assignment_id:a.id,confirm:true}); await refresh();
      },'danger'));
      list.append(entry);
    }
    content.append(list);
  }
  async function edit(content,a) {
    const cid = course.id;
    const [{students},{materials}] = await Promise.all(['roster','materials'].map(k => api(k,{course_id:cid})));
    const form = box(title('布置作业'));
    const name = field(form,'作业名称',a.title), desc = field(form,'实验说明',a.description,'textarea');
    const rubric = field(form,'评分细则（仅教师可见）',a.rubric?.text,'textarea');
    const deadline = field(form,'截止时间',a.due_at ? new Date((a.due_at - new Date().getTimezoneOffset()*60)*1000).toISOString().slice(0,16) : '','datetime-local');
    const attachments = checks(form,'实验附件 · 仅可选当前共享版本',materials.filter(m => m.shared && !m.withdrawn).map(m => [m.id,m.title]),a.attachments);
    const mode = node('select');
    mode.add(new Option('全班','all')); mode.add(new Option('指定学生','selected'));
    mode.value = a.targets ? 'selected' : 'all';
    form.append(node('label','cw-field','发放范围',mode));
    const subset = node('div');
    const targets = checks(subset,'选择学生',students.map(s => [s.owner_ref,person(s)]),a.targets);
    const recommend = button('根据学情选择建议名单',async () => {
      const data = await api('learning',{course_id:cid});
      const candidates = data.students.filter(s => s.qa_count > 0 && students.some(m => m.owner_ref === s.owner_ref));
      if (!candidates.length) throw Error('本班还没有实名答疑记录，请手动勾选');
      const ids = candidates.map(s => s.owner_ref);
      if (!confirm('本班有 ' + ids.length + ' 位学生在课程答疑中提过问题。勾选这些学生作为跟进练习的建议名单？发布前可以继续调整。')) return;
      subset.querySelectorAll('input').forEach(i => {i.checked = ids.includes(i.value);});
    });
    subset.append(recommend);
    mode.onchange = () => {subset.hidden = mode.value === 'all';};
    mode.onchange();
    const request = id();
    async function save(status) {
      if (mode.value === 'selected' && !targets().length) throw Error('请勾选学生');
      await api('publish',{request_id:request,course_id:cid,assignment_id:a.id,title:name.value,description:desc.value,
        state:status,due_at:deadline.value ? Math.floor(new Date(deadline.value).getTime()/1000) : null,
        rubric:{text:rubric.value},attachments:attachments(),targets:mode.value === 'selected' ? targets() : undefined});
      await openPage('作业'); await refresh();
    }
    form.append(subset,row(button('发布作业',() => save('published'),'active'),button('保存草稿',() => save('draft')),button('取消',() => openPage('作业'))));
    content.replaceChildren(form);
  }
  async function roster(content) {
    const {id:course_id,archived,join_open,join_code} = course;
    const {teachers,students} = await api('roster',{course_id});
    const change = async (action, data = {}) => { await api(action,{course_id,...data}); await refresh(); };
    const staff = box(title('任课教师'),info('同班任课教师拥有相同教学权限。'));
    const members = box(title('学生名单 · ' + students.length));
    for (const t of teachers) staff.append(line(person(t), !archived && t.user_id !== state.user.user_id &&
      button('移除任课',() => confirm('移除该任课教师？') && change('remove-teacher',{user_id:t.user_id}))));
    for (const s of students) members.append(line(person(s), !archived &&
      button('移除学生',() => confirm('确认移除 ' + person(s) + '？') && change('remove-student',{owner_ref:s.owner_ref}))));
    content.append(staff,members);
    if (archived) return;
    const {members:directory} = await api('directory');
    const choose = checks(staff,'从已认证教师中添加',directory.filter(m => m.status === 'active' &&
      !teachers.some(t => t.user_id === m.user_id)).map(m => [m.user_id,person(m)]));
    staff.append(button('确认添加',async () => {
      if (!choose().length) throw Error('请先勾选教师');
      await change('add-teacher',{user_ids:choose()});
    }));
    const codes = box(line(title('班级码'),chip(join_open ? join_code : '已关闭'),
      button(join_open ? '关闭入班' : '开放入班',() => change('join-code',{mode:join_open?'close':'open'})),
      button('重置并开放',() => confirm('旧班级码将立即失效，确认重置？') && change('join-code',{mode:'reset'}))));
    const ids = field(codes,'批量导入本校学生学号，使用换行或逗号分隔','','textarea');
    codes.append(button('导入名单',async () => {
      const student_ids = [...new Set(ids.value.trim().split(/[\s,，]+/).filter(Boolean))];
      if (!student_ids.length) throw Error('请填写学号');
      await change('enrol',{student_ids});
    }));
    content.prepend(codes);
    content.append(box(title('结课'),info('结课后本班只读，仍可在新班复用教学资料。'),
      button('归档教学班',() => confirm('确认结课并停止本班所有教学写入？') && change('archive'),'danger')));
  }
  async function grades(content) {
    const course_id = course.id;
    const teacher = course.is_teacher;
    const {assignments} = await api('gradebook',{course_id});
    const names = new Map(teacher ? (await api('roster',{course_id})).students.map(s => [s.owner_ref,person(s)]) : []);
    const csv = [['作业','学生','状态','最终成绩']];
    const panel = box(title('成绩册'),info('仅展示已确认成绩。退回后在新版本提交成功前，原成绩继续生效。'));
    if (!assignments.length) panel.append(info('暂无已发布的作业'));
    for (const a of assignments) {
      panel.append(line(title(a.title),teacher && chip(a.submitted_count + ' / ' + a.expected_count + ' 已提交')));
      for (const s of a.students) {
        const status = !s.attempt_id ? '未交' : s.final_score == null ? '待批改' : '已定分';
        const name = teacher ? names.get(s.owner_ref) || s.owner_ref : '本人';
        csv.push([a.title,name,status,s.final_score ?? '']);
        panel.append(line(name,chip(status),s.final_score == null ? '—' : s.final_score + ' 分'));
      }
    }
    if (teacher) panel.append(button('导出成绩 CSV',() => {
      const cell = v => '"' + String(v).replace(/^([\s]*[=+@-])/,"'$1").replace(/"/g,'""') + '"';
      const data = csv.map(r => r.map(cell).join(',')).join('\r\n');
      const url = URL.createObjectURL(new Blob(['\ufeff',data],{type:'text/csv;charset=utf-8'}));
      const a = link('',url);
      a.download = '成绩册.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url),5000);
    }));
    content.append(panel);
  }
  async function budget(content) {
    const {id:course_id,archived} = course;
    const result = await api('budget',{course_id});
    const platform = result.role === 'platform_admin';
    const panel = box(title('课内额度 · Token'));
    const summary = v => '已分配 ' + v.allocated + '　已用 ' + v.used + '　剩余 ' + v.remaining;
    const save = async (action,data) => { await api(action,{course_id,...data}); await refresh(); };
    if (!platform) panel.append(info('我的额度　' + summary(result.personal)),
      info('用完后暂停新对话，仍可编辑、打包和提交。不会自动扣除个人余额。'));
    content.append(panel);
    if (result.personal.by_kind && !platform) panel.append(info('实验 ' + result.personal.by_kind.assignment +
      '　答疑 ' + result.personal.by_kind.qa + '　教师助手 ' + result.personal.by_kind.teacher));
    if (!result.class) return;
    const c = result.class;
    panel.append(info('学生总池 ' + c.total + '　待分配 ' + c.unallocated + '　已用 ' + c.used));
    if (platform && !archived) {
      const total = field(panel,'班级目标总额',c.total,'number');
      panel.append(button('确认核拨',() => save('pool',{total:total.valueAsNumber})));
    }
    panel.append(title(platform ? '任课教师个人教学额度' : '学生分配'));
    const people = platform ? course.teachers : (await api('roster',{course_id})).students;
    for (const s of people) {
      const v = result.members.find(m => m.owner_ref === s.owner_ref) || {allocated:0,used:0,remaining:0};
      const entry = line(person(s),info(summary(v)));
      if (!archived) {
        const amount = field(entry,'目标额度',v.allocated,'number');
        entry.append(button('保存额度',() => save('allocate',{owner_ref:s.owner_ref,amount:amount.valueAsNumber,previous_amount:v.allocated})));
      }
      panel.append(entry);
    }
  }
  async function learning(content) {
    const course_id = course.id;
    const data = await api('learning',{course_id});
    const summary = box(title('学情概览'),info('仅供教学建议和复核，不计入成绩。'));
    for (const k of data.knowledge_points) summary.append(line(k.knowledge_point,chip(k.question_count + ' 次提问')));
    if (!data.knowledge_points.length) summary.append(info('暂无答疑数据'));
    content.append(summary);
    async function section(label,action,key,render) {
      const panel = box(title(label));
      let offset = 0;
      const more = button('加载更多',load);
      async function load() {
        const rows = (await api(action,{course_id,limit:30,offset}))[key];
        if (!offset && !rows.length) panel.append(info('暂无记录'));
        more.remove();
        for (const r of rows) panel.append(render(r));
        offset += rows.length;
        if (rows.length === 30) panel.append(more);
      }
      content.append(panel);
      await load();
    }
    await section('实验进度','progress-list','progress',r => line(r.display_name,r.title,'第 ' + r.version + ' 版',
      chip({started:'已领取',edited:'已编辑',packed:'已打包'}[r.stage]),new Date(r.updated_at*1000).toLocaleString()));
    await section('实名课程答疑','qa-logs','logs',r => node('div','cw-line',
      row(r.display_name,chip(r.knowledge_point),new Date(r.asked_at*1000).toLocaleString()),
      node('strong','',r.question),info(r.answer_summary)));
  }
  if (portal.getToken()) await refresh();
  else login();
})();
