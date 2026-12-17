import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdf=(tag)=>Buffer.from('%PDF-1.4\nphase4-'+tag+'\n%%EOF\n').toString('base64');
const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase4/test-reports');

test('phase 4: customer archive history trace timeline report sources',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-p4-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_p4';
  process.env.SIMAX_ADMIN_PASSWORD=adminPassword;
  const backend=sharedBackend(root);
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    backend.db.close();
    rmSync(root,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  async function call(method,path,data,cookie='',headers={}){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers,Cookie:cookie},
      body:data===undefined?undefined:JSON.stringify(data)});
    const text=await response.text();
    let value; try{value=JSON.parse(text);}catch{value=text;}
    return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function ok(method,path,data,cookie,headers){
    const response=await call(method,path,data,cookie,headers);
    assert.ok(response.status<300,method+' '+path+' '+JSON.stringify(response));
    return response;
  }
  const mods=['customers','survey','quote','plan','contract','workorder','service','facility','report'];
  const acts=Object.fromEntries(mods.map(m=>[m,['view','create','edit','export','submit','review','manage']]));
  async function staff(username,phone){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds:[],modulePermissions:mods,actionPermissions:acts},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie};
  }

  const admin=(await ok('POST','login',{username:'admin_p4',password:adminPassword})).cookie;
  const unit=await ok('POST','service-units',{name:'第4批乙方',qualificationNo:'LIC-P4',addr:'档案路1号',contact:'乙四',phone:'13800004001',enabled:true},admin);
  const a=await staff('staff_p4_a','13900004001');
  const b=await staff('staff_p4_b','13900004002');
  const c=await staff('staff_p4_c','13900004003');
  const customer=await ok('POST','customers',{name:'第4批客户',serviceUnitId:unit.value.id,addr:'档案路88号',contact:'张档案'},a.cookie,{'Idempotency-Key':randomUUID()});
  const meB=await ok('GET','me',undefined,b.cookie);
  await ok('PUT','users/'+b.id+'/permissions',{
    permissionVersion:meB.value.permissionVersion,customerIds:[customer.value.id],modulePermissions:mods,actionPermissions:acts,
  },admin);

  let survey=await ok('POST','surveys',{customerId:customer.value.id,name:'P4勘察V1',status:'formal',meta:{cust:'第4批客户',sqm:'3000'}},a.cookie,{'Idempotency-Key':randomUUID()});
  const surveyPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('survey-v1')},a.cookie);
  survey=await ok('POST','surveys/'+survey.value.id+'/files',{fileId:surveyPdf.value.id},a.cookie);
  assert.equal(survey.value.version,1);
  assert.equal(survey.value.reportFileId,surveyPdf.value.id);
  const quote=await ok('POST','quotes',{
    customerId:customer.value.id,name:'P4报价',freq:12,finalP:12000,status:'formal',
    surveyId:survey.value.id,surveyVersion:1,data:{eqRows:[{type:'st',qty:5,freq:'12'}]},
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const proposal=await ok('POST','proposals',{
    customerId:customer.value.id,name:'P4方案',html:'<div>p4</div>',status:'formal',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const file=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('contract')},a.cookie);
  const draft=await ok('POST','contracts',{
    customerId:customer.value.id,name:'HT-P4-1',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,proposalId:proposal.value.id,proposalVersion:1,
    serviceUnitId:unit.value.id,serviceUnitVersion:unit.value.version,
    serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
    serviceUnitAddrSnapshot:unit.value.addr,serviceUnitContactSnapshot:unit.value.contact,serviceUnitPhoneSnapshot:unit.value.phone,
    partyB:{name:unit.value.name,license:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone},
    freq:12,feeYear:12000,scope:'生产区',
  },a.cookie);
  const sealed=await ok('PUT','contracts/'+draft.value.id,{
    ...draft.value,signedFileId:file.value.id,signMode:'offline',version:draft.value.version,
  },a.cookie);

  const mapPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('map')},a.cookie);
  const points=[1,2,3,4,5].map(i=>({id:'p'+i,code:'SB-0'+i,type:'粘鼠板'}));
  const drawing=await ok('PUT','drawings/p4-map/publish',{
    customerId:customer.value.id,name:'P4平面图',pdfId:mapPdf.value.id,document:{points},points,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const facilities=drawing.value.facilities;
  const wo1=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-P4-1',name:'WO-P4-1',date:'2026-06-01'},a.cookie);
  const wo2=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-P4-2',name:'WO-P4-2',date:'2026-06-15'},a.cookie);
  await ok('POST','workorders/'+wo1.value.id+'/tasks/initialize',undefined,a.cookie);
  await ok('POST','workorders/'+wo2.value.id+'/tasks/initialize',undefined,a.cookie);
  const ids=facilities.map(item=>item.id);
  async function inspect(woId,facilityId,cookie,counts){
    return ok('PUT','workorders/'+woId+'/inspections/'+facilityId,
      {status:'已检查',counts,photoIds:[],materials:{bd:1}},cookie,{'Idempotency-Key':randomUUID()});
  }
  for(const [i,id] of ids.entries()) await inspect(wo1.value.id,id,a.cookie,{老鼠:[2,0,1,3,0][i]});
  for(const [i,id] of ids.entries()) await inspect(wo2.value.id,id,a.cookie,{老鼠:[0,1,0,2,4][i]});

  const sig=await ok('POST','files',{customerId:customer.value.id,type:'image/png',base64:pngB64},a.cookie);
  async function archive(wo,date,cookie,counts,tag){
    const tasks=(await ok('GET','workorders/'+wo.id+'/tasks',undefined,cookie)).value;
    const pdfFile=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf(tag)},cookie);
    const devices=ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:counts[i]},st:'已检查',sharedFacility:id}));
    return ok('POST','workorders/'+wo.id+'/archive',{
      fileId:pdfFile.value.id,
      inspectionVersions:Object.fromEntries(tasks.tasks.map(item=>[item.facilityId,item.version])),
      signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.value.id},client:{confirmed:true,name:'客户方',fileId:sig.value.id}},
      details:{
        meta:{
          workorderNo:wo.no,date,company:unit.value.name,
          serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
          serviceUnitId:wo.serviceUnitId,customerId:customer.value.id,contractId:sealed.value.id,contractVersionId:wo.contractVersionId,
        },
        devices,
        chems:[{kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty:15,outQty:85}],
      },
    },cookie);
  }
  const arch1=await archive(wo1.value,'2026-06-01',a.cookie,[2,0,1,3,0],'wo1');
  const arch2=await archive(wo2.value,'2026-06-15',a.cookie,[0,1,0,2,4],'wo2');
  const services=await ok('GET','report-services?customer='+customer.value.id+'&from=2026-06-01&to=2026-06-30',undefined,b.cookie);
  const missingVersion=await call('POST','reports',{
    customerId:customer.value.id,contractId:sealed.value.id,from:'2026-06-01',to:'2026-06-30',
    name:'缺版本',html:'<div></div>',status:'formal',sources:[{id:wo1.value.id}],
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(missingVersion.status,400);
  const foreign=await call('POST','reports',{
    customerId:customer.value.id,contractId:sealed.value.id,from:'2026-06-01',to:'2026-06-30',
    name:'错客户',html:'<div></div>',status:'formal',sources:[{id:randomUUID(),version:1}],
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.ok(foreign.status>=400);
  const outOfRange=await call('POST','reports',{
    customerId:customer.value.id,contractId:sealed.value.id,from:'2026-07-01',to:'2026-07-31',
    name:'错区间',html:'<div></div>',status:'formal',
    sources:services.value.map(item=>({id:item.id,version:item.version,date:item.meta?.date})),
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(outOfRange.status,409);

  const report=await ok('POST','reports',{
    customerId:customer.value.id,contractId:sealed.value.id,from:'2026-06-01',to:'2026-06-30',
    name:'第4批客户_服务报告',html:'<div class="pdfdoc">p4-report</div>',status:'formal',
    sources:services.value.map(item=>({id:item.id,version:item.version,date:item.meta?.date})),
    stats:{orders:2,mice:13},
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(report.value.sources.length,2);
  assert.ok(report.value.sources.every(item=>item.fileId&&item.version===1));
  const noPdfTrace=await ok('GET','reports/'+report.value.id+'/trace',undefined,b.cookie);
  assert.equal(noPdfTrace.value.pdf.status,'missing');
  assert.equal(noPdfTrace.value.pdf.preview,false);
  const reportPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('report')},a.cookie);
  const bound=await ok('POST','reports/'+report.value.id+'/files',{fileId:reportPdf.value.id,field:'pdfFileId'},a.cookie);
  const frozen=JSON.stringify(report.value.sources.map(item=>({id:item.id,version:item.version})).sort((x,y)=>String(x.id).localeCompare(String(y.id))));

  let bumped=await ok('PUT','surveys/'+survey.value.id,{
    ...survey.value,name:'P4勘察V2',status:'formal',version:survey.value.version,meta:{cust:'第4批客户',sqm:'6000'},
  },a.cookie);
  bumped=await ok('PUT','surveys/'+survey.value.id,{
    ...bumped.value,name:'P4勘察V3',status:'formal',version:bumped.value.version,meta:{cust:'第4批客户',sqm:'9000'},
  },a.cookie);
  assert.equal(bumped.value.version,3);
  const historical=await ok('GET','surveys/'+survey.value.id+'?version=1',undefined,b.cookie);
  assert.equal(historical.value.historical,true);
  assert.equal(historical.value.name,'P4勘察V1');
  assert.equal(historical.value.reportFileId,surveyPdf.value.id);
  const latestSurvey=await ok('GET','surveys/'+survey.value.id,undefined,b.cookie);
  assert.equal(latestSurvey.value.name,'P4勘察V3');
  const quoteNow=await ok('GET','quotes/'+quote.value.id,undefined,b.cookie);
  assert.equal(quoteNow.value.surveyVersion,1);
  const contractTrace=await ok('GET','contracts/'+sealed.value.id+'/trace',undefined,b.cookie);
  assert.equal(contractTrace.value.survey.version,1);
  assert.equal(contractTrace.value.survey.missing,false);
  assert.equal(contractTrace.value.survey.record.version,1);
  assert.ok(contractTrace.value.survey.files.some(item=>item.fileId===surveyPdf.value.id));
  assert.notEqual(contractTrace.value.survey.record.name,'P4勘察V3');

  const archiveA=await ok('GET','customer-archive?customerId='+customer.value.id,undefined,a.cookie);
  assert.equal(archiveA.value.summary.contracts,1);
  assert.equal(archiveA.value.summary.workorders,2);
  assert.equal(archiveA.value.summary.done,2);
  assert.equal(archiveA.value.summary.open,0);
  assert.equal(archiveA.value.summary.facilities,5);
  assert.equal(archiveA.value.summary.reports,1);
  assert.equal(archiveA.value.summary.lastService,'2026-06-15');
  assert.equal(archiveA.value.customer.name,'第4批客户');
  assert.equal(archiveA.value.customer.serviceUnitName,'第4批乙方');
  assert.equal(archiveA.value.modules.surveys.length,1);
  assert.equal(archiveA.value.modules.quotes.length,1);
  assert.equal(archiveA.value.modules.proposals.length,1);
  assert.equal(archiveA.value.modules.contracts.length,1);
  assert.equal(archiveA.value.modules.workorders.length,2);
  assert.equal(archiveA.value.modules.facilities.length,5);
  assert.equal(archiveA.value.modules.services.length,2);
  assert.equal(archiveA.value.modules.reports.length,1);
  assert.equal(archiveA.value.modules.inspections.length,10);
  const ranged=await ok('GET','customer-archive?customerId='+customer.value.id+'&from=2026-06-10&to=2026-06-20',undefined,b.cookie);
  assert.equal(ranged.value.modules.workorders.length,1);
  assert.equal(ranged.value.modules.workorders[0].no,'WO-P4-2');
  const byContract=await ok('GET','customer-archive?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,b.cookie);
  assert.equal(byContract.value.modules.workorders.length,2);
  assert.ok(byContract.value.modules.workorders.every(item=>item.contractId===sealed.value.id));

  const woTrace=await ok('GET','workorders/'+wo1.value.id+'/trace',undefined,b.cookie);
  assert.equal(woTrace.value.contractId,sealed.value.id);
  assert.equal(woTrace.value.contractVersionId,wo1.value.contractVersionId);
  assert.equal(woTrace.value.plannedDate,'2026-06-01');
  assert.equal(woTrace.value.actualDate,'2026-06-01');
  assert.equal(woTrace.value.tasks.length,5);
  assert.equal(woTrace.value.archive.currentFile.status,'ready');
  assert.equal(woTrace.value.archive.currentFile.binding,'bound');

  const newPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('wo1-rev')},a.cookie);
  const revised=await ok('PUT','workorders/'+wo1.value.id+'/archive',{
    fileId:newPdf.value.id,version:arch1.value.version,reason:'修正老鼠数量',
    signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.value.id},client:{confirmed:true,name:'客户方',fileId:sig.value.id}},
    details:{
      meta:{
        workorderNo:'WO-P4-1',date:'2026-06-01',company:unit.value.name,
        serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
        serviceUnitId:wo1.value.serviceUnitId,customerId:customer.value.id,contractId:sealed.value.id,contractVersionId:wo1.value.contractVersionId,
      },
      devices:ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:[4,0,1,3,0][i]},st:'已检查',sharedFacility:id})),
      chems:[{kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty:18,outQty:82}],
    },
  },a.cookie);
  assert.equal(revised.value.version,arch1.value.version+1);
  const woTraceAfter=await ok('GET','workorders/'+wo1.value.id+'/trace',undefined,b.cookie);
  assert.ok(woTraceAfter.value.history.some(item=>item.fileId===arch1.value.fileId));
  assert.equal(woTraceAfter.value.archive.currentFile.fileId,newPdf.value.id);
  const afterReport=await ok('GET','reports/'+report.value.id+'/trace',undefined,b.cookie);
  const now=JSON.stringify(afterReport.value.sources.map(item=>({id:item.id,version:item.version})).sort((x,y)=>String(x.id).localeCompare(String(y.id))));
  assert.equal(now,frozen);
  assert.ok(afterReport.value.sources.some(item=>item.id===wo1.value.id&&item.version===1&&item.file.fileId===arch1.value.fileId));
  const doneStill=await ok('GET','customer-archive?customerId='+customer.value.id,undefined,b.cookie);
  assert.equal(doneStill.value.summary.done,2);

  const history=await ok('GET','business-history?customerId='+customer.value.id+'&kind=surveys',undefined,b.cookie);
  assert.ok(history.value.some(item=>item.current&&item.version===3));
  assert.ok(history.value.some(item=>item.current===false&&item.version===1&&item.name==='P4勘察V1'));
  const timeline=await ok('GET','business-timeline?customerId='+customer.value.id,undefined,b.cookie);
  assert.ok(timeline.value.some(item=>item.action==='surveys.save'));
  assert.ok(timeline.value.some(item=>item.action==='service.complete'||item.action==='service.revise'));
  const filesBound=backend.db.prepare("SELECT binding FROM files WHERE id IN (?,?,?)" ).all(arch2.value.fileId,sig.value.id,bound.value.pdfFileId);
  assert.ok(filesBound.every(item=>item.binding==='bound'));

  assert.equal((await call('GET','customer-archive?customerId='+customer.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','business-history?customerId='+customer.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','business-timeline?customerId='+customer.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','contracts/'+sealed.value.id+'/trace',undefined,c.cookie)).status,403);
  assert.equal((await call('GET','workorders/'+wo1.value.id+'/trace',undefined,c.cookie)).status,403);
  assert.equal((await call('GET','reports/'+report.value.id+'/trace',undefined,c.cookie)).status,403);
  assert.equal((await call('GET','surveys/'+survey.value.id+'?version=1',undefined,c.cookie)).status,403);
  assert.equal((await call('GET','files/'+surveyPdf.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','files/'+bound.value.pdfFileId,undefined,c.cookie)).status,403);
  const leakedTimeline=await ok('GET','business-timeline',undefined,c.cookie);
  assert.ok(!leakedTimeline.value.some(item=>item.customerId===customer.value.id));

  mkdirSync(outDir,{recursive:true});
  writeFileSync(join(outDir,'phase4-api.json'),JSON.stringify({
    ids:{customer:customer.value.id,contract:sealed.value.id,survey:survey.value.id,wo1:wo1.value.id,wo2:wo2.value.id,report:report.value.id},
    summary:doneStill.value.summary,
    survey:{current:3,quoted:1,historicalFile:historical.value.reportFileId},
    report:{sources:afterReport.value.sources,pdf:afterReport.value.pdf},
    bindings:filesBound,
    aclC:403,
  },null,2));
});
