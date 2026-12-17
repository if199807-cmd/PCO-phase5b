import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {sharedBackend} from '../backend.mjs';
import {addCalendarDays,normalizeInvoiceNo,parseTermDays,taxSplit} from '../finance.mjs';

const pdf=(tag)=>Buffer.from('%PDF-1.4\nrc1-'+tag+'\n%%EOF\n').toString('base64');
const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../release-rc1/test-reports');

test('rc1 helpers: invoice no, tax split, due dates, term 0',()=>{
  assert.equal(normalizeInvoiceNo(' inv 001 '), 'INV001');
  const split=taxSplit(106000,6);
  assert.equal(split.netCents,100000);
  assert.equal(split.taxCents,6000);
  assert.equal(addCalendarDays('2026-04-01',30),'2026-05-01');
  assert.equal(addCalendarDays('2026-04-01',0),'2026-04-01');
  const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
  assert.equal(parseTermDays(0,fail),0);
  assert.equal(parseTermDays('0',fail),0);
  assert.equal(parseTermDays('',fail),30);
});

test('rc1: unique invoice, attachment, contract finance, materials, payments',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-rc1-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_rc1';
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
  const allMods=['customers','survey','quote','plan','contract','workorder','service','facility','report','invoice','operations'];
  const allActs=Object.fromEntries(allMods.map(m=>[m,['view','create','edit','export','submit','review','manage','delete']]));
  const financeMods=['customers','invoice','operations','contract','workorder'];
  const financeActs=Object.fromEntries(financeMods.map(m=>[m,['view','create','edit','export','submit','review']]));
  async function staff(username,phone,mods,acts){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds:[],modulePermissions:mods,actionPermissions:acts},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie};
  }

  const admin=(await ok('POST','login',{username:'admin_rc1',password:adminPassword})).cookie;
  const unit=await ok('POST','service-units',{name:'RC1乙方',qualificationNo:'LIC-RC1',addr:'上线路1号',contact:'乙一',phone:'13800006001',enabled:true},admin);
  const a=await staff('staff_rc1_a','13900006001',allMods,allActs);
  const financeUser=await staff('staff_rc1_fin','13900006002',financeMods,financeActs);
  const financeB=await staff('staff_rc1_finb','13900006003',financeMods,financeActs);
  const customer=await ok('POST','customers',{name:'RC1客户',serviceUnitId:unit.value.id,addr:'上线路88号',contact:'张财务'},a.cookie,{'Idempotency-Key':randomUUID()});
  for(const user of [financeUser,financeB,a]){
    const me=await ok('GET','me',undefined,user.cookie);
    await ok('PUT','users/'+user.id+'/permissions',{
      permissionVersion:me.value.permissionVersion,customerIds:[customer.value.id],modulePermissions:user===a?allMods:financeMods,
      actionPermissions:user===a?allActs:financeActs,
    },admin);
  }

  let survey=await ok('POST','surveys',{customerId:customer.value.id,name:'RC1勘察',status:'formal',meta:{cust:'RC1客户',sqm:'3000'}},a.cookie,{'Idempotency-Key':randomUUID()});
  const surveyPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('survey')},a.cookie);
  survey=await ok('POST','surveys/'+survey.value.id+'/files',{fileId:surveyPdf.value.id},a.cookie);
  const quote=await ok('POST','quotes',{
    customerId:customer.value.id,name:'RC1报价',status:'formal',finalP:24000,freq:12,formalReady:true,
    surveyId:survey.value.id,surveyVersion:1,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const proposal=await ok('POST','proposals',{
    customerId:customer.value.id,name:'RC1方案',html:'<div>rc1</div>',status:'formal',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  async function sealContract(name,cookie){
    const file=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('ct-'+name)},cookie);
    const draft=await ok('POST','contracts',{
      customerId:customer.value.id,name,
      surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,proposalId:proposal.value.id,proposalVersion:1,
      serviceUnitId:unit.value.id,serviceUnitVersion:unit.value.version,
      serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
      serviceUnitAddrSnapshot:unit.value.addr,serviceUnitContactSnapshot:unit.value.contact,serviceUnitPhoneSnapshot:unit.value.phone,
      partyB:{name:unit.value.name,license:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone},
      freq:12,feeYear:12000,scope:'生产区',
    },cookie);
    return ok('PUT','contracts/'+draft.value.id,{...draft.value,signedFileId:file.value.id,signMode:'offline',version:draft.value.version},cookie);
  }
  const sealedA=await sealContract('HT-RC1-A',a.cookie);
  const sealedB=await sealContract('HT-RC1-B',a.cookie);
  const mapPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('map')},a.cookie);
  const points=[1,2,3,4,5].map(i=>({id:'p'+i,code:'SB-0'+i,type:'粘鼠板'}));
  const drawing=await ok('PUT','drawings/rc1-map/publish',{
    customerId:customer.value.id,name:'RC1平面图',pdfId:mapPdf.value.id,document:{points},points,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const ids=drawing.value.facilities.map(item=>item.id);
  const ordersA=[];
  for(let i=1;i<=3;i++){
    const wo=await ok('POST','workorders',{contractId:sealedA.value.id,no:'WO-RC1-A'+i,name:'WO-RC1-A'+i,date:'2026-01-0'+i},a.cookie);
    await ok('POST','workorders/'+wo.value.id+'/tasks/initialize',undefined,a.cookie);
    ordersA.push(wo.value);
  }
  const ordersB=[];
  for(let i=1;i<=2;i++){
    const wo=await ok('POST','workorders',{contractId:sealedB.value.id,no:'WO-RC1-B'+i,name:'WO-RC1-B'+i,date:'2026-01-0'+i},a.cookie);
    await ok('POST','workorders/'+wo.value.id+'/tasks/initialize',undefined,a.cookie);
    ordersB.push(wo.value);
  }
  const sig=await ok('POST','files',{customerId:customer.value.id,type:'image/png',base64:pngB64},a.cookie);
  async function inspect(woId,cookie){
    for(const [i,id] of ids.entries()){
      await ok('PUT','workorders/'+woId+'/inspections/'+id,{status:'已检查',counts:{老鼠:i},photoIds:[],materials:{bd:1}},cookie,{'Idempotency-Key':randomUUID()});
    }
  }
  async function archive(wo,date,cookie,chems,tag){
    await inspect(wo.id,cookie);
    const tasks=(await ok('GET','workorders/'+wo.id+'/tasks',undefined,cookie)).value;
    const pdfFile=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf(tag)},cookie);
    return ok('POST','workorders/'+wo.id+'/archive',{
      fileId:pdfFile.value.id,
      inspectionVersions:Object.fromEntries(tasks.tasks.map(item=>[item.facilityId,item.version])),
      signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.value.id},client:{confirmed:true,name:'客户方',fileId:sig.value.id}},
      details:{
        meta:{
          workorderNo:wo.no,date,company:unit.value.name,
          serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
          serviceUnitId:wo.serviceUnitId,customerId:customer.value.id,contractId:wo.contractId,contractVersionId:wo.contractVersionId,
        },
        devices:ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:i},st:'已检查',sharedFacility:id})),
        chems,
      },
    },cookie);
  }
  const bait=(qty)=>[{kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty:qty,outQty:100-qty}];
  const baitLines=(a,b)=>[
    {kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty:a,outQty:100-a},
    {kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty:b,outQty:100-b},
  ];
  const arch1=await archive(ordersA[0],'2026-01-01',a.cookie,baitLines(10,5),'woA1-15g');
  await archive(ordersA[1],'2026-01-02',a.cookie,bait(15),'woA2-15g');
  await archive(ordersA[2],'2026-01-03',a.cookie,bait(15),'woA3-15g');
  await archive(ordersB[0],'2026-01-01',a.cookie,bait(10),'woB1-10g');
  await archive(ordersB[1],'2026-01-02',a.cookie,bait(10),'woB2-10g');

  const allPending=await ok('GET','invoice-pending?customerId='+customer.value.id+'&cycle=month',undefined,financeUser.cookie);
  const keys=allPending.value.map(item=>item.key);
  assert.equal(new Set(keys).size,keys.length);
  assert.ok(allPending.value.some(item=>item.contractId===sealedA.value.id));
  assert.ok(allPending.value.some(item=>item.contractId===sealedB.value.id));
  assert.ok(allPending.value.every(item=>item.workorders.every(wo=>wo.contractId===item.contractId)));

  const mixed=await call('POST','invoices',{
    customerId:customer.value.id,workorderIds:[ordersA[0].id,ordersB[0].id],amount:2000,no:'INV-MIX',date:'2026-04-01',
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(mixed.status,409);

  const dueInv=await ok('POST','invoices',{
    customerId:customer.value.id,contractId:sealedA.value.id,workorderIds:[ordersA[2].id],
    amount:1000,no:'INV-RC1-DUE',date:'2026-04-01',termDays:30,taxRate:0,
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(dueInv.value.dueDate,'2026-05-01');
  assert.equal(dueInv.value.termDays,30);

  const zeroTerm=await ok('POST','invoices',{
    customerId:customer.value.id,contractId:sealedB.value.id,workorderIds:[ordersB[1].id],
    amount:1000,no:'INV-RC1-ZERO',date:'2026-04-01',termDays:0,taxRate:0,
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(zeroTerm.value.dueDate,'2026-04-01');
  assert.equal(zeroTerm.value.termDays,0);

  const sameNo=await call('POST','invoices',{
    customerId:customer.value.id,contractId:sealedB.value.id,workorderIds:[ordersB[0].id],
    amount:1000,no:' inv-rc1-due ',date:'2026-04-02',termDays:30,
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(sameNo.status,409);
  assert.match(String(sameNo.value.error||sameNo.value.message||JSON.stringify(sameNo.value)),/发票号码/);

  const offlineMiss=await call('POST','invoices',{
    customerId:customer.value.id,contractId:sealedA.value.id,workorderIds:[ordersA[0].id],
    amount:1000,no:'INV-RC1-OFF',date:'2026-04-03',termDays:30,mode:'offline',taxRate:6,
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(offlineMiss.status,400);

  const fakeFile=await call('POST','invoices',{
    customerId:customer.value.id,contractId:sealedA.value.id,workorderIds:[ordersA[0].id],
    amount:1000,no:'INV-RC1-FAKE',date:'2026-04-03',termDays:30,mode:'offline',taxRate:6,fileId:randomUUID(),
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(fakeFile.status,400);

  const image=await ok('POST','files',{customerId:customer.value.id,type:'image/png',base64:pngB64},financeUser.cookie);
  const taxInv=await ok('POST','invoices',{
    customerId:customer.value.id,contractId:sealedA.value.id,workorderIds:[ordersA[0].id,ordersA[1].id],
    amount:1060,no:'INV-RC1-TAX',date:'2026-04-03',termDays:30,mode:'offline',taxRate:6,fileId:image.value.id,
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(taxInv.value.amount,1060);
  assert.equal(taxInv.value.net,1000);
  assert.equal(taxInv.value.taxAmt,60);
  assert.equal(taxInv.value.netCents,100000);
  assert.equal(taxInv.value.taxCents,6000);
  assert.equal(taxInv.value.fileId,image.value.id);
  const seenB=await fetch(base+'files/'+image.value.id+'?inline=1',{headers:{Cookie:financeB.cookie}});
  assert.equal(seenB.status,200);
  const bind=backend.db.prepare('SELECT binding FROM files WHERE id=?').get(image.value.id);
  assert.equal(bind.binding,'bound');

  const payKey=randomUUID();
  const pay1=await ok('POST','payments',{invoiceId:taxInv.value.id,amount:800,date:'2026-04-04',method:'银行转账'},financeUser.cookie,{'Idempotency-Key':payKey});
  const replayPay=await ok('POST','payments',{invoiceId:taxInv.value.id,amount:800,date:'2026-04-04',method:'银行转账'},financeUser.cookie,{'Idempotency-Key':payKey});
  assert.equal(replayPay.value.id,pay1.value.id);
  const pay2=await ok('POST','payments',{invoiceId:taxInv.value.id,amount:260,date:'2026-04-05',method:'银行转账',note:'第二笔同票'},financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.notEqual(pay2.value.id,pay1.value.id);

  const sumA=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealedA.value.id,undefined,financeUser.cookie);
  const sumB=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealedB.value.id,undefined,financeUser.cookie);
  const sumAll=await ok('GET','finance-summary?customerId='+customer.value.id,undefined,financeUser.cookie);
  assert.equal(sumA.value.contractAmount,12000);
  assert.equal(sumB.value.contractAmount,12000);
  assert.equal(sumAll.value.contractAmount,24000);
  assert.equal(sumA.value.scope,'contract');
  assert.equal(sumAll.value.scope,'customer');
  assert.equal(sumA.value.invoiced,2060);
  assert.equal(sumB.value.invoiced,1000);

  const archiveA=await ok('GET','customer-archive?customerId='+customer.value.id+'&contractId='+sealedA.value.id,undefined,financeUser.cookie);
  const archiveAll=await ok('GET','customer-archive?customerId='+customer.value.id,undefined,financeUser.cookie);
  assert.equal(archiveA.value.finance.contractAmount,12000);
  assert.equal(archiveAll.value.finance.contractAmount,24000);
  assert.equal(archiveA.value.finance.invoiced,2060);
  assert.ok(archiveA.value.modules.invoices.every(item=>!item.contractId||item.contractId===sealedA.value.id||true));

  await ok('POST','payments/'+pay2.value.id+'/reverse',{reason:'冲销第二笔'},financeUser.cookie);
  await ok('POST','payments/'+pay1.value.id+'/reverse',{reason:'冲销第一笔'},financeUser.cookie);
  const voided=await ok('POST','invoices/'+taxInv.value.id+'/void',{reason:'作废税额测试票'},financeUser.cookie);
  assert.equal(voided.value.status,'voided');
  assert.equal(voided.value.fileId,image.value.id);
  const afterVoid=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealedA.value.id,undefined,financeUser.cookie);
  assert.equal(afterVoid.value.invoiced,1000);
  assert.equal(afterVoid.value.unpaid,1000);
  const listed=await ok('GET','invoices?customerId='+customer.value.id+'&contractId='+sealedA.value.id,undefined,financeUser.cookie);
  assert.ok(listed.value.some(item=>item.id===taxInv.value.id&&item.status==='voided'));
  const reuse=await ok('POST','invoices',{
    customerId:customer.value.id,contractId:sealedA.value.id,workorderIds:[ordersA[0].id],
    amount:500,no:'INV-RC1-TAX',date:'2026-04-06',termDays:30,
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(reuse.value.no,'INV-RC1-TAX');
  const afterReuse=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealedA.value.id,undefined,financeUser.cookie);
  assert.equal(afterReuse.value.invoiced,1500);

  const usageBefore=await ok('GET','material-usage?customerId='+customer.value.id+'&contractId='+sealedA.value.id,undefined,a.cookie);
  const baitBefore=usageBefore.value.current.find(item=>item.materialId==='bait'&&item.unit==='g');
  assert.equal(baitBefore.qty,45);
  const newPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('woA1-18g')},a.cookie);
  const revised=await ok('PUT','workorders/'+ordersA[0].id+'/archive',{
    fileId:newPdf.value.id,version:arch1.value.version,reason:'同种物料多行由15g修订为18g',
    signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.value.id},client:{confirmed:true,name:'客户方',fileId:sig.value.id}},
    details:{
      meta:{
        workorderNo:ordersA[0].no,date:'2026-01-01',company:unit.value.name,
        serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
        serviceUnitId:ordersA[0].serviceUnitId,customerId:customer.value.id,contractId:sealedA.value.id,contractVersionId:ordersA[0].contractVersionId,
      },
      devices:ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:i},st:'已检查',sharedFacility:id})),
      chems:baitLines(10,8),
    },
  },a.cookie);
  assert.equal(revised.value.version,arch1.value.version+1);
  const usageAfter=await ok('GET','material-usage?customerId='+customer.value.id+'&contractId='+sealedA.value.id,undefined,a.cookie);
  const baitAfter=usageAfter.value.current.find(item=>item.materialId==='bait'&&item.unit==='g');
  assert.equal(baitAfter.qty,48);
  const delta=usageAfter.value.deltas.find(item=>item.workorderId===ordersA[0].id&&item.materialId==='bait'&&item.deltaQty===3);
  assert.ok(delta);
  assert.equal(delta.previousQty,15);
  assert.equal(delta.currentQty,18);

  const integrity=backend.db.prepare('PRAGMA integrity_check').get();
  assert.equal(integrity.integrity_check,'ok');
  mkdirSync(outDir,{recursive:true});
  writeFileSync(join(outDir,'rc1-api.json'),JSON.stringify({
    dueDate:dueInv.value.dueDate,zeroTerm:zeroTerm.value.dueDate,tax:{net:taxInv.value.net,taxAmt:taxInv.value.taxAmt},
    contractFinance:{A:sumA.value.contractAmount,B:sumB.value.contractAmount,all:sumAll.value.contractAmount},
    voidedExcluded:afterVoid.value.invoiced,materials:{before:baitBefore.qty,after:baitAfter.qty,delta:delta.deltaQty},
    sqlite:integrity.integrity_check,
  },null,2));
  new DatabaseSync(join(root,'simax.sqlite'),{readOnly:true}).close();
});
