/* 设施统一编码纯函数（复刻 plan-schema.genCodeV2 语义，绝不修改 schema 副本）
   格式：{建筑编号}-{2位设施代码}-{3位序号}，例 A01-MY-001；全局唯一，冲突递增。
   建筑编号归一化与 pad3 与 plan-schema.js 完全一致。 */
(function (root) {
  'use strict';

  /* 施工单 7 类；未知类型一律落「其他/QT」，不产生空代码。 */
  var DEV2CODE = Object.freeze({
    '灭蝇灯': 'MY', '鼠饵站': 'SE', '粘鼠板': 'SB', '捕鼠笼': 'SL',
    '粘蟑屋': 'ZJ', '捕蝇笼': 'BY', '其他': 'QT'
  });
  var CODE2DEV = Object.freeze({
    MY: '灭蝇灯', SE: '鼠饵站', SB: '粘鼠板', SL: '捕鼠笼',
    ZJ: '粘蟑屋', BY: '捕蝇笼', QT: '其他'
  });

  function normBld(b) {
    var s = String(b === null || b === undefined ? '' : b).trim().toUpperCase();
    if (!s) s = 'A01';
    s = s.replace(/[^A-Z0-9]/g, '');
    return s || 'A01';
  }
  function pad3(n) { return String(Math.max(0, Number(n) || 0)).padStart(3, '0'); }
  function code2(type) {
    if (Object.prototype.hasOwnProperty.call(DEV2CODE, type)) return DEV2CODE[type];
    if (/^[A-Z]{2}$/.test(String(type || ''))) return String(type).toUpperCase();
    return 'QT';
  }
  function seqOf(code) {
    var m = /^([A-Z0-9]+)-([A-Z]{2})-(\d+)$/.exec(String(code === null || code === undefined ? '' : code).trim().toUpperCase());
    return m ? Number(m[3]) : 0;
  }

  /**
   * 全局唯一递增序号：先取同建筑同类型的最大序号，再跳过任何已占用 code。
   * @param {Array} devices 设施数组（含 code 字段）
   * @param {String} bld 建筑编号/名称
   * @param {String} type 设施类型（中文或 2 位代码）
   * @returns {Number} 可用序号
   */
  function nextSeq(devices, bld, type) {
    var list = Array.isArray(devices) ? devices : [];
    var b = normBld(bld), c = code2(type);
    var seq = 0;
    list.forEach(function (p) {
      if (p && normBld(p.bld || p.building || (p.code && String(p.code).split('-')[0])) === b &&
          (code2(p.type) === c || String(p.code || '').toUpperCase().split('-')[1] === c)) {
        var n = seqOf(p.code);
        if (n > seq) seq = n;
      }
    });
    var guard = 0;
    var code = b + '-' + c + '-' + pad3(seq + 1);
    while (list.some(function (p) { return p && String(p.code || '').toUpperCase() === code; }) && guard++ < 9999) {
      seq++;
      code = b + '-' + c + '-' + pad3(seq + 1);
    }
    return seq + 1;
  }

  /** 生成合规且全局唯一的设施编码。 */
  function nextCode(devices, bld, type) {
    return normBld(bld) + '-' + code2(type) + '-' + pad3(nextSeq(devices, bld, type));
  }

  /** 批量生成模板：返回带 code 的设施行，调用方 push 进同一设施表。 */
  function batch(devices, opt) {
    opt = opt || {};
    var bld = opt.bld || opt.prefix || 'A01';
    var type = opt.type || '其他';
    var count = Math.max(0, Math.min(500, Number(opt.count) || 0));
    var acc = Array.isArray(devices) ? devices.slice() : [];
    var out = [];
    for (var i = 0; i < count; i++) {
      var row = {
        type: type, no: String(Date.now()).slice(-6) + pad3(i + 1),
        code: nextCode(acc, bld, type),
        area: opt.area || '', zone: opt.zone || '',
        zoneType: opt.zoneType || '', action: opt.action || '',
        counts: {}, st: ''
      };
      acc.push(row); out.push(row);
    }
    return out;
  }

  var API = {
    DEV2CODE: DEV2CODE, CODE2DEV: CODE2DEV,
    normBld: normBld, pad3: pad3, code2: code2, seqOf: seqOf,
    nextSeq: nextSeq, nextCode: nextCode, batch: batch
  };
  root.FacilityCode = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
