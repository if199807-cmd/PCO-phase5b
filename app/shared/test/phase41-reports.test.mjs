import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';
import {setMailTransportForTest} from '../mail-service.mjs';
import {buildReportPdf,inspectReportFont} from '../pdf-report.mjs';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const counts=extra=>({苍蝇:0,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0,...extra});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

test('phase 4.1 report permissions, versions, charts and pdf',async t=>{
  const page=readFileSync(new URL('../../h5/PCO专业服务报告.html',import.meta.url),'utf8');
  assert.doesNotMatch(page,/acknowledge-suggested/);
  assert.match(page,/切换客户会清除当前报告/);
  assert.match(page,/internal-candidate/);
  assert.match(page,/omit-pending/);
  assert.match(page,/id="monitor"/);
  assert.match(page,/id="cause"/);
  assert.match(page,/id="plan"/);

  const dir=mkdtempSync(join(tmpdir(),'simax-phase41-'));
  process.env.SIMAX_ADMIN_USER='phase41-admin';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  process.env.SIMAX_MAIL_MODE='mock';
  const backend=sharedBackend(dir);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{
    setMailTransportForTest(null);
    delete process.env.SIMAX_MAIL_MODE;
    delete process.env.SIMAX_SMTP_HOST;
    delete process.env.SIMAX_SMTP_USER;
    delete process.env.SIMAX_SMTP_PASSWORD;
    delete process.env.SIMAX_MAIL_TEST_RECIPIENT;
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    server.close();
    try{backend.db.close();}catch{}
    try{rmSync(dir,{recursive:true,force:true,maxRetries:2});}catch{}
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  async function call(method,path,data,cookie,headers={}){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',Connection:'close',...headers,Cookie:cookie||''},
      body:data===undefined?undefined:JSON.stringify(data)});
    const value=await response.json().catch(()=>({}));
    return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function ok(method,path,data,cookie,headers){
    const reply=await call(method,path,data,cookie,headers);
    assert.ok(reply.status<300,method+' '+path+' '+reply.status+' '+JSON.stringify(reply.value));
    return reply.value;
  }
  async function publish(customerId,id,points){
    return ok('PUT','drawings/'+id+'/publish',{customerId,name:id,document:{points},points},admin,{'Idempotency-Key':randomUUID()});
  }
  async function inspect(contractId,name,date,rows){
    const order=await ok('POST','workorders',{contractId,name,date},admin);
    await ok('POST','workorders/'+order.id+'/tasks/initialize',undefined,admin);
    for(const row of rows){
      await ok('PUT','workorders/'+order.id+'/inspections/'+row.facilityId,{
        status:row.status||'已检查',counts:row.counts,observedOn:row.observedOn||date,
      },admin,{'Idempotency-Key':randomUUID()});
    }
    return order;
  }
  async function finish(customerId,contractId,order,date){
    const tasks=await ok('GET','workorders/'+order.id+'/tasks',undefined,admin);
    const sig=await ok('POST','files',{customerId,type:'image/png',base64:png},admin);
    const pdf=await ok('POST','files',{customerId,type:'application/pdf',base64:Buffer.from('%PDF-1.4\n'+order.id+'\n%%EOF\n').toString('base64')},admin);
    await ok('POST','workorders/'+order.id+'/archive',{
      fileId:pdf.id,
      inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
      signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
      details:{meta:{workorderNo:order.no||order.name,date,customerId,contractId},devices:[]},
    },admin);
  }
  async function user(username,customerIds,modules,actions){
    const initial=randomUUID();
    await ok('POST','users',{username,password:initial,confirmPassword:initial,customerIds,modulePermissions:modules,actionPermissions:actions},admin);
    const first=await call('POST','login',{username,password:initial});
    const next=randomUUID();
    await ok('POST','password',{currentPassword:initial,password:next,confirmPassword:next},first.cookie);
    return (await call('POST','login',{username,password:next})).cookie;
  }
  const admin=(await call('POST','login',{username:'phase41-admin',password})).cookie;
  const font=await ok('GET','service-reports/font-check',undefined,admin);
  assert.equal(font.ok,true);
  assert.equal(font.format,'ttf');

  const customerA=await ok('POST','customers',{name:'客户甲',email:'a@example.com'},admin);
  const customerB=await ok('POST','customers',{name:'客户乙',email:'b@example.com'},admin);
  const contractB=await ok('POST','contracts',{customerId:customerB.id,name:'乙合同'},admin);
  const lampB=(await publish(customerB.id,'p41-b',[{id:'b1',code:'B-1',type:'灭蝇灯',defenseLine:'outer',area:'库',site:'厂',building:'楼',floor:'1'}])).facilities[0];
  const orderB=await inspect(contractB.id,'WO-B','2026-11-05',[{facilityId:lampB.id,counts:counts({苍蝇:3})}]);
  await finish(customerB.id,contractB.id,orderB,'2026-11-05');
  const reportB=await ok('POST','service-reports',{customerId:customerB.id,contractIds:[contractB.id],type:'monthly',from:'2026-11-01',to:'2026-11-30',title:'乙报告',narrative:{cause:'乙的说明'}},admin,{'Idempotency-Key':'p41-b-draft'});
  const staffA=await user('phase41-staff-a',[customerA.id],['report','customers'],{report:['view','create','edit'],customers:['view']});
  const stolen=await call('POST','service-reports',{id:reportB.id,version:reportB.version,customerId:customerA.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',narrative:{cause:'转移到甲'}},staffA,{'Idempotency-Key':'p41-steal'});
  assert.equal(stolen.status,403);
  const unchanged=await ok('GET','service-reports/'+reportB.id,undefined,admin);
  assert.equal(unchanged.customerId,customerB.id);
  assert.equal(unchanged.narrative.cause,'乙的说明');
  assert.equal(unchanged.version,reportB.version);
  const missing=await call('POST','service-reports',{id:randomUUID(),version:1,customerId:customerA.id,type:'monthly',from:'2026-11-01',to:'2026-11-30'},staffA,{'Idempotency-Key':'p41-missing'});
  assert.equal(missing.status,404);
  const moved=await call('POST','service-reports',{id:reportB.id,version:reportB.version,customerId:customerA.id,type:'monthly',from:'2026-11-01',to:'2026-11-30'},admin,{'Idempotency-Key':'p41-move'});
  assert.equal(moved.status,409);
  assert.equal((await ok('GET','service-reports/'+reportB.id,undefined,admin)).customerId,customerB.id);

  const contractA=await ok('POST','contracts',{customerId:customerA.id,name:'甲合同'},admin);
  const lampA=(await publish(customerA.id,'p41-a',[{id:'a1',code:'A-1',type:'灭蝇灯',defenseLine:'outer',area:'成品',site:'一厂',building:'主楼',floor:'2'}])).facilities[0];
  for(const [name,date,extra] of [['WO-A1','2026-11-02',{苍蝇:20,蚊子:5,绿化飞虫:30}],['WO-A0','2025-11-08',{苍蝇:11}]]){
    const order=await inspect(contractA.id,name,date,[{facilityId:lampA.id,counts:counts(extra)}]);
    await finish(customerA.id,contractA.id,order,date);
  }
  const draftBody={
    customerId:customerA.id,contractIds:[contractA.id],facilityIds:[lampA.id],type:'monthly',from:'2026-11-01',to:'2026-11-30',
    title:'甲月报',authorName:'编制甲',reviewerName:'审核甲',pest:'',chartMode:'both',
    sections:['cover','execution','flying','devices','areas','narrative'],
    narrative:{monitor:'监测说明甲',cause:'原因甲',measure:'措施甲',client:'甲方建议甲',plan:'乙方计划甲'},
  };
  const draft=await ok('POST','service-reports',draftBody,admin,{'Idempotency-Key':'p41-draft'});
  const again=await user('phase41-reader',[customerA.id],['report'],{report:['view']});
  const restored=await ok('GET','service-reports/'+draft.id,undefined,again);
  assert.deepEqual(restored.contractIds,[contractA.id]);
  assert.deepEqual(restored.facilityIds,[lampA.id]);
  assert.equal(restored.type,'monthly');
  assert.equal(restored.from,'2026-11-01');
  assert.equal(restored.to,'2026-11-30');
  assert.deepEqual(restored.sections,draftBody.sections);
  assert.equal(restored.narrative.monitor,'监测说明甲');
  assert.equal(restored.narrative.plan,'乙方计划甲');
  assert.equal(restored.chartMode,'both');
  const deviceChart=restored.charts.find(chart=>chart.id==='device-'+lampA.id);
  assert.equal(deviceChart.series.find(item=>item.name==='苍蝇').values[0],20);
  assert.equal(deviceChart.series.find(item=>item.name==='蚊子').values[0],5);
  assert.equal(deviceChart.series.find(item=>item.name==='绿化飞虫').values[0],30);
  assert.equal(deviceChart.series.find(item=>item.name==='合计').values[0],55);
  assert.equal(restored.snapshot.formalCapture,55);
  assert.equal(restored.snapshot.comparison.previous,11);
  assert.equal(restored.snapshot.comparison.absolute,44);
  const yoy=restored.charts.find(chart=>chart.id==='flying-yoy');
  const november=yoy.labels.lastIndexOf('11月');
  assert.equal(yoy.series.find(item=>item.name==='今年').values[november],55);
  assert.equal(yoy.series.find(item=>item.name==='去年').values[november],11);
  assert.notEqual(yoy.series[0].values[november],yoy.series[1].values[november]);
  const periodChart=restored.charts.find(chart=>chart.id==='flying-period');
  assert.deepEqual(periodChart.labels,['11月']);
  assert.equal(periodChart.series.find(item=>item.name==='合计').values[0],55);

  const archived=await ok('POST','service-reports/'+draft.id+'/archive',{version:draft.version,ruleDecision:'internal-candidate',narrative:draft.narrative},admin,{'Idempotency-Key':'p41-archive'});
  assert.equal(archived.reportRevision,1);
  assert.equal(archived.status,'internal-candidate');
  const stored=readFileSync(join(dir,'files',archived.pdfFileId));
  assert.equal(stored.subarray(0,5).toString(),'%PDF-');
  assert.ok((stored.toString('latin1').match(/\/Type\s*\/Page(?!s)/g)||[]).length>=1);
  assert.equal(archived.charts.some(chart=>chart.section==='rodent'),false);
  assert.ok(archived.charts.some(chart=>chart.id==='device-'+lampA.id));
  const currentRow=backend.db.prepare('SELECT workorder,facility,version,data FROM inspections').all().find(row=>JSON.parse(row.data).counts?.苍蝇===20);
  backend.db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?)').run('default','inspection',JSON.stringify([currentRow.workorder,currentRow.facility]),currentRow.version,currentRow.data);
  const revisedCounts=JSON.parse(currentRow.data);revisedCounts.counts={...revisedCounts.counts,苍蝇:18};
  backend.db.prepare('UPDATE inspections SET version=version+1,data=? WHERE workorder=? AND facility=?').run(JSON.stringify(revisedCounts),currentRow.workorder,currentRow.facility);
  const stale=await ok('POST','service-reports/'+archived.id+'/archive',{version:archived.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':'p41-stale'});
  assert.equal(stale.pdfFileId,archived.pdfFileId);
  assert.equal(readFileSync(join(dir,'files',stale.pdfFileId)).equals(stored),true);
  const next=await ok('POST','service-reports/'+archived.id+'/revise',{changeNote:'捕获由 20 改为 18',narrative:draft.narrative},admin,{'Idempotency-Key':'p41-revise'});
  assert.equal(next.reportNo,archived.reportNo);
  assert.equal(next.reportGroupId,archived.reportGroupId);
  assert.equal(next.reportRevision,2);
  assert.equal(next.previousReportId,archived.id);
  assert.equal(next.snapshot.formalCapture,53);
  const versionTwo=await ok('POST','service-reports/'+next.id+'/archive',{version:next.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':'p41-archive-2'});
  const versionOne=await ok('GET','service-reports/'+archived.id,undefined,admin);
  assert.equal(versionOne.pdfDigest,archived.pdfDigest);
  assert.equal(readFileSync(join(dir,'files',versionOne.pdfFileId)).equals(stored),true);
  assert.notEqual(versionTwo.pdfFileId,versionOne.pdfFileId);
  const series=await ok('GET','service-reports?reportGroupId='+encodeURIComponent(archived.reportGroupId),undefined,admin);
  assert.equal(series.reports.length,2);
  const fromOld=await ok('POST','service-reports/'+archived.id+'/revise',{changeNote:'从 R1 再次修订'},admin,{'Idempotency-Key':'p41-revise-old'});
  assert.equal(fromOld.reportRevision,3);
  assert.equal(fromOld.reportNo,archived.reportNo);
  assert.equal(fromOld.reportGroupId,archived.reportGroupId);

  const previewCustomer=await ok('POST','customers',{name:'变化客户'},admin);
  const previewContract=await ok('POST','contracts',{customerId:previewCustomer.id,name:'变化合同'},admin);
  const previewLamp=(await publish(previewCustomer.id,'p41-change',[{id:'c1',code:'C-1',type:'灭蝇灯',defenseLine:'outer',area:'区',site:'厂',building:'楼',floor:'1'}])).facilities[0];
  const visits=[['10','2026-11-02',10],['18','2026-11-12',18],['25','2026-11-20',25]];
  let lastOrder;
  for(const [name,date,amount] of visits){
    lastOrder=await inspect(previewContract.id,'WO-'+name,date,[{facilityId:previewLamp.id,counts:counts({苍蝇:amount})}]);
    await finish(previewCustomer.id,previewContract.id,lastOrder,date);
  }
  const prior=await inspect(previewContract.id,'WO-history','2025-11-03',[{facilityId:previewLamp.id,counts:counts({苍蝇:7})}]);
  await finish(previewCustomer.id,previewContract.id,prior,'2025-11-03');
  const historical=await ok('POST','service-reports',{customerId:previewCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30'},admin,{'Idempotency-Key':'history-draft'});
  assert.equal(historical.snapshot.comparison.fly.yoy.baseline,7);
  const priorData=JSON.parse(backend.db.prepare('SELECT data FROM inspections WHERE workorder=? AND facility=?').get(prior.id,previewLamp.id).data);
  priorData.counts.苍蝇=9;
  backend.db.prepare('UPDATE inspections SET version=version+1,data=? WHERE workorder=? AND facility=?').run(JSON.stringify(priorData),prior.id,previewLamp.id);
  const staleHistory=await call('POST','service-reports/'+historical.id+'/archive',{version:historical.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':'history-archive'});
  assert.equal(staleHistory.status,409);
  assert.equal(staleHistory.value.code,'DATA_CHANGED');
  const changeDraft=await ok('POST','service-reports',{customerId:previewCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',narrative:{monitor:'保留说明'},sections:['cover','flying','devices']},admin,{'Idempotency-Key':'p41-change-draft'});
  assert.equal(changeDraft.snapshot.formalCapture,53);
  const point=changeDraft.charts.find(chart=>chart.id==='device-'+previewLamp.id).series.find(item=>item.name==='合计').values;
  assert.deepEqual(point.filter(value=>value!=null),[53]);
  const row53=backend.db.prepare('SELECT version,data FROM inspections WHERE workorder=? AND facility=?').get(lastOrder.id,previewLamp.id);
  const changed=JSON.parse(row53.data);changed.counts.苍蝇=15;
  backend.db.prepare('UPDATE inspections SET version=version+1,data=? WHERE workorder=? AND facility=?').run(JSON.stringify(changed),lastOrder.id,previewLamp.id);
  const blocked=await call('POST','service-reports/'+changeDraft.id+'/archive',{version:changeDraft.version,ruleDecision:'internal-candidate',narrative:{monitor:'保留说明'}},admin,{'Idempotency-Key':'p41-change-archive'});
  assert.equal(blocked.status,409);
  assert.equal(blocked.value.code,'DATA_CHANGED');
  const stillDraft=await ok('GET','service-reports/'+changeDraft.id,undefined,admin);
  assert.equal(stillDraft.status,'draft');
  assert.equal(stillDraft.pdfFileId||null,null);
  assert.equal(stillDraft.narrative.monitor,'保留说明');

  const areaCustomer=await ok('POST','customers',{name:'区域客户'},admin);
  const areaContract=await ok('POST','contracts',{customerId:areaCustomer.id,name:'区域合同'},admin);
  const areaPoints=['甲','乙','丙'].map((name,index)=>({id:'area-'+index,code:'QY-'+name,type:'灭蝇灯',defenseLine:'passage',site:'总厂',building:'楼'+name,floor:'1',area:'同名区'}));
  const areaFacilities=(await publish(areaCustomer.id,'p41-areas',areaPoints)).facilities;
  const months=[['2026-09-05',2,1],['2026-10-06',4,2],['2026-11-07',6,3]];
  for(const [date,fly,mosquito] of months){
    const order=await inspect(areaContract.id,'WO-'+date,date,areaFacilities.map((row,index)=>({facilityId:row.id,counts:counts({苍蝇:fly+index,蚊子:mosquito})})));
    await finish(areaCustomer.id,areaContract.id,order,date);
  }
  const areaReport=await ok('POST','service-reports',{customerId:areaCustomer.id,type:'quarterly',from:'2026-07-01',to:'2026-09-30',sections:['cover','areas']},admin,{'Idempotency-Key':'p41-area-quarter'});
  assert.equal(areaReport.snapshot.formalCapture,12);
  const wide=await ok('POST','service-reports/preview',{customerId:areaCustomer.id,type:'custom',from:'2026-09-01',to:'2026-11-30',sections:['cover','areas','flying']},admin);
  const flyMonths=wide.charts.find(chart=>chart.id==='area-苍蝇-months');
  assert.ok(flyMonths);
  assert.deepEqual(flyMonths.series.map(item=>item.name),['9月','10月','11月']);
  const firstArea=flyMonths.labels[0];
  const firstIndex=flyMonths.labels.indexOf(firstArea);
  const expected=flyMonths.labels.map(label=>{
    const building=label.split(' / ').find(part=>part.startsWith('楼'));
    const index=Number(building.slice(1)==='甲'?0:building.slice(1)==='乙'?1:2);
    return [2+index,4+index,6+index];
  });
  flyMonths.series.forEach((item,monthIndex)=>item.values.forEach((value,areaIndex)=>assert.equal(value,expected[areaIndex][monthIndex])));
  assert.equal(wide.charts.some(chart=>chart.id==='area-coverage'||String(chart.title).includes('检查记录')),false);
  assert.notEqual(wide.snapshot.areas[0].recordCount,wide.snapshot.areas[0].byPest.苍蝇);

  const manyCustomer=await ok('POST','customers',{name:'多设备报告'},admin);
  const manyContract=await ok('POST','contracts',{customerId:manyCustomer.id,name:'多设备合同'},admin);
  const manyPoints=Array.from({length:9},(_,index)=>({id:'m'+index,code:'MD-'+index,type:'灭蝇灯',defenseLine:'buffer',area:'区'+index,building:'栋'+index,floor:'1',site:'厂'}));
  const manyFacilities=(await publish(manyCustomer.id,'p41-many',manyPoints)).facilities;
  const manyOrder=await inspect(manyContract.id,'WO-MANY','2026-11-11',manyFacilities.map((row,index)=>({facilityId:row.id,counts:counts({苍蝇:index+1})})));
  await finish(manyCustomer.id,manyContract.id,manyOrder,'2026-11-11');
  const many=await ok('POST','service-reports',{customerId:manyCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',facilityIds:manyFacilities.map(row=>row.id),sections:['cover','devices']},admin,{'Idempotency-Key':'p41-many'});
  assert.equal(many.snapshot.devices.length,9);
  assert.equal(many.snapshot.formalCapture,45);
  for(const row of manyFacilities)assert.ok(many.charts.some(chart=>chart.id==='device-'+row.id));
  const manyPdf=await ok('POST','service-reports/'+many.id+'/archive',{version:many.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':'p41-many-pdf'});
  const manyBytes=readFileSync(join(dir,'files',manyPdf.pdfFileId));
  assert.equal(manyBytes.subarray(0,5).toString(),'%PDF-');
  assert.equal(manyPdf.charts.filter(chart=>chart.id.startsWith('device-')&&!chart.id.endsWith('-trend')&&chart.id!=='devices-compare'&&chart.id!=='devices-rollup').length,9);
  assert.equal(manyPdf.status,'internal-candidate');
  const denied=await call('POST','mail-dispatches',{confirm:true,reportId:manyPdf.id,version:manyPdf.version,to:'a@example.com',subject:'候选',body:'不能当正式报告'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(denied.status,409);

  const issueCustomer=await ok('POST','customers',{name:'改善客户'},admin);
  async function makeIssue(foundOn,title,area){
    return ok('POST','issues',{customerId:issueCustomer.id,category:'门窗及通道问题',title,description:'需要复查',risk:'中',party:'甲方负责',foundOn,area,defenseLine:'outer'},admin,{'Idempotency-Key':randomUUID()});
  }
  async function review(issue,result,reviewedOn){
    const next=await ok('POST','issues/'+issue.id+'/reviews',{version:issue.version,result,reviewedOn,note:result},admin,{'Idempotency-Key':randomUUID()});
    return next.issue;
  }
  await makeIssue('2026-10-01','遗留','仓库');
  await review(await makeIssue('2026-11-01','新增改善','仓库'),'已改善','2026-11-15');
  await makeIssue('2026-11-02','新增未改','食堂');
  let recurred=await makeIssue('2026-09-01','复发未改','食堂');
  recurred=await review(recurred,'已改善','2026-09-20');
  recurred=await review(recurred,'已复发','2026-11-08');
  recurred=await review(recurred,'已改善','2026-11-12');
  await review(recurred,'已复发','2026-11-18');
  const issuePreview=await ok('POST','service-reports/preview',{customerId:issueCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',sections:['issues']},admin);
  assert.equal(issuePreview.snapshot.issues.trackedCount,4);
  assert.equal(issuePreview.snapshot.issues.improvedCount,1);
  assert.equal(issuePreview.snapshot.issues.rate,25);
  const pie=issuePreview.charts.find(chart=>chart.id==='issue-pie');
  const bars=issuePreview.charts.find(chart=>chart.id==='issue-bars');
  const areaIndex=name=>pie.labels.indexOf(name);
  assert.equal(pie.series[0].values[areaIndex('仓库')],2);
  assert.equal(pie.series[0].values[areaIndex('食堂')],2);
  assert.equal(bars.series.find(item=>item.name==='追踪问题数').values[areaIndex('仓库')],2);
  assert.equal(bars.series.find(item=>item.name==='改善数').values[areaIndex('仓库')],1);
  assert.equal(bars.series.find(item=>item.name==='复发问题数').values[areaIndex('食堂')],1);
  assert.notEqual(issuePreview.snapshot.issues.recurrence.recurredIssueCount,issuePreview.snapshot.issues.recurrence.recurrenceEventCount||0);

  const omit=await ok('POST','service-reports',{customerId:customerA.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',sections:['cover','rodent','flying']},admin,{'Idempotency-Key':'p41-omit'});
  assert.ok(omit.charts.some(chart=>chart.id==='rodent-outer-bait-rate'));
  const omitted=await ok('POST','service-reports/'+omit.id+'/archive',{version:omit.version,ruleDecision:'omit-pending'},admin,{'Idempotency-Key':'p41-omit-pdf'});
  assert.equal(omitted.status,'internal-candidate');
  assert.equal(omitted.snapshot.bait.rateDisplay,'未纳入正式稿');
  assert.equal(omitted.charts.some(chart=>chart.id==='rodent-outer-bait-rate'),false);
  assert.equal(omitted.charts.some(chart=>chart.id==='rodent-outer-capture-rate'),false);
  assert.equal(omitted.blocks.some(block=>block.lines.some(item=>item&&item.tag==='bait-rate')),false);
  assert.equal(omitted.blocks.some(block=>block.lines.some(item=>item&&item.tag==='cross-month')),true);
  assert.equal((await call('POST','mail-dispatches',{confirm:true,reportId:omitted.id,version:omitted.version,to:'a@example.com',subject:'移除',body:'仍是候选'},admin,{'Idempotency-Key':randomUUID()})).status,409);

  const annual=await ok('POST','service-reports',{customerId:customerA.id,type:'annual',from:'2026-01-01',to:'2026-12-31',sections:['cover','flying','devices']},admin,{'Idempotency-Key':'p41-year'});
  const annualPdf=await ok('POST','service-reports/'+annual.id+'/archive',{version:annual.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':'p41-year-pdf'});
  const quarter=await ok('POST','service-reports',{customerId:areaCustomer.id,type:'quarterly',from:'2026-10-01',to:'2026-12-31',sections:['cover','areas','flying']},admin,{'Idempotency-Key':'p41-quarter'});
  const quarterPdf=await ok('POST','service-reports/'+quarter.id+'/archive',{version:quarter.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':'p41-quarter-pdf'});
  for(const fileId of [archived.pdfFileId,annualPdf.pdfFileId,quarterPdf.pdfFileId,manyPdf.pdfFileId]){
    const bytes=readFileSync(join(dir,'files',fileId));
    assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
    assert.ok((bytes.toString('latin1').match(/\/Type\s*\/Page(?!s)/g)||[]).length>=1);
    assert.equal(bytes.includes(Buffer.from(' arc ')),false);
  }

  process.env.SIMAX_MAIL_MODE='smtp';
  process.env.SIMAX_SMTP_HOST='127.0.0.1';
  process.env.SIMAX_SMTP_PORT='465';
  process.env.SIMAX_SMTP_USER='sxico@xicopco.cn';
  process.env.SIMAX_SMTP_PASSWORD='secret-password';
  process.env.SIMAX_MAIL_TEST_RECIPIENT='redirect@example.com';
  let attached;
  setMailTransportForTest({async sendMail(message){attached=message;return {accepted:['redirect@example.com'],rejected:[],messageId:'old-pdf'};}});
  assert.equal((await call('POST','mail-dispatches',{confirm:true,reportId:versionOne.id,version:versionOne.version,to:'a@example.com',subject:'旧版本',body:'内部候选不能发送'},admin,{'Idempotency-Key':'p41-old-mail-blocked'})).status,409);
  await ok('POST','service-reports/rule-confirmations',{ruleId:'crossMonth',note:'测试留痕后才允许正式稿'},admin);
  const formalDraft=await ok('POST','service-reports',{...draftBody,sections:['cover','flying']},admin,{'Idempotency-Key':'p41-formal-draft'});
  const formalPdf=await ok('POST','service-reports/'+formalDraft.id+'/archive',{version:formalDraft.version,ruleDecision:'omit-pending'},admin,{'Idempotency-Key':'p41-formal-pdf'});
  assert.equal(formalPdf.status,'formal');
  const formalBytes=readFileSync(join(dir,'files',formalPdf.pdfFileId));
  const mailed=await ok('POST','mail-dispatches',{confirm:true,reportId:formalPdf.id,version:formalPdf.version,to:'a@example.com',subject:'正式版',body:'请看正式版'},admin,{'Idempotency-Key':'p41-old-mail'});
  assert.equal(mailed.pdfDigest,formalPdf.pdfDigest);
  assert.equal(mailed.reportRevision,1);
  assert.equal(hash(attached.attachments[0].content),formalPdf.pdfDigest);
  assert.equal(Buffer.compare(attached.attachments[0].content,formalBytes),0);
  assert.deepEqual(attached.to,['redirect@example.com']);
  assert.equal(readFileSync(join(dir,'files',versionOne.pdfFileId)).equals(stored),true);
});

test('phase 4.1 font self check rejects collection fonts',()=>{
  const dir=mkdtempSync(join(tmpdir(),'simax-font-'));
  const ttc=join(dir,'fake.ttc');
  const originalFont=process.env.SIMAX_PDF_FONT;
  writeFileSync(ttc,Buffer.from('ttcf'+'\0'.repeat(32)));
  process.env.SIMAX_PDF_FONT=ttc;
  try{
    const checked=inspectReportFont();
    assert.equal(checked.ok,false);
    assert.equal(checked.checked[0].format,'ttc');
    assert.throws(()=>buildReportPdf({title:'测试',blocks:[{tag:'cover',title:'封面',lines:['中文']}] }),error=>error.code==='PDF_FONT_FORMAT');
  }finally{
    if(originalFont===undefined)delete process.env.SIMAX_PDF_FONT;
    else process.env.SIMAX_PDF_FONT=originalFont;
    rmSync(dir,{recursive:true,force:true});
  }
  const usable=inspectReportFont();
  if(originalFont)assert.equal(usable.ok,true);
  else if(usable.ok)assert.equal(usable.format,'ttf');
});
