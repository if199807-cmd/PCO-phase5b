/* PDF 品牌注入（LOGO dataURL，file:// 安全）
   ────────────────────────────────────────────────────────────
   纯片段生成 brandHeaderHTML() 不触碰 DOM，可 node 单测；
   injectLogo/oncloneHook/drawLogoOnCanvas/ready 处理浏览器 PDF 渲染上下文。
   任何一步失败都静默降级，绝不影响导出主流程。 */
(function (root) {
  'use strict';

  var LOGO_DATAURL = root.XICO_LOGO_DATAURL || '';
  var img = null;

  /** 允许单测/宿主注入 dataURL（业务页面由 xico-logo.dataurl.js 预置）。 */
  function setLogoDataURL(url) {
    LOGO_DATAURL = String(url || '');
    img = null;
    return LOGO_DATAURL;
  }

  /** 纯函数：返回首页/页头 LOGO 片段。空 dataURL 时返回空串（降级）。 */
  function brandHeaderHTML() {
    if (!LOGO_DATAURL) return '';
    return '<img class="pdf-brand-logo" src="' + LOGO_DATAURL + '"'
      + ' alt="XICO 希科智控" style="height:26px;width:auto;vertical-align:middle;margin-right:10px">';
  }

  /** 在 node 内首个 .pdf-brand-header 前插 LOGO（去重）；无头部时插到 node 最前。 */
  function injectLogo(node) {
    try {
      if (!node || !LOGO_DATAURL || node.querySelector('.pdf-brand-logo')) return false;
      var doc = node.ownerDocument || (typeof document !== 'undefined' ? document : null);
      if (!doc) return false;
      var header = node.querySelector ? node.querySelector('.pdf-brand-header') : null;
      var holder = header || node;
      var tmp = doc.createElement('div');
      tmp.innerHTML = brandHeaderHTML();
      var el = tmp.firstChild;
      if (!el) return false;
      holder.insertBefore(el, holder.firstChild);
      return true;
    } catch (e) { return false; }
  }

  /**
   * html2canvas onclone 钩子：在克隆文档中注入 dataURL <img>，
   * 规避 file:// 相对路径外链导致的 canvas taint 与解码时序问题。
   * @param {String} sel 页头选择器（如 '.pdf-brand-header' / '.cover'）
   */
  function oncloneHook(sel) {
    return function (clonedDoc) {
      try {
        if (!clonedDoc || !LOGO_DATAURL) return;
        var target = clonedDoc.querySelector(sel || '.pdf-brand-header') || clonedDoc.body;
        if (!target || target.querySelector('.pdf-brand-logo')) return;
        var el = clonedDoc.createElement('img');
        el.className = 'pdf-brand-logo';
        el.src = LOGO_DATAURL;
        el.alt = 'XICO 希科智控';
        el.style.height = '26px';
        el.style.width = 'auto';
        el.style.verticalAlign = 'middle';
        el.style.marginRight = '10px';
        target.insertBefore(el, target.firstChild);
      } catch (e) { /* 品牌失败不影响导出 */ }
    };
  }

  /** 预加载 Image；board-pdf 导出前 await，保证 drawImage 同步可用。 */
  function ready() {
    if (!LOGO_DATAURL) return Promise.resolve(false);
    if (img && img.complete) return Promise.resolve(true);
    if (typeof Image === 'undefined') return Promise.resolve(false);
    return new Promise(function (resolve) {
      var image = new Image();
      image.onload = function () { img = image; resolve(true); };
      image.onerror = function () { img = null; resolve(false); };
      image.src = LOGO_DATAURL;
      if (image.complete && image.naturalWidth) { img = image; resolve(true); }
    });
  }

  /** 在 Canvas 页头绘制 LOGO（按比例适配 w×h）；未就绪时静默跳过。 */
  function drawLogoOnCanvas(ctx, x, y, w, h) {
    try {
      if (!ctx || typeof ctx.drawImage !== 'function') return false;
      /* 惰性初始化：未调用 ready() 的内联 html2canvas 页也能自动加载 LOGO，
         一处覆盖全部导出点；dataURL 无网络请求，重复创建不产生外链。 */
      if (!img && LOGO_DATAURL && typeof Image !== 'undefined') {
        try {
          var lazy = new Image();
          lazy.onload = function () { img = lazy; };
          lazy.onerror = function () { img = null; };
          lazy.src = LOGO_DATAURL;
          if (lazy.complete && lazy.naturalWidth) img = lazy;
        } catch (e) { return false; }
      }
      if (!img || !img.complete || !img.naturalWidth) return false;
      ctx.drawImage(img, Number(x) || 0, Number(y) || 0, Number(w) || 44, Number(h) || 22);
      return true;
    } catch (e) { return false; }
  }

  var API = {
    get LOGO_DATAURL() { return LOGO_DATAURL; },
    setLogoDataURL: setLogoDataURL,
    brandHeaderHTML: brandHeaderHTML, injectLogo: injectLogo,
    oncloneHook: oncloneHook, drawLogoOnCanvas: drawLogoOnCanvas, ready: ready
  };
  root.PDFBrand = API;
  /* 内联 html2canvas 页不显式 await ready()：模块加载即预载 dataURL Image，
     使第 2 页起的 drawLogoOnCanvas 同步可用；未就绪/失败时静默降级。 */
  if (LOGO_DATAURL && typeof Image !== 'undefined') { try { ready(); } catch (e) { } }
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
