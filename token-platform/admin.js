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
    eduSearch: "",
    eduStatusFilter: "all",
    whitelistSearch: "",
    whitelistRoleFilter: "all",
    whitelistStatusFilter: "all",
    teacherSearch: "",
    teacherStatusFilter: "all",
    appFilter: "pending",
    appSearch: "",
    modal: null,
    modalBusy: false
  };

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
  function getStoredToken() {
    try {
      return (window.localStorage && window.localStorage.getItem(TOKEN_KEY)) || "";
    } catch (e) {
      return "";
    }
  }

  function getStoredUsername() {
    try {
      return (window.localStorage && window.localStorage.getItem(USER_KEY)) || "";
    } catch (e) {
      return "";
    }
  }

  function saveAuthSession(token, username) {
    state.token = token || "";
    state.username = username || "admin";
    try {
      if (window.localStorage) {
        if (token) window.localStorage.setItem(TOKEN_KEY, token);
        else window.localStorage.removeItem(TOKEN_KEY);
        if (username) window.localStorage.setItem(USER_KEY, username);
        else window.localStorage.removeItem(USER_KEY);
      }
    } catch (e) {}
  }

  function clearAuthSession() {
    state.token = "";
    state.username = "";
    state.bootstrap = null;
    state.modal = null;
    state.modalBusy = false;
    try {
      if (window.localStorage) {
        window.localStorage.removeItem(TOKEN_KEY);
        window.localStorage.removeItem(USER_KEY);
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

  function loadBootstrap(silent) {
    if (!state.token) {
      render();
      return Promise.resolve();
    }
    state.booting = !state.bootstrap || !silent;
    state.bootError = "";
    if (!silent) render();
    return adminRequest("/api/tp/v1/admin/bootstrap").then(function (res) {
      state.bootstrap = normalizeBootstrap(res);
      state.booting = false;
      state.bootError = "";
      render();
      if (silent) showToast("数据已刷新", "success");
    }).catch(function (err) {
      state.booting = false;
      if (state.token) {
        state.bootError = err.message || "加载运营后台数据失败";
        render();
        showToast(state.bootError, "error");
      }
    });
  }

  function normalizeBootstrap(res) {
    var d = res || {};
    var ov = d.overview || {};
    var smtp = d.smtpStatus || {};
    return {
      overview: {
        totalEduDomains: Number(ov.totalEduDomains || 0),
        activeEduDomains: Number(ov.activeEduDomains || 0),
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
        hostMasked: smtp.hostMasked || "未配置",
        fromMasked: smtp.fromMasked || "未配置",
        port: smtp.port || "—"
      },
      eduDomains: Array.isArray(d.eduDomains) ? d.eduDomains : [],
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
                '<div class="auth-subtitle">课程算力管理平台 · 高校准入、教师授信与扩容审批中心</div>' +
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
    var admissionCount = data.eduDomains.length + data.whitelist.length;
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
          '<div class="teacher-profile-school">platform_admin · 全局准入与额度管理</div>' +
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
            '<span class="nav-item-label">准入名单配置</span>' +
            '<span class="nav-badge mono">' + admissionCount + "</span>" +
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

    var smtpBadge = smtp.configured
      ? '<span class="status-pill is-active">已就绪</span>'
      : '<span class="status-pill is-warn">未配置</span>';

    var smtpGuideHtml = !smtp.configured
      ? (
        '<div class="smtp-guide-box">' +
          '<div><strong>当前未检测到完整 SMTP 环境变量配置</strong>，邮件验证码与测试发送将不可用。请在服务运行环境中配置以下变量后重启服务：</div>' +
          '<code class="smtp-env-code mono">SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD / SMTP_FROM</code>' +
        "</div>"
      )
      : "";

    var kpiHtml =
      '<div class="admin-kpi-grid">' +
        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>平台累计授信总额</span><span class="text-xs text-faint">Token</span></div>' +
          '<div class="kpi-value mono">' + escapeHtml(fmtCompact(ov.totalGrantedQuota)) + "</div>" +
          '<div class="kpi-sub mono">精确值 ' + escapeHtml(fmtNum(ov.totalGrantedQuota)) + "</div>" +
        "</div>" +

        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>在开班级分配占用</span><span class="text-xs text-faint">已划拨</span></div>' +
          '<div class="kpi-value mono text-primary">' + escapeHtml(fmtCompact(ov.activeAllocatedQuota)) + "</div>" +
          '<div class="kpi-sub">在开班级 <span class="mono fw-600">' + fmtNum(ov.activeClasses) + '</span> 个 · 已归档 <span class="mono">' + fmtNum(ov.archivedClasses) + "</span> 个</div>" +
        "</div>" +

        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>全平台真实已消耗</span><span class="text-xs text-faint">中继实耗</span></div>' +
          '<div class="kpi-value mono">' + escapeHtml(fmtCompact(ov.totalConsumedTokens)) + "</div>" +
          '<div class="kpi-sub">今日消耗 <span class="mono fw-600 text-emerald">' + escapeHtml(fmtCompact(ov.todayConsumedTokens)) + '</span>（' + escapeHtml(fmtNum(ov.todayConsumedTokens)) + "）</div>" +
        "</div>" +

        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>教师总池待分配余量</span><span class="text-xs text-faint">可发/可调减</span></div>' +
          '<div class="kpi-value mono text-emerald">' + escapeHtml(fmtCompact(ov.poolAvailableTotal)) + "</div>" +
          '<div class="kpi-sub">占平台累计授信 <span class="mono fw-600">' + escapeHtml(fmtPct(ov.poolAvailableTotal, ov.totalGrantedQuota)) + "</span></div>" +
        "</div>" +

        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>合作高校后缀 & 白名单</span><span class="text-xs text-faint">准入配置</span></div>' +
          '<div class="kpi-value mono">' + fmtNum(ov.activeEduDomains) + ' <span class="text-sm text-muted fw-500">/ ' + fmtNum(ov.totalEduDomains) + " 后缀</span></div>" +
          '<div class="kpi-sub">特批个人邮箱白名单 <span class="mono fw-600">' + fmtNum(ov.totalWhitelist) + "</span> 条</div>" +
        "</div>" +

        '<div class="kpi-card">' +
          '<div class="kpi-label"><span>注册教师 & 已认领学生</span><span class="text-xs text-faint">平台规模</span></div>' +
          '<div class="kpi-value mono">' + fmtNum(ov.activeTeachers) + ' <span class="text-sm text-muted fw-500">/ ' + fmtNum(ov.totalTeachers) + " 教师</span></div>" +
          '<div class="kpi-sub">已认领学生 <span class="mono fw-600">' + fmtNum(ov.claimedStudents) + "</span> 人</div>" +
        "</div>" +
      "</div>";

    var smtpCardHtml =
      '<div class="card">' +
        '<div class="card-header">' +
          '<div>' +
            '<div class="card-title">邮件验证码（SMTP）通道状态与自检</div>' +
            '<div class="card-sub">用于教师/学生注册及找回密码邮箱验证码投递</div>' +
          "</div>" +
          smtpBadge +
        "</div>" +
        '<div class="card-padded">' +
          '<div class="smtp-kv-grid">' +
            '<div class="smtp-kv-box">' +
              '<div class="smtp-kv-label">发件服务器 (Host)</div>' +
              '<div class="smtp-kv-val mono" title="' + escapeHtml(smtp.hostMasked) + '">' + escapeHtml(smtp.hostMasked) + "</div>" +
            "</div>" +
            '<div class="smtp-kv-box">' +
              '<div class="smtp-kv-label">SMTP 端口</div>' +
              '<div class="smtp-kv-val mono">' + escapeHtml(String(smtp.port || "—")) + "</div>" +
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
            '<div class="card-title">高频运营快捷入口</div>' +
            '<div class="card-sub">快速维护合作院校准入与教师算力池</div>' +
          "</div>" +
        "</div>" +
        '<div class="card-padded">' +
          '<div class="quick-actions-list">' +
            '<div class="quick-action-item">' +
              '<div>' +
                '<div class="quick-action-title">+ 添加高校邮箱后缀</div>' +
                '<div class="quick-action-desc">开通合作高校教育域名自注册与学生邮箱校验</div>' +
              "</div>" +
              '<button type="button" class="btn btn-soft-primary btn-sm" data-action="quick-add-edu">+ 新增后缀</button>' +
            "</div>" +
            '<div class="quick-action-item">' +
              '<div>' +
                '<div class="quick-action-title">+ 添加白名单邮箱</div>' +
                '<div class="quick-action-desc">特批无教育邮箱的合作教师或指定学生准入</div>' +
              "</div>" +
              '<button type="button" class="btn btn-soft-primary btn-sm" data-action="quick-add-whitelist">+ 添加白名单</button>' +
            "</div>" +
            '<div class="quick-action-item">' +
              '<div>' +
                '<div class="quick-action-title">去给教师发放 Token</div>' +
                '<div class="quick-action-desc">查看教师算力台账，直接增发额度或调减未占用余额</div>' +
              "</div>" +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="quick-goto-teachers">进入台账 →</button>' +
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
     模块 2：准入名单配置 (admission)
     ======================================================================== */
  function filterEduDomains() {
    var list = getData().eduDomains;
    var q = state.eduSearch.trim().toLowerCase();
    return list.filter(function (item) {
      if (state.eduStatusFilter !== "all" && item.status !== state.eduStatusFilter) return false;
      if (!q) return true;
      return (
        String(item.schoolName || "").toLowerCase().indexOf(q) >= 0 ||
        String(item.domainSuffix || "").toLowerCase().indexOf(q) >= 0 ||
        String(item.note || "").toLowerCase().indexOf(q) >= 0
      );
    });
  }

  function renderEduDomainTableBody() {
    var rows = filterEduDomains();
    if (!rows.length) {
      return (
        '<div class="table-empty">' +
          (getData().eduDomains.length
            ? "未找到匹配的高校邮箱后缀，请调整筛选条件。"
            : "暂无合作高校教育邮箱后缀，点击右上角「+ 新增高校后缀」开始配置。") +
        "</div>"
      );
    }

    var trs = rows.map(function (item) {
      var isActive = item.status === "active";
      var statusPill = isActive
        ? '<span class="status-pill is-active">启用</span>'
        : '<span class="status-pill is-paused">已停用</span>';
      var toggleLabel = isActive ? "停用" : "启用";
      var toggleCls = isActive ? "btn-danger-outline" : "btn-soft-success";

      return (
        "<tr>" +
          '<td><div class="td-main">' + escapeHtml(item.schoolName) + "</div></td>" +
          '<td><span class="mono fw-600 text-ink">' + escapeHtml(item.domainSuffix) + "</span></td>" +
          '<td>' +
            '<span class="mono fw-600">' + escapeHtml(fmtCompact(item.defaultTrialQuota)) + "</span>" +
            '<div class="td-sub mono">' + escapeHtml(fmtNum(item.defaultTrialQuota)) + " Token</div>" +
          "</td>" +
          '<td class="col-nowrap">' +
            '<span class="mono">教师 ' + fmtNum(item.teacherCount) + "</span>" +
            ' <span class="text-faint">·</span> ' +
            '<span class="mono">学生 ' + fmtNum(item.studentCount) + "</span>" +
          "</td>" +
          '<td class="col-status">' + statusPill + "</td>" +
          '<td><div class="app-reason-cell text-muted">' + (item.note ? escapeHtml(item.note) : "—") + "</div></td>" +
          '<td class="col-actions">' +
            '<div class="row-actions">' +
              '<button type="button" class="btn btn-secondary btn-xs" data-action="edit-edu-domain" data-id="' + escapeHtml(item.id) + '">编辑</button>' +
              '<button type="button" class="btn ' + toggleCls + ' btn-xs" data-action="toggle-edu-domain" data-id="' + escapeHtml(item.id) + '">' + toggleLabel + "</button>" +
              '<button type="button" class="btn btn-danger-ghost btn-xs" data-action="delete-edu-domain" data-id="' + escapeHtml(item.id) + '">删除</button>' +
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
              "<th>高校名称</th>" +
              "<th>教育邮箱后缀</th>" +
              "<th>新教师默认初始额度</th>" +
              "<th>已注册师生数</th>" +
              "<th>状态</th>" +
              "<th>备注</th>" +
              '<th class="col-actions">操作</th>' +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function filterWhitelist() {
    var list = getData().whitelist;
    var q = state.whitelistSearch.trim().toLowerCase();
    return list.filter(function (item) {
      if (state.whitelistRoleFilter !== "all" && item.targetRole !== state.whitelistRoleFilter) return false;
      if (state.whitelistStatusFilter === "disabled" && item.status !== "disabled") return false;
      if (state.whitelistStatusFilter === "registered" && !(item.status !== "disabled" && item.isRegistered)) return false;
      if (state.whitelistStatusFilter === "pending" && !(item.status !== "disabled" && !item.isRegistered)) return false;
      if (!q) return true;
      return (
        String(item.email || "").toLowerCase().indexOf(q) >= 0 ||
        String(item.presetName || "").toLowerCase().indexOf(q) >= 0 ||
        String(item.presetSchool || "").toLowerCase().indexOf(q) >= 0 ||
        String(item.note || "").toLowerCase().indexOf(q) >= 0
      );
    });
  }

  function roleLabelHtml(role) {
    if (role === "teacher") return '<span class="status-pill is-info">教师</span>';
    if (role === "student") return '<span class="status-pill is-active">学生</span>';
    return '<span class="status-pill is-pending">通用</span>';
  }

  function renderWhitelistTableBody() {
    var rows = filterWhitelist();
    if (!rows.length) {
      return (
        '<div class="table-empty">' +
          (getData().whitelist.length
            ? "未找到匹配的白名单邮箱记录，请调整搜索或筛选条件。"
            : "暂无特批个人邮箱白名单，可通过「+ 单个添加白名单」或「+ 批量粘贴导入」添加。") +
        "</div>"
      );
    }

    var trs = rows.map(function (item) {
      var isDisabled = item.status === "disabled";
      var regStatusHtml = isDisabled
        ? '<span class="status-pill is-paused">已停用</span>'
        : item.isRegistered
          ? '<span class="status-pill is-active">已激活</span>' +
            (item.activatedAt ? '<div class="td-sub mono">' + escapeHtml(fmtTime(item.activatedAt)) + "</div>" : "")
          : '<span class="status-pill is-pending">待注册</span>';

      var metaParts = [];
      if (item.presetName) metaParts.push(item.presetName);
      if (item.presetSchool) metaParts.push(item.presetSchool);
      var metaMain = metaParts.length ? metaParts.join(" · ") : "—";

      var quotaHtml = item.customTrialQuota !== null && item.customTrialQuota !== undefined && item.customTrialQuota !== ""
        ? '<span class="mono fw-600 text-primary">' + escapeHtml(fmtCompact(item.customTrialQuota)) + '</span><div class="td-sub mono">' + escapeHtml(fmtNum(item.customTrialQuota)) + "</div>"
        : '<span class="text-muted">跟随默认</span>';

      var toggleLabel = isDisabled ? "启用" : "停用";
      var toggleCls = isDisabled ? "btn-soft-success" : "btn-danger-outline";

      return (
        "<tr>" +
          '<td><span class="mono fw-600 text-ink">' + escapeHtml(item.email) + "</span></td>" +
          '<td class="col-nowrap">' + roleLabelHtml(item.targetRole) + "</td>" +
          "<td>" +
            '<div class="td-main">' + escapeHtml(metaMain) + "</div>" +
            (item.note ? '<div class="td-sub">' + escapeHtml(item.note) + "</div>" : "") +
          "</td>" +
          "<td>" + quotaHtml + "</td>" +
          '<td class="col-status">' + regStatusHtml + "</td>" +
          '<td class="col-actions">' +
            '<div class="row-actions">' +
              '<button type="button" class="btn btn-secondary btn-xs" data-action="edit-whitelist" data-id="' + escapeHtml(item.id) + '">编辑</button>' +
              '<button type="button" class="btn ' + toggleCls + ' btn-xs" data-action="toggle-whitelist" data-id="' + escapeHtml(item.id) + '">' + toggleLabel + "</button>" +
              '<button type="button" class="btn btn-danger-ghost btn-xs" data-action="delete-whitelist" data-id="' + escapeHtml(item.id) + '">移除</button>' +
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
              "<th>邮箱地址</th>" +
              "<th>适用角色</th>" +
              "<th>姓名与学校备注</th>" +
              "<th>预设教师初始额度</th>" +
              "<th>注册激活状态</th>" +
              '<th class="col-actions">操作</th>' +
            "</tr>" +
          "</thead>" +
          "<tbody>" + trs + "</tbody>" +
        "</table>" +
      "</div>"
    );
  }

  function renderAdmissionPage() {
    var data = getData();
    return (
      renderPageHeader(
        "准入名单配置",
        "管理合作高校教育邮箱后缀与特批个人邮箱白名单，控制平台注册准入与初始授信额度"
      ) +

      /* A. 合作高校教育邮箱后缀 */
      '<div class="admin-section-block">' +
        '<div class="section-header" style="margin-top:0;">' +
          '<div>' +
            '<div class="section-title">A. 合作高校教育邮箱后缀</div>' +
            '<div class="section-sub">供教师自注册及学生教育邮箱校验（支持主域名及下级子域名，如 stu@mail.bjtu.edu.cn 自动匹配 @bjtu.edu.cn）</div>' +
          "</div>" +
        "</div>" +
        '<div class="section-toolbar">' +
          '<div class="toolbar-left">' +
            '<div class="search-input-wrap search-input-wide">' +
              '<input type="search" id="edu-search-input" class="form-input search-input" placeholder="搜索高校名称或后缀..." value="' + escapeHtml(state.eduSearch) + '">' +
            "</div>" +
            '<div class="filter-pills">' +
              '<button type="button" class="filter-pill ' + (state.eduStatusFilter === "all" ? "active" : "") + '" data-action="edu-filter" data-val="all">全部 <span class="mono">(' + data.eduDomains.length + ")</span></button>" +
              '<button type="button" class="filter-pill ' + (state.eduStatusFilter === "active" ? "active" : "") + '" data-action="edu-filter" data-val="active">启用</button>' +
              '<button type="button" class="filter-pill ' + (state.eduStatusFilter === "disabled" ? "active" : "") + '" data-action="edu-filter" data-val="disabled">已停用</button>' +
            "</div>" +
          "</div>" +
          '<div class="toolbar-right">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="open-add-edu">+ 新增高校后缀</button>' +
          "</div>" +
        "</div>" +
        '<div class="table-card" id="edu-table-wrap">' + renderEduDomainTableBody() + "</div>" +
      "</div>" +

      /* B. 特批个人邮箱白名单 */
      '<div class="admin-section-block">' +
        '<div class="section-header">' +
          '<div>' +
            '<div class="section-title">B. 特批个人邮箱白名单</div>' +
            '<div class="section-sub">供无教育邮箱的合作教师或特批学生准入，可单独预设教师初始算力额度</div>' +
          "</div>" +
        "</div>" +
        '<div class="section-toolbar">' +
          '<div class="toolbar-left">' +
            '<div class="search-input-wrap search-input-wide">' +
              '<input type="search" id="whitelist-search-input" class="form-input search-input" placeholder="搜索邮箱、姓名、学校或备注..." value="' + escapeHtml(state.whitelistSearch) + '">' +
            "</div>" +
            '<select id="whitelist-role-filter" class="form-select" aria-label="适用角色筛选">' +
              '<option value="all"' + (state.whitelistRoleFilter === "all" ? " selected" : "") + ">全部角色</option>" +
              '<option value="teacher"' + (state.whitelistRoleFilter === "teacher" ? " selected" : "") + ">仅限教师</option>" +
              '<option value="student"' + (state.whitelistRoleFilter === "student" ? " selected" : "") + ">仅限学生</option>" +
              '<option value="both"' + (state.whitelistRoleFilter === "both" ? " selected" : "") + ">教师/学生通用</option>" +
            "</select>" +
            '<select id="whitelist-status-filter" class="form-select" aria-label="激活状态筛选">' +
              '<option value="all"' + (state.whitelistStatusFilter === "all" ? " selected" : "") + ">全部状态</option>" +
              '<option value="registered"' + (state.whitelistStatusFilter === "registered" ? " selected" : "") + ">已激活</option>" +
              '<option value="pending"' + (state.whitelistStatusFilter === "pending" ? " selected" : "") + ">待注册</option>" +
              '<option value="disabled"' + (state.whitelistStatusFilter === "disabled" ? " selected" : "") + ">已停用</option>" +
            "</select>" +
          "</div>" +
          '<div class="toolbar-right">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="open-batch-whitelist">+ 批量粘贴导入</button>' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="open-add-whitelist">+ 单个添加白名单</button>' +
          "</div>" +
        "</div>" +
        '<div class="table-card" id="whitelist-table-wrap">' + renderWhitelistTableBody() + "</div>" +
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
            '<div class="td-main">' + escapeHtml(t.name) + (t.title ? ' <span class="text-muted fw-500">· ' + escapeHtml(t.title) + "</span>" : "") + "</div>" +
            '<div class="td-sub">' + escapeHtml(t.school || "未填写学校") + ' · <span class="mono">' + escapeHtml(t.email) + "</span></div>" +
          "</td>" +
          '<td class="col-status">' + statusPill + "</td>" +
          '<td class="col-nowrap">' +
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
              '<button type="button" class="btn btn-soft-primary btn-xs" data-action="open-grant-quota" data-id="' + escapeHtml(t.id) + '">发放 / 调减 Token</button>' +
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
        "检索全平台注册教师算力总池账本，支持直接增发额度、调减未占用余额及停用/恢复账号"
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

  function buildEduDomainModal(m) {
    var isEdit = m.mode === "edit";
    var title = isEdit ? "编辑合作高校邮箱后缀" : "新增合作高校邮箱后缀";
    var item = m.item || {};
    var defQuota = item.defaultTrialQuota !== undefined ? item.defaultTrialQuota : 5000000;

    return (
      '<div class="modal-panel modal-md">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">' + escapeHtml(title) + "</h3>" +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="edu-domain-form">' +
          '<div class="modal-body">' +
            '<div class="form-field">' +
              '<label class="form-label" for="edu-school-name">高校名称 <span class="required-mark">*</span></label>' +
              '<input type="text" id="edu-school-name" class="form-input" placeholder="例如：北京交通大学" value="' + escapeHtml(item.schoolName || "") + '" required>' +
            "</div>" +
            '<div class="form-field">' +
              '<label class="form-label" for="edu-domain-suffix">教育邮箱后缀 <span class="required-mark">*</span></label>' +
              '<input type="text" id="edu-domain-suffix" class="form-input mono" placeholder="例如：@bjtu.edu.cn" value="' + escapeHtml(item.domainSuffix || "") + '" required>' +
              '<div class="form-hint">须以 @ 开头且包含二级及以上域名（如 @bjtu.edu.cn），支持自动匹配下级邮件子域。</div>' +
            "</div>" +
            '<div class="form-field">' +
              '<label class="form-label" for="edu-default-quota">新教师默认初始额度（Token） <span class="required-mark">*</span></label>' +
              '<input type="number" id="edu-default-quota" class="form-input mono" min="0" step="100000" value="' + escapeHtml(String(defQuota)) + '" required>' +
              '<div class="preset-chips">' +
                '<button type="button" class="preset-chip" data-fill-input="edu-default-quota" data-val="2000000">200 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="edu-default-quota" data-val="5000000">500 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="edu-default-quota" data-val="10000000">1,000 万</button>' +
                '<button type="button" class="preset-chip" data-fill-input="edu-default-quota" data-val="20000000">2,000 万</button>' +
              "</div>" +
            "</div>" +
            (isEdit
              ? (
                '<div class="form-field">' +
                  '<label class="form-label" for="edu-status">准入状态</label>' +
                  '<select id="edu-status" class="form-select">' +
                    '<option value="active"' + (item.status === "active" ? " selected" : "") + ">启用（允许新注册与学生校验）</option>" +
                    '<option value="disabled"' + (item.status === "disabled" ? " selected" : "") + ">停用（暂不允许新用户通过该后缀注册）</option>" +
                  "</select>" +
                "</div>"
              )
              : "") +
            '<div class="form-field">' +
              '<label class="form-label" for="edu-note">备注说明</label>' +
              '<input type="text" id="edu-note" class="form-input" placeholder="例如：计算机学院合作试点" value="' + escapeHtml(item.note || "") + '">' +
            "</div>" +
          "</div>" +
          '<div class="modal-footer">' +
            '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
            '<button type="submit" class="btn btn-primary" ' + (state.modalBusy ? "disabled" : "") + '>' +
              (state.modalBusy ? "保存中..." : (isEdit ? "保存修改" : "确认新增")) +
            "</button>" +
          "</div>" +
        "</form>" +
      "</div>"
    );
  }

  function buildDeleteEduModal(m) {
    var item = m.item;
    return (
      '<div class="modal-panel modal-sm">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">确认删除高校邮箱后缀</h3>' +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<div class="modal-body">' +
          '<p style="font-size:13.5px;line-height:1.6;">确定删除高校 <strong>' + escapeHtml(item.schoolName) + '</strong> 的邮箱后缀 <span class="mono fw-700">' + escapeHtml(item.domainSuffix) + "</span> 吗？</p>" +
          '<p class="text-muted text-xs" style="margin-top:8px;line-height:1.5;">删除后将不再允许使用该邮箱后缀新注册教师或学生账号；已注册账号不受影响。</p>' +
        "</div>" +
        '<div class="modal-footer">' +
          '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
          '<button type="button" class="btn btn-danger" data-action="confirm-delete-edu" data-id="' + escapeHtml(item.id) + '" ' + (state.modalBusy ? "disabled" : "") + '>' +
            (state.modalBusy ? "删除中..." : "确认删除") +
          "</button>" +
        "</div>" +
      "</div>"
    );
  }

  function buildWhitelistModal(m) {
    var isEdit = m.mode === "edit";
    var item = m.item || {};
    var quotaVal = item.customTrialQuota !== null && item.customTrialQuota !== undefined ? String(item.customTrialQuota) : "";

    return (
      '<div class="modal-panel modal-md">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">' + (isEdit ? "编辑白名单邮箱" : "单个添加白名单邮箱") + "</h3>" +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="whitelist-single-form">' +
          '<div class="modal-body">' +
            '<div class="form-field">' +
              '<label class="form-label" for="wl-email">邮箱地址 <span class="required-mark">*</span></label>' +
              '<input type="email" id="wl-email" class="form-input mono" placeholder="例如：teacher.vip@163.com" value="' + escapeHtml(item.email || "") + '" required>' +
            "</div>" +
            '<div class="form-row-2">' +
              '<div class="form-field">' +
                '<label class="form-label" for="wl-role">适用角色 <span class="required-mark">*</span></label>' +
                '<select id="wl-role" class="form-select">' +
                  '<option value="teacher"' + ((item.targetRole || "teacher") === "teacher" ? " selected" : "") + ">教师 (teacher)</option>" +
                  '<option value="student"' + (item.targetRole === "student" ? " selected" : "") + ">学生 (student)</option>" +
                  '<option value="both"' + (item.targetRole === "both" ? " selected" : "") + ">通用 (both)</option>" +
                "</select>" +
              "</div>" +
              '<div class="form-field">' +
                '<label class="form-label" for="wl-quota">预设教师初始额度（留空跟随默认）</label>' +
                '<input type="number" id="wl-quota" class="form-input mono" min="0" step="100000" placeholder="留空表示跟随平台默认" value="' + escapeHtml(quotaVal) + '">' +
              "</div>" +
            "</div>" +
            '<div class="form-row-2">' +
              '<div class="form-field">' +
                '<label class="form-label" for="wl-name">预设姓名</label>' +
                '<input type="text" id="wl-name" class="form-input" placeholder="例如：张敏" value="' + escapeHtml(item.presetName || "") + '">' +
              "</div>" +
              '<div class="form-field">' +
                '<label class="form-label" for="wl-school">预设学校 / 单位</label>' +
                '<input type="text" id="wl-school" class="form-input" placeholder="例如：华中科技大学" value="' + escapeHtml(item.presetSchool || "") + '">' +
              "</div>" +
            "</div>" +
            (isEdit
              ? (
                '<div class="form-field">' +
                  '<label class="form-label" for="wl-status">白名单状态</label>' +
                  '<select id="wl-status" class="form-select">' +
                    '<option value="active"' + (item.status === "active" ? " selected" : "") + ">启用</option>" +
                    '<option value="disabled"' + (item.status === "disabled" ? " selected" : "") + ">已停用</option>" +
                  "</select>" +
                "</div>"
              )
              : "") +
            '<div class="form-field">' +
              '<label class="form-label" for="wl-note">备注</label>' +
              '<input type="text" id="wl-note" class="form-input" placeholder="例如：特邀外校企业导师" value="' + escapeHtml(item.note || "") + '">' +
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

  function buildBatchWhitelistModal() {
    return (
      '<div class="modal-panel modal-md">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">批量粘贴导入白名单邮箱</h3>' +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="whitelist-batch-form">' +
          '<div class="modal-body">' +
            '<div class="form-field">' +
              '<label class="form-label" for="wl-batch-text">邮箱名单文本 <span class="required-mark">*</span></label>' +
              '<textarea id="wl-batch-text" class="form-textarea mono" rows="6" placeholder="每行一条，支持以下格式：\nprof.li@163.com\nvip.wang@qq.com,王教授,武汉大学" required></textarea>' +
              '<div class="form-hint">每行格式：<span class="mono">email</span> 或 <span class="mono">email,姓名,学校</span>（支持英文或中文逗号分隔）。</div>' +
            "</div>" +
            '<div class="form-row-2">' +
              '<div class="form-field">' +
                '<label class="form-label" for="wl-batch-role">批量适用角色</label>' +
                '<select id="wl-batch-role" class="form-select">' +
                  '<option value="teacher">教师 (teacher)</option>' +
                  '<option value="student">学生 (student)</option>' +
                  '<option value="both">通用 (both)</option>' +
                "</select>" +
              "</div>" +
              '<div class="form-field">' +
                '<label class="form-label" for="wl-batch-quota">统一预设教师初始额度（可选）</label>' +
                '<input type="number" id="wl-batch-quota" class="form-input mono" min="0" step="100000" placeholder="留空表示跟随平台默认">' +
              "</div>" +
            "</div>" +
          "</div>" +
          '<div class="modal-footer">' +
            '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
            '<button type="submit" class="btn btn-primary" ' + (state.modalBusy ? "disabled" : "") + '>' +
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
          '<h3 class="modal-title">确认移除白名单邮箱</h3>' +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<div class="modal-body">' +
          '<p style="font-size:13.5px;line-height:1.6;">确定将邮箱 <span class="mono fw-700">' + escapeHtml(item.email) + "</span> 从特批白名单中移除吗？</p>" +
          '<p class="text-muted text-xs" style="margin-top:8px;line-height:1.5;">移除后该邮箱将不再享受白名单准入（除非匹配已启用的合作高校邮箱后缀）。</p>' +
        "</div>" +
        '<div class="modal-footer">' +
          '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
          '<button type="button" class="btn btn-danger" data-action="confirm-delete-whitelist" data-id="' + escapeHtml(item.id) + '" ' + (state.modalBusy ? "disabled" : "") + '>' +
            (state.modalBusy ? "移除中..." : "确认移除") +
          "</button>" +
        "</div>" +
      "</div>"
    );
  }

  function buildGrantQuotaModal(m) {
    var t = m.teacher;
    var mode = m.mode || "grant"; // "grant" | "deduct"
    var isGrant = mode === "grant";
    var poolAvail = Number(t.poolAvailable || 0);
    var amount = m.amount !== undefined ? m.amount : (isGrant ? 5000000 : Math.min(1000000, poolAvail));

    var chipsHtml = isGrant
      ? (
        '<button type="button" class="preset-chip" data-grant-chip="1000000">+100 万</button>' +
        '<button type="button" class="preset-chip" data-grant-chip="5000000">+500 万</button>' +
        '<button type="button" class="preset-chip" data-grant-chip="10000000">+1,000 万</button>' +
        '<button type="button" class="preset-chip" data-grant-chip="50000000">+5,000 万</button>'
      )
      : (
        '<button type="button" class="preset-chip" data-grant-chip="500000" ' + (poolAvail < 500000 ? "disabled" : "") + ">-50 万</button>" +
        '<button type="button" class="preset-chip" data-grant-chip="1000000" ' + (poolAvail < 1000000 ? "disabled" : "") + ">-100 万</button>" +
        '<button type="button" class="preset-chip" data-grant-chip="5000000" ' + (poolAvail < 5000000 ? "disabled" : "") + ">-500 万</button>" +
        '<button type="button" class="preset-chip" data-grant-chip="' + poolAvail + '" ' + (poolAvail <= 0 ? "disabled" : "") + '>全部退回 (' + escapeHtml(fmtCompact(poolAvail)) + ")</button>"
      );

    return (
      '<div class="modal-panel modal-md">' +
        '<div class="modal-header">' +
          '<h3 class="modal-title">发放 / 调减教师算力 · ' + escapeHtml(t.name) + "</h3>" +
          '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
        "</div>" +
        '<form id="grant-quota-form">' +
          '<div class="modal-body">' +
            '<div class="student-detail-grid">' +
              '<div class="detail-stat-box">' +
                '<div class="detail-stat-label">当前累计获批总额</div>' +
                '<div class="detail-stat-val mono">' + escapeHtml(fmtCompact(t.grantedTotal)) + "</div>" +
              "</div>" +
              '<div class="detail-stat-box">' +
                '<div class="detail-stat-label">在开班级占用</div>' +
                '<div class="detail-stat-val mono text-primary">' + escapeHtml(fmtCompact(t.activeAllocated)) + "</div>" +
              "</div>" +
              '<div class="detail-stat-box">' +
                '<div class="detail-stat-label">当前总池可用余额</div>' +
                '<div class="detail-stat-val mono text-emerald">' + escapeHtml(fmtCompact(poolAvail)) + "</div>" +
              "</div>" +
            "</div>" +

            '<div class="mode-switch-tabs">' +
              '<button type="button" class="mode-switch-btn ' + (isGrant ? "active" : "") + '" data-grant-mode="grant">直接增发算力额度 (+)</button>' +
              '<button type="button" class="mode-switch-btn is-deduct ' + (!isGrant ? "active" : "") + '" data-grant-mode="deduct">调减未占用可用余额 (−)</button>' +
            "</div>" +

            '<div class="form-field">' +
              '<label class="form-label" for="grant-amount">' +
                (isGrant ? "增发 Token 数量" : "调减 Token 数量（不可超过可用余额 " + escapeHtml(fmtNum(poolAvail)) + "）") +
                ' <span class="required-mark">*</span>' +
              "</label>" +
              '<input type="number" id="grant-amount" class="form-input mono" min="1" ' + (!isGrant ? ('max="' + poolAvail + '"') : "") + ' step="10000" value="' + escapeHtml(String(amount || "")) + '" required>' +
              '<div class="preset-chips">' + chipsHtml + "</div>" +
            "</div>" +

            '<div class="form-field">' +
              '<label class="form-label" for="grant-reason">操作说明 / 备注 <span class="required-mark">*</span></label>' +
              '<input type="text" id="grant-reason" class="form-input" placeholder="' + (isGrant ? "例如：教务立项追加课程算力额度" : "例如：学期末回收未使用总池余量") + '" value="' + escapeHtml(m.reason || "") + '" required>' +
            "</div>" +

            '<div class="preview-summary-box" id="grant-preview-box">' +
              renderGrantPreviewInner(t, mode, amount) +
            "</div>" +
            '<div id="grant-inline-err"></div>' +
          "</div>" +
          '<div class="modal-footer">' +
            '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
            '<button type="submit" id="grant-submit-btn" class="btn ' + (isGrant ? "btn-primary" : "btn-danger") + '" ' + (state.modalBusy ? "disabled" : "") + '>' +
              (state.modalBusy ? "提交中..." : (isGrant ? "确认增发额度" : "确认调减余额")) +
            "</button>" +
          "</div>" +
        "</form>" +
      "</div>"
    );
  }

  function renderGrantPreviewInner(t, mode, rawAmount) {
    var amt = Math.max(0, toInt(rawAmount, 0));
    var delta = mode === "grant" ? amt : -amt;
    var nextGranted = Number(t.grantedTotal || 0) + delta;
    var nextPool = Number(t.poolAvailable || 0) + delta;
    var invalid = amt <= 0 || (mode === "deduct" && amt > Number(t.poolAvailable || 0));

    return (
      "<div>" +
        '<div class="preview-summary-label">调整后累计获批总额</div>' +
        '<div class="preview-summary-val mono ' + (invalid ? "text-rose" : "") + '">' +
          (invalid ? "—" : escapeHtml(fmtCompact(nextGranted)) + ' <span class="text-xs fw-500 text-muted">(' + escapeHtml(fmtNum(nextGranted)) + ")</span>") +
        "</div>" +
      "</div>" +
      "<div>" +
        '<div class="preview-summary-label">调整后总池可用余额</div>' +
        '<div class="preview-summary-val mono ' + (invalid ? "text-rose" : "text-emerald") + '">' +
          (invalid ? "超出可调减范围" : escapeHtml(fmtCompact(nextPool)) + ' <span class="text-xs fw-500 text-muted">(' + escapeHtml(fmtNum(nextPool)) + ")</span>") +
        "</div>" +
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
    if (m.type === "edu-domain") panelHtml = buildEduDomainModal(m);
    else if (m.type === "delete-edu") panelHtml = buildDeleteEduModal(m);
    else if (m.type === "whitelist") panelHtml = buildWhitelistModal(m);
    else if (m.type === "batch-whitelist") panelHtml = buildBatchWhitelistModal();
    else if (m.type === "delete-whitelist") panelHtml = buildDeleteWhitelistModal(m);
    else if (m.type === "grant-quota") panelHtml = buildGrantQuotaModal(m);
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
          '<div class="text-xs text-muted">正在拉取全平台算力总账、准入名单与审批队列</div>' +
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
    if (state.activeNav === "teachers") return renderTeachersPage();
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
  function findEduById(id) {
    return getData().eduDomains.filter(function (x) { return String(x.id) === String(id); })[0] || null;
  }

  function findWhitelistById(id) {
    return getData().whitelist.filter(function (x) { return String(x.id) === String(id); })[0] || null;
  }

  function findTeacherById(id) {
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

  function handleToggleEduDomain(id) {
    var item = findEduById(id);
    if (!item) return;
    var nextStatus = item.status === "active" ? "disabled" : "active";
    adminRequest("/api/tp/v1/admin/edu-domains/" + encodeURIComponent(id), {
      method: "PUT",
      body: {
        domainSuffix: item.domainSuffix,
        schoolName: item.schoolName,
        defaultTrialQuota: item.defaultTrialQuota,
        status: nextStatus,
        note: item.note || ""
      }
    }).then(function () {
      showToast((nextStatus === "active" ? "已启用 " : "已停用 ") + item.domainSuffix, "success");
      return loadBootstrap(false);
    }).catch(function (err) {
      showToast(err.message || "更新状态失败", "error");
    });
  }

  function handleToggleWhitelist(id) {
    var item = findWhitelistById(id);
    if (!item) return;
    var nextStatus = item.status === "disabled" ? "active" : "disabled";
    adminRequest("/api/tp/v1/admin/whitelist/" + encodeURIComponent(id), {
      method: "PUT",
      body: {
        email: item.email,
        targetRole: item.targetRole,
        presetName: item.presetName || "",
        presetSchool: item.presetSchool || "",
        customTrialQuota: item.customTrialQuota,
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

  function refreshGrantModalPreview() {
    var m = state.modal;
    if (!m || m.type !== "grant-quota") return;
    var amountEl = document.getElementById("grant-amount");
    var previewEl = document.getElementById("grant-preview-box");
    var errEl = document.getElementById("grant-inline-err");
    if (!amountEl || !previewEl) return;

    m.amount = amountEl.value;
    previewEl.innerHTML = renderGrantPreviewInner(m.teacher, m.mode, amountEl.value);

    var amt = toInt(amountEl.value, 0);
    var poolAvail = Number(m.teacher.poolAvailable || 0);
    if (errEl) {
      if (m.mode === "deduct" && amt > poolAvail) {
        errEl.innerHTML = '<div class="inline-error-box">调减额度不可超过教师当前总池可用余额（' + escapeHtml(fmtNum(poolAvail)) + " Token）。</div>";
      } else {
        errEl.innerHTML = "";
      }
    }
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
      if (el) el.value = val;
      return;
    }

    var grantModeBtn = target.closest ? target.closest("[data-grant-mode]") : null;
    if (grantModeBtn && state.modal && state.modal.type === "grant-quota") {
      var nextMode = grantModeBtn.getAttribute("data-grant-mode");
      if (nextMode !== state.modal.mode) {
        var reasonInput = document.getElementById("grant-reason");
        state.modal.reason = reasonInput ? reasonInput.value : state.modal.reason;
        state.modal.mode = nextMode;
        var avail = Number(state.modal.teacher.poolAvailable || 0);
        state.modal.amount = nextMode === "grant" ? 5000000 : Math.min(1000000, avail);
        renderModal();
      }
      return;
    }

    var grantChipBtn = target.closest ? target.closest("[data-grant-chip]") : null;
    if (grantChipBtn && state.modal && state.modal.type === "grant-quota") {
      var chipVal = grantChipBtn.getAttribute("data-grant-chip");
      var amtInput = document.getElementById("grant-amount");
      if (amtInput) {
        amtInput.value = chipVal;
        refreshGrantModalPreview();
      }
      return;
    }

    var navBtn = target.closest ? target.closest("[data-nav]") : null;
    if (navBtn) {
      var nav = navBtn.getAttribute("data-nav");
      if (nav && nav !== state.activeNav) {
        state.activeNav = nav;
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
    } else if (action === "goto-pending-apps") {
      state.activeNav = "applications";
      state.appFilter = "pending";
      render();
    } else if (action === "quick-add-edu") {
      state.activeNav = "admission";
      render();
      openModal({ type: "edu-domain", mode: "add", item: {} });
    } else if (action === "quick-add-whitelist") {
      state.activeNav = "admission";
      render();
      openModal({ type: "whitelist", mode: "add", item: {} });
    } else if (action === "quick-goto-teachers") {
      state.activeNav = "teachers";
      render();
    } else if (action === "edu-filter") {
      state.eduStatusFilter = actEl.getAttribute("data-val") || "all";
      render();
    } else if (action === "open-add-edu") {
      openModal({ type: "edu-domain", mode: "add", item: {} });
    } else if (action === "edit-edu-domain") {
      var edu = findEduById(id);
      if (edu) openModal({ type: "edu-domain", mode: "edit", item: edu });
    } else if (action === "toggle-edu-domain") {
      handleToggleEduDomain(id);
    } else if (action === "delete-edu-domain") {
      var eduDel = findEduById(id);
      if (eduDel) openModal({ type: "delete-edu", item: eduDel });
    } else if (action === "confirm-delete-edu") {
      state.modalBusy = true;
      renderModal();
      adminRequest("/api/tp/v1/admin/edu-domains/" + encodeURIComponent(id), { method: "DELETE" })
        .then(function () {
          state.modalBusy = false;
          state.modal = null;
          showToast("高校邮箱后缀已删除", "success");
          return loadBootstrap(false);
        })
        .catch(function (err) {
          state.modalBusy = false;
          renderModal();
          showToast(err.message || "删除失败", "error");
        });
    } else if (action === "open-add-whitelist") {
      openModal({ type: "whitelist", mode: "add", item: {} });
    } else if (action === "open-batch-whitelist") {
      openModal({ type: "batch-whitelist" });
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
          showToast("已从白名单移除", "success");
          return loadBootstrap(false);
        })
        .catch(function (err) {
          state.modalBusy = false;
          renderModal();
          showToast(err.message || "移除失败", "error");
        });
    } else if (action === "teacher-filter") {
      state.teacherStatusFilter = actEl.getAttribute("data-val") || "all";
      render();
    } else if (action === "open-grant-quota") {
      var teacher = findTeacherById(id);
      if (teacher) {
        openModal({
          type: "grant-quota",
          teacher: teacher,
          mode: "grant",
          amount: 5000000,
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
        return loadBootstrap(false);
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
    } else if (el.id === "edu-search-input") {
      state.eduSearch = el.value;
      var eduWrap = document.getElementById("edu-table-wrap");
      if (eduWrap) eduWrap.innerHTML = renderEduDomainTableBody();
    } else if (el.id === "whitelist-search-input") {
      state.whitelistSearch = el.value;
      var wlWrap = document.getElementById("whitelist-table-wrap");
      if (wlWrap) wlWrap.innerHTML = renderWhitelistTableBody();
    } else if (el.id === "teacher-search-input") {
      state.teacherSearch = el.value;
      var tWrap = document.getElementById("teachers-table-wrap");
      if (tWrap) tWrap.innerHTML = renderTeachersTableBody();
    } else if (el.id === "app-search-input") {
      state.appSearch = el.value;
      var aWrap = document.getElementById("apps-table-wrap");
      if (aWrap) aWrap.innerHTML = renderApplicationsTableBody();
    } else if (el.id === "grant-amount") {
      refreshGrantModalPreview();
    }
  });

  document.addEventListener("change", function (ev) {
    var el = ev.target;
    if (!el || !el.id) return;
    if (el.id === "whitelist-role-filter") {
      state.whitelistRoleFilter = el.value || "all";
      var wlWrap1 = document.getElementById("whitelist-table-wrap");
      if (wlWrap1) wlWrap1.innerHTML = renderWhitelistTableBody();
    } else if (el.id === "whitelist-status-filter") {
      state.whitelistStatusFilter = el.value || "all";
      var wlWrap2 = document.getElementById("whitelist-table-wrap");
      if (wlWrap2) wlWrap2.innerHTML = renderWhitelistTableBody();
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

    if (form.id === "edu-domain-form" && state.modal && state.modal.type === "edu-domain") {
      if (state.modalBusy) return;
      var schoolName = (document.getElementById("edu-school-name").value || "").trim();
      var domainSuffix = (document.getElementById("edu-domain-suffix").value || "").trim().toLowerCase();
      if (domainSuffix && domainSuffix.charAt(0) !== "@") domainSuffix = "@" + domainSuffix;
      var defaultTrialQuota = toInt(document.getElementById("edu-default-quota").value, -1);
      var note = (document.getElementById("edu-note").value || "").trim();
      var statusEl = document.getElementById("edu-status");
      var statusVal = statusEl ? statusEl.value : "active";

      if (!schoolName || !domainSuffix || domainSuffix.indexOf(".") < 2) {
        showToast("请填写有效的高校名称与教育邮箱后缀（如 @bjtu.edu.cn）", "warn");
        return;
      }
      if (defaultTrialQuota < 0) {
        showToast("默认初始额度不能小于 0", "warn");
        return;
      }

      var isEditEdu = state.modal.mode === "edit";
      var eduPath = isEditEdu
        ? "/api/tp/v1/admin/edu-domains/" + encodeURIComponent(state.modal.item.id)
        : "/api/tp/v1/admin/edu-domains";
      var eduPayload = isEditEdu
        ? { schoolName: schoolName, domainSuffix: domainSuffix, defaultTrialQuota: defaultTrialQuota, status: statusVal, note: note }
        : { schoolName: schoolName, domainSuffix: domainSuffix, defaultTrialQuota: defaultTrialQuota, note: note };

      state.modalBusy = true;
      renderModal();
      adminRequest(eduPath, {
        method: isEditEdu ? "PUT" : "POST",
        body: eduPayload
      }).then(function () {
        state.modalBusy = false;
        state.modal = null;
        showToast(isEditEdu ? "高校邮箱后缀已更新" : "已新增合作高校邮箱后缀", "success");
        return loadBootstrap(false);
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "保存高校后缀失败", "error");
      });
      return;
    }

    if (form.id === "whitelist-single-form" && state.modal && state.modal.type === "whitelist") {
      if (state.modalBusy) return;
      var wlEmail = (document.getElementById("wl-email").value || "").trim();
      var wlRole = document.getElementById("wl-role").value || "teacher";
      var wlQuotaRaw = (document.getElementById("wl-quota").value || "").trim();
      var wlQuota = wlQuotaRaw === "" ? null : toInt(wlQuotaRaw, -1);
      var wlName = (document.getElementById("wl-name").value || "").trim();
      var wlSchool = (document.getElementById("wl-school").value || "").trim();
      var wlNote = (document.getElementById("wl-note").value || "").trim();
      var wlStatusEl = document.getElementById("wl-status");
      var wlStatus = wlStatusEl ? wlStatusEl.value : "active";

      if (!wlEmail || wlEmail.indexOf("@") < 1) {
        showToast("请输入有效的邮箱地址", "warn");
        return;
      }
      if (wlQuota !== null && wlQuota < 0) {
        showToast("预设初始额度不能为负数", "warn");
        return;
      }

      var isEditWl = state.modal.mode === "edit";
      var wlPath = isEditWl
        ? "/api/tp/v1/admin/whitelist/" + encodeURIComponent(state.modal.item.id)
        : "/api/tp/v1/admin/whitelist";
      var wlPayload = {
        email: wlEmail,
        targetRole: wlRole,
        presetName: wlName,
        presetSchool: wlSchool,
        customTrialQuota: wlQuota,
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
      var batchRole = document.getElementById("wl-batch-role").value || "teacher";
      var batchQuotaRaw = (document.getElementById("wl-batch-quota").value || "").trim();
      var batchQuota = batchQuotaRaw === "" ? null : toInt(batchQuotaRaw, -1);

      if (!rawText) {
        showToast("请粘贴至少一条白名单邮箱", "warn");
        return;
      }
      if (batchQuota !== null && batchQuota < 0) {
        showToast("预设初始额度不能为负数", "warn");
        return;
      }

      state.modalBusy = true;
      renderModal();
      adminRequest("/api/tp/v1/admin/whitelist", {
        method: "POST",
        body: {
          rawText: rawText,
          targetRole: batchRole,
          customTrialQuota: batchQuota
        }
      }).then(function (res) {
        state.modalBusy = false;
        state.modal = null;
        var msg = (res && res.message) || "批量白名单导入成功";
        showToast(msg, "success");
        return loadBootstrap(false);
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "批量导入失败", "error");
      });
      return;
    }

    if (form.id === "grant-quota-form" && state.modal && state.modal.type === "grant-quota") {
      if (state.modalBusy) return;
      var gm = state.modal;
      var amountVal = toInt(document.getElementById("grant-amount").value, 0);
      var reasonVal = (document.getElementById("grant-reason").value || "").trim();
      var poolAvail = Number(gm.teacher.poolAvailable || 0);

      if (amountVal <= 0) {
        showToast("请输入大于 0 的 Token 数量", "warn");
        return;
      }
      if (gm.mode === "deduct" && amountVal > poolAvail) {
        showToast("调减额度不能超过当前总池可用余额（" + fmtNum(poolAvail) + "）", "error");
        return;
      }
      if (!reasonVal) {
        showToast("请填写额度变更说明", "warn");
        return;
      }

      var deltaTokens = gm.mode === "grant" ? amountVal : -amountVal;
      gm.amount = amountVal;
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
        showToast((deltaTokens > 0 ? "已为 " : "已调减 ") + gm.teacher.name + " " + fmtCompact(Math.abs(deltaTokens)) + " Token", "success");
        return loadBootstrap(false);
      }).catch(function (err) {
        state.modalBusy = false;
        renderModal();
        showToast(err.message || "额度调整失败", "error");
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
        return loadBootstrap(false);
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
        return loadBootstrap(false);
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
