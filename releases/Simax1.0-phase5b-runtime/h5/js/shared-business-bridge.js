/* Publish formal records from the existing desktop workflow using their stable local identity. */
(function(root){
  'use strict';
  const request=(...args)=>root.SimaxShared.request(...args);
  async function available(){
    const status=await request('status').catch(error=>{if(error.status===404)return {shared:false};throw error;});
    return !!status.shared;
  }
  function canAction(account,module,action){
    if(!account)return false;
    if(account.role==='admin')return true;
    return !!account.modulePermissions?.includes(module)&&!!account.actionPermissions?.[module]?.includes(action);
  }
  async function requireAction(module,action){
    const account=await request('me');
    if(!canAction(account,module,action))
      throw Object.assign(new Error('当前账号没有此业务操作权限'),{status:403,code:'FORBIDDEN'});
    return account;
  }
  function signedShared(row){
    return !!(row&&(row.contractVersionId||row.signedFileId||row.effectiveAt));
  }
  async function publish(kind,sourceId,data,match){
    if(!sourceId) throw new Error('正式记录缺少业务 ID');
    const rows=await request(kind);
    const exact=rows.filter(row=>row.sourceId===sourceId);
    const candidates=exact.length?exact:rows.filter(row=>match?.(row));
    if(candidates.length>1)throw new Error('发现多条共享记录，须核对归属');
    const existing=candidates[0];
    if(existing){
      if(existing.status==='done') return existing;
      if(kind==='contracts'&&signedShared(existing)&&!data.signedFileId) return existing;
      if(Object.entries(data).every(([key,value])=>JSON.stringify(existing[key])===JSON.stringify(value))&&existing.sourceId===sourceId)return existing;
      return request(kind+'/'+encodeURIComponent(existing.id),{method:'PUT',data:{...existing,...data,sourceId,version:existing.version}});
    }
    const recordId='pco-'+(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(kind+'\0'+sourceId))
      .then(value=>Array.from(new Uint8Array(value),n=>n.toString(16).padStart(2,'0')).join('')));
    try{
      return await request(kind+'/'+recordId,{method:'POST',data:{...data,sourceId},key:recordId.slice(0,80)});
    }catch(error){
      if(error.status===409&&error.message==='记录已存在'){
        const stored=await request(kind+'/'+encodeURIComponent(recordId)).catch(()=>null);
        if(stored) return stored;
      }
      throw error;
    }
  }
  async function customer(record){
    if(record?.sharedId)return request('customers/'+encodeURIComponent(record.sharedId));
    await requireAction('customers','create');
    const {id,version,sharedId,sharedVersion,updatedAt,createdBy,createdAt,updatedBy,...fields}=record;
    const rows=await request('customers');
    if(rows.some(row=>row.name===fields.name&&row.id!==sharedId&&row.sourceId!==id))
      throw new Error('共享库已有同名客户，请在数据管理中核对后关联');
    return publish('customers',id,fields,row=>row.id===sharedId);
  }
  function partySnapshot(side,meta,verify){
    const info=verify?.[side]||{};
    return {
      name:info.name||(side==='A'?meta.aContact:meta.bContact)||'',
      idOk:!!info.idOk,faceOk:!!info.faceOk,at:info.at||null,
      idNoMasked:info.idNo?String(info.idNo).replace(/^(.{4}).+(.{4})$/,'$1********$2'):'',
    };
  }
  function contractPayload(record,client,archive={}){
    const m=record.meta||{};
    const devices=Array.isArray(record.devices)?record.devices.map(device=>{
      const {photo,image,base64,...rest}=device||{};
      return rest;
    }):[];
    const drugs=Array.isArray(record.drugs)?record.drugs.map(drug=>{
      const {photo,image,base64,...rest}=drug||{};
      return rest;
    }):[];
    return {
      customerId:client.id,
      name:m.cNo,no:m.cNo,place:m.cPlace,signDate:m.cSignDate,
      start:m.cStart,end:m.cEnd,scope:m.cArea,areaSqm:m.cSqm,
      method:m.cMethod,standard:m.cStd,strict:m.cStrict,
      freq:m.cFreq,freqNote:m.cFreqNote,feeYear:m.cFeeYear,tax:m.cTax,
      payCycle:m.cPayCycle,payMethod:m.cPayMethod,sos:m.cSos,penalty:m.cPenalty,
      termDays:m.cTermDays,termUnit:m.cTermUnit,
      serviceUnitId:record.serviceUnitId||null,
      serviceUnitVersion:Number.isInteger(record.serviceUnitVersion)?record.serviceUnitVersion:null,
      serviceUnitName:m.bName||null,
      serviceUnitNameSnapshot:m.bName||null,
      serviceUnitLicenseSnapshot:m.bLicense||null,
      serviceUnitAddrSnapshot:m.bAddr||null,
      serviceUnitContactSnapshot:m.bContact||null,
      serviceUnitPhoneSnapshot:m.bPhone||null,
      partyA:{name:m.aName,addr:m.aAddr,contact:m.aContact,phone:m.aPhone,dept:m.aDept},
      partyB:{name:m.bName,addr:m.bAddr,contact:m.bContact,phone:m.bPhone,license:m.bLicense},
      pests:record.pests||[],drugs,devices,
      thresholds:record.thresholds||[],thBase:record.thBase||'',thAudit:record.thAudit||'',
      signMode:archive.signMode||record.signMode||'',
      signConfirm:{A:partySnapshot('A',m,record.verify),B:partySnapshot('B',m,record.verify)},
      verify:{A:partySnapshot('A',m,record.verify),B:partySnapshot('B',m,record.verify)},
      consent:!!record.consent,consentAt:record.consentAt||'',
      surveyId:record.surveyId||null,surveyVersion:record.surveyVersion??null,
      quoteId:record.quoteId||null,quoteVersion:record.quoteVersion??null,
      proposalId:record.proposalId||null,proposalVersion:record.proposalVersion??null,
      siteType:record.siteType||'',surveyAreas:record.surveyAreas||[],
      signedFileId:archive.signedFileId,signedFilename:archive.signedFilename,
      ...archive,
    };
  }
  async function contract(record,localCustomer,archive={}){
    const sealing=!!archive.signedFileId;
    await requireAction('contract',sealing?'submit':'view');
    const sharedId=localCustomer?.sharedId||(root.SimaxPartyAdapter?.ready?.()?localCustomer?.id:null);
    const client=sharedId
      ?await request('customers/'+encodeURIComponent(sharedId))
      :await customer(localCustomer);
    const m=record.meta||{};
    const sourceId=JSON.stringify([client.id,m.cNo]);
    const rows=await request('contracts');
    const existing=rows.find(row=>row.sourceId===sourceId)
      ||rows.find(row=>row.customerId===client.id&&(row.no||row.name)===m.cNo);
    if(existing&&signedShared(existing)&&!sealing)return existing;
    if(!sealing&&!existing)throw new Error('请先从原合同页面完成正式归档');
    if(sealing)await requireAction('contract','submit');
    const data=contractPayload(record,client,archive);
    return publish('contracts',sourceId,data,row=>row.customerId===client.id&&(row.no||row.name)===m.cNo);
  }
  async function plan(customerName,contractNo,orders,customerId,contractId,contractVersionId){
    await requireAction('workorder','create');
    if(!customerId)throw new Error('请使用共享客户 ID 生成工单，不能仅凭客户名称');
    if(!contractId)throw new Error('请使用共享合同 ID 生成工单，不能仅凭合同编号反查');
    const clients=(await request('customers')).filter(row=>row.id===customerId);
    if(clients.length!==1)throw new Error('找不到已授权的共享客户');
    const agreement=await request('contracts/'+encodeURIComponent(contractId));
    if(!agreement||agreement.customerId!==clients[0].id)
      throw new Error('合同不属于当前客户，或当前账号无权访问该合同');
    if(contractVersionId&&agreement.contractVersionId&&String(agreement.contractVersionId)!==String(contractVersionId))
      throw new Error('合同版本身份与当前选择不一致，请重新选择合同后再发布工单');
    /* 合同编号仅作展示核对线索，不作正式身份匹配；编号变化不阻断已选定的合同 ID */
    for(const order of orders){
      const workorderId=order.workorderId||order.sharedId||null;
      const payload={contractId:agreement.id,no:order.no,name:order.no,date:order.date,sequence:order.idx};
      let saved=null;
      if(workorderId){
        const existing=await request('workorders/'+encodeURIComponent(workorderId)).catch(error=>{
          if(error.status===404)return null; throw error;
        });
        if(existing){
          if(existing.contractId!==agreement.id)throw new Error('工单 '+order.no+' 不属于当前合同');
          if(existing.status==='done'||existing.status==='in-progress'||existing.status==='saved'){
            order.workorderId=existing.id;order.sharedId=existing.id;continue;
          }
          saved=await request('workorders/'+encodeURIComponent(workorderId),{
            method:'PUT',data:{...existing,...payload,version:existing.version}
          });
        }
      }
      if(!saved) saved=await publish('workorders',JSON.stringify([agreement.id,order.no]),payload,
        row=>row.contractId===agreement.id&&(row.no||row.name)===order.no);
      if(saved?.id){order.workorderId=saved.id;order.sharedId=saved.id;}
    }
    return agreement;
  }
  async function uploadFile(customerId,blob){
    const base64=await new Promise((resolve,reject)=>{
      const read=new FileReader();
      read.onload=()=>resolve(String(read.result).split(',')[1]);read.onerror=()=>reject(read.error);
      read.readAsDataURL(blob);
    });
    return request('files',{method:'POST',data:{customerId,type:blob.type,base64}});
  }
  root.SimaxSharedBridge={available,requireAction,canAction,publish,customer,contract,plan,uploadFile};
})(window);
