import {existsSync,renameSync} from 'node:fs';
import {copyFile,lstat,mkdir,open,rm,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {backupId,clock,restoreRule,supportedId,syncDirectory} from './backup-state.mjs';
import {database,diskSpace,digest,fileInfo,idRule,inventory,operationError,safeBackupDirectory,sealDatabase,verifySnapshot,writeManifest} from './backup-manifest.mjs';
import {scheduledSlot} from './backup-scheduler.mjs';
import {restoreLive} from './restore-service.mjs';
import {sendArchive} from './backup-archive.mjs';

const redactPath=record=>{const {directory,...view}=record;return view;};
const errorText=error=>error.message||String(error);
const noBusy=()=>operationError('已有备份、校验、下载或恢复任务正在执行',409);

export function createBackupService({root,staticRoot,store,getBackend,pauseBusiness,stopDatabase,openDatabase,onSwitch,
  now=()=>new Date(),checkSpace=diskSpace}){
  const protectedPaths=[root,staticRoot,store.directory];
  const prepared=new Map();
  let active=null;
  const version=()=>getBackend().db.prepare('PRAGMA user_version').get().user_version;
  const findBackup=id=>{
    supportedId(id,idRule);
    return store.data.backups.find(item=>item.id===id);
  };
  const findRestore=id=>{
    supportedId(id,restoreRule);
    return store.data.restores.find(item=>item.id===id);
  };
  const patch=(list,id,fields)=>store.change(data=>Object.assign(data[list].find(item=>item.id===id),fields));
  const event=(name,item,details='')=>store.event(name,{actor:item.actor,id:item.id,type:item.type,details});
  const readBackup=id=>{
    const record=findBackup(id);
    if(!record||record.status==='deleted')throw operationError('找不到该备份',404);
    return record;
  };
  function requireReady(id){
    const record=readBackup(id);
    if(record.status!=='success')throw operationError('仅可使用已成功的备份',409);
    return record;
  }
  async function exclusive(type,id,run){
    if(active)throw noBusy();
    active={type,id};
    try{return await run();}
    finally{active=null;}
  }
  async function snapshotPath(record){
    const directory=await safeBackupDirectory(record.directory,protectedPaths);
    if(directory!==record.directory)throw operationError('备份目录位置已变更，请检查存储路径');
    return join(directory,supportedId(record.id,idRule));
  }
  async function verified(record,actor,expectedVersion){
    try{
      const directory=await snapshotPath(record);
      const snapshot=await verifySnapshot(directory,{id:record.id,version:expectedVersion});
      if(snapshot.manifest.databaseSha256!==record.databaseSha256||
        record.checksumsSha256!==await digest(join(directory,'checksums.json'))||
        record.manifestSha256!==await digest(join(directory,'manifest.json')))
        throw operationError('备份摘要与服务器原始记录不一致');
      patch('backups',record.id,{integrity:'valid',checkedAt:clock(),verifyError:''});
      event('backup_verified',{...record,actor});
      return {directory,snapshot};
    }catch(error){
      patch('backups',record.id,{integrity:'invalid',checkedAt:clock(),verifyError:errorText(error)});
      event('backup_verification_failed',{...record,actor},errorText(error));
      throw error;
    }
  }
  async function remove(record,actor,automatic=false){
    const path=await snapshotPath(record);
    if(automatic)await verified(record,actor);
    // Only a registered, verified-shaped directory with this exact ID can be removed.
    const targets=record.status==='failed'?[path,join(dirname(path),'.'+record.id+'.partial')]:[path];
    for(const target of targets){
      if(!existsSync(target))continue;
      if(!(await lstat(target)).isDirectory())throw operationError('备份删除目标不是实际目录');
      await rm(target,{recursive:true});
    }
    patch('backups',record.id,{status:'deleted',deletedAt:clock(),deletedBy:actor});
    event('backup_deleted',{...record,actor},automatic?'自动保留清理':'管理员删除');
  }
  async function retention(){
    const candidates=store.data.backups.filter(item=>item.status==='success'&&item.type!=='pre-restore'&&item.integrity==='valid')
      .sort((left,right)=>right.finishedAt.localeCompare(left.finishedAt));
    for(const record of candidates.slice(store.data.settings.retain)){
      try{await remove(record,'system',true);}
      catch(error){event('backup_cleanup_failed',record,errorText(error));}
    }
  }
  function startRecord(type,actor,slot){
    const item={id:backupId(type),type,actor,startedAt:clock(),status:'running',stage:'checking',integrity:'pending',totalBytes:0};
    store.change(state=>{
      state.backups.unshift({...item,directory:state.settings.directory});
      if(slot)state.lastAutomatic=slot;
    });
    event('backup_started',item);
    return item;
  }
  async function create(record){
    const {id}=record,settings=store.data.settings;
    let temporary;
    const update=fields=>patch('backups',id,fields);
    try{
      const directory=await safeBackupDirectory(settings.directory,protectedPaths,{create:true});
      update({directory});
      const before=await inventory(root);
      const db=getBackend();
      const pages=db.db.prepare('PRAGMA page_count').get().page_count;
      const pageSize=db.db.prepare('PRAGMA page_size').get().page_size;
      await checkSpace(directory,before.files.reduce((sum,item)=>sum+item.size,pages*pageSize));
      const staging=join(directory,'.'+id+'.partial');
      await mkdir(staging,{mode:0o700});
      temporary=staging;
      update({stage:'database'});
      await db.withPinnedFiles(async()=>{
        await db.backup(join(temporary,database));
        sealDatabase(join(temporary,database));
        const {size:databaseBytes}=await lstat(join(temporary,database));
        const tree=await inventory(root);
        update({stage:'attachments',databaseBytes,totalBytes:databaseBytes,fileCount:tree.files.length});
        for(const name of tree.directories)await mkdir(join(temporary,name),{mode:0o700});
        let filesBytes=0,lastProgress=Date.now();
        for(const {name,size} of tree.files){
          await copyFile(join(root,name),join(temporary,name));
          filesBytes+=size;
          if(Date.now()-lastProgress>=500){
            update({filesBytes,totalBytes:databaseBytes+filesBytes});
            lastProgress=Date.now();
          }
        }
        update({filesBytes,totalBytes:databaseBytes+filesBytes});
      });
      update({stage:'verifying'});
      const {stage,status,integrity,totalBytes,...metadata}=record;
      const manifest=await writeManifest(temporary,{...metadata,finishedAt:clock()},
        {autoEnabled:settings.enabled,dailyTime:settings.time,retain:settings.retain,serverTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
          officialQrConfigured:!!process.env.SIMAX_PUBLIC_ORIGIN,
          inspectionDictionarySha256:await digest(join(staticRoot,'js','inspection-dictionary.js'))});
      const snapshot=await verifySnapshot(temporary,{id,version:version()});
      manifest.finishedAt=clock();
      await writeFile(join(temporary,'manifest.json'),JSON.stringify(manifest,null,2));
      for(const name of ['manifest.json','checksums.json',...Object.keys(snapshot.sums)]){
        const fd=await open(join(temporary,name),'r+');
        try{await fd.sync();}finally{await fd.close();}
      }
      for(const name of [...snapshot.directories].reverse())syncDirectory(join(temporary,name));
      syncDirectory(temporary);
      const checksumsSha256=await digest(join(temporary,'checksums.json'));
      const manifestSha256=await digest(join(temporary,'manifest.json'));
      const published=join(directory,id);
      if(existsSync(published))throw operationError('备份编号已经存在');
      renameSync(temporary,published);
      syncDirectory(directory);
      temporary=null;
      update({...manifest,checksumsSha256,manifestSha256,stage:'complete',integrity:'valid',checkedAt:clock()});
      event('backup_completed',record);
      return id;
    }catch(error){
      if(temporary)await rm(temporary,{recursive:true,force:true}).catch(cleanup=>event('backup_cleanup_failed',record,errorText(cleanup)));
      update({status:'failed',stage:'failed',integrity:'invalid',finishedAt:clock(),error:errorText(error)});
      event('backup_failed',record,errorText(error));
      throw error;
    }
  }
  function background(type,actor,slot){
    if(active)throw noBusy();
    const item=startRecord(type,actor,slot);
    void exclusive('backup',item.id,async()=>{
      await create(item);
      await retention();
    }).catch(error=>console.error('备份任务失败',item.id,errorText(error)));
    return item;
  }
  return {
    get busy(){return active;},
    history(){
      const backups=store.data.backups.filter(item=>item.status!=='deleted');
      const db=getBackend().db;
      const lastSuccess=backups.find(item=>item.status==='success');
      const last=backups[0];
      return {backups:backups.map(redactPath),restores:store.data.restores,active,lastSuccess:lastSuccess?.finishedAt||null,
        lastStatus:last?.status||null,databaseBytes:db.prepare('PRAGMA page_count').get().page_count*db.prepare('PRAGMA page_size').get().page_size};
    },
    settings(){return {...store.data.settings,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone};},
    async configure(actor,body){
      return exclusive('settings',null,async()=>{
        const {enabled,time,retain,directory}=body;
        if(typeof enabled!=='boolean'||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||
          !Number.isSafeInteger(retain)||retain<1||typeof directory!=='string'||directory.length>1024||!isAbsolute(directory.trim()))
          throw operationError('请填写有效的自动备份设置',400);
        const path=await safeBackupDirectory(resolve(directory.trim()),protectedPaths,{create:true});
        store.change(state=>{
          const previous=state.settings;
          state.settings={enabled,time,retain,directory:path,effectiveSince:previous.enabled!==enabled||previous.time!==time?now().toISOString():previous.effectiveSince};
        });
        store.event('backup_settings_updated',{actor});
        return this.settings();
      });
    },
    markInterrupted(){
      for(const item of store.data.backups.filter(item=>item.status==='running')){
        const error='服务在备份完成前退出。已保留上一份成功备份。';
        patch('backups',item.id,{status:'failed',stage:'failed',integrity:'invalid',finishedAt:clock(),error});
        event('backup_failed',item,error);
      }
    },
    tick(){
      const {settings,lastAutomatic}=store.data;
      if(active||!settings.enabled)return;
      const slot=scheduledSlot(settings.time,now());
      if(slot.at.getTime()<=Date.parse(settings.effectiveSince)||lastAutomatic>=slot.key)return;
      background('auto','system',slot.key);
    },
    manual(actor){return background('manual',actor);},
    details(id){return redactPath(readBackup(id));},
    restoreDetails(id){
      const record=findRestore(id);
      if(!record)throw operationError('找不到该恢复任务',404);
      return record;
    },
    verify(id,actor){return exclusive('verify',id,async()=>{await verified(requireReady(id),actor);return this.details(id);});},
    download(id,actor,res){return exclusive('download',id,async()=>{
      const record=requireReady(id);
      const {directory,snapshot}=await verified(record,actor);
      try{await sendArchive(res,directory,snapshot);}
      catch(error){
        event('backup_download_failed',{...record,actor},errorText(error));
        throw error;
      }
      event('backup_downloaded',{...record,actor});
    });},
    delete(id,actor){return exclusive('delete',id,async()=>{
      const record=readBackup(id);
      if(!['success','failed'].includes(record.status))throw operationError('备份任务仍在进行中',409);
      await remove(record,actor);
      return {ok:true};
    });},
    prepare(id,actor,session){return exclusive('prepare',id,async()=>{
      const record=requireReady(id);
      const {snapshot}=await verified(record,actor,version());
      await fileInfo(root,'directory');
      await fileInfo(join(root,database));
      await fileInfo(join(root,'files'),'directory');
      await checkSpace(dirname(root),snapshot.totalBytes);
      const stamp=now().getTime();
      for(const [key,item] of prepared)if(stamp>=item.expiry)prepared.delete(key);
      if(prepared.size>=100)throw operationError('恢复预检次数过多，请稍后重试',429);
      const token=randomUUID();
      prepared.set(token,{id,actor,session,expiry:stamp+10*60000});
      event('restore_prepared',{id,actor});
      return {token,backup:redactPath(record),expiresAt:new Date(stamp+10*60000).toISOString()};
    });},
    restore(body,actor,session,authenticate){
      if(active)throw noBusy();
      const proof=prepared.get(body.token),record=requireReady(body.backupId);
      if(!proof||proof.id!==record.id||proof.actor!==actor||proof.session!==session||now().getTime()>=proof.expiry)
        throw operationError('恢复预检已失效，请重新检查',409);
      if(body.confirmed!==true||body.confirmedTime!==record.finishedAt)throw operationError('请确认风险并输入准确的备份时间',400);
      authenticate(body.password);
      const job={id:randomUUID(),backupId:record.id,actor,status:'running',stage:'draining',startedAt:clock()};
      store.change(state=>state.restores.unshift(job));
      prepared.delete(body.token);
      event('restore_started',job);
      const resume=pauseBusiness();
      void exclusive('restore',job.id,async()=>{
        let canResume=true;
        try{
          await resume.drained;
          const {directory,snapshot}=await verified(record,actor,version());
          await restoreLive({root,job,snapshot,source:directory,update:(stage,fields)=>patch('restores',job.id,{stage,...fields}),
            protect:()=>create(startRecord('pre-restore',actor)),stopDatabase,openDatabase,onSwitch});
          event('restore_completed',job);
        }catch(error){
          canResume=!error.recoveryRequired;
          patch('restores',job.id,{status:error.recoveryRequired?'recovery_required':'failed',
            stage:error.recoveryRequired?'switching':'failed',error:errorText(error),finishedAt:clock()});
          event('restore_failed',job,errorText(error));
        }finally{if(canResume)resume.release();}
      }).catch(error=>console.error('恢复结果写入失败',job.id,errorText(error)));
      return job;
    }
  };
}
