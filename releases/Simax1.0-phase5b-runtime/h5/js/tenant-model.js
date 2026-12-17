/* 三级权限模型纯函数（无 DOM / 无存储依赖，可 node --test 独立单测）
   角色：super_admin（全局）/ unit_admin（本单位自治）/ member（本单位被授权）
   旧 role==='admin' 仅作迁移兼容；isAdmin 对三者与旧 admin 均为 true。 */
(function (root) {
  'use strict';

  var ROLES = Object.freeze({
    SUPER: 'super_admin',
    UNIT: 'unit_admin',
    MEMBER: 'member'
  });
  var DEFAULT_TENANT_ID = 't_default';
  var MIGRATION_FLAG = 'pco_migration_v2';
  var TENANTS_KEY = 'pco_tenants_v1';
  var SUPER_PERM = 'admin';

  function perms(u) { return Array.isArray(u && u.perms) ? u.perms : []; }
  function has(u, k) { return perms(u).indexOf(k) >= 0; }

  /** 旧 admin（尚无 tenantRole）按超管兼容，迁移前也不会把旧系统锁死。 */
  function isSuperAdmin(u) {
    if (!u) return false;
    if (u.tenantRole === ROLES.SUPER) return true;
    return !u.tenantRole && u.role === 'admin' && has(u, SUPER_PERM);
  }
  function isUnitAdmin(u) { return !!(u && u.tenantRole === ROLES.UNIT); }
  function isAdmin(u) {
    return isSuperAdmin(u) || isUnitAdmin(u) || !!(u && u.role === 'admin') || has(u, SUPER_PERM);
  }

  /** super 全局放行；其余须 approved 且模块在 perms 内（home/verify 对所有已批账号开放）。 */
  function can(u, modKey) {
    if (!u) return false;
    if (isSuperAdmin(u)) return true;
    if (u.status !== 'approved') return false;
    if (modKey === 'home' || modKey === 'verify') return true;
    return has(u, modKey);
  }

  /** 能否管理目标租户：super 全部；unit 仅本单位；member 无权。 */
  function canManageTenant(actor, targetTenantId) {
    if (isSuperAdmin(actor)) return true;
    if (isUnitAdmin(actor)) {
      var t = targetTenantId === null || targetTenantId === undefined ? DEFAULT_TENANT_ID : String(targetTenantId);
      return !!actor.tenantId && String(actor.tenantId) === t;
    }
    return false;
  }

  /** 赋权强校验：不可跨单位 / 不可超授权模块 / 不可提超管。UI 隐藏仅为辅助。 */
  function canGrant(actor, target, modKeys) {
    if (!isAdmin(actor) || !target) return false;
    if (target.tenantRole === ROLES.SUPER || target.role === ROLES.SUPER) return false;
    var mods = Array.isArray(modKeys) ? modKeys : [];
    if (mods.some(function (k) { return k === ROLES.SUPER || k === SUPER_PERM || k === 'super_admin'; })) return false;
    if (isSuperAdmin(actor)) return true;
    if (!isUnitAdmin(actor)) return false;
    if (String(target.tenantId || DEFAULT_TENANT_ID) !== String(actor.tenantId || DEFAULT_TENANT_ID)) return false;
    var allowed = Array.isArray(actor.unitPerms) ? actor.unitPerms : perms(actor);
    return mods.every(function (k) { return allowed.indexOf(k) >= 0; });
  }

  /** 可管理模块集合：super 全量（以 perms 表达）；unit 仅 unitPerms 子集。 */
  function grantableModules(actor, modules) {
    var list = Array.isArray(modules) ? modules : [];
    if (isSuperAdmin(actor)) return list.slice();
    if (!isUnitAdmin(actor)) return [];
    var allowed = Array.isArray(actor.unitPerms) ? actor.unitPerms : perms(actor);
    return list.filter(function (m) {
      var k = typeof m === 'string' ? m : (m && m.k);
      return allowed.indexOf(k) >= 0;
    });
  }

  /** 会话归属双重校验（参照 board-auth.guard）：cloudSid + live.phone 双一致。 */
  function phoneOf(v) {
    var digits = String(v === null || v === undefined ? '' : v).replace(/\D/g, '');
    return digits.length >= 11 ? digits.slice(-11) : '';
  }
  function verifySession(live, acc) {
    if (!live || !acc) return false;
    if (!live.id || !acc.cloudSid || String(live.id) !== String(acc.cloudSid)) return false;
    var lp = phoneOf(live.phone), ap = phoneOf(acc.phone);
    return !!lp && !!ap && lp === ap;
  }

  /**
   * 存量账号幂等迁移：首个 admin → super_admin（全局），其余 approved → member + t_default，
   * pending 归 t_default 待审批。perms 原样保留，不改任何已有字段。
   * @param {Object} store { v, users:[], ... }
   * @returns {Object} { migrated, store, tenants, superId, defaultTenantId, flag }
   */
  function migrateLegacy(store) {
    var src = store && typeof store === 'object' ? store : { v: 1, users: [] };
    var users = Array.isArray(src.users) ? src.users : [];
    var already = users.some(function (u) { return u && !!u.tenantRole; });
    var tenants = Array.isArray(src.tenants) ? src.tenants.slice() : [];
    var defaultTenant = {
      id: DEFAULT_TENANT_ID, name: '默认服务单位', contact: '', phone: '',
      status: 'active', enabled: true, createdBy: 'system', approvedBy: 'system',
      approvedAt: 'migration', createdAt: Date.now()
    };
    if (!tenants.some(function (t) { return t && t.id === DEFAULT_TENANT_ID; })) tenants.push(defaultTenant);
    if (already || src.migrationV2 === true) {
      return {
        migrated: false, store: src, tenants: tenants,
        superId: (users.filter(function (u) { return u && u.tenantRole === ROLES.SUPER; })[0] || {}).id || null,
        defaultTenantId: DEFAULT_TENANT_ID, flag: MIGRATION_FLAG
      };
    }
    /* 多个旧 admin 时按 appliedAt → id 稳定排序取首个，保证确定性与幂等 */
    var superUser = users.filter(function (u) {
      return u && (u.role === 'admin' || has(u, SUPER_PERM));
    }).slice().sort(function (a, b) {
      var ta = String(a.appliedAt || a.createdAt || '');
      var tb = String(b.appliedAt || b.createdAt || '');
      if (ta !== tb) return ta < tb ? -1 : 1;
      var ia = String(a.id || ''), ib = String(b.id || '');
      return ia < ib ? -1 : (ia > ib ? 1 : 0);
    })[0] || null;
    var out = users.map(function (u) {
      if (!u) return u;
      var isSuper = superUser && u.id === superUser.id;
      var next = Object.assign({}, u);
      /* 仅首个 admin 升超管；其余旧 admin 归 t_default 的 member，perms 原样 */
      next.tenantRole = isSuper ? ROLES.SUPER : ROLES.MEMBER;
      next.tenantId = isSuper ? null : DEFAULT_TENANT_ID;
      if (!Array.isArray(next.unitPerms)) next.unitPerms = [];
      if (next.requestedTenantId === undefined) next.requestedTenantId = null;
      if (next.requestedTenantName === undefined) next.requestedTenantName = '';
      if (next.tenantName === undefined) next.tenantName = isSuper ? '' : (u.company || defaultTenant.name);
      return next;
    });
    return {
      migrated: true,
      store: Object.assign({}, src, { users: out, tenants: tenants, migrationV2: true }),
      tenants: tenants,
      superId: superUser ? superUser.id : null,
      defaultTenantId: DEFAULT_TENANT_ID,
      flag: MIGRATION_FLAG
    };
  }

  /** 租户记录结构（注册新单位时用，字段固定、状态默认 pending）。 */
  function makeTenant(o) {
    o = o || {};
    return {
      id: o.id || ('t' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      name: o.name || '', contact: o.contact || '', phone: o.phone || '', addr: o.addr || '',
      status: o.status || 'pending', enabled: !!o.enabled,
      createdBy: o.createdBy || '', approvedBy: o.approvedBy || '',
      approvedAt: o.approvedAt || '', createdAt: o.createdAt || Date.now()
    };
  }

  var API = {
    ROLES: ROLES, DEFAULT_TENANT_ID: DEFAULT_TENANT_ID,
    MIGRATION_FLAG: MIGRATION_FLAG, TENANTS_KEY: TENANTS_KEY, SUPER_PERM: SUPER_PERM,
    isSuperAdmin: isSuperAdmin, isUnitAdmin: isUnitAdmin, isAdmin: isAdmin,
    can: can, canManageTenant: canManageTenant, canGrant: canGrant,
    grantableModules: grantableModules, verifySession: verifySession,
    phoneOf: phoneOf, migrateLegacy: migrateLegacy, makeTenant: makeTenant
  };
  root.TenantModel = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
