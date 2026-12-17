import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';
import {
  baitTheftSummary,
  captureTotalsByScope,
  classifyFacilityType,
  customerPestTotal,
  inRodentCaptureDenominator,
  rodentCaptureSummary,
} from '../monitoring-rules.mjs';

const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';

test('phase 1 data can support confirmed statistics rules A B C E',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'simax-phase1-stats-'));
  process.env.SIMAX_ADMIN_USER='phase1-stats-admin';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  const backend=sharedBackend(dir);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    try{backend.db.close();}catch{}
    rmSync(dir,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  async function call(method,path,data,cookie,headers={}){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers,Cookie:cookie||''},
      body:data===undefined?undefined:JSON.stringify(data)});
    const value=await response.json().catch(()=>({}));
    return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function ok(method,path,data,cookie,headers){
    const reply=await call(method,path,data,cookie,headers);
    assert.ok(reply.status<300,method+' '+path+' '+reply.status+' '+JSON.stringify(reply.value));
    return reply.value;
  }
  function currentInspections(){
    return backend.db.prepare('SELECT workorder,facility,version,data FROM inspections').all().map(row=>{
      const data=JSON.parse(row.data);
      return {
        workorderId:row.workorder,facilityId:row.facility,version:row.version,
        status:data.status,counts:data.counts,type:data.context?.type,context:data.context,observedOn:data.observedOn,
      };
    });
  }
  const admin=(await call('POST','login',{username:'phase1-stats-admin',password})).cookie;
  const flyCounts=n=>({苍蝇:n,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0});

  const customerA=await ok('POST','customers',{name:'捕获累计客户'},admin);
  const contractA=await ok('POST','contracts',{customerId:customerA.id,name:'捕获合同'},admin);
  const drawingA=await ok('PUT','drawings/stats-lamp/publish',{
    customerId:customerA.id,name:'灭蝇灯图',
    document:{points:[{id:'p1',code:'MY-053',type:'灭蝇灯',area:'仓储'}]},
    points:[{id:'p1',code:'MY-053',type:'灭蝇灯',area:'仓储'}],
  },admin,{'Idempotency-Key':'stats-lamp-pub'});
  const lamp=drawingA.facilities[0];
  const token=lamp.qrToken;
  async function makeOrder(contractId,name,facilityId,counts,observedOn){
    const order=await ok('POST','workorders',{contractId,name,date:observedOn},admin);
    await ok('POST','workorders/'+order.id+'/tasks/initialize',undefined,admin);
    const saved=await ok('PUT','workorders/'+order.id+'/inspections/'+facilityId,{
      status:'已检查',counts,observedOn,
    },admin,{'Idempotency-Key':randomUUID()});
    return {order,saved};
  }
  const a1=await makeOrder(contractA.id,'WO-A1',lamp.id,flyCounts(10),'2026-12-01');
  const a2=await makeOrder(contractA.id,'WO-A2',lamp.id,flyCounts(18),'2026-12-08');
  const a3=await makeOrder(contractA.id,'WO-A3',lamp.id,flyCounts(25),'2026-12-15');
  const lampRows=()=>currentInspections().filter(row=>row.facilityId===lamp.id);
  assert.equal(customerPestTotal(lampRows(),'苍蝇'),53);
  const revised=await ok('PUT','workorders/'+a3.order.id+'/inspections/'+lamp.id,{
    version:a3.saved.version,status:'已检查',counts:flyCounts(20),observedOn:'2026-12-15',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(revised.counts.苍蝇,20);
  assert.equal(revised.observedOn,'2026-12-15');
  assert.equal(customerPestTotal(lampRows(),'苍蝇'),48);
  const revisionRows=backend.db.prepare("SELECT data FROM revisions WHERE kind='inspection' AND object=?").all(JSON.stringify([a3.order.id,lamp.id]));
  assert.equal(revisionRows.some(row=>JSON.parse(row.data).counts.苍蝇===25),true);
  const mistaken=48+revisionRows.reduce((sum,row)=>sum+Number(JSON.parse(row.data).counts?.苍蝇||0),0);
  assert.equal(mistaken,73);
  assert.equal(lamp.qrToken,token);

  const customerB=await ok('POST','customers',{name:'盗食去重客户'},admin);
  const contractB=await ok('POST','contracts',{customerId:customerB.id,name:'盗食合同'},admin);
  const baitPoints=Array.from({length:10},(_,index)=>({id:'b'+(index+1),code:'SE-'+String(index+1).padStart(2,'0'),type:'鼠饵站'}));
  const drawingB=await ok('PUT','drawings/stats-bait/publish',{
    customerId:customerB.id,name:'鼠饵图',document:{points:baitPoints},points:baitPoints,
  },admin,{'Idempotency-Key':'stats-bait-pub'});
  const baits=drawingB.facilities;
  assert.equal(baits.length,10);
  const bait1=baits.find(row=>row.code==='SE-01');
  const bait2=baits.find(row=>row.code==='SE-02');
  async function inspectBait(orderName,date,pairs){
    const order=await ok('POST','workorders',{contractId:contractB.id,name:orderName,date},admin);
    await ok('POST','workorders/'+order.id+'/tasks/initialize',undefined,admin);
    for(const [facility,level] of pairs){
      await ok('PUT','workorders/'+order.id+'/inspections/'+facility.id,{
        status:'已检查',counts:{'盗食情况':level},observedOn:date,
      },admin,{'Idempotency-Key':randomUUID()});
    }
    return order;
  }
  await inspectBait('WO-B1','2026-12-02',baits.map((facility,index)=>[facility,index===0||index===1?'少量盗食':'无盗食']));
  await inspectBait('WO-B2','2026-12-09',[[bait1,'大量盗食']]);
  await inspectBait('WO-B3','2026-12-14',[[bait1,'少量盗食']]);
  const baitSummary=baitTheftSummary({
    facilities:baits,
    inspections:currentInspections().filter(row=>baits.some(item=>item.id===row.facilityId)),
  });
  assert.equal(baitSummary.stolenCount,2);
  assert.notEqual(baitSummary.stolenCount,3);
  assert.equal(baitSummary.stolenFacilityIds.includes(bait1.id),true);
  assert.equal(baitSummary.stolenFacilityIds.includes(bait2.id),true);
  assert.equal(baitSummary.judgedCount,10);
  assert.equal(baitSummary.rate,20);

  const customerC=await ok('POST','customers',{name:'捕鼠分母客户'},admin);
  const contractC=await ok('POST','contracts',{customerId:customerC.id,name:'捕鼠合同'},admin);
  const rodentPoints=[
    ...Array.from({length:3},(_,index)=>({id:'sb'+index,code:'SB-'+index,type:'粘鼠板'})),
    ...Array.from({length:2},(_,index)=>({id:'sl'+index,code:'SL-'+index,type:'鼠笼'})),
    {id:'sc0',code:'SC-0',type:'视窗捕鼠器'},
    {id:'se0',code:'SE-X',type:'鼠饵站'},
    {id:'sj0',code:'SJ-0',type:'捕鼠夹'},
  ];
  const drawingC=await ok('PUT','drawings/stats-rodent/publish',{
    customerId:customerC.id,name:'捕鼠图',document:{points:rodentPoints},points:rodentPoints,
  },admin,{'Idempotency-Key':'stats-rodent-pub'});
  const rodentFacilities=drawingC.facilities;
  assert.equal(classifyFacilityType(rodentFacilities.find(row=>row.type==='视窗捕鼠器').type),'catcher');
  assert.equal(inRodentCaptureDenominator('鼠饵站'),false);
  assert.equal(inRodentCaptureDenominator('捕鼠夹'),false);
  const rodentOrder=await ok('POST','workorders',{contractId:contractC.id,name:'WO-C1',date:'2026-12-03'},admin);
  await ok('POST','workorders/'+rodentOrder.id+'/tasks/initialize',undefined,admin);
  const sticky=rodentFacilities.filter(row=>row.type==='粘鼠板');
  const cages=rodentFacilities.filter(row=>row.type==='鼠笼');
  const catcher=rodentFacilities.find(row=>row.type==='视窗捕鼠器');
  await ok('PUT','workorders/'+rodentOrder.id+'/inspections/'+sticky[0].id,{status:'已检查',counts:{老鼠:2},observedOn:'2026-12-03'},admin,{'Idempotency-Key':randomUUID()});
  await ok('PUT','workorders/'+rodentOrder.id+'/inspections/'+sticky[1].id,{status:'已检查',counts:{老鼠:1},observedOn:'2026-12-03'},admin,{'Idempotency-Key':randomUUID()});
  await ok('PUT','workorders/'+rodentOrder.id+'/inspections/'+cages[0].id,{status:'已检查',counts:{老鼠:3},observedOn:'2026-12-03'},admin,{'Idempotency-Key':randomUUID()});
  await ok('PUT','workorders/'+rodentOrder.id+'/inspections/'+catcher.id,{status:'已检查',counts:{老鼠:2},observedOn:'2026-12-03'},admin,{'Idempotency-Key':randomUUID()});
  const rodentLive=rodentCaptureSummary({
    facilities:rodentFacilities,
    inspections:currentInspections().filter(row=>rodentFacilities.some(item=>item.id===row.facilityId)),
  });
  assert.equal(rodentLive.trapFacilityCount,3+2+1);
  assert.equal(rodentLive.baitStationExcludedCount,1);
  assert.equal(rodentLive.dataGaps.snapTrapCount,1);
  assert.equal(rodentLive.positiveCount,4);
  assert.equal(rodentLive.actualCount,8);
  assert.equal(rodentLive.rule.officialCustomerReportFormula,'pending');

  const customerE=await ok('POST','customers',{name:'正式工单客户'},admin);
  const contractE=await ok('POST','contracts',{customerId:customerE.id,name:'正式合同'},admin);
  const drawingE=await ok('PUT','drawings/stats-formal/publish',{
    customerId:customerE.id,name:'正式图',
    document:{points:[{id:'e1',code:'MY-E1',type:'灭蝇灯'}]},
    points:[{id:'e1',code:'MY-E1',type:'灭蝇灯'}],
  },admin,{'Idempotency-Key':'stats-formal-pub'});
  const lampE=drawingE.facilities[0];
  const eOrders=[];
  for(const [name,count,date] of [['WO-E1',30,'2026-12-01'],['WO-E2',25,'2026-12-08'],['WO-E3',40,'2026-12-12'],['WO-E4',20,'2026-12-14']]){
    eOrders.push(await makeOrder(contractE.id,name,lampE.id,flyCounts(count),date));
  }
  const sig=await ok('POST','files',{customerId:customerE.id,type:'image/png',base64:pngB64},admin);
  async function archive(order,date,counts){
    const tasks=(await ok('GET','workorders/'+order.id+'/tasks',undefined,admin));
    const pdf=await ok('POST','files',{
      customerId:customerE.id,type:'application/pdf',
      base64:Buffer.from('%PDF-1.4\n'+ (order.no||order.name)+'\n'+date+'\n%%EOF\n').toString('base64'),
    },admin);
    return ok('POST','workorders/'+order.id+'/archive',{
      fileId:pdf.id,
      inspectionVersions:Object.fromEntries(tasks.tasks.map(item=>[item.facilityId,item.version])),
      signatures:{
        staff:{confirmed:true,name:'施工员',fileId:sig.id},
        client:{confirmed:true,name:'客户方',fileId:sig.id},
      },
      details:{
        meta:{workorderNo:order.no||order.name,date,customerId:customerE.id,contractId:contractE.id},
        devices:[{type:'灭蝇灯',code:lampE.code,counts,st:'已检查',sharedFacility:lampE.id}],
      },
    },admin);
  }
  const arch1=await archive(eOrders[0].order,'2026-12-01',flyCounts(30));
  const arch2=await archive(eOrders[1].order,'2026-12-08',flyCounts(25));
  const arch3=await archive(eOrders[2].order,'2026-12-12',flyCounts(40));
  const done1=await ok('GET','workorders/'+eOrders[0].order.id,undefined,admin);
  const done2=await ok('GET','workorders/'+eOrders[1].order.id,undefined,admin);
  const done3=await ok('GET','workorders/'+eOrders[2].order.id,undefined,admin);
  const open4=await ok('GET','workorders/'+eOrders[3].order.id,undefined,admin);
  assert.equal(done1.status,'done');
  assert.equal(done2.status,'done');
  assert.equal(done3.status,'done');
  assert.ok(done1.completedOn);
  assert.notEqual(open4.status,'done');
  assert.equal(open4.completedOn,undefined);
  const eRows=currentInspections().filter(row=>row.facilityId===lampE.id);
  const workordersById=new Map([
    [done1.id,done1],[done2.id,done2],[done3.id,done3],[open4.id,open4],
  ]);
  const split=captureTotalsByScope(eRows,workordersById,'苍蝇');
  assert.equal(split.internalTotal,115);
  assert.equal(split.formalTotal,95);
  const frozen=await ok('POST','reports',{
    customerId:customerE.id,contractId:contractE.id,from:'2026-12-01',to:'2026-12-31',
    name:'正式月报快照',html:'<div>formal-95</div>',status:'formal',
    sources:[arch1,arch2,arch3].map(item=>({id:item.id,version:item.version,date:item.details.meta.date})),
    stats:{formalFlies:95,orders:3},
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(frozen.stats.formalFlies,95);
  const arch4=await archive(eOrders[3].order,'2026-12-14',flyCounts(20));
  const afterDone=await ok('GET','workorders/'+eOrders[3].order.id,undefined,admin);
  assert.equal(afterDone.status,'done');
  const laterSplit=captureTotalsByScope(currentInspections().filter(row=>row.facilityId===lampE.id),new Map([
    [done1.id,done1],[done2.id,done2],[done3.id,done3],[afterDone.id,afterDone],
  ]),'苍蝇');
  assert.equal(laterSplit.formalTotal,115);
  const archivedReport=await ok('GET','reports/'+frozen.id,undefined,admin);
  assert.equal(archivedReport.stats.formalFlies,95);
  assert.equal(archivedReport.sources.length,3);
  assert.equal(arch4.version,1);
  assert.equal((await ok('GET','facilities/'+lamp.id,undefined,admin)).qrToken,token);
});
