import {randomUUID} from 'node:crypto';
import {mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {sharedBackend} from '../shared/backend.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const outDir=join(root,'release-rc1/test-reports');
mkdirSync(outDir,{recursive:true});
const pdf=(tag)=>Buffer.from('%PDF-1.4\ntrial-'+tag+'\n%%EOF\n').toString('base64');
const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const report={version:'Simax 1.0 RC1',at:new Date().toISOString(),scenes:{},status:'FAIL'};

const dataRoot=mkdtempSync(join(tmpdir(),'simax-rc1-trial-'));
const adminPassword='Trial-Pass-RC1';
process.env.SIMAX_ADMIN_USER='admin_trial';
process.env.SIMAX_ADMIN_PASSWORD=adminPassword;
const backend=sharedBackend(dataRoot);
delete process.env.SIMAX_ADMIN_PASSWORD;
const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/api/';

async function call(method,path,data,cookie='',headers={}){
  const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers,Cookie:cookie},
    body:data===undefined?undefined:JSON.stringify(data)});
  const text=await response.text();
  let value; try{value=JSON.parse(text);}catch{value=text;}
  if(response.status>=300) throw Object.assign(new Error(method+' '+path+' '+response.status+' '+text),{status:response.status,value});
  return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}

try{
  const allMods=['customers','survey','quote','plan','contract','workorder','service','facility','report','invoice','operations'];
  const allActs=Object.fromEntries(allMods.map(m=>[m,['view','create','edit','export','submit','review','manage','delete']]));
  const admin=(await call('POST','login',{username:'admin_trial',password:adminPassword})).cookie;
  async function staff(username,phone){
    const created=await call('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds:[],modulePermissions:allMods,actionPermissions:allActs},admin);
    const first=await call('POST','login',{username,password:'Temp-Pass-1'});
    await call('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await call('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie};
  }
  const a=await staff('staff_trial_a','13900007001');
  const b=await staff('staff_trial_b','13900007002');
  const unit=await call('POST','service-units',{name:'试运行乙方',qualificationNo:'LIC-TRIAL',addr:'试运行路1号',contact:'乙试',phone:'13800007001',enabled:true},admin);
  const customer=await call('POST','customers',{name:'试运行客户',serviceUnitId:unit.value.id,addr:'试运行路88号',contact:'现场负责人'},a.cookie,{'Idempotency-Key':randomUUID()});
  for(const user of [a,b]){
    const me=await call('GET','me',undefined,user.cookie);
    await call('PUT','users/'+user.id+'/permissions',{
      permissionVersion:me.value.permissionVersion,customerIds:[customer.value.id],modulePermissions:allMods,actionPermissions:allActs,
    },admin);
  }

  let survey=await call('POST','surveys',{customerId:customer.value.id,name:'试运行勘察',status:'formal',meta:{cust:'试运行客户',sqm:'2000'}},a.cookie,{'Idempotency-Key':randomUUID()});
  const surveyPdf=await call('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('survey')},a.cookie);
  survey=await call('POST','surveys/'+survey.value.id+'/files',{fileId:surveyPdf.value.id},a.cookie);
  const quote=await call('POST','quotes',{
    customerId:customer.value.id,name:'试运行报价',status:'formal',finalP:12000,freq:12,formalReady:true,
    surveyId:survey.value.id,surveyVersion:1,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const proposal=await call('POST','proposals',{
    customerId:customer.value.id,name:'试运行方案',html:'<div>trial</div>',status:'formal',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const signed=await call('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('contract')},a.cookie);
  const draft=await call('POST','contracts',{
    customerId:customer.value.id,name:'HT-TRIAL-1',
    surveyId:survey.value.id,surveyVersion:1,quoteId:quote.value.id,quoteVersion:1,proposalId:proposal.value.id,proposalVersion:1,
    serviceUnitId:unit.value.id,serviceUnitVersion:unit.value.version,
    serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
    serviceUnitAddrSnapshot:unit.value.addr,serviceUnitContactSnapshot:unit.value.contact,serviceUnitPhoneSnapshot:unit.value.phone,
    partyB:{name:unit.value.name,license:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone},
    freq:12,feeYear:12000,scope:'生产区',
  },a.cookie);
  const contract=await call('PUT','contracts/'+draft.value.id,{...draft.value,signedFileId:signed.value.id,signMode:'offline',version:draft.value.version},a.cookie);
  report.scenes.A={ok:true,customer:customer.value.name,survey:survey.value.id,quote:quote.value.id,proposal:proposal.value.id,contract:contract.value.id};

  const mapPdf=await call('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('map')},a.cookie);
  const points=[1,2,3,4,5].map(i=>({id:'p'+i,code:'SB-0'+i,type:'粘鼠板'}));
  const drawingKey=randomUUID();
  const drawing=await call('PUT','drawings/trial-map/publish',{
    customerId:customer.value.id,name:'试运行平面图',pdfId:mapPdf.value.id,document:{points},points,
  },a.cookie,{'Idempotency-Key':drawingKey});
  const ids=drawing.value.facilities.map(item=>item.id);
  const again=await call('PUT','drawings/trial-map/publish',{
    customerId:customer.value.id,name:'试运行平面图',pdfId:mapPdf.value.id,document:{points},points,
  },a.cookie,{'Idempotency-Key':drawingKey});
  report.scenes.B={ok:drawing.value.facilities.length===5&&again.value.facilities.length===5,facilities:ids.length,repeatSafe:drawing.value.facilities.map(x=>x.id).join()===again.value.facilities.map(x=>x.id).join()&&again.value.id===drawing.value.id};

  const sig=await call('POST','files',{customerId:customer.value.id,type:'image/png',base64:pngB64},a.cookie);
  async function complete(wo,date,qty,tag){
    await call('POST','workorders/'+wo.id+'/tasks/initialize',undefined,a.cookie);
    for(const [i,id] of ids.entries()){
      await call('PUT','workorders/'+wo.id+'/inspections/'+id,{status:'已检查',counts:{老鼠:i},photoIds:[],materials:{bd:1}},a.cookie,{'Idempotency-Key':randomUUID()});
    }
    const tasks=(await call('GET','workorders/'+wo.id+'/tasks',undefined,a.cookie)).value;
    const file=await call('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf(tag)},a.cookie);
    return call('POST','workorders/'+wo.id+'/archive',{
      fileId:file.value.id,
      inspectionVersions:Object.fromEntries(tasks.tasks.map(item=>[item.facilityId,item.version])),
      signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.value.id},client:{confirmed:true,name:'客户方',fileId:sig.value.id}},
      details:{
        meta:{
          workorderNo:wo.no,date,company:unit.value.name,serviceUnitNameSnapshot:unit.value.name,
          serviceUnitLicenseSnapshot:unit.value.qualificationNo,serviceUnitId:wo.serviceUnitId,
          customerId:customer.value.id,contractId:wo.contractId,contractVersionId:wo.contractVersionId,
        },
        devices:ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:i},st:'已检查',sharedFacility:id})),
        chems:[{kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty:qty,outQty:100-qty}],
      },
    },a.cookie);
  }
  const wo1=await call('POST','workorders',{contractId:contract.value.id,no:'WO-TRIAL-1',name:'WO-TRIAL-1',date:'2026-01-10'},a.cookie);
  const wo2=await call('POST','workorders',{contractId:contract.value.id,no:'WO-TRIAL-2',name:'WO-TRIAL-2',date:'2026-01-20'},a.cookie);
  const arch1=await complete(wo1.value,'2026-01-10',15,'wo1-15g');
  const arch2=await complete(wo2.value,'2026-01-20',15,'wo2-15g');
  report.scenes.C={ok:arch1.value.id!==arch2.value.id&&arch1.value.fileId!==arch2.value.fileId,wo1:wo1.value.no,wo2:wo2.value.no};

  const newPdf=await call('POST','files',{customerId:customer.value.id,type:'application/pdf',base64:pdf('wo1-18g')},a.cookie);
  const revised=await call('PUT','workorders/'+wo1.value.id+'/archive',{
    fileId:newPdf.value.id,version:arch1.value.version,reason:'鼠饵15g修订为18g',
    signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.value.id},client:{confirmed:true,name:'客户方',fileId:sig.value.id}},
    details:{
      meta:{
        workorderNo:wo1.value.no,date:'2026-01-10',company:unit.value.name,serviceUnitNameSnapshot:unit.value.name,
        serviceUnitLicenseSnapshot:unit.value.qualificationNo,serviceUnitId:wo1.value.serviceUnitId,
        customerId:customer.value.id,contractId:contract.value.id,contractVersionId:wo1.value.contractVersionId,
      },
      devices:ids.map((id,i)=>({type:'粘鼠板',code:'SB-0'+(i+1),counts:{老鼠:i},st:'已检查',sharedFacility:id})),
      chems:[{kind:'consumable',consKey:'bait',name:'鼠饵',unit:'g',inQty:100,useQty:18,outQty:82}],
    },
  },a.cookie);
  const usage=await call('GET','material-usage?customerId='+customer.value.id+'&contractId='+contract.value.id,undefined,a.cookie);
  const archive=await call('GET','customer-archive?customerId='+customer.value.id+'&contractId='+contract.value.id,undefined,a.cookie);
  const trace=await call('GET','workorders/'+wo1.value.id+'/trace',undefined,a.cookie);
  report.scenes.D={
    ok:revised.value.version===arch1.value.version+1&&archive.value.summary.done===2
      &&usage.value.current.find(item=>item.materialId==='bait').qty===33
      &&usage.value.deltas.some(item=>item.deltaQty===3)
      &&trace.value.archive.currentFile.fileId===newPdf.value.id
      &&trace.value.history.some(item=>item.fileId===arch1.value.fileId),
    done:archive.value.summary.done,bait:usage.value.current.find(item=>item.materialId==='bait').qty,
  };

  const invoice=await call('POST','invoices',{
    customerId:customer.value.id,contractId:contract.value.id,workorderIds:[wo1.value.id,wo2.value.id],
    amount:2000,no:'INV-TRIAL-1',date:'2026-04-01',termDays:30,taxRate:6,
  },a.cookie,{'Idempotency-Key':randomUUID()});
  const pay1=await call('POST','payments',{invoiceId:invoice.value.id,amount:800,date:'2026-04-02',method:'银行转账'},a.cookie,{'Idempotency-Key':randomUUID()});
  const after800=await call('GET','finance-summary?customerId='+customer.value.id+'&contractId='+contract.value.id,undefined,a.cookie);
  const pay2=await call('POST','payments',{invoiceId:invoice.value.id,amount:1200,date:'2026-04-03',method:'银行转账'},a.cookie,{'Idempotency-Key':randomUUID()});
  const settled=await call('GET','finance-summary?customerId='+customer.value.id+'&contractId='+contract.value.id,undefined,a.cookie);
  await call('POST','payments/'+pay2.value.id+'/reverse',{reason:'冲销第二笔回款'},a.cookie);
  const afterRev=await call('GET','finance-summary?customerId='+customer.value.id+'&contractId='+contract.value.id,undefined,a.cookie);
  report.scenes.E={
    ok:invoice.value.amount===2000&&invoice.value.netCents!=null&&after800.value.unpaid===1200
      &&settled.value.unpaid===0&&afterRev.value.unpaid===1200&&afterRev.value.paid===800,
    invoiced:afterRev.value.invoiced,paid:afterRev.value.paid,unpaid:afterRev.value.unpaid,pay1:pay1.value.id,
  };

  const otherPc=await call('GET','customer-archive?customerId='+customer.value.id,undefined,b.cookie);
  const seenInvoice=await call('GET','invoices/'+invoice.value.id,undefined,b.cookie);
  report.scenes.F={
    ok:otherPc.value.customer.name==='试运行客户'&&otherPc.value.modules.contracts.length>=1
      &&otherPc.value.modules.services.length>=1&&otherPc.value.modules.invoices.length>=1
      &&seenInvoice.value.no==='INV-TRIAL-1',
    contracts:otherPc.value.modules.contracts.length,invoices:otherPc.value.modules.invoices.length,
  };

  await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[join(root,'shared/backup.mjs'),'backup',dataRoot,join(outDir,'trial-backup')],{stdio:'inherit'});
    child.on('exit',code=>code===0?resolve():reject(new Error('backup exit '+code)));
  });
  const restored=join(outDir,'trial-restored');
  rmSync(restored,{recursive:true,force:true});
  await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[join(root,'shared/backup.mjs'),'restore',join(outDir,'trial-backup'),restored],{stdio:'inherit'});
    child.on('exit',code=>code===0?resolve():reject(new Error('restore exit '+code)));
  });
  report.scenes.G={ok:true,backup:join(outDir,'trial-backup'),restored};

  report.status=Object.values(report.scenes).every(item=>item.ok)?'PASS':'FAIL';
}catch(error){
  report.error=String(error.stack||error);
  report.status='FAIL';
}finally{
  await new Promise(resolve=>server.close(resolve));
  backend.db.close();
  rmSync(dataRoot,{recursive:true,force:true});
  writeFileSync(join(outDir,'business-trial.json'),JSON.stringify(report,null,2));
  console.log(report.status);
  if(report.status!=='PASS') process.exitCode=1;
}
