/* Authentication for the shared Simax service. Browser storage is used only for business drafts. */
(function(){
  'use strict';
  if(window.SIMAX_AUTH)return;
  const MODULES=window.SimaxModules.modules;
  const MODULE_MAP=Object.fromEntries(MODULES.map(module=>[module.k,module]));
  const unavailable='共享服务暂时不可用，请检查服务器连接后重试。';
  let sharedUser=null,staff=[],inflight=null,gateModule='home',timer;
  let activeGateState=null,activeGateAccount=null,passwordChangePending=false,passwordChangeVersion=0;
  const initialPasswordMessage='首次登录须修改初始密码。';
  const changingPassword=()=>activeGateState==='change-password'||activeGateState==='change-password-self';
  const request=window.SimaxShared.request;
  const current=()=>sharedUser;
  const isAdmin=user=>user?.role==='admin';
  const can=(user,module)=>!!user&&(isAdmin(user)||module==='home'||user.perms.includes(module));
  function canAction(user,module,action){
    return !!user&&(isAdmin(user)||can(user,module)&&user.actionPermissions?.[module]?.includes(action));
  }
  function checkAction(event){
    const control=event.target.closest?.('[data-account-action]');
    if(!control)return;
    const allowed=control.dataset.accountAction.split(' ').some(action=>canAction(sharedUser,gateModule,action));
    if(allowed)return;
    event.preventDefault();event.stopImmediatePropagation();
    alert('当前账号没有此操作权限，请联系管理员。');
  }
  document.addEventListener('click',checkAction,true);
  function clearUser(){
    sharedUser=null;staff=[];
    window.SimaxPartyAdapter?.reset?.();
    window.ServiceUnits?.reset?.();
    window.SimaxRecords?.reset?.();
    window.TenantScope?.setContext({tenantId:'signed-out',tenantRole:'employee'});
  }
  function stripSharedCustomerProjection(){
    try{
      const rows=JSON.parse(localStorage.getItem('pco_customers_v1')||'[]');
      if(Array.isArray(rows))localStorage.setItem('pco_customers_v1',JSON.stringify(rows.filter(row=>row&&!row.sharedId)));
    }catch{}
    try{localStorage.removeItem('pco_cust_pick');}catch{}
  }
  async function syncCustomerProjection(){
    const rows=await request('customers',{signal:AbortSignal.timeout(5000)});
    let local=[];
    try{local=JSON.parse(localStorage.getItem('pco_customers_v1')||'[]');}catch{}
    if(!Array.isArray(local))local=[];
    const projection=rows.map(row=>{
      const {id,version,sourceId,...fields}=row;
      return {...fields,id:sourceId||id,sharedId:id,sharedVersion:version};
    });
    const localOnly=local.filter(row=>row&&!row.sharedId&&!projection.some(item=>item.id===row.id));
    localStorage.setItem('pco_customers_v1',JSON.stringify([...projection,...localOnly]));
  }
  if(!document.querySelector('meta[name="simax-draft-scope"]'))clearUser();
  async function detectShared(){
    if(!/^https?:$/.test(location.protocol))throw new Error(unavailable);
    try{
      if((await request('status',{signal:AbortSignal.timeout(5000)})).shared===true)return true;
    }catch{}
    throw new Error(unavailable);
  }
  function refresh(){
    if(inflight)return inflight;
    inflight=(async()=>{
      try{
        await detectShared();
        const account=await request('me',{signal:AbortSignal.timeout(5000)});
        sharedUser={...account,name:account.displayName||account.username,status:'approved',
          shared:true,sharedTenant:account.tenant,tenantId:isAdmin(account)?(account.tenant==='default'?null:'shared-company-'+account.tenant):'shared-user-'+account.id,
          tenantRole:account.role,perms:isAdmin(account)?MODULES.map(module=>module.k):account.modulePermissions||window.SimaxModules.defaults};
        window.TenantScope?.setContext({tenantId:sharedUser.tenantId,tenantRole:sharedUser.role});
        if(!sharedUser.mustChangePassword){
          try{await syncCustomerProjection();}catch(error){if(error.status!==403)throw error;}
        }
        staff=[];
        if(!sharedUser.mustChangePassword){
          try{
            const tenantId=sharedUser.tenantId;
            staff=(await request('staff-directory',{signal:AbortSignal.timeout(5000)}))
              .map(row=>({...row,name:row.displayName||row.username,status:'approved',tenantId}));
          }catch(error){if(error.status!==403)throw error;}
        }
        return sharedUser;
      }catch(error){
        clearUser();
        if(error.status===401)return null;
        throw new Error(error.status===403||error.code==='maintenance'?error.message:unavailable);
      }
    })().finally(()=>{inflight=null;});
    return inflight;
  }
  async function login({username,password}){
    await detectShared();
    await request('login',{method:'POST',data:{username,password}});
    return refresh();
  }
  async function logout(){
    stripSharedCustomerProjection();
    try{await request('logout',{method:'POST'});}
    catch(error){if(error.status!==401)throw error;}
    if(window.SimaxWorkflow)await window.SimaxWorkflow.end().catch(()=>{});
    clearUser();
  }
  function routeHome(target=''){
    const safe=target&&new URL(target,location.origin);
    const page=safe&&decodeURIComponent(safe.pathname.slice(1));
    if(safe&&safe.origin===location.origin&&(Object.hasOwn(window.SimaxModules.pages,page)||['审批通知.html','系统数据备份与恢复.html'].includes(page))){
      location.replace(safe.pathname+safe.search+safe.hash);
      return;
    }
    location.reload();
  }
  function renderGate(state,message,accountId=null){
    ensureCss();
    let gate=document.getElementById('sxaGate');
    if(!gate){
      gate=document.createElement('div');gate.id='sxaGate';gate.className='sxag on';
      for(const element of document.body.children){
        if(!['SCRIPT','STYLE','LINK'].includes(element.tagName))element.inert=true;
      }
      document.body.append(gate);
    }
    const sub=gate.querySelector('.sub');
    if(sub&&activeGateState===state&&activeGateAccount===accountId){
      if(sub.textContent!==message)sub.textContent=message;
      return;
    }
    activeGateState=state;
    activeGateAccount=accountId;
    gate.innerHTML='<div class="box"><div class="card"><img class="brandlogo" src="assets/xico-print-logo.png" alt="XICO 希科智控"><h1>Simax 1.0 共享系统</h1><p class="sub" role="status"></p></div></div>';
    const card=gate.querySelector('.card');
    card.querySelector('.sub').textContent=message;
    if(state==='login'){
      renderSignIn(card);
    }else if(changingPassword()){
      renderPasswordChange(card,state==='change-password');
    }else{
      const button=document.createElement('button');button.className='go';button.type='button';
      button.textContent=state==='blocked'?'返回工作台':'重新连接';
      button.onclick=()=>state==='blocked'?(location.href='PCO工作台.html'):location.reload();
      card.append(button);
    }
  }
  function accountForm(card,rows,label,submit){
    const F=window.SimaxAccountForms,form=F.element('form');
    const button=F.element('button',label,{type:'submit',class:'go'});
    const note=F.element('p','',{role:'status',class:'msg'});
    form.append(...rows,button,note);card.append(form);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(button.disabled)return;
      button.disabled=true;note.textContent='';
      try{await submit(Object.fromEntries(new FormData(form)),note,form);}
      catch(error){note.textContent=F.textError(error);}
      finally{button.disabled=false;}
    };
    return form;
  }
  function renderSignIn(card,section='login'){
    const F=window.SimaxAccountForms;
    const old=card.querySelector('.login-controls');if(old)old.remove();
    const controls=F.element('div','',{class:'login-controls'});
    const tabs=F.element('div','',{class:'tabs','aria-label':'登录方式'});
    for(const [mode,label] of [['login','账号登录'],['apply','员工注册申请']]){
      const tab=F.element('button',label,{type:'button','aria-pressed':String(mode===section)});
      if(mode===section)tab.className='on';
      tab.onclick=()=>renderSignIn(card,mode);tabs.append(tab);
    }
    controls.append(tabs);card.append(controls);
    if(section==='apply'){
      const form=accountForm(controls,[F.username(),...F.applicationRows(),F.password(),F.password('确认密码','confirmPassword')],'提交申请',async(data,note,form)=>{
        if(data.password!==data.confirmPassword){note.textContent='两次输入的密码不一致。';return;}
        await request('employee-applications',{method:'POST',data});
        form.reset();note.classList.add('ok');
        note.textContent='员工申请已提交，请等待管理员审批。审批通过后即可使用账号登录。';
      });
      form.id='sxaApplicationForm';return;
    }
    const rows=[F.username(),F.input('password','密码','',{required:true,type:'password',autocomplete:'current-password',maxLength:128})];
    rows[0].lastElementChild.id='sxaSharedName';rows[1].lastElementChild.id='sxaSharedPassword';
    const form=accountForm(controls,rows,'登录',async(data,note)=>{
      try{
        const user=await login(data);
        if(!user)throw new Error('无法读取登录会话，请重试。');
        if(user.mustChangePassword){
          if(!timer)timer=setInterval(recheck,15000);
          renderGate('change-password',initialPasswordMessage,user.id);
          return;
        }
        routeHome(new URLSearchParams(location.search).get('returnTo'));
      }catch(error){
        if(['pending_approval','rejected','needs_info','disabled'].includes(error.code)){
          note.textContent=[error.message,error.details?.reviewNote].filter(Boolean).join(' ');
          if(error.code==='needs_info')await showApplicationStatus(controls,data);
          return;
        }
        throw error;
      }
    });
    form.id='sxaSharedForm';form.querySelector('.msg').id='sxaSharedMsg';
    const status=F.element('button','查询申请状态',{class:'go2',type:'button'});
    status.onclick=async()=>{
      if(!form.reportValidity())return;
      status.disabled=true;
      try{await showApplicationStatus(controls,Object.fromEntries(new FormData(form)));}
      catch(error){form.querySelector('.msg').textContent=F.textError(error);}
      finally{status.disabled=false;}
    };
    controls.append(status);
  }
  async function showApplicationStatus(controls,credentials){
    const F=window.SimaxAccountForms,result=await request('employee-applications/me',{method:'POST',data:credentials});
    controls.querySelector('.application-status')?.remove();
    const status=F.element('section','',{class:'application-status'});
    status.append(F.element('p',result.message,{role:'status'}));
    if(result.reviewNote)status.append(F.element('p','审核意见 · '+result.reviewNote));
    controls.append(status);
    if(result.status==='needs_info'){
      const form=accountForm(status,F.applicationRows(result.application),'补充资料并提交',async(data,note,form)=>{
        await request('employee-applications/me',{method:'PUT',data:{...data,...credentials}});
        status.replaceChildren(F.element('p','补充资料已提交，申请已恢复为等待审批。',{role:'status'}));
        controls.querySelector('#sxaSharedPassword').value='';
      });
      form.id='sxaSupplementForm';
    }
  }
  function renderPasswordChange(card,required){
    const F=window.SimaxAccountForms;
    const form=accountForm(card,[F.input('currentPassword',required?'初始密码':'当前密码','',
      {required:true,type:'password',autocomplete:'current-password',maxLength:F.passwordPolicy.max}),
      F.password('新密码'),F.password('确认新密码','confirmPassword')],'修改并重新登录',async(data,note,form)=>{
        if(data.password!==data.confirmPassword){note.textContent='两次输入的新密码不一致。';return;}
        if(data.password===data.currentPassword){note.textContent='新密码须与当前密码不同。';return;}
        passwordChangePending=true;
        passwordChangeVersion++;
        try{
          const result=await request('password',{method:'POST',data,signal:AbortSignal.timeout(10000)});
          if(result?.ok!==true)throw Object.assign(new Error('未能确认密码已修改，请重试。'),{status:502});
          // Let any in-progress session check settle before clearing the revoked session locally.
          await inflight?.catch(()=>{});
          form.reset();
          clearUser();
          renderGate('login','密码已修改，请使用新密码登录。');
        }finally{
          passwordChangePending=false;
          passwordChangeVersion++;
        }
      });
    form.id='sxaPasswordChangeForm';
    if(!required){
      const cancel=F.element('button','返回工作台',{class:'go2',type:'button'});
      cancel.onclick=()=>{if(!passwordChangePending)routeHome();};
      card.append(cancel);
    }
  }
  function changePassword(){
    if(!sharedUser||sharedUser.mustChangePassword)return;
    renderGate('change-password-self','修改当前账号密码。',sharedUser.id);
  }
  function showConnectionError(message){
    if(changingPassword())renderGate(activeGateState,message,activeGateAccount);
    else renderGate('unavailable',message);
  }
  async function guardPage(module='home'){
    gateModule=module;
    const version=passwordChangeVersion;
    try{
      const user=await refresh();
      if(passwordChangePending||version!==passwordChangeVersion)return null;
      if(!user){renderGate('login','请使用共享账号登录。');return null;}
      if(!timer)timer=setInterval(recheck,15000);
      if(user.mustChangePassword){renderGate('change-password',initialPasswordMessage,user.id);return null;}
      if(!can(user,module)){renderGate('blocked','尚未获得「'+(MODULE_MAP[module]?.nm||'员工权限管理')+'」的访问权限。');return null;}
      if(activeGateState==='change-password-self'&&activeGateAccount===user.id){
        renderGate('change-password-self','修改当前账号密码。',user.id);
        return null;
      }
      if(activeGateState){
        routeHome();
        return null;
      }
      return user;
    }catch(error){
      if(!passwordChangePending&&version===passwordChangeVersion)showConnectionError(error.message);
      return null;
    }
  }
  function recheck(){
    if(document.hidden||(!sharedUser&&!changingPassword()&&activeGateState!=='unavailable'))return;
    guardPage(gateModule);
  }
  window.addEventListener('focus',recheck);
  window.addEventListener('pageshow',recheck);
  document.addEventListener('visibilitychange',recheck);
  window.addEventListener('online',recheck);
  window.addEventListener('offline',()=>{if(sharedUser||changingPassword()){clearUser();showConnectionError(unavailable);}});
  window.SIMAX_AUTH={MODULES,MODULE_MAP,current,isAdmin,can,canAction,refresh,login,logout,guardPage,changePassword,
    sharedMode:detectShared,users:()=>({users:staff})};
  var CSS = ''
    + '.sxag{position:fixed;inset:0;z-index:9970;background:#f4f6f9;overflow:auto;display:none}'
    + '.sxag.on{display:block}'
    + '.sxag .box{max-width:430px;margin:5vh auto 40px;padding:0 16px}'
    + '.sxag .card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:22px 20px;box-shadow:0 10px 30px rgba(15,23,42,.06)}'
    + '.sxag h1{font-size:19px;margin-bottom:2px}'
    + '.sxag h1 span{color:#0f766e}'
    + '.sxag .sub{font-size:12px;color:#64748b;margin-bottom:16px;line-height:1.7}'
    + '.sxag label{display:block;font-size:11px;color:#94a3b8;margin:11px 0 4px;font-weight:700}'
    + '.sxag input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d8dee7;border-radius:9px;'
    + 'font:15px/1.4 inherit;color:#1e293b;background:#fbfcfd;outline:none}'
    + '.sxag input:focus{border-color:#0f766e;background:#fff}'
    + '.sxag .row{display:flex;gap:8px}'
    + '.sxag .row input{flex:1;min-width:0}'
    + '.sxag .row button{flex:none;padding:0 13px;border-radius:9px;border:1px solid #0f766e;background:#0f766e;color:#fff;font:600 13px/1 inherit;cursor:pointer}'
    + '.sxag .row button:disabled{opacity:.5}'
    + '.sxag .go{width:100%;margin-top:16px;padding:12px;border-radius:10px;border:0;background:#0f766e;color:#fff;font:700 15px/1 inherit;cursor:pointer}'
    + '.sxag .go2{width:100%;margin-top:9px;padding:11px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;color:#334155;font:600 13.5px/1 inherit;cursor:pointer}'
    + '.sxag .msg{margin-top:11px;font-size:12.5px;color:#b45309;min-height:18px;line-height:1.5}'
    + '.sxag .msg.ok{color:#15803d}'
    + '.sxag .tabs{display:flex;gap:6px;margin-bottom:6px}'
    + '.sxag .tabs button{flex:1;padding:8px;border-radius:9px;border:1px solid #e2e8f0;background:#fff;color:#64748b;font:600 13px/1 inherit;cursor:pointer}'
    + '.sxag .tabs button.on{background:#0f766e;border-color:#0f766e;color:#fff}'
    + '.sxag .law{margin-top:14px;font-size:11px;color:#94a3b8;line-height:1.8}'
    + '.sxag .st-ico{width:52px;height:52px;border-radius:50%;margin:4px auto 12px;display:flex;align-items:center;justify-content:center;font-size:24px}'
    + '.sxag .center{text-align:center}'
    + '.sxag .brandlogo{display:block;width:132px;max-width:60%;height:auto;margin:0 auto 12px}'
    + '.sxag .center .brandlogo{margin:0 auto 14px}'
    + '@media(max-width:560px){.sxag .box{margin-top:3vh}.sxag .brandlogo{width:112px}}';

  function ensureCss() {
    if (document.getElementById('sxaCss')) return;
    var st = document.createElement('style');
    st.id = 'sxaCss'; st.textContent = CSS;
    document.head.appendChild(st);
  }

  (function injectBrand(){
    try {
      var css = document.createElement('style');
      css.id = 'xicoBrandCss';
      css.textContent = ''
        + '.xico-head-logo{height:26px;width:auto;vertical-align:middle;margin-right:10px;'
        + 'border-radius:4px;background:#fff;padding:2px;box-shadow:0 1px 4px rgba(2,6,23,.12)}'
        + '.sxbrand-logo{height:20px;width:auto;vertical-align:middle;margin-right:6px;'
        + 'border-radius:3px;background:#fff;padding:1px}'
        + '@media(max-width:560px){.xico-head-logo{height:22px;margin-right:7px}}';
      document.head.appendChild(css);
      /* 页头标题：首个 h1 前插入标志（各页页头结构不同，统一取第一个 h1） */
      var h1 = document.querySelector('h1');
      var prev = h1 && h1.previousElementSibling;
      var prevIsLogo = !!(prev && prev.classList && prev.classList.contains('xico-head-logo'));
      if (h1 && !prevIsLogo && !document.body.classList.contains('web')) {
        var img = document.createElement('img');
        img.className = 'xico-head-logo'; img.src = 'assets/xico-logo.png'; img.alt = 'XICO 希科智控';
        h1.parentNode.insertBefore(img, h1);
      }
      /* 左下悬浮导航品牌位：文字前插入小标志 */
      var brand = document.getElementById('sxBrand');
      if (brand && !brand.querySelector('.sxbrand-logo')) {
        var mini = document.createElement('img');
        mini.className = 'sxbrand-logo'; mini.src = 'assets/xico-mark.png'; mini.alt = 'XICO';
        brand.insertBefore(mini, brand.firstChild);
      }
    } catch (e) { /* 品牌注入失败不影响业务功能 */ }
  })();
})();
