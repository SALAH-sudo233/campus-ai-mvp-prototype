// 课件面板独立测试：内置极简 DOM 替身 + node:test。不依赖浏览器或后端。
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

/* ---------------- DOM shim ---------------- */
class TextNode {
  constructor(value) { this.nodeValue = String(value); this.parentNode = null; }
  get textContent() { return this.nodeValue; }
  set textContent(v) { this.nodeValue = String(v); }
}

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = "";
    this.hidden = false;
    this.value = "";
    this.disabled = false;
    this.checked = false;
    this.files = null;
    this._text = "";
    this.classList = {
      toggle: (name, on) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        const want = on === undefined ? !set.has(name) : !!on;
        if (want) set.add(name); else set.delete(name);
        this.className = [...set].join(" ");
        return want;
      },
      contains: (name) => this.className.split(/\s+/).includes(name),
      add: (name) => this.classList.toggle(name, true),
      remove: (name) => this.classList.toggle(name, false)
    };
  }
  get firstChild() { return this.childNodes[0] || null; }
  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    const i = this.childNodes.indexOf(node);
    if (i >= 0) this.childNodes.splice(i, 1);
    node.parentNode = null;
    return node;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === "hidden") this.hidden = true;
    if (name === "disabled") this.disabled = true;
  }
  removeAttribute(name) {
    delete this.attributes[name];
    if (name === "hidden") this.hidden = false;
  }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type, extra) {
    const ev = Object.assign({ type, preventDefault() {}, stopPropagation() {} }, extra || {});
    (this.listeners[type] || []).slice().forEach((fn) => fn.call(this, ev));
    return ev;
  }
  click() { this.dispatch("click"); }
  focus() {}
  select() {}
  get textContent() { return this._text + this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) {
    this.childNodes.forEach((c) => { c.parentNode = null; });
    this.childNodes = [];
    this._text = v === null || v === undefined ? "" : String(v);
  }
}

function walk(node, out) {
  out = out || [];
  out.push(node);
  (node.childNodes || []).forEach((c) => walk(c, out));
  return out;
}
function findAll(root, pred) { return walk(root).filter(pred); }
function byClass(root, cls) { return findAll(root, (n) => (" " + n.className + " ").includes(" " + cls + " ")); }
function byText(root, tag, text) {
  return findAll(root, (n) => n.tagName === tag.toUpperCase() && n.textContent.trim() === text);
}
function visibleText(root) {
  const parts = [];
  (function rec(n) {
    if (n.hidden === true) return;
    if (n._text) parts.push(n._text);
    n.childNodes.forEach(rec);
  })(root);
  return parts.join(" | ");
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const tick = () => new Promise((r) => setImmediate(r));
async function flush(n = 8) { for (let i = 0; i < n; i++) await tick(); }

function makeWindow() {
  const document = {
    body: new El("body"),
    createElement: (tag) => new El(tag),
    execCommand: () => true
  };
  const win = {
    document,
    atob: (b64) => Buffer.from(String(b64), "base64").toString("binary"),
    TextDecoder: globalThis.TextDecoder,
    Blob: globalThis.Blob,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: () => {} },
    setTimeout: (fn) => { fn(); return 0; },
    navigator: {},
    addEventListener() {}
  };
  win.window = win;
  win.FileReader = class {
    readAsDataURL(file) {
      this.result = "data:" + (file.type || "application/octet-stream") + ";base64," + file.__base64;
      Promise.resolve().then(() => this.onload && this.onload());
    }
  };
  return win;
}

const scriptSrc = fs.readFileSync(path.join(__dirname, "..", "coursework", "materials.js"), "utf8");
function boot() {
  const win = makeWindow();
  vm.createContext(win);
  vm.runInContext(scriptSrc, win, { filename: "materials.js" });
  return win;
}

/* ---------------- fake api ---------------- */
function fakeApi(overrides) {
  const calls = [];
  const api = async (action, body) => {
    calls.push({ action, body });
    if (overrides && overrides[action]) {
      const r = overrides[action](body, calls);
      if (r instanceof Error) throw r;
      return r;
    }
    if (action === "materials") return { materials: [] };
    if (action === "search") return { results: [] };
    throw new Error("unexpected action " + action);
  };
  api.calls = calls;
  return api;
}

const DOCS = [
  { doc_id: "d1", title: "第7章 队列与BFS.pptx", filename: "ch7.pptx", size_bytes: 2048, shared: true, updated_at: 1765400000 },
  { doc_id: "d2", title: "实验参考答案.pdf", filename: "answer.pdf", size_bytes: 1024, shared: false, updated_at: 0 },
  { doc_id: "d3", title: "课程大纲.txt", filename: "outline.txt", size_bytes: 64, shared: true }
];

async function mount(win, opts) {
  const root = win.document.createElement("div");
  const api = opts.api || fakeApi({ materials: () => ({ materials: DOCS }) });
  const result = win.renderCourseMaterials({
    root,
    api,
    course: opts.course || { id: "c1", archived: false },
    teacher: !!opts.teacher,
    refresh: opts.refresh
  });
  return { root, api, done: result };
}

/* ---------------- tests ---------------- */
test("学生只看到共享资料，且没有上传/共享入口", async () => {
  const win = boot();
  const { root, done } = await mount(win, { teacher: false });
  await done;
  const text = visibleText(root);
  assert.ok(text.includes("第7章 队列与BFS.pptx"));
  assert.ok(text.includes("课程大纲.txt"));
  assert.ok(!text.includes("实验参考答案.pdf"), "仅教师资料不得出现在学生视图");
  assert.equal(byClass(root, "cm-batch").length, 0);
  assert.equal(byText(root, "button", "上传原件").filter((b) => !b.hidden).length, 0);
  const rows = byClass(root, "cm-row");
  assert.equal(rows.length, 2);
});

test("教师看到全部资料、统计与批量操作", async () => {
  const win = boot();
  const { root, api, done } = await mount(win, { teacher: true });
  await done;
  assert.equal(byClass(root, "cm-row").length, 3);
  const text = visibleText(root);
  assert.ok(text.includes("仅教师 1 份"));
  assert.ok(text.includes("共享 2 份"));
  assert.equal(api.calls[0].action, "materials");
  assert.deepEqual(plain(api.calls[0].body), { course_id: "c1" });

  const boxes = byClass(root, "cm-checkbox").map((l) => l.childNodes[0]);
  boxes[0].checked = true;
  boxes[0].dispatch("change");
  boxes[1].checked = true;
  boxes[1].dispatch("change");
  const bar = byClass(root, "cm-batch")[0];
  assert.ok(bar);
  assert.ok(bar.textContent.includes("已选 2 份"));
});

test("批量共享调用 material-share 并携带全部 doc_ids", async () => {
  const win = boot();
  const api = fakeApi({
    materials: () => ({ materials: DOCS }),
    "material-share": () => ({ updated: 2 })
  });
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  const boxes = byClass(root, "cm-checkbox").map((l) => l.childNodes[0]);
  boxes[1].checked = true; boxes[1].dispatch("change");
  boxes[2].checked = true; boxes[2].dispatch("change");
  const shareBtn = byText(root, "button", "共享给学生")[0];
  shareBtn.click();
  await flush();
  const call = api.calls.find((c) => c.action === "material-share");
  assert.ok(call, "应调用 material-share");
  assert.deepEqual(plain(call.body.doc_ids).sort(), ["d2", "d3"]);
  assert.equal(call.body.shared, true);
  assert.equal(call.body.course_id, "c1");
});

test("收回共享需确认，确认后调 material-withdraw", async () => {
  const win = boot();
  const api = fakeApi({
    materials: () => ({ materials: DOCS }),
    "material-withdraw": () => ({ withdrawn: 1 })
  });
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  const unshare = byText(root, "button", "收回共享")[0];
  unshare.click();
  await flush();
  const overlay = byClass(win.document.body, "cm-overlay");
  assert.equal(overlay.length, 1, "应弹出确认框");
  assert.ok(byClass(win.document.body, "cm-dialog")[0].textContent.includes("第7章 队列与BFS.pptx"));
  const confirm = byText(byClass(win.document.body, "cm-dialog-actions")[0], "button", "收回共享")[0];
  confirm.click();
  await flush();
  const call = api.calls.find((c) => c.action === "material-withdraw");
  assert.ok(call);
  assert.equal(call.body.doc_id, "d1");
  assert.deepEqual(plain(call.body.doc_ids), ["d1"]);
  assert.equal(call.body.shared, undefined);
  assert.equal(byClass(win.document.body, "cm-overlay").length, 0);
});

test("上传原件：读取 Base64、提交标题与共享开关、成功后刷新", async () => {
  const win = boot();
  let refreshed = 0;
  const api = fakeApi({
    materials: () => ({ materials: DOCS }),
    "material-upload": () => ({ doc_id: "new1" })
  });
  const { root, done } = await mount(win, { teacher: true, api, refresh: () => { refreshed++; } });
  await done;
  const input = byClass(root, "cm-file-input")[0];
  const file = { name: "第8章 图.pdf", size: 1234, type: "application/pdf", __base64: Buffer.from("pdf-bytes").toString("base64") };
  input.files = [file];
  input.dispatch("change");
  await flush();
  const dialog = byClass(win.document.body, "cm-dialog")[0];
  assert.ok(dialog, "应打开上传对话框");
  const titleInput = byClass(win.document.body, "cm-input")[0];
  assert.equal(titleInput.value, "第8章 图", "标题默认取文件名去掉扩展名");
  const shareBox = byClass(win.document.body, "cm-check")[0].childNodes[0];
  assert.equal(shareBox.checked, false, "默认仅教师可见");
  shareBox.checked = true;
  const submit = byText(dialog, "button", "上传")[0];
  submit.click();
  await flush(12);
  const call = api.calls.find((c) => c.action === "material-upload");
  assert.ok(call, "应调用 material-upload");
  assert.equal(call.body.filename, "第8章 图.pdf");
  assert.equal(call.body.title, "第8章 图");
  assert.equal(call.body.shared, true);
  assert.equal(call.body.content_base64, file.__base64);
  assert.equal(call.body.previous_id, undefined);
  assert.equal(refreshed, 1);
  assert.equal(byClass(win.document.body, "cm-overlay").length, 0);
});

test("替换原件带 previous_id，提示旧版本留档", async () => {
  const win = boot();
  const api = fakeApi({
    materials: () => ({ materials: DOCS }),
    "material-upload": () => ({ doc_id: "new2" })
  });
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  byText(root, "button", "替换")[0].click();
  await flush();
  const input = byClass(root, "cm-file-input")[0];
  input.files = [{ name: "new.pptx", size: 10, type: "application/octet-stream", __base64: "QUJD" }];
  input.dispatch("change");
  await flush();
  const dialog = byClass(win.document.body, "cm-dialog")[0];
  assert.ok(dialog.textContent.includes("旧版本由平台留档"));
  byText(dialog, "button", "替换")[0].click();
  await flush(12);
  const call = api.calls.find((c) => c.action === "material-upload");
  assert.equal(call.body.previous_id, "d1");
});

test("归档班级：教师只读，无上传/替换/共享操作，仍可检索", async () => {
  const win = boot();
  const { root, api, done } = await mount(win, { teacher: true, course: { id: "c1", archived: true } });
  await done;
  assert.ok(byClass(root, "cm-notice")[0].textContent.includes("已归档"));
  assert.equal(byText(root, "button", "上传原件").filter((b) => !b.hidden).length, 0);
  assert.equal(byText(root, "button", "替换").length, 0);
  assert.equal(byText(root, "button", "共享给学生").length, 0);
  assert.ok(byText(root, "button", "预览").length >= 1);
  assert.equal(byClass(root, "cm-checkbox").length, 0);
  assert.equal(api.calls.length, 1, "归档只能读取");
});

test("检索展示引用、位置与相关度，并可下载命中资料", async () => {
  const win = boot();
  const api = fakeApi({
    materials: () => ({ materials: DOCS }),
    search: (body) => ({ results: [{ doc_id: "d1", title: "第7章 队列与BFS.pptx", snippet: "队列是先进先出", location: "第3页", score: 0.87, shared: true }] }),
    "material-download": () => ({ filename: "ch7.pptx", content_base64: Buffer.from("x").toString("base64") })
  });
  const { root, done } = await mount(win, { teacher: false, api });
  await done;
  const input = byClass(root, "cm-search-input")[0];
  input.value = "队列";
  input.dispatch("keydown", { key: "Enter" });
  await flush();
  const call = api.calls.find((c) => c.action === "search");
  assert.deepEqual(plain(call.body), { course_id: "c1", query: "队列" });
  const hits = byClass(root, "cm-hit");
  assert.equal(hits.length, 1);
  const t = hits[0].textContent;
  assert.ok(t.includes("队列是先进先出"));
  assert.ok(t.includes("第3页"));
  assert.ok(t.includes("相关度 0.87"));
  byText(hits[0], "button", "复制引用")[0].click();
  await flush();
  byText(hits[0], "button", "下载")[0].click();
  await flush();
  const dl = api.calls.find((c) => c.action === "material-download");
  assert.deepEqual(plain(dl.body), { course_id: "c1", doc_id: "d1" });
  // 返回列表
  byText(root, "button", "返回列表")[0].click();
  await flush();
  assert.equal(byClass(root, "cm-hit").length, 0);
});

test("列表加载失败显示错误并可重试", async () => {
  const win = boot();
  let fail = true;
  const api = fakeApi({
    materials: () => {
      if (fail) return new Error("网络中断");
      return { materials: [DOCS[0]] };
    }
  });
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  assert.ok(byClass(root, "cm-error")[0].textContent.includes("网络中断"));
  fail = false;
  byText(root, "button", "重试")[0].click();
  await flush();
  assert.equal(byClass(root, "cm-row").length, 1);
  assert.equal(byClass(root, "cm-error")[0].hidden, true);
});

test("筛选仅教师/共享；空班级显示空态", async () => {
  const win = boot();
  const { root, done } = await mount(win, { teacher: true });
  await done;
  byText(root, "button", "仅教师")[0].click();
  await flush();
  let rows = byClass(root, "cm-row");
  assert.equal(rows.length, 1);
  assert.ok(rows[0].textContent.includes("实验参考答案.pdf"));
  byText(root, "button", "共享")[0].click();
  await flush();
  assert.equal(byClass(root, "cm-row").length, 2);
  const win2 = boot();
  const m2 = await mount(win2, { teacher: true, api: fakeApi({ materials: () => ({ materials: [] }) }) });
  await m2.done;
  assert.ok(byClass(m2.root, "cm-empty")[0].textContent.includes("本班还没有课件"));
});

test("学生筛选只有全部/共享；共享资料可下载，未标注范围的命中可下载", async () => {
  const win = boot();
  const api = fakeApi({
    materials: () => ({ materials: DOCS }),
    search: () => ({ results: [
      { doc_id: "d1", title: "共享讲义", snippet: "s1", shared: true },
      { doc_id: "d2", title: "旧命中", snippet: "s2" }
    ] })
  });
  const { root, done } = await mount(win, { teacher: false, api });
  await done;
  const filterLabels = byClass(root, "cm-filter").map((b) => b.textContent);
  assert.deepEqual(filterLabels, ["全部", "共享"]);
  const input = byClass(root, "cm-search-input")[0];
  input.value = "讲义";
  input.dispatch("keydown", { key: "Enter" });
  await flush();
  assert.equal(byClass(root, "cm-hit").length, 2);
  assert.equal(byText(root, "button", "下载").length, 2, "未标记私有的命中可下载");
});

test("文件读取失败在上传框内展示错误，不调用接口", async () => {
  const win = boot();
  const api = fakeApi({ materials: () => ({ materials: DOCS }) });
  win.FileReader = class {
    readAsDataURL() { throw new Error("本地读取失败"); }
  };
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  const input = byClass(root, "cm-file-input")[0];
  input.files = [{ name: "a.pdf", size: 3, type: "application/pdf" }];
  input.dispatch("change");
  await flush();
  const dialog = byClass(win.document.body, "cm-dialog")[0];
  assert.ok(dialog);
  const submit = byText(dialog, "button", "上传")[0];
  submit.click();
  await flush();
  assert.ok(dialog.textContent.includes("文件仍在读取"));
  assert.equal(api.calls.some((c) => c.action === "material-upload"), false);
});

test("预览文本原件按 UTF-8 解码并展示", async () => {
  const win = boot();
  const content = Buffer.from("第一行\n第二行", "utf8").toString("base64");
  const api = fakeApi({
    materials: () => ({ materials: DOCS }),
    "material-download": () => ({ filename: "outline.txt", content_base64: content })
  });
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  byText(root, "button", "预览")[1].click();
  await flush(12);
  const pre = byClass(win.document.body, "cm-preview-text").find((n) => !n.hidden);
  assert.ok(pre, "文本应走 pre 预览");
  assert.ok(pre.textContent.includes("第一行"));
  assert.equal(byText(byClass(win.document.body, "cm-dialog")[0], "button", "下载原件").length, 1);
});

test("共享成功后刷新失败不污染面板错误区", async () => {
  const win = boot();
  const api = fakeApi({ materials: () => ({ materials: DOCS }), "material-share": () => ({ updated: 1 }) });
  const { root, done } = await mount(win, {
    teacher: true, api, refresh: () => Promise.reject(new Error("外层刷新失败"))
  });
  await done;
  const shareBtn = byText(root, "button", "共享给学生")[0];
  shareBtn.click();
  await flush(12);
  assert.equal(byClass(root, "cm-error")[0].hidden, true, "外层刷新失败不应显示为面板错误");
  assert.ok(visibleText(root).includes("已共享 1 份资料"));
});

test("后端真实响应结构：is_current/withdrawn/chunk_count/hits", async () => {
  const win = boot();
  const backendDocs = [
    { doc_id: "b1", id: "b1", title: "讲义A", filename: "a.pdf", version: 2, previous_id: "b0",
      shared: true, withdrawn: false, is_current: true, chunk_count: 12, created_at: 1765400000 },
    { doc_id: "b2", id: "b2", title: "旧版讲义A", filename: "a.pdf", version: 1, previous_id: null,
      shared: true, withdrawn: false, is_current: false, chunk_count: 10, created_at: 1765300000 },
    { doc_id: "b3", id: "b3", title: "已撤回参考", filename: "r.pdf", version: 1, previous_id: null,
      shared: false, withdrawn: true, is_current: true, chunk_count: 3, created_at: 1765200000 }
  ];
  const api = fakeApi({
    materials: () => ({ materials: backendDocs }),
    search: () => ({ hits: [
      { chunk_id: "k1", doc_id: "b1", chunk_index: 0, text: "命中正文", title: "讲义A",
        filename: "a.pdf", version: 2, shared: true, page_number: 3, section: null,
        score: 0.9123, cosine: 0.8, keyword: 0.4, location: "第 3 页" }
    ] })
  });
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  const rows = byClass(root, "cm-row");
  assert.equal(rows.length, 3);
  assert.ok(rows[0].textContent.includes("v2"));
  assert.ok(rows[0].textContent.includes("12 个片段"));
  assert.ok(rows[2].textContent.includes("已撤回"));
  const withdrawnRow = rows[2];
  const withdrawnButtons = byText(withdrawnRow, "button", "下载");
  assert.equal(withdrawnButtons[0].disabled, true, "撤回资料不可下载");
  assert.equal(byText(withdrawnRow, "button", "替换")[0].disabled, true);
  assert.equal(byText(withdrawnRow, "button", "共享给学生")[0].disabled, true);
  assert.equal(byText(rows[1], "button", "替换")[0].disabled, true, "历史版本不可替换");

  const input = byClass(root, "cm-search-input")[0];
  input.value = "命中";
  input.dispatch("keydown", { key: "Enter" });
  await flush();
  const hit = byClass(root, "cm-hit")[0];
  assert.ok(hit.textContent.includes("命中正文"));
  assert.ok(hit.textContent.includes("第 3 页"));
  assert.ok(hit.textContent.includes("相关度 0.91"));
});

test("学生不渲染撤回或未共享资料，即使后端误返回", async () => {
  const win = boot();
  const api = fakeApi({ materials: () => ({ materials: [
    { doc_id: "p1", title: "私密", filename: "p.pdf", shared: false, withdrawn: false, is_current: true },
    { doc_id: "p2", title: "撤回共享", filename: "q.pdf", shared: true, withdrawn: true, is_current: true },
    { doc_id: "p3", title: "正常共享", filename: "r.pdf", shared: true, withdrawn: false, is_current: true }
  ] }) });
  const { root, done } = await mount(win, { teacher: false, api });
  await done;
  const rows = byClass(root, "cm-row");
  assert.equal(rows.length, 1);
  assert.ok(rows[0].textContent.includes("正常共享"));
});

test("上传请求首次失败后可原样重试，request_id 保持一致", async () => {
  const win = boot();
  let attempts = 0;
  const api = fakeApi({
    materials: () => ({ materials: DOCS }),
    "material-upload": () => {
      attempts++;
      return attempts === 1 ? new Error("网关超时") : { doc_id: "new9" };
    }
  });
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  const input = byClass(root, "cm-file-input")[0];
  input.files = [{ name: "x.txt", size: 4, type: "text/plain", __base64: "aGVsbG8=" }];
  input.dispatch("change");
  await flush();
  const body = win.document.body;
  const dialog = byClass(body, "cm-dialog")[0];
  byText(dialog, "button", "上传")[0].click();
  await flush(12);
  assert.ok(dialog.textContent.includes("网关超时"));
  byText(dialog, "button", "上传")[0].click();
  await flush(12);
  const calls = api.calls.filter((c) => c.action === "material-upload");
  assert.equal(calls.length, 2);
  assert.ok(calls[0].body.request_id, "应携带 request_id");
  assert.equal(calls[0].body.request_id, calls[1].body.request_id, "重试复用同一 request_id 以保证幂等");
});

test("教师勾选含历史版本后查询带 include_history", async () => {
  const win = boot();
  const api = fakeApi({ materials: () => ({ materials: DOCS }) });
  const { root, done } = await mount(win, { teacher: true, api });
  await done;
  const box = byClass(root, "cm-history-toggle")[0].childNodes[0];
  box.checked = true;
  box.dispatch("change");
  await flush();
  const last = api.calls.filter((c) => c.action === "materials").pop();
  assert.deepEqual(plain(last.body), { course_id: "c1", include_history: true });
});

test("未知字段按文本渲染，不执行标签", async () => {
  const win = boot();
  const evil = { doc_id: "x1", title: "<img src=x onerror=alert(1)>", filename: "<b>f</b>.txt", size_bytes: 1, shared: true };
  const { root, done } = await mount(win, { teacher: true, api: fakeApi({ materials: () => ({ materials: [evil] }) }) });
  await done;
  assert.equal(findAll(root, (n) => n.tagName === "IMG").length, 0);
  assert.equal(findAll(root, (n) => n.tagName === "B").length, 0);
  assert.ok(visibleText(root).includes("<img src=x onerror=alert(1)>"));
  const source = scriptSrc;
  assert.ok(!/\.innerHTML\s*=/.test(source), "不得使用 innerHTML");
  assert.ok(!/insertAdjacentHTML/.test(source), "不得使用 insertAdjacentHTML");
  assert.ok(!/outerHTML/.test(source), "不得使用 outerHTML");
});
