import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdf=Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');

test('phase 1A customer grant, signed contracts and workorder links',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-phase1a-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_test';
  process.env.SIMAX_ADMIN_PASSWORD=adminPassword;
  const backend=sharedBackend(root);
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    delete process.env.SIMAX_TEST_MODE;
    await new Promise(resolve=>server.close(resolve));
    backend.db.close();
    rmSync(root,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const db=backend.db;
  async function call(method,path,data,cookie='',headers={}){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers,Cookie:cookie},
      body:data===undefined?undefined:JSON.stringify(data)});
    return {status:response.status,value:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function ok(method,path,data,cookie,headers){
    const response=await call(method,path,data,cookie,headers);
    assert.ok(response.status<300,JSON.stringify(response));
    return response;
  }
  const adminLogin=await ok('POST','login',{username:'admin_test',password:adminPassword});
  const admin=adminLogin.cookie,adminId=adminLogin.value.id;
  const creatorModules=['customers','contract','workorder'];
  const creatorActions={customers:['view','create','edit'],contract:['view','create','edit'],workorder:['view','create','edit']};
  const viewerActions={customers:['view'],contract:['view'],workorder:['view']};
  async function employee(username,phone,actions){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds:[],modulePermissions:creatorModules,actionPermissions:actions},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie};
  }
  const maker=await employee('employee_a','13900002001',creatorActions);
  const viewer=await employee('employee_b','13900002002',viewerActions);
  const outsider=await employee('employee_c','13900002003',viewerActions);

  const denied=await call('POST','customers',{name:'上海测试客户拒绝'},viewer.cookie);
  assert.equal(denied.status,403);

  const key=randomUUID();
  const created=await ok('POST','customers',{name:'上海测试客户A',createdBy:'forged'},maker.cookie,{'Idempotency-Key':key});
  assert.equal(created.value.createdBy,maker.id);
  assert.notEqual(created.value.createdBy,'forged');
  const customerA=created.value.id;
  assert.equal((await ok('GET','customers/'+customerA,undefined,maker.cookie)).value.id,customerA);
  assert.equal((await call('GET','customers/'+customerA,undefined,outsider.cookie)).status,403);
  assert.equal((await ok('GET','customers/'+customerA,undefined,admin)).value.createdBy,maker.id);
  const replay=await call('POST','customers',{name:'上海测试客户A'},maker.cookie,{'Idempotency-Key':key});
  assert.equal(replay.status,200);
  assert.equal(replay.value.id,customerA);
  assert.equal(db.prepare("SELECT count(*) AS n FROM entities WHERE kind='customers' AND json_extract(data,'$.name')=?").get('上海测试客户A').n,1);
  const other=await ok('POST','customers',{name:'上海测试客户A'},maker.cookie,{'Idempotency-Key':randomUUID()});
  assert.notEqual(other.value.id,customerA);
  assert.equal(other.value.duplicateNameWarning,true);
  assert.equal(db.prepare("SELECT count(*) AS n FROM entities WHERE kind='customers' AND json_extract(data,'$.name')=?").get('上海测试客户A').n,2);

  const before=db.prepare("SELECT count(*) AS n FROM entities WHERE kind='customers'").get().n;
  process.env.SIMAX_TEST_MODE='1';
  const rolled=await call('POST','customers',{name:'应该回滚的客户',__testFailGrant:true},maker.cookie,{'Idempotency-Key':randomUUID()});
  delete process.env.SIMAX_TEST_MODE;
  assert.equal(rolled.status,500);
  assert.equal(db.prepare("SELECT count(*) AS n FROM entities WHERE kind='customers'").get().n,before);
  assert.equal((await call('GET','customers/'+(rolled.value.id||'missing'),undefined,maker.cookie)).status,404);

  const renamed=await ok('PUT','customers/'+customerA,{...created.value,name:'上海测试客户A',createdBy:'forged-again',version:created.value.version},maker.cookie);
  assert.equal(renamed.value.createdBy,maker.id);
  assert.equal(renamed.value.updatedBy,maker.id);

  const customerB=await ok('POST','customers',{name:'上海测试客户B'},admin);
  const unit=await ok('POST','service-units',{name:'测试虫控服务有限公司',qualificationNo:'LIC-1A',addr:'测试地址',contact:'乙联系',phone:'13800001111',enabled:true},admin);
  const unitSeal={
    serviceUnitId:unit.value.id,serviceUnitVersion:unit.value.version,
    serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
    serviceUnitAddrSnapshot:unit.value.addr,serviceUnitContactSnapshot:unit.value.contact,serviceUnitPhoneSnapshot:unit.value.phone,
    partyB:{name:unit.value.name,license:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone},
  };
  const grant=await ok('PUT','users/'+viewer.id+'/permissions',{permissionVersion:(await ok('GET','users',undefined,admin)).value.find(row=>row.id===viewer.id).permissionVersion,
    customerIds:[customerB.value.id],modulePermissions:creatorModules,actionPermissions:viewerActions,reason:'追加测试'},admin);
  assert.equal((await ok('GET','customers/'+customerB.value.id,undefined,viewer.cookie)).value.id,customerB.value.id);
  const history=(await ok('GET','users/'+viewer.id+'/history',undefined,admin)).value.account.find(row=>row.event==='user.permissions');
  assert.ok(history.data.beforeCustomerIds&&history.data.afterCustomerIds.includes(customerB.value.id));
  assert.ok(history.data.granted.includes(customerB.value.id));
  await ok('PUT','users/'+maker.id+'/permissions',{permissionVersion:(await ok('GET','users',undefined,admin)).value.find(row=>row.id===maker.id).permissionVersion,
    customerIds:[customerA,other.value.id,customerB.value.id],modulePermissions:creatorModules,actionPermissions:creatorActions},admin);
  await ok('PUT','users/'+maker.id+'/permissions',{permissionVersion:(await ok('GET','users',undefined,admin)).value.find(row=>row.id===maker.id).permissionVersion,
    customerIds:[other.value.id,customerB.value.id],modulePermissions:creatorModules,actionPermissions:creatorActions},admin);
  assert.equal((await call('GET','customers/'+customerA,undefined,maker.cookie)).status,403);
  assert.equal((await ok('GET','customers/'+customerA,undefined,admin)).value.name,'上海测试客户A');

  const legacyId=randomUUID();
  const tenant=db.prepare('SELECT tenant FROM users WHERE id=?').get(adminId).tenant;
  db.prepare('INSERT INTO entities VALUES(?,?,?,?,?,?)').run(tenant,'customers',legacyId,legacyId,1,JSON.stringify({name:'历史客户',id:legacyId}));
  const legacy=await ok('PUT','customers/'+legacyId,{name:'历史客户',note:'核对',version:1,createdBy:adminId},admin);
  assert.equal(legacy.value.createdBy,undefined);

  const uploaded=await ok('POST','files',{customerId:customerB.value.id,type:'application/pdf',base64:pdf},admin);
  assert.equal(db.prepare('SELECT binding FROM files WHERE id=?').get(uploaded.value.id).binding,'pending');
  const missing=await call('PUT','contracts/'+randomUUID(),{customerId:customerB.value.id,name:'不存在',version:1,signedFileId:uploaded.value.id},admin);
  assert.equal(missing.status,404);
  assert.equal(db.prepare("SELECT count(*) AS n FROM entities WHERE kind='contracts'").get().n,0);
  assert.equal(db.prepare('SELECT binding FROM files WHERE id=?').get(uploaded.value.id).binding,'pending');

  const draft=await ok('POST','contracts',{customerId:customerB.value.id,name:'HT-DRAFT',end:'2026-12-31'},admin);
  const edited=await ok('PUT','contracts/'+draft.value.id,{...draft.value,end:'2027-06-30',version:draft.value.version},admin);
  assert.equal(edited.value.end,'2027-06-30');
  const signed=await ok('PUT','contracts/'+draft.value.id,{...edited.value,...unitSeal,signedFileId:uploaded.value.id,signMode:'offline',version:edited.value.version},admin);
  assert.ok(signed.value.contractVersionId);
  assert.equal(signed.value.versionNo,1);
  assert.equal(signed.value.signedFileDigest,uploaded.value.digest);
  assert.equal(signed.value.surveyId,null);
  assert.equal(db.prepare('SELECT binding FROM files WHERE id=?').get(uploaded.value.id).binding,'bound');
  const digestBefore=signed.value.signedFileDigest;
  for(const patch of [
    {end:'2028-01-01'},
    {fee:1},
    {serviceUnitId:randomUUID()},
    {signedFileId:randomUUID()},
    {effectiveAt:'2020-01-01T00:00:00.000Z'},
    {status:'draft',signedFileId:'',effectiveAt:'',contractVersionId:''},
  ]){
    const attack=await call('PUT','contracts/'+signed.value.id,{...signed.value,...patch,version:signed.value.version},admin);
    assert.equal(attack.status,409,JSON.stringify(patch));
    assert.equal(attack.value.code,'CONTRACT_LOCKED');
  }
  const still=await ok('GET','contracts/'+signed.value.id,undefined,admin);
  assert.equal(still.value.signedFileDigest,digestBefore);
  assert.equal(still.value.end,'2027-06-30');
  assert.equal(db.prepare('SELECT digest FROM files WHERE id=?').get(uploaded.value.id).digest,digestBefore);

  const bareId=randomUUID(),bareFile=await ok('POST','files',{customerId:customerB.value.id,type:'application/pdf',base64:pdf},admin);
  db.prepare('INSERT INTO entities VALUES(?,?,?,?,?,?)').run(tenant,'contracts',bareId,customerB.value.id,1,JSON.stringify({
    id:bareId,customerId:customerB.value.id,name:'历史已签',signedFileId:bareFile.value.id,effectiveAt:'2026-01-01T00:00:00.000Z'}));
  const bareAttack=await call('PUT','contracts/'+bareId,{customerId:customerB.value.id,name:'历史已签',signedFileId:bareFile.value.id,effectiveAt:'2026-01-01T00:00:00.000Z',end:'2030-01-01',version:1},admin);
  assert.equal(bareAttack.status,409);
  assert.equal(bareAttack.value.code,'CONTRACT_LOCKED');

  const second=await ok('POST','contracts',{customerId:customerB.value.id,name:'HT-OTHER',signedFileId:bareFile.value.id,signMode:'offline',...unitSeal},admin);
  const order=await ok('POST','workorders',{contractId:signed.value.id,customerId:customerB.value.id,no:'WO-1',name:'WO-1',date:'2026-12-11'},admin);
  assert.equal(order.value.contractId,signed.value.id);
  assert.equal(order.value.contractVersionId,signed.value.contractVersionId);
  assert.equal(order.value.customerId,customerB.value.id);
  const renamedOrder=await ok('PUT','workorders/'+order.value.id,{...order.value,name:'WO-1-改名',version:order.value.version},admin);
  assert.equal(renamedOrder.value.name,'WO-1-改名');
  assert.equal(renamedOrder.value.contractVersionId,signed.value.contractVersionId);
  const moved=await call('PUT','workorders/'+order.value.id,{...renamedOrder.value,contractId:second.value.id,contractVersionId:second.value.contractVersionId,version:renamedOrder.value.version},admin);
  assert.equal(moved.status,409);
  assert.equal(moved.value.code,'WORKORDER_RELATION_LOCKED');
  const otherCustomer=await ok('POST','customers',{name:'上海测试客户C'},admin);
  const foreign=await ok('POST','contracts',{customerId:otherCustomer.value.id,name:'HT-C'},admin);
  const crossed=await call('POST','workorders',{contractId:foreign.value.id,customerId:customerB.value.id,no:'WO-X',name:'WO-X'},admin);
  assert.equal(crossed.status,409);
  db.prepare('UPDATE entities SET data=? WHERE id=?').run(JSON.stringify({...renamedOrder.value,status:'done'}),order.value.id);
  const doneMove=await call('PUT','workorders/'+order.value.id,{...renamedOrder.value,contractId:second.value.id,version:renamedOrder.value.version},admin);
  assert.equal(doneMove.status,409);
  const fileBody=await fetch(base+'files/'+uploaded.value.id,{headers:{Cookie:admin}});
  assert.equal(fileBody.status,200);
  assert.equal((await fileBody.text()).startsWith('%PDF-'),true);
  assert.equal(grant.value.id,viewer.id);
});
