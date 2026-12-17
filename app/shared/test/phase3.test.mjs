import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdfB64=Buffer.from('%PDF-1.4\nphase3\n%%EOF\n').toString('base64');
const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase3/test-reports');

test('phase 3: contract workorders inspections service-records reports',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-p3-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_p3';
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

  const admin=(await ok('POST','login',{username:'admin_p3',password:adminPassword})).cookie;
  const unit=await ok('POST','service-units',{name:'第3批乙方',qualificationNo:'LIC-P3',addr:'施工路1号',contact:'乙三',phone:'13800009001',enabled:true},admin);
  const a=await staff('staff_p3_a','13900009001');
  const b=await staff('staff_p3_b','13900009002');
  const c=await staff('staff_p3_c','13900009003');
  const customer=await ok('POST','customers',{name:'第3批客户',serviceUnitId:unit.value.id},a.cookie,{'Idempotency-Key':randomUUID()});
  const meB=await ok('GET','me',undefined,b.cookie);
  await ok('PUT','users/'+b.id+'/permissions',{
    permissionVersion:meB.value.permissionVersion,customerIds:[customer.value.id],modulePermissions:mods,actionPermissions:acts,
  },admin);

  const survey=await ok('POST','surveys',{customerId:customer.value.id,name:'P3勘察',status:'formal',meta:{cust:'第3批客户',sqm:'3000'}},a.cookie,{'Idempotency-Key':randomUUID()});
  const quote=await ok('POST','quotes',{
    customerId:customer.value.id,name:'P3报价',freq:12,finalP:12000,status:'formal',
    surveyId:survey.value.id,surveyVersion:1,data:{eqRows:[{type:'st',qty:5,freq:'12'}]},
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const proposal=await ok('POST','proposals',{
    customerId:customer.value.id,name:'P3方案',html:'<div>p3</div>',status:'formal',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const file=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},a.cookie);
  const draft=await ok('POST','contracts',{
    customerId:customer.value.id,name:'HT-P3-1',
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

  const mapPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},a.cookie);
  const points=[1,2,3,4,5].map(i=>({id:'p'+i,code:'SB-0'+i,type:'粘鼠板'}));
  const drawing=await ok('PUT','drawings/p3-map/publish',{
    customerId:customer.value.id,name:'P3平面图',pdfId:mapPdf.value.id,
    document:{points},points,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const facilities=drawing.value.facilities;
  assert.equal(facilities.length,5);
  assert.ok(facilities.every(item=>item.qrToken));

  const wo1=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-P3-1',name:'WO-P3-1',date:'2026-06-01'},a.cookie);
  const wo1again=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-P3-1',name:'WO-P3-1',date:'2026-06-01'},a.cookie);
  assert.equal(wo1again.value.id,wo1.value.id);
  assert.equal(wo1.value.contractVersionId,sealed.value.contractVersionId);
  assert.equal(wo1.value.surveyId,survey.value.id);
  assert.equal(wo1.value.surveyVersion,1);
  const wo2=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-P3-2',name:'WO-P3-2',date:'2026-06-15'},a.cookie);
  const listed=await ok('GET','workorders?contractId='+sealed.value.id,undefined,a.cookie);
  assert.equal(listed.value.length,2);

  const init1=await ok('POST','workorders/'+wo1.value.id+'/tasks/initialize',undefined,a.cookie);
  const init1b=await ok('POST','workorders/'+wo1.value.id+'/tasks/initialize',undefined,a.cookie);
  assert.equal(init1.value.total,5);
  assert.equal(init1b.value.total,5);
  const init2=await ok('POST','workorders/'+wo2.value.id+'/tasks/initialize',undefined,a.cookie);
  assert.equal(init2.value.total,5);
  const ids=facilities.map(item=>item.id);

  async function inspect(woId,facilityId,cookie,counts,key){
    return ok('PUT','workorders/'+woId+'/inspections/'+facilityId,
      {status:'已检查',counts,photoIds:[]},cookie,{'Idempotency-Key':key||randomUUID()});
  }
  await inspect(wo1.value.id,ids[0],a.cookie,{老鼠:2});
  await inspect(wo1.value.id,ids[1],a.cookie,{老鼠:0});
  await inspect(wo1.value.id,ids[2],a.cookie,{老鼠:1});
  await inspect(wo1.value.id,ids[3],b.cookie,{老鼠:3});
  await inspect(wo1.value.id,ids[4],b.cookie,{老鼠:0});
  const dupScan=await call('PUT','workorders/'+wo1.value.id+'/inspections/'+ids[0],
    {status:'已检查',counts:{老鼠:9},version:0},a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(dupScan.status,409);

  const draftSave=await ok('PUT','workorders/'+wo1.value.id+'/draft',{
    meta:{workorderNo:'WO-P3-1',cust:'第3批客户',date:'2026-06-01'},devices:[{type:'粘鼠板',counts:{老鼠:2}}],
  },a.cookie);
  const draftB=await ok('GET','workorders/'+wo1.value.id+'/draft',undefined,b.cookie);
  assert.equal(draftB.value.meta.workorderNo,'WO-P3-1');
  assert.ok(!draftB.value.empty);
  const wo1mid=await ok('GET','workorders/'+wo1.value.id,undefined,b.cookie);
  assert.ok(['saved','in-progress'].includes(wo1mid.value.status));

  const sig=await ok('POST','files',{customerId:customer.value.id,type:'image/png',base64:pngB64},a.cookie);
  async function archive(wo,date,cookie,devices,extra={}){
    const tasks=(await ok('GET','workorders/'+wo.id+'/tasks',undefined,cookie)).value;
    const pdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',
      base64:Buffer.from('%PDF-1.4\n'+wo.no+'\n'+date+'\n%%EOF\n').toString('base64')},cookie);
    return ok('POST','workorders/'+wo.id+'/archive',{
      fileId:pdf.value.id,
      inspectionVersions:Object.fromEntries(tasks.tasks.map(item=>[item.facilityId,item.version])),
      signatures:{
        staff:{confirmed:true,name:'施工员',fileId:sig.value.id},
        client:{confirmed:true,name:'客户方',fileId:sig.value.id},
      },
      details:{
        meta:{
          workorderNo:wo.no,date,company:unit.value.name,
          serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
          serviceUnitId:wo.serviceUnitId,customerId:customer.value.id,contractId:sealed.value.id,
          contractVersionId:wo.contractVersionId,
        },
        devices,
      },...extra,
    },cookie);
  }
  const devicesAll=ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:[2,0,1,3,0][i]},st:'已检查',sharedFacility:id}));
  const arch1=await archive(wo1.value,'2026-06-01',a.cookie,devicesAll);
  assert.equal(arch1.value.fileId?true:false,true);
  const doneInspect=await call('PUT','workorders/'+wo1.value.id+'/inspections/'+ids[0],
    {status:'已检查',counts:{老鼠:8},version:1},a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(doneInspect.status,409);

  for(const [i,id] of ids.entries()) await inspect(wo2.value.id,id,a.cookie,{老鼠:[0,1,0,2,4][i]});
  const arch2=await archive(wo2.value,'2026-06-15',a.cookie,ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:[0,1,0,2,4][i]},st:'已检查',sharedFacility:id})));
  const firstAfter=await ok('GET','workorders/'+wo1.value.id+'/archive',undefined,b.cookie);
  assert.equal(firstAfter.value.details.meta.date,'2026-06-01');
  assert.notEqual(firstAfter.value.fileId,arch2.value.fileId);

  const services=await ok('GET','report-services?customer='+customer.value.id+'&from=2026-06-01&to=2026-06-30',undefined,b.cookie);
  assert.equal(services.value.length,2);
  const report=await ok('POST','reports',{
    customerId:customer.value.id,contractId:sealed.value.id,from:'2026-06-01',to:'2026-06-30',
    name:'第3批客户_服务报告',html:'<div class="pdfdoc">p3-report</div>',status:'formal',
    sources:services.value.map(item=>({id:item.id,version:item.version,date:item.meta?.date})),
    stats:{orders:2,mice:services.value.flatMap(item=>item.devices||[]).reduce((n,d)=>n+(d.counts?.老鼠||0),0)},
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const reportPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},a.cookie);
  const bound=await ok('POST','reports/'+report.value.id+'/files',{fileId:reportPdf.value.id,field:'pdfFileId'},a.cookie);
  assert.equal(bound.value.version,report.value.version);
  assert.equal(bound.value.pdfFileId,reportPdf.value.id);
  const frozenSources=JSON.stringify(report.value.sources.map(item=>({id:item.id,version:item.version})).sort((x,y)=>String(x.id).localeCompare(String(y.id))));

  const newPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nrev\n%%EOF\n').toString('base64')},a.cookie);
  const revised=await ok('PUT','workorders/'+wo1.value.id+'/archive',{
    fileId:newPdf.value.id,version:arch1.value.version,reason:'修正老鼠数量',
    signatures:{
      staff:{confirmed:true,name:'施工员',fileId:sig.value.id},
      client:{confirmed:true,name:'客户方',fileId:sig.value.id},
    },
    details:{
      meta:{
        workorderNo:'WO-P3-1',date:'2026-06-01',company:unit.value.name,
        serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
        serviceUnitId:wo1.value.serviceUnitId,customerId:customer.value.id,contractId:sealed.value.id,
        contractVersionId:wo1.value.contractVersionId,
      },
      devices:devicesAll.map((row,i)=>i?row:{...row,counts:{老鼠:4}}),
    },
  },a.cookie);
  assert.equal(revised.value.version,arch1.value.version+1);
  const hist=await ok('GET','workorders/'+wo1.value.id+'/archive/history',undefined,a.cookie);
  assert.ok(hist.value.some(row=>row.fileId===arch1.value.fileId));
  const afterRevise=await ok('GET','reports/'+report.value.id,undefined,b.cookie);
  assert.equal(JSON.stringify(afterRevise.value.sources.map(item=>({id:item.id,version:item.version})).sort((x,y)=>String(x.id).localeCompare(String(y.id)))),frozenSources);
  assert.equal(afterRevise.value.stats.orders,2);
  assert.equal(afterRevise.value.pdfFileId,bound.value.pdfFileId);

  const db=backend.db;
  const counts={
    customers:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='customers'").get().n,
    contracts:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='contracts'").get().n,
    workorders:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='workorders'").get().n,
    done:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='workorders' AND json_extract(data,'$.status')='done'").get().n,
    facilities:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='facilities'").get().n,
    qr:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='facilities' AND json_extract(data,'$.qrToken') IS NOT NULL").get().n,
    tasks:db.prepare('SELECT count(*) AS n FROM tasks').get().n,
    inspections:db.prepare('SELECT count(*) AS n FROM inspections').get().n,
    serviceRecords:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='service-record'").get().n,
    currentPdfs:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='service-record' AND json_extract(data,'$.fileId') IS NOT NULL").get().n,
    reports:db.prepare("SELECT count(*) AS n FROM entities WHERE kind='reports'").get().n,
  };
  assert.equal(counts.customers,1);
  assert.equal(counts.contracts,1);
  assert.equal(counts.workorders,2);
  assert.equal(counts.done,2);
  assert.equal(counts.facilities,5);
  assert.equal(counts.qr,5);
  assert.equal(counts.tasks,10);
  assert.equal(counts.inspections,10);
  assert.equal(counts.serviceRecords,2);
  assert.equal(counts.currentPdfs,2);
  assert.equal(counts.reports,1);

  assert.equal((await call('POST','workorders',{contractId:sealed.value.id,no:'WO-P3-1',name:'WO-P3-1'},c.cookie)).status,403);
  assert.equal((await call('GET','workorders/'+wo1.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','files/'+bound.value.pdfFileId,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','reports/'+report.value.id,undefined,c.cookie)).status,403);
  const otherQr=await call('GET','qr/'+facilities[0].qrToken,undefined,c.cookie);
  assert.ok(otherQr.status>=400);

  mkdirSync(outDir,{recursive:true});
  writeFileSync(join(outDir,'phase3-api.json'),JSON.stringify({
    ids:{customer:customer.value.id,contract:sealed.value.id,wo1:wo1.value.id,wo2:wo2.value.id,report:report.value.id},
    counts,report:{version:afterRevise.value.version,pdf:bound.value.pdfFileId,sources:afterRevise.value.sources},
    draft:draftSave.value.workorderId,aclC:403,
  },null,2));
});
