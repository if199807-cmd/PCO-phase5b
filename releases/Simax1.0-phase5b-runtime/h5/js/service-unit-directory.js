/* Local draft/compat directory + shared service-unit formal store adapter.
   Shared mode: formal CRUD goes to SQLite service-units. Local pco_service_units_v1 is never auto-uploaded or deleted. */
(function(root){
  'use strict';
  const key='pco_service_units_v1';
  const referenceKeys=['pco_customers_v1','pco_risk_v1','pco_quote_v3','pco_plan_v1',
    'pco_contract_v1','pco_contract_active','pco_workorders_v1','pco_service_order_v1','pco_report_v1'];
  let sharedCache=null,sharedReady=false,sharedError=null,createKey=null,accountStamp='';

  function read(storageKey){ return JSON.parse(localStorage.getItem(storageKey)||'null'); }
  function localList(){
    const rows=read(key);
    return Array.isArray(rows)?rows.map(row=>({qualificationNo:'',enabled:true,remark:'',legalRepresentative:'',...row,
      enabled:row.enabled!==false&&row.status!=='disabled'})):[];
  }
  function normalizeShared(row){
    if(!row) return null;
    return {
      ...row,
      id:row.id,
      name:row.name||'',
      qualificationNo:row.qualificationNo||'',
      addr:row.addr||row.address||'',
      contact:row.contact||'',
      phone:row.phone||'',
      legalRepresentative:row.legalRepresentative||'',
      remark:row.remark||'',
      enabled:row.enabled!==false&&row.status!=='disabled'&&row.status!=='inactive',
      status:row.status||(row.enabled===false?'disabled':'active'),
      version:row.version,
      shared:true,
      source:'shared',
    };
  }
  function accountKey(){
    const account=root.SIMAX_AUTH?.current?.();
    return account?String(account.id||'')+'/'+String(account.sharedTenant||account.tenant||''):'';
  }
  function sharedMode(){
    const account=root.SIMAX_AUTH?.current?.();
    return !!(account?.shared||sharedReady);
  }
  function reset(){
    sharedCache=null;sharedReady=false;sharedError=null;createKey=null;accountStamp='';
  }
  function beginCreate(){
    createKey=root.crypto?.randomUUID?.()||('unit-'+Date.now()+'-'+Math.random().toString(36).slice(2));
    return createKey;
  }
  function state(){
    if(!sharedMode()) return 'local';
    if(sharedError) return 'error';
    if(!Array.isArray(sharedCache)) return 'loading';
    return 'ready';
  }
  function markLocal(row){
    return {...row,source:'local-draft',pendingReview:true,shared:false,formal:false};
  }
  function list(){
    /* 共享模式正式列表只来自已加载的共享缓存，失败或加载中不回退本地 */
    if(sharedMode()){
      if(state()!=='ready') return [];
      return sharedCache.map(normalizeShared);
    }
    return localList().map(markLocal);
  }
  function get(id){
    if(!id) return null;
    if(sharedMode()){
      if(state()!=='ready') return null;
      const hit=sharedCache.find(unit=>unit.id===id);
      return hit?normalizeShared(hit):null;
    }
    const local=localList().find(unit=>unit.id===id);
    return local?markLocal(local):null;
  }
  async function refresh(){
    const stamp=accountKey();
    if(accountStamp&&stamp&&stamp!==accountStamp) reset();
    accountStamp=stamp;
    sharedError=null;
    try{
      const status=await root.SimaxShared.request('status').catch(error=>{
        if(error.status===404) return {shared:false}; throw error;
      });
      sharedReady=!!status.shared;
      if(!sharedReady){ sharedCache=null; return {shared:false,units:localList()}; }
      const rows=await root.SimaxShared.request('service-units');
      if(accountKey()!==stamp) return {shared:true,units:[],stale:true};
      sharedCache=Array.isArray(rows)?rows:[];
      return {shared:true,units:sharedCache.map(normalizeShared)};
    }catch(error){
      if(accountKey()!==stamp) throw error;
      sharedError=error;
      sharedCache=null;
      throw Object.assign(new Error('无法读取共享乙方档案：'+(error.message||'网络或服务不可用')),{cause:error,code:'SERVICE_UNIT_FETCH_FAILED'});
    }
  }
  function saveLocal(unit){
    const rows=localList();
    const existing=rows.find(row=>row.id===unit.id);
    const name=String(unit.name||'').trim();
    if(!name||!String(unit.addr||'').trim()) throw new Error('请填写单位全称和地址');
    if(rows.some(row=>row.id!==unit.id && row.name.toLowerCase()===name.toLowerCase()))
      throw new Error('本机草稿已存在同名服务单位');
    const now=new Date().toISOString();
    const value={...existing,...unit,name,id:existing?.id||crypto.randomUUID(),createdAt:existing?.createdAt||now,updatedAt:now,
      enabled:unit.enabled!==false,status:unit.enabled===false?'disabled':'active'};
    localStorage.setItem(key,JSON.stringify(existing?rows.map(row=>row.id===value.id?value:row):[...rows,value]));
    return value;
  }
  async function save(unit){
    if(sharedMode()){
      if(sharedError&&!sharedCache) throw new Error('共享服务不可用，乙方未正式保存。可继续编辑本地草稿，但不能标记共享保存成功。');
      const account=root.SIMAX_AUTH?.current?.();
      if(account&&account.role!=='admin') throw new Error('普通员工不能修改乙方正式档案');
      const payload={
        name:unit.name,qualificationNo:unit.qualificationNo,addr:unit.addr,contact:unit.contact,phone:unit.phone,
        legalRepresentative:unit.legalRepresentative,remark:unit.remark,enabled:unit.enabled!==false,
      };
      let saved;
      if(unit.id){
        if(!Number.isInteger(unit.version))
          throw new Error('缺少打开档案时的版本号，请重新加载乙方后再保存，避免覆盖他人修改');
        saved=await root.SimaxShared.request('service-units/'+encodeURIComponent(unit.id),{
          method:'PUT',data:{...payload,version:unit.version}
        });
      }else{
        const key=createKey||beginCreate();
        saved=await root.SimaxShared.request('service-units',{method:'POST',key,data:payload});
        createKey=null;
      }
      sharedCache=(sharedCache||[]).filter(row=>row.id!==saved.id).concat(saved);
      return normalizeShared(saved);
    }
    return saveLocal(unit);
  }
  function isReferenced(id){
    const unit=get(id);
    if(!unit) return false;
    return referenceKeys.some(storageKey=>{
      const data=read(storageKey);
      return (Array.isArray(data)?data:[data]).some(row=>{
        const meta=row?.meta||row;
        return meta && (meta.serviceUnitId===id || [meta.company,meta.bName].includes(unit.name));
      });
    });
  }
  async function isReferencedShared(id){
    if(!sharedMode()) return isReferenced(id);
    const rel=await root.SimaxShared.request('service-units/'+encodeURIComponent(id)+'/relations');
    return !!rel.referenced;
  }
  function remove(id){
    if(sharedMode()) throw new Error('共享乙方不允许物理删除，请改为停用。');
    if(isReferenced(id)) throw new Error('该服务单位已被业务引用，请改为停用。');
    localStorage.setItem(key,JSON.stringify(localList().filter(row=>row.id!==id)));
  }
  async function removeAsync(id){
    if(sharedMode()){
      try{ await root.SimaxShared.request('service-units/'+encodeURIComponent(id),{method:'DELETE'}); }
      catch(error){
        throw new Error(error.message||'共享乙方不允许物理删除，请改为停用。');
      }
    }
    remove(id);
  }
  function localDiff(){
    const local=localList();
    const shared=Array.isArray(sharedCache)?sharedCache:[];
    const byName=new Map();
    for(const unit of shared){
      const k=String(unit.name||'').trim().toLowerCase();
      if(!k) continue;
      if(!byName.has(k)) byName.set(k,[]);
      byName.get(k).push(unit);
    }
    return local.map(row=>{
      const matches=byName.get(String(row.name||'').trim().toLowerCase())||[];
      return {
        localId:row.id,localName:row.name,localQualificationNo:row.qualificationNo||'',
        matchCount:matches.length,
        suggestedAction:matches.length===0?'keep-local-pending-upload'
          :matches.length===1?'manual-map-candidate':'manual-disambiguate-same-name',
        sharedCandidates:matches.map(item=>({id:item.id,name:item.name,qualificationNo:item.qualificationNo||'',version:item.version})),
        mappingHint:{sourceKey:'pco_service_units_v1',sourceId:row.id,formalId:matches.length===1?matches[0].id:null},
      };
    });
  }
  root.ServiceUnits={list,get,save,saveLocal,remove,removeAsync,isReferenced,isReferencedShared,refresh,localList,localDiff,
    sharedCache:()=>sharedCache,lastError:()=>sharedError,normalizeShared,state,sharedMode,reset,beginCreate,
    createKey:()=>createKey};
})(window);
