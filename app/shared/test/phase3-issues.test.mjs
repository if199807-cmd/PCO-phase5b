import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,cpSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const fly=n=>({苍蝇:n,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0});

test('phase 3 issue remediation T01-T15',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'simax-phase3-'));
  process.env.SIMAX_ADMIN_USER='phase3-admin';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  const backend=sharedBackend(dir);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{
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
  const admin=(await call('POST','login',{username:'phase3-admin',password})).cookie;
  const customer=await ok('POST','customers',{name:'问题客户A'},admin);
  const other=await ok('POST','customers',{name:'问题客户B'},admin);
  const contract=await ok('POST','contracts',{customerId:customer.id,name:'问题合同1'},admin);
  const order=await ok('POST','workorders',{contractId:contract.id,name:'WO-ISSUE-1',date:'2026-12-01'},admin);
  const photo=await ok('POST','files',{customerId:customer.id,type:'image/png',base64:pngB64},admin);
  const payload={
    customerId:customer.id,contractId:contract.id,workorderId:order.id,
    category:'门窗及通道问题',title:'物流入口门缝',description:'物流入口门缝约8毫米，存在鼠类侵入风险',
    risk:'高',party:'甲方负责',ownerName:'仓管',measure:'封堵至3毫米以内',foundOn:'2026-12-01',photoIds:[photo.id],
  };
  const key=randomUUID();
  const created=await ok('POST','issues',payload,admin,{'Idempotency-Key':key});
  assert.equal(created.customerId,customer.id);
  assert.equal(created.contractId,contract.id);
  assert.equal(created.workorderId,order.id);
  assert.equal(created.foundByName,'phase3-admin');
  assert.deepEqual(created.photoIds,[photo.id]);
  assert.equal(created.status,'待整改');
  assert.match(created.no,/^WT-\d{4}$/);
  const again=await ok('POST','issues',payload,admin,{'Idempotency-Key':key});
  assert.equal(again.id,created.id);
  const listed=await ok('GET','issues?customerId='+customer.id,undefined,admin);
  assert.equal(listed.total,1);

  const lamp=(await ok('PUT','drawings/p3-lamp/publish',{customerId:customer.id,name:'问题灯',document:{points:[{id:'l',code:'MY-P3',type:'灭蝇灯',area:'仓储'}]},points:[{id:'l',code:'MY-P3',type:'灭蝇灯',area:'仓储'}]},admin,{'Idempotency-Key':randomUUID()})).facilities[0];
  await ok('POST','workorders/'+order.id+'/tasks/initialize',undefined,admin);
  await ok('PUT','workorders/'+order.id+'/inspections/'+lamp.id,{status:'已检查',counts:fly(1),observedOn:'2026-12-01'},admin,{'Idempotency-Key':randomUUID()});
  const tasks=await ok('GET','workorders/'+order.id+'/tasks',undefined,admin);
  const sig=await ok('POST','files',{customerId:customer.id,type:'image/png',base64:pngB64},admin);
  const pdf=await ok('POST','files',{customerId:customer.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nphase3\n%%EOF\n').toString('base64')},admin);
  await ok('POST','workorders/'+order.id+'/archive',{
    fileId:pdf.id,
    inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
    signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
    details:{meta:{workorderNo:order.no||order.name,date:'2026-12-01',customerId:customer.id,contractId:contract.id},devices:[]},
  },admin);
  const contract2=await ok('POST','contracts',{customerId:customer.id,name:'问题合同2'},admin);
  const order2=await ok('POST','workorders',{contractId:contract2.id,name:'WO-ISSUE-2',date:'2026-12-08'},admin);
  const reminder=await ok('GET','issue-reminders?customerId='+customer.id+'&workorderId='+order2.id,undefined,admin);
  assert.equal(reminder.total,1);
  assert.equal(reminder.high,1);
  assert.equal(reminder.issues[0].id,created.id);
  assert.equal(reminder.issues[0].status,'待整改');

  const missed=await ok('POST','issues/'+created.id+'/reviews',{
    version:created.version,result:'未改善',reviewedOn:'2026-12-02',note:'门缝仍在',workorderId:order2.id,
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(missed.issue.status,'待整改');
  assert.equal(missed.issue.recurCount,0);
  assert.equal(missed.issue.photoIds[0],photo.id);
  assert.equal(missed.issue.description,payload.description);
  const improved=await ok('POST','issues/'+created.id+'/reviews',{
    version:missed.issue.version,result:'已改善',reviewedOn:'2026-12-03',note:'已封堵',photoIds:[photo.id],
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(improved.issue.status,'已改善');
  const quiet=await ok('GET','issue-reminders?customerId='+customer.id+'&workorderId='+order2.id,undefined,admin);
  assert.equal(quiet.total,0);
  const recurred=await ok('POST','issues/'+created.id+'/reviews',{
    version:improved.issue.version,result:'已复发',reviewedOn:'2026-12-04',note:'门缝再次张开',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(recurred.issue.recurCount,1);
  assert.equal(recurred.issue.status,'已复发');
  const reminded=await ok('GET','issue-reminders?customerId='+customer.id+'&workorderId='+order2.id,undefined,admin);
  assert.equal(reminded.total,1);
  const fixedAgain=await ok('POST','issues/'+created.id+'/reviews',{
    version:recurred.issue.version,result:'已改善',reviewedOn:'2026-12-05',note:'再次封堵',
  },admin,{'Idempotency-Key':randomUUID()});
  const recurKey=randomUUID();
  const second=await ok('POST','issues/'+created.id+'/reviews',{
    version:fixedAgain.issue.version,result:'已复发',reviewedOn:'2026-12-06',note:'第三次张开',
  },admin,{'Idempotency-Key':recurKey});
  const replay=await ok('POST','issues/'+created.id+'/reviews',{
    version:fixedAgain.issue.version,result:'已复发',reviewedOn:'2026-12-06',note:'第三次张开',
  },admin,{'Idempotency-Key':recurKey});
  assert.equal(second.issue.recurCount,2);
  assert.equal(replay.issue.recurCount,2);
  const extra=await call('POST','issues/'+created.id+'/reviews',{
    version:second.issue.version,result:'已复发',reviewedOn:'2026-12-07',note:'不应再记',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(extra.status,409);
  const history=await ok('GET','issues/'+created.id+'/reviews',undefined,admin);
  assert.equal(history.filter(item=>item.recur).length,2);

  const stale=await call('POST','issues/'+created.id+'/reviews',{
    version:improved.issue.version,result:'已改善',reviewedOn:'2026-12-08',note:'旧版本',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(stale.status,409);

  const rateCustomer=await ok('POST','customers',{name:'改善率客户'},admin);
  async function makeIssue(foundOn,title){
    return ok('POST','issues',{
      customerId:rateCustomer.id,category:'其他问题',title,description:title,risk:'中',party:'乙方负责',foundOn,
    },admin,{'Idempotency-Key':randomUUID()});
  }
  const legacy=[];
  for(let index=0;index<15;index++)legacy.push(await makeIssue('2026-10-01','遗留'+index));
  const fresh=[];
  for(let index=0;index<10;index++)fresh.push(await makeIssue('2026-11-05','新增'+index));
  const relapsed=[];
  for(let index=0;index<5;index++){
    const issue=await makeIssue('2026-09-01','复发'+index);
    const done=await ok('POST','issues/'+issue.id+'/reviews',{version:issue.version,result:'已改善',reviewedOn:'2026-10-20',note:'当时已好'},admin,{'Idempotency-Key':randomUUID()});
    relapsed.push(await ok('POST','issues/'+done.issue.id+'/reviews',{version:done.issue.version,result:'已复发',reviewedOn:'2026-11-10',note:'再次出现'},admin,{'Idempotency-Key':randomUUID()}));
  }
  for(const issue of legacy.slice(0,14)){
    await ok('POST','issues/'+issue.id+'/reviews',{version:issue.version,result:'已改善',reviewedOn:'2026-11-20',note:'已处理'},admin,{'Idempotency-Key':randomUUID()});
  }
  for(const issue of fresh){
    await ok('POST','issues/'+issue.id+'/reviews',{version:issue.version,result:'已改善',reviewedOn:'2026-11-21',note:'已处理'},admin,{'Idempotency-Key':randomUUID()});
  }
  const november=await ok('GET','issue-stats?customerId='+rateCustomer.id+'&from=2026-11-01&to=2026-11-30',undefined,admin);
  assert.equal(november.trackedCount,30);
  assert.equal(november.improvedCount,24);
  assert.equal(november.rate,80);
  const overlap=await makeIssue('2026-11-08','同月复发');
  const overlapFixed=await ok('POST','issues/'+overlap.id+'/reviews',{version:overlap.version,result:'已改善',reviewedOn:'2026-11-09',note:'先改善'},admin,{'Idempotency-Key':randomUUID()});
  await ok('POST','issues/'+overlapFixed.issue.id+'/reviews',{version:overlapFixed.issue.version,result:'已复发',reviewedOn:'2026-11-12',note:'同月复发'},admin,{'Idempotency-Key':randomUUID()});
  const overlapped=await ok('GET','issue-stats?customerId='+rateCustomer.id+'&from=2026-11-01&to=2026-11-30',undefined,admin);
  assert.equal(overlapped.trackedCount,31);
  assert.equal(overlapped.newIds.includes(overlap.id)&&overlapped.recurredIds.includes(overlap.id),true);

  const historyCustomer=await ok('POST','customers',{name:'历史状态客户'},admin);
  const historical=await ok('POST','issues',{
    customerId:historyCustomer.id,category:'环境卫生问题',title:'地面积水',description:'地面积水',risk:'低',party:'双方配合',foundOn:'2026-10-02',
  },admin,{'Idempotency-Key':randomUUID()});
  const historicalFixed=await ok('POST','issues/'+historical.id+'/reviews',{
    version:historical.version,result:'已改善',reviewedOn:'2026-11-30',note:'已清理',
  },admin,{'Idempotency-Key':randomUUID()});
  await ok('POST','issues/'+historical.id+'/reviews',{
    version:historicalFixed.issue.version,result:'已复发',reviewedOn:'2026-12-10',note:'再次积水',
  },admin,{'Idempotency-Key':randomUUID()});
  const novemberHistory=await ok('GET','issue-stats?customerId='+historyCustomer.id+'&from=2026-11-01&to=2026-11-30',undefined,admin);
  const decemberHistory=await ok('GET','issue-stats?customerId='+historyCustomer.id+'&from=2026-12-01&to=2026-12-31',undefined,admin);
  assert.equal(novemberHistory.improvedCount,1);
  assert.equal(novemberHistory.confirmedImprovedIds.includes(historical.id),true);
  assert.equal(decemberHistory.improvedCount,0);
  assert.equal(decemberHistory.recurrence.recurrenceEventCount,1);
  assert.equal(decemberHistory.openAtEndCount,1);

  const foreign=await ok('POST','issues',{
    customerId:other.id,category:'其他问题',title:'客户B问题',description:'不能被A看到',risk:'低',party:'乙方负责',foundOn:'2026-12-01',
  },admin,{'Idempotency-Key':randomUUID()});
  const staffPassword=randomUUID();
  await ok('POST','users',{
    username:'phase3-staff',password:staffPassword,confirmPassword:staffPassword,customerIds:[customer.id],
    modulePermissions:['issue','service'],actionPermissions:{issue:['view','create','edit','submit'],service:['view','submit']},
  },admin);
  const firstLogin=await call('POST','login',{username:'phase3-staff',password:staffPassword});
  const nextPassword=randomUUID();
  await ok('POST','password',{currentPassword:staffPassword,password:nextPassword,confirmPassword:nextPassword},firstLogin.cookie);
  const staff=(await call('POST','login',{username:'phase3-staff',password:nextPassword})).cookie;
  assert.equal((await call('GET','issues/'+foreign.id,undefined,staff)).status,403);
  assert.equal((await call('POST','issues/'+foreign.id+'/reviews',{version:foreign.version,result:'已改善',reviewedOn:'2026-12-02',note:'越权'},staff,{'Idempotency-Key':randomUUID()})).status,403);
  assert.equal((await call('GET','issue-stats?customerId='+other.id+'&from=2026-12-01&to=2026-12-31',undefined,staff)).status,403);
  const otherPhoto=await ok('POST','files',{customerId:other.id,type:'image/png',base64:pngB64},admin);
  assert.equal((await call('POST','issues',{...payload,title:'串客户照片',photoIds:[otherPhoto.id]},staff,{'Idempotency-Key':randomUUID()})).status,403);
  assert.equal((await call('POST','issues',{customerId:customer.id,category:'其他问题',title:'管理员串照片',description:'不能挂其他客户照片',risk:'低',party:'乙方负责',foundOn:'2026-12-01',photoIds:[otherPhoto.id]},admin,{'Idempotency-Key':randomUUID()})).status,409);
  const noModulePassword=randomUUID();
  await ok('POST','users',{
    username:'phase3-plain',password:noModulePassword,confirmPassword:noModulePassword,customerIds:[customer.id],
    modulePermissions:['service'],actionPermissions:{service:['view','submit']},
  },admin);
  const plainFirst=await call('POST','login',{username:'phase3-plain',password:noModulePassword});
  const plainNext=randomUUID();
  await ok('POST','password',{currentPassword:noModulePassword,password:plainNext,confirmPassword:plainNext},plainFirst.cookie);
  const plain=(await call('POST','login',{username:'phase3-plain',password:plainNext})).cookie;
  assert.equal((await call('GET','issues?customerId='+customer.id,undefined,plain)).status,403);

  const linked=(await ok('PUT','drawings/p3-link/publish',{
    customerId:customer.id,name:'关联图',document:{points:[{id:'s',code:'SB-P3',type:'粘鼠板',area:'月台'}]},points:[{id:'s',code:'SB-P3',type:'粘鼠板',area:'月台'}],
  },admin,{'Idempotency-Key':randomUUID()})).facilities[0];
  const linkedIssue=await ok('POST','issues',{
    customerId:customer.id,facilityId:linked.id,category:'虫控设施异常',title:'粘鼠板破损',description:'粘鼠板破损',risk:'中',party:'乙方负责',foundOn:'2026-12-02',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(linkedIssue.area,'月台');
  const retired=await ok('GET','facilities/'+linked.id,undefined,admin);
  await ok('PUT','facilities/'+linked.id,{version:retired.version,customerId:customer.id,code:retired.code,type:retired.type,drawingId:retired.drawingId,pointId:retired.pointId,status:'retired'},admin);
  const impact=await ok('GET','drawings/p3-link/deletion-impact',undefined,admin);
  await ok('DELETE','drawings/p3-link',{version:impact.version,impactToken:impact.impactToken,reason:'图纸删除后问题仍保留',adjustOpenTasks:true},admin,{'Idempotency-Key':randomUUID()});
  const kept=await ok('GET','issues/'+linkedIssue.id,undefined,admin);
  assert.equal(kept.issue.description,'粘鼠板破损');
  assert.equal(kept.issue.area,'月台');

  const backupCustomer=await ok('POST','customers',{name:'备份客户'},admin);
  const backupPhoto=await ok('POST','files',{customerId:backupCustomer.id,type:'image/png',base64:pngB64},admin);
  const backupIssue=await ok('POST','issues',{
    customerId:backupCustomer.id,category:'其他问题',title:'备份问题',description:'备份描述',risk:'高',party:'甲方负责',foundOn:'2026-12-01',photoIds:[backupPhoto.id],
  },admin,{'Idempotency-Key':randomUUID()});
  const snapshot=join(dir,'phase3-backup.sqlite');
  await backend.backup(snapshot);
  await ok('POST','issues/'+backupIssue.id+'/reviews',{version:backupIssue.version,result:'已改善',reviewedOn:'2026-12-02',note:'备份后才改善'},admin,{'Idempotency-Key':randomUUID()});
  const restoreDir=mkdtempSync(join(tmpdir(),'simax-phase3-restore-'));
  mkdirSync(join(restoreDir,'files'),{recursive:true});
  cpSync(join(dir,'files'),join(restoreDir,'files'),{recursive:true});
  cpSync(snapshot,join(restoreDir,'simax.sqlite'));
  const restored=sharedBackend(restoreDir);
  const restoreServer=createServer((req,res)=>restored.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>restoreServer.listen(0,'127.0.0.1',resolve));
  t.after(()=>{
    restoreServer.closeIdleConnections?.();
    restoreServer.closeAllConnections?.();
    restoreServer.close();
    try{restored.db.close();}catch{}
    try{rmSync(restoreDir,{recursive:true,force:true,maxRetries:2});}catch{}
  });
  const restoreBase='http://127.0.0.1:'+restoreServer.address().port+'/api/';
  const restoreLogin=await fetch(restoreBase+'login',{method:'POST',headers:{'Content-Type':'application/json',Connection:'close'},body:JSON.stringify({username:'phase3-admin',password})});
  const restoreCookie=restoreLogin.headers.get('set-cookie').split(';')[0];
  const restoreIssue=await fetch(restoreBase+'issues/'+backupIssue.id,{headers:{Cookie:restoreCookie,Connection:'close'}});
  const restoreValue=await restoreIssue.json();
  assert.equal(restoreIssue.status,200);
  assert.equal(restoreValue.issue.status,'待整改');
  assert.equal(restoreValue.issue.recurCount,0);
  assert.deepEqual(restoreValue.issue.photoIds,[backupPhoto.id]);
  assert.equal(restoreValue.reviews.length,0);
  const restoreFile=await fetch(restoreBase+'files/'+backupPhoto.id+'?inline=1',{headers:{Cookie:restoreCookie,Connection:'close'}});
  assert.equal(restoreFile.status,200);
});
