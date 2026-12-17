import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';
import {setMailTransportForTest} from '../mail-service.mjs';
import {compareValues} from '../monitoring-stats.mjs';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const fly=n=>({苍蝇:n,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:9});

test('phase 4 report totals, versions, mail result and permissions',async t=>{
  assert.equal(compareValues(10,0).display,'不适用');
  assert.equal(compareValues(10,null).display,'暂无对比数据');
  assert.equal(compareValues(null,8).relative,null);
  assert.equal(Number.isFinite(compareValues(10,0).relative),false);
  const dialog=readFileSync(new URL('../../h5/js/mail-dialog.js',import.meta.url),'utf8');
  assert.match(dialog,/let requestKey=crypto\.randomUUID\(\)/);
  assert.doesNotMatch(dialog,/key:crypto\.randomUUID\(\)/);
  assert.match(dialog,/result\.status==='模拟发送完成'/);
  assert.match(readFileSync(new URL('../../h5/PCO邮件发送记录.html',import.meta.url),'utf8'),/dataset\.key/);

  const dir=mkdtempSync(join(tmpdir(),'simax-phase4-'));
  process.env.SIMAX_ADMIN_USER='phase4-admin';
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
  const admin=(await call('POST','login',{username:'phase4-admin',password})).cookie;
  const connection=await ok('POST','mail-admin',{},admin);
  assert.equal(connection.simulated,true);
  assert.match(connection.message,/不是真实企业邮箱联调/);

  const customer=await ok('POST','customers',{name:'月报客户',email:'owner@example.com'},admin);
  const contract=await ok('POST','contracts',{customerId:customer.id,name:'月报合同'},admin);
  const lamp=(await publish(customer.id,'p4-lamp',[{id:'lamp',code:'MY-1',type:'灭蝇灯',defenseLine:'outer',area:'仓储',site:'厂一',building:'主楼',floor:'1'}])).facilities[0];
  const first=await inspect(contract.id,'WO-10','2026-11-02',[{facilityId:lamp.id,counts:fly(10)}]);
  const second=await inspect(contract.id,'WO-18','2026-11-12',[{facilityId:lamp.id,counts:fly(18)}]);
  const third=await inspect(contract.id,'WO-25','2026-11-20',[{facilityId:lamp.id,counts:fly(25)}]);
  await finish(customer.id,contract.id,first,'2026-11-02');
  await finish(customer.id,contract.id,second,'2026-11-12');
  await finish(customer.id,contract.id,third,'2026-11-20');
  const lastYear=await inspect(contract.id,'WO-LAST','2025-11-08',[{facilityId:lamp.id,counts:fly(7),observedOn:'2025-11-08'}]);
  await finish(customer.id,contract.id,lastYear,'2025-11-08');
  const spec={customerId:customer.id,contractIds:[contract.id],type:'monthly',from:'2026-11-01',to:'2026-11-30',narrative:{analysis:'现场门缝需要甲方配合'},sections:['cover','execution','devices','narrative']};
  const preview=await ok('POST','service-reports/preview',spec,admin);
  assert.equal(preview.snapshot.formalCapture,53);
  assert.equal(preview.snapshot.devices[0].applicableTotal,53);
  assert.deepEqual(preview.snapshot.devices[0].points.map(point=>point.counts.苍蝇).sort((a,b)=>a-b),[10,18,25]);
  assert.equal(preview.snapshot.speciesMap.flyLampTotal.includes('其他'),false);
  assert.ok(preview.snapshot.speciesMap.separate.includes('蝇'));
  assert.equal(preview.snapshot.dateBasis.status,'pending');
  assert.equal(preview.snapshot.defenseTrends.outer.find(cell=>cell.period==='2026-11').rodent.recommendedRate,null);
  assert.ok(preview.snapshot.defenseTrendsPreviousYear.outer.some(cell=>cell.rodent.recommendedRate==null));
  const draft=await ok('POST','service-reports',{...spec,authorName:'编制人'},admin,{'Idempotency-Key':'report-draft-1'});
  const refreshed=await ok('POST','service-reports/'+draft.id+'/refresh',{version:draft.version},admin);
  assert.equal(refreshed.narrative.analysis,'现场门缝需要甲方配合');
  await ok('POST','service-reports/rule-confirmations',{ruleId:'crossMonth',note:'测试留痕，不是系统自动确认'},admin);
  const blocked=await call('POST','service-reports/'+draft.id+'/archive',{version:refreshed.version,ruleDecision:'acknowledge-suggested'},admin,{'Idempotency-Key':'report-archive-blocked'});
  assert.equal(blocked.status,409);
  assert.equal(blocked.value.code,'RULE_UNCONFIRMED');
  const archived=await ok('POST','service-reports/'+draft.id+'/archive',{version:refreshed.version,ruleDecision:'omit-pending'},admin,{'Idempotency-Key':'report-archive-1'});
  const archivedAgain=await ok('POST','service-reports/'+draft.id+'/archive',{version:refreshed.version,ruleDecision:'omit-pending'},admin,{'Idempotency-Key':'report-archive-1'});
  assert.equal(archivedAgain.id,archived.id);
  assert.equal(archivedAgain.pdfFileId,archived.pdfFileId);
  const stored=readFileSync(join(dir,'files',archived.pdfFileId));
  assert.equal(stored.subarray(0,5).toString(),'%PDF-');
  assert.ok(stored.includes(Buffer.from('/Type /Page')));
  assert.equal(archived.snapshot.formalCapture,53);
  assert.equal((await call('PUT','workorders/'+third.id+'/inspections/'+lamp.id,{status:'已检查',counts:fly(20),observedOn:'2026-11-20',version:1},admin,{'Idempotency-Key':randomUUID()})).status,409);
  const currentRow=backend.db.prepare('SELECT version,data FROM inspections WHERE workorder=? AND facility=?').get(third.id,lamp.id);
  backend.db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?)').run('default','inspection',JSON.stringify([third.id,lamp.id]),currentRow.version,currentRow.data);
  const revised=JSON.parse(currentRow.data);revised.counts=fly(20);
  backend.db.prepare('UPDATE inspections SET version=version+1,data=? WHERE workorder=? AND facility=?').run(JSON.stringify(revised),third.id,lamp.id);
  const nextDraft=await ok('POST','service-reports/'+archived.id+'/revise',{narrative:archived.narrative},admin,{'Idempotency-Key':'report-draft-2'});
  assert.equal(nextDraft.snapshot.formalCapture,48);
  const versionTwo=await ok('POST','service-reports/'+nextDraft.id+'/archive',{version:nextDraft.version,ruleDecision:'omit-pending'},admin,{'Idempotency-Key':'report-archive-2'});
  const versionOne=await ok('GET','service-reports/'+archived.id,undefined,admin);
  assert.equal(versionOne.snapshot.formalCapture,53);
  assert.equal(versionOne.pdfDigest,archived.pdfDigest);
  assert.notEqual(versionTwo.pdfFileId,versionOne.pdfFileId);
  assert.equal(readFileSync(join(dir,'files',versionOne.pdfFileId)).equals(stored),true);

  const quarter=await ok('POST','service-reports',{customerId:customer.id,type:'quarterly',from:'2026-10-01',to:'2026-12-31',narrative:{analysis:'季度说明'}},admin,{'Idempotency-Key':'report-quarter'});
  assert.equal(quarter.snapshot.formalCapture,48);
  const quarterPdf=await ok('POST','service-reports/'+quarter.id+'/archive',{version:quarter.version,ruleDecision:'omit-pending'},admin,{'Idempotency-Key':'report-quarter-archive'});
  assert.equal(quarterPdf.snapshot.bait.rateDisplay,'未纳入正式稿');
  const annual=await ok('POST','service-reports',{customerId:customer.id,type:'annual',from:'2026-01-01',to:'2026-12-31',narrative:{analysis:'年度说明'}},admin,{'Idempotency-Key':'report-year'});
  assert.equal(annual.snapshot.formalCapture,48);
  const annualPdf=await ok('POST','service-reports/'+annual.id+'/archive',{version:annual.version,ruleDecision:'omit-pending'},admin,{'Idempotency-Key':'report-year-archive'});
  assert.equal(annualPdf.status,'formal');

  const countCustomer=await ok('POST','customers',{name:'数量客户'},admin);
  const countContract=await ok('POST','contracts',{customerId:countCustomer.id,name:'数量合同'},admin);
  const countLamp=(await publish(countCustomer.id,'p4-count',[{id:'c',code:'MY-C',type:'灭蝇灯',defenseLine:'outer'}])).facilities[0];
  for(const [name,date,amount,done] of [['A','2026-11-03',30,true],['B','2026-11-10',25,true],['C','2026-11-18',40,true],['D','2026-11-25',20,false]]){
    const order=await inspect(countContract.id,name,date,[{facilityId:countLamp.id,counts:fly(amount)}]);
    if(done)await finish(countCustomer.id,countContract.id,order,date);
  }
  const counted=await ok('POST','service-reports/preview',{customerId:countCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30'},admin);
  assert.equal(counted.snapshot.formalCapture,95);
  assert.equal(counted.snapshot.internalCapture,115);
  assert.equal(counted.snapshot.coverage.inspectionRecordCount,3);
  assert.equal(counted.snapshot.coverage.validMonitoringRecordCount,3);

  const cross=await ok('POST','customers',{name:'跨月客户'},admin);
  const crossContract=await ok('POST','contracts',{customerId:cross.id,name:'跨月合同'},admin);
  const boards=(await publish(cross.id,'p4-cross',[
    {id:'a',code:'SB-A',type:'粘鼠板',defenseLine:'outer',area:'外围'},
    {id:'b',code:'SB-B',type:'粘鼠板',defenseLine:'outer',area:'外围'},
  ])).facilities;
  await inspect(crossContract.id,'WO-CROSS','2026-10-31',[
    {facilityId:boards[0].id,counts:{老鼠:1},observedOn:'2026-11-01'},
  ]);
  const november=await ok('GET','monitoring-stats?customerId='+cross.id+'&from=2026-11-01&to=2026-11-30',undefined,admin);
  const novemberCell=november.defenseTrends.outer.find(cell=>cell.period==='2026-11');
  assert.equal(november.rodent.trapFacilityCount,1);
  assert.equal(novemberCell.rodent.trapFacilityCount,1);
  assert.equal(november.rodent.recommendedRate,100);
  assert.equal(novemberCell.rodent.recommendedRate,100);
  const october=await ok('GET','monitoring-stats?customerId='+cross.id+'&from=2026-10-01&to=2026-10-31',undefined,admin);
  const octoberCell=october.defenseTrends.outer.find(cell=>cell.period==='2026-10');
  assert.equal(october.rodent.trapFacilityCount,octoberCell.rodent.trapFacilityCount);
  assert.equal(october.rodent.recommendedRate,null);
  assert.equal(octoberCell.rodent.recommendedRate,null);
  assert.equal(november.dateBasis.status,'pending');
  const year=await ok('GET','monitoring-stats?customerId='+cross.id+'&from=2026-01-01&to=2026-12-31',undefined,admin);
  assert.equal(year.defenseTrends.outer.find(cell=>cell.period==='2026-12').rodent.recommendedRate,null);

  const lines=await ok('POST','customers',{name:'防线客户'},admin);
  const lineContract=await ok('POST','contracts',{customerId:lines.id,name:'防线合同'},admin);
  const linePoints=['outer','passage','buffer'].map(line=>({id:line,code:line,type:'粘鼠板',defenseLine:line,area:line}));
  const lineFacilities=(await publish(lines.id,'p4-lines',linePoints)).facilities;
  const thisYear=await inspect(lineContract.id,'WO-LINES','2026-11-06',lineFacilities.map(row=>({facilityId:row.id,counts:{老鼠:row.code==='outer'?1:0}})));
  await finish(lines.id,lineContract.id,thisYear,'2026-11-06');
  const previous=await inspect(lineContract.id,'WO-LINES-OLD','2025-11-06',lineFacilities.map(row=>({facilityId:row.id,counts:{老鼠:0},observedOn:'2025-11-06'})));
  await finish(lines.id,lineContract.id,previous,'2025-11-06');
  const lineReport=await ok('POST','service-reports/preview',{customerId:lines.id,type:'monthly',from:'2026-11-01',to:'2026-11-30'},admin);
  for(const line of ['outer','passage','buffer']){
    const current=lineReport.snapshot.defenseTrends[line].find(cell=>cell.period==='2026-11');
    const before=lineReport.snapshot.defenseTrendsPreviousYear[line].find(cell=>cell.period==='2025-11');
    assert.equal(current.rodent.recommendedRate,line==='outer'?100:0);
    assert.equal(before.rodent.recommendedRate,0);
    assert.equal(lineReport.snapshot.defenseTrends[line].find(cell=>cell.period==='2026-12'),undefined);
  }

  const baitCustomer=await ok('POST','customers',{name:'鼠饵客户'},admin);
  const baitContract=await ok('POST','contracts',{customerId:baitCustomer.id,name:'鼠饵合同'},admin);
  const baitPoints=Array.from({length:10},(_,index)=>({id:'bait-'+index,code:'SE-'+index,type:'鼠饵站',defenseLine:'outer'}));
  const baitFacilities=(await publish(baitCustomer.id,'p4-bait',baitPoints)).facilities;
  const baitRows=baitFacilities.map((row,index)=>({facilityId:row.id,counts:{'盗食情况':index<2?'少量盗食':'无盗食'}}));
  const baitOrder=await inspect(baitContract.id,'WO-BAIT','2026-11-04',baitRows);
  await finish(baitCustomer.id,baitContract.id,baitOrder,'2026-11-04');
  for(const date of ['2026-11-08','2026-11-15']){
    const repeat=await inspect(baitContract.id,'WO-BAIT-'+date,date,baitFacilities.map((row,index)=>({facilityId:row.id,counts:{'盗食情况':index===0?'大量盗食':'无盗食'}})));
    await finish(baitCustomer.id,baitContract.id,repeat,date);
  }
  const baitReport=await ok('POST','service-reports/preview',{customerId:baitCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30'},admin);
  assert.equal(baitReport.snapshot.bait.assignedCount,10);
  assert.equal(baitReport.snapshot.bait.stolenCount,2);
  assert.equal(baitReport.snapshot.bait.rate,20);
  assert.equal(baitReport.snapshot.bait.ruleStatus.formula,'suggested');

  const rodentCustomer=await ok('POST','customers',{name:'捕鼠客户'},admin);
  const rodentContract=await ok('POST','contracts',{customerId:rodentCustomer.id,name:'捕鼠合同'},admin);
  const rodentPoints=Array.from({length:100},(_,index)=>({id:'trap-'+index,code:'SB-'+index,type:'粘鼠板',defenseLine:'buffer'}));
  const rodentFacilities=(await publish(rodentCustomer.id,'p4-rodent',rodentPoints)).facilities;
  const rodentRows=rodentFacilities.map((row,index)=>({facilityId:row.id,counts:{老鼠:index===0?2:index===1?2:index===2?2:index===3?1:index===4?1:0}}));
  const rodentOrder=await inspect(rodentContract.id,'WO-RODENT','2026-11-09',rodentRows);
  await finish(rodentCustomer.id,rodentContract.id,rodentOrder,'2026-11-09');
  const rodentReport=await ok('POST','service-reports/preview',{customerId:rodentCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30'},admin);
  assert.equal(rodentReport.snapshot.rodent.trapFacilityCount,100);
  assert.equal(rodentReport.snapshot.rodent.positiveCount,5);
  assert.equal(rodentReport.snapshot.rodent.actualCount,8);
  assert.equal(rodentReport.snapshot.rodent.recommendedRate,5);
  assert.equal(rodentReport.snapshot.rodent.ruleStatus.rateFormula,'suggested');

  const manyCustomer=await ok('POST','customers',{name:'多设备客户'},admin);
  const manyContract=await ok('POST','contracts',{customerId:manyCustomer.id,name:'多设备合同'},admin);
  const manyPoints=Array.from({length:9},(_,index)=>({id:'many-'+index,code:'MY-'+index,type:'灭蝇灯',defenseLine:'passage',area:'区'+index,building:'楼'+index}));
  const manyFacilities=(await publish(manyCustomer.id,'p4-many',manyPoints)).facilities;
  const manyOrder=await inspect(manyContract.id,'WO-MANY','2026-11-11',manyFacilities.map((row,index)=>({facilityId:row.id,counts:fly(index+1)})));
  await finish(manyCustomer.id,manyContract.id,manyOrder,'2026-11-11');
  const manyReport=await ok('POST','service-reports',{
    customerId:manyCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',facilityIds:manyFacilities.map(row=>row.id),
  },admin,{'Idempotency-Key':'report-many'});
  assert.equal(manyReport.snapshot.devices.length,9);
  assert.equal(manyReport.snapshot.formalCapture,45);
  assert.equal(manyReport.snapshot.devices.reduce((sum,device)=>sum+device.applicableTotal,0),45);
  const manyPdf=await ok('POST','service-reports/'+manyReport.id+'/archive',{version:manyReport.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':'report-many-archive'});
  const manyBytes=readFileSync(join(dir,'files',manyPdf.pdfFileId));
  assert.equal(manyBytes.subarray(0,5).toString(),'%PDF-');
  assert.ok((manyBytes.toString('latin1').match(/\/Type\s*\/Page(?!s)/g)||[]).length>=1);
  assert.equal(manyPdf.snapshot.devices.length,9);
  const area=await ok('GET','monitoring-stats?customerId='+manyCustomer.id+'&from=2026-11-01&to=2026-11-30&building='+encodeURIComponent('楼1')+'&scope=formal',undefined,admin);
  assert.equal(area.applicableTotal,2);
  assert.equal(area.areas.length,1);

  const issueCustomer=await ok('POST','customers',{name:'问题客户'},admin);
  async function makeIssue(foundOn,title){
    return ok('POST','issues',{
      customerId:issueCustomer.id,category:'门窗及通道问题',title,description:'门缝需要复查',
      risk:'中',party:'甲方负责',foundOn,defenseLine:'outer',
    },admin,{'Idempotency-Key':randomUUID()});
  }
  async function review(issue,result,reviewedOn){
    const next=await ok('POST','issues/'+issue.id+'/reviews',{version:issue.version,result,reviewedOn,note:result},admin,{'Idempotency-Key':randomUUID()});
    return next.issue;
  }
  for(let index=0;index<15;index++){
    const issue=await makeIssue('2026-10-01','遗留'+index);
    if(index<11)await review(issue,'已改善','2026-11-15');
  }
  for(let index=0;index<10;index++){
    const issue=await makeIssue('2026-11-05','新增'+index);
    if(index<8)await review(issue,'已改善','2026-11-20');
  }
  for(let index=0;index<5;index++){
    let issue=await makeIssue('2026-09-01','复发'+index);
    issue=await review(issue,'已改善','2026-09-20');
    issue=await review(issue,'已复发','2026-11-10');
    await review(issue,'已改善','2026-11-25');
  }
  const issueDraft=await ok('POST','service-reports',{customerId:issueCustomer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',narrative:{analysis:'问题分析保留'}},admin,{'Idempotency-Key':'report-issues'});
  assert.equal(issueDraft.snapshot.issues.trackedCount,30);
  assert.equal(issueDraft.snapshot.issues.improvedCount,24);
  assert.equal(issueDraft.snapshot.issues.rate,80);
  const issuePdf=await ok('POST','service-reports/'+issueDraft.id+'/archive',{version:issueDraft.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':'report-issues-archive'});
  let overlap=await makeIssue('2026-08-01','类别重叠');
  overlap=await review(overlap,'已改善','2026-08-20');
  overlap=await review(overlap,'已复发','2026-10-20');
  overlap=await review(overlap,'已改善','2026-11-05');
  await review(overlap,'已复发','2026-11-20');
  const overlapped=await ok('GET','issue-stats?customerId='+issueCustomer.id+'&from=2026-11-01&to=2026-11-30',undefined,admin);
  assert.equal(overlapped.trackedCount,31);
  let historical=await makeIssue('2026-10-02','十一月改善');
  historical=await review(historical,'已改善','2026-11-30');
  historical=await review(historical,'已复发','2026-12-10');
  const novemberIssues=await ok('GET','issue-stats?customerId='+issueCustomer.id+'&from=2026-11-01&to=2026-11-30',undefined,admin);
  assert.equal(novemberIssues.details.find(item=>item.id===historical.id).statusAtPeriodEnd,'已改善');
  assert.equal(novemberIssues.details.find(item=>item.id===historical.id).currentStatus,'已复发');
  assert.equal((await ok('GET','service-reports/'+issuePdf.id,undefined,admin)).snapshot.issues.trackedCount,30);

  const sentKey=randomUUID();
  const sent=await ok('POST','mail-dispatches',{
    confirm:true,reportId:archived.id,version:versionOne.version,to:'owner@example.com,copy@example.com',cc:'cc@example.com',
    subject:'十一月报告',body:'请查收正式月报',
  },admin,{'Idempotency-Key':sentKey});
  assert.equal(sent.status,'模拟发送完成');
  assert.equal(sent.mailMode,'mock');
  assert.equal(sent.recordType,'service-report');
  assert.equal(sent.archiveVersion,versionOne.version);
  assert.equal(sent.pdfDigest,versionOne.pdfDigest);
  const replay=await ok('POST','mail-dispatches',{
    confirm:true,reportId:archived.id,version:versionOne.version,to:'owner@example.com,copy@example.com',cc:'cc@example.com',
    subject:'十一月报告',body:'请查收正式月报',
  },admin,{'Idempotency-Key':sentKey});
  assert.equal(replay.id,sent.id);
  assert.equal(replay.attemptCount,1);
  const byKey=await ok('GET','mail-dispatches?requestKey='+sentKey,undefined,admin);
  assert.equal(byKey.dispatches[0].id,sent.id);
  const page=await ok('GET','mail-dispatches?page=1&pageSize=1',undefined,admin);
  assert.equal(page.pageSize,1);
  assert.equal(page.dispatches.length,1);
  assert.ok(page.total>=1);
  const replaced=Buffer.alloc(stored.length,7);
  writeFileSync(join(dir,'files',versionOne.pdfFileId),replaced);
  assert.equal((await call('POST','mail-dispatches',{
    confirm:true,reportId:archived.id,version:versionOne.version,to:'owner@example.com',subject:'替换',body:'替换',
  },admin,{'Idempotency-Key':randomUUID()})).status,409);
  writeFileSync(join(dir,'files',versionOne.pdfFileId),stored);

  process.env.SIMAX_MAIL_MODE='smtp';
  process.env.SIMAX_SMTP_HOST='127.0.0.1';
  process.env.SIMAX_SMTP_PORT='465';
  process.env.SIMAX_SMTP_USER='sxico@xicopco.cn';
  process.env.SIMAX_SMTP_PASSWORD='secret-password';
  process.env.SIMAX_MAIL_TEST_RECIPIENT='redirect@example.com';
  assert.equal((await call('POST','mail-dispatches/'+sent.id+'/retry',{},admin,{'Idempotency-Key':randomUUID()})).status,409);
  assert.equal((await call('POST','mail-dispatches/'+sent.id+'/resend',{confirmResend:true},admin,{'Idempotency-Key':randomUUID()})).status,409);
  let transportCalls=0;
  setMailTransportForTest({
    async sendMail(){
      transportCalls+=1;
      return {accepted:['redirect@example.com'],rejected:['copy@example.com'],messageId:'local-1'};
    },
  });
  const partial=await ok('POST','mail-dispatches',{
    confirm:true,reportId:versionTwo.id,version:versionTwo.version,to:'owner@example.com',cc:'copy@example.com',
    subject:'部分接收',body:'部分接收',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(partial.status,'部分收件人被拒绝');
  assert.equal(partial.mailMode,'smtp');
  assert.equal(partial.redirectedToTest,true);
  assert.deepEqual(partial.intendedTo,['owner@example.com']);
  assert.deepEqual(partial.actualTo,['redirect@example.com']);
  assert.deepEqual(partial.rejected,['copy@example.com']);
  setMailTransportForTest({async sendMail(){return {accepted:[],rejected:['redirect@example.com'],messageId:'local-2'};}});
  const rejected=await ok('POST','mail-dispatches',{
    confirm:true,reportId:versionTwo.id,version:versionTwo.version,to:'owner@example.com',subject:'全部拒绝',body:'全部拒绝',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(rejected.status,'发送失败');
  transportCalls=0;
  setMailTransportForTest({async sendMail(){transportCalls+=1;return {accepted:['redirect@example.com'],rejected:[],messageId:'local-3'};}});
  const onceKey=randomUUID();
  const oncePayload={confirm:true,reportId:versionTwo.id,version:versionTwo.version,to:'owner@example.com',subject:'只发一次',body:'只发一次'};
  const [firstSend,secondSend]=await Promise.all([
    call('POST','mail-dispatches',oncePayload,admin,{'Idempotency-Key':onceKey}),
    call('POST','mail-dispatches',oncePayload,admin,{'Idempotency-Key':onceKey}),
  ]);
  assert.ok(firstSend.status<300&&secondSend.status<300);
  assert.equal(firstSend.value.id,secondSend.value.id);
  assert.equal(transportCalls,1);
  process.env.SIMAX_MAIL_MODE='mock';
  delete process.env.SIMAX_MAIL_TEST_RECIPIENT;
  const unknown=await ok('POST','mail-dispatches',{
    confirm:true,reportId:versionTwo.id,version:versionTwo.version,to:'owner@example.com',subject:'未知',body:'未知',mockOutcome:'unknown',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(unknown.status,'发送结果未知');
  assert.equal((await call('POST','mail-dispatches/'+unknown.id+'/retry',{},admin,{'Idempotency-Key':randomUUID()})).status,409);

  const mailPassword=randomUUID();
  await ok('POST','users',{
    username:'phase4-mail-only',password:mailPassword,confirmPassword:mailPassword,customerIds:[customer.id],
    modulePermissions:['mail'],actionPermissions:{mail:['view','submit']},
  },admin);
  const mailLogin=await call('POST','login',{username:'phase4-mail-only',password:mailPassword});
  const mailNext=randomUUID();
  await ok('POST','password',{currentPassword:mailPassword,password:mailNext,confirmPassword:mailNext},mailLogin.cookie);
  const mailUser=(await call('POST','login',{username:'phase4-mail-only',password:mailNext})).cookie;
  assert.equal((await call('POST','mail-dispatches',{
    confirm:true,reportId:versionTwo.id,version:versionTwo.version,to:'owner@example.com',subject:'无报告权限',body:'无报告权限',
  },mailUser,{'Idempotency-Key':randomUUID()})).status,403);
  assert.equal((await call('POST','mail-admin',{},mailUser)).status,403);
  const editorPassword=randomUUID();
  await ok('POST','users',{
    username:'phase4-report-mail',password:editorPassword,confirmPassword:editorPassword,customerIds:[customer.id],
    modulePermissions:['mail','report'],actionPermissions:{mail:['view','submit'],report:['view','submit']},
  },admin);
  const editorLogin=await call('POST','login',{username:'phase4-report-mail',password:editorPassword});
  const editorNext=randomUUID();
  await ok('POST','password',{currentPassword:editorPassword,password:editorNext,confirmPassword:editorNext},editorLogin.cookie);
  const editor=(await call('POST','login',{username:'phase4-report-mail',password:editorNext})).cookie;
  const customerNow=await ok('GET','customers/'+customer.id,undefined,admin);
  assert.equal((await call('POST','mail-dispatches',{
    confirm:true,reportId:versionTwo.id,version:versionTwo.version,to:'new@example.com',subject:'改档案',body:'改档案',
    saveToCustomer:true,customerVersion:customerNow.version,
  },editor,{'Idempotency-Key':randomUUID()})).status,403);
  assert.equal((await ok('GET','customers/'+customer.id,undefined,admin)).email,'owner@example.com');
  const other=await ok('POST','customers',{name:'其他客户'},admin);
  const outsiderPassword=randomUUID();
  await ok('POST','users',{
    username:'phase4-other',password:outsiderPassword,confirmPassword:outsiderPassword,customerIds:[other.id],
    modulePermissions:['mail','report'],actionPermissions:{mail:['view','submit'],report:['view','submit']},
  },admin);
  const outsiderLogin=await call('POST','login',{username:'phase4-other',password:outsiderPassword});
  const outsiderNext=randomUUID();
  await ok('POST','password',{currentPassword:outsiderPassword,password:outsiderNext,confirmPassword:outsiderNext},outsiderLogin.cookie);
  const outsider=(await call('POST','login',{username:'phase4-other',password:outsiderNext})).cookie;
  assert.equal((await call('POST','mail-dispatches',{
    confirm:true,reportId:versionTwo.id,version:versionTwo.version,to:'owner@example.com',subject:'越权',body:'越权',
  },outsider,{'Idempotency-Key':randomUUID()})).status,403);
  assert.equal((await call('GET','service-reports/'+versionTwo.id,undefined,outsider)).status,403);
});
