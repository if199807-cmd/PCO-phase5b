import {accountsService} from './accounts.mjs';
import {allowBusinessRoute,canModule,grant} from './account-permissions.mjs';
import {drawingLifecycle,usableFacility} from './drawing-lifecycle.mjs';
import {buildInspectionContext,normalizeDefenseLine,parseObservedAt,parseObservedOn,presentInspectionHistory,resolveInspectionDate,shanghaiDate,shanghaiToday} from './inspection-context.mjs';
import {buildMonitoringStats,shiftWindow,withComparison} from './monitoring-stats.mjs';
import {createIssueStore} from './issue-store.mjs';
import {createMailService} from './mail-service.mjs';
import {createServiceReportStore} from './service-report.mjs';
import {labelOriginConfig} from './label-origin.mjs';
import {createLocalCompanyResources} from './company-resources.mjs';
import {createFinance} from './finance.mjs';
import inspectionDictionary from '../h5/js/inspection-dictionary.js';
import {createRequire} from 'node:module';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {cpSync,existsSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';

const QuoteEquipmentFreq=createRequire(import.meta.url)('../h5/js/quote-equipment-freq.js');

const kinds=new Set(['customers','service-units','surveys','quotes','proposals','contracts','workorders','sites','buildings','floors','drawings','facilities','labels','materials','receivables','reports']);
const revisionKinds={
  'service-units':'service-unit',surveys:'survey',quotes:'quote',proposals:'proposal',
  contracts:'contract-version',drawings:'drawing',facilities:'facility',reports:'report',
};
const parents={contracts:['customerId','customers'],workorders:['contractId','contracts'],facilities:['customerId','customers'],drawings:['customerId','customers'],reports:['customerId','customers']};
const hash=value=>createHash('sha256').update(value).digest('hex');
const fail=(status,message,code,details)=>{throw Object.assign(new Error(message),{status,code,details});};
const parse=row=>row?{...JSON.parse(row.data),id:row.id,version:row.version}:null;

export function sharedBackend(directory){
  return openCompanyBackend(createLocalCompanyResources(directory));
}

export function openCompanyBackend({tenantContext,database,storage,dataRoot}){
  if(database.tenantContext!==tenantContext||storage.tenantContext!==tenantContext)
    throw new Error('企业数据库与附件存储的上下文不匹配');
  storage.initialize();
  const db=database.open();
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const value=fn();db.exec('COMMIT');return value;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  const allowed=(u,customer)=>u.role==='admin'||!!customer&&u.customerIds.includes(customer);
  const authorize=(u,customer)=>{if(!allowed(u,customer))fail(403,'无该客户的权限');};
  const admin=u=>{if(u.role!=='admin')fail(403,'需要管理员权限');};
  const row=(u,kind,id)=>get('SELECT * FROM entities WHERE tenant=? AND kind=? AND id=?',u.tenant,kind,id);
  function requireRow(u,kind,id){
    const value=row(u,kind,id);
    if(!value) fail(404,'找不到业务记录');
    /* 乙方服务单位为企业级主数据，不属于单一客户；授权员工可读取基础信息 */
    if(kind!=='service-units') authorize(u,value.customer);
    return value;
  }
  const audit=(u,action,target)=>run('INSERT INTO audit(tenant,actor,action,target,at) VALUES(?,?,?,?,?)',u.tenant,u.id,action,target,new Date().toISOString());
  const signedContractStatus=new Set(['signed','effective','已签署','已生效']);
  function contractIsLocked(data){
    if(!data)return false;
    if(data.signedFileId||data.effectiveAt||data.contractVersionId)return true;
    return signedContractStatus.has(String(data.status||data.signStatus||''));
  }
  function partyConfirmed(side){
    return !!(side&&side.idOk&&side.faceOk&&(side.name||side.at));
  }
  function validateContractSeal(u,data,customer){
    if(!grant(u,'contract','submit'))fail(403,'正式签署归档需要合同提交权限（contract.submit），仅有编辑权限不能归档');
    authorize(u,customer);
    const mode=data.signMode;
    if(mode!=='online'&&mode!=='offline')fail(400,'请选择线上签署或线下签署','CONTRACT_SIGN_INVALID');
    if(!data.signedFileId)fail(400,'正式签署须上传合法签署文件','CONTRACT_SIGN_INVALID');
    const file=get('SELECT * FROM files WHERE tenant=? AND id=?',u.tenant,data.signedFileId);
    if(!file)fail(404,'找不到签署文件','CONTRACT_SIGN_INVALID');
    if(file.customer!==customer||!['application/pdf','image/png','image/jpeg'].includes(file.type))
      fail(409,'签署合同文件归属或格式不正确','CONTRACT_SIGN_INVALID');
    let bytes;
    try{bytes=storage.read(file.id);}
    catch{fail(409,'签署文件磁盘内容缺失，不能完成正式归档','CONTRACT_SIGN_INVALID');}
    if(!bytes||!bytes.length)fail(409,'签署文件为空，不能完成正式归档','CONTRACT_SIGN_INVALID');
    if(Number(file.bytes)&&bytes.length!==Number(file.bytes))
      fail(409,'签署文件大小与登记不一致','CONTRACT_SIGN_INVALID');
    const digest=hash(bytes);
    if(file.digest&&digest!==file.digest)
      fail(409,'签署文件内容摘要与登记不一致，文件可能被篡改','CONTRACT_SIGN_INVALID');
    if(mode==='online'){
      const verify=data.verify||data.signConfirm||{};
      if(!(partyConfirmed(verify.A)&&partyConfirmed(verify.B)))
        fail(400,'线上签署缺少双方确认信息','CONTRACT_SIGN_INVALID');
      data.onlineSignCapability='local-confirm-only';
      data.onlineSignNote='当前系统仅校验本机双方确认标记与正式文件，未接入第三方电子签约身份认证';
    }
    return file;
  }
  function bindFile(u,fileId){
    if(fileId)run("UPDATE files SET binding='bound' WHERE tenant=? AND id=? AND binding='pending'",u.tenant,fileId);
  }
  function snapshotText(...values){
    for(const value of values){
      if(value!=null&&String(value).trim()!=='') return String(value).trim();
    }
    return '';
  }
  function actorLabel(id){
    if(typeof id!=='string'||!id.trim()) return '未知';
    const user=get('SELECT username,display_name FROM users WHERE id=?',id);
    return user?(user.display_name||user.username):'未知';
  }
  function fileInfo(u,fileId){
    if(!fileId) return {fileId:null,status:'missing',label:'尚未归档',preview:false};
    const file=get('SELECT * FROM files WHERE tenant=? AND id=?',u.tenant,fileId);
    if(!file) return {fileId,status:'missing',label:'文件不存在',preview:false};
    if(file.customer) authorize(u,file.customer);
    let readable=true;
    try{if(!storage.read(file.id)?.length) readable=false;}catch{readable=false;}
    return {fileId:file.id,type:file.type,bytes:file.bytes,binding:file.binding,digest:file.digest,
      status:readable?'ready':'missing',preview:readable,
      label:readable?(file.binding==='bound'?'已归档':'已上传待绑定'):'文件已丢失'};
  }
  function collectFiles(u,data){
    const items=[];
    if(!data) return items;
    const push=(fileId,role)=>{if(fileId) items.push({role,...fileInfo(u,fileId)});};
    push(data.reportFileId,'勘察报告PDF');
    push(data.pdfFileId,'业务PDF');
    push(data.signedFileId,'合同签署文件');
    push(data.pdfId,'设施平面图PDF');
    push(data.fileId,'施工PDF');
    if(Array.isArray(data.photoFiles)) for(const photo of data.photoFiles) push(photo.fileId||photo.id,'勘察照片');
    if(Array.isArray(data.photoIds)) for(const photoId of data.photoIds) push(photoId,'巡查照片');
    const sig=data.signatures||{};
    for(const side of ['staff','client']) if(sig[side]?.fileId) push(sig[side].fileId,side==='staff'?'施工人员签名':'客户签名');
    if(data.attachments&&typeof data.attachments==='object'&&!Array.isArray(data.attachments))
      for(const [group,ids] of Object.entries(data.attachments))
        if(Array.isArray(ids)) for(const attachmentId of ids) push(attachmentId,'施工照片 '+group);
    return items;
  }
  function versionSnapshot(u,kind,id,version){
    if(!id) return {missing:true,reason:'历史来源未记录'};
    const current=row(u,kind,id);
    if(!current) return {missing:true,id,reason:'记录不存在或待核对'};
    authorize(u,current.customer);
    if(version==null||version==='') return {missing:true,id,reason:'历史来源未记录版本',currentVersion:current.version};
    const want=Number(version);
    if(!Number.isInteger(want)||want<1) return {missing:true,id,reason:'版本号无效'};
    if(current.version===want) return parse(current);
    const revKind=revisionKinds[kind]||(kind==='service-record'?'service-record':kind);
    const rev=get('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? AND version=?',u.tenant,revKind,id,want);
    if(!rev) return {missing:true,id,version:want,reason:'找不到该历史版本'};
    return {...JSON.parse(rev.data),id,version:rev.version,historical:true};
  }
  function recordSummary(u,kind,item){
    const files=collectFiles(u,item);
    const archived=files.some(file=>file.status==='ready');
    const missing=files.some(file=>file.status==='missing'&&file.fileId);
    return {
      id:item.id,kind,name:item.name||item.proj||item.no||null,no:item.no||item.name||null,
      version:item.version,status:item.status||(item.signedFileId?'signed':null),
      customerId:item.customerId||item.id,contractId:item.contractId||null,
      createdAt:item.createdAt||null,updatedAt:item.updatedAt||null,
      createdBy:item.createdBy||null,updatedBy:item.updatedBy||item.actor||null,
      actorName:actorLabel(item.updatedBy||item.actor||item.createdBy),
      fileStatus:missing?'文件缺失':archived?'已归档':files.length?'待归档':'尚未归档',
      files,historical:!!item.historical,
    };
  }
  function assertReportSources(u,customer,contractId,from,to,sources){
    if(!Array.isArray(sources)||!sources.length) return [];
    return sources.map(item=>{
      if(!item||!item.id) fail(400,'报告来源缺少施工记录','REPORT_SOURCE_INVALID');
      if(!Number.isInteger(Number(item.version))) fail(400,'报告来源必须指定施工版本','REPORT_SOURCE_VERSION_REQUIRED');
      const snap=versionSnapshot(u,'service-record',item.id,item.version);
      if(snap.missing) fail(409,snap.reason||'引用的施工记录不存在','REPORT_SOURCE_INVALID');
      const rec=row(u,'service-record',item.id);
      if(!rec||rec.customer!==customer) fail(409,'施工记录不属于当前客户','REPORT_SOURCE_CUSTOMER');
      const wo=row(u,'workorders',item.id);
      const woData=wo?parse(wo):{};
      if(wo&&wo.customer!==customer) fail(409,'工单不属于当前客户','REPORT_SOURCE_CUSTOMER');
      if(contractId&&woData.contractId&&woData.contractId!==contractId)
        fail(409,'施工记录不属于所选合同','REPORT_SOURCE_CONTRACT');
      const date=snap.details?.meta?.date||item.date||null;
      if(date&&(date<from||date>to)) fail(409,'施工日期不在报告时间范围','REPORT_SOURCE_RANGE');
      const file=fileInfo(u,snap.fileId);
      return {id:item.id,version:Number(item.version),fileId:snap.fileId||null,workorderId:item.workorderId||item.id,
        date,fileStatus:file.status,fileLabel:file.label,contractId:woData.contractId||null};
    });
  }
  function listCustomerKind(u,kind,customerId){
    return all('SELECT * FROM entities WHERE tenant=? AND kind=? AND customer=?',u.tenant,kind,customerId).map(parse);
  }
  function listScopedInspections(u,customerId,contractId){
    const workorders=all("SELECT * FROM entities WHERE tenant=? AND kind='workorders'",u.tenant)
      .filter(item=>allowed(u,item.customer))
      .map(parse)
      .filter(item=>!customerId||item.customerId===customerId)
      .filter(item=>!contractId||item.contractId===contractId);
    const byId=new Map(workorders.map(item=>[item.id,item]));
    if(!byId.size) return [];
    return all('SELECT workorder,facility,version,data FROM inspections WHERE tenant=?',u.tenant)
      .filter(item=>byId.has(item.workorder))
      .map(item=>{
        const data=JSON.parse(item.data);
        const wo=byId.get(item.workorder);
        return {
          id:item.workorder+'/'+item.facility,name:item.facility,no:wo.no||wo.name,version:item.version,
          status:data.status||null,customerId:wo.customerId,contractId:wo.contractId||null,
          workorderId:item.workorder,facilityId:item.facility,counts:data.counts||null,
          materials:data.materials||null,materialUnits:data.materialUnits||null,photoIds:data.photoIds||[],
          updatedAt:data.updatedAt||null,actor:data.actor||null,createdBy:data.actor||null,updatedBy:data.actor||null,
        };
      });
  }
  function buildCustomerArchive(u,customerId,filters={}){
    requireRow(u,'customers',customerId);
    const customer=parse(row(u,'customers',customerId));
    const unit=customer.serviceUnitId?parse(row(u,'service-units',customer.serviceUnitId)):null;
    const contractId=filters.contractId||'';
    const from=filters.from||'';
    const to=filters.to||'';
    const kindFilter=filters.kind||'';
    const statusFilter=filters.status||'';
    const inRange=value=>{
      if(!from&&!to) return true;
      if(!value) return false;
      if(from&&value<from) return false;
      if(to&&value>to) return false;
      return true;
    };
    const matchKind=kind=>!kindFilter||kindFilter===kind;
    const matchStatus=item=>!statusFilter||String(item.status||'')===statusFilter;
    const contracts=listCustomerKind(u,'contracts',customerId);
    const workorders=listCustomerKind(u,'workorders',customerId).filter(item=>!contractId||item.contractId===contractId);
    const services=all("SELECT * FROM entities WHERE tenant=? AND kind='service-record' AND customer=?",u.tenant,customerId).map(parse)
      .filter(item=>{
        const woRow=row(u,'workorders',item.id);
        const wo=workorders.find(row=>row.id===item.id)||(woRow?parse(woRow):{});
        if(contractId&&wo.contractId!==contractId) return false;
        return inRange(item.details?.meta?.date||wo.date);
      });
    const surveys=listCustomerKind(u,'surveys',customerId);
    const quotes=listCustomerKind(u,'quotes',customerId);
    const proposals=listCustomerKind(u,'proposals',customerId);
    const drawings=listCustomerKind(u,'drawings',customerId);
    const facilities=listCustomerKind(u,'facilities',customerId);
    const reports=listCustomerKind(u,'reports',customerId).filter(item=>!contractId||item.contractId===contractId)
      .filter(item=>inRange(item.to||item.from));
    const receivables=listCustomerKind(u,'receivables',customerId);
    const invoices=listCustomerKind(u,'invoices',customerId).filter(item=>!contractId||item.contractId===contractId);
    const payments=listCustomerKind(u,'payments',customerId).filter(item=>!contractId||item.contractId===contractId);
    const inspections=listScopedInspections(u,customerId,contractId);
    const locked=contracts.filter(item=>contractIsLocked(item));
    const done=workorders.filter(item=>item.status==='done');
    const lastService=services.map(item=>item.details?.meta?.date).filter(Boolean).sort().at(-1)||null;
    const modules={
      customer:recordSummary(u,'customers',customer),
      unit:unit?{id:unit.id,name:unit.name,qualificationNo:unit.qualificationNo,contact:unit.contact,phone:unit.phone,status:unit.status||null}
        :{missing:true,reason:customer.serviceUnitPendingReview?'乙方待核对':'未关联正式乙方'},
      surveys:matchKind('surveys')?surveys.filter(matchStatus).map(item=>recordSummary(u,'surveys',item)):[],
      quotes:matchKind('quotes')?quotes.filter(matchStatus).map(item=>recordSummary(u,'quotes',item)):[],
      proposals:matchKind('proposals')?proposals.filter(matchStatus).map(item=>recordSummary(u,'proposals',item)):[],
      contracts:matchKind('contracts')?contracts.filter(item=>!contractId||item.id===contractId).filter(matchStatus).map(item=>recordSummary(u,'contracts',item)):[],
      workorders:matchKind('workorders')?workorders.filter(item=>inRange(item.date)).filter(matchStatus).map(item=>recordSummary(u,'workorders',item)):[],
      drawings:matchKind('drawings')?drawings.filter(matchStatus).map(item=>recordSummary(u,'drawings',item)):[],
      facilities:matchKind('facilities')?facilities.map(item=>recordSummary(u,'facilities',item)):[],
      services:matchKind('services')||matchKind('service-record')?services.map(item=>recordSummary(u,'service-record',item)):[],
      inspections:matchKind('inspections')?inspections.filter(matchStatus).map(item=>recordSummary(u,'inspections',item)):[],
      reports:matchKind('reports')?reports.filter(matchStatus).map(item=>recordSummary(u,'reports',item)):[],
      receivables:matchKind('receivables')||matchKind('invoice')?receivables.map(item=>recordSummary(u,'receivables',item)):[],
      invoices:matchKind('invoices')||matchKind('invoice')||matchKind('receivables')?invoices.map(item=>recordSummary(u,'invoices',item)):[],
      payments:matchKind('payments')||matchKind('invoice')||matchKind('receivables')?payments.map(item=>recordSummary(u,'payments',item)):[],
    };
    return finance.filterArchive(u,{
      customer:{id:customer.id,name:customer.name,addr:customer.addr||null,contact:customer.contact||null,
        serviceUnitId:customer.serviceUnitId||null,serviceUnitName:unit?.name||customer.serviceUnitName||null,
        serviceUnitPendingReview:!!customer.serviceUnitPendingReview},
      summary:{
        contracts:locked.length,workorders:workorders.length,done:done.length,open:workorders.length-done.length,
        facilities:facilities.filter(usableFacility).length,lastService,reports:reports.filter(item=>item.status!=='draft').length,
      },
      modules,
    },{contractId});
  }
  function buildContractTrace(u,id){
    const contract=parse(requireRow(u,'contracts',id));
    const customer=parse(requireRow(u,'customers',contract.customerId||requireRow(u,'contracts',id).customer));
    const unitSnap=contract.serviceUnitId?parse(row(u,'service-units',contract.serviceUnitId)||{data:'{}'}):null;
    const survey=versionSnapshot(u,'surveys',contract.surveyId,contract.surveyVersion);
    const quote=versionSnapshot(u,'quotes',contract.quoteId,contract.quoteVersion);
    const proposal=versionSnapshot(u,'proposals',contract.proposalId,contract.proposalVersion);
    const trace={
      contract:recordSummary(u,'contracts',contract),
      customer:{id:customer.id,name:customer.name,snapshot:{name:contract.partyA?.name||customer.name,addr:contract.partyA?.addr||customer.addr||null}},
      unit:{
        id:contract.serviceUnitId||null,
        snapshot:{
          name:contract.serviceUnitNameSnapshot||contract.partyB?.name||null,
          license:contract.serviceUnitLicenseSnapshot||contract.partyB?.license||null,
          addr:contract.serviceUnitAddrSnapshot||contract.partyB?.addr||null,
          contact:contract.serviceUnitContactSnapshot||contract.partyB?.contact||null,
          phone:contract.serviceUnitPhoneSnapshot||contract.partyB?.phone||null,
        },
        current:unitSnap?{id:unitSnap.id,name:unitSnap.name,version:unitSnap.version}:null,
        missing:!contract.serviceUnitId,
        reason:!contract.serviceUnitId?(contract.serviceUnitPendingReview?'乙方待核对':'历史来源未记录'):null,
      },
      survey:{id:contract.surveyId||null,version:contract.surveyVersion??null,missing:!!survey.missing,reason:survey.reason||null,
        record:survey.missing?null:recordSummary(u,'surveys',survey),files:survey.missing?[]:collectFiles(u,survey)},
      quote:{id:contract.quoteId||null,version:contract.quoteVersion??null,missing:!!quote.missing,reason:quote.reason||null,
        record:quote.missing?null:recordSummary(u,'quotes',quote),files:quote.missing?[]:collectFiles(u,quote)},
      proposal:{id:contract.proposalId||null,version:contract.proposalVersion??null,missing:!!proposal.missing,reason:proposal.reason||null,
        record:proposal.missing?null:recordSummary(u,'proposals',proposal),files:proposal.missing?[]:collectFiles(u,proposal)},
      signedFile:fileInfo(u,contract.signedFileId),
      contractVersionId:contract.contractVersionId||null,
    };
    if(u.role!=='admin'&&!grant(u,'quote')){
      trace.quote={id:trace.quote?.id||null,version:trace.quote?.version??null,missing:true,reason:'无报价模块权限',record:null,files:[]};
    }
    if(u.role!=='admin'&&!grant(u,'contract')&&!grant(u,'invoice')){
      trace.signedFile={fileId:null,status:'hidden',label:'合同附件受权限保护',preview:false};
    }
    return trace;
  }
  function buildWorkorderTrace(u,id){
    const wo=parse(requireRow(u,'workorders',id));
    const contract=wo.contractId?parse(requireRow(u,'contracts',wo.contractId)):null;
    const archiveRow=row(u,'service-record',id);
    const archive=archiveRow?parse(archiveRow):null;
    const tasks=inspectionList(u,requireRow(u,'workorders',id));
    const history=all("SELECT version,data FROM revisions WHERE tenant=? AND kind='service-record' AND object=? ORDER BY version DESC",u.tenant,id)
      .map(item=>{const data=JSON.parse(item.data);return {version:item.version,fileId:data.fileId||null,updatedAt:data.updatedAt,reason:data.reason||null,file:fileInfo(u,data.fileId)};});
    const chems=archive?.details?.chems||[];
    const materials=tasks.flatMap(task=>{
      const result=task.result||{};
      return Object.entries(result.materials||{}).map(([key,qty])=>({facilityId:task.facilityId,key,qty,unit:result.materialUnits?.[key]||(key==='bait'?'g':null)}));
    });
    return {
      workorder:recordSummary(u,'workorders',wo),
      customerId:wo.customerId,contractId:wo.contractId,contractVersionId:wo.contractVersionId||null,
      plannedDate:wo.date||null,actualDate:archive?.details?.meta?.date||null,
      tasks:tasks.map(task=>({facilityId:task.facilityId,code:task.facility?.code||task.facility?.name,type:task.facility?.type,
        version:task.version,status:task.result?.status||null,counts:task.result?.counts||null,materials:task.result?.materials||null,
        materialUnits:task.result?.materialUnits||null})),
      archive:archive?{...recordSummary(u,'service-record',archive),currentFile:fileInfo(u,archive.fileId),signatures:archive.signatures||null,chems}:null,
      history,materials,
    };
  }
  function buildReportTrace(u,id){
    const report=parse(requireRow(u,'reports',id));
    const sources=(report.sources||[]).map(item=>{
      const snap=versionSnapshot(u,'service-record',item.id,item.version);
      return {...item,missing:!!snap.missing,reason:snap.reason||null,
        file:snap.missing?{status:'missing',label:snap.reason||'历史来源未记录'}:fileInfo(u,snap.fileId||item.fileId)};
    });
    const history=all("SELECT version,data FROM revisions WHERE tenant=? AND kind='report' AND object=? ORDER BY version DESC",u.tenant,id)
      .map(item=>{const data=JSON.parse(item.data);return {version:item.version,updatedAt:data.updatedAt,updatedBy:data.updatedBy,pdfFileId:data.pdfFileId||null};});
    return {report:recordSummary(u,'reports',report),from:report.from,to:report.to,contractId:report.contractId||null,
      stats:report.stats||{},sources,pdf:fileInfo(u,report.pdfFileId),history};
  }
  const timelineLabels={
    'customers.save':'客户档案保存','surveys.save':'勘察正式保存','quotes.save':'报价正式保存','proposals.save':'技术方案正式保存',
    'contracts.save':'合同保存','workorders.save':'工单生成','drawings.save':'图纸发布','facilities.save':'设施保存',
    'reports.save':'服务报告生成','inspection.save':'巡查保存','tasks.initialize':'应检设施初始化',
    'service.complete':'施工正式完成','service.revise':'历史施工修订','drawings.delete':'图纸删除',
    'file.upload':'文件上传','invoices.save':'登记发票','invoices.void':'作废发票',
    'payments.save':'登记回款','payments.reverse':'冲销回款','legacy.guard':'迁移前备份','legacy.commit':'历史数据正式导入',
  };
  function buildTimeline(u,customerId){
    const scope=customerId?new Set([requireRow(u,'customers',customerId).id]):null;
    if(scope){
      for(const item of all('SELECT id FROM entities WHERE tenant=? AND customer=?',u.tenant,customerId)) scope.add(item.id);
    }
    const rows=all('SELECT * FROM audit WHERE tenant=? ORDER BY at DESC LIMIT 500',u.tenant);
    const events=[];
    for(const entry of rows){
      let target=entry.target,customer=null,object=null;
      try{const parsed=JSON.parse(entry.target);if(Array.isArray(parsed)) target=parsed[0];}catch{}
      const entity=get('SELECT kind,customer,id FROM entities WHERE tenant=? AND id=?',u.tenant,target);
      if(entity){customer=entity.customer;object=entity;}
      else{
        const file=get('SELECT customer FROM files WHERE tenant=? AND id=?',u.tenant,target);
        if(file) customer=file.customer;
      }
      const system=!entity&&!customer&&!/^(customers|surveys|quotes|proposals|contracts|workorders|drawings|facilities|reports|inspection|tasks|service)\./.test(entry.action);
      if(u.role!=='admin'&&system) continue;
      if(scope&&!system&&!(scope.has(target)||(customer&&scope.has(customer)))) continue;
      if(u.role!=='admin'&&customer&&!allowed(u,customer)) continue;
      if(u.role!=='admin'&&(entry.action.startsWith('invoices.')||entry.action.startsWith('payments.'))&&!grant(u,'invoice')&&!grant(u,'operations')) continue;
      if(u.role!=='admin'&&entry.action==='quotes.save'&&!grant(u,'quote')) continue;
      const data=entity?parse(row(u,entity.kind,entity.id)):null;
      events.push({
        at:entry.at,actor:entry.actor,actorName:actorLabel(entry.actor),action:entry.action,
        label:timelineLabels[entry.action]||entry.action,target,kind:entity?.kind||null,
        customerId:customer||null,version:data?.version||null,result:data?.status||data?.name||data?.no||null,
      });
    }
    return events.slice(0,200);
  }
  function buildHistoryIndex(u,{kind,customerId,contractId,status}={}){
    if(customerId) requireRow(u,'customers',customerId);
    const rows=[];
    if(!kind||kind==='inspections'){
      for(const record of listScopedInspections(u,customerId,contractId).filter(item=>!status||String(item.status||'')===status)){
        rows.push({...recordSummary(u,'inspections',record),current:true});
        const history=all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version DESC',
          u.tenant,'inspection',JSON.stringify([record.workorderId,record.facilityId]));
        for(const rev of history){
          const data={...JSON.parse(rev.data),id:record.id,version:rev.version,historical:true,
            customerId:record.customerId,contractId:record.contractId,name:record.name,no:record.no,
            workorderId:record.workorderId,facilityId:record.facilityId};
          rows.push({...recordSummary(u,'inspections',data),current:false});
        }
      }
      if(kind==='inspections') return rows;
    }
    const kindsToScan=kind? [kind]:['surveys','quotes','proposals','contracts','drawings','workorders','reports','service-record','invoices','payments'];
    for(const itemKind of kindsToScan){
      if(u.role!=='admin'&&itemKind==='quotes'&&!grant(u,'quote')) continue;
      if(u.role!=='admin'&&(itemKind==='invoices'||itemKind==='payments'||itemKind==='receivables')&&!grant(u,'invoice')&&!grant(u,'operations')) continue;
      const tableKind=itemKind==='services'?'service-record':itemKind;
      const records=all('SELECT * FROM entities WHERE tenant=? AND kind=?'+(customerId?' AND customer=?':''),u.tenant,tableKind,...(customerId?[customerId]:[]))
        .filter(item=>allowed(u,item.customer)).map(parse)
        .filter(item=>!contractId||item.contractId===contractId||item.id===contractId)
        .filter(item=>!status||String(item.status||'')===status);
      for(const record of records){
        rows.push({...recordSummary(u,tableKind,record),current:true});
        const revKind=revisionKinds[tableKind]||(tableKind==='service-record'?'service-record':tableKind);
        const history=all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version DESC',u.tenant,revKind,record.id);
        for(const rev of history){
          const data={...JSON.parse(rev.data),id:record.id,version:rev.version,historical:true,customerId:record.customerId,contractId:record.contractId};
          rows.push({...recordSummary(u,tableKind,data),current:false});
        }
      }
    }
    return rows;
  }
  function assertContractUpstream(u,kind,id,customer,label){
    if(id==null||id==='') return null;
    const record=row(u,kind,id);
    if(!record) fail(400,label+'不存在，不能作为正式关联','INVALID_UPSTREAM_ID');
    authorize(u,record.customer);
    if(record.customer!==customer) fail(409,label+'不属于当前客户','UPSTREAM_CUSTOMER_MISMATCH');
    return record;
  }
  function resolveUpstream(u,kind,data,idKey,verKey,customer,label){
    const id=data[idKey];
    if(id==null||id===''){
      data[idKey]=null;
      data[verKey]=null;
      return null;
    }
    if(data[verKey]==null||data[verKey]==='')
      fail(400,label+'须提交有效版本号，不能自动使用最新版本','UPSTREAM_VERSION_REQUIRED');
    const version=Number(data[verKey]);
    if(!Number.isInteger(version)||version<1)
      fail(400,label+'须提交有效版本号','UPSTREAM_VERSION_REQUIRED');
    const record=assertContractUpstream(u,kind,id,customer,label);
    let snapshot;
    if(version===record.version) snapshot=parse(record);
    else{
      const rev=get('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? AND version=?',
        u.tenant,revisionKinds[kind],id,version);
      if(!rev) fail(409,label+'版本与正式档案不一致','UPSTREAM_VERSION_MISMATCH');
      snapshot={...JSON.parse(rev.data),id,version:rev.version,historical:true};
    }
    data[verKey]=version;
    return snapshot;
  }
  function assertUsableUpstream(snapshot,label,formal){
    if(!snapshot||!formal) return snapshot;
    const status=String(snapshot.status||'formal');
    if(status==='draft'||status==='pending-review'||status==='legacy-pending'||snapshot.pendingReview||snapshot.serviceUnitPendingReview&&snapshot.kind==='pending')
      fail(409,label+'草稿或待核对记录不能作为正式来源','UPSTREAM_NOT_FORMAL');
    if(status!=='formal'&&status!=='ok'&&status!=='signed'&&status!=='done')
      fail(409,label+'当前版本不是可引用的正式记录','UPSTREAM_NOT_FORMAL');
    if(snapshot.formalReady===false)
      fail(409,label+'未就绪，不能作为正式来源','UPSTREAM_NOT_FORMAL');
    if(Array.isArray(snapshot.freqBlockers)&&snapshot.freqBlockers.length)
      fail(409,label+'存在非法频次，不能作为正式来源','UPSTREAM_NOT_FORMAL');
    return snapshot;
  }
  function canonicalize(value){
    if(Array.isArray(value)) return value.map(canonicalize);
    if(value&&typeof value==='object'){
      const skip=new Set(['updatedAt','createdAt','createdBy','updatedBy','actorName','duplicateNameWarning','historical','__testFailGrant']);
      const out={};
      for(const key of Object.keys(value).sort()){
        if(skip.has(key)) continue;
        out[key]=canonicalize(value[key]);
      }
      return out;
    }
    return value;
  }
  function sharedRecordDigest(kind,data){
    return hash(JSON.stringify(canonicalize({
      kind,customerId:data.customerId||null,sourceId:data.sourceId||null,status:data.status||null,
      name:data.name||data.proj||null,date:data.date||null,siteType:data.siteType||data.site||null,
      areaSqm:data.areaSqm??data.area??null,areas:data.areas||null,devices:data.devices||null,
      records:data.records||null,custom:data.custom||null,followups:data.followups||null,quicks:data.quicks||null,
      meta:data.meta||null,surveyId:data.surveyId||null,surveyVersion:data.surveyVersion??null,
      quoteId:data.quoteId||null,quoteVersion:data.quoteVersion??null,
      freq:data.freq??null,pts:data.pts??null,cost:data.cost??null,finalP:data.finalP??null,
      dead:data.dead??null,fair:data.fair??null,best:data.best??null,data:data.data||null,
      html:data.html||null,no:data.no||null,formalReady:data.formalReady??null,freqBlockers:data.freqBlockers||null,
      photoFiles:data.photoFiles||null,reportFileId:data.reportFileId||null,pdfFileId:data.pdfFileId||null,
      signatures:data.signatures||null,
    })));
  }
  function assertOfficialFile(u,fileId,customer,{types=['application/pdf']}={}){
    if(!fileId) fail(400,'缺少文件','INVALID_FILE');
    const file=get('SELECT * FROM files WHERE tenant=? AND id=?',u.tenant,fileId);
    if(!file) fail(400,'文件不存在','INVALID_FILE');
    authorize(u,file.customer);
    if(file.customer!==customer) fail(409,'文件不属于当前客户','FILE_CUSTOMER_MISMATCH');
    if(!types.includes(file.type)) fail(400,'文件类型不适用','INVALID_FILE_TYPE');
    let bytes;
    try{bytes=storage.read(file.id);}
    catch{fail(409,'文件已丢失','FILE_MISSING');}
    if(!bytes||!bytes.length) fail(409,'文件已丢失','FILE_MISSING');
    const digest=hash(bytes);
    if(file.digest&&digest!==file.digest) fail(409,'文件摘要与登记不一致','FILE_TAMPERED');
    return {id:file.id,digest,type:file.type,bytes:bytes.length,customer:file.customer};
  }
  const finance=createFinance({get,all,run,parse,row,requireRow,authorize,allowed,grant,fail,audit,bindFile,assertOfficialFile});
  function assertNonNegative(value,label){
    if(value==null||value==='') return;
    const n=Number(value);
    if(!Number.isFinite(n)||n<0) fail(400,label+'无效，不能正式保存','QUOTE_VALUE_INVALID');
  }
  function assertFormalQuote(data){
    if(data.status==='draft') return;
    const freq=data.freq==null||data.freq===''?null:Number(data.freq);
    if(freq==null||!Number.isFinite(freq)||freq<0) fail(400,'年服务频次无效，不能正式保存','QUOTE_FREQ_INVALID');
    if(data.formalReady===false) fail(409,'未就绪的报价不能正式保存','QUOTE_NOT_READY');
    if(Array.isArray(data.freqBlockers)&&data.freqBlockers.length)
      fail(409,'存在非法设备年检查次数，不能正式保存','QUOTE_FREQ_BLOCKED');
    const payload=data.data||{};
    const eqRows=payload.eqRows||data.eqRows||[];
    for(const row of eqRows){
      if(row.qty==null||row.qty==='') continue;
      const qty=Number(row.qty);
      if(!Number.isFinite(qty)||qty<0) fail(400,'设施数量无效','QUOTE_QTY_INVALID');
    }
    const calc=QuoteEquipmentFreq.equipmentServiceHours(eqRows,freq);
    if(calc.hasBlockingErrors) fail(409,'设备年检查次数校验失败，不能正式保存','QUOTE_FREQ_BLOCKED',calc.blockers);
    for(const row of payload.freqRows||[]) assertNonNegative(row.times,'区域检查频次');
    for(const row of payload.consRows||[]){
      assertNonNegative(row.qty,'物料数量');
      assertNonNegative(row.times,'物料频次');
    }
    for(const value of Object.values(payload.dg||{})){
      if(value&&typeof value==='object'){
        assertNonNegative(value.qty,'药剂数量');
        assertNonNegative(value.times,'药剂频次');
        assertNonNegative(value.price,'药剂单价');
      }else assertNonNegative(value,'药剂数量');
    }
    for(const key of ['cost','finalP','dead','fair','best','area','pts','target']){
      if(data[key]==null||data[key]==='') continue;
      const value=Number(data[key]);
      if(!Number.isFinite(value)||value<0) fail(400,'报价金额或数量无效','QUOTE_VALUE_INVALID');
    }
    data.freq=freq;
    data.formalReady=true;
  }
  function attachRecordFile(u,kind,id,payload){
    const current=requireRow(u,kind,id);
    const parsed=parse(current);
    const field=kind==='surveys'?'reportFileId':'pdfFileId';
    if(payload.field&&payload.field!==field) fail(400,'文件字段与业务类型不匹配','INVALID_FILE');
    const file=assertOfficialFile(u,payload.fileId,current.customer,{types:['application/pdf']});
    if(parsed[field]===file.id&&parsed[field+'Digest']===file.digest){
      bindFile(u,file.id);
      return parsed;
    }
    parsed[field]=file.id;
    parsed[field+'Digest']=file.digest;
    parsed[field+'Version']=current.version;
    parsed[field+'BoundAt']=new Date().toISOString();
    parsed[field+'BoundBy']=u.id;
    bindFile(u,file.id);
    const {id:recordId,version,...body}=parsed;
    run('UPDATE entities SET data=? WHERE tenant=? AND kind=? AND id=?',JSON.stringify({...body,id:recordId}),u.tenant,kind,id);
    audit(u,kind+'.file',id);
    return parse(row(u,kind,id));
  }
  function assertUpstreamChain(u,kind,data,surveySnap,quoteSnap,proposalSnap){
    if(data.status==='draft') return;
    const confirmed=data.chainOverrideConfirmed===true&&String(data.chainOverrideReason||'').trim();
    const mismatch=(message,details)=>{
      if(confirmed){
        data.chainOverrideAt=new Date().toISOString();
        data.chainOverrideBy=u.id;
        return;
      }
      fail(409,message,'UPSTREAM_CHAIN_MISMATCH',details);
    };
    if(quoteSnap&&data.surveyId&&quoteSnap.surveyId&&(quoteSnap.surveyId!==data.surveyId||Number(quoteSnap.surveyVersion)!==Number(data.surveyVersion)))
      mismatch('报价引用的勘察版本与当前选择的勘察版本不一致',{
        surveyId:data.surveyId,surveyVersion:data.surveyVersion,
        quoteId:data.quoteId,quoteSurveyId:quoteSnap.surveyId,quoteSurveyVersion:quoteSnap.surveyVersion,
      });
    if(proposalSnap){
      if(data.surveyId&&proposalSnap.surveyId&&(proposalSnap.surveyId!==data.surveyId||Number(proposalSnap.surveyVersion)!==Number(data.surveyVersion)))
        mismatch('技术方案引用的勘察版本与当前选择的勘察版本不一致',{
          surveyId:data.surveyId,surveyVersion:data.surveyVersion,
          proposalId:data.proposalId,proposalSurveyId:proposalSnap.surveyId,proposalSurveyVersion:proposalSnap.surveyVersion,
        });
      if(data.quoteId&&proposalSnap.quoteId&&(proposalSnap.quoteId!==data.quoteId||Number(proposalSnap.quoteVersion)!==Number(data.quoteVersion)))
        mismatch('技术方案引用的报价版本与当前选择的报价版本不一致',{
          quoteId:data.quoteId,quoteVersion:data.quoteVersion,
          proposalId:data.proposalId,proposalQuoteId:proposalSnap.quoteId,proposalQuoteVersion:proposalSnap.quoteVersion,
        });
    }
  }
  function confirmServiceUnitForSeal(u,data){
    if(!data.serviceUnitId)
      fail(409,'新合同正式签署必须选择合法有效的乙方服务单位','SERVICE_UNIT_REQUIRED');
    const unitRow=row(u,'service-units',data.serviceUnitId);
    if(!unitRow) fail(400,'合同关联的乙方服务单位不存在','INVALID_SERVICE_UNIT');
    const unitData=parse(unitRow);
    const disabled=unitData.enabled===false||unitData.status==='disabled'||unitData.status==='inactive';
    if(disabled) fail(409,'乙方服务单位已停用，不能用于新合同签署','SERVICE_UNIT_DISABLED');
    if(!Number.isInteger(data.serviceUnitVersion))
      fail(400,'正式签署须提交打开合同时确认的乙方档案版本','SERVICE_UNIT_VERSION_REQUIRED');
    if(Number(data.serviceUnitVersion)!==unitRow.version)
      fail(409,'正式乙方档案已更新，请重新核对乙方信息并重新生成签署文件','SERVICE_UNIT_STALE');
    const official={
      name:snapshotText(unitData.name),
      license:snapshotText(unitData.qualificationNo),
      addr:snapshotText(unitData.addr,unitData.address),
      contact:snapshotText(unitData.contact),
      phone:snapshotText(unitData.phone),
    };
    const submitted={
      name:snapshotText(data.serviceUnitNameSnapshot,data.serviceUnitName,data.partyB?.name),
      license:snapshotText(data.serviceUnitLicenseSnapshot,data.partyB?.license),
      addr:snapshotText(data.serviceUnitAddrSnapshot,data.partyB?.addr),
      contact:snapshotText(data.serviceUnitContactSnapshot,data.partyB?.contact),
      phone:snapshotText(data.serviceUnitPhoneSnapshot,data.partyB?.phone),
    };
    const labels={name:'名称',license:'资质',addr:'地址',contact:'联系人',phone:'联系电话'};
    for(const key of Object.keys(labels)){
      if(submitted[key]!==official[key])
        fail(409,'合同乙方'+labels[key]+'与正式档案不一致，请重新确认并重新生成签署文件','SERVICE_UNIT_SNAPSHOT_MISMATCH');
    }
    data.serviceUnitVersion=unitRow.version;
    data.serviceUnitPendingReview=false;
    data.partyB={...(data.partyB||{}),name:official.name,license:official.license,addr:official.addr,contact:official.contact,phone:official.phone};
    return official;
  }
  function customerRequestDigest(data){
    const fields=['name','short','contact','phone','addr','site','sqm','points','freq','taxNo','note','serviceUnitId'];
    const normalized={};
    for(const key of fields){
      let value=data[key];
      if(typeof value==='string')value=value.trim();
      if(value===undefined||value===null||value==='')continue;
      normalized[key]=value;
    }
    normalized.name=String(data.name||'').trim();
    return hash(JSON.stringify(normalized));
  }
  function writeEntity(u,kind,id,data){
    const previous=row(u,kind,id);
    if(previous&&(!Number.isInteger(Number(data.version))||Number(data.version)!==previous.version))
      fail(409,'记录版本已更新','VERSION_CONFLICT');
    const parent=parents[kind];
    const customer=kind==='customers'?id:parent?requireRow(u,parent[1],data[parent[0]]).customer:
      data.customerId?requireRow(u,'customers',data.customerId).id:'';
    if(previous&&previous.customer!==customer) fail(409,'业务归属不可修改');
    if(customer&&kind!=='customers'&&kind!=='service-units')authorize(u,customer);
    const previousData=parse(previous);
    if(kind==='customers'){
      delete data.createdBy;delete data.updatedBy;delete data.idempotencyKey;delete data.duplicateNameWarning;
      data.name=String(data.name||'').trim();
      if(!data.name)fail(400,'请填写客户名称');
      const emailList=value=>{
        const source=Array.isArray(value)?value:String(value??'').split(/[,;\n]+/);
        const emails=[];
        for(const item of source){
          const email=String(item||'').trim().toLowerCase();
          if(!email)continue;
          if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'邮箱格式不正确：'+email);
          if(!emails.includes(email))emails.push(email);
        }
        if(emails.length>20)fail(400,'邮箱数量过多');
        return emails;
      };
      if(Object.hasOwn(data,'email')||Object.hasOwn(data,'otherEmails')||Object.hasOwn(data,'ccEmails')){
        const primary=emailList(data.email);
        data.email=primary[0]||'';
        data.otherEmails=emailList(data.otherEmails).filter(item=>item!==data.email);
        data.ccEmails=emailList(data.ccEmails);
      }else if(previousData){
        data.email=previousData.email||'';
        data.otherEmails=previousData.otherEmails||[];
        data.ccEmails=previousData.ccEmails||[];
      }
      if(!previous){data.createdBy=u.id;data.createdAt=new Date().toISOString();}
      else{
        if(previousData.createdBy)data.createdBy=previousData.createdBy;
        if(previousData.createdAt)data.createdAt=previousData.createdAt;
      }
      data.updatedBy=u.id;
      if(Object.hasOwn(data,'serviceUnitId')){
        const unitId=data.serviceUnitId==null||data.serviceUnitId===''?null:String(data.serviceUnitId);
        data.serviceUnitId=unitId;
        if(unitId){
          const unitRow=row(u,'service-units',unitId);
          if(!unitRow)fail(400,'关联的乙方服务单位不存在或无权访问','INVALID_SERVICE_UNIT');
          const unitData=parse(unitRow);
          const disabled=unitData.enabled===false||unitData.status==='disabled'||unitData.status==='inactive';
          if(disabled&&(!previous||(previousData.serviceUnitId||null)!==unitId))
            fail(409,'该乙方服务单位已停用，不能用于新的客户关联','SERVICE_UNIT_DISABLED');
          data.serviceUnitName=unitData.name||null;
          data.serviceUnitQualificationNo=unitData.qualificationNo||null;
        }else{
          /* 无正式 ID：保留客户端/历史名称，禁止按名称自动匹配正式乙方 */
          if(!Object.hasOwn(data,'serviceUnitName')&&previousData?.serviceUnitName)
            data.serviceUnitName=previousData.serviceUnitName;
          if(!Object.hasOwn(data,'serviceUnitQualificationNo')&&previousData?.serviceUnitQualificationNo)
            data.serviceUnitQualificationNo=previousData.serviceUnitQualificationNo;
        }
      }
      /* 历史仅有乙方名称、无 serviceUnitId：标记待核对，禁止按名称自动匹配 */
      if(!data.serviceUnitId&&(data.serviceUnitName||data.bName||previousData?.serviceUnitName||previousData?.bName))
        data.serviceUnitPendingReview=true;
      else if(data.serviceUnitId) data.serviceUnitPendingReview=false;
    }
    if(kind==='service-units'){
      delete data.createdBy;delete data.updatedBy;delete data.__unitDigest;
      data.name=String(data.name||data.company||'').trim();
      data.addr=String(data.addr||data.address||'').trim();
      if(!data.name||!data.addr)fail(400,'请填写单位全称和地址');
      data.qualificationNo=String(data.qualificationNo||data.license||'').trim();
      data.contact=String(data.contact||'').trim();
      data.phone=String(data.phone||'').trim();
      data.legalRepresentative=String(data.legalRepresentative||data.legal||'').trim();
      data.remark=String(data.remark||data.note||'').trim();
      data.short=String(data.short||'').trim();
      if(Object.hasOwn(data,'enabled')) data.enabled=!!data.enabled;
      else if(Object.hasOwn(data,'status'))
        data.enabled=!(data.status==='disabled'||data.status==='inactive'||data.status==='停用');
      else data.enabled=previous?previousData.enabled!==false:true;
      data.status=data.enabled?'active':'disabled';
      if(!previous){data.createdBy=u.id;data.createdAt=new Date().toISOString();}
      else{
        if(previousData.createdBy)data.createdBy=previousData.createdBy;
        if(previousData.createdAt)data.createdAt=previousData.createdAt;
        run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'service-unit',id,previous.version,previous.data);
      }
      data.updatedBy=u.id;
      /* 名称仅展示，不作为唯一身份；允许同名乙方并存 */
    }
    if(['surveys','quotes','proposals'].includes(kind)){
      if(!customer) fail(400,'必须关联客户');
      data.customerId=customer;
      if(data.photos){
        const bags=data.photos;
        const count=Array.isArray(bags)?bags.length:Object.values(bags||{}).reduce((n,item)=>n+(Array.isArray(item)?item.length:item?1:0),0);
        if(data.photoCount==null) data.photoCount=count;
        delete data.photos;
      }
      if(data.serviceUnitId){
        const unitRow=row(u,'service-units',data.serviceUnitId);
        if(!unitRow) fail(400,'关联的乙方服务单位不存在','INVALID_SERVICE_UNIT');
      }else data.serviceUnitId=data.serviceUnitId||null;
      if(previousData){
        if((kind==='quotes'||kind==='proposals')&&!Object.hasOwn(data,'surveyId')){
          data.surveyId=previousData.surveyId;
          if(!Object.hasOwn(data,'surveyVersion')) data.surveyVersion=previousData.surveyVersion;
        }
        if(kind==='proposals'&&!Object.hasOwn(data,'quoteId')){
          data.quoteId=previousData.quoteId;
          if(!Object.hasOwn(data,'quoteVersion')) data.quoteVersion=previousData.quoteVersion;
        }
        if(!data.reportFileId&&previousData.reportFileId) data.reportFileId=previousData.reportFileId;
        if(!data.pdfFileId&&previousData.pdfFileId) data.pdfFileId=previousData.pdfFileId;
        if((!Array.isArray(data.photoFiles)||!data.photoFiles.length)&&previousData.photoFiles) data.photoFiles=previousData.photoFiles;
      }
      const formal=data.status!=='draft';
      let surveySnap=null,quoteSnap=null;
      if(kind==='quotes'||kind==='proposals')
        surveySnap=assertUsableUpstream(resolveUpstream(u,'surveys',data,'surveyId','surveyVersion',customer,'勘察记录'),'勘察记录',formal);
      if(kind==='proposals')
        quoteSnap=assertUsableUpstream(resolveUpstream(u,'quotes',data,'quoteId','quoteVersion',customer,'报价记录'),'报价记录',formal);
      if(kind==='quotes') assertFormalQuote(data);
      if(kind==='proposals') assertUpstreamChain(u,kind,data,surveySnap,quoteSnap,null);
      data.status=data.status==='draft'?'draft':'formal';
      if(Array.isArray(data.photoFiles)&&data.photoFiles.length){
        const files=[];
        for(const item of data.photoFiles){
          if(!item?.fileId) fail(400,'勘察照片缺少文件ID','INVALID_FILE');
          const file=assertOfficialFile(u,item.fileId,customer,{types:['image/jpeg','image/png']});
          files.push({
            fileId:file.id,digest:file.digest,itemId:item.itemId||null,area:item.area||null,
            index:item.index??null,takenAt:item.takenAt||null,takenBy:item.takenBy||u.id,
            note:item.note||'',type:file.type,
          });
          bindFile(u,file.id);
        }
        data.photoFiles=files;
        data.photoCount=files.length;
      }else if(!Array.isArray(data.photoFiles)) data.photoFiles=previousData?.photoFiles||[];
      if(kind==='surveys'){
        if(Array.isArray(data.signatures)){
          const signatures=[];
          for(const item of data.signatures){
            if(!item?.fileId) continue;
            const file=assertOfficialFile(u,item.fileId,customer,{types:['image/jpeg','image/png']});
            bindFile(u,file.id);
            signatures.push({
              role:String(item.role||'').slice(0,40),name:String(item.name||'').slice(0,80),
              at:typeof item.at==='string'?item.at.slice(0,40):null,fileId:file.id,digest:file.digest,
            });
          }
          data.signatures=signatures;
        }else data.signatures=previousData?.signatures||[];
      }
      const fileField=kind==='surveys'?'reportFileId':'pdfFileId';
      if(data[fileField]){
        const file=assertOfficialFile(u,data[fileField],customer);
        data[fileField+'Digest']=file.digest;
      }
      if(!previous){
        data.createdBy=u.id;
        data.createdAt=new Date().toISOString();
      }else{
        if(previousData.createdBy) data.createdBy=previousData.createdBy;
        if(previousData.createdAt) data.createdAt=previousData.createdAt;
        run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,revisionKinds[kind],id,previous.version,previous.data);
      }
      data.updatedBy=u.id;
      data.actorName=u.display_name||u.displayName||u.username||u.id;
    }
    if(kind==='contracts'){
      if(contractIsLocked(previousData))
        fail(409,'该合同已经完成签署，不能直接修改原始合同。需要调整时请使用合同变更或新合同流程。','CONTRACT_LOCKED');
      const clientVersion=data.contractVersionId,clientSignedBy=data.signedBy,clientSignedAt=data.signedAt;
      delete data.contractVersionId;delete data.versionNo;delete data.signedBy;delete data.signedFileDigest;
      delete data.snapshotAt;delete data.archivedBy;delete data.sealOperatorId;
      delete data.sigA;delete data.sigB;delete data.offlineFile;
      data.surveyId=data.surveyId||null;
      data.quoteId=data.quoteId||null;
      data.proposalId=data.proposalId||null;
      if(previousData){
        if(!Object.hasOwn(data,'surveyId')){
          data.surveyId=previousData.surveyId;
          if(!Object.hasOwn(data,'surveyVersion')) data.surveyVersion=previousData.surveyVersion;
        }
        if(!Object.hasOwn(data,'quoteId')){
          data.quoteId=previousData.quoteId;
          if(!Object.hasOwn(data,'quoteVersion')) data.quoteVersion=previousData.quoteVersion;
        }
        if(!Object.hasOwn(data,'proposalId')){
          data.proposalId=previousData.proposalId;
          if(!Object.hasOwn(data,'proposalVersion')) data.proposalVersion=previousData.proposalVersion;
        }
      }
      const surveySnap=resolveUpstream(u,'surveys',data,'surveyId','surveyVersion',customer,'勘察记录');
      const quoteSnap=resolveUpstream(u,'quotes',data,'quoteId','quoteVersion',customer,'报价记录');
      const proposalSnap=resolveUpstream(u,'proposals',data,'proposalId','proposalVersion',customer,'技术方案');
      const sealing=!!data.signedFileId;
      assertUsableUpstream(surveySnap,'勘察记录',sealing);
      assertUsableUpstream(quoteSnap,'报价记录',sealing);
      assertUsableUpstream(proposalSnap,'技术方案',sealing);
      if(sealing) assertUpstreamChain(u,'contracts',data,surveySnap,quoteSnap,proposalSnap);
      const incomplete=!sealing&&(!!clientVersion||!!data.effectiveAt||signedContractStatus.has(String(data.status||data.signStatus||'')));
      if(incomplete)fail(400,'正式签署须上传合法签署文件并完成签署确认，不能仅凭状态或时间认定完成','CONTRACT_SIGN_INVALID');
      let sealedFile=null;
      if(sealing){
        sealedFile=validateContractSeal(u,data,customer);
        const now=new Date().toISOString();
        const official=confirmServiceUnitForSeal(u,data);
        Object.assign(data,{
          contractVersionId:randomUUID(),versionNo:1,status:'signed',
          serviceUnitNameSnapshot:official.name,
          serviceUnitLicenseSnapshot:official.license||null,
          serviceUnitAddrSnapshot:official.addr||null,
          serviceUnitContactSnapshot:official.contact||null,
          serviceUnitPhoneSnapshot:official.phone||null,
          signedFileDigest:sealedFile.digest,sealOperatorId:u.id,archivedBy:u.id,
          signedAt:now,effectiveAt:data.effectiveAt||now,snapshotAt:now,
        });
        if(clientSignedBy)data.clientSignedByIgnored=true;
        if(clientSignedAt)data.clientSignedAtIgnored=true;
      }else if(!data.serviceUnitId&&(data.serviceUnitNameSnapshot||data.serviceUnitName||data.partyB?.name)){
        data.serviceUnitPendingReview=true;
      }
    }
    if(kind==='workorders'){
      if(!data.contractId)fail(400,'工单必须关联合同');
      const contractRow=requireRow(u,'contracts',data.contractId),contractData=parse(contractRow);
      if(Object.hasOwn(data,'customerId')&&data.customerId&&data.customerId!==contractRow.customer)
        fail(409,'工单不能关联其他客户的合同','WORKORDER_RELATION_LOCKED');
      if(previousData){
        if(Object.hasOwn(data,'contractId')&&data.contractId!==previousData.contractId)
          fail(409,'工单已关联合同，不能直接改挂','WORKORDER_RELATION_LOCKED');
        if(Object.hasOwn(data,'customerId')&&data.customerId&&data.customerId!==(previousData.customerId||contractRow.customer))
          fail(409,'工单已关联合同，不能直接改挂','WORKORDER_RELATION_LOCKED');
        if(Object.hasOwn(data,'contractVersionId')){
          if(previousData.contractVersionId){
            if(data.contractVersionId!==previousData.contractVersionId)
              fail(409,'工单已关联合同，不能直接改挂','WORKORDER_RELATION_LOCKED');
          }else if(data.contractVersionId)
            fail(409,'历史工单不能直接填写合同版本','WORKORDER_RELATION_LOCKED');
        }
        if(Object.hasOwn(data,'serviceUnitId')&&(data.serviceUnitId||null)!==(previousData.serviceUnitId||null))
          fail(409,'工单乙方归属不可直接修改','WORKORDER_RELATION_LOCKED');
        if(Object.hasOwn(data,'serviceUnitNameSnapshot')&&(data.serviceUnitNameSnapshot||null)!==(previousData.serviceUnitNameSnapshot||null))
          fail(409,'工单乙方归属不可直接修改','WORKORDER_RELATION_LOCKED');
        if(Object.hasOwn(data,'serviceUnitLicenseSnapshot')&&(data.serviceUnitLicenseSnapshot||null)!==(previousData.serviceUnitLicenseSnapshot||null))
          fail(409,'工单乙方资质快照不可直接修改','WORKORDER_RELATION_LOCKED');
        data.contractId=previousData.contractId;
        data.customerId=previousData.customerId||contractRow.customer;
        if(previousData.contractVersionId)data.contractVersionId=previousData.contractVersionId;
        else delete data.contractVersionId;
        if(previousData.serviceUnitId)data.serviceUnitId=previousData.serviceUnitId;
        else delete data.serviceUnitId;
        if(previousData.serviceUnitNameSnapshot)data.serviceUnitNameSnapshot=previousData.serviceUnitNameSnapshot;
        else delete data.serviceUnitNameSnapshot;
        if(previousData.serviceUnitLicenseSnapshot)data.serviceUnitLicenseSnapshot=previousData.serviceUnitLicenseSnapshot;
        else delete data.serviceUnitLicenseSnapshot;
      }else{
        data.contractId=contractRow.id;
        data.customerId=contractRow.customer;
        if(contractData.contractVersionId)data.contractVersionId=contractData.contractVersionId;
        else delete data.contractVersionId;
        if(contractData.serviceUnitId)data.serviceUnitId=contractData.serviceUnitId;
        else delete data.serviceUnitId;
        const unitName=contractData.serviceUnitNameSnapshot||contractData.serviceUnitName||null;
        if(unitName)data.serviceUnitNameSnapshot=unitName;
        else delete data.serviceUnitNameSnapshot;
        const license=contractData.serviceUnitLicenseSnapshot||contractData.partyB?.license||null;
        if(license)data.serviceUnitLicenseSnapshot=license;
        else delete data.serviceUnitLicenseSnapshot;
        data.surveyId=contractData.surveyId||null;
        data.surveyVersion=contractData.surveyVersion??null;
        data.quoteId=contractData.quoteId||null;
        data.quoteVersion=contractData.quoteVersion??null;
        data.proposalId=contractData.proposalId||null;
        data.proposalVersion=contractData.proposalVersion??null;
        data.freq=contractData.freq??null;
        data.feeYear=contractData.feeYear??null;
        data.scope=contractData.scope||null;
        data.areas=contractData.surveyAreas||contractData.areas||null;
        data.devices=contractData.devices||null;
        data.partyB=contractData.partyB||null;
      }
    }
    if(kind==='reports'){
      if(!customer) fail(400,'必须关联客户');
      data.customerId=customer;
      if(data.contractId){
        const contractRow=requireRow(u,'contracts',data.contractId);
        if(contractRow.customer!==customer) fail(409,'报告合同不属于当前客户');
      }else data.contractId=data.contractId||null;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(String(data.from||''))||!/^\d{4}-\d{2}-\d{2}$/.test(String(data.to||''))||data.from>data.to)
        fail(400,'请选择有效报告时间范围');
      data.sources=assertReportSources(u,customer,data.contractId,data.from,data.to,data.sources);
      data.stats=data.stats&&typeof data.stats==='object'&&!Array.isArray(data.stats)?data.stats:{};
      data.html=String(data.html||'');
      data.status=data.status==='draft'?'draft':'formal';
      if(data.pdfFileId){
        const file=assertOfficialFile(u,data.pdfFileId,customer);
        data.pdfFileDigest=file.digest;
      }
      if(!previous){data.createdBy=u.id;data.createdAt=new Date().toISOString();}
      else{
        if(previousData.createdBy) data.createdBy=previousData.createdBy;
        if(previousData.createdAt) data.createdAt=previousData.createdAt;
        run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'report',id,previous.version,previous.data);
      }
      data.updatedBy=u.id;
    }
    if(kind==='workorders'&&previous&&parse(previous).status==='done') fail(409,'完工工单不可直接修改');
    if(kind==='workorders') data.status=previous?parse(previous).status||'pending':'pending';
    if(['drawings','facilities'].includes(kind)&&previous)
      run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,kind==='drawings'?'drawing':'facility',id,previous.version,previous.data);
    if(kind==='facilities'){
      if(data.status&&!['active','inactive','retired'].includes(data.status))fail(400,'设施状态不正确');
      data.qrToken=previous?parse(previous).qrToken:randomBytes(24).toString('base64url');
      if(Object.hasOwn(data,'defenseLine')){
        const line=normalizeDefenseLine(data.defenseLine);
        if(!line)fail(400,'防线取值无效');
        data.defenseLine=line;
      }else if(previousData&&Object.hasOwn(previousData,'defenseLine')){
        data.defenseLine=previousData.defenseLine;
      }
    }
    const version=(previous?.version||0)+1;
    data.updatedAt=new Date().toISOString();
    if(kind==='contracts'&&contractIsLocked(data)&&!contractIsLocked(previousData))
      run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'contract-version',id,1,JSON.stringify(data));
    run('INSERT INTO entities VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,kind,id) DO UPDATE SET version=excluded.version,data=excluded.data',u.tenant,kind,id,customer,version,JSON.stringify(data));
    for(const key of ['signedFileId','reportFileId','pdfFileId']) if(data[key]) bindFile(u,data[key]);
    audit(u,kind+'.save',id);
    return parse(row(u,kind,id));
  }
  const accounts=accountsService({tenantContext,get,all,run,transaction,audit,fail,body,send,requireRow});
  let filePins=0;
  const drawings=drawingLifecycle({storage,get,all,run,hash,parse,row,requireRow,fileFor,audit,fail,transaction,writeEntity,filesPinned:()=>filePins>0});
  try{
    accounts.bootstrap(process.env.SIMAX_ADMIN_USER||'admin',process.env.SIMAX_ADMIN_PASSWORD);
    drawings.purgeFiles();
  }catch(error){database.close(db);throw error;}
  function inspectionList(u,wo){
    return all('SELECT t.facility,t.snapshot,i.version,i.data FROM tasks t LEFT JOIN inspections i ON i.tenant=t.tenant AND i.workorder=t.workorder AND i.facility=t.facility WHERE t.tenant=? AND t.workorder=? ORDER BY t.facility',u.tenant,wo.id)
      .map(item=>({facilityId:item.facility,facility:JSON.parse(item.snapshot),version:item.version||0,result:item.data?JSON.parse(item.data):null}));
  }
  function assertObservedOn(value){
    const day=parseObservedOn(value);
    if(!day)fail(400,'请填写有效的实际巡查日期');
    if(day>shanghaiToday())fail(400,'实际巡查日期不能晚于当天');
    if(day<'2000-01-01')fail(400,'实际巡查日期无效');
    return day;
  }
  function writeInspection(u,wo,id,data){
    if(parse(wo).status==='done') fail(409,'工单已完成');
    const task=get('SELECT snapshot FROM tasks WHERE tenant=? AND workorder=? AND facility=?',u.tenant,wo.id,id);
    if(!task) fail(404,'设施不在应检清单');
    const asset=requireRow(u,'facilities',id);
    if(asset.customer!==wo.customer)fail(409,'设施与工单不属于同一客户');
    if(!usableFacility(parse(asset)))fail(409,'设施已停用或撤除，只能查看历史');
    const error=inspectionDictionary.validate(JSON.parse(task.snapshot).type,data);
    if(error)fail(400,error);
    for(const photoId of data.photoIds||[]){
      const file=fileFor(u,photoId);
      if(file.customer!==wo.customer||!file.type.startsWith('image/'))fail(409,'照片归属或类型不正确');
    }
    const previous=get('SELECT * FROM inspections WHERE tenant=? AND workorder=? AND facility=?',u.tenant,wo.id,id);
    if((data.version||0)!==(previous?.version||0)) fail(409,'巡查结果已更新');
    if(previous) run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'inspection',JSON.stringify([wo.id,id]),previous.version,previous.data);
    const version=(previous?.version||0)+1;
    const materials={...(data.materials||{})},materialUnits={...(data.materialUnits||{})};
    let legacyBait=previous&&JSON.parse(previous.data).legacyBait;
    if(Object.hasOwn(materials,'bait')){
      const grams=inspectionDictionary.baitGrams(materials.bait,materialUnits.bait);
      if(grams===null)fail(400,'新增鼠饵使用量须明确提供克、千克或毫克单位');
      materials.bait=grams;materialUnits.bait='g';
    }else if(previous){
      const old=JSON.parse(previous.data);
      if(Object.hasOwn(old.materials||{},'bait')&&!old.materialUnits?.bait)
        legacyBait={value:old.materials.bait,status:'unit-unverified'};
    }
    let materialProducts=null;
    const baitProduct=data.materialProducts?.bait;
    const replacing=(data.actions||[]).some(action=>action==='更换诱饵'||action==='清洁并更换')||/更换诱饵|清洁并更换/.test(String(data.action||''));
    if(Object.hasOwn(materials,'bait')&&replacing&&!baitProduct) fail(400,'请确认实际使用的鼠饵药品');
    if(baitProduct){
      if(!inspectionDictionary.baitProducts.includes(baitProduct.name)) fail(400,'请选择已登记的鼠饵药品');
      if(!Object.hasOwn(materials,'bait')) fail(400,'已选择鼠饵药品但未填写使用量');
      materialProducts={bait:{id:'chem:'+baitProduct.name,name:baitProduct.name,source:baitProduct.source==='contract'?'contract':'manual',auto:baitProduct.auto===true}};
    }
    const now=new Date().toISOString();
    const previousData=previous?JSON.parse(previous.data):null;
    const value={status:inspectionDictionary.normalize(data.status),counts:data.counts||{},materials,materialUnits,legacyBait,materialProducts,
      actions:data.actions||[],action:data.actions?.join('、')||String(data.action||''),note:String(data.note||''),
      photoIds:data.photoIds||[],actor:u.id,actorName:u.username,updatedAt:now};
    const facility=parse(asset);
    const taskFacility=JSON.parse(task.snapshot);
    const facilityRevisions=all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version',u.tenant,'facility',id);
    const correction=String(data.dateCorrectionReason||'').trim();
    const applyStamp=(observedOn,incoming,dropMismatch=false)=>{
      if(incoming==null||incoming==='')return null;
      const stamp=parseObservedAt(incoming);
      if(!stamp||shanghaiDate(stamp)!==observedOn){
        if(dropMismatch)return null;
        if(!stamp)fail(400,'实际巡查时间无效');
        fail(400,'实际巡查时间与日期不一致');
      }
      if(stamp>now)fail(400,'实际巡查时间不能晚于当前时间');
      return stamp;
    };
    if(!previousData){
      const observedOn=Object.hasOwn(data,'observedOn')&&data.observedOn?assertObservedOn(data.observedOn):shanghaiToday();
      const observedAt=applyStamp(observedOn,data.observedAt,observedOn!==shanghaiToday())||(observedOn===shanghaiToday()?now:null);
      value.observedOn=observedOn;
      if(observedAt)value.observedAt=observedAt;
      value.firstSavedAt=now;
      value.dateUncertain=false;
      value.dateSource='observedOn';
      value.context=buildInspectionContext({facility,taskFacility,observedOn,observedAt,revisions:facilityRevisions});
    }else if(previousData.observedOn){
      value.firstSavedAt=previousData.firstSavedAt;
      value.context=previousData.context;
      if(previousData.observedAt)value.observedAt=previousData.observedAt;
      if(previousData.dateSource)value.dateSource=previousData.dateSource;
      value.dateUncertain=!!previousData.dateUncertain;
      const requested=Object.hasOwn(data,'observedOn')?data.observedOn:previousData.observedOn;
      if(requested&&requested!==previousData.observedOn){
        if(!correction)fail(409,'实际巡查日期已锁定。如需更正，请填写更正原因');
        const observedOn=assertObservedOn(requested);
        const observedAt=data.observedAt?applyStamp(observedOn,data.observedAt):null;
        value.observedOn=observedOn;
        value.dateCorrection={from:previousData.observedOn,to:observedOn,reason:correction,at:now,actor:u.id};
        value.dateSource='date-correction';
        value.dateUncertain=false;
        if(observedAt)value.observedAt=observedAt;
        else delete value.observedAt;
        value.context=buildInspectionContext({facility,taskFacility,observedOn,observedAt,revisions:facilityRevisions});
      }else value.observedOn=previousData.observedOn;
    }else{
      if(previousData.firstSavedAt)value.firstSavedAt=previousData.firstSavedAt;
      if(previousData.context)value.context=previousData.context;
      if(Object.hasOwn(data,'observedOn')&&data.observedOn){
        if(!correction)fail(409,'旧巡查没有可靠日期。确认历史日期时必须填写更正原因，不会自动改成今天');
        const observedOn=assertObservedOn(data.observedOn);
        const observedAt=data.observedAt?applyStamp(observedOn,data.observedAt):null;
        value.observedOn=observedOn;
        if(observedAt)value.observedAt=observedAt;
        value.dateCorrection={from:null,to:observedOn,reason:correction,at:now,actor:u.id};
        value.dateSource='date-correction';
        value.dateUncertain=false;
        value.context=buildInspectionContext({facility,taskFacility,observedOn,observedAt,revisions:facilityRevisions});
      }else{
        const inspectionRevisions=all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version',
          u.tenant,'inspection',JSON.stringify([wo.id,id]));
        const resolved=resolveInspectionDate(previousData,parse(wo),inspectionRevisions);
        if(resolved.dateSource==='updatedAt'||!resolved.observedOn){
          value.dateUncertain=true;
          value.dateSource=resolved.dateSource||'missing';
          if(resolved.observedOn&&resolved.dateSource!=='updatedAt')value.observedOn=resolved.observedOn;
        }else{
          value.observedOn=resolved.observedOn;
          value.dateSource=resolved.dateSource;
          value.dateUncertain=resolved.dateUncertain;
        }
        if(!value.context&&value.observedOn){
          value.context=buildInspectionContext({facility,taskFacility,observedOn:value.observedOn,revisions:facilityRevisions});
        }
      }
    }
    run('INSERT INTO inspections VALUES(?,?,?,?,?) ON CONFLICT(tenant,workorder,facility) DO UPDATE SET version=excluded.version,data=excluded.data',u.tenant,wo.id,id,version,JSON.stringify(value));
    if(parse(wo).status==='pending'||parse(wo).status==='saved'){
      const current=parse(wo);
      current.status='in-progress';
      current.updatedAt=new Date().toISOString();
      run('UPDATE entities SET data=? WHERE tenant=? AND kind=? AND id=?',JSON.stringify(current),u.tenant,'workorders',wo.id);
    }
    audit(u,'inspection.save',JSON.stringify([wo.id,id]));return {...value,version};
  }
  const legacyKinds={
    pco_customers_v1:['customers',record=>({
      ...record,name:String(record.name||'').trim()
    })],
    pco_service_units_v1:['service-units',record=>({
      ...record,name:String(record.name||record.company||'').trim()
    })],
    pco_contract_v1:['contracts',(record,data)=>{
      const meta=record.meta||{};
      if(!record.effectiveAt)fail(409,'未生效的合同保留在待核对区');
      if(!data.customerId)fail(400,'请选择已经核对的客户');
      return {customerId:data.customerId,name:meta.cNo,no:meta.cNo,start:meta.cStart,end:meta.cEnd,
        scope:meta.cArea,serviceUnitName:meta.bName,effectiveAt:record.effectiveAt};
    }],
    pco_workorders_v1:['workorders',(record,data)=>{
      if(!data.contractId)fail(400,'请选择已经核对的生效合同');
      if(record.status==='done'||record.completedAt)fail(409,'历史完工工单需连同施工 PDF 与签名核对');
      return {contractId:data.contractId,name:record.no,no:record.no,date:record.date,sequence:record.idx};
    }],
    pco_plan_facility_v1:['drawings',(record,data)=>{
      if(!data.customerId||!Array.isArray(record.points))fail(400,'需要确认客户和有效图纸');
      return {customerId:data.customerId,name:record.name,document:record};
    }]
  };
  function flattenLegacy(staged){
    const source=String(staged.source||'').split(':')[0];
    const isPlanArchive=source==='pco_workorders_by_contract_v1';
    const records=isPlanArchive?Object.values(staged.data||{}).flatMap(plan=>plan.wos||[]):
      source==='pco_workorders_v1'&&Array.isArray(staged.data?.wos)?staged.data.wos:
      Array.isArray(staged.data)?staged.data:[staged.data];
    return {source,records:records.filter(item=>item&&typeof item==='object'&&!Array.isArray(item))};
  }
  function classifyLegacyItem(u,staged,source,index,record){
    const original=String(record.id||record.meta?.cNo||record.no||record.name||'');
    const name=String(record.name||record.meta?.cNo||record.no||record.aName||'');
    const digest=hash(JSON.stringify({source,index,record}));
    const common={sourceId:staged.id,source,index,name:name||original||('记录'+(index+1)),
      originalCustomer:record.cust||record.aName||record.meta?.aName||record.customer||null,digest};
    if(staged.resolved?.[index]) return {...common,action:'skip',reason:'已导入或已关联',linked:staged.resolved[index]};
    const existingDigest=all('SELECT data FROM entities WHERE tenant=?',u.tenant)
      .map(item=>{try{return JSON.parse(item.data);}catch{return null;}})
      .find(item=>item&&item.sourceDigest===digest);
    if(existingDigest) return {...common,action:'skip',reason:'相同来源摘要已存在正式记录',id:existingDigest.id};
    const descriptor=legacyKinds[source==='pco_workorders_by_contract_v1'?'pco_workorders_v1':source];
    if(!descriptor) return {...common,action:'pending',reason:'缺少稳定业务ID或需附件/财务关联核对，不按名称自动合并'};
    let mapped;
    try{mapped=descriptor[1](record,{});}
    catch(error){return {...common,action:'pending',reason:error.message||'无法自动映射'};}
    const target=descriptor[0];
    const matching=all('SELECT * FROM entities WHERE tenant=? AND kind=?',u.tenant,target).map(parse).filter(item=>{
      if(original&&(item.id===original||item.sourceId===original||item.sourceDigest===digest)) return true;
      return false;
    });
    if(matching.length>1) return {...common,action:'pending',reason:'存在多个可能匹配的正式记录',candidates:matching.map(item=>({id:item.id,name:item.name||item.no}))};
    if(matching.length===1) return {...common,action:'pending',reason:'已有可能匹配的正式记录，不按名称自动合并',candidates:[{id:matching[0].id,name:matching[0].name||matching[0].no}]};
    const sameName=all('SELECT * FROM entities WHERE tenant=? AND kind=?',u.tenant,target).map(parse)
      .filter(item=>name&&(item.name===mapped.name||item.no===mapped.name));
    if(sameName.length) return {...common,action:'pending',reason:'名称或编号与现有记录相同，不按名称自动合并',candidates:sameName.map(item=>({id:item.id,name:item.name||item.no}))};
    if(target==='customers'||target==='service-units')
      return {...common,action:'import',kind:target,mapped:{...mapped,sourceId:original||undefined,sourceDigest:digest}};
    return {...common,action:'pending',reason:'需要人工确认客户/合同关联后再导入'};
  }
  function previewLegacy(u){
    const items=[];
    for(const rowItem of all('SELECT * FROM entities WHERE tenant=? AND kind=?',u.tenant,'legacy-review')){
      const staged=parse(rowItem);
      const {source,records}=flattenLegacy(staged);
      records.forEach((record,index)=>items.push(classifyLegacyItem(u,staged,source,index,record)));
    }
    return {
      items,
      import:items.filter(item=>item.action==='import').length,
      pending:items.filter(item=>item.action==='pending').length,
      skip:items.filter(item=>item.action==='skip').length,
    };
  }
  function commitLegacy(u,data){
    if(!data?.backupId) fail(400,'迁移前须指定已完成的备份编号');
    const guard=row(u,'legacy-guard',data.backupId);
    if(!guard) fail(409,'找不到迁移前备份，请先调用 legacy-import-guard 或使用系统备份');
    const preview=previewLegacy(u);
    const imported=[],pending=[],skipped=[];
    const batch=randomUUID();
    for(const item of preview.items){
      if(item.action==='skip'){skipped.push(item);continue;}
      if(item.action!=='import'){pending.push(item);continue;}
      const original=item.mapped.sourceId||'';
      const recordId=/^[-\w]{1,100}$/.test(original)?original:hash(JSON.stringify([item.kind,item.sourceId,item.index]));
      const dest=writeEntity(u,item.kind,recordId,{...item.mapped,migrationBatch:batch});
      const staged=requireRow(u,'legacy-review',item.sourceId);
      const checked=JSON.parse(staged.data);
      checked.resolved={...checked.resolved,[item.index]:{kind:item.kind,id:dest.id,name:dest.name,linked:false,at:new Date().toISOString()}};
      run('UPDATE entities SET data=?,version=version+1 WHERE tenant=? AND kind=? AND id=?',JSON.stringify(checked),u.tenant,'legacy-review',item.sourceId);
      imported.push({...item,id:dest.id,name:dest.name});
    }
    audit(u,'legacy.commit',batch);
    return {backupId:data.backupId,batch,imported,pending,skipped,
      counts:{imported:imported.length,pending:pending.length,skipped:skipped.length}};
  }
  function fileFor(u,id){
    const file=get('SELECT * FROM files WHERE id=? AND tenant=?',id,u.tenant);
    if(!file) fail(404,'找不到文件');
    authorize(u,file.customer);return file;
  }
  const issueStore=createIssueStore({run,get,all,transaction,fail,authorize,requireRow,row,parse,audit,hash,fileFor});
  const serviceReports=createServiceReportStore({run,get,all,transaction,fail,authorize,requireRow,row,parse,audit,hash,storage,issueStats:(user,query)=>issueStore.stats(user,query)});
  const mailService=createMailService({run,get,all,transaction,fail,authorize,requireRow,row,parse,audit,hash,fileFor,storage});
  async function body(req,limit=20*1024*1024){
    let size=0;const parts=[];
    for await(const part of req){size+=part.length;if(size>limit)fail(413,'上传超出大小限制');parts.push(part);}
    let data;
    try{data=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{fail(400,'无效 JSON');}
    if(!data||Array.isArray(data)||typeof data!=='object')fail(400,'请求必须为 JSON 对象');
    return data;
  }
  function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
  async function handle(req,res,url){
    try{
      const method=req.method;
      if(!['GET','HEAD'].includes(method)&&req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)fail(403,'请求来源不匹配');
      const [,api,kind,id,action,child]=url.pathname.split('/').map(decodeURIComponent);
      if(api!=='api')return false;
      if(await accounts.publicRoute(req,res,kind,id))return true;
      const {u}=accounts.sessionFor(req,{allowRestricted:true});
      if(await accounts.privateRoute(req,res,u,kind,id,action))return true;
      if(!allowBusinessRoute(u,kind,id,action,child,method))fail(403,'没有该模块或操作的授权');
      if(kind==='label-config'&&method==='GET'){send(res,200,labelOriginConfig(process.env.SIMAX_PUBLIC_ORIGIN||''));return true;}
      if(kind==='legacy-import'&&!id&&method==='POST'){
        admin(u);const data=await body(req);
        if(!Array.isArray(data.records)||data.records.length>300)fail(400,'每批最多导入 300 条');
        const result=transaction(()=>{
          let staged=0,duplicates=0;
          for(const item of data.records){
            if(!item||!/^pco_[a-z0-9_]+(?:[:\w-]*)$/i.test(item.source||'')||
              /auth|users?|sess|tenant|accounts|cloud/i.test(item.source))fail(400,'导入数据包含无效存储键');
            const content=JSON.stringify(item),recordId=hash(content);
            if(row(u,'legacy-review',recordId)){duplicates++;continue;}
            run('INSERT INTO entities VALUES(?,?,?,?,?,?)',u.tenant,'legacy-review',recordId,'',1,content);staged++;
          }
          audit(u,'legacy.stage',String(staged));return {staged,duplicates};
        });send(res,200,result);return true;
      }
      if(kind==='legacy-import'&&!id&&method==='GET'){
        admin(u);send(res,200,all('SELECT * FROM entities WHERE tenant=? AND kind=?',u.tenant,'legacy-review').map(parse));return true;
      }
      if(kind==='legacy-import'&&id&&action==='resolve'&&method==='POST'){
        admin(u);
        const selected=requireRow(u,'legacy-review',id),staged=parse(selected);
        const data=await body(req,16384);
        const result=transaction(()=>{
          const source=staged.source.split(':')[0];
          const isPlanArchive=source==='pco_workorders_by_contract_v1';
          const descriptor=legacyKinds[isPlanArchive?'pco_workorders_v1':source];
          if(!descriptor)fail(409,'此类旧资料须核对关联与附件，暂保留原件待核对');
          const [target,collect]=descriptor;
          const records=isPlanArchive?Object.values(staged.data||{}).flatMap(plan=>plan.wos||[]):
            source==='pco_workorders_v1'&&Array.isArray(staged.data?.wos)?staged.data.wos:
            Array.isArray(staged.data)?staged.data:[staged.data];
          if(!Number.isSafeInteger(data.index)||data.index<0||data.index>=records.length)fail(400,'请选择要迁移的记录');
          const record=records[data.index];
          if(!record||typeof record!=='object'||Array.isArray(record))fail(400,'旧档数据格式无法识别');
          const checked=parse(requireRow(u,'legacy-review',id));
          if(checked.resolved?.[data.index])return checked.resolved[data.index];
          const mapped=collect(record,data);
          if(!String(mapped.name||'').trim())fail(400,'旧档缺少有效名称或编号');
          const original=String(record.id||record.meta?.cNo||record.no||'');
          const matching=all('SELECT * FROM entities WHERE tenant=? AND kind=?',u.tenant,target).map(parse).filter(item=>{
            if(original&&(item.id===original||item.sourceId===original))return true;
            return item.name===mapped.name&&(target==='customers'||target==='service-units'||!!mapped.customerId&&item.customerId===mapped.customerId||!!mapped.contractId&&item.contractId===mapped.contractId);
          });
          if(matching.length>1)fail(409,'存在多个可能匹配的正式记录');
          if(matching.length&&!data.linkExisting)fail(409,'已有可能匹配的正式记录，请核对后选择关联现有档案');
          if(matching.length&&data.existingId!==matching[0].id)fail(409,'关联的目标 ID 须与已核对档案一致');
          let dest=matching[0];
          if(!dest){
            const recordId=/^[-\w]{1,100}$/.test(original)?original:hash(JSON.stringify([target,selected.id,data.index]));
            dest=writeEntity(u,target,recordId,{...mapped,sourceId:original||undefined});
          }
          const outcome={kind:target,id:dest.id,name:dest.name,linked:!!matching.length,at:new Date().toISOString()};
          const checkedData=JSON.parse(selected.data);
          checkedData.resolved={...checked.resolved,[data.index]:outcome};
          run('UPDATE entities SET data=?,version=version+1 WHERE tenant=? AND kind=? AND id=?',JSON.stringify(checkedData),u.tenant,'legacy-review',id);
          audit(u,'legacy.resolve',id);
          return outcome;
        });
        send(res,200,result);return true;
      }
      if(kind==='legacy-import-preview'&&method==='GET'){
        admin(u);send(res,200,previewLegacy(u));return true;
      }
      if(kind==='legacy-import-guard'&&method==='POST'){
        admin(u);
        if(!dataRoot) fail(503,'当前进程未绑定数据目录');
        const id='mig_'+new Date().toISOString().slice(0,19).replace(/[-:T]/g,'')+'_'+randomUUID().slice(0,8);
        const dest=join(dataRoot,'migration-guards',id);
        mkdirSync(dest,{recursive:true});
        database.snapshot(db,join(dest,'simax.sqlite'));
        if(existsSync(storage.directory)) cpSync(storage.directory,join(dest,'files'),{recursive:true});
        const record={id,at:new Date().toISOString(),actor:u.id,path:dest,note:'复用 SQLite snapshot 与附件目录，正式环境优先使用系统备份'};
        run('INSERT INTO entities VALUES(?,?,?,?,?,?)',u.tenant,'legacy-guard',id,'',1,JSON.stringify(record));
        audit(u,'legacy.guard',id);
        send(res,201,record);return true;
      }
      if(kind==='legacy-import-commit'&&method==='POST'){
        admin(u);
        const payload=await body(req,65536);
        send(res,200,transaction(()=>commitLegacy(u,payload)));return true;
      }
      if(kind==='invoice-pending'&&method==='GET'){
        send(res,200,finance.pending(u,{
          customerId:url.searchParams.get('customerId')||'',
          contractId:url.searchParams.get('contractId')||'',
          cycle:url.searchParams.get('cycle')||'month',
        }));return true;
      }
      if(kind==='finance-summary'&&method==='GET'){
        send(res,200,finance.summary(u,{
          customerId:url.searchParams.get('customerId')||'',
          contractId:url.searchParams.get('contractId')||'',
        }));return true;
      }
      if(kind==='material-usage'&&method==='GET'){
        send(res,200,finance.materialUsage(u,{
          customerId:url.searchParams.get('customerId')||'',
          contractId:url.searchParams.get('contractId')||'',
        }));return true;
      }
      if(kind==='operations-snapshot'&&method==='GET'){
        send(res,200,finance.operationsSnapshot(u,{
          customerId:url.searchParams.get('customerId')||'',
          contractId:url.searchParams.get('contractId')||'',
        }));return true;
      }
      if(kind==='invoices'&&!id&&method==='GET'){
        const customerId=url.searchParams.get('customerId')||'';
        const contractId=url.searchParams.get('contractId')||'';
        send(res,200,finance.listKind(u,'invoices',customerId||undefined)
          .filter(item=>!contractId||item.contractId===contractId)
          .map(item=>finance.enrichInvoice(u,item)));return true;
      }
      if(kind==='invoices'&&!id&&method==='POST'){
        const payload=await body(req);
        send(res,201,transaction(()=>finance.createInvoice(u,payload,req.headers['idempotency-key'])));return true;
      }
      if(kind==='invoices'&&id&&!action&&method==='GET'){
        send(res,200,finance.enrichInvoice(u,parse(requireRow(u,'invoices',id))));return true;
      }
      if(kind==='invoices'&&id&&action==='void'&&method==='POST'){
        const payload=await body(req,16384);
        send(res,200,transaction(()=>finance.voidInvoice(u,id,payload)));return true;
      }
      if(kind==='payments'&&!id&&method==='GET'){
        const customerId=url.searchParams.get('customerId')||'';
        const invoiceId=url.searchParams.get('invoiceId')||'';
        const contractId=url.searchParams.get('contractId')||'';
        send(res,200,finance.listKind(u,'payments',customerId||undefined)
          .filter(item=>!invoiceId||item.invoiceId===invoiceId)
          .filter(item=>!contractId||item.contractId===contractId)
          .map(item=>({...item,amount:Math.round((Number(item.amountCents)||0)/100*100)/100})));return true;
      }
      if(kind==='payments'&&!id&&method==='POST'){
        const payload=await body(req);
        send(res,201,transaction(()=>finance.createPayment(u,payload,req.headers['idempotency-key'])));return true;
      }
      if(kind==='payments'&&id&&action==='reverse'&&method==='POST'){
        const payload=await body(req,16384);
        send(res,200,transaction(()=>finance.reversePayment(u,id,payload)));return true;
      }
      if(kind==='qr'&&id&&method==='GET'){
        const found=all('SELECT * FROM entities WHERE tenant=? AND kind=? AND json_extract(data,\'$.qrToken\')=?',u.tenant,'facilities',id)[0];
        if(!found)fail(404,'二维码无效或设施已彻底删除');
        authorize(u,found.customer);send(res,200,parse(found));return true;
      }
      if(kind==='files'&&id&&method==='GET'){
        const file=fileFor(u,id);
        if(u.role!=='admin'){
          function matches(table,where,...values){
            return all(`SELECT DISTINCT r.kind FROM ${table} r JOIN json_tree(r.data) j
              WHERE ${where} AND j.atom=?`,...values,id).map(row=>row.kind);
          }
          const modules={drawings:'facility',drawing:'facility',contracts:'contract',surveys:'survey',survey:'survey',
            quotes:'quote',quote:'quote',proposals:'plan',proposal:'plan','service-record':'service',
            inspection:'facility','contract-version':'contract',reports:'report',report:'report',
            issues:'issue','issue-reviews':'issue',
            invoices:'invoice',invoice:'invoice',payments:'invoice',payment:'invoice'};
          const links=[...matches('entities','r.tenant=? AND r.customer=?',u.tenant,file.customer),
            ...matches('revisions','r.tenant=?',u.tenant)];
          if(get(`SELECT 1 FROM inspections i JOIN json_each(i.data,'$.photoIds') p
            WHERE i.tenant=? AND p.value=? LIMIT 1`,u.tenant,id))links.push('inspection');
          const allowedModules=new Set(links.map(kind=>modules[kind]).filter(Boolean));
          if(allowedModules.has('facility'))allowedModules.add('service');
          const operation=file.type==='application/pdf'&&url.searchParams.get('inline')!=='1'?'export':'view';
          if(allowedModules.size?![...allowedModules].some(module=>grant(u,module,operation)):file.owner!==u.id)
            fail(403,'没有查看或导出该附件的权限');
        }
        res.writeHead(200,{'Content-Type':file.type,'Content-Disposition':(url.searchParams.get('inline')==='1'&&['application/pdf','image/jpeg','image/png'].includes(file.type)?'inline':'attachment')+'; filename="'+id+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
        res.end(storage.read(file.id));return true;
      }
      if(kind==='files'&&!id&&method==='POST'){
        const data=await body(req);authorize(u,requireRow(u,'customers',data.customerId).id);
        if(!['application/pdf','image/png','image/jpeg','application/octet-stream'].includes(data.type))fail(400,'不支持该文件格式');
        const bytes=Buffer.from(String(data.base64||''),'base64');
        if(!bytes.length||bytes.length>15*1024*1024)fail(413,'文件大小不正确');
        if(data.type==='application/pdf'&&bytes.subarray(0,5).toString()!=='%PDF-')fail(400,'无效 PDF');
        const digest=hash(bytes);
        const existing=get('SELECT * FROM files WHERE tenant=? AND customer=? AND owner=? AND type=? AND digest=?',u.tenant,data.customerId,u.id,data.type,digest);
        if(existing){send(res,200,{id:existing.id,bytes:existing.bytes,digest});return true;}
        const fileId=randomUUID();
        storage.create(fileId,bytes);
        run('INSERT INTO files(id,tenant,customer,owner,type,bytes,digest,binding) VALUES(?,?,?,?,?,?,?,?)',fileId,u.tenant,data.customerId,u.id,data.type,bytes.length,digest,'pending');
        audit(u,'file.upload',fileId);send(res,201,{id:fileId,bytes:bytes.length,digest,binding:'pending'});return true;
      }
      if(kind==='customer-archive'&&method==='GET'){
        const customerId=url.searchParams.get('customerId');
        if(!customerId) fail(400,'请选择客户');
        send(res,200,buildCustomerArchive(u,customerId,{
          contractId:url.searchParams.get('contractId')||'',
          from:url.searchParams.get('from')||'',
          to:url.searchParams.get('to')||'',
          kind:url.searchParams.get('kind')||'',
          status:url.searchParams.get('status')||'',
        }));return true;
      }
      if(kind==='business-history'&&method==='GET'){
        send(res,200,buildHistoryIndex(u,{
          kind:url.searchParams.get('kind')||'',
          customerId:url.searchParams.get('customerId')||'',
          contractId:url.searchParams.get('contractId')||'',
          status:url.searchParams.get('status')||'',
        }));return true;
      }
      if(kind==='business-timeline'&&method==='GET'){
        send(res,200,buildTimeline(u,url.searchParams.get('customerId')||''));return true;
      }
      if(kind==='board-snapshot'&&method==='GET'){
        if(!canModule(u,'board'))fail(403,'没有客户看板权限');
        const snapshotKind=kind=>all('SELECT * FROM entities WHERE tenant=? AND kind=?',u.tenant,kind)
          .filter(item=>allowed(u,item.customer)).map(parse);
        const customers=snapshotKind('customers').map(({id,name,addr})=>({id,name,addr}));
        const customerName=id=>customers.find(row=>row.id===id)?.name||'';
        const workorders=snapshotKind('workorders');
        const surveys=snapshotKind('surveys').map(record=>({id:record.id,time:record.time||record.meta?.date,
          meta:{cust:customerName(record.customerId)},items:record.items||[]}));
        const services=snapshotKind('service-record').map(record=>({sharedConfirmed:true,
          meta:{cust:customerName(record.customerId),date:record.details?.meta?.date,
            orderNo:record.details?.meta?.orderNo,workorderNo:record.details?.meta?.workorderNo}}));
        const facilities=snapshotKind('facilities').filter(usableFacility);
        send(res,200,{raw:{customers,workorders:customers.map(customer=>({payload:{meta:{cust:customer.name},
          wos:workorders.filter(row=>row.customerId===customer.id).map(({no,date,status})=>({no,date,status}))}})),
          facilities:customers.map(customer=>({docKey:customer.id,payload:{name:customer.name,
            points:facilities.filter(row=>row.customerId===customer.id).map(({id,type})=>({id,type}))}})),
          reports:[],risks:[{payload:surveys}],services:[{payload:services}]}});
        return true;
      }
      if(kind==='monitoring-stats'&&method==='GET'){
        const customerId=url.searchParams.get('customerId')||'';
        if(!customerId)fail(400,'请选择客户');
        const customer=parse(requireRow(u,'customers',customerId));
        const list=key=>(url.searchParams.get(key)||'').split(',').map(item=>item.trim()).filter(Boolean);
        const contractIds=list('contractIds');
        const workorderIds=list('workorderIds');
        const facilityIds=list('facilityIds');
        for(const contractId of contractIds){
          const contract=requireRow(u,'contracts',contractId);
          if(contract.customer!==customerId)fail(409,'合同不属于当前客户');
        }
        const workorders=all("SELECT * FROM entities WHERE tenant=? AND kind='workorders' AND customer=?",u.tenant,customerId).map(parse);
        const orderIds=new Set(workorders.map(item=>item.id));
        for(const workorderId of workorderIds){
          if(!orderIds.has(workorderId))fail(409,'工单不属于当前客户');
        }
        const facilities=all("SELECT * FROM entities WHERE tenant=? AND kind='facilities' AND customer=?",u.tenant,customerId).map(parse);
        const facilitySet=new Set(facilities.map(item=>item.id));
        for(const facilityId of facilityIds){
          if(!facilitySet.has(facilityId))fail(409,'设施不属于当前客户');
        }
        const tasks=all('SELECT workorder,facility,snapshot FROM tasks WHERE tenant=?',u.tenant)
          .filter(item=>orderIds.has(item.workorder))
          .map(item=>({workorderId:item.workorder,facilityId:item.facility,snapshot:JSON.parse(item.snapshot)}));
        const inspections=all('SELECT workorder,facility,version,data FROM inspections WHERE tenant=?',u.tenant)
          .filter(item=>orderIds.has(item.workorder))
          .map(item=>({workorderId:item.workorder,facilityId:item.facility,version:item.version,data:JSON.parse(item.data)}));
        const dateValid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
        const from=url.searchParams.get('from')||'';
        const to=url.searchParams.get('to')||'';
        if(from&&!dateValid(from))fail(400,'开始日期无效');
        if(to&&!dateValid(to))fail(400,'结束日期无效');
        if(from&&to&&from>to)fail(400,'开始日期不能晚于结束日期');
        const grain=url.searchParams.get('grain')||'month';
        if(!['day','month','quarter','year'].includes(grain))fail(400,'聚合粒度无效');
        const pageText=url.searchParams.get('page');
        const pageSizeText=url.searchParams.get('pageSize');
        const page=pageText?Number(pageText):1;
        const pageSize=pageSizeText?Number(pageSizeText):100;
        if(!Number.isInteger(page)||page<1)fail(400,'页码无效');
        if(!Number.isInteger(pageSize)||pageSize<1||pageSize>200)fail(400,'每页条数无效');
        const query={
          customerId,contractIds,workorderIds,facilityIds,
          site:url.searchParams.get('site')||'',building:url.searchParams.get('building')||'',
          floor:url.searchParams.get('floor')||'',area:url.searchParams.get('area')||'',
          defenseLine:url.searchParams.get('defenseLine')||'',facilityType:url.searchParams.get('facilityType')||'',
          pest:url.searchParams.get('pest')||'',from,to,grain,page,pageSize,
          mode:url.searchParams.get('mode')||'overview',
          scope:url.searchParams.get('scope')==='formal'?'formal':'internal',
        };
        const current=buildMonitoringStats({customer,facilities,workorders,tasks,inspections,query});
        const compare=url.searchParams.get('compare');
        if(compare==='mom'||compare==='yoy'){
          const window=shiftWindow(query.from,query.to,compare);
          current.comparison=window?withComparison(current,buildMonitoringStats({
            customer,facilities,workorders,tasks,inspections,query:{...query,from:window.from,to:window.to},
          }),query.pest||''):{display:'暂无对比数据',count:{absolute:null,relative:null,display:'暂无对比数据'}};
          if(window)current.comparison.window=window;
        }
        send(res,200,current);return true;
      }
      if(kind==='issues'&&!id&&method==='GET'){
        const page=url.searchParams.get('page'),pageSize=url.searchParams.get('pageSize');
        if(page&&(!Number.isInteger(Number(page))||Number(page)<1))fail(400,'页码无效');
        if(pageSize&&(!Number.isInteger(Number(pageSize))||Number(pageSize)<1||Number(pageSize)>100))fail(400,'每页条数无效');
        send(res,200,issueStore.list(u,{
          customerId:url.searchParams.get('customerId')||'',contractId:url.searchParams.get('contractId')||'',
          site:url.searchParams.get('site')||'',building:url.searchParams.get('building')||'',
          floor:url.searchParams.get('floor')||'',area:url.searchParams.get('area')||'',
          risk:url.searchParams.get('risk')||'',category:url.searchParams.get('category')||'',
          party:url.searchParams.get('party')||'',status:url.searchParams.get('status')||'',
          bucket:url.searchParams.get('bucket')||'',from:url.searchParams.get('from')||'',to:url.searchParams.get('to')||'',
          q:url.searchParams.get('q')||'',page,pageSize,
        }));return true;
      }
      if(kind==='issues'&&!id&&method==='POST'){
        const data=await body(req);
        send(res,200,issueStore.create(u,data,req.headers['idempotency-key']));return true;
      }
      if(kind==='issues'&&id&&!action&&method==='GET'){send(res,200,issueStore.detail(u,id));return true;}
      if(kind==='issues'&&id&&action==='reviews'&&method==='GET'){send(res,200,issueStore.detail(u,id).reviews);return true;}
      if(kind==='issues'&&id&&action==='reviews'&&method==='POST'){
        const data=await body(req);
        send(res,200,issueStore.review(u,id,data,req.headers['idempotency-key']));return true;
      }
      if(kind==='issues'&&id&&action==='correct'&&method==='POST'){
        const data=await body(req);
        send(res,200,issueStore.correct(u,id,data));return true;
      }
      if(kind==='issue-reminders'&&method==='GET'){
        send(res,200,issueStore.reminders(u,{customerId:url.searchParams.get('customerId')||'',workorderId:url.searchParams.get('workorderId')||''}));return true;
      }
      if(kind==='mail-admin'&&method==='POST'){send(res,200,await mailService.checkConnection(u));return true;}
      if(kind==='service-reports'&&id==='font-check'&&method==='GET'){const {inspectReportFont}=await import('./pdf-report.mjs');send(res,200,inspectReportFont());return true;}
      if(kind==='service-reports'&&id==='render-stats'&&method==='GET'){const {reportRenderStats}=await import('./pdf-report.mjs');send(res,200,reportRenderStats());return true;}
      if(kind==='service-reports'&&!id&&method==='GET'){send(res,200,serviceReports.list(u,{customerId:url.searchParams.get('customerId')||'',status:url.searchParams.get('status')||'',reportGroupId:url.searchParams.get('reportGroupId')||''}));return true;}
      if(kind==='service-reports'&&id==='preview'&&method==='POST'){const data=await body(req);send(res,200,serviceReports.preview(u,data));return true;}
      if(kind==='service-reports'&&!id&&method==='POST'){const data=await body(req);send(res,200,serviceReports.saveDraft(u,data,req.headers['idempotency-key']));return true;}
      if(kind==='service-reports'&&id==='rule-confirmations'&&method==='GET'){send(res,200,serviceReports.listRules(u));return true;}
      if(kind==='service-reports'&&id&&!action&&method==='GET'){send(res,200,serviceReports.read(u,id));return true;}
      if(kind==='service-reports'&&id&&action==='refresh'&&method==='POST'){const data=await body(req);send(res,200,serviceReports.refresh(u,id,data));return true;}
      if(kind==='service-reports'&&id==='rule-confirmations'&&method==='POST'){const data=await body(req);send(res,200,serviceReports.confirmRule(u,data));return true;}
      if(kind==='service-reports'&&id&&action==='archive'&&method==='POST'){const data=await body(req);send(res,200,await serviceReports.archive(u,id,data,req.headers['idempotency-key']));return true;}
      if(kind==='service-reports'&&id&&action==='revise'&&method==='POST'){const data=await body(req);send(res,200,serviceReports.revise(u,id,data,req.headers['idempotency-key']));return true;}
      if(kind==='mail-status'&&method==='GET'){send(res,200,mailService.publicStatus());return true;}
      if(kind==='mail-preview'&&method==='GET'){
        send(res,200,mailService.preview(u,{workorderId:url.searchParams.get('workorderId')||'',reportId:url.searchParams.get('reportId')||'',version:url.searchParams.get('version')||''}));return true;
      }
      if(kind==='mail-dispatches'&&!id&&method==='GET'){
        send(res,200,mailService.list(u,{
          customerId:url.searchParams.get('customerId')||'',contractId:url.searchParams.get('contractId')||'',
          workorderId:url.searchParams.get('workorderId')||'',recordType:url.searchParams.get('recordType')||'',
          status:url.searchParams.get('status')||'',actor:url.searchParams.get('actor')||'',
          from:url.searchParams.get('from')||'',to:url.searchParams.get('to')||'',
          requestKey:url.searchParams.get('requestKey')||'',page:url.searchParams.get('page')||'',pageSize:url.searchParams.get('pageSize')||'',
        }));return true;
      }
      if(kind==='mail-dispatches'&&!id&&method==='POST'){
        const data=await body(req);
        send(res,200,await mailService.submit(u,data,req.headers['idempotency-key']));return true;
      }
      if(kind==='mail-dispatches'&&id&&!action&&method==='GET'){send(res,200,mailService.read(u,id));return true;}
      if(kind==='mail-dispatches'&&id&&action==='retry'&&method==='POST'){
        const data=await body(req);
        send(res,200,await mailService.retry(u,id,data,req.headers['idempotency-key']));return true;
      }
      if(kind==='mail-dispatches'&&id&&action==='resend'&&method==='POST'){
        const data=await body(req);
        send(res,200,await mailService.resend(u,id,data,req.headers['idempotency-key']));return true;
      }
      if(kind==='mail-dispatches'&&id&&action==='verify'&&method==='POST'){
        const data=await body(req);
        send(res,200,mailService.verify(u,id,data));return true;
      }
      if(kind==='issue-stats'&&method==='GET'){
        send(res,200,issueStore.stats(u,{customerId:url.searchParams.get('customerId')||'',from:url.searchParams.get('from')||'',to:url.searchParams.get('to')||''}));return true;
      }
      if(kind==='report-services'&&method==='GET'){
        const customerId=url.searchParams.get('customer'),contractId=url.searchParams.get('contract');
        const from=url.searchParams.get('from'),to=url.searchParams.get('to');
        function dateValid(value){
          return /^\d{4}-\d{2}-\d{2}$/.test(value||'')&&new Date(value+'T00:00Z').toJSON()?.slice(0,10)===value;
        }
        if(!customerId||!dateValid(from)||!dateValid(to)||from>to)fail(400,'请选择有效客户和服务日期范围');
        requireRow(u,'customers',customerId);
        if(contractId&&requireRow(u,'contracts',contractId).customer!==customerId)fail(403,'合同不属于该客户');
        const rows=all(`SELECT archive.id,archive.version,archive.data,wo.data AS workorder
          FROM entities archive JOIN entities wo ON wo.tenant=archive.tenant AND wo.kind='workorders' AND wo.id=archive.id
          WHERE archive.tenant=? AND archive.kind='service-record' AND archive.customer=? AND wo.customer=?
          AND json_extract(wo.data,'$.status')='done'
          AND (? IS NULL OR json_extract(wo.data,'$.contractId')=?)
          AND json_extract(archive.data,'$.details.meta.date') BETWEEN ? AND ?
          ORDER BY json_extract(archive.data,'$.details.meta.date'),archive.id`,u.tenant,customerId,customerId,contractId,contractId,from,to);
        const services=rows.flatMap(row=>{
          const archive=JSON.parse(row.data),details=archive.details,workorder=JSON.parse(row.workorder);
          if(!details?.meta||!dateValid(details.meta.date))return [];
          return [{id:row.id,version:row.version,contractId:workorder.contractId,meta:details.meta,
            devices:Array.isArray(details.devices)?details.devices.map(({type,code,zone,area,counts,action,st,sharedFacility})=>({type,code,zone,area,counts,action,st,sharedFacility})):[],
            chems:Array.isArray(details.chems)?details.chems:[],issues:Array.isArray(details.issues)?details.issues:[]}];
        });
        send(res,200,services);return true;
      }
      if(kind==='facility-overview'&&method==='GET'){
        const assets=all("SELECT * FROM entities WHERE tenant=? AND kind='facilities'",u.tenant).filter(asset=>allowed(u,asset.customer));
        const last=new Map(),labelDates=new Map();
        for(const batch of all("SELECT data FROM entities WHERE tenant=? AND kind='labels'",u.tenant).map(item=>JSON.parse(item.data))){
          for(const facility of Array.isArray(batch.facilityIds)?batch.facilityIds:[]){
            if(!labelDates.has(facility)||batch.updatedAt>labelDates.get(facility))labelDates.set(facility,batch.updatedAt);
          }
        }
        for(const inspection of all('SELECT facility,data FROM inspections WHERE tenant=?',u.tenant)){
          const {status,updatedAt}=JSON.parse(inspection.data);
          if(!last.has(inspection.facility)||updatedAt>last.get(inspection.facility).updatedAt)
            last.set(inspection.facility,{status,updatedAt});
        }
        send(res,200,assets.map(asset=>({...parse(asset),lastInspection:last.get(asset.id),labelGeneratedAt:labelDates.get(asset.id)})));return true;
      }
      if(kind==='facilities'&&id&&action==='versions'&&method==='GET'){
        requireRow(u,'facilities',id);
        send(res,200,all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version DESC',
          u.tenant,'facility',id).map(old=>({...JSON.parse(old.data),version:old.version})));return true;
      }
      if(kind==='facilities'&&id&&action==='history'&&method==='GET'){
        const asset=requireRow(u,'facilities',id);
        const records=all('SELECT workorder,version,data FROM inspections WHERE tenant=? AND facility=? ORDER BY workorder',u.tenant,id)
          .flatMap(item=>{
            const order=row(u,'workorders',item.workorder);
            if(!order||order.customer!==asset.customer)return [];
            const workorder=parse(order);
            const data=JSON.parse(item.data);
            const task=get('SELECT snapshot FROM tasks WHERE tenant=? AND workorder=? AND facility=?',u.tenant,item.workorder,id);
            const revisions=all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version',
              u.tenant,'inspection',JSON.stringify([item.workorder,id]));
            return [presentInspectionHistory({...data,facilityId:id,version:item.version,workorder},workorder,
              task?JSON.parse(task.snapshot):null,revisions)];
          }).sort((a,b)=>String(b.observedOn||b.updatedAt||'').localeCompare(String(a.observedOn||a.updatedAt||'')));
        send(res,200,records);return true;
      }
      if(kind==='facility-defense-line'&&method==='POST'){
        const payload=await body(req,65536);
        send(res,200,drawings.assignDefenseLines(u,payload,req.headers['idempotency-key']));return true;
      }
      if(kind==='drawings'&&id&&action==='history'&&method==='GET'){
        requireRow(u,'drawings',id);
        send(res,200,all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version DESC',
          u.tenant,'drawing',id).map(old=>({version:old.version,...JSON.parse(old.data)})));return true;
      }
      if(kind==='drawings'&&id){
        if(action==='publication-check'&&method==='POST'){
          send(res,200,drawings.publish(u,id,await body(req),undefined,true));return true;
        }
        if(action==='publish'&&method==='PUT'){
          send(res,200,drawings.publish(u,id,await body(req),req.headers['idempotency-key']));return true;
        }
        if(action==='deletion-impact'&&method==='GET'){
          admin(u);send(res,200,drawings.preview(u,id));return true;
        }
        if(!action&&method==='DELETE'){
          admin(u);send(res,200,drawings.remove(u,id,await body(req,8192),req.headers['idempotency-key']));return true;
        }
      }
      if(['contracts','workorders','reports'].includes(kind)&&id&&action==='trace'&&method==='GET'){
        if(kind==='contracts'){send(res,200,buildContractTrace(u,id));return true;}
        if(kind==='workorders'){send(res,200,buildWorkorderTrace(u,id));return true;}
        send(res,200,buildReportTrace(u,id));return true;
      }
      if(kind==='workorders'&&id&&action==='draft'){
        const wo=requireRow(u,'workorders',id);
        if(method==='GET'){
          const draft=row(u,'service-draft',id);
          send(res,200,draft?parse(draft):{empty:true,workorderId:id});return true;
        }
        if(method==='POST'||method==='PUT'){
          if(parse(wo).status==='done') fail(409,'已完成工单不能覆盖施工草稿');
          const payload=await body(req,128*1024);
          const saved=transaction(()=>{
            const prev=row(u,'service-draft',id);
            const data={
              ...payload,workorderId:id,customerId:wo.customer,contractId:parse(wo).contractId||null,
              updatedBy:u.id,updatedAt:new Date().toISOString(),
            };
            const version=(prev?.version||0)+1;
            run('INSERT INTO entities VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,kind,id) DO UPDATE SET version=excluded.version,data=excluded.data',
              u.tenant,'service-draft',id,wo.customer,version,JSON.stringify(data));
            if(parse(wo).status==='pending'){
              const current=parse(wo);
              current.status='saved';
              current.updatedAt=data.updatedAt;
              run('UPDATE entities SET data=? WHERE tenant=? AND kind=? AND id=?',JSON.stringify(current),u.tenant,'workorders',id);
            }
            return parse(row(u,'service-draft',id));
          });
          send(res,200,saved);return true;
        }
      }
      if(kind==='workorders'&&id&&action){
        const wo=requireRow(u,'workorders',id);
        if(action==='tasks'&&(method==='GET'||method==='POST'&&child==='initialize')){
          if(method==='POST') transaction(()=>{
            const known=get('SELECT 1 FROM task_batches WHERE tenant=? AND workorder=?',u.tenant,id);
            if(known)return;
            const oldTasks=get('SELECT 1 FROM tasks WHERE tenant=? AND workorder=? LIMIT 1',u.tenant,id);
            if(!oldTasks&&parse(wo).status==='done')fail(409,'已完工的旧工单须人工核对应检清单');
            const contract=parse(requireRow(u,'contracts',parse(wo).contractId));
            if(!oldTasks){
              for(const asset of all("SELECT * FROM entities WHERE tenant=? AND kind='facilities' AND customer=?",u.tenant,wo.customer)){
                const facility=parse(asset);
                if(!usableFacility(facility))continue;
                if(Array.isArray(contract.facilityIds)&&!contract.facilityIds.includes(asset.id))continue;
                run('INSERT INTO tasks VALUES(?,?,?,?)',u.tenant,id,asset.id,JSON.stringify(facility));
              }
            }
            run('INSERT INTO task_batches VALUES(?,?,?)',u.tenant,id,new Date().toISOString());
            audit(u,'tasks.initialize',id);
          });
          const tasks=inspectionList(u,wo);
          const initialized=!!tasks.length||!!get('SELECT 1 FROM task_batches WHERE tenant=? AND workorder=?',u.tenant,id);
          send(res,200,{tasks,total:tasks.length,done:tasks.filter(item=>item.result).length,initialized,
            abnormal:tasks.filter(item=>item.result&&inspectionDictionary.normalize(item.result.status)!=='已检查').length});
          return true;
        }
        if(action==='inspections'&&child&&method==='GET'){
          const item=inspectionList(u,wo).find(row=>row.facilityId===child);
          if(!item)fail(404,'找不到设施巡查任务');
          const historyRows=all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version DESC',
            u.tenant,'inspection',JSON.stringify([wo.id,child]));
          const history=historyRows.map(row=>({version:row.version,...JSON.parse(row.data)}));
          const presented=item.result?presentInspectionHistory({...item.result,facilityId:item.facilityId,version:item.version},
            parse(wo),item.facility,historyRows):null;
          send(res,200,{...item,result:presented||item.result,history});return true;
        }
        if(action==='tasks'&&method==='PUT'){
          const data=await body(req);
          if(!Array.isArray(data.facilityIds)||!Array.isArray(data.previousIds)||
              [...data.facilityIds,...data.previousIds].some(value=>typeof value!=='string'))fail(400,'无效的应检设施范围');
          transaction(()=>{
            const order=requireRow(u,'workorders',id);
            if(parse(order).status==='done')fail(409,'工单已完成');
            const tasks=inspectionList(u,order),previous=tasks.map(task=>task.facilityId);
            if(JSON.stringify([...previous].sort())!==JSON.stringify([...new Set(data.previousIds)].sort()))
              fail(409,'应检清单已更新，请刷新后重试');
            const next=new Set(data.facilityIds);
            for(const task of tasks){
              if(next.has(task.facilityId))continue;
              if(task.result)fail(409,'已有巡查结果的设施不能移出应检清单');
              run('DELETE FROM tasks WHERE tenant=? AND workorder=? AND facility=?',u.tenant,id,task.facilityId);
            }
            for(const facilityId of next){
              if(previous.includes(facilityId))continue;
              const asset=requireRow(u,'facilities',facilityId),facility=parse(asset);
              if(asset.customer!==wo.customer||!usableFacility(facility))
                fail(409,'仅能添加同一客户的在用设施');
              run('INSERT INTO tasks VALUES(?,?,?,?)',u.tenant,id,asset.id,JSON.stringify(facility));
            }
            audit(u,'tasks.update',id);
          });
          send(res,200,{ok:true});return true;
        }
        if(action==='tasks'&&method==='POST'){
          const data=await body(req);
          if(!Array.isArray(data.facilityIds)||!data.facilityIds.length)fail(400,'请选择设施');
          transaction(()=>{
            if(parse(requireRow(u,'workorders',id)).status==='done')fail(409,'工单已完成');
            for(const facilityId of new Set(data.facilityIds)){
              const facility=requireRow(u,'facilities',facilityId);
              if(facility.customer!==wo.customer)fail(409,'设施与工单不属于同一客户');
              if(!usableFacility(parse(facility)))fail(409,'仅能添加在用设施');
              run('INSERT OR IGNORE INTO tasks VALUES(?,?,?,?)',u.tenant,id,facilityId,JSON.stringify(parse(facility)));
            }
            audit(u,'tasks.assign',id);
          });
          send(res,200,{ok:true});return true;
        }
        if(action==='inspections'&&child&&method==='PUT'){
          const data=await body(req,128*1024),key=req.headers['idempotency-key'];
          if(typeof key!=='string'||!/^[-\w]{8,100}$/.test(key))fail(400,'缺少有效幂等键');
          const digest=hash(JSON.stringify([id,child,data]));
          const result=transaction(()=>{
            const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,key);
            if(prior){if(prior.digest!==digest)fail(409,'幂等键已用于其他提交');return JSON.parse(prior.data);}
            const value=writeInspection(u,requireRow(u,'workorders',id),child,data);
            run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,key,digest,JSON.stringify(value));return value;
          });
          send(res,200,result);return true;
        }
      }
      if(kind==='workorders'&&id&&action==='archive'){
        const wo=requireRow(u,'workorders',id);
        if(method==='GET'){
          const result=requireRow(u,'service-record',id);
          if(child==='history'){
            const history=all("SELECT version,data FROM revisions WHERE tenant=? AND kind='service-record' AND object=? ORDER BY version DESC",u.tenant,id)
              .map(row=>{const {fileId,updatedAt,reason}=JSON.parse(row.data);return {version:row.version,fileId,updatedAt,reason};});
            send(res,200,history);return true;
          }
          send(res,200,parse(result));return true;
        }
        if(method==='POST'||method==='PUT'){
          const data=await body(req);
          const result=transaction(()=>{
            const current=requireRow(u,'workorders',id),previous=row(u,'service-record',id);
            const {fileId,signatures,details,reason,attachments={}}=data;
            if(previous&&method==='POST'&&parse(previous).fileId===fileId) return parse(previous);
            if(previous&&method==='POST'||!previous&&method==='PUT')fail(409,'归档操作与当前状态不符');
            if(previous){
              if(data.version!==previous.version||!String(reason||'').trim())fail(409,'修订需要当前版本及原因');
            }
            if(!signatures||!['staff','client'].every(side=>signatures[side]?.confirmed&&signatures[side]?.name&&signatures[side]?.fileId))fail(400,'缺少双方确认签名');
            for(const side of ['staff','client']){
              const signature=fileFor(u,signatures[side].fileId);
              if(signature.customer!==wo.customer||!signature.type.startsWith('image/'))fail(409,'签名文件归属或类型不正确');
            }
            const file=fileFor(u,fileId);
            if(file.customer!==wo.customer||file.type!=='application/pdf')fail(409,'PDF 归属或类型不正确');
            for(const ids of Object.values(attachments)){
              if(!Array.isArray(ids))fail(400,'附件格式不正确');
              for(const attachmentId of ids){
                const attachment=fileFor(u,attachmentId);
                if(attachment.customer!==wo.customer||!attachment.type.startsWith('image/'))fail(409,'附件归属或类型不正确');
              }
            }
            const tasks=inspectionList(u,current);
            if(!tasks.length&&!get('SELECT 1 FROM task_batches WHERE tenant=? AND workorder=?',u.tenant,id))fail(409,'应检清单尚未初始化');
            if(tasks.some(task=>!task.result))fail(409,'仍有未提交巡查的应检设施');
            if(!previous&&(!data.inspectionVersions||typeof data.inspectionVersions!=='object'||Array.isArray(data.inspectionVersions)||
              tasks.length!==Object.keys(data.inspectionVersions).length||
              tasks.some(task=>data.inspectionVersions[task.facilityId]!==task.version)))
              fail(409,'生成 PDF 期间巡查数据已更新，请重新同步后再归档');

            if(!details||!Array.isArray(details.devices)||!details.meta||details.meta.workorderNo!==(parse(current).no||parse(current).name))
              fail(400,'施工快照工单编号或设施数据无效');
            {
              const woData=parse(current);
              const contractData=parse(requireRow(u,'contracts',woData.contractId));
              const expect={
                customerId:wo.customer,
                contractId:woData.contractId,
                contractVersionId:woData.contractVersionId||null,
                serviceUnitId:woData.serviceUnitId||null,
                serviceUnitNameSnapshot:woData.serviceUnitNameSnapshot||null,
                serviceUnitLicenseSnapshot:woData.serviceUnitLicenseSnapshot||null,
              };
              const meta=details.meta||{};
              const mismatches=[];
              for(const key of Object.keys(expect)){
                if(expect[key]==null||expect[key]==='')continue;
                if(Object.hasOwn(meta,key)&&meta[key]!=null&&meta[key]!==''&&String(meta[key])!==String(expect[key]))
                  mismatches.push(key);
              }
              /* company 写入 PDF 前必须与正式乙方快照一致；禁止归档后再静默改写导致库与 PDF 不一致 */
              if(expect.serviceUnitNameSnapshot&&Object.hasOwn(meta,'company')&&meta.company!=null&&meta.company!==''&&
                String(meta.company)!==String(expect.serviceUnitNameSnapshot))
                mismatches.push('company');
              if(mismatches.length)
                fail(409,'施工归档正式关联字段与工单/合同版本不一致：'+mismatches.join(','),'SERVICE_RELATION_MISMATCH');
              if(expect.serviceUnitNameSnapshot||expect.serviceUnitId||expect.serviceUnitLicenseSnapshot){
                Object.assign(details.meta,{
                  customerId:expect.customerId,
                  contractId:expect.contractId,
                  contractVersionId:expect.contractVersionId,
                  serviceUnitId:expect.serviceUnitId,
                  serviceUnitNameSnapshot:expect.serviceUnitNameSnapshot,
                  serviceUnitLicenseSnapshot:expect.serviceUnitLicenseSnapshot,
                  company:expect.serviceUnitNameSnapshot,
                });
              }else{
                /* 历史缺少可靠乙方身份：不编造 ID/名称，保留客户端已有字段供人工核对 */
                Object.assign(details.meta,{
                  customerId:expect.customerId,
                  contractId:expect.contractId,
                  contractVersionId:expect.contractVersionId,
                });
              }
            }
            if(details.snapshotFormat===1){
              const scope=details.devices.filter(device=>device.sharedFacility),byId=new Map(scope.map(device=>[device.sharedFacility,device]));
              const countsMatch=(left,right)=>{
                const meaningful=value=>Object.entries(value||{}).filter(([,amount])=>amount!=null&&amount!=='')
                  .map(([key,amount])=>[key,String(amount)]).sort();
                return JSON.stringify(meaningful(left))===JSON.stringify(meaningful(right));
              };
              if(scope.length!==byId.size||scope.length!==tasks.length||tasks.some(task=>{
                const device=byId.get(task.facilityId);
                return !device||device.sharedVersion!==task.version||device.st!==inspectionDictionary.normalize(task.result.status)||
                  (device.action||'')!==(task.result.action||'')||!countsMatch(device.counts,task.result.counts)||
                  !countsMatch(device.sharedMaterials,task.result.materials)||!countsMatch(device.sharedMaterialUnits,task.result.materialUnits)||
                  (device.sharedMaterialProducts?.bait?.id||'')!==(task.result.materialProducts?.bait?.id||'');
              }))fail(409,'施工快照与共享巡查不同，请重新同步并生成 PDF');
              for(const material of details.chems||[]){
                if(material.consKey!=='bait'||material.unit==null)continue;
                if(material.unit!=='g'||[material.inQty,material.useQty,material.outQty].some(q=>q!=null&&q!==''&&(!Number.isFinite(Number(q))||Number(q)<0)))
                  fail(400,'施工鼠饵材料须具有有效的克数');
              }
            }
            if(previous)run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'service-record',id,previous.version,previous.data);
            const version=(previous?.version||0)+1;
            const value={customerId:wo.customer,workorderId:id,fileId,pdfDigest:file.digest,signatures,details,attachments,inspections:tasks,reason,
              completedAt:parse(previous)?.completedAt||new Date().toISOString(),updatedAt:new Date().toISOString(),actor:u.id};
            run('INSERT INTO entities VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,kind,id) DO UPDATE SET version=excluded.version,data=excluded.data',
              u.tenant,'service-record',id,wo.customer,version,JSON.stringify(value));
            bindFile(u,fileId);
            for(const side of ['staff','client']) bindFile(u,signatures[side].fileId);
            for(const ids of Object.values(attachments)) for(const attachmentId of ids) bindFile(u,attachmentId);
            if(!previous){
              const nowIso=new Date().toISOString();
              const order=parse(current);
              const next={
                ...order,
                status:'done',
                completedAt:order.completedAt||nowIso,
                completedOn:order.completedOn||shanghaiDate(nowIso),
              };
              const serviceDate=order.serviceDate||parseObservedOn(details?.meta?.date);
              if(serviceDate)next.serviceDate=serviceDate;
              run('UPDATE entities SET version=version+1,data=? WHERE tenant=? AND kind=? AND id=?',
                JSON.stringify(next),u.tenant,'workorders',id);
            }
            finance.applyMaterialDelta(u,current,previous?parse(previous):null,{...value,id,version});
            audit(u,previous?'service.revise':'service.complete',id);
            return {...value,id,version};
          });
          send(res,200,result);return true;
        }
      }
      if(kind==='labels'&&!id&&method==='POST'){
        const data=await body(req,128*1024);
        if(!data.customerId||!Array.isArray(data.facilityIds)||!data.facilityIds.length||data.facilityIds.length>10000)
          fail(400,'请选择同一客户的已发布设施');
        if(data.mode!=null&&data.mode!=='official'&&data.mode!=='test')fail(400,'标签模式不正确');
        const labelOrigin=labelOriginConfig(process.env.SIMAX_PUBLIC_ORIGIN||'');
        const mode=data.mode==='official'||data.mode==='test'?data.mode:(labelOrigin.officialEligible?'official':'test');
        if(mode==='official'&&!labelOrigin.officialEligible)
          fail(400,labelOrigin.kind==='public-ip'?labelOrigin.reason:(labelOrigin.reason||'当前地址不满足正式标签生成条件'));
        if(data.mode==='test'&&labelOrigin.origin&&!labelOrigin.testEligible)
          fail(400,labelOrigin.reason||'未配置公开访问地址');
        const facilityIds=[...new Set(data.facilityIds)];
        const label=transaction(()=>{
          for(const facilityId of facilityIds){
            const asset=requireRow(u,'facilities',facilityId);
            if(asset.customer!==data.customerId||!parse(asset).qrToken||!usableFacility(parse(asset)))
              fail(409,'有未发布或归属不一致的标签设施');
          }
          return writeEntity(u,'labels',randomUUID(),{customerId:data.customerId,facilityIds,official:mode==='official',labelMode:mode,origin:labelOrigin.origin});
        });
        send(res,201,label);return true;
      }
      if(kinds.has(kind)&&id&&action==='history'&&method==='GET'&&kind==='service-units'){
        requireRow(u,'service-units',id);
        const history=all("SELECT version,data FROM revisions WHERE tenant=? AND kind='service-unit' AND object=? ORDER BY version DESC",u.tenant,id)
          .map(row=>{
            const data=JSON.parse(row.data);
            return {version:row.version,updatedAt:data.updatedAt||null,updatedBy:data.updatedBy||null,
              name:data.name,qualificationNo:data.qualificationNo,enabled:data.enabled!==false,status:data.status||null};
          });
        send(res,200,history);return true;
      }
      if(['surveys','quotes','proposals','reports'].includes(kind)&&id&&action==='files'&&method==='POST'){
        const payload=await body(req);
        send(res,200,transaction(()=>attachRecordFile(u,kind,id,payload)));return true;
      }
      if(kinds.has(kind)&&id&&action==='history'&&method==='GET'&&['surveys','quotes','proposals','reports','contracts'].includes(kind)){
        const current=requireRow(u,kind,id);
        const currentData=parse(current);
        const history=all('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? ORDER BY version DESC',u.tenant,revisionKinds[kind],id)
          .map(row=>{
            const data=JSON.parse(row.data);
            return {version:row.version,updatedAt:data.updatedAt||null,updatedBy:data.updatedBy||null,
              name:data.name||data.proj||data.no||null,status:data.status||null,current:false};
          });
        send(res,200,[{
          version:current.version,current:true,updatedAt:currentData.updatedAt||null,updatedBy:currentData.updatedBy||null,
          name:currentData.name||currentData.proj||currentData.no||null,status:currentData.status||null,
        },...history]);return true;
      }
      if(kinds.has(kind)&&id&&action==='relations'&&method==='GET'&&kind==='service-units'){
        requireRow(u,'service-units',id);
        const visible=item=>u.role==='admin'||allowed(u,item.customerId||item.id);
        const customers=all("SELECT id,data FROM entities WHERE tenant=? AND kind='customers' AND json_extract(data,'$.serviceUnitId')=?",u.tenant,id)
          .map(item=>{const data=JSON.parse(item.data);return {id:item.id,name:data.name};})
          .filter(item=>visible({id:item.id,customerId:item.id}));
        const contracts=all("SELECT id,customer,data FROM entities WHERE tenant=? AND kind='contracts' AND json_extract(data,'$.serviceUnitId')=?",u.tenant,id)
          .map(item=>{const data=JSON.parse(item.data);return {id:item.id,customerId:item.customer,name:data.name||data.no,status:data.status||null};})
          .filter(visible);
        const workorders=all("SELECT id,customer,data FROM entities WHERE tenant=? AND kind='workorders' AND json_extract(data,'$.serviceUnitId')=?",u.tenant,id)
          .map(item=>{const data=JSON.parse(item.data);return {id:item.id,customerId:item.customer,no:data.no||data.name,status:data.status||null};})
          .filter(visible);
        /* referenced 只反映当前用户可见关联，避免间接泄露未授权客户是否存在 */
        send(res,200,{customers,contracts,workorders,referenced:!!(customers.length||contracts.length||workorders.length)});return true;
      }
      if(kinds.has(kind)&&!action){
        if(method==='GET'){
          if(id){
            const current=requireRow(u,kind,id);
            const want=url.searchParams.get('version');
            if(want!=null&&want!==''){
              const version=Number(want);
              if(!Number.isInteger(version)||version<1) fail(400,'版本号无效');
              if(current.version===version){
                const item=finance.redactRecord(u,kind,parse(current));
                if(!item) fail(403,'没有查看该记录的权限');
                send(res,200,item); return true;
              }
              const rev=get('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? AND version=?',
                u.tenant,revisionKinds[kind]||kind,id,version);
              if(!rev) fail(404,'找不到该历史版本');
              const historical=finance.redactRecord(u,kind,{...JSON.parse(rev.data),id,version:rev.version,historical:true});
              if(!historical) fail(403,'没有查看该记录的权限');
              send(res,200,historical);return true;
            }
            const currentItem=finance.redactRecord(u,kind,parse(current));
            if(!currentItem) fail(403,'没有查看该记录的权限');
            send(res,200,currentItem);return true;
          }
          let result=all('SELECT * FROM entities WHERE tenant=? AND kind=?',u.tenant,kind).filter(item=>kind==='service-units'||allowed(u,item.customer)).map(parse);
          const filterCustomer=url.searchParams.get('customerId');
          if(filterCustomer) result=result.filter(item=>item.customerId===filterCustomer||item.id===filterCustomer);
          if(kind==='drawings'&&url.searchParams.get('includeArchived')!=='1')result=result.filter(item=>item.status!=='archived');
          if(kind==='facilities'&&url.searchParams.get('active')==='1')result=result.filter(usableFacility);
          if(kind==='service-units'&&url.searchParams.get('active')==='1')
            result=result.filter(item=>item.enabled!==false&&item.status!=='disabled'&&item.status!=='inactive');
          if(['surveys','quotes','proposals','reports'].includes(kind)&&url.searchParams.get('status'))
            result=result.filter(item=>item.status===url.searchParams.get('status'));
          if(kind==='workorders'&&url.searchParams.get('contractId'))
            result=result.filter(item=>item.contractId===url.searchParams.get('contractId'));
          if(kind==='reports'&&url.searchParams.get('contractId'))
            result=result.filter(item=>item.contractId===url.searchParams.get('contractId'));
          if(kind==='drawings'&&url.searchParams.get('summary')==='1')
            result=result.map(({document,...item})=>({...item,paperSize:document?.paperSize,pointCount:document?.points?.length||0}));
          result=result.map(item=>finance.redactRecord(u,kind,item)).filter(Boolean);
          send(res,200,result);return true;
        }
        if(method==='DELETE'&&kind==='service-units'){
          admin(u);
          requireRow(u,'service-units',id);
          const linked=all("SELECT 1 AS n FROM entities WHERE tenant=? AND ((kind='customers' AND json_extract(data,'$.serviceUnitId')=?) OR (kind='contracts' AND json_extract(data,'$.serviceUnitId')=?) OR (kind='workorders' AND json_extract(data,'$.serviceUnitId')=?)) LIMIT 1",
            u.tenant,id,id,id);
          if(linked.length)fail(409,'乙方服务单位已被客户/合同/工单引用，不允许物理删除，请改为停用','SERVICE_UNIT_IN_USE');
          fail(409,'乙方服务单位不允许物理删除，请改为停用','SERVICE_UNIT_DELETE_FORBIDDEN');
        }
        if(method==='POST'||method==='PUT'){
          if(kind==='service-units')admin(u);
          if(kind==='customers'&&!grant(u,'customers',method==='POST'?'create':'edit'))fail(403,'没有客户操作权限');
          const data=await body(req);
          const idempotencyKey=req.headers['idempotency-key'];
          const failGrant=process.env.SIMAX_TEST_MODE==='1'&&data.__testFailGrant===true;
          delete data.__testFailGrant;
          const recordId=id||(method==='POST'?randomUUID():'');
          if(!recordId||!/^[-\w]{1,100}$/.test(recordId))fail(400,'记录 ID 无效');
          let replayed=false,customerDigest='',unitDigest='',recordDigest='';
          const value=transaction(()=>{
            if(method==='POST'&&['surveys','quotes','proposals'].includes(kind)&&idempotencyKey){
              if(typeof idempotencyKey!=='string'||!/^[-\w]{8,120}$/.test(idempotencyKey))fail(400,'缺少有效幂等键');
              recordDigest=sharedRecordDigest(kind,data);
              const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,kind+':'+idempotencyKey);
              if(prior){
                if(prior.digest!==recordDigest)fail(409,'幂等键已用于其他提交');
                const stored=JSON.parse(prior.data);
                authorize(u,stored.customerId||stored.customer);
                replayed=true;return stored;
              }
            }
            if(method==='POST'&&kind==='customers'&&idempotencyKey){
              if(typeof idempotencyKey!=='string'||!/^[-\w]{8,120}$/.test(idempotencyKey))fail(400,'缺少有效幂等键');
              customerDigest=customerRequestDigest(data);
              const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'customer:'+idempotencyKey);
              if(prior){
                if(prior.digest!==customerDigest)fail(409,'幂等键已用于其他提交');
                const stored=JSON.parse(prior.data);
                authorize(u,stored.id);
                replayed=true;return stored;
              }
            }
            const previous=row(u,kind,recordId);
            if(method==='PUT'&&!previous)fail(404,'找不到业务记录');
            if(method==='POST'&&previous)fail(409,'记录已存在');
            if(method==='POST'&&kind==='workorders'){
              const no=String(data.no||data.name||'').trim();
              const twins=all("SELECT * FROM entities WHERE tenant=? AND kind='workorders'",u.tenant)
                .filter(item=>parse(item).contractId===data.contractId&&String(parse(item).no||parse(item).name||'')===no);
              if(twins.length){
                authorize(u,twins[0].customer);
                replayed=true;return parse(twins[0]);
              }
            }
            if(previous)authorize(u,previous.customer);
            const existing=parse(previous);
            if(kind==='drawings'&&(drawings.deleted(u,recordId)||existing?.published||existing?.status==='archived'))
              fail(409,'请使用图纸正式发布接口');
            if(kind==='facilities'&&(existing?.drawingId!==data.drawingId||existing?.pointId!==data.pointId)&&
              (existing?.drawingId||data.drawingId))fail(409,'设施点位归属只能通过图纸发布维护');
            if(kind==='facilities'&&existing?.retiredByDrawing&&data.status!=='retired')
              fail(409,'随图纸撤除的设施不能直接恢复为在用');
            if(kind==='service-units'&&previous&&!Number.isInteger(data.version))
              fail(400,'更新乙方必须提交打开档案时的版本号，不能省略','SERVICE_UNIT_VERSION_REQUIRED');
            if(method==='POST'&&kind==='service-units'&&idempotencyKey){
              if(typeof idempotencyKey!=='string'||!/^[-\w]{8,120}$/.test(idempotencyKey))fail(400,'缺少有效幂等键');
              unitDigest=hash(JSON.stringify({
                name:String(data.name||'').trim(),addr:String(data.addr||'').trim(),
                qualificationNo:String(data.qualificationNo||'').trim(),contact:String(data.contact||'').trim(),
                phone:String(data.phone||'').trim(),enabled:data.enabled!==false,
                legalRepresentative:String(data.legalRepresentative||'').trim(),
                remark:String(data.remark||'').trim(),short:String(data.short||'').trim(),
              }));
              const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'service-unit:'+idempotencyKey);
              if(prior){
                if(prior.digest!==unitDigest)fail(409,'幂等键已用于其他乙方提交');
                replayed=true;return JSON.parse(prior.data);
              }
            }
            const saved=writeEntity(u,kind,recordId,data);
            if(method==='POST'&&['surveys','quotes','proposals'].includes(kind)&&idempotencyKey&&recordDigest)
              run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,kind+':'+idempotencyKey,recordDigest,JSON.stringify(saved));
            if(method==='POST'&&kind==='service-units'&&idempotencyKey&&unitDigest)
              run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'service-unit:'+idempotencyKey,unitDigest,JSON.stringify(saved));
            if(method==='POST'&&kind==='customers'){
              if(failGrant)fail(500,'模拟授权失败','GRANT_FAILED');
              if(u.role==='employee'){
                const account=get('SELECT customers FROM users WHERE id=?',u.id);
                const before=JSON.parse(account.customers),after=before.includes(saved.id)?before:[...before,saved.id];
                const at=new Date().toISOString();
                run('UPDATE users SET customers=?,updated_at=?,permission_version=permission_version+1 WHERE id=?',JSON.stringify(after),at,u.id);
                const version=get('SELECT permission_version AS version FROM users WHERE id=?',u.id).version;
                run('INSERT INTO account_history(tenant,subject,actor,event,at,data) VALUES(?,?,?,?,?,?)',u.tenant,u.id,u.id,'customer.auto-grant',at,
                  JSON.stringify({customerId:saved.id,beforeCustomerIds:before,afterCustomerIds:after,granted:after.filter(item=>!before.includes(item)),revoked:[],permissionVersion:version}));
              }
              if(all("SELECT id FROM entities WHERE tenant=? AND kind='customers' AND json_extract(data,'$.name')=?",u.tenant,saved.name).length>1)
                saved.duplicateNameWarning=true;
              if(idempotencyKey)run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'customer:'+idempotencyKey,customerDigest,JSON.stringify(saved));
            }
            return saved;
          });
          send(res,replayed?200:method==='POST'?201:200,value);return true;
        }
      }
      fail(404,'API 不存在');
    }catch(error){
      if(!error.status)console.error(error);
      send(res,error.status||500,{error:error.status?error.message:'服务端处理失败',code:error.code,details:error.details});
    }
    return true;
  }
  async function withPinnedFiles(work){
    filePins++;
    try{return await work();}
    finally{if(--filePins===0)drawings.purgeFiles();}
  }
  return {handle,db,tenantContext,sessionFor:accounts.sessionFor,reauthenticate:accounts.reauthenticate,canModule,
    close:()=>database.close(db),backup:name=>database.snapshot(db,name),withPinnedFiles};
}
