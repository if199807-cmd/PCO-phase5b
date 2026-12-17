/* 租户数据访问层（DAL）：记录级过滤 / 写入打标，super_admin 保留全局视图。
   无租户上下文时逐字节保持现状（不增字段、不过滤、不排序）。 */
(function (root) {
  'use strict';

  var Scope = root.TenantScope || (typeof require === 'function' ? require('./tenant-scope.js') : null);
  var DEFAULT_TENANT = 't_default';
  var storageOverride = null;

  function ls() {
    if (storageOverride) return storageOverride;
    if (typeof localStorage !== 'undefined') return localStorage;
    return null;
  }
  /** 仅测试/非浏览器环境注入，业务代码无需调用。 */
  function setStorage(s) { storageOverride = s; }

  function ctx() { return Scope && Scope.context ? Scope.context() : null; }
  function tenantOf() { var c = ctx(); return c && c.tenantId ? String(c.tenantId) : null; }
  function isSuper() { var c = ctx(); return !!(c && c.tenantRole === 'super_admin'); }

  function readRaw(key) {
    var s = ls(); if (!s || typeof s.getItem !== 'function') return null;
    try { var v = s.getItem(key); return v === null || v === '' ? null : JSON.parse(v); }
    catch (e) { return null; }
  }
  function writeRaw(key, val) {
    var s = ls(); if (!s || typeof s.setItem !== 'function') return false;
    try { s.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function rowsOf(v) { return Array.isArray(v) ? v : (v && typeof v === 'object' ? [v] : []); }

  /** 旧记录无 tenantId 视为默认单位（与迁移口径一致）。 */
  function recTenant(rec) {
    if (!rec || typeof rec !== 'object' || !rec.tenantId) return DEFAULT_TENANT;
    return String(rec.tenantId);
  }
  function visible(rec) {
    var t = tenantOf();
    if (!t || isSuper()) return true;
    return recTenant(rec) === t;
  }

  /** 列表读取：按 context 过滤；super 全量；无上下文原样。 */
  function list(key) {
    var raw = readRaw(key);
    if (raw === null || raw === undefined) return [];
    if (!Array.isArray(raw)) return [raw];
    var t = tenantOf();
    if (!t) return raw.slice();
    return raw.filter(visible);
  }

  /** 按 id 读取；无匹配返回 null。 */
  function get(key, id) {
    var all = list(key);
    for (var i = 0; i < all.length; i++) {
      if (all[i] && String(all[i].id) === String(id)) return all[i];
    }
    return null;
  }

  /**
   * 保存（新增或按 id 覆盖）。无上下文完全保持原行为；有上下文时打 tenantId，
   * 并保留其他租户记录（不做整表覆盖）。超级管理员显式指定的 tenantId 不被改写。
   * @returns {Object} 实际写入的记录
   */
  function save(key, rec) {
    var t = tenantOf();
    var next = Object.assign({}, rec);
    if (t && !isSuper() && !next.tenantId) next.tenantId = t;
    if (t && !next.tenantId) next.tenantId = t;
    var raw = readRaw(key);
    if (!t || !isSuper()) {
      /* 无上下文 / 租户用户：保留原始全量数组，只替换自身可见的同一条 */
      var all = rowsOf(raw);
      if (!t) {
        var found = -1;
        for (var j = 0; j < all.length; j++) {
          if (all[j] && rec.id !== undefined && String(all[j].id) === String(rec.id)) { found = j; break; }
        }
        if (found >= 0) all[found] = next; else all.push(next);
        writeRaw(key, all);
        return next;
      }
      var out = [], done = false;
      all.forEach(function (r) {
        if (!done && r && rec.id !== undefined && String(r.id) === String(rec.id) && visible(r)) {
          out.push(next); done = true;
        } else out.push(r);
      });
      if (!done) out.push(next);
      writeRaw(key, out);
      return next;
    }
    /* super 全局：同样按 id 覆盖，不删他人数据 */
    var sup = rowsOf(raw), hit = -1;
    for (var k = 0; k < sup.length; k++) {
      if (sup[k] && rec.id !== undefined && String(sup[k].id) === String(rec.id)) { hit = k; break; }
    }
    if (hit >= 0) sup[hit] = next; else sup.push(next);
    writeRaw(key, sup);
    return next;
  }

  /** 删除：仅允许删除当前可见记录；super 全量；无上下文原样。 */
  function remove(key, id) {
    var all = rowsOf(readRaw(key));
    var kept = [], removed = false;
    all.forEach(function (r) {
      var match = r && String(r.id) === String(id);
      if (match && visible(r)) { removed = true; return; }
      kept.push(r);
    });
    if (removed) writeRaw(key, kept);
    return removed;
  }

  var API = {
    list: list, get: get, save: save, remove: remove,
    setStorage: setStorage, filterByTenant: function (rows) {
      return (Array.isArray(rows) ? rows : []).filter(visible);
    }
  };
  root.TenantData = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
