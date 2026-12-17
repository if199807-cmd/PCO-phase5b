import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildInspectionContext,defenseLineLabel,facilityAsOfObserved,parseObservedOn,presentHistoryContext,
  presentInspectionHistory,resolveInspectionDate,shanghaiDate,
} from '../inspection-context.mjs';

test('defense line labels and missing history stay distinct',()=>{
  assert.equal(defenseLineLabel('outer'),'第一道防线（建筑外环境）');
  assert.equal(defenseLineLabel('unset'),'未划分防线');
  assert.equal(defenseLineLabel(undefined),'未划分防线');
  assert.equal(defenseLineLabel(undefined,{missing:'当时未记录'}),'当时未记录');
  assert.equal(parseObservedOn('2026-11-28'),'2026-11-28');
  assert.equal(parseObservedOn('2026-13-01'),null);
});

test('facility as-of uses revision when current update is after the observation date',()=>{
  const current={id:'f1',customerId:'c1',defenseLine:'passage',updatedAt:'2026-12-01T02:00:00.000Z',code:'MY-1'};
  const revisions=[{version:1,data:JSON.stringify({id:'f1',customerId:'c1',defenseLine:'outer',updatedAt:'2026-11-01T02:00:00.000Z',code:'MY-1'})}];
  const resolved=facilityAsOfObserved(current,revisions,'2026-11-28');
  assert.equal(resolved.source,'facility-revision');
  assert.equal(resolved.asset.defenseLine,'outer');
  const today=facilityAsOfObserved(current,revisions,shanghaiDate(current.updatedAt));
  assert.equal(today.source,'same-day-uncertain');
  assert.equal(today.attributeUncertain,true);
  const timed=facilityAsOfObserved(current,revisions,shanghaiDate(current.updatedAt),'2026-12-01T03:00:00.000Z');
  assert.equal(timed.source,'inspection-time-facility');
  assert.equal(timed.asset.defenseLine,'passage');
  assert.equal(timed.attributeUncertain,false);
  const earlier=facilityAsOfObserved(current,revisions,'2026-12-01','2026-12-01T01:00:00.000Z');
  assert.equal(earlier.source,'facility-revision');
  assert.equal(earlier.asset.defenseLine,'outer');
});

test('old inspections without context fall back to the task snapshot and mark date source',()=>{
  const history=presentInspectionHistory(
    {status:'已检查',counts:{苍蝇:30},updatedAt:'2026-11-28T08:00:00.000Z',version:1},
    {id:'wo1',customerId:'c1',contractId:'ct1',date:'2026-11-28'},
    {code:'MY-1',area:'仓储成品',type:'灭蝇灯'},
    [],
  );
  assert.equal(history.contextSource,'task-snapshot');
  assert.equal(history.historicalArea,'仓储成品');
  assert.equal(history.historicalDefenseLine,null);
  assert.equal(history.historicalDefenseLineLabel,'当时未记录');
  assert.equal(history.dateSource,'workorderDate');
  assert.equal(history.dateUncertain,true);
  const withObserved=presentInspectionHistory(
    {observedOn:'2026-11-28',firstSavedAt:'2026-11-28T10:00:00.000Z',updatedAt:'2026-12-03T02:00:00.000Z',
      context:{defenseLine:'outer',area:'仓储成品',source:'inspection-time-facility',defenseLineRecorded:true},counts:{苍蝇:25},version:2},
    {id:'wo1',customerId:'c1',contractId:'ct1'},
    {defenseLine:'passage',area:'通道'},
    [],
  );
  assert.equal(withObserved.observedOn,'2026-11-28');
  assert.equal(withObserved.dateSource,'observedOn');
  assert.equal(withObserved.historicalDefenseLine,'outer');
  assert.equal(withObserved.contextSource,'inspection-time-facility');
  assert.notEqual(presentHistoryContext(withObserved,{defenseLine:'passage'}).historicalDefenseLine,'passage');
});

test('uncertain facility restore uses the task snapshot and does not invent a defense line',()=>{
  const current={id:'f1',defenseLine:'passage',updatedAt:'2026-12-01T00:00:00.000Z'};
  const context=buildInspectionContext({
    facility:current,taskFacility:{id:'f1',code:'MY-1',area:'仓库'},observedOn:'2026-11-01',revisions:[],
  });
  assert.equal(context.source,'mixed');
  assert.equal(context.area,'仓库');
  assert.equal(context.defenseLineRecorded,false);
  assert.equal(resolveInspectionDate({updatedAt:'2026-12-03T16:00:00.000Z'}).dateSource,'updatedAt');
});
