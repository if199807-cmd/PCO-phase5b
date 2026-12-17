(function(root){
  'use strict';
  const clean=value=>String(value??'').trim();
  function records(key,storage=root.localStorage){
    try{
      const data=JSON.parse(storage.getItem(key)||'null');
      return (Array.isArray(data)?data:[data]).filter(row=>row&&typeof row==='object');
    }catch(error){ return []; }
  }
  function customer(name,context=root.SimaxWorkflow?.active()){
    const account=root.SIMAX_AUTH?.current?.();
    const sharedMode=!!account?.shared;
    const allowed=account&&account.role!=='admin'?new Set(account.customerIds||[]):null;
    const rows=records('pco_customers_v1').filter(row=>{
      if(!row)return false;
      if(sharedMode){
        if(!row.sharedId)return false;
        return !allowed||allowed.has(row.sharedId)||allowed.has(row.id);
      }
      return !allowed||!row.sharedId||allowed.has(row.sharedId)||allowed.has(row.id);
    });
    const matches=rows.filter(row=>{
      if(context?.customerId||context?.sharedCustomerId){
        const ids=new Set([context.customerId,context.sharedCustomerId,context.localCustomerId].filter(Boolean));
        const hit=ids.has(row.id)||ids.has(row.sharedId);
        return hit&&(!name||clean(row.name)===clean(name));
      }
      return clean(name)&&clean(row.name)===clean(name);
    });
    if(matches.length>1&&(context?.customerId||context?.sharedCustomerId))
      return matches.find(row=>row.sharedId===(context.sharedCustomerId||context.customerId))||null;
    return matches.length===1?matches[0]:null;
  }
  function localDrafts(){
    return records('pco_customers_v1').filter(row=>row&&!row.sharedId);
  }
  function unit(client){
    if(!client?.serviceUnitId) return null;
    /* 正式共享优先按 ID；禁止仅凭乙方名称推断 */
    return root.SimaxPartyAdapter?.unitById?.(client.serviceUnitId)
      ||root.ServiceUnits?.get?.(client.serviceUnitId)
      ||null;
  }
  function belongs(row,client,context,legacyName){
    if(!client) return false;
    const id=row.customerId||row.meta?.customerId;
    const workflow=row.workflowId||row.meta?.workflowId;
    if(workflow&&context&&workflow!==context.workflowId) return false;
    return id?id===client.id:clean(legacyName)===clean(client.name);
  }
  function surveys(client,context){
    return records('pco_risk_v1').filter(row=>belongs(row,client,context,row.meta?.cust));
  }
  function surveyScope(row){
    const areas=[...(Array.isArray(row?.areas)?row.areas:[]),
      ...(Array.isArray(row?.devices)?row.devices.map(device=>device?.area):[])];
    const names=[...new Set(areas.map(clean).filter(Boolean))];
    const site=clean(row?.meta?.site);
    return {id:row?.id||'',site,areas:names,text:[site,names.join('、')].filter(Boolean).join('：')};
  }
  function contracts(client){
    return records('pco_contract_v1').filter(row=>belongs(row,client,null,row.meta?.aName||row.aName));
  }
  function contract(client,number){
    if(!clean(number)) return null;
    const matches=contracts(client).filter(row=>clean(row.meta?.cNo||row.cNo)===clean(number));
    return matches.length===1?matches[0]:null;
  }
  const planKey='pco_workorders_v1', planArchive='pco_workorders_by_contract_v1';
  const planId=plan=>{
    const customerId=clean(plan.meta?.customerId||plan.meta?.sharedCustomerId);
    const contractId=clean(plan.meta?.contractId||plan.meta?.sharedContractId);
    if(customerId||contractId)
      return JSON.stringify(['id',customerId,contractId||clean(plan.meta?.cNo)]);
    return JSON.stringify(['name',clean(plan.meta?.cust),clean(plan.meta?.cNo)]);
  };
  function plans(){
    const byId=new Map();
    for(const plan of [...records(planKey),...records(planArchive)]){
      if(Array.isArray(plan.wos)) byId.set(planId(plan),plan);
    }
    return [...byId.values()];
  }
  function savePlan(plan,{keepCurrent=false}={}){
    const current=records(planKey)[0];
    const others=plans().filter(row=>planId(row)!==planId(plan));
    root.localStorage.setItem(planArchive,JSON.stringify([...others,plan]));
    if(!keepCurrent||!current||planId(current)===planId(plan)) root.localStorage.setItem(planKey,JSON.stringify(plan));
  }
  function compareWorkorders(a,b){
    return clean(a.date||'9999').localeCompare(clean(b.date||'9999'))||
      clean(a.time).localeCompare(clean(b.time))||
      clean(a.no).localeCompare(clean(b.no),undefined,{numeric:true});
  }
  const api={records,customer,localDrafts,unit,belongs,surveys,surveyScope,contracts,contract,plans,savePlan,compareWorkorders};
  root.BusinessRecords=api;
  if(typeof module!=='undefined') module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
