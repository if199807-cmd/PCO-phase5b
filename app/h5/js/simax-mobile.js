/* Simax1.0 移动端自适应增强（全页通用，电脑端零影响）
   1. 网格自动折叠：≤560px 全部单列；561–900px 三列以上折两列
   2. 数据表横向滚动：窄屏把 table 包进 overflow-x 容器（并给最小内容宽度）
   3. iOS 聚焦缩放：窄屏输入字号 ≥16px
   4. 底部固定操作栏：窄屏允许换行、按钮等分、安全区内边距
   幂等：可重复执行，不重复绑定 */
(function () {
  if (window.__SIMAX_MOBILE) return;
  window.__SIMAX_MOBILE = 1;

  var css = ''
    /* 输入 16px 防 iOS 聚焦自动放大 */
    + '@media(max-width:820px){input,textarea,select{font-size:16px !important}}'
    /* 固定底栏换行 + 等分 + 安全区 */
    + '@media(max-width:720px){'
    + '.footbar{flex-wrap:wrap;gap:8px !important;padding:10px 12px calc(10px + env(safe-area-inset-bottom)) !important}'
    + '.footbar .btn,.footbar button{flex:1 1 30%;min-width:96px;padding:11px 8px !important;font-size:13px !important}'
    + '}'
    /* 点按目标 */
    + '@media(max-width:720px){a.go,.chip,.btn{min-height:34px}}'
    /* 双列字段行在窄屏换行（date/time 输入有固定最小宽，挤不下） */
    + '@media(max-width:560px){'
    + '.row2{flex-wrap:wrap}'
    + '.row2>div{flex:1 1 160px;min-width:160px}'
    + '}'
    /* 签名板：窄屏独占一行并允许收缩（canvas 属性宽 640 会撑住 flex 最小宽度） */
    + '@media(max-width:720px){'
    + '.sigbox{flex:1 1 100%;min-width:0}'
    + 'canvas{max-width:100%}'
    /* 触摸滚动惯性 */
    + 'body{-webkit-text-size-adjust:100%}';
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  /* ── 网格折叠 ── */
  function gridCols(el) {
    var cs = window.getComputedStyle(el);
    if (cs.display !== 'grid') return 0;
    var cols = (cs.gridTemplateColumns || '').split(' ').filter(function (x) { return x && x !== '0px'; });
    return cols.length;
  }
  function collapseGrids() {
    var w = window.innerWidth;
    var all = document.body ? document.body.getElementsByTagName('*') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.id === 'sxdk' || el.id === 'sxmask' || el.id === 'smxm') continue;
      var n = gridCols(el);
      if (!n) { if (el.__sxg) { el.style.gridTemplateColumns = ''; el.__sxg = 0; } continue; }
      var target = 0;
      if (w <= 560) target = n >= 3 ? 1 : 0;      /* 两列布局（如指标卡）保留，三列以上折单列 */
      else if (w <= 900 && n >= 3) target = 2;
      if (target && n > target) {
        if (!el.__sxg) el.__sxg = el.style.gridTemplateColumns || 'keep';
        el.style.gridTemplateColumns = 'repeat(' + target + ',minmax(0,1fr))';
      } else if (el.__sxg) {
        el.style.gridTemplateColumns = (el.__sxg === 'keep' ? '' : el.__sxg);
        el.__sxg = 0;
      }
    }
  }

  /* ── 表格滚动包装 ── */
  function wrapTables() {
    var tables = document.body ? document.body.getElementsByTagName('table') : [];
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i];
      var p = t.parentElement;
      if (p && p.__sxScroll) continue;
      /* 已在 overflow 容器内则只打标记 */
      var pcs = window.getComputedStyle(p);
      if (pcs.overflowX === 'auto' || pcs.overflowX === 'scroll') { p.__sxScroll = 1; continue; }
      var d = document.createElement('div');
      d.style.cssText = 'overflow-x:auto;-webkit-overflow-scrolling:touch';
      d.__sxScroll = 1;
      p.insertBefore(d, t);
      d.appendChild(t);
      t.style.minWidth = 'min-content';
    }
  }

  var timer = null;
  function apply() {
    collapseGrids();
    wrapTables();
  }
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; apply(); }, 120);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply);
  } else {
    apply();
  }
  /* 页面是动态渲染的：首帧后再补一轮，并监听尺寸变化 */
  setTimeout(apply, 400);
  setTimeout(apply, 1200);
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
})();
