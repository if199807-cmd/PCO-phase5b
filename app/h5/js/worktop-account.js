/* Simax1.0 工作台账号与审批面板
   - 未登录/待审批/被驳回 → 复用 SIMAX_AUTH.guardPage('home') 全屏拦截
   - 已登录 → 顶栏账号卡；管理员可见审批队列（通过/驳回/逐模块授权）
   - 九环与工具卡片按权限上锁
   - 智能决策（博弈引擎）：报价让步阶梯 / 双签激励 / 现金流催收 / 准入审批 */
(function () {
  function boot() {
    if (!window.SIMAX_AUTH) return;
    var A = window.SIMAX_AUTH;
    A.guardPage('home').then(function (user) { if(user)init(A); }).catch(function (error) {
      console.error('账号面板加载失败', error);
      var message = document.createElement('p');
      message.setAttribute('role', 'alert');
      message.textContent = '账号面板加载失败，请刷新后重试。';
      (document.querySelector('.wrap') || document.body).prepend(message);
    });
  }

  function init(A) {
    var u = A.current();
    if (!u || u.status !== 'approved') { A.guardPage('home'); return; }
    if(u.shared){
      var target=new URLSearchParams(location.search).get('returnTo');
      if(target&&Object.hasOwn(window.SimaxModules.pages,target.split('?')[0])){
        var destination=new URL(target,location.origin);
        if(destination.origin===location.origin){location.replace(destination.href);return;}
      }
      var status=document.getElementById('s5ServiceStatus');
      if(status)status.textContent='共享服务已连接';
    }
    var approvals = document.getElementById('approval-content');
    if (approvals) {
      if (A.isAdmin(u)) approvals.textContent = '请返回工作台打开员工权限管理。';
      else approvals.textContent = '审批通知仅向管理员开放。';
      return;
    }
    renderAccountBar(A, u);
    if(A.isAdmin(u)&&u.sharedTenant==='default'){
      for(const id of ['s5BackupManage','s5RestoreManage']){
        const link=document.getElementById(id);
        if(link)link.hidden=false;
      }
    }
    lockCards(A, u);
    renderGamePanel(A, u);
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function cssText(t) { var st = document.createElement('style'); st.textContent = t; document.head.appendChild(st); }

  /* ── 账号卡 ── */
  function renderAccountBar(A, u) {
    cssText('.sxacc{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:#fff;border:1px solid #e2e8f0;'
      + 'border-radius:12px;padding:11px 15px;margin-bottom:16px;font-size:13px}'
      + '.sxacc .who{font-weight:700}'
      + '.sxacc .rl{font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:20px;background:#ccfbf1;color:#0f766e}'
      + '.sxacc .rl.adm{background:#fef3c7;color:#b45309}'
      + '.sxacc .co{color:#64748b}'
      + '.sxacc .sp{flex:1}'
      + '.sxacc button{padding:6px 13px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;color:#334155;'
      + 'font:600 12.5px/1 inherit;cursor:pointer}'
      + '.sxacc button:hover{border-color:#0f766e;color:#0f766e}');
    var bar = document.createElement('div');
    bar.className = 'sxacc';
    bar.innerHTML = '<span>👤</span><span class="who">' + esc(u.name) + '</span>'
      + '<span class="rl' + (A.isAdmin(u) ? ' adm' : '') + '">' + (A.isAdmin(u) ? '管理员' : '已授权') + '</span>'
      + '<span class="co">' + esc(u.company || '') + (u.company ? ' · ' : '') + esc(u.phone) + '</span>'
      + '<span class="co">已授权 ' + ((u.perms || []).filter(function (k) { return k !== 'admin'; }).length) + ' 个模块</span>'
      + '<span class="sp"></span>'
      + (A.isAdmin(u) ? '<a id="staffApprovalLink" class="web-button-link" href="审批通知.html">员工与权限管理</a>' : '')
      + '<button id="sxaPerms">我的权限</button>'
      + '<button id="sxaChangePassword" type="button">修改密码</button>'
      + '<button id="sxaOut">退出登录</button>';
    var wrap = document.querySelector('.wrap') || document.body;
    wrap.insertBefore(bar, wrap.firstChild);
    bar.querySelector('#sxaOut').onclick = async function () { await A.logout(); location.reload(); };
    bar.querySelector('#sxaChangePassword').onclick = A.changePassword;
    const approval=bar.querySelector('#staffApprovalLink');
    if(approval){
      const update=()=>window.SimaxShared.request('employee-applications/summary').then(data=>{
        approval.textContent='员工与权限管理'+(data.pending?' · '+data.pending+' 个待审批':'');
        approval.classList.toggle('staff-approval-pending',data.pending>0);
      }).catch(()=>{});
      cssText('.staff-approval-pending{background:#fff0bc!important;color:#6c3c00!important;font-weight:700}');
      update();window.addEventListener('focus',update);
    }
    bar.querySelector('#sxaPerms').onclick = function () { showPerms(A, u); };
  }

  function showPerms(A, u) {
    var rows = A.MODULES.map(function (m) {
      var ok = A.can(u, m.k);
      return '<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px dashed #f1f5f9;font-size:13px">'
        + '<span>' + esc(m.nm) + '</span><span style="' + (ok ? 'color:#15803d;font-weight:700' : 'color:#cbd5e1') + '">'
        + (ok ? '✓ 已授权' : '未授权') + '</span></div>';
    }).join('');
    mask('我的模块权限', '<div style="padding:14px 18px">' + rows
      + '<div style="font-size:11.5px;color:#94a3b8;margin-top:12px;line-height:1.7">权限由管理员在工作台「账号审批」中分配；如需开通新模块请联系管理员。</div></div>');
  }

  function mask(title, html) {
    var old = document.getElementById('sxwMask'); if (old) old.remove();
    var m = document.createElement('div');
    m.id = 'sxwMask';
    m.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9998;display:flex;align-items:center;justify-content:center;padding:18px';
    m.innerHTML = '<div style="background:#fff;border-radius:14px;max-width:520px;width:100%;max-height:86vh;overflow:auto;'
      + 'box-shadow:0 24px 60px rgba(15,23,42,.35);font:14px/1.65 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#1e293b">'
      + '<div style="padding:16px 18px 12px;border-bottom:1px solid #eef2f6;display:flex;align-items:center;gap:8px">'
      + '<b style="font-size:15px">' + esc(title) + '</b>'
      + '<span style="margin-left:auto;cursor:pointer;color:#94a3b8;font-size:20px;line-height:1" id="sxwX">×</span></div>'
      + html + '</div>';
    document.body.appendChild(m);
    m.querySelector('#sxwX').onclick = function () { m.remove(); };
    m.onclick = function (e) { if (e.target === m) m.remove(); };
  }

  /* ── 卡片权限锁 ── */
  function lockCards(A, u) {
    var map = {};
    A.MODULES.forEach(function (m) { map[m.file] = m; });
    var all = document.querySelectorAll('#chain .step, #tools .step');
    all.forEach(function (card) {
      var a = card.querySelector('a.go');
      if (!a) return;
      var file = decodeURIComponent((a.getAttribute('href') || '').split('/').pop());
      var m = map[file];
      if (!m) return;
      if (A.can(u, m.k)) return;
      card.style.opacity = '.55';
      a.textContent = '🔒 未授权';
      a.style.color = '#cbd5e1';
      a.addEventListener('click', function (e) {
        e.preventDefault();
        mask('模块未授权', '<div style="padding:16px 18px;font-size:13.5px">「' + esc(m.nm) + '」模块尚未对账号 <b>' + esc(u.name) + '</b> 授权。'
          + '<div style="font-size:12.5px;color:#64748b;margin-top:8px;line-height:1.7">请联系管理员在工作台「账号审批与授权」中开通该模块。</div></div>');
      });
    });
  }

  /* ── 智能决策（博弈引擎）────────────────────────────────
     把链路看作三组博弈：
     ① 定价博弈（服务方 vs 客户）：锚定标准价、让步阶梯、底价红线
     ② 努力博弈（服务方 vs 客户，双边道德风险）：双签即服务价值凭证
     ③ 结算博弈（服务方 vs 现金流）：开票节奏与账龄催收
     加上 ④ 准入机制（管理员 vs 使用者）：审批与授权 */
  function renderGamePanel(A, u) {
    var panel = document.getElementById('decision-panel');
    if (!panel) return;
    panel.innerHTML = '<div class="sxgm"></div>';
    var grid = panel.querySelector('.sxgm');

    /* 复用工作台的取数工具（页面脚本的全局函数） */
    var R = window.R || function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
    var num = window.num || function (v) { var n = parseFloat(v); return isFinite(n) ? n : 0; };
    var money = window.money || function (v) { return '¥' + Math.round(num(v)).toLocaleString('zh-CN'); };
    var arr = window.arr || function (v) { return Array.isArray(v) ? v : (v && typeof v === 'object' ? [v] : []); };

    var G = [];
    /* ① 定价博弈 */
    var qs = arr(R('pco_quote_v3', []));
    var q = qs.slice(-1)[0];
    if (q && num(q.finalP) && num(q.cost)) {
      var fp = num(q.finalP), cost = num(q.cost), dead = num(q.dead), fair = num(q.fair), best = num(q.best);
      var margin = (fp - cost) / fp;
      if (dead && fp < dead) {
        G.push(['bad', '① 定价博弈', '已跌破底价红线', '终价 <b>' + money(fp) + '</b> 低于底价 <b>' + money(dead) + '</b>，这一单做一单亏。'
          + '要么提价至底价之上，要么削减服务频次/设备密度重算成本——不要用毛利率换签约。', 'PCO现场报价器.html']);
      } else {
        var room = dead && fair ? Math.max(0, (fair - fp) / fair) : 0;
        G.push([margin < 0.12 ? 'hot' : '', '① 定价博弈', '让步阶梯监控',
          '终价 ' + money(fp) + '，毛利率 <b>' + (margin * 100).toFixed(1) + '%</b>'
          + (dead ? '，距底价红线还有 <b>' + money(fp - dead) + '</b> 让步空间' : '')
          + '。<b>策略</b>：首轮锚定标准价，单轮让步 ≤5%，让步要换条件（付款周期 / 面积复核 / 频次微调），不单方面降价。', 'PCO现场报价器.html']);
      }
    } else {
      G.push(['', '① 定价博弈', '先完成报价', '尚无有效报价记录。先在勘察之后完成成本核算与三线定价，博弈引擎才能监控让步空间。', 'PCO现场报价器.html']);
    }

    /* ② 努力博弈（双边道德风险） */
    var svc = arr(R('pco_service_order_v1', []));
    var signedN = svc.filter(function (s) { var g = s && s.sign; return !!(g && g.staff && g.staff.name && g.staff.data && g.client && g.client.name && g.client.data); }).length;
    var unsigned = svc.length - signedN;
    if (unsigned > 0) {
      G.push(['hot', '② 努力博弈', unsigned + ' 份施工单未双签', '客户签字是服务「已按约履行」的凭证：未双签 = 双方都可以否认服务质量，'
        + '报告与开票都站不住。<b>策略</b>：完工当场请客户签字，拒签的当场记录原因并拍照留证。', 'PCO现场施工服务工作单.html']);
    } else if (svc.length) {
      G.push(['', '② 努力博弈', '双签闭环良好', svc.length + ' 份施工单全部双签，服务履行证据链完整，月度报告与开票都有据可依。', 'PCO现场施工服务工作单.html']);
    }

    /* ③ 结算博弈 */
    var wo = R('pco_workorders_v1', null);
    var wos = arr(wo && wo.wos);
    var inv = arr(R('pco_invoice_v1', []));
    var rec = arr(R('pco_invoice_v1_rec', []));
    var invAmt = inv.reduce(function (a, i) { return a + num(i.amt || i.amount || i.total); }, 0);
    var recAmt = rec.reduce(function (a, r) { return a + num(r.amt || r.amount); }, 0);
    var doneWos = wos.filter(function (w) { return w.status === 'done' || ((wo && wo.status) || {})[w.no] === 'done'; });
    var invoicedWo = {};
    inv.forEach(function (i) { (i.woNos || []).forEach(function (n) { invoicedWo[n] = 1; }); });
    var pendInv = doneWos.filter(function (w) { return !invoicedWo[w.no]; }).reduce(function (a, w) { return a + num(w.amt || w.amount); }, 0);
    if (pendInv > 0) {
      G.push(['hot', '③ 结算博弈', '待开票 ' + money(pendInv), '已完成工单未开票 = 把谈判主动权留给时间。'
        + '<b>策略</b>：完成即开票，账期写在合同里并按逾期 Ladd 收紧（提醒 → 停止新增服务 → 合同救济）。', 'PCO开票与应收.html']);
    }
    if (recAmt > 0 && invAmt > 0 && recAmt < invAmt) {
      var rate = recAmt / invAmt;
      G.push([rate < 0.6 ? 'hot' : '', '③ 结算博弈', '回款率 ' + (rate * 100).toFixed(0) + '%',
        '已开 ' + money(invAmt) + ' / 已回 ' + money(recAmt) + '。'
        + '<b>策略</b>：按账龄分层催收——7 天内提醒、30 天内升级、60 天以上暂停服务待客户新增工单。', 'PCO开票与应收.html']);
    }

    /* ④ 准入机制 */
    if (A.isAdmin(u)) {
      var pend = (A.users().users || []).filter(function (x) { return x.status === 'pending'; }).length;
      G.push([pend ? 'hot' : '', '④ 准入机制', pend ? pend + ' 个账号待审批' : '账号准入闭环',
        pend ? '新账号在等待审批。审批 = 决定谁能进入博弈、能做什么（模块授权）；闲置申请会让新同事停在门外。'
          : '所有账号均已处理。审批 + 模块授权让「谁能做什么」有据可查，责任边界清晰。', '']);
    }

    panel.hidden = !G.length;
    panel.parentElement.hidden = panel.hidden;
    grid.innerHTML = G.map(function (g) {
      return '<div class="g ' + g[0] + '"><div class="gt">' + g[1] + '</div><h3 class="gn">' + g[2] + '</h3>'
        + '<div class="gd">' + g[3] + '</div>'
        + (g[4] ? '<div class="ga"><a href="' + encodeURI(g[4]) + '" target="_blank">去处理</a></div>' : '')
        + '</div>';
    }).join('');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
