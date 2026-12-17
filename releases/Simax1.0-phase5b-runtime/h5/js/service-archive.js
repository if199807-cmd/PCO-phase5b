/* Archive and draft storage for a single service order. IndexedDB gives the
   record and its original PDF one atomic write. Legacy modules use a projection. */
(function(root){
  'use strict';
  const scoped=()=>root.SIMAX_AUTH?.current()?.tenantId||'t_default';
  const key=(customer,contract,order,ids={})=>{
    const customerId=ids.customerId||'';
    const contractId=ids.contractId||'';
    const workorderId=ids.workorderId||'';
    if(customerId||contractId||workorderId)
      return JSON.stringify([scoped(),'id',customerId,contractId,workorderId||order||'']);
    return JSON.stringify([scoped(),'name',customer,contract,order]);
  };
  let database;
  function open(){
    return database??=new Promise((resolve,reject)=>{
      const request=indexedDB.open('simax-service-archive',1);
      request.onupgradeneeded=()=>{
        request.result.createObjectStore('archive');
        request.result.createObjectStore('draft');
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>{database=null;reject(request.error);};
    });
  }
  async function transact(stores,mode,operation){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(stores,mode);
      let request;
      tx.oncomplete=()=>resolve(request?.result);
      tx.onabort=()=>reject(tx.error||new Error('工单保存已中止'));
      try{request=operation(tx);}catch(error){tx.abort();reject(error);}
    });
  }
  const get=id=>transact(['archive'],'readonly',tx=>tx.objectStore('archive').get(id));
  const draftKeys=()=>transact(['draft'],'readonly',tx=>tx.objectStore('draft').getAllKeys());
  const draft=id=>transact(['draft'],'readonly',tx=>tx.objectStore('draft').get(id));
  function saveDraft(id,data){
    return transact(['archive','draft'],'readwrite',tx=>{
      const check=tx.objectStore('archive').get(id);
      check.onsuccess=()=>{if(!check.result) tx.objectStore('draft').put(data,id);};
    });
  }
  function commit(id,record,pdf,filename){
    if(!(pdf instanceof Blob)||!pdf.size||pdf.type!=='application/pdf') throw new Error('缺少有效 PDF 文件');
    return transact(['archive','draft'],'readwrite',tx=>{
      const request=tx.objectStore('archive').add({id,record,pdf,filename,tenant:scoped()},id);
      tx.objectStore('draft').delete(id);
      return request;
    });
  }
  async function revise(id,expectedVersion,record,pdf,filename,reason){
    if(!(pdf instanceof Blob)||!pdf.size||pdf.type!=='application/pdf') throw new Error('缺少有效 PDF 文件');
    let rejected;
    try{
      await transact(['archive'],'readwrite',tx=>{
        const store=tx.objectStore('archive');
        const read=store.get(id);
        read.onsuccess=()=>{
          const previous=read.result;
          if(!previous||previous.tenant!==scoped()||(previous.version||1)!==expectedVersion){
            rejected=new Error('档案版本已变化，请重新打开工单后再修改');
            tx.abort();return;
          }
          const user=root.SIMAX_AUTH?.current();
          const prior=previous.record;
          if(user?.status!=='approved'||!root.SIMAX_AUTH.isAdmin(user)&&prior.createdBy!==user.id||
            prior.id!==record.id||prior.confirmedAt!==record.confirmedAt||
            ['cust','contractNo','workorderNo','orderNo','woKind'].some(field=>prior.meta[field]!==record.meta[field])){
            rejected=new Error('没有修订权限，或工单归属已变更');
            tx.abort();return;
          }
          const {versions=[],...original}=previous;
          store.put({...original,record,pdf,filename,version:expectedVersion+1,reason,
            revisedAt:new Date().toISOString(),operator:root.SIMAX_AUTH?.current()?.id||'',
            versions:[...versions,original]},id);
        };
      });
    }catch(error){throw rejected||error;}
    return get(id);
  }
  async function list(){
    const items=await transact(['archive'],'readonly',tx=>tx.objectStore('archive').getAll());
    return items.filter(item=>item.tenant===scoped());
  }
  root.ServiceArchive={key,get,draft,draftKeys,saveDraft,commit,revise,list};
})(window);
