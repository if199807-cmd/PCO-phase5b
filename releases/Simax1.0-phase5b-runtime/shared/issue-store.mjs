import {randomUUID} from 'node:crypto';
import {grant} from './account-permissions.mjs';
import {parseObservedOn,shanghaiDate} from './inspection-context.mjs';
import {
  ISSUE_CATEGORIES,ISSUE_PARTIES,ISSUE_RISKS,OPEN_ISSUE_STATUSES,
  applyIssueResult,buildIssueStats,replayIssue,
} from './issue-ledger.mjs';

const DEFENSE=['','outer','passage','buffer','unset','unrecorded'];

export function createIssueStore({run,get,all,transaction,fail,authorize,requireRow,row,parse,audit,hash,fileFor}){
  function readIssue(u,id){
    const current=requireRow(u,'issues',id);
    return {...parse(current),id:current.id,version:current.version,customerId:current.customer};
  }
  function reviewsOf(u,issueId,customerId){
    return all("SELECT id,version,data FROM entities WHERE tenant=? AND kind='issue-reviews' AND customer=?",u.tenant,customerId)
      .map(item=>({...JSON.parse(item.data),id:item.id,version:item.version}))
      .filter(item=>item.issueId===issueId)
      .sort((a,b)=>String(a.reviewedOn).localeCompare(String(b.reviewedOn))||String(a.createdAt).localeCompare(String(b.createdAt)));
  }
  function issuesOf(u,customerId){
    authorize(u,customerId);
    requireRow(u,'customers',customerId);
    return all("SELECT id,version,customer,data FROM entities WHERE tenant=? AND kind='issues' AND customer=?",u.tenant,customerId)
      .map(item=>({...JSON.parse(item.data),id:item.id,version:item.version,customerId:item.customer}));
  }
  function saveIssue(u,issue){
    run('INSERT INTO entities VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,kind,id) DO UPDATE SET version=excluded.version,data=excluded.data,customer=excluded.customer',
      u.tenant,'issues',issue.id,issue.customerId,issue.version,JSON.stringify(issue));
  }
  function ownedFiles(u,customerId,ids){
    const list=[...new Set((ids||[]).filter(Boolean))];
    for(const id of list){
      const file=fileFor(u,id);
      if(file.customer!==customerId)fail(409,'照片不属于当前客户');
      if(!['image/png','image/jpeg'].includes(file.type))fail(400,'问题照片只接受图片');
    }
    return list;
  }
  function linked(u,kind,id,customerId,label){
    if(!id)return null;
    const record=requireRow(u,kind,id);
    if(record.customer!==customerId)fail(409,label+'不属于当前客户');
    return parse(record);
  }
  function text(value,limit){
    return String(value||'').trim().slice(0,limit);
  }
  function nextNo(u,customerId){
    const rows=all("SELECT data FROM entities WHERE tenant=? AND kind='issues' AND customer=?",u.tenant,customerId);
    let max=0;
    for(const item of rows){
      const number=Number(String(JSON.parse(item.data).no||'').replace(/\D/g,''));
      if(number>max)max=number;
    }
    return 'WT-'+String(max+1).padStart(4,'0');
  }
  function replayCount(issue,reviews){
    const replay=replayIssue(issue.foundOn,reviews);
    issue.status=replay.status;
    issue.recurCount=replay.recurCount;
    issue.lastReviewAt=replay.lastReviewAt;
  }
  function create(u,data,key){
    if(typeof key!=='string'||!/^[-\w]{8,100}$/.test(key))fail(400,'缺少有效幂等键');
    const digest=hash(JSON.stringify(data||{}));
    return transaction(()=>{
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'issue:'+key);
      if(prior){
        if(prior.digest!==digest)fail(409,'幂等键已用于其他提交');
        return JSON.parse(prior.data);
      }
      const customerId=text(data.customerId,80);
      requireRow(u,'customers',customerId);
      authorize(u,customerId);
      const title=text(data.title,80);
      const description=text(data.description,2000);
      if(!title||!description)fail(400,'请填写问题标题和描述');
      if(!ISSUE_CATEGORIES.includes(data.category))fail(400,'请选择问题分类');
      if(!ISSUE_RISKS.includes(data.risk))fail(400,'请选择风险等级');
      if(!ISSUE_PARTIES.includes(data.party))fail(400,'请选择整改责任方');
      const foundOn=data.foundOn?parseObservedOn(data.foundOn):shanghaiDate();
      if(!foundOn)fail(400,'发现日期无效');
      if(foundOn>shanghaiDate())fail(400,'发现日期不能晚于当天');
      const contract=linked(u,'contracts',data.contractId,customerId,'合同');
      const workorder=linked(u,'workorders',data.workorderId,customerId,'工单');
      if(data.surveyId)linked(u,'surveys',data.surveyId,customerId,'勘察');
      let place={site:text(data.site,80),building:text(data.building,80),floor:text(data.floor,40),area:text(data.area,80),defenseLine:data.defenseLine||'',facilityCode:text(data.facilityCode,40)};
      if(data.facilityId){
        const facility=linked(u,'facilities',data.facilityId,customerId,'设施');
        place={
          site:facility.site||'',building:facility.building||'',floor:facility.floor||'',
          area:facility.area||'',defenseLine:facility.defenseLine||'',facilityCode:facility.code||'',
        };
      }
      if(!DEFENSE.includes(place.defenseLine||''))fail(400,'防线无效');
      const planDate=data.planDate?parseObservedOn(data.planDate):null;
      if(data.planDate&&!planDate)fail(400,'计划整改日期无效');
      const now=new Date().toISOString();
      const issue={
        id:randomUUID(),no:nextNo(u,customerId),customerId,
        contractId:contract?.id||null,workorderId:workorder?.id||null,surveyId:data.surveyId||null,
        facilityId:data.facilityId||null,...place,
        category:data.category,title,description,risk:data.risk,
        foundOn,foundBy:u.id,foundByName:u.username,
        photoIds:ownedFiles(u,customerId,data.photoIds),
        party:data.party,ownerName:text(data.ownerName,40),measure:text(data.measure,2000),planDate,
        status:'待整改',recurCount:0,lastReviewAt:null,
        origin:data.origin&&typeof data.origin==='object'?{kind:text(data.origin.kind,40),sourceId:text(data.origin.sourceId,80)}:null,
        createdAt:now,updatedAt:now,createdBy:u.id,version:1,
      };
      saveIssue(u,issue);
      audit(u,'issue.create',issue.id);
      const saved=readIssue(u,issue.id);
      run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'issue:'+key,digest,JSON.stringify(saved));
      return saved;
    });
  }
  function list(u,query){
    const customerId=text(query.customerId,80);
    if(!customerId)fail(400,'请选择客户');
    let rows=issuesOf(u,customerId);
    const match=(value,expected)=>!expected||String(value||'')===expected;
    rows=rows.filter(issue=>{
      if(!match(issue.contractId,query.contractId))return false;
      if(!match(issue.site,query.site))return false;
      if(!match(issue.building,query.building))return false;
      if(!match(issue.floor,query.floor))return false;
      if(!match(issue.area,query.area))return false;
      if(!match(issue.risk,query.risk))return false;
      if(!match(issue.category,query.category))return false;
      if(!match(issue.party,query.party))return false;
      if(!match(issue.status,query.status))return false;
      if(query.bucket==='open'&&!OPEN_ISSUE_STATUSES.includes(issue.status))return false;
      if(query.bucket==='improved'&&issue.status!=='已改善')return false;
      if(query.bucket==='recurred'&&!(issue.status==='已复发'||issue.recurCount>0))return false;
      if(query.from&&issue.foundOn<query.from)return false;
      if(query.to&&issue.foundOn>query.to)return false;
      if(query.q){
        const blob=[issue.no,issue.title,issue.description,issue.area,issue.facilityCode].join(' ');
        if(!blob.includes(query.q))return false;
      }
      return true;
    });
    const rank={高:0,中:1,低:2};
    rows.sort((a,b)=>(rank[a.risk]??9)-(rank[b.risk]??9)||String(b.foundOn).localeCompare(String(a.foundOn))||a.no.localeCompare(b.no));
    const pageSize=Math.min(100,Math.max(1,Number(query.pageSize)||20));
    const page=Math.max(1,Number(query.page)||1);
    return {total:rows.length,page,pageSize,issues:rows.slice((page-1)*pageSize,page*pageSize)};
  }
  function detail(u,id){
    const issue=readIssue(u,id);
    return {issue,reviews:reviewsOf(u,issue.id,issue.customerId)};
  }
  function correct(u,id,data){
    const reason=text(data.correctionReason,200);
    if(!reason)fail(400,'请填写更正原因');
    return transaction(()=>{
      const current=requireRow(u,'issues',id);
      if(Number(data.version)!==current.version)fail(409,'记录版本已更新','VERSION_CONFLICT');
      const issue={...parse(current),id:current.id,version:current.version,customerId:current.customer};
      const frozen=['customerId','no','foundOn','foundBy','photoIds','site','building','floor','area','defenseLine','facilityId','facilityCode','contractId','workorderId','surveyId'];
      for(const field of frozen){
        if(Object.hasOwn(data,field)&&JSON.stringify(data[field])!==JSON.stringify(issue[field]))
          fail(409,'首次发现信息和历史位置不能直接覆盖');
      }
      run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'issue',id,current.version,current.data);
      if(data.title)issue.title=text(data.title,80);
      if(data.description)issue.description=text(data.description,2000);
      if(data.measure!=null)issue.measure=text(data.measure,2000);
      issue.correction={reason,at:new Date().toISOString(),actor:u.id,fromVersion:current.version};
      issue.version+=1;
      issue.updatedAt=issue.correction.at;
      saveIssue(u,issue);
      audit(u,'issue.correct',id);
      return readIssue(u,id);
    });
  }
  function review(u,id,data,key){
    if(typeof key!=='string'||!/^[-\w]{8,100}$/.test(key))fail(400,'缺少有效幂等键');
    const digest=hash(JSON.stringify([id,data||{}]));
    return transaction(()=>{
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'issue-review:'+key);
      if(prior){
        if(prior.digest!==digest)fail(409,'幂等键已用于其他提交');
        return JSON.parse(prior.data);
      }
      const current=requireRow(u,'issues',id);
      if(Number(data.version)!==current.version)fail(409,'记录版本已更新','VERSION_CONFLICT');
      const issue={...parse(current),id:current.id,version:current.version,customerId:current.customer};
      if(data.result==='正式关闭'&&!grant(u,'issue','manage'))fail(403,'正式关闭需要问题管理权限');
      const note=text(data.note,2000);
      const reviewedOn=data.reviewedOn?parseObservedOn(data.reviewedOn):shanghaiDate();
      if(!reviewedOn)fail(400,'复查日期无效');
      if(reviewedOn>shanghaiDate())fail(400,'复查日期不能晚于当天');
      if(reviewedOn<issue.foundOn)fail(400,'复查日期不能早于发现日期');
      const history=reviewsOf(u,issue.id,issue.customerId);
      const latest=history.reduce((max,item)=>!max||String(item.reviewedOn)>String(max)?item.reviewedOn:max,'');
      if(latest&&reviewedOn<latest)fail(409,'复查日期不能早于最近一次有效复查，不能倒序补录');
      const now=new Date().toISOString();
      const earlier=history.filter(item=>item.reviewedOn<reviewedOn||(item.reviewedOn===reviewedOn&&String(item.createdAt)<now));
      const before=replayIssue(issue.foundOn,earlier);
      const step=applyIssueResult(before.status,data.result);
      if(!step.ok)fail(409,step.error);
      if(step.needsReason&&!note)fail(400,'请填写原因');
      let contractId=null,workorderId=null;
      if(data.workorderId){
        const workorder=linked(u,'workorders',data.workorderId,issue.customerId,'工单');
        if(data.contractId&&data.contractId!==workorder.contractId)fail(409,'工单不属于所选合同');
        if(workorder.contractId)linked(u,'contracts',workorder.contractId,issue.customerId,'合同');
        contractId=workorder.contractId||null;
        workorderId=workorder.id;
      }else if(data.contractId)fail(409,'独立复查不能单独指定合同');
      if(data.surveyId)linked(u,'surveys',data.surveyId,issue.customerId,'勘察');
      const reviewId=randomUUID();
      const record={
        id:reviewId,issueId:issue.id,customerId:issue.customerId,
        contractId,workorderId,surveyId:data.surveyId||null,
        reviewedOn,reviewerId:u.id,reviewerName:u.username,
        fromStatus:before.status,toStatus:step.status,result:data.result,
        note,advice:text(data.advice,2000),photoIds:ownedFiles(u,issue.customerId,data.photoIds),
        recur:step.recur,createdAt:now,version:1,
      };
      run('INSERT INTO entities VALUES(?,?,?,?,?,?)',u.tenant,'issue-reviews',reviewId,issue.customerId,1,JSON.stringify(record));
      run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'issue',issue.id,issue.version,JSON.stringify(issue));
      replayCount(issue,reviewsOf(u,issue.id,issue.customerId));
      issue.version+=1;
      issue.updatedAt=now;
      saveIssue(u,issue);
      audit(u,'issue.review',issue.id);
      const saved={issue:readIssue(u,issue.id),review:record};
      run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'issue-review:'+key,digest,JSON.stringify(saved));
      return saved;
    });
  }
  function reminders(u,query){
    const customerId=text(query.customerId,80);
    if(!customerId)fail(400,'请选择客户');
    const workorderId=query.workorderId||'';
    if(workorderId)linked(u,'workorders',workorderId,customerId,'工单');
    const issues=issuesOf(u,customerId).filter(issue=>OPEN_ISSUE_STATUSES.includes(issue.status));
    const rank={高:0,中:1,低:2};
    issues.sort((a,b)=>(rank[a.risk]??9)-(rank[b.risk]??9)||String(a.foundOn).localeCompare(String(b.foundOn)));
    const reviews=all("SELECT data FROM entities WHERE tenant=? AND kind='issue-reviews' AND customer=?",u.tenant,customerId).map(item=>JSON.parse(item.data));
    const reviewedHere=workorderId?reviews.filter(item=>item.workorderId===workorderId):[];
    return {
      customerId,workorderId:workorderId||null,
      total:issues.length,
      high:issues.filter(issue=>issue.risk==='高').length,
      createdOnWorkorder:workorderId?issuesOf(u,customerId).filter(issue=>issue.workorderId===workorderId).length:0,
      reviewedIssuesOnWorkorder:new Set(reviewedHere.map(item=>item.issueId)).size,
      reviewedEventsOnWorkorder:reviewedHere.length,
      reviewedOnWorkorder:new Set(reviewedHere.map(item=>item.issueId)).size,
      issues:issues.map(issue=>({
        id:issue.id,no:issue.no,title:issue.title,area:issue.area,site:issue.site,building:issue.building,floor:issue.floor,
        status:issue.status,risk:issue.risk,foundOn:issue.foundOn,lastReviewAt:issue.lastReviewAt,recurCount:issue.recurCount,version:issue.version,
        contractId:issue.contractId,workorderId:issue.workorderId,
      })),
    };
  }
  function stats(u,query){
    const customerId=text(query.customerId,80);
    if(!customerId)fail(400,'请选择客户');
    const issues=issuesOf(u,customerId);
    const reviews=all("SELECT data FROM entities WHERE tenant=? AND kind='issue-reviews' AND customer=?",u.tenant,customerId)
      .map(item=>JSON.parse(item.data));
    const result=buildIssueStats({issues,reviews,from:query.from,to:query.to});
    if(!result.ok)fail(400,result.error);
    return {...result,customerId};
  }
  return {create,list,detail,correct,review,reminders,stats};
}
