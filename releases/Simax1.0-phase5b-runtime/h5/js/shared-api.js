(function(root){
  'use strict';
  async function request(path,{method='GET',data,key,signal}={}){
    const headers={};
    if(data!==undefined) headers['Content-Type']='application/json';
    if(key) headers['Idempotency-Key']=key;
    const response=await fetch('/api/'+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),credentials:'same-origin',signal});
    const result=await response.json().catch(()=>{throw Object.assign(new Error('共享服务未启用或未返回 JSON'),{status:response.status});});
    if(!response.ok) throw Object.assign(new Error(result.error||'共享服务请求失败'),{status:response.status,code:result.code,details:result.details});
    return result;
  }
  const id=encodeURIComponent;
  root.SimaxShared={request,id};
})(window);
