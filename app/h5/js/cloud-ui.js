/* 云同步面板（H5）
   右下角悬浮按钮 → 手机验证码登录 → 双向同步。
   与左下角的全链路导航（#sxdk）分处两侧，互不遮挡；
   若页面有底部固定栏（.footbar），按钮自动上抬避让。 */
(function () {
  if (window.__SIMAX_CLOUD_UI || !window.SIMAX_CLOUD) return;
  window.__SIMAX_CLOUD_UI = 1;

  var C = window.SIMAX_CLOUD;

  var css = ''
    + '#smxc{position:fixed;right:14px;bottom:14px;z-index:9990;display:flex;align-items:center;gap:6px;'
    + 'padding:7px 13px;border-radius:26px;background:rgba(15,23,42,.9);color:#fff;cursor:pointer;'
    + 'font:600 12px/1 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;'
    + 'box-shadow:0 4px 16px rgba(15,23,42,.3);user-select:none;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}'
    + '#smxc:hover{background:rgba(15,23,42,1)}'
    + '#smxc .ic{font-size:14px;line-height:1}'
    + '#smxc .st{color:#94a3b8;font-weight:500}'
    + '#smxc.on .st{color:#5eead4}'
    + '#smxm{position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9998;display:none;align-items:center;justify-content:center;padding:18px}'
    + '#smxm.on{display:flex}'
    + '#smxk{background:#fff;border-radius:14px;width:100%;max-width:400px;overflow:hidden;'
    + 'box-shadow:0 24px 60px rgba(15,23,42,.35);font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#1e293b}'
    + '#smxk .h{padding:16px 18px 12px;border-bottom:1px solid #eef2f6;display:flex;align-items:center;gap:8px}'
    + '#smxk .h b{font-size:15px}'
    + '#smxk .h i{font-style:normal;font-size:10px;font-weight:700;color:#0f766e;background:#ccfbf1;padding:2px 7px;border-radius:20px}'
    + '#smxk .h .x{margin-left:auto;cursor:pointer;color:#94a3b8;font-size:20px;line-height:1;padding:0 4px}'
    + '#smxk .h .x:hover{color:#0f172a}'
    + '#smxk .b{padding:14px 18px}'
    + '#smxk label{display:block;font-size:11px;color:#94a3b8;margin:10px 0 4px;font-weight:700;letter-spacing:.3px}'
    + '#smxk input{width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #d8dee7;border-radius:8px;'
    + 'font:14px/1.4 inherit;color:#1e293b;background:#fbfcfd;outline:none}'
    + '#smxk input:focus{border-color:#1f3b63;background:#fff}'
    + '#smxk .btns{display:flex;gap:8px;margin-top:14px}'
    + '#smxk button{flex:1;padding:10px;border-radius:8px;font:600 13px/1 inherit;cursor:pointer;'
    + 'border:1px solid #d8dee7;background:#fff;color:#475569}'
    + '#smxk button.p{background:#1f3b63;border-color:#1f3b63;color:#fff}'
    + '#smxk button:disabled{opacity:.5;cursor:not-allowed}'
    + '#smxk .msg{margin-top:10px;font-size:12px;color:#b45309;min-height:17px}'
    + '#smxk .msg.ok{color:#1c7a45}'
    + '#smxk .kv{display:flex;justify-content:space-between;font-size:12.5px;padding:5px 0;border-bottom:1px dashed #eef2f6}'
    + '#smxk .kv span:first-child{color:#94a3b8}'
    + '#smxk .tip{font-size:11px;color:#94a3b8;line-height:1.6;margin-top:12px}'
    + '@media(max-width:560px){#smxc{right:8px;bottom:8px;padding:6px 10px;font-size:11px}}';

  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  var btn = document.createElement('div');
  btn.id = 'smxc';
  btn.innerHTML = '<span class="ic">☁</span><span class="st">云同步</span>';
  document.body.appendChild(btn);

  var mask = document.createElement('div');
  mask.id = 'smxm';
  mask.innerHTML = '<div id="smxk"><div class="h"><b>云同步</b><i>Simax1.0</i><span class="x">×</span></div><div class="b" id="smxb"></div></div>';
  document.body.appendChild(mask);

  var body = mask.querySelector('#smxb');
  var state = { phone: '', challenge: null, busy: false, user: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function paintBadge(user) {
    var st = btn.querySelector('.st');
    if (!C.available()) { st.textContent = '云未接入'; return; }
    if (user) {
      btn.classList.add('on');
      st.textContent = '已同步';
      btn.title = '已登录：' + (user.name || '') + (C.lastSync() ? ' · ' + C.lastSync() : '');
    } else {
      btn.classList.remove('on');
      st.textContent = '云同步';
      btn.title = '登录后可跨设备同步';
    }
  }

  function renderLogin() {
    body.innerHTML = ''
      + '<label>手机号</label>'
      + '<input id="smxPhone" type="tel" inputmode="numeric" placeholder="用于接收验证码" value="' + esc(state.phone) + '">'
      + '<div class="btns"><button class="p" id="smxSend">发送验证码</button></div>'
      + '<div id="smxStep2" style="display:none">'
      + '  <label>验证码</label>'
      + '  <input id="smxCode" type="tel" inputmode="numeric" placeholder="6 位验证码">'
      + '  <div class="btns"><button class="p" id="smxVerify">登录并同步</button></div>'
      + '</div>'
      + '<div class="msg" id="smxMsg"></div>'
      + '<div class="tip">登录后，本机数据与小程序、其他设备互通。首次登录会把本机数据并入云端，不会覆盖已有记录。'
      + '<br>数据按手机号账号隔离，同一账号在任何一端都能看到同一份。</div>';

    body.querySelector('#smxSend').onclick = doSend;
    body.querySelector('#smxVerify').onclick = doVerify;
    body.querySelector('#smxPhone').oninput = function (e) { state.phone = e.target.value.trim(); };
  }

  function msg(t, ok) {
    var m = body.querySelector('#smxMsg');
    if (!m) return;
    m.textContent = t || '';
    m.className = 'msg' + (ok ? ' ok' : '');
  }

  function busy(on) {
    state.busy = on;
    var b = body.querySelectorAll('button');
    for (var i = 0; i < b.length; i++) b[i].disabled = on;
  }

  async function doSend() {
    if (state.busy) return;
    var phone = state.phone || (body.querySelector('#smxPhone') || {}).value || '';
    phone = String(phone).trim();
    if (!/^1\d{10}$/.test(phone)) { msg('请填写 11 位手机号'); return; }
    busy(true); msg('正在发送…');
    var r = await C.sendOtp(phone);
    busy(false);
    if (r && r.error) { msg((r.error && r.error.message) || '发送失败'); return; }
    state.challenge = (r && r.data) || r || {};
    body.querySelector('#smxStep2').style.display = 'block';
    msg('验证码已发送，请查看短信', true);
    var c = body.querySelector('#smxCode');
    if (c) c.focus();
  }

  async function doVerify() {
    if (state.busy) return;
    var code = String((body.querySelector('#smxCode') || {}).value || '').trim();
    if (!/^\d{4,8}$/.test(code)) { msg('请填写收到的验证码'); return; }
    busy(true); msg('正在登录…');
    var r = await C.verifyOtp(state.phone, state.challenge, code);
    if (r && r.error) { busy(false); msg((r.error && r.error.message) || '登录失败'); return; }
    C.setOn(true);
    msg('登录成功，正在合并数据…', true);
    var s = await C.syncNow({});
    busy(false);
    if (s && s.error) { msg('登录成功，但同步失败：' + ((s.error && s.error.message) || '')); }
    else {
      var u = await C.session();
      state.user = u;
      paintBadge(u);
      close();
      if (s && (s.pulled || s.pushed)) {
        setTimeout(function () { location.reload(); }, 500);
      } else {
        alert('已登录。本机数据已是云端最新，无需合并。');
      }
    }
  }

  function renderUser(user) {
    body.innerHTML = ''
      + '<div class="kv"><span>当前账号</span><span>' + esc(user.name || '已登录') + '</span></div>'
      + '<div class="kv"><span>上次同步</span><span>' + esc(C.lastSync() || '尚未同步') + '</span></div>'
      + '<div class="kv"><span>同步范围</span><span>' + C.KEYS.length + ' 个业务键</span></div>'
      + '<div class="btns"><button class="p" id="smxSync">立即双向同步</button></div>'
      + '<div class="btns"><button id="smxOut">退出登录</button></div>'
      + '<div class="msg" id="smxMsg"></div>'
      + '<div class="tip">双向同步：内容相同的键跳过；不同的按修改时间新旧决定保留哪份，不会无提示地丢掉较新的数据。'
      + '<br>同步后页面会自动刷新以加载最新数据。</div>';

    body.querySelector('#smxSync').onclick = async function () {
      if (state.busy) return;
      busy(true); msg('正在同步…');
      var r = await C.syncNow({});
      busy(false);
      if (!r || r.error) { msg('同步失败：' + ((r && r.error && r.error.message) || '未知错误')); return; }
      msg('拉取 ' + r.pulled + ' 项 · 推送 ' + r.pushed + ' 项 · 跳过 ' + r.skipped + ' 项', true);
      if (r.pulled) setTimeout(function () { location.reload(); }, 700);
    };
    body.querySelector('#smxOut').onclick = async function () {
      await C.signOut();
      state.user = null;
      paintBadge(null);
      close();
    };
  }

  function open() {
    mask.classList.add('on');
    if (!C.available()) {
      body.innerHTML = '<div class="msg">云服务未接入</div><div class="tip">' + esc(String(C.initError && C.initError.message || 'SDK 加载失败，可能是网络问题')) + '</div>';
      return;
    }
    C.session().then(function (u) {
      state.user = u;
      if (u) renderUser(u); else renderLogin();
    });
  }
  function close() { mask.classList.remove('on'); }

  btn.onclick = open;
  mask.onclick = function (e) { if (e.target === mask) close(); };
  mask.querySelector('.x').onclick = close;

  /* 底部固定栏避让（与全链路导航同一套策略） */
  function avoidFootbar() {
    var bar = document.querySelector('.footbar');
    if (!bar) return;
    var r = bar.getBoundingClientRect();
    var up = Math.max(0, window.innerHeight - r.top) + 8;
    if (up > 20) btn.style.bottom = up + 'px';
  }

  C.session().then(function (u) {
    paintBadge(u);
    if (u && C.isOn()) {
      C.syncNow({}).then(function (r) {
        if (r && r.ok && r.pulled) location.reload();
      });
    }
  });

  window.addEventListener('load', avoidFootbar);
  window.addEventListener('resize', avoidFootbar);
  setTimeout(avoidFootbar, 600);
})();
