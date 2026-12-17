/* Shared surveys / quotes / proposals. Formal records use IDs + versions; local drafts stay local. */
(function(root){
  'use strict';
  const kinds=Object.freeze({surveys:'survey',quotes:'quote',proposals:'plan'});
  let generation=0,sessionId='';
  const caches={surveys:[],quotes:[],proposals:[]};

  function currentSession(){
    const account=root.SIMAX_AUTH?.current?.();
    return account?String(account.id||'')+'/'+String(account.sharedTenant||account.tenant||''):'';
  }
  function reset(){
    generation++;
    caches.surveys=[];caches.quotes=[];caches.proposals=[];
    sessionId='';
  }
  function request(...args){ return root.SimaxShared.request(...args); }

  function sharedSurveyId(row){
    if(!row) return '';
    if(row.sharedId) return row.sharedId;
    if(row.shared) return row.id||'';
    return '';
  }
  function openedVersion(row){
    const value=row?.sharedVersion??row?.baseVersion??row?.openedVersion??row?.version;
    return Number.isInteger(value)?value:null;
  }

  function surveyPayload(saved,context){
    const meta=saved.meta||{};
    const photoFiles=Array.isArray(saved.photoFiles)?saved.photoFiles:[];
    return {
      customerId:context?.customerId||saved.customerId,
      serviceUnitId:meta.serviceUnitId||saved.serviceUnitId||null,
      sourceId:saved.id,
      name:meta.cust||'',
      date:meta.date||'',
      inspectorId:meta.inspectorId||null,
      inspectorName:meta.insp||'',
      inspectorRole:meta.inspectorRole||'',
      siteType:meta.site||'',
      areaSqm:meta.sqm||'',
      addr:meta.addr||'',
      escort:meta.escort||'',
      areas:saved.areas||[],
      devices:saved.devices||[],
      records:saved.records||{},
      custom:saved.custom||[],
      followups:saved.followups||[],
      quicks:(saved.quicks||[]).map(({photos,...rest})=>rest),
      meta:{...meta},
      photoCount:photoFiles.length||saved.photoCount||0,
      photoFiles,
      signatures:Array.isArray(saved.signatures)?saved.signatures.map(item=>({
        role:item.role,name:item.name||'',at:item.at||null,fileId:item.fileId,
      })).filter(item=>item.fileId):[],
      reportFileId:saved.reportFileId||null,
      status:'formal',
    };
  }
  function quotePayload(saved,context){
    const selected=saved.selectedSurvey||saved.data?.selectedSurvey||null;
    const sharedId=sharedSurveyId(selected)||(saved.surveyId&&saved.surveyVersion!=null?saved.surveyId:'')||'';
    const freq=saved.freq==null||saved.freq===''?null:Number(saved.freq);
    return {
      customerId:context?.customerId||saved.customerId,
      serviceUnitId:saved.serviceUnitId||null,
      sourceId:saved.id,
      name:saved.proj||'',
      proj:saved.proj||'',
      city:saved.city||'',
      area:saved.area||0,
      freq:Number.isFinite(freq)?freq:saved.freq,
      pts:saved.pts||0,
      site:saved.site||'',
      cost:saved.cost,dead:saved.dead,fair:saved.fair,best:saved.best,finalP:saved.finalP,target:saved.target,
      pcu:saved.pcu,data:saved.data||null,
      surveyId:sharedId||null,
      surveyVersion:sharedId?(selected?.surveyVersion??saved.surveyVersion??null):null,
      formalReady:saved.formalReady!==false,
      freqBlockers:saved.freqBlockers||[],
      pdfFileId:saved.pdfFileId||null,
      status:saved.status==='draft-blocked'||saved.status==='draft'?'draft':'formal',
    };
  }
  function planPayload(saved,context,refs={}){
    const survey=refs.survey||saved.survey||null;
    const quote=refs.quote||saved.quote||null;
    return {
      customerId:context?.customerId||saved.customerId,
      serviceUnitId:saved.meta?.serviceUnitId||saved.serviceUnitId||null,
      sourceId:saved.id,
      name:saved.meta?.cust||'',
      no:saved.no||'',
      meta:saved.meta||{},
      html:saved.html||'',
      surveyId:sharedSurveyId(survey)||saved.surveyId||null,
      surveyVersion:survey?.sharedVersion??survey?.surveyVersion??saved.surveyVersion??null,
      quoteId:quote?.sharedId||(quote?.shared?quote.id:null)||saved.quoteId||null,
      quoteVersion:quote?.sharedVersion??quote?.quoteVersion??saved.quoteVersion??null,
      pdfFileId:saved.pdfFileId||null,
      status:'formal',
    };
  }

  function toLocalSurvey(row){
    const meta=row.meta||{cust:row.name,date:row.date,site:row.siteType,sqm:row.areaSqm,addr:row.addr,
      insp:row.inspectorName,inspectorId:row.inspectorId,inspectorRole:row.inspectorRole,
      serviceUnitId:row.serviceUnitId,escort:row.escort};
    return {
      id:row.sourceId||row.id,sharedId:row.id,sharedVersion:row.version,shared:true,source:'shared',
      customerId:row.customerId,time:row.updatedAt||row.createdAt||'',
      meta,records:row.records||{},custom:row.custom||[],photos:{},devices:row.devices||[],
      areas:row.areas||[],quicks:row.quicks||[],followups:row.followups||[],
      photoFiles:row.photoFiles||[],photoCount:row.photoCount||0,
      signatures:row.signatures||[],
      reportFileId:row.reportFileId||null,reportFileDigest:row.reportFileDigest||null,
      status:row.status||'formal',
    };
  }
  function toLocalQuote(row){
    return {
      id:row.sourceId||row.id,sharedId:row.id,sharedVersion:row.version,shared:true,source:'shared',
      customerId:row.customerId,time:row.updatedAt||'',proj:row.proj||row.name,city:row.city,area:row.area,
      freq:row.freq,pts:row.pts,site:row.site,cost:row.cost,dead:row.dead,fair:row.fair,best:row.best,
      finalP:row.finalP,target:row.target,pcu:row.pcu,data:row.data||null,
      surveyId:row.surveyId||'',surveyVersion:row.surveyVersion??null,
      formalReady:row.formalReady!==false,status:row.status||'ok',freqBlockers:row.freqBlockers||[],
      pdfFileId:row.pdfFileId||null,pdfFileDigest:row.pdfFileDigest||null,
    };
  }
  function toLocalPlan(row){
    return {
      id:row.sourceId||row.id,sharedId:row.id,sharedVersion:row.version,shared:true,source:'shared',
      customerId:row.customerId,time:row.updatedAt||'',meta:row.meta||{cust:row.name},no:row.no,html:row.html||'',
      surveyId:row.surveyId,surveyVersion:row.surveyVersion,quoteId:row.quoteId,quoteVersion:row.quoteVersion,
      pdfFileId:row.pdfFileId||null,pdfFileDigest:row.pdfFileDigest||null,status:row.status||'formal',
    };
  }

  async function list(kind,customerId,options={}){
    const sess=currentSession();
    const gen=generation;
    const params=new URLSearchParams();
    if(customerId) params.set('customerId',customerId);
    if(options.status) params.set('status',options.status);
    const query=params.toString()?'?'+params.toString():'';
    const rows=await request(kind+query);
    if(gen!==generation||currentSession()!==sess) return [];
    const list=Array.isArray(rows)?rows:[];
    if(caches[kind]) caches[kind]=list;
    return list;
  }
  async function get(kind,id,version){
    const q=version!=null&&version!==''?'?version='+encodeURIComponent(version):'';
    return request(kind+'/'+encodeURIComponent(id)+q);
  }
  async function history(kind,id){
    return request(kind+'/'+encodeURIComponent(id)+'/history');
  }

  function conflictMessage(error){
    if(!error) return '';
    if(error.status===409&&(error.code==='VERSION_CONFLICT'||error.message==='记录版本已更新'))
      return '其他员工已保存该记录的新版本。您在本页的编辑内容仍然保留，未覆盖对方修改。请选择重新加载最新版本、查看差异后合并，或确认后再提交。';
    if(error.code==='UPSTREAM_CHAIN_MISMATCH'){
      const details=error.details?('\n不一致：'+JSON.stringify(error.details)):'';
      return (error.message||'上游业务链版本不一致')+details+'\n请重新选择来源或重新编制，未确认前不能正式保存。';
    }
    if(error.code==='UPSTREAM_VERSION_REQUIRED')
      return (error.message||'须提交有效上游版本号')+'。不能自动使用最新版本。';
    if(error.code==='UPSTREAM_NOT_FORMAL')
      return error.message||'草稿或待核对记录不能作为正式来源。';
    return error.message||String(error);
  }

  async function publish(kind,sourceId,data,options={}){
    if(!sourceId) throw new Error('正式记录缺少本地业务 ID');
    const rows=await request(kind);
    const existing=rows.find(row=>row.sourceId===sourceId);
    const key=String(sourceId).replace(/[^-\w]/g,'').slice(0,80)||crypto.randomUUID();
    if(existing){
      if(existing.status==='formal'&&data.status==='draft') return existing;
      const version=Number.isInteger(options.baseVersion)?options.baseVersion
        :(Number.isInteger(data.version)?data.version:openedVersion(options.opened));
      if(!Number.isInteger(version))
        throw Object.assign(new Error('正式提交须使用打开记录时的版本号，不能在保存前改用最新版本'),{status:400,code:'VERSION_REQUIRED'});
      return request(kind+'/'+encodeURIComponent(existing.id),{method:'PUT',data:{...data,version,sourceId}});
    }
    try{
      return await request(kind,{method:'POST',data:{...data,sourceId},key});
    }catch(error){
      if(error.status===409&&error.message==='记录已存在'){
        throw Object.assign(new Error('共享记录已存在，请按打开时的版本重新提交，不能自动改为新增'),{status:409,code:'RECORD_EXISTS',cause:error});
      }
      throw error;
    }
  }

  async function readAsBase64(blob){
    return new Promise((resolve,reject)=>{
      const read=new FileReader();
      read.onload=()=>resolve(String(read.result).split(',')[1]);
      read.onerror=()=>reject(read.error);
      read.readAsDataURL(blob);
    });
  }
  async function uploadPdf(customerId,blob){
    const base64=await readAsBase64(blob);
    return request('files',{method:'POST',data:{customerId,type:'application/pdf',base64}});
  }
  async function uploadImage(customerId,blob,type){
    const mime=type||blob.type||'image/jpeg';
    if(!['image/jpeg','image/png'].includes(mime)) throw new Error('仅支持 JPEG/PNG 勘察照片');
    const base64=await readAsBase64(blob);
    return request('files',{method:'POST',data:{customerId,type:mime,base64}});
  }
  async function uploadSurveyPhotos(customerId,photoStore,meta={}){
    const photoFiles=[];
    for(const [itemId,urls] of Object.entries(photoStore||{})){
      const list=Array.isArray(urls)?urls:urls?[urls]:[];
      for(let i=0;i<list.length;i++){
        const url=list[i];
        if(typeof url!=='string'||!url) continue;
        if(url.startsWith('data:')){
          const match=url.match(/^data:(image\/(?:jpeg|png));base64,(.+)$/i);
          if(!match) throw new Error('勘察照片须为 JPEG 或 PNG');
          const bytes=Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0));
          const type=match[1].toLowerCase();
          const blob=new Blob([bytes],{type});
          const file=await uploadImage(customerId,blob,type);
          photoFiles.push({
            fileId:file.id,itemId,index:i,area:meta.area||null,
            takenAt:new Date().toISOString(),takenBy:meta.takenBy||null,note:meta.note||'',
          });
        }else if(/^[0-9a-f-]{8,}$/i.test(url)||url.fileId){
          photoFiles.push({fileId:url.fileId||url,itemId,index:i});
        }
      }
    }
    return photoFiles;
  }
  async function uploadSurveySignatures(customerId,signatures){
    const saved=[];
    for(const item of signatures||[]){
      if(!item) continue;
      if(item.fileId&&!item.data){saved.push({role:item.role,name:item.name||'',at:item.at||null,fileId:item.fileId});continue;}
      if(!item.data) continue;
      const match=String(item.data).match(/^data:(image\/(?:jpeg|png));base64,(.+)$/i);
      if(!match) throw new Error('签名图片须为 PNG 或 JPEG');
      const bytes=Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0));
      const file=await uploadImage(customerId,new Blob([bytes],{type:match[1].toLowerCase()}),match[1].toLowerCase());
      saved.push({role:item.role,name:item.name||'',at:item.at||null,fileId:file.id,data:item.data});
    }
    return saved;
  }
  async function hydrateSignatures(row){
    const out=[];
    for(const item of row.signatures||[]){
      if(!item?.fileId) continue;
      try{
        const blob=await fileBlob(item.fileId);
        const data=await new Promise((resolve,reject)=>{
          const read=new FileReader();
          read.onload=()=>resolve(String(read.result));
          read.onerror=()=>reject(read.error);
          read.readAsDataURL(blob);
        });
        out.push({...item,data});
      }catch{out.push({...item});}
    }
    return out;
  }
  async function attachFile(kind,record,fileId,field){
    if(!record?.id||!fileId) return record;
    return request(kind+'/'+encodeURIComponent(record.id)+'/files',{
      method:'POST',data:{fileId,field:field||(kind==='surveys'?'reportFileId':'pdfFileId')},
    });
  }
  async function fileBlob(fileId){
    const response=await fetch('/api/files/'+encodeURIComponent(fileId)+'?inline=1',{credentials:'same-origin'});
    if(!response.ok) throw Object.assign(new Error('无法读取附件'),{status:response.status});
    return response.blob();
  }
  async function hydratePhotos(row){
    const photos={};
    for(const item of row.photoFiles||[]){
      if(!item?.fileId) continue;
      try{
        const blob=await fileBlob(item.fileId);
        const dataUrl=await new Promise((resolve,reject)=>{
          const read=new FileReader();
          read.onload=()=>resolve(String(read.result));
          read.onerror=()=>reject(read.error);
          read.readAsDataURL(blob);
        });
        const key=item.itemId||'photo';
        photos[key]=photos[key]||[];
        photos[key][item.index??photos[key].length]=dataUrl;
      }catch{}
    }
    return photos;
  }

  root.SimaxRecords={
    kinds,reset,list,get,history,publish,attachFile,uploadPdf,uploadImage,uploadSurveyPhotos,
    hydratePhotos,hydrateSignatures,fileBlob,conflictMessage,surveyPayload,quotePayload,planPayload,
    uploadSurveySignatures,
    toLocalSurvey,toLocalQuote,toLocalPlan,sharedSurveyId,openedVersion,
  };
})(window);
