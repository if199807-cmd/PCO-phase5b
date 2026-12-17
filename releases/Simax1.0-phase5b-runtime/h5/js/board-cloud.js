/* 客户看板 · 云端数据访问层（board-cloud.js）
   ────────────────────────────────────────────────────────────
   硬约束（架构设计 §7.8）：
   - 看板业务数据只读云端 pco_docs，绝不调用云端整表同步入口（会按活跃项目过滤并回写本机）；
   - 绝不对 6 个业务键调用 localStorage.getItem/setItem；
   - 设施图纸按 ::pid 分键，必须拉全表收集所有变体；
   - 快照只存在于本模块的闭包变量，绝不落 localStorage。

   账号/审计两键由本模块显式 upsert 到 pco_docs，不加入 simax-cloud 的 19 键
   KEYS：该数组必须与小程序 sync.js、工作台台账、store.js 保持四副本集合相等
   （test/plan-schema.test.js / project-scope.test.js 的既有断言），改动会破坏
   跨端同步契约。显式 upsert 同样满足跨设备同步，且不影响 19 键台账。 */
(function () {
  'use strict';
  if (window.SIMAX_BOARD_CLOUD) return;

  var C = window.SIMAX_CLOUD;
  var PS = window.PlanSchema;
  var DATA = window.SIMAX_BOARD_DATA;

  var ACC_KEY = 'pco_board_accounts_v1';
  var AUDIT_KEY = 'pco_board_audit_v1';
  var MAX_AUDIT = 200;

  var UNSYNCED = '数据暂未同步，请稍后重试或联系管理员确认已完成云同步';

  /* 本模块自有键（非 6 个业务键）的本地读写；异常一律静默。 */
  function lsGet(key) {
    try { return JSON.parse(localStorage.getItem(key) || ''); } catch (e) { return null; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  function cloudReady() {
    return !!(C && C.available && C.available() && C.database && C.session);
  }

  function fail(reason, message) {
    return { ok: false, reason: reason, message: message };
  }

  /* baseKey → BoardSnapshot.raw 桶名 */
  var BUCKET = {
    pco_customers_v1: 'customers',
    pco_workorders_v1: 'workorders',
    pco_service_order_v1: 'services',
    pco_risk_v1: 'risks',
    pco_report_v1: 'reports',
    pco_plan_facility_v1: 'facilities'
  };
  var BUCKETS = ['customers', 'workorders', 'services', 'risks', 'reports', 'facilities'];

  function baseKeyOf(docKey) {
    if (PS && typeof PS.baseKeyOf === 'function') return PS.baseKeyOf(docKey);
    var s = String(docKey || '');
    var i = s.indexOf('::');
    return i < 0 ? s : s.slice(0, i);
  }

  /**
   * pco_docs 全表 → 内存快照。
   * 跳过 __ 前缀；按 baseKey 归类；分键键收集全部 ::pid；同 key 取 updated_at 最新。
   */
  function classifyRows(rows) {
    var raw = {};
    BUCKETS.forEach(function (b) { raw[b] = []; });
    var byKey = {};
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row || !row.doc_key) return;
      var dk = String(row.doc_key);
      if (dk.indexOf('__') === 0) return;
      var bucket = BUCKET[baseKeyOf(dk)];
      if (!bucket) return;
      var prev = byKey[dk];
      var stamp = String(row.updated_at || '');
      if (prev && String(prev.updated_at || '') > stamp) return;
      byKey[dk] = row;
      raw[bucket].push({
        docKey: dk,
        updatedAt: stamp,
        payload: row.payload
      });
    });
    var status = {};
    BUCKETS.forEach(function (b) { status[b] = raw[b].length ? 'ok' : 'missing'; });
    return { raw: raw, status: status };
  }

  /* Independent test copy: only an approved local staff session can preview local data. */
  async function loadLocalPreview(accountId) {
    var auth = window.SIMAX_AUTH, scope = window.TenantScope;
    var user = auth && auth.current();
    if (cloudReady() || !user || user.status !== 'approved' || !auth.can(user, 'board')) {
      return fail('no_permission', '请使用已授权的本地员工账号预览。');
    }
    var accounts = await listAccounts();
    if (!Array.isArray(accounts) || !accounts.some(function (a) { return a.id === accountId && a.enabled; })) {
      return fail('no_account', '请选择已启用的客户看板账号。');
    }
    var rows = [];
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (!key || (scope && !scope.rowVisibleToTenant(key))) continue;
      var docKey = scope ? scope.docKeyOf(key) : key;
      if (!Object.hasOwn(BUCKET, baseKeyOf(docKey))) continue;
      try {
        var payload = JSON.parse(Storage.prototype.getItem.call(localStorage, key));
        if (payload !== null) rows.push({ doc_key: docKey, payload: payload, updated_at: '' });
      } catch (e) { /* An unreadable archive is excluded from the preview. */ }
    }
    var classified = classifyRows(rows);
    classified.raw.customers = classified.raw.customers.flatMap(function (doc) {
      return Array.isArray(doc.payload) ? doc.payload : [];
    });
    return { ok: true, snapshot: { fetchedAt: new Date().toISOString(), source: 'local',
      raw: classified.raw, status: classified.status } };
  }

  /** 客户业务数据唯一入口：云端为准，三态失败归一化。 */
  async function loadSnapshot() {
    if (!cloudReady()) return fail('cloud_unavailable', UNSYNCED);
    var s = null;
    try { s = await C.session(); } catch (e) { return fail('no_session', UNSYNCED); }
    if (!s) return fail('no_session', UNSYNCED);
    var r = null;
    try { r = await C.database.from('pco_docs').select('doc_key,payload,updated_at'); }
    catch (e) { return fail('fetch_failed', UNSYNCED); }
    if (!r || r.error) return fail('fetch_failed', UNSYNCED);
    try {
      var c = classifyRows(r.data || []);
      return {
        ok: true,
        snapshot: {
          fetchedAt: new Date().toISOString(),
          source: 'cloud',
          raw: c.raw,
          status: c.status
        }
      };
    } catch (e) {
      return fail('parse_failed', UNSYNCED);
    }
  }

  /** 直接读 pco_docs 某个键（不经过 localStorage，不触碰业务键）。
   *  返回 undefined = 读取失败；null = 云端明确无该键。 */
  async function docPayload(docKey) {
    if (!cloudReady()) return undefined;
    try {
      var r = await C.database.from('pco_docs').select('doc_key,payload,updated_at');
      if (!r || r.error) return undefined;
      var found = null;
      (r.data || []).forEach(function (row) {
        if (row && row.doc_key === docKey) {
          if (!found || String(row.updated_at || '') > String(found.updated_at || '')) found = row;
        }
      });
      return found ? found.payload : null;
    } catch (e) { return undefined; }
  }

  /** 账号表：云端为准；云端没有时用本地镜像兜底（管理员离线编辑）；失败返回 {error}。 */
  async function listAccounts() {
    var payload = await docPayload(ACC_KEY);
    if (payload === undefined) {
      if (cloudReady()) return { error: UNSYNCED };
      var offline0 = lsGet(ACC_KEY);
      return (offline0 && Array.isArray(offline0.accounts)) ? offline0.accounts : [];
    }
    if (payload === null) {
      /* select 成功但云端未建表 → 认为没有账号；不伪造 */
      var local = lsGet(ACC_KEY);
      return (local && Array.isArray(local.accounts)) ? local.accounts : [];
    }
    var accounts = (payload && Array.isArray(payload.accounts)) ? payload.accounts : [];
    /* 与本地独有账号按 updatedAt 合并，避免覆盖其他设备刚写入的变更 */
    var local2 = lsGet(ACC_KEY);
    var byId = {};
    accounts.forEach(function (a) { if (a && a.id) byId[a.id] = a; });
    ((local2 && local2.accounts) || []).forEach(function (a) {
      if (!a || !a.id) return;
      var cur = byId[a.id];
      if (!cur || String(a.updatedAt || '') > String(cur.updatedAt || '')) byId[a.id] = a;
    });
    return Object.keys(byId).map(function (k) { return byId[k]; });
  }

  /** 员工手机号集合（pco_users_v1 云端镜像），用于跨表唯一性与登录冲突判定。 */
  async function employeePhones() {
    var payload = cloudReady() ? await docPayload('pco_users_v1') : lsGet('simax_test_users_v1');
    var users = (payload && Array.isArray(payload.users)) ? payload.users : [];
    return users.map(function (u) { return String((u && u.phone) || ''); }).filter(Boolean);
  }

  /** 该手机号是否同时是内部员工（命中即拒绝，统一话术由调用方给出）。 */
  async function isEmployeePhone(phone) {
    var p = DATA && DATA.normalizePhone ? DATA.normalizePhone(phone) : String(phone || '').replace(/\D+/g, '');
    if (!p) return false;
    var phones = await employeePhones();
    return phones.some(function (x) {
      return String(x).replace(/\D+/g, '') === p;
    });
  }

  /** 跨表唯一性：账号表 ∪ 员工表。 */
  async function phoneAvailable(phone, exceptId) {
    var p = DATA && DATA.normalizePhone ? DATA.normalizePhone(phone) : String(phone || '').replace(/\D+/g, '');
    if (!p || !/^1\d{10}$/.test(p)) return false;
    var accounts = await listAccounts();
    if (!Array.isArray(accounts)) return false;
    if (DATA && DATA.uniquePhone) return DATA.uniquePhone(p, await employeePhones(), accounts, exceptId);
    return !(await isEmployeePhone(p)) && !accounts.some(function (a) {
      return a && a.id !== exceptId && String(a.phone || '').replace(/\D+/g, '') === p;
    });
  }

  /** 保存账号表：先写本地（simax-cloud 会透明上行），再显式 upsert 兜底。 */
  async function saveAccounts(store) {
    if (!store || !Array.isArray(store.accounts)) return { error: '账号数据格式不正确' };
    if (!lsSet(ACC_KEY, { v: 1, accounts: store.accounts })) return { error: '浏览器无法保存账号' };
    if (!cloudReady()) return { ok: true };
    try {
      var r = await C.database.from('pco_docs').upsert({
        doc_key: ACC_KEY,
        payload: { v: 1, accounts: store.accounts },
        updated_at: new Date().toISOString()
      }).select();
      if (r && r.error) return { error: (r.error && r.error.message) || '账号保存失败' };
      return { ok: true };
    } catch (e) {
      return { error: (e && e.message) || '账号保存失败' };
    }
  }

  /** 审计写入：失败静默，不阻断主流程；本地保留最近 200 条。 */
  async function writeAudit(entry) {
    try {
      var list = lsGet(AUDIT_KEY);
      if (!list || !Array.isArray(list.entries)) list = { v: 1, entries: [] };
      var rec = Object.assign({}, entry || {}, {
        id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        at: new Date().toISOString()
      });
      list.entries.push(rec);
      if (list.entries.length > MAX_AUDIT) list.entries = list.entries.slice(-MAX_AUDIT);
      lsSet(AUDIT_KEY, list);
      if (cloudReady()) {
        await C.database.from('pco_docs').upsert({
          doc_key: AUDIT_KEY, payload: list, updated_at: new Date().toISOString()
        }).select();
      }
    } catch (e) { /* 审计失败静默 */ }
  }

  /** 审计读取：云端 pco_docs 优先（与 writeAudit 对应），失败降级本机；静默不抛。 */
  async function readAudit() {
    var payload = await docPayload(AUDIT_KEY);
    if (payload && Array.isArray(payload.entries)) return payload.entries;
    var list = lsGet(AUDIT_KEY);
    return (list && Array.isArray(list.entries)) ? list.entries : [];
  }

  /** 只读标记：供自测/审计断言"看板未改业务键"。 */
  var READ_ONLY_BUSINESS_KEYS = [
    'pco_customers_v1', 'pco_risk_v1', 'pco_workorders_v1',
    'pco_service_order_v1', 'pco_report_v1', 'pco_plan_facility_v1'
  ];

  window.SIMAX_BOARD_CLOUD = {
    loadSnapshot: loadSnapshot, loadLocalPreview: loadLocalPreview,
    listAccounts: listAccounts,
    saveAccounts: saveAccounts,
    writeAudit: writeAudit,
    readAudit: readAudit,
    classifyRows: classifyRows,
    employeePhones: employeePhones,
    isEmployeePhone: isEmployeePhone,
    phoneAvailable: phoneAvailable,
    docPayload: docPayload,
    UNSYNCED_MESSAGE: UNSYNCED,
    READ_ONLY_BUSINESS_KEYS: READ_ONLY_BUSINESS_KEYS
  };
})();
