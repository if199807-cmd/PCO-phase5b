/* 工单计划关联纯函数：简称匹配 + 未完成工单筛选（无 DOM 依赖）。 */
(function (root) {
  'use strict';

  function txt(v) { return String(v === null || v === undefined ? '' : v).trim(); }

  /**
   * 客户匹配：简称精确（不区分大小写）→ 名称模糊；命中多条时全部返回供候选选择。
   * 空查询不返回任何数据，避免把全量客户当成默认候选。
   */
  function matchCustomers(list, q) {
    var query = txt(q).toLowerCase();
    if (!query) return [];
    var all = Array.isArray(list) ? list : [];
    var exact = all.filter(function (c) {
      return c && txt(c.short).toLowerCase() === query;
    });
    if (exact.length) return exact;
    return all.filter(function (c) {
      return c && (txt(c.name).toLowerCase().indexOf(query) >= 0 ||
        txt(c.short).toLowerCase().indexOf(query) >= 0);
    });
  }

  /** 未完成口径：status !== 'done'，含 pending / missed（逾期）/ makeup（已补做）。 */
  function unfinishedWos(woDoc) {
    var wos = Array.isArray(woDoc) ? woDoc
      : (woDoc && Array.isArray(woDoc.wos) ? woDoc.wos : []);
    return wos.filter(function (w) { return w && String(w.status || '') !== 'done'; });
  }

  /** 客户展示名：有简称显示「简称 · 全称」，无简称仅全称。 */
  function displayName(c) {
    if (!c) return '';
    var full = txt(c.name), short = txt(c.short);
    return short && full && short !== full ? short + ' · ' + full : (full || short);
  }

  /** 工单状态人话（含逾期口径提示）。 */
  function statusLabel(w) {
    var s = w && String(w.status || '');
    return ({ pending: '待执行', missed: '逾期未做', makeup: '已补做', done: '已完成' })[s] || s || '未指定';
  }

  /** 归一化：折叠空白、去首尾、小写；用于客户名精确/别名比较。 */
  function norm(v) { return txt(v).replace(/[\s\u3000]+/g, ' ').trim().toLowerCase(); }

  /**
   * 按客户名匹配：全称精确 → 简称精确 → 展示名精确 → 模糊；同档多命中全部保留供候选。
   * 与 matchCustomers 的既有口径（简称精确优先于名称模糊）并存，本函数额外保证全称精确优先级最高。
   */
  function matchCustomerByName(list, q) {
    var query = norm(q);
    if (!query) return [];
    var all = Array.isArray(list) ? list : [];
    var score = function (c) {
      if (!c) return 0;
      if (norm(c.name) === query) return 3;
      if (norm(c.short) === query || norm(displayName(c)) === query) return 2;
      if (norm(c.name).indexOf(query) >= 0 || norm(c.short).indexOf(query) >= 0) return 1;
      return 0;
    };
    var hits = all.map(function (c) { return { c: c, s: score(c) }; }).filter(function (x) { return x.s > 0; });
    if (!hits.length) return [];
    var best = hits.reduce(function (m, x) { return Math.max(m, x.s); }, 0);
    return hits.filter(function (x) { return x.s === best; }).map(function (x) { return x.c; });
  }

  /**
   * 客户身份精确判定：仅接受全称 / 简称 / 展示名精确，不接受模糊，避免串客户数据。
   * @returns {Object|null} 命中的客户档案（多命中取首个，档案模块已保证同名唯一）
   */
  function customerByIdentity(list, value) {
    var query = norm(value);
    if (!query) return null;
    var all = Array.isArray(list) ? list : [];
    for (var i = 0; i < all.length; i++) {
      var c = all[i];
      if (!c) continue;
      if (norm(c.name) === query || norm(c.short) === query || norm(displayName(c)) === query) return c;
    }
    return null;
  }

  /** 两个客户名是否指向同一客户：字面相同，或经客户档案别名归一后 id 相同。 */
  function sameCustomer(list, a, b) {
    var na = norm(a), nb = norm(b);
    if (na && na === nb) return true;
    if (!na || !nb) return false;
    var ca = customerByIdentity(list, a), cb = customerByIdentity(list, b);
    return !!(ca && cb && ca.id !== undefined && String(ca.id) === String(cb.id));
  }

  /**
   * 服务地址解析：全称精确优先；仅当最高档唯一命中时自动带出地址。
   * 模糊多命中只返回候选，不猜测地址；无命中返回 fallback（可为空，由调用方决定是否保留原值）。
   * @returns {{addr:string, customer:Object|null, candidates:Array, exact:boolean}}
   */
  function resolveAddr(list, q, fallback) {
    var fb = txt(fallback);
    var out = { addr: fb, customer: null, candidates: [], exact: false };
    var hits = matchCustomerByName(list, q);
    out.candidates = hits;
    if (!hits.length) return out;
    if (hits.length === 1) {
      out.customer = hits[0];
      out.exact = norm(hits[0].name) === norm(q) || norm(hits[0].short) === norm(q);
    } else {
      /* 多命中：同档并列（如同名档案）不猜测，仅提供候选 */
      return out;
    }
    out.addr = txt(out.customer.addr) || fb;
    return out;
  }

  /** 工单计划状态：优先读 status 映射（与工单计划主模块写入契约一致），兼容工单自身 status。 */
  function planStatusOf(plan, wo) {
    var p = plan && typeof plan === 'object' ? plan : {};
    var n = wo && wo.no;
    return txt(n && p.status && p.status[n]) || txt(wo && wo.status);
  }

  /** 计划未完成工单：status !== 'done'（含 missed 逾期未做），done 一律排除。 */
  function unfinishedPlanWos(plan) {
    var p = plan && typeof plan === 'object' ? plan : {};
    var wos = Array.isArray(p.wos) ? p.wos : [];
    return wos.filter(function (w) { return w && planStatusOf(p, w) !== 'done'; });
  }

  /**
   * 按当前客户名筛选计划工单；仅做精确/别名归属判定，绝不把别人的工单显示给不匹配客户。
   * @returns {{ok:boolean, wos:Array, reason:string, metaCust:string}}
   */
  function filterPlanWos(plan, currentCustomer, customers) {
    var p = plan && typeof plan === 'object' ? plan : {};
    var metaCust = txt(p.meta && p.meta.cust);
    var current = txt(currentCustomer) || metaCust;
    var pending = unfinishedPlanWos(p);
    if (!current) return { ok: true, wos: pending, reason: 'no-customer', metaCust: metaCust };
    if (metaCust && !sameCustomer(customers, current, metaCust)) {
      return { ok: false, wos: [], reason: 'mismatch', metaCust: metaCust };
    }
    var wos = pending.filter(function (w) {
      var owner = txt(w.cust);
      return !owner || sameCustomer(customers, owner, current);
    });
    return { ok: true, wos: wos, reason: 'ok', metaCust: metaCust };
  }

  /** 计划工单状态人话：状态映射优先，未指定显示「待执行」。 */
  function planStatusLabel(plan, wo) {
    return statusLabel({ status: planStatusOf(plan, wo) });
  }

  var API = {
    matchCustomers: matchCustomers, unfinishedWos: unfinishedWos,
    displayName: displayName, statusLabel: statusLabel,
    norm: norm, matchCustomerByName: matchCustomerByName,
    customerByIdentity: customerByIdentity, sameCustomer: sameCustomer,
    resolveAddr: resolveAddr, planStatusOf: planStatusOf,
    unfinishedPlanWos: unfinishedPlanWos, filterPlanWos: filterPlanWos,
    planStatusLabel: planStatusLabel
  };
  root.WorkorderLink = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
