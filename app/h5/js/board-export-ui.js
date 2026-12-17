/* 客户看板 · 导出区交互（board-export-ui.js）
   ────────────────────────────────────────────────────────────
   自挂载到 #boardExport：五类勾选 + 周期 + 逐份/ZIP；串接
   BOARD_DATA.buildExportManifest → BOARD_PDF → 下载。全程只读内存 VM，
   不写任何上游业务键。 */
(function () {
  'use strict';
  if (window.SIMAX_BOARD_EXPORT_UI) return;

  var DATA = window.SIMAX_BOARD_DATA;
  var PDF = window.SIMAX_BOARD_PDF;
  var CLOUD = window.SIMAX_BOARD_CLOUD;

  var KINDS = [
    { k: 'plan', nm: '服务计划' },
    { k: 'completed', nm: '已完成工单' },
    { k: 'report', nm: '服务报告' },
    { k: 'survey', nm: '勘察报告' },
    { k: 'facility', nm: '平面图' }
  ];

  var ctx = { vm: null, account: null, period: null };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
  }

  function allowedIds() {
    if (!ctx.vm) return [];
    return (ctx.vm.projects || []).map(function (p) { return p.id; });
  }

  function currentPeriod() {
    var t = ($('bdExpType') || {}).value || 'quarter';
    var y = ($('bdExpYear') || {}).value || String(new Date().getFullYear());
    var m = ($('bdExpMonth') || {}).value || '1';
    var q = ($('bdExpQuarter') || {}).value || '1';
    return DATA.periodRange(t, y, m, q);
  }

  function selectedKinds() {
    return KINDS.filter(function (item) {
      var el = $('bdKind_' + item.k);
      return !!(el && el.checked);
    }).map(function (item) { return item.k; });
  }

  function manifest() {
    if (!ctx.vm) return { items: [], skipped: [] };
    return DATA.buildExportManifest(ctx.vm, {
      projectIds: allowedIds(),
      period: currentPeriod(),
      kinds: selectedKinds()
    });
  }

  function say(text, isError) {
    var box = $('bdExpMsg');
    if (!box) return;
    box.textContent = text || '';
    box.className = 'bd-msg' + (text ? ' show' : '') + (isError ? ' err' : '');
  }

  function skippedText(skipped) {
    if (!skipped || !skipped.length) return '';
    return skipped.map(function (s) {
      if (s.reason === 'out_of_scope') return '越界项目已跳过：' + s.projectId;
      if (s.reason === 'blocked') return '账号绑定存在同名项目，导出已阻断';
      if (s.message) return '「' + ((KINDS.filter(function (k) { return k.k === s.kind; })[0] || {}).nm || s.kind) + '」' + s.message + '，已跳过';
      var nm = KINDS.filter(function (k) { return k.k === s.kind; })[0];
      return '「' + ((nm && nm.nm) || s.kind) + '」暂无数据，已跳过';
    }).join('；');
  }

  function refresh() {
    var m = manifest();
    var btns = ['bdExpEach', 'bdExpZip'];
    btns.forEach(function (id) { if ($(id)) $(id).disabled = m.items.length === 0; });
    var tip = m.items.length ? '可导出 ' + m.items.length + ' 份资料' : '所选范围暂无可导出内容';
    var skipped = skippedText(m.skipped);
    say(tip + (skipped ? '；' + skipped : ''));
  }

  function auditExport(mode, m) {
    if (!CLOUD || !CLOUD.writeAudit) return;
    CLOUD.writeAudit({
      actorType: ctx.account && ctx.vm && ctx.vm.scope && ctx.vm.scope.type === 'staff' ? 'staff' : 'customer',
      actorId: (ctx.account && ctx.account.id) || '',
      phone: (ctx.account && ctx.account.phone) || '',
      action: 'export', target: mode, detail: (m.items || []).length + ' 份'
    });
  }

  /** 逐份下载：每份独立触发浏览器下载。 */
  async function downloadEach() {
    var m = manifest();
    if (!m.items.length) { refresh(); return; }
    for (var i = 0; i < m.items.length; i++) {
      try { await PDF.downloadPdf(m.items[i]); }
      catch (e) { say(e && e.message ? e.message : '请使用浏览器打印另存为 PDF', true); return; }
    }
    auditExport('each', m);
    say('已生成 ' + m.items.length + ' 份 PDF' + (skippedText(m.skipped) ? '；' + skippedText(m.skipped) : ''));
  }

  /** ZIP 打包：先在内存渲染全部 PDF，再 store-only 打包；集团按项目子目录。 */
  async function downloadZip() {
    var m = manifest();
    if (!m.items.length) { refresh(); return; }
    var entries = [];
    for (var i = 0; i < m.items.length; i++) {
      try {
        var bytes = await PDF.renderDocToPdfBytes(m.items[i]);
        entries.push({ path: m.items[i].path, bytes: bytes });
      } catch (e) {
        say(e && e.message ? e.message : '请使用浏览器打印另存为 PDF', true);
        return;
      }
    }
    var p = currentPeriod();
    var zipName = (m.items.length > 1 ? '客户看板_集团资料_' : '客户看板_资料_') + p.key + '.zip';
    await PDF.downloadZip(entries, zipName);
    auditExport('zip', m);
    say('已打包 ' + entries.length + ' 份 PDF' + (skippedText(m.skipped) ? '；' + skippedText(m.skipped) : ''));
  }

  /** 挂载：page 渲染完成后主动调用；也支持 DOMContentLoaded 时自挂载。 */
  function mount(vm, account) {
    var box = $('boardExport');
    if (!box) return;
    if (vm) ctx.vm = vm;
    if (account) ctx.account = account;
    var p = ctx.vm && ctx.vm.compare && ctx.vm.compare.period
      ? ctx.vm.compare.period : DATA.periodRange('quarter', new Date().getFullYear(), '1', '1');
    ctx.period = p;

    box.innerHTML = ''
      + '<div class="bd-card bd-export">'
      + '<h3>导出资料</h3>'
      + '<div class="bd-tip">五类资料均为只读快照，导出不修改上游数据</div>'
      + '<div class="bd-kinds">' + KINDS.map(function (k) {
        return '<label class="bd-kind"><input type="checkbox" id="bdKind_' + k.k + '" checked>' + esc(k.nm) + '</label>';
      }).join('') + '</div>'
      + '<div class="bd-row bd-period">'
      + '<select id="bdExpType"><option value="month">月报</option><option value="quarter" selected>季报</option><option value="year">年报</option></select>'
      + '<input id="bdExpYear" type="number" min="2000" max="2100" value="' + p.year + '" aria-label="年份">'
      + '<input id="bdExpMonth" type="number" min="1" max="12" value="' + (p.month || 1) + '" aria-label="月份">'
      + '<input id="bdExpQuarter" type="number" min="1" max="4" value="' + (p.quarter || 1) + '" aria-label="季度">'
      + '</div>'
      + '<div class="bd-row"><button id="bdExpEach" class="bd-primary" type="button">逐份下载 PDF</button>'
      + '<button id="bdExpZip" class="bd-ghost" type="button">打包 ZIP</button></div>'
      + '<div id="bdExpMsg" class="bd-msg"></div>'
      + '</div>';

    ['bdExpType', 'bdExpYear', 'bdExpMonth', 'bdExpQuarter'].forEach(function (id) {
      if ($(id)) $(id).onchange = refresh;
    });
    KINDS.forEach(function (k) {
      var el = $('bdKind_' + k.k);
      if (el) el.onchange = refresh;
    });
    if ($('bdExpEach')) $('bdExpEach').onclick = downloadEach;
    if ($('bdExpZip')) $('bdExpZip').onclick = downloadZip;
    refresh();
  }

  function autoMount() {
    var page = window.SIMAX_BOARD_PAGE;
    if (page && page.vm) mount(page.vm, page.account);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoMount);
    else setTimeout(autoMount, 0);
  }

  window.SIMAX_BOARD_EXPORT_UI = {
    mount: mount, refresh: refresh, manifest: manifest,
    KINDS: KINDS
  };
})();
