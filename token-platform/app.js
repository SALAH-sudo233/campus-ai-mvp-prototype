(function () {
  "use strict";

  var IS_PROTO_DEBUG = (function () {
    try {
      return new URLSearchParams(window.location.search || "").get("proto_debug") === "1";
    } catch (e) {
      return false;
    }
  })();

  var API_PREFIX = (function () {
    var p = (window.location && window.location.pathname) || "";
    return p === "/app" || p.startsWith("/app/") ? "/app" : "";
  })();

  var TEACHER_TOKEN_KEY = "tp_teacher_token";
  var STUDENT_TOKEN_KEY = "tp_student_token";
  var ACTIVE_ROLE_KEY = "tp_active_role";

  var rawSource = IS_PROTO_DEBUG ? window.TEACHER_TOKEN_PLATFORM_DATA : null;
  if (IS_PROTO_DEBUG && !rawSource) {
    document.getElementById("app-root").innerHTML =
      '<div style="padding:40px;text-align:center;color:#DC2626;">未加载到演示数据文件 data.js</div>';
    return;
  }

  var db = IS_PROTO_DEBUG ? JSON.parse(JSON.stringify(rawSource)) : null;

  var realState = {
    booting: !IS_PROTO_DEBUG,
    configLoaded: false,
    configError: "",
    config: {
      relayBaseUrl: "",
      allowedModels: [
        "deepseek-flash",
        "deepseek-v4-pro",
        "deepseek-v4.1-flash-1214",
        "deepseek-v4.1-flash-1017",
        "glm-5.4",
        "glm-5.3",
        "glm-5.3-flash"
      ],
      defaultTrialQuota: 5000000,
      requireTeacherInviteCode: false,
      allowDemoSelfApprove: false,
      requireEmailOtp: true,
      enforceAdmission: true,
      eduDomains: []
    },
    teacher: null,
    teacherRelayBaseUrl: "",
    allowDemoSelfApprove: false,
    poolStats: {
      grantedTotal: 0,
      activeAllocated: 0,
      archivedConsumed: 0,
      poolAvailable: 0
    },
    classes: [],
    ledgerLogs: [],
    quotaApplications: [],
    classDetailsById: {},
    classLoadingId: null,
    student: null,
    studentRelayBaseUrl: "",
    claimedCourses: [],
    pendingCourses: [],
    studentCourseDetailsById: {},
    studentCourseLoadingId: null,
    busyAction: false
  };

  function getInitialRoleMode() {
    try {
      var qs = new URLSearchParams(window.location.search || "");
      var r = qs.get("role");
      if (r === "student" || r === "teacher") return r;
    } catch (e) {}
    if (!IS_PROTO_DEBUG) {
      try {
        var savedRole = window.localStorage ? window.localStorage.getItem(ACTIVE_ROLE_KEY) : "";
        if (savedRole === "student" || savedRole === "teacher") return savedRole;
      } catch (e) {}
      if (getStoredToken("teacher")) return "teacher";
      if (getStoredToken("student")) return "student";
    }
    return "teacher";
  }

  var state = {
    roleMode: getInitialRoleMode(),
    immersive: !IS_PROTO_DEBUG,
    authView: !IS_PROTO_DEBUG,
    authTab: "login",
    authForm: {
      email: IS_PROTO_DEBUG ? "mz.zhou@hust.edu.cn" : "",
      password: IS_PROTO_DEBUG ? "demo" : "",
      regName: "",
      regTitle: "讲师",
      regSchool: "",
      regEmail: "",
      regEmailCode: "",
      regPassword: "",
      regInviteCode: "",
      resetEmail: "",
      resetCode: "",
      resetPassword: "",
      error: ""
    },
    currentTeacherId: IS_PROTO_DEBUG ? "t_zhou" : null,
    teacherNav: "classes",
    classListFilter: "all",
    openedClassId: null,
    classTab: "roster",
    rosterFilter: "all",
    rosterSearch: "",
    selectedStudentIds: {},
    poolFlowDir: "all",
    studentState: {
      authView: !IS_PROTO_DEBUG,
      authTab: "login",
      authForm: {
        identity: IS_PROTO_DEBUG ? "ziang.zhou@hust.edu.cn" : "",
        password: IS_PROTO_DEBUG ? "demo" : "",
        regName: "",
        regSchool: "",
        regEmail: "",
        regEmailCode: "",
        regPassword: "",
        resetIdentity: "",
        resetCode: "",
        resetPassword: "",
        error: ""
      },
      currentStudentUserId: IS_PROTO_DEBUG ? "suser_202401001" : null,
      selectedCourseId: IS_PROTO_DEBUG ? "cls_se2401" : null,
      viewMode: "course",
      courseTab: "logs",
      ephemeralPlainKeyByClassId: {},
      revealedKeyClassIds: {},
      expandedSnippetClassIds: IS_PROTO_DEBUG ? { cls_se2401: true } : {},
      snippetTabByClassId: {}
    },
    modal: null
  };

  /* ========================================================================
     基础格式化、Token 存储与网络请求工具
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
    var n = parseInt(String(val === undefined || val === null ? "" : val).replace(/,/g, ""), 10);
    return isNaN(n) ? (fallback || 0) : n;
  }

  function fmtNum(n) {
    var num = Number(n) || 0;
    return Math.round(num).toLocaleString("en-US");
  }

  function fmtCompact(n) {
    var num = Number(n) || 0;
    if (num >= 100000000) {
      var yi = num / 100000000;
      return (yi % 1 === 0 ? yi.toFixed(0) : yi.toFixed(2).replace(/\.?0+$/, "")) + " 亿";
    }
    if (num >= 10000) {
      var wan = num / 10000;
      return (wan % 1 === 0 ? wan.toFixed(0) : wan.toFixed(1).replace(/\.0$/, "")) + " 万";
    }
    return fmtNum(num);
  }

  function formatHintHtml(text) {
    return escapeHtml(text || "").replace(/(\d)\s+(万|亿)/g, "$1&nbsp;$2");
  }

  function fmtPct(part, total) {
    var t = Number(total) || 0;
    var p = Number(part) || 0;
    if (t <= 0) return "0.0%";
    return ((p / t) * 100).toFixed(1) + "%";
  }

  function clampPct(part, total) {
    var t = Number(total) || 0;
    var p = Number(part) || 0;
    if (t <= 0) return 0;
    var pct = (p / t) * 100;
    if (pct < 0) return 0;
    if (pct > 100) return 100;
    return Math.round(pct * 10) / 10;
  }

  function nowMinuteStr() {
    var d = new Date();
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, "0");
    var dd = String(d.getDate()).padStart(2, "0");
    var hh = String(d.getHours()).padStart(2, "0");
    var mi = String(d.getMinutes()).padStart(2, "0");
    return yyyy + "-" + mm + "-" + dd + " " + hh + ":" + mi;
  }

  function nowSecondStr() {
    var d = new Date();
    var ss = String(d.getSeconds()).padStart(2, "0");
    return nowMinuteStr() + ":" + ss;
  }

  function randomHex(len) {
    var chars = "0123456789abcdef";
    var out = "";
    for (var i = 0; i < len; i++) {
      out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
  }

  function makeRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "req-" + Date.now().toString(36) + "-" + randomHex(8);
  }

  function generateDemoApiKey(claimCode) {
    var hex = randomHex(20);
    var prefix = (claimCode || "cls").toLowerCase().replace(/[^a-z0-9]/g, "");
    var plain = "sk-demo-" + prefix + "-" + hex;
    var masked = "sk-demo-****..." + hex.slice(-4);
    return { plain: plain, masked: masked };
  }

  function generateClaimCode() {
    var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var existing = {};
    (db ? db.classes : realState.classes).forEach(function (c) {
      existing[c.claimCode] = true;
    });
    for (var attempt = 0; attempt < 50; attempt++) {
      var code = "";
      for (var i = 0; i < 6; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      if (!existing[code]) return code;
    }
    return "HX" + String(Date.now()).slice(-4);
  }

  function buildZeroTrend14d() {
    if (IS_PROTO_DEBUG) {
      var base = [
        "12-04", "12-05", "12-06", "12-07", "12-08", "12-09", "12-10",
        "12-11", "12-12", "12-13", "12-14", "12-15", "12-16", "12-17"
      ];
      return base.map(function (date) {
        return { date: date, prompt: 0, completion: 0, total: 0 };
      });
    }
    var out = [];
    var now = new Date();
    for (var i = 13; i >= 0; i--) {
      var d = new Date(now.getTime() - i * 86400000);
      var mm = String(d.getMonth() + 1).padStart(2, "0");
      var dd = String(d.getDate()).padStart(2, "0");
      out.push({ date: mm + "-" + dd, prompt: 0, completion: 0, total: 0 });
    }
    return out;
  }

  function buildZeroClassTrend14d() {
    return buildZeroTrend14d().map(function (d) {
      return {
        date: d.date,
        prompt: 0,
        completion: 0,
        total: 0,
        activeStudents: 0,
        calls: 0
      };
    });
  }

  function showToast(msg, type) {
    var container = document.getElementById("toast-root");
    if (!container) return;
    var el = document.createElement("div");
    el.className = "toast" + (type ? " is-" + type : "");
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3400);
  }

  function fallbackCopy(text) {
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "readonly");
        ta.style.position = "fixed";
        ta.style.top = "-9999px";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, text.length);
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error("copy_failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  function copyToClipboard(text, successMsg) {
    var str = String(text === null || text === undefined ? "" : text);
    var p;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      p = navigator.clipboard.writeText(str).catch(function () {
        return fallbackCopy(str);
      });
    } else {
      p = fallbackCopy(str);
    }
    return p.then(function () {
      if (successMsg !== null) {
        showToast(successMsg || "已复制到剪贴板", "success");
      }
      return true;
    }).catch(function () {
      if (successMsg !== null) {
        showToast("复制失败，请手动选中复制", "warn");
      }
      return false;
    });
  }

  function csvEscape(cell) {
    if (typeof cell === "number" && isFinite(cell)) {
      return String(cell);
    }
    var str = String(cell === null || cell === undefined ? "" : cell);
    if (str && (str[0] === "=" || str[0] === "+" || str[0] === "-" || str[0] === "@" || str[0] === "\t" || str[0] === "\r")) {
      str = "'" + str;
    }
    if (str.indexOf(",") >= 0 || str.indexOf('"') >= 0 || str.indexOf("\n") >= 0 || str.indexOf("\r") >= 0) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function triggerBlobDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function downloadCsv(filename, rows) {
    var lines = rows.map(function (row) {
      return row.map(csvEscape).join(",");
    });
    var csvContent = "\uFEFF" + lines.join("\n");
    var blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    triggerBlobDownload(blob, filename);
  }

  function parseCsvFilename(contentDisposition, fallbackFilename) {
    if (contentDisposition) {
      var starMatch = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(contentDisposition);
      if (starMatch && starMatch[1]) {
        try {
          return decodeURIComponent(starMatch[1].trim().replace(/^"|"$/g, ""));
        } catch (e) {}
      }
      var match = /filename\s*=\s*"?([^";]+)"?/i.exec(contentDisposition);
      if (match && match[1]) {
        return match[1].trim();
      }
    }
    return fallbackFilename;
  }

  function downloadBackendCsv(path, fallbackFilename, successMsg) {
    var url = API_PREFIX + path;
    var headers = {};
    var tok = getStoredToken("teacher");
    if (tok) headers.Authorization = "Bearer " + tok;

    return fetch(url, {
      method: "GET",
      headers: headers
    }).then(function (resp) {
      if (!resp.ok) {
        if (resp.status === 401) {
          clearStoredToken("teacher");
          realState.teacher = null;
          realState.classes = [];
          realState.ledgerLogs = [];
          realState.quotaApplications = [];
          realState.classDetailsById = {};
          state.authView = true;
          renderApp();
        }
        return resp.json().catch(function () {
          return {};
        }).then(function (data) {
          throw new Error((data && (data.error || data.message)) || ("导出失败 (" + resp.status + ")"));
        });
      }
      var fname = parseCsvFilename(resp.headers.get("Content-Disposition"), fallbackFilename);
      return resp.blob().then(function (blob) {
        triggerBlobDownload(blob, fname);
        if (successMsg) showToast(successMsg, "success");
      });
    }).catch(function (err) {
      showToast((err && err.message) || "导出 CSV 失败", "error");
    });
  }

  function getTokenStorageKey(role) {
    return role === "student" ? STUDENT_TOKEN_KEY : TEACHER_TOKEN_KEY;
  }

  function getStoredToken(role) {
    var key = getTokenStorageKey(role);
    try {
      var lVal = window.localStorage ? window.localStorage.getItem(key) : "";
      if (lVal) return lVal;
      var sVal = window.sessionStorage ? window.sessionStorage.getItem(key) : "";
      return sVal || "";
    } catch (e) {
      return "";
    }
  }

  function setStoredToken(role, token) {
    var key = getTokenStorageKey(role);
    clearStoredToken(role);
    if (!token) return;
    try {
      if (window.localStorage) window.localStorage.setItem(key, token);
      else if (window.sessionStorage) window.sessionStorage.setItem(key, token);
    } catch (e) {}
  }

  function clearStoredToken(role) {
    var key = getTokenStorageKey(role);
    try {
      if (window.localStorage) window.localStorage.removeItem(key);
    } catch (e) {}
    try {
      if (window.sessionStorage) window.sessionStorage.removeItem(key);
    } catch (e) {}
  }

  function saveActiveRole(role) {
    try {
      if (window.localStorage) window.localStorage.setItem(ACTIVE_ROLE_KEY, role);
    } catch (e) {}
  }

  function tpRequest(path, options) {
    var opts = options || {};
    var role = opts.role || state.roleMode || "teacher";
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
      var tok = getStoredToken(role);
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
          if (resp.status === 401 && useAuth) {
            clearStoredToken(role);
            if (role === "teacher") {
              realState.teacher = null;
              realState.classes = [];
              realState.ledgerLogs = [];
              realState.quotaApplications = [];
              realState.classDetailsById = {};
              state.authView = true;
            } else {
              realState.student = null;
              realState.claimedCourses = [];
              realState.pendingCourses = [];
              realState.studentCourseDetailsById = {};
              state.studentState.authView = true;
              state.studentState.ephemeralPlainKeyByClassId = {};
              state.studentState.revealedKeyClassIds = {};
            }
            if (!opts.silentAuthError) {
              renderApp();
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

  /* ========================================================================
     真实接口数据标准化映射
     ======================================================================== */
  var DEFAULT_SUPPORTED_MODEL_IDS = [
    "deepseek-flash",
    "deepseek-v4-pro",
    "deepseek-v4.1-flash-1214",
    "deepseek-v4.1-flash-1017",
    "glm-5.4",
    "glm-5.3",
    "glm-5.3-flash"
  ];

  var MODEL_META_MAP = {
    "deepseek-flash": {
      id: "deepseek-flash",
      short: "DeepSeek-V4.1-Flash",
      label: "DeepSeek-V4.1-Flash（日常编码 / 实验主力）"
    },
    "deepseek-v4-pro": {
      id: "deepseek-v4-pro",
      short: "DeepSeek-V4-Pro",
      label: "DeepSeek-V4-Pro（复杂算法 / 深度推理）"
    },
    "deepseek-v4.1-flash-1214": {
      id: "deepseek-v4.1-flash-1214",
      short: "DeepSeek-V4.1-Flash (1214)",
      label: "DeepSeek-V4.1-Flash-1214（1214 快照）"
    },
    "deepseek-v4.1-flash-1017": {
      id: "deepseek-v4.1-flash-1017",
      short: "DeepSeek-V4.1-Flash (1017)",
      label: "DeepSeek-V4.1-Flash-1017（1017 快照）"
    },
    "glm-5.4": {
      id: "glm-5.4",
      short: "GLM-5.4",
      label: "GLM-5.4（智谱旗舰）"
    },
    "glm-5.3": {
      id: "glm-5.3",
      short: "GLM-5.3",
      label: "GLM-5.3（智谱通用主力）"
    },
    "glm-5.3-flash": {
      id: "glm-5.3-flash",
      short: "GLM-5.3-Flash",
      label: "GLM-5.3-Flash（智谱极速轻量）"
    },
    "deepseek-chat": {
      id: "deepseek-chat",
      short: "DeepSeek-V4.1-Flash (deepseek-chat)",
      label: "DeepSeek-V4.1-Flash (deepseek-chat)"
    },
    "deepseek-reasoner": {
      id: "deepseek-reasoner",
      short: "DeepSeek-V4-Pro (deepseek-reasoner)",
      label: "DeepSeek-V4-Pro (deepseek-reasoner)"
    }
  };

  function getModelMeta(modelId) {
    if (MODEL_META_MAP[modelId]) {
      return MODEL_META_MAP[modelId];
    }
    return { id: String(modelId || ""), label: String(modelId || ""), short: String(modelId || "") };
  }

  function normalizeAllowedModels(list) {
    var raw = Array.isArray(list) && list.length ? list : DEFAULT_SUPPORTED_MODEL_IDS;
    return raw.map(function (item) {
      if (item && typeof item === "object") {
        var mid = item.id || item.model || "";
        var meta = getModelMeta(mid);
        return {
          id: mid,
          label: item.label || meta.label,
          short: item.short || meta.short,
          badge: item.badge || ""
        };
      }
      return getModelMeta(item);
    }).filter(function (m) { return !!m.id; });
  }

  function getSupportedModels() {
    if (IS_PROTO_DEBUG) {
      return normalizeAllowedModels(db.platformConfig.supportedModels);
    }
    return normalizeAllowedModels(realState.config.allowedModels);
  }

  function getSupportedModelIds() {
    return getSupportedModels().map(function (m) { return m.id; });
  }

  function getModelShort(modelId) {
    return getModelMeta(modelId).short;
  }

  function getRelayBaseUrl() {
    if (IS_PROTO_DEBUG) {
      return db.platformConfig.apiBaseUrl;
    }
    var url = "";
    if (state.roleMode === "student") {
      url = realState.studentRelayBaseUrl || realState.config.relayBaseUrl;
    } else {
      url = realState.teacherRelayBaseUrl || realState.config.relayBaseUrl;
    }
    if (!url) {
      url = (window.location ? window.location.origin : "") + "/v1";
    }
    return url;
  }

  function getPlatformConfig() {
    if (IS_PROTO_DEBUG) return db.platformConfig;
    return {
      productName: "课程算力管理平台",
      teacherAppName: "教师端 · 课程 Token 管理后台",
      studentAppName: "学生端 · 额度认领与用量中心",
      brandWatermark: "Powered by 浣溪 Labs",
      defaultTrialQuota: Number(realState.config.defaultTrialQuota) || 5000000,
      apiBaseUrl: getRelayBaseUrl(),
      requireTeacherInviteCode: !!realState.config.requireTeacherInviteCode,
      allowDemoSelfApprove: realState.teacher ? !!realState.allowDemoSelfApprove : !!realState.config.allowDemoSelfApprove,
      quotaRefHint: "经验参考：基础编程实验课约 70 万 Token/人/学期，软件工程或综合课设约 1,000 万 Token/人/学期。",
      supportedModels: getSupportedModels()
    };
  }

  function normalizeModelUsage(raw) {
    var out = {};
    if (Array.isArray(raw)) {
      raw.forEach(function (item) {
        if (!item) return;
        var key = item.model || item.id || item.name;
        if (key) {
          out[key] = (Number(out[key]) || 0) + (Number(item.tokens !== undefined ? item.tokens : (item.totalTokens || 0)) || 0);
        }
      });
      return out;
    }
    if (raw && typeof raw === "object") {
      Object.keys(raw).forEach(function (k) {
        var v = raw[k];
        if (v && typeof v === "object") {
          out[k] = Number(v.tokens !== undefined ? v.tokens : (v.totalTokens || 0)) || 0;
        } else {
          out[k] = Number(v) || 0;
        }
      });
    }
    return out;
  }

  function normalizeTrend14d(list) {
    if (!Array.isArray(list) || list.length === 0) return buildZeroTrend14d();
    return list.map(function (d) {
      var p = Number(d.prompt !== undefined ? d.prompt : (d.promptTokens || 0)) || 0;
      var c = Number(d.completion !== undefined ? d.completion : (d.completionTokens || 0)) || 0;
      var t = Number(d.total !== undefined ? d.total : (d.totalTokens !== undefined ? d.totalTokens : p + c)) || 0;
      return {
        date: String(d.date || ""),
        prompt: p,
        completion: c,
        total: t,
        activeStudents: Number(d.activeStudents || 0),
        calls: Number(d.calls || 0)
      };
    });
  }

  function normalizeClassObj(c) {
    if (!c) return null;
    return {
      id: c.id || c.classId,
      teacherId: c.teacherId || (realState.teacher && realState.teacher.id) || "",
      teacherName: c.teacherName || "",
      teacherTitle: c.teacherTitle || "",
      className: c.className || "",
      courseName: c.courseName || "",
      termTag: c.termTag || c.termLabel || "",
      claimCode: c.claimCode || "",
      lifecycle: c.lifecycle || "active",
      suggestedPerStudent: Number(c.suggestedPerStudent || 0),
      dailyLimitPerStudent: Number(c.dailyLimitPerStudent || 0),
      lowBalanceWarnPct: Number(c.lowBalanceWarnPct || 15),
      allowedModels: Array.isArray(c.allowedModels) && c.allowedModels.length ? c.allowedModels.slice() : getSupportedModelIds(),
      createdAt: c.createdAt || "",
      archivedAt: c.archivedAt || null,
      originalAllocatedBeforeArchive: c.originalAllocatedBeforeArchive !== undefined
        ? c.originalAllocatedBeforeArchive
        : (c.originalAllocated !== undefined ? c.originalAllocated : null),
      reclaimedOnArchive: c.reclaimedOnArchive !== undefined
        ? c.reclaimedOnArchive
        : (c.reclaimedTotal !== undefined ? c.reclaimedTotal : null),
      stats: c.stats || null,
      allocated: c.allocated !== undefined ? Number(c.allocated) : undefined,
      used: c.used !== undefined ? Number(c.used) : undefined,
      totalStudents: c.totalStudents !== undefined ? Number(c.totalStudents) : undefined,
      claimedCount: c.claimedCount !== undefined ? Number(c.claimedCount) : undefined,
      pendingCount: c.pendingCount !== undefined ? Number(c.pendingCount) : undefined,
      zeroQuotaCount: c.zeroQuotaCount !== undefined ? Number(c.zeroQuotaCount) : undefined,
      zeroUsedCount: c.zeroUsedCount !== undefined ? Number(c.zeroUsedCount) : undefined,
      lowBalanceCount: c.lowBalanceCount !== undefined ? Number(c.lowBalanceCount) : undefined,
      pausedCount: c.pausedCount !== undefined ? Number(c.pausedCount) : undefined
    };
  }

  function normalizeMemberObj(m, classId) {
    if (!m) return null;
    var baseQ = Number(m.baseQuota || 0);
    var rewardQ = Number(m.rewardQuotaTotal || 0);
    var totalQ = m.totalQuota !== undefined ? Number(m.totalQuota) : (baseQ + rewardQ);
    var email = m.email || m.studentEmail || (m.studentNo && String(m.studentNo).indexOf("@") > 0 ? m.studentNo : "") || "";
    return {
      id: m.id || m.memberId || "",
      classId: m.classId || classId || "",
      name: m.name || "",
      email: email,
      status: m.status || "pending_claim",
      pauseReason: m.pauseReason || null,
      claimedAt: m.claimedAt || null,
      baseQuota: baseQ,
      rewardQuotaTotal: rewardQ,
      totalQuota: totalQ,
      usedTokens: Number(m.usedTokens || 0),
      todayUsedTokens: Number(m.todayUsedTokens || 0),
      promptTokensTotal: Number(m.promptTokensTotal || 0),
      completionTokensTotal: Number(m.completionTokensTotal || 0),
      callCount: Number(m.callCount || 0),
      lastCallAt: m.lastCallAt || null,
      apiKeyMasked: m.apiKeyMasked || m.keyHint || null,
      originalTotalQuota: m.originalTotalQuota !== undefined ? Number(m.originalTotalQuota) : undefined,
      reclaimedQuota: m.reclaimedQuota !== undefined ? Number(m.reclaimedQuota) : undefined,
      modelUsage: normalizeModelUsage(m.modelUsage),
      dailyTrend14d: normalizeTrend14d(m.dailyTrend14d),
      rewardRecords: Array.isArray(m.rewardRecords) ? m.rewardRecords : [],
      quotaAdjustments: Array.isArray(m.quotaAdjustments) ? m.quotaAdjustments : [],
      recentCalls: Array.isArray(m.recentCalls) ? m.recentCalls : [],
      quotaLogs: Array.isArray(m.quotaLogs) ? m.quotaLogs : null
    };
  }

  function normalizeStudentUser(u) {
    if (!u) return null;
    var email = u.email || u.studentEmail || (u.studentNo && String(u.studentNo).indexOf("@") > 0 ? u.studentNo : "") || "";
    return {
      id: u.id || "",
      name: u.name || "",
      email: email,
      school: u.school || "",
      createdAt: u.createdAt || ""
    };
  }

  function getMemberDisplayName(stu) {
    var name = stu && stu.name ? String(stu.name).trim() : "";
    return name || "待注册补全";
  }

  function renderMemberNameHtml(stu) {
    var name = stu && stu.name ? String(stu.name).trim() : "";
    if (!name) {
      return '<span class="text-muted" style="font-weight:400;">待注册补全</span>';
    }
    return escapeHtml(name);
  }

  function normalizeStudentCourseRecord(raw) {
    if (!raw) return null;
    var cObj = raw.course || raw.cls || raw;
    var mObj = raw.member || raw.stu || raw;
    var tObj = raw.teacher || (cObj.teacherName || raw.teacherName
      ? { name: cObj.teacherName || raw.teacherName, title: cObj.teacherTitle || raw.teacherTitle || "" }
      : null);
    var cls = normalizeClassObj(cObj);
    var stu = normalizeMemberObj(mObj, cls ? cls.id : "");
    return { cls: cls, stu: stu, teacher: tObj };
  }

  /* ========================================================================
     真实后端数据加载与刷新
     ======================================================================== */
  function loadPublicConfig() {
    return tpRequest("/api/tp/v1/config", { auth: false }).then(function (res) {
      realState.config = {
        relayBaseUrl: res.relayBaseUrl || "",
        allowedModels: Array.isArray(res.allowedModels) && res.allowedModels.length ? res.allowedModels : DEFAULT_SUPPORTED_MODEL_IDS.slice(),
        defaultTrialQuota: res.defaultTrialQuota !== undefined ? Number(res.defaultTrialQuota) : 5000000,
        requireTeacherInviteCode: !!res.requireTeacherInviteCode,
        allowDemoSelfApprove: !!res.allowDemoSelfApprove,
        requireEmailOtp: res.requireEmailOtp !== undefined ? !!res.requireEmailOtp : true,
        enforceAdmission: res.enforceAdmission !== undefined ? !!res.enforceAdmission : true,
        eduDomains: Array.isArray(res.eduDomains) ? res.eduDomains : []
      };
      realState.configLoaded = true;
      realState.configError = "";
      return realState.config;
    }).catch(function (err) {
      realState.configLoaded = true;
      realState.configError = err.message || "加载平台配置失败";
      return realState.config;
    });
  }

  function applyTeacherBootstrapData(res) {
    realState.teacher = res.teacher || null;
    realState.teacherRelayBaseUrl = res.relayBaseUrl || realState.config.relayBaseUrl || "";
    realState.allowDemoSelfApprove = res.allowDemoSelfApprove !== undefined
      ? !!res.allowDemoSelfApprove
      : !!realState.config.allowDemoSelfApprove;
    realState.poolStats = res.poolStats || {
      grantedTotal: Number((res.teacher && res.teacher.walletGrantedTotal) || 0),
      activeAllocated: 0,
      archivedConsumed: 0,
      poolAvailable: 0
    };
    realState.classes = (Array.isArray(res.classes) ? res.classes : []).map(normalizeClassObj);
    realState.ledgerLogs = Array.isArray(res.ledgerLogs) ? res.ledgerLogs : [];
    realState.quotaApplications = Array.isArray(res.quotaApplications) ? res.quotaApplications : [];
    state.currentTeacherId = realState.teacher ? realState.teacher.id : null;
    state.authView = !realState.teacher;
  }

  function loadTeacherBootstrap() {
    return tpRequest("/api/tp/v1/teacher/bootstrap", { role: "teacher" }).then(function (res) {
      applyTeacherBootstrapData(res);
      return res;
    });
  }

  function loadTeacherClassDetail(classId) {
    if (!classId) return Promise.resolve(null);
    realState.classLoadingId = classId;
    return tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(classId), { role: "teacher" }).then(function (res) {
      var cls = normalizeClassObj(res.cls || getClassById(classId));
      var roster = (Array.isArray(res.roster) ? res.roster : []).map(function (m) {
        return normalizeMemberObj(m, classId);
      });
      var detail = {
        cls: cls,
        stats: res.stats || null,
        roster: roster,
        classDailyTrend14d: normalizeTrend14d(res.classDailyTrend14d),
        modelUsage: normalizeModelUsage(res.modelUsage),
        zeroUsageStudents: Array.isArray(res.zeroUsageStudents) ? res.zeroUsageStudents.map(function (m) { return normalizeMemberObj(m, classId); }) : null,
        topConsumers: Array.isArray(res.topConsumers) ? res.topConsumers.map(function (m) { return normalizeMemberObj(m, classId); }) : null
      };
      realState.classDetailsById[classId] = detail;
      if (cls) {
        var replaced = false;
        realState.classes = realState.classes.map(function (c) {
          if (c.id === classId) {
            replaced = true;
            cls.stats = res.stats || c.stats;
            return cls;
          }
          return c;
        });
        if (!replaced) realState.classes.push(cls);
      }
      realState.classLoadingId = null;
      return detail;
    }).catch(function (err) {
      realState.classLoadingId = null;
      throw err;
    });
  }

  function applyStudentBootstrapData(res) {
    realState.student = normalizeStudentUser(res.student);
    realState.studentRelayBaseUrl = res.relayBaseUrl || realState.config.relayBaseUrl || "";
    var claimedRaw = Array.isArray(res.claimedCourses) ? res.claimedCourses : [];
    var pendingRaw = Array.isArray(res.pendingCourses) ? res.pendingCourses : [];
    realState.claimedCourses = claimedRaw.map(normalizeStudentCourseRecord).filter(function (r) { return r && r.cls; });
    realState.pendingCourses = pendingRaw.map(normalizeStudentCourseRecord).filter(function (r) { return r && r.cls; });
    state.studentState.currentStudentUserId = realState.student ? realState.student.id : null;
    state.studentState.authView = !realState.student;

    if (realState.claimedCourses.length > 0) {
      var exists = realState.claimedCourses.some(function (r) {
        return r.cls.id === state.studentState.selectedCourseId;
      });
      if (!exists) {
        var firstActive = realState.claimedCourses.filter(function (r) {
          return r.cls.lifecycle !== "archived" && r.stu.status !== "archived";
        })[0];
        state.studentState.selectedCourseId = (firstActive || realState.claimedCourses[0]).cls.id;
      }
    } else {
      state.studentState.selectedCourseId = null;
    }
  }

  function loadStudentBootstrap() {
    return tpRequest("/api/tp/v1/student/bootstrap", { role: "student" }).then(function (res) {
      applyStudentBootstrapData(res);
      var selId = state.studentState.selectedCourseId;
      if (selId && state.studentState.viewMode !== "claim") {
        return loadStudentCourseDetail(selId).catch(function () {
          return res;
        }).then(function () {
          return res;
        });
      }
      return res;
    });
  }

  function loadStudentCourseDetail(classId) {
    if (!classId) return Promise.resolve(null);
    realState.studentCourseLoadingId = classId;
    return tpRequest("/api/tp/v1/student/courses/" + encodeURIComponent(classId), { role: "student" }).then(function (res) {
      var rawCourse = res.course || res.cls || {};
      var course = normalizeClassObj(rawCourse);
      var member = normalizeMemberObj(res.member || res.stu, classId);
      if (member) {
        member.dailyTrend14d = normalizeTrend14d(res.dailyTrend14d || member.dailyTrend14d);
        member.modelUsage = normalizeModelUsage(res.modelUsage || member.modelUsage);
        if (res.promptTokensTotal !== undefined) member.promptTokensTotal = Number(res.promptTokensTotal) || 0;
        if (res.completionTokensTotal !== undefined) member.completionTokensTotal = Number(res.completionTokensTotal) || 0;
        if (res.callCount !== undefined) member.callCount = Number(res.callCount) || 0;
        if (Array.isArray(res.recentCalls)) member.recentCalls = res.recentCalls;
        if (Array.isArray(res.quotaLogs)) member.quotaLogs = res.quotaLogs;
      }
      var teacher = res.teacher || ((rawCourse.teacherName || (course && course.teacherName))
        ? { name: rawCourse.teacherName || course.teacherName, title: rawCourse.teacherTitle || (course && course.teacherTitle) || "" }
        : null);
      var detail = {
        cls: course,
        stu: member,
        teacher: teacher,
        quotaLogs: Array.isArray(res.quotaLogs) ? res.quotaLogs : (member ? member.quotaLogs : null)
      };
      realState.studentCourseDetailsById[classId] = detail;
      realState.studentCourseLoadingId = null;
      return detail;
    }).catch(function (err) {
      realState.studentCourseLoadingId = null;
      throw err;
    });
  }

  function ensureStudentCoursePlainKey(classId) {
    if (IS_PROTO_DEBUG) {
      var rec = getStudentCourseRecords(getCurrentStudentUser()).allClaimed.filter(function (r) {
        return r.cls.id === classId;
      })[0];
      return Promise.resolve(rec && rec.stu ? rec.stu.apiKeyPlain : "");
    }
    var cached = state.studentState.ephemeralPlainKeyByClassId[classId];
    if (cached) {
      return Promise.resolve(cached);
    }
    return tpRequest("/api/tp/v1/student/courses/" + encodeURIComponent(classId) + "/key/reveal", {
      method: "POST",
      role: "student",
      body: {}
    }).then(function (res) {
      var key = res.key || "";
      if (key) {
        state.studentState.ephemeralPlainKeyByClassId[classId] = key;
      }
      return key;
    });
  }

  function bootRealApp() {
    realState.booting = true;
    renderApp();
    loadPublicConfig().then(function () {
      var activeRole = state.roleMode;
      var tok = getStoredToken(activeRole);
      if (!tok) {
        var otherRole = activeRole === "teacher" ? "student" : "teacher";
        var otherTok = getStoredToken(otherRole);
        if (otherTok && !window.location.search.includes("role=")) {
          state.roleMode = otherRole;
          activeRole = otherRole;
          tok = otherTok;
        }
      }
      if (!tok) {
        state.authView = true;
        state.studentState.authView = true;
        realState.booting = false;
        renderApp();
        return;
      }
      return tpRequest("/api/tp/v1/me", { role: activeRole, silentAuthError: true }).then(function (meRes) {
        var resolvedRole = (meRes && meRes.role) || activeRole;
        state.roleMode = resolvedRole;
        saveActiveRole(resolvedRole);
        if (resolvedRole === "teacher") {
          return loadTeacherBootstrap();
        }
        return loadStudentBootstrap();
      }).catch(function () {
        clearStoredToken(activeRole);
        state.authView = true;
        state.studentState.authView = true;
      }).finally(function () {
        realState.booting = false;
        renderApp();
      });
    });
  }

  /* ========================================================================
     数据查询与算力总池 4 项资金恒等式计算（兼容演示与真实模式）
     ======================================================================== */
  function getCurrentTeacher() {
    if (!IS_PROTO_DEBUG) return realState.teacher;
    for (var i = 0; i < db.teachers.length; i++) {
      if (db.teachers[i].id === state.currentTeacherId) return db.teachers[i];
    }
    return db.teachers[0];
  }

  function getTeacherById(tid) {
    if (!IS_PROTO_DEBUG) {
      return realState.teacher && realState.teacher.id === tid ? realState.teacher : null;
    }
    for (var i = 0; i < db.teachers.length; i++) {
      if (db.teachers[i].id === tid) return db.teachers[i];
    }
    return null;
  }

  function getTeacherClasses(teacherId) {
    if (!IS_PROTO_DEBUG) {
      return realState.classes || [];
    }
    var tid = teacherId || state.currentTeacherId;
    return db.classes.filter(function (c) {
      return c.teacherId === tid;
    });
  }

  function getClassById(classId) {
    if (!IS_PROTO_DEBUG) {
      var detail = realState.classDetailsById[classId];
      if (detail && detail.cls) return detail.cls;
      for (var j = 0; j < realState.classes.length; j++) {
        if (realState.classes[j].id === classId) return realState.classes[j];
      }
      var stuDetail = realState.studentCourseDetailsById[classId];
      if (stuDetail && stuDetail.cls) return stuDetail.cls;
      return null;
    }
    for (var i = 0; i < db.classes.length; i++) {
      if (db.classes[i].id === classId) return db.classes[i];
    }
    return null;
  }

  function getRoster(classId) {
    if (!classId) return [];
    if (!IS_PROTO_DEBUG) {
      var detail = realState.classDetailsById[classId];
      return detail && Array.isArray(detail.roster) ? detail.roster : [];
    }
    if (!db.rosterByClass[classId]) db.rosterByClass[classId] = [];
    return db.rosterByClass[classId];
  }

  function getClassStats(cls) {
    if (!IS_PROTO_DEBUG) {
      var detail = realState.classDetailsById[cls.id];
      var src = (detail && detail.stats) || cls.stats || null;
      var roster = detail && Array.isArray(detail.roster) ? detail.roster : null;
      if (src) {
        var alloc = Number(src.allocated !== undefined ? src.allocated : (src.allocatedTokens || 0)) || 0;
        var usedVal = Number(src.used !== undefined ? src.used : (src.usedTokens || 0)) || 0;
        var origAlloc = src.originalAllocated !== undefined && src.originalAllocated !== null
          ? Number(src.originalAllocated)
          : (cls.originalAllocatedBeforeArchive !== null && cls.originalAllocatedBeforeArchive !== undefined
            ? Number(cls.originalAllocatedBeforeArchive)
            : alloc);
        var recTot = src.reclaimedTotal !== undefined && src.reclaimedTotal !== null
          ? Number(src.reclaimedTotal)
          : (cls.reclaimedOnArchive !== null && cls.reclaimedOnArchive !== undefined
            ? Number(cls.reclaimedOnArchive)
            : Math.max(0, origAlloc - usedVal));
        return {
          allocated: alloc,
          used: usedVal,
          todayUsed: Number(src.todayUsed || 0),
          totalStudents: Number(src.totalStudents !== undefined ? src.totalStudents : (roster ? roster.length : 0)),
          claimedCount: Number(src.claimedCount || 0),
          pendingCount: Number(src.pendingCount || 0),
          zeroQuotaCount: Number(src.zeroQuotaCount || 0),
          zeroUsedCount: Number(src.zeroUsedCount || 0),
          lowBalanceCount: Number(src.lowBalanceCount || 0),
          pausedCount: Number(src.pausedCount || 0),
          originalAllocated: origAlloc,
          reclaimedTotal: recTot,
          unconsumed: src.unconsumed !== undefined ? Number(src.unconsumed) : Math.max(0, alloc - usedVal)
        };
      }
      if (!roster) {
        var cAlloc = Number(cls.allocated || 0);
        var cUsed = Number(cls.used || 0);
        var cOrig = cls.originalAllocatedBeforeArchive !== null && cls.originalAllocatedBeforeArchive !== undefined
          ? Number(cls.originalAllocatedBeforeArchive)
          : cAlloc;
        var cRec = cls.reclaimedOnArchive !== null && cls.reclaimedOnArchive !== undefined
          ? Number(cls.reclaimedOnArchive)
          : Math.max(0, cOrig - cUsed);
        return {
          allocated: cAlloc,
          used: cUsed,
          todayUsed: 0,
          totalStudents: Number(cls.totalStudents || 0),
          claimedCount: Number(cls.claimedCount || 0),
          pendingCount: Number(cls.pendingCount || 0),
          zeroQuotaCount: Number(cls.zeroQuotaCount || 0),
          zeroUsedCount: Number(cls.zeroUsedCount || 0),
          lowBalanceCount: Number(cls.lowBalanceCount || 0),
          pausedCount: Number(cls.pausedCount || 0),
          originalAllocated: cOrig,
          reclaimedTotal: cRec,
          unconsumed: Math.max(0, cAlloc - cUsed)
        };
      }
    }

    var rosterList = getRoster(cls.id);
    var allocated = 0;
    var used = 0;
    var todayUsed = 0;
    var claimedCount = 0;
    var zeroQuotaCount = 0;
    var zeroUsedCount = 0;
    var lowBalanceCount = 0;
    var pausedCount = 0;
    var pendingCount = 0;
    var originalAllocated = 0;
    var reclaimedTotal = 0;

    rosterList.forEach(function (stu) {
      allocated += Number(stu.totalQuota) || 0;
      used += Number(stu.usedTokens) || 0;
      todayUsed += Number(stu.todayUsedTokens) || 0;
      originalAllocated += Number(stu.originalTotalQuota !== undefined ? stu.originalTotalQuota : stu.totalQuota) || 0;
      reclaimedTotal += Number(stu.reclaimedQuota) || 0;

      if ((Number(stu.totalQuota) || 0) === 0 && cls.lifecycle !== "archived") {
        zeroQuotaCount += 1;
      }
      if (stu.status === "pending_claim") {
        pendingCount += 1;
      } else {
        claimedCount += 1;
        if (stu.status === "paused") pausedCount += 1;
        if (stu.status === "active" && (Number(stu.usedTokens) || 0) === 0) zeroUsedCount += 1;
        if (stu.status !== "archived" && stu.totalQuota > 0) {
          var remPct = ((stu.totalQuota - stu.usedTokens) / stu.totalQuota) * 100;
          if (remPct < (cls.lowBalanceWarnPct || 15)) lowBalanceCount += 1;
        }
      }
    });

    return {
      allocated: allocated,
      used: used,
      todayUsed: todayUsed,
      totalStudents: rosterList.length,
      claimedCount: claimedCount,
      pendingCount: pendingCount,
      zeroQuotaCount: zeroQuotaCount,
      zeroUsedCount: zeroUsedCount,
      lowBalanceCount: lowBalanceCount,
      pausedCount: pausedCount,
      originalAllocated: cls.originalAllocatedBeforeArchive !== null && cls.originalAllocatedBeforeArchive !== undefined
        ? Number(cls.originalAllocatedBeforeArchive)
        : originalAllocated,
      reclaimedTotal: cls.reclaimedOnArchive !== null && cls.reclaimedOnArchive !== undefined
        ? Number(cls.reclaimedOnArchive)
        : reclaimedTotal,
      unconsumed: Math.max(0, allocated - used)
    };
  }

  function getTeacherPoolStats(teacherId) {
    if (!IS_PROTO_DEBUG) {
      var t = realState.teacher || { id: "", name: "", title: "", school: "", email: "", walletGrantedTotal: 0 };
      var allClasses = realState.classes || [];
      var actCls = allClasses.filter(function (c) { return c.lifecycle !== "archived"; });
      var archCls = allClasses.filter(function (c) { return c.lifecycle === "archived"; });
      var ps = realState.poolStats || {};
      var pendApps = (realState.quotaApplications || []).filter(function (a) { return a.status === "pending"; });
      return {
        teacher: t,
        classes: allClasses,
        activeClasses: actCls,
        archivedClasses: archCls,
        grantedTotal: Number(ps.grantedTotal !== undefined ? ps.grantedTotal : (t.walletGrantedTotal || 0)),
        activeAllocated: Number(ps.activeAllocated || 0),
        archivedConsumed: Number(ps.archivedConsumed || 0),
        poolAvailable: Number(ps.poolAvailable || 0),
        pendingAppsCount: pendApps.length
      };
    }

    var teacher = getTeacherById(teacherId || state.currentTeacherId) || getCurrentTeacher();
    var classes = getTeacherClasses(teacher.id);
    var activeClasses = [];
    var archivedClasses = [];
    var activeAllocated = 0;
    var archivedConsumed = 0;

    classes.forEach(function (cls) {
      var st = getClassStats(cls);
      if (cls.lifecycle === "archived") {
        archivedClasses.push(cls);
        archivedConsumed += st.used;
      } else {
        activeClasses.push(cls);
        activeAllocated += st.allocated;
      }
    });

    var grantedTotal = Number(teacher.walletGrantedTotal) || 0;
    var poolAvailable = Math.max(0, grantedTotal - activeAllocated - archivedConsumed);
    var pendingApps = db.quotaApplications.filter(function (a) {
      return a.teacherId === teacher.id && a.status === "pending";
    });

    return {
      teacher: teacher,
      classes: classes,
      activeClasses: activeClasses,
      archivedClasses: archivedClasses,
      grantedTotal: grantedTotal,
      activeAllocated: activeAllocated,
      archivedConsumed: archivedConsumed,
      poolAvailable: poolAvailable,
      pendingAppsCount: pendingApps.length
    };
  }

  function ensureValidTeacherSelection() {
    var classes = getTeacherClasses(state.currentTeacherId);
    if (state.openedClassId) {
      var exists = classes.some(function (c) { return c.id === state.openedClassId; });
      if (!exists) state.openedClassId = null;
    }
  }

  function getStudentStatusMeta(stu, cls) {
    if (cls && cls.lifecycle === "archived") {
      return { key: "archived", label: "已结课停用", clsName: "is-archived" };
    }
    if (stu.status === "archived") {
      return { key: "archived", label: "已结课停用", clsName: "is-archived" };
    }
    if ((Number(stu.totalQuota) || 0) === 0 && stu.status === "pending_claim") {
      return { key: "zero_quota", label: "待配发 0 额度", clsName: "is-zero-quota" };
    }
    if (stu.status === "pending_claim") {
      return { key: "pending_claim", label: "待认领", clsName: "is-pending" };
    }
    if (stu.status === "paused") {
      return { key: "paused", label: "已暂停 Key", clsName: "is-paused" };
    }
    if ((Number(stu.totalQuota) || 0) === 0) {
      return { key: "zero_quota", label: "已认领 · 0 额度", clsName: "is-zero-quota" };
    }
    if ((Number(stu.usedTokens) || 0) === 0) {
      return { key: "zero_used", label: "0 消耗未启用", clsName: "is-zero" };
    }
    var remPct = ((stu.totalQuota - stu.usedTokens) / stu.totalQuota) * 100;
    var warnPct = (cls && cls.lowBalanceWarnPct) ? cls.lowBalanceWarnPct : 15;
    if (remPct < warnPct) {
      return { key: "low_balance", label: "额度告急 (" + remPct.toFixed(1) + "%)", clsName: "is-warn" };
    }
    return { key: "active", label: "已认领活跃", clsName: "is-active" };
  }

  function matchesRosterFilter(stu, cls, filterKey) {
    if (filterKey === "all") return true;
    if (filterKey === "active") return stu.status === "active";
    if (filterKey === "pending_claim") return stu.status === "pending_claim" && (Number(stu.totalQuota) || 0) > 0;
    if (filterKey === "zero_quota") return (Number(stu.totalQuota) || 0) === 0;
    if (filterKey === "paused") return stu.status === "paused";
    if (filterKey === "zero_used") return stu.status === "active" && (Number(stu.usedTokens) || 0) === 0;
    if (filterKey === "low_balance") {
      if (stu.status === "pending_claim" || stu.status === "archived" || stu.totalQuota <= 0) return false;
      var remPct = ((stu.totalQuota - stu.usedTokens) / stu.totalQuota) * 100;
      return remPct < (cls.lowBalanceWarnPct || 15);
    }
    return true;
  }

  function getFilteredRoster(cls) {
    var list = getRoster(cls.id);
    var q = (state.rosterSearch || "").trim().toLowerCase();
    return list.filter(function (stu) {
      if (cls.lifecycle !== "archived" && !matchesRosterFilter(stu, cls, state.rosterFilter)) return false;
      if (!q) return true;
      return (
        String(stu.name || "").toLowerCase().indexOf(q) >= 0 ||
        String(stu.email || "").toLowerCase().indexOf(q) >= 0
      );
    });
  }

  function getCurrentStudentUser() {
    if (!IS_PROTO_DEBUG) return realState.student;
    var list = db.studentUsers || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === state.studentState.currentStudentUserId) return normalizeStudentUser(list[i]);
    }
    return normalizeStudentUser(list[0]);
  }

  function getStudentCourseRecords(user) {
    var activeClaimed = [];
    var archivedClaimed = [];
    var pending = [];
    if (!user) return { activeClaimed: activeClaimed, archivedClaimed: archivedClaimed, allClaimed: [], pending: pending };

    if (!IS_PROTO_DEBUG) {
      (realState.claimedCourses || []).forEach(function (rec) {
        var detail = realState.studentCourseDetailsById[rec.cls.id];
        var merged = detail && detail.cls && detail.stu
          ? { cls: detail.cls, stu: detail.stu, teacher: detail.teacher || rec.teacher }
          : rec;
        if (merged.cls.lifecycle === "archived" || merged.stu.status === "archived") {
          archivedClaimed.push(merged);
        } else {
          activeClaimed.push(merged);
        }
      });
      pending = (realState.pendingCourses || []).slice();
      return {
        activeClaimed: activeClaimed,
        archivedClaimed: archivedClaimed,
        allClaimed: activeClaimed.concat(archivedClaimed),
        pending: pending
      };
    }

    db.classes.forEach(function (cls) {
      var list = getRoster(cls.id);
      list.forEach(function (stu) {
        if (stu.email && user.email && stu.email.toLowerCase() === user.email.toLowerCase()) {
          var teacher = getTeacherById(cls.teacherId);
          var rec = { cls: cls, stu: stu, teacher: teacher };
          if (cls.lifecycle === "archived" || stu.status === "archived") {
            archivedClaimed.push(rec);
          } else if (stu.status === "pending_claim") {
            pending.push(rec);
          } else {
            activeClaimed.push(rec);
          }
        }
      });
    });

    return {
      activeClaimed: activeClaimed,
      archivedClaimed: archivedClaimed,
      allClaimed: activeClaimed.concat(archivedClaimed),
      pending: pending
    };
  }

  function findStudentById(classId, stuId) {
    var list = getRoster(classId);
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === stuId) return list[i];
    }
    return null;
  }

  function appendLedgerLog(entry) {
    if (!IS_PROTO_DEBUG) return;
    db.ledgerLogs.unshift({
      id: "led_" + Date.now() + "_" + randomHex(4),
      time: nowMinuteStr(),
      teacherId: entry.teacherId || state.currentTeacherId,
      type: entry.type,
      classId: entry.classId || null,
      className: entry.className || "算力总池",
      targetSummary: entry.targetSummary || "",
      deltaTokens: Number(entry.deltaTokens) || 0,
      operator: entry.operator || getCurrentTeacher().name,
      note: entry.note || ""
    });
  }

  /* ========================================================================
     SVG 堆叠柱状图渲染（近 14 天 Prompt + Completion）
     ======================================================================== */
  function renderTrendSvgChart(trendList, chartId) {
    var data = trendList && trendList.length ? normalizeTrend14d(trendList) : buildZeroTrend14d();
    var maxVal = 0;
    data.forEach(function (d) {
      if (d.total > maxVal) maxVal = d.total;
    });
    if (maxVal <= 0) maxVal = 10000;

    var niceMax = Math.ceil(maxVal / 1000) * 1000;
    if (niceMax < maxVal * 1.1) niceMax = Math.ceil((maxVal * 1.15) / 1000) * 1000;

    var svgW = 680;
    var svgH = 224;
    var padL = 56;
    var padR = 14;
    var padT = 16;
    var padB = 30;
    var plotW = svgW - padL - padR;
    var plotH = svgH - padT - padB;
    var step = plotW / data.length;
    var barW = Math.min(24, Math.max(12, Math.floor(step * 0.56)));

    var useWanAxis = niceMax >= 10000;
    function fmtAxisTick(val) {
      if (val <= 0) return "0";
      if (useWanAxis) {
        var wan = val / 10000;
        return (wan % 1 === 0 ? wan.toFixed(0) : wan.toFixed(1).replace(/\.0$/, "")) + " 万";
      }
      return fmtNum(val);
    }

    var gridHtml = "";
    for (var g = 0; g <= 4; g++) {
      var ratio = g / 4;
      var y = padT + plotH - plotH * ratio;
      var tickVal = Math.round(niceMax * ratio);
      gridHtml +=
        '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (svgW - padR) + '" y2="' + y.toFixed(1) + '" stroke="#E2E8F0" stroke-dasharray="' + (g === 0 ? "0" : "3 3") + '" stroke-width="1" />' +
        '<text x="' + (padL - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" fill="#94A3B8" font-size="10.5" font-family="ui-monospace, monospace">' + escapeHtml(fmtAxisTick(tickVal)) + '</text>';
    }

    var barsHtml = "";
    data.forEach(function (d, idx) {
      var cx = padL + step * idx + step / 2;
      var x = cx - barW / 2;
      var totalH = niceMax > 0 ? (d.total / niceMax) * plotH : 0;
      var promptH = niceMax > 0 ? (d.prompt / niceMax) * plotH : 0;
      var compH = Math.max(0, totalH - promptH);

      var yPrompt = padT + plotH - promptH;
      var yComp = padT + plotH - totalH;

      if (d.total > 0) {
        if (promptH > 0) {
          barsHtml += '<rect x="' + x.toFixed(1) + '" y="' + yPrompt.toFixed(1) + '" width="' + barW + '" height="' + promptH.toFixed(1) + '" rx="2" fill="#4F46E5" />';
        }
        if (compH > 0) {
          barsHtml += '<rect x="' + x.toFixed(1) + '" y="' + yComp.toFixed(1) + '" width="' + barW + '" height="' + compH.toFixed(1) + '" rx="2" fill="#38BDF8" />';
        }
      } else {
        barsHtml += '<rect x="' + x.toFixed(1) + '" y="' + (padT + plotH - 2) + '" width="' + barW + '" height="2" rx="1" fill="#E2E8F0" />';
      }

      barsHtml +=
        '<text x="' + cx.toFixed(1) + '" y="' + (svgH - 10) + '" text-anchor="middle" fill="#64748B" font-size="10.5" font-family="ui-monospace, monospace">' + escapeHtml(d.date) + '</text>' +
        '<rect class="svg-bar-hit" data-chart-id="' + escapeHtml(chartId) + '" data-date="' + escapeHtml(d.date) + '" data-prompt="' + (Number(d.prompt) || 0) + '" data-completion="' + (Number(d.completion) || 0) + '" data-total="' + (Number(d.total) || 0) + '" data-x="' + cx.toFixed(1) + '" data-y="' + Math.max(8, yComp - 8).toFixed(1) + '" x="' + (padL + step * idx).toFixed(1) + '" y="' + padT + '" width="' + step.toFixed(1) + '" height="' + plotH + '" fill="transparent" style="cursor:pointer;" />';
    });

    return (
      '<div class="svg-chart-wrap" id="' + escapeHtml(chartId) + '">' +
        '<svg viewBox="0 0 ' + svgW + ' ' + svgH + '" role="img" aria-label="近14天Token消耗柱状图">' +
          gridHtml +
          barsHtml +
        '</svg>' +
        '<div class="svg-bar-tooltip hidden" id="' + escapeHtml(chartId) + '-tip"></div>' +
      '</div>'
    );
  }

  /* ========================================================================
     顶部原型双端切换栏（仅 ?proto_debug=1 启用）
     ======================================================================== */
  function renderTopbar() {
    var root = document.getElementById("proto-topbar-root");
    var fabRoot = document.getElementById("immersive-fab-root");
    if (!IS_PROTO_DEBUG) {
      document.body.classList.add("is-immersive");
      if (root) root.innerHTML = "";
      if (fabRoot) fabRoot.innerHTML = "";
      return;
    }

    if (state.immersive) {
      document.body.classList.add("is-immersive");
      root.innerHTML = "";
      fabRoot.innerHTML =
        '<button type="button" class="immersive-fab" data-action="toggle-immersive">退出沉浸式预览</button>';
      return;
    }
    document.body.classList.remove("is-immersive");
    fabRoot.innerHTML = "";

    var personaOptions = "";
    if (state.roleMode === "teacher") {
      db.teachers.forEach(function (t) {
        var st = getTeacherPoolStats(t.id);
        var desc = st.classes.length > 0
          ? st.activeClasses.length + " 在开 · " + st.archivedClasses.length + " 已结课 · 可用 " + fmtCompact(st.poolAvailable)
          : "新注册 · 仅 500 万默认试用池";
        var label = t.name + " " + t.title + "（" + desc + "）";
        var selected = !state.authView && state.currentTeacherId === t.id ? " selected" : "";
        personaOptions += '<option value="' + escapeHtml(t.id) + '"' + selected + '>' + escapeHtml(label) + '</option>';
      });
      personaOptions += '<option value="__auth__"' + (state.authView ? " selected" : "") + '>+ 打开登录与新教师注册页</option>';
    } else {
      var presetDefs = [
        { id: "suser_202401001", fallback: "在修与已结课" },
        { id: "suser_202401009", fallback: "待认领新生" },
        { id: "suser_202401003", fallback: "软工课额度告急" },
        { id: "suser_202401006", fallback: "已领 Key 但 0 消耗" }
      ];
      var presets = presetDefs.map(function (pd) {
        var u = (db.studentUsers || []).filter(function (item) { return item.id === pd.id; })[0];
        if (!u) return { id: pd.id, label: pd.id };
        var recs = getStudentCourseRecords(u);
        var desc = "";
        if (pd.id === "suser_202401001") {
          desc = recs.activeClaimed.length + " 门在修 + " + recs.archivedClaimed.length + " 门已结课归档";
        } else if (pd.id === "suser_202401009") {
          desc = recs.pending.length > 0 ? "新生 · " + recs.pending.length + " 门待认领" : recs.activeClaimed.length + " 门在修";
        } else {
          desc = pd.fallback;
        }
        return {
          id: u.id,
          label: u.name + " · " + (u.email || "") + "（" + desc + "）"
        };
      });
      var sUser = getCurrentStudentUser();
      var inPresets = presets.some(function (p) { return p.id === sUser.id; });
      if (!state.studentState.authView && sUser && !inPresets) {
        personaOptions +=
          '<option value="' + escapeHtml(sUser.id) + '" selected>' +
          escapeHtml(sUser.name + " · " + (sUser.email || "") + "（当前已登录学生账号）") +
          "</option>";
      }
      presets.forEach(function (p) {
        var sel = !state.studentState.authView && sUser && sUser.id === p.id ? " selected" : "";
        personaOptions += '<option value="' + escapeHtml(p.id) + '"' + sel + '>' + escapeHtml(p.label) + '</option>';
      });
      personaOptions += '<option value="__student_auth__"' + (state.studentState.authView ? " selected" : "") + '>+ 打开学生登录 / 注册页</option>';
    }

    root.innerHTML =
      '<div class="proto-topbar">' +
        '<div class="proto-topbar-left">' +
          '<span class="proto-badge">双端交互原型</span>' +
          '<div class="proto-role-tabs">' +
            '<button type="button" class="proto-role-tab ' + (state.roleMode === "teacher" ? "active" : "") + '" data-action="switch-role" data-role="teacher">教师端 · 课程 Token 管理后台</button>' +
            '<button type="button" class="proto-role-tab ' + (state.roleMode === "student" ? "active" : "") + '" data-action="switch-role" data-role="student">学生端 · 实名算力工作台</button>' +
          '</div>' +
          '<div class="proto-persona-wrap">' +
            '<span class="proto-persona-label">快速切换人设：</span>' +
            '<select class="proto-persona-select" data-action="switch-persona" aria-label="快速切换人设">' +
              personaOptions +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="proto-topbar-right">' +
          '<button type="button" class="proto-immersive-btn" data-action="toggle-immersive">沉浸式预览</button>' +
        '</div>' +
      '</div>';
  }

  function renderAuthRoleSwitch() {
    if (IS_PROTO_DEBUG) return "";
    return (
      '<div class="auth-role-switch">' +
        '<button type="button" class="auth-role-btn ' + (state.roleMode === "teacher" ? "active" : "") + '" data-action="switch-role" data-role="teacher">教师端 · 课程后台</button>' +
        '<button type="button" class="auth-role-btn ' + (state.roleMode === "student" ? "active" : "") + '" data-action="switch-role" data-role="student">学生端 · 算力工作台</button>' +
      '</div>'
    );
  }

  /* ========================================================================
     邮箱验证码倒计时 & 表单状态同步工具
     ======================================================================== */
  var otpStateByPurpose = {};

  function getOtpState(purpose) {
    if (!otpStateByPurpose[purpose]) {
      otpStateByPurpose[purpose] = { secondsLeft: 0, sending: false, timerId: null };
    }
    return otpStateByPurpose[purpose];
  }

  function formatOtpBtnLabel(st) {
    if (st.sending) return "发送中...";
    if (st.secondsLeft > 0) return st.secondsLeft + "s 后重发";
    return "获取验证码";
  }

  function updateOtpButtonDom(purpose) {
    var st = getOtpState(purpose);
    var btn = document.querySelector('[data-otp-btn="' + purpose + '"]');
    if (!btn) return;
    btn.disabled = !!(st.sending || st.secondsLeft > 0);
    btn.textContent = formatOtpBtnLabel(st);
  }

  function startOtpCountdown(purpose, seconds) {
    var st = getOtpState(purpose);
    if (st.timerId) {
      clearInterval(st.timerId);
      st.timerId = null;
    }
    var sec = Math.max(1, Number(seconds) || 60);
    st.secondsLeft = sec;
    updateOtpButtonDom(purpose);
    st.timerId = setInterval(function () {
      st.secondsLeft = Math.max(0, st.secondsLeft - 1);
      if (st.secondsLeft <= 0) {
        clearInterval(st.timerId);
        st.timerId = null;
      }
      updateOtpButtonDom(purpose);
    }, 1000);
  }

  function shouldRequireEmailOtp() {
    return !IS_PROTO_DEBUG && realState.config.requireEmailOtp !== false;
  }

  function isValidAuthEmail(val) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val || "").trim());
  }

  function renderOtpFieldHtml(inputId, value, purpose) {
    var st = getOtpState(purpose);
    var disabledAttr = (st.sending || st.secondsLeft > 0) ? " disabled" : "";
    return (
      '<div class="form-field">' +
        '<label class="form-label">邮箱验证码<span class="required-mark">*</span></label>' +
        '<div class="otp-input-row">' +
          '<input type="text" inputmode="numeric" maxlength="6" class="form-input mono" id="' + escapeHtml(inputId) + '" value="' + escapeHtml(value || "") + '" placeholder="6 位数字验证码" required>' +
          '<button type="button" class="btn btn-secondary otp-send-btn" data-action="send-otp-code" data-purpose="' + escapeHtml(purpose) + '" data-otp-btn="' + escapeHtml(purpose) + '"' + disabledAttr + '>' + escapeHtml(formatOtpBtnLabel(st)) + '</button>' +
        '</div>' +
      '</div>'
    );
  }

  function syncTeacherAuthInputs() {
    var el;
    el = document.getElementById("auth-login-email");
    if (el) state.authForm.email = el.value.trim();
    el = document.getElementById("auth-login-password");
    if (el) state.authForm.password = el.value;
    el = document.getElementById("auth-reg-name");
    if (el) state.authForm.regName = el.value.trim();
    el = document.getElementById("auth-reg-title");
    if (el) state.authForm.regTitle = el.value.trim();
    el = document.getElementById("auth-reg-school");
    if (el) state.authForm.regSchool = el.value.trim();
    el = document.getElementById("auth-reg-email");
    if (el) state.authForm.regEmail = el.value.trim();
    el = document.getElementById("auth-reg-email-code");
    if (el) state.authForm.regEmailCode = el.value.trim();
    el = document.getElementById("auth-reg-password");
    if (el) state.authForm.regPassword = el.value;
    el = document.getElementById("auth-reg-invite-code");
    if (el) state.authForm.regInviteCode = el.value.trim();
    el = document.getElementById("auth-reset-email");
    if (el) state.authForm.resetEmail = el.value.trim();
    el = document.getElementById("auth-reset-code");
    if (el) state.authForm.resetCode = el.value.trim();
    el = document.getElementById("auth-reset-password");
    if (el) state.authForm.resetPassword = el.value;
  }

  function syncStudentAuthInputs() {
    var el;
    var sForm = state.studentState.authForm;
    el = document.getElementById("stu-login-identity");
    if (el) sForm.identity = el.value.trim();
    el = document.getElementById("stu-login-password");
    if (el) sForm.password = el.value;
    el = document.getElementById("stu-reg-name");
    if (el) sForm.regName = el.value.trim();
    el = document.getElementById("stu-reg-school");
    if (el) sForm.regSchool = el.value.trim();
    el = document.getElementById("stu-reg-email");
    if (el) sForm.regEmail = el.value.trim();
    el = document.getElementById("stu-reg-email-code");
    if (el) sForm.regEmailCode = el.value.trim();
    el = document.getElementById("stu-reg-password");
    if (el) sForm.regPassword = el.value;
    el = document.getElementById("stu-reset-identity");
    if (el) sForm.resetIdentity = el.value.trim();
    el = document.getElementById("stu-reset-code");
    if (el) sForm.resetCode = el.value.trim();
    el = document.getElementById("stu-reset-password");
    if (el) sForm.resetPassword = el.value;
  }

  /* ========================================================================
     教师端登录与注册页
     ======================================================================== */
  function renderTeacherAuthPage() {
    var cfg = getPlatformConfig();
    var isReset = !IS_PROTO_DEBUG && state.authTab === "reset";
    var isReg = state.authTab === "register";
    var trialNum = Number(cfg.defaultTrialQuota) || 5000000;
    var trialCompact = fmtCompact(trialNum);
    var needOtp = shouldRequireEmailOtp();
    var errBanner = state.authForm.error
      ? '<div class="form-error" style="margin-bottom:10px;">' + escapeHtml(state.authForm.error) + '</div>'
      : "";

    var formHtml = "";
    if (isReset) {
      formHtml =
        '<div class="auth-reset-header">' +
          '<button type="button" class="auth-back-link" data-action="back-teacher-login">← 返回登录</button>' +
          '<span class="auth-reset-title">重置教师登录密码</span>' +
        '</div>' +
        '<form data-action="submit-teacher-reset">' +
          '<div class="form-field">' +
            '<label class="form-label">注册教学邮箱<span class="required-mark">*</span></label>' +
            '<input type="email" class="form-input" id="auth-reset-email" value="' + escapeHtml(state.authForm.resetEmail || "") + '" placeholder="请输入注册时使用的教学邮箱" required>' +
          '</div>' +
          renderOtpFieldHtml("auth-reset-code", state.authForm.resetCode || "", "teacher_reset") +
          '<div class="form-field">' +
            '<label class="form-label">设置新密码<span class="required-mark">*</span></label>' +
            '<input type="password" class="form-input" id="auth-reset-password" value="' + escapeHtml(state.authForm.resetPassword || "") + '" placeholder="至少 6 位字符" required>' +
          '</div>' +
          errBanner +
          '<button type="submit" class="btn btn-primary btn-lg btn-block" id="auth-reset-submit-btn" style="margin-top:6px;">确认重置密码</button>' +
        '</form>';
    } else if (!isReg) {
      var quickDemoHtml = IS_PROTO_DEBUG
        ? '<div class="auth-demo-quick">' +
            '<span class="auth-demo-label">演示教师账号直达：</span>' +
            '<div class="auth-demo-actions">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="quick-login-teacher" data-teacher-id="t_zhou">周明哲 副教授（3 在开 · 1 已结课）</button>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="quick-login-teacher" data-teacher-id="t_new">林凯文 讲师（500 万试用池）</button>' +
            '</div>' +
          '</div>'
        : "";
      var forgotRowHtml = !IS_PROTO_DEBUG
        ? '<div class="auth-forgot-row"><button type="button" class="auth-forgot-link" data-action="open-teacher-reset">忘记密码？</button></div>'
        : "";

      formHtml =
        '<form data-action="submit-teacher-login">' +
          '<div class="form-field">' +
            '<label class="form-label">教学邮箱<span class="required-mark">*</span></label>' +
            '<input type="email" class="form-input" id="auth-login-email" value="' + escapeHtml(state.authForm.email) + '" placeholder="例如：mz.zhou@hust.edu.cn" required>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">登录密码<span class="required-mark">*</span></label>' +
            '<input type="password" class="form-input" id="auth-login-password" value="' + escapeHtml(state.authForm.password) + '" placeholder="请输入登录密码" required>' +
          '</div>' +
          forgotRowHtml +
          errBanner +
          '<button type="submit" class="btn btn-primary btn-lg btn-block" id="auth-login-submit-btn" style="margin-top:6px;">登录进入教师工作台</button>' +
        '</form>' +
        quickDemoHtml;
    } else {
      var inviteFieldHtml = cfg.requireTeacherInviteCode
        ? '<div class="form-field">' +
            '<label class="form-label">合作教师邀请码<span class="required-mark">*</span></label>' +
            '<input type="text" class="form-input mono" id="auth-reg-invite-code" value="' + escapeHtml(state.authForm.regInviteCode || "") + '" placeholder="请输入平台下发的教师邀请码" required>' +
          '</div>'
        : "";
      var teacherOtpHtml = needOtp
        ? renderOtpFieldHtml("auth-reg-email-code", state.authForm.regEmailCode || "", "teacher_register")
        : "";

      formHtml =
        '<div class="auth-trial-callout">' +
          '<span>✦</span>' +
          '<div>当前实行教师邮箱白名单准入：请使用已由浣溪管理员加入白名单的邮箱获取验证码完成注册，开户即支持建班导名单、按需调额与结课自动回收余量。</div>' +
        '</div>' +
        '<form data-action="submit-teacher-register">' +
          '<div class="form-row-2">' +
            '<div class="form-field">' +
              '<label class="form-label">教师姓名<span class="required-mark">*</span></label>' +
              '<input type="text" class="form-input" id="auth-reg-name" value="' + escapeHtml(state.authForm.regName) + '" placeholder="例如：陈明远" required>' +
            '</div>' +
            '<div class="form-field">' +
              '<label class="form-label">职称</label>' +
              '<select class="form-select" id="auth-reg-title">' +
                '<option value="讲师"' + (state.authForm.regTitle === "讲师" ? " selected" : "") + '>讲师</option>' +
                '<option value="副教授"' + (state.authForm.regTitle === "副教授" ? " selected" : "") + '>副教授</option>' +
                '<option value="教授"' + (state.authForm.regTitle === "教授" ? " selected" : "") + '>教授</option>' +
                '<option value="实验师"' + (state.authForm.regTitle === "实验师" ? " selected" : "") + '>实验师</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">学校与院系<span class="required-mark">*</span></label>' +
            '<input type="text" class="form-input" id="auth-reg-school" value="' + escapeHtml(state.authForm.regSchool) + '" placeholder="例如：华中科技大学 · 计算机学院" required>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">注册邮箱<span class="required-mark">*</span></label>' +
            '<input type="email" class="form-input" id="auth-reg-email" value="' + escapeHtml(state.authForm.regEmail) + '" placeholder="请输入已加入白名单的教师邮箱" required>' +
          '</div>' +
          teacherOtpHtml +
          '<div class="form-field">' +
            '<label class="form-label">设置密码<span class="required-mark">*</span></label>' +
            '<input type="password" class="form-input" id="auth-reg-password" value="' + escapeHtml(state.authForm.regPassword) + '" placeholder="至少 6 位字符" required>' +
          '</div>' +
          inviteFieldHtml +
          errBanner +
          '<button type="submit" class="btn btn-primary btn-lg btn-block" id="auth-reg-submit-btn" style="margin-top:6px;">立即注册并领取 ' + formatHintHtml(trialCompact) + ' 试用池</button>' +
        '</form>';
    }

    var authTabsHtml = isReset
      ? ""
      : '<div class="auth-tabs">' +
          '<button type="button" class="auth-tab ' + (!isReg ? "active" : "") + '" data-action="switch-auth-tab" data-tab="login">教师登录</button>' +
          '<button type="button" class="auth-tab ' + (isReg ? "active" : "") + '" data-action="switch-auth-tab" data-tab="register">新教师注册（送 ' + escapeHtml(trialCompact) + '）</button>' +
        '</div>';

    return (
      '<div class="auth-shell">' +
        '<div class="auth-center">' +
          '<div class="auth-card">' +
            '<div class="auth-brand-row">' +
              '<div class="auth-brand-icon">算</div>' +
              '<div>' +
                '<div class="auth-title">' + escapeHtml(cfg.productName) + ' · 教师端</div>' +
                '<div class="auth-subtitle">开户试用、总池扩容、分班拨款、结课回收全生命周期管理</div>' +
              '</div>' +
            '</div>' +
            renderAuthRoleSwitch() +
            authTabsHtml +
            formHtml +
          '</div>' +
        '</div>' +
        '<footer class="subtle-watermark-footer">' + escapeHtml(cfg.brandWatermark) + '</footer>' +
      '</div>'
    );
  }

  /* ========================================================================
     教师端主框架：班级管理 | 算力总池
     ======================================================================== */
  function renderTeacherLayout() {
    ensureValidTeacherSelection();
    var cfg = getPlatformConfig();
    var stats = getTeacherPoolStats(state.currentTeacherId);
    var teacher = stats.teacher || { name: "-", title: "", school: "" };

    var mainHtml = "";
    if (state.teacherNav === "pool") {
      mainHtml = renderTeacherPoolPage(stats);
    } else if (state.openedClassId) {
      var openedCls = getClassById(state.openedClassId);
      if (openedCls) {
        if (!IS_PROTO_DEBUG && !realState.classDetailsById[openedCls.id] && realState.classLoadingId === openedCls.id) {
          mainHtml =
            '<div class="loading-state-card">正在加载班级实时名单与用量数据...</div>';
        } else {
          mainHtml = renderClassWorkspace(openedCls, stats);
        }
      } else {
        state.openedClassId = null;
        mainHtml = renderTeacherClassesPage(stats);
      }
    } else {
      mainHtml = renderTeacherClassesPage(stats);
    }

    var bottomActionsHtml = IS_PROTO_DEBUG
      ? '<button type="button" class="btn btn-ghost btn-sm btn-block" data-action="open-teacher-auth">切换账号 / 注册新教师</button>'
      : '<div class="sidebar-bottom-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm btn-block" data-action="switch-role" data-role="student">切换至学生端</button>' +
          '<button type="button" class="btn btn-ghost btn-sm btn-block" data-action="teacher-logout">退出登录</button>' +
        '</div>';

    return (
      '<div class="teacher-layout">' +
        '<aside class="teacher-sidebar">' +
          '<div class="sidebar-brand">' +
            '<div class="sidebar-brand-mark">算</div>' +
            '<div>' +
              '<div class="sidebar-brand-title">' + escapeHtml(cfg.productName) + '</div>' +
              '<div class="sidebar-brand-sub">教师 Token 管理后台</div>' +
            '</div>' +
          '</div>' +
          '<div class="teacher-profile-box">' +
            '<div class="teacher-profile-top">' +
              '<span class="teacher-profile-name">' + escapeHtml(teacher.name) + '</span>' +
              '<span class="teacher-profile-role">' + escapeHtml(teacher.title || "教师") + '</span>' +
            '</div>' +
            '<div class="teacher-profile-school">' + escapeHtml(teacher.school || "") + '</div>' +
          '</div>' +
          '<nav class="sidebar-nav">' +
            '<div class="nav-section-title">核心工作台</div>' +
            '<button type="button" class="nav-item ' + (state.teacherNav === "classes" ? "active" : "") + '" data-action="nav-classes">' +
              '<span class="nav-item-label">班级管理</span>' +
              '<span class="nav-badge mono" title="开课中班级数">' + stats.activeClasses.length + '</span>' +
            '</button>' +
            '<button type="button" class="nav-item ' + (state.teacherNav === "pool" ? "active" : "") + '" data-action="nav-pool">' +
              '<span class="nav-item-label">算力总池</span>' +
              (stats.pendingAppsCount > 0 ? '<span class="nav-badge is-warn mono" title="待审批扩容申请">' + stats.pendingAppsCount + '</span>' : '') +
            '</button>' +
          '</nav>' +
          '<div class="sidebar-bottom">' + bottomActionsHtml + '</div>' +
        '</aside>' +
        '<main class="teacher-main">' +
          '<div class="page-container">' +
            mainHtml +
          '</div>' +
          '<footer class="subtle-watermark-footer">' + escapeHtml(cfg.brandWatermark) + '</footer>' +
        '</main>' +
      '</div>'
    );
  }

  /* 板块 1：班级管理（外层列表页） */
  function renderTeacherClassesPage(stats) {
    var listFilter = state.classListFilter || "all";
    var displayClasses = stats.classes.filter(function (c) {
      if (listFilter === "active") return c.lifecycle !== "archived";
      if (listFilter === "archived") return c.lifecycle === "archived";
      return true;
    });

    var classesToolbar =
      '<div class="classes-toolbar">' +
        '<div class="filter-pills">' +
          '<button type="button" class="filter-pill ' + (listFilter === "all" ? "active" : "") + '" data-action="filter-class-list" data-filter="all">全部 <span class="mono">(' + stats.classes.length + ')</span></button>' +
          '<button type="button" class="filter-pill ' + (listFilter === "active" ? "active" : "") + '" data-action="filter-class-list" data-filter="active">开课中 <span class="mono">(' + stats.activeClasses.length + ')</span></button>' +
          '<button type="button" class="filter-pill ' + (listFilter === "archived" ? "active" : "") + '" data-action="filter-class-list" data-filter="archived">已结课 <span class="mono">(' + stats.archivedClasses.length + ')</span></button>' +
        '</div>' +
        '<div class="classes-pool-summary">' +
          '<span>总池可用余额：<strong class="mono text-ink">' + escapeHtml(fmtNum(stats.poolAvailable)) + ' Token</strong></span>' +
          '<button type="button" class="classes-pool-link" data-action="nav-pool">去算力总池 →</button>' +
        '</div>' +
      '</div>';

    var gridHtml = "";
    if (stats.classes.length === 0) {
      gridHtml =
        '<div class="empty-state-card">' +
          '<div class="empty-state-icon">🎓</div>' +
          '<div class="empty-state-title">暂未创建教学班级，算力总池当前可用余额 ' + escapeHtml(fmtNum(stats.poolAvailable)) + ' Token</div>' +
          '<div class="empty-state-desc">新建班级只需 1 秒填写班级与课程名称，即可进入班级导入学生并从算力总池拨发额度。</div>' +
          '<button type="button" class="btn btn-primary" data-action="open-create-class">＋ 新建班级</button>' +
        '</div>';
    } else if (displayClasses.length === 0) {
      gridHtml =
        '<div class="empty-state-card">' +
          '<div class="empty-state-title">当前筛选分类下暂无班级</div>' +
        '</div>';
    } else {
      var cards = displayClasses.map(function (cls) {
        var cst = getClassStats(cls);
        var isArchived = cls.lifecycle === "archived";

        if (isArchived) {
          var archivedUsedPct = clampPct(cst.used, cst.originalAllocated);
          return (
            '<div class="pool-card is-archived is-clickable" data-action="open-class-workspace" data-class-id="' + escapeHtml(cls.id) + '" role="button" tabindex="0">' +
              '<div class="pool-card-top">' +
                '<div class="pool-card-heading">' +
                  '<div class="pool-card-title">' + escapeHtml(cls.className) + '</div>' +
                  '<div class="pool-card-course">' + escapeHtml(cls.courseName) + ' · ' + escapeHtml(cls.termTag) + '</div>' +
                '</div>' +
                '<span class="status-pill is-archived">已结课</span>' +
              '</div>' +
              '<div class="class-card-meter">' +
                '<div class="class-card-meter-row">' +
                  '<div class="class-card-metric-main">' +
                    '<span class="class-card-big-num mono">' + escapeHtml(fmtCompact(cst.used)) + '</span>' +
                    '<span class="class-card-metric-unit">最终消耗</span>' +
                  '</div>' +
                  '<div class="class-card-metric-sub text-emerald">' +
                    '已回收 <strong class="mono">+' + escapeHtml(fmtCompact(cst.reclaimedTotal)) + '</strong>' +
                  '</div>' +
                '</div>' +
                '<div class="quota-progress"><div class="quota-progress-bar is-archived" style="width:' + archivedUsedPct + '%;"></div></div>' +
              '</div>' +
              '<div class="class-card-foot">' +
                '<span class="class-card-foot-meta">在册 <strong class="mono">' + cst.totalStudents + '</strong> 人 · Key 已停用</span>' +
                '<span class="class-card-foot-action">历史账单 <span class="class-card-arrow">→</span></span>' +
              '</div>' +
            '</div>'
          );
        }

        var usedOfAllocW = clampPct(cst.used, cst.allocated);
        return (
          '<div class="pool-card is-formal is-clickable" data-action="open-class-workspace" data-class-id="' + escapeHtml(cls.id) + '" role="button" tabindex="0">' +
            '<div class="pool-card-top">' +
              '<div class="pool-card-heading">' +
                '<div class="pool-card-title">' + escapeHtml(cls.className) + '</div>' +
                '<div class="pool-card-course">' + escapeHtml(cls.courseName) + ' · ' + escapeHtml(cls.termTag) + '</div>' +
              '</div>' +
              '<button type="button" class="class-code-chip mono" data-action="copy-text" data-text="' + escapeHtml(cls.claimCode) + '" data-msg="已复制班级认领码 ' + escapeHtml(cls.claimCode) + '" title="点击复制班级认领码">' +
                escapeHtml(cls.claimCode) + ' <span class="chip-copy-icon" aria-hidden="true">⧉</span>' +
              '</button>' +
            '</div>' +
            '<div class="class-card-meter">' +
              '<div class="class-card-meter-row">' +
                '<div class="class-card-metric-main">' +
                  '<span class="class-card-big-num mono">' + escapeHtml(fmtCompact(cst.used)) + '</span>' +
                  '<span class="class-card-metric-unit">已消耗</span>' +
                '</div>' +
                '<div class="class-card-metric-sub">' +
                  '配额 <strong class="mono">' + escapeHtml(fmtCompact(cst.allocated)) + '</strong> (' + escapeHtml(fmtPct(cst.used, cst.allocated)) + ')' +
                '</div>' +
              '</div>' +
              '<div class="quota-progress"><div class="quota-progress-bar" style="width:' + usedOfAllocW + '%;"></div></div>' +
            '</div>' +
            '<div class="class-card-foot">' +
              '<span class="class-card-foot-meta">' +
                '已认领 <strong class="mono">' + cst.claimedCount + '/' + cst.totalStudents + '</strong> 人' +
                (cst.zeroQuotaCount > 0 ? ' <span class="text-amber fw-600">· ' + cst.zeroQuotaCount + ' 人待配额</span>' : '') +
              '</span>' +
              '<span class="class-card-foot-action">管理 <span class="class-card-arrow">→</span></span>' +
            '</div>' +
          '</div>'
        );
      }).join("");
      gridHtml = '<div class="pool-cards-grid">' + cards + '</div>';
    }

    return (
      '<div class="page-header">' +
        '<div class="page-header-left">' +
          '<h1 class="page-title">班级管理</h1>' +
          '<p class="page-subtitle">建班导名单、批量配发与按需调额；课程结束后一键结课回收未消耗余量回总池</p>' +
        '</div>' +
        '<div class="page-actions">' +
          '<button type="button" class="btn btn-primary" data-action="open-create-class">＋ 新建班级</button>' +
        '</div>' +
      '</div>' +
      classesToolbar +
      gridHtml
    );
  }

  /* 板块 1 内层：单班级一站式管理空间 */
  function renderClassWorkspace(cls, stats) {
    var cst = getClassStats(cls);
    var isArchived = cls.lifecycle === "archived";
    var baseUrl = getRelayBaseUrl();
    var noticeMsg =
      "【" + cls.courseName + " - " + cls.className + "】课程算力认领通知：" +
      "请使用任课教师导入名单中的本人邮箱注册并登录「学生算力中心」，输入 6 位班级认领码「" + cls.claimCode + "」即可激活领取本课专属 API Key（接口地址 " +
      baseUrl + "）。";

    var tabBodyHtml = state.classTab === "analytics"
      ? renderClassAnalyticsTab(cls)
      : renderClassRosterTab(cls, cst, stats);

    return (
      '<div class="class-workspace-header">' +
        '<div class="page-header-left">' +
          '<div class="class-breadcrumb-row">' +
            '<button type="button" class="breadcrumb-back" data-action="back-to-classes">← 返回班级列表</button>' +
            (isArchived
              ? '<span class="status-pill is-archived">已结课归档</span>'
              : '<span class="lifecycle-badge is-active">开课中</span>' +
                '<span class="claim-code-pill mono">' + escapeHtml(cls.claimCode) + '</span>' +
                '<button type="button" class="btn btn-secondary btn-xs" data-action="copy-text" data-text="' + escapeHtml(cls.claimCode) + '" data-msg="已复制班级认领码 ' + escapeHtml(cls.claimCode) + '">复制班级码</button>' +
                '<button type="button" class="btn btn-secondary btn-xs" data-action="copy-text" data-text="' + escapeHtml(noticeMsg) + '" data-msg="已复制入班通知文案，可发至班级群">复制入班通知</button>') +
          '</div>' +
          '<h1 class="page-title">' + escapeHtml(cls.className) + ' · ' + escapeHtml(cls.courseName) + '</h1>' +
          '<p class="page-subtitle">' + escapeHtml(cls.termTag) + ' · 建议人均配额 <span class="mono fw-600">' + escapeHtml(fmtNum(cls.suggestedPerStudent)) + '</span></p>' +
        '</div>' +
        '<div class="page-actions">' +
          '<div class="wallet-balance-pill">' +
            '<span>总池可用</span>' +
            '<strong class="mono">' + escapeHtml(fmtNum(stats.poolAvailable)) + '</strong>' +
          '</div>' +
          '<button type="button" class="btn btn-secondary" data-action="refresh-teacher-class" data-class-id="' + escapeHtml(cls.id) + '">↻ 刷新实时数据</button>' +
          (!isArchived
            ? '<button type="button" class="btn btn-secondary" data-action="open-settle-class" data-class-id="' + escapeHtml(cls.id) + '">结课并回收余量</button>'
            : '') +
        '</div>' +
      '</div>' +
      '<div class="subtab-bar">' +
        '<button type="button" class="subtab-btn ' + (state.classTab === "roster" ? "active" : "") + '" data-action="switch-class-tab" data-tab="roster">名单与额度分发 <span class="mono">(' + cst.totalStudents + ')</span></button>' +
        '<button type="button" class="subtab-btn ' + (state.classTab === "analytics" ? "active" : "") + '" data-action="switch-class-tab" data-tab="analytics">消耗监控与配置</button>' +
      '</div>' +
      tabBodyHtml
    );
  }

  function renderClassRosterTab(cls, cst, stats) {
    var fullRoster = getRoster(cls.id);
    var filtered = getFilteredRoster(cls);
    var isArchived = cls.lifecycle === "archived";

    if (isArchived) {
      var archivedRows = filtered.map(function (stu) {
        var origQ = stu.originalTotalQuota !== undefined ? stu.originalTotalQuota : stu.totalQuota;
        var recQ = stu.reclaimedQuota !== undefined ? stu.reclaimedQuota : Math.max(0, origQ - stu.usedTokens);
        return (
          '<tr>' +
            '<td class="col-student-name">' + renderMemberNameHtml(stu) + '</td>' +
            '<td class="col-nowrap mono">' + escapeHtml(stu.email || "-") + '</td>' +
            '<td class="col-status"><span class="status-pill is-archived">已结课停用</span></td>' +
            '<td class="col-nowrap mono">' + escapeHtml(fmtNum(origQ)) + '</td>' +
            '<td class="col-nowrap mono fw-600">' + escapeHtml(fmtNum(stu.usedTokens)) + '</td>' +
            '<td class="col-nowrap mono delta-plus">+' + escapeHtml(fmtNum(recQ)) + '</td>' +
            '<td class="col-actions">' +
              '<button type="button" class="btn btn-ghost btn-xs" data-action="open-student-detail" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">历史详情</button>' +
            '</td>' +
          '</tr>'
        );
      }).join("");

      return (
        '<div class="notice-banner is-info">' +
          '<div><strong>已结课归档（' + escapeHtml(cls.archivedAt || "-") + '）：</strong>本班原累计拨入 <strong class="mono">' + escapeHtml(fmtNum(cst.originalAllocated)) + '</strong> Token，学生实际最终消耗 <strong class="mono">' + escapeHtml(fmtNum(cst.used)) + '</strong> Token，已结课回收未消耗余量 <strong class="mono text-emerald">+' + escapeHtml(fmtNum(cst.reclaimedTotal)) + ' Token</strong> 退回算力总池。本班全部课程 Key 已停用。</div>' +
        '</div>' +
        '<div class="toolbar-row">' +
          '<div class="toolbar-left">' +
            '<div class="search-input-wrap">' +
              '<input type="search" class="form-input search-input" id="roster-search-input" placeholder="搜索归档姓名或邮箱..." value="' + escapeHtml(state.rosterSearch) + '" data-action="search-roster">' +
            '</div>' +
          '</div>' +
          '<div class="toolbar-right">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="export-usage-csv" data-class-id="' + escapeHtml(cls.id) + '">导出归档账单 CSV</button>' +
          '</div>' +
        '</div>' +
        '<div class="table-card">' +
          '<div class="table-scroll">' +
            '<table class="data-table">' +
              '<thead>' +
                '<tr>' +
                  '<th>学生姓名</th>' +
                  '<th>注册邮箱</th>' +
                  '<th>归档状态</th>' +
                  '<th>原配发总额</th>' +
                  '<th>实际最终消耗</th>' +
                  '<th>结课回收余量</th>' +
                  '<th class="col-actions">操作</th>' +
                '</tr>' +
              '</thead>' +
              '<tbody>' + (archivedRows || '<tr><td colspan="7"><div class="table-empty">暂无归档学生记录</div></td></tr>') + '</tbody>' +
            '</table>' +
          '</div>' +
        '</div>'
      );
    }

    if (fullRoster.length === 0) {
      return (
        '<div class="empty-state-card">' +
          '<div class="empty-state-icon">👥</div>' +
          '<div class="empty-state-title">第 1 步：导入学生名单并从总池拨发额度</div>' +
          '<div class="empty-state-desc">当前算力总池可用余额 <strong class="mono text-primary">' + escapeHtml(fmtNum(stats.poolAvailable)) + ' Token</strong>。支持批量粘贴名单并同步拨发配额，或先导入 0 额度名单后再批量补发。</div>' +
          '<button type="button" class="btn btn-primary" data-action="open-import-students">＋ 导入学生名单</button>' +
        '</div>'
      );
    }

    var filterCounts = {
      all: fullRoster.length,
      active: fullRoster.filter(function (s) { return matchesRosterFilter(s, cls, "active"); }).length,
      pending_claim: fullRoster.filter(function (s) { return matchesRosterFilter(s, cls, "pending_claim"); }).length,
      zero_quota: fullRoster.filter(function (s) { return matchesRosterFilter(s, cls, "zero_quota"); }).length,
      zero_used: fullRoster.filter(function (s) { return matchesRosterFilter(s, cls, "zero_used"); }).length,
      low_balance: fullRoster.filter(function (s) { return matchesRosterFilter(s, cls, "low_balance"); }).length,
      paused: fullRoster.filter(function (s) { return matchesRosterFilter(s, cls, "paused"); }).length
    };

    var filterDefs = [
      { key: "all", label: "全部" },
      { key: "active", label: "已认领活跃" },
      { key: "pending_claim", label: "待认领" },
      { key: "zero_quota", label: "待配发 0 额度" },
      { key: "zero_used", label: "0 消耗未启用" },
      { key: "low_balance", label: "额度告急 (<" + (cls.lowBalanceWarnPct || 15) + "%)" },
      { key: "paused", label: "已暂停" }
    ];

    var filtersHtml = filterDefs.map(function (f) {
      return (
        '<button type="button" class="filter-pill ' + (state.rosterFilter === f.key ? "active" : "") + '" data-action="filter-roster" data-filter="' + escapeHtml(f.key) + '">' +
          escapeHtml(f.label) + ' <span class="mono">(' + filterCounts[f.key] + ')</span>' +
        '</button>'
      );
    }).join("");

    var selectedIds = Object.keys(state.selectedStudentIds).filter(function (id) {
      return state.selectedStudentIds[id] && findStudentById(cls.id, id);
    });

    var batchBarHtml = "";
    if (selectedIds.length > 0) {
      batchBarHtml =
        '<div class="batch-action-bar">' +
          '<div class="batch-action-info">已勾选 <span class="mono">' + selectedIds.length + '</span> 名学生（总池可用 <span class="mono">' + escapeHtml(fmtNum(stats.poolAvailable)) + '</span>）</div>' +
          '<div class="batch-action-btns">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="open-reward-modal" data-from-selection="1">批量追加配额</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="open-batch-alloc" data-from-selection="1">按基准批量配发</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="clear-selection">取消选择</button>' +
          '</div>' +
        '</div>';
    }

    var allFilteredSelected = filtered.length > 0 && filtered.every(function (s) {
      return !!state.selectedStudentIds[s.id];
    });

    var rowsHtml = "";
    if (filtered.length === 0) {
      rowsHtml =
        '<tr><td colspan="7"><div class="table-empty">当前筛选条件下暂无学生记录。</div></td></tr>';
    } else {
      rowsHtml = filtered.map(function (stu) {
        var stMeta = getStudentStatusMeta(stu, cls);
        var isSelected = !!state.selectedStudentIds[stu.id];
        var usedPct = clampPct(stu.usedTokens, stu.totalQuota);
        var remPct = stu.totalQuota > 0 ? Math.max(0, 100 - (stu.usedTokens / stu.totalQuota) * 100) : 0;
        var barCls = "";
        if (stu.status === "paused") barCls = "is-danger";
        else if (stu.totalQuota > 0 && remPct < (cls.lowBalanceWarnPct || 15) && stu.status !== "pending_claim") barCls = "is-warn";

        var extraActionBtn = "";
        if (stu.status === "pending_claim") {
          extraActionBtn =
            '<button type="button" class="btn btn-danger-ghost btn-xs" data-action="open-revoke-student" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">' +
              (stu.totalQuota > 0 ? "撤回配额" : "移出名单") +
            '</button>';
        } else if (stu.status === "active") {
          extraActionBtn =
            '<button type="button" class="btn btn-danger-outline btn-xs" data-action="open-pause-student" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">暂停</button>';
        } else if (stu.status === "paused") {
          extraActionBtn =
            '<button type="button" class="btn btn-soft-primary btn-xs" data-action="toggle-pause-student" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">恢复</button>';
        }

        return (
          '<tr class="' + (isSelected ? "is-selected" : "") + '">' +
            '<td class="col-checkbox"><input type="checkbox" data-action="toggle-select-student" data-student-id="' + escapeHtml(stu.id) + '"' + (isSelected ? " checked" : "") + ' aria-label="勾选 ' + escapeHtml(getMemberDisplayName(stu)) + '"></td>' +
            '<td class="col-student-name">' + renderMemberNameHtml(stu) + '</td>' +
            '<td class="col-nowrap mono">' + escapeHtml(stu.email || "-") + '</td>' +
            '<td class="col-status"><span class="status-pill ' + escapeHtml(stMeta.clsName) + '">' + escapeHtml(stMeta.label) + '</span></td>' +
            '<td>' +
              '<div class="quota-meter-cell">' +
                '<div class="quota-meter-top">' +
                  '<span class="mono fw-600">' + escapeHtml(fmtCompact(stu.usedTokens)) + ' <span class="text-muted fw-500">/ ' + escapeHtml(fmtCompact(stu.totalQuota)) + '</span></span>' +
                  '<span class="mono text-xs ' + (stu.totalQuota > 0 && remPct < (cls.lowBalanceWarnPct || 15) && stu.status !== "pending_claim" ? "text-amber fw-600" : "text-muted") + '">' + (stu.totalQuota > 0 ? "余 " + remPct.toFixed(0) + "%" : "未配发") + '</span>' +
                '</div>' +
                '<div class="quota-progress"><div class="quota-progress-bar ' + barCls + '" style="width:' + usedPct + '%;"></div></div>' +
                '<div class="quota-meter-sub">' +
                  '<span>总配额 <span class="mono">' + escapeHtml(fmtCompact(stu.totalQuota)) + '</span></span>' +
                  '<span>剩余 <span class="mono">' + escapeHtml(fmtCompact(Math.max(0, stu.totalQuota - stu.usedTokens))) + '</span></span>' +
                '</div>' +
              '</div>' +
            '</td>' +
            '<td class="col-nowrap">' +
              '<div class="mono text-xs fw-600">今日 ' + escapeHtml(fmtNum(stu.todayUsedTokens)) + '</div>' +
              '<div class="text-xs text-faint">' + (stu.lastCallAt ? escapeHtml(stu.lastCallAt) : "尚未调用") + '</div>' +
            '</td>' +
            '<td class="col-actions">' +
              '<div class="row-actions">' +
                '<button type="button" class="btn btn-secondary btn-xs" data-action="open-student-detail" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">用量详情</button>' +
                '<button type="button" class="btn btn-secondary btn-xs" data-action="open-adjust-quota" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">调整额度</button>' +
                extraActionBtn +
              '</div>' +
            '</td>' +
          '</tr>'
        );
      }).join("");
    }

    return (
      '<div class="class-summary-strip">' +
        '<div class="summary-metrics">' +
          '<div class="summary-metric-item"><span class="summary-metric-label">本班名单人数</span><span class="summary-metric-val mono">' + cst.totalStudents + ' 人</span></div>' +
          '<div class="summary-metric-item"><span class="summary-metric-label">本班当前拨入总额</span><span class="summary-metric-val mono text-primary">' + escapeHtml(fmtNum(cst.allocated)) + '</span></div>' +
          '<div class="summary-metric-item"><span class="summary-metric-label">已认领激活</span><span class="summary-metric-val mono">' + cst.claimedCount + ' / ' + cst.totalStudents + ' 人</span></div>' +
          '<div class="summary-metric-item"><span class="summary-metric-label">本班实际消耗</span><span class="summary-metric-val mono">' + escapeHtml(fmtNum(cst.used)) + '</span></div>' +
          '<div class="summary-metric-item"><span class="summary-metric-label">待结课可回收余量</span><span class="summary-metric-val mono text-emerald">' + escapeHtml(fmtNum(cst.unconsumed)) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="toolbar-row">' +
        '<div class="toolbar-left">' +
          '<div class="filter-pills">' + filtersHtml + '</div>' +
          '<div class="search-input-wrap">' +
            '<input type="search" class="form-input search-input" id="roster-search-input" placeholder="搜索学生姓名或邮箱..." value="' + escapeHtml(state.rosterSearch) + '" data-action="search-roster">' +
          '</div>' +
        '</div>' +
        '<div class="toolbar-right">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="open-batch-alloc">批量按基准配发</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="open-import-students">＋ 导入学生名单</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="export-usage-csv" data-class-id="' + escapeHtml(cls.id) + '">导出 CSV</button>' +
        '</div>' +
      '</div>' +
      batchBarHtml +
      '<div class="table-card">' +
        '<div class="table-scroll">' +
          '<table class="data-table">' +
            '<thead>' +
              '<tr>' +
                '<th class="col-checkbox"><input type="checkbox" data-action="toggle-select-all"' + (allFilteredSelected ? " checked" : "") + ' aria-label="全选当前列表"></th>' +
                '<th>学生姓名</th>' +
                '<th>注册邮箱</th>' +
                '<th>认领与 Key 状态</th>' +
                '<th>配额与消耗</th>' +
                '<th>今日 / 近次调用</th>' +
                '<th class="col-actions">操作</th>' +
              '</tr>' +
            '</thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>'
    );
  }

  function renderModelDistributionItems(modelUsage, allowedModels) {
    var usage = normalizeModelUsage(modelUsage);
    var supportedIds = getSupportedModelIds();
    var allowedSet = {};
    (allowedModels || []).forEach(function (id) {
      if (id) allowedSet[id] = true;
    });

    var modelOrder = [];
    var seen = {};
    supportedIds.concat(allowedModels || []).concat(Object.keys(usage)).forEach(function (id) {
      if (!id || seen[id]) return;
      var val = Number(usage[id]) || 0;
      if (!allowedSet[id] && val <= 0) return;
      seen[id] = true;
      modelOrder.push(id);
    });
    if (modelOrder.length === 0) modelOrder = ["deepseek-flash", "deepseek-v4-pro"];

    var standardRank = {};
    supportedIds.forEach(function (id, idx) {
      standardRank[id] = idx;
    });
    modelOrder.sort(function (a, b) {
      var va = Number(usage[a]) || 0;
      var vb = Number(usage[b]) || 0;
      if (vb !== va) return vb - va;
      var ra = standardRank[a] !== undefined ? standardRank[a] : 999;
      var rb = standardRank[b] !== undefined ? standardRank[b] : 999;
      return ra - rb;
    });

    var totalUsed = 0;
    modelOrder.forEach(function (id) {
      totalUsed += Number(usage[id]) || 0;
    });

    var itemsHtml = modelOrder.map(function (id) {
      var val = Number(usage[id]) || 0;
      var pct = clampPct(val, totalUsed);
      var fillCls = "";
      if (id.indexOf("glm-") === 0) {
        fillCls = " is-glm";
      } else if (id === "deepseek-v4-pro" || id === "deepseek-reasoner") {
        fillCls = " is-r1";
      } else if (id.indexOf("1214") >= 0 || id.indexOf("1017") >= 0) {
        fillCls = " is-snapshot";
      }
      return (
        '<div class="model-dist-item">' +
          '<div class="model-dist-top"><span class="fw-600">' + escapeHtml(getModelShort(id)) + '</span><span class="mono">' + escapeHtml(fmtNum(val)) + ' (' + pct + '%)</span></div>' +
          '<div class="model-dist-track"><div class="model-dist-fill' + fillCls + '" style="width:' + pct + '%;"></div></div>' +
        '</div>'
      );
    }).join("");

    return {
      totalUsed: totalUsed,
      html: '<div class="model-dist-list">' + itemsHtml + '</div>'
    };
  }

  function renderGroupedModelCheckboxes(models, selectedIds, opts) {
    var options = opts || {};
    var cbClass = options.cbClass || "guard-model-cb";
    var cbActionAttr = options.cbAction ? (' data-action="' + escapeHtml(options.cbAction) + '"') : "";
    var disabledAttr = options.disabled ? " disabled" : "";
    var gridCls = options.wide ? "model-checkbox-grid is-wide" : "model-checkbox-grid is-modal";

    var selectedMap = {};
    (selectedIds || []).forEach(function (id) {
      if (id) selectedMap[id] = true;
    });

    var deepseekList = [];
    var glmList = [];
    var otherList = [];
    (models || []).forEach(function (m) {
      if (!m || !m.id) return;
      if (m.id.indexOf("glm-") === 0) glmList.push(m);
      else if (m.id.indexOf("deepseek-") === 0) deepseekList.push(m);
      else otherList.push(m);
    });

    var groups = [];
    if (deepseekList.length) groups.push({ title: "DeepSeek 系列", items: deepseekList });
    if (glmList.length) groups.push({ title: "GLM 系列", items: glmList });
    if (otherList.length) groups.push({ title: "其他模型", items: otherList });

    return (
      '<div class="model-groups-stack">' +
        groups.map(function (grp) {
          var chipsHtml = grp.items.map(function (m) {
            var checked = selectedMap[m.id] ? " checked" : "";
            var titleText = (m.label || m.short || m.id) + " · " + m.id;
            return (
              '<label class="checkbox-label model-checkbox-chip" title="' + escapeHtml(titleText) + '">' +
                '<input type="checkbox" class="' + escapeHtml(cbClass) + '"' + cbActionAttr + ' value="' + escapeHtml(m.id) + '"' + checked + disabledAttr + '>' +
                '<span class="model-checkbox-text">' +
                  '<span class="model-checkbox-name">' + escapeHtml(m.short || m.id) + '</span>' +
                  '<span class="model-checkbox-id mono">' + escapeHtml(m.id) + '</span>' +
                '</span>' +
              '</label>'
            );
          }).join("");
          return (
            '<div class="model-group-block">' +
              '<div class="model-group-title">' + escapeHtml(grp.title) + '</div>' +
              '<div class="' + gridCls + '">' + chipsHtml + '</div>' +
            '</div>'
          );
        }).join("") +
      '</div>'
    );
  }

  function renderClassAnalyticsTab(cls) {
    var roster = getRoster(cls.id);
    var cstAnalytics = getClassStats(cls);
    var isArchived = cls.lifecycle === "archived";
    var detail = !IS_PROTO_DEBUG ? realState.classDetailsById[cls.id] : null;
    var trendData = detail
      ? detail.classDailyTrend14d
      : (IS_PROTO_DEBUG ? (db.classDailyTrend14d[cls.id] || buildZeroClassTrend14d()) : buildZeroClassTrend14d());

    var modelTotals = {};
    if (detail && detail.modelUsage && Object.keys(detail.modelUsage).length > 0) {
      modelTotals = detail.modelUsage;
    } else {
      roster.forEach(function (stu) {
        if (stu.modelUsage) {
          Object.keys(stu.modelUsage).forEach(function (m) {
            modelTotals[m] = (Number(modelTotals[m]) || 0) + (Number(stu.modelUsage[m]) || 0);
          });
        }
      });
    }
    var modelDist = renderModelDistributionItems(modelTotals, cls.allowedModels);

    var topConsumers = (detail && detail.topConsumers && detail.topConsumers.length)
      ? detail.topConsumers
      : roster
          .filter(function (s) { return (Number(s.usedTokens) || 0) > 0; })
          .sort(function (a, b) { return b.usedTokens - a.usedTokens; })
          .slice(0, 6);

    var zeroUsedList = isArchived
      ? []
      : ((detail && detail.zeroUsageStudents)
          ? detail.zeroUsageStudents
          : roster.filter(function (s) { return s.status === "active" && (Number(s.usedTokens) || 0) === 0; }));

    var rankHtml = topConsumers.length === 0
      ? '<div class="table-empty">本班暂无消耗记录</div>'
      : topConsumers.map(function (stu, idx) {
          return (
            '<div class="rank-item">' +
              '<div class="flex-row">' +
                '<span class="rank-index ' + (idx < 3 ? "is-top" : "") + '">' + (idx + 1) + '</span>' +
                '<div>' +
                  '<div class="fw-600">' + renderMemberNameHtml(stu) + ' <span class="mono text-xs text-muted">' + escapeHtml(stu.email || "") + '</span></div>' +
                  '<div class="text-xs text-muted">占当前总额 ' + escapeHtml(fmtPct(stu.usedTokens, stu.totalQuota)) + '</div>' +
                '</div>' +
              '</div>' +
              '<div class="flex-row">' +
                '<span class="mono fw-600">' + escapeHtml(fmtNum(stu.usedTokens)) + '</span>' +
                '<button type="button" class="btn btn-secondary btn-xs" data-action="open-student-detail" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">详情</button>' +
              '</div>' +
            '</div>'
          );
        }).join("");

    var zeroHtml = isArchived
      ? '<div class="table-empty">已结课班级已归档停用全部 Key。</div>'
      : (zeroUsedList.length === 0
          ? '<div class="table-empty">' + (cstAnalytics.claimedCount === 0 ? "当前暂无已认领激活的学生。" : "本班所有已认领学生均已启用调用。") + '</div>'
          : zeroUsedList.map(function (stu) {
              return (
                '<div class="rank-item">' +
                  '<div>' +
                    '<div class="fw-600">' + renderMemberNameHtml(stu) + ' <span class="mono text-xs text-muted">' + escapeHtml(stu.email || "") + '</span></div>' +
                    '<div class="text-xs text-muted">认领于 ' + escapeHtml(stu.claimedAt || "-") + '</div>' +
                  '</div>' +
                  '<div class="flex-row">' +
                    '<span class="status-pill is-zero">已领 Key · 0 消耗</span>' +
                    '<button type="button" class="btn btn-ghost btn-xs" data-action="open-student-detail" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">查看</button>' +
                  '</div>' +
                '</div>'
              );
            }).join(""));

    var isArchivedFlag = isArchived;
    var supportedModels = getSupportedModels();
    var selectedAllowedIds = cls.allowedModels || [];
    var modelGroupsHtml = renderGroupedModelCheckboxes(supportedModels, selectedAllowedIds, {
      cbClass: "guard-model-cb",
      cbAction: "guard-model-toggle",
      disabled: isArchivedFlag,
      wide: true
    });

    return (
      '<div class="flex-between" style="margin-bottom:14px;">' +
        '<div class="text-sm text-muted">监控「' + escapeHtml(cls.className) + '」输入/输出消耗趋势与本班模型及预警配置</div>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-action="export-usage-csv" data-class-id="' + escapeHtml(cls.id) + '">导出本班用量账单 CSV</button>' +
      '</div>' +
      '<div class="analytics-grid">' +
        '<div class="chart-card">' +
          '<div class="card-header">' +
            '<div>' +
              '<div class="card-title">近 14 天 Token 消耗趋势</div>' +
              '<div class="card-sub">悬停柱状图查看每日输入 / 输出 Token 明细</div>' +
            '</div>' +
            '<div class="chart-legend">' +
              '<span class="legend-item"><span class="legend-dot is-prompt"></span>输入 Prompt</span>' +
              '<span class="legend-item"><span class="legend-dot is-completion"></span>输出 Completion</span>' +
            '</div>' +
          '</div>' +
          '<div class="chart-body">' +
            renderTrendSvgChart(trendData, "class-trend-chart") +
          '</div>' +
        '</div>' +
        '<div class="card">' +
          '<div class="card-header">' +
            '<div>' +
              '<div class="card-title">模型消耗分布</div>' +
              '<div class="card-sub">累计已统计调用 <span class="mono fw-600">' + escapeHtml(fmtNum(modelDist.totalUsed)) + '</span> Token</div>' +
            '</div>' +
          '</div>' +
          '<div class="card-padded">' +
            modelDist.html +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="guardrail-card" style="margin-top:16px;">' +
        '<div class="card-header">' +
          '<div>' +
            '<div class="card-title">本班模型与预警配置</div>' +
            '<div class="card-sub">' + (isArchivedFlag ? "已结课归档 · 配置只读" : "保存后即时同步该课学生端") + '</div>' +
          '</div>' +
          '<span class="guardrail-count-badge mono" id="guard-model-count" data-total="' + supportedModels.length + '">已选 ' + selectedAllowedIds.length + ' / ' + supportedModels.length + '</span>' +
        '</div>' +
        '<form class="guardrail-form" data-action="save-guardrails" data-class-id="' + escapeHtml(cls.id) + '">' +
          '<div class="guardrail-body">' +
            modelGroupsHtml +
          '</div>' +
          '<div class="guardrail-footer">' +
            '<div class="guardrail-warn-inline">' +
              '<span class="guardrail-warn-label">低余量预警阈值</span>' +
              '<input type="number" class="form-input mono guardrail-warn-input" id="guard-warn-pct" min="5" max="50" step="1" value="' + escapeHtml(cls.lowBalanceWarnPct || 15) + '" required' + (isArchivedFlag ? " disabled" : "") + '>' +
              '<span class="guardrail-unit">% 以下标黄告急</span>' +
            '</div>' +
            (!isArchivedFlag
              ? '<button type="submit" class="btn btn-primary">保存本班配置</button>'
              : '<span class="text-xs text-muted">已结课班级配置仅作历史只读展示</span>') +
          '</div>' +
        '</form>' +
      '</div>' +
      '<div class="analytics-subgrid">' +
        '<div class="card">' +
          '<div class="card-header">' +
            '<div><div class="card-title">本班学生消耗排行 Top 6</div></div>' +
          '</div>' +
          '<div class="rank-list">' + rankHtml + '</div>' +
        '</div>' +
        '<div class="card">' +
          '<div class="card-header">' +
            '<div>' +
              '<div class="card-title">0 消耗未启用学生提醒 (' + zeroUsedList.length + ')</div>' +
              '<div class="card-sub">已认领但尚未配置 IDE / CLI 发起调用的学生</div>' +
            '</div>' +
          '</div>' +
          '<div class="rank-list">' + zeroHtml + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  /* 板块 2：算力总池 */
  var POOL_LEDGER_TYPE_LABELS = {
    trial_grant: "初始赠送",
    wallet_approved: "扩容入账",
    quota_refund: "撤回/调减退回",
    class_settle_reclaim: "结课余量回收",
    batch_alloc: "班级拨款",
    single_adjust: "单人增拨",
    lab_reward: "批量追加"
  };

  function getTeacherQuotaApplications(teacherId) {
    var tid = teacherId || state.currentTeacherId;
    var rawApps = IS_PROTO_DEBUG
      ? db.quotaApplications.filter(function (a) { return a.teacherId === tid; })
      : (realState.quotaApplications || []);

    return rawApps
      .map(function (a, idx) { return { item: a, idx: idx }; })
      .sort(function (a, b) {
        var cmp = String(b.item.createdAt || "").localeCompare(String(a.item.createdAt || ""));
        return cmp !== 0 ? cmp : (a.idx - b.idx);
      })
      .map(function (x) { return x.item; });
  }

  function renderQuotaApplicationsTableHtml(apps, allowSelfApprove, compact) {
    if (!apps || apps.length === 0) {
      return '<div class="table-empty">暂无扩容申请记录</div>';
    }
    var appRows = apps.map(function (app) {
      var isPending = app.status === "pending";
      var isRejected = app.status === "rejected";
      var statusHtml = isPending
        ? '<span class="status-pill is-warn">审批中</span>'
        : (isRejected
          ? '<span class="status-pill is-paused">已驳回</span>'
          : '<span class="status-pill is-approved">已审批入账</span>');
      var actionCellHtml = "";
      if (isPending) {
        actionCellHtml = allowSelfApprove
          ? '<button type="button" class="btn btn-success btn-xs" data-action="approve-application" data-app-id="' + escapeHtml(app.id) + '">模拟平台审批通过入账</button>'
          : '<span class="text-xs text-muted">待平台管理员审批</span>';
      } else if (isRejected) {
        actionCellHtml = '<span class="text-xs text-rose">' + escapeHtml(app.reviewNote || app.reviewedAt || "已驳回") + '</span>';
      } else {
        actionCellHtml = '<span class="text-xs text-faint">' + escapeHtml(app.approvedAt || app.reviewedAt || "已入总池") + '</span>';
      }

      if (compact) {
        return (
          '<tr>' +
            '<td class="col-nowrap mono text-xs">' +
              '<div>' + escapeHtml(app.id) + '</div>' +
              '<div class="text-faint">' + escapeHtml(app.createdAt) + '</div>' +
            '</td>' +
            '<td class="col-nowrap mono fw-700 text-primary">+' + escapeHtml(fmtNum(app.requestedTokens)) + '</td>' +
            '<td style="max-width:220px;"><span class="text-xs text-ink-2">' + escapeHtml(app.reason) + '</span></td>' +
            '<td class="col-status">' + statusHtml + '</td>' +
            '<td class="col-actions">' + actionCellHtml + '</td>' +
          '</tr>'
        );
      }

      return (
        '<tr>' +
          '<td class="col-nowrap mono">' + escapeHtml(app.id) + '</td>' +
          '<td class="col-nowrap mono text-xs">' + escapeHtml(app.createdAt) + '</td>' +
          '<td class="col-nowrap mono fw-700 text-primary">+' + escapeHtml(fmtNum(app.requestedTokens)) + '</td>' +
          '<td style="max-width:300px;"><span class="text-xs text-ink-2">' + escapeHtml(app.reason) + '</span></td>' +
          '<td class="col-status">' + statusHtml + '</td>' +
          '<td class="col-actions">' + actionCellHtml + '</td>' +
        '</tr>'
      );
    }).join("");

    var theadHtml = compact
      ? '<tr><th>单号 / 时间</th><th>追加额度 (Token)</th><th>用途说明</th><th>状态</th><th class="col-actions">操作</th></tr>'
      : '<tr><th>申请单号</th><th>申请时间</th><th>申请追加额度 (Token)</th><th>申请用途说明</th><th>审批状态</th><th class="col-actions">操作</th></tr>';

    return (
      '<div class="table-card ' + (compact ? "is-compact-modal" : "") + '">' +
        '<div class="table-scroll ' + (compact ? "modal-history-scroll" : "") + '">' +
          '<table class="data-table ' + (compact ? "is-compact" : "") + '">' +
            '<thead>' + theadHtml + '</thead>' +
            '<tbody>' + appRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>'
    );
  }

  function getCleanPoolLedgerLogs(rawLogs) {
    return (rawLogs || [])
      .filter(function (l) {
        if (!l) return false;
        if (l.type === "guardrail_pause" || l.type === "admin_grant" || l.type === "admin_deduct") return false;
        if ((Number(l.deltaTokens) || 0) === 0) return false;
        return true;
      })
      .map(function (l, idx) { return { item: l, idx: idx }; })
      .sort(function (a, b) {
        var cmp = String(b.item.time || "").localeCompare(String(a.item.time || ""));
        return cmp !== 0 ? cmp : (a.idx - b.idx);
      })
      .map(function (x) { return x.item; });
  }

  function renderTeacherPoolPage(stats) {
    var apps = getTeacherQuotaApplications(stats.teacher.id);
    var pendingApps = apps.filter(function (a) { return a.status === "pending"; });
    var pendingTokensSum = pendingApps.reduce(function (sum, a) {
      return sum + (Number(a.requestedTokens) || 0);
    }, 0);

    var rawLogs = IS_PROTO_DEBUG
      ? db.ledgerLogs.filter(function (l) { return l.teacherId === stats.teacher.id; })
      : (realState.ledgerLogs || []);

    var logs = getCleanPoolLedgerLogs(rawLogs);
    var flowDir = state.poolFlowDir || "all";

    var inTotalCount = 0;
    var outTotalCount = 0;
    logs.forEach(function (l) {
      if ((Number(l.deltaTokens) || 0) > 0) inTotalCount += 1;
      else outTotalCount += 1;
    });

    var filteredLogs = logs.filter(function (l) {
      var d = Number(l.deltaTokens) || 0;
      if (flowDir === "in" && d <= 0) return false;
      if (flowDir === "out" && d >= 0) return false;
      return true;
    });

    var filteredInSum = 0;
    var filteredOutSum = 0;
    filteredLogs.forEach(function (l) {
      var d = Number(l.deltaTokens) || 0;
      if (d > 0) filteredInSum += d;
      else if (d < 0) filteredOutSum += Math.abs(d);
    });

    var inlineSummaryHtml = "";
    if (flowDir === "in") {
      inlineSummaryHtml =
        '<span class="pool-inline-summary-item is-in">收入合计 <strong class="mono">' +
          (filteredInSum > 0 ? ("+" + escapeHtml(fmtNum(filteredInSum))) : "0") + ' Token</strong></span>';
    } else if (flowDir === "out") {
      inlineSummaryHtml =
        '<span class="pool-inline-summary-item is-out">支出合计 <strong class="mono">' +
          (filteredOutSum > 0 ? ("−" + escapeHtml(fmtNum(filteredOutSum))) : "0") + ' Token</strong></span>';
    } else {
      inlineSummaryHtml =
        '<span class="pool-inline-summary-item is-in">收入 <strong class="mono">' +
          (filteredInSum > 0 ? ("+" + escapeHtml(fmtNum(filteredInSum))) : "0") + '</strong></span>' +
        '<span class="pool-inline-summary-sep" aria-hidden="true">|</span>' +
        '<span class="pool-inline-summary-item is-out">支出 <strong class="mono">' +
          (filteredOutSum > 0 ? ("−" + escapeHtml(fmtNum(filteredOutSum))) : "0") + '</strong></span>';
    }

    var dirTabsHtml =
      '<div class="pool-flow-dir-tabs" role="tablist" aria-label="收支方向筛选">' +
        '<button type="button" class="pool-flow-dir-btn ' + (flowDir === "all" ? "active" : "") + '" data-action="filter-pool-dir" data-dir="all">' +
          '全部 <span class="pool-flow-dir-count mono">(' + logs.length + ')</span>' +
        '</button>' +
        '<button type="button" class="pool-flow-dir-btn is-in ' + (flowDir === "in" ? "active" : "") + '" data-action="filter-pool-dir" data-dir="in">' +
          '收入 <span class="pool-dir-sign">+</span> <span class="pool-flow-dir-count mono">(' + inTotalCount + ')</span>' +
        '</button>' +
        '<button type="button" class="pool-flow-dir-btn is-out ' + (flowDir === "out" ? "active" : "") + '" data-action="filter-pool-dir" data-dir="out">' +
          '支出 <span class="pool-dir-sign">−</span> <span class="pool-flow-dir-count mono">(' + outTotalCount + ')</span>' +
        '</button>' +
      '</div>';

    var pendingBannerHtml = pendingApps.length > 0
      ? '<div class="pool-pending-banner">' +
          '<div class="pool-pending-banner-text">' +
            '<span class="pool-pending-dot" aria-hidden="true"></span>' +
            '<span>您有 <strong class="mono">' + pendingApps.length + '</strong> 笔总池扩容申请（合计 <strong class="mono">+' + escapeHtml(fmtNum(pendingTokensSum)) + ' Token</strong>）正在等待平台审批</span>' +
          '</div>' +
          '<button type="button" class="pool-pending-banner-link" data-action="open-quota-applications">查看申请记录 →</button>' +
        '</div>'
      : "";

    var logRows = filteredLogs.length === 0
      ? '<tr><td colspan="8"><div class="table-empty">当前筛选下暂无流水记录</div></td></tr>'
      : filteredLogs.map(function (l) {
          var lDelta = Number(l.deltaTokens) || 0;
          var isIncome = lDelta > 0;
          var dirBadgeHtml = isIncome
            ? '<span class="flow-dir-pill is-in">↑ 收入</span>'
            : '<span class="flow-dir-pill is-out">↓ 支出</span>';

          var badgeCls = isIncome
            ? ((l.type === "quota_refund" || l.type === "class_settle_reclaim") ? "is-income-refund" : "is-income-grant")
            : "is-expense";

          var deltaStr = isIncome
            ? '<span class="mono fw-700 delta-plus">+' + escapeHtml(fmtNum(lDelta)) + '</span>'
            : '<span class="mono fw-700 delta-minus">' + escapeHtml(fmtNum(lDelta)) + '</span>';

          return (
            '<tr>' +
              '<td class="col-nowrap mono text-xs">' + escapeHtml(l.time) + '</td>' +
              '<td class="col-status">' + dirBadgeHtml + '</td>' +
              '<td class="col-status"><span class="status-pill ' + badgeCls + '">' + escapeHtml(POOL_LEDGER_TYPE_LABELS[l.type] || l.type) + '</span></td>' +
              '<td class="col-nowrap">' + escapeHtml(l.className || "算力总池") + '</td>' +
              '<td class="col-nowrap fw-500">' + escapeHtml(l.targetSummary) + '</td>' +
              '<td class="col-nowrap">' + deltaStr + '</td>' +
              '<td class="col-nowrap text-xs">' + escapeHtml(l.operator) + '</td>' +
              '<td style="max-width:300px;"><span class="text-xs text-muted">' + escapeHtml(l.note) + '</span></td>' +
            '</tr>'
          );
        }).join("");

    var ledgerContentHtml =
      '<div class="pool-ledger-single-toolbar">' +
        dirTabsHtml +
        '<div class="pool-ledger-toolbar-right">' +
          '<div class="pool-inline-summary">' + inlineSummaryHtml + '</div>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="export-ledger-csv">导出 CSV</button>' +
        '</div>' +
      '</div>' +
      '<div class="table-card">' +
        '<div class="table-scroll">' +
          '<table class="data-table pool-ledger-table">' +
            '<thead>' +
              '<tr>' +
                '<th>时间</th>' +
                '<th>收支方向</th>' +
                '<th>流水类型</th>' +
                '<th>所属班级 / 总池</th>' +
                '<th>涉及对象</th>' +
                '<th>总池变动 (Token)</th>' +
                '<th>操作人</th>' +
                '<th>备注说明</th>' +
              '</tr>' +
            '</thead>' +
            '<tbody>' + logRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>';

    var historyBtnHtml =
      '<button type="button" class="btn btn-secondary" data-action="open-quota-applications">' +
        (pendingApps.length > 0 ? '<span class="btn-pending-dot" aria-hidden="true"></span>' : '') +
        '扩容申请记录 <span class="mono">(' + apps.length + ')</span>' +
      '</button>';

    return (
      '<div class="page-header">' +
        '<div class="page-header-left">' +
          '<h1 class="page-title">算力总池</h1>' +
          '<p class="page-subtitle">经费总账本 · 统一管理总池入账、在开班级占用、已结课实际消耗与结课余量回收</p>' +
        '</div>' +
        '<div class="page-actions">' +
          '<button type="button" class="btn btn-secondary" data-action="refresh-teacher-pool">↻ 刷新实时数据</button>' +
          historyBtnHtml +
          '<button type="button" class="btn btn-primary" data-action="open-apply-quota">＋ 申请总池扩容</button>' +
        '</div>' +
      '</div>' +
      '<div class="pool-asset-equation">' +
        '<div class="pool-eq-card is-balance">' +
          '<span class="pool-eq-label">当前总池可用余额</span>' +
          '<span class="pool-eq-val mono">' + escapeHtml(fmtNum(stats.poolAvailable)) + '</span>' +
          '<span class="pool-eq-sub">可随时拨入任意开课班级</span>' +
        '</div>' +
        '<div class="pool-eq-op">=</div>' +
        '<div class="pool-eq-card">' +
          '<span class="pool-eq-label">累计获批入账</span>' +
          '<span class="pool-eq-val mono">' + escapeHtml(fmtNum(stats.grantedTotal)) + '</span>' +
          '<span class="pool-eq-sub">含初始池与审批扩容</span>' +
        '</div>' +
        '<div class="pool-eq-op">−</div>' +
        '<div class="pool-eq-card">' +
          '<span class="pool-eq-label">在开班级占用净额</span>' +
          '<span class="pool-eq-val mono">' + escapeHtml(fmtNum(stats.activeAllocated)) + '</span>' +
          '<span class="pool-eq-sub">当前 ' + stats.activeClasses.length + ' 个开课中班级总配额</span>' +
        '</div>' +
        '<div class="pool-eq-op">−</div>' +
        '<div class="pool-eq-card">' +
          '<span class="pool-eq-label">已结课实际总消耗</span>' +
          '<span class="pool-eq-val mono">' + escapeHtml(fmtNum(stats.archivedConsumed)) + '</span>' +
          '<span class="pool-eq-sub">' + stats.archivedClasses.length + ' 个已结课班未用余量已收回</span>' +
        '</div>' +
      '</div>' +
      pendingBannerHtml +
      ledgerContentHtml
    );
  }

  /* ========================================================================
     学生端：实名绑定登录 + 课程算力工作台
     ======================================================================== */
  function renderStudentAuthPage() {
    var cfg = getPlatformConfig();
    var sAuth = state.studentState;
    var isReset = !IS_PROTO_DEBUG && sAuth.authTab === "reset";
    var isReg = sAuth.authTab === "register";
    var needOtp = shouldRequireEmailOtp();
    var errBanner = sAuth.authForm.error
      ? '<div class="form-error" style="margin-bottom:10px;">' + escapeHtml(sAuth.authForm.error) + '</div>'
      : "";
    var formHtml = "";

    if (isReset) {
      formHtml =
        '<div class="auth-reset-header">' +
          '<button type="button" class="auth-back-link" data-action="back-student-login">← 返回登录</button>' +
          '<span class="auth-reset-title">重置学生账号密码</span>' +
        '</div>' +
        '<form data-action="submit-student-reset">' +
          '<div class="form-field">' +
            '<label class="form-label">注册邮箱<span class="required-mark">*</span></label>' +
            '<input type="email" class="form-input" id="stu-reset-identity" value="' + escapeHtml(sAuth.authForm.resetIdentity || "") + '" placeholder="请输入注册时绑定的邮箱" required>' +
          '</div>' +
          renderOtpFieldHtml("stu-reset-code", sAuth.authForm.resetCode || "", "student_reset") +
          '<div class="form-field">' +
            '<label class="form-label">设置新密码<span class="required-mark">*</span></label>' +
            '<input type="password" class="form-input" id="stu-reset-password" value="' + escapeHtml(sAuth.authForm.resetPassword || "") + '" placeholder="至少 6 位字符" required>' +
          '</div>' +
          errBanner +
          '<button type="submit" class="btn btn-primary btn-lg btn-block" id="stu-reset-submit-btn" style="margin-top:6px;">确认重置密码</button>' +
        '</form>';
    } else if (!isReg) {
      var quickDemoHtml = IS_PROTO_DEBUG
        ? '<div class="auth-demo-quick">' +
            '<span class="auth-demo-label">演示学生账号直达：</span>' +
            '<div class="auth-demo-actions">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="quick-login-student" data-student-user-id="suser_202401001">周子昂 (ziang.zhou@hust.edu.cn · 在修+已结课)</button>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="quick-login-student" data-student-user-id="suser_202401009">陈俊杰 (junjie.chen@hust.edu.cn · 有待认领课程)</button>' +
            '</div>' +
          '</div>'
        : "";
      var stuForgotRowHtml = !IS_PROTO_DEBUG
        ? '<div class="auth-forgot-row"><button type="button" class="auth-forgot-link" data-action="open-student-reset">忘记密码？</button></div>'
        : "";

      formHtml =
        '<div class="auth-student-callout">' +
          '<span>🛡️</span>' +
          '<div>使用本人注册邮箱登录；输入任课教师提供的 6 位班级认领码即可激活领取对应课程的专属 API Key。</div>' +
        '</div>' +
        '<form data-action="submit-student-login">' +
          '<div class="form-field">' +
            '<label class="form-label">注册邮箱<span class="required-mark">*</span></label>' +
            '<input type="email" class="form-input" id="stu-login-identity" value="' + escapeHtml(sAuth.authForm.identity) + '" placeholder="请输入注册时绑定的邮箱" required>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">登录密码<span class="required-mark">*</span></label>' +
            '<input type="password" class="form-input" id="stu-login-password" value="' + escapeHtml(sAuth.authForm.password) + '" placeholder="请输入登录密码" required>' +
          '</div>' +
          stuForgotRowHtml +
          errBanner +
          '<button type="submit" class="btn btn-primary btn-lg btn-block" id="stu-login-submit-btn" style="margin-top:6px;">登录进入学生算力工作台</button>' +
        '</form>' +
        quickDemoHtml;
    } else {
      var stuOtpHtml = needOtp
        ? renderOtpFieldHtml("stu-reg-email-code", sAuth.authForm.regEmailCode || "", "student_register")
        : "";

      formHtml =
        '<div class="auth-student-callout">' +
          '<span>🎓</span>' +
          '<div>注册须满足：任课教师已将您的邮箱导入开课班级名单；验证邮箱并设置密码后，凭老师提供的 6 位班级认领码即可领取课程专属 API Key。</div>' +
        '</div>' +
        '<form data-action="submit-student-register">' +
          '<div class="form-row-2">' +
            '<div class="form-field">' +
              '<label class="form-label">真实姓名<span class="required-mark">*</span></label>' +
              '<input type="text" class="form-input" id="stu-reg-name" value="' + escapeHtml(sAuth.authForm.regName) + '" placeholder="例如：张三" required>' +
            '</div>' +
            '<div class="form-field">' +
              '<label class="form-label">学校与院系<span class="required-mark">*</span></label>' +
              '<input type="text" class="form-input" id="stu-reg-school" value="' + escapeHtml(sAuth.authForm.regSchool) + '" placeholder="例如：华中科技大学 · 计算机学院" required>' +
            '</div>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">注册邮箱<span class="required-mark">*</span></label>' +
            '<input type="email" class="form-input" id="stu-reg-email" value="' + escapeHtml(sAuth.authForm.regEmail) + '" placeholder="例如：zhangsan@163.com 或校园邮箱（用于登录与收验证码）" required>' +
          '</div>' +
          stuOtpHtml +
          '<div class="form-field">' +
            '<label class="form-label">设置登录密码<span class="required-mark">*</span></label>' +
            '<input type="password" class="form-input" id="stu-reg-password" value="' + escapeHtml(sAuth.authForm.regPassword) + '" placeholder="至少 6 位字符" required>' +
          '</div>' +
          errBanner +
          '<button type="submit" class="btn btn-primary btn-lg btn-block" id="stu-reg-submit-btn" style="margin-top:6px;">完成注册并进入工作台</button>' +
        '</form>';
    }

    var stuTabsHtml = isReset
      ? ""
      : '<div class="auth-tabs">' +
          '<button type="button" class="auth-tab ' + (!isReg ? "active" : "") + '" data-action="switch-student-auth-tab" data-tab="login">学生登录</button>' +
          '<button type="button" class="auth-tab ' + (isReg ? "active" : "") + '" data-action="switch-student-auth-tab" data-tab="register">新学生注册</button>' +
        '</div>';

    return (
      '<div class="auth-shell">' +
        '<div class="auth-center">' +
          '<div class="auth-card">' +
            '<div class="auth-brand-row">' +
              '<div class="auth-brand-icon">算</div>' +
              '<div>' +
                '<div class="auth-title">' + escapeHtml(cfg.productName) + ' · 学生端</div>' +
                '<div class="auth-subtitle">注册邮箱统一登录 · 按课程独立配额与专属 API Key</div>' +
              '</div>' +
            '</div>' +
            renderAuthRoleSwitch() +
            stuTabsHtml +
            formHtml +
          '</div>' +
        '</div>' +
        '<footer class="subtle-watermark-footer">' + escapeHtml(cfg.brandWatermark) + '</footer>' +
      '</div>'
    );
  }

  function getStudentCourseLedgerItems(cls, stu, teacher) {
    var teacherLabel = teacher ? teacher.name : "任课教师";
    if (!IS_PROTO_DEBUG && Array.isArray(stu.quotaLogs)) {
      var typeBadgeMap = {
        batch_alloc: "is-info",
        initial_alloc: "is-info",
        initial_base: "is-info",
        single_adjust: "is-approved",
        adjust: "is-approved",
        lab_reward: "is-active",
        quota_refund: "is-warn",
        reclaim: "is-warn",
        class_settle_reclaim: "is-archived",
        settle_reclaim: "is-archived",
        guardrail_pause: "is-paused"
      };
      var typeLabelMap = {
        batch_alloc: "班级初始配额",
        initial_alloc: "班级初始配额",
        initial_base: "班级初始配额",
        single_adjust: "教师额度调整",
        adjust: "教师额度调整",
        lab_reward: "批量追加配额",
        quota_refund: "配额调减/撤回",
        reclaim: "撤回配额",
        class_settle_reclaim: "结课余量回收",
        settle_reclaim: "结课余量回收",
        guardrail_pause: "护栏风控"
      };
      return stu.quotaLogs.map(function (log, idx) {
        var delta = Number(log.deltaTokens) || 0;
        var entryType = log.type || log.entryType || "";
        var bCls = log.badgeCls || typeBadgeMap[entryType] || (delta >= 0 ? "is-approved" : "is-warn");
        if (!log.badgeCls && (entryType === "single_adjust" || entryType === "adjust") && delta < 0) bCls = "is-warn";
        return {
          item: {
            time: log.time || log.createdAt || "-",
            entryType: entryType,
            typeLabel: log.typeLabel || typeLabelMap[entryType] || "额度变动",
            badgeCls: bCls,
            deltaTokens: delta,
            reason: log.reason || log.note || "",
            operator: log.operator || teacherLabel
          },
          idx: idx
        };
      }).sort(function (a, b) {
        var cmp = String(b.item.time || "").localeCompare(String(a.item.time || ""));
        return cmp !== 0 ? cmp : (a.idx - b.idx);
      }).map(function (x) { return x.item; });
    }

    var adjustments = stu.quotaAdjustments || [];
    var adjSum = 0;
    adjustments.forEach(function (a) {
      adjSum += Number(a.deltaTokens) || 0;
    });
    var initialBase = (Number(stu.baseQuota) || 0) - adjSum;
    var items = [];

    if (initialBase > 0 || stu.status !== "pending_claim") {
      items.push({
        time: stu.claimedAt || cls.createdAt || "-",
        entryType: "initial_base",
        typeLabel: "班级初始配额",
        badgeCls: "is-info",
        deltaTokens: initialBase,
        reason: "实名认领「" + cls.className + "」激活初始配额",
        operator: teacherLabel
      });
    }

    adjustments.forEach(function (adj) {
      items.push({
        time: adj.time,
        entryType: "adjust",
        typeLabel: adj.typeLabel || "教师额度调整",
        badgeCls: adj.deltaTokens >= 0 ? "is-approved" : "is-warn",
        deltaTokens: adj.deltaTokens,
        reason: adj.reason,
        operator: adj.operator || teacherLabel
      });
    });

    (stu.rewardRecords || []).forEach(function (rw) {
      items.push({
        time: rw.time,
        entryType: "lab_reward",
        typeLabel: "批量追加配额",
        badgeCls: "is-active",
        deltaTokens: Number(rw.amount) || 0,
        reason: rw.reason,
        operator: rw.operator || teacherLabel
      });
    });

    if (cls.lifecycle === "archived" && (Number(stu.reclaimedQuota) || 0) > 0) {
      items.push({
        time: cls.archivedAt || "-",
        entryType: "settle_reclaim",
        typeLabel: "结课余量回收",
        badgeCls: "is-archived",
        deltaTokens: -(Number(stu.reclaimedQuota) || 0),
        reason: "课程结课归档，未消耗余量退回教师算力总池",
        operator: teacherLabel
      });
    }

    return items
      .map(function (it, idx) { return { item: it, idx: idx }; })
      .sort(function (a, b) {
        var cmp = String(b.item.time || "").localeCompare(String(a.item.time || ""));
        return cmp !== 0 ? cmp : (a.idx - b.idx);
      })
      .map(function (x) { return x.item; });
  }

  function renderStudentConsole() {
    var cfg = getPlatformConfig();
    if (state.studentState.authView) {
      return renderStudentAuthPage();
    }
    var user = getCurrentStudentUser();
    if (!user) {
      return renderStudentAuthPage();
    }
    var records = getStudentCourseRecords(user);
    var activeClaimed = records.activeClaimed;
    var archivedClaimed = records.archivedClaimed;
    var allClaimed = records.allClaimed;
    var pending = records.pending;

    var selectedRec = null;
    if (allClaimed.length > 0) {
      selectedRec = allClaimed.filter(function (r) {
        return r.cls.id === state.studentState.selectedCourseId;
      })[0] || allClaimed[0];
      state.studentState.selectedCourseId = selectedRec.cls.id;
    } else {
      state.studentState.selectedCourseId = null;
    }

    var isClaimView = allClaimed.length === 0 || state.studentState.viewMode === "claim";

    var pendingBoxHtml = "";
    if (pending.length > 0) {
      var firstPend = pending[0];
      pendingBoxHtml =
        '<button type="button" class="sidebar-pending-box ' + (isClaimView ? "active" : "") + '" data-action="go-student-claim-view">' +
          '<div class="sidebar-pending-title">' +
            '<span>待认领新课 (' + pending.length + ')</span>' +
            '<span>去认领 →</span>' +
          '</div>' +
          '<div class="sidebar-pending-sub">' + escapeHtml(firstPend.cls.courseName + " · " + firstPend.cls.className) + (pending.length > 1 ? " 等" : "") + '</div>' +
        '</button>';
    }

    var activeNavItems = activeClaimed.length === 0
      ? '<div class="text-xs text-faint" style="padding:6px 8px;">暂无进行中课程</div>'
      : activeClaimed.map(function (rec) {
          var cls = rec.cls;
          var stu = rec.stu;
          var isAct = !isClaimView && selectedRec && selectedRec.cls.id === cls.id;
          var rem = Math.max(0, stu.totalQuota - stu.usedTokens);
          var remPct = stu.totalQuota > 0 ? (rem / stu.totalQuota) * 100 : 0;
          var warnPct = cls.lowBalanceWarnPct || 15;

          var dotCls = "is-ok";
          var pctCls = "is-ok";
          var pctText = "余 " + (remPct >= 10 ? remPct.toFixed(0) : remPct.toFixed(1)) + "%";
          var statusText = "可用";

          if (stu.status === "paused") {
            dotCls = "is-paused";
            pctCls = "is-paused";
            pctText = "已暂停";
            statusText = "暂停";
          } else if (stu.totalQuota === 0) {
            dotCls = "is-warn";
            pctCls = "is-warn";
            pctText = "0 额度";
            statusText = "待拨";
          } else if (remPct < warnPct) {
            dotCls = "is-warn";
            pctCls = "is-warn";
            statusText = "告急";
          }

          return (
            '<button type="button" class="student-course-nav-item ' + (isAct ? "active" : "") + '" data-action="select-student-course" data-class-id="' + escapeHtml(cls.id) + '" title="' + escapeHtml(cls.courseName + " · " + cls.className) + '">' +
              '<div class="course-nav-top">' +
                '<span class="course-nav-title">' + escapeHtml(cls.courseName) + '</span>' +
                '<span class="course-nav-pct mono ' + pctCls + '">' + escapeHtml(pctText) + '</span>' +
              '</div>' +
              '<div class="course-nav-bottom">' +
                '<span class="course-nav-class">' + escapeHtml(cls.className) + ' · <span class="mono">' + escapeHtml(cls.claimCode) + '</span></span>' +
                '<span class="course-nav-status"><span class="course-status-dot ' + dotCls + '"></span>' + escapeHtml(statusText) + '</span>' +
              '</div>' +
            '</button>'
          );
        }).join("");

    var archivedNavGroupHtml = "";
    if (archivedClaimed.length > 0) {
      archivedNavGroupHtml =
        '<div class="student-course-nav-group">' +
          '<div class="student-course-nav-header"><span>已结课归档</span><span class="mono">(' + archivedClaimed.length + ')</span></div>' +
          archivedClaimed.map(function (rec) {
            var cls = rec.cls;
            var isAct = !isClaimView && selectedRec && selectedRec.cls.id === cls.id;
            return (
              '<button type="button" class="student-course-nav-item is-archived ' + (isAct ? "active" : "") + '" data-action="select-student-course" data-class-id="' + escapeHtml(cls.id) + '" title="' + escapeHtml(cls.courseName + " · " + cls.className) + '">' +
                '<div class="course-nav-top">' +
                  '<span class="course-nav-title">' + escapeHtml(cls.courseName) + '</span>' +
                  '<span class="course-nav-pct is-archived">已结课</span>' +
                '</div>' +
                '<div class="course-nav-bottom">' +
                  '<span class="course-nav-class">' + escapeHtml(cls.className) + ' · ' + escapeHtml(cls.termTag) + '</span>' +
                  '<span class="course-nav-status"><span class="course-status-dot is-archived"></span>已停用</span>' +
                '</div>' +
              '</button>'
            );
          }).join("") +
        '</div>';
    }

    var mainHtml = "";
    if (isClaimView) {
      mainHtml = renderStudentClaimView(user, records);
    } else if (!IS_PROTO_DEBUG && selectedRec && !realState.studentCourseDetailsById[selectedRec.cls.id] && realState.studentCourseLoadingId === selectedRec.cls.id) {
      mainHtml = '<div class="loading-state-card">正在加载课程实时额度与调用日志...</div>';
    } else {
      mainHtml = renderStudentSingleCourseWorkspace(user, selectedRec, records);
    }

    var stuBottomHtml = IS_PROTO_DEBUG
      ? '<button type="button" class="btn btn-ghost btn-sm btn-block" data-action="open-student-auth">切换账号 / 注册新学生</button>'
      : '<div class="sidebar-bottom-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm btn-block" data-action="switch-role" data-role="teacher">切换至教师端</button>' +
          '<button type="button" class="btn btn-ghost btn-sm btn-block" data-action="student-logout">退出登录</button>' +
        '</div>';

    return (
      '<div class="student-console-layout">' +
        '<aside class="student-sidebar">' +
          '<div class="sidebar-brand">' +
            '<div class="sidebar-brand-mark">算</div>' +
            '<div>' +
              '<div class="sidebar-brand-title">学生算力中心</div>' +
              '<div class="sidebar-brand-sub">按课程独立工作台</div>' +
            '</div>' +
          '</div>' +
          '<div class="student-profile-box">' +
            '<div class="student-profile-top">' +
              '<span class="student-profile-name">' + escapeHtml(user.name) + '</span>' +
              '<span class="student-verified-tag">已验证</span>' +
            '</div>' +
            '<div class="student-profile-email mono">' + escapeHtml(user.email || "") + '</div>' +
            (user.school ? '<div class="text-xs text-muted" style="margin-top:2px;">' + escapeHtml(user.school) + '</div>' : '') +
          '</div>' +
          '<button type="button" class="btn btn-primary btn-sm btn-block" style="margin-bottom:12px;" data-action="open-student-claim-modal">＋ 输入班级码认领课程</button>' +
          pendingBoxHtml +
          '<nav class="sidebar-nav">' +
            '<div class="student-course-nav-group" style="margin-top:0;">' +
              '<div class="student-course-nav-header"><span>进行中课程</span><span class="mono">(' + activeClaimed.length + ')</span></div>' +
              activeNavItems +
            '</div>' +
            archivedNavGroupHtml +
          '</nav>' +
          '<div class="sidebar-bottom">' + stuBottomHtml + '</div>' +
        '</aside>' +
        '<main class="student-main">' +
          '<div class="page-container">' +
            mainHtml +
          '</div>' +
          '<footer class="subtle-watermark-footer">' + escapeHtml(cfg.brandWatermark) + '</footer>' +
        '</main>' +
      '</div>'
    );
  }

  function renderStudentClaimView(user, records) {
    var pending = records.pending;
    var hasClaimed = records.allClaimed.length > 0;

    var pendingBannerHtml = "";
    if (pending.length > 0) {
      var pendingItems = pending.map(function (rec) {
        var cls = rec.cls;
        var stu = rec.stu;
        var teacherName = rec.teacher ? rec.teacher.name : "任课教师";
        return (
          '<div class="pending-claim-item">' +
            '<div class="pending-claim-info">' +
              '<div class="pending-claim-course">' + escapeHtml(cls.courseName + " · " + cls.className) + '</div>' +
              '<div class="pending-claim-meta">授课教师：' + escapeHtml(teacherName) + ' · 教师已为您预配额度：<strong class="mono text-primary">' + escapeHtml(fmtNum(stu.totalQuota)) + ' Token</strong></div>' +
            '</div>' +
            '<div class="pending-claim-action">' +
              '<input type="text" class="form-input mono claim-code-verify-input" id="pending-code-' + escapeHtml(cls.id) + '" placeholder="输入 6 位班级码" value="">' +
              '<button type="button" class="btn btn-primary btn-sm" data-action="activate-pending-course" data-class-id="' + escapeHtml(cls.id) + '">核验班级码并激活专属 Key</button>' +
            '</div>' +
          '</div>'
        );
      }).join("");

      pendingBannerHtml =
        '<div class="pending-claim-banner">' +
          '<div class="pending-claim-head">' +
            '<div class="pending-claim-title">🔔 发现 ' + pending.length + ' 门课程待认领（已匹配您的注册邮箱 ' + escapeHtml(user.email) + '）</div>' +
            '<span class="text-xs text-muted">请输入任课教师通知的 6 位班级认领码，核验通过后即可签发本课专属 API Key</span>' +
          '</div>' +
          '<div class="pending-claim-list">' + pendingItems + '</div>' +
        '</div>';
    }

    return (
      '<div class="page-header">' +
        '<div class="page-header-left">' +
          '<h1 class="page-title">认领课程算力与专属 API Key</h1>' +
          '<p class="page-subtitle">每门课程独立配额与专属 Key，系统仅匹配当前登录邮箱（' + escapeHtml(user.name + " · " + user.email) + '）</p>' +
        '</div>' +
        (hasClaimed
          ? '<div class="page-actions"><button type="button" class="btn btn-secondary" data-action="back-to-student-course">← 返回已选课程</button></div>'
          : '') +
      '</div>' +
      pendingBannerHtml +
      '<div class="claim-hero-wrapper" style="margin-top:12px;">' +
        '<div class="claim-hero-card">' +
          '<div class="claim-hero-badge">班级邮箱名单核验 · 严防冒领</div>' +
          '<h2 class="claim-hero-title" style="font-size:17px;">输入 6 位班级认领码加入新课程</h2>' +
          '<p class="claim-hero-desc">请输入任课教师发群的 6 位班级认领码，系统将核验该班名单中是否包含您当前的注册邮箱（' + escapeHtml(user.email) + '）。</p>' +
          '<form novalidate data-action="submit-student-claim-inline">' +
            '<div class="form-field">' +
              '<label class="form-label">6 位班级认领码<span class="required-mark">*</span></label>' +
              '<input type="text" class="form-input mono" id="inline-claim-code" placeholder="例如：SE2401" style="text-transform:uppercase;letter-spacing:0.06em;" required>' +
            '</div>' +
            '<div class="form-error hidden" id="inline-claim-error" style="margin-bottom:10px;"></div>' +
            '<button type="submit" class="btn btn-primary btn-lg btn-block">核验白名单并激活专属 Key</button>' +
          '</form>' +
        '</div>' +
      '</div>'
    );
  }

  function resolveCourseGatewayUrls(baseUrl) {
    var openAiBaseUrl = String(baseUrl || "").replace(/\/+$/, "");
    var rootBaseUrl = openAiBaseUrl.replace(/\/v1$/i, "");
    return {
      openAiBaseUrl: openAiBaseUrl,
      rootBaseUrl: rootBaseUrl
    };
  }

  function buildCourseSnippets(cls, baseUrl, keyStr) {
    var models = (cls.allowedModels && cls.allowedModels.length) ? cls.allowedModels : ["deepseek-flash"];
    var dsModels = models.filter(function (id) { return String(id || "").indexOf("glm-") !== 0; });
    var glmModels = models.filter(function (id) { return String(id || "").indexOf("glm-") === 0; });
    var primaryModel = models.indexOf("deepseek-flash") >= 0 ? "deepseek-flash" : models[0];
    var reasoningModel = primaryModel;
    var reasoningPriority = ["deepseek-v4-pro", "glm-5.4", "glm-5.3"];
    for (var ri = 0; ri < reasoningPriority.length; ri++) {
      if (models.indexOf(reasoningPriority[ri]) >= 0) {
        reasoningModel = reasoningPriority[ri];
        break;
      }
    }
    var urls = resolveCourseGatewayUrls(baseUrl);
    var openAiBaseUrl = urls.openAiBaseUrl;
    var rootBaseUrl = urls.rootBaseUrl;

    var dshSnippet = "";
    if (dsModels.length === 0 && glmModels.length > 0) {
      var glmYamlItems = glmModels.map(function (gm) {
        return "        - id: \"" + gm + "\"";
      }).join("\n");
      dshSnippet =
        "# 课程专属配置：" + cls.courseName + " · " + cls.className + "（" + cls.claimCode + "）\n" +
        "# 本班仅开放 GLM 系列模型，DeepSeek Harness 需走 llm-pi-ai（OpenAI 兼容协议 + 含 /v1 地址）：\n" +
        "# 1) 桌面端 / Web 端：打开「设置 -> 模型 -> 添加自定义提供方」\n" +
        "#    协议选择 OpenAI 兼容（openai-completions），API 地址填：" + openAiBaseUrl + "\n" +
        "#    API 密钥填：" + keyStr + "，可用模型：" + glmModels.join(" / ") + "\n\n" +
        "# 2) CLI 配置文件（~/.dsh/settings.yaml）：\n" +
        "llm-pi-ai:\n" +
        "  providers:\n" +
        "    campus-glm:\n" +
        "      api: openai-completions\n" +
        "      baseURL: \"" + openAiBaseUrl + "\"\n" +
        "      apiKeyEnv: DEEPSEEK_API_KEY\n" +
        "      models:\n" +
        glmYamlItems + "\n" +
        "agent-default-model:\n" +
        "  provider: campus-glm\n" +
        "  model: \"" + glmModels[0] + "\"\n\n" +
        "# 3) 终端设置密钥并启动 Web 界面（或命令行单次执行：dsh --profile headless \"你的任务\"）：\n" +
        "export DEEPSEEK_API_KEY=\"" + keyStr + "\"\n" +
        "# Windows PowerShell：\n" +
        "# $env:DEEPSEEK_API_KEY=\"" + keyStr + "\"\n" +
        "dsh web";
    } else {
      var dshGlmNote = glmModels.length > 0
        ? "\n\n# 提示：本班同时开放 GLM 系列（" + glmModels.join(" / ") + "），调用 GLM 需在「设置 -> 模型 -> 添加自定义提供方」\n" +
          "#       选 OpenAI 兼容协议（openai-completions）并填含 /v1 地址：" + openAiBaseUrl
        : "";
      dshSnippet =
        "# 课程专属配置：" + cls.courseName + " · " + cls.className + "（" + cls.claimCode + "）\n" +
        "# DeepSeek Harness 默认使用 Messages 协议（自动追加 /v1/messages），API 地址必须填不带 /v1 的根地址：\n" +
        "# 1) 桌面端 / Web 端：打开「设置 -> 模型 -> DeepSeek」填入（1214/1017 快照可在「模型目录 -> 添加模型」添加）：\n" +
        "API 地址 : " + rootBaseUrl + "\n" +
        "API 密钥 : " + keyStr + "\n" +
        "可用模型 : " + dsModels.join(" / ") + "\n\n" +
        "# 2) CLI 配置文件（~/.dsh/settings.yaml）：\n" +
        "llm-deepseek:\n" +
        "  baseURL: \"" + rootBaseUrl + "\"\n\n" +
        "# 3) 终端设置环境变量并启动 Web 界面（或命令行单次执行：dsh --profile headless \"你的任务\"）：\n" +
        "export DEEPSEEK_BASE_URL=\"" + rootBaseUrl + "\"\n" +
        "export DEEPSEEK_API_KEY=\"" + keyStr + "\"\n" +
        "# Windows PowerShell：\n" +
        "# $env:DEEPSEEK_BASE_URL=\"" + rootBaseUrl + "\"\n" +
        "# $env:DEEPSEEK_API_KEY=\"" + keyStr + "\"\n" +
        "dsh web" +
        dshGlmNote;
    }

    return {
      dsh: dshSnippet,
      cursor:
        "// 课程专属配置：" + cls.courseName + " · " + cls.className + "（" + cls.claimCode + "）\n" +
        "// 在 Cursor Settings -> Models -> API Keys 开启 OpenAI API Key 与 Override OpenAI Base URL 开关：\n" +
        "Override OpenAI Base URL : " + openAiBaseUrl + "\n" +
        "OpenAI API Key           : " + keyStr + "\n" +
        "Add Custom Model         : " + models.join(" , ") + "（添加并启用模型）\n" +
        "// 注意：Cursor 经云端转发自定义 Base URL，正式使用需 https:// 域名（临时 http://IP 地址暂不支持）；\n" +
        "// 如遇协议异常可在 Settings -> Network -> HTTP Compatibility Mode 切换为 HTTP/1.1。",
      codex:
        "# 课程专属配置：" + cls.courseName + " · " + cls.className + "（" + cls.claimCode + "）\n" +
        "# 1) 写入 ~/.codex/config.toml（Windows 为 %USERPROFILE%\\.codex\\config.toml）：\n" +
        "model = \"" + primaryModel + "\"\n" +
        "model_provider = \"campus\"\n\n" +
        "[model_providers.campus]\n" +
        "name = \"Campus DeepSeek Gateway\"\n" +
        "base_url = \"" + openAiBaseUrl + "\"\n" +
        "env_key = \"CAMPUS_API_KEY\"\n" +
        "wire_api = \"responses\"\n\n" +
        "# 2) 终端设置密钥并启动（切换推理模型：codex -m " + reasoningModel + "）：\n" +
        "export CAMPUS_API_KEY=\"" + keyStr + "\"\n" +
        "codex\n" +
        "# Windows PowerShell：\n" +
        "# $env:CAMPUS_API_KEY=\"" + keyStr + "\"\n" +
        "# codex\n" +
        "# 若终端提示 \"Model metadata for ... not found\" 属第三方模型正常提示，可忽略。",
      claude: JSON.stringify({
        env: {
          ANTHROPIC_BASE_URL: rootBaseUrl,
          ANTHROPIC_AUTH_TOKEN: keyStr,
          ANTHROPIC_MODEL: primaryModel,
          ANTHROPIC_SMALL_FAST_MODEL: primaryModel,
          ANTHROPIC_DEFAULT_SONNET_MODEL: primaryModel,
          ANTHROPIC_DEFAULT_HAIKU_MODEL: primaryModel,
          ANTHROPIC_DEFAULT_OPUS_MODEL: reasoningModel,
          API_TIMEOUT_MS: "600000",
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1"
        }
      }, null, 2)
    };
  }

  function renderStudentSingleCourseWorkspace(user, rec, records) {
    var cls = rec.cls;
    var stu = rec.stu;
    var teacher = rec.teacher;
    var isArchived = cls.lifecycle === "archived" || stu.status === "archived";
    var isPaused = !isArchived && stu.status === "paused";
    var baseUrl = getRelayBaseUrl();
    var teacherLabel = teacher ? (teacher.name + (teacher.title ? " " + teacher.title : "")) : "任课教师";
    var modelsText = (cls.allowedModels || []).map(getModelShort).join("、");

    var rem = Math.max(0, stu.totalQuota - stu.usedTokens);
    var remPct = stu.totalQuota > 0 ? (rem / stu.totalQuota) * 100 : 0;
    var usedPct = clampPct(stu.usedTokens, stu.totalQuota);
    var warnPct = cls.lowBalanceWarnPct || 15;
    var isWarn = !isArchived && !isPaused && stu.totalQuota > 0 && remPct < warnPct;

    var statusPill = isArchived
      ? '<span class="status-pill is-archived">已结课归档</span>'
      : (isPaused
        ? '<span class="status-pill is-paused">已被教师暂停</span>'
        : (stu.totalQuota === 0
          ? '<span class="status-pill is-zero-quota">待老师配发额度</span>'
          : (isWarn
            ? '<span class="status-pill is-warn">额度告急 (' + remPct.toFixed(1) + '%)</span>'
            : '<span class="status-pill is-active">正常可用</span>')));

    var pendingNoticeHtml = "";
    if (records.pending.length > 0) {
      pendingNoticeHtml =
        '<div class="notice-banner is-info">' +
          '<div>您名下还有 <strong>' + records.pending.length + '</strong> 门待认领新课（' + escapeHtml(records.pending[0].cls.courseName + " · " + records.pending[0].cls.className) + '），可立即激活使用。</div>' +
          '<button type="button" class="btn btn-soft-primary btn-sm" data-action="go-student-claim-view">立即去认领 →</button>' +
        '</div>';
    }

    var actionBtnHtml = "";
    if (!IS_PROTO_DEBUG) {
      actionBtnHtml = '<button type="button" class="btn btn-secondary" data-action="refresh-student-course" data-class-id="' + escapeHtml(cls.id) + '">↻ 刷新实时用量与日志</button>';
    } else if (isArchived) {
      actionBtnHtml = '<button type="button" class="btn btn-secondary" disabled>已结课归档（Key 已停用）</button>';
    } else if (isPaused) {
      actionBtnHtml = '<button type="button" class="btn btn-secondary" disabled>Key 已暂停（不可调用）</button>';
    } else {
      actionBtnHtml = '<button type="button" class="btn btn-primary" data-action="simulate-student-call" data-class-id="' + escapeHtml(cls.id) + '">⚡ 模拟本课 API 调用</button>';
    }

    var quotaGridHtml = "";
    if (isArchived) {
      var origQ = stu.originalTotalQuota !== undefined ? stu.originalTotalQuota : stu.totalQuota;
      var recQ = stu.reclaimedQuota !== undefined ? stu.reclaimedQuota : Math.max(0, origQ - stu.usedTokens);
      quotaGridHtml =
        '<div class="unified-quota-grid" style="background:var(--bg-surface);margin-bottom:16px;">' +
          '<div>' +
            '<div class="detail-stat-label">历史原配发总额</div>' +
            '<div class="detail-stat-val mono">' + escapeHtml(fmtNum(origQ)) + '</div>' +
            '<div class="text-xs text-muted">课程专属配额</div>' +
          '</div>' +
          '<div>' +
            '<div class="detail-stat-label">本人最终实际消耗</div>' +
            '<div class="detail-stat-val mono">' + escapeHtml(fmtNum(stu.usedTokens)) + '</div>' +
            '<div class="text-xs text-muted">占原配发 ' + escapeHtml(fmtPct(stu.usedTokens, origQ)) + '</div>' +
          '</div>' +
          '<div>' +
            '<div class="detail-stat-label">结课已退回教师总池余量</div>' +
            '<div class="detail-stat-val mono text-muted">' + escapeHtml(fmtNum(recQ)) + '</div>' +
            '<div class="text-xs text-muted">结课时间：' + escapeHtml(cls.archivedAt || "-") + '</div>' +
          '</div>' +
        '</div>';
    } else {
      quotaGridHtml =
        '<div class="unified-quota-grid" style="background:var(--bg-surface);margin-bottom:16px;">' +
          '<div>' +
            '<div class="detail-stat-label">本课总可用额度</div>' +
            '<div class="detail-stat-val mono">' + escapeHtml(fmtNum(stu.totalQuota)) + '</div>' +
            '<div class="text-xs text-muted">' + (stu.status === "paused" ? "Key 已暂停 · 额度保留" : (stu.totalQuota > 0 ? "已认领激活 · 实时硬配额生效" : "待教师配发额度")) + '</div>' +
          '</div>' +
          '<div>' +
            '<div class="detail-stat-label">累计已消耗 / 剩余可用</div>' +
            '<div class="detail-stat-val mono">' + escapeHtml(fmtNum(stu.usedTokens)) + '</div>' +
            '<div class="quota-progress" style="margin:5px 0;"><div class="quota-progress-bar ' + (isPaused ? "is-danger" : (isWarn ? "is-warn" : "")) + '" style="width:' + usedPct + '%;"></div></div>' +
            '<div class="text-xs ' + (isWarn ? "text-amber fw-600" : "text-muted") + '">剩余 <strong class="mono text-ink">' + escapeHtml(fmtNum(rem)) + '</strong>（' + remPct.toFixed(1) + '%）</div>' +
          '</div>' +
          '<div>' +
            '<div class="detail-stat-label">今日已用 / 累计调用</div>' +
            '<div class="detail-stat-val mono">' + escapeHtml(fmtNum(stu.todayUsedTokens)) + '</div>' +
            '<div class="text-xs text-muted">累计调用 <strong class="mono text-ink">' + escapeHtml(fmtNum(stu.callCount || 0)) + '</strong> 次 · 实时统计</div>' +
          '</div>' +
        '</div>';
    }

    var keyCardHtml = "";
    if (isArchived) {
      keyCardHtml =
        '<div class="unified-key-bar is-disabled" style="margin-bottom:18px;">' +
          '<span class="text-sm">🔒 本课程已结课归档，本课专属 API Key 已停用，未消耗余量已回收到任课教师算力总池。</span>' +
        '</div>';
    } else if (isPaused && !IS_PROTO_DEBUG) {
      keyCardHtml =
        '<div class="unified-key-bar is-disabled" style="margin-bottom:18px;">' +
          '<span class="text-sm">⏸ 本课专属 API Key（<code class="mono">' + escapeHtml(stu.apiKeyMasked || "已暂停") + '</code>）已被任课教师暂停，暂不可查看明文或轮换，请联系教师核实恢复。</span>' +
        '</div>';
    } else {
      var plainKey = IS_PROTO_DEBUG ? stu.apiKeyPlain : (state.studentState.ephemeralPlainKeyByClassId[cls.id] || "");
      var isRevealed = !!state.studentState.revealedKeyClassIds[cls.id] && !!plainKey;
      var keyDisplay = isRevealed ? plainKey : (stu.apiKeyMasked || "未签发");
      var isExpanded = !!state.studentState.expandedSnippetClassIds[cls.id];
      var snippetTab = state.studentState.snippetTabByClassId[cls.id] || "dsh";
      var snippetKey = isRevealed ? plainKey : (stu.apiKeyMasked || "sk-...");
      var snippets = buildCourseSnippets(cls, baseUrl, snippetKey);
      if (!snippets[snippetTab]) snippetTab = "dsh";
      var gwUrls = resolveCourseGatewayUrls(baseUrl);
      var clsModelsForUrl = (cls.allowedModels && cls.allowedModels.length) ? cls.allowedModels : ["deepseek-flash"];
      var isDshGlmOnly = clsModelsForUrl.every(function (id) { return String(id || "").indexOf("glm-") === 0; });
      var isRootUrlTab = snippetTab === "claude" || (snippetTab === "dsh" && !isDshGlmOnly);
      var activeTabUrl = isRootUrlTab ? gwUrls.rootBaseUrl : gwUrls.openAiBaseUrl;
      var activeUrlLabel = isRootUrlTab ? "当前工具接口地址（不带 /v1）：" : "当前工具接口地址（含 /v1）：";

      var claudePathHintHtml = snippetTab === "claude"
        ? '<div class="text-xs text-muted" style="margin-bottom:4px;line-height:1.55;">' +
            '配置文件写入 <code class="mono text-ink">~/.claude/settings.json</code>（Windows：<code class="mono text-ink">%USERPROFILE%\\.claude\\settings.json</code>）；' +
            '首次未登录过 Anthropic 账号时，还需在 <code class="mono text-ink">~/.claude.json</code> 写入 <code class="mono text-ink">{"hasCompletedOnboarding": true}</code> 跳过官方登录向导，' +
            '再运行 <code class="mono text-ink">claude</code>（可用 <code class="mono text-ink">claude --model &lt;模型ID&gt;</code> 切换模型）。' +
          '</div>'
        : "";

      var drawerHtml = "";
      if (isExpanded) {
        drawerHtml =
          '<div class="inline-snippet-drawer" style="margin-top:12px;">' +
            '<div class="inline-snippet-top">' +
              '<div class="inline-snippet-url-bar">' +
                '<span class="text-xs text-muted">' + activeUrlLabel + '<code class="mono fw-600 text-ink">' + escapeHtml(activeTabUrl) + '</code></span>' +
                '<button type="button" class="btn btn-ghost btn-xs" data-action="copy-text" data-text="' + escapeHtml(activeTabUrl) + '" data-msg="已复制当前工具接口地址">复制地址</button>' +
              '</div>' +
              (!isRevealed
                ? '<span class="inline-snippet-mask-hint">当前预览为掩码，点击「复制配置」将自动填入真实明文 Key</span>'
                : '') +
            '</div>' +
            '<div class="snippet-tabs" style="margin-bottom:4px;">' +
              '<button type="button" class="snippet-tab ' + (snippetTab === "dsh" ? "active" : "") + '" data-action="switch-inline-snippet" data-class-id="' + escapeHtml(cls.id) + '" data-tab="dsh">DeepSeek Harness</button>' +
              '<button type="button" class="snippet-tab ' + (snippetTab === "cursor" ? "active" : "") + '" data-action="switch-inline-snippet" data-class-id="' + escapeHtml(cls.id) + '" data-tab="cursor">Cursor</button>' +
              '<button type="button" class="snippet-tab ' + (snippetTab === "codex" ? "active" : "") + '" data-action="switch-inline-snippet" data-class-id="' + escapeHtml(cls.id) + '" data-tab="codex">Codex</button>' +
              '<button type="button" class="snippet-tab ' + (snippetTab === "claude" ? "active" : "") + '" data-action="switch-inline-snippet" data-class-id="' + escapeHtml(cls.id) + '" data-tab="claude">Claude Code</button>' +
            '</div>' +
            claudePathHintHtml +
            '<div class="code-block-wrap">' +
              '<pre class="code-block">' + escapeHtml(snippets[snippetTab] || snippets.dsh) + '</pre>' +
              '<button type="button" class="code-copy-btn" data-action="copy-course-snippet" data-class-id="' + escapeHtml(cls.id) + '" data-tab="' + escapeHtml(snippetTab) + '">复制配置</button>' +
            '</div>' +
          '</div>';
      }

      keyCardHtml =
        '<div class="apikey-card">' +
          '<div class="apikey-top">' +
            '<div>' +
              '<div class="card-title">本课专属 API Key 与接入配置</div>' +
              '<div class="card-sub">接口地址：<code class="mono fw-600 text-ink">' + escapeHtml(baseUrl) + '</code> · 允许模型：' + escapeHtml(modelsText) + '</div>' +
            '</div>' +
            '<div class="flex-row">' +
              '<button type="button" class="btn btn-ghost btn-xs" data-action="copy-text" data-text="' + escapeHtml(baseUrl) + '" data-msg="已复制接口地址">复制 Base URL</button>' +
              '<button type="button" class="btn btn-soft-primary btn-xs" data-action="toggle-inline-snippet" data-class-id="' + escapeHtml(cls.id) + '">' + (isExpanded ? "收起接入配置 ▴" : "展开接入配置 ▾") + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="unified-key-bar" style="margin-bottom:0;">' +
            '<div class="unified-key-left">' +
              '<span class="unified-key-label">专属密钥：</span>' +
              '<span class="apikey-value mono">' + escapeHtml(keyDisplay) + '</span>' +
            '</div>' +
            '<div class="unified-key-actions">' +
              '<button type="button" class="btn btn-secondary btn-xs" data-action="toggle-course-key-plain" data-class-id="' + escapeHtml(cls.id) + '">' + (isRevealed ? "隐藏明文" : "显示明文") + '</button>' +
              '<button type="button" class="btn btn-primary btn-xs" data-action="copy-course-key" data-class-id="' + escapeHtml(cls.id) + '">一键复制 Key</button>' +
              '<button type="button" class="btn btn-danger-ghost btn-xs" data-action="open-rotate-key" data-class-id="' + escapeHtml(cls.id) + '" data-student-id="' + escapeHtml(stu.id) + '">重置轮换 Key</button>' +
            '</div>' +
          '</div>' +
          drawerHtml +
        '</div>';
    }

    var callsList = (stu.recentCalls || []).slice().sort(function (a, b) {
      return String(b.time || "").localeCompare(String(a.time || ""));
    });
    var ledgerItems = getStudentCourseLedgerItems(cls, stu, teacher);
    var activeCourseTab = state.studentState.courseTab || "logs";

    var subTabContent = activeCourseTab === "rewards"
      ? renderStudentCourseRewardsTab(cls, stu, ledgerItems)
      : renderStudentCourseLogsTab(cls, stu, callsList);

    return (
      pendingNoticeHtml +
      '<div class="student-course-header">' +
        '<div class="student-course-header-left">' +
          '<div class="student-course-title-row">' +
            '<h1 class="student-course-title">' + escapeHtml(cls.courseName + " · " + cls.className) + '</h1>' +
            statusPill +
          '</div>' +
          '<div class="student-course-meta">' +
            '<span>任课教师：' + escapeHtml(teacherLabel) + '</span>' +
            '<span>· ' + escapeHtml(cls.termTag) + '</span>' +
            '<span>· 班级码 <strong class="mono">' + escapeHtml(cls.claimCode) + '</strong></span>' +
            '<span>· 允许模型：' + escapeHtml(modelsText) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="student-course-header-actions">' +
          actionBtnHtml +
        '</div>' +
      '</div>' +
      quotaGridHtml +
      keyCardHtml +
      '<div class="subtab-bar">' +
        '<button type="button" class="subtab-btn ' + (activeCourseTab === "logs" ? "active" : "") + '" data-action="switch-student-course-tab" data-tab="logs">本课调用统计与日志 <span class="mono">(' + callsList.length + ')</span></button>' +
        '<button type="button" class="subtab-btn ' + (activeCourseTab === "rewards" ? "active" : "") + '" data-action="switch-student-course-tab" data-tab="rewards">配额变动记录 <span class="mono">(' + ledgerItems.length + ')</span></button>' +
      '</div>' +
      subTabContent
    );
  }

  function renderStudentCourseLogsTab(cls, stu, callsList) {
    var modelDist = renderModelDistributionItems(stu.modelUsage, cls ? cls.allowedModels : []);
    var emptyTip = IS_PROTO_DEBUG
      ? '本课暂无 API 调用记录，点击右上角「⚡ 模拟本课 API 调用」即可实时查看明细。'
      : '本课暂无 API 调用记录，配置上方接入代码并在 IDE / CLI 中发起调用后，点击右上角「↻ 刷新实时用量与日志」即可查看明细。';

    var callRows = callsList.length === 0
      ? '<tr><td colspan="8"><div class="table-empty">' + escapeHtml(emptyTip) + '</div></td></tr>'
      : callsList.map(function (c) {
          var statusCode = c.status !== undefined ? c.status : 200;
          var isOk = statusCode === 200 || String(statusCode).trim().indexOf("200") === 0;
          var statusLabel = statusCode === 200 ? "200 OK" : String(statusCode);
          return (
            '<tr>' +
              '<td class="col-nowrap mono text-xs">' + escapeHtml(c.time) + '</td>' +
              '<td class="col-nowrap fw-500">' + escapeHtml(c.clientApp || "API Client") + '</td>' +
              '<td class="col-nowrap mono text-xs">' + escapeHtml(getModelShort(c.model)) + '</td>' +
              '<td class="col-nowrap mono">' + escapeHtml(fmtNum(c.promptTokens)) + '</td>' +
              '<td class="col-nowrap mono">' + escapeHtml(fmtNum(c.completionTokens)) + '</td>' +
              '<td class="col-nowrap mono fw-600">' + escapeHtml(fmtNum(c.totalTokens)) + '</td>' +
              '<td class="col-nowrap mono text-xs text-muted">' + escapeHtml(c.latencyMs !== undefined ? (c.latencyMs + " ms") : "-") + '</td>' +
              '<td class="col-status"><span class="status-pill ' + (isOk ? "is-active" : "is-paused") + ' mono">' + escapeHtml(statusLabel) + '</span></td>' +
            '</tr>'
          );
        }).join("");

    return (
      '<div class="student-usage-grid">' +
        '<div class="chart-card">' +
          '<div class="card-header">' +
            '<div>' +
              '<div class="card-title">本课近 14 天每日 Token 消耗趋势</div>' +
              '<div class="card-sub">输入 Prompt 与输出 Completion 堆叠柱状图</div>' +
            '</div>' +
            '<div class="chart-legend">' +
              '<span class="legend-item"><span class="legend-dot is-prompt"></span>输入</span>' +
              '<span class="legend-item"><span class="legend-dot is-completion"></span>输出</span>' +
            '</div>' +
          '</div>' +
          '<div class="chart-body">' +
            renderTrendSvgChart(stu.dailyTrend14d, "student-course-trend-chart") +
          '</div>' +
        '</div>' +
        '<div class="chart-card">' +
          '<div class="card-header">' +
            '<div>' +
              '<div class="card-title">本课模型调用消耗分布</div>' +
              '<div class="card-sub">累计调用 <span class="mono fw-600">' + escapeHtml(fmtNum(stu.callCount)) + '</span> 次</div>' +
            '</div>' +
          '</div>' +
          '<div class="chart-body">' +
            modelDist.html +
            '<div style="margin-top:18px;padding-top:14px;border-top:1px dashed var(--border);display:grid;grid-template-columns:1fr 1fr;gap:10px;">' +
              '<div class="detail-stat-box"><div class="detail-stat-label">累计输入 Prompt</div><div class="detail-stat-val mono">' + escapeHtml(fmtNum(stu.promptTokensTotal)) + '</div></div>' +
              '<div class="detail-stat-box"><div class="detail-stat-label">累计输出 Completion</div><div class="detail-stat-val mono">' + escapeHtml(fmtNum(stu.completionTokensTotal)) + '</div></div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="table-card">' +
        '<div class="card-header"><div class="card-title">本课逐笔 API 调用扣费明细</div></div>' +
        '<div class="table-scroll">' +
          '<table class="data-table">' +
            '<thead>' +
              '<tr>' +
                '<th>调用时间</th>' +
                '<th>调用终端</th>' +
                '<th>模型</th>' +
                '<th>输入 Token</th>' +
                '<th>输出 Token</th>' +
                '<th>总计 Token</th>' +
                '<th>耗时</th>' +
                '<th>状态</th>' +
              '</tr>' +
            '</thead>' +
            '<tbody>' + callRows + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>'
    );
  }

  function renderStudentCourseRewardsTab(cls, stu, ledgerItems) {
    var isArchived = cls.lifecycle === "archived" || stu.status === "archived";
    var origTotal = stu.originalTotalQuota !== undefined ? Number(stu.originalTotalQuota) : (Number(stu.totalQuota) || 0);
    var totalQ = isArchived ? origTotal : (Number(stu.totalQuota) || 0);
    var usedQ = Number(stu.usedTokens) || 0;
    var remQ = isArchived ? 0 : Math.max(0, totalQ - usedQ);
    var reclaimed = Number(stu.reclaimedQuota) || 0;

    var formulaHtml =
      '<div class="course-ledger-summary-bar">' +
        '<div class="course-ledger-formula">' +
          '<span>' + (isArchived ? "原总配额" : "当前总配额") + ' <strong class="mono text-ink">' + escapeHtml(fmtNum(totalQ)) + '</strong></span>' +
          '<span>·</span>' +
          '<span>累计已消耗 <strong class="mono text-ink">' + escapeHtml(fmtNum(usedQ)) + '</strong></span>' +
          (isArchived ? '<span>·</span><span>结课回收余量 <strong class="mono">' + escapeHtml(fmtNum(reclaimed)) + '</strong></span>' : '') +
        '</div>' +
        '<div class="course-ledger-formula-total mono">' + (isArchived ? "已结课停用" : ("当前剩余可用 " + escapeHtml(fmtNum(remQ)) + " Token")) + '</div>' +
      '</div>';

    var rowsHtml = ledgerItems.length === 0
      ? '<tr><td colspan="5"><div class="table-empty">暂无配额变动记录</div></td></tr>'
      : ledgerItems.map(function (it) {
          var itDelta = Number(it.deltaTokens) || 0;
          var deltaHtml = (it.entryType === "guardrail_pause" || itDelta === 0)
            ? '<span class="mono text-muted">—</span>'
            : (itDelta > 0
              ? '<span class="mono delta-plus">+' + escapeHtml(fmtNum(itDelta)) + '</span>'
              : '<span class="mono delta-minus">' + escapeHtml(fmtNum(itDelta)) + '</span>');
          return (
            '<tr>' +
              '<td class="col-nowrap mono text-xs">' + escapeHtml(it.time) + '</td>' +
              '<td class="col-status"><span class="status-pill ' + escapeHtml(it.badgeCls) + '">' + escapeHtml(it.typeLabel) + '</span></td>' +
              '<td class="col-nowrap">' + deltaHtml + '</td>' +
              '<td>' + escapeHtml(it.reason) + '</td>' +
              '<td class="col-nowrap text-xs text-muted">' + escapeHtml(it.operator) + '</td>' +
            '</tr>'
          );
        }).join("");

    return (
      formulaHtml +
      '<div class="table-card">' +
        '<div class="table-scroll">' +
          '<table class="data-table">' +
            '<thead>' +
              '<tr>' +
                '<th>时间</th>' +
                '<th>变动类型</th>' +
                '<th>额度变动 (Token)</th>' +
                '<th>事由说明</th>' +
                '<th>操作教师</th>' +
              '</tr>' +
            '</thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>'
    );
  }

  /* ========================================================================
     弹窗系统渲染
     ======================================================================== */
  function renderModal() {
    var root = document.getElementById("modal-root");
    if (!state.modal) {
      root.innerHTML = "";
      return;
    }

    var cfg = getPlatformConfig();
    var m = state.modal;
    var sizeCls = m.size || "modal-md";
    var title = "";
    var bodyHtml = "";
    var footerHtml = "";

    if (m.type === "create-class") {
      var ccModels = getSupportedModels();
      var ccSelectedModels = Array.isArray(m.allowedModels) ? m.allowedModels : getSupportedModelIds();
      var ccModelsHtml = renderGroupedModelCheckboxes(ccModels, ccSelectedModels, {
        cbClass: "cc-model-cb",
        disabled: false,
        wide: false
      });
      title = "新建教学班级";
      sizeCls = "modal-lg";
      bodyHtml =
        '<form id="modal-create-class-form" novalidate data-action="submit-create-class">' +
          '<div class="notice-banner is-info" style="margin-bottom:14px;">' +
            '<div>1 秒直接建班，与总池扩容审批解耦；建班后可先导名单或随时从算力总池拨发额度。</div>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-field">' +
              '<label class="form-label">班级名称<span class="required-mark">*</span></label>' +
              '<input type="text" class="form-input" id="cc-class-name" value="' + escapeHtml(m.className || "") + '" placeholder="例如：软工 2403 班" required>' +
            '</div>' +
            '<div class="form-field">' +
              '<label class="form-label">所属课程名称<span class="required-mark">*</span></label>' +
              '<input type="text" class="form-input" id="cc-course-name" value="' + escapeHtml(m.courseName || "") + '" placeholder="例如：软件工程" required>' +
            '</div>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-field">' +
              '<label class="form-label">学期标签</label>' +
              '<input type="text" class="form-input" id="cc-term-tag" value="' + escapeHtml(m.termTag || "2026 秋季") + '">' +
            '</div>' +
            '<div class="form-field">' +
              '<label class="form-label">建议人均配额</label>' +
              '<input type="number" class="form-input mono" id="cc-suggested-per" min="10000" step="1" value="' + escapeHtml(m.suggestedPerStudent || 200000) + '" required>' +
            '</div>' +
          '</div>' +
          '<div class="form-field" style="margin-top:4px;">' +
            '<label class="form-label">允许调用模型<span class="required-mark">*</span></label>' +
            ccModelsHtml +
          '</div>' +
          '<div class="quota-ref-hint">' + formatHintHtml(cfg.quotaRefHint || "") + '</div>' +
          '<div class="form-error hidden" id="cc-error" style="margin-top:10px;"></div>' +
        '</form>';
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="submit" form="modal-create-class-form" class="btn btn-primary">立即建班并进入管理</button>';
    } else if (m.type === "quota-applications") {
      var qaAllowSelfApprove = IS_PROTO_DEBUG ? true : !!cfg.allowDemoSelfApprove;
      var qaApps = getTeacherQuotaApplications(state.currentTeacherId);
      title = "扩容申请记录 (" + qaApps.length + ")";
      sizeCls = "modal-lg";
      bodyHtml = renderQuotaApplicationsTableHtml(qaApps, qaAllowSelfApprove, false);
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">关闭</button>' +
        '<button type="button" class="btn btn-primary" data-action="open-apply-quota">＋ 发起新申请</button>';
    } else if (m.type === "apply-quota") {
      title = "申请总池扩容";
      sizeCls = "modal-md";
      var reqVal = m.requestedTokens || 100000000;
      var aqAllowSelfApprove = IS_PROTO_DEBUG ? true : !!cfg.allowDemoSelfApprove;
      var aqApps = getTeacherQuotaApplications(state.currentTeacherId);
      var aqHistoryHtml = aqApps.length > 0
        ? '<div class="modal-history-section">' +
            '<div class="modal-history-title">历史扩容申请记录 <span class="mono">(' + aqApps.length + ')</span></div>' +
            renderQuotaApplicationsTableHtml(aqApps, aqAllowSelfApprove, true) +
          '</div>'
        : "";
      bodyHtml =
        '<form id="modal-apply-quota-form" novalidate data-action="submit-apply-quota">' +
          '<div class="form-field">' +
            '<label class="form-label">申请追加额度 (Token)<span class="required-mark">*</span></label>' +
            '<input type="number" class="form-input mono" id="aq-requested-tokens" min="100000" step="1" value="' + escapeHtml(reqVal) + '" required>' +
            '<div class="preset-chips">' +
              '<button type="button" class="preset-chip" data-action="aq-pick-amount" data-val="50000000">5,000 万</button>' +
              '<button type="button" class="preset-chip" data-action="aq-pick-amount" data-val="100000000">1 亿</button>' +
              '<button type="button" class="preset-chip" data-action="aq-pick-amount" data-val="300000000">3 亿</button>' +
              '<button type="button" class="preset-chip" data-action="aq-pick-amount" data-val="500000000">5 亿</button>' +
            '</div>' +
            '<div class="quota-ref-hint">' + formatHintHtml(cfg.quotaRefHint || "") + '</div>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">申请用途说明<span class="required-mark">*</span></label>' +
            '<textarea class="form-textarea" id="aq-reason" rows="3" placeholder="例如：本学期承担软件工程与程序设计基础两门实验课教学算力需求" required>' + escapeHtml(m.reason || "") + '</textarea>' +
          '</div>' +
          '<div class="form-error hidden" id="aq-error"></div>' +
        '</form>' +
        aqHistoryHtml;
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="submit" form="modal-apply-quota-form" class="btn btn-primary">提交总池扩容申请</button>';
    } else if (m.type === "settle-class") {
      var sCls = getClassById(m.classId);
      if (!sCls) {
        title = "班级结课归档";
        bodyHtml = '<div class="loading-state-card">未找到班级数据</div>';
        footerHtml = '<button type="button" class="btn btn-secondary" data-action="close-modal">关闭</button>';
      } else {
      var sCst = getClassStats(sCls);
      var reclaimedVal = Math.max(0, sCst.allocated - sCst.used);
      title = "班级结课归档与余量回收结算单";
      sizeCls = "modal-md";
      bodyHtml =
        '<div class="settle-summary-box">' +
          '<div class="settle-row"><span>结算班级</span><strong>' + escapeHtml(sCls.className + " · " + sCls.courseName) + '</strong></div>' +
          '<div class="settle-row"><span>① 本班在册学生人数</span><strong class="mono">' + sCst.totalStudents + ' 人（已认领 ' + sCst.claimedCount + ' 人）</strong></div>' +
          '<div class="settle-row"><span>② 本班当前累计拨入额度</span><strong class="mono">' + escapeHtml(fmtNum(sCst.allocated)) + ' Token</strong></div>' +
          '<div class="settle-row"><span>③ 学生实际累计消耗</span><strong class="mono">' + escapeHtml(fmtNum(sCst.used)) + ' Token</strong></div>' +
        '</div>' +
        '<div class="settle-reclaim-highlight">' +
          '<span class="settle-reclaim-label">④ 本次结课将自动回收到算力总池的未消耗余量</span>' +
          '<span class="settle-reclaim-val mono">+' + escapeHtml(fmtNum(reclaimedVal)) + ' Token</span>' +
        '</div>' +
        '<div class="settle-warning-note">' +
          '确认结课后，将立即停用本班全部学生的课程专属 API Key，未消耗余量 100% 退回您的算力总池，历史消耗明细归档保留。' +
        '</div>';
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="button" class="btn btn-success" data-action="submit-settle-class" data-class-id="' + escapeHtml(sCls.id) + '">确认结课并回收余量</button>';
      }
    } else if (m.type === "import-students") {
      var iCls = getClassById(m.classId);
      var wStats = getTeacherPoolStats(iCls.teacherId);
      var allocMode = m.allocMode || (wStats.poolAvailable >= iCls.suggestedPerStudent ? "allocate" : "zero");
      title = "导入学生名单 · " + escapeHtml(iCls.className);
      sizeCls = "modal-md";
      bodyHtml =
        '<form id="modal-import-form" novalidate data-action="submit-import-students" data-class-id="' + escapeHtml(iCls.id) + '">' +
          '<div class="notice-banner is-info" style="margin-bottom:14px;">' +
            '<div>算力总池当前可用余额：<strong class="mono">' + escapeHtml(fmtNum(wStats.poolAvailable)) + '</strong> Token</div>' +
            '<span class="mono text-xs">班级码 ' + escapeHtml(iCls.claimCode) + '</span>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">' +
              '<span>批量粘贴学生名单（每行：邮箱,姓名 或 仅填邮箱）<span class="required-mark">*</span></span>' +
              '<button type="button" class="btn btn-ghost btn-xs" data-action="fill-import-demo">填入示例新生</button>' +
            '</label>' +
            '<textarea class="form-textarea mono" id="imp-lines" rows="4" placeholder="wangzixuan@163.com,王梓轩&#10;linsiyu@bjtu.edu.cn,林思语&#10;chenhao@qq.com" required>' + escapeHtml(m.lines || "") + '</textarea>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">配额拨款方式</label>' +
            '<select class="form-select" id="imp-alloc-mode" data-action="modal-change-imp-mode">' +
              '<option value="allocate"' + (allocMode === "allocate" ? " selected" : "") + '>导入并从算力总池拨付配额</option>' +
              '<option value="zero"' + (allocMode === "zero" ? " selected" : "") + '>仅先导入名单（暂设 0 额度，后续再批量配发）</option>' +
            '</select>' +
          '</div>' +
          (allocMode === "allocate"
            ? '<div class="form-field">' +
                '<label class="form-label">每位学生初始配额 (Token)</label>' +
                '<input type="number" class="form-input mono" id="imp-base-quota" min="1" step="1" value="' + escapeHtml(m.baseQuota || iCls.suggestedPerStudent) + '" required>' +
                '<div class="form-hint">默认按本班建议人均 ' + escapeHtml(fmtNum(iCls.suggestedPerStudent)) + ' 拨付，总额需 ≤ 总池可用余额</div>' +
              '</div>'
            : '<div class="form-hint" style="padding:8px 10px;background:var(--bg-subtle);border-radius:8px;">当前选择不扣减总池余额，导入后学生状态为「待配发 0 额度」，随时可扩容或批量补发。</div>') +
          '<div class="form-error hidden" id="imp-error" style="margin-top:10px;"></div>' +
        '</form>';
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="submit" form="modal-import-form" class="btn btn-primary">' + (allocMode === "allocate" ? "确认导入并拨付额度" : "仅导入名单 (0 额度)") + '</button>';
    } else if (m.type === "adjust-quota") {
      var aCls = getClassById(m.classId);
      var aStu = findStudentById(m.classId, m.studentId);
      var aWStats = getTeacherPoolStats(aCls.teacherId);
      var minTotal = Math.max(0, Number(aStu.usedTokens) || 0);
      var curTotal = Number(aStu.totalQuota) || 0;
      var maxTotal = curTotal + aWStats.poolAvailable;
      var canSub500k = (curTotal - 500000) >= minTotal;
      title = "调整学生个人配额 · " + escapeHtml(getMemberDisplayName(aStu));
      sizeCls = "modal-md";
      bodyHtml =
        '<form id="modal-adjust-form" novalidate data-action="submit-adjust-quota" data-class-id="' + escapeHtml(aCls.id) + '" data-student-id="' + escapeHtml(aStu.id) + '">' +
          '<div class="student-detail-grid">' +
            '<div class="detail-stat-box"><div class="detail-stat-label">当前总配额</div><div class="detail-stat-val mono">' + escapeHtml(fmtNum(curTotal)) + '</div></div>' +
            '<div class="detail-stat-box"><div class="detail-stat-label">累计已消耗</div><div class="detail-stat-val mono">' + escapeHtml(fmtNum(aStu.usedTokens)) + '</div></div>' +
            '<div class="detail-stat-box"><div class="detail-stat-label">总池可用余额</div><div class="detail-stat-val mono text-primary">' + escapeHtml(fmtNum(aWStats.poolAvailable)) + '</div></div>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">设定新的总配额 (Token)<span class="required-mark">*</span></label>' +
            '<input type="number" class="form-input mono" id="adj-new-base" min="' + escapeHtml(minTotal) + '" max="' + escapeHtml(maxTotal) + '" step="1" value="' + escapeHtml(curTotal) + '" data-min-base="' + escapeHtml(minTotal) + '" data-action="adj-input-change" required>' +
            '<div class="preset-chips">' +
              '<button type="button" class="preset-chip" data-action="adj-add-delta" data-delta="500000">+50 万</button>' +
              '<button type="button" class="preset-chip" data-action="adj-add-delta" data-delta="1000000">+100 万</button>' +
              '<button type="button" class="preset-chip" id="adj-sub-500k" data-action="adj-add-delta" data-delta="-500000"' + (canSub500k ? "" : " disabled") + '>-50 万退回总池</button>' +
              '<button type="button" class="preset-chip" data-action="adj-set-val" data-val="' + escapeHtml(aCls.suggestedPerStudent) + '">设为建议基准 (' + escapeHtml(fmtCompact(aCls.suggestedPerStudent)) + ')</button>' +
            '</div>' +
            '<div class="form-hint">允许区间：<span class="mono">' + escapeHtml(fmtNum(minTotal)) + ' ~ ' + escapeHtml(fmtNum(maxTotal)) + '</span>（调增扣总池，调减退回总池）</div>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">调整说明（选填）</label>' +
            '<input type="text" class="form-input" id="adj-reason" value="' + escapeHtml(m.reason || "") + '" placeholder="例如：课程项目脚手架联调增拨配额">' +
          '</div>' +
          '<div class="form-error hidden" id="adj-error"></div>' +
        '</form>';
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="submit" form="modal-adjust-form" class="btn btn-primary">确认调整并同步总池</button>';
    } else if (m.type === "batch-alloc") {
      var bCls = getClassById(m.classId);
      var bWStats = getTeacherPoolStats(bCls.teacherId);
      var bRoster = getRoster(bCls.id);
      var selectedCount = (m.studentIds && m.studentIds.length) ? m.studentIds.length : 0;
      var bSelected = selectedCount > 0 ? m.studentIds : bRoster.map(function (s) { return s.id; });
      var baHintText = selectedCount > 0
        ? ("将已勾选的 " + selectedCount + " 名学生的配额统一对齐至该基准，差额从算力总池实发拨付（调减部分退回总池）。")
        : ("将本班全部 " + bRoster.length + " 名学生（含 0 额度新生）的配额统一对齐至该基准，差额从算力总池实发拨付（调减部分退回总池）。");
      title = "按基准批量配发额度 · " + escapeHtml(bCls.className);
      sizeCls = "modal-md";
      bodyHtml =
        '<form id="modal-batch-alloc-form" novalidate data-action="submit-batch-alloc" data-class-id="' + escapeHtml(bCls.id) + '">' +
          '<div class="notice-banner is-info">' +
            '<div>目标人数：<strong class="mono">' + bSelected.length + '</strong> 人 · 算力总池可用余额：<strong class="mono">' + escapeHtml(fmtNum(bWStats.poolAvailable)) + '</strong></div>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">统一对齐的配额基准 (Token)</label>' +
            '<input type="number" class="form-input mono" id="ba-target-base" min="1" step="1" value="' + escapeHtml(bCls.suggestedPerStudent) + '" required>' +
            '<div class="form-hint">' + escapeHtml(baHintText) + '</div>' +
          '</div>' +
          '<div class="form-error hidden" id="ba-error"></div>' +
        '</form>';
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="submit" form="modal-batch-alloc-form" class="btn btn-primary">执行批量配发</button>';
    } else if (m.type === "reward-modal") {
      var rCls = getClassById(m.classId);
      var rWStats = getTeacherPoolStats(rCls.teacherId);
      var rRoster = getRoster(rCls.id);
      var preMap = {};
      (m.studentIds || []).forEach(function (id) { preMap[id] = true; });
      var rAmount = m.amount || 200000;
      var checkedCount = Object.keys(preMap).length;

      var stuChecklist = rRoster.map(function (stu) {
        var isChk = !!preMap[stu.id];
        return (
          '<label class="checkbox-label" style="padding:5px 8px;border:1px solid var(--border);border-radius:7px;background:#fff;">' +
            '<input type="checkbox" class="reward-stu-cb" value="' + escapeHtml(stu.id) + '" data-action="reward-recalc"' + (isChk ? " checked" : "") + '>' +
            '<span>' + renderMemberNameHtml(stu) + '</span>' +
            '<span class="mono text-xs text-muted">' + escapeHtml(stu.email || "") + '</span>' +
          '</label>'
        );
      }).join("");

      title = "批量追加学生配额 · " + escapeHtml(rCls.className);
      sizeCls = "modal-lg";
      bodyHtml =
        '<form id="modal-reward-form" novalidate data-action="submit-reward" data-class-id="' + escapeHtml(rCls.id) + '">' +
          '<div class="notice-banner is-info" style="margin-bottom:14px;">' +
            '<div>追加额度从算力总池实发扣减，直接叠加到所选学生本课可用总配额，学生端立即可见。</div>' +
            '<span class="mono fw-600">总池可用 ' + escapeHtml(fmtNum(rWStats.poolAvailable)) + '</span>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">' +
              '<span>1. 选择追加对象（已选 <strong class="mono text-primary" id="rw-count">' + checkedCount + '</strong> 人）</span>' +
              '<span class="form-label-extra flex-row" style="gap:6px;">' +
                '<button type="button" class="btn btn-ghost btn-xs" data-action="reward-select-all">全选本班</button>' +
                '<button type="button" class="btn btn-ghost btn-xs" data-action="reward-select-active">勾选全部已认领</button>' +
                '<button type="button" class="btn btn-ghost btn-xs" data-action="reward-clear-all">清空</button>' +
              '</span>' +
            '</label>' +
            '<div class="flex-row" style="margin-bottom:8px;">' +
              '<input type="text" class="form-input mono" id="rw-paste-nos" placeholder="按邮箱批量勾选（逗号或空格分隔）">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="reward-apply-nos">按邮箱勾选</button>' +
            '</div>' +
            '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;max-height:150px;overflow-y:auto;padding:8px;background:var(--bg-subtle);border:1px solid var(--border);border-radius:9px;">' +
              stuChecklist +
            '</div>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-field">' +
              '<label class="form-label">2. 每人追加额度 (Token)<span class="required-mark">*</span></label>' +
              '<input type="number" class="form-input mono" id="rw-amount" min="1" step="1" value="' + escapeHtml(rAmount) + '" data-action="reward-recalc" required>' +
              '<div class="preset-chips">' +
                '<button type="button" class="preset-chip" data-action="reward-pick-amt" data-val="100000">+100,000</button>' +
                '<button type="button" class="preset-chip" data-action="reward-pick-amt" data-val="200000">+200,000</button>' +
                '<button type="button" class="preset-chip" data-action="reward-pick-amt" data-val="500000">+500,000</button>' +
              '</div>' +
            '</div>' +
            '<div class="form-field">' +
              '<label class="form-label">3. 追加说明（选填）</label>' +
              '<input type="text" class="form-input" id="rw-reason" value="' + escapeHtml(m.reason || "") + '" placeholder="例如：课程设计阶段统一增补算力（留空默认记为“教师批量追加配额”）">' +
            '</div>' +
          '</div>' +
          '<div class="calc-result-box" style="margin-bottom:0;">' +
            '<span class="calc-result-label">本次合计从算力总池扣减</span>' +
            '<span class="calc-result-total mono" id="rw-total-cost">' + escapeHtml(fmtNum(checkedCount * rAmount)) + ' Token</span>' +
          '</div>' +
          '<div class="form-error hidden" id="rw-error" style="margin-top:8px;"></div>' +
        '</form>';
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="submit" form="modal-reward-form" class="btn btn-primary">确认批量追加</button>';
    } else if (m.type === "revoke-student") {
      var vCls = getClassById(m.classId);
      var vStu = findStudentById(m.classId, m.studentId);
      title = vStu.totalQuota > 0 ? "撤回待认领配额并退回总池" : "移出班级白名单";
      sizeCls = "modal-sm";
      bodyHtml =
        '<p class="text-sm text-ink-2">学生 <strong>' + renderMemberNameHtml(vStu) + '（<span class="mono">' + escapeHtml(vStu.email || "") + '</span>）</strong>当前尚未认领激活本课额度。</p>' +
        (vStu.totalQuota > 0
          ? '<div class="notice-banner is-success" style="margin-top:12px;margin-bottom:0;"><div>撤回后，其名下未认领的 <strong class="mono">' + escapeHtml(fmtNum(vStu.totalQuota)) + ' Token</strong> 将 <strong>100% 退回算力总池</strong>。</div></div>'
          : '<p class="text-xs text-muted" style="margin-top:8px;">该生当前配额为 0，确认将其从本班名单中移出？</p>');
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        (vStu.totalQuota > 0
          ? '<button type="button" class="btn btn-secondary" data-action="confirm-revoke-student" data-mode="zero" data-class-id="' + escapeHtml(vCls.id) + '" data-student-id="' + escapeHtml(vStu.id) + '">仅撤回配额清零</button>' +
            '<button type="button" class="btn btn-danger" data-action="confirm-revoke-student" data-mode="remove" data-class-id="' + escapeHtml(vCls.id) + '" data-student-id="' + escapeHtml(vStu.id) + '">撤回并移出名单</button>'
          : '<button type="button" class="btn btn-danger" data-action="confirm-revoke-student" data-mode="remove" data-class-id="' + escapeHtml(vCls.id) + '" data-student-id="' + escapeHtml(vStu.id) + '">确认移出名单</button>');
    } else if (m.type === "pause-student") {
      var pCls = getClassById(m.classId);
      var pStu = findStudentById(m.classId, m.studentId);
      if (!pCls || !pStu) {
        title = "确认暂停本课专属 Key";
        sizeCls = "modal-sm";
        bodyHtml = '<div class="loading-state-card">未找到学生记录</div>';
        footerHtml = '<button type="button" class="btn btn-secondary" data-action="close-modal">关闭</button>';
      } else {
        title = "确认暂停本课专属 Key · " + escapeHtml(getMemberDisplayName(pStu));
        sizeCls = "modal-sm";
        bodyHtml =
          '<p class="text-sm text-ink-2">确认暂停学生 <strong>' + renderMemberNameHtml(pStu) + '（<span class="mono">' + escapeHtml(pStu.email || "") + '</span>）</strong>在「' + escapeHtml(pCls.className) + '」的专属 API Key？</p>' +
          '<div class="notice-banner is-warn" style="margin-top:12px;margin-bottom:0;">' +
            '<div>暂停后，该学生的 API Key 调用将立即返回 <code class="mono">401</code>，但已配发额度与历史用量完整保留，随时可点击「恢复」重新启用。</div>' +
          '</div>';
        footerHtml =
          '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
          '<button type="button" class="btn btn-danger" data-action="confirm-pause-student" data-class-id="' + escapeHtml(pCls.id) + '" data-student-id="' + escapeHtml(pStu.id) + '">确认暂停 Key</button>';
      }
    } else if (m.type === "student-detail") {
      var dCls = getClassById(m.classId);
      var baseStu = findStudentById(m.classId, m.studentId);
      var dStu = m.detailMember ? m.detailMember : baseStu;
      if (!dCls || !dStu) {
        title = "个人算力与用量详情";
        sizeCls = "modal-lg";
        bodyHtml = '<div class="loading-state-card">正在加载学生详情...</div>';
        footerHtml = '<button type="button" class="btn btn-primary" data-action="close-modal">关闭</button>';
      } else {
      var dMeta = getStudentStatusMeta(dStu, dCls);
      var dRem = Math.max(0, dStu.totalQuota - dStu.usedTokens);
      var dCalls = (dStu.recentCalls || []).slice(0, 6).map(function (c) {
        var statusVal = c.status !== undefined ? c.status : 200;
        return (
          '<tr>' +
            '<td class="mono text-xs">' + escapeHtml(c.time) + '</td>' +
            '<td>' + escapeHtml(c.clientApp || "API Client") + '</td>' +
            '<td class="mono text-xs">' + escapeHtml(getModelShort(c.model)) + '</td>' +
            '<td class="mono">' + escapeHtml(fmtNum(c.totalTokens)) + '</td>' +
            '<td class="mono text-xs">' + escapeHtml(statusVal) + '</td>' +
          '</tr>'
        );
      }).join("");
      var dTeacher = getTeacherById(dCls.teacherId);
      var dLedgerItems = getStudentCourseLedgerItems(dCls, dStu, dTeacher);
      var dQuotaLogsHtml = dLedgerItems.map(function (it) {
        var itDelta = Number(it.deltaTokens) || 0;
        var deltaHtml = (it.entryType === "guardrail_pause" || itDelta === 0)
          ? '<span class="mono text-muted">—</span>'
          : (itDelta > 0
            ? '<span class="mono fw-600 delta-plus">+' + escapeHtml(fmtNum(itDelta)) + '</span>'
            : '<span class="mono fw-600 delta-minus">' + escapeHtml(fmtNum(itDelta)) + '</span>');
        return (
          '<div class="rank-item">' +
            '<div>' +
              '<div class="flex-row" style="gap:6px;margin-bottom:2px;">' +
                '<span class="status-pill ' + escapeHtml(it.badgeCls || "is-info") + '">' + escapeHtml(it.typeLabel || "额度变动") + '</span>' +
                '<span class="fw-500">' + escapeHtml(it.reason || it.typeLabel || "-") + '</span>' +
              '</div>' +
              '<div class="text-xs text-muted">' + escapeHtml(it.time || "-") + (it.operator ? ' · 操作人：' + escapeHtml(it.operator) : '') + '</div>' +
            '</div>' +
            deltaHtml +
          '</div>'
        );
      }).join("");

      title = escapeHtml(getMemberDisplayName(dStu)) + "（" + escapeHtml(dStu.email || "") + "）· 个人算力与用量详情";
      sizeCls = "modal-lg";
      bodyHtml =
        (m.loadingDetail ? '<div class="notice-banner is-info" style="margin-bottom:12px;"><div>正在同步最新个人趋势与调用记录...</div></div>' : '') +
        '<div class="flex-between" style="margin-bottom:14px;">' +
          '<div class="text-sm text-muted">所属班级：<strong>' + escapeHtml(dCls.className) + '</strong> · 本课 Key：<code class="mono">' + escapeHtml(dStu.apiKeyMasked || "未认领签发") + '</code></div>' +
          '<span class="status-pill ' + escapeHtml(dMeta.clsName) + '">' + escapeHtml(dMeta.label) + '</span>' +
        '</div>' +
        '<div class="student-detail-grid">' +
          '<div class="detail-stat-box"><div class="detail-stat-label">' + (dCls.lifecycle === "archived" ? "原配发总额" : "当前总配额") + '</div><div class="detail-stat-val mono">' + escapeHtml(fmtNum(dCls.lifecycle === "archived" ? (dStu.originalTotalQuota || dStu.totalQuota) : dStu.totalQuota)) + '</div><div class="text-xs text-muted">' + (dCls.lifecycle === "archived" ? "结课已归档停用" : (dStu.status === "pending_claim" ? "待认领激活" : "课程专属配额 · 实时生效")) + '</div></div>' +
          '<div class="detail-stat-box"><div class="detail-stat-label">累计消耗 / ' + (dCls.lifecycle === "archived" ? "结课回收" : "剩余") + '</div><div class="detail-stat-val mono">' + escapeHtml(fmtNum(dStu.usedTokens)) + '</div><div class="text-xs text-muted">' + (dCls.lifecycle === "archived" ? "回收 +" + fmtNum(dStu.reclaimedQuota || 0) : "余 " + fmtNum(dRem)) + '</div></div>' +
          '<div class="detail-stat-box"><div class="detail-stat-label">今日消耗 / 累计调用</div><div class="detail-stat-val mono">' + escapeHtml(fmtNum(dStu.todayUsedTokens)) + '</div><div class="text-xs text-muted">累计调用 ' + escapeHtml(fmtNum(dStu.callCount || 0)) + ' 次</div></div>' +
        '</div>' +
        '<div class="card" style="margin-bottom:14px;">' +
          '<div class="card-header"><div class="card-title">近 14 天消耗趋势</div></div>' +
          '<div class="chart-body">' + renderTrendSvgChart(dStu.dailyTrend14d, "modal-stu-chart") + '</div>' +
        '</div>' +
        '<div class="card" style="margin-bottom:14px;">' +
          '<div class="card-header"><div class="card-title">配额变动记录 <span class="mono text-xs text-muted">(' + dLedgerItems.length + ')</span></div></div>' +
          (dQuotaLogsHtml ? '<div class="rank-list">' + dQuotaLogsHtml + '</div>' : '<div class="table-empty">暂无配额变动记录</div>') +
        '</div>' +
        '<div class="table-card">' +
          '<div class="card-header"><div class="card-title">最近 API 调用日志</div></div>' +
          '<div class="table-scroll">' +
            '<table class="data-table">' +
              '<thead><tr><th>时间</th><th>终端</th><th>模型</th><th>总计 Token</th><th>状态</th></tr></thead>' +
              '<tbody>' + (dCalls || '<tr><td colspan="5"><div class="table-empty">暂无调用记录</div></td></tr>') + '</tbody>' +
            '</table>' +
          '</div>' +
        '</div>';
      footerHtml = '<button type="button" class="btn btn-primary" data-action="close-modal">关闭</button>';
      }
    } else if (m.type === "rotate-key") {
      var rkCls = getClassById(m.classId);
      title = "重置轮换课程专属 Key · " + escapeHtml(rkCls ? rkCls.courseName : "");
      sizeCls = "modal-sm";
      bodyHtml =
        '<p class="text-sm text-ink-2">轮换后，系统将立即为该课程生成全新的 <code class="mono">sk-...</code> 专属密钥并作废旧密钥。</p>' +
        '<div class="notice-banner is-warn" style="margin-top:12px;">' +
          '<div>旧密钥在 IDE / CLI / 脚本中将立即失效（返回 <code class="mono">401</code>），轮换后需手动替换为新 Key。</div>' +
        '</div>' +
        '<p class="text-xs text-muted" style="margin-top:8px;">注意：轮换仅更新鉴权凭证，您的历史已消耗额度与剩余可用额度保持不变。</p>';
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="button" class="btn btn-primary" data-action="confirm-rotate-key" data-class-id="' + escapeHtml(m.classId) + '" data-student-id="' + escapeHtml(m.studentId) + '">确认轮换新 Key</button>';
    } else if (m.type === "student-claim-modal") {
      var sUser = getCurrentStudentUser();
      title = "输入 6 位班级码认领课程";
      sizeCls = "modal-md";
      bodyHtml =
        '<form id="modal-stu-claim-form" novalidate data-action="submit-student-claim-code">' +
          '<div class="notice-banner is-info" style="margin-bottom:14px;">' +
            '<div>当前登录身份：<strong>' + escapeHtml(sUser.name) + '</strong> · <span class="mono">' + escapeHtml(sUser.email || "") + '</span>（仅匹配本班邮箱名单，严防冒领）</div>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label">6 位班级认领码<span class="required-mark">*</span></label>' +
            '<input type="text" class="form-input mono" id="sc-claim-code" value="' + escapeHtml(m.claimCode || "") + '" placeholder="例如：SE2401" style="text-transform:uppercase;letter-spacing:0.06em;" required>' +
            '<div class="form-hint">请输入任课教师发群的 6 位班级认领码，系统将核验该班名单中是否包含「' + escapeHtml(sUser.email || "") + '」。</div>' +
          '</div>' +
          '<div class="form-error hidden" id="sc-error"></div>' +
        '</form>';
      footerHtml =
        '<button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>' +
        '<button type="submit" form="modal-stu-claim-form" class="btn btn-primary">核验白名单并激活专属 Key</button>';
    }

    root.innerHTML =
      '<div class="modal-backdrop" data-action="backdrop-close">' +
        '<div class="modal-panel ' + sizeCls + '" role="dialog" aria-modal="true">' +
          '<div class="modal-header">' +
            '<h3 class="modal-title">' + title + '</h3>' +
            '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭弹窗">×</button>' +
          '</div>' +
          '<div class="modal-body">' + bodyHtml + '</div>' +
          '<div class="modal-footer">' + footerHtml + '</div>' +
        '</div>' +
      '</div>';
  }

  /* ========================================================================
     主渲染调度
     ======================================================================== */
  function renderApp() {
    var searchEl = document.getElementById("roster-search-input");
    var wasSearchFocused = searchEl && document.activeElement === searchEl;
    var selStart = wasSearchFocused ? searchEl.selectionStart : null;

    renderTopbar();

    var appRoot = document.getElementById("app-root");
    if (!IS_PROTO_DEBUG && realState.booting) {
      appRoot.innerHTML =
        '<div class="auth-shell">' +
          '<div class="auth-center">' +
            '<div class="loading-state-card" style="min-width:320px;">正在连接课程算力管理平台...</div>' +
          '</div>' +
        '</div>';
      renderModal();
      return;
    }

    if (state.roleMode === "student") {
      appRoot.innerHTML = renderStudentConsole();
    } else if (state.authView) {
      appRoot.innerHTML = renderTeacherAuthPage();
    } else {
      appRoot.innerHTML = renderTeacherLayout();
    }

    renderModal();

    if (wasSearchFocused) {
      var nextSearch = document.getElementById("roster-search-input");
      if (nextSearch) {
        nextSearch.focus();
        if (selStart !== null) {
          try {
            nextSearch.setSelectionRange(selStart, selStart);
          } catch (e) {}
        }
      }
    }
  }

  /* ========================================================================
     业务动作（支持真实后端与 ?proto_debug=1 原型模式）
     ======================================================================== */
  function approveApplicationById(appId) {
    if (!IS_PROTO_DEBUG) {
      tpRequest("/api/tp/v1/teacher/pool/applications/" + encodeURIComponent(appId) + "/demo-approve", {
        method: "POST",
        role: "teacher",
        body: {}
      }).then(function () {
        return loadTeacherBootstrap();
      }).then(function () {
        showToast("审批通过！申请额度已入账您的算力总池", "success");
        renderApp();
      }).catch(function (err) {
        showToast(err.message || "审批失败", "error");
      });
      return;
    }

    var app = null;
    for (var i = 0; i < db.quotaApplications.length; i++) {
      if (db.quotaApplications[i].id === appId) {
        app = db.quotaApplications[i];
        break;
      }
    }
    if (!app || app.status !== "pending") return;

    app.status = "approved";
    app.approvedAt = nowMinuteStr();
    var teacher = getTeacherById(app.teacherId);
    if (teacher) {
      teacher.walletGrantedTotal = (Number(teacher.walletGrantedTotal) || 0) + (Number(app.requestedTokens) || 0);
    }

    appendLedgerLog({
      teacherId: app.teacherId,
      type: "wallet_approved",
      classId: null,
      className: "算力总池",
      targetSummary: "总池扩容审批入账（" + app.id + "）",
      deltaTokens: Number(app.requestedTokens) || 0,
      operator: "平台审核",
      note: app.reason + " · 总池入账 +" + fmtNum(app.requestedTokens) + " Token"
    });

    showToast("审批通过！+" + fmtNum(app.requestedTokens) + " Token 已直接入账您的算力总池", "success");
    renderApp();
  }

  function settleClassById(clsId) {
    if (!IS_PROTO_DEBUG) {
      tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(clsId) + "/archive-settle", {
        method: "POST",
        role: "teacher",
        body: { requestId: makeRequestId() }
      }).then(function (res) {
        state.modal = null;
        state.selectedStudentIds = {};
        state.rosterFilter = "all";
        return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(clsId)]).then(function () {
          var rawRec = res && (res.reclaimedTotal !== undefined ? res.reclaimedTotal : res.reclaimedTokens);
          var reclaimed = rawRec !== undefined && rawRec !== null ? Number(rawRec) : null;
          showToast(
            reclaimed !== null
              ? "结课归档成功！已停用全班 Key 并回收 +" + fmtNum(reclaimed) + " Token 至算力总池"
              : "结课归档成功！未消耗余量已全部回收至算力总池",
            "success"
          );
          renderApp();
        });
      }).catch(function (err) {
        showToast(err.message || "结课归档失败", "error");
      });
      return;
    }

    var cls = getClassById(clsId);
    if (!cls || cls.lifecycle === "archived") return;

    var roster = getRoster(cls.id);
    var allocated = 0;
    var used = 0;
    roster.forEach(function (stu) {
      var orig = Number(stu.totalQuota) || 0;
      var u = Number(stu.usedTokens) || 0;
      allocated += orig;
      used += u;
      stu.originalTotalQuota = orig;
      stu.reclaimedQuota = Math.max(0, orig - u);
      stu.totalQuota = u;
      stu.todayUsedTokens = 0;
      stu.status = "archived";
    });

    var reclaimed = Math.max(0, allocated - used);
    cls.lifecycle = "archived";
    cls.archivedAt = nowMinuteStr();
    cls.originalAllocatedBeforeArchive = allocated;
    cls.reclaimedOnArchive = reclaimed;

    appendLedgerLog({
      teacherId: cls.teacherId,
      type: "class_settle_reclaim",
      classId: cls.id,
      className: cls.className,
      targetSummary: "结课归档余量回收（" + roster.length + " 人 · 停用 Key）",
      deltaTokens: reclaimed,
      operator: getCurrentTeacher().name,
      note: cls.courseName + "结课：原拨 " + fmtNum(allocated) + "，实际消耗 " + fmtNum(used) + "，未消耗余量 +" + fmtNum(reclaimed) + " 全额回收到总池"
    });

    state.modal = null;
    state.selectedStudentIds = {};
    state.rosterFilter = "all";
    showToast("结课归档成功！已停用全班 Key 并回收 +" + fmtNum(reclaimed) + " Token 至算力总池", "success");
    renderApp();
  }

  function submitStudentClaimRequest(claimCode, errEl, isModal) {
    var codeClean = (claimCode || "").trim().toUpperCase();
    if (!codeClean) {
      if (errEl) {
        errEl.textContent = "请输入 6 位班级认领码";
        errEl.classList.remove("hidden");
      } else {
        showToast("请输入 6 位班级认领码", "error");
      }
      return;
    }

    if (!IS_PROTO_DEBUG) {
      tpRequest("/api/tp/v1/student/claim", {
        method: "POST",
        role: "student",
        body: { claimCode: codeClean, requestId: makeRequestId() }
      }).then(function (res) {
        var cid = res.classId;
        if (res.initialPlainKey && cid) {
          state.studentState.ephemeralPlainKeyByClassId[cid] = res.initialPlainKey;
          state.studentState.revealedKeyClassIds[cid] = true;
          state.studentState.expandedSnippetClassIds[cid] = true;
        }
        if (isModal) state.modal = null;
        if (cid) {
          state.studentState.selectedCourseId = cid;
        }
        state.studentState.viewMode = "course";
        state.studentState.courseTab = "logs";
        return loadStudentBootstrap();
      }).then(function () {
        showToast("核验通过！已为您激活课程专属 API Key", "success");
        renderApp();
      }).catch(function (err) {
        var msg = err.message || "认领失败，请核对班级认领码";
        if (errEl) {
          errEl.textContent = msg;
          errEl.classList.remove("hidden");
        } else {
          showToast(msg, "error");
        }
      });
      return;
    }

    var curUser = getCurrentStudentUser();
    var targetCls = null;
    for (var ci = 0; ci < db.classes.length; ci++) {
      if (db.classes[ci].claimCode.toUpperCase() === codeClean) {
        targetCls = db.classes[ci];
        break;
      }
    }
    if (!targetCls) {
      if (errEl) {
        errEl.textContent = "未找到班级认领码「" + codeClean + "」，请向任课教师核实";
        errEl.classList.remove("hidden");
      }
      return;
    }
    if (targetCls.lifecycle === "archived") {
      if (errEl) {
        errEl.textContent = "「" + targetCls.className + "」已结课归档，无法新认领";
        errEl.classList.remove("hidden");
      }
      return;
    }
    var matchedStu = getRoster(targetCls.id).filter(function (s) {
      return s.email && curUser.email && s.email.toLowerCase() === curUser.email.toLowerCase();
    })[0];
    if (!matchedStu) {
      if (errEl) {
        errEl.textContent = "邮箱核验未通过：该班级名单中不包含当前登录邮箱「" + (curUser.email || "") + "」，严禁冒领！";
        errEl.classList.remove("hidden");
      }
      return;
    }
    if (matchedStu.status !== "pending_claim") {
      if (isModal) state.modal = null;
      state.studentState.selectedCourseId = targetCls.id;
      state.studentState.viewMode = "course";
      showToast("您已认领过「" + targetCls.courseName + "」的专属 Key，已为您定位该课程", "info");
      renderApp();
      return;
    }
    var keys = generateDemoApiKey(targetCls.claimCode);
    matchedStu.status = "active";
    matchedStu.claimedAt = nowMinuteStr();
    matchedStu.apiKeyPlain = keys.plain;
    matchedStu.apiKeyMasked = keys.masked;

    if (isModal) state.modal = null;
    state.studentState.selectedCourseId = targetCls.id;
    state.studentState.viewMode = "course";
    state.studentState.courseTab = "logs";
    state.studentState.revealedKeyClassIds[targetCls.id] = true;
    state.studentState.expandedSnippetClassIds[targetCls.id] = true;
    showToast("核验通过！已为您签发「" + targetCls.courseName + "」专属 API Key", "success");
    renderApp();
  }

  function activatePendingCourseForUser(clsId, enteredCode) {
    if (!IS_PROTO_DEBUG) {
      submitStudentClaimRequest(enteredCode, null, false);
      return;
    }

    var user = getCurrentStudentUser();
    var cls = getClassById(clsId);
    if (!user || !cls) return;

    if (cls.lifecycle === "archived") {
      showToast("该课程已结课归档，无法认领激活", "warn");
      return;
    }

    var codeClean = (enteredCode || "").trim().toUpperCase();
    if (codeClean !== cls.claimCode.toUpperCase()) {
      showToast("班级认领码不正确，请核对任课教师下发的 6 位认领码「" + cls.claimCode + "」", "error");
      return;
    }

    var stu = getRoster(cls.id).filter(function (s) {
      return s.email && user.email && s.email.toLowerCase() === user.email.toLowerCase();
    })[0];
    if (!stu) {
      showToast("名单校验未通过：未匹配到您的注册邮箱", "error");
      return;
    }

    if (stu.status === "pending_claim") {
      var keys = generateDemoApiKey(cls.claimCode);
      stu.status = "active";
      stu.claimedAt = nowMinuteStr();
      stu.apiKeyPlain = keys.plain;
      stu.apiKeyMasked = keys.masked;
      state.studentState.selectedCourseId = cls.id;
      state.studentState.viewMode = "course";
      state.studentState.courseTab = "logs";
      state.studentState.revealedKeyClassIds[cls.id] = true;
      state.studentState.expandedSnippetClassIds[cls.id] = true;
      showToast("激活成功！已签发「" + cls.courseName + "」专属 API Key（额度 " + fmtNum(stu.totalQuota) + "）", "success");
    } else {
      showToast("该课程已完成认领激活", "info");
    }
    renderApp();
  }

  function simulateStudentApiCall(targetClassId) {
    if (!IS_PROTO_DEBUG) return;
    var user = getCurrentStudentUser();
    var records = getStudentCourseRecords(user);
    var rec = records.activeClaimed.filter(function (r) { return r.cls.id === targetClassId; })[0];
    if (!rec) {
      showToast("仅开课中且状态正常的课程可发起 API 调用", "warn");
      return;
    }
    var cls = rec.cls;
    var stu = rec.stu;

    if (cls.lifecycle === "archived" || stu.status === "archived") {
      showToast("该课程已结课归档，专属 Key 已停用", "error");
      return;
    }
    if (stu.status === "paused") {
      showToast("「" + cls.courseName + "」专属 Key 已被任课教师暂停，无法发起调用", "error");
      return;
    }
    var remaining = Math.max(0, stu.totalQuota - stu.usedTokens);
    if (remaining <= 0) {
      showToast("「" + cls.courseName + "」可用额度为 0 或已耗尽，请联系任课教师从总池拨款", "error");
      return;
    }

    var models = (cls.allowedModels && cls.allowedModels.length) ? cls.allowedModels : ["deepseek-flash"];
    var model = models[stu.callCount % models.length];
    var apps = ["DeepSeek Harness", "Cursor", "Codex", "Claude Code"];
    var clientApp = apps[stu.callCount % apps.length];

    var rawPrompt = 3600 + Math.floor(Math.random() * 4200);
    var rawComp = 1800 + Math.floor(Math.random() * 2600);
    var cap = remaining;
    var totalTokens = rawPrompt + rawComp;
    if (totalTokens > cap) {
      totalTokens = cap;
      rawPrompt = Math.floor(totalTokens * 0.62);
      rawComp = totalTokens - rawPrompt;
    }

    stu.usedTokens += totalTokens;
    stu.todayUsedTokens += totalTokens;
    stu.promptTokensTotal += rawPrompt;
    stu.completionTokensTotal += rawComp;
    stu.callCount += 1;
    stu.lastCallAt = nowMinuteStr();
    if (!stu.modelUsage) stu.modelUsage = {};
    stu.modelUsage[model] = (Number(stu.modelUsage[model]) || 0) + totalTokens;

    if (!stu.dailyTrend14d || stu.dailyTrend14d.length < 14) {
      stu.dailyTrend14d = buildZeroTrend14d();
    }
    var lastStuDay = stu.dailyTrend14d[stu.dailyTrend14d.length - 1];
    lastStuDay.prompt += rawPrompt;
    lastStuDay.completion += rawComp;
    lastStuDay.total += totalTokens;

    if (!stu.recentCalls) stu.recentCalls = [];
    stu.recentCalls.unshift({
      id: "call_sim_" + Date.now(),
      time: nowSecondStr(),
      model: model,
      clientApp: clientApp,
      promptTokens: rawPrompt,
      completionTokens: rawComp,
      totalTokens: totalTokens,
      latencyMs: 920 + Math.floor(Math.random() * 1100),
      status: 200
    });

    if (!db.classDailyTrend14d[cls.id] || db.classDailyTrend14d[cls.id].length < 14) {
      db.classDailyTrend14d[cls.id] = buildZeroClassTrend14d();
    }
    var clsLastDay = db.classDailyTrend14d[cls.id][db.classDailyTrend14d[cls.id].length - 1];
    clsLastDay.prompt += rawPrompt;
    clsLastDay.completion += rawComp;
    clsLastDay.total += totalTokens;
    clsLastDay.calls += 1;
    clsLastDay.activeStudents = getRoster(cls.id).filter(function (s) {
      var d = s.dailyTrend14d && s.dailyTrend14d[s.dailyTrend14d.length - 1];
      return d && d.total > 0;
    }).length;

    showToast("「" + cls.courseName + "」Key 调用成功（" + getModelShort(model) + " · +" + fmtNum(totalTokens) + " Token）", "success");
    renderApp();
  }

  function updateRewardModalTotal() {
    var amt = toInt(document.getElementById("rw-amount") ? document.getElementById("rw-amount").value : 0, 0);
    var cbs = document.querySelectorAll(".reward-stu-cb:checked");
    var cnt = cbs.length;
    var cntEl = document.getElementById("rw-count");
    var totalEl = document.getElementById("rw-total-cost");
    if (cntEl) cntEl.textContent = String(cnt);
    if (totalEl) totalEl.textContent = fmtNum(cnt * amt) + " Token";
  }

  function switchRealRole(targetRole) {
    state.roleMode = targetRole;
    state.modal = null;
    if (targetRole === "student") {
      state.studentState.revealedKeyClassIds = {};
    }
    saveActiveRole(targetRole);
    var tok = getStoredToken(targetRole);
    if (!tok) {
      if (targetRole === "teacher") state.authView = true;
      else state.studentState.authView = true;
      renderApp();
      return;
    }
    realState.booting = true;
    renderApp();
    var p = targetRole === "teacher"
      ? loadTeacherBootstrap().then(function () {
          if (state.openedClassId) {
            return loadTeacherClassDetail(state.openedClassId).catch(function () {});
          }
        })
      : loadStudentBootstrap();
    p.catch(function () {
      clearStoredToken(targetRole);
      if (targetRole === "teacher") state.authView = true;
      else state.studentState.authView = true;
    }).finally(function () {
      realState.booting = false;
      renderApp();
    });
  }

  function handleActionClick(actionEl, e) {
    var action = actionEl.getAttribute("data-action");
    if (!action) return;

    if (action === "backdrop-close") {
      if (e.target === actionEl) {
        state.modal = null;
        renderModal();
      }
      return;
    }

    if (action === "close-modal") {
      state.modal = null;
      renderModal();
      return;
    }

    if (action === "switch-role") {
      var targetRole = actionEl.getAttribute("data-role");
      if (!IS_PROTO_DEBUG) {
        switchRealRole(targetRole);
        return;
      }
      state.roleMode = targetRole;
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "toggle-immersive") {
      state.immersive = !state.immersive;
      renderTopbar();
      return;
    }

    /* 教师端交互 */
    if (action === "send-otp-code") {
      if (IS_PROTO_DEBUG) return;
      var otpPurpose = actionEl.getAttribute("data-purpose") || "";
      if (!otpPurpose) return;
      var isStuOtp = otpPurpose.indexOf("student_") === 0;
      if (isStuOtp) syncStudentAuthInputs();
      else syncTeacherAuthInputs();

      var otpSt = getOtpState(otpPurpose);
      if (otpSt.sending || otpSt.secondsLeft > 0) return;

      var otpPayload = { purpose: otpPurpose };
      var otpErrMsg = "";

      if (otpPurpose === "teacher_register") {
        if (!state.authForm.regEmail) otpErrMsg = "请先填写注册邮箱";
        else otpPayload.email = state.authForm.regEmail;
      } else if (otpPurpose === "teacher_reset") {
        if (!state.authForm.resetEmail) otpErrMsg = "请先填写注册教学邮箱";
        else otpPayload.email = state.authForm.resetEmail;
      } else if (otpPurpose === "student_register") {
        var sf = state.studentState.authForm;
        if (!sf.regEmail || !isValidAuthEmail(sf.regEmail)) {
          otpErrMsg = "请先填写有效的注册邮箱";
        } else {
          otpPayload.email = sf.regEmail;
          if (sf.regName) otpPayload.name = sf.regName;
        }
      } else if (otpPurpose === "student_reset") {
        var stuResetEmail = state.studentState.authForm.resetIdentity;
        if (!stuResetEmail) {
          otpErrMsg = "请先填写注册邮箱";
        } else if (!isValidAuthEmail(stuResetEmail)) {
          otpErrMsg = "请输入有效的注册邮箱";
        } else {
          otpPayload.email = stuResetEmail;
          otpPayload.identity = stuResetEmail;
        }
      } else {
        return;
      }

      if (otpErrMsg) {
        if (isStuOtp) state.studentState.authForm.error = otpErrMsg;
        else state.authForm.error = otpErrMsg;
        showToast(otpErrMsg, "warn");
        renderApp();
        return;
      }

      if (isStuOtp) state.studentState.authForm.error = "";
      else state.authForm.error = "";
      var existingAuthErr = document.querySelector(".auth-card .form-error");
      if (existingAuthErr) existingAuthErr.remove();

      otpSt.sending = true;
      updateOtpButtonDom(otpPurpose);
      tpRequest("/api/tp/v1/auth/send-code", {
        method: "POST",
        auth: false,
        role: isStuOtp ? "student" : "teacher",
        body: otpPayload
      }).then(function (res) {
        otpSt.sending = false;
        startOtpCountdown(otpPurpose, (res && res.cooldownSeconds) || 60);
        var masked = (res && res.maskedEmail) || otpPayload.email || "";
        var toastMsg = (otpPurpose === "teacher_reset" || otpPurpose === "student_reset")
          ? "验证码已发送至绑定邮箱 " + masked
          : "验证码已发送至 " + masked;
        showToast(toastMsg, "success");
      }).catch(function (err) {
        otpSt.sending = false;
        if (err && err.data && Number(err.data.cooldownSeconds) > 0) {
          startOtpCountdown(otpPurpose, Number(err.data.cooldownSeconds));
        } else {
          updateOtpButtonDom(otpPurpose);
        }
        var errMsg = (err && err.message) || "发送验证码失败";
        if (isStuOtp) state.studentState.authForm.error = errMsg;
        else state.authForm.error = errMsg;
        showToast(errMsg, "error");
        renderApp();
      });
      return;
    }

    if (action === "switch-auth-tab") {
      syncTeacherAuthInputs();
      state.authTab = actionEl.getAttribute("data-tab");
      state.authForm.error = "";
      renderApp();
      return;
    }

    if (action === "open-teacher-reset") {
      if (IS_PROTO_DEBUG) return;
      syncTeacherAuthInputs();
      if (state.authForm.email && !state.authForm.resetEmail) {
        state.authForm.resetEmail = state.authForm.email;
      }
      state.authTab = "reset";
      state.authForm.error = "";
      renderApp();
      return;
    }

    if (action === "back-teacher-login") {
      syncTeacherAuthInputs();
      state.authTab = "login";
      state.authForm.error = "";
      renderApp();
      return;
    }

    if (action === "quick-login-teacher") {
      if (!IS_PROTO_DEBUG) return;
      state.currentTeacherId = actionEl.getAttribute("data-teacher-id");
      state.authView = false;
      state.teacherNav = "classes";
      state.openedClassId = null;
      state.selectedStudentIds = {};
      showToast("已登录为 " + getCurrentTeacher().name, "success");
      renderApp();
      return;
    }

    if (action === "open-teacher-auth") {
      state.authView = true;
      state.authTab = "register";
      renderApp();
      return;
    }

    if (action === "teacher-logout") {
      tpRequest("/api/tp/v1/logout", { method: "POST", role: "teacher", body: {}, silentAuthError: true })
        .catch(function () { return {}; })
        .finally(function () {
          clearStoredToken("teacher");
          realState.teacher = null;
          realState.classes = [];
          realState.ledgerLogs = [];
          realState.quotaApplications = [];
          realState.classDetailsById = {};
          state.openedClassId = null;
          state.selectedStudentIds = {};
          state.authView = true;
          state.authTab = "login";
          state.authForm.error = "";
          showToast("已退出教师端登录", "info");
          renderApp();
        });
      return;
    }

    if (action === "nav-classes") {
      state.teacherNav = "classes";
      state.openedClassId = null;
      state.selectedStudentIds = {};
      renderApp();
      if (!IS_PROTO_DEBUG) {
        loadTeacherBootstrap().then(function () { renderApp(); }).catch(function () {});
      }
      return;
    }

    if (action === "nav-pool") {
      state.teacherNav = "pool";
      state.selectedStudentIds = {};
      renderApp();
      if (!IS_PROTO_DEBUG) {
        loadTeacherBootstrap().then(function () { renderApp(); }).catch(function () {});
      }
      return;
    }

    if (action === "filter-class-list") {
      state.classListFilter = actionEl.getAttribute("data-filter");
      renderApp();
      return;
    }

    if (action === "back-to-classes") {
      state.teacherNav = "classes";
      state.openedClassId = null;
      state.selectedStudentIds = {};
      renderApp();
      if (!IS_PROTO_DEBUG) {
        loadTeacherBootstrap().then(function () { renderApp(); }).catch(function () {});
      }
      return;
    }

    if (action === "open-class-workspace" || action === "open-class-analytics") {
      var targetCid = actionEl.getAttribute("data-class-id");
      state.teacherNav = "classes";
      state.openedClassId = targetCid;
      state.classTab = action === "open-class-analytics" ? "analytics" : "roster";
      if (action === "open-class-workspace") {
        state.rosterFilter = "all";
        state.rosterSearch = "";
        state.selectedStudentIds = {};
      }
      renderApp();
      if (!IS_PROTO_DEBUG && targetCid) {
        Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(targetCid)]).then(function () {
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "加载班级详情失败", "error");
        });
      }
      return;
    }

    if (action === "refresh-teacher-class") {
      var refClassId = actionEl.getAttribute("data-class-id") || state.openedClassId;
      if (!IS_PROTO_DEBUG) {
        Promise.all([
          loadTeacherBootstrap(),
          refClassId ? loadTeacherClassDetail(refClassId) : Promise.resolve(null)
        ]).then(function () {
          showToast("已刷新实时数据", "success");
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "刷新失败", "error");
        });
      } else {
        showToast("已刷新当前数据", "success");
        renderApp();
      }
      return;
    }

    if (action === "refresh-teacher-pool") {
      if (!IS_PROTO_DEBUG) {
        loadTeacherBootstrap().then(function () {
          showToast("已刷新总池实时数据", "success");
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "刷新失败", "error");
        });
      } else {
        showToast("已刷新总池数据", "success");
        renderApp();
      }
      return;
    }

    if (action === "switch-class-tab") {
      state.classTab = actionEl.getAttribute("data-tab");
      renderApp();
      return;
    }

    if (action === "filter-roster") {
      state.rosterFilter = actionEl.getAttribute("data-filter");
      state.selectedStudentIds = {};
      renderApp();
      return;
    }

    if (action === "clear-selection") {
      state.selectedStudentIds = {};
      renderApp();
      return;
    }

    if (action === "copy-text") {
      copyToClipboard(actionEl.getAttribute("data-text") || "", actionEl.getAttribute("data-msg") || "已复制到剪贴板");
      return;
    }

    if (action === "open-create-class") {
      state.modal = { type: "create-class" };
      renderModal();
      return;
    }

    if (action === "open-quota-applications") {
      state.modal = { type: "quota-applications" };
      renderModal();
      return;
    }

    if (action === "open-apply-quota") {
      state.modal = { type: "apply-quota", requestedTokens: 100000000 };
      renderModal();
      return;
    }

    if (action === "aq-pick-amount") {
      var aqInput = document.getElementById("aq-requested-tokens");
      if (aqInput) aqInput.value = toInt(actionEl.getAttribute("data-val"), 100000000);
      return;
    }

    if (action === "open-settle-class") {
      state.modal = { type: "settle-class", classId: actionEl.getAttribute("data-class-id") || state.openedClassId };
      renderModal();
      return;
    }

    if (action === "submit-settle-class") {
      settleClassById(actionEl.getAttribute("data-class-id"));
      return;
    }

    if (action === "open-import-students") {
      state.modal = { type: "import-students", classId: state.openedClassId };
      renderModal();
      return;
    }

    if (action === "fill-import-demo") {
      var ta = document.getElementById("imp-lines");
      if (ta) ta.value = "wangzixuan@bjtu.edu.cn,王梓轩\nlinsiyu@163.com,林思语";
      return;
    }

    if (action === "open-adjust-quota") {
      state.modal = {
        type: "adjust-quota",
        classId: actionEl.getAttribute("data-class-id"),
        studentId: actionEl.getAttribute("data-student-id")
      };
      renderModal();
      return;
    }

    if (action === "adj-add-delta") {
      var adjInput = document.getElementById("adj-new-base");
      if (adjInput) {
        var minB = toInt(adjInput.getAttribute("data-min-base"), 0);
        var nextVal = Math.max(minB, toInt(adjInput.value, 0) + toInt(actionEl.getAttribute("data-delta"), 0));
        adjInput.value = nextVal;
        var subChip = document.getElementById("adj-sub-500k");
        if (subChip) subChip.disabled = (nextVal - 500000) < minB;
      }
      return;
    }

    if (action === "adj-set-val") {
      var adjSet = document.getElementById("adj-new-base");
      if (adjSet) {
        var minB2 = toInt(adjSet.getAttribute("data-min-base"), 0);
        var setVal = Math.max(minB2, toInt(actionEl.getAttribute("data-val"), 0));
        adjSet.value = setVal;
        var subChip2 = document.getElementById("adj-sub-500k");
        if (subChip2) subChip2.disabled = (setVal - 500000) < minB2;
      }
      return;
    }

    if (action === "open-batch-alloc") {
      var useSel = actionEl.getAttribute("data-from-selection") === "1";
      var selIds = useSel
        ? Object.keys(state.selectedStudentIds).filter(function (id) { return state.selectedStudentIds[id]; })
        : [];
      state.modal = { type: "batch-alloc", classId: state.openedClassId, studentIds: selIds };
      renderModal();
      return;
    }

    if (action === "open-reward-modal") {
      var rCid = actionEl.getAttribute("data-class-id") || state.openedClassId;
      var rSingle = actionEl.getAttribute("data-student-id");
      var preIds = rSingle
        ? [rSingle]
        : Object.keys(state.selectedStudentIds).filter(function (id) {
            return state.selectedStudentIds[id] && findStudentById(rCid, id);
          });
      state.modal = { type: "reward-modal", classId: rCid, studentIds: preIds, amount: 200000 };
      renderModal();
      return;
    }

    if (action === "reward-select-all") {
      document.querySelectorAll(".reward-stu-cb").forEach(function (cb) {
        cb.checked = true;
      });
      updateRewardModalTotal();
      return;
    }

    if (action === "reward-select-active") {
      var rClsId = state.modal && state.modal.classId;
      document.querySelectorAll(".reward-stu-cb").forEach(function (cb) {
        var s = findStudentById(rClsId, cb.value);
        if (s && s.status === "active") cb.checked = true;
      });
      updateRewardModalTotal();
      return;
    }

    if (action === "reward-clear-all") {
      document.querySelectorAll(".reward-stu-cb").forEach(function (cb) {
        cb.checked = false;
      });
      updateRewardModalTotal();
      return;
    }

    if (action === "reward-apply-nos") {
      var rClsId2 = state.modal && state.modal.classId;
      var pasteEl = document.getElementById("rw-paste-nos");
      var emails = (pasteEl ? pasteEl.value : "").split(/[,，\s]+/).map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean);
      if (emails.length === 0) {
        showToast("请输入要勾选的邮箱", "warn");
        return;
      }
      var emailSet = {};
      emails.forEach(function (em) { emailSet[em] = true; });
      var matchedCnt = 0;
      document.querySelectorAll(".reward-stu-cb").forEach(function (cb) {
        var s = findStudentById(rClsId2, cb.value);
        if (s && s.email && emailSet[String(s.email).toLowerCase()]) {
          cb.checked = true;
          matchedCnt += 1;
        }
      });
      updateRewardModalTotal();
      showToast("已按邮箱匹配勾选 " + matchedCnt + " 名学生", matchedCnt > 0 ? "success" : "warn");
      return;
    }

    if (action === "reward-pick-amt") {
      var amtInput = document.getElementById("rw-amount");
      if (amtInput) amtInput.value = toInt(actionEl.getAttribute("data-val"), 100000);
      updateRewardModalTotal();
      return;
    }

    if (action === "open-revoke-student") {
      state.modal = {
        type: "revoke-student",
        classId: actionEl.getAttribute("data-class-id"),
        studentId: actionEl.getAttribute("data-student-id")
      };
      renderModal();
      return;
    }

    if (action === "confirm-revoke-student") {
      var revCid = actionEl.getAttribute("data-class-id");
      var revSid = actionEl.getAttribute("data-student-id");
      var revMode = actionEl.getAttribute("data-mode");
      var revCls = getClassById(revCid);
      var revStu = findStudentById(revCid, revSid);
      if (!revCls || !revStu || revStu.status !== "pending_claim") return;

      if (!IS_PROTO_DEBUG) {
        tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(revCid) + "/members/" + encodeURIComponent(revSid) + "/reclaim-unclaimed", {
          method: "POST",
          role: "teacher",
          body: { mode: revMode, requestId: makeRequestId() }
        }).then(function () {
          state.modal = null;
          if (revMode === "remove") delete state.selectedStudentIds[revSid];
          return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(revCid)]);
        }).then(function () {
          showToast(revMode === "remove" ? "已移出学生并退回未认领配额至总池" : "已撤回配额并退回算力总池", "success");
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "撤回配额失败", "error");
        });
        return;
      }

      var refundAmt = Number(revStu.totalQuota) || 0;
      if (refundAmt > 0) {
        appendLedgerLog({
          teacherId: revCls.teacherId,
          type: "quota_refund",
          classId: revCls.id,
          className: revCls.className,
          targetSummary: getMemberDisplayName(revStu) + "（" + (revStu.email || "") + " · 待认领撤回）",
          deltaTokens: refundAmt,
          operator: getCurrentTeacher().name,
          note: (revMode === "remove" ? "撤回配额并移出名单，" : "撤回配额并保留名单，") + "退回算力总池 +" + fmtNum(refundAmt)
        });
      }

      if (revMode === "remove") {
        var roster = getRoster(revCid);
        db.rosterByClass[revCid] = roster.filter(function (s) { return s.id !== revSid; });
        delete state.selectedStudentIds[revSid];
        showToast("已移出「" + revStu.name + "」" + (refundAmt > 0 ? "并将 " + fmtNum(refundAmt) + " Token 退回算力总池" : ""), "success");
      } else {
        revStu.baseQuota = 0;
        revStu.rewardQuotaTotal = 0;
        revStu.totalQuota = 0;
        revStu.rewardRecords = [];
        showToast("已撤回「" + revStu.name + "」配额并全额退回算力总池 +" + fmtNum(refundAmt) + " Token", "success");
      }
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "open-student-detail") {
      var dCid = actionEl.getAttribute("data-class-id");
      var dSid = actionEl.getAttribute("data-student-id");
      state.modal = {
        type: "student-detail",
        classId: dCid,
        studentId: dSid,
        loadingDetail: !IS_PROTO_DEBUG,
        detailMember: null
      };
      renderModal();
      if (!IS_PROTO_DEBUG && dCid && dSid) {
        tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(dCid) + "/members/" + encodeURIComponent(dSid), {
          role: "teacher"
        }).then(function (res) {
          var rawM = res.member || res.stu || res;
          var merged = normalizeMemberObj(rawM, dCid);
          if (merged) {
            if (Array.isArray(res.dailyTrend14d)) merged.dailyTrend14d = normalizeTrend14d(res.dailyTrend14d);
            if (Array.isArray(res.rewardRecords)) merged.rewardRecords = res.rewardRecords;
            if (Array.isArray(res.quotaAdjustments)) merged.quotaAdjustments = res.quotaAdjustments;
            if (Array.isArray(res.quotaLogs)) merged.quotaLogs = res.quotaLogs;
            if (Array.isArray(res.recentCalls)) merged.recentCalls = res.recentCalls;
            if (res.modelUsage) merged.modelUsage = normalizeModelUsage(res.modelUsage);
            if (res.promptTokensTotal !== undefined) merged.promptTokensTotal = Number(res.promptTokensTotal) || 0;
            if (res.completionTokensTotal !== undefined) merged.completionTokensTotal = Number(res.completionTokensTotal) || 0;
            if (res.callCount !== undefined) merged.callCount = Number(res.callCount) || 0;
          }
          if (state.modal && state.modal.type === "student-detail" && state.modal.studentId === dSid) {
            state.modal.loadingDetail = false;
            state.modal.detailMember = merged;
            renderModal();
          }
        }).catch(function (err) {
          if (state.modal && state.modal.type === "student-detail") {
            state.modal.loadingDetail = false;
            renderModal();
          }
          showToast(err.message || "加载学生详情失败", "error");
        });
      }
      return;
    }

    if (action === "open-pause-student") {
      state.modal = {
        type: "pause-student",
        classId: actionEl.getAttribute("data-class-id"),
        studentId: actionEl.getAttribute("data-student-id")
      };
      renderModal();
      return;
    }

    if (action === "confirm-pause-student" || action === "toggle-pause-student") {
      var isConfirmPause = action === "confirm-pause-student";
      var pCid = actionEl.getAttribute("data-class-id");
      var pSid = actionEl.getAttribute("data-student-id");
      var pCls = getClassById(pCid);
      var pStu = findStudentById(pCid, pSid);
      if (!pCls || !pStu || pStu.status === "pending_claim" || pCls.lifecycle === "archived") return;

      if (!IS_PROTO_DEBUG) {
        var wasActive = pStu.status === "active";
        tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(pCid) + "/members/" + encodeURIComponent(pSid) + "/toggle-pause", {
          method: "POST",
          role: "teacher",
          body: {}
        }).then(function () {
          if (isConfirmPause) state.modal = null;
          return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(pCid)]);
        }).then(function () {
          showToast(
            wasActive ? ("已暂停 " + pStu.name + " 的本课 Key") : ("已恢复 " + pStu.name + " 的本课 Key 正常使用"),
            wasActive ? "warn" : "success"
          );
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "状态切换失败", "error");
        });
        return;
      }

      if (pStu.status === "active") {
        pStu.status = "paused";
        showToast("已暂停 " + getMemberDisplayName(pStu) + " 的本课 Key", "warn");
      } else {
        pStu.status = "active";
        showToast("已恢复 " + pStu.name + " 的本课 Key 正常使用", "success");
      }
      if (isConfirmPause) state.modal = null;
      renderApp();
      return;
    }

    if (action === "export-usage-csv") {
      var expCid = actionEl.getAttribute("data-class-id") || state.openedClassId;
      var expCls = getClassById(expCid);
      if (!expCls) return;
      if (!IS_PROTO_DEBUG) {
        downloadBackendCsv(
          "/api/tp/v1/teacher/classes/" + encodeURIComponent(expCls.id) + "/export.csv",
          (expCls.claimCode || expCls.id) + "-token-usage.csv",
          "已导出「" + expCls.className + "」用量账单 CSV"
        );
        return;
      }
      var csvRows = [["班级", "姓名", "邮箱", "状态", "总配额", "累计已消耗", "今日消耗", "调用次数"]];
      getRoster(expCls.id).forEach(function (s) {
        var statusZh = s.status;
        if (expCls.lifecycle === "archived" || s.status === "archived") {
          statusZh = "已结课停用";
        } else if (s.status === "pending_claim") {
          statusZh = (Number(s.totalQuota) || 0) <= 0 ? "待配发 0 额度" : "待认领";
        } else if (s.status === "active") {
          statusZh = "已认领活跃";
        } else if (s.status === "paused") {
          statusZh = "已暂停";
        }
        csvRows.push([
          expCls.className, getMemberDisplayName(s), s.email || "", statusZh,
          s.totalQuota,
          s.usedTokens, s.todayUsedTokens, s.callCount
        ]);
      });
      downloadCsv(expCls.className + "-Token用量账单.csv", csvRows);
      showToast("已导出「" + expCls.className + "」用量账单 CSV", "success");
      return;
    }

    if (action === "filter-pool-dir") {
      state.poolFlowDir = actionEl.getAttribute("data-dir") || "all";
      renderApp();
      return;
    }

    if (action === "approve-application") {
      approveApplicationById(actionEl.getAttribute("data-app-id"));
      return;
    }

    if (action === "export-ledger-csv") {
      if (!IS_PROTO_DEBUG) {
        downloadBackendCsv(
          "/api/tp/v1/teacher/pool/ledger.csv",
          "tp-pool-ledger.csv",
          "已导出总池收支流水 CSV"
        );
        return;
      }
      var tLogsRaw = db.ledgerLogs.filter(function (l) { return l.teacherId === state.currentTeacherId; });
      var tLogs = getCleanPoolLedgerLogs(tLogsRaw);
      var lRows = [["时间", "收支方向", "流水类型", "所属班级/总池", "涉及对象", "总池变动(Token)", "操作人", "备注"]];
      tLogs.forEach(function (l) {
        var deltaVal = Number(l.deltaTokens) || 0;
        var dirLabel = deltaVal > 0 ? "总池收入" : "总池支出";
        var typeLabel = POOL_LEDGER_TYPE_LABELS[l.type] || l.type;
        lRows.push([
          l.time,
          dirLabel,
          typeLabel,
          l.className || "算力总池",
          l.targetSummary || "",
          deltaVal,
          l.operator || "",
          l.note || ""
        ]);
      });
      downloadCsv("算力总池收支流水.csv", lRows);
      showToast("已导出总池收支流水 CSV", "success");
      return;
    }

    /* 学生端交互 */
    if (action === "switch-student-auth-tab") {
      syncStudentAuthInputs();
      state.studentState.authTab = actionEl.getAttribute("data-tab");
      state.studentState.authForm.error = "";
      renderApp();
      return;
    }

    if (action === "open-student-reset") {
      if (IS_PROTO_DEBUG) return;
      syncStudentAuthInputs();
      if (state.studentState.authForm.identity && !state.studentState.authForm.resetIdentity) {
        state.studentState.authForm.resetIdentity = state.studentState.authForm.identity;
      }
      state.studentState.authTab = "reset";
      state.studentState.authForm.error = "";
      renderApp();
      return;
    }

    if (action === "back-student-login") {
      syncStudentAuthInputs();
      state.studentState.authTab = "login";
      state.studentState.authForm.error = "";
      renderApp();
      return;
    }

    if (action === "quick-login-student") {
      if (!IS_PROTO_DEBUG) return;
      state.studentState.currentStudentUserId = actionEl.getAttribute("data-student-user-id");
      state.studentState.authView = false;
      state.studentState.viewMode = "course";
      state.studentState.courseTab = "logs";
      state.studentState.revealedKeyClassIds = {};
      var qUser = getCurrentStudentUser();
      showToast("已登录为学生 " + qUser.name + "（" + (qUser.email || "") + "）", "success");
      renderApp();
      return;
    }

    if (action === "open-student-auth") {
      state.studentState.authView = true;
      state.studentState.authTab = "login";
      renderApp();
      return;
    }

    if (action === "student-logout") {
      tpRequest("/api/tp/v1/logout", { method: "POST", role: "student", body: {}, silentAuthError: true })
        .catch(function () { return {}; })
        .finally(function () {
          clearStoredToken("student");
          realState.student = null;
          realState.claimedCourses = [];
          realState.pendingCourses = [];
          realState.studentCourseDetailsById = {};
          state.studentState.ephemeralPlainKeyByClassId = {};
          state.studentState.revealedKeyClassIds = {};
          state.studentState.authView = true;
          state.studentState.authTab = "login";
          state.studentState.authForm.error = "";
          showToast("已退出学生端登录", "info");
          renderApp();
        });
      return;
    }

    if (action === "go-student-claim-view") {
      state.studentState.viewMode = "claim";
      renderApp();
      return;
    }

    if (action === "back-to-student-course") {
      state.studentState.viewMode = "course";
      renderApp();
      return;
    }

    if (action === "select-student-course") {
      var sCid = actionEl.getAttribute("data-class-id");
      state.studentState.selectedCourseId = sCid;
      state.studentState.viewMode = "course";
      if (sCid) state.studentState.revealedKeyClassIds[sCid] = false;
      renderApp();
      if (!IS_PROTO_DEBUG && sCid) {
        loadStudentCourseDetail(sCid).then(function () {
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "加载课程详情失败", "error");
        });
      }
      return;
    }

    if (action === "open-student-claim-modal") {
      state.modal = { type: "student-claim-modal", claimCode: "" };
      renderModal();
      return;
    }

    if (action === "activate-pending-course") {
      var pCid2 = actionEl.getAttribute("data-class-id");
      var codeInput = document.getElementById("pending-code-" + pCid2);
      activatePendingCourseForUser(pCid2, codeInput ? codeInput.value : "");
      return;
    }

    if (action === "toggle-course-key-plain") {
      var kCid = actionEl.getAttribute("data-class-id");
      if (state.studentState.revealedKeyClassIds[kCid]) {
        state.studentState.revealedKeyClassIds[kCid] = false;
        renderApp();
        return;
      }
      if (IS_PROTO_DEBUG) {
        state.studentState.revealedKeyClassIds[kCid] = true;
        renderApp();
        return;
      }
      ensureStudentCoursePlainKey(kCid).then(function (plain) {
        if (!plain) {
          showToast("暂未获取到可用明文密钥", "warn");
          return;
        }
        state.studentState.revealedKeyClassIds[kCid] = true;
        renderApp();
      }).catch(function (err) {
        showToast(err.message || "获取密钥明文失败", "error");
      });
      return;
    }

    if (action === "copy-course-key") {
      var ckCid = actionEl.getAttribute("data-class-id");
      var ckCls = getClassById(ckCid);
      var ckName = ckCls ? ckCls.courseName : "本课";
      var cachedKey = IS_PROTO_DEBUG ? null : state.studentState.ephemeralPlainKeyByClassId[ckCid];
      if (cachedKey) {
        copyToClipboard(cachedKey, "已复制「" + ckName + "」专属 API Key");
        return;
      }
      ensureStudentCoursePlainKey(ckCid).then(function (plain) {
        if (!plain) {
          showToast("暂未获取到可用密钥", "warn");
          return;
        }
        copyToClipboard(plain, null).then(function (ok) {
          if (ok) {
            showToast("已复制「" + ckName + "」专属 API Key", "success");
          } else {
            state.studentState.revealedKeyClassIds[ckCid] = true;
            renderApp();
            showToast("浏览器限制异步写入剪贴板，已为您显示明文，请再次点击一键复制", "warn");
          }
        });
      }).catch(function (err) {
        showToast(err.message || "获取密钥失败", "error");
      });
      return;
    }

    if (action === "copy-course-snippet") {
      var snCopyCid = actionEl.getAttribute("data-class-id");
      var snCopyTab = actionEl.getAttribute("data-tab") || "dsh";
      var snCls = getClassById(snCopyCid);
      if (!snCls) return;
      var snBase = getRelayBaseUrl();
      var cachedSnKey = IS_PROTO_DEBUG ? null : state.studentState.ephemeralPlainKeyByClassId[snCopyCid];
      if (cachedSnKey) {
        var snMapSync = buildCourseSnippets(snCls, snBase, cachedSnKey);
        copyToClipboard(snMapSync[snCopyTab] || snMapSync.dsh, "已复制「" + snCls.courseName + "」接入配置");
        return;
      }
      ensureStudentCoursePlainKey(snCopyCid).then(function (plain) {
        if (!plain) {
          showToast("暂未获取到可用密钥", "warn");
          return;
        }
        var snMap = buildCourseSnippets(snCls, snBase, plain);
        copyToClipboard(snMap[snCopyTab] || snMap.dsh, null).then(function (ok) {
          if (ok) {
            showToast("已复制「" + snCls.courseName + "」接入配置", "success");
          } else {
            state.studentState.revealedKeyClassIds[snCopyCid] = true;
            renderApp();
            showToast("浏览器限制异步写入剪贴板，已显示明文，请再次点击复制配置", "warn");
          }
        });
      }).catch(function (err) {
        showToast(err.message || "获取密钥失败", "error");
      });
      return;
    }

    if (action === "toggle-inline-snippet") {
      var snCid = actionEl.getAttribute("data-class-id");
      state.studentState.expandedSnippetClassIds[snCid] = !state.studentState.expandedSnippetClassIds[snCid];
      renderApp();
      return;
    }

    if (action === "switch-inline-snippet") {
      var stCid = actionEl.getAttribute("data-class-id");
      state.studentState.snippetTabByClassId[stCid] = actionEl.getAttribute("data-tab");
      renderApp();
      return;
    }

    if (action === "switch-student-course-tab") {
      state.studentState.courseTab = actionEl.getAttribute("data-tab");
      renderApp();
      return;
    }

    if (action === "open-rotate-key") {
      state.modal = {
        type: "rotate-key",
        classId: actionEl.getAttribute("data-class-id"),
        studentId: actionEl.getAttribute("data-student-id")
      };
      renderModal();
      return;
    }

    if (action === "confirm-rotate-key") {
      var rkCid = actionEl.getAttribute("data-class-id");
      var rkSid = actionEl.getAttribute("data-student-id");
      var rkCls = getClassById(rkCid);
      if (!IS_PROTO_DEBUG) {
        tpRequest("/api/tp/v1/student/courses/" + encodeURIComponent(rkCid) + "/key/rotate", {
          method: "POST",
          role: "student",
          body: { requestId: makeRequestId() }
        }).then(function (res) {
          if (res.key) {
            state.studentState.ephemeralPlainKeyByClassId[rkCid] = res.key;
            state.studentState.revealedKeyClassIds[rkCid] = true;
          }
          state.modal = null;
          return loadStudentBootstrap();
        }).then(function () {
          showToast("已轮换「" + (rkCls ? rkCls.courseName : "本课") + "」全新 API Key，历史已消耗保持不变", "success");
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "轮换密钥失败", "error");
        });
        return;
      }

      var rkStu = findStudentById(rkCid, rkSid);
      if (rkCls && rkStu && rkCls.lifecycle !== "archived") {
        var newKeys = generateDemoApiKey(rkCls.claimCode);
        rkStu.apiKeyPlain = newKeys.plain;
        rkStu.apiKeyMasked = newKeys.masked;
        state.studentState.revealedKeyClassIds[rkCls.id] = true;
        state.modal = null;
        showToast("已轮换「" + rkCls.courseName + "」全新 API Key，历史已消耗保持不变", "success");
        renderApp();
      }
      return;
    }

    if (action === "refresh-student-course") {
      var refCid = actionEl.getAttribute("data-class-id");
      if (!IS_PROTO_DEBUG) {
        loadStudentBootstrap().then(function () {
          if (refCid && state.studentState.selectedCourseId !== refCid) {
            return loadStudentCourseDetail(refCid);
          }
          return null;
        }).then(function () {
          showToast("已刷新实时用量与调用日志", "success");
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "刷新失败", "error");
        });
      }
      return;
    }

    if (action === "simulate-student-call") {
      simulateStudentApiCall(actionEl.getAttribute("data-class-id"));
      return;
    }
  }

  function handleActionChange(el) {
    var action = el.getAttribute("data-action");
    if (!action) return;

    if (action === "switch-persona") {
      if (!IS_PROTO_DEBUG) return;
      var val = el.value;
      state.modal = null;
      if (state.roleMode === "teacher") {
        if (val === "__auth__") {
          state.authView = true;
          state.authTab = "register";
        } else {
          state.authView = false;
          state.currentTeacherId = val;
          state.teacherNav = "classes";
          state.openedClassId = null;
          state.selectedStudentIds = {};
        }
      } else {
        if (val === "__student_auth__") {
          state.studentState.authView = true;
          state.studentState.authTab = "register";
        } else {
          state.studentState.authView = false;
          state.studentState.currentStudentUserId = val;
          state.studentState.viewMode = "course";
          state.studentState.courseTab = "logs";
          state.studentState.revealedKeyClassIds = {};
        }
      }
      renderApp();
      return;
    }

    if (action === "toggle-select-student") {
      var sid = el.getAttribute("data-student-id");
      if (el.checked) state.selectedStudentIds[sid] = true;
      else delete state.selectedStudentIds[sid];
      renderApp();
      return;
    }

    if (action === "toggle-select-all") {
      var cls = getClassById(state.openedClassId);
      if (!cls) return;
      var filtered = getFilteredRoster(cls);
      filtered.forEach(function (stu) {
        if (el.checked) state.selectedStudentIds[stu.id] = true;
        else delete state.selectedStudentIds[stu.id];
      });
      renderApp();
      return;
    }

    if (action === "modal-change-imp-mode") {
      state.modal.allocMode = el.value;
      state.modal.lines = document.getElementById("imp-lines") ? document.getElementById("imp-lines").value : "";
      renderModal();
      return;
    }

    if (action === "select-student-usage-scope") {
      state.studentState.usageScope = el.value;
      renderApp();
      return;
    }

    if (action === "reward-recalc") {
      updateRewardModalTotal();
      return;
    }

    if (action === "guard-model-toggle") {
      var countBadge = document.getElementById("guard-model-count");
      if (countBadge) {
        var checkedCount = document.querySelectorAll(".guard-model-cb:checked").length;
        var totalCount = countBadge.getAttribute("data-total") || document.querySelectorAll(".guard-model-cb").length;
        countBadge.textContent = "已选 " + checkedCount + " / " + totalCount;
      }
      return;
    }

    if (action === "adj-input-change") {
      var minB3 = toInt(el.getAttribute("data-min-base"), 0);
      var curVal = toInt(el.value, 0);
      var subChip3 = document.getElementById("adj-sub-500k");
      if (subChip3) subChip3.disabled = (curVal - 500000) < minB3;
      return;
    }
  }

  function handleActionInput(el) {
    var action = el.getAttribute("data-action");
    if (!action) return;

    if (action === "search-roster") {
      state.rosterSearch = el.value;
      renderApp();
      return;
    }

    if (action === "reward-recalc") {
      updateRewardModalTotal();
      return;
    }

    if (action === "adj-input-change") {
      var minB3 = toInt(el.getAttribute("data-min-base"), 0);
      var curVal = toInt(el.value, 0);
      var subChip3 = document.getElementById("adj-sub-500k");
      if (subChip3) subChip3.disabled = (curVal - 500000) < minB3;
      return;
    }
  }

  function handleFormSubmit(form, e) {
    e.preventDefault();
    var action = form.getAttribute("data-action");
    if (!action) return;

    if (action === "submit-teacher-login") {
      var emailRaw = (document.getElementById("auth-login-email").value || "").trim();
      var passRaw = document.getElementById("auth-login-password").value || "";
      state.authForm.email = emailRaw;
      state.authForm.password = passRaw;
      state.authForm.error = "";

      if (!IS_PROTO_DEBUG) {
        if (!emailRaw || !passRaw) {
          state.authForm.error = "请填写教师邮箱与登录密码";
          renderApp();
          return;
        }
        var btnL = document.getElementById("auth-login-submit-btn");
        if (btnL) { btnL.disabled = true; btnL.textContent = "登录中..."; }
        tpRequest("/api/tp/v1/teacher/login", {
          method: "POST",
          auth: false,
          role: "teacher",
          body: { email: emailRaw, password: passRaw }
        }).then(function (res) {
          setStoredToken("teacher", res.token);
          saveActiveRole("teacher");
          state.authForm.password = "";
          state.authView = false;
          state.teacherNav = "classes";
          state.openedClassId = null;
          state.selectedStudentIds = {};
          return loadTeacherBootstrap();
        }).then(function () {
          var t = getCurrentTeacher();
          showToast("欢迎回来，" + (t ? t.name : ""), "success");
          renderApp();
        }).catch(function (err) {
          state.authForm.error = err.message || "登录失败";
          showToast(state.authForm.error, "error");
          renderApp();
        });
        return;
      }

      var email = emailRaw.toLowerCase();
      var matched = null;
      for (var i = 0; i < db.teachers.length; i++) {
        if (db.teachers[i].email.toLowerCase() === email) {
          matched = db.teachers[i];
          break;
        }
      }
      if (!matched) {
        showToast("未找到该教师邮箱，可直接点击演示账号体验或注册新教师", "error");
        return;
      }
      state.currentTeacherId = matched.id;
      state.authView = false;
      state.teacherNav = "classes";
      state.openedClassId = null;
      showToast("欢迎回来，" + matched.name + " " + matched.title, "success");
      renderApp();
      return;
    }

    if (action === "submit-teacher-register") {
      var rName = (document.getElementById("auth-reg-name").value || "").trim();
      var rTitle = (document.getElementById("auth-reg-title").value || "讲师").trim();
      var rSchool = (document.getElementById("auth-reg-school").value || "").trim();
      var rEmail = (document.getElementById("auth-reg-email").value || "").trim();
      var rPass = (document.getElementById("auth-reg-password").value || "").trim();
      var rCodeEl = document.getElementById("auth-reg-email-code");
      var rEmailCode = rCodeEl ? (rCodeEl.value || "").trim() : "";
      var inviteEl = document.getElementById("auth-reg-invite-code");
      var rInvite = inviteEl ? (inviteEl.value || "").trim() : "";

      state.authForm.regName = rName;
      state.authForm.regTitle = rTitle;
      state.authForm.regSchool = rSchool;
      state.authForm.regEmail = rEmail;
      state.authForm.regEmailCode = rEmailCode;
      state.authForm.regPassword = rPass;
      state.authForm.regInviteCode = rInvite;
      state.authForm.error = "";

      if (!rName || !rSchool || !rEmail || !rPass) {
        state.authForm.error = "请完整填写姓名、院系、邮箱与密码";
        showToast(state.authForm.error, "error");
        if (!IS_PROTO_DEBUG) renderApp();
        return;
      }
      if (shouldRequireEmailOtp() && !rEmailCode) {
        state.authForm.error = "请填写邮箱验证码";
        showToast(state.authForm.error, "error");
        renderApp();
        return;
      }
      if (!IS_PROTO_DEBUG && getPlatformConfig().requireTeacherInviteCode && !rInvite) {
        state.authForm.error = "请输入合作教师邀请码";
        showToast(state.authForm.error, "error");
        renderApp();
        return;
      }

      if (!IS_PROTO_DEBUG) {
        var btnR = document.getElementById("auth-reg-submit-btn");
        if (btnR) { btnR.disabled = true; btnR.textContent = "注册中..."; }
        var teacherRegBody = {
          name: rName,
          title: rTitle,
          school: rSchool,
          email: rEmail,
          password: rPass,
          inviteCode: rInvite
        };
        if (shouldRequireEmailOtp()) teacherRegBody.emailCode = rEmailCode;
        tpRequest("/api/tp/v1/teacher/register", {
          method: "POST",
          auth: false,
          role: "teacher",
          body: teacherRegBody
        }).then(function (res) {
          setStoredToken("teacher", res.token);
          saveActiveRole("teacher");
          state.authForm.regPassword = "";
          state.authForm.regEmailCode = "";
          state.authView = false;
          state.teacherNav = "classes";
          state.openedClassId = null;
          state.selectedStudentIds = {};
          return loadTeacherBootstrap();
        }).then(function () {
          var tQuota = Number(getPlatformConfig().defaultTrialQuota) || 5000000;
          showToast("注册成功！" + fmtNum(tQuota) + " Token 默认试用额度已入账您的算力总池", "success");
          renderApp();
        }).catch(function (err) {
          state.authForm.error = err.message || "注册失败";
          showToast(state.authForm.error, "error");
          renderApp();
        });
        return;
      }

      if (db.teachers.some(function (t) { return t.email.toLowerCase() === rEmail.toLowerCase(); })) {
        showToast("该邮箱已注册，请直接切换登录", "warn");
        return;
      }

      var newTeacherId = "t_reg_" + Date.now();
      var trialQuota = Number(db.platformConfig.defaultTrialQuota) || 5000000;
      db.teachers.push({
        id: newTeacherId,
        name: rName,
        title: rTitle,
        school: rSchool,
        email: rEmail,
        password: rPass,
        walletGrantedTotal: trialQuota,
        createdAt: nowMinuteStr().slice(0, 10)
      });

      var appNo = "APP-" + nowMinuteStr().slice(0, 10).replace(/-/g, "") + "-" + String(db.quotaApplications.length + 1).padStart(2, "0");
      db.quotaApplications.unshift({
        id: appNo,
        teacherId: newTeacherId,
        requestedTokens: trialQuota,
        reason: "新教师注册免审批自动获赠 500 万 Token 默认试用算力额度",
        status: "approved",
        createdAt: nowMinuteStr(),
        approvedAt: nowMinuteStr()
      });

      appendLedgerLog({
        teacherId: newTeacherId,
        type: "trial_grant",
        classId: null,
        className: "算力总池",
        targetSummary: rName + " 默认试用额度入账",
        deltaTokens: trialQuota,
        operator: "系统自动",
        note: "新教师免审批注册自动入账 5,000,000 Token 默认试用额度"
      });

      state.currentTeacherId = newTeacherId;
      state.authView = false;
      state.teacherNav = "classes";
      state.openedClassId = null;
      state.selectedStudentIds = {};
      showToast("注册成功！5,000,000 Token 默认试用额度已入账您的算力总池", "success");
      renderApp();
      return;
    }

    if (action === "submit-create-class") {
      var cName = (document.getElementById("cc-class-name").value || "").trim();
      var courseName = (document.getElementById("cc-course-name").value || "").trim();
      var termTag = (document.getElementById("cc-term-tag").value || "2026 秋季").trim();
      var suggestedPer = toInt(document.getElementById("cc-suggested-per").value, 0);
      var ccAllowedModels = [];
      document.querySelectorAll(".cc-model-cb:checked").forEach(function (cb) {
        ccAllowedModels.push(cb.value);
      });
      var ccErr = document.getElementById("cc-error");

      if (!cName || !courseName) {
        ccErr.textContent = "请填写班级名称与课程名称";
        ccErr.classList.remove("hidden");
        return;
      }
      if (suggestedPer <= 0) {
        ccErr.textContent = "建议人均配额须大于 0";
        ccErr.classList.remove("hidden");
        return;
      }
      if (ccAllowedModels.length === 0) {
        ccErr.textContent = "请至少选择 1 个允许调用模型";
        ccErr.classList.remove("hidden");
        return;
      }

      if (!IS_PROTO_DEBUG) {
        var subBtn = document.querySelector('button[form="modal-create-class-form"]');
        if (subBtn && subBtn.disabled) return;
        if (subBtn) subBtn.disabled = true;
        tpRequest("/api/tp/v1/teacher/classes", {
          method: "POST",
          role: "teacher",
          body: {
            courseName: courseName,
            className: cName,
            termLabel: termTag || "2026 秋季",
            suggestedPerStudent: suggestedPer,
            allowedModels: ccAllowedModels
          }
        }).then(function (res) {
          var createdCls = normalizeClassObj(res.cls || res.class || res);
          var newCid = (createdCls && createdCls.id) || res.classId;
          var newCode = (createdCls && createdCls.claimCode) || res.claimCode || "";
          state.modal = null;
          state.teacherNav = "classes";
          state.openedClassId = newCid;
          state.classTab = "roster";
          state.rosterFilter = "all";
          state.selectedStudentIds = {};
          return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(newCid)]).then(function () {
            showToast("已新建班级「" + cName + "」" + (newCode ? "（班级码 " + newCode + "）" : "") + "，可立即导入名单并拨发额度", "success");
            renderApp();
          });
        }).catch(function (err) {
          if (subBtn) subBtn.disabled = false;
          ccErr.textContent = err.message || "建班失败";
          ccErr.classList.remove("hidden");
        });
        return;
      }

      var newCid = "cls_" + Date.now() + "_" + randomHex(3);
      var code = generateClaimCode();
      db.classes.push({
        id: newCid,
        teacherId: state.currentTeacherId,
        className: cName,
        courseName: courseName,
        termTag: termTag || "2026 秋季",
        claimCode: code,
        lifecycle: "active",
        suggestedPerStudent: suggestedPer,
        dailyLimitPerStudent: 0,
        lowBalanceWarnPct: 15,
        allowedModels: ccAllowedModels,
        expectedHeadcount: 30,
        createdAt: nowMinuteStr().slice(0, 10),
        archivedAt: null,
        originalAllocatedBeforeArchive: null,
        reclaimedOnArchive: null
      });
      db.rosterByClass[newCid] = [];
      db.classDailyTrend14d[newCid] = buildZeroClassTrend14d();

      state.modal = null;
      state.teacherNav = "classes";
      state.openedClassId = newCid;
      state.classTab = "roster";
      state.rosterFilter = "all";
      state.selectedStudentIds = {};
      showToast("已新建班级「" + cName + "」（班级码 " + code + "），可立即导入名单并拨发额度", "success");
      renderApp();
      return;
    }

    if (action === "submit-apply-quota") {
      var aqTokens = toInt(document.getElementById("aq-requested-tokens").value, 0);
      var aqReason = (document.getElementById("aq-reason").value || "").trim();
      var aqErr = document.getElementById("aq-error");
      if (aqTokens <= 0) {
        aqErr.textContent = "请填写正数申请追加额度";
        aqErr.classList.remove("hidden");
        return;
      }
      if (!aqReason) {
        aqErr.textContent = "请填写申请用途说明";
        aqErr.classList.remove("hidden");
        return;
      }

      if (!IS_PROTO_DEBUG) {
        tpRequest("/api/tp/v1/teacher/pool/applications", {
          method: "POST",
          role: "teacher",
          body: {
            requestedTokens: aqTokens,
            reason: aqReason,
            requestId: makeRequestId()
          }
        }).then(function () {
          state.modal = null;
          state.teacherNav = "pool";
          return loadTeacherBootstrap();
        }).then(function () {
          showToast(
            getPlatformConfig().allowDemoSelfApprove
              ? "总池扩容申请已提交（+" + fmtNum(aqTokens) + " Token）"
              : "总池扩容申请已提交（+" + fmtNum(aqTokens) + " Token），等待平台管理员审批",
            "success"
          );
          renderApp();
        }).catch(function (err) {
          aqErr.textContent = err.message || "提交申请失败";
          aqErr.classList.remove("hidden");
        });
        return;
      }

      var newAppId = "APP-" + nowMinuteStr().slice(0, 10).replace(/-/g, "") + "-" + String(db.quotaApplications.length + 1).padStart(2, "0");
      db.quotaApplications.unshift({
        id: newAppId,
        teacherId: state.currentTeacherId,
        requestedTokens: aqTokens,
        reason: aqReason,
        status: "pending",
        createdAt: nowMinuteStr(),
        approvedAt: null
      });
      state.modal = null;
      state.teacherNav = "pool";
      showToast("总池扩容申请已提交（+" + fmtNum(aqTokens) + " Token），可点击「模拟平台审批通过入账」", "success");
      renderApp();
      return;
    }

    if (action === "submit-import-students") {
      var cid = form.getAttribute("data-class-id");
      var cls = getClassById(cid);
      if (!cls || cls.lifecycle === "archived") return;
      var wStats = getTeacherPoolStats(cls.teacherId);
      var rawText = document.getElementById("imp-lines").value || "";
      var rawLines = rawText.split(/\r?\n/);
      var allocMode = (document.getElementById("imp-alloc-mode").value || "allocate");
      var baseQ = allocMode === "zero" ? 0 : toInt(document.getElementById("imp-base-quota").value, 0);
      var errEl = document.getElementById("imp-error");

      var parsed = [];
      var existingEmails = {};
      getRoster(cid).forEach(function (s) {
        if (s.email) existingEmails[String(s.email).toLowerCase()] = true;
      });
      var seenInBatch = {};
      var emailTokenRe = /^[^\s@,;，；]+@[^\s@,;，；]+\.[^\s@,;，；]+$/;

      for (var i = 0; i < rawLines.length; i++) {
        var line = rawLines[i].trim();
        if (!line) continue;
        var tokens = line.split(/[,，;；\t\s]+/).filter(Boolean);
        var emailTokens = [];
        var nameTokens = [];
        tokens.forEach(function (tok) {
          if (emailTokenRe.test(tok)) emailTokens.push(tok);
          else nameTokens.push(tok);
        });
        if (emailTokens.length !== 1) {
          errEl.textContent = "第 " + (i + 1) + " 行缺少有效邮箱，请按「邮箱,姓名」或每行一个邮箱格式填写";
          errEl.classList.remove("hidden");
          return;
        }
        var stuEmail = emailTokens[0].trim();
        var emailNorm = stuEmail.toLowerCase();
        var stuName = nameTokens.join(" ").trim();
        if (existingEmails[emailNorm] || seenInBatch[emailNorm]) {
          errEl.textContent = "邮箱 " + stuEmail + " 已存在于班级名单或本次重复";
          errEl.classList.remove("hidden");
          return;
        }
        seenInBatch[emailNorm] = true;
        parsed.push({ email: stuEmail, name: stuName });
      }

      if (parsed.length === 0) {
        errEl.textContent = "请至少输入一名学生的邮箱";
        errEl.classList.remove("hidden");
        return;
      }
      if (allocMode === "allocate" && baseQ <= 0) {
        errEl.textContent = "划拨配额须大于 0，若暂不发额度请切换为「仅先导入名单（0 额度）」";
        errEl.classList.remove("hidden");
        return;
      }
      var needPool = parsed.length * baseQ;
      if (needPool > wStats.poolAvailable) {
        errEl.textContent = "本次共需拨付 " + fmtNum(needPool) + " Token，超出算力总池可用余额（" + fmtNum(wStats.poolAvailable) + "）！可先选「仅先导入名单（0 额度）」。";
        errEl.classList.remove("hidden");
        return;
      }

      if (!IS_PROTO_DEBUG) {
        tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(cid) + "/roster/import", {
          method: "POST",
          role: "teacher",
          body: {
            rawText: rawText,
            rows: parsed,
            mode: allocMode,
            perStudentQuota: baseQ,
            requestId: makeRequestId()
          }
        }).then(function () {
          state.modal = null;
          return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(cid)]);
        }).then(function () {
          showToast(
            needPool > 0
              ? "成功导入 " + parsed.length + " 名学生并从总池拨付 " + fmtNum(needPool) + " Token"
              : "成功导入 " + parsed.length + " 名学生至名单（暂设 0 额度，不扣总池）",
            "success"
          );
          renderApp();
        }).catch(function (err) {
          errEl.textContent = err.message || "导入失败";
          errEl.classList.remove("hidden");
        });
        return;
      }

      var roster = getRoster(cid);
      parsed.forEach(function (p, idx) {
        roster.push({
          id: "stu_imp_" + Date.now() + "_" + idx + "_" + randomHex(2),
          classId: cls.id,
          name: p.name,
          email: p.email,
          status: "pending_claim",
          claimedAt: null,
          baseQuota: baseQ,
          rewardQuotaTotal: 0,
          totalQuota: baseQ,
          usedTokens: 0,
          todayUsedTokens: 0,
          promptTokensTotal: 0,
          completionTokensTotal: 0,
          callCount: 0,
          lastCallAt: null,
          apiKeyPlain: null,
          apiKeyMasked: null,
          modelUsage: { "deepseek-flash": 0, "deepseek-v4-pro": 0 },
          dailyTrend14d: buildZeroTrend14d(),
          rewardRecords: [],
          recentCalls: []
        });
      });

      if (needPool > 0) {
        appendLedgerLog({
          teacherId: cls.teacherId,
          type: "batch_alloc",
          classId: cls.id,
          className: cls.className,
          targetSummary: "导入并拨付 " + parsed.length + " 名学生（" + parsed.map(function (x) { return x.name || x.email; }).slice(0, 3).join("、") + (parsed.length > 3 ? "等" : "") + "）",
          deltaTokens: -needPool,
          operator: getCurrentTeacher().name,
          note: "从算力总池按 " + fmtNum(baseQ) + "/人实发拨付配额，班级码 " + cls.claimCode
        });
      }

      state.modal = null;
      showToast(
        needPool > 0
          ? "成功导入 " + parsed.length + " 名学生并从总池拨付 " + fmtNum(needPool) + " Token"
          : "成功导入 " + parsed.length + " 名学生至名单（暂设 0 额度，不扣总池）",
        "success"
      );
      renderApp();
      return;
    }

    if (action === "submit-adjust-quota") {
      var aCid = form.getAttribute("data-class-id");
      var aSid = form.getAttribute("data-student-id");
      var aCls = getClassById(aCid);
      var aStu = findStudentById(aCid, aSid);
      if (!aCls || !aStu || aCls.lifecycle === "archived") return;
      var aWStats = getTeacherPoolStats(aCls.teacherId);
      var newTotal = toInt(document.getElementById("adj-new-base").value, -1);
      var reasonEl = document.getElementById("adj-reason");
      var adjReasonInput = reasonEl ? reasonEl.value.trim() : "";
      var aErr = document.getElementById("adj-error");

      if (newTotal < 0) {
        aErr.textContent = "请输入有效的总配额数字";
        aErr.classList.remove("hidden");
        return;
      }
      var delta = newTotal - aStu.totalQuota;
      if (delta > aWStats.poolAvailable) {
        aErr.textContent = "增加额度 " + fmtNum(delta) + " 超过算力总池可用余额（" + fmtNum(aWStats.poolAvailable) + " Token）！";
        aErr.classList.remove("hidden");
        return;
      }
      if (newTotal < aStu.usedTokens) {
        aErr.textContent = "调整后总配额（" + fmtNum(newTotal) + "）不能低于该生累计已消耗量（" + fmtNum(aStu.usedTokens) + "）！";
        aErr.classList.remove("hidden");
        return;
      }

      var finalReason = adjReasonInput || ((delta >= 0 ? "任课教师增拨配额 +" : "任课教师调减未消耗配额 ") + fmtNum(Math.abs(delta)));

      if (!IS_PROTO_DEBUG) {
        tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(aCid) + "/members/" + encodeURIComponent(aSid) + "/adjust", {
          method: "POST",
          role: "teacher",
          body: {
            newTotalQuota: newTotal,
            reason: finalReason,
            requestId: makeRequestId()
          }
        }).then(function () {
          state.modal = null;
          return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(aCid)]);
        }).then(function () {
          showToast(
            delta < 0
              ? "已调减 " + aStu.name + " 配额，差额 +" + fmtNum(Math.abs(delta)) + " 已退回算力总池"
              : "已将 " + aStu.name + " 总配额调整为 " + fmtNum(newTotal) + " Token",
            "success"
          );
          renderApp();
        }).catch(function (err) {
          aErr.textContent = err.message || "调整配额失败";
          aErr.classList.remove("hidden");
        });
        return;
      }

      aStu.baseQuota = newTotal;
      aStu.rewardQuotaTotal = 0;
      aStu.totalQuota = newTotal;

      if (delta !== 0) {
        if (!aStu.quotaAdjustments) aStu.quotaAdjustments = [];
        aStu.quotaAdjustments.unshift({
          id: "adj_" + Date.now(),
          time: nowMinuteStr(),
          typeLabel: "教师额度调整",
          deltaTokens: delta,
          reason: finalReason,
          operator: getCurrentTeacher().name
        });
      }

      if (delta > 0) {
        appendLedgerLog({
          teacherId: aCls.teacherId,
          type: "single_adjust",
          classId: aCls.id,
          className: aCls.className,
          targetSummary: getMemberDisplayName(aStu) + "（" + (aStu.email || "") + "）",
          deltaTokens: -delta,
          operator: getCurrentTeacher().name,
          note: "从算力总池增拨配额 +" + fmtNum(delta) + "（调整后总配额 " + fmtNum(newTotal) + "）"
        });
      } else if (delta < 0) {
        appendLedgerLog({
          teacherId: aCls.teacherId,
          type: "quota_refund",
          classId: aCls.id,
          className: aCls.className,
          targetSummary: getMemberDisplayName(aStu) + "（" + (aStu.email || "") + " · 调减退回）",
          deltaTokens: Math.abs(delta),
          operator: getCurrentTeacher().name,
          note: "调减未消耗配额，差额 +" + fmtNum(Math.abs(delta)) + " 退回算力总池"
        });
      }

      state.modal = null;
      showToast(
        delta < 0
          ? "已调减 " + aStu.name + " 配额，差额 +" + fmtNum(Math.abs(delta)) + " 已退回算力总池"
          : "已将 " + aStu.name + " 总配额调整为 " + fmtNum(newTotal) + " Token",
        "success"
      );
      renderApp();
      return;
    }

    if (action === "submit-batch-alloc") {
      var bCid = form.getAttribute("data-class-id");
      var bCls = getClassById(bCid);
      if (!bCls || bCls.lifecycle === "archived") return;
      var bWStats = getTeacherPoolStats(bCls.teacherId);
      var targetBase = toInt(document.getElementById("ba-target-base").value, 0);
      var bErr = document.getElementById("ba-error");
      if (targetBase <= 0) {
        bErr.textContent = "请输入大于 0 的配额基准";
        bErr.classList.remove("hidden");
        return;
      }

      var bIds = state.modal.studentIds && state.modal.studentIds.length
        ? state.modal.studentIds
        : getRoster(bCid).map(function (s) { return s.id; });

      var totalDelta = 0;
      var affected = [];
      bIds.forEach(function (id) {
        var s = findStudentById(bCid, id);
        if (!s) return;
        if (targetBase + s.rewardQuotaTotal >= s.usedTokens && targetBase !== s.baseQuota) {
          totalDelta += (targetBase - s.baseQuota);
          affected.push(s);
        }
      });

      if (totalDelta > bWStats.poolAvailable) {
        bErr.textContent = "净增拨付 " + fmtNum(totalDelta) + " 超过算力总池可用余额（" + fmtNum(bWStats.poolAvailable) + " Token）！";
        bErr.classList.remove("hidden");
        return;
      }

      if (!IS_PROTO_DEBUG) {
        tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(bCid) + "/quota/batch-align", {
          method: "POST",
          role: "teacher",
          body: {
            targetBase: targetBase,
            memberIds: bIds,
            requestId: makeRequestId()
          }
        }).then(function (res) {
          state.modal = null;
          state.selectedStudentIds = {};
          return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(bCid)]).then(function () {
            var updatedCnt = res && res.updatedCount !== undefined ? res.updatedCount : affected.length;
            showToast("已按基准配发完成（更新 " + updatedCnt + " 名学生）", "success");
            renderApp();
          });
        }).catch(function (err) {
          bErr.textContent = err.message || "批量配发失败";
          bErr.classList.remove("hidden");
        });
        return;
      }

      var batchTime = nowMinuteStr();
      var batchOperator = getCurrentTeacher().name;
      affected.forEach(function (s, idx) {
        var sDelta = targetBase - s.baseQuota;
        s.baseQuota = targetBase;
        s.totalQuota = s.baseQuota + s.rewardQuotaTotal;
        if (sDelta !== 0) {
          if (!s.quotaAdjustments) s.quotaAdjustments = [];
          s.quotaAdjustments.unshift({
            id: "adj_ba_" + Date.now() + "_" + idx,
            time: batchTime,
            typeLabel: "教师额度调整",
            deltaTokens: sDelta,
            reason: "教师按基准批量对齐配额至 " + fmtNum(targetBase) + " Token",
            operator: batchOperator
          });
        }
      });

      if (affected.length > 0 && totalDelta !== 0) {
        appendLedgerLog({
          teacherId: bCls.teacherId,
          type: totalDelta > 0 ? "batch_alloc" : "quota_refund",
          classId: bCls.id,
          className: bCls.className,
          targetSummary: "按基准批量对齐 " + affected.length + " 名学生",
          deltaTokens: -totalDelta,
          operator: getCurrentTeacher().name,
          note: "统一对齐配额至 " + fmtNum(targetBase) + " Token"
        });
      }

      state.modal = null;
      state.selectedStudentIds = {};
      showToast("已按基准配发完成（更新 " + affected.length + " 名学生）", "success");
      renderApp();
      return;
    }

    if (action === "submit-reward") {
      var rCid = form.getAttribute("data-class-id");
      var rCls = getClassById(rCid);
      if (!rCls || rCls.lifecycle === "archived") return;
      var rWStats = getTeacherPoolStats(rCls.teacherId);
      var rAmt = toInt(document.getElementById("rw-amount").value, 0);
      var rReason = (document.getElementById("rw-reason").value || "").trim() || "教师批量追加配额";
      var rErr = document.getElementById("rw-error");
      var checkedEls = document.querySelectorAll(".reward-stu-cb:checked");
      var targetIds = [];
      checkedEls.forEach(function (cb) { targetIds.push(cb.value); });

      if (targetIds.length === 0) {
        rErr.textContent = "请至少勾选 1 名学生";
        rErr.classList.remove("hidden");
        return;
      }
      if (rAmt <= 0) {
        rErr.textContent = "请填写正数追加额度";
        rErr.classList.remove("hidden");
        return;
      }
      var totalCost = targetIds.length * rAmt;
      if (totalCost > rWStats.poolAvailable) {
        rErr.textContent = "追加总额 " + fmtNum(totalCost) + " 超过算力总池可用余额（" + fmtNum(rWStats.poolAvailable) + " Token）！";
        rErr.classList.remove("hidden");
        return;
      }

      if (!IS_PROTO_DEBUG) {
        tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(rCid) + "/quota/lab-reward", {
          method: "POST",
          role: "teacher",
          body: {
            memberIds: targetIds,
            rewardTokens: rAmt,
            reason: rReason,
            requestId: makeRequestId()
          }
        }).then(function () {
          state.modal = null;
          state.selectedStudentIds = {};
          return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(rCid)]);
        }).then(function () {
          showToast("已从总池向 " + targetIds.length + " 名学生批量追加 +" + fmtNum(rAmt) + " Token/人", "success");
          renderApp();
        }).catch(function (err) {
          rErr.textContent = err.message || "批量追加配额失败";
          rErr.classList.remove("hidden");
        });
        return;
      }

      var names = [];
      var nowStr = nowMinuteStr();
      var teacherName = getCurrentTeacher().name;
      targetIds.forEach(function (id, idx) {
        var stu = findStudentById(rCid, id);
        if (!stu) return;
        stu.rewardQuotaTotal += rAmt;
        stu.totalQuota = stu.baseQuota + stu.rewardQuotaTotal;
        if (!stu.rewardRecords) stu.rewardRecords = [];
        stu.rewardRecords.unshift({
          id: "rw_" + Date.now() + "_" + idx,
          time: nowStr,
          amount: rAmt,
          reason: rReason,
          operator: teacherName
        });
        names.push(stu.name);
      });

      appendLedgerLog({
        teacherId: rCls.teacherId,
        type: "lab_reward",
        classId: rCls.id,
        className: rCls.className,
        targetSummary: names.slice(0, 3).join("、") + (names.length > 3 ? " 等" : "") + "（" + names.length + " 人）",
        deltaTokens: -totalCost,
        operator: teacherName,
        note: rReason + "，每人 +" + fmtNum(rAmt)
      });

      state.modal = null;
      state.selectedStudentIds = {};
      showToast("已从总池向 " + names.length + " 名学生批量追加 +" + fmtNum(rAmt) + " Token/人", "success");
      renderApp();
      return;
    }

    if (action === "save-guardrails") {
      var gCid = form.getAttribute("data-class-id");
      var gCls = getClassById(gCid);
      if (!gCls || gCls.lifecycle === "archived") return;
      var newWarn = toInt(document.getElementById("guard-warn-pct").value, 15);
      var selectedModels = [];
      document.querySelectorAll(".guard-model-cb:checked").forEach(function (cb) {
        selectedModels.push(cb.value);
      });

      if (selectedModels.length === 0) {
        showToast("请至少勾选 1 个可用模型", "error");
        return;
      }
      if (newWarn < 5 || newWarn > 50) {
        showToast("低余量预警阈值需设置在 5% ~ 50% 之间", "error");
        return;
      }

      if (!IS_PROTO_DEBUG) {
        tpRequest("/api/tp/v1/teacher/classes/" + encodeURIComponent(gCid) + "/guardrails", {
          method: "PUT",
          role: "teacher",
          body: {
            lowBalanceWarnPct: newWarn,
            allowedModels: selectedModels
          }
        }).then(function () {
          return Promise.all([loadTeacherBootstrap(), loadTeacherClassDetail(gCid)]);
        }).then(function () {
          showToast("已保存「" + gCls.className + "」模型与预警配置，学生端即时生效", "success");
          renderApp();
        }).catch(function (err) {
          showToast(err.message || "保存配置失败", "error");
        });
        return;
      }

      gCls.allowedModels = selectedModels;
      gCls.lowBalanceWarnPct = newWarn;
      showToast("已保存「" + gCls.className + "」模型与预警配置，学生端即时生效", "success");
      renderApp();
      return;
    }

    /* 学生端登录 / 注册 / 实名核验认领 */
    if (action === "submit-student-login") {
      var identRaw = (document.getElementById("stu-login-identity").value || "").trim();
      var stuPassRaw = document.getElementById("stu-login-password").value || "";
      state.studentState.authForm.identity = identRaw;
      state.studentState.authForm.password = stuPassRaw;
      state.studentState.authForm.error = "";

      if (!identRaw || !stuPassRaw) {
        state.studentState.authForm.error = "请填写注册邮箱与登录密码";
        renderApp();
        return;
      }
      if (!isValidAuthEmail(identRaw)) {
        state.studentState.authForm.error = "请输入有效的注册邮箱";
        renderApp();
        return;
      }

      if (!IS_PROTO_DEBUG) {
        var btnSL = document.getElementById("stu-login-submit-btn");
        if (btnSL) { btnSL.disabled = true; btnSL.textContent = "登录中..."; }
        tpRequest("/api/tp/v1/student/login", {
          method: "POST",
          auth: false,
          role: "student",
          body: { email: identRaw, identity: identRaw, password: stuPassRaw }
        }).then(function (res) {
          setStoredToken("student", res.token);
          saveActiveRole("student");
          state.studentState.authForm.password = "";
          state.studentState.authView = false;
          state.studentState.viewMode = "course";
          state.studentState.courseTab = "logs";
          state.studentState.ephemeralPlainKeyByClassId = {};
          state.studentState.revealedKeyClassIds = {};
          return loadStudentBootstrap();
        }).then(function () {
          var su = getCurrentStudentUser();
          showToast("欢迎回来，" + (su ? su.name + "（" + (su.email || "") + "）" : ""), "success");
          renderApp();
        }).catch(function (err) {
          state.studentState.authForm.error = err.message || "登录失败";
          showToast(state.studentState.authForm.error, "error");
          renderApp();
        });
        return;
      }

      var ident = identRaw.toLowerCase();
      var foundUser = null;
      (db.studentUsers || []).forEach(function (u) {
        if ((u.email || "").toLowerCase() === ident) {
          foundUser = u;
        }
      });
      if (!foundUser) {
        state.studentState.authForm.error = "未找到该邮箱对应的学生账号，请先切换「新学生注册」完成注册";
        showToast(state.studentState.authForm.error, "error");
        renderApp();
        return;
      }
      state.studentState.currentStudentUserId = foundUser.id;
      state.studentState.authView = false;
      state.studentState.viewMode = "course";
      state.studentState.courseTab = "logs";
      state.studentState.revealedKeyClassIds = {};
      showToast("欢迎回来，" + foundUser.name + "（" + (foundUser.email || "") + "）", "success");
      renderApp();
      return;
    }

    if (action === "submit-teacher-reset") {
      if (IS_PROTO_DEBUG) return;
      var tResetEmail = (document.getElementById("auth-reset-email").value || "").trim();
      var tResetCode = (document.getElementById("auth-reset-code").value || "").trim();
      var tResetPass = document.getElementById("auth-reset-password").value || "";
      state.authForm.resetEmail = tResetEmail;
      state.authForm.resetCode = tResetCode;
      state.authForm.resetPassword = tResetPass;
      state.authForm.error = "";

      if (!tResetEmail || !tResetCode || !tResetPass) {
        state.authForm.error = "请完整填写注册邮箱、验证码与新密码";
        showToast(state.authForm.error, "error");
        renderApp();
        return;
      }
      if (tResetPass.length < 6) {
        state.authForm.error = "新密码至少 6 位字符";
        showToast(state.authForm.error, "error");
        renderApp();
        return;
      }
      var btnTR = document.getElementById("auth-reset-submit-btn");
      if (btnTR) { btnTR.disabled = true; btnTR.textContent = "重置中..."; }
      tpRequest("/api/tp/v1/auth/reset-password", {
        method: "POST",
        auth: false,
        role: "teacher",
        body: {
          role: "teacher",
          identity: tResetEmail,
          emailCode: tResetCode,
          newPassword: tResetPass
        }
      }).then(function () {
        state.authForm.email = tResetEmail;
        state.authForm.password = "";
        state.authForm.resetCode = "";
        state.authForm.resetPassword = "";
        state.authForm.error = "";
        state.authTab = "login";
        showToast("密码已重置，请使用新密码登录", "success");
        renderApp();
      }).catch(function (err) {
        state.authForm.error = err.message || "重置密码失败";
        showToast(state.authForm.error, "error");
        renderApp();
      });
      return;
    }

    if (action === "submit-student-register") {
      var sName = (document.getElementById("stu-reg-name").value || "").trim();
      var sSchool = (document.getElementById("stu-reg-school").value || "").trim();
      var sEmail = (document.getElementById("stu-reg-email").value || "").trim();
      var sCodeEl = document.getElementById("stu-reg-email-code");
      var sEmailCode = sCodeEl ? (sCodeEl.value || "").trim() : "";
      var sPass = (document.getElementById("stu-reg-password").value || "").trim();

      state.studentState.authForm.regName = sName;
      state.studentState.authForm.regSchool = sSchool;
      state.studentState.authForm.regEmail = sEmail;
      state.studentState.authForm.regEmailCode = sEmailCode;
      state.studentState.authForm.regPassword = sPass;
      state.studentState.authForm.error = "";

      if (!sName || !sSchool || !sEmail || !sPass) {
        state.studentState.authForm.error = "请完整填写真实姓名、学校与院系、注册邮箱与登录密码";
        showToast(state.studentState.authForm.error, "error");
        if (!IS_PROTO_DEBUG) renderApp();
        return;
      }
      if (!isValidAuthEmail(sEmail)) {
        state.studentState.authForm.error = "请输入有效的注册邮箱";
        showToast(state.studentState.authForm.error, "error");
        if (!IS_PROTO_DEBUG) renderApp();
        return;
      }
      if (shouldRequireEmailOtp() && !sEmailCode) {
        state.studentState.authForm.error = "请填写邮箱验证码";
        showToast(state.studentState.authForm.error, "error");
        renderApp();
        return;
      }

      if (!IS_PROTO_DEBUG) {
        var btnSR = document.getElementById("stu-reg-submit-btn");
        if (btnSR) { btnSR.disabled = true; btnSR.textContent = "注册中..."; }
        var stuRegBody = {
          name: sName,
          school: sSchool,
          email: sEmail,
          password: sPass
        };
        if (shouldRequireEmailOtp()) stuRegBody.emailCode = sEmailCode;
        tpRequest("/api/tp/v1/student/register", {
          method: "POST",
          auth: false,
          role: "student",
          body: stuRegBody
        }).then(function (res) {
          setStoredToken("student", res.token);
          saveActiveRole("student");
          state.studentState.authForm.regPassword = "";
          state.studentState.authForm.regEmailCode = "";
          state.studentState.authView = false;
          state.studentState.viewMode = "course";
          state.studentState.courseTab = "logs";
          state.studentState.ephemeralPlainKeyByClassId = {};
          state.studentState.revealedKeyClassIds = {};
          return loadStudentBootstrap();
        }).then(function () {
          showToast("注册成功！欢迎进入学生算力中心（" + sName + "）", "success");
          renderApp();
        }).catch(function (err) {
          state.studentState.authForm.error = err.message || "注册失败";
          showToast(state.studentState.authForm.error, "error");
          renderApp();
        });
        return;
      }

      var dupStu = (db.studentUsers || []).some(function (u) {
        return (u.email || "").toLowerCase() === sEmail.toLowerCase();
      });
      if (dupStu) {
        showToast("该邮箱已被注册，请直接登录", "warn");
        return;
      }

      var newSUser = {
        id: "suser_" + Date.now(),
        name: sName,
        email: sEmail,
        school: sSchool,
        password: sPass,
        createdAt: nowMinuteStr().slice(0, 10)
      };
      db.studentUsers.push(newSUser);
      state.studentState.currentStudentUserId = newSUser.id;
      state.studentState.authView = false;
      state.studentState.viewMode = "course";
      state.studentState.courseTab = "logs";
      state.studentState.revealedKeyClassIds = {};
      showToast("注册成功！欢迎进入学生算力中心（" + sName + "）", "success");
      renderApp();
      return;
    }

    if (action === "submit-student-reset") {
      if (IS_PROTO_DEBUG) return;
      var sResetId = (document.getElementById("stu-reset-identity").value || "").trim();
      var sResetCode = (document.getElementById("stu-reset-code").value || "").trim();
      var sResetPass = document.getElementById("stu-reset-password").value || "";
      state.studentState.authForm.resetIdentity = sResetId;
      state.studentState.authForm.resetCode = sResetCode;
      state.studentState.authForm.resetPassword = sResetPass;
      state.studentState.authForm.error = "";

      if (!sResetId || !sResetCode || !sResetPass) {
        state.studentState.authForm.error = "请完整填写注册邮箱、验证码与新密码";
        showToast(state.studentState.authForm.error, "error");
        renderApp();
        return;
      }
      if (!isValidAuthEmail(sResetId)) {
        state.studentState.authForm.error = "请输入有效的注册邮箱";
        showToast(state.studentState.authForm.error, "error");
        renderApp();
        return;
      }
      if (sResetPass.length < 6) {
        state.studentState.authForm.error = "新密码至少 6 位字符";
        showToast(state.studentState.authForm.error, "error");
        renderApp();
        return;
      }
      var btnSRst = document.getElementById("stu-reset-submit-btn");
      if (btnSRst) { btnSRst.disabled = true; btnSRst.textContent = "重置中..."; }
      tpRequest("/api/tp/v1/auth/reset-password", {
        method: "POST",
        auth: false,
        role: "student",
        body: {
          role: "student",
          email: sResetId,
          identity: sResetId,
          emailCode: sResetCode,
          newPassword: sResetPass
        }
      }).then(function () {
        state.studentState.authForm.identity = sResetId;
        state.studentState.authForm.password = "";
        state.studentState.authForm.resetCode = "";
        state.studentState.authForm.resetPassword = "";
        state.studentState.authForm.error = "";
        state.studentState.authTab = "login";
        showToast("密码已重置，请使用新密码登录", "success");
        renderApp();
      }).catch(function (err) {
        state.studentState.authForm.error = err.message || "重置密码失败";
        showToast(state.studentState.authForm.error, "error");
        renderApp();
      });
      return;
    }

    if (action === "submit-student-claim-code" || action === "submit-student-claim-inline") {
      var isModalClaim = action === "submit-student-claim-code";
      var codeInputId = isModalClaim ? "sc-claim-code" : "inline-claim-code";
      var errElId = isModalClaim ? "sc-error" : "inline-claim-error";
      var scCode = (document.getElementById(codeInputId).value || "").trim().toUpperCase();
      var scErr = document.getElementById(errElId);
      submitStudentClaimRequest(scCode, scErr, isModalClaim);
      return;
    }
  }

  /* ========================================================================
     全局事件委托绑定
     ======================================================================== */
  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-action]");
    if (!el) return;
    if (el.tagName === "FORM" || el.tagName === "INPUT" || el.tagName === "SELECT") return;
    handleActionClick(el, e);
  });

  document.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    var el = e.target && e.target.closest ? e.target.closest("[data-action][role=\"button\"]") : null;
    if (!el || e.target !== el) return;
    e.preventDefault();
    handleActionClick(el, e);
  });

  document.addEventListener("change", function (e) {
    var el = e.target.closest("[data-action]");
    if (!el) return;
    handleActionChange(el);
  });

  document.addEventListener("input", function (e) {
    var el = e.target.closest("[data-action]");
    if (!el) return;
    handleActionInput(el);
  });

  document.addEventListener("submit", function (e) {
    var form = e.target.closest("form[data-action]");
    if (!form) return;
    handleFormSubmit(form, e);
  });

  document.addEventListener("mouseover", function (e) {
    var hit = e.target.closest(".svg-bar-hit");
    if (!hit) return;
    var chartId = hit.getAttribute("data-chart-id");
    var tip = document.getElementById(chartId + "-tip");
    var wrap = document.getElementById(chartId);
    if (!tip || !wrap) return;
    var date = hit.getAttribute("data-date");
    var prompt = toInt(hit.getAttribute("data-prompt"), 0);
    var comp = toInt(hit.getAttribute("data-completion"), 0);
    var total = toInt(hit.getAttribute("data-total"), 0);
    tip.innerHTML =
      '<div class="mono fw-600">' + escapeHtml(date) + ' · 总计 ' + escapeHtml(fmtNum(total)) + '</div>' +
      '<div class="mono" style="color:#A5B4FC;">输入 ' + escapeHtml(fmtNum(prompt)) + ' · 输出 ' + escapeHtml(fmtNum(comp)) + '</div>';
    tip.classList.remove("hidden");
    var xPct = (Number(hit.getAttribute("data-x")) / 680) * 100;
    var yPx = Math.max(4, (Number(hit.getAttribute("data-y")) / 224) * wrap.clientHeight - 42);
    tip.style.left = Math.min(78, Math.max(4, xPct - 10)) + "%";
    tip.style.top = yPx + "px";
  });

  document.addEventListener("mouseout", function (e) {
    var hit = e.target.closest(".svg-bar-hit");
    if (!hit) return;
    var chartId = hit.getAttribute("data-chart-id");
    var tip = document.getElementById(chartId + "-tip");
    if (tip) tip.classList.add("hidden");
  });

  if (IS_PROTO_DEBUG) {
    renderApp();
  } else {
    bootRealApp();
  }
})();
