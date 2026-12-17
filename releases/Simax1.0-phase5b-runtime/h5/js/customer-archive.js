(function(root){
  'use strict';
  function esc(value){
    return String(value==null?'':value).replace(/[&<>"']/g,ch=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[ch]));
  }
  function fileCell(file){
    if(!file||file.status==='missing'||!file.preview) return '<span class="ca-miss">'+(esc(file?.label||'尚未归档'))+'</span>';
    const href='/api/files/'+encodeURIComponent(file.fileId)+'?inline=1';
    const down='/api/files/'+encodeURIComponent(file.fileId);
    return esc(file.role||'文件')+' · '+(file.type||'')+' · '+(file.bytes||0)+'B · '+esc(file.label)
      +' <a href="'+href+'" target="_blank" rel="noopener">预览</a>'
      +' <a href="'+down+'" download>下载</a>';
  }
  function filesBlock(files){
    if(!files||!files.length) return '<p class="ca-miss">尚未归档正式文件</p>';
    return '<ul class="ca-files">'+files.map(file=>'<li>'+fileCell(file)+'</li>').join('')+'</ul>';
  }
  function table(headers,rows){
    if(!rows.length) return '<p class="ca-empty">暂无共享正式记录</p>';
    return '<div class="ca-scroll"><table class="ca-table"><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')
      +'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')
      +'</tbody></table></div>';
  }
  function recordRow(item,extra){
    return [
      esc(item.name||item.no||item.id),
      esc(item.no||'—'),
      'V'+item.version+(item.current===false?' 历史':' 当前'),
      esc(item.status||'—'),
      esc(item.updatedAt||item.createdAt||'—'),
      esc(item.actorName||'未知'),
      esc(item.fileStatus||'—'),
      extra||filesBlock(item.files),
    ];
  }
  function section(title,html){
    return '<details class="ca-block" open><summary>'+esc(title)+'</summary><div class="ca-body">'+html+'</div></details>';
  }
  async function request(path){
    return root.SimaxShared.request(path);
  }
  function renderArchive(data,host){
    const s=data.summary||{},c=data.customer||{};
    const unit=data.modules?.unit||{};
    const f=data.finance||{};
    const financeKpis=f.hidden?['财务 权限保护']:
      ['财务范围 '+(f.scope==='contract'?'所选合同':'全部合同'),
       '合同金额 '+(f.contractAmount==null?'—':f.contractAmount),
       '已开票 '+(f.invoiced==null?'—':f.invoiced),
       '已回款 '+(f.paid==null?'—':f.paid),
       '未回款 '+(f.unpaid==null?'—':f.unpaid),
       '逾期 '+(f.overdue==null?'—':f.overdue)];
    host.innerHTML=
      '<div class="ca-kpis">'
      +['客户 '+ (c.name||'—'),'乙方 '+(c.serviceUnitName||unit.name||unit.reason||'未关联'),
        '有效合同 '+(s.contracts||0),'计划工单 '+(s.workorders||0),'已完成 '+(s.done||0),
        '未完成 '+(s.open||0),'在用设施 '+(s.facilities||0),'最近服务 '+(s.lastService||'—'),
        '正式报告 '+(s.reports||0)].concat(financeKpis).map(text=>'<div class="ca-kpi">'+esc(text)+'</div>').join('')
      +'</div>'
      +section('客户档案及乙方', '<p>'+esc(c.name||'')+' · '+esc(c.addr||'—')+' · '+esc(c.contact||'—')+'</p><p>'+(unit.missing?esc(unit.reason):esc((unit.name||'')+' '+ (unit.qualificationNo||'')))+'</p>')
      +section('勘察风控', table(['名称','编号','版本','状态','时间','人员','文件','附件'], (data.modules.surveys||[]).map(item=>recordRow(item))))
      +section('报价测算', table(['名称','编号','版本','状态','时间','人员','文件','附件'], (data.modules.quotes||[]).map(item=>recordRow(item))))
      +section('技术方案', table(['名称','编号','版本','状态','时间','人员','文件','附件'], (data.modules.proposals||[]).map(item=>recordRow(item))))
      +section('合同签订', table(['名称','编号','版本','状态','时间','人员','文件','附件'], (data.modules.contracts||[]).map(item=>{
        const open='<button type="button" data-ca-trace="contracts/'+esc(item.id)+'">查看来源链</button>';
        return recordRow(item,open+' '+filesBlock(item.files));
      })))
      +section('计划工单', table(['名称','编号','版本','状态','时间','人员','文件','操作'], (data.modules.workorders||[]).map(item=>{
        const open='<button type="button" data-ca-trace="workorders/'+esc(item.id)+'">下游档案</button>';
        return recordRow(item,open);
      })))
      +section('设施平面图及资产', table(['名称','编号','版本','状态','时间','人员','文件','附件'], (data.modules.drawings||[]).concat(data.modules.facilities||[]).map(item=>recordRow(item))))
      +section('现场施工及巡查', table(['名称','编号','版本','状态','时间','人员','文件','附件'],
        (data.modules.services||[]).concat(data.modules.inspections||[]).map(item=>recordRow(item))))
      +section('服务报告', table(['名称','编号','版本','状态','时间','人员','文件','操作'], (data.modules.reports||[]).map(item=>{
        const open='<button type="button" data-ca-trace="reports/'+esc(item.id)+'">报告来源</button>';
        return recordRow(item,open+' '+filesBlock(item.files));
      })))
      +section('开票及应收概况', table(['名称','编号','版本','状态','时间','人员','文件','附件'], (data.modules.receivables||[]).map(item=>recordRow(item))))
      +section('发票记录', table(['名称','编号','版本','状态','时间','人员','文件','附件'], (data.modules.invoices||[]).map(item=>recordRow(item))))
      +section('回款记录', table(['名称','编号','版本','状态','时间','人员','文件','附件'], (data.modules.payments||[]).map(item=>recordRow(item))));
  }
  function renderTrace(kind,data,box){
    if(kind==='contracts'){
      const link=item=>item.missing?'<p class="ca-miss">'+esc(item.reason||'历史来源未记录')+'</p>'
        :'<p>'+esc(item.record?.name||item.id)+' · 引用版本 V'+esc(item.version)+'</p>'+filesBlock(item.files);
      box.innerHTML='<h3>合同上游来源</h3>'
        +'<p>客户 '+esc(data.customer?.name)+'（快照 '+esc(data.customer?.snapshot?.name||'—')+'）</p>'
        +'<p>乙方快照 '+esc(data.unit?.snapshot?.name||data.unit?.reason||'未记录')+' · 资质 '+esc(data.unit?.snapshot?.license||'—')+'</p>'
        +'<h4>勘察</h4>'+link(data.survey)
        +'<h4>报价</h4>'+link(data.quote)
        +'<h4>技术方案</h4>'+link(data.proposal)
        +'<h4>签署文件</h4><p>'+fileCell(data.signedFile)+'</p>';
      return;
    }
    if(kind==='workorders'){
      const tasks=data.tasks||[];
      box.innerHTML='<h3>工单下游档案</h3>'
        +'<p>客户 '+esc(data.customerId)+' · 合同 '+esc(data.contractId)+' · 冻结版本 '+esc(data.contractVersionId||'未记录')+'</p>'
        +'<p>计划日期 '+esc(data.plannedDate||'—')+' · 实际服务 '+esc(data.actualDate||'—')+'</p>'
        +table(['设施','类型','巡查状态','版本','数量','物料'], tasks.map(task=>[
          esc(task.code||task.facilityId),esc(task.type||'—'),esc(task.status||'未巡查'),String(task.version||0),
          esc(JSON.stringify(task.counts||{})),esc(JSON.stringify(task.materials||{}))
        ]))
        +(data.archive?('<p>当前施工 PDF：'+fileCell(data.archive.currentFile)+'</p>'+filesBlock(data.archive.files)):'<p class="ca-miss">尚未正式施工归档</p>')
        +section('施工修订历史', table(['版本','时间','原因','文件'], (data.history||[]).map(item=>[
          String(item.version),esc(item.updatedAt||'—'),esc(item.reason||'—'),fileCell(item.file)
        ])));
      return;
    }
    box.innerHTML='<h3>服务报告来源</h3>'
      +'<p>区间 '+esc(data.from)+' 至 '+esc(data.to)+' · 合同 '+esc(data.contractId||'全部')+'</p>'
      +'<p>统计 '+esc(JSON.stringify(data.stats||{}))+'</p>'
      +'<p>报告 PDF：'+fileCell(data.pdf)+'</p>'
      +table(['施工记录','版本','日期','PDF'], (data.sources||[]).map(item=>[
        esc(item.id),String(item.version||'—'),esc(item.date||'—'),
        item.missing?'<span class="ca-miss">'+esc(item.reason||'缺失')+'</span>':fileCell(item.file)
      ]))
      +section('报告历史版本', table(['版本','时间','人员','PDF'], (data.history||[]).map(item=>[
        String(item.version),esc(item.updatedAt||'—'),esc(item.updatedBy||'—'),esc(item.pdfFileId||'尚未归档')
      ])));
  }
  async function loadArchive(host,filters){
    const params=new URLSearchParams();
    for(const [key,value] of Object.entries(filters||{})) if(value) params.set(key,value);
    host.innerHTML='<p class="ca-tip">正在读取共享业务档案…</p>';
    try{
      const data=await request('customer-archive?'+params);
      renderArchive(data,host);
      const timeline=await request('business-timeline?customerId='+encodeURIComponent(filters.customerId));
      host.insertAdjacentHTML('beforeend', section('业务时间线', table(['时间','人员','操作','对象','版本'],
        (timeline||[]).map(item=>[esc(item.at),esc(item.actorName),esc(item.label),esc(item.kind||item.target),esc(item.version||'—')]))));
      const history=await request('business-history?customerId='+encodeURIComponent(filters.customerId)+(filters.kind?'&kind='+encodeURIComponent(filters.kind):'')+(filters.contractId?'&contractId='+encodeURIComponent(filters.contractId):''));
      host.insertAdjacentHTML('beforeend', section('统一历史版本', table(['名称','客户合同','版本','状态','时间','人员','文件'],
        (history||[]).slice(0,80).map(item=>[
          esc(item.name||item.no||item.id),esc(item.contractId||'—'),
          (item.current===false?'历史 ':'当前 ')+'V'+item.version,esc(item.status||'—'),
          esc(item.updatedAt||'—'),esc(item.actorName||'未知'),esc(item.fileStatus||'—')
        ]))));
    }catch(error){
      host.innerHTML='<p class="ca-miss">无法读取完整业务档案：'+esc(error.message)+'</p>';
    }
  }
  function bind(host,traceBox){
    host.addEventListener('click',async event=>{
      const button=event.target.closest('[data-ca-trace]');
      if(!button||!traceBox) return;
      const path=button.getAttribute('data-ca-trace');
      traceBox.innerHTML='<p class="ca-tip">正在读取业务来源…</p>';
      try{
        const data=await request(path+'/trace');
        renderTrace(path.split('/')[0],data,traceBox);
        traceBox.scrollIntoView({block:'nearest'});
      }catch(error){traceBox.innerHTML='<p class="ca-miss">'+esc(error.message)+'</p>';}
    });
  }
  function mount(options){
    const rootEl=typeof options.root==='string'?document.getElementById(options.root):options.root;
    const customerSel=document.getElementById(options.customer);
    const contractSel=document.getElementById(options.contract);
    const fromEl=document.getElementById(options.from);
    const toEl=document.getElementById(options.to);
    const kindEl=document.getElementById(options.kind);
    const statusEl=document.getElementById(options.status);
    const result=document.getElementById(options.result);
    const trace=document.getElementById(options.trace);
    if(!rootEl||!result) return;
    bind(result,trace);
    async function refreshCustomers(){
      if(!customerSel) return;
      try{
        const rows=await request('customers');
        const current=customerSel.value;
        customerSel.replaceChildren(new Option('请选择客户',''),...rows.map(row=>new Option(row.name,row.id)));
        if(current&&[...customerSel.options].some(option=>option.value===current)) customerSel.value=current;
      }catch{}
    }
    async function refreshContracts(){
      if(!contractSel||!customerSel?.value) {if(contractSel) contractSel.replaceChildren(new Option('全部合同',''));return;}
      try{
        const rows=(await request('contracts?customerId='+encodeURIComponent(customerSel.value)))
          .filter(row=>row.customerId===customerSel.value);
        const current=contractSel.value;
        contractSel.replaceChildren(new Option('全部合同',''),...rows.map(row=>new Option(row.no||row.name,row.id)));
        if(current&&[...contractSel.options].some(option=>option.value===current)) contractSel.value=current;
      }catch{}
    }
    async function run(){
      await refreshCustomers();
      if(!customerSel?.value){result.innerHTML='<p class="ca-tip">请选择客户后查询共享正式档案。</p>';return;}
      await refreshContracts();
      await loadArchive(result,{
        customerId:customerSel.value,contractId:contractSel?.value||'',from:fromEl?.value||'',to:toEl?.value||'',
        kind:kindEl?.value||'',status:statusEl?.value||'',
      });
    }
    customerSel?.addEventListener('change',async()=>{await refreshContracts();run();});
    for(const el of [contractSel,fromEl,toEl,kindEl,statusEl]) el?.addEventListener('change',run);
    document.getElementById(options.button)?.addEventListener('click',run);
    refreshCustomers().then(refreshContracts);
    return {run,refreshCustomers,load:async customerId=>{
      await refreshCustomers();
      if(customerSel) customerSel.value=customerId;
      await refreshContracts();
      await run();
    }};
  }
  const css='.ca-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin:10px 0}'
    +'.ca-kpi{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;font-size:12.5px}'
    +'.ca-block{background:#fff;border:1px solid #e2e8f0;border-radius:10px;margin:10px 0;padding:0 12px}'
    +'.ca-block>summary{cursor:pointer;font-weight:650;color:#1f3b63;padding:10px 0}'
    +'.ca-table{width:100%;border-collapse:collapse;font-size:12.5px}.ca-table th,.ca-table td{border-bottom:1px solid #eef2f6;padding:7px 6px;text-align:left;vertical-align:top}'
    +'.ca-scroll{overflow-x:auto}.ca-miss{color:#b45309}.ca-empty,.ca-tip{color:#64748b;font-size:13px}'
    +'.ca-files{margin:0;padding-left:18px;font-size:12px}.ca-body button{margin:0 6px 6px 0;padding:6px 10px;border:0;border-radius:7px;background:#0f766e;color:#fff}';
  if(!document.getElementById('ca-archive-style')){
    const style=document.createElement('style');style.id='ca-archive-style';style.textContent=css;document.head.append(style);
  }
  root.SimaxCustomerArchive={mount,loadArchive,renderArchive};
})(window);
