(function(){
  'use strict';
  const F=window.SimaxAccountForms,$=id=>document.getElementById(id),request=window.SimaxShared.request,id=encodeURIComponent;
  const labels={pending_approval:'待审批',needs_info:'待补充资料',rejected:'已拒绝',active:'已启用',disabled:'已禁用'};
  const actionLabels={view:'查看',create:'新增',edit:'修改',delete:'删除',export:'导出',submit:'提交',review:'审核',manage:'管理'};
  const modules=window.SimaxModules.modules.filter(module=>!['home','verify'].includes(module.k));
  const el=F.element;
  const time=value=>value?new Date(value).toLocaleString('zh-CN'):'—';
  let active='applications',rows=[],loadVersion=0;
  function notice(text){$('staffNotice').textContent=text;}
  function button(label,act,primary=false){
    const node=el('button',label,{type:'button'});
    if(primary)node.className='staff-primary';
    node.onclick=async()=>{
      node.disabled=true;
      try{await act();}catch(error){notice(F.textError(error));}
      finally{node.disabled=false;}
    };
    return node;
  }
  async function reload(){
    const sequence=++loadVersion,tab=active;
    const route={applications:'employee-applications',employees:'users',legacy:'legacy-accounts'};
    try{
      const [data,count]=await Promise.all([request(route[tab]),request('employee-applications/summary')]);
      if(sequence!==loadVersion)return;
      rows=data;$('pendingCount').textContent=count.pending?'('+count.pending+')':'';
      render();
    }catch(error){if(sequence===loadVersion)notice(F.textError(error));}
  }
  function table(columns,caption){
    const wrapper=el('div','',{class:'staff-scroll'}),node=el('table','',{class:'staff-table'});
    const title=el('caption',caption),head=el('thead'),row=el('tr'),body=el('tbody');
    for(const column of columns)row.append(el('th',column,{scope:'col'}));
    head.append(row);node.append(title,head,body);wrapper.append(node);
    return {wrapper,body};
  }
  function appendRow(body,values){
    const tr=el('tr');
    for(const value of values){
      const cell=el('td');
      if(value instanceof Node)cell.append(value);else cell.textContent=value||'—';
      tr.append(cell);
    }
    body.append(tr);
  }
  function render(){
    $('applicationFilter').hidden=active!=='applications';$('staffCreate').hidden=active!=='employees';
    $('stageLegacy').hidden=active!=='legacy';
    const query=$('staffSearch').value.trim().toLowerCase(),filter=$('staffStatus').value;
    const filtered=rows.filter(user=>{
      const info=user.info||user;
      return (active!=='applications'||!filter||user.status===filter)&&
        [info.displayName,info.username,info.phone,user.legacyId].some(text=>String(text||'').toLowerCase().includes(query));
    });
    const columns=active==='legacy'?['姓名','手机号','旧角色 / 状态','迁移','操作']:
      active==='applications'?['申请人','申请时间','部门 / 岗位','申请状态','操作']:
      ['员工','客户 / 模块','最近登录','状态','操作'];
    const {wrapper,body}=table(columns,filtered.length?'共 '+filtered.length+' 条':'暂无符合条件的记录');
    for(const user of filtered){
      const ops=el('div','',{class:'staff-actions'});
      if(active==='legacy'){
        ops.append(button('核对资料',()=>legacyDetail(user)));
        appendRow(body,[user.info.displayName,user.info.phone,[user.info.originalRole,user.info.originalStatus].filter(Boolean).join(' / '),
          user.sharedUser?'已提交统一审批':'待核对',ops]);
      }else{
        const identity=[user.displayName,user.username,user.phone].filter(Boolean).join(' · ');
        if(active==='applications'){
          ops.append(button('查看申请',()=>applicationDetail(user)));
          if(user.status==='pending_approval')ops.append(button('审批通过',()=>grantDialog(user,'approve'),true));
          appendRow(body,[identity,time(user.createdAt),[user.department,user.position].filter(Boolean).join(' / '),
            user.status==='active'?'已通过':labels[user.status],ops]);
        }else{
          ops.append(button('登录与操作记录',()=>employeeHistory(user)));
          if(user.role==='employee'){
            ops.append(button('调整权限',()=>grantDialog(user,'permissions')),
              button('编辑资料',()=>editProfile(user)),
              button(user.status==='disabled'?'重新启用':'禁用',()=>changeStatus(user)),
              button('重置密码',()=>resetPassword(user)),
              button('撤销会话',async()=>{
                if(!confirm('撤销该员工在所有设备的会话？'))return;
                await request('users/'+id(user.id)+'/revoke',{method:'POST'});notice('已撤销全部会话。');
              }));
          }
          appendRow(body,[identity,user.role==='admin'?'公司管理员':user.customerIds.length+' 个客户 / '+user.modulePermissions.length+' 个模块',
            time(user.lastLoginAt),labels[user.status],ops]);
        }
      }
    }
    $('staffRows').replaceChildren(wrapper);
  }
  function dialog(title){
    const box=el('dialog','',{class:'staff-dialog'}),form=el('form'),status=el('p','',{role:'status'});
    const actions=el('div','',{class:'staff-actions'});
    const close=button('关闭',()=>box.close());
    box.append(el('h2',title),form);
    form.append(status,actions);actions.append(close);
    box.onclose=()=>box.remove();
    document.body.append(box);box.showModal();
    return {box,form,status,actions};
  }
  function beforeFooter(view,...nodes){view.status.before(...nodes);}
  function submit(view,label,save){
    const go=el('button',label,{type:'submit',class:'staff-primary'});
    view.actions.append(go);
    view.form.onsubmit=async event=>{
      event.preventDefault();go.disabled=true;view.status.textContent='';
      try{await save(Object.fromEntries(new FormData(view.form)));view.box.close();await reload();}
      catch(error){view.status.textContent=F.textError(error);}
      finally{go.disabled=false;}
    };
  }
  function addHistory(view,history){
    const {wrapper,body}=table(['时间','事件','操作人','说明'],'审核与更新记录');
    for(const event of history)appendRow(body,[time(event.at),event.event||event.action,event.actor,
      event.data?.note||event.target||'']);
    beforeFooter(view,wrapper);
  }
  async function applicationDetail(row){
    const {user,history}=await request('employee-applications/'+id(row.id));
    const view=dialog('员工申请 · '+user.displayName);
    const details=user.application||{};
    for(const [label,text] of [['用户名',user.username],['手机号',user.phone],['部门',user.department],['岗位',user.position],
      ['申请时间',time(user.createdAt)],['申请说明',details.applicationReason],['希望负责的客户',details.requestedCustomers],
      ['审核意见',user.reviewNote]])beforeFooter(view,el('p',label+' · '+(text||'—'),{class:'staff-note'}));
    addHistory(view,history);
    if(user.status==='pending_approval'){
      view.actions.append(button('审批通过',async()=>{view.box.close();await grantDialog(user,'approve');},true),
        button('要求补充资料',()=>{view.box.close();reviewReason(user,'needs-info');}),
        button('拒绝申请',()=>{view.box.close();reviewReason(user,'reject');}));
    }
  }
  function reviewReason(user,decision){
    const title=decision==='reject'?'拒绝申请':'要求补充资料',view=dialog(title+' · '+user.displayName);
    beforeFooter(view,F.input('reviewNote',decision==='reject'?'拒绝原因':'需补充的资料','',{required:true,multiline:true,maxLength:1000}));
    submit(view,title,async data=>{
      await request('employee-applications/'+id(user.id)+'/'+decision,{method:'POST',data:{...data,permissionVersion:user.permissionVersion}});
      notice('已保存审批结果。');
    });
  }
  async function grantDialog(user,mode){
    const customers=await request('customers');
    const view=dialog(mode==='create'?'新建员工':(mode==='approve'?'审批通过 · ':'调整权限 · ')+user.displayName);
    if(mode==='create')beforeFooter(view,F.username(),...F.profileRows(),F.password('初始密码'),F.password('确认初始密码','confirmPassword'));
    const selectedCustomers=new Set(user?.customerIds||[]);
    const customerBox=el('fieldset'),search=F.input('customerSearch','搜索客户','',{type:'search'}),list=el('div','',{class:'staff-customers'});
    const count=el('p','',{role:'status'});
    function filtered(){const q=search.lastElementChild.value.trim().toLowerCase();
      return customers.filter(c=>[c.name,c.no,c.code,c.id].some(value=>String(value||'').toLowerCase().includes(q)));}
    function renderCustomers(){
      list.replaceChildren();
      for(const customer of filtered()){
        const label=el('label'),box=el('input','',{type:'checkbox',value:customer.id});
        label.className='staff-check';box.checked=selectedCustomers.has(customer.id);
        label.append(box,document.createTextNode([customer.name,customer.no||customer.code||customer.id].filter(Boolean).join(' · ')));
        box.onchange=()=>{if(box.checked)selectedCustomers.add(customer.id);else selectedCustomers.delete(customer.id);showCount();};
        list.append(label);
      }
      if(!list.hasChildNodes())list.textContent='暂无匹配的客户。';
      showCount();
    }
    function showCount(){count.textContent='已选择 '+selectedCustomers.size+' 个客户';}
    search.lastElementChild.oninput=renderCustomers;
    customerBox.append(el('legend','客户授权'),search,button('全选筛选结果',()=>{filtered().forEach(c=>selectedCustomers.add(c.id));renderCustomers();}),
      button('清空所选客户',()=>{selectedCustomers.clear();renderCustomers();}),count,list);
    renderCustomers();
    const moduleBox=el('fieldset');
    moduleBox.append(el('legend','模块与操作权限'));
    const model=new Map();
    for(const module of modules){
      const row=el('div','',{class:'staff-grant-row'}),label=el('label','',{class:'staff-check staff-module'});
      const selected=el('input','',{type:'checkbox',value:module.k});
      selected.checked=(user?.modulePermissions||[]).includes(module.k);
      label.append(selected,document.createTextNode(module.nm));row.append(label);
      const operations=[];
      for(const [key,title] of Object.entries(actionLabels)){
        const actionLabel=el('label','',{class:'staff-check'}),check=el('input','',{type:'checkbox',value:key});
        check.checked=key==='view'||(user?.actionPermissions?.[module.k]||[]).includes(key);
        check.disabled=key==='view'||!selected.checked;actionLabel.append(check,document.createTextNode(title));
        row.append(actionLabel);operations.push(check);
      }
      selected.onchange=()=>{for(const check of operations)check.disabled=check.value==='view'||!selected.checked;};
      model.set(module.k,{selected,operations});moduleBox.append(row);
    }
    beforeFooter(view,customerBox,moduleBox);
    if(mode==='approve')beforeFooter(view,F.input('reviewNote','审批意见','',{multiline:true,maxLength:1000}));
    submit(view,mode==='approve'?'确认通过':mode==='create'?'创建员工':'保存权限',async data=>{
      if(mode==='create'&&data.password!==data.confirmPassword)throw Object.assign(new Error('两次输入的初始密码不一致。'),{status:400});
      delete data.customerSearch;
      const actionPermissions={};
      for(const [key,{selected,operations}] of model){
        if(selected.checked)actionPermissions[key]=operations.filter(check=>check.checked).map(check=>check.value);
      }
      const payload={...data,customerIds:[...selectedCustomers],modulePermissions:Object.keys(actionPermissions),actionPermissions,
        permissionVersion:user?.permissionVersion};
      const path=mode==='approve'?'employee-applications/'+id(user.id)+'/approve':mode==='create'?'users':'users/'+id(user.id)+'/permissions';
      await request(path,{method:mode==='permissions'?'PUT':'POST',data:payload});
      notice(mode==='approve'?'申请已通过，员工可以登录。':mode==='create'?'员工已创建，首次登录须修改初始密码。':'已保存员工权限。');
    });
  }
  function editProfile(user){
    const view=dialog('编辑资料 · '+user.displayName);
    beforeFooter(view,...F.profileRows(user));
    submit(view,'保存资料',async data=>{
      await request('users/'+id(user.id)+'/profile',{method:'PUT',data:{...data,permissionVersion:user.permissionVersion}});
      notice('已保存员工资料。');
    });
  }
  async function changeStatus(user){
    const status=user.status==='disabled'?'active':'disabled';
    if(!confirm(status==='disabled'?'禁用员工并撤销其全部登录会话？':'重新启用该员工？'))return;
    await request('users/'+id(user.id)+'/status',{method:'PUT',data:{status,permissionVersion:user.permissionVersion}});
    notice(status==='disabled'?'员工已禁用，全部会话已撤销。':'员工已重新启用。');await reload();
  }
  function resetPassword(user){
    const view=dialog('重置密码 · '+user.displayName);
    beforeFooter(view,F.password('新的临时密码'),F.password('确认临时密码','confirmPassword'));
    submit(view,'设置临时密码',async data=>{
      if(data.password!==data.confirmPassword)throw Object.assign(new Error('两次输入的临时密码不一致。'),{status:400});
      await request('users/'+id(user.id)+'/reset-password',{method:'POST',data});
      notice('已撤销旧会话。员工下次登录须修改临时密码。');
    });
  }
  async function employeeHistory(user){
    const view=dialog('登录与操作记录 · '+user.displayName);
    if(user.role==='admin'){
      beforeFooter(view,el('p','最近登录 · '+time(user.lastLoginAt)));
      return;
    }
    const records=await request('users/'+id(user.id)+'/history');
    addHistory(view,records.account);addHistory(view,records.operations);
  }
  async function stageLegacy(){
    const records=new Map();
    for(const key of ['simax_test_users_v1','pco_users_v1']){
      const saved=JSON.parse(localStorage.getItem(key)||'{}');
      for(const item of saved.users||[]){
        if(!item.id||records.has(item.id))continue;
        const phone=String(item.phone||'');
        records.set(item.id,{legacyId:String(item.id),displayName:String(item.name||''),phone:/^1\d{10}$/.test(phone)?phone:'',
          originalStatus:String(item.status||''),originalRole:String(item.tenantRole||item.role||''),appliedAt:String(item.appliedAt||''),
          reviewedBy:String(item.approvedBy||''),reviewedAt:String(item.approvedAt||''),reviewNote:String(item.note||'')});
      }
    }
    if(!records.size){notice('此浏览器没有找到旧账号资料。');return;}
    let staged=0;
    const values=[...records.values()];
    for(let cursor=0;cursor<values.length;cursor+=100){
      const result=await request('legacy-accounts',{method:'POST',data:{records:values.slice(cursor,cursor+100)}});
      staged+=result.staged;
    }
    notice('已加入 '+staged+' 条旧资料供核对。');await reload();
  }
  function legacyDetail(row){
    const view=dialog('旧账号核对 · '+(row.info.displayName||row.legacyId));
    for(const [key,caption] of Object.entries({phone:'手机号',originalStatus:'原状态',originalRole:'原角色',appliedAt:'申请时间',reviewedBy:'审批人',reviewedAt:'审核时间',reviewNote:'审批意见'}))
      beforeFooter(view,el('p',caption+' · '+(row.info[key]||'—')));
    if(row.sharedUser)return;
    beforeFooter(view,F.username(),F.password('设置临时密码'),F.password('确认临时密码','confirmPassword'));
    submit(view,'建立待审批员工',async data=>{
      if(data.password!==data.confirmPassword)throw Object.assign(new Error('两次输入的临时密码不一致。'),{status:400});
      await request('legacy-accounts/'+id(row.legacyId)+'/migrate',{method:'POST',data});
      notice('已建立待审批员工，历史记录仍使用原人员编号。');
    });
  }
  async function boot(){
    const actor=await window.SIMAX_AUTH.guardPage('admin');
    if(!window.SIMAX_AUTH.isAdmin(actor))return;
    $('staffTabs').querySelectorAll('button').forEach(tab=>tab.onclick=()=>{
      active=tab.dataset.tab;
      for(const peer of $('staffTabs').querySelectorAll('button'))peer.setAttribute('aria-pressed',String(peer===tab));
      $('staffSearch').value='';notice('');rows=[];render();reload();
    });
    $('staffSearch').oninput=render;$('staffStatus').onchange=render;$('refreshStaff').onclick=reload;
    $('staffCreate').onclick=()=>grantDialog(null,'create').catch(error=>notice(F.textError(error)));
    $('stageLegacy').onclick=()=>stageLegacy().catch(error=>notice(F.textError(error)));
    await reload();
    const refreshList=()=>{if(!document.hidden&&!document.querySelector('dialog[open]'))reload();};
    window.addEventListener('focus',refreshList);
    setInterval(refreshList,15000);
  }
  boot().catch(error=>notice(F.textError(error)));
})();
