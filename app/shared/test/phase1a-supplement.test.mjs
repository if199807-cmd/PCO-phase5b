import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';

const pdf=Buffer.from('%PDF-1.4\n%%EOF\n');
const pdfB64=pdf.toString('base64');
const pngB64=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64').toString('base64');

test('phase 1A supplement: employee chain, seal rules, workorder locks, idempotency',async t=>{
  const root=mkdtempSync(join(tmpdir(),'simax-phase1a-sup-'));
  const adminPassword=randomUUID();
  process.env.SIMAX_ADMIN_USER='admin_sup';
  process.env.SIMAX_ADMIN_PASSWORD=adminPassword;
  const backend=sharedBackend(root);
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    delete process.env.SIMAX_TEST_MODE;
    await new Promise(resolve=>server.close(resolve));
    backend.db.close();
    rmSync(root,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const db=backend.db;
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
  const adminLogin=await ok('POST','login',{username:'admin_sup',password:adminPassword});
  const admin=adminLogin.cookie;
  const modules=['customers','contract','workorder','service','facility'];
  const ops={
    customers:['view','create','edit'],
    contract:['view','create','edit','submit'],
    workorder:['view','create','edit'],
    service:['view','create','edit','submit','review'],
    facility:['view','create','edit','submit'],
  };
  const viewerOps={customers:['view'],contract:['view'],workorder:['view'],service:['view'],facility:['view']};
  async function employee(username,phone,actions){
    const created=await ok('POST','users',{username,password:'Temp-Pass-1',confirmPassword:'Temp-Pass-1',displayName:username,phone,
      customerIds:[],modulePermissions:modules,actionPermissions:actions},admin);
    const first=await ok('POST','login',{username,password:'Temp-Pass-1'});
    await ok('POST','password',{currentPassword:'Temp-Pass-1',password:'Employee-Pass-2',confirmPassword:'Employee-Pass-2'},first.cookie);
    const again=await ok('POST','login',{username,password:'Employee-Pass-2'});
    return {id:created.value.id,cookie:again.cookie,username};
  }
  const maker=await employee('sup_employee_a','13900004001',ops);
  const blocked=await employee('sup_employee_b','13900004002',viewerOps);

  // T01 employee business chain
  const created=await ok('POST','customers',{name:'补充整改客户链'},maker.cookie,{'Idempotency-Key':randomUUID()});
  const customerId=created.value.id;
  assert.equal(created.value.createdBy,maker.id);
  assert.equal((await ok('GET','customers/'+customerId,undefined,maker.cookie)).value.id,customerId);
  assert.equal((await call('POST','customers',{name:'无权限员工客户'},blocked.cookie)).status,403);
  assert.equal((await call('POST','contracts',{customerId,name:'HT-BLOCK'},blocked.cookie)).status,403);

  const file=await ok('POST','files',{customerId,type:'application/pdf',base64:pdfB64},maker.cookie);
  assert.equal(file.value.binding,'pending');
  const unit=await ok('POST','service-units',{name:'测试服务单位',qualificationNo:'YZ-001',addr:'补充地址',contact:'乙联系',phone:'13800004001',enabled:true},admin);
  const unitSeal={
    serviceUnitId:unit.value.id,serviceUnitVersion:unit.value.version,
    serviceUnitNameSnapshot:unit.value.name,serviceUnitLicenseSnapshot:unit.value.qualificationNo,
    serviceUnitAddrSnapshot:unit.value.addr,serviceUnitContactSnapshot:unit.value.contact,serviceUnitPhoneSnapshot:unit.value.phone,
    partyB:{name:unit.value.name,license:unit.value.qualificationNo,addr:unit.value.addr,contact:unit.value.contact,phone:unit.value.phone},
  };

  // S02 illegal seals
  const draft=await ok('POST','contracts',{customerId,name:'HT-SUP-1',scope:'车间'},maker.cookie);
  assert.equal((await call('PUT','contracts/'+draft.value.id,{...draft.value,status:'signed',version:draft.value.version},maker.cookie)).status,400);
  assert.equal((await call('PUT','contracts/'+draft.value.id,{...draft.value,effectiveAt:'2026-12-10T00:00:00.000Z',version:draft.value.version},maker.cookie)).value.code,'CONTRACT_SIGN_INVALID');
  assert.equal((await call('PUT','contracts/'+draft.value.id,{...draft.value,contractVersionId:randomUUID(),version:draft.value.version},maker.cookie)).value.code,'CONTRACT_SIGN_INVALID');
  assert.equal((await call('PUT','contracts/'+draft.value.id,{...draft.value,signedFileId:randomUUID(),signMode:'offline',version:draft.value.version},maker.cookie)).status,404);
  const otherCust=await ok('POST','customers',{name:'其他客户文件'},admin);
  const foreignFile=await ok('POST','files',{customerId:otherCust.value.id,type:'application/pdf',base64:pdfB64},admin);
  assert.equal((await call('PUT','contracts/'+draft.value.id,{...draft.value,signedFileId:foreignFile.value.id,signMode:'offline',version:draft.value.version},maker.cookie)).status,409);
  assert.equal((await call('PUT','contracts/'+draft.value.id,{...draft.value,signedFileId:file.value.id,signMode:'online',version:draft.value.version},maker.cookie)).value.code,'CONTRACT_SIGN_INVALID');

  // legal offline seal
  const sealed=await ok('PUT','contracts/'+draft.value.id,{
    ...draft.value,...unitSeal,signedFileId:file.value.id,signMode:'offline',
    partyA:{name:'补充整改客户链'},
    devices:[{code:'SB-01',type:'粘鼠板',freq:4}],drugs:[{name:'药剂A'}],feeYear:12000,freq:4,
    version:draft.value.version,
  },maker.cookie);
  assert.ok(sealed.value.contractVersionId);
  assert.equal(sealed.value.signMode,'offline');
  assert.equal(sealed.value.sealOperatorId,maker.id);
  assert.equal(sealed.value.devices[0].code,'SB-01');
  assert.equal(db.prepare('SELECT binding FROM files WHERE id=?').get(file.value.id).binding,'bound');

  // legal online seal
  const onlineFile=await ok('POST','files',{customerId,type:'application/pdf',base64:pdfB64},maker.cookie);
  const onlineDraft=await ok('POST','contracts',{customerId,name:'HT-SUP-ONLINE'},maker.cookie);
  const online=await ok('PUT','contracts/'+onlineDraft.value.id,{
    ...onlineDraft.value,...unitSeal,signedFileId:onlineFile.value.id,signMode:'online',
    verify:{A:{name:'甲',idOk:true,faceOk:true,at:'2026-12-10'},B:{name:'乙',idOk:true,faceOk:true,at:'2026-12-10'}},
    version:onlineDraft.value.version,
  },maker.cookie);
  assert.equal(online.value.signMode,'online');
  assert.equal((await call('PUT','contracts/'+online.value.id,{...online.value,end:'2030-01-01',version:online.value.version},maker.cookie)).value.code,'CONTRACT_LOCKED');

  // repeat archive
  assert.equal((await call('PUT','contracts/'+sealed.value.id,{...sealed.value,signedFileId:file.value.id,signMode:'offline',version:sealed.value.version},maker.cookie)).value.code,'CONTRACT_LOCKED');

  // T01 workorders
  const orders=[];
  for(let i=1;i<=3;i++){
    orders.push((await ok('POST','workorders',{contractId:sealed.value.id,no:'WO-SUP-'+i,name:'WO-SUP-'+i,date:'2026-12-1'+i},maker.cookie)).value);
  }
  assert.equal(new Set(orders.map(row=>row.id)).size,3);
  assert.ok(orders.every(row=>row.contractVersionId===sealed.value.contractVersionId));
  assert.ok(orders.every(row=>row.customerId===customerId));
  assert.equal((await call('POST','workorders',{contractId:sealed.value.id,no:'WO-X'},blocked.cookie)).status,403);

  // S04 single-field locks
  const wo=orders[0];
  assert.equal((await call('PUT','workorders/'+wo.id,{...wo,contractVersionId:randomUUID(),version:wo.version},maker.cookie)).value.code,'WORKORDER_RELATION_LOCKED');
  assert.equal((await call('PUT','workorders/'+wo.id,{...wo,serviceUnitId:randomUUID(),version:wo.version},maker.cookie)).value.code,'WORKORDER_RELATION_LOCKED');
  assert.equal((await call('PUT','workorders/'+wo.id,{...wo,customerId:otherCust.value.id,version:wo.version},maker.cookie)).value.code,'WORKORDER_RELATION_LOCKED');
  assert.equal((await call('PUT','workorders/'+wo.id,{...wo,contractId:online.value.id,version:wo.version},maker.cookie)).value.code,'WORKORDER_RELATION_LOCKED');
  const omitted={name:wo.name,date:wo.date,contractId:wo.contractId,version:wo.version};
  const kept=await ok('PUT','workorders/'+wo.id,omitted,maker.cookie);
  assert.equal(kept.value.contractVersionId,sealed.value.contractVersionId);
  assert.equal(kept.value.customerId,customerId);
  const renamed=await ok('PUT','workorders/'+wo.id,{...kept.value,name:'WO-SUP-1-改',date:'2026-12-20',version:kept.value.version},maker.cookie);
  assert.equal(renamed.value.name,'WO-SUP-1-改');
  orders[0]=renamed.value;

  const tenant=db.prepare('SELECT tenant FROM users WHERE id=?').get(maker.id).tenant;
  const legacyWo=randomUUID();
  db.prepare('INSERT INTO entities VALUES(?,?,?,?,?,?)').run(tenant,'workorders',legacyWo,customerId,1,JSON.stringify({
    id:legacyWo,contractId:sealed.value.id,customerId,no:'WO-LEGACY',name:'WO-LEGACY',status:'pending'}));
  assert.equal((await call('PUT','workorders/'+legacyWo,{contractId:sealed.value.id,customerId,no:'WO-LEGACY',name:'WO-LEGACY',contractVersionId:randomUUID(),version:1},maker.cookie)).value.code,'WORKORDER_RELATION_LOCKED');

  // T02 / T03 service archive independence and history PDF
  const planPdf=await ok('POST','files',{customerId,type:'application/pdf',base64:pdfB64},maker.cookie);
  const drawing=await ok('PUT','drawings/sup-main/publish',{customerId,name:'补充主图',pdfId:planPdf.value.id,
    document:{points:[{id:'p1',code:'SB-01',type:'粘鼠板'}]},points:[{id:'p1',code:'SB-01',type:'粘鼠板'}]},maker.cookie,{'Idempotency-Key':'drawing-sup-main'});
  const facilityId=drawing.value.facilities[0].id;
  async function complete(order,label){
    await ok('POST','workorders/'+order.id+'/tasks/initialize',undefined,maker.cookie);
    const inspected=await ok('PUT','workorders/'+order.id+'/inspections/'+facilityId,
      {status:'已检查',counts:{老鼠:1},photoIds:[]},maker.cookie,{'Idempotency-Key':randomUUID()});
    const signature=await ok('POST','files',{customerId,type:'image/png',base64:pngB64},maker.cookie);
    const report=await ok('POST','files',{customerId,type:'application/pdf',base64:Buffer.from('%PDF-1.4\n'+label+'\n%%EOF\n').toString('base64')},maker.cookie);
    const workorderNo=order.no||order.name;
    return ok('POST','workorders/'+order.id+'/archive',{
      fileId:report.value.id,
      inspectionVersions:{[facilityId]:inspected.value.version},
      signatures:{
        staff:{confirmed:true,name:'施工员',fileId:signature.value.id},
        client:{confirmed:true,name:'客户方',fileId:signature.value.id},
      },
      details:{meta:{workorderNo,date:order.date},devices:[]},
    },maker.cookie);
  }
  const firstDone=await complete(orders[0],'PDF-A');
  const secondDone=await complete(orders[1],'PDF-B');
  const thirdDone=await complete(orders[2],'PDF-C');
  assert.equal(new Set([firstDone.value.fileId,secondDone.value.fileId,thirdDone.value.fileId]).size,3);
  assert.equal(new Set([firstDone.value.id,secondDone.value.id,thirdDone.value.id]).size,3);
  const doneCount=db.prepare("SELECT count(*) AS n FROM entities WHERE kind='workorders' AND json_extract(data,'$.status')='done'").get().n;
  assert.equal(doneCount,3);
  const again=await ok('POST','workorders/'+orders[0].id+'/archive',{
    fileId:firstDone.value.fileId,
    inspectionVersions:{[facilityId]:firstDone.value.inspections[0].version},
    signatures:{
      staff:{confirmed:true,name:'施工员',fileId:firstDone.value.signatures.staff.fileId},
      client:{confirmed:true,name:'客户方',fileId:firstDone.value.signatures.client.fileId},
    },
    details:{meta:{workorderNo:orders[0].no||orders[0].name,date:orders[0].date},devices:[]},
  },maker.cookie);
  assert.equal(again.value.fileId,firstDone.value.fileId);
  assert.equal(db.prepare("SELECT count(*) AS n FROM entities WHERE kind='workorders' AND json_extract(data,'$.status')='done'").get().n,3);

  const oldDigest=db.prepare('SELECT digest FROM files WHERE id=?').get(firstDone.value.fileId).digest;
  const reviseSig=await ok('POST','files',{customerId,type:'image/png',base64:pngB64},maker.cookie);
  const revisePdf=await ok('POST','files',{customerId,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nPDF-A-REV\n%%EOF\n').toString('base64')},maker.cookie);
  const revised=await ok('PUT','workorders/'+orders[0].id+'/archive',{
    fileId:revisePdf.value.id,version:firstDone.value.version,reason:'更正说明',
    inspectionVersions:{[facilityId]:firstDone.value.inspections[0].version},
    signatures:{
      staff:{confirmed:true,name:'施工员',fileId:reviseSig.value.id},
      client:{confirmed:true,name:'客户方',fileId:reviseSig.value.id},
    },
    details:{meta:{workorderNo:orders[0].no||orders[0].name,date:orders[0].date},devices:[]},
  },maker.cookie);
  assert.notEqual(revised.value.fileId,firstDone.value.fileId);
  const history=(await ok('GET','workorders/'+orders[0].id+'/archive/history',undefined,maker.cookie)).value;
  assert.ok(history.some(row=>row.fileId===firstDone.value.fileId));
  assert.equal(db.prepare('SELECT digest FROM files WHERE id=?').get(firstDone.value.fileId).digest,oldDigest);
  const oldPdf=await fetch(base+'files/'+firstDone.value.fileId+'?inline=1',{headers:{Cookie:maker.cookie}});
  assert.equal(oldPdf.status,200);
  assert.equal((await call('PUT','workorders/'+orders[0].id,{...orders[0],contractId:online.value.id,version:orders[0].version},maker.cookie)).status,409);

  // S06 idempotency field differences
  const idem=randomUUID();
  const firstCustomer=await ok('POST','customers',{name:'幂等客户',note:'A',site:'食品加工厂',freq:'4'},maker.cookie,{'Idempotency-Key':idem});
  assert.equal((await call('POST','customers',{name:'幂等客户',note:'B',site:'食品加工厂',freq:'4'},maker.cookie,{'Idempotency-Key':idem})).status,409);
  assert.equal((await call('POST','customers',{name:'幂等客户',note:'A',site:'酒店宾馆',freq:'4'},maker.cookie,{'Idempotency-Key':idem})).status,409);
  assert.equal((await call('POST','customers',{name:'幂等客户',note:'A',site:'食品加工厂',freq:'6'},maker.cookie,{'Idempotency-Key':idem})).status,409);
  assert.equal((await call('POST','customers',{name:'幂等客户',note:'A',site:'食品加工厂',freq:'4',taxNo:'91'},maker.cookie,{'Idempotency-Key':idem})).status,409);
  assert.equal((await call('POST','customers',{name:'幂等客户',note:'A',site:'食品加工厂',freq:'4',serviceUnitId:randomUUID()},maker.cookie,{'Idempotency-Key':idem})).status,409);
  const replay=await ok('POST','customers',{name:'幂等客户',note:'A',site:'食品加工厂',freq:'4'},maker.cookie,{'Idempotency-Key':idem});
  assert.equal(replay.value.id,firstCustomer.value.id);

  const users=(await ok('GET','users',undefined,admin)).value;
  const makerRow=users.find(row=>row.id===maker.id);
  await ok('PUT','users/'+maker.id+'/permissions',{
    permissionVersion:makerRow.permissionVersion,
    customerIds:makerRow.customerIds.filter(id=>id!==firstCustomer.value.id),
    modulePermissions:modules,actionPermissions:ops,
  },admin);
  assert.equal((await call('POST','customers',{name:'幂等客户',note:'A',site:'食品加工厂',freq:'4'},maker.cookie,{'Idempotency-Key':idem})).status,403);
  assert.equal((await call('GET','customers/'+firstCustomer.value.id,undefined,maker.cookie)).status,403);

  // F05 pending remains after failed save
  const pending=await ok('POST','files',{customerId,type:'application/pdf',base64:pdfB64},admin);
  assert.equal((await call('PUT','contracts/'+randomUUID(),{customerId,name:'fail',signedFileId:pending.value.id,signMode:'offline'},admin)).status,404);
  assert.equal(db.prepare('SELECT binding FROM files WHERE id=?').get(pending.value.id).binding,'pending');
  assert.equal(createHash('sha256').update(pdf).digest('hex'),db.prepare('SELECT digest FROM files WHERE id=?').get(file.value.id).digest);
});
