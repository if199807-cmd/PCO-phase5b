import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

test('phase 3.5 issue follow-up T01-T04 and close permission',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'simax-phase35-issue-'));
  process.env.SIMAX_ADMIN_USER='phase35-admin';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  const backend=sharedBackend(dir);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{
    server.closeIdleConnections?.();server.closeAllConnections?.();server.close();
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
  const admin=(await call('POST','login',{username:'phase35-admin',password})).cookie;
  const customer=await ok('POST','customers',{name:'阶段35客户A'},admin);
  const other=await ok('POST','customers',{name:'阶段35客户B'},admin);
  const oldContract=await ok('POST','contracts',{customerId:customer.id,name:'C01'},admin);
  const nextContract=await ok('POST','contracts',{customerId:customer.id,name:'C02'},admin);
  const first=await ok('POST','workorders',{contractId:oldContract.id,name:'WO-001',date:'2026-12-01'},admin);
  const second=await ok('POST','workorders',{contractId:oldContract.id,name:'WO-002',date:'2026-12-08'},admin);
  const third=await ok('POST','workorders',{contractId:nextContract.id,name:'WO-003',date:'2026-12-12'},admin);
  const issue=await ok('POST','issues',{
    customerId:customer.id,contractId:oldContract.id,workorderId:first.id,
    category:'门窗及通道问题',title:'物流入口门缝 <b>加粗</b>',description:'描述 <script>bad()</script>',
    risk:'高',party:'甲方负责',foundOn:'2026-12-01',
  },admin,{'Idempotency-Key':randomUUID()});
  const missed=await ok('POST','issues/'+issue.id+'/reviews',{
    version:issue.version,result:'未改善',reviewedOn:'2026-12-08',note:'仍未封堵',workorderId:second.id,contractId:oldContract.id,
  },admin,{'Idempotency-Key':randomUUID()});
  const improved=await ok('POST','issues/'+issue.id+'/reviews',{
    version:missed.issue.version,result:'已改善',reviewedOn:'2026-12-12',note:'已封堵',workorderId:third.id,
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(improved.issue.workorderId,first.id);
  assert.equal(improved.issue.contractId,oldContract.id);
  assert.equal(missed.review.workorderId,second.id);
  assert.equal(missed.review.contractId,oldContract.id);
  assert.equal(improved.review.workorderId,third.id);
  assert.equal(improved.review.contractId,nextContract.id);
  const secondReminder=await ok('GET','issue-reminders?customerId='+customer.id+'&workorderId='+second.id,undefined,admin);
  const thirdReminder=await ok('GET','issue-reminders?customerId='+customer.id+'&workorderId='+third.id,undefined,admin);
  assert.equal(secondReminder.reviewedIssuesOnWorkorder,1);
  assert.equal(secondReminder.reviewedEventsOnWorkorder,1);
  assert.equal(thirdReminder.reviewedIssuesOnWorkorder,1);
  assert.equal(thirdReminder.total,0);
  const crossed=await call('POST','issues/'+issue.id+'/reviews',{
    version:improved.issue.version,result:'本次未复查',reviewedOn:'2026-12-13',note:'合同不匹配',
    workorderId:third.id,contractId:oldContract.id,
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(crossed.status,409);

  const orderIssue=await ok('POST','issues',{
    customerId:customer.id,contractId:oldContract.id,workorderId:first.id,
    category:'其他问题',title:'倒序复发',description:'倒序复发',risk:'中',party:'乙方负责',foundOn:'2026-12-01',
  },admin,{'Idempotency-Key':randomUUID()});
  const orderFixed=await ok('POST','issues/'+orderIssue.id+'/reviews',{
    version:orderIssue.version,result:'已改善',reviewedOn:'2026-12-10',note:'已处理',
  },admin,{'Idempotency-Key':randomUUID()});
  const reversed=await call('POST','issues/'+orderIssue.id+'/reviews',{
    version:orderFixed.issue.version,result:'已复发',reviewedOn:'2026-12-05',note:'补录',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(reversed.status,409);
  const reviewsAfterReject=await ok('GET','issues/'+orderIssue.id+'/reviews',undefined,admin);
  assert.equal(reviewsAfterReject.length,1);
  const recurred=await ok('POST','issues/'+orderIssue.id+'/reviews',{
    version:orderFixed.issue.version,result:'已复发',reviewedOn:'2026-12-12',note:'再次出现',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(recurred.issue.recurCount,1);
  assert.equal(recurred.issue.status,'已复发');
  const december=await ok('GET','issue-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31',undefined,admin);
  const orderDetail=december.details.find(item=>item.id===orderIssue.id);
  assert.equal(orderDetail.currentRecurCount,1);
  assert.equal(december.recurrence.recurrenceEventCount,1);

  const historyCustomer=await ok('POST','customers',{name:'历史明细客户'},admin);
  const historical=await ok('POST','issues',{
    customerId:historyCustomer.id,category:'环境卫生问题',title:'地面积水',description:'地面积水',risk:'低',party:'双方配合',foundOn:'2026-10-02',
  },admin,{'Idempotency-Key':randomUUID()});
  const historicalFixed=await ok('POST','issues/'+historical.id+'/reviews',{
    version:historical.version,result:'已改善',reviewedOn:'2026-11-30',note:'已清理',
  },admin,{'Idempotency-Key':randomUUID()});
  await ok('POST','issues/'+historical.id+'/reviews',{
    version:historicalFixed.issue.version,result:'已复发',reviewedOn:'2026-12-10',note:'再次积水',
  },admin,{'Idempotency-Key':randomUUID()});
  const november=await ok('GET','issue-stats?customerId='+historyCustomer.id+'&from=2026-11-01&to=2026-11-30',undefined,admin);
  const row=november.details.find(item=>item.id===historical.id);
  assert.equal(november.rate,100);
  assert.equal(row.statusAtPeriodEnd,'已改善');
  assert.equal(row.currentStatus,'已复发');
  assert.equal(row.confirmedImproved,true);
  assert.equal(row.recurredInPeriod,false);

  const staffPassword=randomUUID();
  await ok('POST','users',{
    username:'phase35-staff',password:staffPassword,confirmPassword:staffPassword,customerIds:[customer.id],
    modulePermissions:['issue'],actionPermissions:{issue:['view','create','edit','submit']},
  },admin);
  const firstLogin=await call('POST','login',{username:'phase35-staff',password:staffPassword});
  const nextPassword=randomUUID();
  await ok('POST','password',{currentPassword:staffPassword,password:nextPassword,confirmPassword:nextPassword},firstLogin.cookie);
  const staff=(await call('POST','login',{username:'phase35-staff',password:nextPassword})).cookie;
  const foreign=await ok('POST','issues',{
    customerId:other.id,category:'其他问题',title:'客户B',description:'客户B',risk:'低',party:'乙方负责',foundOn:'2026-12-01',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal((await call('POST','issues/'+foreign.id+'/reviews',{
    version:foreign.version,result:'正式关闭',reviewedOn:'2026-12-02',note:'越权关闭',
  },staff,{'Idempotency-Key':randomUUID()})).status,403);
  const ownClose=await call('POST','issues/'+improved.issue.id+'/reviews',{
    version:improved.issue.version,result:'正式关闭',reviewedOn:'2026-12-14',note:'员工关闭',
  },staff,{'Idempotency-Key':randomUUID()});
  assert.equal(ownClose.status,403);
  const closed=await ok('POST','issues/'+improved.issue.id+'/reviews',{
    version:improved.issue.version,result:'正式关闭',reviewedOn:'2026-12-14',note:'管理员关闭，保留改善依据',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(closed.issue.status,'已关闭');
  const afterClose=await ok('GET','issue-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31',undefined,admin);
  const closedRow=afterClose.details.find(item=>item.id===issue.id);
  assert.equal(closedRow.closedAfterImprovement,true);
  assert.equal(closedRow.confirmedImproved,true);
  assert.equal(afterClose.closedWithoutImprovementIds.includes(issue.id),false);
});
