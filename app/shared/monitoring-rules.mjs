import {parseObservedOn,shanghaiDate} from './inspection-context.mjs';

/**
 * 阶段1统计口径纯函数。不提供 HTTP 接口，不做图表或正式报告。
 * 标注：confirmed=老板已确认；derived=由确认内容推导；suggested=建议口径尚未单独确认；pending=尚需确认。
 */

export const RULE_STATUS={
  confirmed:'confirmed',
  derived:'derived',
  suggested:'suggested',
  pending:'pending',
};

export const FLY_LAMP_PESTS=['苍蝇','蚊子','绿化飞虫','仓储害虫','卫生性飞虫','其他'];
export const RODENT_COUNT_FIELD='老鼠';
export const BAIT_FIELD='盗食情况';
export const BAIT_LEVELS=['无盗食','少量盗食','大量盗食','无法判断'];
export const FORMAL_WORKORDER_STATUS='done';

export const FACILITY_CLASS={
  'bait-station':{label:'鼠饵站',rodentDenominator:false},
  'sticky-board':{label:'粘鼠板',rodentDenominator:true},
  'cage':{label:'鼠笼',rodentDenominator:true},
  'catcher':{label:'捕鼠器',rodentDenominator:true,sourceNote:'系统类型为视窗捕鼠器/SC，以及名称含「捕鼠器」的设施'},
  'snap-trap':{label:'捕鼠夹',rodentDenominator:false,gap:true,note:'现有基础数据有捕鼠夹，老板确认的捕鼠分母未列入'},
  'other-rodent':{label:'其他鼠类设施',rodentDenominator:false,gap:true},
};

export function validPestCount(value){
  if(typeof value==='number'&&Number.isSafeInteger(value)&&value>=0)return value;
  return null;
}

export function numericCount(value){
  const count=validPestCount(value);
  return count==null?0:count;
}

export function numericPestCounts(counts={}){
  const out={};
  for(const [key,value] of Object.entries(counts||{})){
    if(key===BAIT_FIELD)continue;
    const n=numericCount(value);
    if(Object.hasOwn(counts,key))out[key]=n;
  }
  return out;
}

export function uniqueIds(values){
  return [...new Set((values||[]).filter(Boolean))];
}

export function recordType(record={}){
  return record.type||record.context?.type||record.facilityType||'';
}

export function recordFacilityId(record={}){
  return record.facilityId||record.context?.facilityId||null;
}

export function recordWorkorderId(record={}){
  return record.workorderId||null;
}

export function inspectionStatus(record={}){
  return record.status||record.result?.status||null;
}

const KNOWN_INSPECTION_STATUSES=new Set(['已检查','缺失','损坏','未检查','新增','撤除']);

export function isKnownInspectionStatus(record){
  return KNOWN_INSPECTION_STATUSES.has(inspectionStatus(record));
}

export function isSubmittedInspection(record){
  const status=inspectionStatus(record);
  return KNOWN_INSPECTION_STATUSES.has(status)&&status!=='未检查';
}

export function isAbnormalInspection(record){
  return ['缺失','损坏'].includes(inspectionStatus(record));
}

export function hasValidMonitoring(record){
  const counts=record.counts||record.result?.counts||{};
  return Object.entries(counts).some(([key,value])=>key===BAIT_FIELD?BAIT_LEVELS.includes(value):validPestCount(value)!=null);
}

export function hasMonitoringPayload(record){
  return hasValidMonitoring(record);
}

export function isCountableInspection(record){
  const status=inspectionStatus(record);
  if(status==='已检查')return true;
  if(status==='新增'||status==='撤除')return hasValidMonitoring(record);
  return false;
}

export function classifyFacilityType(type){
  const text=String(type||'');
  if(/鼠饵|饵站|诱饵站|^SE$/i.test(text))return 'bait-station';
  if(/粘鼠|^SB$/i.test(text))return 'sticky-board';
  if(/鼠笼|^SL$/i.test(text))return 'cage';
  if(/视窗捕鼠|^SC$/i.test(text)||/捕鼠器/.test(text))return 'catcher';
  if(/捕鼠夹|鼠夹|^SJ$/i.test(text))return 'snap-trap';
  if(/捕鼠/.test(text))return 'catcher';
  if(/挡鼠|^DS$/i.test(text))return 'other-rodent';
  return null;
}

export function inRodentCaptureDenominator(type){
  return FACILITY_CLASS[classifyFacilityType(type)]?.rodentDenominator===true;
}

export function isBaitStation(type){
  return classifyFacilityType(type)==='bait-station';
}

export function sumPestCaptures(records=[],{pest,facilityId}={}){
  const byPest={};
  let total=0;
  const used=[];
  for(const record of records||[]){
    if(facilityId&&recordFacilityId(record)!==facilityId)continue;
    if(!isCountableInspection(record))continue;
    const counts=numericPestCounts(record.counts||record.result?.counts);
    const keys=pest?[pest]:Object.keys(counts);
    let added=0;
    for(const key of keys){
      const n=numericCount(counts[key]);
      if(!n&&!(pest&&Object.hasOwn(counts,key)))continue;
      byPest[key]=(byPest[key]||0)+n;
      total+=n;
      added+=n;
    }
    used.push({workorderId:recordWorkorderId(record),facilityId:recordFacilityId(record),version:record.version,added});
  }
  return {
    total,
    byPest,
    recordCount:used.length,
    source:'inspections-current-row-only',
    rule:{sumIndependentValidInspections:RULE_STATUS.confirmed,doNotUseLastVisitOnly:RULE_STATUS.confirmed,doNotUseAverage:RULE_STATUS.confirmed},
  };
}

export function customerPestTotal(records=[],pest){
  return sumPestCaptures(records,{pest}).total;
}

export function monthlyBaitClass(levels){
  const list=(levels||[]).filter(level=>BAIT_LEVELS.includes(level));
  if(list.includes('大量盗食'))return '大量盗食';
  if(list.includes('少量盗食'))return '少量盗食';
  if(list.includes('无盗食'))return '无盗食';
  if(list.includes('无法判断'))return '无法判断';
  return null;
}

export function baitTheftSummary({facilities=[],inspections=[]}={}){
  const assigned=uniqueIds((facilities||[]).filter(item=>isBaitStation(item.type)).map(item=>item.id));
  const assignedSet=new Set(assigned);
  const byFacility=new Map();
  for(const record of inspections||[]){
    const facilityId=recordFacilityId(record);
    if(!facilityId)continue;
    if(assignedSet.size&&!assignedSet.has(facilityId))continue;
    if(recordType(record)&&!isBaitStation(recordType(record)))continue;
    if(!isSubmittedInspection(record))continue;
    const level=(record.counts||record.result?.counts||{})[BAIT_FIELD];
    const row=byFacility.get(facilityId)||{facilityId,levels:[],abnormal:false};
    if(isAbnormalInspection(record))row.abnormal=true;
    if(BAIT_LEVELS.includes(level))row.levels.push(level);
    byFacility.set(facilityId,row);
  }
  const inspected=[];
  const judged=[];
  const stolen=[];
  const unknownOnly=[];
  const monthly={无盗食:[],少量盗食:[],大量盗食:[],无法判断:[]};
  for(const facilityId of assigned.length?assigned:[...byFacility.keys()]){
    const row=byFacility.get(facilityId);
    if(!row||(!row.levels.length&&!row.abnormal))continue;
    inspected.push(facilityId);
    const judgedLevels=row.levels.filter(level=>level!=='无法判断');
    const className=monthlyBaitClass(row.levels);
    if(className)monthly[className].push(facilityId);
    if(judgedLevels.length)judged.push(facilityId);
    else if(row.levels.includes('无法判断'))unknownOnly.push(facilityId);
    if(row.levels.some(level=>level==='少量盗食'||level==='大量盗食'))stolen.push(facilityId);
  }
  const uninspected=assigned.filter(id=>{
    const row=byFacility.get(id);
    return !row||(!row.levels.length&&!row.abnormal);
  });
  const denominator=judged.length;
  const rate=denominator?stolen.length/denominator*100:null;
  return {
    assignedCount:assigned.length,
    inspectedCount:uniqueIds(inspected).length,
    judgedCount:uniqueIds(judged).length,
    stolenCount:uniqueIds(stolen).length,
    uninspectedCount:uninspected.length,
    unknownOnlyCount:uniqueIds(unknownOnly).length,
    fewCount:uniqueIds(monthly['少量盗食']).length,
    manyCount:uniqueIds(monthly['大量盗食']).length,
    noneCount:uniqueIds(monthly['无盗食']).length,
    rate,
    rateDisplay:rate==null?'暂无数据':String(Math.round(rate*1000)/1000)+'%',
    stolenFacilityIds:uniqueIds(stolen),
    unknownOnlyFacilityIds:uniqueIds(unknownOnly),
    uninspectedFacilityIds:uninspected,
    formula:'stolenUniqueFacilities / judgedUniqueFacilities',
    rule:{
      uniqueByFacilityId:RULE_STATUS.confirmed,
      sameFacilityManyVisitsCountAsOne:RULE_STATUS.confirmed,
      unknownIsNotNone:RULE_STATUS.confirmed,
      monthlyHighestClass:RULE_STATUS.suggested,
      unknownOnlyInDenominator:RULE_STATUS.pending,
      uninspectedInDenominator:RULE_STATUS.pending,
    },
  };
}

export function rodentCaptureSummary({facilities=[],inspections=[]}={}){
  const classified=(facilities||[]).map(item=>({id:item.id,type:item.type,className:classifyFacilityType(item.type)}));
  const assigned=classified.filter(item=>item.className&&FACILITY_CLASS[item.className].rodentDenominator);
  const baitStations=classified.filter(item=>item.className==='bait-station');
  const snapTraps=classified.filter(item=>item.className==='snap-trap');
  const otherGaps=classified.filter(item=>item.className==='other-rodent');
  const assignedIds=new Set(assigned.map(item=>item.id));
  const byClass={
    'sticky-board':assigned.filter(item=>item.className==='sticky-board').length,
    cage:assigned.filter(item=>item.className==='cage').length,
    catcher:assigned.filter(item=>item.className==='catcher').length,
  };
  const countable=(inspections||[]).filter(record=>assignedIds.has(recordFacilityId(record))&&isCountableInspection(record));
  const validRodent=countable.filter(record=>validPestCount((record.counts||record.result?.counts||{})[RODENT_COUNT_FIELD])!=null);
  const abnormal=(inspections||[]).filter(record=>assignedIds.has(recordFacilityId(record))&&isAbnormalInspection(record));
  const monitored=uniqueIds(validRodent.map(recordFacilityId));
  const positive=uniqueIds(validRodent.filter(record=>validPestCount((record.counts||record.result?.counts||{})[RODENT_COUNT_FIELD])>0).map(recordFacilityId));
  const actualCount=validRodent.reduce((sum,record)=>sum+validPestCount((record.counts||record.result?.counts||{})[RODENT_COUNT_FIELD]),0);
  const denominator=assigned.length;
  const recommendedRate=denominator&&validRodent.length?positive.length/denominator*100:null;
  return {
    trapFacilityCount:denominator,
    byType:byClass,
    baitStationExcludedCount:baitStations.length,
    monitoredCount:monitored.length,
    positiveCount:positive.length,
    actualCount,
    recommendedRate,
    recommendedRateDisplay:recommendedRate==null?'暂无数据':String(Math.round(recommendedRate*1000)/1000)+'%',
    recommendedRateReason:recommendedRate==null?(denominator?'无有效监测数据':'无捕鼠设施'):null,
    abnormalFacilityIds:uniqueIds(abnormal.map(recordFacilityId)),
    dataGaps:{
      snapTrapCount:snapTraps.length,
      otherRodentCount:otherGaps.length,
      catcherMappedFrom:'视窗捕鼠器/SC 及名称含捕鼠器的类型',
    },
    formula:'positiveUniqueFacilities / assignedRodentFacilities',
    rule:{
      denominatorTypes:RULE_STATUS.confirmed,
      baitStationExcluded:RULE_STATUS.confirmed,
      positivePointNumerator:RULE_STATUS.suggested,
      officialCustomerReportFormula:RULE_STATUS.pending,
    },
  };
}

export function trackedIssueIds({legacyOpenIds=[],newIds=[],recurredIds=[]}={}){
  return uniqueIds([...legacyOpenIds,...newIds,...recurredIds]);
}

export function improvementRate({legacyOpenIds=[],newIds=[],recurredIds=[],confirmedImprovedIds=[]}={}){
  const tracked=trackedIssueIds({legacyOpenIds,newIds,recurredIds});
  const improved=uniqueIds(confirmedImprovedIds).filter(id=>tracked.includes(id));
  if(!tracked.length){
    return {
      rate:null,
      display:'不适用',
      trackedCount:0,
      improvedCount:0,
      rule:{emptyIsNot100:RULE_STATUS.confirmed,capAt100:RULE_STATUS.confirmed,uniqueByIssueId:RULE_STATUS.confirmed},
    };
  }
  const raw=improved.length/tracked.length*100;
  const rate=Math.min(100,raw);
  return {
    rate,
    display:String(Math.round(rate*1000)/1000)+'%',
    trackedCount:tracked.length,
    improvedCount:improved.length,
    overlappingClassesCollapsed:legacyOpenIds.length+newIds.length+recurredIds.length!==tracked.length,
    rule:{
      formula:RULE_STATUS.confirmed,
      uniqueByIssueId:RULE_STATUS.confirmed,
      capAt100:RULE_STATUS.confirmed,
      emptyIsNot100:RULE_STATUS.confirmed,
      cutoffStatus:RULE_STATUS.suggested,
    },
  };
}

export function recurrenceMetrics({issueIds=[],eventCount=0,reimprovedIds=[],stillRecurredIds=[]}={}){
  return {
    recurredIssueCount:uniqueIds(issueIds).length,
    recurrenceEventCount:Number(eventCount)||0,
    reimprovedCount:uniqueIds(reimprovedIds).length,
    stillRecurredCount:uniqueIds(stillRecurredIds).length,
    rule:{eventsAreNotIssues:RULE_STATUS.confirmed},
  };
}

export function resolveWorkorderCompletion(workorder={},serviceRecord={}){
  const completedOn=parseObservedOn(workorder.completedOn);
  if(completedOn){
    return {completedOn,completedAt:workorder.completedAt||serviceRecord.completedAt||null,source:'workorder.completedOn',uncertain:false};
  }
  const fromWorkorder=workorder.completedAt?shanghaiDate(workorder.completedAt):null;
  if(fromWorkorder){
    return {completedOn:fromWorkorder,completedAt:workorder.completedAt,source:'workorder.completedAt',uncertain:true};
  }
  const fromRecord=serviceRecord.completedAt?shanghaiDate(serviceRecord.completedAt):null;
  if(fromRecord){
    return {completedOn:fromRecord,completedAt:serviceRecord.completedAt,source:'service-record.completedAt',uncertain:true};
  }
  const planned=parseObservedOn(workorder.date)||parseObservedOn(workorder.serviceDate);
  if(planned){
    return {completedOn:planned,completedAt:null,source:workorder.serviceDate?'workorder.serviceDate':'workorder.date',uncertain:true};
  }
  return {completedOn:null,completedAt:null,source:'missing',uncertain:true};
}

export function isFormalWorkorder(workorder={}){
  return workorder.status===FORMAL_WORKORDER_STATUS;
}

export function partitionInspections(inspections=[],workordersById=new Map()){
  const submitted=(inspections||[]).filter(isSubmittedInspection);
  const internal=submitted;
  const formal=submitted.filter(record=>{
    const order=workordersById.get(recordWorkorderId(record));
    return order&&isFormalWorkorder(order);
  });
  return {
    internal,
    formal,
    informalExcluded:submitted.length-formal.length,
    rule:{
      formalRequiresCompletedWorkorder:RULE_STATUS.confirmed,
      internalMayIncludeUnfinished:RULE_STATUS.confirmed,
      currentRowOnly:RULE_STATUS.confirmed,
    },
  };
}

export function captureTotalsByScope(inspections=[],workordersById=new Map(),pest){
  const {internal,formal}=partitionInspections(inspections,workordersById);
  return {
    internalTotal:customerPestTotal(internal,pest),
    formalTotal:customerPestTotal(formal,pest),
    internalCount:internal.length,
    formalCount:formal.length,
  };
}

export function groupByHistoricalDefenseLine(records=[]){
  const groups={outer:[],passage:[],buffer:[],unset:[],unrecorded:[]};
  for(const record of records||[]){
    const line=record.context?.defenseLine||record.historicalDefenseLine;
    const key=['outer','passage','buffer','unset'].includes(line)?line:'unrecorded';
    groups[key].push(record);
  }
  const uniqueTotal=uniqueIds(records.map(recordFacilityId)).length;
  const groupedUnique=Object.values(groups).reduce((sum,list)=>sum+uniqueIds(list.map(recordFacilityId)).length,0);
  return {
    groups,
    uniqueFacilityCount:uniqueTotal,
    groupedUniqueFacilityCount:groupedUnique,
    groupsMayNotSumToUnique:groupedUnique!==uniqueTotal,
    rule:{historicalSnapshot:RULE_STATUS.confirmed,crossLineNotAdditive:RULE_STATUS.derived},
  };
}
