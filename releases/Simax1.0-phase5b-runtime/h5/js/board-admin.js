/* 客户看板 · 管理员账号管理（board-admin.js）
   ────────────────────────────────────────────────────────────
   自挂载到工作台 .wrap（或 #boardAdmin 挂载点）。仅 isAdmin() 可见可操作；
   普通员工/客户无入口，直接调 API 也被二次校验拒绝。账号写独立表
   pco_board_accounts_v1，跨员工表手机号唯一；每次变更写审计（失败静默）。 */
(function () {
  'use strict';
  if (window.SIMAX_BOARD_ADMIN) return;

  var AUTH = window.SIMAX_AUTH;
  var CLOUD = window.SIMAX_BOARD_CLOUD;
  var DATA = window.SIMAX_BOARD_DATA;
  var CUSTSRC = window.CustomerSource;

  var editId = null;
  var formOpen = false;   /* 表单是否展开：新增/editId 为空时也要能打开，故与 editId 分离 */

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
  }
  function phoneOf(s) {
    return DATA && DATA.normalizePhone ? DATA.normalizePhone(s) : String(s || '').replace(/\D+/g, '');
  }
  function adminName() {
    try {
      var u = AUTH && AUTH.current ? AUTH.current() : null;
      return (u && (u.name || u.phone)) || '管理员';
    } catch (e) { return '管理员'; }
  }
  function isAdmin() {
    try {
      if (!AUTH || !AUTH.current || !AUTH.isAdmin) return false;
      var u = AUTH.current();
      return !!u && !!AUTH.isAdmin(u);
    } catch (e) { return false; }
  }
  function deny() { window.alert('无权查看该数据'); }

  /** 管理员面板容器：工作台 .wrap；看板页没有 .wrap 则完全不挂载。 */
  function host() {
    return $('boardAdmin');
  }

  async function accounts() {
    var r = await CLOUD.listAccounts();
    return Array.isArray(r) ? r : [];
  }
  /**
   * 绑定项目数据源：本机优先、云端兜底。
   * 本机读取统一走 customer-source.js 只读适配器（与 PCO客户信息.html 的 R(KEY)
   * 同一条裸键 localStorage 路径；tenant-scope.wrapStorage 后天然随租户分键）。
   * 看板业务取数仍全部走云端，本函数只提供「绑定候选」列表，不写任何业务键。
   * 适配器未加载时安全降级为云端兜底，保持既有页面行为。
   */
  function localCustomers() {
    try {
      return CUSTSRC && CUSTSRC.readCustomers ? CUSTSRC.readCustomers() : [];
    } catch (e) { return []; }
  }
  async function customers() {
    var local = localCustomers();
    if (local.length) return local;
    var s = await CLOUD.loadSnapshot();
    if (!s || !s.ok) return [];
    var remote = (s.snapshot && s.snapshot.raw && s.snapshot.raw.customers) || [];
    return Array.isArray(remote) ? remote : [];
  }

  /**
   * 输入客户名 → 勾选对应客户档案；无命中不清除已有勾选。
   * 纯匹配逻辑在 board-data.js（可 Node 单测），此处只做 DOM 勾选。
   */
  function linkByName(query, custs) {
    if (!DATA || !DATA.customerIdsByName) return { linked: [] };
    var ids = DATA.customerIdsByName(custs, query);
    if (!ids.length) return { linked: [] };
    Array.prototype.forEach.call(document.querySelectorAll('.bdAdProj'), function (el) {
      if (ids.indexOf(String(el.value)) >= 0) el.checked = true;
    });
    return { linked: ids };
  }

  function renderForm(list, custs) {
    var box = $('bdAdminForm');
    if (!box) return;
    var acc = editId ? list.filter(function (a) { return a.id === editId; })[0] : null;
    var selected = {};
    (acc && acc.projectIds ? acc.projectIds : []).forEach(function (id) { selected[String(id)] = true; });
    box.innerHTML = ''
      + '<h3>' + (acc ? '编辑客户看板账号' : '新增客户看板账号') + '</h3>'
      + '<div class="bd-fields"><label>手机号<input id="bdAdPhone" type="tel" maxlength="11" placeholder="11 位手机号" value="' + esc(acc ? acc.phone : '') + '"></label>'
      + '<label>备注<input id="bdAdNote" type="text" maxlength="60" placeholder="客户/集团说明" value="' + esc(acc ? acc.note : '') + '"></label>'
      + '<label class="bd-inline"><input id="bdAdEnabled" type="checkbox"' + (!acc || acc.enabled ? ' checked' : '') + '> 启用看板权限</label></div>'
      + '<fieldset class="bd-bind"><legend>绑定项目</legend>'
      + '<label>输入客户名称关联<input id="bdAdCustSearch" type="text" list="bdAdCustNames" autocomplete="off" placeholder="输入全称 / 简称自动勾选下方客户"></label>'
      + '<datalist id="bdAdCustNames">' + custs.map(function (c) {
        return '<option value="' + esc(c.name) + '" label="' + esc(c.short || '') + '"></option>';
      }).join('') + '</datalist>'
      + '<div class="bd-projects">' + (custs.length ? custs.map(function (c) {
        return '<label class="bd-kind"><input type="checkbox" class="bdAdProj" value="' + esc(c.id) + '"' +
          (selected[String(c.id)] ? ' checked' : '') + '>' + esc(c.name) + (c.short ? '（' + esc(c.short) + '）' : '') + '</label>';
      }).join('') : '<span class="bd-tip">暂无客户档案，请先在客户档案模块建档</span>') + '</div></fieldset>'
      + '<div class="bd-row"><button id="bdAdSave" class="bd-primary" type="button">保存账号</button>'
      + '<button id="bdAdCancel" class="bd-ghost" type="button">取消</button></div>'
      + '<div id="bdAdMsg" class="bd-msg"></div>';
    var search = $('bdAdCustSearch');
    if (search) {
      search.oninput = function () { linkByName(search.value, custs); };
      search.onchange = function () { linkByName(search.value, custs); };
    }
    $('bdAdSave').onclick = function () { saveAccount(acc); };
    $('bdAdCancel').onclick = function () {
      editId = null; formOpen = false;
      box.style.display = 'none';
    };
    box.style.display = '';
  }

  function renderList(list) {
    var box = $('bdAdminList');
    if (!box) return;
    box.innerHTML = list.length ? list.map(function (a) {
      var ids = (a.projectIds || []).length;
      return '<div class="bd-account">'
        + '<div class="bd-account-info"><div><b>' + esc(a.phone) + '</b> ' + esc(a.note || '') + '</div>'
        + '<div class="bd-tip">绑定 ' + ids + ' 个项目 · ' + (a.isGroup ? '集团账号' : '单项目账号') +
        ' · <span class="bd-state' + (a.enabled ? ' on' : '') + '">' + (a.enabled ? '已启用' : '已停用') + '</span></div></div>'
        + '<div class="bd-row">'
        + (a.enabled ? '<button class="bd-primary" data-act="preview" data-id="' + esc(a.id) + '">代看</button>' : '')
        + '<button data-act="edit" data-id="' + esc(a.id) + '">编辑</button>'
        + '<button data-act="phone" data-id="' + esc(a.id) + '">改手机号</button>'
        + '<button data-act="toggle" data-id="' + esc(a.id) + '">' + (a.enabled ? '停用' : '启用') + '</button>'
        + '</div></div>';
    }).join('') : '<div class="bd-tip">暂无客户看板账号，点「+ 新增」创建</div>';

    Array.prototype.forEach.call(box.querySelectorAll('button[data-act]'), function (btn) {
      btn.onclick = function () {
        var id = btn.getAttribute('data-id');
        var act = btn.getAttribute('data-act');
        if (act === 'preview') {
          var url = new URL('PCO客户看板.html', location.href);
          url.searchParams.set('preview', id);
          location.assign(url);
          return;
        }
        if (act === 'edit') { editId = id; formOpen = true; reload(); return; }
        if (act === 'phone') { changePhone(id); return; }
        if (act === 'toggle') { toggleEnabled(id); return; }
      };
    });
  }

  async function renderAudit() {
    var box = $('bdAdminAudit');
    if (!box) return;
    var entries = ((await CLOUD.readAudit()) || []).slice(-20).reverse();
    box.innerHTML = entries.length ? entries.map(function (e) {
      return '<div class="bd-tip">' + esc(e.at) + ' · ' + esc(e.phone || e.actorId || '') +
        ' · ' + esc(e.action) + ' · ' + esc(e.target || '') + '</div>';
    }).join('') : '<div class="bd-tip">暂无审计记录</div>';
  }

  async function reload() {
    if (!isAdmin()) return;
    /* 依赖缺失时给出可见提示，避免点击「新增」毫无反应（曾因工作台漏引 board-data/cloud 导致） */
    if (!CLOUD || !DATA) {
      var box = $('boardAdmin');
      if (box) box.innerHTML = '<div class="bd-msg show err">客户看板依赖未加载（board-data.js / board-cloud.js），请检查页面脚本引入。</div>';
      return;
    }
    var list = await accounts();
    var custs = await customers();
    renderList(list);
    await renderAudit();
    if (formOpen) renderForm(list, custs);
  }

  /** 新增 / 编辑账号：跨表唯一校验 + isGroup 派生 + 按 updatedAt 合并 + 审计。 */
  async function saveAccount(previous) {
    if (!isAdmin()) { deny(); return { error: '无权查看该数据' }; }
    var phone = phoneOf(($('bdAdPhone') || {}).value || '');
    if (!/^1\d{10}$/.test(phone)) { window.alert('请输入 11 位手机号'); return { error: '请输入 11 位手机号' }; }
    var note = ($('bdAdNote') || {}).value || '';
    var enabled = !!($('bdAdEnabled') && $('bdAdEnabled').checked);
    var projectIds = [];
    Array.prototype.forEach.call(document.querySelectorAll('.bdAdProj'), function (el) {
      if (el.checked) projectIds.push(el.value);
    });
    /* 空绑定账号客户登录后无任何数据，等同「无法启动账号」，必须在写库前拦下 */
    if (!projectIds.length) {
      var emptyMsg = '请至少绑定一个项目（勾选客户档案或输入客户名称）';
      var m0 = $('bdAdMsg');
      if (m0) { m0.textContent = emptyMsg; m0.className = 'bd-msg show err'; }
      window.alert(emptyMsg);
      return { error: emptyMsg };
    }
    var okPhone = await CLOUD.phoneAvailable(phone, previous && previous.id);
    if (!okPhone) {
      var msg = '该手机号已被员工表或客户看板账号占用，请联系管理员';
      var m = $('bdAdMsg');
      if (m) { m.textContent = msg; m.className = 'bd-msg show err'; }
      return { error: msg };
    }

    var now = new Date().toISOString();
    var who = adminName();
    var rec = {
      id: (previous && previous.id) || ('b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      phone: phone, projectIds: projectIds, isGroup: DATA.deriveIsGroup(projectIds), enabled: enabled,
      note: String(note).slice(0, 60),
      createdBy: (previous && previous.createdBy) || who, updatedBy: who,
      createdAt: (previous && previous.createdAt) || now, updatedAt: now
    };

    /* 保存前重新拉云端并按 updatedAt 合并，避免覆盖其他设备新变更 */
    var list = await accounts();
    var byId = {};
    list.forEach(function (a) { if (a && a.id) byId[a.id] = a; });
    byId[rec.id] = rec;
    var store = { v: 1, accounts: Object.keys(byId).map(function (k) { return byId[k]; }) };
    var r = await CLOUD.saveAccounts(store);
    if (r && r.error) {
      var m2 = $('bdAdMsg');
      if (m2) { m2.textContent = r.error; m2.className = 'bd-msg show err'; }
      return r;
    }

    var action = !previous ? 'account.create' :
      (phoneOf(previous.phone) !== phone ? 'account.phone' : 'account.projects');
    await CLOUD.writeAudit({
      actorType: 'staff', actorId: adminName(), phone: phone,
      action: action, target: rec.id, detail: projectIds.join(',')
    });
    editId = null; formOpen = false;
    var form = $('bdAdminForm');
    if (form) form.style.display = 'none';
    await reload();
    return { ok: true, account: rec };
  }

  /** 改手机号：立即生效（客户旧手机号下次 guard 即被拦），写审计。 */
  async function changePhone(id) {
    if (!isAdmin()) { deny(); return { error: '无权查看该数据' }; }
    var list = await accounts();
    var acc = list.filter(function (a) { return a.id === id; })[0];
    if (!acc) return { error: '无权查看该数据' };
    var input = window.prompt('输入新手机号（旧手机号将立即失效）', acc.phone);
    if (input === null) return { ok: false };
    var phone = phoneOf(input);
    if (!/^1\d{10}$/.test(phone)) { window.alert('请输入 11 位手机号'); return { error: '请输入 11 位手机号' }; }
    if (!(await CLOUD.phoneAvailable(phone, id))) {
      window.alert('该手机号已被员工表或客户看板账号占用，请联系管理员');
      return { error: '手机号占用' };
    }
    var now = new Date().toISOString();
    var updated = Object.assign({}, acc, { phone: phone, updatedAt: now, updatedBy: adminName() });
    var byId = {};
    list.forEach(function (a) { if (a && a.id) byId[a.id] = a; });
    byId[id] = updated;
    var r = await CLOUD.saveAccounts({ v: 1, accounts: Object.keys(byId).map(function (k) { return byId[k]; }) });
    if (r && r.error) { window.alert(r.error); return r; }
    await CLOUD.writeAudit({
      actorType: 'staff', actorId: adminName(), phone: phone,
      action: 'account.phone', target: id, detail: acc.phone + ' -> ' + phone
    });
    await reload();
    return { ok: true };
  }

  /** 启停权限：停用后客户下次请求即被 guard 拦下，写审计。 */
  async function toggleEnabled(id) {
    if (!isAdmin()) { deny(); return { error: '无权查看该数据' }; }
    var list = await accounts();
    var acc = list.filter(function (a) { return a.id === id; })[0];
    if (!acc) return { error: '无权查看该数据' };
    var now = new Date().toISOString();
    var updated = Object.assign({}, acc, { enabled: !acc.enabled, updatedAt: now, updatedBy: adminName() });
    var byId = {};
    list.forEach(function (a) { if (a && a.id) byId[a.id] = a; });
    byId[id] = updated;
    var r = await CLOUD.saveAccounts({ v: 1, accounts: Object.keys(byId).map(function (k) { return byId[k]; }) });
    if (r && r.error) { window.alert(r.error); return r; }
    await CLOUD.writeAudit({
      actorType: 'staff', actorId: adminName(), phone: updated.phone,
      action: 'account.toggle', target: id, detail: updated.enabled ? '启用' : '停用'
    });
    await reload();
    return { ok: true };
  }

  function mount() {
    var box = host();
    if (!box) return;
    box.hidden = !isAdmin();
    var disclosure = box.closest('[data-worktop-panel]');
    if (disclosure) disclosure.hidden = box.hidden;
    if (box.hidden) { box.replaceChildren(); return; }
    box.innerHTML = ''
      + (disclosure ? '' : '<div class="sec-h"><h2 id="bdAdminHeading">客户看板账号管理</h2><div class="line"></div></div>')
      + '<div class="bd-shell"><div class="bd-toolbar"><p class="bd-tip">为客户绑定可查看的项目。</p>'
      + '<div class="bd-row"><button id="bdAdminNew" class="bd-primary" type="button">新增账号</button>'
      + '<button id="bdAdminRefresh" class="bd-ghost" type="button">刷新</button></div></div>'
      + '<div id="bdAdminForm" style="display:none"></div>'
      + '<div id="bdAdminList" aria-live="polite"></div>'
      + '<details class="bd-audit"><summary>最近审计</summary><div id="bdAdminAudit"></div></details></div>';
    $('bdAdminNew').onclick = function () { editId = null; formOpen = true; reload(); };
    $('bdAdminRefresh').onclick = reload;
    reload();
  }

  function autoMount() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
    else setTimeout(mount, 0);
  }
  if (typeof document !== 'undefined') autoMount();

  window.SIMAX_BOARD_ADMIN = {
    mount: mount, reload: reload, upsertAccount: saveAccount,
    changePhone: changePhone, toggleEnabled: toggleEnabled,
    linkByName: linkByName, customers: customers,
    isAdmin: isAdmin
  };
})();
