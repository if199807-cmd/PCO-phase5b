import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import dosage from '../../h5/js/dosage-models.js';
import fields from '../../h5/js/inspection-dictionary.js';
import {sharedBackend} from '../backend.mjs';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';

test('dosage models use confirmed inputs and do not invent a result',()=>{
  assert.equal(dosage.libraryModels['顺式氯氰菊酯悬浮剂'],'M01');
  assert.equal(dosage.libraryModels['溴敌隆蜡块毒饵'],'M02');
  assert.equal(dosage.libraryModels['氟虫腈胶饵'],'M03');
  assert.equal(dosage.libraryModels['吡丙醚颗粒剂（灭蚊幼）'],'M04');
  assert.equal(dosage.libraryModels['粘鼠板'],'M05');
  assert.equal(dosage.modelFor({n:'顺式氯氰菊酯悬浮剂'}),'');
  assert.equal(dosage.modelFor({calcModel:'M01'}),'M01');
  const sample=dosage.dilution(100,200,50);
  assert.equal(sample.ok,true);
  assert.equal(sample.solutionL,2);
  assert.equal(sample.productMl,10);
  assert.equal(sample.productL,0.01);
  for(const bad of [dosage.dilution('',200,50),dosage.dilution(100,0,50),dosage.dilution(100,200,0),dosage.dilution(-1,200,50)]){
    assert.equal(bad.ok,false);
    assert.equal(bad.productMl,undefined);
  }
});

test('inspection tasks keep unfinished facilities first and stable within each group',()=>{
  const tasks=[
    {facilityId:'c',facility:{code:'SE-10'},result:{status:'已检查'}},
    {facilityId:'a',facility:{code:'SE-2'}},
    {facilityId:'b',facility:{code:'SE-1'},result:{status:'损坏'}},
    {facilityId:'d',facility:{code:'SE-1'}},
  ];
  assert.deepEqual(fields.sortTasks(tasks).map(item=>item.facilityId),['d','a','b','c']);
  assert.equal(fields.baitDefaultGrams,20);
});

test('bait linkage, inspection status and survey signatures stay on the shared record',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-business-round-'));
  process.env.SIMAX_ADMIN_USER='admin_round';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  const backend=sharedBackend(root);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    backend.db.close();
    rmSync(root,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  async function call(method,path,data,cookie,headers={}){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers,Cookie:cookie||''},
      body:data===undefined?undefined:JSON.stringify(data)});
    const value=await response.json().catch(()=>({}));
    return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  const admin=(await call('POST','login',{username:'admin_round',password})).cookie;
  const unit=await call('POST','service-units',{name:'整改乙方',qualificationNo:'LIC-ROUND',addr:'测试路1号',contact:'乙',phone:'13800000000',enabled:true},admin);
  const customer=await call('POST','customers',{name:'整改客户',serviceUnitId:unit.value.id},admin);
  assert.equal(customer.status,201);
  const survey=await call('POST','surveys',{customerId:customer.value.id,name:'无签名勘察',status:'formal'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(survey.status,201);
  assert.deepEqual(survey.value.signatures,[]);
  const image=await call('POST','files',{customerId:customer.value.id,type:'image/png',base64:png},admin);
  assert.equal(image.status,201);
  const signed=await call('PUT','surveys/'+survey.value.id,{
    ...survey.value,version:survey.value.version,
    signatures:[{role:'client',name:'甲方负责人',at:'2026-12-16T02:00:00.000Z',fileId:image.value.id}],
  },admin);
  assert.equal(signed.status,200);
  assert.equal(signed.value.signatures[0].fileId,image.value.id);
  assert.equal(signed.value.signatures[0].name,'甲方负责人');
  const again=await call('GET','surveys/'+survey.value.id,undefined,admin);
  assert.equal(again.value.signatures.length,1);
  const history=await call('GET','surveys/'+survey.value.id+'/history',undefined,admin);
  assert.equal(history.status,200);
  assert.equal(history.value.some(row=>row.version===1&&row.current===false),true);
  const hidden=await call('GET','files/'+image.value.id);
  assert.equal(hidden.status,401);
  const quote=await call('POST','quotes',{customerId:customer.value.id,name:'整改报价',freq:12,finalP:1000,status:'formal',surveyId:survey.value.id,surveyVersion:signed.value.version},admin,{'Idempotency-Key':randomUUID()});
  const proposal=await call('POST','proposals',{customerId:customer.value.id,name:'整改方案',html:'<p>方案</p>',status:'formal',surveyId:survey.value.id,surveyVersion:signed.value.version,quoteId:quote.value.id,quoteVersion:quote.value.version},admin,{'Idempotency-Key':randomUUID()});
  const draft=await call('POST','contracts',{
    customerId:customer.value.id,name:'HT-ROUND',surveyId:survey.value.id,surveyVersion:signed.value.version,
    quoteId:quote.value.id,quoteVersion:quote.value.version,proposalId:proposal.value.id,proposalVersion:proposal.value.version,
    serviceUnitId:unit.value.id,serviceUnitVersion:unit.value.version,
    partyB:{name:unit.value.name,license:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone},
    drugs:[{n:'溴敌隆蜡块毒饵',dil:'',use:'合同备货'}],
  },admin);
  assert.equal(draft.status,201,JSON.stringify(draft.value));
  const pdf=await call('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nround\n%%EOF\n').toString('base64')},admin);
  const contract=await call('PUT','contracts/'+draft.value.id,{...draft.value,signedFileId:pdf.value.id,signMode:'offline',version:draft.value.version},admin);
  assert.equal(contract.status,200,JSON.stringify(contract.value));
  const codes=['SE-10','SE-2','SE-1','SE-3','SE-4','SE-5'];
  const assets=[];
  for(const code of codes){
    const asset=await call('POST','facilities',{customerId:customer.value.id,code,type:'鼠饵站',status:'active'},admin);
    assert.equal(asset.status,201);
    assets.push(asset.value);
  }
  const first=await call('POST','workorders',{contractId:contract.value.id,no:'WO-A',name:'WO-A',date:'2026-12-01'},admin);
  const second=await call('POST','workorders',{contractId:contract.value.id,no:'WO-B',name:'WO-B',date:'2026-12-15'},admin);
  await call('POST','workorders/'+first.value.id+'/tasks/initialize',undefined,admin);
  await call('POST','workorders/'+second.value.id+'/tasks/initialize',undefined,admin);
  const open=await call('GET','workorders/'+first.value.id+'/tasks',undefined,admin);
  assert.equal(open.value.tasks.length,6);
  assert.equal(open.value.done,0);
  assert.deepEqual(open.value.tasks.map(item=>item.facility.code).sort(),[...codes].sort());
  const target=assets.find(item=>item.code==='SE-1');
  const body={status:'已检查',counts:{'盗食情况':'少量盗食'},actions:['更换诱饵'],materials:{bait:20},materialUnits:{bait:'g'},
    materialProducts:{bait:{name:'溴敌隆蜡块毒饵',source:'contract',auto:true}}};
  const missing=await call('PUT','workorders/'+first.value.id+'/inspections/'+target.id,{...body,materialProducts:undefined},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(missing.status,400);
  const key=randomUUID();
  const saved=await call('PUT','workorders/'+first.value.id+'/inspections/'+target.id,body,admin,{'Idempotency-Key':key});
  assert.equal(saved.status,200,JSON.stringify(saved.value));
  const replay=await call('PUT','workorders/'+first.value.id+'/inspections/'+target.id,body,admin,{'Idempotency-Key':key});
  assert.equal(replay.value.version,saved.value.version);
  assert.equal(replay.value.materials.bait,20);
  const changed=await call('PUT','workorders/'+first.value.id+'/inspections/'+target.id,{...body,version:saved.value.version,materials:{bait:25}},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(changed.status,200);
  assert.equal(changed.value.version,saved.value.version+1);
  assert.equal(changed.value.materials.bait,25);
  assert.equal(changed.value.materialProducts.bait.id,'chem:溴敌隆蜡块毒饵');
  const other=assets.find(item=>item.code==='SE-2');
  const secondProduct=await call('PUT','workorders/'+first.value.id+'/inspections/'+other.id,{
    ...body,materials:{bait:20},materialProducts:{bait:{name:'氟鼠灵蜡块毒饵',source:'manual',auto:true}},
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(secondProduct.status,200);
  const done=await call('GET','workorders/'+first.value.id+'/tasks',undefined,admin);
  assert.equal(done.value.done,2);
  assert.equal(done.value.tasks.filter(item=>item.result).length,2);
  const next=await call('GET','workorders/'+second.value.id+'/tasks',undefined,admin);
  assert.equal(next.value.done,0);
  assert.equal(next.value.tasks.every(item=>!item.result),true);
  const cleared=await call('PUT','workorders/'+first.value.id+'/inspections/'+target.id,{
    status:'已检查',counts:{'盗食情况':'少量盗食'},actions:['检查正常'],materials:{},version:changed.value.version,
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(cleared.status,200);
  assert.equal(cleared.value.materials.bait,undefined);
  assert.equal(cleared.value.materialProducts,null);
  const kept=await call('GET','workorders/'+first.value.id+'/tasks',undefined,admin);
  assert.equal(kept.value.tasks.find(item=>item.facilityId===other.id).result.materials.bait,20);
});
