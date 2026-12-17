import {needsRemediationAtCutoff} from './issue-ledger.mjs';
import {createHash} from 'node:crypto';
import {formatComparison} from './monitoring-stats.mjs';

const FLY=['苍蝇','蚊子','绿化飞虫','仓储害虫','卫生性飞虫'];
const SKIP=new Set(['盗食情况','鼠饵用量','问题数量','其他','数量']);
const LINES=[['outer','第一道防线 建筑外环境'],['passage','第二道防线 人流物流通道'],['buffer','第三道防线 内部缓冲区']];

function monthName(period){
  const month=Number(String(period||'').slice(5,7));
  return month?month+'月':'';
}
function recentMonths(to,count){
  const result=[];
  let year=Number(String(to).slice(0,4)),month=Number(String(to).slice(5,7));
  for(let index=0;index<count;index++){
    result.unshift(year+'-'+String(month).padStart(2,'0'));
    month-=1;
    if(month===0){month=12;year-=1;}
  }
  return result;
}
function align(periods,rows,pick){
  const map=new Map((rows||[]).map(row=>[String(row.period||'').slice(5,7),pick(row)]));
  return (periods||[]).map(period=>map.has(String(period).slice(5,7))?map.get(String(period).slice(5,7)):null);
}
function finite(values){
  return (values||[]).some(value=>value!=null&&!(typeof value==='string'&&value.trim()==='')&&Number.isFinite(Number(value)));
}
function ruleIdOf(id){
  const key=id||'';
  if(key.includes('bait-rate'))return 'baitRate';
  if(key.includes('-class'))return 'baitClass';
  if(key.includes('capture-rate')||key.includes('positive'))return 'rodentRate';
  if(key.startsWith('issue-'))return 'improvementCutoff';
  return '';
}
function chart(spec){
  const series=(spec.series||[]).map(item=>({name:item.name,values:item.values||[]}));
  return {
    id:spec.id,title:spec.title,type:spec.type||'line',unit:spec.unit||'',
    metric:spec.metric||spec.title,labels:spec.labels||[],series,ruleId:spec.ruleId||ruleIdOf(spec.id),
    legend:series.map(item=>item.name),
    missing:series.every(item=>!finite(item.values)),
    section:spec.section,rule:spec.rule||'confirmed',
    scope:spec.scope||'',source:spec.source||'monitoring-stats',
    note:spec.note||'',
  };
}
function areaLabel(row){
  return [row.site,row.building,row.floor,row.area].filter(Boolean).join(' / ')||'未标注区域';
}
function codeOf(codes,id){
  return codes?.[id]||id;
}
function rodentActual(cell){
  const rodent=cell?.rodent;
  if(!rodent?.trapFacilityCount||!rodent.monitoredCount)return null;
  return rodent.actualCount;
}
function rodentRate(cell){
  const rodent=cell?.rodent;
  if(!rodent?.trapFacilityCount||rodent.recommendedRate==null)return null;
  return rodent.recommendedRate;
}
function baitRate(cell){
  const bait=cell?.bait;
  if(!bait?.assignedCount||bait.rate==null)return null;
  return bait.rate;
}
function baitClass(cell,key){
  const bait=cell?.bait;
  if(!bait?.assignedCount||!bait.judgedCount)return null;
  return bait[key];
}
function positiveCount(cell){
  const rodent=cell?.rodent;
  if(!rodent?.trapFacilityCount||!rodent.monitoredCount)return null;
  return rodent.positiveCount;
}
function speciesOf(device){
  const names=new Set();
  for(const point of device?.series||[]){
    for(const [name,value] of Object.entries(point.values||{})){
      if(!SKIP.has(name)&&value!=null)names.add(name);
    }
  }
  for(const [name,value] of Object.entries(device?.total||{})){
    if(!SKIP.has(name)&&value!=null)names.add(name);
  }
  return [...names];
}
function deviceSeries(device,names){
  return names.map(name=>({
    name,
    values:(device.series||[]).map(point=>point.values?.[name]??null),
  })).concat([{name:'合计',values:(device.series||[]).map(point=>point.applicableTotal??null)}]);
}

export function reportRuleCatalog(period={}){
  return [
    {id:'crossMonth',name:'跨月工单归属',status:period.dateBasis?.status||'pending',detail:period.dateBasis?.note||'跨月归属尚未最终确认。未留痕时整份报告只能作为内部候选。',execution:'已有巡查的任务按实际巡查日期计入统计月；完全没有巡查的任务按计划日期计入。服务日期和完工日期只作对照。未留痕时，这份口径会挡住整份正式客户报告。',blocksFormal:period.dateBasis?.status!=='confirmed'},
    {id:'baitRate',name:'鼠饵盗食率',status:'suggested',numerator:'去重盗食点位',denominator:'已判定点位。无法判断不计入无盗食。',detail:'当前执行的比率公式尚未由授权人员留痕。系统不会自动认定已经确认。',execution:'分子是去重后的盗食点位，分母是已判定点位。无法判断不计入无盗食，也不计入分母。'},
    {id:'baitClass',name:'同点位多次盗食分类',status:'suggested',detail:'同一点位一个月内多次盗食时，当前按当月最高等级归类。这个规则尚未留痕确认。',execution:'同一点位在同一个统计月内出现多次盗食时，按当月最高等级归入少量或大量。'},
    {id:'rodentRate',name:'鼠类捕获率',status:'suggested',numerator:'阳性点位，尚未确认',denominator:'粘鼠板、鼠笼、捕鼠器。毒饵站不进入分母。',detail:'分母已确认。阳性点位分子和比率公式尚未留痕确认。',execution:'分母只计粘鼠板、鼠笼和捕鼠器。毒饵站不进入分母。分子按阳性点位计数。实际捕获只数单独累计，不由这个比率代替。'},
    {id:'improvementCutoff',name:'问题期末改善判断',status:'suggested',detail:'改善率公式已确认。截止日状态判断仍是实施建议，空追踪不是 100%。未留痕前不得进入正式客户报告。',execution:'期末状态由截止日前回放复查记录得到，不是直接抄录问题当前状态。确认改善只计截止日为已改善，或由已改善关闭的问题。部分改善、待复查、未整改、关闭但未确认改善，以及截止时仍未解决的复发，都不计入确认改善。追踪集合为空时改善率不适用，不按 100% 计算。'},
  ];
}
export function ruleDigest(rule){
  return createHash('sha256').update(JSON.stringify({
    id:rule?.id||'',detail:rule?.detail||'',numerator:rule?.numerator||'',denominator:rule?.denominator||'',execution:rule?.execution||'',
  })).digest('hex');
}
export function ruleLogMatches(log,rule){
  return !!log&&log.status==='logged'&&!!log.ruleDigest&&log.ruleDigest===ruleDigest(rule);
}
function comparedSide(enabled,current,baseline,unit){
  if(!enabled)return {baseline:null,absolute:null,relative:null,display:'不适用',percent:'不适用',text:'不适用'};
  const change=formatComparison(current,baseline,unit);
  return {...change,baseline:baseline??null,percent:change.relative==null?change.display:change.text.slice(change.text.lastIndexOf('，')+1)};
}
function metricChange(enabled,current,yoyValue,momValue,yoyOn,momOn,unit){
  return {current:current??null,yoy:comparedSide(enabled&&yoyOn,current??null,yoyValue??null,unit),mom:comparedSide(enabled&&momOn,current??null,momValue??null,unit)};
}
export function buildReportModel({period,trend,previousTrend,previousPeriod,momPeriod,compareWindows,reportType,codes,from,to}){
  const charts=[];
  const trendMonths=(trend?.series||[]).map(item=>item.period);
  const trendLabels=trendMonths.map(monthName);
  const rules=reportRuleCatalog(period);
  for(const [line,label] of LINES){
    const now=trend?.defenseTrends?.[line]||[];
    const before=previousTrend?.defenseTrends?.[line]||[];
    const facilityCount=period.defense?.[line]?.facilityCount||0;
    if(!facilityCount&&!(period.defenseTrends?.[line]||[]).some(cell=>cell.rodent?.trapFacilityCount||cell.bait?.assignedCount)){
      charts.push(chart({id:'rodent-'+line+'-na',title:label,type:'note',section:'rodent',rule:'confirmed',note:label+'没有对应设施，标记为不适用。',labels:[],series:[]}));
      continue;
    }
    const scope='趋势 '+((trend?.range&&trend.range.from)||from)+' 至 '+to+'。本期合计只统计 '+from+' 至 '+to+'。';
    charts.push(chart({
      id:'rodent-'+line+'-bait-rate',title:label+' 鼠饵盗食率',type:'line',unit:'%',metric:'鼠饵盗食率',section:'rodent',rule:'suggested',scope,source:'monitoring-stats.defenseTrends',
      labels:trendLabels,
      series:[{name:'今年',values:now.map(baitRate)},{name:'去年',values:align(trendMonths,before,baitRate)}],
      note:'建议口径。分子为去重盗食点位，分母为已判定点位。没有有效判定的月份留空，不画成 0。',
    }));
    charts.push(chart({
      id:'rodent-'+line+'-capture-rate',title:label+' 鼠类捕获率',type:'line',unit:'%',metric:'鼠类捕获率',section:'rodent',rule:'suggested',scope,source:'monitoring-stats.defenseTrends',
      labels:trendLabels,
      series:[{name:'今年',values:now.map(rodentRate)},{name:'去年',values:align(trendMonths,before,rodentRate)}],
      note:'建议口径。分母为粘鼠板、鼠笼、捕鼠器。阳性点位分子尚未确认。没有监测数据的月份留空。',
    }));
    charts.push(chart({
      id:'rodent-'+line+'-actual',title:label+' 实际捕获数量',type:'line',unit:'只',metric:'实际捕获数量',section:'rodent',rule:'confirmed',scope,source:'monitoring-stats.defenseTrends',
      labels:trendLabels,
      series:[{name:'今年',values:now.map(rodentActual)},{name:'去年',values:align(trendMonths,before,rodentActual)}],
      note:'实际捕获只数是有效记录合计，不是捕获率，也不是平均数。没有监测记录的月份留空。',
    }));
    charts.push(chart({
      id:'rodent-'+line+'-class',title:label+' 少量与大量盗食点位',type:'line',unit:'个',metric:'盗食点位分类',section:'rodent',rule:'suggested',scope,
      labels:trendLabels,
      series:[
        {name:'今年少量',values:now.map(cell=>baitClass(cell,'fewCount'))},
        {name:'今年大量',values:now.map(cell=>baitClass(cell,'manyCount'))},
        {name:'去年少量',values:align(trendMonths,before,cell=>baitClass(cell,'fewCount'))},
        {name:'去年大量',values:align(trendMonths,before,cell=>baitClass(cell,'manyCount'))},
      ],
      note:'同点位多次盗食按当月最高等级，这个分类规则尚未确认。',
    }));
    charts.push(chart({
      id:'rodent-'+line+'-positive',title:label+' 捕获阳性点位',type:'line',unit:'个',metric:'阳性点位',section:'rodent',rule:'suggested',scope,
      labels:trendLabels,
      series:[{name:'今年',values:now.map(positiveCount)},{name:'去年',values:align(trendMonths,before,positiveCount)}],
      note:'阳性点位分子尚未确认。异常设备编号见本节文字。',
    }));
  }
  const flyScope='年度趋势从 '+from.slice(0,4)+'-01-01 至 '+to+'，不计入本期合计。本期只统计 '+from+' 至 '+to+'。';
  charts.push(chart({
    id:'flying-yoy',title:'灭蝇灯飞虫年度同比',type:'line',unit:'只',metric:'灭蝇灯飞虫合计',section:'flying',rule:'confirmed',scope:flyScope,source:'monitoring-stats.series',
    labels:trendLabels,
    series:[
      {name:'今年',values:(trend?.series||[]).map(item=>item.flyLampTotal??null)},
      {name:'去年',values:align(trendMonths,previousTrend?.series||[],item=>item.flyLampTotal??null)},
    ],
    note:'两条序列分别是今年和去年。没有有效监测的月份断开，不连成 0。单月只有一个值时仍标出该点。',
  }));
  charts.push(chart({
    id:'flying-species',title:'灭蝇灯各虫种趋势',type:'line',unit:'只',metric:'虫种捕获数量',section:'flying',rule:'confirmed',scope:flyScope,source:'monitoring-stats.series',
    labels:trendLabels,
    series:FLY.map(name=>({name,values:(trend?.series||[]).map(item=>item.values?.[name]??null)})),
    note:'各虫种是实际捕获合计。适用虫种总合计不能代替这里的分虫种曲线。',
  }));
  const periodLabels=(period.series||[]).map(item=>monthName(item.period));
  charts.push(chart({
    id:'flying-period',title:'本期灭蝇灯飞虫',type:'combo',unit:'只',metric:'本期飞虫',section:'flying',rule:'confirmed',
    scope:'本期 '+from+' 至 '+to+'。历史月份不进入本图。',source:'monitoring-stats.series',
    labels:periodLabels,
    series:FLY.map(name=>({name,values:(period.series||[]).map(item=>item.values?.[name]??null)}))
      .concat([{name:'合计',values:(period.series||[]).map(item=>item.flyLampTotal??null)}]),
    note:'柱为各虫种，线为灭蝇灯飞虫合计。这个合计不是各次巡查的平均数。',
  }));
  const areas=period.areas||[];
  if(areas.length){
    charts.push(chart({
      id:'area-species',title:'各区域虫种捕获量',type:'bar',unit:'只',metric:'区域捕获量',section:'areas',rule:'confirmed',
      scope:'本期 '+from+' 至 '+to+'。同名区域按厂区、建筑、楼层分开。',source:'monitoring-stats.areas.byPest',
      labels:areas.map(area=>area.label),
      series:FLY.map(name=>({name,values:areas.map(area=>area.byPest?.[name]??null)})),
      note:'这是捕获只数，不是检查记录数。检查记录只在覆盖率文字中单独列出。',
    }));
  }
  const months=recentMonths(to,3);
  const monthMaps=new Map();
  for(const row of trend?.records||[]){
    if(row.countable===false)continue;
    const month=String(row.observedOn||'').slice(0,7);
    if(!months.includes(month))continue;
    const label=areaLabel(row);
    if(!monthMaps.has(label))monthMaps.set(label,{});
    const bucket=monthMaps.get(label);
    for(const name of FLY){
      if(!Object.hasOwn(row.counts||{},name))continue;
      const value=Number(row.counts[name]);
      if(!Number.isFinite(value))continue;
      const key=name+' '+month;
      bucket[key]=bucket[key]==null?value:bucket[key]+value;
    }
  }
  const areaNames=[...monthMaps.keys()];
  if(areaNames.length){
    for(const name of FLY){
      const series=months.map(month=>({
        name:monthName(month),
        values:areaNames.map(label=>{
          const value=monthMaps.get(label)[name+' '+month];
          return value==null?null:value;
        }),
      }));
      if(series.every(item=>!finite(item.values)))continue;
      charts.push(chart({
        id:'area-'+name+'-months',title:name+' 最近三个月区域捕获',type:'bar',unit:'只',metric:name,section:'areas',rule:'confirmed',
        scope:months[0]+' 至 '+months[2]+'。同名区域按厂区、建筑、楼层分开。',source:'monitoring-stats.records',
        labels:areaNames,series,
        note:'分组柱是捕获只数的分月合计，不是检查次数，也不是平均值。',
      }));
    }
  }
  const devices=period.devices||[];
  const trendDevices=new Map((trend?.devices||[]).map(device=>[device.facilityId,device]));
  for(const device of devices){
    const names=speciesOf(device);
    charts.push(chart({
      id:'device-'+device.facilityId,title:(device.code||device.facilityId)+' 本期各虫种',type:'line',unit:'只',metric:'单设备捕获',section:'devices',rule:'confirmed',
      scope:'本期 '+from+' 至 '+to+'。点位 '+device.facilityId+'。',source:'monitoring-stats.devices',
      labels:periodLabels,series:deviceSeries(device,names),
      note:'各虫种曲线和合计曲线同时给出。合计是本期有效巡查的累计只数，不是算术平均。',
    }));
    const history=trendDevices.get(device.facilityId)||device;
    charts.push(chart({
      id:'device-'+device.facilityId+'-trend',title:(device.code||device.facilityId)+' 年度趋势',type:'line',unit:'只',metric:'单设备趋势',section:'devices',rule:'confirmed',
      scope:flyScope,source:'monitoring-stats.devices',
      labels:trendLabels,series:deviceSeries(history,speciesOf(history).length?speciesOf(history):names),
      note:'本图可包含本期之前的月份，那些月份不进入本期合计。',
    }));
  }
  if(devices.length>1){
    charts.push(chart({
      id:'devices-compare',title:'选中设备本期合计对比',type:'bar',unit:'只',metric:'设备合计',section:'devices',rule:'confirmed',
      scope:'本期 '+from+' 至 '+to+'。',source:'monitoring-stats.devices',
      labels:devices.map(device=>device.code||device.facilityId),
      series:[{name:'本期合计',values:devices.map(device=>device.applicableTotal??null)}],
      note:'每台设备一个柱。设备超过 8 台时分页，不删点位。',
    }));
  }
  const rollupNames=[...new Set(devices.flatMap(speciesOf))];
  if(rollupNames.length){
    charts.push(chart({
      id:'devices-rollup',title:'选中设备按虫种汇总',type:'bar',unit:'只',metric:'虫种汇总',section:'devices',rule:'confirmed',
      scope:'本期 '+from+' 至 '+to+'。',source:'monitoring-stats.devices',
      labels:rollupNames,
      series:[{name:'全部选中设备',values:rollupNames.map(name=>{
        let sum=0,any=false;
        for(const device of devices){
          const value=device.total?.[name];
          if(value!=null){sum+=value;any=true;}
        }
        return any?sum:null;
      })}],
      note:'这是各设备该虫种的合计，不是单灯平均。',
    }));
  }
  for(const [name,value] of Object.entries(period.totals||{})){
    if(SKIP.has(name)||FLY.includes(name)||value==null)continue;
    charts.push(chart({
      id:'other-'+name,title:name+' 捕获趋势',type:'line',unit:'只',metric:name,section:'otherPests',rule:'confirmed',
      scope:'本期 '+from+' 至 '+to+'。',source:'monitoring-stats.series',
      labels:periodLabels,
      series:[{name,values:(period.series||[]).map(item=>item.values?.[name]??null)}],
      note:'只在有实际监测数量时生成。',
    }));
    if(areas.length){
      charts.push(chart({
        id:'other-'+name+'-area',title:name+' 区域分布',type:'bar',unit:'只',metric:name,section:'otherPests',rule:'confirmed',
        labels:areas.map(area=>area.label),
        series:[{name,values:areas.map(area=>area.byPest?.[name]??null)}],
        note:'没有监测数据的区域留空。',
      }));
    }
  }
  const issueAreas=period.issues?.areas||[];
  if(issueAreas.length){
    charts.push(chart({
      id:'issue-pie',title:'问题区域分布',type:'pie',unit:'项',metric:'追踪问题',section:'issues',rule:'suggested',source:'issue-stats.areas',
      labels:issueAreas.map(area=>area.area||'未标注'),
      series:[{name:'追踪问题',values:issueAreas.map(area=>area.tracked)}],
      note:'按截止日纳入追踪的问题数。截止状态判断尚未由老板确认。',
    }));
    charts.push(chart({
      id:'issue-bars',title:'各区域追踪、改善与复发',type:'bar',unit:'项',metric:'问题改善',section:'issues',rule:'suggested',source:'issue-stats.areas',
      labels:issueAreas.map(area=>area.area||'未标注'),
      series:[
        {name:'追踪问题数',values:issueAreas.map(area=>area.tracked)},
        {name:'改善数',values:issueAreas.map(area=>area.improved)},
        {name:'复发问题数',values:issueAreas.map(area=>area.recurredIssues)},
      ],
      note:'复发问题数按问题编号去重。复发事件次数在文字中单独列出，两者不相等时以文字为准。',
    }));
  }
  const yoyOn=compareWindows?compareWindows.yoy!==false:true;
  const momOn=compareWindows?compareWindows.mom!==false:true;
  const applicable=metricChange(true,period.applicableTotal??null,previousPeriod?.applicableTotal??null,momPeriod?.applicableTotal??null,yoyOn,momOn);
  const fly=metricChange(true,period.flyLampTotal??null,previousPeriod?.flyLampTotal??null,momPeriod?.flyLampTotal??null,yoyOn,momOn);
  const rodent=metricChange(true,rodentActual(period),rodentActual(previousPeriod),rodentActual(momPeriod),yoyOn,momOn);
  const cockroach=metricChange(true,period.totals?.蟑螂??null,previousPeriod?.totals?.蟑螂??null,momPeriod?.totals?.蟑螂??null,yoyOn,momOn);
  const issueCurrent=period.issues?.trackedCount??null;
  const issues=metricChange(true,issueCurrent,compareWindows?.yoyIssues??null,compareWindows?.momIssues??null,yoyOn,momOn,'项');
  let mainSpecies=null;
  for(const [name,value] of Object.entries(period.totals||{})){
    if(SKIP.has(name)||value==null)continue;
    if(!mainSpecies||value>mainSpecies.value)mainSpecies={name,value};
  }
  const abnormal=(period.rodent?.abnormalFacilityIds||[]).map(id=>codeOf(codes,id));
  const stolen=(period.bait?.stolenFacilityIds||[]).map(id=>codeOf(codes,id));
  const periodNote=reportType==='annual'?'年报的上期与去年同期都是上一自然年。':reportType==='quarterly'?'季报的上期是上一自然季度，去年同期是上年同季度。':reportType==='monthly'?'月报的上期是上一自然月，去年同期是上年同月。':(yoyOn?'':'当前期间无法可靠对齐上期或去年同期，对比标记为不适用。');
  const comparison={
    periodNote,applicable,fly,rodent,cockroach,issues,
    current:applicable.current,previous:fly.yoy.baseline,absolute:applicable.yoy.absolute,yoyDisplay:applicable.yoy.percent,
    flyCurrent:fly.current,flyPrevious:fly.yoy.baseline,
    momAbsolute:applicable.mom.absolute,momDisplay:applicable.mom.percent,mainSpecies,abnormal,stolen,
  };
  return {charts:charts.filter(item=>item.type==='note'||item.series.length),rules,comparison};
}

function line(text,tag){
  return tag?{text,tag}:{text};
}
function textOf(item){
  return typeof item==='string'?item:item.text;
}

export function presentReport({snapshot,sections,narrative,decision,chartMode,scopeCleared}){
  const omit=decision==='omit-pending';
  const chosen=new Set(sections||[]);
  const mode=chartMode||snapshot?.chartMode||'both';
  const visible=(snapshot?.charts||[]).filter(item=>{
    if(!chosen.has(item.section))return false;
    if(omit&&item.rule!=='confirmed'&&item.rule!=='logged')return false;
    const singleDevice=item.section==='devices'&&item.id?.startsWith('device-')&&!item.id?.startsWith('devices-');
    const deviceSummary=item.id==='devices-compare'||item.id==='devices-rollup';
    if(singleDevice&&mode==='summary')return false;
    if(deviceSummary&&mode==='device')return false;
    return item.type==='note'||(item.series||[]).length;
  });
  const bySection=section=>visible.filter(item=>item.section===section);
  const said=narrative||{};
  const cause=said.cause||said.analysis||'';
  const blocks=[];
  const add=(tag,title,lines,notes=[])=>chosen.has(tag)&&blocks.push({
    tag,title,lines:lines.filter(item=>textOf(item)),charts:bySection(tag).filter(item=>item.type!=='note'),notes,
  });
  const release=decision==='omit-pending'
    ?(scopeCleared||snapshot?.dateBasis?.status==='confirmed'?'未确认指标已从本版移除。授权留痕不等于系统自行认定口径。':'未确认指标已从正文、表格和图表移除。跨月归属仍影响整份统计范围，本版只能作为内部候选。')
    :(decision==='internal-candidate'?'本版是内部候选，不能作为正式客户报告发送。'
      :(decision==='acknowledge-suggested'?'盗食率、鼠类捕获率、跨月归属和问题截止状态仍未由老板确认。本版按建议口径保留并标明，不是已确认口径。':''));
  add('cover','封面',[
    snapshot?.customerName||'',
    (snapshot?.serviceUnitName||'希科智控')+' 虫害防制服务报告',
    snapshot?.reportNo?('报告编号 '+snapshot.reportNo+' 业务版本 R'+(snapshot.reportRevision||1)):'',
    (snapshot?.from||'')+' 至 '+(snapshot?.to||''),
    snapshot?.authorName?('编制 '+snapshot.authorName):'',
    snapshot?.reviewerName?('审核 '+snapshot.reviewerName):'',
    snapshot?.changeNote?('版本说明 '+snapshot.changeNote):'',
    release,
    line(snapshot?.dateBasis?.note||'','cross-month'),
  ]);
  add('execution','本期服务执行概况',[
    '正式工单 '+(snapshot?.validWorkorderCount??0),
    '应检设施 '+(snapshot?.coverage?.assignedFacilityCount??0),
    '已检查设施 '+(snapshot?.coverage?.checkedFacilityCount??0)+'。已检查只表示有提交记录。',
    '有效监测设施 '+(snapshot?.coverage?.validMonitoringFacilityCount??'暂无')+'。按设施编号去重，只统计有有效监测数据的设施。',
    '检查记录 '+(snapshot?.coverage?.inspectionRecordCount??0)+'。这是覆盖记录，不是捕获量，也不是设施数。',
    '有效监测记录 '+(snapshot?.coverage?.validMonitoringRecordCount??0)+'。记录数可以多于设施数。',
    '本期适用捕获合计 '+(snapshot?.formalCapture??'无有效数据')+'。只统计报告起止日期，不含趋势图里的历史月份。',
    '内部监测合计 '+(snapshot?.internalCapture??'无有效数据')+'。未完工工单只出现在内部对照。',
  ]);
  add('facilities','虫控设施分布',(snapshot?.areas||[]).slice(0,20).map(area=>area.label+' 设施点位 '+area.facilityCount+'，检查记录 '+area.recordCount+'。检查记录不是捕获量。'));
  const rodentLines=['实际捕获只数和点位编号按有效记录列出。比率只在未被移除、且标明建议口径时出现。'];
  for(const [key,label] of LINES){
    const noteChart=bySection('rodent').find(item=>item.id==='rodent-'+key+'-na')||(snapshot?.charts||[]).find(item=>item.id==='rodent-'+key+'-na');
    if(noteChart&&chosen.has('rodent'))rodentLines.push(noteChart.note);
    const cell=(snapshot?.defenseTrends?.[key]||[]).find(item=>item.period===String(snapshot?.to||'').slice(0,7));
    if(!omit&&cell?.bait?.rateDisplay)rodentLines.push(line(label+' 本期建议盗食率 '+cell.bait.rateDisplay+'。分子为去重盗食点位，分母为已判定点位。','bait-rate'));
    if(!omit&&cell?.rodent?.recommendedRateDisplay)rodentLines.push(line(label+' 本期建议捕获率 '+cell.rodent.recommendedRateDisplay+'。分母为粘鼠板、鼠笼、捕鼠器。','capture-rate'));
    if(rodentActual(cell)!=null)rodentLines.push(label+' 本期实际捕获 '+cell.rodent.actualCount+' 只。');
    const abnormal=(cell?.rodent?.abnormalFacilityIds||[]).map(id=>codeOf(snapshot?.codes,id));
    if(abnormal.length)rodentLines.push(label+' 异常设备 '+abnormal.join('、')+'。');
  }
  add('rodent','鼠类防制',rodentLines);
  const fly=snapshot?.comparison||{};
  add('flying','飞虫防制',[
    '本期灭蝇灯飞虫合计 '+(snapshot?.flyLampTotal??'无有效数据')+'。统计范围 '+((snapshot?.from)||'')+' 至 '+((snapshot?.to)||'')+'。',
    '去年同期灭蝇灯飞虫 '+(fly.flyPrevious==null?'暂无对比数据':fly.flyPrevious+' 只')+'。',
    '趋势图如果展示年初至报告月，那些历史月份不进入上面的本期合计。',
    snapshot?.speciesMap?.note||'',
  ]);
  add('devices','单设备监测',(snapshot?.devices||[]).map(device=>(device.code||device.facilityId)+' 本期合计 '+(device.applicableTotal??'无有效数据')+'。'+(device.applicableTotal==null?'':'这是有效巡查累计只数，不是平均。')));
  add('areas','区域虫种',(snapshot?.areas||[]).map(area=>{
    const pests=Object.entries(area.byPest||{}).filter(([,value])=>value!=null).map(([name,value])=>name+' '+value).join('，');
    return area.label+' 捕获 '+(pests||'无有效捕获')+'。检查记录 '+area.recordCount+' 只作覆盖参考。';
  }));
  const others=(snapshot?.charts||[]).filter(item=>item.section==='otherPests'&&item.type!=='note');
  add('otherPests','其他虫害',others.length?['下列图表只来自实际监测数量。']:['本期没有蟑螂或其他已记录虫害的有效捕获，不生成图表。']);
  const issues=snapshot?.issues||{};
  const cutoffLogged=(snapshot?.rules||[]).some(rule=>rule.id==='improvementCutoff'&&(rule.status==='logged'||rule.status==='confirmed'));
  const hideCutoff=!!scopeCleared&&!cutoffLogged;
  const issueLines=[
    hideCutoff||(omit&&!cutoffLogged)
      ?line('问题期末分析尚未留痕。确认改善数量、期末状态、改善率和待整改结论不作为正式统计结果。空追踪不是 100%。','issue-omitted')
      :line('纳入追踪 '+(issues.trackedCount??0)+'，确认改善 '+(issues.improvedCount??0)+'，改善率 '+(issues.rate==null?'不适用':issues.rate+'%')+'。'+(omit?'截止判断已留痕，这不是系统自动认定。':'截止状态在未留痕前只用于内部候选。'),'issue-rate'),
    hideCutoff?'复发结论随期末分析一并保留在内部记录，不写入正式统计。':'复发问题 '+(issues.recurrence?.recurredIssueCount??0)+' 项，复发事件 '+(issues.recurrence?.recurrenceEventCount??0)+' 次。两项分开计数。',
  ];
  for(const item of issues.details||[]){
    issueLines.push(hideCutoff
      ?(item.no||item.id)+' '+(item.title||'')+' 当前状态 '+(item.currentStatus||'未填写')
      :(item.no||item.id)+' '+(item.title||'')+' 截止状态 '+(item.statusAtPeriodEnd||'')+(item.confirmedImproved?'，已确认改善':'，未确认改善')+(item.recurredInPeriod?'，本期复发':''));
  }
  const unimproved=hideCutoff?[]:(issues.details||[]).filter(needsRemediationAtCutoff);
  if(unimproved.length)issueLines.push('未改善问题：'+unimproved.map(item=>item.no||item.title||item.id).join('、'));
  const photos=(issues.details||[]).flatMap(item=>[...(item.photoIds||[]),...(item.reviewPhotos||[]).flatMap(photo=>photo.photoIds||[])]);
  if(photos.length)issueLines.push('重点问题照片 '+[...new Set(photos)].slice(0,8).join('、'));
  add('issues','检核问题改善',issueLines,[said.client?'甲方补充：'+said.client:'后续整改建议见编制人员填写的乙方计划，系统不自动编造原因。']);
  const notes=[said.monitor&&('监测说明：'+said.monitor),cause&&('原因分析：'+cause),said.measure&&('应对措施：'+said.measure),said.client&&('甲方建议：'+said.client),said.plan&&('乙方后续计划：'+said.plan)].filter(Boolean);
  add('narrative','分析与建议',notes.length?notes:['编制人员尚未填写分析。系统只陈述上面的统计结果，不补充天气、环境或入侵原因。']);
  const objective=objectiveText(snapshot,omit);
  return {blocks,charts:visible.filter(item=>item.type!=='note'),objectiveText:objective,rules:snapshot?.rules||[]};
}

export function objectiveText(snapshot,omit){
  const current=snapshot?.formalCapture;
  if(current==null)return '本期没有纳入正式报告的有效捕获数据。';
  const item=snapshot.comparison||{};
  const applicable=item.applicable;
  const parts=applicable?[
    '本期适用捕获合计 '+current+' 只。',
    '上期 '+(applicable.mom?.baseline==null?applicable.mom?.text||'暂无对比数据':applicable.mom.baseline+' 只')+'。',
    '环比 '+(applicable.mom?.text||'暂无对比数据')+'。',
    '去年同期 '+(applicable.yoy?.baseline==null?applicable.yoy?.text||'暂无对比数据':applicable.yoy.baseline+' 只')+'。',
    '同比 '+(applicable.yoy?.text||'暂无对比数据')+'。',
  ]:[
    '本期适用捕获合计 '+current+' 只。',
    '去年同期 '+(item.previous==null?'暂无对比数据':item.previous+' 只')+'。',
    '绝对变化 '+(item.absolute==null?'暂无对比数据':item.absolute+' 只')+'。',
    '同比 '+(item.yoyDisplay||'暂无对比数据')+'。',
    '环比 '+(item.momDisplay||'暂无对比数据')+'。',
  ];
  if(item.mainSpecies)parts.push('主要捕获虫种 '+item.mainSpecies.name+' '+item.mainSpecies.value+' 只。');
  if(item.abnormal?.length)parts.push('鼠类异常设备 '+item.abnormal.join('、')+'。');
  if(!omit&&item.stolen?.length)parts.push('盗食点位 '+item.stolen.join('、')+'。比率公式尚未确认。');
  parts.push('以上只说明统计结果，不解释天气、环境或虫害入侵原因。');
  return parts.join('');
}
