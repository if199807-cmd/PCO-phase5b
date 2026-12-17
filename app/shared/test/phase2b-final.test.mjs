import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdfB64=Buffer.from('%PDF-1.4\nphase2b-final\n%%EOF\n').toString('base64');
const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase2b-closeout/test-reports');

test('phase 2B closeout F01-F18: versions, drafts, quote rules, digest, conflict, chain, files',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-2bf-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_2bf';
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
    return {id:created.value.id,cookie:again.cookie};
  }

  const admin=(await ok('POST','login',{username:'admin_2bf',password:adminPassword})).cookie;
  const unit=await ok('POST','service-units',{name:'收尾乙方',qualificationNo:'LIC-2BF',addr:'收尾大道',contact:'乙联',phone:'13800008001',enabled:true},admin);
  const a=await staff('staff_2bf_a','13900008001');
  const b=await staff('staff_2bf_b','13900008002');
  const c=await staff('staff_2bf_c','13900008003');
  const customer=await ok('POST','customers',{name:'收尾客户甲',serviceUnitId:unit.value.id},a.cookie,{'Idempotency-Key':randomUUID()});
  const other=await ok('POST','customers',{name:'收尾客户乙'},admin,{'Idempotency-Key':randomUUID()});
  const meB=await ok('GET','me',undefined,b.cookie);
  await ok('PUT','users/'+b.id+'/permissions',{
    permissionVersion:meB.value.permissionVersion,customerIds:[customer.value.id],modulePermissions:mods,actionPermissions:acts,
  },admin);

  const survey=await ok('POST','surveys',{
    customerId:customer.value.id,sourceId:randomUUID(),name:'正式勘察',date:'2026-04-01',siteType:'食品加工厂',
    areas:['生产加工区'],devices:[{type:'诱饵站',qty:12,area:'生产加工区',freq:'12'}],
    meta:{cust:'收尾客户甲',sqm:'6000',site:'食品加工厂'},status:'formal',
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(survey.value.status,'formal');

  /* F01 提交来源 ID 但缺少版本 */
  const missingVer=await call('POST','quotes',{
    customerId:customer.value.id,name:'缺版本报价',surveyId:survey.value.id,freq:12,status:'formal',
    data:{eqRows:[{type:'st',qty:12,freq:'12'}]},
  },a.cookie);
  assert.equal(missingVer.status,400);
  assert.equal(missingVer.value.code,'UPSTREAM_VERSION_REQUIRED');

  /* F02 使用无效历史版本 */
  const badVer=await call('POST','quotes',{
    customerId:customer.value.id,name:'无效版本',surveyId:survey.value.id,surveyVersion:99,freq:12,status:'formal',
    data:{eqRows:[{type:'st',qty:12,freq:'12'}]},
  },a.cookie);
  assert.equal(badVer.value.code,'UPSTREAM_VERSION_MISMATCH');

  /* F03 正式报价引用草稿 */
  const draftSurvey=await ok('POST','surveys',{
    customerId:customer.value.id,sourceId:randomUUID(),name:'草稿勘察',status:'draft',meta:{cust:'收尾客户甲',sqm:'1000'},
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const quoteDraftSrc=await call('POST','quotes',{
    customerId:customer.value.id,name:'引用草稿',surveyId:draftSurvey.value.id,surveyVersion:1,freq:12,status:'formal',
    data:{eqRows:[{type:'st',qty:1,freq:'12'}]},
  },a.cookie);
  assert.equal(quoteDraftSrc.status,409);
  assert.equal(quoteDraftSrc.value.code,'UPSTREAM_NOT_FORMAL');

  const promoted=await ok('PUT','surveys/'+draftSurvey.value.id,{
    ...draftSurvey.value,status:'formal',name:'已转正勘察',version:draftSurvey.value.version,
  },a.cookie);
  assert.equal(promoted.value.version,2);
  const quoteOldDraft=await call('POST','quotes',{
    customerId:customer.value.id,name:'引用历史草稿版',surveyId:draftSurvey.value.id,surveyVersion:1,freq:12,status:'formal',
    data:{eqRows:[{type:'st',qty:1,freq:'12'}]},
  },a.cookie);
  assert.equal(quoteOldDraft.value.code,'UPSTREAM_NOT_FORMAL');

  /* F04 负数服务频次 */
  const neg=await call('POST','quotes',{
    customerId:customer.value.id,name:'负频次',surveyId:survey.value.id,surveyVersion:1,freq:-2,status:'formal',formalReady:false,
    freqBlockers:['invalid'],data:{eqRows:[{type:'st',qty:12,freq:'-2'}]},
  },a.cookie);
  assert.ok(neg.status>=400);
  assert.ok(['QUOTE_FREQ_INVALID','QUOTE_NOT_READY','QUOTE_FREQ_BLOCKED'].includes(neg.value.code),JSON.stringify(neg.value));

  /* F05 合法 0 次/年 */
  const zero=await ok('POST','quotes',{
    customerId:customer.value.id,sourceId:randomUUID(),name:'零次报价',proj:'收尾客户甲',area:100,freq:0,finalP:0,cost:0,
    surveyId:survey.value.id,surveyVersion:1,status:'formal',
    data:{eqRows:[{type:'st',qty:0,freq:'0'}]},
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(zero.value.freq,0);
  assert.equal(zero.value.status,'formal');

  /* F06 formalReady=false */
  const notReady=await call('POST','quotes',{
    customerId:customer.value.id,name:'未就绪',surveyId:survey.value.id,surveyVersion:1,freq:12,status:'formal',formalReady:false,
    data:{eqRows:[{type:'st',qty:12,freq:'12'}]},
  },a.cookie);
  assert.equal(notReady.status,409);
  assert.equal(notReady.value.code,'QUOTE_NOT_READY');

  const quote=await ok('POST','quotes',{
    customerId:customer.value.id,sourceId:randomUUID(),name:'收尾报价',proj:'收尾客户甲',area:6000,freq:12,finalP:18800,cost:9000,
    surveyId:survey.value.id,surveyVersion:1,status:'formal',
    data:{eqRows:[{type:'st',qty:12,freq:'12',area:'生产加工区'}]},
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(quote.value.surveyVersion,1);
  assert.equal(quote.value.formalReady,true);

  /* F07 相同幂等键及不同面积 */
  const areaKey=randomUUID();
  const surveyA={customerId:customer.value.id,sourceId:randomUUID(),name:'面积勘察',status:'formal',meta:{cust:'收尾客户甲',sqm:'6000'},areaSqm:'6000'};
  const firstArea=await ok('POST','surveys',surveyA,a.cookie,{'Idempotency-Key':areaKey});
  const areaConflict=await call('POST','surveys',{...surveyA,meta:{cust:'收尾客户甲',sqm:'12345'},areaSqm:'12345'},a.cookie,{'Idempotency-Key':areaKey});
  assert.equal(areaConflict.status,409);
  const areaReplay=await ok('POST','surveys',surveyA,a.cookie,{'Idempotency-Key':areaKey});
  assert.equal(areaReplay.value.id,firstArea.value.id);
  assert.equal(String(areaReplay.value.areaSqm||areaReplay.value.meta?.sqm),'6000');

  /* F08 相同幂等键及不同报价 */
  const quoteKey=randomUUID();
  const quoteBody={customerId:customer.value.id,sourceId:randomUUID(),name:'幂等报价',proj:'收尾客户甲',area:6000,freq:12,finalP:18800,
    surveyId:survey.value.id,surveyVersion:1,status:'formal',data:{eqRows:[{type:'st',qty:12,freq:'12'}]}};
  const firstQuote=await ok('POST','quotes',quoteBody,a.cookie,{'Idempotency-Key':quoteKey});
  const quoteConflict=await call('POST','quotes',{...quoteBody,finalP:99999},a.cookie,{'Idempotency-Key':quoteKey});
  assert.equal(quoteConflict.status,409);
  const quoteReplay=await ok('POST','quotes',quoteBody,a.cookie,{'Idempotency-Key':quoteKey});
  assert.equal(quoteReplay.value.id,firstQuote.value.id);
  assert.equal(quoteReplay.value.finalP,18800);

  /* F09 相同名称的独立草稿 */
  const d1=await ok('POST','surveys',{customerId:customer.value.id,sourceId:randomUUID(),name:'同名草稿',status:'draft'},a.cookie,{'Idempotency-Key':randomUUID()});
  const d2=await ok('POST','surveys',{customerId:customer.value.id,sourceId:randomUUID(),name:'同名草稿',status:'draft'},a.cookie,{'Idempotency-Key':randomUUID()});
  assert.notEqual(d1.value.id,d2.value.id);
  assert.equal(d1.value.name,'同名草稿');
  assert.equal(d2.value.name,'同名草稿');

  /* F10 两名员工编辑同一版本 */
  const stale=await call('PUT','surveys/'+survey.value.id,{
    ...survey.value,areaSqm:'7000',meta:{...survey.value.meta,sqm:'7000'},version:survey.value.version,
  },b.cookie);
  assert.ok(stale.status<300);
  const lost=await call('PUT','surveys/'+survey.value.id,{
    ...survey.value,areaSqm:'8000',meta:{...survey.value.meta,sqm:'8000'},version:survey.value.version,
  },a.cookie);
  assert.equal(lost.status,409);
  assert.equal(lost.value.code,'VERSION_CONFLICT');
  const current=await ok('GET','surveys/'+survey.value.id,undefined,a.cookie);
  assert.equal(String(current.value.areaSqm||current.value.meta?.sqm),'7000');

  /* F11 引用不一致的勘察及报价版本 */
  const surveyV2=await ok('PUT','surveys/'+survey.value.id,{
    ...current.value,areaSqm:'9000',meta:{...current.value.meta,sqm:'9000'},version:current.value.version,
  },a.cookie);
  const mismatch=await call('POST','proposals',{
    customerId:customer.value.id,name:'链不一致',html:'<div>x</div>',status:'formal',
    surveyId:survey.value.id,surveyVersion:surveyV2.value.version,
    quoteId:quote.value.id,quoteVersion:quote.value.version,
  },a.cookie);
  assert.equal(mismatch.status,409);
  assert.equal(mismatch.value.code,'UPSTREAM_CHAIN_MISMATCH');
  assert.equal(mismatch.value.details.quoteSurveyVersion,1);

  const aligned=await ok('POST','proposals',{
    customerId:customer.value.id,sourceId:randomUUID(),name:'链一致方案',html:'<div class="doc">一致</div>',status:'formal',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:quote.value.version,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(aligned.value.surveyVersion,1);

  /* F12 绑定不存在的 PDF */
  const fakePdf=await call('POST','surveys',{
    customerId:customer.value.id,name:'假文件',status:'formal',reportFileId:'not-a-file',
  },a.cookie);
  assert.ok(fakePdf.status>=400);
  assert.equal(fakePdf.value.code,'INVALID_FILE');

  /* F13 绑定其他客户 PDF */
  const otherFile=await ok('POST','files',{customerId:other.value.id,type:'application/pdf',base64:pdfB64},admin);
  const crossFile=await call('POST','surveys',{
    customerId:customer.value.id,name:'串客文件',status:'formal',reportFileId:otherFile.value.id,
  },admin);
  assert.ok(crossFile.status>=400);
  assert.equal(crossFile.value.code,'FILE_CUSTOMER_MISMATCH');

  /* F14 电脑 A 保存勘察照片，电脑 B 可查看 */
  const photo=await ok('POST','files',{customerId:customer.value.id,type:'image/png',base64:pngB64},a.cookie);
  const photoSurvey=await ok('POST','surveys',{
    customerId:customer.value.id,sourceId:randomUUID(),name:'带照片勘察',status:'formal',
    photoFiles:[{fileId:photo.value.id,itemId:'外围-门岗',area:'外围',index:0,note:'门岗照片'}],
  },a.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(photoSurvey.value.photoFiles[0].fileId,photo.value.id);
  assert.equal(photoSurvey.value.photoCount,1);
  const seenB=await ok('GET','surveys/'+photoSurvey.value.id,undefined,b.cookie);
  assert.equal(seenB.value.photoFiles[0].fileId,photo.value.id);
  const photoGet=await fetch(base+'files/'+photo.value.id+'?inline=1',{headers:{Cookie:b.cookie}});
  assert.equal(photoGet.status,200);
  const photoBytes=Buffer.from(await photoGet.arrayBuffer());
  assert.equal(photoBytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');

  /* F15 电脑 A 正式归档报价 PDF */
  const quotePdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},a.cookie);
  const boundQuote=await ok('POST','quotes/'+quote.value.id+'/files',{fileId:quotePdf.value.id,field:'pdfFileId'},a.cookie);
  assert.equal(boundQuote.value.version,quote.value.version);
  assert.equal(boundQuote.value.pdfFileId,quotePdf.value.id);
  const quoteB=await ok('GET','quotes/'+quote.value.id,undefined,b.cookie);
  assert.equal(quoteB.value.pdfFileId,quotePdf.value.id);
  assert.equal((await fetch(base+'files/'+quotePdf.value.id,{headers:{Cookie:b.cookie}})).status,200);

  /* F16 电脑 A 正式归档方案 PDF */
  const planPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},a.cookie);
  const boundPlan=await ok('POST','proposals/'+aligned.value.id+'/files',{fileId:planPdf.value.id,field:'pdfFileId'},a.cookie);
  assert.equal(boundPlan.value.version,aligned.value.version);
  assert.equal(boundPlan.value.pdfFileId,planPdf.value.id);
  const planB=await ok('GET','proposals/'+aligned.value.id,undefined,b.cookie);
  assert.equal(planB.value.pdfFileId,planPdf.value.id);

  /* 勘察报告 PDF 绑定不升版本 */
  const surveyPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdfB64},a.cookie);
  const boundSurvey=await ok('POST','surveys/'+photoSurvey.value.id+'/files',{fileId:surveyPdf.value.id,field:'reportFileId'},a.cookie);
  assert.equal(boundSurvey.value.version,photoSurvey.value.version);
  assert.equal(boundSurvey.value.reportFileId,surveyPdf.value.id);

  /* F17 修改正式业务记录，原历史 PDF 仍然存在 */
  const edited=await ok('PUT','surveys/'+photoSurvey.value.id,{
    ...boundSurvey.value,areaSqm:'6100',meta:{...(boundSurvey.value.meta||{}),sqm:'6100'},version:boundSurvey.value.version,
  },a.cookie);
  assert.equal(edited.value.version,photoSurvey.value.version+1);
  const hist=await ok('GET','surveys/'+photoSurvey.value.id+'?version='+photoSurvey.value.version,undefined,b.cookie);
  assert.equal(hist.value.reportFileId,surveyPdf.value.id);
  assert.equal((await fetch(base+'files/'+surveyPdf.value.id,{headers:{Cookie:b.cookie}})).status,200);
  const dbFile=backend.db.prepare("SELECT id,customer,digest FROM files WHERE id=?").get(surveyPdf.value.id);
  assert.ok(dbFile);
  const dbSurvey=backend.db.prepare("SELECT version,json_extract(data,'$.reportFileId') AS file FROM entities WHERE id=?").get(photoSurvey.value.id);
  const dbRev=backend.db.prepare("SELECT json_extract(data,'$.reportFileId') AS file FROM revisions WHERE object=? AND version=?").get(photoSurvey.value.id,photoSurvey.value.version);
  assert.equal(dbRev.file,surveyPdf.value.id);

  /* F18 未授权员工查询历史附件 */
  assert.equal((await call('GET','files/'+surveyPdf.value.id,undefined,c.cookie)).status,403);
  assert.equal((await call('GET','surveys/'+photoSurvey.value.id,undefined,c.cookie)).status,403);
  assert.equal((await fetch(base+'files/'+photo.value.id,{headers:{Cookie:c.cookie}})).status,403);

  const unitKey=randomUUID();
  const unitBody={name:'幂等联系人乙方',qualificationNo:'LIC-IDEM',addr:'幂等路',contact:'张三',phone:'13800008888',enabled:true};
  const unitOnce=await ok('POST','service-units',unitBody,admin,{'Idempotency-Key':unitKey});
  const unitTwice=await ok('POST','service-units',unitBody,admin,{'Idempotency-Key':unitKey});
  assert.equal(unitOnce.value.id,unitTwice.value.id);
  const unitDiff=await call('POST','service-units',{...unitBody,phone:'13800008889'},admin,{'Idempotency-Key':unitKey});
  assert.equal(unitDiff.status,409);

  mkdirSync(outDir,{recursive:true});
  writeFileSync(join(outDir,'phase2b-closeout-api.json'),JSON.stringify({
    F01:missingVer.value.code,F02:badVer.value.code,F03:quoteDraftSrc.value.code,F03hist:quoteOldDraft.value.code,
    F04:neg.value.code,F05:zero.value.freq,F06:notReady.value.code,
    F07:areaConflict.status,F08:quoteConflict.status,F09:[d1.value.id,d2.value.id],
    F10:lost.value.code,F11:mismatch.value.code,
    F12:fakePdf.value.code,F13:crossFile.value.code,
    F14:{survey:photoSurvey.value.id,file:photo.value.id,bytes:photoBytes.length},
    F15:{quote:quote.value.id,file:quotePdf.value.id,versionUnchanged:boundQuote.value.version===quote.value.version},
    F16:{proposal:aligned.value.id,file:planPdf.value.id,versionUnchanged:boundPlan.value.version===aligned.value.version},
    F17:{currentVersion:edited.value.version,histFile:hist.value.reportFileId,dbFile:dbFile.id,dbRev:dbRev.file,currentFile:dbSurvey.file},
    F18:{fileC:(await call('GET','files/'+surveyPdf.value.id,undefined,c.cookie)).status},
  },null,2));
});
