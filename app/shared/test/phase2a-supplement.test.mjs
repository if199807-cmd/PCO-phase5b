import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdfB64=Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase2a-final/test-reports');

test('phase 2A supplement: relations ACL, seal snapshot, version, no local fallback',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-2a-sup-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_2as';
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
  const admin=(await ok('POST','login',{username:'admin_2as',password:adminPassword})).cookie;
  const unit=await ok('POST','service-units',{name:'乙方A',qualificationNo:'LIC-A',addr:'地址A',contact:'甲联系',phone:'13800001111',enabled:true},admin);
  const unitB=await ok('POST','service-units',{name:'乙方B',qualificationNo:'LIC-B',addr:'地址B',enabled:true},admin);
  const custA=await ok('POST','customers',{name:'客户甲',serviceUnitId:unit.value.id},admin,{'Idempotency-Key':randomUUID()});
  const custB=await ok('POST','customers',{name:'客户乙',serviceUnitId:unit.value.id},admin,{'Idempotency-Key':randomUUID()});
  const fileA=await ok('POST','files',{customerId:custA.value.id,type:'application/pdf',base64:pdfB64},admin);
  const fileB=await ok('POST','files',{customerId:custB.value.id,type:'application/pdf',base64:pdfB64},admin);
  function snap(row,extra={}){
    return {
      serviceUnitId:row.id,serviceUnitVersion:row.version,
      serviceUnitNameSnapshot:row.name,serviceUnitLicenseSnapshot:row.qualificationNo||'',
      serviceUnitAddrSnapshot:row.addr||'',serviceUnitContactSnapshot:row.contact||'',serviceUnitPhoneSnapshot:row.phone||'',
      partyB:{name:row.name,license:row.qualificationNo||'',addr:row.addr||'',contact:row.contact||'',phone:row.phone||''},
      ...extra,
    };
  }
  async function seal(customer,file,name){
    const draft=await ok('POST','contracts',{customerId:customer.id,name,...snap(unit.value)},admin);
    return ok('PUT','contracts/'+draft.value.id,{
      ...draft.value,...snap(unit.value),signedFileId:file.id,signMode:'offline',version:draft.value.version,
    },admin);
  }
  const contractA=await seal(custA.value,fileA.value,'HT-甲');
  const contractB=await seal(custB.value,fileB.value,'HT-乙');
  const woA=await ok('POST','workorders',{contractId:contractA.value.id,no:'WO-甲',name:'WO-甲',date:'2026-12-20'},admin);
  const woB=await ok('POST','workorders',{contractId:contractB.value.id,no:'WO-乙',name:'WO-乙',date:'2026-12-21'},admin);
  assert.equal(contractA.value.serviceUnitNameSnapshot,'乙方A');
  assert.equal(contractA.value.serviceUnitLicenseSnapshot,'LIC-A');
  assert.equal(contractA.value.serviceUnitVersion,unit.value.version);
  assert.equal(contractA.value.serviceUnitAddrSnapshot,'地址A');

  let phoneSeq=1101;
  async function employee(username,customerIds){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone:'1390000'+String(phoneSeq++),
      customerIds,modulePermissions:['customers','contract','workorder','service'],
      actionPermissions:{customers:['view','create'],contract:['view'],workorder:['view'],service:['view']}},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie};
  }
  const staffA=await employee('s2a_a',[custA.value.id]);
  const staffB=await employee('s2a_b',[custB.value.id]);
  const staffNone=await employee('s2a_n',[]);

  const adminRel=await ok('GET','service-units/'+unit.value.id+'/relations',undefined,admin);
  assert.equal(adminRel.value.customers.length,2);
  assert.equal(adminRel.value.contracts.length,2);
  assert.equal(adminRel.value.workorders.length,2);

  const relA=await ok('GET','service-units/'+unit.value.id+'/relations',undefined,staffA.cookie);
  assert.deepEqual(relA.value.customers.map(row=>row.id),[custA.value.id]);
  assert.deepEqual(relA.value.contracts.map(row=>row.id),[contractA.value.id]);
  assert.deepEqual(relA.value.workorders.map(row=>row.id),[woA.value.id]);
  assert.equal(JSON.stringify(relA.value).includes(custB.value.id),false);
  assert.equal(JSON.stringify(relA.value).includes('客户乙'),false);
  assert.equal(JSON.stringify(relA.value).includes('WO-乙'),false);

  const relB=await ok('GET','service-units/'+unit.value.id+'/relations',undefined,staffB.cookie);
  assert.deepEqual(relB.value.customers.map(row=>row.id),[custB.value.id]);
  assert.equal(JSON.stringify(relB.value).includes(custA.value.id),false);

  const relNone=await ok('GET','service-units/'+unit.value.id+'/relations',undefined,staffNone.cookie);
  assert.equal(relNone.value.customers.length,0);
  assert.equal(relNone.value.contracts.length,0);
  assert.equal(relNone.value.workorders.length,0);
  assert.equal(relNone.value.referenced,false);

  const baseInfo=await ok('GET','service-units/'+unit.value.id,undefined,staffA.cookie);
  assert.equal(baseInfo.value.name,'乙方A');
  const staffCreate=await ok('POST','customers',{name:'员工自建',serviceUnitId:unit.value.id},staffA.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(staffCreate.value.serviceUnitId,unit.value.id);

  const meA=await ok('GET','me',undefined,staffA.cookie);
  await ok('PUT','users/'+staffA.id+'/permissions',{
    permissionVersion:meA.value.permissionVersion,customerIds:[],modulePermissions:['customers'],actionPermissions:{customers:['view']},
  },admin);
  const afterRevoke=await ok('GET','service-units/'+unit.value.id+'/relations',undefined,staffA.cookie);
  assert.equal(afterRevoke.value.customers.length,0);
  assert.equal(afterRevoke.value.referenced,false);
  assert.equal((await ok('GET','service-units/'+unit.value.id,undefined,staffA.cookie)).value.qualificationNo,'LIC-A');

  const wrongName=await call('PUT','contracts/'+(await ok('POST','contracts',{customerId:custA.value.id,name:'HT-错名',...snap(unit.value)},admin)).value.id,{
    customerId:custA.value.id,name:'HT-错名',...snap(unit.value,{serviceUnitNameSnapshot:'乙方B'}),
    signedFileId:fileA.value.id,signMode:'offline',version:1,
  },admin);
  assert.equal(wrongName.status,409);
  assert.equal(wrongName.value.code,'SERVICE_UNIT_SNAPSHOT_MISMATCH');

  const wrongLic=await call('PUT','contracts/'+(await ok('POST','contracts',{customerId:custA.value.id,name:'HT-错资质',...snap(unit.value)},admin)).value.id,{
    customerId:custA.value.id,name:'HT-错资质',...snap(unit.value,{serviceUnitLicenseSnapshot:'LIC-X'}),
    signedFileId:fileA.value.id,signMode:'offline',version:1,
  },admin);
  assert.equal(wrongLic.value.code,'SERVICE_UNIT_SNAPSHOT_MISMATCH');

  const missing=await call('PUT','contracts/'+(await ok('POST','contracts',{customerId:custA.value.id,name:'HT-无乙方'},admin)).value.id,{
    customerId:custA.value.id,name:'HT-无乙方',serviceUnitId:randomUUID(),signedFileId:fileA.value.id,signMode:'offline',version:1,
  },admin);
  assert.equal(missing.value.code,'INVALID_SERVICE_UNIT');

  const disabled=await ok('PUT','service-units/'+unitB.value.id,{name:'乙方B',qualificationNo:'LIC-B',addr:'地址B',enabled:false,version:unitB.value.version},admin);
  const disabledSeal=await call('PUT','contracts/'+(await ok('POST','contracts',{customerId:custA.value.id,name:'HT-停用',...snap(unitB.value)},admin)).value.id,{
    customerId:custA.value.id,name:'HT-停用',...snap({...unitB.value,enabled:false}),
    signedFileId:fileA.value.id,signMode:'offline',version:1,
  },admin);
  assert.equal(disabledSeal.value.code,'SERVICE_UNIT_DISABLED');

  const bumped=await ok('PUT','service-units/'+unit.value.id,{name:'乙方A',qualificationNo:'LIC-A',addr:'地址A-新',contact:'甲联系',phone:'13800001111',enabled:true,version:unit.value.version},admin);
  const stale=await call('PUT','contracts/'+(await ok('POST','contracts',{customerId:custA.value.id,name:'HT-过期版本',...snap(unit.value)},admin)).value.id,{
    customerId:custA.value.id,name:'HT-过期版本',...snap(unit.value),
    signedFileId:fileA.value.id,signMode:'offline',version:1,
  },admin);
  assert.equal(stale.value.code,'SERVICE_UNIT_STALE');
  const still=await ok('GET','contracts/'+contractA.value.id,undefined,admin);
  assert.equal(still.value.serviceUnitLicenseSnapshot,'LIC-A');
  assert.equal(still.value.serviceUnitNameSnapshot,'乙方A');
  const woStill=await ok('GET','workorders/'+woA.value.id,undefined,admin);
  assert.equal(woStill.value.serviceUnitLicenseSnapshot,'LIC-A');

  const freshFile=await ok('POST','files',{customerId:custA.value.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nnew-unit\n%%EOF').toString('base64')},admin);
  const fresh=await ok('PUT','contracts/'+(await ok('POST','contracts',{customerId:custA.value.id,name:'HT-新签',...snap(bumped.value)},admin)).value.id,{
    customerId:custA.value.id,name:'HT-新签',...snap(bumped.value),signedFileId:freshFile.value.id,signMode:'offline',version:1,
  },admin);
  assert.equal(fresh.value.serviceUnitAddrSnapshot,'地址A-新');
  assert.equal(fresh.value.serviceUnitLicenseSnapshot,'LIC-A');
  assert.equal(fresh.value.serviceUnitVersion,bumped.value.version);

  const omit=await call('PUT','service-units/'+unit.value.id,{name:'乙方A',qualificationNo:'LIC-A',addr:'地址A-新',enabled:true},admin);
  assert.equal(omit.status,400);
  assert.equal(omit.value.code,'SERVICE_UNIT_VERSION_REQUIRED');
  const old=await call('PUT','service-units/'+unit.value.id,{name:'乙方A',qualificationNo:'LIC-A',addr:'地址A-新',enabled:true,version:unit.value.version},admin);
  assert.equal(old.status,409);
  const v3=await ok('PUT','service-units/'+unit.value.id,{name:'乙方A',qualificationNo:'LIC-A3',addr:'地址A-新',enabled:true,version:bumped.value.version},admin);
  assert.equal(v3.value.version,bumped.value.version+1);
  const history=await ok('GET','service-units/'+unit.value.id+'/history',undefined,admin);
  assert.ok(history.value.some(row=>row.qualificationNo==='LIC-A'));
  assert.ok(history.value.length>=2);

  const key=randomUUID();
  const once=await ok('POST','service-units',{name:'幂等乙方',qualificationNo:'LIC-I',addr:'幂等地址',enabled:true},admin,{'Idempotency-Key':key});
  const twice=await ok('POST','service-units',{name:'幂等乙方',qualificationNo:'LIC-I',addr:'幂等地址',enabled:true},admin,{'Idempotency-Key':key});
  assert.equal(once.value.id,twice.value.id);
  const dup=await ok('POST','service-units',{name:'幂等乙方',qualificationNo:'LIC-I',addr:'幂等地址',enabled:true},admin);
  assert.notEqual(dup.value.id,once.value.id);

  mkdirSync(outDir,{recursive:true});
  const evidence={
    note:'模拟 PDF 仅用于后端签署接口，不代表真实合同 PDF 版式验收',
    relations:{admin:adminRel.value.customers.length,staffA:relA.value.customers.map(row=>row.name),staffNoneReferenced:relNone.value.referenced,afterRevoke:afterRevoke.value.referenced},
    seal:{wrongName:wrongName.value.code,wrongLicense:wrongLic.value.code,missing:missing.value.code,disabled:disabledSeal.value.code,stale:stale.value.code,
      historicalLicense:still.value.serviceUnitLicenseSnapshot,newLicense:fresh.value.serviceUnitLicenseSnapshot},
    version:{omit:omit.value.code,staleUpdate:old.status,v3:v3.value.version,history:history.value.map(row=>row.qualificationNo)},
    idempotency:{sameId:once.value.id===twice.value.id,withoutKeyCreatesAnother:dup.value.id!==once.value.id},
  };
  writeFileSync(join(outDir,'phase2a-supplement-api.json'),JSON.stringify(evidence,null,2));

  const sandbox={window:{},localStorage:{store:{},getItem(k){return this.store[k]??null;},setItem(k,v){this.store[k]=String(v);}}};
  sandbox.window.localStorage=sandbox.localStorage;
  sandbox.window.SIMAX_AUTH={current:()=>({shared:true,role:'employee'})};
  sandbox.window.SimaxShared={request:async()=>{throw new Error('network');}};
  vm.runInNewContext(readFileSync(new URL('../../h5/js/service-unit-directory.js',import.meta.url),'utf8'),sandbox);
  sandbox.localStorage.setItem('pco_service_units_v1',JSON.stringify([{id:'local-1',name:'本地同名',addr:'旧',qualificationNo:'OLD',enabled:true}]));
  assert.equal(sandbox.window.ServiceUnits.state(),'loading');
  assert.equal(JSON.stringify(sandbox.window.ServiceUnits.list()),'[]');
  assert.equal(sandbox.window.ServiceUnits.get('local-1'),null);
  await assert.rejects(()=>sandbox.window.ServiceUnits.refresh(),/无法读取共享乙方/);
  assert.equal(sandbox.window.ServiceUnits.state(),'error');
  assert.equal(JSON.stringify(sandbox.window.ServiceUnits.list()),'[]');
  const drafts=sandbox.window.ServiceUnits.localList();
  assert.equal(drafts[0].name,'本地同名');
  assert.equal(drafts[0].source,undefined);
});
