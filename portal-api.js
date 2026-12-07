/**
 * 浣溪AI Lab 前端公共 API 与鉴权辅助模块（原生无构建 JS）
 * - 自适应 /app/ 子路径部署前缀
 * - 分端隔离存储会话 Token（student / ops / admin），支持 30 天保持登录（localStorage）与会话态（sessionStorage）
 * - 统一 HTML 转义与非 HTTPS 环境剪贴板复制降级
 */
(function (global) {
  'use strict';

  var TOKEN_KEYS = {
    student: 'hx_v1_student_token',
    ops: 'hx_v1_ops_token',
    admin: 'hx_v1_admin_token'
  };

  var STAFF_META_KEYS = {
    ops: 'hx_v1_ops_meta',
    admin: 'hx_v1_admin_meta'
  };

  function getBasePath() {
    var pathname = (global.location && global.location.pathname) || '';
    return (pathname === '/app' || pathname.indexOf('/app/') === 0) ? '/app' : '';
  }

  function isProtoDebug() {
    try {
      var qs = new URLSearchParams((global.location && global.location.search) || '');
      return qs.get('proto_debug') === '1';
    } catch (_) {
      return false;
    }
  }

  function initProtoDebugBar(barId) {
    var el = document.getElementById(barId || 'protoSwitcherBar');
    if (!el) return false;
    var show = isProtoDebug();
    el.classList.toggle('hidden', !show);
    return show;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function makeRequestId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10);
  }

  function getToken(scope) {
    var key = TOKEN_KEYS[scope || 'student'] || TOKEN_KEYS.student;
    try {
      var sVal = global.sessionStorage ? global.sessionStorage.getItem(key) : '';
      if (sVal) return sVal;
      var lVal = global.localStorage ? global.localStorage.getItem(key) : '';
      return lVal || '';
    } catch (_) {
      return '';
    }
  }

  function setToken(scope, token, rememberMe) {
    var key = TOKEN_KEYS[scope || 'student'] || TOKEN_KEYS.student;
    clearToken(scope);
    if (!token) return;
    try {
      if (rememberMe && global.localStorage) {
        global.localStorage.setItem(key, token);
      } else if (global.sessionStorage) {
        global.sessionStorage.setItem(key, token);
      }
    } catch (_) {}
  }

  function clearToken(scope) {
    var key = TOKEN_KEYS[scope || 'student'] || TOKEN_KEYS.student;
    try {
      if (global.sessionStorage) global.sessionStorage.removeItem(key);
    } catch (_) {}
    try {
      if (global.localStorage) global.localStorage.removeItem(key);
    } catch (_) {}
    if (STAFF_META_KEYS[scope]) {
      try {
        if (global.sessionStorage) global.sessionStorage.removeItem(STAFF_META_KEYS[scope]);
      } catch (_) {}
    }
  }

  function getStaffMeta(scope) {
    var key = STAFF_META_KEYS[scope];
    if (!key) return null;
    try {
      var raw = global.sessionStorage ? global.sessionStorage.getItem(key) : '';
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function setStaffMeta(scope, meta) {
    var key = STAFF_META_KEYS[scope];
    if (!key) return;
    try {
      if (global.sessionStorage) {
        if (meta) global.sessionStorage.setItem(key, JSON.stringify(meta));
        else global.sessionStorage.removeItem(key);
      }
    } catch (_) {}
  }

  function copyToClipboard(text) {
    var str = String(text == null ? '' : text);
    if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
      return global.navigator.clipboard.writeText(str).catch(function () {
        return fallbackCopy(str);
      });
    }
    return fallbackCopy(str);
  }

  function fallbackCopy(str) {
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = str;
        ta.setAttribute('readonly', 'readonly');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, str.length);
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error('copy_failed'));
      } catch (err) {
        reject(err);
      }
    });
  }

  function formatNum(n) {
    return Number(n || 0).toLocaleString('zh-CN');
  }

  function formatCompact(n) {
    var num = Number(n || 0);
    if (num >= 1000000) {
      return (num / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    }
    if (num >= 1000) {
      return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
    }
    return String(Math.round(num));
  }

  function createClient(opts) {
    var cfg = opts || {};
    var scope = cfg.scope || 'student';
    var onUnauthorized = typeof cfg.onUnauthorized === 'function' ? cfg.onUnauthorized : null;

    function request(path, options) {
      var reqOpts = options || {};
      var url = getBasePath() + path;
      var headers = Object.assign({}, reqOpts.headers || {});
      var isFormData = (typeof FormData !== 'undefined') && (reqOpts.body instanceof FormData);
      var isBlobOrFile = (typeof Blob !== 'undefined') && (reqOpts.body instanceof Blob);

      var body = reqOpts.body;
      if (body !== undefined && body !== null && !isFormData && !isBlobOrFile && typeof body !== 'string') {
        if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
        body = JSON.stringify(body);
      }

      if (reqOpts.auth !== false) {
        var token = getToken(scope);
        if (token) headers.Authorization = 'Bearer ' + token;
      }

      return fetch(url, {
        method: reqOpts.method || 'GET',
        headers: headers,
        body: body
      }).then(function (resp) {
        return resp.json().catch(function () {
          return {};
        }).then(function (data) {
          if (!resp.ok) {
            if (resp.status === 401 && reqOpts.auth !== false) {
              clearToken(scope);
              if (onUnauthorized) onUnauthorized(data);
            }
            var msg = (data && (data.error || data.message)) || ('请求失败 (' + resp.status + ')');
            var err = new Error(msg);
            err.status = resp.status;
            err.data = data;
            throw err;
          }
          return data;
        });
      });
    }

    return {
      scope: scope,
      getBasePath: getBasePath,
      getToken: function () { return getToken(scope); },
      setToken: function (token, rememberMe) { setToken(scope, token, rememberMe); },
      clearToken: function () { clearToken(scope); },
      getStaffMeta: function () { return getStaffMeta(scope); },
      setStaffMeta: function (meta) { setStaffMeta(scope, meta); },
      request: request,

      // Public / Auth
      getConfig: function () {
        return request('/api/v1/config', { auth: false });
      },
      sendEmailCode: function (payload) {
        return request('/api/v1/auth/email/send-code', { method: 'POST', auth: false, body: payload });
      },
      verifyEmailCode: function (payload) {
        var body = Object.assign({ requestId: makeRequestId() }, payload || {});
        return request('/api/v1/auth/email/verify', { method: 'POST', auth: false, body: body });
      },
      staffLogin: function (payload) {
        return request('/api/v1/auth/staff/login', { method: 'POST', auth: false, body: payload });
      },
      logout: function () {
        var token = getToken(scope);
        var p = token
          ? request('/api/logout', { method: 'POST', body: {} }).catch(function () { return {}; })
          : Promise.resolve({});
        return p.then(function (res) {
          clearToken(scope);
          return res;
        });
      },

      // Student Portal
      getPortalOverview: function () {
        return request('/api/v1/portal/overview');
      },
      revealKey: function () {
        return request('/api/v1/key/reveal', { method: 'POST', body: {} });
      },
      rotateKey: function () {
        return request('/api/v1/key/rotate', { method: 'POST', body: { requestId: makeRequestId() } });
      },
      appealKey: function (content) {
        return request('/api/v1/key/appeal', { method: 'POST', body: { content: content } });
      },
      getPublicSquare: function () {
        return request('/api/v1/public/square', { auth: false });
      },

      // School Ops
      getOpsAdmissions: function () {
        return request('/api/v1/ops/admissions');
      },
      approveOpsAdmission: function (userId) {
        return request('/api/v1/ops/admissions/' + encodeURIComponent(userId) + '/approve', { method: 'POST', body: {} });
      },
      rejectOpsAdmission: function (userId) {
        return request('/api/v1/ops/admissions/' + encodeURIComponent(userId) + '/reject', { method: 'POST', body: {} });
      },
      importOpsWhitelistRows: function (rows) {
        return request('/api/v1/ops/whitelist/import', { method: 'POST', body: { rows: rows } });
      },
      importOpsWhitelistFile: function (file) {
        var fd = new FormData();
        fd.append('file', file, file.name);
        return request('/api/v1/ops/whitelist/import', { method: 'POST', body: fd });
      },

      // Platform Admin
      getAdminColleges: function () {
        return request('/api/v1/admin/colleges');
      },
      createAdminCollege: function (payload) {
        return request('/api/v1/admin/colleges', { method: 'POST', body: payload });
      },
      resetCollegeStaffPassword: function (orgId, payload) {
        return request('/api/v1/admin/colleges/' + encodeURIComponent(orgId) + '/reset-staff-password', {
          method: 'POST',
          body: payload || {}
        });
      },
      updateCollegePolicy: function (orgId, payload) {
        return request('/api/v1/admin/colleges/' + encodeURIComponent(orgId) + '/policy', {
          method: 'PUT',
          body: payload
        });
      },
      getAdminRiskAlerts: function () {
        return request('/api/v1/admin/risk/alerts');
      },
      freezeRiskUser: function (userId, reason) {
        return request('/api/v1/admin/risk/users/' + encodeURIComponent(userId) + '/freeze', {
          method: 'POST',
          body: { reason: reason || '' }
        });
      },
      unfreezeRiskUser: function (userId) {
        return request('/api/v1/admin/risk/users/' + encodeURIComponent(userId) + '/unfreeze', {
          method: 'POST',
          body: {}
        });
      },
      getAdminAuditEvents: function () {
        return request('/api/v1/admin/audit-events');
      }
    };
  }

  global.PortalAPI = {
    getBasePath: getBasePath,
    isProtoDebug: isProtoDebug,
    initProtoDebugBar: initProtoDebugBar,
    escapeHtml: escapeHtml,
    makeRequestId: makeRequestId,
    getToken: getToken,
    setToken: setToken,
    clearToken: clearToken,
    copyToClipboard: copyToClipboard,
    formatNum: formatNum,
    formatCompact: formatCompact,
    createClient: createClient
  };
})(window);
