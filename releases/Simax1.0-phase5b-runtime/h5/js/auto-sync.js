/* 通用自动云同步（auto-sync.js）
   ────────────────────────────────────────────────────────────
   目标：让"数据存在服务器、实时更新和调取"在业务页开箱即用。
   两件事：
     1) 检测到有效云端会话后自动开启云同步（免手动点开关）；
     2) 每 8 秒从云端只读拉取（syncNow pullOnly），有远端更新且
        页面无未保存编辑时自动刷新视图；正在录入绝不打断。

   设计约束：
   - 只读拉取：pullOnly 不把页面尚未确认的编辑推上云端；
   - 脏数据保护：页面表单值与基线不同视为"未保存编辑"，此时只记录
     "云端有更新"，不自动刷新，待用户保存/离开后下一轮再刷新；
   - 失败退避 2 倍（上限 60s），成功立即恢复；
   - 页面隐藏 / 弹窗打开 / 光标在输入框内时跳过本轮；
   - 未登录 / 未接入 SDK / 用户主动关闭同步时安静降级，显示角标说明；
   - 自带串行轮询，不依赖 live-sync.js，单文件接入。 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  if (root.SIMAX_AUTO_SYNC) return;

  var INTERVAL = 8000;
  var MIN_INTERVAL = 3000;
  var MAX_INTERVAL = 60000;
  var GATE_INTERVAL = 15000; // 未登录时低频探测会话出现

  var C = root.SIMAX_CLOUD;

  var state = {
    running: false,
    polling: false,
    gate: null,
    timer: null,
    inFlight: false,
    errors: 0,
    session: null,
    baseFingerprint: null,
    pendingRemote: false,
    lastError: '',
    lastPullAt: '',
    mode: 'local', // local | live | pending | error
    startedAt: '',
    ticks: 0,
    autoEnabled: false
  };

  function doc() { return root.document || null; }
  function now() { return new Date().toISOString(); }

  function hidden() {
    var d = doc();
    return !!(d && d.hidden);
  }
  function editing() {
    var d = doc();
    var a = d && d.activeElement;
    return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(String(a.tagName || '').toUpperCase()));
  }
  function modalOpen() {
    var d = doc();
    if (!d || typeof d.querySelector !== 'function') return false;
    return !!(d.querySelector('#sxmask.on') || d.querySelector('[data-live-modal="1"]'));
  }
  function safeToPoll() { return !hidden() && !modalOpen() && !editing(); }

  /* 页面表单指纹：用于识别"未保存编辑"。只取可见输入控件的值。 */
  function fingerprint() {
    var d = doc();
    if (!d || typeof d.querySelectorAll !== 'function') return '';
    var parts = [];
    try {
      var els = d.querySelectorAll('input,textarea,select');
      for (var i = 0; i < els.length; i++) {
        var e = els[i];
        var t = String(e.type || '').toLowerCase();
        if (t === 'password' || t === 'hidden' || t === 'submit' || t === 'button') continue;
        var k = e.name || e.id || ('#' + i);
        var v = e.value == null ? '' : String(e.value);
        parts.push(k + '=' + v);
      }
    } catch (err) { return ''; }
    return parts.join('&');
  }

  function hasUnsavedEdits() {
    if (state.baseFingerprint === null) return false;
    return fingerprint() !== state.baseFingerprint;
  }

  /* 轻量状态角标：让用户直观看到数据是否在服务器实时同步。 */
  var badgeEl = null;
  function ensureBadge() {
    if (badgeEl || !doc() || !doc().createElement) return badgeEl;
    var d = doc();
    var el = d.createElement('div');
    el.setAttribute('data-auto-sync-badge', '1');
    el.style.cssText = 'position:fixed;right:10px;top:10px;z-index:99999;' +
      'font:12px/1.4 -apple-system,system-ui,sans-serif;padding:4px 9px;' +
      'border-radius:12px;background:rgba(15,23,42,.78);color:#fff;' +
      'box-shadow:0 2px 8px rgba(0,0,0,.2);cursor:default;opacity:.9;';
    el.title = '点击可查看同步状态';
    try { (d.body || d.documentElement).appendChild(el); } catch (e) { return null; }
    badgeEl = el;
    return el;
  }
  function showBadge(mode, text) {
    state.mode = mode;
    var el = ensureBadge();
    if (!el) return;
    var map = {
      local: ['● 本机模式', '未登录或云同步未开启，数据仅存本机浏览器'],
      live: ['● 实时同步中', '已登录云端，数据每 8 秒与服务器同步'],
      pending: ['◐ 云端有更新', '检测到新数据，保存当前编辑后自动刷新'],
      error: ['● 同步异常', (text || '同步失败') + '，将自动重试']
    };
    var m = map[mode] || map.local;
    el.textContent = m[0];
    el.title = m[1] + (mode === 'live' && state.lastPullAt ? ('\n最近拉取：' + state.lastPullAt) : '');
    el.style.background = mode === 'live' ? 'rgba(16,185,129,.88)'
      : mode === 'error' ? 'rgba(239,68,68,.88)'
      : mode === 'pending' ? 'rgba(245,158,11,.9)'
      : 'rgba(100,116,139,.85)';
  }

  function refreshView() {
    var d = doc();
    if (!d || !d.location || typeof d.location.reload !== 'function') return false;
    try { d.location.reload(); return true; } catch (e) { return false; }
  }

  function delay() {
    var f = Math.pow(2, Math.min(state.errors, 3));
    return Math.min(MAX_INTERVAL, INTERVAL * f);
  }

  function schedule(immediate) {
    if (!state.polling) return;
    var setFn = typeof setTimeout !== 'undefined' ? setTimeout : null;
    if (!setFn) return;
    if (state.timer) clearTimeout(state.timer);
    state.timer = setFn(function () { state.timer = null; tick(false); }, immediate ? 0 : delay());
  }

  /* 一轮只读拉取。pullOnly 保证不推本地未确认编辑。 */
  async function pull() {
    if (!C || !C.available || !C.available()) return { skipped: true };
    if (!C.isOn || !C.isOn()) return { skipped: true };
    var r = await C.syncNow({ pullOnly: true });
    if (r && r.error) throw new Error((r.error && r.error.message) || '云同步失败');
    state.lastPullAt = now();
    state.lastError = '';
    var pulled = r && r.pulled ? r.pulled : 0;
    if (pulled > 0) {
      if (hasUnsavedEdits()) {
        state.pendingRemote = true;
        showBadge('pending');
        return { pulled: pulled, deferred: true };
      }
      state.pendingRemote = false;
      // 远端有新数据且本机无未保存编辑：刷新以调取最新
      showBadge('live');
      refreshView();
      return { pulled: pulled, refreshed: true };
    }
    if (state.pendingRemote && !hasUnsavedEdits()) {
      state.pendingRemote = false;
      refreshView();
      return { refreshed: true };
    }
    showBadge('live');
    return { pulled: 0 };
  }

  async function tick(force) {
    state.ticks++;
    if (!state.polling || state.inFlight) { schedule(false); return { skipped: true }; }
    if (!force && !safeToPoll()) { schedule(false); return { skipped: true }; }
    state.inFlight = true;
    try {
      var r = await pull();
      state.errors = 0;
      return r;
    } catch (e) {
      state.errors++;
      state.lastError = (e && e.message) || String(e || '同步失败');
      showBadge('error', state.lastError);
      return { ok: false, error: state.lastError };
    } finally {
      state.inFlight = false;
      if (state.polling) schedule(false);
    }
  }

  /* 检测云会话；有会话但开关关闭 → 自动开启（一次）。 */
  async function resolveSession() {
    if (!C || !C.available || !C.available()) return null;
    var s = null;
    try { s = await C.session(); } catch (e) { return null; }
    if (!s) return null;
    state.session = s;
    if (C.isOn && !C.isOn() && C.setOn) {
      C.setOn(true);
      state.autoEnabled = true;
    }
    return s;
  }

  function startPolling() {
    if (state.polling) return;
    state.polling = true;
    state.errors = 0;
    state.baseFingerprint = fingerprint();
    schedule(true);
  }

  function stopPolling() {
    state.polling = false;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  }

  function stopGate() {
    if (state.gate) { clearInterval(state.gate); state.gate = null; }
  }

  /* 未登录时低频探测：一旦用户在页面内登录后，自动开启并启动轮询。 */
  function startGate() {
    if (state.gate) return;
    var gateFn = typeof setInterval !== 'undefined' ? setInterval : null;
    if (!gateFn) return;
    state.gate = gateFn(function () { init(); }, GATE_INTERVAL);
  }

  async function init() {
    if (state.running && state.polling) return;
    state.running = true;
    var s = await resolveSession();
    if (!s) { showBadge('local'); startGate(); return; }
    stopGate();
    if (!C.isOn || !C.isOn()) { showBadge('local'); startGate(); return; }
    showBadge('live');
    state.startedAt = now();
    startPolling();
  }

  var api = {
    start: function () { state.running = false; return init(); },
    stop: function () { stopPolling(); stopGate(); state.running = false; showBadge('local'); return api; },
    kick: function () { return tick(true); },
    pull: pull,
    fingerprint: fingerprint,
    hasUnsavedEdits: hasUnsavedEdits,
    markSaved: function () { state.baseFingerprint = fingerprint(); state.pendingRemote = false; },
    state: function () {
      return {
        running: state.running, polling: state.polling, ticks: state.ticks,
        errors: state.errors, mode: state.mode, pendingRemote: state.pendingRemote,
        autoEnabled: state.autoEnabled, lastError: state.lastError,
        lastPullAt: state.lastPullAt, startedAt: state.startedAt
      };
    },
    _setInterval: INTERVAL
  };

  root.SIMAX_AUTO_SYNC = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  /* 浏览器环境自启动：脚本置于页面底部，DOM 基本就绪；用 load 兜底。 */
  if (root.document) {
    var go = function () { api.start(); };
    if (doc().readyState === 'loading') {
      doc().addEventListener('DOMContentLoaded', go);
    } else {
      go();
    }
  }
})();
