/* 浏览器端 wx 适配层
   目的：让《workbuddy-cloud-sdk》在 H5 里原样运行，从而与小程序共用
   同一套云协议、同一张 pco_docs 表、同一套 OTP 登录，
   不需要为 H5 单独维护一份云客户端实现。

   SDK 实际只用到 wx.request 与 wx.getRandomValues，
   其余两个（小程序跳转 / 微信支付）在浏览器里是空实现。 */
(function () {
  if (window.wx && window.wx.__simaxShim) return;

  var TIMEOUT = 30000;

  function buildQuery(data) {
    if (!data) return '';
    var parts = [];
    Object.keys(data).forEach(function (k) {
      var v = data[k];
      if (v === undefined || v === null) return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    });
    return parts.length ? '?' + parts.join('&') : '';
  }

  function shimRequest(opt) {
    opt = opt || {};
    var url = opt.url || '';
    var method = String(opt.method || 'GET').toUpperCase();
    var header = opt.header || opt.headers || {};
    var data = opt.data;
    var isBinary = opt.responseType === 'arraybuffer';

    /* GET / HEAD 的 data 拼到查询串，其余走 body */
    if (data !== undefined && data !== null && (method === 'GET' || method === 'HEAD')) {
      url += buildQuery(data);
      data = undefined;
    }

    var body;
    if (data !== undefined && data !== null) {
      if (typeof data === 'string' || data instanceof ArrayBuffer || (typeof Blob !== 'undefined' && data instanceof Blob)) {
        body = data;
      } else {
        body = JSON.stringify(data);
        if (!header['Content-Type'] && !header['content-type']) header['Content-Type'] = 'application/json';
      }
    }

    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, opt.timeout || TIMEOUT);
    var done = false;

    function finish(fn, arg) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (typeof fn === 'function') fn(arg);
      if (typeof opt.complete === 'function') opt.complete(arg);
    }

    fetch(url, {
      method: method,
      headers: header,
      body: body,
      signal: ctrl ? ctrl.signal : undefined,
      credentials: 'omit',
      cache: 'no-store'
    }).then(function (res) {
      var h = {};
      try { res.headers.forEach(function (v, k) { h[k] = v; }); } catch (e) { }

      if (isBinary) {
        return res.arrayBuffer().then(function (buf) {
          finish(opt.success, { statusCode: res.status, data: buf, header: h });
        });
      }
      return res.text().then(function (txt) {
        var out = txt;
        /* 与小程序一致：能解析成 JSON 就给对象，否则给原始文本 */
        if (txt && (txt.charAt(0) === '{' || txt.charAt(0) === '[')) {
          try { out = JSON.parse(txt); } catch (e) { out = txt; }
        }
        finish(opt.success, { statusCode: res.status, data: out, header: h });
      });
    }).catch(function (err) {
      var msg = (err && err.name === 'AbortError')
        ? 'request:fail timeout'
        : 'request:fail ' + String((err && err.message) || err);
      finish(opt.fail, { errMsg: msg });
    });

    return {
      abort: function () {
        if (ctrl) ctrl.abort();
        finish(opt.fail, { errMsg: 'request:fail abort' });
      }
    };
  }

  var wxShim = {
    __simaxShim: true,

    request: shimRequest,

    getRandomValues: function (arr) {
      if (window.crypto && window.crypto.getRandomValues) return window.crypto.getRandomValues(arr);
      for (var i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
      return arr;
    },

    /* ── 同步存储三件套 ──
       SDK 的会话管理（登录态持久化）走 wx.getStorageSync/setStorageSync/removeStorageSync。
       此前缺失 → 会话写入被静默吞掉、读取永远 null →
       「验证码已校验但登录会话未建立」且云同步永远处于未登录状态。 */
    getStorageSync: function (key) {
      try { return localStorage.getItem(key); } catch (e) { return ''; }
    },
    setStorageSync: function (key, value) {
      try {
        localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
      } catch (e) { }
    },
    removeStorageSync: function (key) {
      try { localStorage.removeItem(key); } catch (e) { }
    },
    clearStorageSync: function () {
      try { localStorage.clear(); } catch (e) { }
    },

    /* 浏览器里没有小程序跳转，返回失败让上层安静降级 */
    navigateToMiniProgram: function (opt) {
      if (opt && typeof opt.fail === 'function') opt.fail({ errMsg: 'navigateToMiniProgram:fail unsupported' });
    },

    /* 微信支付在 H5 走商户自有收银台，这里不参与 */
    requestVirtualPayment: function (opt) {
      if (opt && typeof opt.fail === 'function') opt.fail({ errMsg: 'requestVirtualPayment:fail unsupported' });
    }
  };

  window.wx = wxShim;
})();
