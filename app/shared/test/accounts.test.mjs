import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

test('shared employee accounts enforce approval, authorization, audit and session revocation',async t=>{
  const temporary=mkdtempSync(join(tmpdir(),'simax-accounts-'));
  const adminPassword=randomUUID(),applicantPassword='123456';
  process.env.SIMAX_ADMIN_USER='admin';
  process.env.SIMAX_ADMIN_PASSWORD=adminPassword;
  const backend=sharedBackend(temporary);
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));backend.db.close();rmSync(temporary,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const sql=(query,...params)=>backend.db.prepare(query).get(...params);
  async function call(method,path,data,cookie=''){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},
      body:data===undefined?undefined:JSON.stringify(data)});
    return {status:response.status,value:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function ok(method,path,data,cookie){
    const response=await call(method,path,data,cookie);
    assert.ok(response.status<300,JSON.stringify(response));
    return response;
  }
  const {cookie:admin}=await ok('POST','login',{username:'admin',password:adminPassword});
  const userA=await ok('POST','customers',{name:'授权客户'},admin);
  const userB=await ok('POST','customers',{name:'保留客户'},admin);
  const customerId=userA.value.id,remainingId=userB.value.id;
  const info={username:'candidate-a',password:applicantPassword,confirmPassword:applicantPassword,displayName:'申请人',phone:'13800138031',applicationReason:'原始申请说明'};
  for(const [password,confirmPassword,message] of [
    ['12345','12345',/6 至 128/],
    ['123456','654321',/不一致/],
  ]){
    const invalid=await call('POST','employee-applications',{...info,password,confirmPassword});
    assert.equal(invalid.status,400);
    assert.match(invalid.value.error,message);
  }
  const submission=await ok('POST','employee-applications',info);
  const applicant=submission.value.id;
  assert.equal(submission.value.status,'pending_approval');
  const duplicate=await call('POST','employee-applications',{...info,phone:'13800138032'});
  assert.equal(duplicate.status,409);
  assert.equal((await call('POST','employee-applications',{...info,username:'other',phone:info.phone})).status,429);
  const rejected=await call('POST','login',info);
  assert.equal(rejected.value.code,'pending_approval');
  assert.equal(rejected.cookie,undefined);
  assert.equal(sql('SELECT count(*) AS total FROM sessions WHERE user_id=?',applicant).total,0);
  assert.notEqual(sql('SELECT password FROM users WHERE id=?',applicant).password,applicantPassword);
  const adminPath='employee-applications/'+applicant;
  const scopes={customerIds:[customerId,remainingId],modulePermissions:['facility','service'],actionPermissions:{facility:['view'],service:['view']}};
  const badAction=await call('POST',adminPath+'/approve',{...scopes,customerIds:['unknown'],permissionVersion:1},admin);
  assert.equal(badAction.status,404);
  assert.equal(sql('SELECT status FROM users WHERE id=?',applicant).status,'pending_approval');
  await ok('POST',adminPath+'/needs-info',{reviewNote:'补部门',permissionVersion:1},admin);
  assert.equal((await call('POST','employee-applications/me',{username:info.username,password:randomUUID()})).status,401);
  const supplement=await ok('PUT','employee-applications/me',{...info,applicationReason:'补部门后的说明',department:'质控',role:'admin'});
  assert.equal(supplement.value.status,'pending_approval');
  await ok('POST',adminPath+'/approve',{...scopes,permissionVersion:3},admin);
  const {value:approved}=await ok('GET',adminPath,undefined,admin);
  assert.equal(approved.user.role,'employee');
  assert.ok(approved.history.some(row=>row.data.application?.applicationReason==='原始申请说明'));
  assert.ok(approved.history.some(row=>row.event==='application.resubmit'));
  const phones=await ok('POST','login',info);
  const desktop=await ok('POST','login',info);
  assert.notEqual(phones.cookie,desktop.cookie);
  for(const {cookie} of [phones,desktop]){
    assert.equal((await ok('GET','customers',undefined,cookie)).value.length,2);
    assert.equal((await call('GET','employee-applications',undefined,cookie)).status,403);
    assert.equal((await call('PUT','users/'+applicant+'/profile',{role:'admin'},cookie)).status,403);
    assert.equal((await call('GET','quotes',undefined,cookie)).status,403);
    assert.equal((await call('POST','facilities',{name:'查看权限不可新增',customerId},cookie)).status,403);
  }
  await ok('PUT','users/'+applicant+'/permissions',{...scopes,customerIds:[remainingId],permissionVersion:4},admin);
  for(const {cookie} of [phones,desktop]){
    assert.equal((await call('GET','customers/'+customerId,undefined,cookie)).status,403);
    assert.equal((await ok('GET','customers/'+remainingId,undefined,cookie)).value.id,remainingId);
  }
  await ok('PUT','users/'+applicant+'/status',{status:'disabled',permissionVersion:5},admin);
  assert.equal((await call('GET','me',undefined,phones.cookie)).status,401);
  assert.equal((await call('GET','me',undefined,desktop.cookie)).status,401);
  assert.equal((await call('POST','login',info)).value.code,'disabled');
  assert.equal(sql('SELECT count(*) AS total FROM sessions WHERE user_id=?',applicant).total,0);
  await ok('PUT','users/'+applicant+'/status',{status:'active',permissionVersion:6},admin);
  await ok('POST','login',info);
  const temporaryPassword='abcdef';
  const resetPath='users/'+applicant+'/reset-password';
  for(const [password,confirmPassword,message] of [
    ['abcde','abcde',/6 至 128/],
    [temporaryPassword,'uvwxyz',/不一致/],
    [applicantPassword,applicantPassword,/不同/],
  ]){
    const invalid=await call('POST',resetPath,{password,confirmPassword},admin);
    assert.equal(invalid.status,400);
    assert.match(invalid.value.error,message);
  }
  await ok('POST',resetPath,{password:temporaryPassword,confirmPassword:temporaryPassword},admin);
  assert.equal((await call('POST','login',info)).status,401);
  const reset=await ok('POST','login',{...info,password:temporaryPassword});
  const otherReset=await ok('POST','login',{...info,password:temporaryPassword});
  assert.equal((await call('GET','customers',undefined,reset.cookie)).value.code,'password_change_required');
  const firstPassword='!@#$%^',nextPassword='a1!b2?';
  const hashBefore=sql('SELECT salt,password FROM users WHERE id=?',applicant);
  async function change(cookie,currentPassword,password,confirmPassword=password){
    return call('POST','password',{currentPassword,password,confirmPassword},cookie);
  }
  for(const [current,password,confirmation,status,message] of [
    ['wrong!',firstPassword,firstPassword,401,/账号或密码错误/],
    [temporaryPassword,'12345','12345',400,/6 至 128/],
    [temporaryPassword,firstPassword,nextPassword,400,/不一致/],
    [temporaryPassword,temporaryPassword,temporaryPassword,400,/不同/],
  ]){
    const invalid=await change(reset.cookie,current,password,confirmation);
    assert.equal(invalid.status,status);
    assert.match(invalid.value.error,message);
  }
  assert.deepEqual(sql('SELECT salt,password FROM users WHERE id=?',applicant),hashBefore);
  const concurrent=await Promise.all([
    change(reset.cookie,temporaryPassword,firstPassword),
    change(otherReset.cookie,temporaryPassword,firstPassword),
  ]);
  assert.deepEqual(concurrent.map(result=>result.status).sort(),[200,401]);
  assert.equal(concurrent.find(result=>result.status===200).cookie,'simax_session=');
  for(const {cookie} of [reset,otherReset]){
    assert.equal((await call('GET','me',undefined,cookie)).status,401);
  }
  assert.notEqual(sql('SELECT salt FROM users WHERE id=?',applicant).salt,hashBefore.salt);
  const changed=await ok('POST','login',{...info,password:firstPassword});
  assert.equal(changed.value.mustChangePassword,false);
  const short=await change(changed.cookie,firstPassword,'12345');
  assert.equal(short.status,400);
  assert.match(short.value.error,/6 至 128/);
  const mismatch=await change(changed.cookie,firstPassword,nextPassword,'654321');
  assert.equal(mismatch.status,400);
  assert.match(mismatch.value.error,/不一致/);
  assert.equal((await change(changed.cookie,firstPassword,nextPassword)).value.ok,true);
  assert.equal((await call('GET','me',undefined,changed.cookie)).status,401);
  assert.equal((await ok('POST','login',{...info,password:nextPassword})).value.mustChangePassword,false);
  const direct={username:'direct-employee',password:'qwerty',confirmPassword:'qwerty'};
  for(const [data,message] of [
    [{...direct,username:'ab'},/3 至 64/],
    [{...direct,password:'12345',confirmPassword:'12345'},/6 至 128/],
    [{...direct,confirmPassword:'654321'},/不一致/],
  ]){
    const invalid=await call('POST','users',data,admin);
    assert.equal(invalid.status,400);
    assert.match(invalid.value.error,message);
  }
  await ok('POST','users',direct,admin);
  const directLogin=await ok('POST','login',direct);
  assert.equal(directLogin.value.mustChangePassword,true);
  for(let attempt=0;attempt<11;attempt++){
    const status=attempt<10?401:429;
    assert.equal((await change(directLogin.cookie,'wrong','123456')).status,status);
    assert.equal((await call('POST','login',{username:'rate-login',password:'wrong'})).status,status);
  }
  const legacy={legacyId:'old-browser-1',displayName:'旧版待审批',phone:'13800138035',originalRole:'member',originalStatus:'pending',reviewNote:'原档保留'};
  assert.equal((await ok('POST','legacy-accounts',{records:[legacy]},admin)).value.staged,1);
  assert.equal((await ok('POST','legacy-accounts',{records:[legacy]},admin)).value.staged,0);
  const migrated=await ok('POST','legacy-accounts/'+legacy.legacyId+'/migrate',{username:'migrated-employee',password:'migratePass',confirmPassword:'migratePass'},admin);
  assert.equal(migrated.value.status,'pending_approval');
  assert.equal(migrated.value.mustChangePassword,true);
  assert.equal(migrated.value.application.legacyId,legacy.legacyId);
  assert.equal(migrated.value.application.reviewNote,legacy.reviewNote);
  const second=await ok('POST','employee-applications',{...info,username:'candidate-b',phone:'13800138038'});
  await ok('POST','employee-applications/'+second.value.id+'/reject',{permissionVersion:1,reviewNote:'不符合要求'},admin);
  assert.equal((await call('POST','login',{...info,username:'candidate-b'})).value.code,'rejected');
  let last;
  for(let index=0;index<7;index++){
    last=await call('POST','employee-applications',{...info,username:'rate-case'+index,phone:'1390013803'+index});
  }
  assert.equal(last.status,429);
  assert.equal(sql('PRAGMA integrity_check').integrity_check,'ok');
  assert.equal(JSON.stringify(approved.history).includes(applicantPassword),false);
});
