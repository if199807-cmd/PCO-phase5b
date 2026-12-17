import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const require=createRequire(import.meta.url);
const QuoteEquipmentFreq=require('../../h5/js/quote-equipment-freq.js');
const pdf=Buffer.from('%PDF-1.4\n%%EOF\n');
const pdfB64=pdf.toString('base64');

test('phase 1B final: freq parse, license lock, seal submit with grant',async t=>{
  const {parseEquipmentAnnualFreq,equipmentServiceHours}=QuoteEquipmentFreq;
  assert.equal(parseEquipmentAnnualFreq('12').value,12);
  assert.equal(parseEquipmentAnnualFreq('4').value,4);
  assert.equal(parseEquipmentAnnualFreq('24').value,24);
  assert.equal(parseEquipmentAnnualFreq('12次/年').value,12);
  assert.equal(parseEquipmentAnnualFreq('每月1次').value,12);
  assert.equal(parseEquipmentAnnualFreq('2次/月').value,24);
  assert.equal(parseEquipmentAnnualFreq('',{contractAnnualFreq:12}).value,12);
  assert.equal(parseEquipmentAnnualFreq('',{contractAnnualFreq:12}).source,'contract-default');
  assert.equal(parseEquipmentAnnualFreq('0').value,0);
  assert.equal(parseEquipmentAnnualFreq('0').source,'number');
  assert.equal(parseEquipmentAnnualFreq('-3').ok,false);
  assert.equal(parseEquipmentAnnualFreq('约每月几次').ok,false);
  const hours=equipmentServiceHours([
    {type:'cg',area:'办公区',qty:10,freq:'12',h:0.05},
    {type:'cg',area:'仓储区',qty:5,freq:'4',h:0.05},
    {type:'bd',area:'生产区',qty:20,freq:'24',h:0.03},
    {type:'ot',area:'X',qty:1,freq:'0',h:0.1},
    {type:'ot',area:'Y',qty:1,freq:'坏数据',h:0.1},
  ],12,row=>row.h);
  assert.equal(hours.detail.find(r=>r.area==='仓储区').freq,4);
  assert.equal(hours.detail.find(r=>r.area==='X').freq,0);
  assert.ok(!hours.detail.some(r=>r.area==='Y'));
  assert.ok(hours.warnings.some(w=>/坏数据|无法可靠转换/.test(w.message)));
  const expectedSvc=10*12*0.05+5*4*0.05+20*24*0.03+1*0*0.1;
  assert.equal(hours.svc,expectedSvc);

  const root=mkdtempSync(join(tmpdir(),'simax-phase1b-final-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_1bf';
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
  const admin=(await ok('POST','login',{username:'admin_1bf',password:adminPassword})).cookie;
  async function employee(username,phone,actions,customerIds=[]){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds,modulePermissions:Object.keys(actions),actionPermissions:actions},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie};
  }
  const customer=(await ok('POST','customers',{name:'最终整改同名客户'},admin,{'Idempotency-Key':randomUUID()})).value;
  const twin=(await ok('POST','customers',{name:'最终整改同名客户'},admin,{'Idempotency-Key':randomUUID()})).value;
  assert.notEqual(customer.id,twin.id);

  const editOnly=await employee('final_edit_only','13900007001',{
    customers:['view'],contract:['view','create','edit'],workorder:['view'],service:['view'],facility:['view'],
  },[customer.id]);
  const submitter=await employee('final_submitter','13900007002',{
    customers:['view','create'],contract:['view','create','edit','submit'],workorder:['view','create','edit'],
    service:['view','create','edit','submit'],facility:['view','create','edit','submit'],
  },[customer.id]);
  const outsider=await employee('final_outsider','13900007003',{
    customers:['view'],contract:['view','create','edit','submit'],workorder:['view','create'],service:['view'],facility:['view'],
  },[]);

  const unit=await ok('POST','service-units',{name:'乙方A',qualificationNo:'LIC-A',addr:'最终地址',contact:'乙联系',phone:'13800007001',enabled:true},admin);
  const unitSeal={
    serviceUnitId:unit.value.id,serviceUnitVersion:unit.value.version,
    serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
    serviceUnitAddrSnapshot:unit.value.addr,serviceUnitContactSnapshot:unit.value.contact,serviceUnitPhoneSnapshot:unit.value.phone,
    partyB:{name:unit.value.name,license:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone},
  };
  const draft=await ok('POST','contracts',{
    customerId:customer.id,name:'HT-FINAL-1',scope:'车间',...unitSeal,
  },submitter.cookie);
  const editDraft=await ok('PUT','contracts/'+draft.value.id,{...draft.value,scope:'车间修订',version:draft.value.version},editOnly.cookie);
  assert.equal(editDraft.value.scope,'车间修订');
  const file=await ok('POST','files',{customerId:customer.id,type:'application/pdf',base64:pdfB64},submitter.cookie);
  const deniedSeal=await call('PUT','contracts/'+editDraft.value.id,{
    ...editDraft.value,signedFileId:file.value.id,signMode:'offline',version:editDraft.value.version,
  },editOnly.cookie);
  assert.equal(deniedSeal.status,403);
  assert.match(String(deniedSeal.value.error||''),/submit|提交/i);
  const outsiderSeal=await call('PUT','contracts/'+editDraft.value.id,{
    ...editDraft.value,signedFileId:file.value.id,signMode:'offline',version:editDraft.value.version,
  },outsider.cookie);
  assert.ok(outsiderSeal.status===403||outsiderSeal.status===404);
  const sealed=await ok('PUT','contracts/'+editDraft.value.id,{
    ...editDraft.value,...unitSeal,signedFileId:file.value.id,signMode:'offline',
    version:editDraft.value.version,
  },submitter.cookie);
  assert.equal(sealed.value.serviceUnitLicenseSnapshot,'LIC-A');

  const wo=await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-FINAL-1',name:'WO-FINAL-1',date:'2026-12-12'},submitter.cookie);
  assert.equal(wo.value.serviceUnitLicenseSnapshot,'LIC-A');
  assert.equal(wo.value.serviceUnitNameSnapshot,'乙方A');
  const onlyLicense=await call('PUT','workorders/'+wo.value.id,{...wo.value,serviceUnitLicenseSnapshot:'LIC-HACK',version:wo.value.version},submitter.cookie);
  assert.equal(onlyLicense.status,409);
  assert.equal(onlyLicense.value.code,'WORKORDER_RELATION_LOCKED');
  const onlyUnit=await call('PUT','workorders/'+wo.value.id,{...wo.value,serviceUnitId:'hack-unit',version:wo.value.version},submitter.cookie);
  assert.equal(onlyUnit.status,409);
  const onlyName=await call('PUT','workorders/'+wo.value.id,{...wo.value,serviceUnitNameSnapshot:'乙方B',version:wo.value.version},submitter.cookie);
  assert.equal(onlyName.status,409);
  const omit=await ok('PUT','workorders/'+wo.value.id,{
    contractId:wo.value.contractId,no:wo.value.no,name:'WO-FINAL-1-renamed',date:wo.value.date,version:wo.value.version,
  },submitter.cookie);
  assert.equal(omit.value.serviceUnitLicenseSnapshot,'LIC-A');
  assert.equal(omit.value.serviceUnitNameSnapshot,'乙方A');
  assert.equal(omit.value.name,'WO-FINAL-1-renamed');

  const twinContract=await ok('POST','contracts',{customerId:twin.id,name:'HT-FINAL-1',scope:'另一客户同号'},admin);
  assert.notEqual(twinContract.value.id,sealed.value.id);
  assert.equal(twinContract.value.customerId,twin.id);

  /* F03：非法频次不得静默压低正式报价费用 */
  const blockedHours=equipmentServiceHours([
    {type:'cg',area:'办公区',qty:10,freq:'12',h:0.05},
    {type:'ot',area:'坏频次区',qty:8,freq:'大约每月',h:0.05},
  ],12,row=>row.h);
  assert.equal(blockedHours.hasBlockingErrors,true);
  assert.ok(blockedHours.blockers.some(item=>/坏频次区|大约每月|无法可靠转换/.test(item.message+item.area+item.original)));
  assert.equal(blockedHours.svc,10*12*0.05);
  assert.ok(!blockedHours.detail.some(item=>item.area==='坏频次区'));
  const zeroHours=equipmentServiceHours([{type:'ot',area:'零次',qty:3,freq:'0',h:0.2}],12,row=>row.h);
  assert.equal(zeroHours.hasBlockingErrors,false);
  assert.equal(zeroHours.detail[0].freq,0);
  assert.equal(zeroHours.svc,0);

  /* F05：施工归档乙方快照与 PDF 一致性——错误 company 必须拒绝，不得静默改写 */
  const planPdf=await ok('POST','files',{customerId:customer.id,type:'application/pdf',base64:pdfB64},submitter.cookie);
  const drawing=await ok('PUT','drawings/final-archive/publish',{
    customerId:customer.id,name:'最终归档图',pdfId:planPdf.value.id,
    document:{points:[{id:'p1',code:'SB-01',type:'粘鼠板'}]},points:[{id:'p1',code:'SB-01',type:'粘鼠板'}],
  },submitter.cookie,{'Idempotency-Key':randomUUID()});
  const facilityId=drawing.value.facilities[0].id;
  const archiveWo=await ok('POST','workorders',{
    contractId:sealed.value.id,no:'WO-FINAL-ARCH',name:'WO-FINAL-ARCH',date:'2026-12-15',
  },submitter.cookie);
  assert.equal(archiveWo.value.serviceUnitNameSnapshot,'乙方A');
  assert.equal(archiveWo.value.serviceUnitLicenseSnapshot,'LIC-A');
  await ok('POST','workorders/'+archiveWo.value.id+'/tasks/initialize',undefined,submitter.cookie);
  const inspected=await ok('PUT','workorders/'+archiveWo.value.id+'/inspections/'+facilityId,
    {status:'已检查',counts:{老鼠:1},photoIds:[]},submitter.cookie,{'Idempotency-Key':randomUUID()});
  const signature=await ok('POST','files',{customerId:customer.id,type:'image/png',base64:
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII='},submitter.cookie);
  const wrongPdf=await ok('POST','files',{customerId:customer.id,type:'application/pdf',
    base64:Buffer.from('%PDF-1.4\ncompany-B-wrong\n%%EOF\n').toString('base64')},submitter.cookie);
  const rejectWrongCompany=await call('POST','workorders/'+archiveWo.value.id+'/archive',{
    fileId:wrongPdf.value.id,
    inspectionVersions:{[facilityId]:inspected.value.version},
    signatures:{
      staff:{confirmed:true,name:'施工员',fileId:signature.value.id},
      client:{confirmed:true,name:'客户方',fileId:signature.value.id},
    },
    details:{
      meta:{
        workorderNo:'WO-FINAL-ARCH',date:'2026-12-15',company:'乙方B',
        serviceUnitNameSnapshot:'乙方A',serviceUnitLicenseSnapshot:'LIC-A',
        serviceUnitId:archiveWo.value.serviceUnitId||null,
        customerId:customer.id,contractId:sealed.value.id,
        contractVersionId:archiveWo.value.contractVersionId||sealed.value.contractVersionId||null,
      },
      devices:[],
    },
  },submitter.cookie);
  assert.equal(rejectWrongCompany.status,409,JSON.stringify(rejectWrongCompany.value));
  assert.equal(rejectWrongCompany.value.code,'SERVICE_RELATION_MISMATCH');
  assert.match(String(rejectWrongCompany.value.error||''),/company/);

  const goodPdf=await ok('POST','files',{customerId:customer.id,type:'application/pdf',
    base64:Buffer.from('%PDF-1.4\ncompany-A-ok\n%%EOF\n').toString('base64')},submitter.cookie);
  const archived=await ok('POST','workorders/'+archiveWo.value.id+'/archive',{
    fileId:goodPdf.value.id,
    inspectionVersions:{[facilityId]:inspected.value.version},
    signatures:{
      staff:{confirmed:true,name:'施工员',fileId:signature.value.id},
      client:{confirmed:true,name:'客户方',fileId:signature.value.id},
    },
    details:{
      meta:{
        workorderNo:'WO-FINAL-ARCH',date:'2026-12-15',company:'乙方A',
        serviceUnitNameSnapshot:'乙方A',serviceUnitLicenseSnapshot:'LIC-A',
        serviceUnitId:archiveWo.value.serviceUnitId||null,
        customerId:customer.id,contractId:sealed.value.id,
        contractVersionId:archiveWo.value.contractVersionId||sealed.value.contractVersionId||null,
      },
      devices:[],
    },
  },submitter.cookie);
  assert.equal(archived.value.details.meta.company,'乙方A');
  assert.equal(archived.value.details.meta.serviceUnitNameSnapshot,'乙方A');
  assert.equal(archived.value.details.meta.serviceUnitLicenseSnapshot,'LIC-A');
  assert.equal(archived.value.fileId,goodPdf.value.id);
  const pdfRes=await fetch(base+'files/'+goodPdf.value.id,{headers:{Cookie:admin}});
  const pdfBytes=Buffer.from(await pdfRes.arrayBuffer());
  assert.equal(pdfRes.status,200,'file download status');
  assert.match(pdfBytes.toString('latin1'),/company-A-ok/);
  const sampleDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase1b-final/samples');
  const reportDir=join(dirname(fileURLToPath(import.meta.url)),'../../round7-phase1b-final/test-reports');
  mkdirSync(sampleDir,{recursive:true});
  mkdirSync(reportDir,{recursive:true});
  writeFileSync(join(sampleDir,'f05-archive-consistent.pdf'),pdfBytes);
  writeFileSync(join(reportDir,'f05-archive-evidence.json'),JSON.stringify({
    rejectWrongCompany:{status:rejectWrongCompany.status,code:rejectWrongCompany.value.code,error:rejectWrongCompany.value.error},
    archived:{
      company:archived.value.details.meta.company,
      serviceUnitNameSnapshot:archived.value.details.meta.serviceUnitNameSnapshot,
      serviceUnitLicenseSnapshot:archived.value.details.meta.serviceUnitLicenseSnapshot,
      serviceUnitId:archived.value.details.meta.serviceUnitId||null,
      fileId:archived.value.fileId,
      pdfMarker:'company-A-ok',
    },
  },null,2));
});
