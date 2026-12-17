(function(){
  const sessionKey='simax_test_auth_sess';
  let db;
  function scope(){
    const auth=window.SIMAX_AUTH?.current();
    if(auth?.shared)return ['shared',auth.sharedTenant,auth.id].map(encodeURIComponent).join('/');
    const session=JSON.parse(localStorage.getItem(sessionKey)||'null');
    if(!auth||session?.uid!==auth.id) return '';
    return [auth.tenantId||'t_default',auth.id,session.at].map(encodeURIComponent).join('/');
  }
  function active(){
    const key=scope();
    return key?JSON.parse(localStorage.getItem('simaxWorkflow:'+key)||'null'):null;
  }
  function activate(customer,force=false){
    const key=scope();
    if(!key) throw new Error('请先登录再开始业务');
    const previous=active();
    const stableId=customer.sharedId||customer.id;
    if(!force&&(previous?.customerId===stableId||previous?.customerId===customer.id)) return previous;
    const context={version:1,customerId:stableId,localCustomerId:customer.id||null,sharedCustomerId:customer.sharedId||null,customerName:customer.name,workflowId:crypto.randomUUID(),prefix:key};
    localStorage.setItem('simaxWorkflow:'+key,JSON.stringify(context));
    return context;
  }
  function open(){
    if(!db) db=new Promise((resolve,reject)=>{
      const request=indexedDB.open('simax-workflow-drafts',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    return db;
  }
  async function transact(mode,callback){
    const database=await open();
    return new Promise((resolve,reject)=>{
      const transaction=database.transaction('drafts',mode);
      const request=callback(transaction.objectStore('drafts'));
      transaction.oncomplete=()=>resolve(request?.result);
      transaction.onerror=transaction.onabort=()=>reject(transaction.error||new Error('草稿存取失败'));
    });
  }
  const draftKey=(context,step)=>[context.prefix,context.workflowId,step].join('/');
  const load=(context,step)=>transact('readonly',store=>store.get(draftKey(context,step)));
  const save=(context,step,draft)=>transact('readwrite',store=>store.put(draft,draftKey(context,step)));
  async function end(){
    const key=scope();
    if(!key) return;
    localStorage.removeItem('simaxWorkflow:'+key);
    await transact('readwrite',store=>store.delete(IDBKeyRange.bound(key+'/',key+'/\uffff')));
  }
  function related(rows,context,legacyCustomer){
    return !context?rows:rows.filter(row=>
      (!row.customerId||row.customerId===context.customerId)&&
      (row.workflowId?row.workflowId===context.workflowId:
        row.customerId?row.customerId===context.customerId:legacyCustomer(row)===context.customerName));
  }
  async function saveIfUnchanged(context,step,draft,baseline){
    const database=await open();
    return new Promise((resolve,reject)=>{
      const transaction=database.transaction('drafts','readwrite');
      const store=transaction.objectStore('drafts'), key=draftKey(context,step);
      const read=store.get(key);
      let conflict=false;
      read.onsuccess=()=>{
        if(JSON.stringify(read.result)!==baseline){conflict=true;return;}
        store.put(draft,key);
      };
      transaction.oncomplete=()=>resolve(!conflict);
      transaction.onabort=transaction.onerror=()=>reject(transaction.error||new Error('草稿写入失败'));
    });
  }
  async function connect(step,{capture,restore,initialize,status,watch}){
    const context=active();
    if(!context) return;
    const message=label=>{status.hidden=false;status.textContent=context.customerName+' · '+label;};
    let queued=false,timer,pending,baseline;
    async function flush(){
      clearTimeout(timer);
      if(!queued) return pending;
      queued=false;
      if(active()?.workflowId!==context.workflowId){message('当前业务已切换，草稿未覆盖');return false;}
      const snapshot=structuredClone(capture());
      pending=Promise.resolve(pending).then(async()=>{
        if(!await saveIfUnchanged(context,step,snapshot,baseline)){
          message('草稿已在其他标签页更新，请保留本页内容并重新打开核对');
          return false;
        }
        baseline=JSON.stringify(snapshot);
        if(!queued) message('草稿已保留');
        return true;
      }).catch(()=>{
        queued=true;
        message('草稿保存失败，请在离开前重试');
        return false;
      });
      return pending;
    }
    function queue(){
      queued=true;clearTimeout(timer);timer=setTimeout(flush,400);
    }
    try {
      const draft=await load(context,step);
      baseline=JSON.stringify(draft);
      if(draft) restore(draft);else initialize(context);
      message(draft?'已恢复草稿':'当前业务');
      for(const event of ['input','change','click']) watch.addEventListener(event,()=>queueMicrotask(queue));
      window.addEventListener('pagehide',flush);
      document.addEventListener('click',async event=>{
        const link=event.target.closest('a[href]');
        if(!pending&&!queued||!link||event.defaultPrevented||event.ctrlKey||event.metaKey||link.target||link.hasAttribute('download')) return;
        const href=new URL(link.href,location.href);
        if(href.origin!==location.origin||href.pathname===location.pathname) return;
        event.preventDefault();
        if(await flush()!==false) location.assign(href.href);
      });
      return {queue,flush};
    }catch(error){message('草稿恢复失败：'+error.message);}
  }
  window.SimaxWorkflow={active,activate,load,save,end,related,connect};
})();
