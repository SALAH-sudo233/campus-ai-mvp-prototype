/**
 * 课内工作台 · 课件与知识库面板（原生 JS，无第三方依赖）
 *
 * 挂载：window.renderCourseMaterials({root, api, course, teacher, refresh})
 *   root    已挂载的容器 DOM
 *   api     function(action, body) -> Promise<dict>，失败抛 Error
 *   course  {id, archived}
 *   teacher 当前身份是否为本班任课教师
 *   refresh 可选，操作成功后通知外层重载
 *
 * 后端 action（POST /api/coursework/<action>，字段 snake_case）：
 *   materials          {course_id, include_history?} -> {materials:[{doc_id,id,title,filename,
 *                        size_bytes,shared,withdrawn,is_current,version,chunk_count,created_at}]}
 *   material-upload    {course_id,request_id,title,filename,content_base64,shared,previous_id?}
 *                        -> {doc_id, material, reused}
 *   material-share     {course_id,doc_ids:[...],shared:true} -> {materials:[...]}
 *   material-withdraw  {course_id,doc_id?,doc_ids:[...]} -> {materials:[...]}（整条 series 撤回）
 *   material-download  {course_id,doc_id} -> {filename,content_base64,material}
 *   search             {course_id,query} -> {hits:[{doc_id,title,text,page_number,section,
 *                        filename,version,shared,score,cosine,keyword,location}]}
 *
 * 兼容旧字段：results/materials、snippet、updated_at、doc_id/id 均可识别。
 * 只读兜底：course.archived 为真时教师端不出现上传/替换/共享操作，但检索与下载保留。
 * 学生端只渲染 shared 且未撤回的资料；教师 include_history 可查看旧版本（只读）。
 * 所有动态文本一律走 textContent，不拼接 HTML。
 */
(function (global) {
  "use strict";

  var EXT_KIND = {
    pdf: "PDF", pptx: "PPT", ppt: "PPT", docx: "Word", doc: "Word",
    txt: "文本", md: "文本", csv: "文本"
  };
  var TEXT_EXT = { txt: 1, md: 1, csv: 1, json: 1 };

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function button(text, cls, act, onClick) {
    var b = el("button", "cm-btn " + (cls || "ghost"), text);
    b.setAttribute("type", "button");
    if (act) b.dataset.cmAct = act;
    if (onClick) b.addEventListener("click", onClick);
    return b;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function hidden(node, flag) {
    node.hidden = !!flag;
    if (flag) node.setAttribute("hidden", "hidden");
    else node.removeAttribute("hidden");
  }

  function text(value) {
    return value === undefined || value === null ? "" : String(value);
  }

  function errorText(err) {
    if (err && typeof err.message === "string" && err.message) return err.message;
    return "操作失败，请稍后重试";
  }

  function extOf(name) {
    var s = text(name);
    var i = s.lastIndexOf(".");
    return i >= 0 ? s.slice(i + 1).toLowerCase() : "";
  }

  function kindOf(name) {
    return EXT_KIND[extOf(name)] || "原始文件";
  }

  function baseName(name) {
    var s = text(name);
    var i = s.lastIndexOf(".");
    return i > 0 ? s.slice(0, i) : s;
  }

  function formatSize(bytes) {
    var n = Number(bytes) || 0;
    if (n <= 0) return "—";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
    return (n / 1024 / 1024 / 1024).toFixed(2) + " GB";
  }

  function formatTime(seconds) {
    var n = Number(seconds) || 0;
    if (n <= 0) return "—";
    var d = new Date(n * 1000);
    if (isNaN(d.getTime())) return "—";
    function pad(v) { return v < 10 ? "0" + v : String(v); }
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function safeFilename(name, fallback) {
    var s = text(name) || text(fallback) || "material";
    s = s.replace(/[\\/:*?"<>|\r\n\t]/g, "_").replace(/^\.+/, "").trim();
    return s || "material";
  }

  function normalizeMaterial(raw) {
    raw = raw || {};
    var shared = raw.shared === true || raw.shared === 1 || raw.shared === "1" ||
      raw.visibility === "shared";
    var filename = text(raw.filename || raw.file_name || raw.name || "");
    var title = text(raw.title || raw.name || filename || "未命名资料");
    var size = Number(raw.size_bytes);
    if (!isFinite(size) || size <= 0) size = Number(raw.size) || 0;
    var kind = text(raw.kind || raw.file_type || "");
    if (!kind || kind.indexOf("/") >= 0) kind = kindOf(filename || title);
    return {
      id: text(raw.doc_id || raw.id || raw.material_id || ""),
      title: title,
      filename: filename,
      size: size,
      shared: shared,
      kind: kind,
      updatedAt: Number(raw.updated_at) || Number(raw.created_at) || 0,
      version: Number(raw.version || raw.revision) || 0,
      withdrawn: raw.withdrawn === true || raw.withdrawn === 1 || raw.withdrawn === "1",
      current: raw.is_current === undefined ? true : !!(raw.is_current === true || raw.is_current === 1 || raw.is_current === "1"),
      chunks: Number(raw.chunk_count) || 0
    };
  }

  function normalizeList(res) {
    var arr = Array.isArray(res) ? res : res && (res.materials || res.items || res.docs);
    if (!Array.isArray(arr)) return [];
    return arr.map(normalizeMaterial);
  }

  function normalizeHit(raw) {
    raw = raw || {};
    var title = text(raw.title || raw.doc_title || raw.filename || "未命名资料");
    var shared = raw.shared === true || raw.shared === 1 || raw.visibility === "shared";
    var markedPrivate = raw.shared === false || raw.shared === 0 || raw.visibility === "private";
    return {
      docId: text(raw.doc_id || raw.id || raw.material_id || ""),
      title: title,
      snippet: text(raw.snippet || raw.text || raw.content || ""),
      location: text(raw.location || raw.source_path || raw.page || raw.section || ""),
      score: raw.score === undefined || raw.score === null ? null : Number(raw.score),
      shared: shared,
      // 学生可下载条件：后端明确共享，或未标注可见范围（命中本身已过授权过滤）
      downloadable: shared || !markedPrivate
    };
  }

  function normalizeHits(res) {
    var arr = res && (res.results || res.hits || res.matches || res.chunks);
    if (!Array.isArray(arr)) return [];
    return arr.map(normalizeHit);
  }

  function base64ToBytes(b64) {
    var bin = global.atob(String(b64 || ""));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function base64ToText(b64) {
    try {
      var bytes = base64ToBytes(b64);
      if (typeof global.TextDecoder !== "undefined") return new global.TextDecoder("utf-8").decode(bytes);
      var bin = "";
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return bin;
    } catch (e) {
      return "";
    }
  }

  function readBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new global.FileReader();
      reader.onload = function () {
        var result = text(reader.result);
        var comma = result.indexOf(",");
        resolve({ dataUrl: result, base64: comma >= 0 ? result.slice(comma + 1) : result });
      };
      reader.onerror = function () { reject(new Error("读取本地文件失败")); };
      reader.readAsDataURL(file);
    });
  }

  function saveBlob(bytes, filename) {
    if (typeof global.Blob === "undefined" || !global.URL || typeof global.URL.createObjectURL !== "function") {
      throw new Error("当前浏览器不支持文件下载");
    }
    var url = global.URL.createObjectURL(new global.Blob([bytes], { type: "application/octet-stream" }));
    var a = document.createElement("a");
    a.href = url;
    a.download = safeFilename(filename, "material");
    a.setAttribute("download", a.download);
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { global.URL.revokeObjectURL(url); } catch (e) { /* 已释放 */ }
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 0);
  }

  function newRequestId() {
    try {
      if (global.crypto && typeof global.crypto.randomUUID === "function") return global.crypto.randomUUID();
    } catch (e) { /* 降级 */ }
    var rand = "";
    for (var i = 0; i < 4; i++) rand += Math.random().toString(16).slice(2, 10);
    return "cm-" + Date.now().toString(16) + "-" + rand;
  }

  function isArchived(course) {
    var v = course && course.archived;
    return v === true || v === 1 || v === "1" || v === "true";
  }

  async function renderCourseMaterials(params) {
    params = params || {};
    var root = params.root;
    var api = params.api;
    var course = params.course || {};
    var teacher = !!params.teacher;
    var refresh = typeof params.refresh === "function" ? params.refresh : null;

    if (!root || typeof root.appendChild !== "function") throw new Error("缺少挂载容器 root");
    if (typeof api !== "function") throw new Error("缺少接口函数 api");
    if (!course.id) throw new Error("缺少教学班编号");

    var readOnly = isArchived(course);
    var courseId = text(course.id);
    var state = {
      materials: [],
      hits: null,
      query: "",
      filter: "all",
      selected: {},
      loading: true,
      includeHistory: false,
      searching: false,
      busy: false,
      loadFailed: false,
      error: "",
      pendingFile: null
    };
    var refs = {};

    clear(root);

    var panel = el("section", "cm-panel");
    panel.setAttribute("aria-label", "课件与知识库");
    root.appendChild(panel);

    var head = el("div", "cm-head");
    var headText = el("div", "cm-head-text");
    headText.appendChild(el("h3", "cm-title", "课件与知识库"));
    headText.appendChild(el("p", "cm-sub", teacher
      ? "上传课件原件，设置仅教师可见或共享给学生；学生端只能检索共享资料。"
      : "本班教师共享的课件与讲义，可检索、引用和下载。"));
    head.appendChild(headText);

    panel.tabIndex = 0;

    var headActions = el("div", "cm-head-actions");
    var refreshBtn = button("刷新", "ghost compact", "refresh", function () {
      exitSearch();
      load({ force: true });
    });
    var uploadBtn = button("上传原件", "primary compact", "upload", function () { pickFile(null); });
    headActions.appendChild(refreshBtn);
    headActions.appendChild(uploadBtn);
    head.appendChild(headActions);
    panel.appendChild(head);

    var notice = el("div", "cm-notice");
    notice.setAttribute("role", "status");
    notice.textContent = readOnly
      ? "教学班已归档，课件只读；仍可检索和下载，归档后不再接受上传或共享变更。"
      : "";
    hidden(notice, !readOnly);
    panel.appendChild(notice);

    var stats = el("div", "cm-stats");
    panel.appendChild(stats);

    var toolbar = el("div", "cm-toolbar");
    var searchWrap = el("div", "cm-search");
    var searchInput = el("input", "cm-search-input");
    searchInput.setAttribute("type", "search");
    searchInput.setAttribute("placeholder", teacher ? "检索本班课件（含仅教师资料）" : "检索本班共享课件");
    searchInput.setAttribute("aria-label", "检索课件内容");
    var searchBtn = button("检索", "primary compact", "search", function () { runSearch(); });
    var backBtn = button("返回列表", "ghost compact", "back", function () {
      exitSearch();
      syncHead();
      renderBody();
    });
    hidden(backBtn, true);
    searchWrap.appendChild(searchInput);
    searchWrap.appendChild(searchBtn);
    searchWrap.appendChild(backBtn);
    toolbar.appendChild(searchWrap);

    if (teacher) {
      var historyLabel = el("label", "cm-check cm-history-toggle");
      var historyBox = el("input");
      historyBox.setAttribute("type", "checkbox");
      historyBox.checked = !!state.includeHistory;
      historyBox.addEventListener("change", function () {
        state.includeHistory = !!historyBox.checked;
        load({ force: true });
      });
      historyLabel.appendChild(historyBox);
      historyLabel.appendChild(el("span", null, "含历史版本"));
      toolbar.appendChild(historyLabel);
    }

    var filters = el("div", "cm-filters");
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-label", "资料筛选");
    var filterPairs = teacher
      ? [["all", "全部"], ["shared", "共享"], ["private", "仅教师"]]
      : [["all", "全部"], ["shared", "共享"]];
    filterPairs.forEach(function (pair) {
      var f = button(pair[1], "ghost compact cm-filter", "filter-" + pair[0], function () {
        state.filter = pair[0];
        syncFilters();
        renderBody();
      });
      f.dataset.cmFilter = pair[0];
      filters.appendChild(f);
    });
    toolbar.appendChild(filters);
    panel.appendChild(toolbar);

    var errorBox = el("div", "cm-error");
    errorBox.setAttribute("role", "alert");
    errorBox.hidden = true;
    panel.appendChild(errorBox);

    var statusLine = el("div", "cm-status");
    statusLine.setAttribute("role", "status");
    statusLine.hidden = true;
    panel.appendChild(statusLine);

    var body = el("div", "cm-body");
    body.setAttribute("aria-live", "polite");
    panel.appendChild(body);
    refs.body = body;

    var fileInput = el("input", "cm-file-input");
    fileInput.setAttribute("type", "file");
    fileInput.setAttribute("accept", ".pdf,.pptx,.docx,.txt,.md,.csv");
    fileInput.hidden = true;
    fileInput.addEventListener("change", function () {
      var files = fileInput.files;
      var file = files && files.length ? files[0] : null;
      var previous = state.pendingFile;
      state.pendingFile = null;
      fileInput.value = "";
      if (file) openUpload(file, previous);
    });
    headActions.appendChild(fileInput);

    function exitSearch() {
      state.hits = null;
      state.query = "";
      searchInput.value = "";
      setError("");
    }

    function setStatus(message) {
      statusLine.textContent = message || "";
      hidden(statusLine, !message);
    }

    function setError(message) {
      state.error = message || "";
      errorBox.textContent = state.error;
      hidden(errorBox, !state.error);
      if (state.error) setStatus("");
    }

    function syncFilters() {
      var nodes = filters.childNodes;
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        if (!node.dataset || !node.dataset.cmFilter) continue;
        var active = node.dataset.cmFilter === state.filter;
        node.classList.toggle("active", active);
        node.setAttribute("aria-pressed", active ? "true" : "false");
      }
    }

    function syncHead() {
      var writable = teacher && !readOnly;
      hidden(uploadBtn, !writable);
      uploadBtn.disabled = state.busy;
      refreshBtn.hidden = false;
      if (state.hits) hidden(backBtn, false); else hidden(backBtn, true);
      refreshBtn.disabled = state.busy || state.loading;
      searchBtn.disabled = state.busy || state.searching;
      backBtn.disabled = state.busy || state.searching;
      hidden(backBtn, !state.hits);
      panel.classList.toggle("cm-readonly", readOnly);
      panel.classList.toggle("cm-busy", state.busy);
    }

    function renderStats() {
      clear(stats);
      if (!state.materials.length) { hidden(stats, true); return; }
      hidden(stats, false);
      var shared = state.materials.filter(function (m) { return m.shared && !m.withdrawn; }).length;
      var total = state.materials.length;
      if (!teacher) {
        var viewable = state.materials.filter(function (m) { return m.shared && !m.withdrawn; }).length;
        stats.appendChild(el("span", "cm-stat cm-stat-shared", "可查看 " + viewable + " 份共享资料"));
        return;
      }
      stats.appendChild(el("span", "cm-stat", "共 " + total + " 份"));
      stats.appendChild(el("span", "cm-stat cm-stat-shared", "共享 " + shared + " 份"));
      stats.appendChild(el("span", "cm-stat cm-stat-private", "仅教师 " + (total - shared) + " 份"));
    }

    function setBusy(flag) {
      state.busy = !!flag;
      syncHead();
      renderBody();
    }

    async function load(opts) {
      opts = opts || {};
      if (state.busy && !opts.silent) return;
      state.loading = true;
      state.loadFailed = false;
      if (!opts.force) setError("");
      syncHead();
      renderBody();
      try {
        var body = { course_id: courseId };
        if (teacher && state.includeHistory) body.include_history = true;
        var res = await api("materials", body);
        var list = normalizeList(res);
        var present = {};
        list.forEach(function (m) { if (m.id) present[m.id] = true; });
        Object.keys(state.selected).forEach(function (id) { if (!present[id]) delete state.selected[id]; });
        state.materials = list;
        state.loading = false;
        state.loadFailed = false;
        setError("");
      } catch (err) {
        state.loading = false;
        state.loadFailed = true;
        setError(errorText(err));
      }
      syncHead();
      renderStats();
      renderBody();
    }

    function selectedIds() {
      return Object.keys(state.selected).filter(function (id) { return state.selected[id]; });
    }

    function visibleMaterials() {
      return state.materials.filter(function (m) {
        if (!teacher && (!m.shared || m.withdrawn)) return false;
        if (state.filter === "shared") return m.shared;
        if (state.filter === "private") return teacher && !m.shared;
        return true;
      });
    }

    function loadingBlock(message) {
      var box = el("div", "cm-loading");
      box.appendChild(el("span", "cm-spinner"));
      box.appendChild(el("span", null, message));
      return box;
    }

    function emptyBlock(message, hint) {
      var box = el("div", "cm-empty");
      box.appendChild(el("strong", null, message));
      if (hint) box.appendChild(el("p", "muted", hint));
      return box;
    }

    function badge(shared) {
      return el("span", "cm-badge " + (shared ? "is-shared" : "is-private"),
        shared ? "学生可检索" : "仅教师可见");
    }

    async function download(m, triggerBtn) {
      if (!m.id) { setError("该资料缺少有效编号，无法下载"); return; }
      if (m.withdrawn) { setError("该资料已撤回，不能下载"); return; }
      if (triggerBtn) triggerBtn.disabled = true;
      setStatus("");
      setError("");
      setBusy(true);
      try {
        var res = await api("material-download", { course_id: courseId, doc_id: m.id });
        var b64 = res && res.content_base64;
        if (!b64) throw new Error("下载失败：服务端未返回文件内容");
        saveBlob(base64ToBytes(b64), (res && res.filename) || m.filename || m.title);
        setStatus("已开始下载 " + ((res && res.filename) || m.filename || m.title));
      } catch (err) {
        setError("下载失败：" + errorText(err));
      }
      setBusy(false);
    }

    function openDialog(titleText) {
      var released = false;
      var handle = null;
      function release() {
        if (released || !handle) return;
        released = true;
        if (handle.objectUrl) {
          try { global.URL.revokeObjectURL(handle.objectUrl); } catch (e) { /* 已释放 */ }
          handle.objectUrl = "";
        }
      }
      var overlay = el("div", "cm-overlay");
      var dialog = el("div", "cm-dialog");
      dialog.tabIndex = -1;
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-label", titleText);
      var headRow = el("div", "cm-dialog-head");
      headRow.appendChild(el("h3", null, titleText));
      var closeBtn = button("×", "cm-close", "close", null);
      closeBtn.setAttribute("aria-label", "关闭");
      headRow.appendChild(closeBtn);
      dialog.appendChild(headRow);
      var dialogBody = el("div", "cm-dialog-body");
      dialog.appendChild(dialogBody);
      overlay.appendChild(dialog);
      var host = document.body || root;
      host.appendChild(overlay);
      function close() {
        release();
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      }
      closeBtn.addEventListener("click", close);
      overlay.addEventListener("click", function (ev) {
        if (ev.target === overlay) close();
      });
      overlay.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape") close();
      });
      dialog.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape") close();
      });
      try { dialog.focus(); } catch (e) { /* 无焦点能力 */ }
      handle = { overlay: overlay, dialog: dialog, body: dialogBody, close: close, objectUrl: "" };
      return handle;
    }

    function confirmDialog(opts) {
      var d = openDialog(opts.title || "请确认");
      var p = el("p", "cm-dialog-text", opts.message || "");
      d.body.appendChild(p);
      var err = el("div", "cm-error");
      err.hidden = true;
      d.body.appendChild(err);
      var actions = el("div", "cm-dialog-actions");
      var cancel = button("取消", "ghost compact", "cancel", function () { d.close(); });
      var ok = button(opts.confirmText || "确认", (opts.danger ? "danger" : "primary") + " compact", "confirm", async function () {
        ok.disabled = true;
        cancel.disabled = true;
        try {
          await opts.onConfirm(d);
          d.close();
        } catch (e) {
          err.textContent = errorText(e);
          err.hidden = false;
          ok.disabled = false;
          cancel.disabled = false;
        }
      });
      actions.appendChild(cancel);
      actions.appendChild(ok);
      d.body.appendChild(actions);
    }

    function notifyRefreshed() {
      if (!refresh) return;
      try {
        var out = refresh();
        if (out && typeof out.then === "function") out.then(null, function () { /* 外层刷新失败不影响本面板 */ });
      } catch (e) { /* 外层刷新失败不影响本面板 */ }
    }

    function pickFile(previous) {
      if (!teacher || readOnly || state.busy) return;
      state.pendingFile = previous || null;
      setError("");
      fileInput.click();
    }

    function openUpload(file, previous) {
      if (!teacher || readOnly) { setError("教学班已归档，不能上传课件"); return; }
      var d = openDialog(previous ? "替换课件原件" : "上传课件原件");
      d.requestId = newRequestId();
      var filename = text(file.name) || "未命名文件";
      var suggested = previous ? previous.title : baseName(filename);
      var previewBox = el("div", "cm-upload-preview");
      var info = el("div", "cm-upload-info");
      info.appendChild(el("div", "cm-upload-name", filename));
      info.appendChild(el("div", "muted", kindOf(filename) + " · " + formatSize(file.size)));
      previewBox.appendChild(info);
      var previewText = el("pre", "cm-preview-text");
      previewText.hidden = true;
      previewBox.appendChild(previewText);
      var previewImg = el("img", "cm-preview-image");
      previewImg.hidden = true;
      previewImg.setAttribute("alt", "待上传图片预览");
      previewBox.appendChild(previewImg);
      d.body.appendChild(previewBox);

      var titleField = el("label", "cm-field");
      titleField.appendChild(el("span", "cm-field-label", "资料标题"));
      var titleInput = el("input", "cm-input");
      titleInput.setAttribute("type", "text");
      titleInput.setAttribute("maxlength", "200");
      titleInput.value = suggested;
      titleField.appendChild(titleInput);
      d.body.appendChild(titleField);

      var shareField = el("label", "cm-check");
      var shareBox = el("input");
      shareBox.setAttribute("type", "checkbox");
      shareBox.checked = !!(previous && previous.shared);
      shareField.appendChild(shareBox);
      shareField.appendChild(el("span", null, "允许学生检索这份资料（取消则仅本班教师可见）"));
      d.body.appendChild(shareField);

      if (previous) {
        d.body.appendChild(el("p", "cm-dialog-text",
          "将用新文件替换《" + previous.title + "》的当前原件，旧版本由平台留档，已发布作业的附件不受影响。"));
      }

      var err = el("div", "cm-error");
      err.hidden = true;
      d.body.appendChild(err);
      var actions = el("div", "cm-dialog-actions");
      var cancel = button("取消", "ghost compact", "cancel", function () { d.close(); });
      var submit = button(previous ? "替换" : "上传", "primary compact", "submit", async function () {
        var title = text(titleInput.value).trim();
        if (!title) {
          err.textContent = "请填写资料标题";
          err.hidden = false;
          titleInput.focus();
          return;
        }
        if (!d.base64) {
          err.textContent = "文件仍在读取，请稍候";
          err.hidden = false;
          return;
        }
        submit.disabled = true;
        cancel.disabled = true;
        try {
          var payload = {
            course_id: courseId,
            request_id: d.requestId,
            title: title,
            filename: filename,
            content_base64: d.base64,
            shared: !!shareBox.checked
          };
          if (previous) payload.previous_id = previous.id;
          await api("material-upload", payload);
          d.close();
          setStatus(previous ? "已替换课件原件" : "已上传课件原件");
          await load({ silent: true });
          notifyRefreshed();
        } catch (e) {
          err.textContent = errorText(e);
          err.hidden = false;
          submit.disabled = false;
          cancel.disabled = false;
        }
      });
      actions.appendChild(cancel);
      actions.appendChild(submit);
      d.body.appendChild(actions);

      titleInput.focus();
      previewText.textContent = "正在读取文件…";
      readBase64(file).then(function (out) {
        d.base64 = out.base64;
        previewText.textContent = "";
        if (/^image\//.test(text(file.type))) {
          previewImg.src = out.dataUrl;
          hidden(previewImg, false);
          hidden(previewText, true);
        } else if (TEXT_EXT[extOf(filename)]) {
          var sample = base64ToText(out.base64).slice(0, 1200);
          previewText.textContent = sample || "（文件为空或无法预览）";
          hidden(previewText, false);
        } else {
          previewText.textContent = "该格式不提供内容预览，请上传后下载原件查看。";
          hidden(previewText, false);
        }
      }).catch(function (e) {
        previewText.textContent = errorText(e);
      });
    }

    async function preview(m) {
      var d = openDialog("课件预览");
      var holder = el("div", "cm-preview-holder");
      holder.appendChild(loadingBlock("正在读取原件…"));
      d.body.appendChild(holder);
      d.body.appendChild(el("div", "cm-dialog-text", m.title));
      try {
        var res = await api("material-download", { course_id: courseId, doc_id: m.id });
        var b64 = res && res.content_base64;
        if (!b64) throw new Error("服务端未返回文件内容");
        clear(holder);
        var filename = text((res && res.filename) || m.filename || m.title);
        var ext = extOf(filename);
        var mime = text((res && res.mime) || "");
        if (/^image\//.test(mime) || ["png", "jpg", "jpeg", "gif", "webp"].indexOf(ext) >= 0) {
          var img = el("img", "cm-preview-image");
          img.setAttribute("alt", m.title);
          img.src = "data:" + (mime || "image/" + (ext === "jpg" ? "jpeg" : ext)) + ";base64," + b64;
          holder.appendChild(img);
        } else if (ext === "pdf" || mime === "application/pdf") {
          var frame = el("iframe", "cm-preview-frame");
          frame.setAttribute("title", m.title);
          var pdfBlob = new global.Blob([base64ToBytes(b64)], { type: "application/pdf" });
          d.objectUrl = global.URL.createObjectURL(pdfBlob);
          frame.src = d.objectUrl;
          holder.appendChild(frame);
        } else if (TEXT_EXT[ext] || /^text\//.test(mime)) {
          var pre = el("pre", "cm-preview-text");
          pre.textContent = base64ToText(b64) || "（文件为空）";
          holder.appendChild(pre);
        } else {
          holder.appendChild(el("p", "cm-dialog-text",
            "该格式暂不支持在线预览，请下载原件（" + kindOf(filename) + "）查看。"));
        }
        var footer = el("div", "cm-dialog-actions");
        footer.appendChild(button("下载原件", "outline compact", "download", function () {
          download(m);
        }));
        d.body.appendChild(footer);
      } catch (err) {
        clear(holder);
        holder.appendChild(el("p", "cm-error", "预览失败：" + errorText(err)));
      }
    }

    async function share(ids, sharedFlag) {
      ids = ids.filter(Boolean);
      if (!ids.length) return;
      if (!teacher || readOnly) { setError("教学班已归档，不能修改共享范围"); return; }
      setBusy(true);
      setError("");
      try {
        if (sharedFlag) {
          await api("material-share", { course_id: courseId, doc_ids: ids, shared: true });
        } else {
          var payload = { course_id: courseId, doc_ids: ids };
          if (ids.length === 1) payload.doc_id = ids[0];
          await api("material-withdraw", payload);
        }
        setStatus(sharedFlag ? "已共享 " + ids.length + " 份资料给学生" : "已收回 " + ids.length + " 份资料的共享");
        ids.forEach(function (id) { delete state.selected[id]; });
        await load({ silent: true });
        notifyRefreshed();
      } catch (err) {
        setError(errorText(err));
      }
      setBusy(false);
    }

    function withdrawWithConfirm(ids) {
      if (!teacher || readOnly) {
        setError("教学班已归档，不能修改共享范围");
        return;
      }
      var picked = state.materials.filter(function (m) { return ids.indexOf(m.id) >= 0; });
      var titles = picked.slice(0, 3).map(function (m) { return "《" + m.title + "》"; }).join("、");
      if (picked.length > 3) titles += " 等 " + picked.length + " 份";
      confirmDialog({
        title: "收回共享",
        message: (titles || "所选资料") + " 收回后学生将无法检索或下载，教师端不受影响。",
        confirmText: "收回共享",
        danger: true,
        onConfirm: function () { return share(ids, false); }
      });
    }

    async function runSearch() {
      var q = text(searchInput.value).trim();
      if (!q) {
        setError("请输入要检索的关键词");
        searchInput.focus();
        return;
      }
      setError("");
      state.searching = true;
      state.hits = null;
      syncHead();
      renderBody();
      try {
        var res = await api("search", { course_id: courseId, query: q });
        state.hits = normalizeHits(res);
        state.query = q;
        setStatus(res.mode === "keyword-only" ? "本次仅使用关键词检索" : "");
      } catch (err) {
        setError("检索失败：" + errorText(err));
        state.hits = null;
      }
      state.searching = false;
      syncHead();
      renderBody();
    }

    function citation(hit) {
      var where = hit.location ? "（" + hit.location + "）" : "";
      return "《" + hit.title + "》" + where + "：" + (hit.snippet || "");
    }

    async function copyCitation(hit) {
      var textValue = citation(hit);
      try {
        if (global.navigator && global.navigator.clipboard &&
            typeof global.navigator.clipboard.writeText === "function") {
          await global.navigator.clipboard.writeText(textValue);
          setStatus("已复制引用");
          return;
        }
      } catch (e) { /* 走兜底 */ }
      try {
        if (typeof document.body !== "undefined" && document.body) {
          var area = document.createElement("textarea");
          area.value = textValue;
          document.body.appendChild(area);
          area.select();
          document.execCommand("copy");
          document.body.removeChild(area);
          setStatus("已复制引用");
          return;
        }
      } catch (e2) { /* 忽略 */ }
      setStatus("当前环境无法自动复制，请手动选择引用文字");
    }

    function rowCheckbox(m) {
      var label = el("label", "cm-checkbox");
      var box = el("input");
      box.setAttribute("type", "checkbox");
      box.checked = !!state.selected[m.id];
      box.setAttribute("aria-label", "选择《" + m.title + "》");
      box.addEventListener("change", function () {
        if (box.checked) state.selected[m.id] = true;
        else delete state.selected[m.id];
        renderBody();
      });
      label.appendChild(box);
      return label;
    }

    function materialRow(m) {
      var row = el("div", "cm-row");
      row.setAttribute("role", "listitem");
      row.dataset.docId = m.id || "";
      if (teacher && !readOnly) row.appendChild(rowCheckbox(m));

      var main = el("div", "cm-row-main");
      var titleLine = el("div", "cm-row-title");
      titleLine.appendChild(el("span", "cm-row-name", m.title));
      if (teacher) {
        if (m.withdrawn) titleLine.appendChild(el("span", "cm-badge is-withdrawn", "已撤回"));
        else titleLine.appendChild(badge(m.shared));
      }
      if (m.version > 1) titleLine.appendChild(el("span", "cm-badge is-version", "v" + m.version));
      if (!m.current) titleLine.appendChild(el("span", "cm-badge is-version", "历史版本"));
      main.appendChild(titleLine);
      var meta = [m.filename || "—", m.kind, formatSize(m.size), "更新 " + formatTime(m.updatedAt)];
      if (m.chunks > 0) meta.splice(2, 0, m.chunks + " 个片段");
      main.appendChild(el("div", "cm-row-meta", meta.join(" · ")));
      row.appendChild(main);

      var actions = el("div", "cm-row-actions");
      var usable = !m.withdrawn;
      var previewBtn = button("预览", "ghost compact", "preview", function () { preview(m); });
      previewBtn.disabled = state.busy || !m.id || !usable;
      previewBtn.setAttribute("aria-label", "预览《" + m.title + "》");
      actions.appendChild(previewBtn);
      var dlBtn = button("下载", "outline compact", "download", function () { download(m); });
      dlBtn.disabled = state.busy || !m.id || !usable || (!teacher && !m.shared);
      dlBtn.setAttribute("aria-label", "下载《" + m.title + "》");
      actions.appendChild(dlBtn);

      if (teacher && !readOnly) {
        var replaceBtn = button("替换", "ghost compact", "replace", function () { pickFile(m); });
        replaceBtn.disabled = state.busy || !m.id || !usable || !m.current;
        replaceBtn.setAttribute("aria-label", "替换《" + m.title + "》的原件");
        actions.appendChild(replaceBtn);
        var shareBtn = m.shared
          ? button("收回共享", "ghost compact danger-text", "unshare", function () { withdrawWithConfirm([m.id]); })
          : button("共享给学生", "ghost compact", "share", function () { share([m.id], true); });
        shareBtn.disabled = state.busy || !m.id || !usable || !m.current;
        shareBtn.setAttribute("aria-label", (m.shared ? "收回《" : "共享《") + m.title + "》");
        actions.appendChild(shareBtn);
      }
      row.appendChild(actions);
      return row;
    }

    function listBlock(items) {
      var wrap = el("div", "cm-list");
      wrap.setAttribute("role", "list");
      items.forEach(function (m) { wrap.appendChild(materialRow(m)); });
      return wrap;
    }

    function batchBar() {
      var ids = selectedIds();
      if (!teacher || !ids.length) return null;
      var bar = el("div", "cm-batch");
      bar.appendChild(el("span", "cm-batch-count", "已选 " + ids.length + " 份"));
      var shareBtn = button("共享给学生", "primary compact", "batch-share", function () { share(ids, true); });
      shareBtn.disabled = state.busy;
      var unshareBtn = button("收回共享", "ghost compact danger-text", "batch-unshare", function () {
        withdrawWithConfirm(ids);
      });
      unshareBtn.disabled = state.busy;
      var clearBtn = button("清除选择", "ghost compact", "clear", function () {
        state.selected = {};
        renderBody();
      });
      clearBtn.disabled = state.busy;
      bar.appendChild(shareBtn);
      bar.appendChild(unshareBtn);
      bar.appendChild(clearBtn);
      return bar;
    }

    function renderResults() {
      var hits = state.hits || [];
      var headRow = el("div", "cm-results-head");
      headRow.appendChild(el("strong", null, "“" + state.query + "” 的检索结果 · " + hits.length + " 条"));
      if (!teacher) headRow.appendChild(el("span", "muted", "仅检索本班共享资料"));
      refs.body.appendChild(headRow);
      if (!hits.length) {
        refs.body.appendChild(emptyBlock("没有找到相关内容", "换一个关键词，或让教师补充课件后再试。"));
        return;
      }
      var list = el("div", "cm-results");
      hits.forEach(function (hit) {
        var card = el("article", "cm-hit");
        var top = el("div", "cm-hit-head");
        top.appendChild(el("strong", "cm-hit-title", hit.title));
        if (hit.shared) top.appendChild(el("span", "cm-badge is-shared", "共享"));
        else if (teacher) top.appendChild(el("span", "cm-badge is-private", "仅教师"));
        if (hit.score !== null && isFinite(hit.score)) {
          top.appendChild(el("span", "cm-hit-score", "相关度 " + hit.score.toFixed(2)));
        }
        card.appendChild(top);
        if (hit.location) card.appendChild(el("div", "cm-hit-loc", hit.location));
        var snippet = hit.snippet || "";
        if (snippet.length > 400) snippet = snippet.slice(0, 400) + "…";
        var snippetNode = el("p", "cm-hit-snippet", snippet || "（无摘要）");
        if (hit.snippet && hit.snippet.length > 400) snippetNode.title = hit.snippet;
        card.appendChild(snippetNode);
        var acts = el("div", "cm-hit-actions");
        var copyBtn = button("复制引用", "ghost compact", "cite", function () { copyCitation(hit); });
        acts.appendChild(copyBtn);
        if (teacher || hit.downloadable) {
          var dl = button("下载", "outline compact", "download", function () {
            download({ id: hit.docId, title: hit.title, filename: hit.title, shared: hit.shared });
          });
          dl.disabled = !hit.docId;
          acts.appendChild(dl);
        }
        card.appendChild(acts);
        list.appendChild(card);
      });
      refs.body.appendChild(list);
    }

    function renderBody() {
      var body = refs.body;
      clear(body);
      body.setAttribute("aria-busy", state.busy || state.loading || state.searching ? "true" : "false");
      if (state.searching) {
        body.appendChild(loadingBlock("正在检索课件内容…"));
        return;
      }
      if (state.hits) {
        renderResults();
        return;
      }
      if (state.loading && !state.materials.length) {
        body.appendChild(loadingBlock("正在载入课件…"));
        return;
      }
      if (state.loadFailed && !state.materials.length) {
        var box = emptyBlock("课件载入失败", errorText({ message: state.error }));
        box.appendChild(button("重试", "primary compact", "retry", function () { load({ force: true }); }));
        body.appendChild(box);
        return;
      }
      if (!state.materials.length) {
        body.appendChild(teacher
          ? emptyBlock("本班还没有课件", readOnly ? "教学班已归档。" : "点击右上角“上传原件”，首份资料默认仅教师可见。")
          : emptyBlock("本班暂无可查看的课件", "教师共享资料后会显示在这里。"));
        return;
      }
      var items = visibleMaterials();
      var bar = batchBar();
      if (bar) body.appendChild(bar);
      if (!items.length) {
        var msg = state.filter === "shared" ? "暂无共享给学生的资料" : "暂无仅教师可见的资料";
        body.appendChild(emptyBlock(msg, "切换筛选查看其他资料。"));
        return;
      }
      body.appendChild(listBlock(items));
    }

    searchInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") {
        ev.preventDefault();
        runSearch();
      }
    });

    syncFilters();
    syncHead();
    renderBody();
    await load({ force: true });
  }

  var api = { renderCourseMaterials: renderCourseMaterials };
  global.renderCourseMaterials = renderCourseMaterials;
  global.__courseMaterialsInternals = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
