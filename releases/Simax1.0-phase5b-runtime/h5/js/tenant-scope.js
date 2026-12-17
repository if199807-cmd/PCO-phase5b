/* 租户分键包装层（additive，默认无上下文恒等）
   ────────────────────────────────────────────────────────────
   加载顺序：plan-schema.js → tenant-scope.js → simax-cloud.js → simax-auth.js
   本层包裹【原生】localStorage（加载时捕获内层），simax-cloud 随后在其外层
   劫持 ::pid 项目分键。于是物理键形成 base::T{tid}::{pid}：租户在外、项目在内，
   而 simax-cloud 看到的始终是裸 base / 裸项目键，19 键白名单与 ::pid 逻辑零改。

   无 tenantId 上下文（未登录 / 存量页面 / Node 测试）时所有变换恒等，
   wrapStorage 后读写字节级不变。super_admin 的 ctx.tenantId=null 同样是恒等全局视图。 */
(function (root) {
  'use strict';
  if(root.TenantScope)return;

  var SEP = '::';
  var TENANT_RE = /^T([A-Za-z0-9_-]+)$/;
  /* 4 个项目分键的 doc_key 不能插入租户段：plan-schema.projectPartOf 取第一个 :: 之后
     的全部内容，插入 T 段会让 rowVisibleToProject 失效。这 4 键的云端隔离依靠
     DAL 记录级过滤 + 本地物理分键（见实现说明的偏差记录）。 */
  var SHARDED_BASES = [
    'pco_plan_facility_v1', 'pco_facility_log_v1',
    'pco_plan_facility_v2', 'pco_plan_suggest_v1'
  ];
  /* 身份/会话/配置键必须全局单份：分键会让 unit_admin 登录后读不到账号表而锁死。
     权限隔离由 DAL + 审批校验承担，这些键不分键（与 19 键白名单契约无交集）。 */
  var PASS_THROUGH = [
    'pco_users_v1', 'pco_auth_sess', 'pco_tenants_v1', 'pco_migration_v2',
    'pco_project_v1', 'pco_mtime', 'pco_cloud_on', 'pco_cloud_last',
    'pco_plan_conflict_v1', 'pco_cust_pick'
  ];
  function isPassThrough(key) {
    var base = String(key === null || key === undefined ? '' : key).split(SEP)[0];
    return PASS_THROUGH.indexOf(base) >= 0;
  }

  var ctx = null;

  /** 解析物理键为 {base, tenant, project}；兼容已打标的键（幂等）。 */
  function parseKey(key) {
    var s = String(key === null || key === undefined ? '' : key);
    var parts = s.split(SEP);
    var out = { base: parts[0] || '', tenant: null, project: null };
    for (var i = 1; i < parts.length; i++) {
      var m = TENANT_RE.exec(parts[i]);
      if (m && out.tenant === null) { out.tenant = m[1]; continue; }
      if (out.project === null) out.project = parts.slice(i).join(SEP);
    }
    return out;
  }

  /** 设置上下文；无 tenantId（含 super_admin 的 null）即视作全局恒等。 */
  function setContext(c) {
    if (!c || !c.tenantId) { ctx = null; return null; }
    ctx = { tenantId: String(c.tenantId), tenantRole: c.tenantRole || 'member' };
    return ctx;
  }
  function context() { return ctx; }

  /** 当前租户声明（供云端 upsert 落 tenant_id 列）：无上下文 / tenantId 为空 → t_default。
      该值只是"被 DB 校验的声明"，不是授权依据；授权由服务端成员表反查决定。
      本函数无副作用，不改写 ctx，也不触碰 tagDocKey / rowVisibleToTenant 的既有语义。 */
  function activeTenantId() {
    var c = context();
    return (c && c.tenantId) ? String(c.tenantId) : 't_default';
  }

  /** 逻辑/物理键 → 租户物理键；无上下文恒等。已有同租户标记时不重复打标。 */
  function tenantKey(key) {
    if (!ctx || isPassThrough(key)) return key;
    var s = String(key === null || key === undefined ? '' : key);
    if (!s) return key;
    var p = parseKey(s);
    if (p.tenant === ctx.tenantId) return s;
    var base = p.base + SEP + 'T' + ctx.tenantId;
    return p.project ? base + SEP + p.project : base;
  }

  /** 租户物理键 → 去掉租户段的物理键（保留 ::pid），供 KEYS / baseKeyOf 使用。 */
  function docKeyOf(physicalKey) {
    var p = parseKey(physicalKey);
    return p.project ? p.base + SEP + p.project : p.base;
  }

  /** 云端 doc_key 打租户标记；4 个分键保持原样以免破坏 projectPartOf 解析。 */
  function tagDocKey(pk) {
    if (!ctx || isPassThrough(pk)) return pk;
    var s = String(pk === null || pk === undefined ? '' : pk);
    if (!s) return pk;
    var p = parseKey(s);
    if (SHARDED_BASES.indexOf(p.base) >= 0) return pk;
    if (p.tenant === ctx.tenantId) return s;
    var base = p.base + SEP + 'T' + ctx.tenantId;
    return p.project ? base + SEP + p.project : base;
  }

  /** 云端行是否对当前租户可见：无上下文全可见；存量无标记行归默认单位 t_default。 */
  function rowVisibleToTenant(docKey) {
    if (!ctx) return true;
    var p = parseKey(docKey);
    var owner = p.tenant === null ? 't_default' : p.tenant;
    return owner === ctx.tenantId;
  }

  /**
   * 捕获当前 localStorage 的读写方法为内层并安装租户包装。幂等。
   * @param {Object=} storage 可注入的 Storage 兼容对象（Node 单测用），缺省为 window.localStorage
   * @returns {Boolean} 是否实际安装
   */
  function wrapStorage(storage) {
    var ls = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') return false;
    if (ls.__pcoTenantWrapped) return false;
    var innerGet = ls.getItem.bind(ls);
    var innerSet = ls.setItem.bind(ls);
    var innerRemove = typeof ls.removeItem === 'function' ? ls.removeItem.bind(ls) : function () { };
    var innerKey = typeof ls.key === 'function' ? ls.key.bind(ls) : function () { return null; };
    var innerClear = typeof ls.clear === 'function' ? ls.clear.bind(ls) : function () { };

    ls.getItem = function (k) { return innerGet(tenantKey(k)); };
    ls.setItem = function (k, v) { return innerSet(tenantKey(k), v); };
    ls.removeItem = function (k) { return innerRemove(tenantKey(k)); };
    ls.key = function (i) { return innerKey(i); };
    ls.clear = function () { return innerClear(); };
    Object.defineProperty(ls, '__pcoTenantWrapped', { value: true, configurable: true });
    return true;
  }

  var API = {
    ROLES: ['single', 'T'],
    SEP: SEP,
    SHARDED_BASES: SHARDED_BASES.slice(),
    PASS_THROUGH: PASS_THROUGH.slice(),
    setContext: setContext,
    context: context,
    activeTenantId: activeTenantId,
    tenantKey: tenantKey,
    docKeyOf: docKeyOf,
    tagDocKey: tagDocKey,
    rowVisibleToTenant: rowVisibleToTenant,
    parseKey: parseKey,
    wrapStorage: wrapStorage
  };

  root.TenantScope = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

/* 浏览器环境立即安装：此时捕获的是原生 localStorage，simax-cloud 尚未劫持 ::pid。 */
(function autoWrap() {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const marker=document.querySelector('meta[name="simax-draft-scope"]');
    if(marker)window.TenantScope.setContext(JSON.parse(decodeURIComponent(marker.content)));
    window.TenantScope.wrapStorage(window.localStorage);
  }catch(e){ /* 草稿存储不可用时，共享登录仍由服务端校验。 */ }
})();
