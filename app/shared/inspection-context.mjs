export const DEFENSE_LINE_VALUES=['outer','passage','buffer','unset'];
export const DEFENSE_LINE_LABELS={
  outer:'第一道防线（建筑外环境）',
  passage:'第二道防线（人流物流通道）',
  buffer:'第三道防线（内部缓冲区）',
  unset:'未划分防线',
};
export const BUSINESS_TIME_ZONE='Asia/Shanghai';

export function shanghaiDate(value=new Date()){
  const date=value instanceof Date?value:new Date(value);
  if(Number.isNaN(+date))return null;
  return new Intl.DateTimeFormat('en-CA',{timeZone:BUSINESS_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}

export function shanghaiToday(){
  return shanghaiDate(new Date());
}

export function parseObservedOn(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const [year,month,day]=value.split('-').map(Number);
  const utc=Date.UTC(year,month-1,day);
  const check=new Date(utc);
  if(check.getUTCFullYear()!==year||check.getUTCMonth()!==month-1||check.getUTCDate()!==day)return null;
  return value;
}

export function normalizeDefenseLine(value){
  if(value===undefined||value===null||value==='')return undefined;
  return DEFENSE_LINE_VALUES.includes(value)?value:null;
}

export function defenseLineLabel(value,{missing='未划分防线',unrecorded='当时未记录'}={}){
  if(value===undefined||value===null||value==='')return missing;
  if(value==='unrecorded')return unrecorded;
  return DEFENSE_LINE_LABELS[value]||unrecorded;
}

export function snapshotFields(asset={}){
  const line=normalizeDefenseLine(asset.defenseLine);
  const snapshot={
    facilityId:asset.id||asset.facilityId||null,
    customerId:asset.customerId||null,
    drawingId:asset.drawingId||null,
    pointId:asset.pointId||null,
    code:asset.code||asset.name||null,
    type:asset.type||null,
    site:asset.site||null,
    building:asset.building||null,
    floor:asset.floor||null,
    area:asset.area||null,
    areaType:asset.areaType||null,
  };
  if(line)snapshot.defenseLine=line;
  else if(Object.hasOwn(asset,'defenseLine')&&asset.defenseLine==='unset')snapshot.defenseLine='unset';
  return snapshot;
}

function parseRevisionData(row){
  if(!row)return null;
  const data=typeof row.data==='string'?JSON.parse(row.data):row.data;
  return data&&typeof data==='object'?data:null;
}

export function parseObservedAt(value){
  if(typeof value!=='string'||!value.trim())return null;
  const date=new Date(value);
  if(Number.isNaN(+date))return null;
  return date.toISOString();
}

export function facilityAsOfObserved(current,revisions,observedOn,observedAt){
  if(!current)return {asset:null,source:'unknown',attributeUncertain:true,reason:'设施不存在'};
  if(!observedOn)return {asset:current,source:'inspection-time-facility',attributeUncertain:true,reason:'未提供实际巡查日期，使用当前设施'};
  const stamp=parseObservedAt(observedAt);
  const rows=[...(revisions||[])].map(row=>({version:row.version,data:parseRevisionData(row)})).filter(row=>row.data)
    .sort((a,b)=>String(b.data.updatedAt||'').localeCompare(String(a.data.updatedAt||''))||Number(b.version)-Number(a.version));
  const pack=(asset,source,uncertain,reason,version)=>({asset,source,attributeUncertain:!!uncertain,reason:reason||null,version:version??null});
  const beforeOrAt=updatedAt=>{
    if(!updatedAt)return true;
    const day=shanghaiDate(updatedAt);
    if(!day)return null;
    if(day<observedOn)return true;
    if(day>observedOn)return false;
    if(!stamp)return null;
    return updatedAt<=stamp;
  };
  if(!current.updatedAt)return pack(current,'inspection-time-facility',true,'设施没有更新时间');
  const currentOrder=beforeOrAt(current.updatedAt);
  if(currentOrder===true)return pack(current,'inspection-time-facility',false);
  if(currentOrder===null)return pack(current,'same-day-uncertain',true,'同一天无法确定设施变更与巡查的先后，未使用无时间戳的当前属性作为确定归属');
  for(const row of rows){
    const order=beforeOrAt(row.data.updatedAt);
    if(order===true)return pack({...row.data,id:current.id,qrToken:current.qrToken},'facility-revision',false,null,row.version);
    if(order===null)return pack({...row.data,id:current.id,qrToken:current.qrToken},'same-day-uncertain',true,'同一天无法确定设施变更与巡查的先后',row.version);
  }
  return pack(null,'uncertain',true,'设施属性在巡查时间之后才写入，无法可靠还原当时归属');
}

export function buildInspectionContext({facility,taskFacility,observedOn,observedAt,revisions}){
  const resolved=facilityAsOfObserved(facility,revisions,observedOn,observedAt);
  let source=resolved.source;
  let asset=resolved.asset;
  let reason=resolved.reason||null;
  if(resolved.source==='same-day-uncertain'&&taskFacility){
    asset=taskFacility;
    source='same-day-uncertain';
    reason=reason||'同一天无法确定先后，已改用工单初始化快照';
  }else if(!asset&&taskFacility){
    asset=taskFacility;
    source=source==='uncertain'?'mixed':'task-snapshot';
    reason=reason||'使用工单初始化快照';
  }
  if(!asset){
    return {source:'unknown',reason:reason||'历史属性缺失',recorded:false};
  }
  const snapshot=snapshotFields({...taskFacility,...asset,id:facility?.id||asset.id,customerId:facility?.customerId||asset.customerId});
  if(!Object.hasOwn(snapshot,'defenseLine')&&taskFacility&&Object.hasOwn(taskFacility,'defenseLine')){
    const line=normalizeDefenseLine(taskFacility.defenseLine);
    if(line)snapshot.defenseLine=line;
    if(source==='inspection-time-facility'||source==='facility-revision')source='mixed';
  }
  const recorded=Object.hasOwn(snapshot,'defenseLine');
  if(!recorded)snapshot.defenseLineRecorded=false;
  else snapshot.defenseLineRecorded=true;
  return {...snapshot,source,reason,recorded,attributeUncertain:!!resolved.attributeUncertain};
}

export function resolveInspectionDate(record={},workorder={},revisions=[]){
  const observed=parseObservedOn(record.observedOn);
  if(observed)return {observedOn:observed,dateSource:'observedOn',dateUncertain:false};
  if(record.firstSavedAt){
    const day=shanghaiDate(record.firstSavedAt);
    if(day)return {observedOn:day,dateSource:'firstSavedAt',dateUncertain:false};
  }
  const revisionTimes=[...revisions].map(row=>parseRevisionData(row)?.updatedAt).filter(Boolean).sort();
  if(workorder?.date&&parseObservedOn(workorder.date))
    return {observedOn:workorder.date,dateSource:'workorderDate',dateUncertain:true};
  const earliest=revisionTimes[0]||record.updatedAt;
  if(earliest){
    const day=shanghaiDate(earliest);
    if(day)return {observedOn:day,dateSource:'updatedAt',dateUncertain:true};
  }
  return {observedOn:null,dateSource:'missing',dateUncertain:true};
}

export function presentHistoryContext(record={},taskFacility=null){
  if(record.context&&typeof record.context==='object'){
    const line=record.context.defenseLine;
    return {
      contextSource:record.context.source||'inspection-snapshot',
      historicalArea:record.context.area??null,
      historicalDefenseLine:line??null,
      historicalDefenseLineLabel:line?defenseLineLabel(line):defenseLineLabel(undefined,{missing:'当时未记录'}),
      defenseLineRecorded:record.context.defenseLineRecorded!==false&&line!==undefined,
      contextReason:record.context.reason||null,
    };
  }
  if(taskFacility){
    const line=normalizeDefenseLine(taskFacility.defenseLine);
    return {
      contextSource:'task-snapshot',
      historicalArea:taskFacility.area??null,
      historicalDefenseLine:line??null,
      historicalDefenseLineLabel:line?defenseLineLabel(line):defenseLineLabel(undefined,{missing:'当时未记录'}),
      defenseLineRecorded:!!line,
      contextReason:'旧巡查无属性快照，已回退工单初始化快照',
    };
  }
  return {
    contextSource:'missing',
    historicalArea:null,
    historicalDefenseLine:null,
    historicalDefenseLineLabel:'当时未记录',
    defenseLineRecorded:false,
    contextReason:'历史属性缺失',
  };
}

export function presentInspectionHistory(record,workorder,taskFacility,revisions){
  const date=resolveInspectionDate(record,workorder,revisions);
  const context=presentHistoryContext(record,taskFacility);
  return {
    ...record,
    facilityId:record.facilityId||record.context?.facilityId||null,
    workorderId:workorder?.id||record.workorderId||null,
    customerId:workorder?.customerId||record.customerId||null,
    contractId:workorder?.contractId||null,
    version:record.version,
    observedOn:date.observedOn,
    dateSource:date.dateSource,
    dateUncertain:date.dateUncertain,
    ...context,
  };
}
