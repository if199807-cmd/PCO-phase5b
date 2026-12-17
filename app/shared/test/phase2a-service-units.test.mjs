import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdf=Buffer.from('%PDF-1.4\n%%EOF\n');
const pdfB64=pdf.toString('base64');
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase2a');

test('phase 2A: shared service-units, customer link, permissions, contract snapshot protection',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-phase2a-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_2a';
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
    assert.ok(response.status<300,JSON.stringify(response));
    return response;
  }

  const admin=(await ok('POST','login',{username:'admin_2a',password:adminPassword})).cookie;

  /* A01-A02 管理员新增乙方并落库 */
  const unitA=await ok('POST','service-units',{
    name:'乙方服务单位A',qualificationNo:'LIC-A-001',addr:'地址A',contact:'联系人A',phone:'13800000001',
    legalRepresentative:'法人A',remark:'2A测试',enabled:true,
  },admin);
  assert.ok(unitA.value.id);
  assert.equal(unitA.value.qualificationNo,'LIC-A-001');
  assert.equal(unitA.value.enabled,true);
  const unitB=await ok('POST','service-units',{
    name:'乙方服务单位A',qualificationNo:'LIC-B-002',addr:'地址B',enabled:true,
  },admin);
  assert.notEqual(unitA.value.id,unitB.value.id); // 同名允许，靠 ID 区分

  /* A03 列表/详情 */
  const listed=await ok('GET','service-units',undefined,admin);
  assert.ok(listed.value.some(row=>row.id===unitA.value.id));
  const one=await ok('GET','service-units/'+unitA.value.id,undefined,admin);
  assert.equal(one.value.name,'乙方服务单位A');

  /* A04 修改资质 */
  const updated=await ok('PUT','service-units/'+unitA.value.id,{
    name:'乙方服务单位A',qualificationNo:'LIC-A-009',addr:'地址A',contact:'联系人A',phone:'13800000001',
    legalRepresentative:'法人A',enabled:true,version:unitA.value.version,
  },admin);
  assert.equal(updated.value.qualificationNo,'LIC-A-009');
  const history=await ok('GET','service-units/'+unitA.value.id+'/history',undefined,admin);
  assert.ok(history.value.length>=1);
  assert.equal(history.value[0].qualificationNo,'LIC-A-001');

  /* A06 物理删除被拒 */
  const delEmpty=await call('DELETE','service-units/'+unitB.value.id,undefined,admin);
  assert.equal(delEmpty.status,409);
  assert.equal(delEmpty.value.code,'SERVICE_UNIT_DELETE_FORBIDDEN');

  /* B01 客户关联 serviceUnitId */
  const customer=await ok('POST','customers',{
    name:'2A客户甲',serviceUnitId:unitA.value.id,addr:'客户地址',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(customer.value.serviceUnitId,unitA.value.id);
  assert.equal(customer.value.serviceUnitPendingReview,false);

  /* B04 非法 ID */
  const badUnit=await call('POST','customers',{name:'坏关联客户',serviceUnitId:randomUUID()},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(badUnit.status,400);
  assert.equal(badUnit.value.code,'INVALID_SERVICE_UNIT');

  /* B05 同名乙方不串 */
  const twinCust=await ok('POST','customers',{name:'2A客户乙',serviceUnitId:unitB.value.id},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(twinCust.value.serviceUnitId,unitB.value.id);
  assert.notEqual(twinCust.value.serviceUnitId,customer.value.serviceUnitId);

  /* B06 仅有名称不自动匹配 */
  const legacyName=await ok('POST','customers',{name:'历史名称客户',serviceUnitId:null,serviceUnitName:'某历史乙方'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(legacyName.value.serviceUnitId,null);
  assert.equal(legacyName.value.serviceUnitPendingReview,true);

  /* C 员工权限 */
  async function employee(username,phone,actions,customerIds=[]){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds,modulePermissions:Object.keys(actions),actionPermissions:actions},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie,permissionVersion:created.value.permissionVersion};
  }
  const staff=await employee('phase2a_staff','13900008001',{
    customers:['view','create','edit'],contract:['view','create','edit','submit'],workorder:['view','create'],
    service:['view'],facility:['view'],
  },[]);
  const outsider=await employee('phase2a_out','13900008002',{
    customers:['view'],contract:['view'],workorder:['view'],service:['view'],facility:['view'],
  },[]);

  /* C01/C02 员工新建客户自动授权并可选择乙方 */
  const staffCustomer=await ok('POST','customers',{
    name:'员工新建客户',serviceUnitId:unitA.value.id,
  },staff.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(staffCustomer.value.serviceUnitId,unitA.value.id);
  const meStaff=await ok('GET','me',undefined,staff.cookie);
  assert.ok(meStaff.value.customerIds.includes(staffCustomer.value.id));

  /* C03 员工可读乙方 */
  const staffReadUnit=await ok('GET','service-units/'+unitA.value.id,undefined,staff.cookie);
  assert.equal(staffReadUnit.value.qualificationNo,'LIC-A-009');
  const activeUnits=await ok('GET','service-units?active=1',undefined,staff.cookie);
  assert.ok(activeUnits.value.some(row=>row.id===unitA.value.id));

  /* C04 员工不能改乙方正式档案 */
  const staffEditUnit=await call('PUT','service-units/'+unitA.value.id,{
    name:'黑客改名',qualificationNo:'HACK',addr:'x',enabled:true,version:updated.value.version,
  },staff.cookie);
  assert.equal(staffEditUnit.status,403);

  /* C05 未授权不能访问其他客户 */
  const denyOther=await call('GET','customers/'+customer.value.id,undefined,outsider.cookie);
  assert.ok(denyOther.status===403||denyOther.status===404);

  /* D 合同快照保护 */
  const file=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},admin);
  const draft=await ok('POST','contracts',{
    customerId:customer.value.id,name:'HT-2A-V1',scope:'车间',
    serviceUnitId:unitA.value.id,serviceUnitNameSnapshot:'乙方服务单位A',serviceUnitLicenseSnapshot:'LIC-A-009',
    partyB:{name:'乙方服务单位A',license:'LIC-A-009'},
  },admin);
  const sealed=await ok('PUT','contracts/'+draft.value.id,{
    ...draft.value,signedFileId:file.value.id,signMode:'offline',
    serviceUnitId:updated.value.id,serviceUnitVersion:updated.value.version,
    serviceUnitNameSnapshot:'乙方服务单位A',serviceUnitLicenseSnapshot:'LIC-A-009',
    serviceUnitAddrSnapshot:updated.value.addr,serviceUnitContactSnapshot:updated.value.contact||'',serviceUnitPhoneSnapshot:updated.value.phone||'',
    partyB:{name:'乙方服务单位A',license:'LIC-A-009',addr:updated.value.addr,contact:updated.value.contact||'',phone:updated.value.phone||''},
    version:draft.value.version,
  },admin);
  assert.equal(sealed.value.serviceUnitId,unitA.value.id);
  assert.equal(sealed.value.serviceUnitLicenseSnapshot,'LIC-A-009');
  const wo=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-2A-1',name:'WO-2A-1',date:'2026-12-20'},admin);
  assert.equal(wo.value.serviceUnitId,unitA.value.id);
  assert.equal(wo.value.serviceUnitLicenseSnapshot,'LIC-A-009');

  /* 修改乙方资质 + 客户切换到乙方B */
  const unitA2=await ok('PUT','service-units/'+unitA.value.id,{
    name:'乙方服务单位A',qualificationNo:'LIC-A-NEW',addr:'地址A',enabled:true,version:updated.value.version,
  },admin);
  assert.equal(unitA2.value.qualificationNo,'LIC-A-NEW');
  const switched=await ok('PUT','customers/'+customer.value.id,{
    ...customer.value,serviceUnitId:unitB.value.id,version:customer.value.version,
  },admin);
  assert.equal(switched.value.serviceUnitId,unitB.value.id);

  const sealedAgain=await ok('GET','contracts/'+sealed.value.id,undefined,admin);
  assert.equal(sealedAgain.value.serviceUnitId,unitA.value.id);
  assert.equal(sealedAgain.value.serviceUnitLicenseSnapshot,'LIC-A-009');
  assert.equal(sealedAgain.value.serviceUnitNameSnapshot,'乙方服务单位A');
  const locked=await call('PUT','contracts/'+sealed.value.id,{
    ...sealedAgain.value,serviceUnitId:unitB.value.id,version:sealedAgain.value.version,
  },admin);
  assert.equal(locked.value.code,'CONTRACT_LOCKED');

  const woAgain=await ok('GET','workorders/'+wo.value.id,undefined,admin);
  assert.equal(woAgain.value.serviceUnitId,unitA.value.id);
  assert.equal(woAgain.value.serviceUnitLicenseSnapshot,'LIC-A-009');

  /* 新合同可用乙方B */
  const draft2=await ok('POST','contracts',{
    customerId:customer.value.id,name:'HT-2A-V2',scope:'新厂区',
    serviceUnitId:unitB.value.id,serviceUnitNameSnapshot:'乙方服务单位A',serviceUnitLicenseSnapshot:'LIC-B-002',
  },admin);
  assert.equal(draft2.value.serviceUnitId,unitB.value.id);

  /* A05 停用后不出现在 active 列表；已引用不可物理删除 */
  const disabled=await ok('PUT','service-units/'+unitA.value.id,{
    name:'乙方服务单位A',qualificationNo:'LIC-A-NEW',addr:'地址A',enabled:false,version:unitA2.value.version,
  },admin);
  assert.equal(disabled.value.enabled,false);
  const activeAfter=await ok('GET','service-units?active=1',undefined,admin);
  assert.ok(!activeAfter.value.some(row=>row.id===unitA.value.id));
  const delUsed=await call('DELETE','service-units/'+unitA.value.id,undefined,admin);
  assert.equal(delUsed.status,409);
  assert.equal(delUsed.value.code,'SERVICE_UNIT_IN_USE');

  /* 停用单位不能新关联客户 */
  const linkDisabled=await call('POST','customers',{name:'关联停用',serviceUnitId:unitA.value.id},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(linkDisabled.status,409);
  assert.equal(linkDisabled.value.code,'SERVICE_UNIT_DISABLED');

  /* C06 撤销授权后拒绝 */
  const meLatest=await ok('GET','me',undefined,staff.cookie);
  const revoke=await ok('PUT','users/'+staff.id+'/permissions',{
    permissionVersion:meLatest.value.permissionVersion,
    customerIds:[],modulePermissions:['customers'],actionPermissions:{customers:['view']},
  },admin);
  assert.equal(revoke.status,200);
  const afterRevoke=await call('GET','customers/'+staffCustomer.value.id,undefined,staff.cookie);
  assert.equal(afterRevoke.status,403);

  /* F 并发版本冲突 */
  const conflict=await call('PUT','service-units/'+unitB.value.id,{
    name:'乙方服务单位A',qualificationNo:'LIC-B-002',addr:'地址B',enabled:true,version:0,
  },admin);
  assert.equal(conflict.status,409);

  /* relations 证据 */
  const rel=await ok('GET','service-units/'+unitA.value.id+'/relations',undefined,admin);
  assert.ok(rel.value.contracts.some(row=>row.id===sealed.value.id));
  assert.ok(rel.value.workorders.some(row=>row.id===wo.value.id));

  mkdirSync(join(outDir,'test-reports'),{recursive:true});
  mkdirSync(join(outDir,'samples'),{recursive:true});
  writeFileSync(join(outDir,'test-reports','phase2a-db-relations.json'),JSON.stringify({
    unitA:unitA.value.id,unitB:unitB.value.id,
    customer:customer.value.id,switchedTo:unitB.value.id,
    sealedContract:{id:sealed.value.id,serviceUnitId:sealedAgain.value.serviceUnitId,license:sealedAgain.value.serviceUnitLicenseSnapshot},
    workorder:{id:wo.value.id,serviceUnitId:woAgain.value.serviceUnitId,license:woAgain.value.serviceUnitLicenseSnapshot},
    relations:rel.value,
    historySample:history.value.slice(0,3),
  },null,2));
});
