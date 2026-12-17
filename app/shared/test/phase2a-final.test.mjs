import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import {sharedBackend} from '../backend.mjs';

const pdfB64=Buffer.from('%PDF-1.4\nfinal\n%%EOF\n').toString('base64');
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase2a-closeout/test-reports');
const src=name=>readFileSync(new URL('../../h5/js/'+name,import.meta.url),'utf8');

function snap(row,extra={}){
  return {
    serviceUnitId:row.id,serviceUnitVersion:row.version,
    serviceUnitNameSnapshot:row.name,serviceUnitLicenseSnapshot:row.qualificationNo||'',
    serviceUnitAddrSnapshot:row.addr||'',serviceUnitContactSnapshot:row.contact||'',serviceUnitPhoneSnapshot:row.phone||'',
    partyB:{name:row.name,license:row.qualificationNo||'',addr:row.addr||'',contact:row.contact||'',phone:row.phone||''},
    ...extra,
  };
}

test('phase 2A closeout F01-F05: seal identity, snapshots, idempotency, cache, upstream ids',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-2a-final-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_2af';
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
  const admin=(await ok('POST','login',{username:'admin_2af',password:adminPassword})).cookie;
  const unit=await ok('POST','service-units',{name:'收尾乙方A',qualificationNo:'LIC-F',addr:'收尾地址',contact:'收尾联系',phone:'13800009901',enabled:true},admin);
  const customer=await ok('POST','customers',{name:'收尾客户甲',serviceUnitId:unit.value.id},admin,{'Idempotency-Key':randomUUID()});
  const other=await ok('POST','customers',{name:'收尾客户乙'},admin,{'Idempotency-Key':randomUUID()});
  const file=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},admin);
  async function draft(name,extra={}){
    return ok('POST','contracts',{customerId:customer.value.id,name,...extra},admin);
  }
  async function trySeal(row,extra={}){
    return call('PUT','contracts/'+row.id,{...row,...extra,signedFileId:file.value.id,signMode:'offline',version:row.version},admin);
  }

  const a01=await trySeal((await draft('A01-无ID')).value,{serviceUnitNameSnapshot:'收尾乙方A'});
  assert.equal(a01.value.code,'SERVICE_UNIT_REQUIRED');

  const a02=await trySeal((await draft('A02-假ID')).value,{...snap(unit.value),serviceUnitId:randomUUID()});
  assert.equal(a02.value.code,'INVALID_SERVICE_UNIT');

  const stopped=await ok('POST','service-units',{name:'停用乙方',qualificationNo:'LIC-D',addr:'停用地址',enabled:true},admin);
  const disabled=await ok('PUT','service-units/'+stopped.value.id,{name:'停用乙方',qualificationNo:'LIC-D',addr:'停用地址',enabled:false,version:stopped.value.version},admin);
  const a03=await trySeal((await draft('A03-停用')).value,snap(disabled.value));
  assert.equal(a03.value.code,'SERVICE_UNIT_DISABLED');

  const a04=await trySeal((await draft('A04-缺版本')).value,{...snap(unit.value),serviceUnitVersion:undefined});
  assert.equal(a04.value.code,'SERVICE_UNIT_VERSION_REQUIRED');

  const bumped=await ok('PUT','service-units/'+unit.value.id,{
    name:unit.value.name,qualificationNo:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone,enabled:true,version:unit.value.version,
  },admin);
  const a05=await trySeal((await draft('A05-旧版本')).value,snap(unit.value));
  assert.equal(a05.status,409);
  assert.equal(a05.value.code,'SERVICE_UNIT_STALE');

  const a06=await trySeal((await draft('A06-错名')).value,snap(bumped.value,{serviceUnitNameSnapshot:'别人的名字'}));
  assert.equal(a06.value.code,'SERVICE_UNIT_SNAPSHOT_MISMATCH');
  const a06b=await trySeal((await draft('A06-错资质')).value,snap(bumped.value,{serviceUnitLicenseSnapshot:'LIC-X'}));
  assert.equal(a06b.value.code,'SERVICE_UNIT_SNAPSHOT_MISMATCH');

  const a07=await trySeal((await draft('A07-错地址')).value,snap(bumped.value,{serviceUnitAddrSnapshot:'旧地址'}));
  assert.equal(a07.value.code,'SERVICE_UNIT_SNAPSHOT_MISMATCH');
  const a07b=await trySeal((await draft('A07-错电话')).value,snap(bumped.value,{serviceUnitPhoneSnapshot:'13900000000'}));
  assert.equal(a07b.value.code,'SERVICE_UNIT_SNAPSHOT_MISMATCH');

  const goodDraft=await draft('A08-正确',snap(bumped.value));
  const sealed=await ok('PUT','contracts/'+goodDraft.value.id,{
    ...goodDraft.value,...snap(bumped.value),signedFileId:file.value.id,signMode:'offline',version:goodDraft.value.version,
  },admin);
  assert.equal(sealed.value.serviceUnitId,bumped.value.id);
  assert.equal(sealed.value.serviceUnitNameSnapshot,'收尾乙方A');
  assert.equal(sealed.value.serviceUnitLicenseSnapshot,'LIC-F');
  assert.equal(sealed.value.serviceUnitAddrSnapshot,'收尾地址');
  assert.equal(sealed.value.serviceUnitContactSnapshot,'收尾联系');
  assert.equal(sealed.value.serviceUnitPhoneSnapshot,'13800009901');
  assert.equal(sealed.value.serviceUnitVersion,bumped.value.version);
  assert.ok(sealed.value.signedFileDigest);

  const key=randomUUID();
  const once=await ok('POST','service-units',{name:'幂等收尾',qualificationNo:'LIC-I',addr:'幂等地址',enabled:true},admin,{'Idempotency-Key':key});
  const twice=await ok('POST','service-units',{name:'幂等收尾',qualificationNo:'LIC-I',addr:'幂等地址',enabled:true},admin,{'Idempotency-Key':key});
  assert.equal(once.value.id,twice.value.id);
  const conflict=await call('POST','service-units',{name:'幂等收尾-改',qualificationNo:'LIC-I2',addr:'另一地址',enabled:true},admin,{'Idempotency-Key':key});
  assert.equal(conflict.status,409);

  const missingPut=await call('PUT','service-units/'+randomUUID(),{name:'不存在',addr:'x',enabled:true,version:1},admin);
  assert.equal(missingPut.status,404);
  const listed=await ok('GET','service-units',undefined,admin);
  assert.equal(listed.value.filter(row=>row.name==='不存在').length,0);

  const a15=await call('POST','contracts',{customerId:customer.value.id,name:'A15-假勘察',surveyId:randomUUID(),surveyVersion:1},admin);
  assert.equal(a15.value.code,'INVALID_UPSTREAM_ID');
  const a15b=await call('POST','contracts',{customerId:customer.value.id,name:'A15-假报价',quoteId:randomUUID(),quoteVersion:1},admin);
  assert.equal(a15b.value.code,'INVALID_UPSTREAM_ID');
  const a15c=await call('POST','contracts',{customerId:customer.value.id,name:'A15-假方案',proposalId:randomUUID(),proposalVersion:1},admin);
  assert.equal(a15c.value.code,'INVALID_UPSTREAM_ID');

  const tenant=backend.db.prepare('SELECT tenant FROM users LIMIT 1').get().tenant;
  const foreignSurvey=randomUUID();
  backend.db.prepare('INSERT INTO entities VALUES(?,?,?,?,?,?)').run(tenant,'surveys',foreignSurvey,other.value.id,1,JSON.stringify({id:foreignSurvey,name:'他人勘察'}));
  const a16=await call('POST','contracts',{customerId:customer.value.id,name:'A16-他客勘察',surveyId:foreignSurvey,surveyVersion:1},admin);
  assert.equal(a16.value.code,'UPSTREAM_CUSTOMER_MISMATCH');

  const histId=randomUUID();
  backend.db.prepare('INSERT INTO entities VALUES(?,?,?,?,?,?)').run(tenant,'contracts',histId,customer.value.id,1,JSON.stringify({
    id:histId,customerId:customer.value.id,name:'历史无乙方ID',signedFileId:file.value.id,effectiveAt:'2026-01-01T00:00:00.000Z',serviceUnitPendingReview:true,
  }));
  const a17=await ok('GET','contracts/'+histId,undefined,admin);
  assert.equal(a17.value.name,'历史无乙方ID');
  assert.ok(!a17.value.serviceUnitId);
  const rewrite=await call('PUT','contracts/'+histId,{...a17.value,serviceUnitId:bumped.value.id,version:1},admin);
  assert.equal(rewrite.value.code,'CONTRACT_LOCKED');

  mkdirSync(outDir,{recursive:true});
  writeFileSync(join(outDir,'phase2a-closeout-api.json'),JSON.stringify({
    A01:a01.value.code,A02:a02.value.code,A03:a03.value.code,A04:a04.value.code,A05:a05.value.code,
    A06:a06.value.code,A07:a07.value.code,A08api:{id:sealed.value.id,digest:sealed.value.signedFileDigest,version:sealed.value.serviceUnitVersion},
    A09:once.value.id===twice.value.id,A10:missingPut.status,A15:a15.value.code,A16:a16.value.code,
    A17:{id:histId,locked:rewrite.value.code,hasUnitId:!!a17.value.serviceUnitId},
    note:'A08 接口仅证明快照字段；真实页面 PDF 见 dual-browser-closeout',
  },null,2));

  const calls=[];
  const sandbox={
    window:{crypto:{randomUUID}},
    localStorage:{store:{},getItem(k){return this.store[k]??null;},setItem(k,v){this.store[k]=String(v);}},
  };
  sandbox.window.localStorage=sandbox.localStorage;
  sandbox.window.SIMAX_AUTH={current:()=>({shared:true,role:'admin',id:'admin-a',tenant:'default'})};
  sandbox.window.SimaxShared={
    request:async(path,opts={})=>{
      calls.push({path,method:opts.method||'GET',key:opts.key,data:opts.data});
      if(path==='status') return {shared:true};
      if(path==='service-units'&&(!opts.method||opts.method==='GET')) return [];
      if(path==='customers') return [];
      if(opts.method==='PUT') throw Object.assign(new Error('找不到业务记录'),{status:404});
      if(opts.method==='POST'&&path==='service-units') return {id:'created-1',name:opts.data.name,addr:opts.data.addr,version:1,enabled:true};
      return [];
    },
  };
  vm.runInNewContext(src('service-unit-directory.js'),sandbox);
  vm.runInNewContext(src('shared-party-adapter.js'),sandbox);
  sandbox.localStorage.setItem('pco_service_units_v1',JSON.stringify([{id:'local-old',name:'本地旧乙方',addr:'旧',qualificationNo:'OLD'}]));
  await sandbox.window.ServiceUnits.refresh();
  assert.equal(sandbox.window.ServiceUnits.state(),'ready');
  assert.equal(JSON.stringify(sandbox.window.ServiceUnits.list()),'[]');
  assert.equal(sandbox.window.ServiceUnits.get('local-old'),null);

  sandbox.window.ServiceUnits.beginCreate();
  const key1=sandbox.window.ServiceUnits.createKey();
  await sandbox.window.ServiceUnits.save({name:'一次创建',addr:'地址'});
  await sandbox.window.ServiceUnits.save({name:'一次创建',addr:'地址'});
  const posts=calls.filter(item=>item.method==='POST'&&item.path==='service-units');
  assert.equal(posts[0].key,key1);
  assert.notEqual(posts[1].key,key1);

  const beforePosts=posts.length;
  await assert.rejects(()=>sandbox.window.ServiceUnits.save({id:'missing-id',version:1,name:'不会新增',addr:'x'}));
  assert.equal(calls.filter(item=>item.method==='POST'&&item.path==='service-units').length,beforePosts);

  sandbox.window.SIMAX_AUTH.current=()=>({shared:true,role:'employee',id:'staff-b',tenant:'default'});
  sandbox.window.ServiceUnits.reset();
  sandbox.window.SimaxPartyAdapter.reset();
  assert.equal(sandbox.window.SimaxPartyAdapter.ready(),false);
  assert.equal(sandbox.window.SimaxPartyAdapter.customerById(customer.value.id),null);
  assert.equal(sandbox.window.ServiceUnits.get('created-1'),null);

  const sameId='same-id';
  sandbox.localStorage.setItem('pco_service_units_v1',JSON.stringify([{id:sameId,name:'本地伪装',addr:'本地地址',qualificationNo:'LOCAL'}]));
  sandbox.window.SIMAX_AUTH.current=()=>({shared:true,role:'admin',id:'admin-a',tenant:'default'});
  sandbox.window.SimaxShared.request=async(path)=>{
    if(path==='status') return {shared:true};
    if(path==='service-units') return [{id:sameId,name:'共享正式',addr:'共享地址',qualificationNo:'SHARED',version:3,enabled:true}];
    if(path==='customers') return [];
    return [];
  };
  await sandbox.window.ServiceUnits.refresh();
  await sandbox.window.SimaxPartyAdapter.refresh();
  assert.equal(sandbox.window.ServiceUnits.get(sameId).name,'共享正式');
  assert.equal(sandbox.window.SimaxPartyAdapter.unitById(sameId).qualificationNo,'SHARED');
  assert.equal(sandbox.window.ServiceUnits.localList()[0].name,'本地伪装');
});
