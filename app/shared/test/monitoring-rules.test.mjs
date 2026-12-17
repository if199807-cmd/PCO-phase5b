import assert from 'node:assert/strict';
import test from 'node:test';
import {
  baitTheftSummary,
  captureTotalsByScope,
  classifyFacilityType,
  customerPestTotal,
  improvementRate,
  inRodentCaptureDenominator,
  monthlyBaitClass,
  recurrenceMetrics,
  rodentCaptureSummary,
  sumPestCaptures,
  trackedIssueIds,
} from '../monitoring-rules.mjs';

function visit(facilityId,workorderId,counts,extra={}){
  return {facilityId,workorderId,version:extra.version||1,status:extra.status||'已检查',type:extra.type||'灭蝇灯',counts,context:{type:extra.type||'灭蝇灯',facilityId}};
}

test('Test A: monthly capture sums independent visits and ignores superseded revisions',()=>{
  const current=[
    visit('lamp-1','wo-1',{苍蝇:10}),
    visit('lamp-1','wo-2',{苍蝇:18}),
    visit('lamp-1','wo-3',{苍蝇:25}, {version:1}),
  ];
  assert.equal(customerPestTotal(current,'苍蝇'),53);
  const afterRevise=[
    visit('lamp-1','wo-1',{苍蝇:10}),
    visit('lamp-1','wo-2',{苍蝇:18}),
    visit('lamp-1','wo-3',{苍蝇:20}, {version:2}),
  ];
  assert.equal(customerPestTotal(afterRevise,'苍蝇'),48);
  const wronglyIncludingRevision=[...afterRevise,visit('lamp-1','wo-3',{苍蝇:25},{version:1})];
  assert.equal(customerPestTotal(wronglyIncludingRevision,'苍蝇'),73);
  assert.equal(sumPestCaptures(afterRevise,{facilityId:'lamp-1',pest:'苍蝇'}).total,48);
});

test('Test B: bait theft counts unique facilityId, not visit count',()=>{
  const facilities=Array.from({length:10},(_,index)=>({id:'bait-'+(index+1),type:'鼠饵站'}));
  const inspections=[
    visit('bait-1','wo-a',{'盗食情况':'少量盗食'},{type:'鼠饵站'}),
    visit('bait-1','wo-b',{'盗食情况':'大量盗食'},{type:'鼠饵站'}),
    visit('bait-1','wo-c',{'盗食情况':'少量盗食'},{type:'鼠饵站'}),
    visit('bait-2','wo-a',{'盗食情况':'大量盗食'},{type:'鼠饵站'}),
    ...facilities.slice(2).map(item=>visit(item.id,'wo-a',{'盗食情况':'无盗食'},{type:'鼠饵站'})),
  ];
  const summary=baitTheftSummary({facilities,inspections});
  assert.equal(summary.stolenCount,1+1);
  assert.notEqual(summary.stolenCount,3);
  assert.equal(summary.judgedCount,10);
  assert.equal(summary.rate,20);
  assert.equal(monthlyBaitClass(['无盗食','大量盗食','少量盗食']),'大量盗食');
  assert.equal(monthlyBaitClass(['无法判断']),'无法判断');
  assert.notEqual(monthlyBaitClass(['无法判断']),'无盗食');
});

test('Test C: rodent denominator excludes bait stations; rate is recommended only',()=>{
  const facilities=[
    ...Array.from({length:60},(_,index)=>({id:'sb-'+index,type:'粘鼠板'})),
    ...Array.from({length:30},(_,index)=>({id:'sl-'+index,type:'鼠笼'})),
    ...Array.from({length:10},(_,index)=>({id:'sc-'+index,type:'视窗捕鼠器'})),
    ...Array.from({length:5},(_,index)=>({id:'se-'+index,type:'鼠饵站'})),
    {id:'sj-1',type:'捕鼠夹'},
  ];
  const inspections=[
    visit('sb-0','wo-1',{老鼠:2},{type:'粘鼠板'}),
    visit('sb-1','wo-1',{老鼠:1},{type:'粘鼠板'}),
    visit('sl-0','wo-1',{老鼠:3},{type:'鼠笼'}),
    visit('sc-0','wo-1',{老鼠:1},{type:'视窗捕鼠器'}),
    visit('sc-1','wo-1',{老鼠:1},{type:'视窗捕鼠器'}),
    visit('se-0','wo-1',{'盗食情况':'少量盗食'},{type:'鼠饵站'}),
  ];
  const summary=rodentCaptureSummary({facilities,inspections});
  assert.equal(summary.trapFacilityCount,100);
  assert.equal(summary.byType['sticky-board'],60);
  assert.equal(summary.byType.cage,30);
  assert.equal(summary.byType.catcher,10);
  assert.equal(summary.baitStationExcludedCount,5);
  assert.equal(summary.positiveCount,5);
  assert.equal(summary.actualCount,8);
  assert.equal(summary.recommendedRate,5);
  assert.equal(summary.rule.officialCustomerReportFormula,'pending');
  assert.equal(summary.dataGaps.snapTrapCount,1);
  assert.equal(inRodentCaptureDenominator('鼠饵站'),false);
  assert.equal(classifyFacilityType('捕鼠夹'),'snap-trap');
  assert.equal(inRodentCaptureDenominator('捕鼠夹'),false);
  assert.equal(inRodentCaptureDenominator('视窗捕鼠器'),true);
});

test('Test D: improvement rate uses unique tracked issues and is not 100% when empty',()=>{
  const legacy=Array.from({length:15},(_,index)=>'L'+index);
  const added=Array.from({length:10},(_,index)=>'N'+index);
  const recurred=Array.from({length:5},(_,index)=>'R'+index);
  const improved=[...legacy.slice(0,12),...added.slice(0,8),...recurred.slice(0,4)];
  const result=improvementRate({legacyOpenIds:legacy,newIds:added,recurredIds:recurred,confirmedImprovedIds:improved});
  assert.equal(result.trackedCount,30);
  assert.equal(result.improvedCount,24);
  assert.equal(result.rate,80);
  const duplicateRecur=trackedIssueIds({legacyOpenIds:['ISS-1'],newIds:[],recurredIds:['ISS-1','ISS-1']});
  assert.deepEqual(duplicateRecur,['ISS-1']);
  const empty=improvementRate({legacyOpenIds:[],newIds:[],recurredIds:[],confirmedImprovedIds:['x']});
  assert.equal(empty.rate,null);
  assert.equal(empty.display,'不适用');
  const metrics=recurrenceMetrics({issueIds:['ISS-1','ISS-1'],eventCount:2,reimprovedIds:['ISS-1'],stillRecurredIds:[]});
  assert.equal(metrics.recurredIssueCount,1);
  assert.equal(metrics.recurrenceEventCount,2);
});

test('Test E: formal reports drop unfinished work orders; internal keeps submitted rows',()=>{
  const inspections=[
    visit('lamp-1','done-1',{苍蝇:30}),
    visit('lamp-1','done-2',{苍蝇:25}),
    visit('lamp-1','done-3',{苍蝇:40}),
    visit('lamp-1','open-1',{苍蝇:20}),
  ];
  const workordersById=new Map([
    ['done-1',{id:'done-1',status:'done',completedOn:'2026-12-01'}],
    ['done-2',{id:'done-2',status:'done',completedOn:'2026-12-08'}],
    ['done-3',{id:'done-3',status:'done',completedOn:'2026-12-15'}],
    ['open-1',{id:'open-1',status:'in-progress'}],
  ]);
  const totals=captureTotalsByScope(inspections,workordersById,'苍蝇');
  assert.equal(totals.internalTotal,115);
  assert.equal(totals.formalTotal,95);
});
