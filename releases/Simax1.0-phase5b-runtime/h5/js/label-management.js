(function(){
  'use strict';
  const el=id=>document.getElementById(id);
  const {request}=SimaxShared;
  const picked=new Set();
  const params=new URLSearchParams(location.search);
  let facilities=[],drawings=[],config;
  const selectors={Drawing:row=>row.drawingId,Site:row=>row.site,Building:row=>row.building,Floor:row=>row.floor};
  function options(select,choices,placeholder){
    const active=select.value;
    select.replaceChildren(new Option(placeholder,''));
    for(const [value,name] of choices)select.add(new Option(name,value));
    select.value=choices.some(([value])=>value===active)?active:'';
  }
  function activeForCustomer(){
    const customer=el('labelCustomer').value;
    return facilities.filter(row=>row.customerId===customer&&row.qrToken&&row.active!==false&&row.status!=='retired'&&row.status!=='disabled'&&!row.retired);
  }
  function filtered(){
    const query=el('labelQuery').value.trim().toLowerCase();
    return activeForCustomer().filter(row=>
      Object.entries(selectors).every(([key,get])=>!el('label'+key).value||el('label'+key).value===get(row))&&
      [row.code,row.type,row.area].join(' ').toLowerCase().includes(query));
  }
  function settings(){
    return {labelW:el('labelWidth').valueAsNumber,labelH:el('labelHeight').valueAsNumber,
      columns:el('labelColumns').valueAsNumber,gap:el('labelGap').valueAsNumber};
  }
  function updateCounts(){
    const customerActive=activeForCustomer();
    const shown=filtered();
    const selected=[...picked].filter(id=>customerActive.some(row=>row.id===id));
    if(selected.length!==picked.size){
      picked.clear();
      for(const id of selected)picked.add(id);
    }
    const hiddenSelected=selected.filter(id=>!shown.some(row=>row.id===id)).length;
    const columns=settings().columns;
    el('labelCount').textContent=
      '客户在用 '+customerActive.length+
      ' · 筛选 '+shown.length+
      ' · 已选 '+selected.length+
      (hiddenSelected?' · 筛选外已选 '+hiddenSelected:'');
    el('labelPages').textContent=Number.isInteger(columns)&&columns>0?Math.ceil(selected.length/columns)+' 页预计':'';
    el('labelGenerate').disabled=!selected.length||!config;
  }
  function render(){
    const customer=el('labelCustomer').value;
    const scope=activeForCustomer();
    for(const [key,get] of Object.entries(selectors)){
      const names=[...new Set(scope.map(get).filter(Boolean))];
      options(el('label'+key),names.map(value=>[value,key==='Drawing'?(drawings.find(row=>row.id===value)?.name||value):value]),'全部');
    }
    const rows=filtered();
    el('labelChoices').replaceChildren(...rows.map(row=>{
      const label=document.createElement('label');
      const box=document.createElement('input');
      box.type='checkbox';box.checked=picked.has(row.id);
      box.onchange=()=>{if(box.checked)picked.add(row.id);else picked.delete(row.id);updateCounts();};
      const text=document.createElement('span');
      text.textContent=[row.code||row.name,row.type,row.area].filter(Boolean).join(' · ');
      label.append(box,text);return label;
    }));
    if(!rows.length)el('labelChoices').textContent=customer?'没有符合条件的在用设施。':'请先选择客户。';
    updateCounts();
  }
  let loadVersion=0;
  async function load(quiet=false){
    const version=++loadVersion;
    if(!quiet)el('labelStatus').textContent='正在读取客户和设施…';
    try{
      const [customers,assets,files,settings]=await Promise.all(['customers','facilities?active=1','drawings','label-config'].map(path=>request(path)));
      if(version!==loadVersion)return;
      facilities=assets.filter(row=>row.qrToken);drawings=files;config=settings;
      const valid=new Set(facilities.map(row=>row.id));
      const removed=[...picked].filter(id=>!valid.has(id));
      for(const id of removed)picked.delete(id);
      if(removed.length)el('labelPreview').textContent='预览中的部分设施已停用或撤除，请重新选择后生成标签。';
      const select=el('labelCustomer');
      options(select,customers.map(row=>[row.id,row.name]),'选择客户');
      if(!select.value)select.value=params.get('customer')||(customers.length===1?customers[0].id:'');
      for(const id of (params.get('facilities')||'').split(',')){
        if(facilities.some(row=>row.id===id&&row.customerId===select.value))picked.add(id);
      }
      showMode();
      render();
    }catch(error){
      if(version!==loadVersion)return;
      el('labelStatus').replaceChildren(document.createTextNode(error.message+' '));
      if(error.status===401){
        const link=document.createElement('a');link.className='s5-button';link.href='PCO工作台.html';link.textContent='前往统一登录';
        el('labelStatus').append(link);
      }
      el('labelMode').textContent='共享服务不可用';
    }
  }
  el('labelCustomer').onchange=()=>{picked.clear();render();};
  for(const key of Object.keys(selectors))el('label'+key).onchange=render;
  el('labelQuery').oninput=render;
  for(const key of ['Width','Height','Columns','Gap'])el('label'+key).oninput=updateCounts;
  el('labelRefresh').onclick=()=>load();
  el('labelAllCustomer').onclick=()=>{
    picked.clear();
    for(const row of activeForCustomer())picked.add(row.id);
    render();
  };
  el('labelAll').onclick=()=>{
    picked.clear();
    for(const row of filtered())picked.add(row.id);
    render();
  };
  el('labelClear').onclick=()=>{picked.clear();render();};
  function showMode(){
    const info=SimaxFacilityLabels.described(config||{});
    const select=el('labelKind');
    if(!select.dataset.chosen)select.value=info.officialEligible?'official':'test';
    const official=select.value==='official';
    el('labelMode').textContent=official?'正式标签':'测试标签';
    el('labelMode').classList.toggle('warning',!official);
    const hint=info.kind==='public-ip'?info.reason:(official
      ?(info.officialEligible?'正式标签使用 '+info.origin+'，不含测试标识。':(info.reason||'当前地址不满足正式标签生成条件'))
      :(info.testEligible?'测试标签使用 '+info.origin+'，标签上会显示“测试标签”。':(info.reason||'未配置公开访问地址')));
    el('labelModeHint').textContent=hint;
    el('labelStatus').textContent=info.origin?('扫码访问地址 '+info.origin):(info.reason||'未配置公开访问地址');
  }
  function failureText(error){
    if(!error||error instanceof TypeError||/failed to fetch|networkerror/i.test(error.message||''))return '共享服务器请求失败';
    if(error.status===403)return error.message||'当前用户没有对应设施的访问权限';
    return error.message||'共享服务器请求失败';
  }
  el('labelKind').onchange=()=>{el('labelKind').dataset.chosen='1';if(config)showMode();};
  el('labelGenerate').onclick=async()=>{
    const button=el('labelGenerate');
    button.disabled=true;
    el('labelStatus').textContent='正在生成标签…';
    try{
      const selectedIds=[...picked];
      const selected=facilities.filter(row=>selectedIds.includes(row.id)&&row.customerId===el('labelCustomer').value&&row.qrToken);
      if(selected.length!==selectedIds.length)throw new Error('设施Token缺失');
      const mode=el('labelKind').value==='official'?'official':'test';
      await SimaxFacilityLabels.open(selected,config,{...settings(),mode,mount:el('labelPreview'),onProgress:text=>{el('labelStatus').textContent=text;},onOutput:async rows=>{
        el('labelStatus').textContent='正在保存标签批次…';
        await request('labels',{method:'POST',data:{customerId:rows[0].customerId,facilityIds:rows.map(row=>row.id),mode}});
      }});
      const pages=el('labelPreview').querySelector('[role=status]');
      el('labelStatus').textContent=(pages?pages.textContent+'。':'')+'二维码已生成。';
    }catch(error){el('labelStatus').textContent=failureText(error);}
    finally{updateCounts();}
  };
  window.addEventListener('storage',event=>{if(event.key==='simax-drawing-asset-change')load();});
  window.addEventListener('focus',()=>load(true));
  load();
})();
