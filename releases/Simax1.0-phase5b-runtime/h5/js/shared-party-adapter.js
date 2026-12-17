/* Shared customer + service-unit read adapter for business pages.
   Formal shared mode prefers stable IDs. Names are display-only. */
(function(root){
  'use strict';
  let customers=[],units=[],ready=false,lastError=null,stateName='loading',generation=0,sessionId='';

  function currentSession(){
    const account=root.SIMAX_AUTH?.current?.();
    return account?String(account.id||'')+'/'+String(account.sharedTenant||account.tenant||''):'';
  }
  function reset(){
    generation++;
    customers=[];units=[];ready=false;lastError=null;stateName='loading';sessionId='';
  }
  async function available(){
    try{
      const status=await root.SimaxShared.request('status');
      return !!status.shared;
    }catch(error){
      if(error.status===404) return false;
      throw error;
    }
  }
  async function refresh(){
    const gen=++generation;
    const sess=currentSession();
    if(sessionId&&sess&&sess!==sessionId){
      customers=[];units=[];ready=false;
    }
    sessionId=sess;
    lastError=null;
    ready=false;
    stateName='loading';
    try{
      if(!(await available())){
        if(gen!==generation||currentSession()!==sess) return {shared:false,stale:true,customers:[],units:[]};
        customers=[];units=[];stateName='empty';
        return {shared:false,customers:[],units:[]};
      }
      const [customerRows,unitRows]=await Promise.all([
        root.SimaxShared.request('customers'),
        root.SimaxShared.request('service-units'),
      ]);
      if(gen!==generation||currentSession()!==sess) return {shared:true,stale:true,customers:[],units:[]};
      customers=Array.isArray(customerRows)?customerRows:[];
      units=(Array.isArray(unitRows)?unitRows:[]).map(row=>root.ServiceUnits?.normalizeShared?.(row)||row);
      if(root.ServiceUnits?.refresh) await root.ServiceUnits.refresh().catch(()=>{});
      if(gen!==generation||currentSession()!==sess) return {shared:true,stale:true,customers:[],units:[]};
      ready=true;
      stateName=customers.length||units.length?'ready':'empty';
      return {shared:true,customers,units};
    }catch(error){
      if(gen!==generation||currentSession()!==sess)
        throw Object.assign(new Error('共享客户/乙方档案读取失败：'+(error.message||'服务不可用')),{cause:error,stale:true});
      lastError=error;
      customers=[];units=[];ready=false;
      stateName=error.status===401||error.status===403?'unauthorized':'error';
      throw Object.assign(new Error('共享客户/乙方档案读取失败：'+(error.message||'服务不可用')),{cause:error});
    }
  }
  function customerById(id){
    if(!id||!ready) return null;
    return customers.find(row=>row.id===id)||null;
  }
  function unitById(id){
    if(!id||!ready) return null;
    const sharedHit=units.find(row=>row.id===id);
    if(sharedHit) return sharedHit;
    if(root.ServiceUnits?.state?.()==='ready') return root.ServiceUnits.get(id)||null;
    return null;
  }
  function unitForCustomer(customer){
    if(!customer) return null;
    if(customer.serviceUnitId) return unitById(customer.serviceUnitId);
    return null;
  }
  function activeUnits(){
    if(!ready) return [];
    return units.filter(unit=>unit.enabled!==false&&unit.status!=='disabled'&&unit.status!=='inactive');
  }
  function optionsForSelect(currentId){
    if(!ready) return [];
    return units.filter(unit=>unit.enabled!==false||unit.id===currentId)
      .map(unit=>({value:unit.id,label:unit.name+(unit.enabled===false?'（停用）':''),qualificationNo:unit.qualificationNo||'',version:unit.version}));
  }
  root.SimaxPartyAdapter={available,refresh,reset,customerById,unitById,unitForCustomer,activeUnits,optionsForSelect,
    customers:()=>ready?customers:[],units:()=>ready?units:[],ready:()=>ready,lastError:()=>lastError,state:()=>stateName};
})(window);
