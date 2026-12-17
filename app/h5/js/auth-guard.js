/* Simax1.0 模块页门禁：页面引入后按 data-module 校验账号与授权
   未登录/待审批/被驳回/未授权 → 全屏拦截，原页面内容不可见不可操作 */
(function () {
  var script = document.currentScript
    || (function () { var s = document.getElementsByTagName('script'); return s[s.length - 1]; })();
  var mod = (script && script.getAttribute('data-module')) || '';
  function boot() {
    if (!window.SIMAX_AUTH || !mod) return;
    window.SIMAX_AUTH.guardPage(mod);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
