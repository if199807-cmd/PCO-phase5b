import assert from 'node:assert/strict';
import test from 'node:test';
import {buildMonitoringStats,formatComparison,shiftWindow} from '../monitoring-stats.mjs';
import {buildReportModel,reportRuleCatalog,ruleDigest,ruleLogMatches} from '../report-charts.mjs';
import {buildReportDocument} from '../report-document.mjs';

test('344 against 172 is 172 insects and 100 percent, and a zero baseline has no invented percent',()=>{
  const change=formatComparison(344,172);
  assert.equal(change.absolute,172);
  assert.equal(change.text,'+172只，+100%');
  const zero=formatComparison(8,0);
  assert.equal(zero.relative,null);
  assert.equal(zero.text,'+8只，比例不适用');
  assert.equal(zero.text.includes('%'),false);
  assert.equal(formatComparison(8,null).text,'暂无对比数据');
  const monthly=shiftWindow('2026-11-01','2026-11-30','yoy');
  assert.deepEqual([monthly.from,monthly.to],['2025-11-01','2025-11-30']);
  const mom=shiftWindow('2026-12-01','2026-12-31','mom');
  assert.deepEqual([mom.from,mom.to],['2026-11-01','2026-11-30']);
  const model=buildReportModel({
    period:{applicableTotal:344,flyLampTotal:344,totals:{蟑螂:0},rodent:{actualCount:0},devices:[],series:[],issues:{trackedCount:0}},
    trend:{series:[]},previousTrend:{},
    previousPeriod:{applicableTotal:172,flyLampTotal:172,totals:{},rodent:{actualCount:0}},
    momPeriod:{applicableTotal:300,flyLampTotal:200,totals:{},rodent:{actualCount:0}},
    compareWindows:{yoy:true,mom:true,yoyIssues:0,momIssues:0},
    reportType:'monthly',from:'2026-11-01',to:'2026-11-30',codes:{},
  });
  assert.equal(model.comparison.fly.yoy.text,'+172只，+100%');
  assert.equal(model.comparison.fly.mom.baseline,200);
  assert.equal(model.comparison.fly.yoy.baseline,172);
  const custom=buildReportModel({
    period:{applicableTotal:4,flyLampTotal:4,totals:{},rodent:{},devices:[],series:[],issues:{}},
    trend:{series:[]},compareWindows:{yoy:false,mom:false},reportType:'custom',from:'2026-11-03',to:'2026-11-18',codes:{},
  });
  assert.equal(custom.comparison.fly.yoy.text,'不适用');
  assert.equal(custom.comparison.fly.mom.text,'不适用');
  const html=buildReportDocument({
    template:'standard',status:'draft',
    snapshot:{type:'monthly',from:'2026-11-01',to:'2026-11-30',flyLampTotal:344,comparison:model.comparison,coverage:{},rodent:{actualCount:0}},
    blocks:[{tag:'execution'},{tag:'flying'}],charts:[],
  });
  assert.match(html,/去年同期/);
  assert.match(html,/同比变化<\/span><strong>\+172只，\+100%/);
  assert.match(html,/>200</);
});

test('one issue keeps two before photos and three after photos',()=>{
  const photos=['b1','b2'].map(id=>({id,role:'before',issueNo:'WT-5',area:'仓库',date:'2026-11-02',note:id,src:'data:image/png;base64,aa'}))
    .concat(['a1','a2','a3'].map(id=>({id,role:'after',issueNo:'WT-5',area:'仓库',date:'2026-11-20',note:id,src:'data:image/png;base64,bb'})));
  const html=buildReportDocument({
    template:'standard',snapshot:{issues:{trackedCount:1,details:[]},coverage:{}},
    blocks:[{tag:'issues'}],charts:[],photos,
  });
  assert.equal((html.match(/<img /g)||[]).length,5);
  assert.match(html,/data-photo-count="5"/);
  for(const id of ['b1','b2','a1','a2','a3'])assert.match(html,new RegExp('data-photo="'+id+'"'));
  const empty=buildReportDocument({
    template:'standard',snapshot:{issues:{details:[]},coverage:{}},blocks:[],charts:[],
    photos:[{id:'only',role:'before',issueNo:'WT-6',src:'data:image/png;base64,aa',note:'前'}],
  });
  assert.match(empty,/未上传整改照片/);
});

test('formal report withholds unconfirmed period-end issue results and a changed rule does not reuse an old log',()=>{
  const html=buildReportDocument({
    template:'standard',releaseClass:'customer-formal',status:'formal',
    snapshot:{
      issues:{trackedCount:1,improvedCount:1,rate:100,recurrence:{recurredIssueCount:1,recurrenceEventCount:2},details:[{id:'i',no:'WT-1',title:'门缝',area:'仓库',statusAtPeriodEnd:'已改善',currentStatus:'待整改',confirmedImproved:true}]},
      rules:[],coverage:{},
    },
    blocks:[{tag:'issues'}],charts:[],
  });
  assert.match(html,/未纳入正式稿/);
  assert.doesNotMatch(html,/已确认改善/);
  assert.doesNotMatch(html,/>100%</);
  assert.match(html,/当前状态/);
  assert.match(html,/待整改/);
  const cleared=buildReportDocument({
    template:'standard',releaseClass:'customer-formal',clearedRules:['improvementCutoff'],
    snapshot:{issues:{trackedCount:1,improvedCount:1,rate:100,recurrence:{recurredIssueCount:0,recurrenceEventCount:0},details:[{no:'WT-1',title:'门缝',statusAtPeriodEnd:'已改善',confirmedImproved:true}]},rules:[{id:'improvementCutoff',status:'logged'}],coverage:{}},
    blocks:[{tag:'issues'}],charts:[],
  });
  assert.match(cleared,/已确认改善/);
  assert.match(cleared,/>100%</);
  const rule=reportRuleCatalog().find(item=>item.id==='improvementCutoff');
  assert.match(rule.execution,/截止日/);
  const digest=ruleDigest(rule);
  assert.equal(ruleLogMatches({status:'logged',ruleDigest:digest},rule),true);
  assert.equal(ruleLogMatches({status:'logged'},rule),false);
  assert.equal(ruleLogMatches({status:'logged',ruleDigest:digest}, {...rule,execution:rule.execution+'已调整'}),false);
});

test('a device card keeps one trend and does not repeat the same species chart',()=>{
  const chart=(id)=>({id,section:'devices',type:'line',title:id,unit:'只',labels:['11月'],series:[{name:'苍蝇',values:[3]}]});
  const snapshot={
    devices:[{facilityId:'x',code:'MY-1',type:'灭蝇灯',area:'仓库',defenseLine:'passage',applicableTotal:3,total:{苍蝇:3}}],
    coverage:{},
  };
  const charts=[chart('device-x'),chart('device-x-trend'),chart('devices-rollup')];
  const both=buildReportDocument({template:'standard',chartMode:'both',snapshot,blocks:[{tag:'devices'}],charts});
  assert.match(both,/data-chart-id="device-x-trend"/);
  assert.doesNotMatch(both,/data-chart-id="device-x"/);
  assert.match(both,/data-chart-id="devices-rollup"/);
  assert.match(both,/MY-1/);
  assert.match(both,/仓库/);
  const summary=buildReportDocument({template:'full',chartMode:'summary',snapshot,blocks:[{tag:'devices'}],charts});
  assert.doesNotMatch(summary,/data-chart-id="device-x-trend"/);
  assert.match(summary,/data-chart-id="devices-rollup"/);
  const device=buildReportDocument({template:'full',chartMode:'device',snapshot,blocks:[{tag:'devices'}],charts});
  assert.match(device,/data-chart-id="device-x-trend"/);
  assert.doesNotMatch(device,/data-chart-id="devices-rollup"/);
});

test('checked facilities without monitoring fields are not valid monitoring facilities',()=>{
  const order={id:'wo',customerId:'c',contractId:'k',status:'done',serviceDate:'2026-11-15',completedOn:'2026-11-15'};
  const ids=['zero','positive','blank','broken','gone','absent'];
  const tasks=ids.map(facilityId=>({workorderId:'wo',facilityId,snapshot:{type:'灭蝇灯'}}));
  const row=(facilityId,status,counts)=>({workorderId:'wo',facilityId,version:1,data:{status,counts,observedOn:'2026-11-15',context:{type:'灭蝇灯'}}});
  const inspections=[
    row('zero','已检查',{苍蝇:0,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0}),
    row('positive','已检查',{苍蝇:4,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0}),
    row('blank','已检查',{}),
    row('broken','损坏',{}),
    row('gone','缺失',{}),
  ];
  const stats=buildMonitoringStats({
    customer:{id:'c',name:'样例客户'},facilities:ids.map(id=>({id,type:'灭蝇灯',code:id})),
    workorders:[order],tasks,inspections,
    query:{from:'2026-11-01',to:'2026-11-30',scope:'formal'},
  });
  assert.equal(stats.coverage.assignedFacilityCount,6);
  assert.equal(stats.coverage.checkedFacilityCount,5);
  assert.equal(stats.coverage.validMonitoringFacilityCount,2);
  assert.equal(stats.coverage.validMonitoringRecordCount,2);
  assert.equal(stats.monitoredPointCount,2);
  assert.equal(stats.totals.苍蝇,4);
  assert.equal(stats.applicableTotal,4);
});

test('检核问题按项对比，鼠类无监测与零捕获分开呈现',()=>{
  for(const monitoredCount of [0,1]){
    const period={totals:{},devices:[],series:[],issues:{trackedCount:3},rodent:{trapFacilityCount:1,monitoredCount,actualCount:0}};
    const {comparison}=buildReportModel({period,trend:{series:[]},compareWindows:{yoyIssues:1,momIssues:2},codes:{},from:'2026-11-01',to:'2026-11-30'});
    assert.equal(comparison.issues.yoy.text,'+2项，+200%');
    assert.equal(comparison.issues.mom.text,'+1项，+50%');
    assert.equal(comparison.rodent.current,monitoredCount?0:null);
    const html=buildReportDocument({template:'standard',snapshot:{...period,comparison,coverage:{}},blocks:[{tag:'execution'}],charts:[]});
    assert.ok(html.includes('鼠类捕获</td><td>'+(monitoredCount?'0':'暂无数据')+'</td>'));
  }
});
