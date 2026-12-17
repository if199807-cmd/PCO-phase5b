(function(){
  'use strict';
  const $=id=>document.getElementById(id),{request,id}=SimaxShared, dictionary=SimaxInspectionFields;
  const defenseLine=window.SimaxDefenseLine;
  const defenseText=(value,missing)=>defenseLine?defenseLine.label(value,missing||'未划分防线'):(value||missing||'未划分防线');
  const businessToday=()=>defenseLine?defenseLine.shanghaiToday():new Date().toLocaleDateString('sv-SE');
  const query=new URLSearchParams(location.search);
  let user,customers=[],contracts=[],orders=[],tasks=[],selected,stream,pending=[],running=false,submitting=false,scopeVersion=0;
  let facing='environment',activeFacility=null,lookupSequence=0,draftWrites=Promise.resolve();
  const message=text=>{$('status').textContent=text;};
  const handle=fn=>async event=>{
    event?.preventDefault();try{await fn(event);}catch(error){
      if(error.status===401){stopCamera();$('inspectionDialog').close();showLogin();}
      else if($('inspectionDialog').open)$('inspectionMessage').textContent=error.message;
      else message(error.message);
    }
  };
  function options(select,rows,placeholder='请选择'){
    const previous=select.value;
    select.replaceChildren(new Option(placeholder,''));
    for(const row of rows)select.add(new Option(row.name||row.no||row.id,row.id));
    if(rows.some(row=>row.id===previous))select.value=previous;
  }
  const openQueue=()=>new Promise((resolve,reject)=>{
    const opening=indexedDB.open('simax-shared-outbox',1);
    opening.onupgradeneeded=()=>opening.result.createObjectStore('inspections');
    opening.onsuccess=()=>resolve(opening.result);opening.onerror=()=>reject(opening.error);
  });
  async function queue(mode,operation){
    const database=await openQueue();
    try{return await new Promise((resolve,reject)=>{
      const tx=database.transaction('inspections',mode),result=operation(tx.objectStore('inspections'));
      tx.oncomplete=()=>resolve(result.result);tx.onabort=()=>reject(tx.error);
    });}finally{database.close();}
  }
  function requestKey(){
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),value=>value.toString(16).padStart(2,'0')).join('');
  }
  async function uploadPhotos(entry){
    const photoIds=[...(entry.data.photoIds||[])];
    for(const image of entry.photos||[]){
      const result=await request('files',{method:'POST',data:{customerId:entry.customerId,type:'image/jpeg',base64:image}});
      photoIds.push(result.id);
    }
    return [...new Set(photoIds)];
  }
  async function send(entry){
    const photoIds=await uploadPhotos(entry);
    return request(entry.path,{method:'PUT',key:entry.key,data:{...entry.data,photoIds}});
  }
  async function readPending(){
    pending=(await queue('readonly',store=>store.getAll())).filter(entry=>entry.actor===user?.id&&!entry.draft);
    $('syncStatus').textContent=pending.length?'待同步 '+pending.length+' 条。可在巡查工作台重试。':'没有待同步记录。';
    $('pendingPanel').hidden=!pending.length;
    const container=$('pendingRows');
    container.replaceChildren(...pending.map(entry=>{
      const row=document.createElement('li'),info=document.createElement('span'),remove=document.createElement('button');
      info.textContent=[entry.orderLabel||'计划工单',entry.facilityLabel||'巡查记录',entry.error||'等待同步'].join(' · ');
      remove.textContent='放弃本机记录';
      remove.onclick=handle(async()=>{
        if(!confirm('确认删除这条尚未提交的本机巡查记录？共享记录会保留。'))return;
        await queue('readwrite',store=>store.delete(entry.key));await readPending();await refresh();
      });
      row.append(info,remove);return row;
    }));
  }
  async function flush(){
    await readPending();
    for(const entry of pending){
      try{await send(entry);await queue('readwrite',store=>store.delete(entry.key));}
      catch(error){
        if(error.status===401)throw error;
        message('尚有待同步巡查：'+error.message);
        if(error.status)await queue('readwrite',store=>store.put({...entry,error:error.message},entry.key));
      }
    }
    await readPending();
  }
  async function load(){
    const [clients,agreements,plans]=await Promise.all(['customers','contracts','workorders'].map(resource=>request(resource)));
    customers=clients;
    contracts=agreements;
    orders=plans.sort((a,b)=>String(a.date||'9999').localeCompare(String(b.date||'9999'))||String(a.no||a.name).localeCompare(String(b.no||b.name),undefined,{numeric:true}));
    options($('customer'),customers);
    refreshScope();
  }
  function refreshScope(){
    options($('contract'),contracts.filter(row=>row.customerId===$('customer').value));
    options($('order'),orders.filter(row=>row.contractId===$('contract').value));
  }
  function statusLabel(task){
    if(!task.result)return '待巡查';
    return dictionary.normalize(task.result.status);
  }
  const abnormal=task=>task.result&&!['已检查','新增'].includes(statusLabel(task));
  const code=task=>task.facility.code||task.facility.name||task.facilityId;
  function renderTasks(){
    const filter=$('taskFilter').value,search=$('taskSearch').value.trim().toLowerCase();
    const data=tasks.filter(task=>{
      if(filter==='checked'&&!task.result||filter==='pending'&&task.result||filter==='abnormal'&&!abnormal(task))return false;
      if($('typeFilter').value&&task.facility.type!==$('typeFilter').value)return false;
      if($('zoneFilter').value&&task.facility.area!==$('zoneFilter').value)return false;
      if($('defenseFilter')?.value&&(task.facility.defenseLine||'unset')!==$('defenseFilter').value)return false;
      return [code(task),task.facility.type,task.facility.area,defenseText(task.facility.defenseLine)].join(' ').toLowerCase().includes(search);
    });
    const ordered=dictionary.sortTasks(data);
    const pendingCount=ordered.filter(task=>!task.result).length,doneCount=ordered.length-pendingCount;
    $('tasks').replaceChildren();$('taskCount').textContent=ordered.length+' 项 · 待巡检 '+pendingCount+' · 已巡检 '+doneCount;
    for(const task of ordered){
      const done=!!task.result;
      const row=document.createElement('li'),details=document.createElement('div'),name=document.createElement('strong'),sub=document.createElement('small');
      row.className=done?'s5-task-done':'s5-task-pending';
      name.textContent=[code(task),task.facility.type].filter(Boolean).join(' · ');
      sub.textContent=[task.facility.area||'未标注区域',defenseText(task.facility.defenseLine),
        ...Object.entries(task.result?.counts||{}).map(([field,value])=>field+' '+value),
        task.result?.observedOn||(task.result?.updatedAt?new Date(task.result.updatedAt).toLocaleString('zh-CN'):'')].filter(Boolean).join(' · ');
      const status=document.createElement('span');
      status.className='s5-badge '+(done?(abnormal(task)?'warning':'done'):'pending');
      status.textContent=done?(abnormal(task)?('已巡检 · '+statusLabel(task)):'已巡检'):'待巡检';
      const button=document.createElement('button');button.textContent=orders.find(o=>o.id===$('order').value)?.status==='done'?'查看记录':task.result?'查看或修改':'填写巡查';
      button.onclick=handle(()=>selectTask(task));
      details.append(name,sub);row.append(details,status,button);$('tasks').append(row);
    }
    if(!data.length){const row=document.createElement('li');row.textContent=tasks.length?'没有符合筛选条件的设施。':'当前工单无应检设施。';$('tasks').append(row);}
    renderRecords();
  }
  function renderRecords(){
    const search=$('recordSearch').value.trim().toLowerCase(),date=$('recordDate').value;
    $('recordRows').replaceChildren();
    for(const task of tasks.filter(item=>item.result&&[code(item),item.result.actorName||item.result.actor].join(' ').toLowerCase().includes(search)&&
      (!date||new Date(item.result.updatedAt).toLocaleDateString('sv-SE')===date))){
      const row=document.createElement('li'),name=document.createElement('div'),button=document.createElement('button');
      name.textContent=[code(task),statusLabel(task),task.result.actorName||task.result.actor,new Date(task.result.updatedAt).toLocaleString('zh-CN')].filter(Boolean).join(' · ');
      button.textContent='查看详情';button.onclick=handle(()=>openRecord(task));row.append(name,button);$('recordRows').append(row);
    }
    if(!$('recordRows').childElementCount){const row=document.createElement('li');row.textContent='没有符合条件的巡查记录。';$('recordRows').append(row);}
  }
  function orderPath(order){return 'workorders/'+id(order);}
  async function refresh(initialize=false){
    const order=$('order').value,version=++scopeVersion,plan=orders.find(item=>item.id===order);
    const ready=order?await request(orderPath(order)+'/tasks'+(initialize&&plan?.status!=='done'?'/initialize':''),
      {method:initialize&&plan?.status!=='done'?'POST':'GET'}):{tasks:[],total:0,done:0,abnormal:0,initialized:false};
    if(scopeVersion!==version)return;
    tasks=ready.tasks;
    $('orderMeta').textContent=plan?['计划日期 '+(plan.date||'未安排'),plan.sequence?'第 '+plan.sequence+' 次':'',plan.status==='done'?'已完工':''].filter(Boolean).join(' · '):'请选择一张计划工单';
    $('progress').textContent=order?(ready.initialized?'已巡查 '+ready.done+' / '+ready.total:'应检清单尚未初始化'):'未选工单';
    $('progressBar').max=Math.max(1,ready.total);$('progressBar').value=ready.done;
    $('patrolMetrics').replaceChildren();
    const pendingCount=pending.filter(entry=>order&&entry.path.startsWith(orderPath(order)+'/')).length;
    for(const [name,value] of [['应检设施',ready.total],['已巡查',ready.done],['未巡查',ready.total-ready.done],['异常设施',ready.abnormal],['待同步',pendingCount]]){
      const tile=document.createElement('div'),figure=document.createElement('strong'),label=document.createElement('span');
      figure.textContent=value;label.textContent=name;tile.append(figure,label);$('patrolMetrics').append(tile);
    }
    for(const [id,field] of [['typeFilter','type'],['zoneFilter','area']]){
      const names=new Set(tasks.map(task=>task.facility[field]).filter(Boolean));
      options($(id),[...names].map(name=>({id:name,name})),'全部');
    }
    if($('defenseFilter')&&defenseLine){
      const previous=$('defenseFilter').value;
      $('defenseFilter').replaceChildren(new Option('全部',''),...defenseLine.values.map(value=>new Option(defenseLine.labels[value],value)));
      if([...$('defenseFilter').options].some(option=>option.value===previous))$('defenseFilter').value=previous;
    }
    $('camera').disabled=false;
    const client=customers.find(row=>row.id===$('customer').value);
    const agreement=contracts.find(row=>row.id===$('contract').value);
    $('backToService').href='PCO现场施工服务工作单.html?'+new URLSearchParams({
      customer:client?.name||'',contract:agreement?.no||agreement?.name||''
    });
    renderTasks();
  }
  async function openRecord(task){
    const record=await request(orderPath($('order').value)+'/inspections/'+id(task.facilityId));
    renderInspectionHistory([{...record.result,workorder:{no:$('order').selectedOptions[0]?.textContent}},
      ...record.history.map(version=>({...version,historyVersion:version.version}))]);
  }
  function renderInspectionHistory(records){
    const host=$('recordDetail');host.replaceChildren();
    for(const version of records.filter(item=>item.status)){
      const title=document.createElement('h3');
      title.textContent=version.historyVersion?'历史版本 V'+version.historyVersion:version.workorder?.no||version.workorder?.name||'本次巡查';
      host.append(title);
      const values=[['服务日期',version.workorder?.date],
        ['实际巡查日期',version.observedOn||'—'],
        ['日期来源',version.dateSource?(version.dateSource+(version.dateUncertain?'（待核对）':'')):'—'],
        ['历史区域',version.historicalArea||version.context?.area||'—'],
        ['历史防线',version.historicalDefenseLineLabel||defenseText(version.context?.defenseLine,'当时未记录')],
        ['属性来源',version.contextSource||version.context?.source||'—'],
        ['核销',version.status],
        ['监测',Object.entries(version.counts||{}).map(([key,value])=>key+' '+value).join('、')],
        ['处理',version.action],['耗材',Object.entries(version.materials||{}).map(([key,value])=>{
          if(key!=='bait')return key+' '+value;
          const grams=dictionary.baitGrams(value,version.materialUnits?.bait);
          const product=version.materialProducts?.bait?.name;
          return (product||'鼠饵')+' '+(grams===null?value+'（单位待核对）':grams+' g');
        }).join('、')],
        ['历史鼠饵原值',version.legacyBait?version.legacyBait.value+'（单位待核对）':''],['备注',version.note],['人员',version.actorName||version.actor],
        ['首次保存',version.firstSavedAt&&new Date(version.firstSavedAt).toLocaleString('zh-CN')],
        ['最后修改',version.updatedAt&&new Date(version.updatedAt).toLocaleString('zh-CN')]];
      for(const [label,value] of values){const line=document.createElement('p');line.textContent=label+' · '+(value||'—');host.append(line);}
      for(const file of version.photoIds||[]){const img=document.createElement('img');img.src='/api/files/'+id(file)+'?inline=1';img.alt='巡查照片';host.append(img);}
    }
    if(!host.childElementCount)host.textContent='暂无巡查历史';
    $('facilityChoice').close();
    if(!$('recordDialog').open)$('recordDialog').showModal();
  }
  function draftKey(path){return 'draft:'+user.id+':'+path;}
  function saveDraft(){
    if(!selected||!user||!$('inspectionDialog').open||submitting)return Promise.resolve();
    const context=selected,form=$('inspection');
    const fields=[...form.querySelectorAll('[data-count],[data-material]')].map(field=>[field.dataset.count||field.dataset.material,field.value]);
    const baitField=form.querySelector('[data-material=bait]');
    const values={status:form.elements.status.value,note:form.elements.note.value,fields,
      observedOn:form.elements.observedOn?.value||'',
      observedAt:(()=>{
        const day=form.elements.observedOn?.value||'';
        const stamp=context.draftStamp||'';
        const stampDay=stamp?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(stamp)):'';
        if(stamp&&stampDay===day)return stamp;
        return day===businessToday()?new Date().toISOString():'';
      })(),
      actions:[...form.querySelectorAll('[name=action]:checked')].map(field=>field.value),
      baitProduct:form.elements.baitProduct?.value||'',baitAuto:baitField?.dataset.auto||''};
    const key=draftKey(context.path),photos=[...form.elements.photos.files];
    draftWrites=draftWrites.catch(()=>{}).then(async()=>{
      const images=photos.length?await photoData(photos):context.draftPhotos||[];
      await queue('readwrite',store=>store.put({actor:user.id,draft:true,version:context.task.version,values,photos:images},key));
    });
    return draftWrites;
  }
  function numericField(name,value,unit='',step=1){
    const wrapper=document.createElement('label'),caption=document.createElement('span'),controls=document.createElement('span');
    caption.textContent=name+(unit?'（'+unit+'）':'');controls.className='s5-inline s5-quantity';
    const field=document.createElement('input');field.type='number';field.min=0;field.step=step;field.inputMode=step===1?'numeric':'decimal';field.value=value??'';
    field.setAttribute('aria-label',name);
    for(const [symbol,delta] of [['−',-1],['+',1]]){
      const button=document.createElement('button');button.type='button';button.textContent=symbol;
      button.setAttribute('aria-label',(delta>0?'增加':'减少')+name);
      button.onclick=()=>{field.value=Math.max(0,Number(field.value)+delta);field.dispatchEvent(new Event('input',{bubbles:true}));};
      controls.append(button);if(delta<0)controls.append(field);
    }
    wrapper.append(caption,controls);return {wrapper,field};
  }
  async function selectTask(task){
    const asset=await request('facilities/'+id(task.facilityId));
    if(asset.status==='retired'||asset.status==='inactive'||asset.active===false)throw new Error('设施已停用或撤除，只能查看历史');
    if(orders.find(row=>row.id===$('order').value)?.status==='done'){await openRecord(task);return;}
    const wo=$('order').value,path=orderPath(wo)+'/inspections/'+id(task.facilityId);
    const queued=pending.find(entry=>entry.path===path);
    if(queued){message('该设施有待同步记录，请先同步或处理冲突。');return;}
    selected={task,wo,path};
    const result=task.result||{},form=$('inspection'),config=dictionary.configuration(task.facility.type);
    const draft=await queue('readonly',store=>store.get(draftKey(path)));
    form.reset();$('inspectionMessage').textContent='';
    $('facility').textContent=[code(task),task.facility.type].filter(Boolean).join(' · ');
    const snapshotLine=defenseText(task.facility.defenseLine);
    const currentLine=defenseText(asset.defenseLine);
    const issueLink=$('issueFromFacility');
    if(issueLink){
      const query=new URLSearchParams({customerId:$('customer').value||'',contractId:$('contract').value||'',workorderId:wo||'',facilityId:task.facilityId||'',area:task.facility.area||'',create:'1'});
      issueLink.href='PCO问题整改管理.html?'+query;
    }
    $('inspectionContext').textContent=[$('customer').selectedOptions[0]?.textContent,$('contract').selectedOptions[0]?.textContent,
      $('order').selectedOptions[0]?.textContent,task.facility.area||'未标注区域','防线 '+currentLine,
      snapshotLine!==currentLine?('本工单初始化时 '+snapshotLine):'',user.username].filter(Boolean).join(' · ');
    if(form.elements.observedOn){
      form.elements.observedOn.value=result.observedOn||draft?.values?.observedOn||businessToday();
      form.elements.observedOn.readOnly=!!result.observedOn;
    }
    const correct=$('correctDate');
    if(correct){
      correct.hidden=!result.observedOn;
      correct.onclick=()=>{
        if(form.elements.observedOn)form.elements.observedOn.readOnly=false;
        $('inspectionMessage').textContent='更正已保存的巡查日期必须填写更正原因，提交后保留历史版本。';
      };
    }
    if(task.result)$('inspectionMessage').textContent='已恢复本次巡查记录。提交更正会保留历史版本。';
    form.elements.status.replaceChildren(...dictionary.statuses.map(value=>new Option(value,value)));
    form.elements.status.value=dictionary.normalize(result.status)||'已检查';
    form.elements.note.value=result.note||'';
    $('existingPhotos').textContent=result.photoIds?.length?'已保存 '+result.photoIds.length+' 张照片':'';
    $('inspectionCounts').replaceChildren();
    $('countsTitle').hidden=!config.fields.length;$('zeroCounts').hidden=config.fields.length<2;
    for(const name of config.fields){
      if(name==='盗食情况'){
        const label=document.createElement('label'),select=document.createElement('select');
        label.textContent=name;select.dataset.count=name;select.append(new Option('未录入',''),
          ...dictionary.bait.map(value=>new Option(dictionary.baitLabels?.[value]||value,value)));
        select.value=result.counts?.[name]??'';label.append(select);$('inspectionCounts').append(label);
      }else{
        const {wrapper,field}=numericField(name,result.counts?.[name]);
        field.dataset.count=name;$('inspectionCounts').append(wrapper);
      }
    }
    $('inspectionActions').replaceChildren();
    for(const action of config.actions){
      const label=document.createElement('label'),field=document.createElement('input');
      field.type='checkbox';field.name='action';field.value=action;field.checked=(result.actions||String(result.action||'').split('、')).includes(action);
      label.append(field,document.createTextNode(action));$('inspectionActions').append(label);
    }
    $('inspectionMaterials').replaceChildren();
    for(const [key,name,unit] of config.materials){
      const value=key==='bait'?dictionary.baitGrams(result.materials?.bait,result.materialUnits?.bait):result.materials?.[key];
      const {wrapper,field}=numericField('实际使用 · '+name,value,unit,unit==='g'?'any':1);
      if(key==='bait'&&result.materials?.bait!=null&&value===null){
        const note=document.createElement('small');note.textContent='历史值 '+result.materials.bait+'，单位待核对';wrapper.append(note);
      }

      field.dataset.material=key;$('inspectionMaterials').append(wrapper);
    }
    if(draft){
      if(draft.version===task.version){
        const remembered=new Map(draft.values.fields);
        form.elements.status.value=draft.values.status;form.elements.note.value=draft.values.note;
        for(const field of form.querySelectorAll('[data-count],[data-material]')){
          if(remembered.has(field.dataset.count||field.dataset.material))field.value=remembered.get(field.dataset.count||field.dataset.material);
        }
        for(const field of form.querySelectorAll('[name=action]'))field.checked=draft.values.actions.includes(field.value);
        selected.draftPhotos=draft.photos;
        if(draft.values.baitAuto) form.querySelector('[data-material=bait]')?.setAttribute('data-auto',draft.values.baitAuto);
        if(form.elements.observedOn&&draft.values.observedOn) form.elements.observedOn.value=draft.values.observedOn;
        selected.draftStamp=draft.values.observedAt||'';
        $('inspectionMessage').textContent='已恢复未提交草稿'+(draft.photos?.length?'及 '+draft.photos.length+' 张照片':'')+'。草稿尚未提交，设施仍显示待巡检。';
      }else $('inspectionMessage').textContent='共享记录有新版本。已保留旧草稿，请核对后填报。';
    }
    wireBait(form,result,draft);
    if(!$('inspectionDialog').open)$('inspectionDialog').showModal();
  }
  function baitDefaultGrams(){
    try{
      const raw=localStorage.getItem('simax_bait_default_grams');
      const value=Number(raw);
      if(raw&&Number.isFinite(value)&&value>0) return value;
    }catch{}
    return dictionary.baitDefaultGrams;
  }
  function contractBaitProducts(){
    const agreement=contracts.find(row=>row.id===$('contract').value);
    const drugs=[...(agreement?.drugs||[]),...(agreement?.meta?.drugs||[])];
    const seen=new Set();
    const matched=[];
    for(const drug of drugs){
      const name=String(drug?.n||drug?.name||'').trim();
      if(!dictionary.baitProducts.includes(name)||seen.has(name)) continue;
      seen.add(name);
      matched.push({id:'chem:'+name,name,source:'contract'});
    }
    return matched;
  }
  function wireBait(form,result,draft){
    const field=form.querySelector('[data-material=bait]');
    const host=$('inspectionMaterials');
    host.querySelector('[data-bait-product]')?.remove();
    if(!field) return;
    const replace=()=>[...form.querySelectorAll('[name=action]:checked')].some(item=>item.value==='更换诱饵'||item.value==='清洁并更换');
    const contractProducts=contractBaitProducts();
    const choices=contractProducts.length?contractProducts:dictionary.baitProducts.map(name=>({id:'chem:'+name,name,source:'manual'}));
    const box=document.createElement('label');
    box.dataset.baitProduct='1';
    const caption=document.createElement('span');
    caption.textContent=contractProducts.length?(contractProducts.length===1?'合同鼠饵':'请选择本次实际使用的合同鼠饵'):'合同未配置鼠饵，请确认实际使用药品';
    const select=document.createElement('select');
    select.name='baitProduct';
    if(contractProducts.length!==1) select.append(new Option('请选择鼠饵药品',''));
    for(const item of choices){
      const option=new Option(item.name,item.id);
      option.dataset.name=item.name;option.dataset.source=item.source;
      select.append(option);
    }
    const saved=result.materialProducts?.bait;
    const preferred=draft?.version===selected.task.version?draft.values.baitProduct:'';
    const initial=preferred||(saved?.name?('chem:'+saved.name):'')||(contractProducts.length===1?contractProducts[0].id:'');
    if([...select.options].some(option=>option.value===initial)) select.value=initial;
    const hint=document.createElement('small');
    hint.textContent='勾选更换诱饵后默认填入 '+baitDefaultGrams()+' g，可按实际用量修改。该数值只是录入默认值，不是产品标签剂量。';
    box.append(caption,select,hint);
    host.append(box);
    const show=()=>{box.hidden=!(replace()||field.value!=='');};
    const apply=()=>{
      if(replace()){
        if(field.value===''&&field.dataset.auto!=='manual'){
          field.value=String(baitDefaultGrams());
          field.dataset.auto='1';
        }
      }else if(field.dataset.auto==='1'){
        field.value='';
        field.dataset.auto='';
        if(contractProducts.length!==1) select.value='';
      }
      show();
    };
    field.addEventListener('input',()=>{if(field.dataset.auto==='1'&&field.value==='') field.dataset.auto='';});
    for(const item of form.querySelectorAll('[name=action]')) item.addEventListener('change',apply);
    if(saved?.auto) field.dataset.auto='1';
    if(draft?.version===selected.task.version&&draft.values.baitAuto) field.dataset.auto=draft.values.baitAuto;
    show();
  }
  async function locate(value=$('token').value){
    const raw=value.trim(),sequence=++lookupSequence;
    if(!raw)throw new Error('请扫描二维码或输入设施编号');
    let token=raw;
    if(raw.includes('://'))token=new URL(raw).searchParams.get('facility')||'';
    if(!token)throw new Error('二维码缺少有效设施标识');
    const manual=tasks.filter(item=>[code(item),item.facility.name].includes(raw));
    if(manual.length>1)throw new Error('编号重复，请使用设施二维码');
    const facility=manual[0]?await request('facilities/'+id(manual[0].facilityId)):await request('qr/'+id(token));
    if(sequence!==lookupSequence)return;
    stopCamera();
    if(!$('customer').value){$('customer').value=facility.customerId;refreshScope();}
    const task=tasks.find(item=>item.facilityId===facility.id);
    const done=orders.find(order=>order.id===$('order').value)?.status==='done';
    const retired=facility.active===false||['retired','inactive'].includes(facility.status);
    const rationale=retired?'设施已停用或撤除，仅可查看历史':facility.customerId!==$('customer').value?'设施不属于当前客户':
      !$('order').value?'请先选择客户、合同和计划工单':done?'当前工单已完工，仅可查看历史':
      !task?'设施不在当前工单的应检清单中':'';
    activeFacility={facility,task,order:$('order').value};
    $('facilityChoiceInfo').textContent=[facility.code||facility.name,facility.type,facility.area,defenseText(facility.defenseLine)].filter(Boolean).join(' · ');
    $('facilityChoiceStatus').textContent=rationale||(task?.result?'本次工单已有巡查记录，可打开同一条记录核对或更正。':'');
    $('facilityInspect').textContent=task?.result?'查看或更正本次记录':'填写新数据';
    $('facilityInspect').disabled=!!rationale;
    if(!$('facilityChoice').open)$('facilityChoice').showModal();
  }
  function stopCamera(){
    stream?.getTracks().forEach(track=>track.stop());stream=null;$('video').srcObject=null;
    if($('scanDialog').open)$('scanDialog').close();
  }
  function decodeImage(source,width,height,limit=1000){
    const scale=Math.min(1,limit/Math.max(width,height)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0,canvas.width,canvas.height);
    return canvas;
  }
  async function startCamera(){
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('局域网摄像头需手机信任的 HTTPS。可用相册识别或手动输入编号。');
    stopCamera();
    let detector;
    try{if(window.BarcodeDetector)detector=new BarcodeDetector({formats:['qr_code']});}catch{}
    const live=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing}},audio:false});
    stream=live;
    const video=$('video');video.srcObject=live;
    $('scanContext').textContent=[$('customer').selectedOptions[0]?.textContent,$('order').selectedOptions[0]?.textContent].join(' · ');
    $('scanDialog').showModal();
    try{await video.play();}catch(error){stopCamera();throw error;}
    const scan=async()=>{
      if(stream!==live)return;
      try{
        let value;
        if(detector)try{value=(await detector.detect(video))[0]?.rawValue;}catch{detector=null;}
        if(!value&&video.videoWidth&&window.jsQR){
          const canvas=decodeImage(video,video.videoWidth,video.videoHeight);
          value=window.jsQR(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height)?.data;
        }
        if(stream!==live)return;
        if(value){await locate(value);return;}
        setTimeout(scan,250);
      }catch(error){stopCamera();message(error.message);}
    };
    scan();
  }
  async function photoData(files){
    if(files.length>4)throw new Error('每次最多新增 4 张巡查照片');
    const photos=[];
    for(const file of files){
      if(file.size>20*1024*1024)throw new Error('单张原始照片不得超过 20 MB');
      const image=await createImageBitmap(file);
      try{photos.push(decodeImage(image,image.width,image.height,1400).toDataURL('image/jpeg',.8).split(',')[1]);}
      finally{image.close();}
    }
    return photos;
  }
  function showLogin(text='请登录后继续访问巡查。'){
    user=null;
    const returnTo='PCO共享巡查.html'+location.search;
    $('signedOut').hidden=false;$('session').hidden=true;$('sessionTools').hidden=true;
    $('loginLink').href='PCO工作台.html?returnTo='+encodeURIComponent(returnTo);
    message(text);
  }
  function permitPatrol(account){
    if(account.mustChangePassword)throw Object.assign(new Error('首次登录须修改初始密码。'),{status:403});
    if(account.role!=='admin'&&!account.modulePermissions.includes('facility'))throw Object.assign(new Error('尚未获得设施平面图模块权限。'),{status:403});
    return account;
  }
  $('inspection').onsubmit=handle(async event=>{
    if(submitting||!selected||selected.wo!==$('order').value)return;
    const form=event.target,task=selected.task,counts={},materials={};
    for(const field of form.querySelectorAll('[data-count]')){
      if(field.value!=='')counts[field.dataset.count]=field.tagName==='SELECT'?field.value:Number(field.value);
    }
    for(const field of form.querySelectorAll('[data-material]')){
      if(field.value!=='')materials[field.dataset.material]=Number(field.value);
    }
    const observedOn=form.elements.observedOn?.value||'';
    const dateCorrectionReason=form.elements.dateCorrectionReason?.value?.trim()||'';
    if(task.result?.observedOn&&observedOn&&observedOn!==task.result.observedOn&&!dateCorrectionReason)
      throw new Error('实际巡查日期已锁定。如需更正，请填写更正原因');
    const data={version:task.version,status:form.elements.status.value,actions:[...form.querySelectorAll('[name=action]:checked')].map(field=>field.value),
      note:form.elements.note.value,counts,materials,materialUnits:materials.bait!==undefined?{bait:'g'}:{},photoIds:task.result?.photoIds||[],
      observedOn:observedOn||businessToday()};
    if(dateCorrectionReason)data.dateCorrectionReason=dateCorrectionReason;
    if(!task.result){
      const stamp=selected.draftStamp;
      const stampDay=stamp?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(stamp)):'';
      if(stamp&&stampDay===observedOn)data.observedAt=stamp;
      else if(observedOn===businessToday())data.observedAt=new Date().toISOString();
    }
    const replacing=data.actions.some(action=>action==='更换诱饵'||action==='清洁并更换');
    if(materials.bait!==undefined&&replacing){
      const chosen=form.elements.baitProduct?.selectedOptions?.[0];
      const name=chosen?.dataset.name||'';
      if(!name) throw new Error('请确认实际使用的鼠饵药品');
      data.materialProducts={bait:{id:form.elements.baitProduct.value,name,source:chosen.dataset.source||'manual',auto:form.querySelector('[data-material=bait]')?.dataset.auto==='1'}};
    }
    const error=dictionary.validate(task.facility.type,data);
    if(error)throw new Error(error);
    submitting=true;
    const actions=[...form.querySelectorAll('button')];actions.forEach(button=>button.disabled=true);
    try{
      const entry={key:requestKey(),actor:user.id,path:selected.path,customerId:$('customer').value,data,
        orderLabel:$('order').selectedOptions[0]?.textContent,facilityLabel:code(task),photos:form.elements.photos.files.length?await photoData(form.elements.photos.files):selected.draftPhotos||[]};
      try{await send(entry);message('巡查记录已保存。');}
      catch(error){
        if(error.status)throw error;
        await queue('readwrite',store=>store.put(entry,entry.key));await readPending();
        message('网络中断，巡查及照片已存入本机待同步队列。');
      }
      await draftWrites.catch(()=>{});await queue('readwrite',store=>store.delete(draftKey(selected.path)));
      $('inspectionDialog').close();
      if(event.submitter?.value==='next'){$('token').value='';$('camera').focus();}
      if(navigator.onLine)await refresh();
    }finally{submitting=false;actions.forEach(button=>button.disabled=false);}
  });
  async function sync(updateScope=false){
    if(!user||running||document.hidden)return;
    running=true;
    try{
      const account=await request('me');
      try{user=permitPatrol(account);}
      catch(error){stopCamera();$('inspectionDialog').close();showLogin(error.message);return;}
      if(updateScope)await load();
      await flush();await refresh();
    }finally{running=false;}
  }
  async function signedIn(){
    user=permitPatrol(await request('me'));
    $('identity').textContent=user.username+' · '+(user.role==='admin'?'管理员':'巡查员');
    $('signedOut').hidden=true;$('session').hidden=false;$('sessionTools').hidden=false;$('manageTab').hidden=user.role!=='admin';
    message('');await load();await readPending();
    const initial=orders.find(order=>order.id===query.get('order'));
    if(initial){const contract=contracts.find(row=>row.id===initial.contractId);
      if(contract){$('customer').value=contract.customerId;refreshScope();$('contract').value=contract.id;refreshScope();$('order').value=initial.id;}}
    if(query.has('facility'))$('token').value=query.get('facility');
    await refresh(!!initial);
    if(query.has('facility'))await locate();
    if(user.role==='admin'){
      $('testTools').hidden=!(await request('status')).testMode;
      if(query.get('section')==='manage')$('manageTab').click();
    }
  }
  for(const button of document.querySelectorAll('[data-section]'))button.onclick=handle(async()=>{
    if(button.dataset.section==='manage'&&user?.role!=='admin')return;
    for(const item of document.querySelectorAll('[data-section]')){
      const active=item===button;item.setAttribute('aria-pressed',String(active));$(item.dataset.section).hidden=!active;
    }
  });
  function adminChoices(title,rows,selected,save,locked=new Set()){
    $('patrolAdminTitle').textContent=title;
    const host=$('patrolAdminBody');host.replaceChildren();
    const form=document.createElement('form'),items=document.createElement('div'),status=document.createElement('p');
    items.className='s5-checks';
    for(const row of rows){
      const label=document.createElement('label'),box=document.createElement('input');
      box.type='checkbox';box.value=row.id;box.checked=selected.includes(row.id);box.disabled=locked.has(row.id);
      label.append(box,document.createTextNode([row.code||row.name,row.type,row.area].filter(Boolean).join(' · ')));items.append(label);
    }
    status.setAttribute('role','status');
    const submit=document.createElement('button');submit.textContent='保存已核对的范围';submit.className='s5-primary';
    form.append(items,submit,status);host.append(form);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(!confirm('确认保存当前所选范围？'))return;
      submit.disabled=true;
      try{await save([...form.querySelectorAll('input:checked')].map(box=>box.value));$('patrolAdminDialog').close();message('范围已更新。');}
      catch(error){status.textContent=error.message;}finally{submit.disabled=false;}
    };
    $('patrolAdminDialog').showModal();
  }
  $('closePatrolAdmin').onclick=()=>$('patrolAdminDialog').close();
  $('editContractScope').onclick=handle(async()=>{
    const contract=contracts.find(row=>row.id===$('contract').value);
    if(!contract)throw new Error('请先选择合同');
    const assets=(await request('facilities')).filter(row=>row.customerId===contract.customerId&&!['inactive','retired'].includes(row.status));
    adminChoices('合同设施范围 · '+(contract.no||contract.name),assets,contract.facilityIds||assets.map(row=>row.id),async values=>{
      await request('contracts/'+id(contract.id),{method:'PUT',data:{...contract,facilityIds:values}});await load();
    });
  });
  $('editTaskScope').onclick=handle(async()=>{
    const order=$('order').value,plan=orders.find(row=>row.id===order);
    if(!plan||plan.status==='done')throw new Error('请选择未完工的计划工单');
    const path=orderPath(order)+'/tasks';
    const current=await request(path+'/initialize',{method:'POST'});
    const assets=(await request('facilities')).filter(row=>row.customerId===$('customer').value&&(!['inactive','retired'].includes(row.status)||current.tasks.some(task=>task.facilityId===row.id)));
    const present=current.tasks.map(task=>task.facilityId);
    const locked=new Set(current.tasks.filter(task=>task.result).map(task=>task.facilityId));
    adminChoices('应检设施 · '+(plan.no||plan.name),assets,present,async values=>{
      await request(path,{method:'PUT',data:{facilityIds:values,previousIds:present}});
      await refresh();
    },locked);
  });
  $('logout').onclick=handle(async()=>{await request('logout',{method:'POST'});location.reload();});
  for(const name of ['customer','contract','order'])$(name).onchange=handle(async()=>{
    selected=null;activeFacility=null;++lookupSequence;stopCamera();refreshScope();await refresh(name==='order');
    if($('order').value&&$('token').value.trim())await locate();
  });
  $('refresh').onclick=$('retryPending').onclick=handle(()=>sync(true));
  $('locate').onclick=handle(()=>locate());
  $('camera').onclick=handle(startCamera);
  $('changeCamera').onclick=handle(()=>{facing=facing==='environment'?'user':'environment';return startCamera();});
  $('closeScan').onclick=stopCamera;$('scanDialog').oncancel=stopCamera;
  $('manualScan').onclick=()=>{stopCamera();$('token').focus();};
  $('scanImage').onchange=handle(async event=>{
    const file=event.target.files[0];event.target.value='';if(!file)return;
    const image=await createImageBitmap(file);
    try{
      const canvas=decodeImage(image,image.width,image.height,1400);
      const value=window.jsQR?.(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height)?.data;
      if(!value)throw new Error('未识别到二维码，请选用清晰图片');
      await locate(value);
    }finally{image.close();}
  });
  $('closeFacilityChoice').onclick=()=>$('facilityChoice').close();
  $('facilityHistory').onclick=handle(async()=>{
    if(!activeFacility)return;
    renderInspectionHistory(await request('facilities/'+id(activeFacility.facility.id)+'/history'));
  });
  $('facilityInspect').onclick=handle(async()=>{
    if(!activeFacility?.task||activeFacility.order!==$('order').value)return;
    $('facilityChoice').close();await selectTask(activeFacility.task);
  });
  $('inspection').oninput=()=>saveDraft().catch(error=>{$('inspectionMessage').textContent='草稿保存失败 · '+error.message;});
  $('zeroCounts').onclick=handle(async()=>{
    $('inspectionCounts').querySelectorAll('input').forEach(field=>field.value='0');await saveDraft();
  });
  const closeInspection=handle(async()=>{
    if(!submitting){await saveDraft();$('inspectionDialog').close();}
  });
  for(const name of ['cancelInspection','closeInspection'])$(name).onclick=closeInspection;
  $('inspectionDialog').oncancel=closeInspection;
  $('recordDialog').querySelector('button').onclick=()=>$('recordDialog').close();
  for(const name of ['taskFilter','typeFilter','zoneFilter','defenseFilter','taskSearch'])$(name)?.addEventListener('input',renderTasks);
  $('recordSearch').oninput=$('recordDate').oninput=renderRecords;
  $('create').onsubmit=handle(async event=>{
    const {kind,name}=Object.fromEntries(new FormData(event.target));
    await request(kind,{method:'POST',data:{name,customerId:$('customer').value,contractId:$('contract').value}});
    await load();await refresh();
  });
  $('assign').onclick=handle(async()=>{
    const facilities=await request('facilities');
    await request(orderPath($('order').value)+'/tasks',{method:'POST',data:{facilityIds:facilities.filter(row=>row.customerId===$('customer').value).map(row=>row.id)}});
    await refresh();
  });
  $('legacyExport').onclick=handle(async()=>{
    const result=await SimaxMigration.exportBackup();message('已导出 '+result.records+' 组业务记录及 '+result.archive+' 条 PDF 档案');
  });
  $('legacyStage').onclick=handle(async()=>{
    const file=$('legacyFile').files[0];if(!file)throw new Error('请选择备份文件');
    const result=await SimaxMigration.stage(file);message('待核对记录 '+result.staged+'，跳过重复 '+result.duplicates);
  });
  $('closeLegacyReview').onclick=()=>$('legacyReviewDialog').close();
  $('legacyReview').onclick=handle(async()=>{
    const parent=$('legacyReviewRows');
    parent.textContent='正在读取待核对记录…';
    if(!$('legacyReviewDialog').open)$('legacyReviewDialog').showModal();
    const rows=await request('legacy-import');
    parent.replaceChildren();
    const supported=new Set(['pco_customers_v1','pco_service_units_v1','pco_contract_v1','pco_plan_facility_v1','pco_workorders_v1','pco_workorders_by_contract_v1']);
    for(const staged of rows){
      const group=document.createElement('details'),heading=document.createElement('summary');
      const key=staged.source.split(':')[0];
      const planArchive=key==='pco_workorders_by_contract_v1';
      const isPlan=planArchive||key==='pco_workorders_v1';
      const entries=planArchive?Object.values(staged.data||{}).flatMap(plan=>plan.wos||[]):
        isPlan&&Array.isArray(staged.data?.wos)?staged.data.wos:Array.isArray(staged.data)?staged.data:[staged.data];
      heading.textContent=staged.source+' · '+entries.length+' 项';
      group.append(heading);parent.append(group);
      entries.forEach((record,index)=>{
        const row=document.createElement('section');row.className='s5-card';
        const label=document.createElement('p');
        label.textContent=record?.name||record?.no||record?.meta?.cNo||record?.record?.meta?.orderNo||'记录 '+(index+1);
        row.append(label);group.append(row);
        if(staged.resolved?.[index]){row.append('已核对 · '+staged.resolved[index].id);return;}
        if(!supported.has(key)){row.append('需要核对业务关联和附件，已保留原始备份。');return;}
        const customer=document.createElement('select');
        customer.setAttribute('aria-label','核对客户归属');
        options(customer,customers,'请选择已核对客户');
        if(key==='pco_contract_v1'||key==='pco_plan_facility_v1')row.append(customer);
        const contract=document.createElement('select');
        if(isPlan){
          contract.setAttribute('aria-label','核对合同归属');
          options(contract,contracts.map(row=>({...row,name:(row.no||row.name)+' · '+(customers.find(client=>client.id===row.customerId)?.name||'')})),'请选择已核对合同');
          row.append(contract);
        }
        const linked=document.createElement('input');linked.placeholder='已核对的现有档案 ID（可选）';
        linked.setAttribute('aria-label','现有档案 ID');
        const submit=document.createElement('button'),status=document.createElement('p');
        status.setAttribute('role','status');
        submit.textContent='确认导入';
        submit.onclick=async()=>{
          if(!confirm('确认所选档案及归属正确？'))return;
          try{
            const value=await request('legacy-import/'+id(staged.id)+'/resolve',{method:'POST',
              data:{index,customerId:customer.value,contractId:contract.value,existingId:linked.value.trim(),linkExisting:!!linked.value.trim()}});
            status.textContent='已核对 · '+value.name+' · '+value.id;submit.disabled=true;
          }catch(error){status.textContent=error.message;}
        };
        row.append(linked,submit,status);
      });
    }
    if(!rows.length)parent.textContent='暂无待核对数据。';
  });
  window.addEventListener('online',handle(()=>sync(true)));
  window.addEventListener('focus',handle(()=>sync(true)));
  window.addEventListener('pagehide',stopCamera);
  setInterval(handle(()=>sync()),4000);
  signedIn().catch(error=>{if(error.status===401)showLogin();else showLogin(error.status===403?error.message:'共享服务暂时不可用，请检查服务器连接后重试。');});
})();
