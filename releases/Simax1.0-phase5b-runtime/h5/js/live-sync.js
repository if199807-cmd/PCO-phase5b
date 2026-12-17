/* 近实时轮询（live-sync.js）
   ────────────────────────────────────────────────────────────
   职责：只负责"何时拉"，不负责"拉什么、怎么渲染"。页面传入 pull 回调。
   设计约束：
   - 单次串行，绝不并发叠加请求；
   - 页面隐藏、弹窗打开、光标在输入框内时跳过本轮，避免打断编辑；
   - 失败按 2 倍退避（上限 60 秒），成功立即恢复默认间隔；
   - 页面卸载/退出登录可 stop，定时器不泄漏。 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  if (root.SIMAX_LIVE) return;

  var DEFAULT_INTERVAL = 8000;
  var MIN_INTERVAL = 3000;
  var MAX_INTERVAL = 60000;

  var state = {
    running: false,
    ticks: 0,
    errors: 0,
    lastOkAt: '',
    lastError: '',
    interval: DEFAULT_INTERVAL,
    pull: null,
    shouldPoll: null,
    onError: null,
    timer: null,
    inFlight: false
  };

  function doc() {
    return typeof document !== 'undefined' ? document : (root.document || null);
  }

  function hidden() {
    var d = doc();
    return !!(d && d.hidden);
  }

  function modalOpen() {
    var d = doc();
    if (!d || typeof d.querySelector !== 'function') return false;
    return !!(d.querySelector('#woCand') || d.querySelector('#sxmask.on') ||
      d.querySelector('[data-live-modal="1"]'));
  }

  function editing() {
    var d = doc();
    var a = d && d.activeElement;
    return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(String(a.tagName || '').toUpperCase()));
  }

  function defaultShouldPoll() {
    return !hidden() && !modalOpen() && !editing();
  }

  function canPoll() {
    if (typeof state.shouldPoll === 'function') {
      return !!state.shouldPoll() && defaultShouldPoll();
    }
    return defaultShouldPoll();
  }

  function delay() {
    var factor = Math.pow(2, Math.min(state.errors, 3));
    return Math.min(MAX_INTERVAL, state.interval * factor);
  }

  function schedule(immediate) {
    if (!state.running) return;
    var timers = root.SIMAX_LIVE && root.SIMAX_LIVE._timers ? root.SIMAX_LIVE._timers : null;
    var setFn = (timers && timers.setTimeout) || (typeof setTimeout !== 'undefined' ? setTimeout : null);
    var clearFn = (timers && timers.clearTimeout) || (typeof clearTimeout !== 'undefined' ? clearTimeout : null);
    if (!setFn) return;
    if (state.timer && clearFn) clearFn(state.timer);
    state.timer = setFn(function () { state.timer = null; tick(false); }, immediate ? 0 : delay());
  }

  /** 跑一轮。force=true 时忽略"页面隐藏/编辑中"判断，用于手动触发。 */
  async function tick(force) {
    state.ticks++;
    var allowed = force ? !!state.pull : canPoll();
    if (!allowed || !state.pull || state.inFlight) {
      if (state.running) schedule(false);
      return { skipped: true };
    }
    state.inFlight = true;
    try {
      await state.pull();
      state.errors = 0;
      state.lastOkAt = new Date().toISOString();
      state.lastError = '';
      return { ok: true };
    } catch (e) {
      state.errors++;
      state.lastError = (e && e.message) || String(e || '同步失败');
      if (typeof state.onError === 'function') {
        try { state.onError(state.lastError, state.errors); } catch (ignored) { }
      }
      return { ok: false, error: state.lastError };
    } finally {
      state.inFlight = false;
      if (state.running) schedule(false);
    }
  }

  function start(opts) {
    opts = opts || {};
    if (typeof opts.pull !== 'function') throw new Error('live-sync: pull 回调必填');
    stop();
    var iv = Number(opts.interval || DEFAULT_INTERVAL);
    state.interval = Math.max(MIN_INTERVAL, Math.min(MAX_INTERVAL, iv));
    state.pull = opts.pull;
    state.shouldPoll = typeof opts.shouldPoll === 'function' ? opts.shouldPoll : null;
    state.onError = typeof opts.onError === 'function' ? opts.onError : null;
    state.errors = 0;
    state.running = true;
    schedule(!!opts.immediate);
    return api;
  }

  function stop() {
    state.running = false;
    var timers = root.SIMAX_LIVE && root.SIMAX_LIVE._timers ? root.SIMAX_LIVE._timers : null;
    var clearFn = (timers && timers.clearTimeout) || (typeof clearTimeout !== 'undefined' ? clearTimeout : null);
    if (state.timer && clearFn) clearFn(state.timer);
    state.timer = null;
    return api;
  }

  function kick() { return tick(true); }

  function snapshot() {
    return {
      running: state.running,
      ticks: state.ticks,
      errors: state.errors,
      interval: state.interval,
      nextDelay: delay(),
      lastOkAt: state.lastOkAt,
      lastError: state.lastError,
      inFlight: state.inFlight
    };
  }

  var api = {
    start: start,
    stop: stop,
    tick: tick,
    kick: kick,
    state: snapshot,
    DEFAULT_INTERVAL: DEFAULT_INTERVAL,
    _reset: function () {
      stop();
      state.ticks = 0; state.errors = 0; state.lastOkAt = '';
      state.lastError = ''; state.pull = null; state.shouldPoll = null;
      state.onError = null; state.inFlight = false;
      return api;
    }
  };

  root.SIMAX_LIVE = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
