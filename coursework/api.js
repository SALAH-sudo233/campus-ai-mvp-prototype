/* The prototype is opt-in. Live requests share the portal session and never merge fixtures. */
(function () {
  'use strict';
  const params = new URLSearchParams(location.search);
  const demo = location.protocol === 'file:' || params.get('demo') === '1';
  if (demo) {
    document.body.insertAdjacentHTML('afterbegin','<div class="cw-demo">演示数据 · 此页面不登记正式提交或成绩</div>');
    const data = document.createElement('script');
    data.src = './data.js';
    data.onload = () => {
      const app = document.createElement('script');
      app.src = './app.js';
      document.body.appendChild(app);
    };
    document.body.appendChild(data);
    return;
  }
  const scope = ['student','ops','admin'].includes(params.get('scope')) ? params.get('scope') : 'student';
  const portal = PortalAPI.createClient({scope});
  window.teachingAPI = {
    scope, portal, id: PortalAPI.makeRequestId,
    api(action, body) {
      return portal.request('/api/coursework/' + action,
        action === 'bootstrap' ? {} : {method: 'POST', body: body || {}});
    }
  };
})();
