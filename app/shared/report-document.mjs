import {needsRemediationAtCutoff} from './issue-ledger.mjs';
const YEAR_COLOR={今年:'#197B7C',去年:'#173747',本期:'#197B7C','上一年度':'#173747'};
const SPECIES_COLOR={苍蝇:'#197B7C',蚊子:'#173747',绿化飞虫:'#E89B35',仓储害虫:'#C83C3C',卫生性飞虫:'#3D6B8A',蟑螂:'#8A5A2A',合计:'#253746',本期合计:'#253746',其他:'#64748B',追踪问题数:'#197B7C',改善数:'#198754',复发问题数:'#C83C3C',追踪问题:'#173747'};
const PALETTE=['#197B7C','#173747','#E89B35','#C83C3C','#198754','#3D6B8A','#8A5A2A','#64748B'];
const TEMPLATES={brief:'简明版',standard:'专业标准版',full:'完整分析版'};

function esc(value){
  return String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
function cssString(value){
  return '"'+String(value??'').replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/</g,'\\3c ').replace(/\s+/g,' ')+'"';
}
function wrapLines(label,size){
  const text=String(label||'');
  if(text.length<=size)return [text];
  const second=text.slice(size);
  return [text.slice(0,size),second.length>size?second.slice(0,size-1)+'…':second];
}
function num(value){
  if(value==null)return null;
  if(typeof value==='string'&&value.trim()==='')return null;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:null;
}
function format(value){
  const parsed=num(value);
  if(parsed==null)return '';
  if(Math.abs(parsed)>=100)return String(Math.round(parsed));
  const rounded=Math.round(parsed*10)/10;
  return String(rounded);
}
function colorOf(name,index){
  return YEAR_COLOR[name]||SPECIES_COLOR[name]||PALETTE[index%PALETTE.length];
}
function finite(values){
  return (values||[]).map(num).filter(value=>value!=null);
}
function niceStep(rough){
  if(!(rough>0))return 1;
  const power=10**Math.floor(Math.log10(rough));
  const base=rough/power;
  const factor=base<=1?1:base<=2?2:base<=5?5:10;
  return factor*power;
}
function axis(values,unit,floor){
  const shared=num(floor);
  const peak=Math.max(0,...finite(values),...(shared==null?[]:[shared]));
  if(unit==='%'){
    const top=Math.max(100,Math.ceil(peak/25)*25);
    return {max:top*1.12,ticks:[0,25,50,75,100].filter(tick=>tick<=top),zero:peak===0};
  }
  if(peak===0)return {max:1,ticks:[0,1],zero:true};
  const step=niceStep((peak*1.18)/4);
  const max=Math.ceil((peak*1.18)/step)*step;
  const ticks=[];
  for(let tick=0;tick<=max+step/100;tick+=step)ticks.push(Math.round(tick*1000)/1000);
  return {max,ticks,zero:false};
}
function legendRows(series){
  const rows=[];
  let row=[];
  let width=0;
  series.forEach((item,index)=>{
    const label=item.name||'序列';
    const itemWidth=18+label.length*12;
    if(width&&width+itemWidth>620){rows.push(row);row=[];width=0;}
    row.push({label,color:colorOf(label,index),missing:!finite(item.values).length});
    width+=itemWidth+16;
  });
  if(row.length)rows.push(row);
  return rows;
}

export function chartGeometry(chart){
  const series=(chart?.series||[]).filter(item=>item&&Array.isArray(item.values));
  const points=[];
  const gaps=[];
  for(const item of series){
    const values=item.values.map(num);
    let drawing=false;
    values.forEach((value,index)=>{
      if(value==null){
        if(drawing)gaps.push({name:item.name||'序列',after:index-1});
        drawing=false;
        return;
      }
      points.push({name:item.name||'序列',index,value});
      drawing=true;
    });
  }
  const finiteValues=points.map(point=>point.value);
  return {
    points,gaps,pointCount:points.length,
    allMissing:!finiteValues.length,
    allZero:finiteValues.length>0&&finiteValues.every(value=>value===0),
    missingCount:series.reduce((sum,item)=>sum+item.values.filter(value=>num(value)==null).length,0),
  };
}
export function chartSvg(chart){
  const series=(chart.series||[]).filter(item=>item&&Array.isArray(item.values));
  const labels=(chart.labels||[]).map(label=>String(label||''));
  const geometry=chartGeometry(chart);
  const flat=geometry.points.map(point=>point.value);
  const title=esc((chart.title||chart.metric||'图表')+(chart.unit?'（'+chart.unit+'）':'')+(chart.rule&&chart.rule!=='confirmed'&&chart.rule!=='logged'?' · 建议口径':''));
  if(geometry.allMissing){
    return `<figure class="chart" data-chart-id="${esc(chart.id)}" data-points="0"><figcaption>${title}</figcaption><p class="missing">无有效监测数据。缺失不是 0。</p></figure>`;
  }
  if(chart.type==='pie'&&geometry.allZero){
    return `<figure class="chart" data-chart-id="${esc(chart.id)}" data-points="${geometry.pointCount}"><figcaption>${title}</figcaption><p class="missing">有效数值全部为 0，已按真实零值保留，不是缺失。</p></figure>`;
  }
  if(chart.type==='pie'&&!flat.some(value=>value>0)){
    return `<figure class="chart" data-chart-id="${esc(chart.id)}" data-points="0"><figcaption>${title}</figcaption><p class="missing">无有效监测数据。缺失不是 0。</p></figure>`;
  }
  const longLabel=labels.some(label=>label.length>8)||labels.length>8;
  const type=chart.type==='line'&&labels.length<=1?'bar':(chart.type==='bar'&&longLabel?'hbar':chart.type);
  const scale=axis(flat,chart.unit,chart.sharedMax);
  const legend=legendRows(series);
  const legendHeight=legend.length*22+8;
  if(type==='pie')return pieSvg(chart,series,labels,title,geometry);
  if(type==='hbar')return barSvg(chart,series,labels,title,scale,legend,true,geometry);
  return barSvg(chart,series,labels,title,scale,legend,false,geometry);
}

function pieSvg(chart,series,labels,title,geometry={pointCount:0}){
  const values=(series[0]?.values||[]).map(value=>{const parsed=num(value);return parsed!=null&&parsed>0?parsed:0;});
  const total=values.reduce((sum,value)=>sum+value,0)||1;
  let angle=-Math.PI/2;
  const cx=150,cy=118,radius=78;
  const positive=values.map((value,index)=>({value,index})).filter(item=>item.value>0);
  if(positive.length===1){
    const item=positive[0];
    const paths=`<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${colorOf(labels[item.index]||series[0].name,item.index)}"/>
      <text x="${cx}" y="${cy+4}" text-anchor="middle" font-size="12" fill="#fff">${esc(labels[item.index]||'')} ${format(item.value)}</text>`;
    const legend=`<div><i style="background:${colorOf(labels[item.index],item.index)}"></i>${esc(labels[item.index]||'')} ${format(item.value)}</div>`;
    return `<figure class="chart pie" data-chart-id="${esc(chart.id)}" data-points="1" data-gaps="0"><figcaption>${title}</figcaption><svg viewBox="0 0 320 250" role="img">${paths}</svg><div class="legend">${legend}</div>${noteOf(chart)}</figure>`;
  }
  const paths=values.map((value,index)=>{
    if(!value)return '';
    const sweep=value/total*Math.PI*2;
    const large=sweep>Math.PI?1:0;
    const x1=cx+Math.cos(angle)*radius,y1=cy+Math.sin(angle)*radius;
    const x2=cx+Math.cos(angle+sweep)*radius,y2=cy+Math.sin(angle+sweep)*radius;
    const mid=angle+sweep/2;
    const path=`<path d="M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${radius} ${radius} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" fill="${colorOf(labels[index]||series[0].name,index)}"/>
      <text x="${(cx+Math.cos(mid)*(radius+18)).toFixed(1)}" y="${(cy+Math.sin(mid)*(radius+18)).toFixed(1)}" text-anchor="middle" font-size="12">${esc(labels[index]||'')} ${format(value)}</text>`;
    angle+=sweep;
    return path;
  }).join('');
  const legend=labels.map((label,index)=>values[index]>0?`<div><i style="background:${colorOf(label,index)}"></i>${esc(label)} ${format(values[index])}</div>`:'').join('');
  return `<figure class="chart pie" data-chart-id="${esc(chart.id)}" data-points="${geometry.pointCount}" data-gaps="${geometry.missingCount||0}"><figcaption>${title}</figcaption><svg viewBox="0 0 320 250" role="img">${paths}</svg><div class="legend">${legend}</div>${noteOf(chart)}</figure>`;
}

function barSvg(chart,series,labels,title,scale,legend,horizontal,geometry){
  const legendHeight=legend.length*22;
  const width=720;
  const height=(horizontal?Math.max(220,labels.length*36+70):250)+legendHeight;
  const left=horizontal?168:52;
  const top=16;
  const plotW=width-left-24;
  const plotH=height-legendHeight-top-28;
  const ticks=scale.ticks.map(tick=>{
    if(horizontal){
      const x=left+(tick/scale.max)*plotW;
      return `<line x1="${x}" y1="${top}" x2="${x}" y2="${top+plotH}" stroke="#E2E8F0"/>
        <text x="${x}" y="${top+plotH+16}" text-anchor="middle" font-size="11">${format(tick)}</text>`;
    }
    const y=top+plotH-(tick/scale.max)*plotH;
    return `<line x1="${left}" y1="${y}" x2="${left+plotW}" y2="${y}" stroke="#E2E8F0"/>
      <text x="${left-8}" y="${y+4}" text-anchor="end" font-size="11">${format(tick)}</text>`;
  }).join('');
  let marks='';
  if(horizontal){
    const slot=plotH/Math.max(labels.length,1);
    const barH=Math.max(8,Math.min(16,(slot-8)/Math.max(series.length,1)));
    labels.forEach((label,index)=>{
      const y=top+index*slot+4;
      const lines=wrapLines(label,9);
      marks+=`<text x="${left-8}" y="${y+slot/2-(lines.length-1)*7}" text-anchor="end" font-size="11">${lines.map((line,lineIndex)=>`<tspan x="${left-8}" dy="${lineIndex?14:0}">${esc(line)}</tspan>`).join('')}</text>`;
      series.forEach((item,seriesIndex)=>{
        const value=num(item.values?.[index]);
        if(value==null)return;
        const w=Math.max(value===0?2:0,(value/scale.max)*plotW);
        const by=y+seriesIndex*barH;
        marks+=`<rect x="${left}" y="${by}" width="${w.toFixed(1)}" height="${Math.max(barH-2,4)}" fill="${colorOf(item.name,seriesIndex)}"/>
          <text x="${(left+w+4).toFixed(1)}" y="${by+barH-4}" font-size="11">${format(value)}</text>`;
      });
    });
  }else if(chart.type==='line'&&labels.length>1){
    series.forEach((item,seriesIndex)=>{
      const color=colorOf(item.name,seriesIndex);
      let path='';
      let drawing=false;
      (item.values||[]).forEach((raw,index)=>{
        const value=num(raw);
        const x=labels.length===1?left+plotW/2:left+(plotW*index)/Math.max(labels.length-1,1);
        if(value==null){drawing=false;return;}
        const y=top+plotH-(value/scale.max)*plotH;
        path+=`${drawing?'L':'M'}${x.toFixed(1)} ${y.toFixed(1)} `;
        drawing=true;
        marks+=`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${color}"/>`;
        if(labels.length<=6)marks+=`<text x="${x.toFixed(1)}" y="${(y-8).toFixed(1)}" text-anchor="middle" font-size="11">${format(value)}</text>`;
      });
      marks=`<path d="${path}" fill="none" stroke="${color}" stroke-width="2.4"/>`+marks;
    });
    labels.forEach((label,index)=>{
      const x=left+(plotW*index)/Math.max(labels.length-1,1);
      marks+=`<text x="${x}" y="${top+plotH+16}" text-anchor="middle" font-size="11">${esc(clip(label,6))}</text>`;
    });
  }else{
    const slot=plotW/Math.max(labels.length,1);
    const barSeries=chart.type==='combo'?series.slice(0,-1):series;
    const lineSeries=chart.type==='combo'?series[series.length-1]:null;
    const barW=Math.max(6,Math.min(22,(slot-10)/Math.max(barSeries.length,1)));
    barSeries.forEach((item,seriesIndex)=>{
      (item.values||[]).forEach((raw,index)=>{
        const value=num(raw);
        if(value==null)return;
        const h=Math.max(value===0?2:0,(value/scale.max)*plotH);
        const x=left+index*slot+(slot-barSeries.length*barW)/2+seriesIndex*barW;
        const y=top+plotH-h;
        marks+=`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(barW-2).toFixed(1)}" height="${h.toFixed(1)}" fill="${colorOf(item.name,seriesIndex)}"/>
          <text x="${(x+barW/2).toFixed(1)}" y="${(y-4).toFixed(1)}" text-anchor="middle" font-size="11">${format(value)}</text>`;
      });
    });
    if(lineSeries){
      let path='';
      let drawing=false;
      (lineSeries.values||[]).forEach((raw,index)=>{
        const value=num(raw);
        const x=left+index*slot+slot/2;
        if(value==null){drawing=false;return;}
        const y=top+plotH-(value/scale.max)*plotH;
        path+=`${drawing?'L':'M'}${x.toFixed(1)} ${y.toFixed(1)} `;
        drawing=true;
        marks+=`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${colorOf(lineSeries.name,barSeries.length)}"/>`;
      });
      marks+=`<path d="${path}" fill="none" stroke="${colorOf(lineSeries.name,barSeries.length)}" stroke-width="2.4"/>`;
    }
    labels.forEach((label,index)=>{
      const x=left+index*slot+slot/2;
      marks+=`<text x="${x}" y="${top+plotH+16}" text-anchor="middle" font-size="11">${esc(clip(label,8))}</text>`;
    });
  }
  const legendHtml=legend.map(row=>`<div class="legend-row">${row.map(item=>`<span><i style="background:${item.color}"></i>${esc(item.label)}${item.missing?'（无数据）':''}</span>`).join('')}</div>`).join('');
  const zero=scale.zero?'<p class="missing">本图有效数值为 0，已按真实零值画出，不是缺失。</p>':'';
  return `<figure class="chart" data-chart-id="${esc(chart.id)}" data-points="${geometry.pointCount}" data-gaps="${geometry.gaps.length}"><figcaption>${title}</figcaption><svg viewBox="0 0 ${width} ${height}" role="img">${ticks}<line x1="${left}" y1="${top}" x2="${left}" y2="${top+plotH}" stroke="#173747"/><line x1="${left}" y1="${top+plotH}" x2="${left+plotW}" y2="${top+plotH}" stroke="#173747"/>${marks}</svg><div class="legend">${legendHtml}</div>${zero}${noteOf(chart)}</figure>`;
}
function clip(label,size){
  const text=String(label||'');
  return text.length>size?text.slice(0,size)+'…':text;
}
function noteOf(chart){
  const text=String(chart.note||'').split('。').filter(Boolean)[0];
  return text?`<p class="chart-note">${esc(text)}。</p>`:'';
}

function cards(items){
  return `<div class="cards">${items.map(item=>`<article class="metric"><span>${esc(item.label)}</span><strong>${esc(item.value)}</strong><em>${esc(item.hint||'')}</em></article>`).join('')}</div>`;
}
function table(headers,rows){
  const cell=value=>value&&typeof value==='object'&&Object.prototype.hasOwnProperty.call(value,'html')?value.html:esc(value);
  return `<table><thead><tr>${headers.map(header=>`<th>${esc(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(value=>`<td>${cell(value)}</td>`).join('')}</tr>`).join('')||'<tr><td colspan="'+headers.length+'">本期没有可列出的记录。</td></tr>'}</tbody></table>`;
}
function textOf(item){
  return typeof item==='string'?item:item?.text||'';
}

function countText(value){
  return value==null||value===''?'暂无':String(value);
}
function signed(current,previous,better){
  const left=num(current),right=num(previous);
  if(left==null||right==null)return '暂无对比数据';
  const diff=Math.round((left-right)*10)/10;
  const text=(diff>0?'+':'')+String(diff);
  if(!diff)return text;
  const improved=better==='down'?diff<0:diff>0;
  return {html:'<span class="'+(improved?'good':'bad')+'">'+esc(text)+'</span>'};
}
function rateCard(snapshot,model){
  const issues=snapshot?.issues||{};
  const formal=model?.releaseClass==='customer-formal';
  const allowed=new Set(model?.clearedRules||[]);
  const logged=(snapshot?.rules||[]).some(rule=>rule.id==='improvementCutoff'&&(rule.status==='logged'||rule.status==='confirmed'));
  if(formal&&!allowed.has('improvementCutoff')&&!logged)return {value:'未纳入正式稿',hint:'期末状态尚未留痕，不进入正式报告'};
  if(!issues.trackedCount||issues.rate==null)return {value:'不适用',hint:'没有纳入追踪的问题时不按 100% 计算'};
  return {value:issues.rate+'%',hint:'追踪 '+(issues.trackedCount??0)+'，确认改善 '+(issues.improvedCount??0)};
}
function summary(snapshot,model){
  const coverage=snapshot?.coverage||{};
  const rate=rateCard(snapshot,model);
  return cards([
    {label:'完成施工服务次数',value:countText(snapshot?.validWorkorderCount),hint:'只计已完工工单'},
    {label:'有效监测设施',value:countText(coverage.validMonitoringFacilityCount),hint:'按设施编号去重，只计有有效监测数据的设施'},
    {label:'飞虫捕获总量',value:countText(snapshot?.flyLampTotal),hint:'灭蝇灯口径，不含「其他」'},
    {label:'问题改善率',value:rate.value,hint:rate.hint},
  ]);
}
function cutoffCleared(snapshot,model){
  if(model?.releaseClass!=='customer-formal')return true;
  const allowed=new Set(model?.clearedRules||[]);
  const logged=(snapshot?.rules||[]).some(rule=>rule.id==='improvementCutoff'&&(rule.status==='logged'||rule.status==='confirmed'));
  return allowed.has('improvementCutoff')||logged;
}
function baseText(side){
  if(!side)return '暂无对比数据';
  if(side.text==='不适用')return '不适用';
  return side.baseline==null?side.text||'暂无对比数据':String(side.baseline);
}
function changeText(side){
  return side?.text||'暂无对比数据';
}
function comparisonTable(snapshot,model){
  const compare=snapshot?.comparison||{};
  const captured=compare.rodent ? compare.rodent.current : (snapshot?.rodent?.monitoredCount ? snapshot.rodent.actualCount : null);
  const rodentText=captured==null?'暂无数据':String(captured);
  const headers=['监测项目','本期','上期','环比','去年同期','同比'];
  if(!compare.fly){
    const rows=[
      ['飞虫捕获',countText(compare.flyCurrent??snapshot?.flyLampTotal),'暂无对比数据','暂无对比数据',num(compare.flyPrevious)==null?'暂无对比数据':String(compare.flyPrevious),compare.yoyDisplay||'暂无对比数据'],
      ['鼠类捕获',rodentText,'暂无对比数据','暂无对比数据','暂无对比数据','暂无对比数据'],
      ['蟑螂捕获',countText(snapshot?.totals?.蟑螂),'暂无对比数据','暂无对比数据','暂无对比数据','暂无对比数据'],
      ['检核问题',cutoffCleared(snapshot,model)?countText(snapshot?.issues?.trackedCount):'未纳入正式稿','未纳入正式稿','未纳入正式稿','未纳入正式稿','未纳入正式稿'],
    ];
    return table(headers,rows);
  }
  const issue=cutoffCleared(snapshot,model)?compare.issues:null;
  const rows=[
    ['飞虫捕获',countText(compare.fly.current),baseText(compare.fly.mom),changeText(compare.fly.mom),baseText(compare.fly.yoy),changeText(compare.fly.yoy)],
    ['鼠类捕获',rodentText,baseText(compare.rodent?.mom),changeText(compare.rodent?.mom),baseText(compare.rodent?.yoy),changeText(compare.rodent?.yoy)],
    ['蟑螂捕获',countText(compare.cockroach?.current??snapshot?.totals?.蟑螂),baseText(compare.cockroach?.mom),changeText(compare.cockroach?.mom),baseText(compare.cockroach?.yoy),changeText(compare.cockroach?.yoy)],
    issue?['检核问题',countText(issue.current),baseText(issue.mom),changeText(issue.mom),baseText(issue.yoy),changeText(issue.yoy)]:['检核问题','未纳入正式稿','未纳入正式稿','未纳入正式稿','未纳入正式稿','未纳入正式稿'],
  ];
  return table(headers,rows)+(compare.periodNote?`<p class="lead">${esc(compare.periodNote)}</p>`:'');
}
function coverageLine(snapshot){
  const coverage=snapshot?.coverage||{};
  return '应检设施 '+countText(coverage.assignedFacilityCount)+'，已检查设施 '+countText(coverage.checkedFacilityCount)+'，有效监测设施 '+countText(coverage.validMonitoringFacilityCount)+'，有效监测记录 '+countText(coverage.validMonitoringRecordCount)+'。已检查只表示有提交记录。设施数不是记录数。';
}

function deviceRows(snapshot){
  return (snapshot?.devices||[]).map(device=>{
    const pests=Object.entries(device.total||{}).filter(([,value])=>value!=null).map(([name,value])=>name+' '+value).join('、')||'无分虫种数量';
    return [device.code||device.facilityId,device.type||'',device.area||device.zone||'',device.defenseLine||'',device.applicableTotal??'无有效数据',pests];
  });
}
function keepChart(chart,template,mode){
  const id=chart.id||'';
  const single=id.startsWith('device-')&&!id.startsWith('devices-');
  const summary=id==='devices-compare'||id==='devices-rollup';
  if(single){
    if(mode==='summary')return false;
    if(mode==='device'||mode==='both')return true;
    return template!=='brief';
  }
  if(summary){
    if(mode==='device')return false;
    if(mode==='summary'||mode==='both')return true;
  }
  if(template==='full')return true;
  if(template==='brief')return ['flying-yoy','flying-period','issue-pie','issue-bars','rodent-outer-actual','rodent-passage-actual','rodent-buffer-actual'].includes(id);
  if(template==='standard'&&/-months$/.test(id)&&!id.startsWith('area-苍蝇'))return false;
  return true;
}
function shareScale(charts){
  const peak=Math.max(0,...charts.flatMap(chart=>chartGeometry(chart).points.map(point=>point.value)));
  return charts.map(chart=>peak>0?{...chart,sharedMax:peak}:chart);
}
function rodentGroups(charts){
  const metrics=[['bait-rate','鼠饵盗食率'],['capture-rate','鼠类捕获率'],['actual','实际捕获量'],['class','盗食等级'],['positive','阳性点位']];
  const lines=['outer','passage','buffer'];
  const used=new Set();
  const groups=[];
  for(const [suffix,title] of metrics){
    const items=lines.map(line=>charts.find(chart=>chart.id==='rodent-'+line+'-'+suffix)).filter(Boolean);
    if(!items.length)continue;
    items.forEach(chart=>used.add(chart.id));
    groups.push({title,charts:shareScale(items)});
  }
  const rest=charts.filter(chart=>!used.has(chart.id));
  if(rest.length)groups.push({title:'其他鼠类监测',charts:rest});
  return groups;
}
function deviceCurve(device,charts,used){
  const id=device?.facilityId;
  const trend=id?charts.find(chart=>chart.id===`device-${id}-trend`):null;
  const species=id?charts.find(chart=>chart.id===`device-${id}`):null;
  if(trend)used.add(trend.id);
  if(species)used.add(species.id);
  return trend||species||null;
}
function periodTitle(snapshot,model){
  const type=snapshot?.type||model?.type||'';
  const from=snapshot?.from||model?.from||'';
  if(type==='annual'&&from)return from.slice(0,4)+'年度报告';
  if(type==='quarterly'&&from){
    const quarter=Math.floor((Number(from.slice(5,7))-1)/3);
    return from.slice(0,4)+'年第'+['一','二','三','四'][quarter]+'季度报告';
  }
  if(type==='custom')return '专项虫害防制服务报告';
  if(from)return from.slice(0,4)+'年'+Number(from.slice(5,7))+'月度报告';
  return '虫害防制服务报告';
}
function analysis(narrative){
  const said=narrative||{};
  const rows=[
    ['监测说明',said.monitor||'见各图表下的统计结果。'],
    ['原因分析',said.cause||said.analysis||'由编制人员填写。系统不推断天气、环境或入侵原因。'],
    ['应对措施',said.measure||'由编制人员填写。'],
    ['甲方改善建议',said.client||'由编制人员填写。'],
    ['乙方后续工作',said.plan||'由编制人员填写。'],
  ];
  return `<section class="analysis"><h3>图表说明与后续工作</h3>${rows.map(([name,text])=>`<p><strong>${esc(name)}</strong>${esc(text)}</p>`).join('')}</section>`;
}

export function buildReportDocument(model){
  const snapshot=model.snapshot||{};
  const template=TEMPLATES[model.template]?model.template:'standard';
  const blocks=model.blocks||[];
  const block=tag=>blocks.find(item=>item.tag===tag);
  const mode=model.chartMode||snapshot.chartMode||'';
  const charts=(model.charts||blocks.flatMap(item=>item.charts||[])).filter(chart=>{
    if(model.releaseClass==='customer-formal'&&chart.rule&&chart.rule!=='confirmed'&&chart.rule!=='logged'){
      const allowed=new Set(model.clearedRules||[]);
      if(!chart.ruleId||!allowed.has(chart.ruleId))return false;
    }
    return keepChart(chart,template,mode);
  });
  const of=tag=>charts.filter(chart=>chart.section===tag);
  const status=model.releaseClass==='customer-formal'?'正式版':model.releaseClass==='internal-candidate'||model.status==='internal-candidate'?'内部候选':'预览';
  const photos=[...(model.photos||[])];
  const customerName=snapshot.customerName||model.customerName||'';
  const periodText=((snapshot.from||model.from||'')+' 至 '+(snapshot.to||model.to||'')).trim();
  const reportNo=snapshot.reportNo||model.reportNo||'尚未编号';
  const revision=snapshot.reportRevision||model.reportRevision||1;
  const cover=`<section class="cover">
    <div class="cover-top"><i class="accent"></i>${model.logo?`<img class="logo" src="${esc(model.logo)}" alt="希科智控">`:''}<div><p class="brand-name">XICO 希科智控</p><p class="brand-en">INTELLIGENT PEST CONTROL</p></div></div>
    <div class="hero"><p class="eyebrow">SERVICE REPORT</p><h1>虫害防制服务报告</h1><p class="period-title">${esc(periodTitle(snapshot,model))}</p><i class="hero-teal"></i></div>
    <div class="client"><p class="kicker">服务客户 / CLIENT</p><h2>${esc(customerName)}</h2>
      <dl>
        <dt>报告周期</dt><dd>${esc(periodText)}</dd>
        <dt>报告编号</dt><dd>${esc(reportNo)}</dd>
        <dt>报告版本</dt><dd>R${esc(revision)} · ${esc(TEMPLATES[template])}</dd>
        <dt>服务单位</dt><dd>${esc(snapshot.serviceUnitName||'希科智控')}</dd>
        <dt>编制人员</dt><dd>${esc(model.authorName||snapshot.authorName||'')}</dd>
        <dt>审核人员</dt><dd>${esc(model.reviewerName||snapshot.reviewerName||'')}</dd>
        <dt>编制日期</dt><dd>${esc((model.archivedAt||new Date().toISOString()).slice(0,10))}</dd>
      </dl>
      ${status==='内部候选'?'<p class="stamp">内部候选</p>':''}
    </div>
    <p class="cover-foot">专业虫害防制 · 科学监测 · 持续改善</p>
  </section>`;
  const brief=template==='brief';
  const sections=[];
  let analysisUsed=false;
  const staffAnalysis=()=>{if(analysisUsed)return '';analysisUsed=true;return analysis(model.narrative);};
  if(block('execution')||block('facilities')||!brief){
    const areas=block('facilities')?(snapshot.areas||[]):[];
    const areaTable=areas.length?table(['区域','设施点位','检查记录','捕获说明'],areas.map(area=>[area.label,area.facilityCount,area.recordCount,'检查记录不是捕获量'])):'';
    const objective=model.objectiveText||snapshot.objectiveText||'暂无客观摘要。';
    const yoy=snapshot.comparison?.applicable?.yoy?.text||snapshot.comparison?.yoyDisplay||'';
    const yoyLine=yoy&&!String(objective).includes(yoy)?('同比 '+yoy+'。'):'';
    sections.push(`<section><h2>01 本期服务概况</h2><p class="lead">统计期间 ${esc(periodText)}</p>${summary(snapshot,model)}${comparisonTable(snapshot,model)}<p class="lead">${esc(coverageLine(snapshot))}</p><div class="digest"><h3>本期监测摘要</h3><p>${esc(objective)}</p>${yoyLine?`<p>${esc(yoyLine)}</p>`:''}</div>${areaTable}</section>`);
  }
  if(block('rodent')){
    const groups=rodentGroups(of('rodent'));
    const body=groups.map(group=>`<h3>${esc(group.title)}</h3><div class="pair">${group.charts.map(chartSvg).join('')}</div>`).join('')||'<p>没有可绘制的鼠类图表。</p>';
    sections.push(`<section><h2>02 鼠类防制情况</h2>${body}${staffAnalysis()}</section>`);
  }
  if(block('flying')||block('areas')||block('otherPests')){
    const compare=snapshot.comparison||{};
    const flyNow=compare.fly?.current??compare.flyCurrent??snapshot.flyLampTotal;
    const yoySide=compare.fly?.yoy;
    const momSide=compare.fly?.mom;
    const legacy=signed(flyNow,compare.flyPrevious,'down');
    const legacyYoy=typeof legacy==='string'?esc(legacy):legacy.html;
    const lastYear=yoySide?baseText(yoySide):(num(compare.flyPrevious)==null?'暂无对比数据':String(compare.flyPrevious));
    const headlines=`<div class="headlines"><div><span>本期飞虫捕获量</span><strong>${esc(countText(flyNow))}</strong></div><div><span>去年同期</span><strong>${esc(lastYear)}</strong></div><div><span>同比变化</span><strong>${yoySide?esc(changeText(yoySide)):legacyYoy}</strong></div><div><span>上期</span><strong>${esc(momSide?baseText(momSide):'暂无对比数据')}</strong></div><div><span>环比变化</span><strong>${esc(momSide?changeText(momSide):'暂无对比数据')}</strong></div></div>`;
    const flying=[...of('flying')].sort((a,b)=>Number(b.id==='flying-yoy')-Number(a.id==='flying-yoy'));
    const areaMonths=of('areas').filter(chart=>/-months$/.test(chart.id||''));
    const areaRest=of('areas').filter(chart=>!/-months$/.test(chart.id||''));
    const other=of('otherPests');
    sections.push(`<section><h2>03 飞虫防制情况</h2>${headlines}<div class="stack">${flying.map(chartSvg).join('')}</div>${areaMonths.length?`<h3>近三个月区域捕获对比</h3><div class="stack">${areaMonths.map(chartSvg).join('')}</div>`:''}${areaRest.length&&!brief?`<h3>区域及虫种</h3><div class="stack">${areaRest.map(chartSvg).join('')}</div>`:''}${other.length?`<h3>其他虫害</h3><div class="pair">${other.map(chartSvg).join('')}</div>`:(block('otherPests')&&!brief?'<p>本期没有蟑螂或其他已记录虫害的有效捕获，不生成图表。</p>':'')}</section>`);
  }
  if(block('devices')){
    const pool=of('devices').filter(chart=>chart.id?.startsWith('device-')&&!chart.id?.includes('devices-'));
    const used=new Set();
    const cards=(snapshot.devices||[]).map(device=>{
      const chart=deviceCurve(device,pool,used);
      const pests=Object.entries(device.total||{}).filter(([,value])=>num(value)!=null).map(([name,value])=>name+' '+value).join('、')||'无分虫种数量';
      return `<article class="device-card"><header><div><strong>${esc(device.code||device.facilityId||'')}</strong><span>${esc([device.type,device.area||device.zone,device.defenseLine].filter(Boolean).join(' · '))}</span></div><div class="device-total"><b>${esc(countText(device.applicableTotal))}</b><span>本期捕获</span></div></header>${chart?chartSvg(chart):''}<p>${esc(pests)}</p></article>`;
    });
    for(const chart of pool){
      if(used.has(chart.id))continue;
      cards.push(`<article class="device-card">${chartSvg(chart)}</article>`);
      used.add(chart.id);
    }
    const rollup=of('devices').filter(chart=>chart.id==='devices-compare'||chart.id==='devices-rollup').map(chartSvg).join('');
    sections.push(`<section><h2>04 重点设备监测分析</h2>${cards.join('')||'<p>本期没有选中设备。</p>'}${rollup}</section>`);
  }
  if(block('issues')||photos.length){
    const issues=snapshot.issues||{};
    const details=issues.details||[];
    const rate=rateCard(snapshot,model);
    const cleared=cutoffCleared(snapshot,model);
    const open=cleared?details.filter(needsRemediationAtCutoff):[];
    const groups=new Map();
    for(const photo of photos){
      const key=photo.issueNo||photo.id;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(photo);
    }
    const cases=[...groups.entries()].map(([key,items])=>{
      const figure=(photo,role)=>`<figure data-photo="${esc(photo.id||'')}"><img src="${photo.src}" alt="${esc(role==='after'?'整改后':'整改前')}"><figcaption>${role==='after'?'整改后':'整改前'} ${esc(photo.date||'')}<span>${esc([photo.area,photo.note].filter(Boolean).join(' · '))}</span></figcaption></figure>`;
      const before=items.filter(item=>item.role!=='after');
      const after=items.filter(item=>item.role==='after');
      const feature=(list,role)=>list.length?figure(list[0],role):'<figure class="empty-photo"><p>未上传整改照片</p></figure>';
      const extra=[...before.slice(1),...after.slice(1)];
      return `<article class="case" data-photo-count="${items.length}"><h3>${esc(key)}</h3><div class="photos">${feature(before,'before')}${feature(after,'after')}</div>${extra.length?`<div class="photos extra">${extra.map(item=>figure(item,item.role==='after'?'after':'before')).join('')}</div>`:''}</article>`;
    }).join('');
    const issueTable=cleared
      ?table(['编号','标题','区域','截止状态','改善','复发'],details.map(item=>[item.no||item.id,item.title||'',item.area||'',item.statusAtPeriodEnd||'',item.confirmedImproved?'已确认改善':'未确认改善',item.recurredInPeriod?'本期复发':'']))
      :table(['编号','标题','区域','当前状态','期末分析'],details.map(item=>[item.no||item.id,item.title||'',item.area||'',item.currentStatus||'未填写','未纳入正式稿']));
    const issueBody=block('issues')?`${cards([
      {label:'本期追踪问题',value:cleared?countText(issues.trackedCount):'未纳入正式稿',hint:cleared?'按问题编号去重':'期末判断尚未留痕'},
      {label:'确认改善',value:cleared?countText(issues.improvedCount):'未纳入正式稿',hint:cleared?'截止日状态':'期末判断尚未留痕'},
      {label:'改善率',value:rate.value,hint:rate.hint},
      {label:'复发问题',value:cleared?countText(issues.recurrence?.recurredIssueCount):'未纳入正式稿',hint:cleared?'事件 '+countText(issues.recurrence?.recurrenceEventCount)+' 次':'期末判断尚未留痕'},
    ])}<div class="pair">${of('issues').map(chartSvg).join('')}</div>${issueTable}${open.length?`<h3>待整改问题</h3>${table(['编号','区域','问题','状态'],open.map(item=>[item.no||item.id,item.area||'',item.title||'',item.statusAtPeriodEnd||'']))}`:''}`:'';
    sections.push(`<section><h2>05 检核问题改善追踪</h2>${issueBody}${cases?`<h3>改善前后照片</h3>${cases}`:''}</section>`);
  }
  if(block('narrative')||template!=='brief'){
    sections.push(`<section><h2>06 综合分析与后续工作计划</h2><p class="lead">${esc(model.objectiveText||snapshot.objectiveText||'')}</p>${staffAnalysis()||'<p>监测说明、原因分析、应对措施、甲方建议和乙方后续工作见上文。未填写的内容不会由系统编造。</p>'}</section>`);
  }
  if(template!=='brief'){
    const rules=(snapshot.rules||[]).map(rule=>[rule.name,rule.status==='confirmed'?'统计规则已确认':rule.status==='logged'?'已留痕，不是系统自动认定':'待确认，不得进入正式客户报告',rule.detail||rule.note||'']);
    sections.push(`<section class="appendix"><h2>附录 · 统计口径</h2><p>技术说明集中在附录。正文只保留业务结果。</p>${table(['口径','状态','说明'],rules)}${model.releaseNote?`<p>${esc(model.releaseNote)}</p>`:''}</section>`);
  }
  const metaText=`${snapshot.reportNo||model.reportNo||''} R${snapshot.reportRevision||model.reportRevision||1} ${status}`.trim();
  const customer=esc(customerName);
  const period=esc(periodText);
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(model.title||'虫害防制服务报告')}</title><style>
    @page{size:A4;margin:16mm 14mm 14mm;
      @top-left{content:"XICO 希科智控";font-size:9pt;color:#173747;font-family:"SimaxReport","Microsoft YaHei",sans-serif}
      @top-right{content:${cssString(periodText)};font-size:9pt;color:#64748B;font-family:"SimaxReport","Microsoft YaHei",sans-serif}
      @bottom-left{content:${cssString(metaText)};font-size:8.5pt;color:#64748B;font-family:"SimaxReport","Microsoft YaHei",sans-serif}
      @bottom-right{content:counter(page) " / " counter(pages);font-size:9pt;color:#64748B;font-family:"SimaxReport","Microsoft YaHei",sans-serif}}
    @page:first{margin:0;@top-left{content:none}@top-center{content:none}@top-right{content:none}@bottom-left{content:none}@bottom-right{content:none}}
    *{box-sizing:border-box}
    body{margin:0;color:#263746;font-family:"SimaxReport","Microsoft YaHei","Noto Sans SC",sans-serif;font-size:10.5pt;line-height:1.5;background:#fff}
    .running{position:fixed;top:4mm;left:14mm;right:14mm;z-index:1;display:flex;justify-content:space-between;gap:12px;color:#64748B;font-size:9pt;border-bottom:0.4mm solid #16878A;padding-bottom:1.5mm}
    .running b{color:#173747}
    .footer{position:fixed;bottom:6mm;left:16mm;right:16mm;color:#64748B;font-size:8.5pt;display:flex;justify-content:space-between}
    .footer .pages{display:none}
    h1{font-size:28pt;line-height:1.2;margin:2mm 0;color:#fff}
    h2{font-size:18pt;color:#173747;margin:0 0 4mm;break-after:avoid;border-left:1.2mm solid #16878A;padding-left:2mm}
    h3{font-size:13pt;color:#197B7C;margin:3mm 0;break-after:avoid}
    p{margin:0 0 3mm}
    section{break-inside:auto;margin:0 0 8mm}
    .cover{height:297mm;overflow:hidden;break-after:page;position:relative;z-index:5;display:flex;flex-direction:column;background:#fff;margin:0;padding:0}
    .cover-top{display:flex;align-items:center;gap:5mm;padding:8mm 16mm 6mm;border-top:2.4mm solid #173747;background:#fff}
    .accent{width:1.6mm;height:16mm;background:#16878A}
    .cover .logo{height:16mm;width:auto;background:#fff}
    .brand-name{margin:0;font-size:16pt;font-weight:700;color:#173747}
    .brand-en{margin:1mm 0 0;font-size:9pt;letter-spacing:.14em;color:#64748B}
    .hero{position:relative;background:#173747;color:#fff;min-height:100mm;padding:16mm 16mm 18mm;clip-path:polygon(0 8%,100% 0,100% 88%,0 100%)}
    .hero .eyebrow{margin:0;color:#8fd0cc;letter-spacing:.18em;font-size:11pt}
    .period-title{margin:0;font-size:16pt}
    .hero-teal{position:absolute;left:0;right:0;bottom:0;height:8mm;background:#16878A}
    .client{padding:8mm 16mm;flex:1;background:#fff}
    .kicker{margin:0;color:#16878A;letter-spacing:.12em;font-size:10pt}
    .client h2{margin:1mm 0 5mm;font-size:20pt;color:#173747;border:0;padding:0;word-break:break-word}
    .cover dl{display:grid;grid-template-columns:28mm 1fr;gap:1.6mm 4mm;margin:0}
    .cover dt{color:#64748B;font-size:10pt}.cover dd{margin:0;font-size:12pt;color:#263746}
    .stamp{display:inline-block;margin-top:4mm;padding:1.4mm 4mm;background:#E89B35;color:#173747;font-weight:700}
    .cover-foot{margin:0;background:#173747;color:#fff;text-align:center;padding:4.5mm 8mm;font-size:11pt}
    .cards{display:grid;grid-template-columns:1fr 1fr;gap:3mm;margin-bottom:4mm}
    .metric{background:#EFF5F6;border-radius:2mm;padding:3mm;break-inside:avoid}
    .metric span{display:block;color:#64748B;font-size:9pt}
    .metric strong{display:block;color:#16878A;font-size:24pt;line-height:1.15}
    .metric em{display:block;color:#64748B;font-style:normal;font-size:8.5pt}
    .pair,.grid{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
    .pair .chart:last-child:nth-child(odd){grid-column:1 / -1}
    .stack .chart,.chart,.device-card,.case,.cards{break-inside:avoid}
    .chart{margin:0 0 3mm;padding:2mm;border:1px solid #E2E8F0;border-radius:2mm;background:#fff}
    .headlines{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin-bottom:4mm}
    .headlines span{display:block;color:#64748B;font-size:9pt}
    .headlines strong{display:block;color:#16878A;font-size:22pt;line-height:1.15}
    .device-card{border:1px solid #E2E8F0;border-radius:2mm;padding:3mm;margin:0 0 4mm}
    .device-card header{display:flex;justify-content:space-between;gap:4mm;align-items:flex-start}
    .device-total b{display:block;color:#16878A;font-size:22pt;text-align:right}
    .digest{background:#EFF5F6;padding:3mm;margin:3mm 0;break-inside:avoid}
    .good{color:#198754;font-weight:700}.bad{color:#D9534F;font-weight:700}
    .empty-photo{background:#EFF5F6;min-height:28mm;display:flex;align-items:center;justify-content:center;color:#64748B}
    .chart figcaption{font-size:12pt;font-weight:700;color:#173747;margin-bottom:2mm}
    svg{width:100%;height:auto;display:block}
    .legend,.legend-row{display:flex;flex-wrap:wrap;gap:2mm 4mm;color:#253746;font-size:9.5pt}
    .legend i,.legend-row i{display:inline-block;width:3mm;height:3mm;margin-right:1mm;vertical-align:middle}
    .chart-note,.missing,.lead{color:#64748B;font-size:9.5pt}
    table{width:100%;border-collapse:collapse;margin:2mm 0 4mm;font-size:10pt}
    th,td{border-bottom:1px solid #E2E8F0;padding:1.5mm 2mm;text-align:left;vertical-align:top}
    thead{display:table-header-group}th{background:#173747;color:#fff;font-weight:600}
    .photos{display:grid;grid-template-columns:1fr 1fr;gap:4mm}
    .photos img{width:100%;height:auto;object-fit:contain;background:#F1F5F7}
    .analysis p{break-inside:avoid}
    .appendix{break-before:page}
    @media print{.running,.footer{display:none}}
    @media screen{body{max-width:210mm;margin:8mm auto;padding:0 0 16mm;background:#d5e0e4}section{background:#fff;padding:6mm} .cover{padding:0}}
  </style></head><body>
  <div class="running"><b>XICO 希科智控</b><span>${period}</span>${status==='内部候选'?'<span class="stamp">内部候选</span>':''}</div>
  ${cover}
  ${sections.join('')}
  <div class="footer"><span>${esc(snapshot.reportNo||'')} R${esc(snapshot.reportRevision||1)} ${esc(status)}</span><span class="pages"></span></div>
  </body></html>`;
}

export const reportTemplates=TEMPLATES;
