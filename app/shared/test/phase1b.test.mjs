import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdf=Buffer.from('%PDF-1.4\n%%EOF\n');
const pdfB64=pdf.toString('base64');

function mergeSurveyDevices(devices){
  const DEV_MAP={'诱饵站':'st','粘鼠板':'bd','捕鼠笼/鼠夹':'cg','视窗捕鼠器':'cg',
    '粘捕式灭蝇灯':'lp','电击式灭蝇灯':'lp','吸蚊灯':'lp','粘蟑屋/蟑螂屋':'rt',
    '捕蝇笼':'fc','果蝇诱捕杯':'gl','信息素监测点':'sm'};
  const agg=new Map();
  for(const d of devices){
    const q=+d.qty||0; if(q<=0) continue;
    const type=DEV_MAP[d.type]||'ot';
    const area=String(d.area||'').trim();
    const freqRaw=d.freq;
    const freq=(freqRaw===undefined||freqRaw===null||freqRaw==='')?'':String(parseFloat(freqRaw)||freqRaw);
    const key=JSON.stringify([type,area,freq]);
    const row=agg.get(key)||{type,area,freq,qty:0};
    row.qty+=q;
    agg.set(key,row);
  }
  return [...agg.values()];
}

test('phase 1B: survey freq merge, seal submit-only, file integrity, legacy-import',async t=>{
  const merged=mergeSurveyDevices([
    {type:'捕鼠笼/鼠夹',area:'办公区',qty:10,freq:12},
    {type:'捕鼠笼/鼠夹',area:'仓储区',qty:5,freq:4},
    {type:'粘鼠板',area:'生产区',qty:20,freq:24},
  ]);
  assert.equal(merged.length,3);
  assert.deepEqual(merged.find(row=>row.area==='办公区'),{type:'cg',area:'办公区',freq:'12',qty:10});
  assert.deepEqual(merged.find(row=>row.area==='仓储区'),{type:'cg',area:'仓储区',freq:'4',qty:5});
  assert.deepEqual(merged.find(row=>row.area==='生产区'),{type:'bd',area:'生产区',freq:'24',qty:20});
  assert.ok(!merged.every(row=>row.freq==='12'));

  const root=mkdtempSync(join(tmpdir(),'simax-phase1b-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_1b';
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
    return {status:response.status,value:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function ok(method,path,data,cookie,headers){
    const response=await call(method,path,data,cookie,headers);
    assert.ok(response.status<300,JSON.stringify(response));
    return response;
  }
  const adminLogin=await ok('POST','login',{username:'admin_1b',password:adminPassword});
  const admin=adminLogin.cookie;
  const modules=['customers','contract','workorder','service','facility'];
  async function employee(username,phone,actions){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds:[],modulePermissions:modules,actionPermissions:actions},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie};
  }
  const editorOnly=await employee('b07_edit_only','13900005001',{
    customers:['view','create'],contract:['view','create','edit'],workorder:['view','create'],service:['view'],facility:['view'],
  });
  const submitter=await employee('b07_submitter','13900005002',{
    customers:['view','create'],contract:['view','create','edit','submit'],workorder:['view','create','edit'],
    service:['view','create','edit','submit'],facility:['view','create','edit','submit'],
  });

  const unitA=await ok('POST','service-units',{name:'乙方服务单位A',qualificationNo:'LIC-A',addr:'地址A',enabled:true},admin);
  const unitB=await ok('POST','service-units',{name:'乙方服务单位B',qualificationNo:'LIC-B',addr:'地址B',enabled:true},admin);
  const customer=await ok('POST','customers',{name:'1B安全收尾客户A',serviceUnitId:unitA.value.id},submitter.cookie,{'Idempotency-Key':randomUUID()});
  const customerId=customer.value.id;
  const draft=await ok('POST','contracts',{
    customerId,name:'HT-1B-1',scope:'厂区',serviceUnitId:unitA.value.id,serviceUnitNameSnapshot:'乙方服务单位A',partyB:{name:'乙方服务单位A',license:'LIC-A'},
  },submitter.cookie);
  const file=await ok('POST','files',{customerId,type:'application/pdf',base64:pdfB64},submitter.cookie);

  // B07: edit without submit cannot seal
  const editSeal=await call('PUT','contracts/'+draft.value.id,{
    ...draft.value,signedFileId:file.value.id,signMode:'offline',version:draft.value.version,
  },editorOnly.cookie);
  assert.equal(editSeal.status,403);

  // B07: missing disk file
  const missingFile=await ok('POST','files',{customerId,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nmissing\n%%EOF\n').toString('base64')},submitter.cookie);
  unlinkSync(join(root,'files',missingFile.value.id));
  const missingSeal=await call('PUT','contracts/'+draft.value.id,{
    ...draft.value,signedFileId:missingFile.value.id,signMode:'offline',version:draft.value.version,
  },submitter.cookie);
  assert.equal(missingSeal.status,409);
  assert.equal(missingSeal.value.code,'CONTRACT_SIGN_INVALID');

  // B07: tampered disk bytes
  const tampered=await ok('POST','files',{customerId,type:'application/pdf',base64:Buffer.from('%PDF-1.4\ntamper-src\n%%EOF\n').toString('base64')},submitter.cookie);
  writeFileSync(join(root,'files',tampered.value.id),Buffer.from('%PDF-1.4\ntampered\n%%EOF\n'));
  const tamperSeal=await call('PUT','contracts/'+draft.value.id,{
    ...draft.value,signedFileId:tampered.value.id,signMode:'offline',version:draft.value.version,
  },submitter.cookie);
  assert.equal(tamperSeal.status,409);
  assert.equal(tamperSeal.value.code,'CONTRACT_SIGN_INVALID');

  // legal offline seal by submitter
  const unitSeal={
    serviceUnitId:unitA.value.id,serviceUnitVersion:unitA.value.version,
    serviceUnitNameSnapshot:unitA.value.name,serviceUnitLicenseSnapshot:unitA.value.qualificationNo,
    serviceUnitAddrSnapshot:unitA.value.addr,serviceUnitContactSnapshot:unitA.value.contact||'',serviceUnitPhoneSnapshot:unitA.value.phone||'',
    partyB:{name:unitA.value.name,license:unitA.value.qualificationNo,addr:unitA.value.addr,contact:unitA.value.contact||'',phone:unitA.value.phone||''},
  };
  const sealed=await ok('PUT','contracts/'+draft.value.id,{
    ...draft.value,...unitSeal,signedFileId:file.value.id,signMode:'offline',version:draft.value.version,
  },submitter.cookie);
  assert.equal(sealed.value.status,'signed');
  assert.ok(sealed.value.contractVersionId);
  assert.equal(sealed.value.serviceUnitNameSnapshot,'乙方服务单位A');
  assert.equal(sealed.value.signedFileDigest,createHash('sha256').update(pdf).digest('hex'));

  // workorders inherit snapshot; customer unit change must not rewrite sealed contract
  const wo1=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-1B-1',name:'WO-1B-1',date:'2026-12-11'},submitter.cookie);
  assert.equal(wo1.value.serviceUnitNameSnapshot,'乙方服务单位A');
  assert.equal(wo1.value.contractVersionId,sealed.value.contractVersionId);
  await ok('PUT','customers/'+customerId,{...customer.value,serviceUnitId:unitB.value.id,name:customer.value.name,version:customer.value.version},admin);
  const woReload=await ok('GET','workorders/'+wo1.value.id,undefined,submitter.cookie);
  assert.equal(woReload.value.serviceUnitNameSnapshot,'乙方服务单位A');
  const contractReload=await ok('GET','contracts/'+sealed.value.id,undefined,submitter.cookie);
  assert.equal(contractReload.value.serviceUnitNameSnapshot,'乙方服务单位A');

  // B07 legacy-import isolated tests
  const uuid='11111111-2222-4333-8444-555555555555';
  const stage=await ok('POST','legacy-import',{records:[
    {source:'pco_customers_v1',data:{id:uuid,name:'历史客户UUID'}},
    {source:'pco_customers_v1',data:{id:'legacy-raw-001',name:'历史客户原始ID'}},
    {source:'pco_customers_v1',data:{id:uuid,name:'历史客户UUID'}},
  ]},admin);
  assert.equal(stage.value.staged,2);
  assert.equal(stage.value.duplicates,1);
  const staged=await ok('GET','legacy-import',undefined,admin);
  const uuidRow=staged.value.find(row=>row.data?.id===uuid);
  const rawRow=staged.value.find(row=>row.data?.id==='legacy-raw-001');
  assert.ok(uuidRow&&rawRow);
  const resolvedUuid=await ok('POST','legacy-import/'+uuidRow.id+'/resolve',{index:0},admin);
  assert.equal(resolvedUuid.value.id,uuid);
  assert.equal(resolvedUuid.value.kind,'customers');
  const resolvedRaw=await ok('POST','legacy-import/'+rawRow.id+'/resolve',{index:0},admin);
  assert.equal(resolvedRaw.value.id,'legacy-raw-001');
  const replay=await ok('POST','legacy-import/'+uuidRow.id+'/resolve',{index:0},admin);
  assert.equal(replay.value.id,uuid);
  const conflict=await call('POST','legacy-import/'+uuidRow.id+'/resolve',{index:0,linkExisting:false},admin);
  assert.ok(conflict.status===200||conflict.status===409);
});
