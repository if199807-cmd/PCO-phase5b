/* Simax1.0 云同步（H5 端）
   ────────────────────────────────────────────────────────────
   与小程序共用同一套云端：pco_docs 表 + 手机验证码登录。
   两端读写同一批 pco_* 键，因此在任一端改动，另一端拉取后即是同一份数据。

   同步策略（双向合并，不是简单覆盖）：
   1. 每个键记录本地最后修改时间（pco_mtime），业务代码无需改动
   2. 拉取远端后逐键比较：内容相同跳过；不同则按时间新旧决定谁覆盖谁
   3. 本地改动防抖 1.5s 后只上行该键，避免整表来回传

   项目级分键（04 §5.2 H1-H8）：4 个设施域业务键按 ::<projectId> 分键，
   doc_key / localStorage 物理键 / pco_mtime map key 三者同构；
   KEYS 只存逻辑裸键；业务代码读写逻辑键由本层 getItem/setItem 劫持透明重定向。

   ADR-15 S-02：建议键按 id 做 stateRev 单调序逐条合并；
   _meta.rev/baseRev/opId 并发冲突时停止自动覆盖，写本地 pco_plan_conflict_v1。

   自我降级：SDK 加载失败 / 未登录 / 未开启同步时全部静默返回，
   页面照旧读写 localStorage，不因云的问题影响业务。 */
(function () {
  if (window.SIMAX_CLOUD) return;

  var TABLE = 'pco_docs';
  var ON_KEY = 'pco_cloud_on';
  var LAST_KEY = 'pco_cloud_last';
  var MTIME_KEY = 'pco_mtime';

  /* 与小程序 sync.js 的 ALL_KEYS / store.js 的 LEDGER 保持一致：19 个业务键（其中 4 个按项目分键） */
  var KEYS = [
    'pco_customers_v1', 'pco_risk_v1', 'pco_quote_v3', 'pco_quote_v3_co', 'pco_quote_v3_name',
    'pco_plan_v1', 'pco_contract_v1', 'pco_contract_active', 'pco_workorders_v1',
    'pco_service_order_v1', 'pco_temp_orders_v1', 'pco_plan_facility_v1', 'pco_facility_log_v1',
    'pco_report_v1', 'pco_invoice_v1', 'pco_invoice_v1_rec', 'pco_region_learn_v1',
    'pco_plan_facility_v2', 'pco_plan_suggest_v1'
  ];

  /* ── 写入错误可见化（RLS 上线前置配套）──────────────────────────
     旧逻辑两处 upsert 用 catch 静默吞错，灰度期无法定位 RLS 拒绝。
     这里只增加诊断入口：不改动 flush()/syncNow() 的既有返回结构与字段。 */
  var WRITE_DENIED_MSG = '无该单位写入权限或会话未同步';
  var lastErrors = [];

  /** 把云端错误映射为可展示文本：42501 / check constraint / permission denied → 中文提示；
      其余错误原样保留（code 与 message 都不改写）。纯函数，无副作用。 */
  function mapWriteError(e) {
    var code = '';
    var msg = '';
    if (e && typeof e === 'object') {
      code = String(e.code || e.status || e.statusCode || e.errCode || '');
      msg = String(e.message || e.msg || e.details || e.hint || e.description || '');
    } else {
      msg = (e === null || e === undefined) ? '' : String(e);
    }
    var text = (code + ' ' + msg).toLowerCase();
    if (code === '42501' || text.indexOf('permission denied') >= 0 ||
        text.indexOf('check constraint') >= 0 || text.indexOf('row-level security') >= 0) {
      return WRITE_DENIED_MSG;
    }
    return msg || code || String(e || '写入失败');
  }

  /** 记录一次写入失败（有界缓冲，避免长时间同步撑爆内存）。 */
  function recordWriteError(e) {
    try {
      if (lastErrors.length >= 50) lastErrors.shift();
      lastErrors.push({ at: new Date().toISOString(), message: mapWriteError(e) });
    } catch (ignore) { /* 诊断失败绝不阻断同步主流程 */ }
  }

  /* 统一契约层必须先于本脚本加载（页面已加加载断言） */
  var PS = window.PlanSchema;
  if (!PS) {
    window.SIMAX_CLOUD = {
      available: function () { return false; }, isOn: function () { return false; },
      setOn: function () { }, lastSync: function () { return ''; },
      syncNow: function () { return Promise.resolve({ error: { message: 'PlanSchema 未加载' } }); },
      flush: function () { return Promise.resolve({ ok: 0, failed: 0 }); },
      KEYS: KEYS,
      lastErrors: function () { return lastErrors.slice(); },
      mapWriteError: mapWriteError,
      initError: new Error('PlanSchema 未加载：请确认 js/plan-schema.js 先于 simax-cloud.js')
    };
    return;
  }

  var SUGGEST = 'pco_plan_suggest_v1';

  // The isolated test package keeps project storage helpers and has no cloud client.
  var cloud = null, initErr = new Error('独立测试副本：云同步已关闭');
  function available() { return false; }
  function isOn() { try { return localStorage.getItem(ON_KEY) === '1'; } catch (e) { return false; } }
  function setOn(v) { try { localStorage.setItem(ON_KEY, v ? '1' : '0'); } catch (e) { } }
  function lastSync() { try { return localStorage.getItem(LAST_KEY) || ''; } catch (e) { return ''; } }
  function stampLast() {
    var d = new Date(), p = function (n) { return n < 10 ? '0' + n : '' + n; };
    var s = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    try { localStorage.setItem(LAST_KEY, s); } catch (e) { }
    return s;
  }

  /* 本地项目上下文（pco_project_v1 是本地键，不进 19 同步键） */
  function activePid() { return PS.activeProjectId(localStorage); }
  function setActiveProject(pid) { return PS.setActiveProject(localStorage, pid); }
  function listProjects() { return PS.listProjects(localStorage); }

  function getMtime() {
    try { return JSON.parse(localStorage.getItem(MTIME_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function setMtime(m) {
    try { localStorage.setItem(MTIME_KEY, JSON.stringify(m)); } catch (e) { }
  }
  /* mtime map key 与 doc_key 同构：一律物理键 */
  function markLocal(key, t) {
    var m = getMtime();
    m[PS.physicalKey(PS.baseKeyOf(key), activePid())] = t || Date.now();
    setMtime(m);
  }

  function storageKey(key){return window.TenantScope?window.TenantScope.tenantKey(key):key;}
  function rawSet(key,value){return Storage.prototype.setItem.call(localStorage,storageKey(key),value);}
  function rawGet(key){return Storage.prototype.getItem.call(localStorage,storageKey(key));}
  function rawRemove(key){return Storage.prototype.removeItem.call(localStorage,storageKey(key));}

  /* ── 拦截 localStorage 写入：逻辑键 → 物理键；业务代码完全不用改 ── */
  localStorage.removeItem = function (k) {
    rawRemove(PS.physicalKey(PS.baseKeyOf(k), activePid()));
  };
  localStorage.setItem = function (k, v) {
    var base = PS.baseKeyOf(k);
    var pk = PS.physicalKey(base, activePid());
    rawSet(pk, v);
    if (KEYS.indexOf(base) >= 0) {
      markLocal(pk, Date.now());
      schedulePush(pk);
    }
  };

  /* ── 拦截读取：分键逻辑键重定向到当前项目物理键；默认项目回退无后缀旧档 ── */
  localStorage.getItem = function (k) {
    var base = PS.baseKeyOf(k);
    if (base === k && PS.isSharded(base)) {
      var pk = PS.physicalKey(base, activePid());
      var v = rawGet(pk);
      if ((v === null || v === '') && activePid() === PS.DEFAULT_PROJECT_ID) return rawGet(k);
      return v;
    }
    return rawGet(k);
  };

  /* ── 上行队列（pending 内为物理键） ── */
  var pending = {}, timer = null, pushing = false;

  function schedulePush(key) {
    if (!available() || !isOn()) return;
    pending[key] = 1;
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; flush(); }, 1500);
  }

  /* 物理键直读（同步层专用，不经过业务兜底） */
  function readKey(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  /* 逻辑键读取：带后缀 → 无后缀旧档（仅默认项目）→ 空档 */
  function readLogical(base, pid) {
    var pk = PS.physicalKey(PS.baseKeyOf(base), pid);
    var raw = readKey(pk);
    if ((raw === null || raw === '') && pid === PS.DEFAULT_PROJECT_ID && PS.isSharded(PS.baseKeyOf(base))) {
      return rawGet(base);
    }
    return raw;
  }
  function writePhysical(k, raw) {
    rawSet(PS.physicalKey(PS.baseKeyOf(k), activePid()), raw);
  }
  function writeConflict(kind, key, localVal, remoteVal, detail) {
    try {
      var list = JSON.parse(rawGet(PS.CONFLICT_KEY) || '[]');
      if (!Array.isArray(list)) list = [];
      list.push({
        key: key, kind: kind, detail: detail || '',
        local: localVal === undefined ? null : localVal,
        remote: remoteVal === undefined ? null : remoteVal,
        at: new Date().toISOString()
      });
      rawSet(PS.CONFLICT_KEY, JSON.stringify(list.slice(-20)));
    } catch (e) { }
  }

  async function session() {
    if (!available()) return null;
    try {
      var r = await cloud.auth.getSession();
      if (!r || r.error || !r.data || !r.data.user) return null;
      var u = r.data.user;
      /* phone 是云端会话的真实归属手机号，供客户看板核验会话-账号一致；
         name 仍保留原有 name||email||phone 兜底语义不变。 */
      return { id: u.id || '', name: u.name || u.email || u.phone || '', phone: u.phone || '' };
    } catch (e) { return null; }
  }

  async function flush() {
    if (pushing || !available() || !isOn()) return;
    var keys = Object.keys(pending);
    if (!keys.length) return;
    pushing = true;
    var s = await session();
    if (!s) { pushing = false; return; }

    var ok = 0, failed = 0;
    for (var i = 0; i < keys.length; i++) {
      /* pending 内是物理键；flush 恒写带后缀 doc_key，永不覆盖无后缀旧档 */
      var key = keys[i];
      delete pending[key];
      var raw = readKey(key);
      if (raw === null || raw === '') continue;
      var val;
      try { val = JSON.parse(raw); } catch (e) { continue; }
      try {
        /* additive：无租户上下文时 tagDocKey 恒等，存量同步字节不变 */
        var dk = window.TenantScope ? window.TenantScope.tagDocKey(key) : key;
        var r = await cloud.database.from(TABLE).upsert({
          doc_key: dk,
          payload: val,
          owner_name: s.name || null,
          updated_at: new Date().toISOString(),
          /* 被 DB 校验的声明：无上下文恒为 t_default，旧策略不认识该列也不会报错 */
          tenant_id: (window.TenantScope && window.TenantScope.activeTenantId)
            ? window.TenantScope.activeTenantId() : 't_default'
        }).select();
        if (r && r.error) { failed++; recordWriteError(r.error); } else ok++;
      } catch (e) { failed++; recordWriteError(e); }
    }
    pushing = false;
    if (ok) stampLast();
    return { ok: ok, failed: failed };
  }

  /* ── 双向合并 ── */
  async function syncNow(opts) {
    opts = opts || {};
    if (!available()) return { error: { message: initErr ? String(initErr.message || initErr) : '云服务未接入' } };
    var s = await session();
    if (!s) return { error: { message: '未登录' } };

    var rows;
    try {
      var r = await cloud.database.from(TABLE).select('doc_key,payload,updated_at');
      if (r && r.error) return { error: r.error };
      rows = (r && r.data) || [];
    } catch (e) {
      return { error: { message: (e && e.message) || '读取云端失败' } };
    }

    /* 项目注册表先于过滤发现（04 §6.2 / PK-13） */
    try {
      var ctx = PS.readProjectContext(localStorage);
      ctx.projects = ctx.projects || [];
      PS.discoverProjects(rows).forEach(function (ref) {
        if (!ctx.projects.some(function (p) { return p.id === ref.id; })) ctx.projects.push(ref);
      });
      PS.writeProjectContext(localStorage, ctx);
    } catch (e) { }

    var currentPid = activePid();
    var remote = {};
    rows.forEach(function (row) {
      if (!row || !row.doc_key) return;
      if (row.doc_key.indexOf('__') === 0) return;
      /* additive 记录级隔离：无上下文恒真；存量无标记行归默认单位 */
      if (window.TenantScope && !window.TenantScope.rowVisibleToTenant(row.doc_key)) return;
      remote[row.doc_key] = row;
    });

    var mtime = getMtime();
    var pulled = 0, pushed = 0, skipped = 0, conflicts = 0;

    /* 云端 → 本地：仅活跃项目行 + 默认项目无后缀旧档 */
    Object.keys(remote).forEach(function (k) {
      var base = PS.baseKeyOf(k);
      if (KEYS.indexOf(base) < 0) return;
      if (!PS.rowVisibleToProject(k, currentPid)) return;
      var row = remote[k];
      var pk = PS.physicalKey(base, currentPid);
      var remRaw = JSON.stringify(row.payload);
      var locRaw = readKey(pk);

      /* ADR-15 S-02：建议键按 id 逐条合并；比较必须先归一化 baseKey */
      if (PS.baseKeyOf(k) === SUGGEST) {
        var localSug = {};
        var rawSug = locRaw || (currentPid === PS.DEFAULT_PROJECT_ID ? rawGet(base) : '');
        if (rawSug) { try { localSug = JSON.parse(rawSug) || {}; } catch (e) { localSug = {}; } }
        var merged = PS.mergeSuggestionsById(localSug, row.payload || {});
        if (merged.conflicts && merged.conflicts.length) {
          conflicts += merged.conflicts.length;
          writeConflict('suggest-rev', pk, localSug, row.payload, '同 id 同 stateRev 冲突，需人工裁决');
        }
        /* 冲突清单只落 pco_plan_conflict_v1，不污染建议 payload */
        var storedSuggestion = Object.assign({}, merged);
        delete storedSuggestion.conflicts;
        var mergedRaw = JSON.stringify(storedSuggestion);
        if (locRaw !== mergedRaw) {
          writePhysical(pk, mergedRaw);
          markLocal(pk, Date.parse(row.updated_at || '') || Date.now());
          pulled++;
        } else skipped++;
        return;
      }

      if (locRaw !== null && locRaw !== '') {
        var a, b;
        try { a = JSON.stringify(JSON.parse(locRaw)); } catch (e) { a = locRaw; }
        try { b = remRaw; } catch (e) { b = remRaw; }
        if (a === b) { skipped++; return; }
        /* _meta 并发冲突：停止自动覆盖 */
        var lm = null, rm = null;
        try { lm = (JSON.parse(locRaw) || {})._meta || null; } catch (e) { }
        try { rm = (row.payload || {})._meta || null; } catch (e) { }
        var verdict = PS.detectMetaConflict(rm, lm);
        if (verdict === 'echo') { skipped++; return; }
        if (verdict === 'conflict') {
          conflicts++;
          writeConflict('meta-rev', pk, JSON.parse(locRaw), row.payload, 'remote.rev/baseRev 与本地并发');
          return;
        }
        var rt = Date.parse(row.updated_at || '') || 0;
        var lt = mtime[pk] || 0;
        if (rt > lt) {
          writePhysical(pk, remRaw);
          markLocal(pk, rt);
          pulled++;
        }
        /* 本地更新 → 留给下面的上行处理 */
      } else {
        writePhysical(pk, remRaw);
        markLocal(pk, Date.parse(row.updated_at || '') || Date.now());
        pulled++;
      }
    });

    /* 本地 → 云端（只推本地较新或云端没有的，doc_key 恒为物理键）
       pullOnly=true 供页面定时只读拉取使用：绝不把未确认的本地编辑推上去 */
    if (!opts.pullOnly) {
    for (var i = 0; i < KEYS.length; i++) {
      var key = KEYS[i];
      var pk2 = PS.physicalKey(key, currentPid);
      var raw = readLogical(key, currentPid);
      if (raw === null || raw === '') continue;
      var val;
      try { val = JSON.parse(raw); } catch (e) { continue; }

      /* 与 flush 的 doc_key 打标保持同构（无上下文仍为原 pk2） */
      var rrow = remote[window.TenantScope ? window.TenantScope.tagDocKey(pk2) : pk2];
      if (rrow) {
        var same = false;
        try { same = JSON.stringify(rrow.payload) === JSON.stringify(val); } catch (e) { }
        if (same) continue;
        var rt2 = Date.parse(rrow.updated_at || '') || 0;
        var lt2 = getMtime()[pk2] || 0;
        if (rt2 >= lt2) continue; /* 云端不旧，已在上面下行过 */
      }
      try {
        var rr = await cloud.database.from(TABLE).upsert({
          /* 与 flush / 下行查找同构：无上下文恒等，租户上下文下写自己的 doc_key */
          doc_key: window.TenantScope ? window.TenantScope.tagDocKey(pk2) : pk2,
          payload: val,
          owner_name: s.name || null,
          updated_at: new Date().toISOString(),
          /* 与 flush 同构：tenant_id 是被校验的声明，无上下文恒为 t_default */
          tenant_id: (window.TenantScope && window.TenantScope.activeTenantId)
            ? window.TenantScope.activeTenantId() : 't_default'
        }).select();
        if (rr && !rr.error) pushed++;
        else recordWriteError((rr && rr.error) || 'upsert 未返回成功');
      } catch (e) { recordWriteError(e); }
    }
    }

    if (pulled || pushed) stampLast();
    var res = {
      ok: true, pulled: pulled, pushed: pushed, skipped: skipped,
      conflicts: conflicts, projectId: currentPid, user: s
    };
    if (opts.reload && pulled) setTimeout(function () { location.reload(); }, 400);
    return res;
  }

  /* ── 登录 ── */
  async function sendOtp(phone) {
    if (!available()) return { error: { message: '云服务未接入' } };
    try { return await cloud.auth.sendOtp({ phone: phone }); }
    catch (e) { return { error: { message: (e && e.message) || '验证码发送失败' } }; }
  }

  async function verifyOtp(phone, challenge, token) {
    if (!available()) return { error: { message: '云服务未接入' } };
    try {
      return await cloud.auth.verifyOtp({
        phone: phone,
        verificationId: challenge.verificationId,
        isExistingUser: challenge.isExistingUser,
        token: token
      });
    } catch (e) { return { error: { message: (e && e.message) || '登录失败' } }; }
  }

  async function signOut() {
    if (!available()) return;
    try { await cloud.auth.signOut(); } catch (e) { }
    setOn(false);
    if (timer) clearTimeout(timer);
    pending = {};
  }

  window.SIMAX_CLOUD = {
    available: available, isOn: isOn, setOn: setOn, lastSync: lastSync,
    session: session, sendOtp: sendOtp, verifyOtp: verifyOtp, signOut: signOut,
    syncNow: syncNow, flush: flush, KEYS: KEYS, initError: initErr,
    /* 写入诊断：仅额外暴露，不改 {ok,failed} / syncNow 返回的既有字段 */
    lastErrors: function () { return lastErrors.slice(); },
    mapWriteError: mapWriteError,
    activeProjectId: activePid, setActiveProject: setActiveProject, listProjects: listProjects,
    physicalKey: function (key) { return PS.physicalKey(PS.baseKeyOf(key), activePid()); },
    mergeSuggestionsById: PS.mergeSuggestionsById,
    /* 账号审批（simax-auth）直读/直写 pco_docs 需要 database 句柄；
       此前漏导出导致账号云端镜像静默失效（跨设备审批不生效） */
    database: cloud ? cloud.database : null,
    /* 对象存储句柄：现场照片等大文件走 runtime bucket，
       业务 JSON 只存 cos: 引用，避免 base64 撑爆本地配额。 */
    storage: cloud ? cloud.storage : null
  };
})();
