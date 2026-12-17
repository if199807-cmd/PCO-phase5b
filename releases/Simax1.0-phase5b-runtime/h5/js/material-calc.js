/* 物料核算纯函数（原药液量 / 更换计数 / 合同药品带入），无 DOM 依赖。 */
(function (root) {
  'use strict';

  var LBL = Object.freeze({
    in: '带入量（原药液）',
    out: '带出量（原药液）',
    use: '使用量（更换条数）',
    drug: '原药液量（非稀释后药液量）',
    emptyContract: '当前合同未约定药品',
    emptyUnmatched: '以下药品未在药剂库中匹配到，请手工填写稀释倍数与用量',
    locked: '工单已完成，物料不可修改'
  });

  function n(v) { var f = Number(v); return isFinite(f) ? f : 0; }
  function r4(v) { return Math.round(n(v) * 10000) / 10000; }

  /** 原药液带出量 = 带入量 − 原药量 V/(1+N)。N 为稀释倍数，V 为配药总量。 */
  function drugOutQty(inQty, V, N) {
    var d = 1 + n(N);
    var drug = n(V) / (d <= 0 ? 1 : d);
    return r4(n(inQty) - drug);
  }
  /** 原药量（供 UI 展示，口径与带出量一致）。 */
  function drugAmount(V, N) {
    var d = 1 + n(N);
    return r4(n(V) / (d <= 0 ? 1 : d));
  }

  /** 耗材使用量：设备 action + 点位日志 action 中含关键词者按 code 去重计数。 */
  function consumableUseCount(devices, logs, woNo, kw) {
    var word = kw || '更换';
    var seen = Object.create(null);
    var count = 0;
    function hit(action) {
      return String(action === null || action === undefined ? '' : action).indexOf(word) >= 0;
    }
    function add(src, code, fallback) {
      if (!hit(src)) return;
      var key = code ? (String(code).trim().toUpperCase() + '|' + (String(src).indexOf(word) >= 0 ? word : ''))
        : String(fallback);
      if (seen[key]) return;
      seen[key] = true; count++;
    }
    (Array.isArray(devices) ? devices : []).forEach(function (d, i) {
      if (!d) return;
      add(d.action, d.code, 'device:' + i);
    });
    var wo = woNo === null || woNo === undefined ? '' : String(woNo);
    (Array.isArray(logs) ? logs : []).forEach(function (l, i) {
      if (!l) return;
      var lw = String(l.woNo || l.wo || l.orderNo || '');
      if (wo && lw && lw !== wo) return;
      add(l.action, l.code, 'log:' + i);
    });
    return count;
  }

  /** 耗材带出量 = 带入量 − 使用量。 */
  function consumableOutQty(inQty, useQty) { return r4(n(inQty) - n(useQty)); }

  /** 药品库按名称/有效成分查找；支持数组或以索引键存储的对象。 */
  function findLib(lib, name, ai) {
    if (!lib) return null;
    var list = Array.isArray(lib) ? lib : Object.keys(lib).map(function (k) { return lib[k]; });
    var target = String(name || '').trim().toLowerCase();
    var ingredient = String(ai || '').trim().toLowerCase();
    for (var i = 0; i < list.length; i++) {
      var x = list[i]; if (!x) continue;
      var xn = String(x.name || x.n || '').trim().toLowerCase();
      var xa = String(x.ai || x.ingredient || '').trim().toLowerCase();
      if ((target && (xn === target || xa === target)) || (ingredient && (xa === ingredient || xn === ingredient))) {
        return { idx: i, row: x };
      }
    }
    return null;
  }

  /**
   * 合同药品带入：合同 drugs:[{n,ai,dil,use,reg}] 按 n/ai 匹配药剂库。
   * 未匹配项原样返回到 unmatched，调用方给手填提示，绝不伪造参数。
   * @returns {{rows: Array, unmatched: Array}}
   */
  function drugsFromContract(contract, chemLib) {
    var drugs = (contract && Array.isArray(contract.drugs) ? contract.drugs
      : (Array.isArray(contract) ? contract : []));
    var rows = [], unmatched = [];
    drugs.forEach(function (d) {
      if (!d) return;
      var name = d.n || d.name || '';
      var ai = d.ai || '';
      var found = findLib(chemLib, name, ai);
      if (!found) { unmatched.push({ n: name, ai: ai }); return; }
      var lib = found.row;
      var model = lib.calcModel || '';
      var contractDil = d.dil !== undefined && d.dil !== '' && !Array.isArray(d.dil) ? d.dil : '';
      rows.push({
        kind: 'drug', libIdx: found.idx, name: name || lib.name || lib.n || '',
        ai: ai || lib.ai || '', mode: model ? 'model' : (lib.mode || ''),
        calcModel: model,
        dil: model ? contractDil : (d.dil !== undefined ? d.dil : (lib.dil !== undefined ? lib.dil : '')),
        use: model ? '' : (d.use !== undefined ? d.use : (lib.use !== undefined ? lib.use : '')),
        contractUse: d.use !== undefined ? d.use : '',
        coverage: '',
        reg: d.reg || lib.reg || '', area: model ? '' : (lib.area || ''),
        rate: model ? '' : (lib.rate || ''), inQty: 0, outQty: 0, V: 0, N: 0,
        fromContract: true
      });
    });
    return { rows: rows, unmatched: unmatched };
  }

  function deviceConsumables(type){
    var value=String(type||'');
    if(/^(SB|BD)$|粘鼠板/.test(value)) return ['bd'];
    if(/^(SE|ST)$|诱饵站|鼠饵站/.test(value)) return ['bait'];
    if(/^(MY|LP)$|粘捕式灭蝇灯/.test(value)) return ['paper','tube'];
    if(/^(DJ)$|电击式灭蝇灯/.test(value)) return ['tube'];
    if(/^(ZJ|RT)$|粘蟑|蟑螂屋/.test(value)) return ['roach'];
    if(/粘蝇|粘胶条/.test(value)) return ['flypaper'];
    return [];
  }
  function consumableUseFor(key,devices,logs,orderNo){
    function matches(row){
      var actions={bd:/粘板|清洁并更换/,paper:/粘板|清洁并更换/,roach:/粘板|清洁并更换/,
        bait:/诱饵|清洁并更换/,tube:/灯管/,flypaper:/粘板|清洁并更换/};
      return !!actions[key]&&actions[key].test(row.action||'')&&
        deviceConsumables(row.type).includes(key);
    }
    return consumableUseCount((devices||[]).filter(matches),
      orderNo?(logs||[]).filter(function(row){return row.woNo===orderNo&&matches(row);}):[],orderNo,'更换');
  }
  var API = {
    LBL: LBL, drugOutQty: drugOutQty, drugAmount: drugAmount,
    consumableUseCount: consumableUseCount, consumableOutQty: consumableOutQty,
    drugsFromContract: drugsFromContract, findLib: findLib,
    deviceConsumables: deviceConsumables, consumableUseFor: consumableUseFor
  };
  root.MaterialCalc = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
