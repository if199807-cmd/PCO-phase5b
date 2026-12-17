import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtempSync} from 'node:fs';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {sharedBackend} from '../backend.mjs';

const pdf=(tag)=>Buffer.from('%PDF-1.4\nphase5-'+tag+'\n%%EOF\n').toString('base64');
const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const outDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase5/test-reports');

test('phase 5: finance materials archive acl migration',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-p5-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_p5';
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
  const constructionMods=['customers','workorder','service','facility'];
  const constructionActs=Object.fromEntries(constructionMods.map(m=>[m,['view','create','edit','export','submit']]));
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

  const admin=(await ok('POST','login',{username:'admin_p5',password:adminPassword})).cookie;
  const unit=await ok('POST','service-units',{name:'第5批乙方',qualificationNo:'LIC-P5',addr:'财务路1号',contact:'乙五',phone:'13800005001',enabled:true},admin);
  const a=await staff('staff_p5_a','13900005001',allMods,allActs);
  const financeUser=await staff('staff_p5_fin','13900005002',financeMods,financeActs);
  const worker=await staff('staff_p5_wo','13900005003',constructionMods,constructionActs);
  const customer=await ok('POST','customers',{name:'第5批客户',serviceUnitId:unit.value.id,addr:'财务路88号',contact:'张财务'},a.cookie,{'Idempotency-Key':randomUUID()});
  for(const user of [financeUser,worker,a]){
    const me=await ok('GET','me',undefined,user.cookie);
    const mods=user===worker?constructionMods:user===financeUser?financeMods:allMods;
    const acts=user===worker?constructionActs:user===financeUser?financeActs:allActs;
    await ok('PUT','users/'+user.id+'/permissions',{
      permissionVersion:me.value.permissionVersion,customerIds:[customer.value.id],modulePermissions:mods,actionPermissions:acts,
    },admin);
  }

  let survey=await ok('POST','surveys',{customerId:customer.value.id,name:'P5勘察',status:'formal',meta:{cust:'第5批客户',sqm:'3000'}},a.cookie,{'Idempotency-Key':randomUUID()});
  const surveyPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('survey')},a.cookie);
  survey=await ok('POST','surveys/'+survey.value.id+'/files',{fileId:surveyPdf.value.id},a.cookie);
  const quote=await ok('POST','quotes',{
    customerId:customer.value.id,name:'P5报价',freq:12,finalP:12000,status:'formal',
    surveyId:survey.value.id,surveyVersion:1,data:{eqRows:[{type:'st',qty:5,freq:'12'}]},
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const proposal=await ok('POST','proposals',{
    customerId:customer.value.id,name:'P5方案',html:'<div>p5</div>',status:'formal',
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
  const sealed=await sealContract('HT-P5-1',a.cookie);
  const sealedB=await sealContract('HT-P5-2',a.cookie);
  const mapPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('map')},a.cookie);
  const points=[1,2,3,4,5].map(i=>({id:'p'+i,code:'SB-0'+i,type:'粘鼠板'}));
  const drawing=await ok('PUT','drawings/p5-map/publish',{
    customerId:customer.value.id,name:'P5平面图',pdfId:mapPdf.value.id,document:{points},points,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const facilities=drawing.value.facilities;
  const ids=facilities.map(item=>item.id);
  const orders=[];
  for(let i=1;i<=12;i++){
    const wo=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-P5-'+i,name:'WO-P5-'+i,date:'2026-0'+(i<=9?1:2)+'-'+String((i%28)+1).padStart(2,'0')},a.cookie);
    await ok('POST','workorders/'+wo.value.id+'/tasks/initialize',undefined,a.cookie);
    orders.push(wo.value);
  }
  const otherOrders=[];
  for(let i=1;i<=2;i++){
    const wo=await ok('POST','workorders',{contractId:sealedB.value.id,no:'WO-P5B-'+i,name:'WO-P5B-'+i,date:'2026-03-0'+i},a.cookie);
    await ok('POST','workorders/'+wo.value.id+'/tasks/initialize',undefined,a.cookie);
    otherOrders.push(wo.value);
  }
  async function inspect(woId,cookie){
    for(const [i,id] of ids.entries()){
      await ok('PUT','workorders/'+woId+'/inspections/'+id,{status:'已检查',counts:{老鼠:i},photoIds:[],materials:{bd:1}},cookie,{'Idempotency-Key':randomUUID()});
    }
  }
  const sig=await ok('POST','files',{customerId:customer.value.id,type:'image/png',base64:pngB64},a.cookie);
  async function archive(wo,date,cookie,useQty,tag){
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
        chems:[{kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty,outQty:100-useQty}],
      },
    },cookie);
  }
  const arch1=await archive(orders[0],'2026-01-02',a.cookie,15,'wo1-15g');
  const arch2=await archive(orders[1],'2026-01-03',a.cookie,15,'wo2-15g');
  const archB1=await archive(otherOrders[0],'2026-03-01',a.cookie,10,'woB-10g');

  const traceOk=await ok('GET','contracts/'+sealed.value.id+'/trace',undefined,a.cookie);
  assert.equal(traceOk.status,200);

  const pending=await ok('GET','invoice-pending?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,financeUser.cookie);
  const billable=pending.value.flatMap(item=>item.workorders);
  assert.equal(billable.length,2);
  assert.equal(billable.reduce((sum,item)=>sum+item.remainingCents,0),200000);
  const invoiceKey=randomUUID();
  const invoice=await ok('POST','invoices',{
    customerId:customer.value.id,contractId:sealed.value.id,
    workorderIds:[orders[0].id,orders[1].id],amount:2000,no:'INV-P5-1',date:'2026-04-01',termDays:30,
  },financeUser.cookie,{'Idempotency-Key':invoiceKey});
  assert.equal(invoice.value.amountCents,200000);
  assert.equal(invoice.value.unpaid,2000);
  const replay=await ok('POST','invoices',{
    customerId:customer.value.id,contractId:sealed.value.id,
    workorderIds:[orders[0].id,orders[1].id],amount:2000,no:'INV-P5-1',date:'2026-04-01',termDays:30,
  },financeUser.cookie,{'Idempotency-Key':invoiceKey});
  assert.equal(replay.value.id,invoice.value.id);
  const dup=await call('POST','invoices',{
    customerId:customer.value.id,contractId:sealed.value.id,
    workorderIds:[orders[0].id,orders[1].id],amount:2000,no:'INV-P5-1',date:'2026-04-01',termDays:30,
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(dup.status,409);
  const cross=await call('POST','invoices',{
    customerId:customer.value.id,contractId:sealed.value.id,
    workorderIds:[orders[0].id,otherOrders[0].id],amount:2000,no:'INV-MIX',date:'2026-04-01',
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  assert.equal(cross.status,409);

  const pay1=await ok('POST','payments',{invoiceId:invoice.value.id,amount:800,date:'2026-04-02',method:'银行转账'},financeUser.cookie,{'Idempotency-Key':randomUUID()});
  const afterPay1=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,financeUser.cookie);
  assert.equal(afterPay1.value.paid,800);
  assert.equal(afterPay1.value.unpaid,1200);
  const pay2=await ok('POST','payments',{invoiceId:invoice.value.id,amount:1200,date:'2026-04-03',method:'银行转账'},financeUser.cookie,{'Idempotency-Key':randomUUID()});
  const settled=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,financeUser.cookie);
  assert.equal(settled.value.paid,2000);
  assert.equal(settled.value.unpaid,0);
  const invNow=await ok('GET','invoices/'+invoice.value.id,undefined,a.cookie);
  assert.equal(invNow.value.status,'paid');

  const reversed=await ok('POST','payments/'+pay2.value.id+'/reverse',{reason:'误登记第二笔回款'},financeUser.cookie);
  assert.equal(reversed.value.payment.status,'reversed');
  const afterRev=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,financeUser.cookie);
  assert.equal(afterRev.value.paid,800);
  assert.equal(afterRev.value.unpaid,1200);
  const payments=await ok('GET','payments?invoiceId='+invoice.value.id,undefined,financeUser.cookie);
  assert.ok(payments.value.some(item=>item.id===pay2.value.id&&item.status==='reversed'));
  assert.ok(payments.value.some(item=>item.type==='reversal'&&item.reversesId===pay2.value.id));
  assert.equal((await call('POST','payments/'+pay2.value.id+'/reverse',{reason:'再次冲销'},financeUser.cookie)).status,409);
  assert.equal((await call('POST','invoices/'+invoice.value.id+'/void',{reason:'有回款'},financeUser.cookie)).status,409);

  const otherInv=await ok('POST','invoices',{
    customerId:customer.value.id,contractId:sealedB.value.id,workorderIds:[otherOrders[0].id],amount:1000,no:'INV-P5-B',date:'2026-04-04',
  },financeUser.cookie,{'Idempotency-Key':randomUUID()});
  await ok('POST','payments',{invoiceId:otherInv.value.id,amount:400,date:'2026-04-05',method:'现金'},financeUser.cookie,{'Idempotency-Key':randomUUID()});
  const sumA=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,financeUser.cookie);
  const sumB=await ok('GET','finance-summary?customerId='+customer.value.id+'&contractId='+sealedB.value.id,undefined,financeUser.cookie);
  assert.equal(sumA.value.invoiced,2000);
  assert.equal(sumA.value.paid,800);
  assert.equal(sumB.value.invoiced,1000);
  assert.equal(sumB.value.paid,400);
  assert.notEqual(sumA.value.unpaid,sumB.value.unpaid);

  const usageBefore=await ok('GET','material-usage?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,a.cookie);
  const baitBefore=usageBefore.value.current.find(item=>item.materialId==='bait'&&item.unit==='g');
  assert.equal(baitBefore.qty,30);
  const newPdf=await ok('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('wo1-18g')},a.cookie);
  const revised=await ok('PUT','workorders/'+orders[0].id+'/archive',{
    fileId:newPdf.value.id,version:arch1.value.version,reason:'鼠饵由15g修订为18g',
    signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.value.id},client:{confirmed:true,name:'客户方',fileId:sig.value.id}},
    details:{
      meta:{
        workorderNo:orders[0].no,date:'2026-01-02',company:unit.value.name,
        serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
        serviceUnitId:orders[0].serviceUnitId,customerId:customer.value.id,contractId:sealed.value.id,contractVersionId:orders[0].contractVersionId,
      },
      devices:ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:i},st:'已检查',sharedFacility:id})),
      chems:[{kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty:18,outQty:82}],
    },
  },a.cookie);
  assert.equal(revised.value.version,arch1.value.version+1);
  const usageAfter=await ok('GET','material-usage?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,a.cookie);
  assert.equal(usageAfter.value.current.find(item=>item.materialId==='bait').qty,33);
  assert.ok(usageAfter.value.deltas.some(item=>item.workorderId===orders[0].id&&item.deltaQty===3));
  assert.equal(usageAfter.value.inventoryBalance.status,'unavailable');
  const done=await ok('GET','customer-archive?customerId='+customer.value.id+'&contractId='+sealed.value.id,undefined,a.cookie);
  assert.equal(done.value.summary.done,2);
  const woTrace=await ok('GET','workorders/'+orders[0].id+'/trace',undefined,a.cookie);
  assert.equal(woTrace.value.archive.currentFile.fileId,newPdf.value.id);
  assert.ok(woTrace.value.history.some(item=>item.fileId===arch1.value.fileId));

  const workerArchive=await ok('GET','customer-archive?customerId='+customer.value.id,undefined,worker.cookie);
  assert.equal(workerArchive.value.modules.quotes.length,0);
  assert.equal(workerArchive.value.modules.invoices.length,0);
  assert.equal(workerArchive.value.modules.payments.length,0);
  assert.equal(workerArchive.value.finance.hidden,true);
  assert.ok(workerArchive.value.modules.workorders.length>=12);
  const workerContract=await ok('GET','contracts/'+sealed.value.id,undefined,worker.cookie);
  assert.equal(workerContract.value.feeYear,undefined);
  assert.equal(workerContract.value.amountHidden,true);
  assert.equal(workerContract.value.signedFileId,undefined);
  assert.equal((await call('GET','invoices',undefined,worker.cookie)).status,403);
  assert.equal((await call('GET','finance-summary?customerId='+customer.value.id,undefined,worker.cookie)).status,403);
  assert.equal((await call('POST','invoices',{
    customerId:customer.value.id,contractId:sealed.value.id,workorderIds:[orders[0].id],amount:1,no:'X',date:'2026-04-01',
  },worker.cookie,{'Idempotency-Key':randomUUID()})).status,403);
  const workerTrace=await ok('GET','contracts/'+sealed.value.id+'/trace',undefined,worker.cookie);
  assert.equal(workerTrace.value.quote.reason,'无报价模块权限');
  assert.equal(workerTrace.value.signedFile.status,'hidden');

  const ops=await ok('GET','operations-snapshot',undefined,admin);
  assert.equal(ops.value.profit.status,'pending-review');
  assert.ok(ops.value.finance.invoiced>=2000);
  assert.equal((await call('GET','operations-snapshot',undefined,worker.cookie)).status,403);

  const staged=await ok('POST','legacy-import',{records:[
    {source:'pco_customers_v1',data:[{name:'历史迁移客户甲',addr:'旧址1号'},{name:'第5批客户',addr:'重名'}]},
    {source:'pco_invoice_v1',data:[{no:'OLD-INV',amt:999,woNos:['WO-OLD']}]},
  ]},admin);
  assert.ok(staged.value.staged>=1);
  const preview=await ok('GET','legacy-import-preview',undefined,admin);
  assert.ok(preview.value.items.some(item=>item.action==='import'&&item.name==='历史迁移客户甲'));
  assert.ok(preview.value.items.some(item=>item.action==='pending'&&item.name==='第5批客户'));
  assert.ok(preview.value.items.some(item=>item.action==='pending'&&String(item.source).includes('invoice')));
  assert.equal((await call('POST','legacy-import-commit',{backupId:'missing'},admin)).status,409);
  const guard=await ok('POST','legacy-import-guard',{},admin);
  assert.ok(existsSync(join(guard.value.path,'simax.sqlite')));
  const beforeCustomers=backend.db.prepare("SELECT count(*) n FROM entities WHERE kind='customers'").get().n;
  const committed=await ok('POST','legacy-import-commit',{backupId:guard.value.id},admin);
  assert.equal(committed.value.counts.imported,1);
  assert.ok(committed.value.counts.pending>=2);
  const afterCustomers=backend.db.prepare("SELECT count(*) n FROM entities WHERE kind='customers'").get().n;
  assert.equal(afterCustomers,beforeCustomers+1);
  const second=await ok('POST','legacy-import-commit',{backupId:guard.value.id},admin);
  assert.equal(second.value.counts.imported,0);
  const snapshot=new DatabaseSync(join(guard.value.path,'simax.sqlite'),{readOnly:true});
  const snapshotCustomers=snapshot.prepare("SELECT count(*) n FROM entities WHERE kind='customers'").get().n;
  snapshot.close();
  assert.equal(snapshotCustomers,beforeCustomers);

  const sqlite={
    invoices:backend.db.prepare("SELECT id,json_extract(data,'$.no') no,json_extract(data,'$.amountCents') cents,json_extract(data,'$.status') status FROM entities WHERE kind='invoices'").all(),
    payments:backend.db.prepare("SELECT id,json_extract(data,'$.type') type,json_extract(data,'$.status') status,json_extract(data,'$.amountCents') cents FROM entities WHERE kind='payments'").all(),
    ledger:backend.db.prepare("SELECT json_extract(data,'$.deltaQty') d,json_extract(data,'$.currentQty') c FROM entities WHERE kind='material-ledger'").all(),
  };

  mkdirSync(outDir,{recursive:true});
  writeFileSync(join(outDir,'phase5-api.json'),JSON.stringify({
    invoice:invoice.value,afterPay1:afterPay1.value,settled:settled.value,afterRev:afterRev.value,
    isolation:{A:sumA.value,B:sumB.value},materials:usageAfter.value,acl:{quotes:0,invoices:0},
    migration:{preview:preview.value,commit:committed.value,second:second.value,snapshotCustomers,afterCustomers},
    sqlite,
  },null,2));
});
