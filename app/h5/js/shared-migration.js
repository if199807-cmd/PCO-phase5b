(function(root){
  'use strict';
  const safeKey=key=>/^pco_[a-z0-9_]+(?:[:\w-]*)$/i.test(key)&&
    !/auth|users?|sess|tenant|accounts|cloud/i.test(key);
  async function exportBackup(){
    const records=[];
    for(let index=0;index<localStorage.length;index++){
      const source=localStorage.key(index);
      if(!safeKey(source)) continue;
      const raw=localStorage.getItem(source);
      try{records.push({source,data:JSON.parse(raw)});}catch{records.push({source,data:raw});}
    }
    // This API is available on current Chromium and Firefox. Do not create a missing database.
    const names=typeof indexedDB.databases==='function'?await indexedDB.databases():[];
    const archive=[];
    if(names.some(item=>item.name==='simax-service-archive')){
      const data=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('simax-service-archive');
        req.onerror=()=>reject(req.error);req.onsuccess=()=>{
          const db=req.result,tx=db.transaction('archive','readonly'),rows=tx.objectStore('archive').getAll();
          tx.oncomplete=()=>{db.close();resolve(rows.result);};
          tx.onabort=()=>{db.close();reject(tx.error);};
        };
      });
      async function encode(item){
        const {pdf,versions,...rest}=item;
        const original=pdf instanceof Blob?await new Promise((resolve,reject)=>{
          const read=new FileReader();read.onload=()=>resolve(read.result);read.onerror=()=>reject(read.error);read.readAsDataURL(pdf);
        }):null;
        return {...rest,pdf:original,versions:await Promise.all((versions||[]).map(encode))};
      }
      archive.push(...await Promise.all(data.map(encode)));
    }
    const output=new Blob([JSON.stringify({format:1,records,archive,exportedAt:new Date().toISOString()})],{type:'application/json'});
    const link=document.createElement('a'),url=URL.createObjectURL(output);
    link.href=url;link.download='Simax-legacy-backup.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
    return {records:records.length,archive:archive.length};
  }
  async function preview(){
    return root.SimaxShared.request('legacy-import-preview');
  }
  async function guard(){
    return root.SimaxShared.request('legacy-import-guard',{method:'POST',data:{}});
  }
  async function commit(backupId){
    return root.SimaxShared.request('legacy-import-commit',{method:'POST',data:{backupId}});
  }
  async function stage(file){
    const value=JSON.parse(await file.text());
    if(!value||Array.isArray(value)||typeof value!=='object')throw new Error('备份格式不正确');
    let records;
    if(value.format===1&&Array.isArray(value.records)&&(!value.archive||Array.isArray(value.archive))){
      records=[...value.records,...(value.archive||[]).map(data=>({source:'pco_service_archive_export',data}))];
    }else if(value.__meta?.version===1&&typeof value.__meta.app==='string'&&value.__meta.app.includes('Simax')){
      records=Object.entries(value).filter(([source])=>safeKey(source)).map(([source,data])=>({source,data}));
    }else throw new Error('备份格式不正确');
    if(records.some(item=>!item||typeof item.source!=='string'||!safeKey(item.source)))throw new Error('备份包含不支持的数据项');
    const results={staged:0,duplicates:0};
    for(const item of records){
      const result=await root.SimaxShared.request('legacy-import',{method:'POST',data:{records:[item]}});
      results.staged+=result.staged;results.duplicates+=result.duplicates;
    }
    return results;
  }
  root.SimaxMigration={exportBackup,stage,preview,guard,commit};
})(window);
