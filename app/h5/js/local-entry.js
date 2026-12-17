(function () {
  if (location.protocol !== 'file:') return;
  document.documentElement.style.visibility = 'hidden';
  window.addEventListener('DOMContentLoaded', function () {
    document.body.innerHTML = '<main style="max-width:560px;margin:12vh auto;padding:24px;font:16px/1.7 system-ui;background:white;border-radius:12px">'
      + '<h1>启动 Simax1.0 本地测试</h1>'
      + '<p>请先解压整个 ZIP，再双击解压目录中的 <strong>start-windows.bat</strong>，并保持启动窗口打开。</p>'
      + '<p>通过本地网址访问，工作台和业务模块就能共享当前浏览器的登录状态。</p>'
      + '<p><a href="http://127.0.0.1:31879/">打开本地测试工作台</a></p></main>';
    document.documentElement.style.visibility = '';
  });
})();
