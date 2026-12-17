/* 客户看板 · 纯函数数据层（board-data.js）
   ────────────────────────────────────────────────────────────
   本文件是纯函数库：无 DOM、无网络、无浏览器存储依赖，可在纯 Node
   环境 require 单测。浏览器端挂到 window.SIMAX_BOARD_DATA，Node 端走
   module.exports。所有函数无副作用，不修改传入对象。

   口径来源：架构设计 §3.3 / §7（Q5 集团口径、Q6 语义色、F1–F4 数据形态）。 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.SIMAX_BOARD_DATA = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /* ─────────── 通用小工具（纯） ─────────── */

  /** 转字符串：null/undefined → ''。 */
  function str(v) {
    return v === null || v === undefined ? '' : String(v);
  }

  /** trim + 折叠所有空白；空串返回 ''。 */
  function normalizeName(s) {
    return str(s).replace(/[\s\u3000]+/g, ' ').trim();
  }

  /** 手机号归一化：只保留数字；非 11 位大陆号返回原数字串（由调用方校验长度）。 */
  function normalizePhone(s) {
    return str(s).replace(/\D+/g, '');
  }

  /** 两位补零。 */
  function pad2(n) {
    var v = Math.abs(parseInt(n, 10) || 0);
    return (v < 10 ? '0' : '') + v;
  }

  /** 安全数字：非有限数按 defaultVal。 */
  function num(v, defaultVal) {
    var d = defaultVal === undefined ? 0 : defaultVal;
    if (v === null || v === undefined || v === '') return d;
    var n = Number(v);
    return isFinite(n) ? n : d;
  }

  /** 本地日期拼接（禁止 toISOString，避免时区偏移）。 */
  function localDate(y, m, d) {
    var date = new Date(y, m - 1, d);
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  /** 文件名清洗：去非法字符、控制字符，折叠空白，限长 80，防 '.'/'..' 与保留名。 */
  function safeFileName(s) {
    var out = str(s)
      .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '')
      .replace(/[\s\u3000]+/g, ' ')
      .trim();
    if (!out) return '未命名';
    if (out === '.' || out === '..') out = '_';
    var reserved = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
    if (reserved.test(out)) out = '_' + out;
    if (out.length > 80) out = out.slice(0, 80);
    return out.replace(/[. ]+$/, '') || '_';
  }

  /** 唯一性：归一化后手机号在两表合并集合中是否存在（exceptId 为账号表自身 id）。 */
  function uniquePhone(phone, employeePhones, accounts, exceptId) {
    var p = normalizePhone(phone);
    if (!p) return false;
    var i;
    var employees = employeePhones || [];
    for (i = 0; i < employees.length; i++) {
      if (normalizePhone(employees[i]) === p) return false;
    }
    var list = accounts || [];
    for (i = 0; i < list.length; i++) {
      if (exceptId && list[i].id === exceptId) continue;
      if (normalizePhone(list[i].phone) === p) return false;
    }
    return true;
  }

  /** isGroup 由勾选结果派生，不接受手填。 */
  function deriveIsGroup(projectIds) {
    return (projectIds || []).length > 1;
  }

  /**
   * 输入客户名 → 应勾选的客户档案 id：全称精确 → 简称精确 → 模糊多命中。
   * 精确命中唯一时只勾一个，避免同名片段误绑多个项目；模糊命中返回全部候选 id。
   */
  function customerIdsByName(customers, query) {
    var q = normalizeName(query).toLowerCase();
    if (!q) return [];
    var all = Array.isArray(customers) ? customers : [];
    var exactName = all.filter(function (c) { return c && normalizeName(c.name).toLowerCase() === q; });
    if (exactName.length) return idsOf(exactName);
    var short = all.filter(function (c) { return c && normalizeName(c.short).toLowerCase() === q; });
    if (short.length) return idsOf(short);
    var fuzzy = all.filter(function (c) {
      return c && (normalizeName(c.name).toLowerCase().indexOf(q) >= 0 ||
        normalizeName(c.short).toLowerCase().indexOf(q) >= 0);
    });
    return idsOf(fuzzy);
  }

  function idsOf(list) {
    var out = [];
    list.forEach(function (c) { if (c && c.id !== undefined && c.id !== null && c.id !== '') out.push(String(c.id)); });
    return out;
  }

  /* ─────────── 别名与隔离（R11 / F1） ─────────── */

  /**
   * 客户档案 id → 客户名别名集合。
   * 归一化后同名且指向不同项目 → 判定歧义，跳过并记录警告，绝不猜测归属。
   * @returns {{projects:Array, aliases:string[], aliasMap:Object, ambiguous:string[]}}
   */
  function resolveAliases(customers, projectIds) {
    var wanted = {};
    (projectIds || []).forEach(function (id) { if (id) wanted[String(id)] = true; });

    var projects = [];
    var seenProject = {};
    (Array.isArray(customers) ? customers : []).forEach(function (c) {
      if (!c || !c.id || !wanted[String(c.id)] || seenProject[String(c.id)]) return;
      seenProject[String(c.id)] = true;
      projects.push({ id: String(c.id), name: str(c.name), addr: str(c.addr) });
    });

    /* name -> 该项目集合（同一名字命中多个项目即熔断） */
    var owners = {};
    projects.forEach(function (p) {
      var n = normalizeName(p.name);
      if (!n) return;
      if (!owners[n]) owners[n] = {};
      owners[n][p.id] = true;
    });

    var aliases = [];
    var aliasMap = {};
    var ambiguous = [];
    Object.keys(owners).forEach(function (name) {
      var ids = Object.keys(owners[name]);
      if (ids.length > 1) { ambiguous.push(name); return; }
      aliases.push(name);
      aliasMap[name] = ids[0];
    });

    return { projects: projects, aliases: aliases, aliasMap: aliasMap, ambiguous: ambiguous };
  }

  /**
   * 按别名过滤明细并归属项目。
   * aliases 可传字符串数组（此时 projectId 取别名本身），或
   * {normalizedName: projectId} 映射（推荐，由 resolveAliases().aliasMap 提供）。
   * 歧义名不在 aliases 内 → 自动排除。每条记录只归属一个项目。
   */
  function pickByAlias(rows, nameOf, aliases) {
    var map = {};
    if (Array.isArray(aliases)) {
      aliases.forEach(function (a) { var n = normalizeName(a); if (n) map[n] = n; });
    } else if (aliases && typeof aliases === 'object') {
      Object.keys(aliases).forEach(function (k) {
        var n = normalizeName(k);
        if (n) map[n] = str(aliases[k]);
      });
    }
    var out = [];
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      var raw = typeof nameOf === 'function' ? nameOf(row) : row[nameOf];
      var n = normalizeName(raw);
      if (!n || !Object.prototype.hasOwnProperty.call(map, n)) return;
      out.push({ row: row, projectId: map[n] });
    });
    return out;
  }

  /* ─────────── 期间（与报告模块 periodRange 同口径） ─────────── */

  /**
   * 期间区间：全部用本地 Date 构造 + 本地年月日拼接，绝不 toISOString。
   * year/month/quarter 允许字符串（报告 select 的值）或数字。
   */
  function periodRange(type, year, month, quarter) {
    var t = type === 'quarter' || type === 'year' ? type : 'month';
    var now = new Date();
    var y = parseInt(year, 10);
    if (!isFinite(y)) y = now.getFullYear();
    var m = parseInt(month, 10);
    if (!isFinite(m)) m = now.getMonth() + 1;
    m = Math.max(1, Math.min(12, m));
    var q = parseInt(quarter, 10);
    if (!isFinite(q)) q = Math.floor((m - 1) / 3) + 1;
    q = Math.max(1, Math.min(4, q));

    if (t === 'month') {
      return {
        type: t, year: y, month: m, quarter: null,
        start: localDate(y, m, 1),
        end: localDate(y, m + 1, 0),
        key: y + '-' + pad2(m),
        label: y + ' 年 ' + m + ' 月'
      };
    }
    if (t === 'quarter') {
      return {
        type: t, year: y, month: null, quarter: q,
        start: localDate(y, (q - 1) * 3 + 1, 1),
        end: localDate(y, q * 3 + 1, 0),
        key: y + 'Q' + q,
        label: y + ' 年第 ' + q + ' 季度'
      };
    }
    return {
      type: t, year: y, month: null, quarter: null,
      start: localDate(y, 1, 1),
      end: localDate(y, 12, 31),
      key: String(y),
      label: y + ' 年度'
    };
  }

  /**
   * 期间平移：years 按整年、periods 按相邻期（月/季/年各有粒度）。
   * 2025Q1 + {periods:-1} → 2024Q4；+ {years:-1} → 2024Q1，跨年不串。
   */
  function shiftPeriod(period, shift) {
    var s = shift || {};
    var years = num(s.years, 0);
    var periods = num(s.periods, 0);
    var t = period && period.type ? period.type : 'month';
    var y = num(period && period.year, new Date().getFullYear());
    if (t === 'month') {
      var m = num(period && period.month, 1);
      var total = y * 12 + (m - 1) + years * 12 + periods;
      var ny = Math.floor(total / 12);
      var nm = ((total % 12) + 12) % 12 + 1;
      return periodRange('month', ny, nm, null);
    }
    if (t === 'quarter') {
      var q = num(period && period.quarter, 1);
      var tq = y * 4 + (q - 1) + years * 4 + periods;
      return periodRange('quarter', Math.floor(tq / 4), null, ((tq % 4) + 4) % 4 + 1);
    }
    return periodRange('year', y + years + periods, null, null);
  }

  /** 日期（YYYY-MM-DD / YYYY/MM/DD / ISO）是否落在期间内；用零填充字符串比较避免时区问题。 */
  function inPeriod(dateStr, period) {
    var raw = str(dateStr).slice(0, 10).replace(/\//g, '-');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
    if (!period || !period.start || !period.end) return false;
    return raw >= period.start && raw <= period.end;
  }

  /* ─────────── 指标与同比环比（核心） ─────────── */

  /**
   * 明细 → 事件序列（纯映射）。
   * details 来自 BoardVM.detail；projectId='*' 表示全部绑定项目。
   * 每张计划工单 planned=1；每张双签完工单 completed=1 且 service=1；
   * 每条风险记录 risk=1。
   */
  function buildEventSeries(details, projectId) {
    var d = details || {};
    var all = projectId === '*' || projectId === null || projectId === undefined;
    function keep(id) { return all || String(id) === String(projectId); }
    var series = [];

    (d.plans || []).forEach(function (p) {
      if (!keep(p.projectId) || !p.date) return;
      series.push({ date: p.date, planned: 1, projectId: String(p.projectId) });
    });
    (d.completedOrders || []).forEach(function (o) {
      if (!keep(o.projectId) || !o.date || o.signed !== true) return;
      series.push({ date: o.date, completed: 1, service: 1, projectId: String(o.projectId) });
    });
    (d.risks || []).forEach(function (r) {
      if (!keep(r.projectId) || !r.time) return;
      series.push({ date: r.time, risk: 1, projectId: String(r.projectId) });
    });
    return series;
  }

  /** 区间聚合：计数求和；完成率 = Σcompleted/Σplanned，分母 0 → null。 */
  function aggregateInRange(series, period) {
    var planned = 0, completed = 0, service = 0, risk = 0;
    (Array.isArray(series) ? series : []).forEach(function (e) {
      if (!e || !inPeriod(e.date, period)) return;
      planned += num(e.planned, 0);
      completed += num(e.completed, 0);
      service += num(e.service, 0);
      risk += num(e.risk, 0);
    });
    return {
      planned: planned,
      completed: completed,
      completionRate: planned > 0 ? completed / planned : null,
      serviceCount: service,
      riskCount: risk
    };
  }

  /** Q6 语义色：完成率/服务次数上升好、风险项下降好；flat/无可比 → flat/na。 */
  function toneFor(metricKey, delta) {
    if (delta === null || delta === undefined || !isFinite(delta)) return 'na';
    if (delta === 0) return 'flat';
    var positiveWhenUp = metricKey !== 'riskCount';
    var isGood = positiveWhenUp ? delta > 0 : delta < 0;
    return isGood ? 'good' : 'bad';
  }

  /** 集团口径 Q5：计数求和、比率按 Σcompleted/Σplanned 重算（不取项目平均）。 */
  function aggregateProjects(perProject) {
    var planned = 0, completed = 0, service = 0, risk = 0;
    var keys = perProject && typeof perProject === 'object' ? Object.keys(perProject) : [];
    keys.forEach(function (id) {
      var m = perProject[id] || {};
      planned += num(m.planned, 0);
      completed += num(m.completed, 0);
      service += num(m.serviceCount, 0);
      risk += num(m.riskCount, 0);
    });
    return {
      planned: planned,
      completed: completed,
      completionRate: planned > 0 ? completed / planned : null,
      serviceCount: service,
      riskCount: risk
    };
  }

  /** 构造一个 Compare：对比期无数据 / 指标不可比 → 全 null + na。 */
  function makeCompare(key, currentValue, baseValue, baseHasData, ptMode) {
    if (!baseHasData || currentValue === null || baseValue === null ||
        !isFinite(currentValue) || !isFinite(baseValue)) {
      return { value: null, delta: null, pct: null, direction: 'na', tone: 'na' };
    }
    var raw = currentValue - baseValue;
    var delta = ptMode ? raw * 100 : raw;
    var pct = baseValue !== 0 ? (raw / Math.abs(baseValue)) * 100 : null;
    var direction = raw > 0 ? 'up' : (raw < 0 ? 'down' : 'flat');
    return { value: baseValue, delta: delta, pct: pct, direction: direction, tone: toneFor(key, delta) };
  }

  /** 是否有任何事件落在期间内（用于"对比期无数据"判定）。 */
  function seriesHasData(series, period) {
    return (Array.isArray(series) ? series : []).some(function (e) {
      return !!e && inPeriod(e.date, period);
    });
  }

  /**
   * 同比 / 环比（三项指标）。
   * Compare 的 delta：完成率单位为百分点(pt)，计数类为个数；pct 为相对变化率(%)。
   */
  function yoyMoM(series, period) {
    var cur = aggregateInRange(series, period);
    var yoyP = shiftPeriod(period, { years: -1, periods: 0 });
    var momP = shiftPeriod(period, { years: 0, periods: -1 });
    var yoyAgg = aggregateInRange(series, yoyP);
    var momAgg = aggregateInRange(series, momP);
    var yoyHas = seriesHasData(series, yoyP);
    var momHas = seriesHasData(series, momP);

    function set(key, ptMode) {
      return {
        current: cur[key],
        yoy: makeCompare(key, cur[key], yoyAgg[key], yoyHas, ptMode),
        mom: makeCompare(key, cur[key], momAgg[key], momHas, ptMode)
      };
    }
    return {
      period: period,
      completionRate: set('completionRate', true),
      serviceCount: set('serviceCount', false),
      riskCount: set('riskCount', false)
    };
  }

  /* ─────────── 报告与导出 ─────────── */

  /**
   * 报告三态归一：单对象 / 数组 / {reports:[]}；兼容 JSON 字符串。
   * 顶层 type 必须是 month|quarter|year（F3/Q9）；传入 type 时按 type 再筛选。
   */
  function normalizeReports(raw, type) {
    var src = raw;
    if (typeof src === 'string') {
      try { src = JSON.parse(src); } catch (e) { return []; }
    }
    var list = [];
    if (Array.isArray(src)) list = src;
    else if (src && Array.isArray(src.reports)) list = src.reports;
    else if (src && typeof src === 'object') list = [src];
    else return [];

    var want = type === 'month' || type === 'quarter' || type === 'year' ? type : null;
    var out = [];
    list.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var t = str(r.type).toLowerCase();
      if (t !== 'month' && t !== 'quarter' && t !== 'year') return;
      if (want && t !== want) return;
      out.push({
        type: t,
        year: str(r.year),
        month: str(r.month),
        quarter: str(r.quarter),
        cust: str(r.cust),
        company: str(r.company),
        mPco: str(r.mPco),
        mCust: str(r.mCust),
        mPlan: str(r.mPlan),
        at: str(r.at),
        raw: r
      });
    });
    return out;
  }

  /** 风险分级计数：兼容 records[].grade / level 与顶层 grade 字段。 */
  function gradeCounts(risk) {
    var counts = { key: 0, normal: 0, other: 0 };
    var records = (risk && Array.isArray(risk.records)) ? risk.records : [];
    records.forEach(function (rec) {
      var g = str((rec && (rec.grade || rec.level || rec.riskLevel)) || (risk && risk.grade)).trim();
      if (!g) { counts.other++; return; }
      if (/关键|重大|严重|key|critical|high/i.test(g)) counts.key++;
      else if (/一般|普通|normal|medium|low/i.test(g)) counts.normal++;
      else counts.other++;
    });
    return counts;
  }

  /** 是否双签：与 worktop-account.js:260 同口径。 */
  function isDoubleSigned(order) {
    if(order?.sharedConfirmed===true)return true;
    var s = order && order.sign;
    return !!(s && s.staff && s.staff.name && s.staff.data && s.client && s.client.name && s.client.data && (order.confirmedAt === undefined || order.confirmedAt));
  }

  /** 用报告自身的年/月/季拼出可比较日期；无则退回 at 的前 10 位。 */
  function reportDate(r) {
    var y = parseInt(r.year, 10);
    if (isFinite(y) && y > 1900) {
      if (r.type === 'month') {
        var m = parseInt(r.month, 10);
        if (isFinite(m) && m >= 1 && m <= 12) return localDate(y, m, 1);
      } else if (r.type === 'quarter') {
        var q = parseInt(r.quarter, 10);
        if (isFinite(q) && q >= 1 && q <= 4) return localDate(y, (q - 1) * 3 + 1, 1);
      } else {
        return localDate(y, 1, 1);
      }
    }
    return str(r.at).slice(0, 10).replace(/\//g, '-');
  }

  var KIND_LABEL = {
    plan: '服务计划', completed: '已完成工单', report: '服务报告',
    survey: '勘察报告', facility: '平面图'
  };

  /** 别名歧义 → 全页阻断的精确文案（PRD §4.4 定稿）。 */
  var AMBIGUOUS_MESSAGE = '账号绑定存在同名项目，无法安全隔离，请联系管理员改名或取消绑定';

  /** 产出阻断态视图：不携带任何业务数据，调用方据此只渲染阻断提示。 */
  function blockedVM(acc, ambiguous) {
    var names = ambiguous || [];
    return {
      blocked: true,
      blockReason: AMBIGUOUS_MESSAGE,
      scope: {
        type: acc && acc.scopeType ? acc.scopeType : 'account',
        accountId: str(acc && acc.id), phone: str(acc && acc.phone),
        label: str((acc && acc.label) || (acc && acc.note) || '客户看板')
      },
      projects: [], cards: [],
      detail: { plans: [], completedOrders: [], reports: [], risks: [], facilities: [] },
      compare: { period: null, byProject: {}, allProjects: null },
      warnings: names.map(function (n) { return AMBIGUOUS_MESSAGE + '（同名：' + n + '）'; }),
      _perProject: {}
    };
  }

  /**
   * 由云端快照 + 账号 projectIds 组装 BoardVM（内存视图，纯函数）。
   * 名称别名关联 + 同名熔断；workorders 单全局对象按 meta.cust 归属；
   * reports 三态；facilities 收集所有 ::pid 变体后按 payload.name 关联。
   */
  function buildVM(snapshot, account) {
    var raw = (snapshot && snapshot.raw) || {};
    var acc = account || {};
    var aliased = resolveAliases(raw.customers, acc.projectIds || []);
    var map = aliased.aliasMap;

    /* 硬规则：别名歧义 → 全页阻断，绝不继续 pickByAlias / 渲染 / 导出 */
    if (aliased.ambiguous.length) return blockedVM(acc, aliased.ambiguous);

    /* 设施图纸：客户档案 id 与图纸 ::pid 不是同一体系；按 payload.name 别名
       定位唯一 doc_key，多个 pid 命中同一别名同样视为歧义熔断。 */
    var facilityByName = {};
    (raw.facilities || []).forEach(function (f) {
      var n = normalizeName(f && f.payload && f.payload.name);
      if (!n) return;
      if (!facilityByName[n]) facilityByName[n] = [];
      facilityByName[n].push(f);
    });
    var facilityAmbiguous = aliased.aliases.filter(function (name) {
      return (facilityByName[name] || []).length > 1;
    });
    if (facilityAmbiguous.length) return blockedVM(acc, facilityAmbiguous);

    function projectName(id) {
      for (var i = 0; i < aliased.projects.length; i++) {
        if (aliased.projects[i].id === String(id)) return aliased.projects[i].name;
      }
      return String(id);
    }

    var plans = [], completedOrders = [], reports = [], risks = [], facilities = [];

    /* 工单计划：单全局对象，可能有多份云快照（按 updatedAt 取新）→ 逐份归属 */
    (raw.workorders || []).forEach(function (w) {
      var payload = w && w.payload ? w.payload : {};
      var cust = payload.meta && payload.meta.cust;
      var hit = pickByAlias([{ cust: cust }], function (x) { return x.cust; }, map)[0];
      if (!hit) return;
      var pid = hit.projectId;
      (Array.isArray(payload.wos) ? payload.wos : []).forEach(function (wo) {
        plans.push({
          projectId: pid, no: str(wo.no), date: str(wo.date),
          status: str(wo.status || ((payload.status || {})[wo.no]) || 'pending'),
          content: str(wo.content || wo.ym || ''), cust: str(cust)
        });
      });
    });

    /* 双签完工单 → 已完成清单 */
    (raw.services || []).forEach(function (doc) {
      var rows = Array.isArray(doc && doc.payload) ? doc.payload : [];
      pickByAlias(rows, function (x) { return x && x.meta && x.meta.cust; }, map).forEach(function (hit) {
        var o = hit.row || {};
        if (!isDoubleSigned(o)) return;
        var meta = o.meta || {};
        completedOrders.push({
          projectId: hit.projectId,
          orderNo: str(meta.orderNo), date: str(meta.date),
          cust: str(meta.cust), signed: true,
          workorderNo: str(meta.workorderNo), raw: o
        });
      });
    });

    /* 报告：三态归一，按 cust 归属 */
    (raw.reports || []).forEach(function (doc) {
      var rows = normalizeReports(doc && doc.payload);
      pickByAlias(rows, function (x) { return x && x.cust; }, map).forEach(function (hit) {
        var r = hit.row;
        reports.push({
          projectId: hit.projectId, type: r.type,
          year: r.year, month: r.month, quarter: r.quarter,
          cust: r.cust, at: r.at, raw: r.raw
        });
      });
    });

    /* 勘察风险 */
    (raw.risks || []).forEach(function (doc) {
      var rows = Array.isArray(doc && doc.payload) ? doc.payload : [];
      pickByAlias(rows, function (x) { return x && x.meta && x.meta.cust; }, map).forEach(function (hit) {
        var r = hit.row || {};
        var meta = r.meta || {};
        risks.push({
          projectId: hit.projectId, id: str(r.id), time: str(r.time),
          cust: str(meta.cust), gradeCounts: gradeCounts(r), raw: r
        });
      });
    });

    /* 设施图纸：只用别名定位到的唯一 doc_key（含具体 ::pid），不跨 pid 取用 */
    aliased.aliases.forEach(function (name) {
      var docs = facilityByName[name] || [];
      if (docs.length !== 1) return; /* 0 = 暂无数据，不拿别的 pid 填充 */
      var f = docs[0];
      var payload = f && f.payload ? f.payload : {};
      facilities.push({
        projectId: map[name], docKey: str(f.docKey), name: str(payload.name),
        date: str(payload.date), pointCount: (Array.isArray(payload.points) ? payload.points.length : 0),
        raw: payload
      });
    });

    var detail = { plans: plans, completedOrders: completedOrders, reports: reports, risks: risks, facilities: facilities };

    /* 指标卡（全量口径，不随选中期间变化） */
    var per = {};
    aliased.projects.forEach(function (p) {
      var s = buildEventSeries(detail, p.id);
      per[p.id] = {
        planned: s.reduce(function (a, e) { return a + num(e.planned, 0); }, 0),
        completed: s.reduce(function (a, e) { return a + num(e.completed, 0); }, 0),
        serviceCount: s.reduce(function (a, e) { return a + num(e.service, 0); }, 0),
        riskCount: s.reduce(function (a, e) { return a + num(e.risk, 0); }, 0)
      };
    });
    var cards = aliased.projects.map(function (p) {
      var m = per[p.id];
      return {
        projectId: p.id, projectName: p.name,
        planTotal: m.planned, planDone: m.completed,
        completionRate: m.planned > 0 ? m.completed / m.planned : null,
        reportCount: reports.filter(function (r) { return r.projectId === p.id; }).length,
        riskCount: m.riskCount,
        facilityCount: facilities.filter(function (f) { return f.projectId === p.id; }).length
      };
    });

    return {
      scope: {
        type: acc.scopeType || 'account',
        accountId: str(acc.id),
        phone: str(acc.phone),
        label: str(acc.label || acc.note || '客户看板')
      },
      projects: aliased.projects,
      cards: cards,
      detail: detail,
      compare: { period: null, byProject: {}, allProjects: null },
      warnings: [], /* 仅非阻断提示；同名歧义已在上方全页阻断 */
      _perProject: per
    };
  }

  /** 按选中期间计算同比环比（每项目 + 全部项目 Σ/重算）。 */
  function buildCompare(vm, period) {
    var detail = vm && vm.detail ? vm.detail : {};
    var byProject = {};
    (vm && vm.projects ? vm.projects : []).forEach(function (p) {
      byProject[p.id] = yoyMoM(buildEventSeries(detail, p.id), period);
    });
    return {
      period: period,
      byProject: byProject,
      allProjects: yoyMoM(buildEventSeries(detail, '*'), period)
    };
  }

  /**
   * 导出清单：仅绑定范围内；越界 projectId 进 skipped.outOfScope；
   * 无数据类别进 skipped.empty；集团按项目名建子目录。只读，不改 vm。
   */
  function buildExportManifest(vm, opts) {
    if (vm && vm.blocked) {
      return { items: [], skipped: [{ projectId: '*', kind: '*', reason: 'blocked' }] };
    }
    var o = opts || {};
    var allowed = {};
    (o.projectIds || []).forEach(function (id) { if (id) allowed[String(id)] = true; });
    var detail = (vm && vm.detail) || {};
    var period = o.period || null;
    var kinds = o.kinds && o.kinds.length ? o.kinds : ['plan', 'completed', 'report', 'survey', 'facility'];
    var grouped = (o.projectIds || []).length > 1;
    var items = [], skipped = [];

    function labelOf(kind) { return KIND_LABEL[kind] || str(kind); }

    function collect(kind, rows, dateOf, payloadOf, emptyMessage) {
      if (kinds.indexOf(kind) < 0) return;
      rows.forEach(function (r) {
        var pid = String(r && r.projectId ? r.projectId : '');
        if (!allowed[pid]) {
          skipped.push({ projectId: pid, kind: kind, reason: 'out_of_scope' });
          return;
        }
        if (period && !inPeriod(dateOf(r), period)) return;
        var pname = (o.projectNames && o.projectNames[pid]) || projectNameOf(vm, pid) || pid;
        var base = safeFileName(pname) + '_' + labelOf(kind) + '_' + (period ? period.key : '全部');
        var fileName = base + '.pdf';
        items.push({
          path: (grouped ? safeFileName(pname) + '/' : '') + fileName,
          fileName: fileName,
          projectId: pid,
          projectName: pname,
          kind: kind,
          period: period,
          payload: payloadOf(r)
        });
      });
      if (!items.some(function (it) { return it.kind === kind; })) {
        skipped.push({ projectId: '*', kind: kind, reason: 'empty', message: emptyMessage || '' });
      }
    }

    collect('plan', detail.plans || [], function (r) { return r.date; }, function (r) { return r; });
    collect('completed', detail.completedOrders || [], function (r) { return r.date; }, function (r) { return r; });
    collect('report', detail.reports || [], function (r) { return reportDate(r); }, function (r) { return r.raw || r; }, '暂无历史归档（报告模块当前仅有暂存记录）');
    collect('survey', detail.risks || [], function (r) { return r.time; }, function (r) { return r.raw || r; });
    collect('facility', detail.facilities || [], function (r) { return r.date; }, function (r) { return r.raw || r; });

    return { items: items, skipped: skipped };
  }

  function projectNameOf(vm, pid) {
    var list = (vm && vm.projects) || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].id) === String(pid)) return list[i].name;
    }
    return '';
  }

  return {
    normalizeName: normalizeName,
    normalizePhone: normalizePhone,
    uniquePhone: uniquePhone,
    deriveIsGroup: deriveIsGroup,
    customerIdsByName: customerIdsByName,
    idsOf: idsOf,
    resolveAliases: resolveAliases,
    pickByAlias: pickByAlias,
    periodRange: periodRange,
    shiftPeriod: shiftPeriod,
    inPeriod: inPeriod,
    buildEventSeries: buildEventSeries,
    aggregateInRange: aggregateInRange,
    yoyMoM: yoyMoM,
    toneFor: toneFor,
    aggregateProjects: aggregateProjects,
    normalizeReports: normalizeReports,
    gradeCounts: gradeCounts,
    isDoubleSigned: isDoubleSigned,
    safeFileName: safeFileName,
    AMBIGUOUS_MESSAGE: AMBIGUOUS_MESSAGE,
    buildVM: buildVM,
    buildCompare: buildCompare,
    buildExportManifest: buildExportManifest
  };
});
