import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {grant} from './account-permissions.mjs';
import {buildMonitoringStats,shiftWindow} from './monitoring-stats.mjs';
import {buildReportPdf,renderReportHtml} from './pdf-report.mjs';
import {buildReportModel,objectiveText,presentReport,reportRuleCatalog,ruleDigest,ruleLogMatches} from './report-charts.mjs';

const TYPES={monthly:'月度服务报告',quarterly:'季度服务报告',annual:'年度服务报告',custom:'自定义期间服务报告'};
const SECTION_KEYS=['cover','execution','facilities','rodent','flying','devices','areas','otherPests','issues','narrative'];
const DECISIONS=['omit-pending','internal-candidate'];
const CONFIRMABLE=['crossMonth','baitRate','baitClass','rodentRate','improvementCutoff'];
const PHOTO_LIMIT=30;
const PHOTO_BYTES=2*1024*1024;

function monthEnd(month){
  return new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
}
function shiftYear(iso){
  return (Number(iso.slice(0,4))-1)+iso.slice(4);
}
function naturalPeriod(from,to){
  if(from.endsWith('-01')&&to===monthEnd(from.slice(0,7))&&from.slice(0,7)===to.slice(0,7))return true;
  const quarterStarts=['01','04','07','10'];
  if(quarterStarts.includes(from.slice(5,7))&&from.endsWith('-01')){
    const endMonth=String(Number(from.slice(5,7))+2).padStart(2,'0');
    if(to===monthEnd(from.slice(0,4)+'-'+endMonth))return true;
  }
  return from.endsWith('-01-01')&&to===from.slice(0,4)+'-12-31';
}
function compareEnabled(type,from,to){
  if(type==='monthly'||type==='quarterly'||type==='annual')return true;
  return naturalPeriod(from,to);
}
function can(u,action){
  return grant(u,'report',action);
}

export function createServiceReportStore({run,get,all,transaction,fail,authorize,requireRow,row,parse,audit,hash,storage,issueStats}){
  function periodError(type,from,to){
    if(!TYPES[type])return '报告类型不正确';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return '请选择有效报告期间';
    if(type==='monthly'&&!(from.endsWith('-01')&&to===monthEnd(from.slice(0,7))))return '正式月报必须使用自然月';
    if(type==='quarterly'){
      const month=Number(from.slice(5,7));
      const quarterEnd=monthEnd(from.slice(0,4)+'-'+String(month+2).padStart(2,'0'));
      if(![1,4,7,10].includes(month)||!from.endsWith('-01')||to!==quarterEnd)return '正式季报必须使用自然季度';
    }
    if(type==='annual'&&!(from.endsWith('-01-01')&&to.endsWith('-12-31')&&from.slice(0,4)===to.slice(0,4)))return '正式年报必须使用自然年';
    return '';
  }
  function loadBundle(u,customerId){
    const customer=parse(requireRow(u,'customers',customerId));
    const workorders=all("SELECT * FROM entities WHERE tenant=? AND kind='workorders' AND customer=?",u.tenant,customerId).map(parse);
    const orderIds=new Set(workorders.map(item=>item.id));
    const facilities=all("SELECT * FROM entities WHERE tenant=? AND kind='facilities' AND customer=?",u.tenant,customerId).map(parse);
    const tasks=all('SELECT workorder,facility,snapshot FROM tasks WHERE tenant=?',u.tenant)
      .filter(item=>orderIds.has(item.workorder))
      .map(item=>({workorderId:item.workorder,facilityId:item.facility,snapshot:JSON.parse(item.snapshot)}));
    const inspections=all('SELECT workorder,facility,version,data FROM inspections WHERE tenant=?',u.tenant)
      .filter(item=>orderIds.has(item.workorder))
      .map(item=>({workorderId:item.workorder,facilityId:item.facility,version:item.version,data:JSON.parse(item.data)}));
    return {customer,workorders,facilities,tasks,inspections};
  }
  function queryOf(spec,from,to,scope){
    return {
      customerId:spec.customerId,from,to,scope,grain:'month',pageSize:'all',
      contractIds:[].concat(spec.contractIds||[]).filter(Boolean),
      facilityIds:[].concat(spec.facilityIds||[]).filter(Boolean),
      pest:spec.pest||'',site:spec.site||'',building:spec.building||'',floor:spec.floor||'',
      area:spec.area||'',defenseLine:spec.defenseLine||'',facilityType:spec.facilityType||'',
    };
  }
  function runStats(bundle,spec,from,to,scope){
    return buildMonitoringStats({
      customer:bundle.customer,facilities:bundle.facilities,workorders:bundle.workorders,
      tasks:bundle.tasks,inspections:bundle.inspections,query:queryOf(spec,from,to,scope),
    });
  }
  function compute(u,spec){
    const error=periodError(spec.type,spec.from,spec.to);
    if(error)fail(400,error);
    const bundle=loadBundle(u,spec.customerId);
    const contractIds=[].concat(spec.contractIds||[]).filter(Boolean);
    for(const contractId of contractIds){
      const contract=requireRow(u,'contracts',contractId);
      if(contract.customer!==spec.customerId)fail(409,'合同不属于当前客户');
    }
    const facilityIds=[].concat(spec.facilityIds||[]).filter(Boolean);
    const known=new Set(bundle.facilities.map(item=>item.id));
    if(facilityIds.some(id=>!known.has(id)))fail(409,'设施不属于当前客户');
    const stats=runStats(bundle,spec,spec.from,spec.to,'formal');
    const internal=runStats(bundle,spec,spec.from,spec.to,'internal');
    const trendFrom=spec.from.slice(0,4)+'-01-01';
    const trend=runStats(bundle,spec,trendFrom,spec.to,'formal');
    const previousTrend=runStats(bundle,spec,shiftYear(trendFrom),shiftYear(spec.to),'formal');
    const comparable=compareEnabled(spec.type,spec.from,spec.to);
    const yoyWindow=comparable?shiftWindow(spec.from,spec.to,'yoy'):null;
    const momWindow=comparable?shiftWindow(spec.from,spec.to,'mom'):null;
    const previousPeriod=yoyWindow?runStats(bundle,spec,yoyWindow.from,yoyWindow.to,'formal'):null;
    const momPeriod=momWindow?runStats(bundle,spec,momWindow.from,momWindow.to,'formal'):null;
    const issues=issueStats(u,{customerId:spec.customerId,from:spec.from,to:spec.to});
    const yoyIssues=yoyWindow?issueStats(u,{customerId:spec.customerId,from:yoyWindow.from,to:yoyWindow.to}):null;
    const momIssues=momWindow?issueStats(u,{customerId:spec.customerId,from:momWindow.from,to:momWindow.to}):null;
    const reviewsByIssue=new Map();
    for(const row of all("SELECT data FROM entities WHERE tenant=? AND kind='issue-reviews' AND customer=?",u.tenant,spec.customerId)){
      const review=JSON.parse(row.data);
      if(!review?.issueId||review.voided)continue;
      if(!reviewsByIssue.has(review.issueId))reviewsByIssue.set(review.issueId,[]);
      reviewsByIssue.get(review.issueId).push(review);
    }
    const includedOrders=bundle.workorders.filter(item=>item.status==='done'&&stats.records.some(row=>row.workorderId===item.id));
    const codes=Object.fromEntries(bundle.facilities.map(item=>[item.id,item.code||item.name||item.id]));
    const issueSnapshot={
      rate:issues.rate,rateDisplay:issues.rateDisplay,trackedCount:issues.trackedCount,improvedCount:issues.improvedCount,
      recurrence:issues.recurrence,closedWithoutImprovementCount:issues.closedWithoutImprovementCount,
      closedAfterImprovementCount:issues.closedAfterImprovementCount,areas:issues.areas||[],
      details:(issues.details||[]).map(item=>({
        id:item.id,no:item.no,title:item.title,area:item.area||'',site:item.site||'',building:item.building||'',floor:item.floor||'',
        statusAtPeriodEnd:item.statusAtPeriodEnd,currentStatus:item.currentStatus,confirmedImproved:item.confirmedImproved,recurredInPeriod:item.recurredInPeriod,
        photoIds:item.photoIds||[],
        reviewPhotos:(reviewsByIssue.get(item.id)||item.reviews||[]).filter(review=>review.reviewedOn>=spec.from&&review.reviewedOn<=spec.to).map(review=>({reviewedOn:review.reviewedOn,result:review.result,note:review.note||'',photoIds:review.photoIds||[]})),
      })),
    };
    const model=buildReportModel({
      period:{...stats,issues:issueSnapshot},trend,previousTrend,previousPeriod,momPeriod,
      compareWindows:{yoy:!!yoyWindow,mom:!!momWindow,yoyIssues:yoyIssues?.trackedCount??null,momIssues:momIssues?.trackedCount??null},
      reportType:spec.type,codes,from:spec.from,to:spec.to,
    });
    const logs=confirmedRules(u);
    for(const rule of model.rules){
      const log=logs.get(rule.id);
      if(!log)continue;
      rule.status='logged';
      rule.log={actorName:log.actorName||'',confirmedAt:log.confirmedAt||'',note:log.note||''};
      rule.detail=(rule.detail?rule.detail+' ':'')+'已由 '+(log.actorName||'授权人员')+' 于 '+String(log.confirmedAt||'').slice(0,10)+' 留痕。这不是系统自动认定。';
    }
    for(const item of model.charts){
      if(item.ruleId&&logs.get(item.ruleId)&&item.rule!=='confirmed')item.rule='logged';
    }
    const snapshot={
      computedAt:new Date().toISOString(),
      customerName:bundle.customer.name||'',
      serviceUnitName:bundle.workorders.find(item=>item.serviceUnitNameSnapshot)?.serviceUnitNameSnapshot||'希科智控',
      formalCapture:stats.applicableTotal,
      internalCapture:internal.applicableTotal,
      validWorkorderCount:stats.validWorkorderCount,
      workorderIds:includedOrders.map(item=>item.id),
      // Include revisions even if corrected counts leave the aggregate unchanged.
      historyDigest:hash(JSON.stringify([trend,previousTrend,previousPeriod,momPeriod].map(window=>
        window?.records.map(row=>[row.workorderId,row.facilityId,row.version,row.observedOn,row.counts])))),
      inspectionRefs:stats.records.map(row=>({workorderId:row.workorderId,facilityId:row.facilityId,version:row.version,observedOn:row.observedOn})),
      coverage:stats.coverage,
      totals:stats.totals,
      series:stats.series,
      devices:stats.devices,
      areas:stats.areas,
      defense:stats.defense,
      defenseTrends:stats.defenseTrends,
      defenseTrendsPreviousYear:stats.defenseTrendsPreviousYear,
      bait:stats.bait,
      rodent:stats.rodent,
      flyLampTotal:stats.flyLampTotal,
      speciesMap:stats.speciesMap,
      dateBasis:stats.dateBasis,
      ruleStatus:stats.ruleStatus,
      codes,
      chartMode:spec.chartMode||'both',
      from:spec.from,to:spec.to,type:spec.type,
      trendScope:{from:trendFrom,to:spec.to},
      periodScope:{from:spec.from,to:spec.to},
      issues:issueSnapshot,
      scopeNote:stats.scopeNote,
      rules:model.rules,
      charts:model.charts,
      comparison:model.comparison,
    };
    snapshot.objectiveText=objectiveText(snapshot,false);
    snapshot.narrative=spec.narrative||{};
    return snapshot;
  }
  function fingerprint(snapshot){
    return hash(JSON.stringify({
      formalCapture:snapshot?.formalCapture??null,
      totals:snapshot?.totals||{},
      refs:(snapshot?.inspectionRefs||[]).map(item=>[item.workorderId,item.facilityId,item.version,item.observedOn]),
      history:snapshot.historyDigest,
      comparison:snapshot.comparison,
      issues:snapshot.issues,
      coverage:snapshot.coverage,
      charts:snapshot.charts?.map(({rule,...data})=>data),
    }));
  }
  function nextRevision(u,groupId){
    const used=all("SELECT data FROM entities WHERE tenant=? AND kind='service-reports'",u.tenant)
      .map(row=>JSON.parse(row.data))
      .filter(item=>(item.reportGroupId||'')===groupId)
      .map(item=>Number(item.reportRevision)||0);
    return (used.length?Math.max(...used):0)+1;
  }
  function templateOf(value){
    return value==='brief'||value==='full'||value==='standard'?value:'standard';
  }
  function ruleLogs(u){
    return new Map(all("SELECT id,data FROM entities WHERE tenant=? AND kind='report-rule-log'",u.tenant).map(row=>[row.id,JSON.parse(row.data)]));
  }
  function confirmedRules(u){
    const catalog=new Map(reportRuleCatalog().map(rule=>[rule.id,rule]));
    const matched=new Map();
    for(const [id,log] of ruleLogs(u)){
      const rule=catalog.get(id);
      if(rule&&ruleLogMatches(log,rule))matched.set(id,log);
    }
    return matched;
  }
  function sectionsOf(data){
    const chosen=Array.isArray(data.sections)&&data.sections.length?data.sections:SECTION_KEYS;
    return chosen.filter(key=>SECTION_KEYS.includes(key));
  }
  function present(report,decision){
    const snapshot={...(report.snapshot||{}),reportNo:report.reportNo,reportRevision:report.reportRevision||1,authorName:report.authorName,reviewerName:report.reviewerName,changeNote:report.changeNote||'',narrative:report.narrative||{}};
    return presentReport({snapshot,sections:report.sections||SECTION_KEYS,narrative:report.narrative||{},decision:decision||'',chartMode:report.chartMode,scopeCleared:report.releaseClass==='customer-formal'});
  }
  function readReport(u,id){
    const current=requireRow(u,'service-reports',id);
    const report={...parse(current),id:current.id,version:current.version,customerId:current.customer};
    const shown=present(report,report.ruleDecision||'');
    report.blocks=shown.blocks;
    report.charts=shown.charts;
    report.rules=report.snapshot?.rules||shown.rules;
    if(report.status==='draft'){
      try{report.documentHtml=documentOf(u,report,'');}catch(error){report.documentError=error.message;}
    }
    return report;
  }
  function saveReport(u,report){
    const stored={...report};
    delete stored.blocks;delete stored.charts;delete stored.dataChanged;delete stored.rules;
    run('INSERT INTO entities VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,kind,id) DO UPDATE SET version=excluded.version,data=excluded.data,customer=excluded.customer',
      u.tenant,'service-reports',report.id,report.customerId,report.version,JSON.stringify(stored));
  }
  function draftDigest(data){
    return hash(JSON.stringify([
      data.id||'',Number(data.version)||0,data.customerId||'',[].concat(data.contractIds||[]),[].concat(data.facilityIds||[]),
      data.type||'',data.from||'',data.to||'',data.title||'',[].concat(data.sections||[]),data.pest||'',
      data.narrative||{},data.site||'',data.building||'',data.floor||'',data.area||'',
      data.defenseLine||'',data.facilityType||'',data.chartMode||'',data.changeNote||'',data.template||'',
    ]));
  }
  function preview(u,data){
    if(!can(u,'view')&&!can(u,'create')&&!can(u,'edit')&&!can(u,'submit'))fail(403,'没有查看报告权限');
    const snapshot=compute(u,data);
    const report={customerId:data.customerId,snapshot,sections:sectionsOf(data),narrative:data.narrative||{},chartMode:data.chartMode||'both',template:templateOf(data.template),authorName:data.authorName||'',reviewerName:data.reviewerName||'',reportNo:'',reportRevision:1,changeNote:data.changeNote||''};
    const shown=present(report,'');
    snapshot.objectiveText=shown.objectiveText;
    const documentHtml=documentOf(u,report,'');
    return {snapshot,sections:shown.blocks.map(block=>({key:block.tag,title:block.title,lines:block.lines.map(item=>typeof item==='string'?item:item.text)})),blocks:shown.blocks,charts:shown.charts,rules:snapshot.rules,objectiveText:shown.objectiveText,pendingRules:(snapshot.rules||[]).filter(item=>item.status!=='confirmed').map(item=>item.id),documentHtml,template:report.template};
  }
  function saveDraft(u,data,key,options={}){
    if(typeof key!=='string'||!/^[-\w]{8,100}$/.test(key))fail(400,'缺少有效幂等键');
    if(data.id){
      if(!can(u,'edit'))fail(403,'没有编辑报告权限');
    }else if(options.revising){
      if(!can(u,'edit')&&!can(u,'submit'))fail(403,'没有历史修订权限');
    }else if(!can(u,'create')&&!can(u,'edit'))fail(403,'没有创建报告权限');
    const digest=draftDigest(data);
    return transaction(()=>{
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'service-report:'+key);
      if(prior){
        if(prior.digest!==digest)fail(409,'幂等键已用于其他报告');
        return readReport(u,JSON.parse(prior.data).id);
      }
      let existing=null;
      if(data.id){
        existing=row(u,'service-reports',data.id);
        if(!existing)fail(404,'原报告不存在，不能用指定编号新建');
        authorize(u,existing.customer);
        if(data.customerId&&data.customerId!==existing.customer)fail(409,'不能把已有报告改到其他客户');
        const parsed=parse(existing);
        if(parsed.status==='formal'||parsed.status==='internal-candidate')fail(409,'已归档报告不能直接改写，请生成新版本');
        if(Number(data.version)!==existing.version)fail(409,'报告版本已更新');
        data={...data,customerId:existing.customer};
      }
      const built=compute(u,data);
      const now=new Date().toISOString();
      const id=data.id||randomUUID();
      const previous=existing?parse(existing):null;
      const count=all("SELECT id FROM entities WHERE tenant=? AND kind='service-reports' AND customer=?",u.tenant,data.customerId).length+1;
      const report={
        id,customerId:data.customerId,customerName:built.customerName,
        contractIds:[].concat(data.contractIds||[]),facilityIds:[].concat(data.facilityIds||[]),
        type:data.type,from:data.from,to:data.to,
        title:String(data.title||built.customerName+' '+TYPES[data.type]).slice(0,80),
        authorName:String(data.authorName||u.username||'').slice(0,40),
        reviewerName:String(data.reviewerName||'').slice(0,40),
        pest:data.pest||'',site:data.site||'',building:data.building||'',floor:data.floor||'',
        area:data.area||'',defenseLine:data.defenseLine||'',facilityType:data.facilityType||'',
        chartMode:data.chartMode||'both',template:data.template?templateOf(data.template):(previous?.template||'standard'),
        sections:sectionsOf(data),narrative:data.narrative||{},
        objectiveText:built.objectiveText,snapshot:built,snapshotFingerprint:fingerprint(built),
        status:'draft',version:existing?existing.version+1:1,
        reportGroupId:previous?.reportGroupId||data.reportGroupId||(options.revising?data.reportGroupId:randomUUID()),
        reportRevision:previous?.reportRevision||(options.revising?nextRevision(u,data.reportGroupId):1),
        previousReportId:previous?.previousReportId||data.previousReportId||null,
        reportNo:previous?.reportNo||(options.revising&&data.reportNo?data.reportNo:'BG-'+data.from.slice(0,7).replace('-','')+'-'+String(count).padStart(4,'0')),
        changeNote:String(data.changeNote||previous?.changeNote||'').slice(0,500),
        releaseClass:null,ruleDecision:null,
        createdAt:previous?.createdAt||now,updatedAt:now,createdBy:previous?.createdBy||u.id,
      };
      if(!previous&&!options.revising)report.reportGroupId=report.reportGroupId||randomUUID();
      saveReport(u,report);
      run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'service-report:'+key,digest,JSON.stringify({id}));
      audit(u,'reports.save',id);
      return readReport(u,id);
    });
  }
  function refresh(u,id,data){
    if(!can(u,'edit')&&!can(u,'create'))fail(403,'没有编辑报告权限');
    return transaction(()=>{
      const current=readReport(u,id);
      if(current.status!=='draft')fail(409,'已归档报告不会自动重算');
      if(Number(data.version)!==current.version)fail(409,'报告版本已更新');
      const narrative=data.narrative||current.narrative||{};
      const built=compute(u,{...current,narrative});
      const changed=fingerprint(current.snapshot)!==fingerprint(built);
      current.snapshot=built;current.objectiveText=built.objectiveText;current.narrative=narrative;
      current.snapshotFingerprint=fingerprint(built);current.dataChanged=changed;
      current.version+=1;current.updatedAt=new Date().toISOString();
      saveReport(u,current);
      const saved=readReport(u,id);
      saved.dataChanged=changed;
      return saved;
    });
  }
  function releaseOf(snapshot,decision,confirmed){
    if(decision==='acknowledge-suggested')fail(409,'未确认口径不能直接归档为正式客户报告。请生成内部候选，或先由具备权限的人员留痕确认。','RULE_UNCONFIRMED');
    if(decision==='internal-candidate')return {status:'internal-candidate',releaseClass:'internal-candidate',note:'本版是内部候选，不能作为正式客户报告发送。'};
    const cross=confirmed?.get('crossMonth');
    if(decision==='omit-pending'){
      if(snapshot.dateBasis?.status!=='confirmed'&&!cross)return {status:'internal-candidate',releaseClass:'internal-candidate',note:'未确认指标已移除。跨月归属仍影响整份范围，只能作为内部候选。'};
      const who=cross?`跨月归属已由 ${cross.actorName||'授权人员'} 于 ${(cross.confirmedAt||'').slice(0,10)} 留痕。这不是系统自动认定。`:'跨月归属在统计规则中已确认。';
      return {status:'formal',releaseClass:'customer-formal',note:'未确认指标已从正式客户报告移除。'+who};
    }
    fail(400,'请选择内部候选，或在留痕确认后移除未确认指标。');
  }
  function applyRuleLogs(snapshot,logs){
    for(const rule of snapshot?.rules||[]){
      const log=logs.get(rule.id);
      if(!log)continue;
      rule.status='logged';
      rule.log={actorName:log.actorName||'',confirmedAt:log.confirmedAt||'',note:log.note||''};
    }
    for(const item of snapshot?.charts||[]){
      if(item.ruleId&&logs.get(item.ruleId)&&item.rule!=='confirmed')item.rule='logged';
    }
  }
  function stripPending(snapshot){
    snapshot.bait={...(snapshot.bait||{}),rate:null,rateDisplay:'未纳入正式稿'};
    snapshot.rodent={...(snapshot.rodent||{}),recommendedRate:null,recommendedRateDisplay:'未纳入正式稿'};
    for(const group of [snapshot.defenseTrends,snapshot.defenseTrendsPreviousYear]){
      for(const cells of Object.values(group||{})){
        for(const cell of cells||[]){
          if(cell.bait)cell.bait={...cell.bait,rate:null,rateDisplay:'未纳入正式稿'};
          if(cell.rodent)cell.rodent={...cell.rodent,recommendedRate:null,recommendedRateDisplay:'未纳入正式稿'};
        }
      }
    }
    snapshot.charts=(snapshot.charts||[]).filter(chart=>chart.rule==='confirmed'||chart.rule==='logged');
    const cutoff=(snapshot.rules||[]).some(rule=>rule.id==='improvementCutoff'&&(rule.status==='logged'||rule.status==='confirmed'));
    if(!cutoff&&snapshot.issues){
      snapshot.issues={
        ...snapshot.issues,rate:null,rateDisplay:'未纳入正式稿',improvedCount:null,closedAfterImprovementCount:null,
        details:(snapshot.issues.details||[]).map(item=>({
          id:item.id,no:item.no,title:item.title,area:item.area||'',site:item.site||'',building:item.building||'',floor:item.floor||'',
          currentStatus:item.currentStatus||'',photoIds:item.photoIds||[],reviewPhotos:item.reviewPhotos||[],
          statusAtPeriodEnd:null,confirmedImproved:null,recurredInPeriod:!!item.recurredInPeriod,
        })),
      };
    }
    snapshot.objectiveText=objectiveText(snapshot,true);
  }
  function photoImages(u,report){
    const images=[];
    for(const item of report.snapshot?.issues?.details||[]){
      for(const id of item.photoIds||[])images.push({id,role:'before',issueNo:item.no||item.title||'问题',area:item.area||'',date:item.foundOn||'',note:item.title||'整改前'});
      for(const review of item.reviewPhotos||[]){
        for(const id of review.photoIds||[])images.push({id,role:'after',issueNo:item.no||item.title||'问题',area:item.area||'',date:review.reviewedOn||'',note:review.note||'整改后'});
      }
    }
    if(images.length>PHOTO_LIMIT)fail(409,`照片共 ${images.length} 张，超过单份报告 ${PHOTO_LIMIT} 张上限。请减少重点照片后再归档，系统不会静默丢掉照片。`,'PHOTO_LIMIT');
    return images.map(ref=>{
      const file=get('SELECT * FROM files WHERE id=?',ref.id);
      if(!file||file.tenant!==u.tenant||file.customer!==report.customerId)fail(409,'照片不存在或不属于当前客户：'+ref.id,'PHOTO_MISSING');
      const bytes=storage.read(ref.id);
      if(!bytes?.length)fail(409,'照片文件为空：'+ref.id,'PHOTO_MISSING');
      if(bytes.length>PHOTO_BYTES)fail(409,'单张照片超过 2MB：'+ref.id+'。请压缩后再纳入报告。','PHOTO_LIMIT');
      const jpeg=bytes[0]===0xff&&bytes[1]===0xd8;
      const png=bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47;
      if(!jpeg&&!png)fail(409,'照片不是 PNG 或 JPEG：'+ref.id,'PHOTO_FORMAT');
      return {...ref,src:'data:'+(jpeg?'image/jpeg':'image/png')+';base64,'+Buffer.from(bytes).toString('base64')};
    });
  }
  function logoData(){
    try{
      const bytes=readFileSync(fileURLToPath(new URL('../h5/assets/xico-print-logo.png',import.meta.url)));
      return 'data:image/png;base64,'+bytes.toString('base64');
    }catch{return '';}
  }
  function documentOf(u,report,decision){
    const shown=present(report,decision);
    return renderReportHtml({
      snapshot:report.snapshot,blocks:shown.blocks,charts:shown.charts,narrative:report.narrative,
      template:report.template||'standard',title:report.title,customerName:report.customerName,
      reportNo:report.reportNo,reportRevision:report.reportRevision,authorName:report.authorName,
      reviewerName:report.reviewerName,releaseClass:report.releaseClass,status:report.status,
      releaseNote:report.releaseNote,objectiveText:shown.objectiveText,logo:logoData(),
      photos:(report.sections||[]).includes('issues')?photoImages(u,report):[],
      clearedRules:(report.snapshot?.rules||[]).filter(rule=>rule.status==='logged'||rule.status==='confirmed').map(rule=>rule.id),
      featuredPhotoIds:report.featuredPhotoIds||[],archivedAt:report.archivedAt,
    });
  }
  async function archive(u,id,data,key){
    if(!can(u,'submit'))fail(403,'没有正式归档权限');
    if(typeof key!=='string'||!/^[-\w]{8,100}$/.test(key))fail(400,'缺少有效幂等键');
    if(data.ruleDecision==='acknowledge-suggested')fail(409,'未确认口径不能直接归档为正式客户报告。请生成内部候选，或先由具备权限的人员留痕确认。','RULE_UNCONFIRMED');
    if(!DECISIONS.includes(data.ruleDecision))fail(400,'请选择内部候选，或明确移除未确认指标。不能自动确认尚未定稿的口径。');
    const digest=hash(JSON.stringify(['archive',id,data.version,data.ruleDecision,data.narrative||null]));
    const requestKey='service-report-archive:'+key;
    const checked=transaction(()=>{
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,requestKey);
      if(prior){
        if(prior.digest!==digest)fail(409,'幂等键已用于其他归档');
        return {replay:readReport(u,JSON.parse(prior.data).id)};
      }
      const current=readReport(u,id);
      if(Number(data.version)!==current.version)fail(409,'报告版本已更新');
      if(current.status!=='draft')return {replay:current};
      const fresh=compute(u,current);
      if(fingerprint(fresh)!==(current.snapshotFingerprint||fingerprint(current.snapshot)))fail(409,'统计数据已变化，请重新预览后再归档。已填写的说明仍留在草稿中。','DATA_CHANGED');
      return {current};
    });
    if(checked.replay)return checked.replay;
    const current=checked.current;
    if(data.narrative&&typeof data.narrative==='object')current.narrative=data.narrative;
    current.snapshot.narrative=current.narrative;
    applyRuleLogs(current.snapshot,confirmedRules(u));
    if(data.ruleDecision==='omit-pending')stripPending(current.snapshot);
    const release=releaseOf(current.snapshot,data.ruleDecision,confirmedRules(u));
    current.status=release.status;current.releaseClass=release.releaseClass;current.releaseNote=release.note;current.ruleDecision=data.ruleDecision;
    const html=documentOf(u,current,data.ruleDecision);
    const pdf=await buildReportPdf({html});
    return transaction(()=>{
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,requestKey);
      if(prior){
        if(prior.digest!==digest)fail(409,'幂等键已用于其他归档');
        return readReport(u,JSON.parse(prior.data).id);
      }
      const latest=readReport(u,id);
      if(latest.status!=='draft')return latest;
      if(Number(latest.version)!==Number(current.version))fail(409,'报告版本已更新');
      const fresh=compute(u,latest);
      if(fingerprint(fresh)!==(latest.snapshotFingerprint||fingerprint(latest.snapshot)))fail(409,'统计数据已变化，请重新预览后再归档。已填写的说明仍留在草稿中。','DATA_CHANGED');
      const fileId=randomUUID();
      const fileDigest=hash(pdf);
      storage.create(fileId,pdf);
      run('INSERT INTO files(id,tenant,customer,owner,type,bytes,digest,binding) VALUES(?,?,?,?,?,?,?,?)',fileId,u.tenant,current.customerId,u.id,'application/pdf',pdf.length,fileDigest,'bound');
      latest.snapshot=current.snapshot;latest.narrative=current.narrative;
      latest.status=release.status;latest.releaseClass=release.releaseClass;latest.ruleDecision=data.ruleDecision;
      latest.objectiveText=present(latest,data.ruleDecision).objectiveText;latest.releaseNote=release.note;
      latest.pdfFileId=fileId;latest.pdfDigest=fileDigest;latest.pdfBytes=pdf.length;
      latest.version+=1;latest.archivedAt=new Date().toISOString();latest.updatedAt=latest.archivedAt;
      saveReport(u,latest);
      run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,requestKey,digest,JSON.stringify({id}));
      audit(u,'reports.save',id);
      return readReport(u,id);
    });
  }
  function listRules(u){
    if(!can(u,'view')&&!can(u,'submit')&&!can(u,'create')&&!can(u,'edit'))fail(403,'没有查看统计口径的权限');
    const logs=ruleLogs(u);
    return {canConfirm:can(u,'submit'),rules:reportRuleCatalog().map(rule=>{
      const log=logs.get(rule.id);
      const matched=ruleLogMatches(log,rule);
      return {...rule,status:matched?'logged':rule.status,stale:!!log&&!matched,log:matched?{actorName:log.actorName||'',confirmedAt:log.confirmedAt||'',note:log.note||'',ruleText:log.ruleText||''}:log?{actorName:log.actorName||'',confirmedAt:log.confirmedAt||'',note:'规则内容已变化，原留痕不能用于当前规则'}:null};
    })};
  }
  function confirmRule(u,data){
    if(!can(u,'submit'))fail(403,'没有确认统计口径的权限');
    if(!CONFIRMABLE.includes(data.ruleId))fail(400,'没有这项可留痕的口径');
    const note=String(data.note||'').trim();
    if(note.length<4)fail(400,'请填写确认说明。系统不会代为认定老板已经确认。');
    const rule=reportRuleCatalog().find(item=>item.id===data.ruleId);
    const record={
      ruleId:data.ruleId,note:note.slice(0,500),actorId:u.id,actorName:u.username||'',confirmedAt:new Date().toISOString(),status:'logged',
      ruleDigest:ruleDigest(rule),
      ruleText:[rule.execution,rule.detail,rule.numerator?('分子：'+rule.numerator):'',rule.denominator?('分母：'+rule.denominator):''].filter(Boolean).join('\n'),
    };
    run('INSERT INTO entities VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,kind,id) DO UPDATE SET version=version+1,data=excluded.data',u.tenant,'report-rule-log',data.ruleId,'',1,JSON.stringify(record));
    audit(u,'reports.rule',data.ruleId);
    return record;
  }
  function revise(u,id,data,key){
    if(!can(u,'edit')&&!can(u,'submit'))fail(403,'没有历史修订权限');
    const source=readReport(u,id);
    if(source.status!=='formal'&&source.status!=='internal-candidate')fail(409,'只有已归档报告可以生成新版本');
    return saveDraft(u,{
      customerId:source.customerId,contractIds:data.contractIds||source.contractIds,facilityIds:data.facilityIds||source.facilityIds,
      type:source.type,from:source.from,to:source.to,title:data.title||source.title,
      authorName:data.authorName||source.authorName,reviewerName:data.reviewerName||source.reviewerName,
      sections:data.sections||source.sections,narrative:data.narrative||source.narrative,
      pest:data.pest??source.pest,site:data.site??source.site,building:data.building??source.building,
      floor:data.floor??source.floor,area:data.area??source.area,defenseLine:data.defenseLine??source.defenseLine,
      facilityType:data.facilityType??source.facilityType,chartMode:data.chartMode||source.chartMode,
      template:data.template?templateOf(data.template):(source.template||'standard'),
      changeNote:data.changeNote||'',reportGroupId:source.reportGroupId||source.id,
      previousReportId:source.id,reportNo:source.reportNo,
    },key,{revising:true});
  }
  function list(u,query){
    const rows=all("SELECT id,version,customer,data FROM entities WHERE tenant=? AND kind='service-reports'",u.tenant)
      .map(item=>({...JSON.parse(item.data),id:item.id,version:item.version}))
      .filter(item=>{try{authorize(u,item.customerId);return true;}catch{return false;}})
      .filter(item=>!query.customerId||item.customerId===query.customerId)
      .filter(item=>!query.status||item.status===query.status)
      .filter(item=>!query.reportGroupId||(item.reportGroupId||item.id)===query.reportGroupId);
    rows.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))||(Number(b.reportRevision)||0)-(Number(a.reportRevision)||0));
    return {total:rows.length,reports:rows.map(item=>({
      id:item.id,reportNo:item.reportNo,reportGroupId:item.reportGroupId||item.id,reportRevision:item.reportRevision||1,
      previousReportId:item.previousReportId||null,changeNote:item.changeNote||'',title:item.title,customerName:item.customerName,
      type:item.type,from:item.from,to:item.to,status:item.status,releaseClass:item.releaseClass||null,
      version:item.version,pdfFileId:item.pdfFileId||null,pdfDigest:item.pdfDigest||null,
    }))};
  }
  return {preview,saveDraft,refresh,archive,revise,list,read:readReport,listRules,confirmRule,document(u,id){
    const report=readReport(u,id);
    return renderReportHtml({snapshot:report.snapshot,blocks:report.blocks,charts:report.charts,narrative:report.narrative,template:report.template||'standard',title:report.title,customerName:report.customerName,reportNo:report.reportNo,reportRevision:report.reportRevision,authorName:report.authorName,reviewerName:report.reviewerName,releaseClass:report.releaseClass,status:report.status,releaseNote:report.releaseNote,objectiveText:report.objectiveText,logo:logoData()});
  }};
}
