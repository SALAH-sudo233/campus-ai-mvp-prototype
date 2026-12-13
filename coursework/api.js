/**
 * coursework 前端数据适配层（集成模式 A）
 * 启动时优先从后端 /api/coursework/bootstrap 拉真实数据，覆盖 window.CAMPUS_COURSEWORK_DATA；
 * 失败（未登录/离线/后端不可用）时回退 data.js 的静态示例数据，保证页面可打开。
 *
 * 载入顺序（见 index.html）：data.js 先定义静态兜底 → api.js 尝试真实数据 → app.js 读 DATA。
 * 不修改 app.js：app.js 只在启动读一次 window.CAMPUS_COURSEWORK_DATA。
 */
(function () {
  "use strict";

  function token() {
    try { return localStorage.getItem("campus_token") || ""; } catch (e) { return ""; }
  }

  function mergeLive(staticData, live) {
    // 真实数据覆盖业务部分，静态配置（meta/模板）保留兜底
    var out = {};
    for (var k in staticData) { if (staticData.hasOwnProperty(k)) out[k] = staticData[k]; }
    ["availableModels", "behaviorMeta", "platformMeta", "rubricTemplates",
     "courses", "assignments", "dshSimulatorData", "globalAssistant"].forEach(function (k) {
      if (live[k] !== undefined && live[k] !== null) out[k] = live[k];
    });
    out.__live = true;
    return out;
  }

  // 同步 XHR 以保证 app.js 读 DATA 前数据已就位（原型集成取简单可靠；生产可改异步 + 重渲染）
  function loadBootstrap() {
    var xhr = new XMLHttpRequest();
    try {
      xhr.open("GET", "/api/coursework/bootstrap", false);
      var tk = token();
      if (tk) xhr.setRequestHeader("Authorization", "Bearer " + tk);
      xhr.send(null);
      if (xhr.status === 200) {
        var live = JSON.parse(xhr.responseText);
        var base = window.CAMPUS_COURSEWORK_DATA || {};
        window.CAMPUS_COURSEWORK_DATA = mergeLive(base, live);
        window.__COURSEWORK_SOURCE = "backend";
        return;
      }
    } catch (e) { /* 离线/跨域/后端未起：回退静态 */ }
    window.__COURSEWORK_SOURCE = "static-fallback";
  }

  loadBootstrap();
})();
