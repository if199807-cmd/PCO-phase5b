/* plan-schema.js —— 双端统一契约层（唯一开发源，UMD）
   ────────────────────────────────────────────────────────────
   部署：本文件是唯一可编辑源；tools/sync-shared.js 以字节复制生成
   h5/js/plan-schema.js 与 miniprogram/utils/plan-schema.js 两份运行时副本。
   禁止手工编辑副本；三份 sha256 必须完全相等（03 §3.11 / 04 §5.1）。

   内容：schemaVersion / serializeV2 白名单 / parseV2 / migrateV1toV2 /
   DEFAULT_V2 / genCodeV2 / parseCodeV2 / cssToWorld / snapWorld / Status /
   FACILITY_ALIAS / SPACING / SHA-256 审计哈希链 / ADR-15 建议键按 id 合并 /
   pco_docs 项目级分键 helper（04 §5.1）。

   边界：纯函数、零 DOM 依赖、零 require（Node/小程序/H5 同一份字节）；
   分键只决定寻址（doc_key / 物理键），绝不改写 payload 内任何字段。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();                       // Node / 小程序：CommonJS
  } else {
    root.PlanSchema = factory();                      // H5：<script src> → window.PlanSchema
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ══════════════════ 0. 基础工具 ══════════════════ */

  const schemaVersion = 2;

  function deepClone(value) {
    if (value === null || value === undefined) return value;
    return JSON.parse(JSON.stringify(value));
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function uuid() {
    return 'op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /** 十六进制 SHA-256（纯 JS 实现，小程序无 crypto 模块时同样可用）。 */
  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function utf8Bytes(str) {
    const s = String(str === null || str === undefined ? '' : str);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const c2 = s.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) {
          const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
          i++;
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
            0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else {
          out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function sha256Hex(input) {
    const bytes = utf8Bytes(input);
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff,
      (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Array(64);

    for (let off = 0; off < bytes.length; off += 64) {
      for (let i = 0; i < 16; i++) {
        const j = off + i * 4;
        w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const s0 = (((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
          ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3)) >>> 0;
        const s1 = (((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
          ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10)) >>> 0;
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
        const ch = ((e & f) ^ (~e & g)) >>> 0;
        const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
        const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(x => ('00000000' + x.toString(16)).slice(-8)).join('');
  }

  /** 固定字段序序列化：键按字典序递归排序，保证双端同 payload 同哈希。 */
  function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (value && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map(k =>
        JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
    }
    return JSON.stringify(value === undefined ? null : value);
  }

  function chainHash(prevHash, entry) {
    return sha256Hex(String(prevHash || '') + canonicalJson(entry));
  }

  function appendAuditEntry(ledger, entry) {
    const list = Array.isArray(ledger) ? deepClone(ledger) : [];
    const prevHash = list.length ? (list[list.length - 1].hash || '') : '';
    const item = Object.assign({}, entry, {
      prevHash: prevHash,
      at: (entry && entry.at) || nowIso()
    });
    /* 哈希输入必须排除 hash 字段本身，否则追加时与校验时字段集不同 */
    const hashInput = Object.assign({}, item);
    delete hashInput.hash;
    item.hash = chainHash(prevHash, hashInput);
    list.push(item);
    return list;
  }

  function verifyAuditChain(ledger) {
    const list = Array.isArray(ledger) ? ledger : [];
    let prev = '';
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const hashInput = item ? Object.assign({}, item) : item;
      if (hashInput) delete hashInput.hash;
      if (!item || item.prevHash !== prev || item.hash !== chainHash(prev, hashInput)) {
        return { ok: false, brokenAt: i };
      }
      prev = item.hash;
    }
    return { ok: true, brokenAt: -1 };
  }

  /** §5.4 并发判定：回声 / 并发冲突 / 正常方向。 */
  function detectMetaConflict(remoteMeta, localMeta) {
    if (!remoteMeta || !localMeta) return 'ok';
    if (remoteMeta.opId && remoteMeta.opId === localMeta.opId) return 'echo';
    const rr = Number(remoteMeta.rev) || 0;
    const rb = Number(remoteMeta.baseRev) || 0;
    const lr = Number(localMeta.rev) || 0;
    const lb = Number(localMeta.baseRev) || 0;
    if (rr === lb) return 'ok';
    if (rb < lr && lb < rr) return 'conflict';
    return 'ok';
  }

  /* ══════════════════ 1. 契约常量 ══════════════════ */

  const Status = Object.freeze({
    DRAFT: '草稿', SUGGEST: '建议', REVIEW: '待复核',
    CONFIRMED: '已确认', RELEASED: '已放行', DISABLED: '停用'
  });
  const STATUS_ALL = Object.freeze(['草稿', '建议', '待复核', '已确认', '已放行', '停用']);

  /* 22 类 = 现有 18 类（顺序不变）+ VN/AT/IP/HS */
  const FACILITY_TYPES = Object.freeze([
    'SE', 'SL', 'SB', 'SJ', 'SC', 'DS', 'MY', 'XW', 'DJ', 'BY', 'FM', 'JL',
    'ZJ', 'PJ', 'FJ', 'BS', 'BX', 'QS', 'VN', 'AT', 'IP', 'HS'
  ]);

  const FACILITY_ALIAS = Object.freeze({
    'F-01': ['SE'], 'F-02': ['SB', 'SL', 'SJ', 'SC'], 'F-03': ['ZJ'], 'F-04': ['MY'],
    'F-05': ['XW', 'DJ'], 'F-06': ['PJ', 'FJ'], 'F-07': ['VN'], 'F-08': ['AT'],
    'F-09': ['DS'], 'F-10': ['FM', 'JL'], 'F-11': ['IP'], 'F-12': ['HS']
  });

  const SPACING = Object.freeze({
    indoorM: 8, outdoorM: 15, highRiskFactor: 0.5,
    byType: {
      SE: 15, SL: 20, SB: 10, MY: 30, DJ: 40, BY: 50, ZJ: 8, PJ: 15, FJ: 25
    }
  });

  /* serializeV2 写入白名单：与 03 §3.6 PlanDocV2 逐字段一致。
     imported / surveyNo / savedAt 纳入；baseW / points[].warn 显式排除。 */
  const V2_WHITELIST = Object.freeze([
    'schemaVersion', '_meta', 'name', 'date', 'img', 'imgW', 'imgH', 'pxPerM', 'dpi',
    'paperSize',
    'buildings', 'regions', 'labels', 'traces', 'meta', 'tb', 'codeLocked',
    'deliveredAt', 'archive', 'baseLocked', 'points', 'doors', 'logs', 'topology',
    'layers', 'recognition', 'auditLedger', 'savedAt', 'imported', 'surveyNo'
  ]);
  const V2_EXCLUDED = Object.freeze([
    'baseW', 'suggestions', 'typeN', 'color', 'seq', 'lastStrategy', 'lastScore', 'warn'
  ]);

  function emptyMeta() {
    return {
      schemaVersion: 2, rev: 1, baseRev: 0, writerId: 'R02',
      opId: uuid(), updatedAt: nowIso(), contentHash: ''
    };
  }

  function emptyRun(outcome) {
    return {
      runId: uuid(), at: nowIso(), durationMs: 0, providerId: 'rule-v1',
      engineVersion: 'ar-2026.11', modelVersion: 'none', ruleSetVersion: 'ar-2026.11',
      strategy: 'none', strategyScore: 0, hitRate: 0, labeledCount: 0, candidateCount: 0,
      inputHash: '', inputRef: '', outcome: outcome || 'migration',
      capsSnapshot: {}, schemaViolations: []
    };
  }

  function emptyTopology() {
    return {
      schemaVersion: 2, walls: [], openings: [], rooms: [],
      builtAt: nowIso(), sourceHash: ''
    };
  }

  function defaultLayers() {
    return {
      base: { visible: true, locked: false }, wall: { visible: true, locked: false },
      door: { visible: true, locked: false }, point: { visible: true, locked: false },
      label: { visible: true, locked: false }
    };
  }

  /* 纸张尺寸合法取值：五态（L=横向 / P=纵向）；旧档裸 A3/A4 迁移为横向，非法值回退 free。 */
  const PAPER_SIZES_V2 = Object.freeze(['free', 'A3-L', 'A3-P', 'A4-L', 'A4-P']);
  function normalizePaperSize(value) {
    if (value === 'A3') return 'A3-L';
    if (value === 'A4') return 'A4-L';
    return PAPER_SIZES_V2.indexOf(value) >= 0 ? value : 'free';
  }

  /* DEFAULT_V2：migrateV1toV2 与 parseV2 共用；所有数组补 []、对象补 {}、标量补默认值。 */
  const DEFAULT_V2 = Object.freeze({
    schemaVersion: 2,
    _meta: emptyMeta(),
    name: '', date: '', img: null, imgW: 0, imgH: 0, pxPerM: 0, dpi: 96,
    paperSize: 'free',   /* 页面尺寸预设：'free'|'A3-L'|'A3-P'|'A4-L'|'A4-P'（L横/P纵，旧 A3/A4 视为横向；不影响 fitView） */
    buildings: [], regions: [], labels: [], traces: null, meta: {}, tb: null,
    codeLocked: false, deliveredAt: '', archive: [], baseLocked: false,
    points: [], doors: [], logs: [], topology: emptyTopology(), layers: defaultLayers(),
    recognition: emptyRun('migration'), auditLedger: [], savedAt: '',
    imported: false, surveyNo: ''
  });

  function emptyV2() {
    const doc = deepClone(DEFAULT_V2);
    doc._meta = emptyMeta();
    doc.recognition = emptyRun('none');
    doc.topology = emptyTopology();
    doc.layers = defaultLayers();
    doc.savedAt = nowIso();
    return doc;
  }

  /** 全字段存在性断言：任一字段缺失即抛错，绝不返回半初始化文档。 */
  function assertAllFieldsPresent(doc) {
    if (!doc || typeof doc !== 'object') throw new Error('schema: 文档不是对象');
    const missing = [];
    Object.keys(DEFAULT_V2).forEach(key => {
      if (!(key in doc) || doc[key] === undefined || doc[key] === null && key !== 'img' &&
        key !== 'traces' && key !== 'tb') missing.push(key);
      else {
        const def = DEFAULT_V2[key];
        if (Array.isArray(def) && !Array.isArray(doc[key])) missing.push(key + '(非数组)');
        if (def && typeof def === 'object' && !Array.isArray(def) &&
          (!doc[key] || typeof doc[key] !== 'object')) missing.push(key + '(非对象)');
      }
    });
    ['rev', 'baseRev', 'writerId', 'opId', 'updatedAt', 'contentHash'].forEach(k => {
      if (!doc._meta || doc._meta[k] === undefined) missing.push('_meta.' + k);
    });
    ['walls', 'openings', 'rooms'].forEach(k => {
      if (!doc.topology || !Array.isArray(doc.topology[k])) missing.push('topology.' + k);
    });
    ['base', 'wall', 'door', 'point', 'label'].forEach(k => {
      if (!doc.layers || !doc.layers[k]) missing.push('layers.' + k);
    });
    if (missing.length) throw new Error('schema: 迁移失败，字段缺失 ' + missing.join(','));
    return doc;
  }

  /* ══════════════════ 2. 编码 / 坐标 ══════════════════ */

  function normBld(b) {
    let s = String(b === null || b === undefined ? '' : b).trim().toUpperCase();
    if (!s) s = 'A01';
    s = s.replace(/[^A-Z0-9]/g, '');
    return s || 'A01';
  }

  function pad3(n) {
    return String(Number(n) || 0).padStart(3, '0');
  }

  function genCodeV2(points, bld, type) {
    const list = Array.isArray(points) ? points : [];
    const b = normBld(bld);
    let seq = 0;
    list.forEach(p => {
      if (p && p.bld === b && p.type === type) {
        const c = parseCodeV2(p.code);
        if (c && c.seq > seq) seq = c.seq;
      }
    });
    let guard = 0;
    let code = b + '-' + type + '-' + pad3(seq + 1);
    while (list.some(p => p && p.code === code) && guard++ < 9999) {
      seq++;
      code = b + '-' + type + '-' + pad3(seq + 1);
    }
    return code;
  }

  /** 同时接受 H5 严格 3 位与小程序 B1- 旧前缀（≥3 位）；旧码不重编码。 */
  function parseCodeV2(code) {
    const m = /^([A-Z0-9]+)-([A-Z]{2})-(\d+)$/.exec(String(code === null || code === undefined ? '' : code).trim().toUpperCase());
    if (!m) return null;
    const seq = Number(m[3]);
    return {
      bld: m[1], type: m[2], seq: seq,
      legacy: m[3].length !== 3 || /^B\d+$/.test(m[1]),
      canonical: m[1] + '-' + m[2] + '-' + pad3(seq)
    };
  }

  /** WORLD(底图像素) ↔ 容器 CSS px；ADR-08 唯一世界坐标。 */
  function cssToWorld(value, rectWidth, imgW) {
    const w = Number(imgW) || 0;
    const r = Number(rectWidth) || 0;
    if (w > 0 && r > 0) return Number(value) * w / r;
    return Number(value) || 0;
  }

  /** 统一落点：墙端点/交点 → 墙段投影 → 网格 → 自由点（纯函数）。 */
  function snapWorld(point, opts) {
    const o = opts || {};
    const tol = Number(o.tolPx) > 0 ? Number(o.tolPx) : 6;
    const grid = Number(o.grid) > 0 ? Number(o.grid) : 0;
    const walls = Array.isArray(o.walls) ? o.walls : [];
    const p = [Number(point && point[0]) || 0, Number(point && point[1]) || 0];
    let best = null, bestD = tol;
    const consider = q => {
      if (!Array.isArray(q) || q.length < 2) return;
      const d = Math.hypot(p[0] - Number(q[0]), p[1] - Number(q[1]));
      if (d < bestD) { bestD = d; best = [Number(q[0]), Number(q[1])]; }
    };
    walls.forEach(w => {
      consider(w && w.a); consider(w && w.b);
      if (w && Array.isArray(w.segments)) w.segments.forEach(s => { consider(s && s.a); consider(s && s.b); });
      const a = w && w.a, b = w && w.b;
      if (Array.isArray(a) && Array.isArray(b)) {
        const dx = Number(b[0]) - Number(a[0]), dy = Number(b[1]) - Number(a[1]);
        const len2 = dx * dx + dy * dy;
        if (len2 > 0) {
          const t = Math.max(0, Math.min(1,
            ((p[0] - Number(a[0])) * dx + (p[1] - Number(a[1])) * dy) / len2));
          consider([Number(a[0]) + t * dx, Number(a[1]) + t * dy]);
        }
      }
    });
    if (best) return best;
    if (grid > 0) return [Math.round(p[0] / grid) * grid, Math.round(p[1] / grid) * grid];
    return p;
  }

  function defaultDoorW(pxPerM) {
    return Number(pxPerM) > 0 ? Math.max(16, Number(pxPerM) * 1.0) : 60;
  }

  function pointInPoly(pt, path) {
    if (!Array.isArray(path) || path.length < 3) return false;
    let inside = false;
    for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
      const a = path[i], b = path[j];
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      const yi = Number(a[1]), yj = Number(b[1]);
      if ((yi > pt[1]) !== (yj > pt[1]) &&
        pt[0] < (Number(b[0]) - Number(a[0])) * (pt[1] - yi) / ((yj - yi) || 1) + Number(a[0])) {
        inside = !inside;
      }
    }
    return inside;
  }

  function inferHost(p, buildings, regions) {
    if (p && p.host && p.host.kind && p.host.id) return deepClone(p.host);
    if (p && p.doorId) return { kind: 'door', id: p.doorId, side: 'in' };
    const pt = [Number(p && p.x) || 0, Number(p && p.y) || 0];
    const regionsList = Array.isArray(regions) ? regions : [];
    for (let i = 0; i < regionsList.length; i++) {
      if (pointInPoly(pt, regionsList[i] && regionsList[i].path)) {
        return { kind: 'room', id: regionsList[i].id || ('r' + i), side: 'in' };
      }
    }
    const bldList = Array.isArray(buildings) ? buildings : [];
    for (let i = 0; i < bldList.length; i++) {
      if (pointInPoly(pt, bldList[i] && bldList[i].path)) {
        return { kind: 'wall', id: bldList[i].id || ('b' + i), side: 'out' };
      }
    }
    return null;
  }

  /* ══════════════════ 3. 白名单 / 迁移 ══════════════════ */

  /** 序列化只输出白名单字段；savedAt 每次写入刷新，baseW / p.warn 永不落盘。 */
  function serializeV2(doc) {
    const src = doc && typeof doc === 'object' ? doc : {};
    const out = {};
    V2_WHITELIST.forEach(key => {
      if (src[key] === undefined) return;
      out[key] = deepClone(src[key]);
    });
    /* points[].warn 是运行时告警（02 §8.2 债务 8），嵌套对象也必须在白名单出口剥离 */
    if (Array.isArray(out.points)) {
      out.points = out.points.map(p => {
        if (!p || typeof p !== 'object') return p;
        const point = deepClone(p);
        delete point.warn;
        return point;
      });
    }
    out.schemaVersion = 2;
    out.savedAt = nowIso();
    return out;
  }

  function schemaViolationsOf(doc) {
    const src = doc && typeof doc === 'object' ? doc : {};
    const violations = Object.keys(src).filter(k => V2_EXCLUDED.indexOf(k) >= 0 ||
      (V2_WHITELIST.indexOf(k) < 0 && k !== 'schemaVersion'));
    if (Array.isArray(src.points) && src.points.some(p => p && 'warn' in p)) violations.push('points[].warn');
    return violations;
  }

  function parseV2(payload) {
    let raw = payload;
    if (raw === '' || raw === null || raw === undefined) return emptyV2();
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch (e) { return emptyV2(); }
    }
    if (!raw || typeof raw !== 'object') return emptyV2();
    const isV2 = Number(raw.schemaVersion) === 2 ||
      (raw._meta && Number(raw._meta.schemaVersion) === 2);
    if (!isV2) return migrateV1toV2(raw, {});
    const doc = deepClone(DEFAULT_V2);
    Object.keys(raw).forEach(k => {
      if (V2_WHITELIST.indexOf(k) >= 0 && k !== 'schemaVersion') doc[k] = deepClone(raw[k]);
    });
    doc._meta = Object.assign(emptyMeta(), raw._meta && typeof raw._meta === 'object' ? raw._meta : {});
    ['buildings', 'regions', 'labels', 'points', 'doors', 'logs', 'archive', 'auditLedger'].forEach(k => {
      if (!Array.isArray(doc[k])) doc[k] = [];
    });
    doc.topology = Object.assign(emptyTopology(), doc.topology && typeof doc.topology === 'object' ? doc.topology : {});
    ['walls', 'openings', 'rooms'].forEach(k => {
      if (!Array.isArray(doc.topology[k])) doc.topology[k] = [];
    });
    doc.layers = Object.assign(defaultLayers(), doc.layers && typeof doc.layers === 'object' ? doc.layers : {});
    doc.meta = doc.meta && typeof doc.meta === 'object' ? doc.meta : {};
    doc.recognition = Object.assign(emptyRun('none'), doc.recognition && typeof doc.recognition === 'object' ? doc.recognition : {});
    doc.paperSize = normalizePaperSize(doc.paperSize);
    doc.points.forEach(p => {
      if (!p || typeof p !== 'object') return;
      if (p.status === undefined) p.status = Status.CONFIRMED;
      if (p.releaseLocked === undefined) p.releaseLocked = true;
      if (!('provenance' in p)) p.provenance = null;
      if (p.legacy === undefined) p.legacy = false;
      if (p.schemaVersion === undefined) p.schemaVersion = 2;
      delete p.warn;
    });
    doc.doors.forEach(d => {
      if (!d || typeof d !== 'object') return;
      if (d.w === undefined) d.w = defaultDoorW(doc.pxPerM);
      if (d.angle === undefined) d.angle = 0;
    });
    doc.schemaVersion = 2;
    return assertAllFieldsPresent(doc);
  }

  /** v1 → v2：只补字段、不重编码；旧点位一律 已确认 + releaseLocked=true。 */
  function migrateV1toV2(v1Payload, ctx) {
    if (!v1Payload || typeof v1Payload !== 'object') return emptyV2();
    if (Number(v1Payload.schemaVersion) === 2 ||
      (v1Payload._meta && Number(v1Payload._meta.schemaVersion) === 2)) return parseV2(v1Payload);

    const v1 = v1Payload;
    const context = ctx || {};
    const doc = emptyV2();
    const px = Number(v1.pxPerM) || 0;

    ['name', 'date', 'img', 'pxPerM', 'dpi', 'paperSize', 'deliveredAt'].forEach(k => {
      if (v1[k] !== undefined) doc[k] = deepClone(v1[k]);
    });
    doc.paperSize = normalizePaperSize(doc.paperSize);
    doc.imgW = Number(v1.imgW) || 0;
    doc.imgH = Number(v1.imgH) || 0;
    doc.pxPerM = px;
    doc.dpi = Number(v1.dpi) || 96;
    doc.codeLocked = !!v1.codeLocked;
    doc.baseLocked = !!v1.baseLocked;
    doc.imported = !!v1.imported;
    doc.surveyNo = v1.surveyNo || '';
    doc.meta = v1.meta && typeof v1.meta === 'object' ? deepClone(v1.meta) : {};
    doc.tb = v1.tb === undefined ? null : deepClone(v1.tb);
    doc.traces = v1.traces === undefined ? null : deepClone(v1.traces);
    doc.labels = Array.isArray(v1.labels) ? deepClone(v1.labels) : [];
    doc.logs = Array.isArray(v1.logs) ? deepClone(v1.logs) : [];
    doc.archive = Array.isArray(v1.archive) ? deepClone(v1.archive) : [];

    /* baseW 一次性折算为 WORLD：仅迁移期执行一次，折算后丢弃（03 §3.6） */
    let scale = 1;
    if (v1.baseW) {
      const base = Number(v1.baseW) || 0;
      const ref = doc.imgW > 0 ? doc.imgW : base;
      if (base > 0 && ref > 0) scale = ref / base;
    }
    const scalePt = p => [Number(p[0]) * scale, Number(p[1]) * scale];
    const scalePath = path => Array.isArray(path) ? path.map(p => Array.isArray(p) ? scalePt(p) : p) : path;

    const buildings = Array.isArray(v1.buildings) ? v1.buildings : [];
    const regions = Array.isArray(v1.regions) ? v1.regions : [];
    doc.buildings = buildings.map(b => {
      const item = deepClone(b);
      if (Array.isArray(item.path)) item.path = scalePath(item.path);
      item.src = 'legacy';
      return item;
    });
    doc.regions = regions.map((r, i) => {
      const item = deepClone(r);
      if (Array.isArray(item.path)) item.path = scalePath(item.path);
      item.isClosed = true;
      item.risk = '中';
      item.floorId = 'F1';
      if (!item.id) item.id = 'r' + i;
      return item;
    });

    doc.points = (Array.isArray(v1.points) ? v1.points : []).map((p, i) => {
      const old = deepClone(p || {});
      const point = {
        id: old.id || ('p' + i), code: old.code || '', type: old.type || 'SE',
        bld: old.bld || '', x: (Number(old.x) || 0) * scale, y: (Number(old.y) || 0) * scale,
        note: old.note || '', lastSt: old.lastSt === undefined ? null : old.lastSt,
        host: inferHost(old, buildings, regions), mount: '挂墙', freq: '每月',
        rfid: old.rfid || '', agentRegNo: old.agentRegNo || '',
        ownerRole: 'R02', risk: '中', basis: '历史存档迁移（依据待补录）', ruleIds: [],
        doorId: old.doorId || null,
        status: Status.CONFIRMED,          /* ★ 绝不自动「已放行」 */
        releaseLocked: true,               /* 缺审计链 7 要素，锁定放行 */
        auditChainId: null,
        provenance: { src: 'legacy', confidence: null },
        legacy: true, schemaVersion: 2,
        imported: !!old.imported, surveyNo: old.surveyNo || ''
      };
      return point;
    });

    doc.doors = (Array.isArray(v1.doors) ? v1.doors : []).map((d, i) => {
      const old = deepClone(d || {});
      return {
        id: old.id || ('d' + i),
        x: (Number(old.x) || 0) * scale, y: (Number(old.y) || 0) * scale,
        w: Number(old.w) > 0 ? Number(old.w) * scale : defaultDoorW(px),
        angle: Number(old.angle) || 0, room: old.room || '',
        kind: 'single', leafCount: 1, swing: 'out', hinge: 'a', openDeg: 90,
        widthM: px > 0 ? ((Number(old.w) > 0 ? Number(old.w) : defaultDoorW(px)) / px) : 0.9,
        gapMm: null, midGapMm: null, baffle: false, baffleCoversFullWidth: false,
        wallId: null, openingId: null, doorCode: old.doorCode || '',
        src: 'legacy', confidence: null, status: Status.REVIEW, releaseLocked: true,
        schemaVersion: 2
      };
    });

    if (scale !== 1) {
      doc.archive.push({
        op: 'v1-coord-migrate', scale: scale, baseW: Number(v1.baseW) || 0,
        imgW: doc.imgW, at: nowIso()
      });
    }

    doc._meta = Object.assign(emptyMeta(), {
      writerId: context.writerId || 'R02', rev: 1, baseRev: 0, opId: uuid()
    });
    doc.recognition = emptyRun('migration');
    doc.topology = emptyTopology();
    doc.layers = defaultLayers();
    doc.auditLedger = [];
    doc.savedAt = nowIso();
    return assertAllFieldsPresent(doc);
  }

  /* ══════════════════ 4. 项目级分键 helper（04 §5.1） ══════════════════ */

  const PROJECT_SEP = '::';
  const DEFAULT_PROJECT_ID = 'default';
  const SHARDED_BASES = Object.freeze([
    'pco_plan_facility_v1', 'pco_facility_log_v1',
    'pco_plan_facility_v2', 'pco_plan_suggest_v1'
  ]);
  const LOCAL_KEYS = Object.freeze([
    'pco_project_v1', 'pco_user', 'pco_cust_pick', 'pco_mtime', 'pco_cloud_on',
    'pco_cloud_last', 'pco_plan_conflict_v1'
  ]);
  const PROJECT_KEY = 'pco_project_v1';
  const CONFLICT_KEY = 'pco_plan_conflict_v1';
  const SUGGEST_KEY = 'pco_plan_suggest_v1';
  const PROJECT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

  function projectIdOf(raw) {
    const s = String(raw === null || raw === undefined ? '' : raw);
    if (!PROJECT_ID_RE.test(s) || s.indexOf('__') === 0) return null;
    return s;
  }

  function baseKeyOf(docKey) {
    const s = String(docKey === null || docKey === undefined ? '' : docKey);
    const i = s.indexOf(PROJECT_SEP);
    return i < 0 ? s : s.slice(0, i);
  }

  function projectPartOf(docKey) {
    const s = String(docKey === null || docKey === undefined ? '' : docKey);
    const i = s.indexOf(PROJECT_SEP);
    if (i < 0) return null;
    return s.slice(i + PROJECT_SEP.length) || null;
  }

  function isSharded(baseKey) {
    return SHARDED_BASES.indexOf(String(baseKey || '')) >= 0;
  }

  function physicalKey(baseKey, projectId) {
    const base = baseKeyOf(baseKey);
    if (!isSharded(base)) return base;
    const pid = projectIdOf(projectId) || DEFAULT_PROJECT_ID;
    return base + PROJECT_SEP + pid;
  }

  function isLocalKey(key) {
    return LOCAL_KEYS.indexOf(String(key || '')) >= 0;
  }

  /** 从云端 doc_key 反解项目；名称缺省显示 ID（空项目不跨端可见）。 */
  function discoverProjects(rows) {
    const found = [];
    const seen = Object.create(null);
    (Array.isArray(rows) ? rows : []).forEach(row => {
      if (!row || !row.doc_key) return;
      const base = baseKeyOf(row.doc_key);
      if (!isSharded(base)) return;
      const id = projectIdOf(projectPartOf(row.doc_key));
      if (!id || seen[id]) return;
      seen[id] = true;
      const p = row.payload || {};
      const name = (p.name || (p.meta && p.meta.name) || (p.doc && p.doc.name) || id);
      found.push({ id: id, name: String(name), createdAt: (p.createdAt || '') });
    });
    return found;
  }

  /** 活跃项目可见性：全局键恒可见；分键仅活跃项目 + 默认项目无后缀旧档。 */
  function rowVisibleToProject(docKey, activePid) {
    const base = baseKeyOf(docKey);
    if (!isSharded(base)) return true;
    const part = projectPartOf(docKey);
    const pid = projectIdOf(activePid) || DEFAULT_PROJECT_ID;
    if (part === pid) return true;
    return pid === DEFAULT_PROJECT_ID && part === null;
  }

  function storageRead(storage, key) {
    if (!storage) return null;
    if (typeof storage.getItem === 'function') {
      try { return storage.getItem(key); } catch (e) { return null; }
    }
    if (typeof storage.getStorageSync === 'function') {
      try {
        const v = storage.getStorageSync(key);
        return (v === '' || v === null || v === undefined) ? null : v;
      } catch (e) { return null; }
    }
    return null;
  }

  function storageWrite(storage, key, value) {
    if (!storage) return false;
    try {
      if (typeof storage.setItem === 'function') {
        storage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
        return true;
      }
      if (typeof storage.setStorageSync === 'function') {
        storage.setStorageSync(key, value);
        return true;
      }
    } catch (e) { return false; }
    return false;
  }

  function defaultProjectContext() {
    return {
      schemaVersion: 1, activeProjectId: DEFAULT_PROJECT_ID,
      projects: [], updatedAt: nowIso()
    };
  }

  function readProjectContext(storage) {
    let raw = storageRead(storage, PROJECT_KEY);
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch (e) { raw = null; }
    }
    if (!raw || typeof raw !== 'object' || Number(raw.schemaVersion) !== 1) return defaultProjectContext();
    const projects = [];
    const seen = Object.create(null);
    (Array.isArray(raw.projects) ? raw.projects : []).forEach(p => {
      const id = projectIdOf(p && p.id);
      if (!id || seen[id]) return;
      seen[id] = true;
      projects.push({ id: id, name: String((p && p.name) || id), createdAt: (p && p.createdAt) || '' });
    });
    return {
      schemaVersion: 1,
      activeProjectId: projectIdOf(raw.activeProjectId) || DEFAULT_PROJECT_ID,
      projects: projects,
      updatedAt: raw.updatedAt || nowIso()
    };
  }

  function writeProjectContext(storage, ctx) {
    const source = ctx && typeof ctx === 'object' ? ctx : defaultProjectContext();
    const normalized = readProjectContext(storage);
    normalized.activeProjectId = projectIdOf(source.activeProjectId) || DEFAULT_PROJECT_ID;
    if (Array.isArray(source.projects)) {
      const seen = Object.create(null);
      normalized.projects.forEach(p => { seen[p.id] = true; });
      source.projects.forEach(p => {
        const id = projectIdOf(p && p.id);
        if (!id || seen[id]) return;
        seen[id] = true;
        normalized.projects.push({
          id: id, name: String((p && p.name) || id), createdAt: (p && p.createdAt) || nowIso()
        });
      });
    }
    normalized.updatedAt = nowIso();
    storageWrite(storage, PROJECT_KEY, normalized);
    return normalized;
  }

  function activeProjectId(storage) {
    return readProjectContext(storage).activeProjectId;
  }

  function setActiveProject(storage, pid) {
    const id = projectIdOf(pid) || DEFAULT_PROJECT_ID;
    const ctx = readProjectContext(storage);
    ctx.activeProjectId = id;
    if (!ctx.projects.some(p => p.id === id)) {
      ctx.projects.push({ id: id, name: id === DEFAULT_PROJECT_ID ? '默认项目（历史数据）' : id, createdAt: nowIso() });
    }
    writeProjectContext(storage, ctx);
    return id;
  }

  function listProjects(storage) {
    const ctx = readProjectContext(storage);
    const list = ctx.projects.slice();
    if (!list.some(p => p.id === DEFAULT_PROJECT_ID)) {
      list.unshift({ id: DEFAULT_PROJECT_ID, name: '默认项目（历史数据）', createdAt: '' });
    }
    return list;
  }

  /* ══════════════════ 5. ADR-15 建议键按 id 单调序合并 ══════════════════ */

  /* pending < accepted/rejected < expired；中文「已确认 / 已放行」永不回退。 */
  const SUGGEST_STATUS_RANK = Object.freeze({
    'pending': 0, '草稿': 0, '建议': 1, '待复核': 2,
    'accepted': 3, '已确认': 3, 'rejected': 3, '停用': 3,
    'expired': 4, '已放行': 5
  });

  function suggestDocOf(value) {
    if (!value) return { suggestions: [], drafts: [], runs: [], _meta: null };
    if (Array.isArray(value)) return { suggestions: value, drafts: [], runs: [], _meta: null };
    return {
      suggestions: Array.isArray(value.suggestions) ? value.suggestions : [],
      drafts: Array.isArray(value.drafts) ? value.drafts : [],
      runs: Array.isArray(value.runs) ? value.runs : [],
      _meta: value._meta || null
    };
  }

  function rankOf(s) {
    const r = SUGGEST_STATUS_RANK[s && s.status] || 0;
    return r;
  }

  function revOf(s) {
    return Number(s && s.stateRev) || 0;
  }

  function timeOf(s) {
    const t = (s && (s.reviewedAt || (s.review && s.review.at))) || '';
    const n = Date.parse(t);
    return isNaN(n) ? 0 : n;
  }

  /** 按 id 逐条合并；同 id 同版本且内容不同 → conflicts（落 pco_plan_conflict_v1）。 */
  function mergeSuggestionsById(local, remote) {
    const a = suggestDocOf(local);
    const b = suggestDocOf(remote);
    const map = Object.create(null);
    const order = [];
    a.suggestions.forEach(s => {
      if (!s || !s.id) return;
      if (!map[s.id]) order.push(s.id);
      map[s.id] = deepClone(s);
    });
    const conflicts = [];
    b.suggestions.forEach(s => {
      if (!s || !s.id) return;
      const mine = map[s.id];
      if (!mine) { map[s.id] = deepClone(s); order.push(s.id); return; }
      const ar = rankOf(mine), br = rankOf(s);
      if (br > ar) { map[s.id] = deepClone(s); return; }
      if (br < ar) return;                                  // 已确认方向不回退
      const av = revOf(mine), bv = revOf(s);
      if (bv > av) { map[s.id] = deepClone(s); return; }
      if (bv < av) return;
      if (timeOf(s) > timeOf(mine)) { map[s.id] = deepClone(s); return; }
      if (canonicalJson(mine) !== canonicalJson(s)) {
        conflicts.push({ id: s.id, local: deepClone(mine), remote: deepClone(s), at: nowIso() });
      }
    });

    /* 离线草稿：新 id 并集保留；云端同 id 已确认则丢弃本地 pending 草稿 */
    const drafts = [];
    a.drafts.forEach(d => {
      if (!d || !d.id) return;
      const cloud = map[d.id];
      if (cloud && rankOf(cloud) >= 3 && rankOf(d) < 3) return;
      if (!drafts.some(x => x.id === d.id)) drafts.push(deepClone(d));
    });
    b.drafts.forEach(d => {
      if (!d || !d.id || drafts.some(x => x.id === d.id)) return;
      drafts.push(deepClone(d));
    });

    return {
      schemaVersion: 1,
      _meta: b._meta || a._meta,
      suggestions: order.map(id => map[id]),
      drafts: drafts,
      runs: b.runs.length ? deepClone(b.runs) : deepClone(a.runs),
      conflicts: conflicts
    };
  }

  /* ══════════════════ 6. 导出 ══════════════════ */

  return {
    schemaVersion: schemaVersion,
    SCHEMA_VERSION: schemaVersion,

    deepClone: deepClone, nowIso: nowIso, uuid: uuid,
    canonicalJson: canonicalJson, sha256Hex: sha256Hex, chainHash: chainHash,
    appendAuditEntry: appendAuditEntry, verifyAuditChain: verifyAuditChain,
    detectMetaConflict: detectMetaConflict,

    Status: Status, STATUS_ALL: STATUS_ALL,
    FACILITY_TYPES: FACILITY_TYPES, FACILITY_ALIAS: FACILITY_ALIAS, SPACING: SPACING,

    V2_WHITELIST: V2_WHITELIST, V2_EXCLUDED: V2_EXCLUDED, DEFAULT_V2: DEFAULT_V2,
    emptyV2: emptyV2, emptyMeta: emptyMeta, emptyRun: emptyRun,
    serializeV2: serializeV2, schemaViolationsOf: schemaViolationsOf,
    normalizePaperSize: normalizePaperSize, PAPER_SIZES_V2: PAPER_SIZES_V2,
    parseV2: parseV2, migrateV1toV2: migrateV1toV2, assertAllFieldsPresent: assertAllFieldsPresent,

    normBld: normBld, pad3: pad3, genCodeV2: genCodeV2, parseCodeV2: parseCodeV2,
    cssToWorld: cssToWorld, snapWorld: snapWorld, pointInPoly: pointInPoly,
    inferHost: inferHost, defaultDoorW: defaultDoorW,

    PROJECT_SEP: PROJECT_SEP, DEFAULT_PROJECT_ID: DEFAULT_PROJECT_ID,
    SHARDED_BASES: SHARDED_BASES, LOCAL_KEYS: LOCAL_KEYS,
    PROJECT_KEY: PROJECT_KEY, CONFLICT_KEY: CONFLICT_KEY, SUGGEST_KEY: SUGGEST_KEY,
    projectIdOf: projectIdOf, baseKeyOf: baseKeyOf, projectPartOf: projectPartOf,
    isSharded: isSharded, physicalKey: physicalKey, isLocalKey: isLocalKey,
    discoverProjects: discoverProjects, rowVisibleToProject: rowVisibleToProject,
    readProjectContext: readProjectContext, writeProjectContext: writeProjectContext,
    activeProjectId: activeProjectId, setActiveProject: setActiveProject,
    listProjects: listProjects,

    SUGGEST_STATUS_RANK: SUGGEST_STATUS_RANK, mergeSuggestionsById: mergeSuggestionsById
  };
});
