import {improvementRate,recurrenceMetrics,trackedIssueIds} from './monitoring-rules.mjs';
import {parseObservedOn} from './inspection-context.mjs';

export const ISSUE_CATEGORIES=['建筑结构及密封问题','门窗及通道问题','环境卫生问题','积水及虫害孳生问题','虫害侵入风险','虫控设施异常','其他问题'];
export const ISSUE_RISKS=['高','中','低'];
export const ISSUE_PARTIES=['甲方负责','乙方负责','双方配合'];
export const ISSUE_STATUSES=['待整改','整改中','待复查','部分改善','已改善','已复发','已关闭'];
export const OPEN_ISSUE_STATUSES=['待整改','整改中','待复查','部分改善','已复发'];
export const REVIEW_RESULTS=['未改善','整改中','部分改善','待复查','已改善','已复发','本次未复查','正式关闭'];

const STATUS_LABELS={
  '待整改':'待整改','整改中':'整改中','待复查':'待复查','部分改善':'部分改善','已改善':'已改善','已复发':'已复发','已关闭':'已关闭',
};

export function issueStatusLabel(status){
  return STATUS_LABELS[status]||status||'';
}

export function applyIssueResult(current,result){
  if(!ISSUE_STATUSES.includes(current))return {ok:false,error:'问题状态无效'};
  if(!REVIEW_RESULTS.includes(result))return {ok:false,error:'复查结果无效'};
  if(current==='已关闭')return {ok:false,error:'已关闭的问题不能再复查'};
  if(result==='本次未复查')return {ok:true,status:current,recur:false,needsReason:true};
  if(result==='正式关闭')return {ok:true,status:'已关闭',recur:false,needsReason:true};
  if(result==='已复发'){
    if(current!=='已改善')return {ok:false,error:'未曾确认改善的问题不得登记复发'};
    return {ok:true,status:'已复发',recur:true,needsReason:false};
  }
  if(current==='已改善')return {ok:false,error:'已改善的问题只能登记复发、本次未复查或正式关闭'};
  if(result==='已改善')return {ok:true,status:'已改善',recur:false,needsReason:false};
  if(result==='未改善')return {ok:true,status:'待整改',recur:false,needsReason:false};
  if(result==='整改中')return {ok:true,status:'整改中',recur:false,needsReason:false};
  if(result==='部分改善')return {ok:true,status:'部分改善',recur:false,needsReason:false};
  if(result==='待复查')return {ok:true,status:'待复查',recur:false,needsReason:false};
  return {ok:false,error:'无法完成该状态转换'};
}

export function orderedReviews(reviews){
  return [...(reviews||[])].filter(item=>item&&!item.voided).sort((a,b)=>String(a.reviewedOn).localeCompare(String(b.reviewedOn))||String(a.createdAt).localeCompare(String(b.createdAt))||String(a.id||'').localeCompare(String(b.id||'')));
}

export function replayIssue(foundOn,reviews){
  let status='待整改';
  let recurCount=0;
  let lastReviewAt=null;
  const applied=[];
  for(const review of orderedReviews(reviews)){
    const step=applyIssueResult(status,review.result);
    if(!step.ok)continue;
    applied.push({...review,applied:true,fromStatus:status,toStatus:step.status,recur:!!step.recur});
    status=step.status;
    if(step.recur)recurCount+=1;
    if(!lastReviewAt||String(review.reviewedOn)>lastReviewAt)lastReviewAt=review.reviewedOn;
  }
  return {foundOn,status,recurCount,lastReviewAt,applied};
}

export function needsRemediationAtCutoff(item){
  return OPEN_ISSUE_STATUSES.includes(item.statusAtPeriodEnd);
}

export function statusAsOf(issue,reviews,cutoff){
  if(!issue?.foundOn||!cutoff||issue.foundOn>cutoff)return null;
  const applicable=(reviews||[]).filter(item=>item.issueId===issue.id&&item.reviewedOn&&item.reviewedOn<=cutoff);
  return replayIssue(issue.foundOn,applicable);
}

function dayBefore(day){
  const date=new Date(day+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()-1);
  return date.toISOString().slice(0,10);
}

export function buildIssueStats({issues=[],reviews=[],from,to}={}){
  const start=parseObservedOn(from),end=parseObservedOn(to);
  if(!start||!end||start>end)return {ok:false,error:'请选择有效统计日期'};
  const prior=dayBefore(start);
  const legacyOpenIds=[];
  const newIds=[];
  const recurredIds=[];
  const replays=new Map();
  let recurrenceEventCount=0;
  for(const issue of issues){
    const replay=replayIssue(issue.foundOn,reviews.filter(item=>item.issueId===issue.id));
    replays.set(issue.id,replay);
    if(!issue.foundOn)continue;
    if(issue.foundOn<start){
      const before=statusAsOf(issue,reviews,prior);
      if(before&&OPEN_ISSUE_STATUSES.includes(before.status))legacyOpenIds.push(issue.id);
    }else if(issue.foundOn>=start&&issue.foundOn<=end)newIds.push(issue.id);
    for(const event of replay.applied){
      if(!event.recur||event.reviewedOn<start||event.reviewedOn>end)continue;
      recurrenceEventCount+=1;
      recurredIds.push(issue.id);
    }
  }
  const tracked=trackedIssueIds({legacyOpenIds,newIds,recurredIds});
  const confirmedImprovedIds=[];
  const openAtEndIds=[];
  const closedWithoutImprovementIds=[];
  const reimprovedIds=[];
  const stillRecurredIds=[];
  const closedAfterImprovementIds=[];
  const unresolvedAfterRecurrenceIds=[];
  const byArea=new Map();
  const byRisk={高:0,中:0,低:0};
  const byParty={};
  const details=[];
  for(const id of tracked){
    const issue=issues.find(item=>item.id===id);
    if(!issue)continue;
    const ending=statusAsOf(issue,reviews,end);
    const status=ending?.status||'待整改';
    const closeEvent=[...(ending?.applied||[])].reverse().find(item=>item.toStatus==='已关闭');
    const closedAfterImprovement=status==='已关闭'&&closeEvent?.fromStatus==='已改善';
    if(status==='已改善'||closedAfterImprovement)confirmedImprovedIds.push(id);
    else if(status==='已关闭')closedWithoutImprovementIds.push(id);
    else openAtEndIds.push(id);
    if(closedAfterImprovement)closedAfterImprovementIds.push(id);
    if(recurredIds.includes(id)&&status==='已改善')reimprovedIds.push(id);
    if(status==='已复发')stillRecurredIds.push(id);
    if(recurredIds.includes(id)&&OPEN_ISSUE_STATUSES.includes(status))unresolvedAfterRecurrenceIds.push(id);
    const area=[issue.site,issue.building,issue.floor,issue.area||'未标注区域'].filter(Boolean).join(' / ');
    if(!byArea.has(area))byArea.set(area,{area,tracked:0,improved:0,recurredIssues:0,recurrenceEvents:0,unresolvedAfterRecurrence:0,reimproved:0});
    const bucket=byArea.get(area);
    bucket.tracked+=1;
    if(status==='已改善'||closedAfterImprovement)bucket.improved+=1;
    const events=(replays.get(id)?.applied||[]).filter(item=>item.recur&&item.reviewedOn>=start&&item.reviewedOn<=end);
    if(events.length)bucket.recurredIssues+=1;
    bucket.recurrenceEvents+=events.length;
    if(recurredIds.includes(id)&&OPEN_ISSUE_STATUSES.includes(status))bucket.unresolvedAfterRecurrence+=1;
    if(recurredIds.includes(id)&&status==='已改善')bucket.reimproved+=1;
    if(byRisk[issue.risk]!=null)byRisk[issue.risk]+=1;
    const party=issue.party||'未填写';
    byParty[party]=(byParty[party]||0)+1;
    const current=replays.get(id);
    details.push({
      ...issue,
      statusAtPeriodEnd:status,
      currentStatus:current?.status||issue.status,
      recurCountAtPeriodEnd:ending?.recurCount||0,
      currentRecurCount:current?.recurCount||0,
      inTrackedSet:true,
      confirmedImproved:status==='已改善'||closedAfterImprovement,
      recurredInPeriod:recurredIds.includes(id),
      closedAfterImprovement,
    });
  }
  const rate=improvementRate({legacyOpenIds,newIds,recurredIds,confirmedImprovedIds});
  const recurrence=recurrenceMetrics({
    issueIds:recurredIds,eventCount:recurrenceEventCount,reimprovedIds,stillRecurredIds,
  });
  return {
    ok:true,
    from:start,to:end,timeZone:'Asia/Shanghai',
    legacyOpenIds,newIds,recurredIds,trackedIds:tracked,
    trackedCount:rate.trackedCount,
    improvedCount:rate.improvedCount,
    openAtEndCount:openAtEndIds.length,
    closedWithoutImprovementCount:closedWithoutImprovementIds.length,
    closedAfterImprovementCount:closedAfterImprovementIds.length,
    openAtEndIds,closedWithoutImprovementIds,closedAfterImprovementIds,confirmedImprovedIds,
    rate:rate.rate,rateDisplay:rate.display,
    recurrence:{...recurrence,unresolvedAfterRecurrenceCount:unresolvedAfterRecurrenceIds.length,unresolvedAfterRecurrenceIds},
    details,
    areas:[...byArea.values()],
    risks:byRisk,
    parties:byParty,
    rule:rate.rule,
    note:'改善率按统计截止日的现场确认状态计算。部分改善、待复查、未整改、关闭未确认改善，以及截止时仍未解决的复发，都不计入已改善。截止状态判断为实施建议。',
  };
}
