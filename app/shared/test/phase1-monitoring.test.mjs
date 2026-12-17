import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import fields from '../../h5/js/inspection-dictionary.js';
import {sharedBackend} from '../backend.mjs';

test('phase 1 defense lines, inspection snapshots, dates, history and isolation',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'simax-phase1-'));
  process.env.SIMAX_ADMIN_USER='phase1-admin';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  const backend=sharedBackend(dir);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    backend.close?.();
    try{backend.db.close();}catch{}
    rmSync(dir,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const sql=(query,...params)=>backend.db.prepare(query).get(...params);
  const sqlAll=(query,...params)=>backend.db.prepare(query).all(...params);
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

  const admin=(await call('POST','login',{username:'phase1-admin',password})).cookie;
  const customerA=await ok('POST','customers',{name:'客户A'},admin);
  const customerB=await ok('POST','customers',{name:'客户B'},admin);
  const contractA=await ok('POST','contracts',{customerId:customerA.id,name:'合同A'},admin);
  const points=Array.from({length:6},(_,index)=>({
    id:'p'+(index+1),code:'MY-00'+(index+1),type:'灭蝇灯',area:index<3?'仓储成品':'通道',
    defenseLine:index<2?'outer':index<4?'passage':'buffer',
  }));
  const drawing=await ok('PUT','drawings/phase1-main/publish',{
    customerId:customerA.id,name:'主图',document:{points},points,
  },admin,{'Idempotency-Key':'publish-main-1'});
  assert.equal(drawing.facilities.length,6);
  const first=drawing.facilities.find(row=>row.code==='MY-001');
  assert.equal(first.defenseLine,'outer');
  assert.ok(first.qrToken);
  const token=first.qrToken;
  const facilityId=first.id;

  const again=await ok('PUT','drawings/phase1-main/publish',{
    customerId:customerA.id,name:'主图',document:{points},points,version:drawing.drawing.version,
  },admin,{'Idempotency-Key':'publish-main-2'});
  assert.equal(again.facilities.length,6);
  assert.equal(again.facilities.find(row=>row.id===facilityId).qrToken,token);
  assert.equal(again.facilities.find(row=>row.id===facilityId).defenseLine,'outer');
  assert.equal(sql("SELECT count(*) n FROM entities WHERE kind='facilities'").n,6);

  const keepLine=points.map(point=>point.id===first.pointId?{...point,area:'仓储成品-改'}:{id:point.id,code:point.code,type:point.type,area:point.area});
  const withoutLine=await ok('PUT','drawings/phase1-main/publish',{
    customerId:customerA.id,name:'主图',document:{points:keepLine},points:keepLine,version:again.drawing.version,
  },admin,{'Idempotency-Key':'publish-keep-line'});
  assert.equal(withoutLine.facilities.find(row=>row.id===facilityId).defenseLine,'outer');
  assert.equal(withoutLine.facilities.find(row=>row.id===facilityId).qrToken,token);

  const two=drawing.facilities.filter(row=>row.defenseLine==='buffer').slice(0,2);
  const batched=await ok('POST','facility-defense-line',{
    customerId:customerA.id,facilityIds:two.map(row=>row.id),defenseLine:'outer',
  },admin,{'Idempotency-Key':'batch-line-01'});
  assert.equal(batched.count,2);
  const afterBatch=await ok('GET','facilities',undefined,admin);
  const byId=Object.fromEntries(afterBatch.map(row=>[row.id,row]));
  assert.equal(byId[two[0].id].defenseLine,'outer');
  assert.equal(byId[two[1].id].defenseLine,'outer');
  const untouched=drawing.facilities.find(row=>row.code==='MY-003');
  assert.equal(byId[untouched.id].defenseLine,'passage');
  assert.equal(byId[untouched.id].code,'MY-003');
  assert.equal(byId[facilityId].qrToken,token);

  await ok('POST','facility-defense-line',{
    customerId:customerA.id,facilityIds:[facilityId],defenseLine:'unset',
  },admin,{'Idempotency-Key':'batch-unset-1'});
  assert.equal((await ok('GET','facilities/'+facilityId,undefined,admin)).defenseLine,'unset');
  await ok('POST','facility-defense-line',{
    customerId:customerA.id,facilityIds:[facilityId],defenseLine:'outer',
  },admin,{'Idempotency-Key':'batch-restore1'});

  const order1=await ok('POST','workorders',{contractId:contractA.id,name:'工单11月',date:'2026-11-28'},admin);
  await ok('POST','workorders/'+order1.id+'/tasks/initialize',undefined,admin);
  const saved1=await ok('PUT','workorders/'+order1.id+'/inspections/'+facilityId,{
    status:'已检查',counts:{苍蝇:30,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(saved1.context.defenseLine,'outer');
  assert.equal(saved1.context.source,'inspection-time-facility');
  const observedFirst=saved1.observedOn;
  assert.equal(saved1.counts.苍蝇,30);
  const firstSavedAt=saved1.firstSavedAt;

  await ok('POST','facility-defense-line',{
    customerId:customerA.id,facilityIds:[facilityId],defenseLine:'passage',
  },admin,{'Idempotency-Key':'move-line-01'});
  assert.equal((await ok('GET','facilities/'+facilityId,undefined,admin)).defenseLine,'passage');
  assert.equal((await ok('GET','facilities/'+facilityId,undefined,admin)).qrToken,token);

  const order2=await ok('POST','workorders',{contractId:contractA.id,name:'工单12月',date:'2026-12-03'},admin);
  await ok('POST','workorders/'+order2.id+'/tasks/initialize',undefined,admin);
  const saved2=await ok('PUT','workorders/'+order2.id+'/inspections/'+facilityId,{
    status:'已检查',counts:{苍蝇:20,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},observedOn:'2026-12-03',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(saved2.context.defenseLine,'passage');
  assert.equal(saved2.counts.苍蝇,20);

  const history=await ok('GET','facilities/'+facilityId+'/history',undefined,admin);
  assert.equal(history.length,2);
  const rowNov=history.find(row=>row.workorderId===order1.id);
  const rowDec=history.find(row=>row.workorderId===order2.id);
  assert.equal(rowNov.historicalDefenseLine,'outer');
  assert.equal(rowNov.counts.苍蝇,30);
  assert.equal(rowNov.observedOn,observedFirst);
  assert.equal(rowNov.dateSource,'observedOn');
  assert.equal(rowNov.contextSource,'inspection-time-facility');
  assert.equal(rowDec.historicalDefenseLine,'passage');
  assert.equal(rowDec.counts.苍蝇,20);
  assert.equal(rowNov.customerId,customerA.id);
  assert.equal(rowNov.contractId,contractA.id);

  const revised=await ok('PUT','workorders/'+order1.id+'/inspections/'+facilityId,{
    version:saved1.version,status:'已检查',counts:{苍蝇:25,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},observedOn:observedFirst,
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(revised.counts.苍蝇,25);
  assert.equal(revised.observedOn,observedFirst);
  assert.equal(revised.firstSavedAt,firstSavedAt);
  assert.equal(revised.context.defenseLine,'outer');
  assert.equal(revised.version,saved1.version+1);
  assert.notEqual(revised.updatedAt,saved1.updatedAt);
  const stillOne=sql('SELECT count(*) n FROM inspections WHERE workorder=? AND facility=?',order1.id,facilityId);
  assert.equal(stillOne.n,1);
  const oldRev=sqlAll("SELECT version,data FROM revisions WHERE kind='inspection' AND object=?",JSON.stringify([order1.id,facilityId]));
  assert.equal(oldRev.some(row=>JSON.parse(row.data).counts.苍蝇===30),true);
  const later=await ok('GET','workorders/'+order2.id+'/inspections/'+facilityId,undefined,admin);
  assert.equal(later.result.counts.苍蝇,20);
  assert.equal(later.result.context.defenseLine,'passage');
  const dated=drawing.facilities.find(row=>row.code==='MY-003');
  const firstDate=await ok('PUT','workorders/'+order1.id+'/inspections/'+dated.id,{
    status:'已检查',counts:{苍蝇:4,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},observedOn:'2026-11-28',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(firstDate.observedOn,'2026-11-28');
  const datedEdit=await ok('PUT','workorders/'+order1.id+'/inspections/'+dated.id,{
    version:firstDate.version,status:'已检查',counts:{苍蝇:5,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},observedOn:'2026-11-28',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(datedEdit.observedOn,'2026-11-28');
  assert.equal(datedEdit.counts.苍蝇,5);
  assert.equal(datedEdit.firstSavedAt,firstDate.firstSavedAt);

  const offline=await ok('PUT','workorders/'+order2.id+'/inspections/'+
    drawing.facilities.find(row=>row.code==='MY-002').id,{
    status:'已检查',counts:{苍蝇:7,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},observedOn:'2026-11-30',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(offline.observedOn,'2026-11-30');
  assert.notEqual(offline.updatedAt.slice(0,10),'1999-01-01');

  const stale=await ok('POST','facilities',{customerId:customerA.id,code:'SE-OLD',type:'鼠饵站',status:'active'},admin);
  const oldOrder=await ok('POST','workorders',{contractId:contractA.id,name:'旧数据工单',date:'2026-10-08'},admin);
  await ok('POST','workorders/'+oldOrder.id+'/tasks/initialize',undefined,admin);
  await ok('PUT','workorders/'+oldOrder.id+'/inspections/'+stale.id,{
    status:'已检查',counts:{'盗食情况':'少量盗食'},actions:['更换诱饵'],materials:{bait:20},materialUnits:{bait:'g'},
    materialProducts:{bait:{name:'溴敌隆蜡块毒饵',source:'manual',auto:true}},observedOn:'2026-10-08',
  },admin,{'Idempotency-Key':randomUUID()});
  backend.db.prepare("UPDATE inspections SET data=json_remove(data,'$.context','$.observedOn','$.firstSavedAt') WHERE facility=?").run(stale.id);
  const beforeOld=sql('SELECT data FROM inspections WHERE facility=?',stale.id).data;
  assert.equal(JSON.parse(beforeOld).context,undefined);
  const oldHistory=await ok('GET','facilities/'+stale.id+'/history',undefined,admin);
  assert.equal(oldHistory[0].contextSource,'task-snapshot');
  assert.equal(oldHistory[0].historicalDefenseLineLabel,'当时未记录');
  assert.equal(oldHistory[0].dateUncertain,true);
  assert.equal(sql('SELECT data FROM inspections WHERE facility=?',stale.id).data,beforeOld);

  const bait=stale;
  const baitSaved=await ok('GET','workorders/'+oldOrder.id+'/tasks',undefined,admin);
  const baitTask=baitSaved.tasks.find(item=>item.facilityId===bait.id);
  assert.equal(baitTask.result.counts['盗食情况'],'少量盗食');
  assert.equal(baitTask.result.materials.bait,20);
  assert.deepEqual(fields.sortTasks([
    {facilityId:'c',facility:{code:'SE-10'},result:{status:'已检查'}},
    {facilityId:'a',facility:{code:'SE-2'}},
  ]).map(item=>item.facilityId),['a','c']);
  assert.equal(fields.baitDefaultGrams,20);
  assert.equal(fields.baitLabels['少量盗食'].includes('50%'),true);

  const emptyPoints=[{id:'e1',code:'SB-E1',type:'粘鼠板'}];
  const emptyDrawing=await ok('PUT','drawings/phase1-empty/publish',{
    customerId:customerA.id,name:'空图',document:{points:emptyPoints},points:emptyPoints,
  },admin,{'Idempotency-Key':'empty-publish'});
  const emptyImpact=await ok('GET','drawings/phase1-empty/deletion-impact',undefined,admin);
  const removed=await ok('DELETE','drawings/phase1-empty',{
    version:emptyImpact.version,impactToken:emptyImpact.impactToken,reason:'无历史图纸清理',
  },admin,{'Idempotency-Key':'delete-empty'});
  assert.equal(removed.archived,false);
  assert.equal((await call('GET','facilities/'+emptyDrawing.facilities[0].id,undefined,admin)).status,404);

  const liveImpact=await ok('GET','drawings/phase1-main/deletion-impact',undefined,admin);
  const archived=await ok('DELETE','drawings/phase1-main',{
    version:liveImpact.version,impactToken:liveImpact.impactToken,reason:'保留巡查历史',adjustOpenTasks:true,
  },admin,{'Idempotency-Key':'delete-live1'});
  assert.equal(archived.archived,true);
  const retiredHistory=await ok('GET','facilities/'+facilityId+'/history',undefined,admin);
  assert.equal(retiredHistory.length,2);
  assert.equal(retiredHistory.find(row=>row.workorderId===order1.id).counts.苍蝇,25);
  assert.equal((await call('PUT','workorders/'+order2.id+'/inspections/'+facilityId,{
    version:saved2.version,status:'已检查',counts:{苍蝇:21,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},
  },admin,{'Idempotency-Key':randomUUID()})).status,409);
  const qrBody=await ok('GET','qr/'+token,undefined,admin);
  assert.equal(qrBody.id,facilityId);
  assert.equal(qrBody.qrToken,token);
  assert.equal(qrBody.status,'retired');

  const staffPassword=randomUUID();
  await ok('POST','users',{username:'phase1-staff',password:staffPassword,confirmPassword:staffPassword,
    customerIds:[customerB.id],modulePermissions:['facility']},admin);
  const firstLogin=await call('POST','login',{username:'phase1-staff',password:staffPassword});
  const nextPassword=randomUUID();
  await ok('POST','password',{currentPassword:staffPassword,password:nextPassword,confirmPassword:nextPassword},firstLogin.cookie);
  const staff=(await call('POST','login',{username:'phase1-staff',password:nextPassword})).cookie;
  assert.equal((await call('GET','facilities/'+facilityId+'/history',undefined,staff)).status,403);
  assert.equal((await call('POST','facility-defense-line',{
    customerId:customerA.id,facilityIds:[facilityId],defenseLine:'buffer',
  },staff)).status,403);
  assert.equal((await call('GET','qr/'+token,undefined,staff)).status,403);

  const snapshot=join(dir,'phase1-backup.sqlite');
  await backend.backup(snapshot);
  backend.db.prepare("UPDATE inspections SET data=json_remove(data,'$.context','$.observedOn') WHERE facility=?").run(facilityId);
  const stripped=await ok('GET','facilities/'+facilityId+'/history',undefined,admin);
  const strippedNov=stripped.find(row=>row.workorderId===order1.id);
  assert.equal(strippedNov.dateSource,'firstSavedAt');
  assert.equal(strippedNov.contextSource,'task-snapshot');
  assert.equal(strippedNov.dateUncertain,false);
  const snap=new DatabaseSync(snapshot,{readOnly:true});
  try{
    const backed=JSON.parse(snap.prepare('SELECT data FROM inspections WHERE facility=? AND workorder=?').get(facilityId,order1.id).data);
    assert.equal(backed.context.defenseLine,'outer');
    assert.equal(backed.observedOn,observedFirst);
  }finally{snap.close();}
});
