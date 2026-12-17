import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdfB64=Buffer.from('%PDF-1.4\nphase2b\n%%EOF\n').toString('base64');
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase2b/test-reports');

test('phase 2B: shared surveys, quotes, proposals, frozen versions, ACL',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-2b-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_2b';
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
    assert.ok(response.status<300,method+' '+path+' '+JSON.stringify(response));
    return response;
  }
  const mods=['customers','survey','quote','plan','contract'];
  const acts={
    customers:['view','create','edit'],
    survey:['view','create','edit','export','submit'],
    quote:['view','create','edit','export','submit'],
    plan:['view','create','edit','export','submit'],
    contract:['view','create','edit','submit','export'],
  };
  async function staff(username,phone){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds:[],modulePermissions:mods,actionPermissions:acts},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie,me:again.value};
  }

  const admin=(await ok('POST','login',{username:'admin_2b',password:adminPassword})).cookie;
  const unit=await ok('POST','service-units',{name:'链路乙方',qualificationNo:'LIC-2B',addr:'链路大道',contact:'乙联',phone:'13800007001',enabled:true},admin);
  const a=await staff('staff_2b_a','13900007001');
  const b=await staff('staff_2b_b','13900007002');
  const c=await staff('staff_2b_c','13900007003');
  const customer=await ok('POST','customers',{name:'链路客户甲',serviceUnitId:unit.value.id},a.cookie,{'Idempotency-Key':randomUUID()});
  const other=await ok('POST','customers',{name:'链路客户乙'},admin,{'Idempotency-Key':randomUUID()});
  const meB=await ok('GET','me',undefined,b.cookie);
  await ok('PUT','users/'+b.id+'/permissions',{
    permissionVersion:meB.value.permissionVersion,customerIds:[customer.value.id],modulePermissions:mods,actionPermissions:acts,
  },admin);

  const missingCust=await call('POST','surveys',{name:'无客户勘察',status:'formal'},a.cookie);
  assert.equal(missingCust.status,400);

  const key=randomUUID();
  const surveyBody={customerId:customer.value.id,sourceId:randomUUID(),name:'首次勘察',date:'2026-03-01',siteType:'食品加工厂',
    areas:['生产加工区'],devices:[{type:'诱饵站',qty:12,area:'生产加工区',freq:'12'}],meta:{cust:'链路客户甲',sqm:'6000',site:'食品加工厂'},status:'formal'};
  const survey=await ok('POST','surveys',surveyBody,a.cookie,{'Idempotency-Key':key});
  assert.equal(survey.value.version,1);
  const replay=await ok('POST','surveys',surveyBody,a.cookie,{'Idempotency-Key':key});
  assert.equal(replay.value.id,survey.value.id);
  const conflict=await call('POST','surveys',{...surveyBody,name:'另一份'},a.cookie,{'Idempotency-Key':key});
  assert.equal(conflict.status,409);

  const listedB=await ok('GET','surveys?customerId='+customer.value.id,undefined,b.cookie);
  assert.equal(listedB.value.length,1);
  assert.equal(listedB.value[0].id,survey.value.id);
  assert.equal((await call('GET','surveys/'+survey.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','surveys?customerId='+customer.value.id,undefined,c.cookie)).value.length,0);

  const bumped=await ok('PUT','surveys/'+survey.value.id,{
    ...survey.value,meta:{...survey.value.meta,sqm:'8000'},areaSqm:'8000',version:survey.value.version,
  },a.cookie);
  assert.equal(bumped.value.version,2);
  assert.equal(bumped.value.areaSqm,'8000');
  const oldSurvey=await ok('GET','surveys/'+survey.value.id+'?version=1',undefined,b.cookie);
  assert.equal(oldSurvey.value.historical,true);
  assert.equal(String(oldSurvey.value.meta?.sqm||oldSurvey.value.areaSqm||''),'6000');
  const hist=await ok('GET','surveys/'+survey.value.id+'/history',undefined,a.cookie);
  assert.ok(hist.value[0].current);
  assert.ok(hist.value.some(row=>row.version===1&&!row.current));

  const fakeQuote=await call('POST','quotes',{customerId:customer.value.id,name:'假勘察报价',surveyId:randomUUID(),surveyVersion:1},a.cookie);
  assert.equal(fakeQuote.value.code,'INVALID_UPSTREAM_ID');
  const otherSurvey=await ok('POST','surveys',{customerId:other.value.id,name:'乙客勘察',status:'formal'},admin);
  const cross=await call('POST','quotes',{customerId:customer.value.id,name:'串客报价',surveyId:otherSurvey.value.id,surveyVersion:1},admin);
  assert.equal(cross.value.code,'UPSTREAM_CUSTOMER_MISMATCH');
  const crossStaff=await call('POST','quotes',{customerId:customer.value.id,name:'串客报价员工',surveyId:otherSurvey.value.id,surveyVersion:1},a.cookie);
  assert.ok(crossStaff.status>=400,JSON.stringify(crossStaff));

  const quote=await ok('POST','quotes',{
    customerId:customer.value.id,sourceId:randomUUID(),name:'链路报价',proj:'链路客户甲',area:6000,freq:12,finalP:18800,
    surveyId:survey.value.id,surveyVersion:1,data:{eqRows:[{type:'st',qty:12,freq:'12',area:'生产加工区'}]},status:'formal',
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(quote.value.surveyVersion,1);
  const quoteAgain=await ok('PUT','quotes/'+quote.value.id,{
    ...quote.value,finalP:19900,version:quote.value.version,
  },a.cookie);
  assert.equal(quoteAgain.value.surveyVersion,1);
  assert.equal(quoteAgain.value.finalP,19900);

  const staleVer=await call('POST','quotes',{
    customerId:customer.value.id,name:'过期版本',surveyId:survey.value.id,surveyVersion:99,
  },a.cookie);
  assert.equal(staleVer.value.code,'UPSTREAM_VERSION_MISMATCH');

  const proposal=await ok('POST','proposals',{
    customerId:customer.value.id,sourceId:randomUUID(),name:'链路方案',no:'FA-20260301-01',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,
    meta:{cust:'链路客户甲'},html:'<div class="doc">链路方案正文</div>',status:'formal',
  },b.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(proposal.value.surveyVersion,1);
  assert.equal(proposal.value.quoteVersion,1);

  const file=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},b.cookie);
  const draft=await ok('POST','contracts',{
    customerId:customer.value.id,name:'HT-2B-1',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,proposalId:proposal.value.id,proposalVersion:1,
    serviceUnitId:unit.value.id,serviceUnitVersion:unit.value.version,
    serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
    serviceUnitAddrSnapshot:unit.value.addr,serviceUnitContactSnapshot:unit.value.contact,serviceUnitPhoneSnapshot:unit.value.phone,
    partyB:{name:unit.value.name,license:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone},
  },b.cookie);
  const sealed=await ok('PUT','contracts/'+draft.value.id,{
    ...draft.value,signedFileId:file.value.id,signMode:'offline',version:draft.value.version,
  },b.cookie);
  assert.equal(sealed.value.status,'signed');
  assert.equal(sealed.value.surveyVersion,1);
  assert.equal(sealed.value.quoteVersion,1);
  assert.equal(sealed.value.proposalVersion,1);

  const surveyV3=await ok('PUT','surveys/'+survey.value.id,{
    ...bumped.value,areaSqm:'9000',meta:{...bumped.value.meta,sqm:'9000'},version:bumped.value.version,
  },a.cookie);
  assert.equal(surveyV3.value.version,3);
  const quoteFrozen=await ok('GET','quotes/'+quote.value.id,undefined,b.cookie);
  assert.equal(quoteFrozen.value.surveyVersion,1);
  assert.equal(quoteFrozen.value.finalP,19900);
  const proposalFrozen=await ok('GET','proposals/'+proposal.value.id,undefined,b.cookie);
  assert.equal(proposalFrozen.value.surveyVersion,1);
  const contractFrozen=await ok('GET','contracts/'+sealed.value.id,undefined,a.cookie);
  assert.equal(contractFrozen.value.surveyVersion,1);
  assert.equal(contractFrozen.value.signedFileDigest,sealed.value.signedFileDigest);
  const locked=await call('PUT','contracts/'+sealed.value.id,{...contractFrozen.value,surveyVersion:3,version:contractFrozen.value.version},a.cookie);
  assert.equal(locked.value.code,'CONTRACT_LOCKED');

  assert.equal((await call('GET','quotes/'+quote.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','proposals/'+proposal.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','contracts/'+sealed.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','files/'+file.value.id,undefined,c.cookie)).status,403);

  mkdirSync(outDir,{recursive:true});
  writeFileSync(join(outDir,'phase2b-api.json'),JSON.stringify({
    survey:{id:survey.value.id,v1:oldSurvey.value.meta?.sqm,v3:surveyV3.value.areaSqm},
    quote:{id:quote.value.id,surveyVersion:quoteFrozen.value.surveyVersion,finalP:quoteFrozen.value.finalP},
    proposal:{id:proposal.value.id,surveyVersion:proposalFrozen.value.surveyVersion,quoteVersion:proposalFrozen.value.quoteVersion},
    contract:{id:sealed.value.id,surveyVersion:contractFrozen.value.surveyVersion,digest:contractFrozen.value.signedFileDigest,locked:locked.value.code},
    acl:{surveyC:(await call('GET','surveys/'+survey.value.id,undefined,c.cookie)).status,fileC:403},
  },null,2));
});
