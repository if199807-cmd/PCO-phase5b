import {normalizeDefenseLine} from './inspection-context.mjs';

const operationalKeys=new Set(['savedAt','sharedSavedAt','updatedAt','sharedId','sharedVersion','sharedCustomerId','fromHistory','projectId','publishedFingerprint']);
const stable=value=>{
  if(Array.isArray(value))return value.map(stable);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
  return value;
};
const serialized=value=>JSON.stringify(stable(value));
function content(document){
  return Object.fromEntries(Object.entries(document||{}).filter(([key])=>!operationalKeys.has(key)));
}
export const usableFacility=asset=>asset&&asset.active!==false&&!['inactive','retired'].includes(asset.status);

export function drawingLifecycle({storage,get,all,run,hash,parse,row,requireRow,fileFor,audit,fail,transaction,writeEntity,filesPinned=()=>false}){
  function assertDefenseLine(value){
    const line=normalizeDefenseLine(value);
    if(line===undefined||line===null)fail(400,'防线取值无效');
    return line;
  }
  function pointDefenseLine(point,old){
    if(point&&Object.hasOwn(point,'defenseLine'))return assertDefenseLine(point.defenseLine);
    if(old&&Object.hasOwn(old,'defenseLine')){
      const line=normalizeDefenseLine(old.defenseLine);
      if(line===null)fail(400,'防线取值无效');
      return line;
    }
    return undefined;
  }
  function keyed(u,key,operation,snapshot,mutate){
    if(key!==undefined&&(typeof key!=='string'||!/^[-\w]{8,100}$/.test(key)))fail(400,'无效的幂等请求标识');
    const digest=hash(serialized([operation,snapshot]));
    return transaction(()=>{
      const prior=key&&get('SELECT digest,data FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,key);
      if(prior){
        if(prior.digest!==digest)fail(409,'幂等标识已用于其他内容');
        return {...JSON.parse(prior.data),replayed:true};
      }
      const value=mutate();
      if(key)run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,key,digest,JSON.stringify(value));
      return value;
    });
  }
  const deleted=(u,id)=>!!get('SELECT 1 FROM drawing_deletions WHERE tenant=? AND drawing=?',u.tenant,id);
  const drawingAssets=(u,drawing)=>all("SELECT * FROM entities WHERE tenant=? AND kind='facilities' AND json_extract(data,'$.drawingId')=?",u.tenant,drawing);
  function relatedTasks(u,ids){
    if(!ids.length)return [];
    return all(`SELECT t.facility,t.workorder,t.snapshot,i.version,e.version AS orderVersion,e.data AS orderData
      FROM tasks t JOIN json_each(?) ids ON t.facility=ids.value
      LEFT JOIN inspections i ON i.tenant=t.tenant AND i.workorder=t.workorder AND i.facility=t.facility
      LEFT JOIN entities e ON e.tenant=t.tenant AND e.kind='workorders' AND e.id=t.workorder
      WHERE t.tenant=? ORDER BY t.workorder,t.facility`,JSON.stringify(ids),u.tenant).map(task=>({
      ...task,completed:!!task.orderData&&JSON.parse(task.orderData).status==='done'
    }));
  }
  function references(u,ids,kind,excludeId=''){
    if(!ids.length)return [];
    const values=JSON.stringify(ids);
    return all(`SELECT e.id,e.kind,e.version FROM entities e
        WHERE e.tenant=? AND NOT(e.kind='drawings' AND e.id=?)
        AND (? IS NULL OR e.kind=?) AND EXISTS (
          SELECT 1 FROM json_tree(e.data) j JOIN json_each(?) ids ON j.type='text' AND j.atom=ids.value)
        ORDER BY e.kind,e.id`,u.tenant,excludeId,kind,kind,values);
  }
  function revisionReferences(u,ids){
    if(!ids.length)return [];
    return all(`SELECT r.kind,r.object,r.version FROM revisions r WHERE r.tenant=? AND EXISTS(
      SELECT 1 FROM json_tree(r.data) j JOIN json_each(?) ids ON j.type='text' AND j.atom=ids.value)
      ORDER BY r.kind,r.object,r.version`,u.tenant,JSON.stringify(ids));
  }
  function legacyServiceReferences(u,assets,customer){
    const codes=assets.map(asset=>asset.code||asset.name).filter(Boolean);
    if(!codes.length)return false;
    return !!get(`SELECT 1 FROM entities e JOIN json_each(e.data,'$.details.devices') d
      JOIN json_each(?) c ON c.value=COALESCE(json_extract(d.value,'$.code'),json_extract(d.value,'$.facilityCode'))
      WHERE e.tenant=? AND e.kind='service-record' AND e.customer=? AND COALESCE(json_extract(d.value,'$.sharedFacility'),'')=''
      LIMIT 1`,JSON.stringify(codes),u.tenant,customer);
  }
  function facilityReferenced(u,asset,drawing){
    return relatedTasks(u,[asset.id]).some(task=>task.version||task.completed)||
      !!get("SELECT 1 FROM revisions WHERE tenant=? AND kind='facility' AND object=? LIMIT 1",u.tenant,asset.id)||
      references(u,[asset.id],null,drawing).length>0||revisionReferences(u,[asset.id]).length>0||
      legacyServiceReferences(u,[asset],asset.customerId);
  }
  function publish(u,id,data,key,checkOnly=false){
    if(!/^[-\w]{1,100}$/.test(id)||!data.document||typeof data.document!=='object'||Array.isArray(data.document)||!Array.isArray(data.points)||data.points.length>10000)
      fail(400,'图纸或点位格式无效');
    const seen=new Set();
    for(const point of data.points){
      if(!point||typeof point.id!=='string'||!point.id.trim()||!String(point.code||'').trim()||seen.has(point.id))
        fail(400,'点位必须具备不重复的稳定 ID 和有效编号');
      seen.add(point.id);
    }
    if(Array.isArray(data.document.points)){
      const documentIds=new Set(data.document.points.map(point=>point?.id));
      if(documentIds.size!==data.document.points.length||documentIds.size!==seen.size||[...seen].some(point=>!documentIds.has(point)))
        fail(400,'图纸点位与同步清单不一致');
    }
    const fields={customerId:data.customerId,name:String(data.name||id).trim(),document:content(data.document),site:data.site,building:data.building,floor:data.floor};
    if(!fields.name)fail(400,'图纸名称不能为空');
    return keyed(u,key,'drawings.publish:'+id,{fields,points:data.points,version:data.version,force:!!data.force,
      taskAdjustment:data.taskAdjustment},()=>{
      if(deleted(u,id))fail(410,'图纸已删除，请新建或另存为');
      const previous=parse(row(u,'drawings',id));
      if(previous?.status==='archived')fail(409,'图纸已归档，仅可查看或另存为');
      if(previous&&previous.customerId!==data.customerId)fail(409,'图纸客户不能更改');
      if(previous&&(previous.version!==data.version)||!previous&&data.version!=null&&data.version!==0)
        fail(409,'图纸版本已更新，请重新打开后再保存');
      const existing=drawingAssets(u,id).map(parse);
      const byPoint=new Map();
      for(const asset of existing){
        if(asset.customerId!==data.customerId||typeof asset.pointId!=='string'||byPoint.has(asset.pointId))
          fail(409,'图纸存在待核对的旧设施绑定，请先核对设施身份');
        byPoint.set(asset.pointId,asset);
      }
      const removedAssets=existing.filter(asset=>!seen.has(asset.pointId)&&asset.status!=='retired');
      const affected=relatedTasks(u,removedAssets.map(asset=>asset.id)).filter(task=>!task.version&&!task.completed);
      const taskToken=affected.length?hash(serialized(affected)):null;
      if(!checkOnly&&taskToken){
        if(data.taskAdjustment!==taskToken)fail(409,'移除点位会影响未巡查工单，请重新预检并确认');
        adjustOpenTasks(u,id,affected,'保存图纸时移出点位');
      }
      const facilities=[],changes={added:0,updated:0,retired:0,removed:0,unchanged:0};
      for(const point of data.points){
        const old=byPoint.get(point.id);
        const assetId=old?.id||hash(JSON.stringify([id,point.id]));
        if(!old&&row(u,'facilities',assetId))fail(409,'设施 ID 与现有资产冲突');
        const fieldsForAsset={customerId:data.customerId,drawingId:id,pointId:point.id,code:String(point.code),name:String(point.code),
          type:String(point.type||'其他'),area:String(point.area||''),areaType:point.areaType,site:point.site,building:point.building,floor:point.floor};
        const defenseLine=pointDefenseLine(point,old);
        if(defenseLine!==undefined)fieldsForAsset.defenseLine=defenseLine;
        if(old&&Object.keys(fieldsForAsset).every(field=>old[field]===fieldsForAsset[field])){
          facilities.push(old);changes.unchanged++;continue;
        }
        if(!checkOnly)facilities.push(writeEntity(u,'facilities',assetId,{...old,...fieldsForAsset}));
        if(old)changes.updated++;else changes.added++;
      }
      for(const asset of existing){
        if(seen.has(asset.pointId)||asset.status==='retired')continue;
        if(facilityReferenced(u,asset,id)){
          if(!checkOnly)writeEntity(u,'facilities',asset.id,{...asset,status:'retired',retiredByDrawing:id});
          changes.retired++;
        }else{
          if(!checkOnly)run("DELETE FROM entities WHERE tenant=? AND kind='facilities' AND id=?",u.tenant,asset.id);
          changes.removed++;
        }
      }
      const previousFields=previous&&{customerId:previous.customerId,name:previous.name,document:content(previous.document),site:previous.site,building:previous.building,floor:previous.floor};
      if(previous&&!data.force&&serialized(previousFields)===serialized(fields)&&!changes.added&&!changes.updated&&!changes.retired&&!changes.removed)
        return {drawing:previous,facilities,changes,unchanged:true};
      if(checkOnly)return {unchanged:false,changes,taskAdjustment:taskToken,affectedTasks:affected.map(taskSummary)};
      if(data.pdfId){
        const file=fileFor(u,data.pdfId);
        if(file.customer!==data.customerId||file.type!=='application/pdf')fail(409,'图纸 PDF 归属或类型不正确');
      }
      const thumbnail=/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data.thumbnail||'')&&data.thumbnail.length<120000?data.thumbnail:undefined;
      const drawing=writeEntity(u,'drawings',id,{...fields,version:data.version,pdfId:data.pdfId||previous?.pdfId,thumbnail,published:true});
      return {drawing,facilities,changes,unchanged:false};
    });
  }
  function impact(u,id){
    const drawing=parse(requireRow(u,'drawings',id));
    if(drawing.status==='archived')fail(409,'图纸已归档');
    const assets=drawingAssets(u,id).map(parse).sort((a,b)=>a.id.localeCompare(b.id));
    const ids=assets.map(asset=>asset.id), tasks=relatedTasks(u,ids);
    const entityRefs=references(u,[id,...ids],null,id)
      .filter(ref=>ref.kind!=='facilities'||!ids.includes(ref.id));
    const revisions=revisionReferences(u,[id,...ids]);
    const ownRevisions=all("SELECT version,data FROM revisions WHERE tenant=? AND kind='drawing' AND object=? ORDER BY version",u.tenant,id);
    const inspectionRevisions=all("SELECT object,version FROM revisions WHERE tenant=? AND kind='inspection' ORDER BY object,version",u.tenant)
      .filter(ref=>ids.includes(JSON.parse(ref.object)[1]));
    const actionRequired=tasks.filter(task=>!task.version&&!task.completed);
    const historicalTasks=tasks.filter(task=>task.version||task.completed);
    const fileReferences=drawing.pdfId?references(u,[drawing.pdfId],null,id):[];
    const fileHistory=!!drawing.pdfId&&(fileReferences.some(ref=>ref.kind!=='drawings')||revisionReferences(u,[drawing.pdfId]).length>0);
    const legacy=legacyServiceReferences(u,assets,drawing.customerId);
    const archive=!!(entityRefs.length||revisions.length||ownRevisions.length||historicalTasks.length||inspectionRevisions.length||fileHistory||legacy);
    const impactToken=hash(serialized([drawing.version, assets.map(asset=>[asset.id,asset.version]),tasks,entityRefs,revisions,ownRevisions.map(ref=>ref.version),inspectionRevisions,fileReferences,fileHistory,legacy]));
    return {drawing,assets,actionRequired,archive,impactToken,fileShared:!!fileReferences.length,assetCount:assets.length,
      qrCount:assets.filter(asset=>asset.qrToken).length,inspectionCount:tasks.filter(task=>task.version).length,
      workorderCount:new Set(tasks.map(task=>task.workorder)).size,historyPdfCount:ownRevisions.filter(ref=>JSON.parse(ref.data).pdfId).length};
  }
  function taskSummary(task){
    return {workorderId:task.workorder,facilityId:task.facility,
      workorderNo:task.orderData&&(JSON.parse(task.orderData).no||JSON.parse(task.orderData).name)||task.workorder,
      code:JSON.parse(task.snapshot).code};
  }
  function adjustOpenTasks(u,drawingId,tasks,reason){
    if(tasks.some(task=>!task.orderData))fail(409,'存在无法核对归属的应检任务，请先核对工单');
    for(const task of tasks){
      run('INSERT OR IGNORE INTO task_batches VALUES(?,?,?)',u.tenant,task.workorder,new Date().toISOString());
      run('DELETE FROM tasks WHERE tenant=? AND workorder=? AND facility=?',u.tenant,task.workorder,task.facility);
      audit(u,'tasks.remove-uninspected',JSON.stringify({drawingId,workorderId:task.workorder,facilityId:task.facility,reason}));
    }
  }
  function preview(u,id){
    const {assets,drawing,actionRequired,...counts}=impact(u,id);
    return {...counts,id,version:drawing.version,name:drawing.name,customerId:drawing.customerId,
      affectedTasks:actionRequired.map(taskSummary)};
  }
  function syncPoints(drawing,updates){
    const wanted=new Map(updates.map(item=>[item.pointId,item]));
    const document=drawing.document&&typeof drawing.document==='object'?drawing.document:{};
    const points=(Array.isArray(document.points)?document.points:[]).map(point=>{
      const change=wanted.get(point.id);
      return change?{...point,defenseLine:change.defenseLine}:point;
    });
    const missing=[...wanted.keys()].filter(pointId=>!points.some(point=>point.id===pointId));
    if(missing.length)fail(409,'图纸点位与共享设施不一致，请先打开图纸保存');
    const listed=points.map(point=>{
      const old=wanted.get(point.id);
      const row={id:point.id,code:String(point.code||old?.code||''),type:old?.type||String(point.type||'其他'),
        area:old?.area??point.area??'',areaType:old?.areaType??point.areaType,site:old?.site??drawing.site??point.site,
        building:old?.building??drawing.building??point.building??point.bld,floor:old?.floor??drawing.floor??point.floor};
      const defenseLine=pointDefenseLine(point,old);
      if(defenseLine!==undefined)row.defenseLine=defenseLine;
      return row;
    });
    return {document:{...document,points},points:listed};
  }
  function assignDefenseLines(u,data,key){
    const line=assertDefenseLine(data.defenseLine);
    const customerId=data.customerId;
    if(!customerId)fail(400,'必须关联客户');
    if(!Array.isArray(data.facilityIds)||!data.facilityIds.length||data.facilityIds.length>5000)
      fail(400,'请选择要设置防线的设施');
    const ids=[...new Set(data.facilityIds.map(String))];
    if(ids.some(id=>!/^[-\w]{1,100}$/.test(id)))fail(400,'设施 ID 无效');
    return keyed(u,key,'facilities.defenseLine:'+customerId,{ids,line},()=>{
      const assets=ids.map(id=>{
        const record=requireRow(u,'facilities',id);
        if(record.customer!==customerId)fail(409,'设施不属于当前客户');
        return parse(record);
      });
      const groups=new Map();
      for(const asset of assets){
        const drawingId=asset.drawingId||'';
        if(!groups.has(drawingId))groups.set(drawingId,[]);
        groups.get(drawingId).push(asset);
      }
      const facilities=[];
      const drawings=[];
      for(const [drawingId,group] of groups){
        if(!drawingId){
          for(const asset of group)facilities.push(writeEntity(u,'facilities',asset.id,{...asset,defenseLine:line}));
          continue;
        }
        const drawing=parse(requireRow(u,'drawings',drawingId));
        if(drawing.customerId!==customerId)fail(409,'图纸客户与设施不一致');
        if(drawing.status==='archived')fail(409,'图纸已归档，不能修改防线');
        const payload=syncPoints(drawing,group.map(asset=>({...asset,defenseLine:line})));
        const savedDrawing=writeEntity(u,'drawings',drawingId,{
          customerId:drawing.customerId,name:drawing.name,document:payload.document,
          site:drawing.site,building:drawing.building,floor:drawing.floor,version:drawing.version,
          pdfId:drawing.pdfId,thumbnail:drawing.thumbnail,published:true,status:drawing.status,
        });
        drawings.push({id:drawingId,version:savedDrawing.version});
        for(const asset of group)facilities.push(writeEntity(u,'facilities',asset.id,{...asset,defenseLine:line}));
      }
      audit(u,'facilities.defenseLine',JSON.stringify({customerId,line,count:ids.length}));
      return {defenseLine:line,count:ids.length,facilities,drawings};
    });
  }
  function purgeFiles(){
    if(filesPinned())return;
    for(const file of all('SELECT id FROM drawing_file_cleanup')){
      try{storage.remove(file.id);}
      catch(error){if(error.code!=='ENOENT')continue;}
      run('DELETE FROM drawing_file_cleanup WHERE id=?',file.id);
    }
  }
  function remove(u,id,data,key){
    const reason=typeof data.reason==='string'&&data.reason.trim();
    if(!reason||reason.length>500||typeof data.impactToken!=='string')fail(400,'请填写删除原因并完成二次确认');
    const result=keyed(u,key,'drawings.delete:'+id,data,()=>{
      const current=impact(u,id);
      const {drawing,assets,archive,actionRequired,fileShared}=current;
      if(current.impactToken!==data.impactToken||drawing.version!==data.version)fail(409,'删除影响已变化，请重新预检');
      if(actionRequired.length&&data.adjustOpenTasks!==true)fail(409,'请确认是否移出进行中工单的未巡查任务');
      adjustOpenTasks(u,id,actionRequired,reason);
      if(archive){
        for(const asset of assets){
          if(asset.status!=='retired'||!asset.retiredByDrawing)
            writeEntity(u,'facilities',asset.id,{...asset,status:'retired',retiredByDrawing:id});
        }
        writeEntity(u,'drawings',id,{...drawing,status:'archived',archivedAt:new Date().toISOString(),archiveReason:reason});
      }else{
        run("DELETE FROM entities WHERE tenant=? AND kind='facilities' AND json_extract(data,'$.drawingId')=?",u.tenant,id);
        run("DELETE FROM entities WHERE tenant=? AND kind='drawings' AND id=?",u.tenant,id);
        if(!fileShared&&drawing.pdfId&&get('SELECT 1 FROM files WHERE tenant=? AND id=?',u.tenant,drawing.pdfId)){
          run('DELETE FROM files WHERE tenant=? AND id=?',u.tenant,drawing.pdfId);
          run('INSERT OR IGNORE INTO drawing_file_cleanup VALUES(?)',drawing.pdfId);
        }
      }
      run('INSERT INTO drawing_deletions VALUES(?,?,?)',u.tenant,id,new Date().toISOString());
      const outcome={id,name:drawing.name,archived:archive,reason,removed:archive?0:assets.length,retired:archive?assets.length:0,
        removedTasks:actionRequired.length,fileId:archive||fileShared?null:drawing.pdfId||null};
      audit(u,'drawings.delete',JSON.stringify(outcome));
      return outcome;
    });
    purgeFiles();
    return {...result,fileCleanupPending:!!(result.fileId&&get('SELECT 1 FROM drawing_file_cleanup WHERE id=?',result.fileId))};
  }
  return {publish,preview,remove,deleted,purgeFiles,assignDefenseLines};
}
