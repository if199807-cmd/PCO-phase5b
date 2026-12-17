/* 客户档案本机只读适配器（customer-source.js）
   ────────────────────────────────────────────────────────────
   仅用于「客户看板新增账号的绑定候选」等管理场景读取本机客户档案列表；
   不写任何业务键、不参与看板图表取数（那部分依旧只走云端快照）。

   读路径与 PCO客户信息.html 的 R(KEY) 完全一致：裸键 localStorage.getItem('pco_customers_v1')。
   tenant-scope.js 在页面加载时已 wrapStorage，裸键自动带 ::T{tid} 分段，天然与租户隔离同构。 */
(function (root) {
  'use strict';
  var KEY = 'pco_customers_v1';

  /** 安全解析客户档案 JSON；异常/非数组一律空数组，绝不抛错给调用方。 */
  function parse(raw) {
    try {
      var list = JSON.parse(raw === null || raw === undefined ? '[]' : raw);
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  /** 从给定 Storage（缺省 window.localStorage）读取本机客户档案。 */
  function readCustomers(storage) {
    var ls = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!ls || typeof ls.getItem !== 'function') return [];
    try { return parse(ls.getItem(KEY)); } catch (e) { return []; }
  }

  var API = { KEY: KEY, parse: parse, readCustomers: readCustomers };
  root.CustomerSource = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
