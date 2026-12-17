import {presentHistoryContext,resolveInspectionDate,shanghaiDate} from './inspection-context.mjs';
import {
  BAIT_FIELD,BAIT_LEVELS,FLY_LAMP_PESTS,RULE_STATUS,
  baitTheftSummary,classifyFacilityType,inRodentCaptureDenominator,isBaitStation,
  hasValidMonitoring,isAbnormalInspection,isCountableInspection,isKnownInspectionStatus,isSubmittedInspection,
  monthlyBaitClass,numericCount,rodentCaptureSummary,uniqueIds,validPestCount,
} from './monitoring-rules.mjs';

const FLY_LAMP=/灭蝇灯|吸蚊灯|电击/;
const SEPARATE_FIELDS=new Set(['其他','数量','蝇']);

export function periodKey(day,grain){
  if(!day)return null;
  if(grain==='year')return day.slice(0,4);
  if(grain==='quarter'){
    const month=Number(day.slice(5,7));
    return day.slice(0,4)+'-Q'+Math.ceil(month/3);
  }
  if(grain==='day'||grain==='visit')return day;
  return day.slice(0,7);
}

export function periodsBetween(from,to,grain){
  if(!from||!to||from>to)return [];
  if(grain==='day'||grain==='visit'){
    const days=[];
    const cursor=new Date(from+'T00:00:00Z');
    const end=new Date(to+'T00:00:00Z');
    while(cursor<=end&&days.length<400){
      days.push(cursor.toISOString().slice(0,10));
      cursor.setUTCDate(cursor.getUTCDate()+1);
    }
    return days;
  }
  const keys=[];
  let year=Number(from.slice(0,4)),month=Number(from.slice(5,7));
  const endKey=periodKey(to,grain);
  while(keys.length<240){
    const day=year+'-'+String(month).padStart(2,'0')+'-01';
    const key=periodKey(day,grain);
    if(!keys.includes(key))keys.push(key);
    if(key===endKey)break;
    month+=1;
    if(month>12){month=1;year+=1;}
  }
  return keys;
}

function shiftDate(iso,monthsBack){
  const [year,month,day]=iso.split('-').map(Number);
  const target=new Date(Date.UTC(year,month-1-monthsBack,1));
  const last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
  return new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth(),Math.min(day,last))).toISOString().slice(0,10);
}

export function shiftWindow(from,to,mode){
  if(!from||!to)return null;
  const start=new Date(from+'T00:00:00Z');
  const end=new Date(to+'T00:00:00Z');
  const months=(end.getUTCFullYear()-start.getUTCFullYear())*12+end.getUTCMonth()-start.getUTCMonth();
  const move=mode==='yoy'?12:Math.max(0,months)+1;
  let previousFrom=shiftDate(from,move);
  let previousTo=shiftDate(to,move);
  if(from.endsWith('-01')&&to===new Date(Date.UTC(Number(to.slice(0,4)),Number(to.slice(5,7)),0)).toISOString().slice(0,10)){
    previousFrom=previousFrom.slice(0,7)+'-01';
    previousTo=new Date(Date.UTC(Number(previousTo.slice(0,4)),Number(previousTo.slice(5,7)),0)).toISOString().slice(0,10);
  }
  if(previousTo<previousFrom)return null;
  return {from:previousFrom,to:previousTo,mode:mode==='yoy'?'同比':'环比'};
}
export function formatComparison(current,baseline,unit='只'){
  const compared=compareValues(current,baseline);
  if(compared.absolute==null)return {...compared,text:compared.display};
  const count=(compared.absolute>0?'+':'')+compared.absolute+unit;
  if(compared.relative==null)return {...compared,text:count+'，比例'+compared.display};
  const percent=(compared.absolute>0?'+':'')+compared.display;
  return {...compared,text:count+'，'+percent};
}

export function compareValues(current,baseline,{rate=false}={}){
  if(baseline==null||current==null)return {absolute:null,relative:null,pointChange:null,display:'暂无对比数据'};
  const absolute=current-baseline;
  const pointChange=rate?absolute:null;
  if(baseline===0)return {absolute,relative:null,pointChange,display:'不适用'};
  const relative=absolute/baseline*100;
  if(!Number.isFinite(relative))return {absolute,relative:null,pointChange,display:'不适用'};
  return {absolute,relative,pointChange,display:String(Math.round(relative*1000)/1000)+'%'};
}

function countsOf(record){
  return record.counts||{};
}

function fieldPresent(record,pest){
  return Object.hasOwn(countsOf(record),pest);
}

const EXCLUDED_FROM_APPLICABLE=new Set(['盗食情况','其他','数量']);

export function captureValue(records,pest){
  const countable=(records||[]).filter(isCountableInspection);
  const valid=[];
  let invalidCount=0,missingCount=0;
  for(const record of countable){
    if(!fieldPresent(record,pest)){missingCount++;continue;}
    const count=validPestCount(countsOf(record)[pest]);
    if(count==null)invalidCount++;
    else valid.push(count);
  }
  if(!valid.length){
    return {value:null,hasData:false,recordCount:0,coveredCount:0,invalidCount,missingCount,
      reason:invalidCount?'监测值无效':countable.length?'无对应虫种采集字段':'无有效监测数据'};
  }
  return {value:valid.reduce((sum,count)=>sum+count,0),hasData:true,recordCount:valid.length,coveredCount:valid.length,invalidCount,missingCount,reason:null};
}

export function applicableTotal(records){
  const names=uniqueIds((records||[]).flatMap(record=>Object.keys(countsOf(record)).filter(key=>!EXCLUDED_FROM_APPLICABLE.has(key))));
  if(!names.length)return {value:null,hasData:false,reason:'无适用虫种'};
  let value=0,hasData=false;
  for(const name of names){
    const metric=captureValue(records,name);
    if(!metric.hasData)continue;
    hasData=true;
    value+=metric.value;
  }
  return hasData?{value,hasData:true,reason:null,label:'适用虫种合计'}:{value:null,hasData:false,reason:'无有效适用虫种数据',label:'适用虫种合计'};
}

function flyTotal(records){
  const countable=(records||[]).filter(record=>isCountableInspection(record)&&FLY_LAMP.test(record.type||''));
  const covered=countable.filter(record=>FLY_LAMP_PESTS.some(field=>field!=='其他'&&validPestCount(countsOf(record)[field])!=null));
  if(!covered.length)return {value:null,hasData:false,reason:'无有效飞虫监测数据',note:'灭蝇灯飞虫合计，不含「其他」；捕蝇笼「蝇」单独统计'};
  let value=0;
  for(const record of covered){
    for(const field of FLY_LAMP_PESTS){
      if(field==='其他')continue;
      const count=validPestCount(countsOf(record)[field]);
      if(count!=null)value+=count;
    }
  }
  return {value,hasData:true,reason:null,note:'灭蝇灯飞虫合计，不含「其他」；捕蝇笼「蝇」单独统计'};
}

function defenseKey(value){
  return ['outer','passage','buffer','unset'].includes(value)?value:'unrecorded';
}

function placeOf(source={}){
  return {
    site:source.site||'',
    building:source.building||'',
    floor:source.floor||'',
    area:source.area||'',
    type:source.type||'',
    defenseLine:defenseKey(source.defenseLine),
  };
}

function placeMatches(place,query,ignoreDefense=false){
  if(query.site&&place.site!==query.site)return false;
  if(query.building&&place.building!==query.building)return false;
  if(query.floor&&place.floor!==query.floor)return false;
  if(query.area&&place.area!==query.area)return false;
  if(query.facilityType&&place.type!==query.facilityType)return false;
  if(!ignoreDefense&&query.defenseLine&&place.defenseLine!==query.defenseLine)return false;
  return true;
}

function factFrom(inspection,workorder,taskFacility){
  const data=inspection.data||{};
  const date=resolveInspectionDate(data,workorder,inspection.revisions||[]);
  const history=presentHistoryContext(data,taskFacility);
  const type=data.context?.type||taskFacility?.type||inspection.facilityType||'';
  const line=data.context?.defenseLine||history.historicalDefenseLine||null;
  return {
    facilityId:inspection.facilityId,
    workorderId:inspection.workorderId,
    version:inspection.version,
    status:data.status||null,
    counts:data.counts||{},
    type,
    code:data.context?.code||taskFacility?.code||inspection.code||'',
    observedOn:date.observedOn,
    dateSource:data.dateSource||date.dateSource,
    dateUncertain:data.dateUncertain===true||date.dateUncertain,
    observedMonth:date.observedOn?date.observedOn.slice(0,7):null,
    serviceMonth:workorder.serviceDate?String(workorder.serviceDate).slice(0,7):workorder.date?String(workorder.date).slice(0,7):null,
    completedOn:workorder.completedOn||null,
    completedMonth:workorder.completedOn?String(workorder.completedOn).slice(0,7):null,
    crossMonth:!!(date.observedOn&&workorder.completedOn&&date.observedOn.slice(0,7)!==String(workorder.completedOn).slice(0,7)),
    defenseLine:line||(history.defenseLineRecorded?null:'unrecorded'),
    defenseLineLabel:history.historicalDefenseLineLabel,
    attributeUncertain:!!(data.context?.attributeUncertain),
    site:data.context?.site||taskFacility?.site||null,
    building:data.context?.building||taskFacility?.building||null,
    floor:data.context?.floor||taskFacility?.floor||null,
    area:data.context?.area||history.historicalArea||taskFacility?.area||null,
    customerId:workorder.customerId,
    contractId:workorder.contractId,
    workorderNo:workorder.no||workorder.name||workorder.id,
    workorderStatus:workorder.status,
    known:isKnownInspectionStatus({status:data.status}),
    submitted:isSubmittedInspection({status:data.status}),
    countable:isCountableInspection({status:data.status,counts:data.counts}),
    abnormal:isAbnormalInspection({status:data.status}),
  };
}

function inRange(day,from,to){
  if(!day)return false;
  if(from&&day<from)return false;
  if(to&&day>to)return false;
  return true;
}

function matchText(value,expected){
  if(!expected)return true;
  return String(value||'')===expected;
}

export function buildMonitoringStats({customer,facilities,workorders,tasks,inspections,query}){
  const grain=query.grain||'month';
  const scope=query.scope==='formal'?'formal':'internal';
  const facilityById=new Map((facilities||[]).map(item=>[item.id,item]));
  const orderById=new Map((workorders||[]).map(item=>[item.id,item]));
  const taskByKey=new Map((tasks||[]).map(item=>[item.workorderId+'/'+item.facilityId,item]));
  let facts=(inspections||[]).flatMap(row=>{
    const order=orderById.get(row.workorderId);
    if(!order)return [];
    const task=taskByKey.get(row.workorderId+'/'+row.facilityId);
    return [factFrom(row,order,task?.snapshot||null)];
  });
  const unknownExcluded=facts.filter(fact=>!fact.known).length;
  facts=facts.filter(fact=>fact.known);
  const contractIds=new Set(query.contractIds||[]);
  const workorderIds=new Set(query.workorderIds||[]);
  const facilityIds=new Set(query.facilityIds||[]);
  const eligibleOrders=fact=>{
    if(contractIds.size&&!contractIds.has(fact.contractId))return false;
    if(workorderIds.size&&!workorderIds.has(fact.workorderId))return false;
    if(facilityIds.size&&!facilityIds.has(fact.facilityId))return false;
    if(scope==='formal'&&fact.workorderStatus!=='done')return false;
    if(scope!=='formal'&&!fact.submitted)return false;
    return true;
  };
  const knownFacts=facts;
  const dated=knownFacts.filter(fact=>eligibleOrders(fact)&&inRange(fact.observedOn,query.from,query.to));
  facts=dated.filter(fact=>placeMatches(placeOf(fact),query));
  const selected=facts;
  const countable=selected.filter(fact=>fact.countable);
  const ordersInScope=uniqueIds(selected.map(fact=>fact.workorderId));
  const taskAllowed=task=>{
    const order=orderById.get(task.workorderId);
    if(!order)return false;
    if(scope==='formal'&&order.status!=='done')return false;
    if(contractIds.size&&!contractIds.has(order.contractId))return false;
    if(workorderIds.size&&!workorderIds.has(task.workorderId))return false;
    if(facilityIds.size&&!facilityIds.has(task.facilityId))return false;
    return true;
  };
  const taskInWindow=(task,from,to)=>{
    if(!taskAllowed(task))return false;
    const order=orderById.get(task.workorderId);
    const inspections=knownFacts.filter(fact=>eligibleOrders(fact)&&fact.workorderId===task.workorderId&&fact.facilityId===task.facilityId);
    const observed=inspections.filter(fact=>inRange(fact.observedOn,from,to));
    if(observed.length)return observed.some(fact=>placeMatches(placeOf(fact),query));
    if(inspections.length)return false;
    const planned=order?.serviceDate||order?.date||'';
    if(!inRange(planned,from,to))return false;
    return placeMatches(placeOf(task.snapshot||{}),query);
  };
  const taskFacts=(tasks||[]).filter(task=>taskInWindow(task,query.from,query.to));
  const assignedIds=uniqueIds(taskFacts.map(task=>task.facilityId));
  const monitoredIds=uniqueIds(countable.filter(fact=>hasValidMonitoring(fact)).map(fact=>fact.facilityId));
  const monitoringRecords=countable.filter(fact=>hasValidMonitoring(fact));
  const pest=query.pest||null;
  const pests=pest?[pest]:uniqueIds(countable.flatMap(fact=>Object.keys(fact.counts||{}).filter(key=>key!==BAIT_FIELD)));
  const periods=periodsBetween(query.from,query.to,grain==='visit'?'day':grain);
  const series=periods.map(period=>{
    const rows=countable.filter(fact=>periodKey(fact.observedOn,grain==='visit'?'day':grain)===period);
    const values={};
    let any=false;
    for(const name of pests){
      const metric=captureValue(rows,name);
      values[name]=metric.hasData?metric.value:null;
      if(metric.hasData)any=true;
    }
    const flies=flyTotal(rows);
    const applicable=applicableTotal(rows);
    return {period,values,flyLampTotal:flies.hasData?flies.value:null,applicableTotal:applicable.hasData?applicable.value:null,hasData:any||flies.hasData||applicable.hasData,recordCount:rows.length};
  });
  const deviceIds=uniqueIds((query.facilityIds?.length?query.facilityIds:monitoredIds));
  const devices=deviceIds.map(id=>{
    const rows=countable.filter(fact=>fact.facilityId===id);
    const facility=facilityById.get(id);
    const byPest={};
    for(const name of pests){
      const metric=captureValue(rows,name);
      byPest[name]=metric.hasData?metric.value:null;
    }
    const applicable=applicableTotal(rows);
    return {
      facilityId:id,
      code:rows[0]?.code||facility?.code||id,
      type:rows[0]?.type||facility?.type||'',
      applicableTotal:applicable.hasData?applicable.value:null,
      flyLampTotal:flyTotal(rows).hasData?flyTotal(rows).value:null,
      status:facility?.status||null,
      qrTokenPreserved:facility?.qrToken?true:false,
      total:byPest,
      points:rows.map(fact=>({
        observedOn:fact.observedOn,workorderId:fact.workorderId,workorderNo:fact.workorderNo,
        version:fact.version,counts:fact.counts,defenseLine:fact.defenseLine,defenseLineLabel:fact.defenseLineLabel,
        area:fact.area,site:fact.site,building:fact.building,floor:fact.floor,attributeUncertain:fact.attributeUncertain,
      })),
      series:periods.map(period=>{
        const bucket=rows.filter(fact=>periodKey(fact.observedOn,grain==='visit'?'day':grain)===period);
        const values={};
        for(const name of pests){
          const metric=captureValue(bucket,name);
          values[name]=metric.hasData?metric.value:null;
        }
        const applicable=applicableTotal(bucket);
        return {period,values,applicableTotal:applicable.hasData?applicable.value:null,hasData:bucket.length>0&&(Object.values(values).some(value=>value!=null)||applicable.hasData)};
      }),
    };
  });
  const summary={};
  for(const name of pests){
    const metric=captureValue(countable,name);
    summary[name]={...metric,classification:SEPARATE_FIELDS.has(name)?'separate':'species'};
  }
  const fly=flyTotal(countable);
  const baitFacilities=assignedIds.map(id=>{
    const facility=facilityById.get(id);
    const sample=taskFacts.find(task=>task.facilityId===id)?.snapshot;
    const type=sample?.type||countable.find(fact=>fact.facilityId===id)?.type||'';
    return {id,type};
  }).filter(item=>isBaitStation(item.type));
  const bait=baitTheftSummary({
    facilities:baitFacilities,
    inspections:selected.filter(fact=>isBaitStation(fact.type)).map(fact=>({
      facilityId:fact.facilityId,workorderId:fact.workorderId,status:fact.status,type:fact.type,counts:fact.counts,
    })),
  });
  const rodentFacilities=assignedIds.map(id=>{
    const facility=facilityById.get(id);
    const sample=taskFacts.find(task=>task.facilityId===id)?.snapshot;
    return {id,type:sample?.type||countable.find(fact=>fact.facilityId===id)?.type||''};
  });
  const rodent=rodentCaptureSummary({
    facilities:rodentFacilities,
    inspections:selected.map(fact=>({facilityId:fact.facilityId,status:fact.status,type:fact.type,counts:fact.counts})),
  });
  const snapRows=selected.filter(fact=>classifyFacilityType(fact.type)==='snap-trap'&&fact.countable);
  const defenseGroups={outer:[],passage:[],buffer:[],unset:[],unrecorded:[]};
  for(const fact of countable){
    const key=['outer','passage','buffer','unset'].includes(fact.defenseLine)?fact.defenseLine:'unrecorded';
    defenseGroups[key].push(fact);
  }
  const defense=Object.fromEntries(Object.entries(defenseGroups).map(([key,rows])=>{
    const byPest={};
    for(const name of pests){
      const metric=captureValue(rows,name);
      byPest[name]=metric.hasData?metric.value:null;
    }
    return [key,{
      facilityCount:uniqueIds(rows.map(row=>row.facilityId)).length,
      recordCount:rows.length,
      byPest,
      flyLampTotal:flyTotal(rows).value,
    }];
  }));
  const groupedUnique=Object.values(defense).reduce((sum,item)=>sum+item.facilityCount,0);
  const areaMap=new Map();
  for(const fact of countable){
    const key=[fact.site||'',fact.building||'',fact.floor||'',fact.area||'未标注区域'].join('\u0001');
    if(!areaMap.has(key))areaMap.set(key,[]);
    areaMap.get(key).push(fact);
  }
  const areas=[...areaMap.entries()].map(([key,rows])=>{
    const [site,building,floor,area]=key.split('\u0001');
    const byPest={};
    for(const name of pests){
      const metric=captureValue(rows,name);
      byPest[name]=metric.hasData?metric.value:null;
    }
    return {site,building,floor,area,label:[site,building,floor,area].filter(Boolean).join(' / '),facilityCount:uniqueIds(rows.map(row=>row.facilityId)).length,recordCount:rows.length,byPest};
  });
  const lines=['outer','passage','buffer','unset','unrecorded'];
  const months=periodsBetween(query.from,query.to,'month');
  const trendPool=dated.filter(fact=>placeMatches(placeOf(fact),query,true));
  const defenseCell=(month,line,pool,bounds)=>{
    const rows=pool.filter(fact=>fact.observedOn&&fact.observedOn.slice(0,7)===month&&defenseKey(fact.defenseLine)===line);
    const monthStart=month+'-01';
    const monthEnd=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
    const windowFrom=bounds?.from&&bounds.from>monthStart?bounds.from:monthStart;
    const windowTo=bounds?.to&&bounds.to<monthEnd?bounds.to:monthEnd;
    const cellTasks=(tasks||[]).filter(task=>{
      if(!taskInWindow(task,windowFrom,windowTo))return false;
      const observed=knownFacts.filter(fact=>eligibleOrders(fact)&&fact.workorderId===task.workorderId&&fact.facilityId===task.facilityId&&inRange(fact.observedOn,windowFrom,windowTo));
      if(observed.length)return observed.some(fact=>defenseKey(fact.defenseLine)===line);
      return defenseKey(placeOf(task.snapshot||{}).defenseLine)===line;
    });
    const ids=uniqueIds(cellTasks.map(task=>task.facilityId));
    const typed=id=>{
      const sample=cellTasks.find(task=>task.facilityId===id)?.snapshot;
      return sample?.type||rows.find(fact=>fact.facilityId===id)?.type||'';
    };
    const baitRows=baitTheftSummary({
      facilities:ids.map(id=>({id,type:typed(id)})).filter(item=>isBaitStation(item.type)),
      inspections:rows.filter(fact=>isBaitStation(fact.type)),
    });
    const rodentRows=rodentCaptureSummary({
      facilities:ids.map(id=>({id,type:typed(id)})),
      inspections:rows,
    });
    return {
      period:month,defenseLine:line,
      bait:{assignedCount:baitRows.assignedCount,judgedCount:baitRows.judgedCount,stolenCount:baitRows.stolenCount,fewCount:baitRows.fewCount,manyCount:baitRows.manyCount,noneCount:baitRows.noneCount,unknownOnlyCount:baitRows.unknownOnlyCount,uninspectedCount:baitRows.uninspectedCount,rate:baitRows.rate,rateDisplay:baitRows.rateDisplay},
      rodent:{trapFacilityCount:rodentRows.trapFacilityCount,monitoredCount:rodentRows.monitoredCount,positiveCount:rodentRows.positiveCount,actualCount:rodentRows.actualCount,recommendedRate:rodentRows.recommendedRate,recommendedRateDisplay:rodentRows.recommendedRateDisplay,recommendedRateReason:rodentRows.recommendedRateReason,abnormalFacilityIds:rodentRows.abnormalFacilityIds},
    };
  };
  const defenseTrends=Object.fromEntries(lines.map(line=>[line,months.map(month=>defenseCell(month,line,trendPool,{from:query.from,to:query.to}))]));
  const previousWindow=query.from&&query.to?shiftWindow(query.from,query.to,'yoy'):null;
  const previousPool=previousWindow?knownFacts.filter(fact=>eligibleOrders(fact)&&inRange(fact.observedOn,previousWindow.from,previousWindow.to)&&placeMatches(placeOf(fact),query,true)):[];
  const defenseTrendsPreviousYear=previousWindow?Object.fromEntries(lines.map(line=>[line,periodsBetween(previousWindow.from,previousWindow.to,'month').map(month=>defenseCell(month,line,previousPool,previousWindow))])):null;
  const pageSize=query.pageSize==='all'?Math.max(1,selected.length):Math.min(200,Math.max(1,Number(query.pageSize)||100));
  const page=Math.max(1,Number(query.page)||1);
  const recordsTotal=selected.length;
  const records=selected.slice((page-1)*pageSize,page*pageSize).map(fact=>({
    customerId:fact.customerId,contractId:fact.contractId,workorderId:fact.workorderId,workorderNo:fact.workorderNo,
    facilityId:fact.facilityId,code:fact.code,version:fact.version,status:fact.status,
    observedOn:fact.observedOn,dateSource:fact.dateSource,dateUncertain:fact.dateUncertain,
    serviceMonth:fact.serviceMonth,completedOn:fact.completedOn,completedMonth:fact.completedMonth,crossMonth:fact.crossMonth,
    defenseLine:fact.defenseLine,defenseLineLabel:fact.defenseLineLabel,area:fact.area,site:fact.site,building:fact.building,floor:fact.floor,
    type:fact.type,counts:fact.counts,workorderStatus:fact.workorderStatus,countable:fact.countable,abnormal:fact.abnormal,
    attributeUncertain:fact.attributeUncertain,
  }));
  const totals=Object.fromEntries(pests.map(name=>[name,summary[name]?.hasData?summary[name].value:null]));
  return {
    filter:{...query,scope,grain,customerId:customer?.id||query.customerId,customerName:customer?.name||null},
    range:{from:query.from||null,to:query.to||null,timeZone:'Asia/Shanghai'},
    mode:query.mode||'overview',
    scope,
    scopeNote:scope==='formal'
      ?'正式报告候选：仅已完工工单。跨月归属尚未最终确认，同时返回巡查月、服务月和完工月。'
      :'内部监测：已正式提交的当前有效巡查，含未完工工单。不含草稿和修订旧版本。',
    validWorkorderCount:ordersInScope.length,
    assignedPointCount:assignedIds.length,
    monitoredPointCount:monitoredIds.length,
    validRecordCount:monitoringRecords.length,
    submittedRecordCount:selected.length,
    coverage:{
      hasData:countable.length>0,
      assignedFacilityCount:assignedIds.length,
      checkedFacilityCount:uniqueIds(selected.filter(fact=>fact.submitted).map(fact=>fact.facilityId)).length,
      validMonitoringFacilityCount:monitoredIds.length,
      inspectionRecordCount:selected.length,
      validMonitoringRecordCount:monitoringRecords.length,
      pestRecordCount:pest?countable.filter(fact=>validPestCount((fact.counts||{})[pest])!=null).length:countable.length,
      uninspectedOrUnmonitorableCount:Math.max(0,assignedIds.length-uniqueIds(selected.map(fact=>fact.facilityId)).length)+selected.filter(fact=>fact.abnormal).length,
      countableRecordCount:countable.length,
      abnormalRecordCount:selected.filter(fact=>fact.abnormal).length,
      unknownExcluded,
      missingPest:pest?captureValue(countable,pest).reason:null,
      note:'应检设施、已检查设施、有效监测设施、检查记录和有效监测记录分开计数。已检查只表示有提交记录，不等于有有效监测数据。设施数不是记录数。',
    },
    totals,
    applicableTotal:applicableTotal(countable).hasData?applicableTotal(countable).value:null,
    applicableNote:'适用虫种合计不含盗食情况、灭蝇灯「其他」和监测「数量」。灭蝇灯飞虫合计另计，不含「其他」。',
    flyLampTotal:fly.hasData?fly.value:null,
    flyNote:fly.note||fly.reason,
    separateFields:['其他','数量','蝇'],
    series,
    devices,
    summary,
    bait:{...bait,ruleStatus:{formula:RULE_STATUS.suggested,uniqueFacility:RULE_STATUS.confirmed,highestClass:RULE_STATUS.suggested}},
    rodent:{
      ...rodent,
      snapTrapCaptured:snapRows.reduce((sum,fact)=>sum+numericCount(fact.counts?.老鼠),0),
      snapTrapNote:'捕鼠夹不进入老板确认的分母，捕获只数单独列出。',
      ruleStatus:{denominator:RULE_STATUS.confirmed,rateFormula:RULE_STATUS.suggested},
    },
    defense,
    defenseNote:groupedUnique===uniqueIds(countable.map(fact=>fact.facilityId)).length
      ?'分防线点位与客户去重点位一致。'
      :'同一设施跨防线时，分防线点位不可直接相加。捕获数量仍按有效记录只计一次。',
    areas,
    defenseTrends,
    defenseTrendsPreviousYear,
    records,
    recordsTotal,
    recordsPage:page,
    recordsPageSize:pageSize,
    crossMonthCount:selected.filter(fact=>fact.crossMonth).length,
    ruleStatus:{
      captureSum:RULE_STATUS.confirmed,
      baitUnique:RULE_STATUS.confirmed,
      rodentDenominator:RULE_STATUS.confirmed,
      formalCompletedOnly:RULE_STATUS.confirmed,
      baitRateFormula:RULE_STATUS.suggested,
      rodentRateFormula:RULE_STATUS.suggested,
      crossMonthFormal:RULE_STATUS.pending,
    },
    dateBasis:{
      id:'observed-or-uninspected-plan',
      status:RULE_STATUS.pending,
      note:'跨月归属尚未由老板确认。当前候选口径：已有巡查的任务按实际巡查日期计入；完全没有巡查的任务按计划日期计入。总体、单月、分防线和分区域使用同一规则。服务日期和完工日期仍随记录返回，供对照。',
      candidates:['observed-or-uninspected-plan','planned-date','completed-date'],
    },
    speciesMap:{
      flyLampTotal:['苍蝇','蚊子','绿化飞虫','仓储害虫','卫生性飞虫'],
      flyLampExcluded:['其他'],
      separate:['蝇','其他','数量'],
      notCapture:['盗食情况','鼠饵用量','问题数量'],
      note:'灭蝇灯飞虫合计包含苍蝇、蚊子、绿化飞虫、仓储害虫、卫生性飞虫，不包含灭蝇灯「其他」。捕蝇笼「蝇」单独统计，不并入灭蝇灯合计。鼠饵盗食、耗材和问题数量不计入捕获总数。',
    },
    warnings:[],
  };
}

export function withComparison(current,baseline,pest){
  const currentValue=pest?current.totals?.[pest]??null:current.flyLampTotal;
  const baselineValue=pest?baseline.totals?.[pest]??null:baseline.flyLampTotal;
  const countCompare=compareValues(currentValue,baselineValue);
  const rateCompare=compareValues(current.bait?.rate??null,baseline.bait?.rate??null,{rate:true});
  const rodentCompare=compareValues(current.rodent?.recommendedRate??null,baseline.rodent?.recommendedRate??null,{rate:true});
  return {
    pest:pest||'飞虫合计',
    current:currentValue,
    baseline:baselineValue,
    count:countCompare,
    baitRate:rateCompare,
    rodentRate:rodentCompare,
    currentMonitored:current.monitoredPointCount,
    baselineMonitored:baseline.monitoredPointCount,
    scopeChanged:current.monitoredPointCount!==baseline.monitoredPointCount||current.validRecordCount!==baseline.validRecordCount,
  };
}

export function monthBucketsForTests(records,pest){
  const groups=new Map();
  for(const record of records){
    const key=record.observedOn?.slice(0,7)||'missing';
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(record);
  }
  return Object.fromEntries([...groups.entries()].map(([key,rows])=>[key,captureValue(rows,pest)]));
}

export {monthlyBaitClass,BAIT_LEVELS};
