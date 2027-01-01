(function () {
  "use strict";

  var API_PREFIX = (function () {
    var p = (window.location && window.location.pathname) || "";
    return p === "/app" || p.startsWith("/app/") ? "/app" : "";
  })();

  var TOKEN_KEY = "tp_hx_admin_token";
  var USER_KEY = "tp_hx_admin_user";

  var state = {
    token: getStoredToken(),
    username: getStoredUsername(),
    booting: false,
    bootError: "",
    activeNav: "overview",
    bootstrap: null,
    loginError: "",
    loginBusy: false,
    smtpBusy: false,
    smtpTestEmail: "",
    whitelistSearch: "",
    whitelistStatusFilter: "all",
    teacherSearch: "",
    teacherStatusFilter: "all",
    selectedTeacherId: null,
    teacherDetailTab: "classes",
    teacherDetailLoading: false,
    teacherDetailError: "",
    teacherDetailData: null,
    selectedClassId: null,
    classDetailLoading: false,
    classDetailError: "",
    classDetailData: null,
    classRosterSearch: "",
    classRosterStatusFilter: "all",
    appFilter: "pending",
    appSearch: "",
    modal: null,
    modalBusy: false
  };

  var MODEL_SHORT_MAP = {
    "deepseek-flash": "DeepSeek-V4.1-Flash",
    "deepseek-v4-pro": "DeepSeek-V4-Pro",
    "deepseek-v4.1-flash-1214": "DeepSeek-V4.1-Flash (1214)",
    "deepseek-v4.1-flash-1017": "DeepSeek-V4.1-Flash (1017)",
    "glm-5.4": "GLM-5.4",
    "glm-5.3": "GLM-5.3",
    "glm-5.3-flash": "GLM-5.3-Flash",
    "deepseek-chat": "DeepSeek-V4.1-Flash",
    "deepseek-reasoner": "DeepSeek-V4-Pro"
  };

  function getModelShort(modelId) {
    var key = String(modelId || "");
    return MODEL_SHORT_MAP[key] || key;
  }

  var FULL_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var BARE_DOMAIN_SUFFIX_MSG = "请输入完整邮箱地址（如 teacher@bjtu.edu.cn），不支持仅填 @域名后缀";

  function validateFullEmail(rawEmail) {
    var em = String(rawEmail || "").trim();
    if (!em) {
      return { valid: false, isBareSuffix: false, email: "", error: "请输入邮箱地址" };
    }
    if (em.charAt(0) === "@") {
      return { valid: false, isBareSuffix: true, email: em, error: BARE_DOMAIN_SUFFIX_MSG };
    }
    if (em.length > 120 || !FULL_EMAIL_RE.test(em)) {
      return { valid: false, isBareSuffix: false, email: em, error: BARE_DOMAIN_SUFFIX_MSG };
    }
    return { valid: true, isBareSuffix: false, email: em, error: "" };
  }

  function parseBatchWhitelistText(rawText) {
    var lines = String(rawText || "").split(/\r?\n/);
    var validItems = [];
    var invalidItems = [];
    var seen = {};
    var duplicateCount = 0;
    var nonEmptyLines = 0;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === "#") continue;
      nonEmptyLines += 1;
      var parts = line.split(/[,，\t]+/);
      var em = (parts[0] || "").trim();
      var pname = (parts[1] || "").trim();
      var pschool = (parts[2] || "").trim();
      var check = validateFullEmail(em);
      if (!check.valid) {
        invalidItems.push({
          lineNo: i + 1,
          raw: line,
          email: em,
          error: check.error
        });
        continue;
      }
      var norm = check.email.toLowerCase();
      if (seen[norm]) {
        duplicateCount += 1;
        continue;
      }
      seen[norm] = true;
      validItems.push({
        lineNo: i + 1,
        email: check.email,
        presetName: pname,
        presetSchool: pschool
      });
    }

    return {
      totalLines: nonEmptyLines,
      validItems: validItems,
      invalidItems: invalidItems,
      duplicateCount: duplicateCount
    };
  }

  /* ========================================================================
     基础工具与格式化
     ======================================================================== */
  function escapeHtml(val) {
    if (val === null || val === undefined) return "";
    return String(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toInt(val, fallback) {
    var raw = String(val === undefined || val === null ? "" : val).replace(/,/g, "").trim();
    if (!raw) return fallback !== undefined ? fallback : 0;
    var n = parseInt(raw, 10);
    return isNaN(n) ? (fallback !== undefined ? fallback : 0) : n;
  }

  function fmtNum(n) {
    var num = Number(n) || 0;
    return Math.round(num).toLocaleString("en-US");
  }

  function fmtCompact(n) {
    var num = Number(n) || 0;
    var abs = Math.abs(num);
    var sign = num < 0 ? "-" : "";
    if (abs >= 100000000) {
      var yi = abs / 100000000;
      return sign + (yi % 1 === 0 ? yi.toFixed(0) : yi.toFixed(2).replace(/\.?0+$/, "")) + " 亿";
    }
    if (abs >= 10000) {
      var wan = abs / 10000;
      return sign + (wan % 1 === 0 ? wan.toFixed(0) : wan.toFixed(1).replace(/\.0$/, "")) + " 万";
    }
    return fmtNum(num);
  }

  function fmtPct(part, total) {
    var t = Number(total) || 0;
    var p = Number(part) || 0;
    if (t <= 0) return "0.0%";
    return ((p / t) * 100).toFixed(1) + "%";
  }

  function fmtTime(val) {
    if (val === null || val === undefined || val === "") return "—";
    if (typeof val === "number" || /^\d+(\.\d+)?$/.test(String(val).trim())) {
      var num = Number(val);
      if (!isNaN(num) && num > 0) {
        var ms = num < 1e12 ? num * 1000 : num;
        var d = new Date(ms);
        if (!isNaN(d.getTime())) {
          var yyyy = d.getFullYear();
          var mm = String(d.getMonth() + 1).padStart(2, "0");
          var dd = String(d.getDate()).padStart(2, "0");
          var hh = String(d.getHours()).padStart(2, "0");
          var mi = String(d.getMinutes()).padStart(2, "0");
          return yyyy + "-" + mm + "-" + dd + " " + hh + ":" + mi;
        }
      }
    }
    return String(val);
  }

  function makeRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "hx-" + Date.now().toString(36) + "-" + Math.random().toString(16).slice(2, 10);
  }

  function getWorkbenchUrl() {
    return (API_PREFIX || "") + "/token-platform/";
  }

  function showToast(msg, type) {
    var container = document.getElementById("toast-root");
    if (!container) return;
    var el = document.createElement("div");
    el.className = "toast" + (type ? " is-" + type : "");
    el.textContent = String(msg || "");
    container.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3600);
  }

  /* ========================================================================
     Token 存储与 API 请求
     ======================================================================== */
  function purgeLegacyAdminLocalStorage() {
    try {
      if (window.localStorage) {
        window.localStorage.removeItem(TOKEN_KEY);
        window.localStorage.removeItem(USER_KEY);
      }
    } catch (e) {}
  }

  function getStoredToken() {
    purgeLegacyAdminLocalStorage();
    try {
      return (window.sessionStorage && window.sessionStorage.getItem(TOKEN_KEY)) || "";
    } catch (e) {
      return "";
    }
  }

  function getStoredUsername() {
    purgeLegacyAdminLocalStorage();
    try {
      return (window.sessionStorage && window.sessionStorage.getItem(USER_KEY)) || "";
    } catch (e) {
      return "";
    }
  }

  function saveAuthSession(token, username) {
    state.token = token || "";
    state.username = username || "admin";
    purgeLegacyAdminLocalStorage();
    try {
      if (window.sessionStorage) {
        if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
        else window.sessionStorage.removeItem(TOKEN_KEY);
        if (username) window.sessionStorage.setItem(USER_KEY, username);
        else window.sessionStorage.removeItem(USER_KEY);
      }
    } catch (e) {}
  }

  function clearDetailSelection() {
    state.selectedTeacherId = null;
    state.teacherDetailTab = "classes";
    state.teacherDetailLoading = false;
    state.teacherDetailError = "";
    state.teacherDetailData = null;
    state.selectedClassId = null;
    state.classDetailLoading = false;
    state.classDetailError = "";
    state.classDetailData = null;
    state.classRosterSearch = "";
    state.classRosterStatusFilter = "all";
  }

  function clearAuthSession() {
    state.token = "";
    state.username = "";
    state.bootstrap = null;
    state.modal = null;
    state.modalBusy = false;
    clearDetailSelection();
    purgeLegacyAdminLocalStorage();
    try {
      if (window.sessionStorage) {
        window.sessionStorage.removeItem(TOKEN_KEY);
        window.sessionStorage.removeItem(USER_KEY);
      }
    } catch (e) {}
  }

  function adminRequest(path, options) {
    var opts = options || {};
    var useAuth = opts.auth !== false;
    var url = API_PREFIX + path;
    var headers = {};
    if (opts.headers) {
      Object.keys(opts.headers).forEach(function (k) {
        headers[k] = opts.headers[k];
      });
    }
    var body = opts.body;
    if (body !== undefined && body !== null && typeof body !== "string") {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    if (useAuth) {
      var tok = state.token || getStoredToken();
      if (tok) headers.Authorization = "Bearer " + tok;
    }

    return fetch(url, {
      method: opts.method || "GET",
      headers: headers,
      body: body
    }).then(function (resp) {
      return resp.json().catch(function () {
        return {};
      }).then(function (data) {
        if (!resp.ok) {
          if (useAuth && (resp.status === 401 || resp.status === 403)) {
            clearAuthSession();
            render();
            if (!opts.silentAuthError) {
              showToast("管理员登录已失效或无权限，请重新登录", "warn");
            }
          }
          var msg = (data && (data.error || data.message)) || ("请求失败 (" + resp.status + ")");
          var err = new Error(msg);
          err.status = resp.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function loadBootstrap(silent, opts) {
    var options = opts || {};
    if (!state.token) {
      render();
      return Promise.resolve();
    }
    state.booting = !state.bootstrap || (!silent && !options.quiet);
    state.bootError = "";
    if (!silent && !options.quiet) render();
    return adminRequest("/api/tp/v1/admin/bootstrap").then(function (res) {
      state.bootstrap = normalizeBootstrap(res);
      state.booting = false;
      state.bootError = "";
      render();
      if (silent && !options.quietToast) showToast("数据已刷新", "success");
    }).catch(function (err) {
      state.booting = false;
      if (state.token) {
        state.bootError = err.message || "加载运营后台数据失败";
        render();
        showToast(state.bootError, "error");
      }
    });
  }

  function loadTeacherDetail(teacherId, silent, opts) {
    var options = opts || {};
    if (!state.token || !teacherId) return Promise.resolve();
    if (!silent) {
      state.teacherDetailLoading = true;
      state.teacherDetailError = "";
      render();
    }
    return adminRequest("/api/tp/v1/admin/teachers/" + encodeURIComponent(teacherId)).then(function (res) {
      if (String(state.selectedTeacherId) !== String(teacherId)) return;
      state.teacherDetailData = {
        teacher: (res && res.teacher) || null,
        classes: Array.isArray(res && res.classes) ? res.classes : [],
        ledgerLogs: Array.isArray(res && res.ledgerLogs) ? res.ledgerLogs : [],
        applications: Array.isArray(res && res.applications) ? res.applications : []
      };
      state.teacherDetailLoading = false;
      state.teacherDetailError = "";
      render();
      if (silent && !options.quietToast) showToast("教师详情已刷新", "success");
    }).catch(function (err) {
      if (String(state.selectedTeacherId) !== String(teacherId)) return;
      state.teacherDetailLoading = false;
      state.teacherDetailError = (err && err.message) || "加载教师详情失败";
      render();
      if (!options.quietToast) showToast(state.teacherDetailError, "error");
    });
  }

  function loadClassDetail(classId, silent, opts) {
    var options = opts || {};
    if (!state.token || !classId) return Promise.resolve();
    if (!silent) {
      state.classDetailLoading = true;
      state.classDetailError = "";
      render();
    }
    return adminRequest("/api/tp/v1/admin/classes/" + encodeURIComponent(classId)).then(function (res) {
      if (String(state.selectedClassId) !== String(classId)) return;
      var clsTeacher = (res && res.teacher) || null;
      if (clsTeacher && clsTeacher.id && !state.selectedTeacherId) {
        state.selectedTeacherId = clsTeacher.id;
      }
      state.classDetailData = {
        teacher: clsTeacher,
        classInfo: (res && res.classInfo) || null,
        roster: Array.isArray(res && res.roster) ? res.roster : []
      };
      state.classDetailLoading = false;
      state.classDetailError = "";
      render();
      if (silent && !options.quietToast) showToast("课程与学生明细已刷新", "success");
    }).catch(function (err) {
      if (String(state.selectedClassId) !== String(classId)) return;
      state.classDetailLoading = false;
      state.classDetailError = (err && err.message) || "加载课程与学生明细失败";
      render();
      if (!options.quietToast) showToast(state.classDetailError, "error");
    });
  }

  function normalizeBootstrap(res) {
    var d = res || {};
    var ov = d.overview || {};
    var smtp = d.smtpStatus || {};
    return {
      overview: {
        totalWhitelist: Number(ov.totalWhitelist || 0),
        totalTeachers: Number(ov.totalTeachers || 0),
        activeTeachers: Number(ov.activeTeachers || 0),
        activeClasses: Number(ov.activeClasses || 0),
        archivedClasses: Number(ov.archivedClasses || 0),
        claimedStudents: Number(ov.claimedStudents || 0),
        totalGrantedQuota: Number(ov.totalGrantedQuota || 0),
        activeAllocatedQuota: Number(ov.activeAllocatedQuota || 0),
        totalConsumedTokens: Number(ov.totalConsumedTokens || 0),
        todayConsumedTokens: Number(ov.todayConsumedTokens || 0),
        poolAvailableTotal: Number(ov.poolAvailableTotal || 0)
      },
      smtpStatus: {
        configured: Boolean(smtp.configured),
        provider: smtp.provider || "",
        tlsMode: smtp.tlsMode || "",
        hostMasked: smtp.hostMasked || "未配置",
        fromMasked: smtp.fromMasked || "未配置",
        port: smtp.port || "—"
      },
      whitelist: Array.isArray(d.whitelist) ? d.whitelist : [],
      teachers: Array.isArray(d.teachers) ? d.teachers : [],
      applications: Array.isArray(d.applications) ? d.applications : []
    };
  }

  function getData() {
    return state.bootstrap || normalizeBootstrap({});
  }

  function getPendingApplicationsCount() {
    return getData().applications.filter(function (a) {
      return a.status === "pending";
    }).length;
  }

  /* ========================================================================
     登录视图
     ======================================================================== */
  function renderLoginView() {
    var workbenchUrl = escapeHtml(getWorkbenchUrl());
    var errHtml = state.loginError
      ? '<div class="inline-error-box">' + escapeHtml(state.loginError) + "</div>"
      : "";

    return (
      '<div class="auth-shell">' +
        '<div class="auth-center">' +
          '<div class="auth-card">' +
            '<div class="auth-brand-row">' +
              '<div class="auth-brand-icon admin-brand-mark">浣</div>' +
              '<div>' +
                '<div class="flex-row" style="gap:8px;">' +
                  '<h1 class="auth-title">浣溪运营管理后台</h1>' +
                  '<span class="admin-console-tag">总控端</span>' +
                "</div>" +
                '<div class="auth-subtitle">课程算力管理平台 · 教师白名单、算力授信与扩容审批中心</div>' +
              "</div>" +
            "</div>" +
            '<form id="admin-login-form" autocomplete="on">' +
              '<div class="form-field">' +
                '<label class="form-label" for="admin-username">管理员账号 <span class="required-mark">*</span></label>' +
                '<input class="form-input" id="admin-username" name="username" type="text" placeholder="请输入平台管理员用户名" value="' + escapeHtml(state.username || "") + '" required>' +
              "</div>" +
              '<div class="form-field">' +
                '<label class="form-label" for="admin-password">登录密码 <span class="required-mark">*</span></label>' +
                '<input class="form-input" id="admin-password" name="password" type="password" placeholder="请输入管理员密码" required>' +
              "</div>" +
              errHtml +
              '<div style="margin-top:16px;">' +
                '<button type="submit" class="btn btn-primary btn-lg btn-block" ' + (state.loginBusy ? "disabled" : "") + '>' +
                  (state.loginBusy ? "正在验证身份..." : "登录运营管理后台") +
                "</button>" +
              "</div>" +
            "</form>" +
            '<div class="auth-footer-link">' +
              '<span>仅限浣溪平台管理员账号登录</span>' +
              '<a href="' + workbenchUrl + '" target="_blank" rel="noopener">打开教师/学生工作台 ↗</a>' +
            "</div>" +
          "</div>" +
        "</div>" +
        '<div class="subtle-watermark-footer">课程算力管理平台 · 浣溪运营总控端</div>' +
      "</div>"
    );
  }

  /* ========================================================================
     主框架与侧边栏
     ======================================================================== */
  function renderSidebar() {
    var data = getData();
    var pendingCount = getPendingApplicationsCount();
    var whitelistCount = data.whitelist.length;
    var teacherCount = data.teachers.length;
    var workbenchUrl = escapeHtml(getWorkbenchUrl());

    return (
      '<aside class="teacher-sidebar">' +
        '<div class="sidebar-brand">' +
          '<div class="sidebar-brand-mark admin-brand-mark">浣</div>' +
          '<div>' +
            '<div class="sidebar-brand-title">课程算力管理平台</div>' +
            '<div class="sidebar-brand-sub">浣溪运营总控端</div>' +
          "</div>" +
        "</div>" +

        '<div class="teacher-profile-box">' +
          '<div class="teacher-profile-top">' +
            '<span class="teacher-profile-name">' + escapeHtml(state.username || "admin") + "</span>" +
            '<span class="teacher-profile-role">平台总控</span>' +
          "</div>" +
          '<div class="teacher-profile-school">platform_admin · 教师白名单与额度管理</div>' +
          '<div class="teacher-profile-trial">' +
            '<span>待审扩容</span>' +
            '<strong class="mono ' + (pendingCount > 0 ? "text-amber" : "text-muted") + '">' + pendingCount + " 笔</strong>" +
          "</div>" +
        "</div>" +

        '<nav class="sidebar-nav">' +
          '<div class="nav-section-title">运营总控模块</div>' +
          '<button type="button" class="nav-item ' + (state.activeNav === "overview" ? "active" : "") + '" data-nav="overview">' +
            '<span class="nav-item-label">全局算力大盘</span>' +
          "</button>" +
          '<button type="button" class="nav-item ' + (state.activeNav === "admission" ? "active" : "") + '" data-nav="admission">' +
            '<span class="nav-item-label">邮箱白名单</span>' +
            '<span class="nav-badge mono">' + whitelistCount + "</span>" +
          "</button>" +
          '<button type="button" class="nav-item ' + (state.activeNav === "teachers" ? "active" : "") + '" data-nav="teachers">' +
            '<span class="nav-item-label">教师台账与发放 Token</span>' +
            '<span class="nav-badge mono">' + teacherCount + "</span>" +
          "</button>" +
          '<button type="button" class="nav-item ' + (state.activeNav === "applications" ? "active" : "") + '" data-nav="applications">' +
            '<span class="nav-item-label">扩容申请审批</span>' +
            (pendingCount > 0
              ? '<span class="nav-badge is-warn mono">' + pendingCount + "</span>"
              : '<span class="nav-badge mono">' + data.applications.length + "</span>") +
          "</button>" +
        "</nav>" +

        '<div class="sidebar-bottom">' +
          '<a class="sidebar-workbench-link" href="' + workbenchUrl + '" target="_blank" rel="noopener">教师/学生工作台 ↗</a>' +
          '<button type="button" class="btn btn-ghost btn-sm btn-block" data-action="logout">退出总控登录</button>' +
        "</div>" +
      "</aside>"
    );
  }

  function renderPageHeader(title, subtitle, extraActionsHtml) {
    return (
      '<div class="page-header">' +
        '<div class="page-header-left">' +
          '<h1 class="page-title">' + escapeHtml(title) + "</h1>" +
          '<p class="page-subtitle">' + escapeHtml(subtitle) + "</p>" +
        "</div>" +
        '<div class="page-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="refresh-data" ' + (state.booting ? "disabled" : "") + '>↻ 刷新数据</button>' +
          (extraActionsHtml || "") +
        "</div>" +
      "</div>"
    );
  }

  /* ========================================================================
     模块 1：全局算力大盘 (overview)
     ======================================================================== */
  function renderOverviewPage() {
    var data = getData();
    var ov = data.overview;
    var smtp = data.smtpStatus;
    var pendingCount = getPendingApplicationsCount();

    var pendingBanner = pendingCount > 0
      ? (
        '<div class="admin-alert-banner">' +
          '<div class="admin-alert-text">' +
            '当前有 <strong class="mono">' + pendingCount + '</strong> 笔教师算力扩容申请待审批，及时审批后额度将立即计入教师总池。' +
          "</div>" +
          '<button type="button" class="btn btn-primary btn-sm" data-action="goto-pending-apps">立即前往审批 →</button>' +
        "</div>"
      )
      : "";

    var isResend = smtp.provider === "resend";
    var smtpBadge = smtp.configured
      ? '<span class="status-pill is-active">' + (isResend ? "已就绪 · Resend API" : "已就绪") + "</span>"
      : '<span class="status-pill is-warn">未配置</span>';

    var smtpGuideHtml = !smtp.configured
      ? (
        '<div class="smtp-guide-box">' +
          '<div><strong>当前未检测到完整邮件通道环境变量配置</strong>，邮件验证码与测试发送将不可用。请在服务运行环境中优先配置 Resend API 或传统 SMTP 变量后重启服务：</div>' +
          '<code class="smtp-env-code mono">RESEND_API_KEY / RESEND_FROM（或 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD / SMTP_FROM）</code>' +
        "</div>"
      )
      : "";

    var whitelistTotal = data.whitelist.length;
    var activeWhitelistCount = data.whitelist.filter(function (w) {
      return w.status !== "disabled";
    }).length;

    var kpiHtml =
      '<div class="admin-kpi-grid">' +
        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>累计授信总额</span><span class="text-xs text-faint">算力池</span></div>' +
          '<div class="kpi-value mono">' + escapeHtml(fmtCompact(ov.totalGrantedQuota)) + "</div>" +
          '<div class="kpi-sub">可用算力池余量 <span class="mono fw-600 text-emerald">' + escapeHtml(fmtCompact(ov.poolAvailableTotal)) + '</span>（' + escapeHtml(fmtPct(ov.poolAvailableTotal, ov.totalGrantedQuota)) + "）</div>" +
        "</div>" +

        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>在授班级总配额</span><span class="text-xs text-faint">实耗统计</span></div>' +
          '<div class="kpi-value mono text-primary">' + escapeHtml(fmtCompact(ov.activeAllocatedQuota)) + "</div>" +
          '<div class="kpi-sub">学生真实消耗 <span class="mono fw-600">' + escapeHtml(fmtCompact(ov.totalConsumedTokens)) + '</span> · 今日 <span class="mono fw-600 text-emerald">' + escapeHtml(fmtCompact(ov.todayConsumedTokens)) + "</span></div>" +
        "</div>" +

        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>注册教师与开课班级</span><span class="text-xs text-faint">平台规模</span></div>' +
          '<div class="kpi-value mono">' + fmtNum(ov.activeTeachers) + ' <span class="text-sm text-muted fw-500">/ ' + fmtNum(ov.totalTeachers) + " 活跃教师</span></div>" +
          '<div class="kpi-sub">在开 <span class="mono fw-600">' + fmtNum(ov.activeClasses) + '</span> / 结课 <span class="mono">' + fmtNum(ov.archivedClasses) + '</span> 班 · 已认领学生 <span class="mono fw-600">' + fmtNum(ov.claimedStudents) + "</span> 人</div>" +
        "</div>" +

        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>教师邮箱白名单</span><span class="text-xs text-faint">准入 & 审批</span></div>' +
          '<div class="kpi-value mono">' + fmtNum(whitelistTotal) + ' <span class="text-sm text-muted fw-500">条</span></div>' +
          '<div class="kpi-sub">启用中 <span class="mono fw-600">' + fmtNum(activeWhitelistCount) + '</span> 条 · 待审批扩容 <span class="mono fw-600 ' + (pendingCount > 0 ? "text-amber" : "") + '">' + fmtNum(pendingCount) + "</span> 笔</div>" +
        "</div>" +
      "</div>";

    var smtpHostLabel = isResend ? "发信通道" : "发件服务器 (Host)";
    var smtpHostVal = isResend ? "Resend API (api.resend.com)" : smtp.hostMasked;
    var smtpPortLabel = isResend ? "传输协议" : "SMTP 端口";
    var smtpPortVal = isResend ? "HTTPS (443)" : String(smtp.port || "—");

    var smtpCardHtml =
      '<div class="card">' +
        '<div class="card-header">' +
          '<div>' +
            '<div class="card-title">邮件验证码通道状态与自检</div>' +
            '<div class="card-sub">用于教师/学生注册及找回密码邮箱验证码投递' + (smtp.configured && isResend ? " · 当前使用 Resend API" : "") + "</div>" +
          "</div>" +
          smtpBadge +
        "</div>" +
        '<div class="card-padded">' +
          '<div class="smtp-kv-grid">' +
            '<div class="smtp-kv-box">' +
              '<div class="smtp-kv-label">' + escapeHtml(smtpHostLabel) + "</div>" +
              '<div class="smtp-kv-val mono" title="' + escapeHtml(smtpHostVal) + '">' + escapeHtml(smtpHostVal) + "</div>" +
            "</div>" +
            '<div class="smtp-kv-box">' +
              '<div class="smtp-kv-label">' + escapeHtml(smtpPortLabel) + "</div>" +
              '<div class="smtp-kv-val mono">' + escapeHtml(smtpPortVal) + "</div>" +
            "</div>" +
            '<div class="smtp-kv-box">' +
              '<div class="smtp-kv-label">发件人 (From)</div>' +
              '<div class="smtp-kv-val mono" title="' + escapeHtml(smtp.fromMasked) + '">' + escapeHtml(smtp.fromMasked) + "</div>" +
            "</div>" +
          "</div>" +
          smtpGuideHtml +
          '<form id="smtp-test-form" class="smtp-test-row">' +
            '<input type="email" id="smtp-test-email" class="form-input" placeholder="例如：ops-verify@bjtu.edu.cn" value="' + escapeHtml(state.smtpTestEmail) + '" required>' +
            '<button type="submit" class="btn btn-primary" ' + (state.smtpBusy ? "disabled" : "") + '>' +
              (state.smtpBusy ? "正在发送..." : "发送测试验证码邮件") +
            "</button>" +
          "</form>" +
        "</div>" +
      "</div>";

    var quickActionsCardHtml =
      '<div class="card">' +
        '<div class="card-header">' +
          '<div>' +
            '<div class="card-title">快捷操作</div>' +
            '<div class="card-sub">快速维护教师邮箱白名单、发放算力额度与审批扩容</div>' +
          "</div>" +
        "</div>" +
        '<div class="card-padded">' +
          '<div class="quick-actions-list">' +
            '<div class="quick-action-item">' +
              '<div>' +
                '<div class="quick-action-title">+ 添加白名单邮箱</div>' +
                '<div class="quick-action-desc">添加完整教师邮箱以开通教师账号注册准入权限</div>' +
              "</div>" +
              '<button type="button" class="btn btn-soft-primary btn-sm" data-action="quick-add-whitelist">+ 添加邮箱</button>' +
            "</div>" +
            '<div class="quick-action-item">' +
              '<div>' +
                '<div class="quick-action-title">批量导入白名单邮箱</div>' +
                '<div class="quick-action-desc">按行粘贴多个完整邮箱及预设姓名、学校信息一次导入</div>' +
              "</div>" +
              '<button type="button" class="btn btn-soft-primary btn-sm" data-action="quick-batch-whitelist">批量导入</button>' +
            "</div>" +
            '<div class="quick-action-item">' +
              '<div>' +
                '<div class="quick-action-title">给教师发放额度</div>' +
                '<div class="quick-action-desc">查看教师算力台账，支持主动给教师发放 Token 及停用/恢复账号</div>' +
              "</div>" +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="quick-goto-teachers">进入台账 →</button>' +
            "</div>" +
            '<div class="quick-action-item">' +
              '<div>' +
                '<div class="quick-action-title">查看待审批扩容</div>' +
                '<div class="quick-action-desc">' + (pendingCount > 0 ? ('当前有 <span class="mono fw-600 text-amber">' + pendingCount + "</span> 笔待审申请，审批后立即计入总池") : "审核教师算力扩容申请与历史审批记录") + "</div>" +
              "</div>" +
              '<button type="button" class="btn ' + (pendingCount > 0 ? "btn-primary" : "btn-secondary") + ' btn-sm" data-action="goto-pending-apps">审批队列 (' + pendingCount + ")</button>" +
            "</div>" +
          "</div>" +
        "</div>" +
      "</div>";

    return (
      renderPageHeader(
        "全局算力大盘",
        "实时监控全平台算力授信、在开班级占用、真实消耗与邮件验证码通道状态"
      ) +
      pendingBanner +
      kpiHtml +
      '<div class="admin-overview-grid">' +
        smtpCardHtml +
        quickActionsCardHtml +
      "</div>"
    );
  }

  /* ========================================================================
     模块 2：教师邮箱白名单 (admission)
     ======================================================================== */
  function filterWhitelist() {
    var list = getData().whitelist;
    var q = state.whitelistSearch.trim().toLowerCase();
    return list.filter(function (item) {
      if (state.whitelistStatusFilter === "active" && item.status === "disabled") return false;
      if (state.whitelistStatusFilter === "disabled" && item.status !== "disabled") return false;
      if (!q) return true;
      return (
        String(item.email || "").toLowerCase().indexOf(q) >= 0 ||
        String(item.presetName || "").toLowerCase().indexOf(q) >= 0 ||
        String(item.presetSchool || "").toLowerCase().indexOf(q) >= 0 ||
        String(item.note || "").toLowerCase().indexOf(q) >= 0
      );
    });
  }

  function renderWhitelistTableBody() {
    var rows = filterWhitelist();
    if (!rows.length) {
      return (
        '<div class="table-empty">' +
          (getData().whitelist.length
            ? "未找到匹配的教师白名单邮箱记录，请调整搜索或状态筛选条件。"
            : "暂无教师邮箱白名单，点击右上角「+ 添加白名单邮箱」或「批量导入邮箱」开始配置。") +
        "</div>"
      );
    }

    var trs = rows.map(function (item) {
      var isDisabled = item.status === "disabled";
      var regStatusHtml = item.isRegistered
        ? '<span class="status-pill is-active">已注册激活</span>' +
          (item.activatedAt ? '<div class="td-sub mono">' + escapeHtml(fmtTime(item.activatedAt)) + "</div>" : "")
        : '<span class="status-pill is-pending">待注册</span>';

      var accessStatusHtml = isDisabled
        ? '<span class="status-pill is-paused">已停用</span>'
        : '<span class="status-pill is-active">启用中</span>';

      var metaParts = [];
      if (item.presetName) metaParts.push(item.presetName);
      if (item.presetSchool) metaParts.push(item.presetSchool);
      var metaMain = metaParts.length ? metaParts.join(" · ") : "—";

      var toggleLabel = isDisabled ? "启用" : "停用";
      var toggleCls = isDisabled ? "btn-soft-success" : "btn-danger-outline";

      return (
        "<tr>" +
          '<td><span class="mono fw-600 text-ink">' + escapeHtml(item.email) + "</span></td>" +
          "<td>" +
            '<div class="td-main">' + escapeHtml(metaMain) + "</div>" +
            (item.note ? '<div class="td-sub">' + escapeHtml(item.note) + "</div>" : "") +
          "</td>" +
          '<td class="col-status">' + regStatusHtml + "</td>" +
          '<td class="col-status">' + accessStatusHtml + "</td>" +
          '<td class="col-actions">' +
            '<div class="row-actions">' +
              '<button type="button" class="btn btn-secondary btn-xs" data-action="edit-whitelist" data-id="' + escapeHtml(item.id) + '">编辑</button>' +
              '<button type="button" class="btn ' + toggleCls + ' btn-xs" data-action="toggle-whitelist" data-id="' + escapeHtml(item.id) + '">' + toggleLabel + "</button>" +
              '<button type="button" class="btn btn-danger-ghost btn-xs" data-action="delete-whitelist" data-id="' + escapeHtml(item.id) + '">删除</button>' +
            "</div>" +
          "</td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="table-scroll">' +
        '<table class="data-table">' +
          "<thead>" +
            "<tr>" +
              "<th>白名单邮箱</th>" +
              "<th>教师信息 / 备注</th>" +
              "<th>注册状态</th>" +
              "<th>准入状态</th>" +
              '<th class="col-actions">操作</th>' +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function renderAdmissionPage() {
    return (
      renderPageHeader(
        "教师邮箱白名单",
        "统一维护可注册教师账号的完整邮箱白名单与准入状态"
      ) +
      '<div class="notice-banner is-info" style="line-height:1.55;">' +
        "仅限加入白名单的邮箱可注册教师账号（支持教育邮箱或 163/QQ/企业邮箱等任意完整邮箱地址）；学生端仅校验任课教师导入的班级名单 + 邮箱验证码，无需在此逐个添加学生邮箱。" +
      "</div>" +
      '<div class="table-card">' +
        '<div class="whitelist-card-toolbar">' +
          '<div class="toolbar-left">' +
            '<div class="search-input-wrap search-input-wide">' +
              '<input type="search" id="whitelist-search-input" class="form-input search-input" placeholder="搜索邮箱、姓名、学校或备注..." value="' + escapeHtml(state.whitelistSearch) + '">' +
            "</div>" +
            '<select id="whitelist-status-filter" class="form-select toolbar-select" aria-label="准入状态筛选">' +
              '<option value="all"' + (state.whitelistStatusFilter === "all" ? " selected" : "") + ">全部状态</option>" +
              '<option value="active"' + (state.whitelistStatusFilter === "active" ? " selected" : "") + ">启用中</option>" +
              '<option value="disabled"' + (state.whitelistStatusFilter === "disabled" ? " selected" : "") + ">已停用</option>" +
            "</select>" +
          "</div>" +
          '<div class="toolbar-right">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="open-batch-whitelist">批量导入邮箱</button>' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="open-add-whitelist">+ 添加白名单邮箱</button>' +
          "</div>" +
        "</div>" +
        '<div id="whitelist-table-wrap">' + renderWhitelistTableBody() + "</div>" +
      "</div>"
    );
  }

  /* ========================================================================
     模块 3：教师台账与发放 Token (teachers)
     ======================================================================== */
  function filterTeachers() {
    var list = getData().teachers;
    var q = state.teacherSearch.trim().toLowerCase();
    return list.filter(function (t) {
      if (state.teacherStatusFilter !== "all" && t.status !== state.teacherStatusFilter) return false;
      if (!q) return true;
      return (
        String(t.name || "").toLowerCase().indexOf(q) >= 0 ||
        String(t.school || "").toLowerCase().indexOf(q) >= 0 ||
        String(t.email || "").toLowerCase().indexOf(q) >= 0 ||
        String(t.title || "").toLowerCase().indexOf(q) >= 0
      );
    });
  }

  function renderTeachersTableBody() {
    var rows = filterTeachers();
    if (!rows.length) {
      return (
        '<div class="table-empty">' +
          (getData().teachers.length
            ? "未找到匹配的教师记录，请调整搜索关键词或状态筛选。"
            : "暂无已注册教师。") +
        "</div>"
      );
    }

    var trs = rows.map(function (t) {
      var isActive = t.status !== "disabled";
      var statusPill = isActive
        ? '<span class="status-pill is-active">正常</span>'
        : '<span class="status-pill is-paused">已停用</span>';
      var toggleLabel = isActive ? "停用账号" : "恢复账号";
      var toggleCls = isActive ? "btn-danger-outline" : "btn-soft-success";

      return (
        "<tr>" +
          "<td>" +
            '<div class="td-main">' +
              '<button type="button" class="admin-inline-link" data-action="open-teacher-detail" data-id="' + escapeHtml(t.id) + '">' + escapeHtml(t.name) + "</button>" +
              (t.title ? ' <span class="text-muted fw-500">· ' + escapeHtml(t.title) + "</span>" : "") +
            "</div>" +
            '<div class="td-sub">' + escapeHtml(t.school || "未填写学校") + ' · <span class="mono">' + escapeHtml(t.email) + "</span></div>" +
          "</td>" +
          '<td class="col-status">' + statusPill + "</td>" +
          '<td class="col-nowrap col-clickable" data-action="open-teacher-detail" data-id="' + escapeHtml(t.id) + '" title="点击查看教师详情与名下班级">' +
            '<div class="mono fw-500">在开 ' + fmtNum(t.activeClassCount) + " / 共 " + fmtNum(t.classCount) + " 班</div>" +
            '<div class="td-sub mono">学生 ' + fmtNum(t.studentCount) + " 人</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono fw-600">' + escapeHtml(fmtCompact(t.grantedTotal)) + "</div>" +
            '<div class="td-sub mono">' + escapeHtml(fmtNum(t.grantedTotal)) + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono text-primary fw-600">' + escapeHtml(fmtCompact(t.activeAllocated)) + "</div>" +
            '<div class="td-sub mono">' + escapeHtml(fmtNum(t.activeAllocated)) + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono">' + escapeHtml(fmtCompact(t.realConsumedTotal)) + "</div>" +
            '<div class="td-sub mono">' + (Number(t.archivedConsumed) > 0 ? "含归档 " + escapeHtml(fmtCompact(t.archivedConsumed)) : escapeHtml(fmtNum(t.realConsumedTotal))) + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono fw-700 ' + (Number(t.poolAvailable) > 0 ? "text-emerald" : "text-muted") + '">' + escapeHtml(fmtCompact(t.poolAvailable)) + "</div>" +
            '<div class="td-sub mono">' + escapeHtml(fmtNum(t.poolAvailable)) + "</div>" +
          "</td>" +
          '<td class="col-actions">' +
            '<div class="row-actions">' +
              '<button type="button" class="btn btn-secondary btn-xs" data-action="open-teacher-detail" data-id="' + escapeHtml(t.id) + '">查看详情</button>' +
              (isActive
                ? '<button type="button" class="btn btn-primary btn-xs" data-action="open-grant-teacher" data-id="' + escapeHtml(t.id) + '">发放 Token</button>'
                : "") +
              '<button type="button" class="btn ' + toggleCls + ' btn-xs" data-action="open-toggle-teacher" data-id="' + escapeHtml(t.id) + '">' + toggleLabel + "</button>" +
            "</div>" +
          "</td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="table-scroll">' +
        '<table class="data-table">' +
          "<thead>" +
            "<tr>" +
              "<th>教师信息</th>" +
              "<th>账号状态</th>" +
              "<th>开班 / 学生数</th>" +
              "<th>累计获批总额</th>" +
              "<th>在开班占用</th>" +
              "<th>累计实际消耗</th>" +
              "<th>当前总池可用余额</th>" +
              '<th class="col-actions">操作</th>' +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function renderTeachersPage() {
    var list = getData().teachers;
    var activeCount = list.filter(function (t) { return t.status !== "disabled"; }).length;
    var disabledCount = list.length - activeCount;

    return (
      renderPageHeader(
        "教师台账与发放 Token",
        "检索全平台注册教师算力总池账本，支持主动给教师发放 Token 及停用/恢复账号"
      ) +
      '<div class="section-toolbar">' +
        '<div class="toolbar-left">' +
          '<div class="search-input-wrap search-input-wide">' +
            '<input type="search" id="teacher-search-input" class="form-input search-input" placeholder="按教师姓名 / 学校 / 邮箱筛选..." value="' + escapeHtml(state.teacherSearch) + '">' +
          "</div>" +
          '<div class="filter-pills">' +
            '<button type="button" class="filter-pill ' + (state.teacherStatusFilter === "all" ? "active" : "") + '" data-action="teacher-filter" data-val="all">全部 <span class="mono">(' + list.length + ")</span></button>" +
            '<button type="button" class="filter-pill ' + (state.teacherStatusFilter === "active" ? "active" : "") + '" data-action="teacher-filter" data-val="active">正常 <span class="mono">(' + activeCount + ")</span></button>" +
            '<button type="button" class="filter-pill ' + (state.teacherStatusFilter === "disabled" ? "active" : "") + '" data-action="teacher-filter" data-val="disabled">已停用 <span class="mono">(' + disabledCount + ")</span></button>" +
          "</div>" +
        "</div>" +
      "</div>" +
      '<div class="table-card" id="teachers-table-wrap">' + renderTeachersTableBody() + "</div>"
    );
  }

  function renderModelTagsHtml(models, isWide) {
    var list = Array.isArray(models) ? models : [];
    if (!list.length) return '<span class="text-xs text-muted">—</span>';
    return (
      '<div class="model-tags-wrap' + (isWide ? " is-wide" : "") + '">' +
        list.map(function (m) {
          return '<span class="model-tag">' + escapeHtml(getModelShort(m)) + "</span>";
        }).join("") +
      "</div>"
    );
  }

  /* ========================================================================
     模块 3B：教师详情钻取视图 (Teacher Detail)
     ======================================================================== */
  function renderTeacherDetailClassesTable(classes, teacherId) {
    if (!classes.length) {
      return '<div class="table-empty">该教师名下暂无课程与教学班级。</div>';
    }

    var trs = classes.map(function (cls) {
      var isArchived = cls.lifecycle === "archived";
      var lifecyclePill = isArchived
        ? '<span class="status-pill is-pending">已结课归档</span>'
        : '<span class="status-pill is-active">开课中</span>';
      var classMeta = [cls.className, cls.termLabel].filter(Boolean).join(" · ");
      var quotaSub = isArchived
        ? ('已结课回收 <span class="text-emerald fw-600">+' + escapeHtml(fmtCompact(cls.reclaimedOnArchive)) + "</span>")
        : ("今日消耗 " + escapeHtml(fmtCompact(cls.todayConsumed)));

      return (
        "<tr>" +
          "<td>" +
            '<div class="td-main">' + escapeHtml(cls.courseName || "未命名课程") + "</div>" +
            '<div class="td-sub">' + escapeHtml(classMeta || "—") + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="flex-row" style="gap:6px;">' +
              lifecyclePill +
              '<span class="claim-code-pill mono">' + escapeHtml(cls.claimCode || "—") + "</span>" +
            "</div>" +
          "</td>" +
          "<td>" + renderModelTagsHtml(cls.allowedModels, false) + "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono fw-600">已认领 ' + fmtNum(cls.claimedCount) + " / 共 " + fmtNum(cls.studentCount) + " 人</div>" +
            '<div class="td-sub mono">活跃 ' + fmtNum(cls.activeMemberCount) + " · 待认领 " + fmtNum(cls.pendingCount) + " · 已暂停 " + fmtNum(cls.pausedCount) + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono fw-600">' + escapeHtml(fmtCompact(cls.consumedTotal)) + ' <span class="text-muted fw-500">/ ' + escapeHtml(fmtCompact(cls.allocatedTotal)) + "</span></div>" +
            '<div class="td-sub mono">' + quotaSub + "</div>" +
          "</td>" +
          '<td class="col-actions">' +
            '<button type="button" class="btn btn-soft-primary btn-xs" data-action="open-class-detail" data-class-id="' + escapeHtml(cls.id) + '" data-teacher-id="' + escapeHtml(teacherId) + '">查看课程学生 →</button>' +
          "</td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="table-scroll">' +
        '<table class="data-table">' +
          "<thead>" +
            "<tr>" +
              "<th>课程与班级</th>" +
              "<th>状态 / 认领码</th>" +
              "<th>允许模型</th>" +
              "<th>学生认领</th>" +
              "<th>班级配额与消耗</th>" +
              '<th class="col-actions">操作</th>' +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function renderTeacherDetailLedgerTable(logs) {
    if (!logs.length) {
      return '<div class="table-empty">暂无该教师的算力总池变动流水记录。</div>';
    }

    var trs = logs.map(function (log) {
      var delta = Number(log.deltaTokens || 0);
      var deltaCls = delta > 0 ? "ledger-delta-pos" : delta < 0 ? "ledger-delta-neg" : "ledger-delta-zero";
      var deltaPrefix = delta > 0 ? "+" : delta < 0 ? "-" : "";
      var deltaAbs = Math.abs(delta);
      var targetParts = [log.className, log.targetSummary].filter(Boolean);

      return (
        "<tr>" +
          '<td class="col-nowrap"><span class="mono text-xs">' + escapeHtml(fmtTime(log.createdAt)) + "</span></td>" +
          '<td class="col-nowrap"><span class="status-pill ' + (delta > 0 ? "is-income-grant" : delta < 0 ? "is-expense" : "is-pending") + '">' + escapeHtml(log.typeLabel || log.entryType || "变动") + "</span></td>" +
          "<td>" +
            '<div class="td-main">' + escapeHtml(targetParts.length ? targetParts.join(" · ") : "教师算力总池") + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono ' + deltaCls + '">' + deltaPrefix + escapeHtml(fmtCompact(deltaAbs)) + "</div>" +
            '<div class="td-sub mono">' + deltaPrefix + escapeHtml(fmtNum(deltaAbs)) + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' + escapeHtml(log.operatorName || "系统") + "</td>" +
          '<td><div class="app-reason-cell">' + escapeHtml(log.note || "—") + "</div></td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="table-scroll">' +
        '<table class="data-table">' +
          "<thead>" +
            "<tr>" +
              "<th>时间</th>" +
              "<th>变动类型</th>" +
              "<th>对象 / 班级</th>" +
              "<th>变动额度</th>" +
              "<th>操作人</th>" +
              "<th>备注</th>" +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function renderTeacherDetailAppsTable(apps) {
    if (!apps.length) {
      return '<div class="table-empty">该教师暂无扩容申请记录。</div>';
    }

    var trs = apps.map(function (app) {
      var statusPill = app.status === "pending"
        ? '<span class="status-pill is-warn">待审批</span>'
        : app.status === "approved"
          ? '<span class="status-pill is-approved">已通过</span>'
          : '<span class="status-pill is-paused">已驳回</span>';

      var approvedHtml = app.status === "approved" && app.approvedTokens !== null && app.approvedTokens !== undefined
        ? ('<div class="mono fw-600 text-emerald">+' + escapeHtml(fmtCompact(app.approvedTokens)) + '</div><div class="td-sub mono">+' + escapeHtml(fmtNum(app.approvedTokens)) + "</div>")
        : app.status === "rejected"
          ? '<span class="text-xs text-muted">0（已驳回）</span>'
          : '<span class="text-xs text-muted">待审批</span>';

      return (
        "<tr>" +
          '<td class="col-nowrap">' +
            '<div class="mono text-xs">' + escapeHtml(fmtTime(app.createdAt)) + "</div>" +
            (app.reviewedAt ? '<div class="td-sub mono">审于 ' + escapeHtml(fmtTime(app.reviewedAt)) + "</div>" : "") +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono fw-600 text-primary">+' + escapeHtml(fmtCompact(app.requestedTokens)) + "</div>" +
            '<div class="td-sub mono">+' + escapeHtml(fmtNum(app.requestedTokens)) + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' + approvedHtml + "</td>" +
          '<td><div class="app-reason-cell">' + escapeHtml(app.reason || "—") + "</div></td>" +
          '<td class="col-status">' + statusPill + "</td>" +
          '<td><div class="app-reason-cell">' + escapeHtml(app.reviewNote || "—") + "</div></td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="table-scroll">' +
        '<table class="data-table">' +
          "<thead>" +
            "<tr>" +
              "<th>申请时间</th>" +
              "<th>申请额度</th>" +
              "<th>实际批复</th>" +
              "<th>申请说明</th>" +
              "<th>审批状态</th>" +
              "<th>审批备注</th>" +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function renderTeacherDetailPage() {
    var cachedTeacher = findTeacherById(state.selectedTeacherId);
    var teacherNameHint = (state.teacherDetailData && state.teacherDetailData.teacher && state.teacherDetailData.teacher.name) ||
      (cachedTeacher && cachedTeacher.name) ||
      "教师详情";

    var breadcrumbHtml =
      '<div class="admin-breadcrumb-bar">' +
        '<button type="button" class="breadcrumb-back" data-action="back-to-teachers-list">← 返回教师台账</button>' +
        '<span class="breadcrumb-sep">/</span>' +
        '<span class="breadcrumb-current">' + escapeHtml(teacherNameHint) + "</span>" +
      "</div>";

    if (state.teacherDetailLoading && !state.teacherDetailData) {
      return (
        breadcrumbHtml +
        '<div class="loading-state-card">' +
          '<div class="fw-600 text-ink" style="margin-bottom:6px;">正在加载教师详情...</div>' +
          '<div class="text-xs text-muted">正在拉取教师算力总池、名下课程班级与变动流水</div>' +
        "</div>"
      );
    }

    if (state.teacherDetailError && !state.teacherDetailData) {
      return (
        breadcrumbHtml +
        '<div class="loading-state-card">' +
          '<div class="fw-600 text-rose" style="margin-bottom:6px;">加载教师详情失败</div>' +
          '<div class="text-xs text-muted" style="margin-bottom:14px;">' + escapeHtml(state.teacherDetailError) + "</div>" +
          '<button type="button" class="btn btn-primary btn-sm" data-action="refresh-teacher-detail">重试加载</button>' +
        "</div>"
      );
    }

    var detail = state.teacherDetailData || {};
    var t = detail.teacher || cachedTeacher || {};
    var classes = Array.isArray(detail.classes) ? detail.classes : [];
    var ledgerLogs = Array.isArray(detail.ledgerLogs) ? detail.ledgerLogs : [];
    var apps = Array.isArray(detail.applications) ? detail.applications : [];

    var isActive = t.status !== "disabled";
    var statusPill = isActive
      ? '<span class="status-pill is-active">正常</span>'
      : '<span class="status-pill is-paused">已停用</span>';
    var toggleLabel = isActive ? "停用账号" : "恢复账号";
    var toggleCls = isActive ? "btn-danger-outline" : "btn-soft-success";

    var headerCardHtml =
      '<div class="detail-profile-card">' +
        '<div class="detail-profile-top">' +
          '<div class="detail-profile-main">' +
            '<div class="detail-profile-title-row">' +
              '<h1 class="detail-profile-name">' + escapeHtml(t.name || "未命名教师") + (t.title ? ' <span class="text-muted fw-500" style="font-size:16px;">· ' + escapeHtml(t.title) + "</span>" : "") + "</h1>" +
              statusPill +
            "</div>" +
            '<div class="detail-profile-meta">' +
              '<span>' + escapeHtml(t.school || "未填写学校") + "</span>" +
              "<span>·</span>" +
              '<span class="mono">' + escapeHtml(t.email || "—") + "</span>" +
              "<span>·</span>" +
              '<span>注册日期 <span class="mono">' + escapeHtml(t.createdAt || "—") + "</span></span>" +
            "</div>" +
          "</div>" +
          '<div class="detail-profile-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="refresh-teacher-detail" ' + (state.teacherDetailLoading ? "disabled" : "") + ">↻ 刷新详情</button>" +
            (isActive
              ? '<button type="button" class="btn btn-primary btn-sm" data-action="open-grant-teacher" data-id="' + escapeHtml(t.id) + '">发放 Token</button>'
              : "") +
            '<button type="button" class="btn ' + toggleCls + ' btn-sm" data-action="open-toggle-teacher" data-id="' + escapeHtml(t.id) + '">' + toggleLabel + "</button>" +
          "</div>" +
        "</div>" +
      "</div>";

    var kpiHtml =
      '<div class="admin-kpi-grid">' +
        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>累计获批总额</span><span class="text-xs text-faint">总池授信</span></div>' +
          '<div class="kpi-value mono">' + escapeHtml(fmtCompact(t.grantedTotal)) + "</div>" +
          '<div class="kpi-sub mono">' + escapeHtml(fmtNum(t.grantedTotal)) + " Token</div>" +
        "</div>" +
        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>在开班占用</span><span class="text-xs text-faint">班级配额</span></div>' +
          '<div class="kpi-value mono text-primary">' + escapeHtml(fmtCompact(t.activeAllocated)) + "</div>" +
          '<div class="kpi-sub mono">在开 ' + fmtNum(t.activeClassCount) + " / 共 " + fmtNum(t.classCount) + " 班 · 学生 " + fmtNum(t.studentCount) + " 人</div>" +
        "</div>" +
        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>累计实际消耗</span><span class="text-xs text-faint">真实用量</span></div>' +
          '<div class="kpi-value mono">' + escapeHtml(fmtCompact(t.realConsumedTotal)) + "</div>" +
          '<div class="kpi-sub mono">今日消耗 <span class="fw-600 text-emerald">' + escapeHtml(fmtCompact(t.todayConsumedTokens)) + "</span>" +
            (Number(t.archivedConsumed) > 0 ? " · 归档占用 " + escapeHtml(fmtCompact(t.archivedConsumed)) : "") +
          "</div>" +
        "</div>" +
        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>当前总池可用余额</span><span class="text-xs text-faint">可继续建班</span></div>' +
          '<div class="kpi-value mono ' + (Number(t.poolAvailable) > 0 ? "text-emerald" : "text-muted") + '">' + escapeHtml(fmtCompact(t.poolAvailable)) + "</div>" +
          '<div class="kpi-sub mono">' + escapeHtml(fmtNum(t.poolAvailable)) + " (" + escapeHtml(fmtPct(t.poolAvailable, t.grantedTotal)) + ")</div>" +
        "</div>" +
      "</div>";

    var activeTab = state.teacherDetailTab || "classes";
    var subtabsHtml =
      '<div class="subtab-bar">' +
        '<button type="button" class="subtab-btn ' + (activeTab === "classes" ? "active" : "") + '" data-action="teacher-detail-tab" data-tab="classes">课程与班级明细 <span class="mono">(' + classes.length + ")</span></button>" +
        '<button type="button" class="subtab-btn ' + (activeTab === "ledger" ? "active" : "") + '" data-action="teacher-detail-tab" data-tab="ledger">总池变动流水 <span class="mono">(' + ledgerLogs.length + ")</span></button>" +
        '<button type="button" class="subtab-btn ' + (activeTab === "applications" ? "active" : "") + '" data-action="teacher-detail-tab" data-tab="applications">扩容申请记录 <span class="mono">(' + apps.length + ")</span></button>" +
      "</div>";

    var tabContentHtml = "";
    if (activeTab === "ledger") {
      tabContentHtml = renderTeacherDetailLedgerTable(ledgerLogs);
    } else if (activeTab === "applications") {
      tabContentHtml = renderTeacherDetailAppsTable(apps);
    } else {
      tabContentHtml = renderTeacherDetailClassesTable(classes, t.id || state.selectedTeacherId);
    }

    return (
      breadcrumbHtml +
      headerCardHtml +
      kpiHtml +
      subtabsHtml +
      '<div class="table-card">' + tabContentHtml + "</div>"
    );
  }

  /* ========================================================================
     模块 3C：课程/班级详情与学生名单钻取视图 (Course/Class Detail)
     ======================================================================== */
  function filterClassRoster(roster) {
    var list = Array.isArray(roster) ? roster : [];
    var q = state.classRosterSearch.trim().toLowerCase();
    var statusFilter = state.classRosterStatusFilter || "all";
    return list.filter(function (m) {
      if (statusFilter !== "all" && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        String(m.name || "").toLowerCase().indexOf(q) >= 0 ||
        String(m.email || "").toLowerCase().indexOf(q) >= 0
      );
    });
  }

  function renderClassRosterTableBody(roster) {
    var rows = filterClassRoster(roster);
    if (!rows.length) {
      var rawList = Array.isArray(roster) ? roster : [];
      return (
        '<div class="table-empty">' +
          (rawList.length
            ? "未找到匹配的学生记录，请调整姓名/邮箱搜索或状态筛选条件。"
            : "该班级暂未导入学生名单。") +
        "</div>"
      );
    }

    var trs = rows.map(function (m) {
      var nameHtml = m.name
        ? '<span class="fw-600 text-ink">' + escapeHtml(m.name) + "</span>"
        : '<span class="text-muted">待注册补全</span>';

      var statusPill = "";
      if (m.status === "active") {
        statusPill = '<span class="status-pill is-active">已认领活跃</span>';
      } else if (m.status === "pending_claim") {
        statusPill = '<span class="status-pill is-pending">待认领</span>';
      } else if (m.status === "paused") {
        statusPill = '<span class="status-pill is-paused">已暂停</span>' +
          (m.pauseReason ? '<div class="td-sub text-rose">' + escapeHtml(m.pauseReason) + "</div>" : "");
      } else if (m.status === "archived") {
        statusPill = '<span class="status-pill is-pending">已归档</span>';
      } else {
        statusPill = '<span class="status-pill is-pending">' + escapeHtml(m.status || "未知") + "</span>";
      }

      var totalQ = Number(m.totalQuota || 0);
      var usedQ = Number(m.usedTokens || 0);
      var remQ = Math.max(0, totalQ - usedQ);
      var pct = totalQ > 0 ? Math.min(100, Math.round((usedQ / totalQ) * 100)) : 0;
      var barCls = m.status === "archived"
        ? "is-archived"
        : pct >= 90
          ? "is-danger"
          : pct >= 70
            ? "is-warn"
            : "is-emerald";

      var quotaSubHtml = Number(m.reclaimedQuota || 0) > 0
        ? ('<div class="td-sub mono text-emerald">结课回收 +' + escapeHtml(fmtCompact(m.reclaimedQuota)) + "</div>")
        : ('<div class="td-sub mono">' + escapeHtml(fmtNum(totalQ)) + "</div>");

      var keyMaskedHtml = m.apiKeyMasked
        ? '<span class="mono text-xs text-ink-2">' + escapeHtml(m.apiKeyMasked) + "</span>"
        : '<span class="text-xs text-muted">未生成</span>';

      return (
        "<tr>" +
          '<td class="col-nowrap">' + nameHtml + "</td>" +
          '<td class="col-nowrap"><span class="mono text-xs">' + escapeHtml(m.email || "—") + "</span></td>" +
          '<td class="col-status">' + statusPill + "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono fw-600">' + escapeHtml(fmtCompact(totalQ)) + "</div>" +
            quotaSubHtml +
          "</td>" +
          "<td>" +
            '<div class="quota-meter-cell">' +
              '<div class="quota-meter-top">' +
                '<span class="mono fw-600">' + escapeHtml(fmtCompact(usedQ)) + "</span>" +
                '<span class="mono text-muted">剩余 ' + escapeHtml(fmtCompact(remQ)) + "</span>" +
              "</div>" +
              '<div class="quota-progress"><div class="quota-progress-bar ' + barCls + '" style="width:' + pct + '%;"></div></div>' +
            "</div>" +
          "</td>" +
          '<td class="col-nowrap"><span class="mono">' + escapeHtml(fmtCompact(m.todayUsedTokens)) + "</span></td>" +
          '<td class="col-nowrap">' +
            '<div class="mono fw-500">' + fmtNum(m.callCount) + " 次</div>" +
            '<div class="td-sub mono">' + (m.lastCallAt ? escapeHtml(fmtTime(m.lastCallAt)) : "暂无调用") + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' + keyMaskedHtml + "</td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="table-scroll">' +
        '<table class="data-table">' +
          "<thead>" +
            "<tr>" +
              "<th>学生姓名</th>" +
              "<th>注册邮箱</th>" +
              "<th>状态</th>" +
              "<th>总配额</th>" +
              "<th>已消耗 / 剩余</th>" +
              "<th>今日消耗</th>" +
              "<th>调用次数 / 最近调用</th>" +
              "<th>Key 掩码</th>" +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function renderClassDetailPage() {
    var detail = state.classDetailData || {};
    var cls = detail.classInfo || {};
    var teacher = detail.teacher || (state.teacherDetailData && state.teacherDetailData.teacher) || findTeacherById(state.selectedTeacherId) || {};
    var teacherIdForBack = teacher.id || cls.teacherId || state.selectedTeacherId || "";
    var teacherNameForBack = teacher.name || "教师详情";
    var classTitleForCrumb = [cls.courseName, cls.className].filter(Boolean).join(" · ") || "课程与学生明细";

    var breadcrumbHtml =
      '<div class="admin-breadcrumb-bar">' +
        '<button type="button" class="breadcrumb-back" data-action="back-to-teachers-list">← 返回教师台账</button>' +
        '<span class="breadcrumb-sep">/</span>' +
        '<button type="button" class="breadcrumb-link" data-action="back-to-teacher-detail" data-id="' + escapeHtml(teacherIdForBack) + '">' + escapeHtml(teacherNameForBack) + "</button>" +
        '<span class="breadcrumb-sep">/</span>' +
        '<span class="breadcrumb-current">' + escapeHtml(classTitleForCrumb) + "</span>" +
      "</div>";

    if (state.classDetailLoading && !state.classDetailData) {
      return (
        breadcrumbHtml +
        '<div class="loading-state-card">' +
          '<div class="fw-600 text-ink" style="margin-bottom:6px;">正在加载课程与学生明细...</div>' +
          '<div class="text-xs text-muted">正在拉取班级配额概况、模型权限与全班学生实时用量</div>' +
        "</div>"
      );
    }

    if (state.classDetailError && !state.classDetailData) {
      return (
        breadcrumbHtml +
        '<div class="loading-state-card">' +
          '<div class="fw-600 text-rose" style="margin-bottom:6px;">加载课程与学生明细失败</div>' +
          '<div class="text-xs text-muted" style="margin-bottom:14px;">' + escapeHtml(state.classDetailError) + "</div>" +
          '<button type="button" class="btn btn-primary btn-sm" data-action="refresh-class-detail">重试加载</button>' +
        "</div>"
      );
    }

    var isArchived = cls.lifecycle === "archived";
    var lifecyclePill = isArchived
      ? '<span class="status-pill is-pending">已结课归档</span>'
      : '<span class="status-pill is-active">开课中</span>';

    var roster = Array.isArray(detail.roster) ? detail.roster : [];
    var teacherMetaText = teacher && teacher.name
      ? (escapeHtml(teacher.name) + (teacher.email ? ' · <span class="mono">' + escapeHtml(teacher.email) + "</span>" : ""))
      : "—";

    var dailyLimitText = Number(cls.dailyLimitPerStudent || 0) > 0
      ? (escapeHtml(fmtCompact(cls.dailyLimitPerStudent)) + " / 日")
      : "不限日额";

    var fourthKpiHtml = isArchived
      ? (
        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>结课回收余量 / 调用</span><span class="text-xs text-faint">已归档</span></div>' +
          '<div class="kpi-value mono text-emerald">+' + escapeHtml(fmtCompact(cls.reclaimedOnArchive)) + "</div>" +
          '<div class="kpi-sub mono">累计调用 ' + fmtNum(cls.callCountTotal) + " 次" + (cls.archivedAt ? " · " + escapeHtml(cls.archivedAt) : "") + "</div>" +
        "</div>"
      )
      : (
        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>累计调用次数</span><span class="text-xs text-faint">实时统计</span></div>' +
          '<div class="kpi-value mono">' + fmtNum(cls.callCountTotal) + ' <span class="text-sm text-muted fw-500">次</span></div>' +
          '<div class="kpi-sub mono">结课回收余量 ' + escapeHtml(fmtCompact(cls.reclaimedOnArchive)) + "</div>" +
        "</div>"
      );

    var overviewCardHtml =
      '<div class="detail-profile-card">' +
        '<div class="detail-profile-top">' +
          '<div class="detail-profile-main">' +
            '<div class="detail-profile-title-row">' +
              '<h1 class="detail-profile-name">' + escapeHtml(cls.courseName || "未命名课程") + "</h1>" +
              lifecyclePill +
              '<span class="claim-code-pill mono">认领码 ' + escapeHtml(cls.claimCode || "—") + "</span>" +
            "</div>" +
            '<div class="detail-profile-meta">' +
              '<span>班级：<strong class="text-ink">' + escapeHtml(cls.className || "—") + "</strong></span>" +
              (cls.termLabel ? '<span>·</span><span>学期：' + escapeHtml(cls.termLabel) + "</span>" : "") +
              '<span>·</span><span>授课教师：' + teacherMetaText + "</span>" +
            "</div>" +
          "</div>" +
          '<div class="detail-profile-actions">' +
            (teacherIdForBack
              ? '<button type="button" class="btn btn-secondary btn-sm" data-action="back-to-teacher-detail" data-id="' + escapeHtml(teacherIdForBack) + '">返回教师详情</button>'
              : "") +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="refresh-class-detail" ' + (state.classDetailLoading ? "disabled" : "") + ">↻ 刷新明细</button>" +
          "</div>" +
        "</div>" +

        '<div class="detail-meta-strip">' +
          '<div class="detail-meta-group">' +
            '<span class="text-muted fw-500">允许模型：</span>' +
            renderModelTagsHtml(cls.allowedModels, true) +
          "</div>" +
          '<div class="detail-meta-group mono">' +
            '<span>人均建议配额：<strong class="text-ink">' + escapeHtml(fmtCompact(cls.suggestedPerStudent)) + "</strong></span>" +
            '<span class="text-faint">|</span>' +
            '<span>生均单日限额：<strong class="text-ink">' + dailyLimitText + "</strong></span>" +
          "</div>" +
        "</div>" +

        '<div class="admin-kpi-grid admin-class-kpi-grid">' +
          '<div class="kpi-card">' +
            '<div class="kpi-label"><span>班级总人数 / 已认领</span><span class="text-xs text-faint">名单规模</span></div>' +
            '<div class="kpi-value mono">' + fmtNum(cls.claimedCount) + ' <span class="text-sm text-muted fw-500">/ ' + fmtNum(cls.studentCount) + " 人</span></div>" +
            '<div class="kpi-sub mono">活跃 ' + fmtNum(cls.activeMemberCount) + " · 待认领 " + fmtNum(cls.pendingCount) + " · 暂停 " + fmtNum(cls.pausedCount) + "</div>" +
          "</div>" +
          '<div class="kpi-card">' +
            '<div class="kpi-label"><span>累计拨入额度</span><span class="text-xs text-faint">班级总配额</span></div>' +
            '<div class="kpi-value mono text-primary">' + escapeHtml(fmtCompact(cls.allocatedTotal)) + "</div>" +
            '<div class="kpi-sub mono">' + escapeHtml(fmtNum(cls.allocatedTotal)) + " Token</div>" +
          "</div>" +
          '<div class="kpi-card">' +
            '<div class="kpi-label"><span>累计实际消耗 / 今日</span><span class="text-xs text-faint">用量占比</span></div>' +
            '<div class="kpi-value mono">' + escapeHtml(fmtCompact(cls.consumedTotal)) + "</div>" +
            '<div class="kpi-sub mono">今日 <span class="fw-600 text-emerald">' + escapeHtml(fmtCompact(cls.todayConsumed)) + "</span> · 占比 " + escapeHtml(fmtPct(cls.consumedTotal, cls.allocatedTotal)) + "</div>" +
          "</div>" +
          fourthKpiHtml +
        "</div>" +
      "</div>";

    var rosterSectionHtml =
      '<div class="table-card">' +
        '<div class="whitelist-card-toolbar">' +
          '<div class="toolbar-left">' +
            '<span class="card-title">本班学生名单与实时用量 <span class="mono text-muted fw-500">(' + roster.length + ")</span></span>" +
          "</div>" +
          '<div class="toolbar-right">' +
            '<div class="search-input-wrap search-input-wide">' +
              '<input type="search" id="class-roster-search-input" class="form-input search-input" placeholder="搜索学生姓名或邮箱..." value="' + escapeHtml(state.classRosterSearch) + '">' +
            "</div>" +
            '<select id="class-roster-status-filter" class="form-select toolbar-select" aria-label="学生状态筛选">' +
              '<option value="all"' + (state.classRosterStatusFilter === "all" ? " selected" : "") + ">全部状态</option>" +
              '<option value="active"' + (state.classRosterStatusFilter === "active" ? " selected" : "") + ">已认领活跃</option>" +
              '<option value="pending_claim"' + (state.classRosterStatusFilter === "pending_claim" ? " selected" : "") + ">待认领</option>" +
              '<option value="paused"' + (state.classRosterStatusFilter === "paused" ? " selected" : "") + ">已暂停</option>" +
              '<option value="archived"' + (state.classRosterStatusFilter === "archived" ? " selected" : "") + ">已归档</option>" +
            "</select>" +
          "</div>" +
        "</div>" +
        '<div id="class-roster-table-wrap">' + renderClassRosterTableBody(roster) + "</div>" +
      "</div>";

    return breadcrumbHtml + overviewCardHtml + rosterSectionHtml;
  }

  /* ========================================================================
     模块 4：扩容申请审批 (applications)
     ======================================================================== */
  function filterApplications() {
    var list = getData().applications;
    var q = state.appSearch.trim().toLowerCase();
    return list.filter(function (a) {
      if (state.appFilter !== "all" && a.status !== state.appFilter) return false;
      if (!q) return true;
      return (
        String(a.teacherName || "").toLowerCase().indexOf(q) >= 0 ||
        String(a.teacherSchool || "").toLowerCase().indexOf(q) >= 0 ||
        String(a.teacherEmail || "").toLowerCase().indexOf(q) >= 0 ||
        String(a.reason || "").toLowerCase().indexOf(q) >= 0
      );
    });
  }

  function renderApplicationsTableBody() {
    var rows = filterApplications();
    if (!rows.length) {
      return (
        '<div class="table-empty">' +
          (state.appFilter === "pending"
            ? "当前没有待审批的扩容申请。"
            : "暂无符合筛选条件的扩容申请记录。") +
        "</div>"
      );
    }

    var trs = rows.map(function (app) {
      var statusPill = app.status === "pending"
        ? '<span class="status-pill is-warn">待审批</span>'
        : app.status === "approved"
          ? '<span class="status-pill is-approved">已通过</span>'
          : '<span class="status-pill is-paused">已驳回</span>';

      var approvedNoteHtml = "";
      if (app.status === "approved" && app.approvedTokens !== null && app.approvedTokens !== undefined) {
        approvedNoteHtml = '<div class="td-sub mono text-emerald">实批 ' + escapeHtml(fmtCompact(app.approvedTokens)) + "</div>";
      }

      var actionHtml = app.status === "pending"
        ? (
          '<div class="row-actions">' +
            '<button type="button" class="btn btn-success btn-xs" data-action="open-approve-app" data-id="' + escapeHtml(app.id) + '">审批通过</button>' +
            '<button type="button" class="btn btn-danger-outline btn-xs" data-action="open-reject-app" data-id="' + escapeHtml(app.id) + '">驳回</button>' +
          "</div>"
        )
        : '<span class="text-xs text-muted">' + (app.reviewNote ? escapeHtml(app.reviewNote) : "已处理") + "</span>";

      return (
        "<tr>" +
          "<td>" +
            '<div class="td-main">' + escapeHtml(app.teacherName) + (app.teacherTitle ? ' <span class="text-muted fw-500">· ' + escapeHtml(app.teacherTitle) + "</span>" : "") + "</div>" +
            '<div class="td-sub">' + escapeHtml(app.teacherSchool || "—") + ' · <span class="mono">' + escapeHtml(app.teacherEmail || "—") + "</span></div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono text-xs">总额 ' + escapeHtml(fmtCompact(app.currentGrantedTotal)) + "</div>" +
            '<div class="td-sub mono">余量 <span class="text-emerald">' + escapeHtml(fmtCompact(app.currentPoolAvailable)) + "</span> · 已耗 " + escapeHtml(fmtCompact(app.currentConsumedTotal)) + "</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<div class="mono fw-700 text-primary">+' + escapeHtml(fmtCompact(app.requestedTokens)) + "</div>" +
            '<div class="td-sub mono">+' + escapeHtml(fmtNum(app.requestedTokens)) + "</div>" +
            approvedNoteHtml +
          "</td>" +
          '<td><div class="app-reason-cell">' + escapeHtml(app.reason || "—") + "</div></td>" +
          '<td class="col-nowrap">' +
            '<div class="mono text-xs">' + escapeHtml(fmtTime(app.createdAt)) + "</div>" +
            (app.reviewedAt ? '<div class="td-sub mono">审于 ' + escapeHtml(fmtTime(app.reviewedAt)) + "</div>" : "") +
          "</td>" +
          '<td class="col-status">' + statusPill + "</td>" +
          '<td class="col-actions">' + actionHtml + "</td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="table-scroll">' +
        '<table class="data-table">' +
          "<thead>" +
            "<tr>" +
              "<th>申请教师</th>" +
              "<th>当前算力池状态</th>" +
              "<th>申请扩容额度</th>" +
              "<th>申请说明</th>" +
              "<th>提交 / 审批时间</th>" +
              "<th>状态</th>" +
              '<th class="col-actions">操作</th>' +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function renderApplicationsPage() {
    var apps = getData().applications;
    var pendingCount = apps.filter(function (a) { return a.status === "pending"; }).length;
    var approvedCount = apps.filter(function (a) { return a.status === "approved"; }).length;
    var rejectedCount = apps.filter(function (a) { return a.status === "rejected"; }).length;

    return (
      renderPageHeader(
        "扩容申请审批",
        "审核教师提交的算力总池扩容申请，支持按申请额度原额通过或调整实批 Token 数"
      ) +
      '<div class="section-toolbar">' +
        '<div class="toolbar-left">' +
          '<div class="filter-pills">' +
            '<button type="button" class="filter-pill ' + (state.appFilter === "pending" ? "active" : "") + '" data-action="app-filter" data-val="pending">待审批 <span class="mono">(' + pendingCount + ")</span></button>" +
            '<button type="button" class="filter-pill ' + (state.appFilter === "all" ? "active" : "") + '" data-action="app-filter" data-val="all">全部 <span class="mono">(' + apps.length + ")</span></button>" +
            '<button type="button" class="filter-pill ' + (state.appFilter === "approved" ? "active" : "") + '" data-action="app-filter" data-val="approved">已通过 <span class="mono">(' + approvedCount + ")</span></button>" +
            '<button type="button" class="filter-pill ' + (state.appFilter === "rejected" ? "active" : "") + '" data-action="app-filter" data-val="rejected">已驳回 <span class="mono">(' + rejectedCount + ")</span></button>" +
          "</div>" +
          '<div class="search-input-wrap search-input-wide">' +
            '<input type="search" id="app-search-input" class="form-input search-input" placeholder="搜索教师、学校、邮箱或申请理由..." value="' + escapeHtml(state.appSearch) + '">' +
          "</div>" +
        "</div>" +
      "</div>" +
      '<div class="table-card" id="apps-table-wrap">' + renderApplicationsTableBody() + "</div>"
    );
  }

  /* ========================================================================
     弹窗系统
     ======================================================================== */
  function openModal(modal) {
    state.modal = modal;
    state.modalBusy = false;
    renderModal();
  }

  function closeModal() {
    if (state.modalBusy) return;
    state.modal = null;
    renderModal();
  }

  function buildWhitelistModal(m) {
    var isEdit = m.mode === "edit";
    var item = m.item || {};
    var errHtml = m.validationError
      ? '<div class="inline-error-box">' + escapeHtml(m.validationError) + "</div>"
      : "";

    return (
      '<div class="modal-panel modal-md">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">' + (isEdit ? "编辑白名单邮箱" : "添加白名单邮箱") + "</h3>" +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="whitelist-single-form" novalidate>' +
          '<div class="modal-body">' +
            '<div class="form-field">' +
              '<label class="form-label" for="wl-email">教师白名单邮箱 <span class="required-mark">*</span></label>' +
              '<input type="text" inputmode="email" id="wl-email" class="form-input mono" placeholder="例如：teacher@bjtu.edu.cn 或 prof.li@163.com" value="' + escapeHtml(item.email || "") + '" required>' +
              '<div class="form-hint">须填写完整邮箱地址（支持教育邮箱及 163/QQ/企业邮箱），不支持仅填 @域名后缀。</div>' +
              '<div id="wl-single-email-error">' + errHtml + "</div>" +
            "</div>" +
            '<div class="form-row-2">' +
              '<div class="form-field">' +
                '<label class="form-label" for="wl-name">教师姓名</label>' +
                '<input type="text" id="wl-name" class="form-input" placeholder="例如：张敏" value="' + escapeHtml(item.presetName || "") + '">' +
              "</div>" +
              '<div class="form-field">' +
                '<label class="form-label" for="wl-school">所属学校 / 单位</label>' +
                '<input type="text" id="wl-school" class="form-input" placeholder="例如：北京交通大学" value="' + escapeHtml(item.presetSchool || "") + '">' +
              "</div>" +
            "</div>" +
            (isEdit
              ? (
                '<div class="form-field">' +
                  '<label class="form-label" for="wl-status">准入状态</label>' +
                  '<select id="wl-status" class="form-select">' +
                    '<option value="active"' + (item.status !== "disabled" ? " selected" : "") + ">启用中</option>" +
                    '<option value="disabled"' + (item.status === "disabled" ? " selected" : "") + ">已停用</option>" +
                  "</select>" +
                "</div>"
              )
              : "") +
            '<div class="form-field">' +
              '<label class="form-label" for="wl-note">备注</label>' +
              '<input type="text" id="wl-note" class="form-input" placeholder="例如：人工智能通识课授课教师" value="' + escapeHtml(item.note || "") + '">' +
            "</div>" +
          "</div>" +
          '<div class="modal-footer">' +
            '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
            '<button type="submit" class="btn btn-primary" ' + (state.modalBusy ? "disabled" : "") + '>' +
              (state.modalBusy ? "保存中..." : (isEdit ? "保存修改" : "确认添加")) +
            "</button>" +
          "</div>" +
        "</form>" +
      "</div>"
    );
  }

  function renderBatchWhitelistPreviewHtml(rawText) {
    var parsed = parseBatchWhitelistText(rawText);
    if (!parsed.totalLines) {
      return (
        '<div class="batch-preview-box">' +
          '<div class="batch-preview-head"><span class="text-muted">导入预览</span><span class="text-xs text-faint">等待输入完整邮箱</span></div>' +
        "</div>"
      );
    }

    var errBanner = "";
    if (parsed.invalidItems.length) {
      var errRows = parsed.invalidItems.slice(0, 5).map(function (bad) {
        return (
          '<li class="batch-preview-item is-invalid">' +
            '<span class="mono">第 ' + bad.lineNo + ' 行：' + escapeHtml(bad.email || bad.raw) + "</span>" +
            '<span>' + escapeHtml(bad.error) + "</span>" +
          "</li>"
        );
      }).join("");
      var moreErr = parsed.invalidItems.length > 5
        ? '<div class="td-sub" style="color:var(--rose);">另有 ' + (parsed.invalidItems.length - 5) + " 条格式错误未展开</div>"
        : "";
      errBanner =
        '<div class="inline-error-box" style="margin-top:10px;">' +
          '<div><strong>发现 ' + parsed.invalidItems.length + ' 行格式无效</strong>：' + escapeHtml(BARE_DOMAIN_SUFFIX_MSG) + "</div>" +
          '<ul class="batch-preview-list">' + errRows + "</ul>" +
          moreErr +
        "</div>";
    }

    var validRows = parsed.validItems.slice(0, 6).map(function (ok) {
      var meta = [ok.presetName, ok.presetSchool].filter(Boolean).join(" · ");
      return (
        '<li class="batch-preview-item">' +
          '<span class="mono fw-600 text-ink">' + escapeHtml(ok.email) + "</span>" +
          '<span class="text-muted">' + escapeHtml(meta || "教师") + "</span>" +
        "</li>"
      );
    }).join("");
    var moreOk = parsed.validItems.length > 6
      ? '<div class="td-sub">还有 ' + (parsed.validItems.length - 6) + " 条有效邮箱将一并导入</div>"
      : "";

    return (
      '<div class="batch-preview-box">' +
        '<div class="batch-preview-head">' +
          '<span>解析预览：有效完整邮箱 <span class="mono text-emerald">' + parsed.validItems.length + "</span> 条" +
            (parsed.duplicateCount > 0 ? '（自动去重 <span class="mono">' + parsed.duplicateCount + "</span> 条）" : "") +
          "</span>" +
          (parsed.invalidItems.length
            ? '<span class="status-pill is-warn">' + parsed.invalidItems.length + " 条无效</span>"
            : '<span class="status-pill is-active">格式校验通过</span>') +
        "</div>" +
        (validRows ? ('<ul class="batch-preview-list">' + validRows + "</ul>" + moreOk) : "") +
        errBanner +
      "</div>"
    );
  }

  function buildBatchWhitelistModal(m) {
    var rawText = (m && m.rawText) || "";
    var parsed = parseBatchWhitelistText(rawText);
    var hasInvalid = parsed.invalidItems.length > 0;

    return (
      '<div class="modal-panel modal-md">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">批量导入教师白名单邮箱</h3>' +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="whitelist-batch-form" novalidate>' +
          '<div class="modal-body">' +
            '<div class="form-field">' +
              '<label class="form-label" for="wl-batch-text">教师邮箱名单 <span class="required-mark">*</span></label>' +
              '<textarea id="wl-batch-text" class="form-textarea mono" rows="6" placeholder="每行一条完整邮箱，支持以下格式：\nteacher@bjtu.edu.cn\nprof.li@163.com,李教授,北京交通大学" required>' + escapeHtml(rawText) + "</textarea>" +
              '<div class="form-hint">每行格式：<span class="mono">email</span> 或 <span class="mono">email,姓名,学校</span>（支持英文或中文逗号分隔）。仅接受完整邮箱地址，不支持 @域名后缀。</div>' +
            "</div>" +
            '<div id="wl-batch-preview">' + renderBatchWhitelistPreviewHtml(rawText) + "</div>" +
          "</div>" +
          '<div class="modal-footer">' +
            '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
            '<button type="submit" id="wl-batch-submit-btn" class="btn btn-primary" ' + (state.modalBusy || hasInvalid ? "disabled" : "") + '>' +
              (state.modalBusy ? "导入中..." : "确认批量导入") +
            "</button>" +
          "</div>" +
        "</form>" +
      "</div>"
    );
  }

  function buildDeleteWhitelistModal(m) {
    var item = m.item;
    return (
      '<div class="modal-panel modal-sm">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">确认删除白名单邮箱</h3>' +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<div class="modal-body">' +
          '<p style="font-size:13.5px;line-height:1.6;">确定将邮箱 <span class="mono fw-700">' + escapeHtml(item.email) + "</span> 从教师白名单中删除吗？</p>" +
          '<p class="text-muted text-xs" style="margin-top:8px;line-height:1.5;">删除后该邮箱将无法新注册教师账号（已注册教师账号不受影响）。</p>' +
        "</div>" +
        '<div class="modal-footer">' +
          '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
          '<button type="button" class="btn btn-danger" data-action="confirm-delete-whitelist" data-id="' + escapeHtml(item.id) + '" ' + (state.modalBusy ? "disabled" : "") + '>' +
            (state.modalBusy ? "删除中..." : "确认删除") +
          "</button>" +
        "</div>" +
      "</div>"
    );
  }

  var MAX_GRANT_TOKENS = 10000000000;

  function parseGrantTokenAmount(rawAmount, badInput) {
    if (badInput) {
      return { valid: false, value: 0, error: "请输入大于 0 的正整数（不支持小数或特殊字符）" };
    }
    var cleaned = String(rawAmount === null || rawAmount === undefined ? "" : rawAmount).replace(/[\s,]/g, "");
    if (!/^\d+$/.test(cleaned)) {
      return { valid: false, value: 0, error: "请输入大于 0 的正整数（不支持小数或负号）" };
    }
    var num = Number(cleaned);
    if (!isFinite(num) || num < 1) {
      return { valid: false, value: 0, error: "发放额度必须为大于 0 的正整数" };
    }
    if (num > MAX_GRANT_TOKENS) {
      return { valid: false, value: 0, error: "单次发放不能超过 10,000,000,000 Token" };
    }
    return { valid: true, value: num, error: "" };
  }

  function renderGrantTeacherPreview(t, rawAmount, badInput) {
    var parsed = parseGrantTokenAmount(rawAmount, badInput);
    var invalid = !parsed.valid;
    var amt = parsed.value;
    var nextGranted = Number(t.grantedTotal || 0) + amt;
    var nextPool = Number(t.poolAvailable || 0) + amt;
    return (
      "<div>" +
        '<div class="preview-summary-label">发放后累计获批总额</div>' +
        '<div class="preview-summary-val mono ' + (invalid ? "text-rose" : "") + '">' +
          (invalid ? "—" : escapeHtml(fmtCompact(nextGranted)) + ' <span class="text-xs fw-500 text-muted">(' + escapeHtml(fmtNum(nextGranted)) + ")</span>") +
        "</div>" +
      "</div>" +
      "<div>" +
        '<div class="preview-summary-label">发放后总池可用余额</div>' +
        '<div class="preview-summary-val mono ' + (invalid ? "text-rose" : "text-emerald") + '">' +
          (invalid ? escapeHtml(parsed.error) : escapeHtml(fmtCompact(nextPool)) + ' <span class="text-xs fw-500 text-muted">(' + escapeHtml(fmtNum(nextPool)) + ")</span>") +
        "</div>" +
      "</div>"
    );
  }

  function buildGrantTeacherModal(m) {
    var t = m.teacher;
    var amount = m.amount !== undefined ? m.amount : 10000000;
    return (
      '<div class="modal-panel modal-md">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">主动发放 Token · ' + escapeHtml(t.name) + "</h3>" +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="grant-teacher-form" novalidate>' +
          '<div class="modal-body">' +
            '<div class="notice-banner is-info" style="margin-bottom:12px;">' +
              '<div>' +
                '<strong>' + escapeHtml(t.name) + "</strong>" +
                (t.school ? " · " + escapeHtml(t.school) : "") +
                ' · <span class="mono">' + escapeHtml(t.email) + "</span>" +
              "</div>" +
            "</div>" +
            '<div class="student-detail-grid">' +
              '<div class="detail-stat-box">' +
                '<div class="detail-stat-label">当前累计获批总额</div>' +
                '<div class="detail-stat-val mono">' + escapeHtml(fmtCompact(t.grantedTotal)) + "</div>" +
              "</div>" +
              '<div class="detail-stat-box">' +
                '<div class="detail-stat-label">当前总池可用余额</div>' +
                '<div class="detail-stat-val mono text-emerald">' + escapeHtml(fmtCompact(t.poolAvailable)) + "</div>" +
              "</div>" +
            "</div>" +

            '<div class="form-field">' +
              '<label class="form-label" for="grant-teacher-tokens">发放 Token 数量 <span class="required-mark">*</span></label>' +
              '<input type="number" id="grant-teacher-tokens" class="form-input mono" min="1" max="' + MAX_GRANT_TOKENS + '" step="100000" value="' + escapeHtml(String(amount || "")) + '" required>' +
              '<div class="preset-chips">' +
                '<button type="button" class="preset-chip" data-fill-input="grant-teacher-tokens" data-val="5000000">500 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="grant-teacher-tokens" data-val="10000000">1,000 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="grant-teacher-tokens" data-val="20000000">2,000 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="grant-teacher-tokens" data-val="50000000">5,000 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="grant-teacher-tokens" data-val="100000000">1 亿</button>' +
              "</div>" +
            "</div>" +

            '<div class="form-field">' +
              '<label class="form-label" for="grant-teacher-reason">备注 / 说明（选填）</label>' +
              '<input type="text" id="grant-teacher-reason" class="form-input" maxlength="300" placeholder="留空默认“平台管理员主动发放算力”" value="' + escapeHtml(m.reason || "") + '">' +
            "</div>" +

            '<div class="preview-summary-box" id="grant-teacher-preview">' +
              renderGrantTeacherPreview(t, amount) +
            "</div>" +
          "</div>" +
          '<div class="modal-footer">' +
            '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
            '<button type="submit" id="grant-teacher-submit-btn" class="btn btn-primary" ' + (state.modalBusy ? "disabled" : "") + '>' +
              (state.modalBusy ? "发放中..." : "确认发放 Token") +
            "</button>" +
          "</div>" +
        "</form>" +
      "</div>"
    );
  }

  function buildToggleTeacherModal(m) {
    var t = m.teacher;
    var isDisabling = t.status !== "disabled";
    return (
      '<div class="modal-panel modal-sm">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">' + (isDisabling ? "确认停用教师账号" : "确认恢复教师账号") + "</h3>" +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<div class="modal-body">' +
          '<p style="font-size:13.5px;line-height:1.6;">' +
            (isDisabling
              ? '确定停用教师 <strong>' + escapeHtml(t.name) + '</strong>（<span class="mono">' + escapeHtml(t.email) + "</span>）的账号吗？"
              : '确定恢复教师 <strong>' + escapeHtml(t.name) + '</strong>（<span class="mono">' + escapeHtml(t.email) + "</span>）的账号正常使用吗？") +
          "</p>" +
          '<p class="text-muted text-xs" style="margin-top:8px;line-height:1.5;">' +
            (isDisabling
              ? "停用后该教师现有登录会话将立即失效，且无法登录或操作班级；恢复后可重新登录。"
              : "恢复后该教师可正常登录平台并管理名下教学班级与算力总池。") +
          "</p>" +
        "</div>" +
        '<div class="modal-footer">' +
          '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
          '<button type="button" class="btn ' + (isDisabling ? "btn-danger" : "btn-success") + '" data-action="confirm-toggle-teacher" data-id="' + escapeHtml(t.id) + '" ' + (state.modalBusy ? "disabled" : "") + '>' +
            (state.modalBusy ? "处理中..." : (isDisabling ? "确认停用" : "确认恢复")) +
          "</button>" +
        "</div>" +
      "</div>"
    );
  }

  function buildApproveAppModal(m) {
    var app = m.app;
    var reqTokens = Number(app.requestedTokens || 0);
    return (
      '<div class="modal-panel modal-md">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">审批通过扩容申请 · ' + escapeHtml(app.teacherName) + "</h3>" +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="approve-app-form">' +
          '<div class="modal-body">' +
            '<div class="student-detail-grid">' +
              '<div class="detail-stat-box">' +
                '<div class="detail-stat-label">当前总池总额</div>' +
                '<div class="detail-stat-val mono">' + escapeHtml(fmtCompact(app.currentGrantedTotal)) + "</div>" +
              "</div>" +
              '<div class="detail-stat-box">' +
                '<div class="detail-stat-label">当前可用余量</div>' +
                '<div class="detail-stat-val mono text-emerald">' + escapeHtml(fmtCompact(app.currentPoolAvailable)) + "</div>" +
              "</div>" +
              '<div class="detail-stat-box">' +
                '<div class="detail-stat-label">教师申请增量</div>' +
                '<div class="detail-stat-val mono text-primary">+' + escapeHtml(fmtCompact(reqTokens)) + "</div>" +
              "</div>" +
            "</div>" +

            '<div class="form-field">' +
              '<label class="form-label" for="app-approved-tokens">实际批准发放额度（Token） <span class="required-mark">*</span></label>' +
              '<input type="number" id="app-approved-tokens" class="form-input mono" min="1" step="10000" value="' + escapeHtml(String(reqTokens)) + '" required>' +
              '<div class="preset-chips">' +
                '<button type="button" class="preset-chip" data-fill-input="app-approved-tokens" data-val="' + reqTokens + '">按原申请 (' + escapeHtml(fmtCompact(reqTokens)) + ")</button>" +
                '<button type="button" class="preset-chip" data-fill-input="app-approved-tokens" data-val="5000000">500 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="app-approved-tokens" data-val="10000000">1,000 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="app-approved-tokens" data-val="20000000">2,000 万</button>' +
              "</div>" +
            "</div>" +

            '<div class="form-field">' +
              '<label class="form-label" for="app-review-note">审批备注（可选）</label>' +
              '<input type="text" id="app-review-note" class="form-input" placeholder="例如：已核实课程人数，按需批准扩容">' +
            "</div>" +
          "</div>" +
          '<div class="modal-footer">' +
            '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
            '<button type="submit" class="btn btn-success" ' + (state.modalBusy ? "disabled" : "") + '>' +
              (state.modalBusy ? "审批提交中..." : "确认审批通过") +
            "</button>" +
          "</div>" +
        "</form>" +
      "</div>"
    );
  }

  function buildRejectAppModal(m) {
    var app = m.app;
    return (
      '<div class="modal-panel modal-sm">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">驳回扩容申请 · ' + escapeHtml(app.teacherName) + "</h3>" +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="reject-app-form">' +
          '<div class="modal-body">' +
            '<p class="text-sm text-muted" style="margin-bottom:12px;">申请增量：<strong class="mono text-ink">+' + escapeHtml(fmtCompact(app.requestedTokens)) + "</strong>（" + escapeHtml(app.reason || "未填理由") + "）</p>" +
            '<div class="form-field">' +
              '<label class="form-label" for="app-reject-note">驳回理由 <span class="required-mark">*</span></label>' +
              '<textarea id="app-reject-note" class="form-textarea" rows="3" placeholder="请填写驳回原因，教师将在工作台看到该反馈..." required></textarea>' +
            "</div>" +
          "</div>" +
          '<div class="modal-footer">' +
            '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
            '<button type="submit" class="btn btn-danger" ' + (state.modalBusy ? "disabled" : "") + '>' +
              (state.modalBusy ? "处理中..." : "确认驳回") +
            "</button>" +
          "</div>" +
        "</form>" +
      "</div>"
    );
  }

  function renderModal() {
    var root = document.getElementById("modal-root");
    if (!root) return;
    if (!state.modal) {
      root.innerHTML = "";
      return;
    }
    var m = state.modal;
    var panelHtml = "";
    if (m.type === "whitelist") panelHtml = buildWhitelistModal(m);
    else if (m.type === "batch-whitelist") panelHtml = buildBatchWhitelistModal(m);
    else if (m.type === "delete-whitelist") panelHtml = buildDeleteWhitelistModal(m);
    else if (m.type === "grant-teacher") panelHtml = buildGrantTeacherModal(m);
    else if (m.type === "toggle-teacher") panelHtml = buildToggleTeacherModal(m);
    else if (m.type === "approve-app") panelHtml = buildApproveAppModal(m);
    else if (m.type === "reject-app") panelHtml = buildRejectAppModal(m);

    root.innerHTML = panelHtml ? ('<div class="modal-backdrop">' + panelHtml + "</div>") : "";
  }

  /* ========================================================================
     主渲染调度
     ======================================================================== */
  function renderMainContent() {
    if (state.booting && !state.bootstrap) {
      return (
        '<div class="loading-state-card">' +
          '<div class="fw-600 text-ink" style="margin-bottom:6px;">正在加载浣溪运营管理后台...</div>' +
          '<div class="text-xs text-muted">正在拉取全平台算力总账、教师白名单与审批队列</div>' +
        "</div>"
      );
    }
    if (state.bootError && !state.bootstrap) {
      return (
        '<div class="loading-state-card">' +
          '<div class="fw-600 text-rose" style="margin-bottom:6px;">数据加载失败</div>' +
          '<div class="text-xs text-muted" style="margin-bottom:14px;">' + escapeHtml(state.bootError) + "</div>" +
          '<button type="button" class="btn btn-primary btn-sm" data-action="refresh-data">重试加载</button>' +
        "</div>"
      );
    }

    if (state.activeNav === "admission") return renderAdmissionPage();
    if (state.activeNav === "teachers") {
      if (state.selectedClassId) return renderClassDetailPage();
      if (state.selectedTeacherId) return renderTeacherDetailPage();
      return renderTeachersPage();
    }
    if (state.activeNav === "applications") return renderApplicationsPage();
    return renderOverviewPage();
  }

  function render() {
    var root = document.getElementById("admin-root");
    if (!root) return;

    if (!state.token) {
      root.innerHTML = renderLoginView();
      renderModal();
      return;
    }

    root.innerHTML = (
      '<div class="teacher-layout">' +
        renderSidebar() +
        '<main class="teacher-main">' +
          '<div class="page-container">' +
            renderMainContent() +
          "</div>" +
          '<div class="subtle-watermark-footer">课程算力管理平台 · 浣溪运营总控端</div>' +
        "</main>" +
      "</div>"
    );
    renderModal();
  }

  /* ========================================================================
     数据查找与业务动作
     ======================================================================== */
  function findWhitelistById(id) {
    return getData().whitelist.filter(function (x) { return String(x.id) === String(id); })[0] || null;
  }

  function findTeacherById(id) {
    if (state.teacherDetailData && state.teacherDetailData.teacher && String(state.teacherDetailData.teacher.id) === String(id)) {
      return state.teacherDetailData.teacher;
    }
    return getData().teachers.filter(function (x) { return String(x.id) === String(id); })[0] || null;
  }

  function findApplicationById(id) {
    return getData().applications.filter(function (x) { return String(x.id) === String(id); })[0] || null;
  }

  function handleLogout() {
    var tok = state.token;
    clearAuthSession();
    render();
    if (tok) {
      fetch(API_PREFIX + "/api/v1/auth/logout", {
        method: "POST",
        headers: { Authorization: "Bearer " + tok }
      }).catch(function () {});
    }
    showToast("已退出运营管理后台", "success");
  }

  function handleToggleWhitelist(id) {
    var item = findWhitelistById(id);
    if (!item) return;
    var nextStatus = item.status === "disabled" ? "active" : "disabled";
    adminRequest("/api/tp/v1/admin/whitelist/" + encodeURIComponent(id), {
      method: "PUT",
      body: {
        email: item.email,
        targetRole: "teacher",
        presetName: item.presetName || "",
        presetSchool: item.presetSchool || "",
        status: nextStatus,
        note: item.note || ""
      }
    }).then(function () {
      showToast((nextStatus === "active" ? "已启用 " : "已停用 ") + item.email, "success");
      return loadBootstrap(false);
    }).catch(function (err) {
      showToast(err.message || "更新白名单状态失败", "error");
    });
  }

  function refreshGrantTeacherPreview() {
    var m = state.modal;
    if (!m || m.type !== "grant-teacher") return;
    var amtEl = document.getElementById("grant-teacher-tokens");
    var previewEl = document.getElementById("grant-teacher-preview");
    if (!amtEl || !previewEl) return;
    var badInput = !!(amtEl.validity && amtEl.validity.badInput);
    m.amount = amtEl.value;
    previewEl.innerHTML = renderGrantTeacherPreview(m.teacher, amtEl.value, badInput);
  }

  /* ========================================================================
     全局事件委托
     ======================================================================== */
  document.addEventListener("click", function (ev) {
    var target = ev.target;
    if (target && target.classList && target.classList.contains("modal-backdrop")) {
      closeModal();
      return;
    }

    var fillBtn = target.closest ? target.closest("[data-fill-input]") : null;
    if (fillBtn) {
      var inputId = fillBtn.getAttribute("data-fill-input");
      var val = fillBtn.getAttribute("data-val");
      var el = document.getElementById(inputId);
      if (el) {
        el.value = val;
        if (inputId === "grant-teacher-tokens") refreshGrantTeacherPreview();
      }
      return;
    }

    var navBtn = target.closest ? target.closest("[data-nav]") : null;
    if (navBtn) {
      var nav = navBtn.getAttribute("data-nav");
      if (nav && nav !== state.activeNav) {
        state.activeNav = nav;
        clearDetailSelection();
        render();
      } else if (nav === "teachers" && (state.selectedTeacherId || state.selectedClassId)) {
        clearDetailSelection();
        render();
      }
      return;
    }

    var actEl = target.closest ? target.closest("[data-action]") : null;
    if (!actEl) return;
    var action = actEl.getAttribute("data-action");
    var id = actEl.getAttribute("data-id");

    if (action === "close-modal") {
      closeModal();
    } else if (action === "logout") {
      handleLogout();
    } else if (action === "refresh-data") {
      loadBootstrap(true);
      if (state.activeNav === "teachers") {
        if (state.selectedClassId) {
          loadClassDetail(state.selectedClassId, true, { quietToast: true });
        } else if (state.selectedTeacherId) {
          loadTeacherDetail(state.selectedTeacherId, true, { quietToast: true });
        }
      }
    } else if (action === "goto-pending-apps") {
      clearDetailSelection();
      state.activeNav = "applications";
      state.appFilter = "pending";
      render();
    } else if (action === "quick-add-whitelist") {
      clearDetailSelection();
      state.activeNav = "admission";
      render();
      openModal({ type: "whitelist", mode: "add", item: {} });
    } else if (action === "quick-batch-whitelist") {
      clearDetailSelection();
      state.activeNav = "admission";
      render();
      openModal({ type: "batch-whitelist", rawText: "" });
    } else if (action === "quick-goto-teachers") {
      clearDetailSelection();
      state.activeNav = "teachers";
      render();
    } else if (action === "open-teacher-detail") {
      if (!id) return;
      state.activeNav = "teachers";
      state.selectedTeacherId = id;
      state.teacherDetailTab = "classes";
      state.teacherDetailData = null;
      state.teacherDetailError = "";
      state.selectedClassId = null;
      state.classDetailData = null;
      state.classDetailError = "";
      state.classDetailLoading = false;
      state.classRosterSearch = "";
      state.classRosterStatusFilter = "all";
      loadTeacherDetail(id, false);
    } else if (action === "back-to-teachers-list") {
      clearDetailSelection();
      state.activeNav = "teachers";
      render();
    } else if (action === "refresh-teacher-detail") {
      if (state.selectedTeacherId) {
        var retryTeacher = !state.teacherDetailData;
        loadBootstrap(false, { quiet: true, quietToast: true });
        loadTeacherDetail(state.selectedTeacherId, !retryTeacher);
      }
    } else if (action === "teacher-detail-tab") {
      state.teacherDetailTab = actEl.getAttribute("data-tab") || "classes";
      render();
    } else if (action === "open-class-detail") {
      var classId = actEl.getAttribute("data-class-id");
      var teacherIdAttr = actEl.getAttribute("data-teacher-id");
      if (!classId) return;
      state.activeNav = "teachers";
      if (teacherIdAttr) state.selectedTeacherId = teacherIdAttr;
      state.selectedClassId = classId;
      state.classDetailData = null;
      state.classDetailError = "";
      state.classRosterSearch = "";
      state.classRosterStatusFilter = "all";
      loadClassDetail(classId, false);
    } else if (action === "back-to-teacher-detail") {
      var targetTeacherId = id || state.selectedTeacherId;
      state.selectedClassId = null;
      state.classDetailData = null;
      state.classDetailError = "";
      state.classDetailLoading = false;
      state.classRosterSearch = "";
      state.classRosterStatusFilter = "all";
      if (targetTeacherId) {
        state.selectedTeacherId = targetTeacherId;
        if (state.teacherDetailData && state.teacherDetailData.teacher && String(state.teacherDetailData.teacher.id) === String(targetTeacherId)) {
          render();
        } else {
          state.teacherDetailData = null;
          loadTeacherDetail(targetTeacherId, false);
        }
      } else {
        render();
      }
    } else if (action === "refresh-class-detail") {
      if (state.selectedClassId) {
        var retryClass = !state.classDetailData;
        loadClassDetail(state.selectedClassId, !retryClass);
      }
    } else if (action === "open-add-whitelist") {
      openModal({ type: "whitelist", mode: "add", item: {} });
    } else if (action === "open-batch-whitelist") {
      openModal({ type: "batch-whitelist", rawText: "" });
    } else if (action === "edit-whitelist") {
      var wl = findWhitelistById(id);
      if (wl) openModal({ type: "whitelist", mode: "edit", item: wl });
    } else if (action === "toggle-whitelist") {
      handleToggleWhitelist(id);
    } else if (action === "delete-whitelist") {
      var wlDel = findWhitelistById(id);
      if (wlDel) openModal({ type: "delete-whitelist", item: wlDel });
    } else if (action === "confirm-delete-whitelist") {
      state.modalBusy = true;
      renderModal();
      adminRequest("/api/tp/v1/admin/whitelist/" + encodeURIComponent(id), { method: "DELETE" })
        .then(function () {
          state.modalBusy = false;
          state.modal = null;
          showToast("已从白名单删除", "success");
          return loadBootstrap(false);
        })
        .catch(function (err) {
          state.modalBusy = false;
          renderModal();
          showToast(err.message || "删除失败", "error");
        });
    } else if (action === "teacher-filter") {
      state.teacherStatusFilter = actEl.getAttribute("data-val") || "all";
      render();
    } else if (action === "open-grant-teacher") {
      var tGrant = findTeacherById(id);
      if (tGrant && tGrant.status !== "disabled") {
        openModal({
          type: "grant-teacher",
          teacher: tGrant,
          amount: 10000000,
          reason: "",
          requestId: makeRequestId()
        });
      }
    } else if (action === "open-toggle-teacher") {
      var tToggle = findTeacherById(id);
      if (tToggle) openModal({ type: "toggle-teacher", teacher: tToggle });
    } else if (action === "confirm-toggle-teacher") {
      state.modalBusy = true;
      renderModal();
      adminRequest("/api/tp/v1/admin/teachers/" + encodeURIComponent(id) + "/toggle-status", {
        method: "POST",
        body: {}
      }).then(function (res) {
        state.modalBusy = false;
        state.modal = null;
        showToast(res.status === "disabled" ? "已停用教师账号" : "已恢复教师账号", "success");
        var p = loadBootstrap(false);
        if (state.selectedTeacherId) {
          loadTeacherDetail(state.selectedTeacherId, true, { quietToast: true });
        }
        return p;
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "状态切换失败", "error");
      });
    } else if (action === "app-filter") {
      state.appFilter = actEl.getAttribute("data-val") || "pending";
      render();
    } else if (action === "open-approve-app") {
      var appApprove = findApplicationById(id);
      if (appApprove) openModal({ type: "approve-app", app: appApprove });
    } else if (action === "open-reject-app") {
      var appReject = findApplicationById(id);
      if (appReject) openModal({ type: "reject-app", app: appReject });
    }
  });

  document.addEventListener("input", function (ev) {
    var el = ev.target;
    if (!el || !el.id) return;
    if (el.id === "smtp-test-email") {
      state.smtpTestEmail = el.value;
    } else if (el.id === "whitelist-search-input") {
      state.whitelistSearch = el.value;
      var wlWrap = document.getElementById("whitelist-table-wrap");
      if (wlWrap) wlWrap.innerHTML = renderWhitelistTableBody();
    } else if (el.id === "wl-email" && state.modal && state.modal.type === "whitelist") {
      var singleErrBox = document.getElementById("wl-single-email-error");
      var rawSingle = (el.value || "").trim();
      if (!rawSingle) {
        state.modal.validationError = "";
        if (singleErrBox) singleErrBox.innerHTML = "";
      } else {
        var checkSingle = validateFullEmail(rawSingle);
        state.modal.validationError = checkSingle.valid ? "" : checkSingle.error;
        if (singleErrBox) {
          singleErrBox.innerHTML = checkSingle.valid
            ? ""
            : '<div class="inline-error-box">' + escapeHtml(checkSingle.error) + "</div>";
        }
      }
    } else if (el.id === "wl-batch-text" && state.modal && state.modal.type === "batch-whitelist") {
      state.modal.rawText = el.value;
      var previewWrap = document.getElementById("wl-batch-preview");
      if (previewWrap) previewWrap.innerHTML = renderBatchWhitelistPreviewHtml(el.value);
      var parsedPreview = parseBatchWhitelistText(el.value);
      var batchSubmitBtn = document.getElementById("wl-batch-submit-btn");
      if (batchSubmitBtn) {
        batchSubmitBtn.disabled = state.modalBusy || parsedPreview.invalidItems.length > 0;
      }
    } else if (el.id === "grant-teacher-tokens" && state.modal && state.modal.type === "grant-teacher") {
      refreshGrantTeacherPreview();
    } else if (el.id === "grant-teacher-reason" && state.modal && state.modal.type === "grant-teacher") {
      state.modal.reason = el.value;
    } else if (el.id === "teacher-search-input") {
      state.teacherSearch = el.value;
      var tWrap = document.getElementById("teachers-table-wrap");
      if (tWrap) tWrap.innerHTML = renderTeachersTableBody();
    } else if (el.id === "class-roster-search-input") {
      state.classRosterSearch = el.value;
      var crWrap = document.getElementById("class-roster-table-wrap");
      if (crWrap && state.classDetailData) {
        crWrap.innerHTML = renderClassRosterTableBody(state.classDetailData.roster);
      }
    } else if (el.id === "app-search-input") {
      state.appSearch = el.value;
      var aWrap = document.getElementById("apps-table-wrap");
      if (aWrap) aWrap.innerHTML = renderApplicationsTableBody();
    }
  });

  document.addEventListener("change", function (ev) {
    var el = ev.target;
    if (!el || !el.id) return;
    if (el.id === "whitelist-status-filter") {
      state.whitelistStatusFilter = el.value || "all";
      var wlWrap2 = document.getElementById("whitelist-table-wrap");
      if (wlWrap2) wlWrap2.innerHTML = renderWhitelistTableBody();
    } else if (el.id === "class-roster-status-filter") {
      state.classRosterStatusFilter = el.value || "all";
      var crWrap2 = document.getElementById("class-roster-table-wrap");
      if (crWrap2 && state.classDetailData) {
        crWrap2.innerHTML = renderClassRosterTableBody(state.classDetailData.roster);
      }
    }
  });

  document.addEventListener("submit", function (ev) {
    var form = ev.target;
    if (!form || !form.id) return;
    ev.preventDefault();

    if (form.id === "admin-login-form") {
      if (state.loginBusy) return;
      var uname = (document.getElementById("admin-username").value || "").trim();
      var pwd = document.getElementById("admin-password").value || "";
      if (!uname || !pwd) {
        state.loginError = "请输入管理员用户名和密码";
        render();
        return;
      }
      state.loginBusy = true;
      state.loginError = "";
      state.username = uname;
      render();

      adminRequest("/api/v1/auth/staff/login", {
        method: "POST",
        auth: false,
        body: { username: uname, password: pwd }
      }).then(function (res) {
        if (!res || !res.token || (res.role && res.role !== "platform_admin")) {
          throw new Error("当前账号不具备平台管理员（platform_admin）权限");
        }
        state.loginBusy = false;
        saveAuthSession(res.token, res.username || uname);
        showToast("登录成功，欢迎进入浣溪运营管理后台", "success");
        return loadBootstrap(false);
      }).catch(function (err) {
        state.loginBusy = false;
        state.loginError = err.message || "账号或密码错误";
        render();
      });
      return;
    }

    if (form.id === "smtp-test-form") {
      if (state.smtpBusy) return;
      var emailEl = document.getElementById("smtp-test-email");
      var toEmail = (emailEl ? emailEl.value : state.smtpTestEmail).trim();
      if (!toEmail || toEmail.indexOf("@") < 1) {
        showToast("请输入有效的测试收件邮箱地址", "warn");
        return;
      }
      state.smtpTestEmail = toEmail;
      state.smtpBusy = true;
      render();
      adminRequest("/api/tp/v1/admin/smtp/test", {
        method: "POST",
        body: { toEmail: toEmail }
      }).then(function (res) {
        state.smtpBusy = false;
        render();
        showToast((res && res.message) || ("测试邮件已发送至 " + toEmail), "success");
      }).catch(function (err) {
        state.smtpBusy = false;
        render();
        showToast(err.message || "测试邮件发送失败", "error");
      });
      return;
    }

    if (form.id === "whitelist-single-form" && state.modal && state.modal.type === "whitelist") {
      if (state.modalBusy) return;
      var wlEmail = (document.getElementById("wl-email").value || "").trim();
      var wlName = (document.getElementById("wl-name").value || "").trim();
      var wlSchool = (document.getElementById("wl-school").value || "").trim();
      var wlNote = (document.getElementById("wl-note").value || "").trim();
      var wlStatusEl = document.getElementById("wl-status");
      var wlStatus = wlStatusEl ? wlStatusEl.value : "active";

      var emailCheck = validateFullEmail(wlEmail);
      if (!emailCheck.valid) {
        state.modal.validationError = emailCheck.error;
        var singleErrEl = document.getElementById("wl-single-email-error");
        if (singleErrEl) {
          singleErrEl.innerHTML = '<div class="inline-error-box">' + escapeHtml(emailCheck.error) + "</div>";
        }
        showToast(emailCheck.error, "warn");
        return;
      }

      state.modal.validationError = "";
      var isEditWl = state.modal.mode === "edit";
      var wlPath = isEditWl
        ? "/api/tp/v1/admin/whitelist/" + encodeURIComponent(state.modal.item.id)
        : "/api/tp/v1/admin/whitelist";
      var wlPayload = {
        email: emailCheck.email,
        targetRole: "teacher",
        presetName: wlName,
        presetSchool: wlSchool,
        note: wlNote
      };
      if (isEditWl) wlPayload.status = wlStatus;

      state.modalBusy = true;
      renderModal();
      adminRequest(wlPath, {
        method: isEditWl ? "PUT" : "POST",
        body: wlPayload
      }).then(function () {
        state.modalBusy = false;
        state.modal = null;
        showToast(isEditWl ? "白名单记录已更新" : "已添加白名单邮箱", "success");
        return loadBootstrap(false);
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "保存白名单失败", "error");
      });
      return;
    }

    if (form.id === "whitelist-batch-form" && state.modal && state.modal.type === "batch-whitelist") {
      if (state.modalBusy) return;
      var rawText = (document.getElementById("wl-batch-text").value || "").trim();

      state.modal.rawText = rawText;

      if (!rawText) {
        showToast("请粘贴至少一条完整教师邮箱", "warn");
        return;
      }
      var batchParsed = parseBatchWhitelistText(rawText);
      if (batchParsed.invalidItems.length) {
        var previewBox = document.getElementById("wl-batch-preview");
        if (previewBox) previewBox.innerHTML = renderBatchWhitelistPreviewHtml(rawText);
        showToast(BARE_DOMAIN_SUFFIX_MSG, "warn");
        return;
      }
      if (!batchParsed.validItems.length) {
        showToast("未解析到有效邮箱条目", "warn");
        return;
      }

      state.modalBusy = true;
      renderModal();
      adminRequest("/api/tp/v1/admin/whitelist", {
        method: "POST",
        body: {
          rawText: rawText,
          targetRole: "teacher"
        }
      }).then(function (res) {
        state.modalBusy = false;
        state.modal = null;
        var msg = (res && res.message) || (res && res.createdCount !== undefined
          ? ("已导入 " + res.createdCount + " 条白名单邮箱" + (res.skippedCount ? ("，跳过重复 " + res.skippedCount + " 条") : ""))
          : "批量白名单导入成功");
        showToast(msg, "success");
        return loadBootstrap(false);
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "批量导入失败", "error");
      });
      return;
    }

    if (form.id === "grant-teacher-form" && state.modal && state.modal.type === "grant-teacher") {
      if (state.modalBusy) return;
      var gm = state.modal;
      var tokensEl = document.getElementById("grant-teacher-tokens");
      var reasonEl = document.getElementById("grant-teacher-reason");
      var badInput = !!(tokensEl && tokensEl.validity && tokensEl.validity.badInput);
      var parsedAmount = parseGrantTokenAmount(tokensEl ? tokensEl.value : "", badInput);
      var reasonVal = (reasonEl ? reasonEl.value : (gm.reason || "")).trim();

      if (!parsedAmount.valid) {
        refreshGrantTeacherPreview();
        showToast(parsedAmount.error, "warn");
        return;
      }
      if (reasonVal.length > 300) {
        showToast("备注说明不能超过 300 字", "warn");
        return;
      }

      var deltaTokens = parsedAmount.value;
      gm.amount = deltaTokens;
      gm.reason = reasonVal;
      state.modalBusy = true;
      renderModal();

      adminRequest("/api/tp/v1/admin/teachers/" + encodeURIComponent(gm.teacher.id) + "/grant-quota", {
        method: "POST",
        body: {
          deltaTokens: deltaTokens,
          reason: reasonVal,
          requestId: gm.requestId
        }
      }).then(function () {
        state.modalBusy = false;
        state.modal = null;
        showToast("已为 " + gm.teacher.name + " 发放 " + fmtCompact(deltaTokens) + " Token", "success");
        var p = loadBootstrap(false);
        if (state.selectedTeacherId) {
          loadTeacherDetail(state.selectedTeacherId, true, { quietToast: true });
        }
        return p;
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "发放 Token 失败", "error");
      });
      return;
    }

    if (form.id === "approve-app-form" && state.modal && state.modal.type === "approve-app") {
      if (state.modalBusy) return;
      var appA = state.modal.app;
      var approvedTokens = toInt(document.getElementById("app-approved-tokens").value, 0);
      var reviewNoteA = (document.getElementById("app-review-note").value || "").trim();
      if (approvedTokens < 1) {
        showToast("实批 Token 额度须为大于 0 的整数", "warn");
        return;
      }
      state.modalBusy = true;
      renderModal();
      adminRequest("/api/tp/v1/admin/applications/" + encodeURIComponent(appA.id) + "/approve", {
        method: "POST",
        body: {
          approvedTokens: approvedTokens,
          reviewNote: reviewNoteA
        }
      }).then(function () {
        state.modalBusy = false;
        state.modal = null;
        showToast("已审批通过，发放 " + fmtCompact(approvedTokens) + " Token", "success");
        var p = loadBootstrap(false);
        if (state.selectedTeacherId) {
          loadTeacherDetail(state.selectedTeacherId, true, { quietToast: true });
        }
        return p;
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "审批失败", "error");
      });
      return;
    }

    if (form.id === "reject-app-form" && state.modal && state.modal.type === "reject-app") {
      if (state.modalBusy) return;
      var appR = state.modal.app;
      var reviewNoteR = (document.getElementById("app-reject-note").value || "").trim();
      if (!reviewNoteR) {
        showToast("请填写驳回理由", "warn");
        return;
      }
      state.modalBusy = true;
      renderModal();
      adminRequest("/api/tp/v1/admin/applications/" + encodeURIComponent(appR.id) + "/reject", {
        method: "POST",
        body: { reviewNote: reviewNoteR }
      }).then(function () {
        state.modalBusy = false;
        state.modal = null;
        showToast("已驳回该扩容申请", "success");
        var p = loadBootstrap(false);
        if (state.selectedTeacherId) {
          loadTeacherDetail(state.selectedTeacherId, true, { quietToast: true });
        }
        return p;
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "驳回操作失败", "error");
      });
    }
  });

  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape" && state.modal && !state.modalBusy) {
      closeModal();
    }
  });

  /* ========================================================================
     初始化入口
     ======================================================================== */
  if (state.token) {
    loadBootstrap(false);
  } else {
    render();
  }
})();
