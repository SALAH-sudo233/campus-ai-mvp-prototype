/*
 * review.js — 教师评分与学生交作业工作台（t6，#31）
 *
 * 挂载点：
 *   window.renderCourseReview = async function ({ root, api, course, assignment, teacher, refresh })
 *     root      可写 DOM element（本模块只写 root 内部）
 *     api       api(action, body) -> Promise<dict>，失败抛 Error，对应 POST /api/coursework/<action>
 *     course    { id, archived, ... }
 *     assignment{ id, title, due_at(秒或null), ... }
 *     teacher   布尔，true=教师评分视图，false=学生交作业视图
 *     refresh   () 重载外层
 *
 * 后端接口（teaching_submissions.py / teaching_usage.py）：
 *   submit {assignment_id,request_id,previous_id,package:{files:[{name,content_base64}],dialogue,events}}
 *   receipt {assignment_id,request_id} -> {received,submission?}
 *   submissions {assignment_id,attempt_id?,history?,include_package?} -> {submissions:[summary...]}
 *   suggest {attempt_id,state(routine/review/failed),score,feedback?} -> {skipped,submission}
 *   grade {attempt_id,score,feedback?} -> {submission}
 *   grade-batch {assignment_id,attempt_ids?} -> {confirmed:[],skipped:[{attempt_id,reason}]}
 *   return {attempt_id,reason?} -> {submission}
 *   gradebook {course_id} -> {assignments:[{assignment_id,title,expected_count,submitted_count,
 *                             submission_rate,students:[{owner_ref,attempt_id,status,final_score}]}]}
 *   reward {assignment_id} -> 学生正式提交后手动领取一次奖励（teaching_usage.py）
 *
 * 规则：页面不生成模拟数据；未交草稿留在本机；所有外部字段以 textContent 渲染；
 *       文件内容 Base64；学生手动修改据实记录 edit 事件，不伪造；对话/轨迹仅已交教师可见。
 */
(function () {
  "use strict";

  /* ---------- 小工具（纯 DOM，不拼接未转义 HTML） ---------- */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function utf8ToBase64(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function base64ToUtf8(b64) {
    try {
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch (e) { return ""; }
  }
  function isBinaryLike(b64) {
    var text = base64ToUtf8(b64);
    return text.indexOf("\uFFFD") >= 0;
  }
  function fmtTime(secs) {
    if (secs == null) return "—";
    var d = new Date(Number(secs) * 1000);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleString();
  }
  function fmtScore(v) { return (v == null) ? "—" : String(v); }
  function randId(prefix) {
    var r = "";
    if (window.crypto && window.crypto.getRandomValues) {
      var a = new Uint8Array(12);
      window.crypto.getRandomValues(a);
      for (var i = 0; i < a.length; i++) r += (a[i] + 256).toString(16).slice(1);
    } else {
      r = String(Date.now()) + Math.random().toString(16).slice(2);
    }
    return (prefix || "req") + "_" + r;
  }

  var STATUS_TEXT = {
    submitted: "待批改", scored: "已登记", returned: "已退回", missing: "未提交"
  };
  var SUGGEST_TEXT = { routine: "常规", review: "需复核", failed: "初评失败" };

  function statusTag(status) {
    var t = el("span", "cr-tag cr-t-" + (status || "missing"), STATUS_TEXT[status] || status || "未提交");
    return t;
  }

  function banner(root, kind, message) {
    var b = el("div", "cr-banner cr-" + kind, message);
    root.appendChild(b);
    return b;
  }

  /* ---------- 公共：某条 submission 的文件/对话/轨迹详情 ---------- */
  function renderPackageDetail(container, submission, allowTrajectory) {
    clear(container);
    var pkg = submission && submission.package;
    if (!pkg) {
      container.appendChild(el("div", "cr-empty", "无可展示的作业包内容。"));
      return;
    }
    var files = Array.isArray(pkg.files) ? pkg.files : [];
    var dialogue = Array.isArray(pkg.dialogue) ? pkg.dialogue : [];
    var events = Array.isArray(pkg.events) ? pkg.events : [];

    var fcard = el("div", "cr-card");
    fcard.appendChild(el("div", "cr-card-h", "提交文件（" + files.length + "）"));
    if (!files.length) fcard.appendChild(el("div", "cr-empty", "无文件。"));
    files.forEach(function (f) {
      var wrap = el("div", "cr-file");
      var head = el("div", "cr-file-h");
      head.appendChild(el("span", "cr-file-name", f && f.name != null ? f.name : "(未命名)"));
      head.appendChild(el("span", "cr-grow"));
      wrap.appendChild(head);
      var body = el("div", "cr-file-body");
      var b64 = f && typeof f.content_base64 === "string" ? f.content_base64 : "";
      if (!b64) {
        body.appendChild(el("div", "cr-dim", "空文件。"));
      } else if (isBinaryLike(b64)) {
        body.appendChild(el("div", "cr-dim", "二进制内容，不在此预览。"));
      } else {
        var pre = el("pre", "cr-mono");
        pre.style.margin = "0";
        pre.style.whiteSpace = "pre-wrap";
        pre.style.wordBreak = "break-word";
        pre.textContent = base64ToUtf8(b64);
        body.appendChild(pre);
      }
      wrap.appendChild(body);
      fcard.appendChild(wrap);
    });
    container.appendChild(fcard);

    if (allowTrajectory) {
      var dcard = el("div", "cr-card");
      dcard.appendChild(el("div", "cr-card-h", "对话记录（" + dialogue.length + "）"));
      if (!dialogue.length) dcard.appendChild(el("div", "cr-empty", "无对话记录。"));
      dialogue.forEach(function (m) {
        var role = (m && m.role === "user") ? "user" : "assistant";
        var box = el("div", "cr-msg cr-" + role);
        box.appendChild(el("span", "cr-role", role === "user" ? "学生" : "助理"));
        box.appendChild(el("div", "cr-content", m && m.content != null ? m.content : ""));
        dcard.appendChild(box);
      });
      container.appendChild(dcard);

      var ecard = el("div", "cr-card");
      ecard.appendChild(el("div", "cr-card-h", "修改轨迹（" + events.length + "）"));
      if (!events.length) ecard.appendChild(el("div", "cr-empty", "无轨迹事件。"));
      events.forEach(function (ev) {
        var parts = [];
        if (ev && ev.type != null) parts.push("[" + ev.type + "]");
        if (ev && ev.path != null) parts.push(ev.path);
        if (ev && ev.command != null) parts.push("$ " + ev.command);
        if (ev && ev.timestamp != null) parts.push("@" + fmtTime(ev.timestamp));
        var line = el("div", "cr-event", parts.join("  "));
        ecard.appendChild(line);
      });
      container.appendChild(ecard);
    }
  }

  /* ================= 教师视图 ================= */
  async function renderTeacher(ctx) {
    var root = ctx.root, api = ctx.api, assignment = ctx.assignment, course = ctx.course;
    clear(root);
    root.className = "cr-root";

    var head = el("div", "cr-head");
    head.appendChild(el("div", "cr-title", assignment.title || "作业评分"));
    head.appendChild(el("div", "cr-sub", "截止：" + fmtTime(assignment.due_at)));
    if (course.archived) head.appendChild(el("div", "cr-sub", "课程已归档（只读）"));
    root.appendChild(head);

    var msgSlot = el("div");
    root.appendChild(msgSlot);

    var toolbar = el("div", "cr-toolbar");
    var btnReload = el("button", "cr-btn", "刷新");
    var btnBatch = el("button", "cr-btn cr-primary", "批量确认常规");
    var btnBook = el("button", "cr-btn", "成绩汇总");
    var btnExport = el("button", "cr-btn", "导出 CSV");
    toolbar.appendChild(btnReload);
    if (!course.archived) toolbar.appendChild(btnBatch);
    toolbar.appendChild(btnBook);
    toolbar.appendChild(btnExport);
    root.appendChild(toolbar);

    var listCard = el("div", "cr-card");
    root.appendChild(listCard);
    var detailSlot = el("div");
    root.appendChild(detailSlot);

    function notify(kind, text) { clear(msgSlot); banner(msgSlot, kind, text); }

    var rows = [];
    var showHistory = false;
    var historyButton = el("button", "cr-btn", "查看历史版本");
    historyButton.onclick = function () {
      showHistory = !showHistory;
      historyButton.textContent = showHistory ? "仅看当前版本" : "查看历史版本";
      load();
    };
    toolbar.appendChild(historyButton);
    var gradebookData = null;

    async function load() {
      clear(listCard);
      listCard.appendChild(el("div", "cr-card-h", "提交列表"));
      var loading = el("div", "cr-empty", "加载中…");
      listCard.appendChild(loading);
      try {
        var res = await api("submissions", { assignment_id: assignment.id, history: showHistory });
        rows = (res && Array.isArray(res.submissions)) ? res.submissions : [];
      } catch (e) {
        listCard.removeChild(loading);
        banner(listCard, "err", "加载提交失败：" + (e && e.message ? e.message : e));
        return;
      }
      listCard.removeChild(loading);
      if (!rows.length) {
        listCard.appendChild(el("div", "cr-empty", "暂无学生提交。"));
        return;
      }
      var table = el("table", "cr-table");
      var thead = el("thead");
      var htr = el("tr");
      ["学生", "版本", "状态", "初评", "建议分", "最终分", "提交时间", "操作"].forEach(function (h) {
        htr.appendChild(el("th", null, h));
      });
      thead.appendChild(htr);
      table.appendChild(thead);
      var tbody = el("tbody");
      rows.forEach(function (s) {
        var tr = el("tr");
        tr.appendChild(el("td", "cr-mono", [s.display_name,s.student_id].filter(Boolean).join(" · ") || s.owner_ref));
        tr.appendChild(el("td", null, "#" + (s.attempt_number != null ? s.attempt_number : "?") + (s.is_current ? "（当前）" : "")));
        var tdStatus = el("td"); tdStatus.appendChild(statusTag(s.status)); tr.appendChild(tdStatus);
        var tdSug = el("td");
        if (s.suggestion_state) {
          tdSug.appendChild(el("span", "cr-tag cr-t-" + s.suggestion_state, SUGGEST_TEXT[s.suggestion_state] || s.suggestion_state));
        } else { tdSug.appendChild(el("span", "cr-dim", "—")); }
        tr.appendChild(tdSug);
        tr.appendChild(el("td", null, fmtScore(s.suggestion_score)));
        var tdFinal = el("td", "cr-score", fmtScore(s.final_score)); tr.appendChild(tdFinal);
        tr.appendChild(el("td", null, fmtTime(s.submitted_at)));

        var tdAct = el("td");
        var acts = el("div", "cr-actions");
        var canWrite = !course.archived && s.is_current;
        var bView = el("button", "cr-btn cr-sm", "查看");
        bView.onclick = function () { openDetail(s); };
        acts.appendChild(bView);
        if (canWrite) {
          var bGrade = el("button", "cr-btn cr-sm", s.final_score == null ? "定分" : "复核");
          bGrade.onclick = function () { openDetail(s, "grade"); };
          acts.appendChild(bGrade);
          if (s.final_score != null && s.returned_at == null) {
            var bRet = el("button", "cr-btn cr-sm cr-danger", "退回");
            bRet.onclick = function () { openDetail(s, "return"); };
            acts.appendChild(bRet);
          }
        }
        tdAct.appendChild(acts);
        tr.appendChild(tdAct);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      listCard.appendChild(table);
    }

    async function openDetail(summary, focus) {
      clear(detailSlot);
      var card = el("div", "cr-card");
      var h = el("div", "cr-card-h");
      h.appendChild(el("span", null, "提交详情 · " + summary.owner_ref));
      h.appendChild(el("span", "cr-sub", "版本 #" + (summary.attempt_number != null ? summary.attempt_number : "?")));
      card.appendChild(h);
      detailSlot.appendChild(card);

      var pkgSlot = el("div");
      card.appendChild(pkgSlot);
      pkgSlot.appendChild(el("div", "cr-empty", "加载作业包…"));

      var full = null;
      try {
        var res = await api("submissions", {
          assignment_id: assignment.id, attempt_id: summary.attempt_id,
          include_package: true, history: true
        });
        var list = (res && Array.isArray(res.submissions)) ? res.submissions : [];
        full = list.length ? list[0] : null;
      } catch (e) {
        clear(pkgSlot); banner(pkgSlot, "err", "加载作业包失败：" + (e && e.message ? e.message : e));
      }
      if (full) renderPackageDetail(pkgSlot, full, true);

      if (summary.grade_feedback) {
        var fb = el("div", "cr-card");
        fb.appendChild(el("div", "cr-card-h", "教师评语"));
        fb.appendChild(el("div", "cr-content", summary.grade_feedback));
        card.appendChild(fb);
      }

      if (course.archived || !summary.is_current) return;

      // 初评建议（可读本机 DSH 结果文件或手填）
      var sg = el("div", "cr-card");
      sg.appendChild(el("div", "cr-card-h", "助教初评建议（不改变正式成绩）"));
      var sgState = el("select", "cr-select");
      [["routine", "常规"], ["review", "需复核"], ["failed", "初评失败"]].forEach(function (o) {
        var opt = el("option", null, o[1]); opt.value = o[0];
        if (summary.suggestion_state === o[0]) opt.selected = true;
        sgState.appendChild(opt);
      });
      var sgScore = el("input", "cr-input");
      sgScore.type = "number"; sgScore.min = "0"; sgScore.max = "100"; sgScore.step = "any";
      sgScore.placeholder = "0-100";
      if (summary.suggestion_score != null) sgScore.value = summary.suggestion_score;
      var sgFb = el("textarea", "cr-area");
      sgFb.placeholder = "初评说明（可选）";
      if (summary.suggestion_feedback) sgFb.value = summary.suggestion_feedback;

      var sgRow = el("div", "cr-row");
      var f1 = el("label", "cr-field"); f1.appendChild(el("span", null, "初评状态")); f1.appendChild(sgState);
      var f2 = el("label", "cr-field"); f2.appendChild(el("span", null, "建议分")); f2.appendChild(sgScore);
      sgRow.appendChild(f1); sgRow.appendChild(f2);
      sg.appendChild(sgRow);
      var f3 = el("label", "cr-field"); f3.appendChild(el("span", null, "初评说明")); f3.appendChild(sgFb);
      sg.appendChild(f3);

      var dshRow = el("div", "cr-row");
      var dshFile = el("input");
      dshFile.type = "file"; dshFile.accept = ".json,application/json";
      var fDsh = el("label", "cr-field");
      fDsh.appendChild(el("span", null, "导入本机 DSH 结果（JSON，可选）"));
      fDsh.appendChild(dshFile);
      dshRow.appendChild(fDsh);
      sg.appendChild(dshRow);
      var dshNote = el("div", "cr-note", "读取本机 DSH 结果文件填充 state/score/feedback，内容据实，不上传原始文件。");
      sg.appendChild(dshNote);
      dshFile.onchange = function () {
        var file = dshFile.files && dshFile.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var obj = JSON.parse(reader.result);
            if (obj && typeof obj === "object") {
              if (obj.state && SUGGEST_TEXT[obj.state]) sgState.value = obj.state;
              if (obj.score != null) sgScore.value = obj.score;
              if (obj.feedback != null) sgFb.value = String(obj.feedback);
              clear(msgSlot); banner(msgSlot, "ok", "已载入本机 DSH 结果，请核对后再提交。");
            }
          } catch (e) { clear(msgSlot); banner(msgSlot, "err", "DSH 结果文件不是有效 JSON。"); }
        };
        reader.readAsText(file);
      };

      var sgBtn = el("button", "cr-btn", "保存初评建议");
      sgBtn.onclick = async function () {
        var state = sgState.value;
        var body = { attempt_id: summary.attempt_id, state: state, feedback: sgFb.value };
        if (state === "failed") {
          body.score = null;
        } else {
          var v = parseFloat(sgScore.value);
          if (isNaN(v)) { notify("err", "常规/复核需要 0-100 的建议分。"); return; }
          body.score = v;
        }
        sgBtn.disabled = true;
        try {
          var r = await api("suggest", body);
          notify(r && r.skipped ? "warn" : "ok", r && r.skipped ? "该提交已登记成绩，初评不再覆盖。" : "初评建议已保存。");
          await load(); openDetail(mergeSummary(summary, r && r.submission), focus);
        } catch (e) { notify("err", "保存初评失败：" + (e && e.message ? e.message : e)); }
        finally { sgBtn.disabled = false; }
      };
      sg.appendChild(sgBtn);
      card.appendChild(sg);

      // 定分 / 复核
      var gd = el("div", "cr-card");
      gd.appendChild(el("div", "cr-card-h", summary.final_score == null ? "定分登记" : "已登记成绩"));
      if (summary.final_score != null) {
        gd.appendChild(el("div", "cr-banner cr-ok", "当前最终分：" + summary.final_score + "（已确认不可覆盖为其他分值）"));
      }
      var gScore = el("input", "cr-input");
      gScore.type = "number"; gScore.min = "0"; gScore.max = "100"; gScore.step = "any";
      gScore.placeholder = "0-100（0 分有效）";
      if (summary.final_score != null) gScore.value = summary.final_score;
      if (summary.suggestion_score != null && summary.final_score == null) gScore.value = summary.suggestion_score;
      var gFb = el("textarea", "cr-area");
      gFb.placeholder = "评语（可选）";
      if (summary.grade_feedback) gFb.value = summary.grade_feedback;
      var fg1 = el("label", "cr-field"); fg1.appendChild(el("span", null, "最终分")); fg1.appendChild(gScore);
      var fg2 = el("label", "cr-field"); fg2.appendChild(el("span", null, "评语")); fg2.appendChild(gFb);
      gd.appendChild(fg1); gd.appendChild(fg2);
      var gBtn = el("button", "cr-btn cr-primary", summary.final_score == null ? "确认登记" : "确认（相同分）");
      gBtn.onclick = async function () {
        var v = parseFloat(gScore.value);
        if (isNaN(v) || v < 0 || v > 100) { notify("err", "请输入 0-100 的分数（空值不填分）。"); return; }
        gBtn.disabled = true;
        try {
          var r = await api("grade", { attempt_id: summary.attempt_id, score: v, feedback: gFb.value });
          notify("ok", "成绩已登记。");
          await load(); openDetail(mergeSummary(summary, r && r.submission), focus);
        } catch (e) { notify("err", "登记失败：" + (e && e.message ? e.message : e)); }
        finally { gBtn.disabled = false; }
      };
      gd.appendChild(gBtn);
      card.appendChild(gd);

      // 退回
      if (summary.final_score != null && summary.returned_at == null) {
        var rt = el("div", "cr-card");
        rt.appendChild(el("div", "cr-card-h", "退回重交"));
        var rReason = el("textarea", "cr-area");
        rReason.placeholder = "退回原因（可选）。退回后、重交成功前，原提交与成绩仍有效。";
        rt.appendChild(rReason);
        var rBtn = el("button", "cr-btn cr-danger", "退回该提交");
        rBtn.onclick = async function () {
          rBtn.disabled = true;
          try {
            await api("return", { attempt_id: summary.attempt_id, reason: rReason.value });
            notify("ok", "已退回，等待学生在截止前重交。");
            await load(); clear(detailSlot);
          } catch (e) { notify("err", "退回失败：" + (e && e.message ? e.message : e)); }
          finally { rBtn.disabled = false; }
        };
        rt.appendChild(rBtn);
        card.appendChild(rt);
      }

      if (focus === "grade") gScore.focus();
    }

    function mergeSummary(base, patch) {
      if (!patch) return base;
      var out = {};
      for (var k in base) if (base.hasOwnProperty(k)) out[k] = base[k];
      for (var j in patch) if (patch.hasOwnProperty(j)) out[j] = patch[j];
      return out;
    }

    btnReload.onclick = function () { clear(detailSlot); load(); };

    btnBatch.onclick = async function () {
      if (course.archived) { notify("warn", "课程已归档，不能批量确认。"); return; }
      btnBatch.disabled = true;
      try {
        var eligible = rows.filter(s => s.is_current && s.final_score == null && s.suggestion_state === "routine");
        if (!eligible.length) { notify("warn", "当前没有待确认的常规初评。"); return; }
        var r = await api("grade-batch", {assignment_id: assignment.id, attempt_ids: eligible.map(s => s.attempt_id),
          expected_scores: Object.fromEntries(eligible.map(s => [s.attempt_id, s.suggestion_score]))});
        var confirmed = (r && Array.isArray(r.confirmed)) ? r.confirmed.length : 0;
        var skipped = (r && Array.isArray(r.skipped)) ? r.skipped : [];
        clear(msgSlot);
        banner(msgSlot, "ok", "批量确认 " + confirmed + " 份常规提交。");
        if (skipped.length) {
          var detail = skipped.map(function (s) { return s.attempt_id + "：" + s.reason; }).join("；");
          banner(msgSlot, "warn", "跳过 " + skipped.length + " 份（需复核/初评失败/缺建议/已确认）：" + detail);
        }
        await load();
      } catch (e) { notify("err", "批量确认失败：" + (e && e.message ? e.message : e)); }
      finally { btnBatch.disabled = false; }
    };

    async function loadGradebook() {
      clear(detailSlot);
      var card = el("div", "cr-card");
      card.appendChild(el("div", "cr-card-h", "成绩汇总（本课程）"));
      card.appendChild(el("div", "cr-empty", "加载中…"));
      detailSlot.appendChild(card);
      try {
        var res = await api("gradebook", { course_id: course.id });
        gradebookData = (res && Array.isArray(res.assignments)) ? res.assignments : [];
      } catch (e) {
        clear(card);
        card.appendChild(el("div", "cr-card-h", "成绩汇总"));
        banner(card, "err", "加载成绩汇总失败：" + (e && e.message ? e.message : e));
        return null;
      }
      clear(card);
      card.appendChild(el("div", "cr-card-h", "成绩汇总（本课程）"));
      gradebookData.forEach(function (a) {
        var block = el("div", "cr-detail");
        var rate = (a.submission_rate == null) ? "—" : (Math.round(a.submission_rate * 1000) / 10) + "%";
        var sum = el("div", "cr-card-h", (a.title || a.assignment_id) +
          "  （提交 " + (a.submitted_count != null ? a.submitted_count : "?") +
          "/" + (a.expected_count != null ? a.expected_count : "?") + "，提交率 " + rate + "）");
        block.appendChild(sum);
        var table = el("table", "cr-table");
        var thead = el("thead"); var htr = el("tr");
        ["学生", "状态", "最终分"].forEach(function (h) { htr.appendChild(el("th", null, h)); });
        thead.appendChild(htr); table.appendChild(thead);
        var tbody = el("tbody");
        (a.students || []).forEach(function (s) {
          var tr = el("tr");
          tr.appendChild(el("td", "cr-mono", s.owner_ref));
          var tdS = el("td"); tdS.appendChild(statusTag(s.status)); tr.appendChild(tdS);
          tr.appendChild(el("td", "cr-score", fmtScore(s.final_score)));
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        block.appendChild(table);
        card.appendChild(block);
      });
      if (!gradebookData.length) card.appendChild(el("div", "cr-empty", "暂无可汇总的作业。"));
      return gradebookData;
    }

    btnBook.onclick = function () { loadGradebook(); };

    btnExport.onclick = async function () {
      var data = gradebookData || await loadGradebook();
      if (!data) return;
      var lines = ["assignment_id,title,owner_ref,status,final_score"];
      data.forEach(function (a) {
        (a.students || []).forEach(function (s) {
          lines.push([a.assignment_id, a.title, s.owner_ref, s.status,
            s.final_score == null ? "" : s.final_score].map(csvCell).join(","));
        });
      });
      downloadText("gradebook_" + course.id + ".csv", lines.join("\r\n"), "text/csv");
      clear(msgSlot); banner(msgSlot, "ok", "成绩单已导出。");
    };

    await load();
  }

  function csvCell(v) {
    var s = (v == null) ? "" : String(v);
    if (/^\s*[=+@-]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function downloadText(name, text, mime) {
    var blob = new Blob([text], { type: (mime || "text/plain") + ";charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = el("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /* ================= 学生视图 ================= */
  async function renderStudent(ctx) {
    var root = ctx.root, api = ctx.api, assignment = ctx.assignment, course = ctx.course;
    clear(root);
    root.className = "cr-root";

    var head = el("div", "cr-head");
    head.appendChild(el("div", "cr-title", assignment.title || "我的作业"));
    head.appendChild(el("div", "cr-sub", "截止：" + fmtTime(assignment.due_at)));
    if (course.archived) head.appendChild(el("div", "cr-sub", "课程已归档（只读）"));
    root.appendChild(head);

    var msgSlot = el("div"); root.appendChild(msgSlot);
    function notify(kind, text) { clear(msgSlot); banner(msgSlot, kind, text); }

    // 本机作业包状态（未提交草稿只在本机，不上传到服务端）
    var pkg = { files: [], dialogue: [], events: [] };
    var currentSubmission = null;

    /* ---- 状态卡：当前提交与成绩 ---- */
    var statusCard = el("div", "cr-card"); root.appendChild(statusCard);

    async function loadStatus() {
      clear(statusCard);
      statusCard.appendChild(el("div", "cr-card-h", "我的提交状态"));
      statusCard.appendChild(el("div", "cr-empty", "加载中…"));
      try {
        var res = await api("submissions", { assignment_id: assignment.id, history: true });
        var list = (res && Array.isArray(res.submissions)) ? res.submissions : [];
        currentSubmission = null;
        list.forEach(function (s) { if (s.is_current) currentSubmission = s; });
        clear(statusCard);
        statusCard.appendChild(el("div", "cr-card-h", "我的提交状态"));
        if (!list.length) {
          statusCard.appendChild(el("div", "cr-empty", "尚无正式提交。完成编辑后显式提交。"));
        } else {
          var cur = currentSubmission || list[0];
          var info = el("div", "cr-row");
          var f1 = el("div", "cr-field"); f1.appendChild(el("span", null, "当前版本"));
          f1.appendChild(el("div", null, "#" + (cur.attempt_number != null ? cur.attempt_number : "?")));
          var f2 = el("div", "cr-field"); f2.appendChild(el("span", null, "状态"));
          var sdiv = el("div"); sdiv.appendChild(statusTag(cur.status)); f2.appendChild(sdiv);
          var f3 = el("div", "cr-field"); f3.appendChild(el("span", null, "最终分"));
          f3.appendChild(el("div", "cr-score", fmtScore(cur.final_score)));
          info.appendChild(f1); info.appendChild(f2); info.appendChild(f3);
          statusCard.appendChild(info);
          if (cur.status === "returned") {
            banner(statusCard, "warn", "作业已退回" + (cur.return_reason ? "：" + cur.return_reason : "") + "。截止前可重交，重交成功前原分仍有效。");
          }
          if (cur.final_score != null && cur.status !== "returned") {
            banner(statusCard, "ok", "最终分已登记：" + cur.final_score);
          }
          if (!course.archived) renderReward(cur);
          if (cur.grade_feedback) {
            var fb = el("div", "cr-card"); fb.appendChild(el("div", "cr-card-h", "教师评语"));
            fb.appendChild(el("div", "cr-content", cur.grade_feedback)); statusCard.appendChild(fb);
          }
          // 历史版本
          var hist = el("details", "cr-detail");
          hist.appendChild(el("summary", null, "历史版本（" + list.length + "）"));
          var ht = el("table", "cr-table");
          var hh = el("thead"); var hr = el("tr");
          ["版本", "状态", "最终分", "提交时间"].forEach(function (h) { hr.appendChild(el("th", null, h)); });
          hh.appendChild(hr); ht.appendChild(hh);
          var hb = el("tbody");
          list.forEach(function (s) {
            var tr = el("tr");
            tr.appendChild(el("td", null, "#" + (s.attempt_number != null ? s.attempt_number : "?") + (s.is_current ? "（当前）" : "")));
            var td = el("td"); td.appendChild(statusTag(s.status)); tr.appendChild(td);
            tr.appendChild(el("td", "cr-score", fmtScore(s.final_score)));
            tr.appendChild(el("td", null, fmtTime(s.submitted_at)));
            hb.appendChild(tr);
          });
          ht.appendChild(hb); hist.appendChild(ht); statusCard.appendChild(hist);
        }
      } catch (e) {
        clear(statusCard);
        statusCard.appendChild(el("div", "cr-card-h", "我的提交状态"));
        banner(statusCard, "err", "加载状态失败：" + (e && e.message ? e.message : e));
      }
    }

    function renderReward(cur) {
      var rc = el("div", "cr-card");
      rc.appendChild(el("div", "cr-card-h", "实验奖励"));
      rc.appendChild(el("div", "cr-note", "正式提交成功后可手动领取一次，重交/重试不重复发放。"));
      var rBtn = el("button", "cr-btn", "领取奖励");
      rBtn.onclick = async function () {
        rBtn.disabled = true;
        try {
          var r = await api("reward", { assignment_id: assignment.id });
          notify("ok", "奖励处理完成" + (r && r.duplicate ? "（已领取，不重复发放）" : (" +" + r.amount)) + "。");
        } catch (e) { notify("err", "领取奖励失败：" + (e && e.message ? e.message : e)); }
        finally { rBtn.disabled = false; }
      };
      rc.appendChild(rBtn);
      statusCard.appendChild(rc);
    }

    /* ---- 回执查询 ---- */
    var receiptCard = el("div", "cr-card");
    receiptCard.appendChild(el("div", "cr-card-h", "回执查询（换机或回执丢失时）"));
    var rcInput = el("input", "cr-input cr-mono"); rcInput.placeholder = "提交时使用的 request_id";
    var rcField = el("label", "cr-field"); rcField.appendChild(el("span", null, "request_id")); rcField.appendChild(rcInput);
    receiptCard.appendChild(rcField);
    var rcBtn = el("button", "cr-btn", "查询回执");
    var rcOut = el("div");
    rcBtn.onclick = async function () {
      var rid = rcInput.value.trim();
      if (!rid) { notify("err", "请输入 request_id。"); return; }
      rcBtn.disabled = true; clear(rcOut);
      try {
        var r = await api("receipt", { assignment_id: assignment.id, request_id: rid });
        if (r && r.received) {
          banner(rcOut, "ok", "已收到该提交，版本 #" + (r.submission && r.submission.attempt_number != null ? r.submission.attempt_number : "?") +
            "，状态 " + (STATUS_TEXT[r.submission && r.submission.status] || (r.submission && r.submission.status) || "?") + "。");
        } else { banner(rcOut, "warn", "服务端未记录该 request_id，可重试提交。"); }
      } catch (e) { banner(rcOut, "err", "查询失败：" + (e && e.message ? e.message : e)); }
      finally { rcBtn.disabled = false; }
    };
    receiptCard.appendChild(rcBtn);
    receiptCard.appendChild(rcOut);
    root.appendChild(receiptCard);

    if (course.archived) { await loadStatus(); return; }
    /* ---- 作业包编辑区 ---- */
    var editCard = el("div", "cr-card");
    editCard.appendChild(el("div", "cr-card-h", "作业包（本机草稿，不消耗 AI 额度）"));
    editCard.appendChild(el("div", "cr-note", "可从本机导入作业包（JSON，含 package 或直接 files/dialogue/events），或手动新建/编辑文件。手动修改据实记录为 edit 事件。"));

    var saveLocal = el("button", "cr-btn", "保存本机作业包");
    saveLocal.onclick = function () {
      downloadText(assignment.id + ".json",JSON.stringify({assignment_id:assignment.id, course_id:course.id, package:pkg}),"application/json");
    };
    editCard.appendChild(saveLocal);
    var importRow = el("div", "cr-row");
    var impFile = el("input"); impFile.type = "file"; impFile.accept = ".json,application/json";
    var impField = el("label", "cr-field"); impField.appendChild(el("span", null, "导入本机作业包")); impField.appendChild(impFile);
    importRow.appendChild(impField);
    var addFileBtn = el("button", "cr-btn", "新建文件");
    importRow.appendChild(addFileBtn);
    editCard.appendChild(importRow);

    impFile.onchange = function () {
      var file = impFile.files && impFile.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var obj = JSON.parse(reader.result);
          if (obj && ((obj.assignment_id && obj.assignment_id !== assignment.id) || (obj.course_id && obj.course_id !== course.id))) {
            notify("err","请选择本班本次实验的作业包。"); return;
          }
          var p = (obj && obj.package && typeof obj.package === "object") ? obj.package : obj;
          var files = Array.isArray(p.files) ? p.files : [];
          var dialogue = Array.isArray(p.dialogue) ? p.dialogue : [];
          var events = Array.isArray(p.events) ? p.events : [];
          pkg.files = files.filter(function (f) { return f && typeof f.name === "string" && typeof f.content_base64 === "string"; })
            .map(function (f) { return { name: f.name, content_base64: f.content_base64 }; });
          pkg.dialogue = dialogue.filter(function (m) { return m && (m.role === "user" || m.role === "assistant"); })
            .map(function (m) { return { role: m.role, content: m.content == null ? "" : String(m.content) }; });
          pkg.events = events.filter(function (ev) { return ev && typeof ev.type === "string"; });
          notify("ok", "已载入本机作业包：" + pkg.files.length + " 个文件，" + pkg.dialogue.length + " 条对话，" + pkg.events.length + " 条轨迹。");
          renderFiles();
        } catch (e) { notify("err", "作业包不是有效 JSON。"); }
      };
      reader.readAsText(file);
    };

    addFileBtn.onclick = function () {
      var name = window.prompt("文件名（相对路径，如 main.py）", "untitled.txt");
      if (name == null) return;
      name = String(name).trim();
      if (!name) { notify("err", "文件名不能为空。"); return; }
      if (pkg.files.some(function (f) { return f.name.toLowerCase() === name.toLowerCase(); })) {
        notify("err", "已存在同名文件。"); return;
      }
      pkg.files.push({ name: name, content_base64: utf8ToBase64("") });

      renderFiles();
    };

    var filesSlot = el("div");
    editCard.appendChild(filesSlot);

    function renderFiles() {
      clear(filesSlot);
      if (!pkg.files.length) { filesSlot.appendChild(el("div", "cr-empty", "作业包暂无文件，请导入或新建。")); return; }
      pkg.files.forEach(function (f, idx) {
        var wrap = el("div", "cr-file");
        var h = el("div", "cr-file-h");
        h.appendChild(el("span", "cr-file-name", f.name));
        h.appendChild(el("span", "cr-grow"));
        var del = el("button", "cr-btn cr-sm cr-danger", "删除");
        del.onclick = function () {
          pkg.files.splice(idx, 1);
          pkg.events.push({ type: "delete", path: f.name, timestamp: Math.floor(Date.now() / 1000) });
          renderFiles();
        };
        h.appendChild(del);
        wrap.appendChild(h);
        var body = el("div", "cr-file-body");
        if (isBinaryLike(f.content_base64)) {
          body.appendChild(el("div", "cr-dim", "二进制内容，页面内不编辑（已保留原始 Base64）。"));
        } else {
          var ta = el("textarea", "cr-area cr-mono");
          ta.value = base64ToUtf8(f.content_base64);
          ta.onchange = function () {
            f.content_base64 = utf8ToBase64(ta.value);
            pkg.events.push({ type: "edit", path: f.name, timestamp: Math.floor(Date.now() / 1000) });
            notify("info", "已记录对 " + f.name + " 的修改（edit 事件）。");
          };
          body.appendChild(ta);
        }
        wrap.appendChild(body);
        filesSlot.appendChild(wrap);
      });
    }
    renderFiles();
    root.appendChild(editCard);

    /* ---- 预览 ---- */
    var previewCard = el("div", "cr-card");
    previewCard.appendChild(el("div", "cr-card-h", "提交前预览"));
    var prevBtn = el("button", "cr-btn", "刷新预览");
    previewCard.appendChild(prevBtn);
    var prevSlot = el("div"); previewCard.appendChild(prevSlot);
    prevBtn.onclick = function () { renderPackageDetail(prevSlot, { package: pkg }, true); };
    root.appendChild(previewCard);

    /* ---- 显式提交 ---- */
    var submitCard = el("div", "cr-card");
    submitCard.appendChild(el("div", "cr-card-h", "显式提交 / 重交"));
    submitCard.appendChild(el("div", "cr-note", "提交会上传作业包到服务端并登记正式提交。重交需在截止前，重交成功前旧版本与成绩仍有效。"));
    var subBtn = el("button", "cr-btn cr-primary", "提交作业");
    var subOut = el("div");

    function validateLocal() {
      if (!pkg.files.length) return "至少需要 1 个文件。";
      if (pkg.files.length > 20) return "文件数不能超过 20。";
      var edited = pkg.events.some(function (ev) { return ev && ev.type === "edit"; });
      var userTurns = pkg.dialogue.filter(function (m) { return m.role === "user" && m.content && m.content.trim(); }).length;
      if (!edited && userTurns < 2) return "需至少一次学生编辑（edit 事件）或两条追问。";
      return null;
    }

    subBtn.onclick = async function () {
      if (course.archived) { notify("warn", "课程已归档，不能提交。"); return; }
      clear(subOut);
      var localErr = validateLocal();
      if (localErr) { banner(subOut, "err", localErr); return; }
      var requestId = randId("sub");
      rcInput.value = requestId;
      var prevId = currentSubmission ? currentSubmission.attempt_id : "";
      subBtn.disabled = true;
      try {
        var r = await api("submit", {
          assignment_id: assignment.id,
          request_id: requestId,
          previous_id: prevId,
          package: { files: pkg.files, dialogue: pkg.dialogue, events: pkg.events }
        });
        banner(subOut, "ok", "提交成功，版本 #" + (r.submission && r.submission.attempt_number != null ? r.submission.attempt_number : "?") +
          "。request_id：" + requestId + "（请妥善保存用于回执查询）" + (r.replayed ? "（幂等重放，未重复记账）" : ""));
        await loadStatus();
      } catch (e) {
        banner(subOut, "err", "提交失败：" + (e && e.message ? e.message : e) + "。可用上述 request_id 查询回执后再决定是否重试。");
        banner(subOut, "info", "本次 request_id：" + requestId);
      } finally { subBtn.disabled = false; }
    };
    submitCard.appendChild(subBtn);
    submitCard.appendChild(subOut);
    root.appendChild(submitCard);

    await loadStatus();
  }

  /* ================= 入口 ================= */
  window.renderCourseReview = async function (ctx) {
    ctx = ctx || {};
    var root = ctx.root;
    if (!root) throw new Error("renderCourseReview 需要 root 元素");
    if (!ctx.api) throw new Error("renderCourseReview 需要 api 函数");
    try {
      if (ctx.teacher) await renderTeacher(ctx);
      else await renderStudent(ctx);
    } catch (e) {
      clear(root);
      root.className = "cr-root";
      banner(root, "err", "工作台加载失败：" + (e && e.message ? e.message : e));
      throw e;
    }
  };
})();
