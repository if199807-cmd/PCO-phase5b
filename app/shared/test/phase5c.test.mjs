import test from 'node:test';
import assert from 'node:assert/strict';
import {buildIssueStats} from '../issue-ledger.mjs';
import {buildReportDocument} from '../report-document.mjs';
import dates from '../../h5/js/report-period.js';

test('期末待整改独立于复发历史和当前状态',()=>{
  const day=n=>'2026-11-0'+n;
  const issue={id:'one',no:'WT-0001',foundOn:day(1)};
  const results=['部分改善','待复查','已改善','已复发','已改善','正式关闭'];
  const reviews=results.map((result,i)=>({issueId:issue.id,result,reviewedOn:day(i+2)}));
  for(const [i,state] of ['待整改',...results.slice(0,-1),'已关闭'].entries()){
    const issues=buildIssueStats({issues:[issue],reviews,from:day(1),to:day(i+1)});
    assert.equal(issues.details[0].statusAtPeriodEnd,state);
    assert.equal(issues.recurrence.recurredIssueCount,i>=4?1:0);
    const html=buildReportDocument({template:'standard',clearedRules:['improvementCutoff'],snapshot:{issues,coverage:{}},blocks:[{tag:'issues'}],charts:[]});
    assert.equal(html.includes('<h3>待整改问题</h3>'),[0,1,2,4].includes(i));
    if(i===5)assert.match(html,/本期复发/);
  }
  const closed=buildIssueStats({issues:[issue],reviews:reviews.slice(-1),from:day(1),to:day(8)});
  assert.equal(closed.improvedCount,0);
  assert.equal(closed.closedWithoutImprovementCount,1);
  assert.equal(closed.openAtEndIds.length,0);
});
test('上海业务日跨年、闰年、季度末和自然年',()=>{
  assert.equal(dates.businessMonth(new Date('2027-12-31T16:00Z')),'2028-01');
  assert.equal(dates.period('monthly','2028-02').to,'2028-02-29');
  assert.equal(dates.period('monthly','2027-02').to,'2027-02-28');
  assert.deepEqual(dates.period('quarterly','2027-11'),{type:'quarterly',from:'2027-10-01',to:'2027-12-31'});
  assert.equal(dates.period('annual','2028-02').to,'2028-12-31');
});
test('草稿及归档恢复原始日期和月份',()=>{
  const fields={};
  const $=id=>fields[id]??={};
  for(const status of ['draft','formal']){
    dates.restore($,{status,type:'custom',from:'2023-12-21',to:'2024-02-29'});
    assert.deepEqual(['from','to','monthValue'].map(k=>$(k).value),['2023-12-21','2024-02-29','2023-12']);
  }
});
