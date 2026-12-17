import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const fly=n=>({苍蝇:n,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0});

test('phase 3.5 mock mail T07-T17',async t=>{
  const previous=process.env.SIMAX_MAIL_MODE;
  const previousPassword=process.env.SIMAX_SMTP_PASSWORD;
  process.env.SIMAX_MAIL_MODE='disabled';
  process.env.SIMAX_SMTP_PASSWORD='not-a-real-secret-value';
  const dir=mkdtempSync(join(tmpdir(),'simax-phase35-mail-'));
  process.env.SIMAX_ADMIN_USER='phase35-mail-admin';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  const backend=sharedBackend(dir);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{
    if(previous==null)delete process.env.SIMAX_MAIL_MODE;else process.env.SIMAX_MAIL_MODE=previous;
    if(previousPassword==null)delete process.env.SIMAX_SMTP_PASSWORD;else process.env.SIMAX_SMTP_PASSWORD=previousPassword;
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
  const admin=(await call('POST','login',{username:'phase35-mail-admin',password})).cookie;
  const status=await ok('GET','mail-status',undefined,admin);
  assert.equal(status.enabled,false);
  assert.equal(JSON.stringify(status).includes('not-a-real-secret-value'),false);
  assert.equal(readFileSync(new URL('../../env.example',import.meta.url),'utf8').includes('not-a-real-secret-value'),false);
  const customer=await ok('POST','customers',{name:'邮件客户',email:'owner@example.com',otherEmails:'copy@example.com',ccEmails:'cc@example.com'},admin);
  const reloaded=await ok('GET','customers/'+customer.id,undefined,admin);
  assert.equal(reloaded.email,'owner@example.com');
  assert.deepEqual(reloaded.otherEmails,['copy@example.com']);
  const plain=await ok('POST','customers',{name:'无邮箱客户'},admin);
  assert.equal(plain.email||'','');
  const contract=await ok('POST','contracts',{customerId:customer.id,name:'邮件合同'},admin);
  const other=await ok('POST','customers',{name:'其他邮件客户'},admin);
  const otherContract=await ok('POST','contracts',{customerId:other.id,name:'其他合同'},admin);
  const drawing=await ok('PUT','drawings/p35-mail/publish',{
    customerId:customer.id,name:'邮件图',document:{points:[{id:'l',code:'MY-M',type:'灭蝇灯'}]},points:[{id:'l',code:'MY-M',type:'灭蝇灯'}],
  },admin,{'Idempotency-Key':randomUUID()});
  const facility=drawing.facilities[0];
  const order=await ok('POST','workorders',{contractId:contract.id,name:'WO-MAIL',date:'2026-12-02'},admin);
  await ok('POST','workorders/'+order.id+'/tasks/initialize',undefined,admin);
  await ok('PUT','workorders/'+order.id+'/inspections/'+facility.id,{status:'已检查',counts:fly(1),observedOn:'2026-12-02'},admin,{'Idempotency-Key':randomUUID()});
  const tasks=await ok('GET','workorders/'+order.id+'/tasks',undefined,admin);
  const sig=await ok('POST','files',{customerId:customer.id,type:'image/png',base64:png},admin);
  const pdf=await ok('POST','files',{customerId:customer.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nphase35-v1\n%%EOF\n').toString('base64')},admin);
  const archived=await ok('POST','workorders/'+order.id+'/archive',{
    fileId:pdf.id,
    inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
    signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
    details:{meta:{workorderNo:order.no||order.name,date:'2026-12-02',customerId:customer.id,contractId:contract.id},devices:[]},
  },admin);
  const blocked=await call('POST','mail-dispatches',{confirm:true,workorderId:order.id,version:archived.version,to:'owner@example.com',subject:'测试',body:'正文'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(blocked.status,409);
  assert.equal((await ok('GET','workorders/'+order.id,undefined,admin)).status,'done');
  process.env.SIMAX_MAIL_MODE='mock';
  const openOrder=await ok('POST','workorders',{contractId:contract.id,name:'WO-OPEN',date:'2026-12-03'},admin);
  assert.equal((await call('GET','mail-preview?workorderId='+openOrder.id+'&version=1',undefined,admin)).status,409);
  const preview=await ok('GET','mail-preview?workorderId='+order.id+'&version='+archived.version,undefined,admin);
  assert.equal(preview.from,'sxico@xicopco.cn');
  assert.deepEqual(preview.to,['owner@example.com','copy@example.com']);
  assert.equal(preview.fileId,pdf.id);
  assert.equal(preview.simulated,true);
  const manual=await ok('POST','mail-dispatches',{
    confirm:true,workorderId:order.id,version:archived.version,to:'manual@example.com',subject:'手工收件',body:'正文',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal((await ok('GET','customers/'+plain.id,undefined,admin)).name,'无邮箱客户');
  assert.equal(manual.status,'模拟发送完成');
  const key=randomUUID();
  const payload={confirm:true,workorderId:order.id,version:archived.version,subject:preview.subject,body:preview.body};
  const sent=await ok('POST','mail-dispatches',payload,admin,{'Idempotency-Key':key});
  const again=await ok('POST','mail-dispatches',payload,admin,{'Idempotency-Key':key});
  assert.equal(sent.id,again.id);
  assert.equal(sent.attemptCount,1);
  assert.equal(again.attemptCount,1);
  assert.equal(sent.fileId,pdf.id);
  assert.equal(sent.archiveVersion,archived.version);
  assert.equal(sent.pdfDigest,pdf.digest);
  assert.equal(sent.simulated,true);
  assert.equal((await ok('GET','workorders/'+order.id,undefined,admin)).status,'done');
  const pdf2=await ok('POST','files',{customerId:customer.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nphase35-v2\n%%EOF\n').toString('base64')},admin);
  const revised=await ok('PUT','workorders/'+order.id+'/archive',{
    version:archived.version,reason:'修订正文',fileId:pdf2.id,
    signatures:archived.signatures,
    details:archived.details,
  },admin);
  assert.equal(revised.version,2);
  const history=await ok('GET','workorders/'+order.id+'/archive/history',undefined,admin);
  const v1=history.find(item=>item.version===1);
  const oldSend=await ok('POST','mail-dispatches',{
    confirm:true,workorderId:order.id,version:1,to:'owner@example.com',subject:'发送第一版',body:'请看第一版',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(oldSend.fileId,v1.fileId);
  assert.equal(oldSend.archiveVersion,1);
  assert.notEqual(oldSend.fileId,pdf2.id);
  const failed=await ok('POST','mail-dispatches',{
    confirm:true,workorderId:order.id,version:2,to:'owner@example.com',subject:'失败',body:'失败',mockOutcome:'fail',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(failed.status,'发送失败');
  assert.equal((await ok('GET','workorders/'+order.id,undefined,admin)).status,'done');
  const retried=await ok('POST','mail-dispatches/'+failed.id+'/retry',{mockOutcome:'ok'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(retried.status,'模拟发送完成');
  const unknown=await ok('POST','mail-dispatches',{
    confirm:true,workorderId:order.id,version:2,to:'owner@example.com',subject:'未知',body:'未知',mockOutcome:'unknown',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(unknown.status,'发送结果未知');
  assert.equal((await call('POST','mail-dispatches/'+unknown.id+'/retry',{},admin,{'Idempotency-Key':randomUUID()})).status,409);
  const verified=await ok('POST','mail-dispatches/'+unknown.id+'/verify',{note:'人工核对后仍不能确定'},admin);
  assert.equal(verified.status,'发送结果未知');
  assert.equal(verified.verifyNote,'人工核对后仍不能确定');
  const partial=await ok('POST','mail-dispatches',{
    confirm:true,workorderId:order.id,version:2,to:'one@example.com,two@example.com',subject:'部分',body:'部分',mockOutcome:'partial',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(partial.status,'部分收件人被拒绝');
  assert.deepEqual(partial.accepted,['one@example.com']);
  assert.deepEqual(partial.rejected,['two@example.com']);
  const staffPassword=randomUUID();
  await ok('POST','users',{
    username:'phase35-mail-staff',password:staffPassword,confirmPassword:staffPassword,customerIds:[customer.id],
    modulePermissions:['service'],actionPermissions:{service:['view','submit']},
  },admin);
  const login=await call('POST','login',{username:'phase35-mail-staff',password:staffPassword});
  const next=randomUUID();
  await ok('POST','password',{currentPassword:staffPassword,password:next,confirmPassword:next},login.cookie);
  const staff=(await call('POST','login',{username:'phase35-mail-staff',password:next})).cookie;
  assert.equal((await call('POST','mail-dispatches',payload,staff,{'Idempotency-Key':randomUUID()})).status,403);
  const mailPassword=randomUUID();
  await ok('POST','users',{
    username:'phase35-mail-sender',password:mailPassword,confirmPassword:mailPassword,customerIds:[customer.id],
    modulePermissions:['mail'],actionPermissions:{mail:['view','submit']},
  },admin);
  const senderLogin=await call('POST','login',{username:'phase35-mail-sender',password:mailPassword});
  const senderNext=randomUUID();
  await ok('POST','password',{currentPassword:mailPassword,password:senderNext,confirmPassword:senderNext},senderLogin.cookie);
  const sender=(await call('POST','login',{username:'phase35-mail-sender',password:senderNext})).cookie;
  const otherOrder=await ok('POST','workorders',{contractId:otherContract.id,name:'WO-OTHER',date:'2026-12-04'},admin);
  assert.equal((await call('POST','mail-dispatches',{
    confirm:true,workorderId:otherOrder.id,version:1,to:'owner@example.com',subject:'越权',body:'越权',
  },sender,{'Idempotency-Key':randomUUID()})).status,403);
  const saved=await ok('PUT','customers/'+customer.id,{...reloaded,email:'saved@example.com',version:reloaded.version},admin);
  assert.equal(saved.email,'saved@example.com');
});
