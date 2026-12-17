(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  const model=window.SimaxOperations;
  const key='simax_test_operations_v1';
  const contractForm=$('contract-form');
  const entryForm=$('entry-form');
  const money=value=>(value/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  const names={receipt:'实际回款',service:'自营工单',vendor:'外包公司',internal:'内部外包',
    salesBase:'业务基本工资',adminBase:'管理员工工资',serviceBase:'服务员工基本工资'};
  const isWork=kind=>['service','vendor','internal'].includes(kind);
  let state,selected='',salesPeople=[];
  function read(name,fallback){return JSON.parse(localStorage.getItem(name)||'null')??fallback;}
  function persist(next){localStorage.setItem(key,JSON.stringify(next));state=next;}
  function status(message){$('status').textContent=message;}
  function localDate(){
    const date=new Date();
    return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
  }
  function fields(form){return Object.fromEntries(new FormData(form));}
  function table(container,headers,rows){
    if(!rows.length){container.textContent='暂无明细';return;}
    const table=document.createElement('table');
    const head=table.createTHead().insertRow();
    for(const label of headers){const cell=document.createElement('th');cell.scope='col';cell.textContent=label;head.append(cell);}
    const body=table.createTBody();
    for(const row of rows){
      const tr=body.insertRow();
      for(const value of row){
        const cell=tr.insertCell();
        if(value instanceof HTMLElement) cell.append(value);else cell.textContent=value;
      }
    }
    container.replaceChildren(table);
  }
  function current(){return state.contracts.find(row=>row.no===selected);}
  function contractEntries(){return state.entries.filter(row=>row.contract===selected);}
  function selectContract(no){
    const contract=state.contracts.find(row=>row.no===no);
    selected=contract?.no||'';
    contractForm.reset();
    const sales=contractForm.elements.sales;
    sales.replaceChildren(new Option('请选择业务员工',''),...salesPeople.map(name=>new Option(name,name)));
    if(contract?.sales && !salesPeople.includes(contract.sales)){
      sales.add(new Option(contract.sales+'（历史记录）',contract.sales));
    }
    contractForm.elements.no.readOnly=!!contract;
    if(contract){
      const values={...contract,total:contract.total/100,promotion:contract.promotion/100,
        equipment:contract.equipment/100,external:contract.external?'yes':'no'};
      Object.entries(values).forEach(([field,value])=>{contractForm.elements[field].value=value;});
    }
    render();
  }
  function render(){
    const contract=current(), month=$('month').value;
    $('saved').replaceChildren(new Option('新建合同预算',''),
      ...state.contracts.map(row=>new Option(row.no,row.no)));
    $('saved').value=selected;
    entryForm.hidden=!contract;
    if(!contract){
      $('estimate').textContent='先保存一份合同预算。';
      $('settlement').textContent='保存合同后可登记回款、工单和工资明细。';
      $('entries').replaceChildren();
      return;
    }
    const budget=model.estimate(contract);
    table($('estimate'),['预算项目','金额（元）'],
      [...Object.entries(budget.rows),['合计成本',budget.cost],['预算余额',budget.margin]].map(([label,value])=>[label,money(value)]));
    const entries=contractEntries();
    if(!month){$('settlement').textContent='请选择结算月份。';$('entries').replaceChildren();return;}
    const result=model.settle(contract,entries,month);
    table($('settlement'),['结算对象','项目','应结金额（元）'],
      [['本合同','本月实际回款',money(result.receipts)],
        ...result.payroll.map(row=>[row.name,row.type,money(row.amount)])]);
    const monthly=entries.filter(row=>row.date.startsWith(month)).sort((a,b)=>a.date.localeCompare(b.date));
    table($('entries'),['日期','业务类型','凭据','对象','金额（元）','操作'],monthly.map(row=>{
      const remove=document.createElement('button');
      remove.type='button';remove.className='secondary';remove.textContent='撤销登记';
      remove.onclick=()=>attempt(()=>{
        if(!confirm('撤销这笔结算明细？')) return;
        persist({...state,entries:state.entries.filter(entry=>entry.id!==row.id)});
        status('明细已撤销。');render();
      });
      return [row.date,names[row.kind],row.ref,row.name,money(row.amount),remove];
    }));
  }
  function attempt(callback){
    try{callback();}catch(error){status(error.message);}
  }
  function saveContract(event){
    event.preventDefault();
    attempt(()=>{
      const input=fields(contractForm);
      const contract={no:input.no.trim(),total:model.cents(input.total),promotion:model.cents(input.promotion),
        equipment:model.cents(input.equipment),external:input.external==='yes',sales:input.sales.trim()};
      if(!contract.no||!contract.sales) throw new Error('请填写合同编号和业务员工。');
      model.estimate(contract);
      const old=state.contracts.find(row=>row.no===contract.no);
      if(old&&old.no!==selected) throw new Error('该合同已存在，请从下拉列表选择。');
      if(old&&contractEntries().length&&['total','promotion','sales'].some(field=>old[field]!==contract[field])){
        throw new Error('该合同已有结算明细。请先核对和撤销相关明细，再调整合同金额、推广费或业务员工。');
      }
      persist({...state,contracts:old?state.contracts.map(row=>row.no===old.no?contract:row):[...state.contracts,contract]});
      selectContract(contract.no);status('合同预算已保存。');
    });
  }
  function entryExists(kind,ref){
    return contractEntries().some(row=>row.ref.toLowerCase()===ref.toLowerCase()&&
      (row.kind===kind||(isWork(row.kind)&&isWork(kind))));
  }
  function saveEntry(event){
    event.preventDefault();
    attempt(()=>{
      const input=fields(entryForm), amount=model.cents(input.value),ref=input.ref.trim(),name=(input.name||'').trim();
      if(!current()||!ref||!amount||(input.kind!=='receipt'&&!name)) throw new Error('请选择合同并填写凭据、对象和有效金额。');
      if(entryExists(input.kind,ref)) throw new Error('该凭据已登记。同一工单不能同时计作自营及外包。');
      if(input.kind==='receipt'&&contractEntries().some(row=>row.kind==='receipt'&&row.source==='invoice'&&row.date===input.date&&row.amount===amount)&&
        !confirm('已有同日同金额的导入回款。请确认这是另一笔回款，是否继续登记？')) return;
      const entry={id:crypto.randomUUID(),contract:selected,kind:input.kind,date:input.date,ref,name,amount};
      persist({...state,entries:[...state.entries,entry]});
      $('month').value=input.date.slice(0,7);
      entryForm.reset();entryForm.elements.date.value=input.date;updatePayee();
      status('结算明细已登记。');render();
    });
  }
  function updatePayee(){
    const show=entryForm.elements.kind.value!=='receipt';
    $('payee').hidden=!show;
    entryForm.elements.name.disabled=!show;
    entryForm.elements.name.required=show;
  }
  function importReceipts(){
    const contract=current();
    if(!contract) throw new Error('请先保存合同预算。');
    const invoices=read('pco_invoice_v1',[]);
    const plan=read('pco_workorders_v1',{});
    const planNumbers=new Set((plan.wos||[]).map(row=>row.no));
    const matched=new Set(invoices.filter(row=>row.contractNo?row.contractNo===contract.no:
      plan.meta?.cNo===contract.no&&row.woNos?.length&&row.woNos.every(no=>planNumbers.has(no))).map(row=>row.id));
    const imported=[];
    let skipped=0;
    for(const row of read('pco_invoice_v1_rec',[])){
      if(!matched.has(row.invId)||!row.id||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
      const ref='回款-'+row.id;
      if(entryExists('receipt',ref)||imported.some(item=>item.ref===ref)) continue;
      const amount=model.cents(row.amt);
      if(contractEntries().some(item=>item.kind==='receipt'&&!item.source&&item.date===row.date&&item.amount===amount)){
        skipped++;
        continue;
      }
      if(amount) imported.push({id:crypto.randomUUID(),contract:selected,kind:'receipt',date:row.date,ref,name:'',amount,source:'invoice'});
    }
    if(imported.length) persist({...state,entries:[...state.entries,...imported]});
    status('已带入 '+imported.length+' 笔回款。'+(skipped?'有 '+skipped+' 笔与手工登记日期和金额相同，已跳过，请核对。':
      imported.length?'':'历史记录缺少合同关联时，可核对凭据后手工登记。'));
    render();
  }
  async function boot(){
    const user=await window.SIMAX_AUTH.guardPage('operations');
    if(!user) return;
    salesPeople=[...new Set((window.SIMAX_AUTH.users().users||[])
      .filter(account=>account.status==='approved')
      .map(account=>String(account.name||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
    $('operations').hidden=false;
    state=read(key,{contracts:[],entries:[]});
    const date=localDate();
    entryForm.elements.date.value=date;
    $('month').value=date.slice(0,7);
    contractForm.addEventListener('submit',saveContract);
    entryForm.addEventListener('submit',saveEntry);
    entryForm.elements.kind.onchange=updatePayee;
    $('saved').onchange=event=>selectContract(event.target.value);
    $('month').onchange=render;
    $('import-receipts').onclick=()=>attempt(importReceipts);
    $('from-contract').onclick=()=>attempt(()=>{
      const active=read('pco_contract_active',null);
      if(!active?.cNo) throw new Error('暂无生效合同。');
      selectContract(active.cNo);
      if(current()) return;
      contractForm.elements.no.value=active.cNo;
      const plan=read('pco_workorders_v1',{});
      if(plan.meta?.cNo===active.cNo) contractForm.elements.total.value=plan.meta.totalAmt;
      status('已带入合同编号。请核对合同总金额和其他预算字段。');
    });
    updatePayee();
    selectContract(state.contracts[0]?.no||'');
    try{
      const snap=await window.SimaxShared.request('operations-snapshot');
      const money=value=>(Number(value)||0).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
      const finance=snap.finance&&snap.finance.status!=='hidden'?snap.finance:{};
      const cards=[
        ['客户数量',snap.customers],['合同数量',snap.contracts],['计划工单',snap.workorders],['已完成工单',snap.done],
        ['合同金额',finance.contractAmount!=null?money(finance.contractAmount):'—'],
        ['已开票',finance.invoiced!=null?money(finance.invoiced):'—'],
        ['已回款',finance.paid!=null?money(finance.paid):'—'],
        ['未回款',finance.unpaid!=null?money(finance.unpaid):'—'],
        ['逾期应收',finance.overdue!=null?money(finance.overdue):'—'],
      ];
      $('shared-ops-grid').innerHTML=cards.map(([label,value])=>'<label><span>'+label+'</span><strong>'+value+'</strong></label>').join('');
      const mats=(snap.materials||[]).map(item=>item.name+' '+item.qty+' '+item.unit).join('；')||'暂无正式施工耗材';
      $('shared-ops-materials').textContent='实际物料消耗：'+mats+'。库存余额：'+(snap.inventoryBalance&&snap.inventoryBalance.reason||'尚无可靠数据')+'。服务成本：'+(snap.cost&&snap.cost.reason||'待核对')+'。';
    }catch(error){
      $('shared-ops-note').textContent='共享统计暂不可用：'+error.message;
    }
  }
  boot().catch(error=>{$('startup-error').textContent=error.message;});
})();
