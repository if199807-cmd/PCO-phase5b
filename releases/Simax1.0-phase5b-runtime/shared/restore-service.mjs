import {existsSync,renameSync} from 'node:fs';
import {copyFile,open,readdir,rm} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {restorePaths,syncDirectory,clock} from './backup-state.mjs';
import {copyVerifiedFiles,database,diskSpace,operationError,verifySnapshot} from './backup-manifest.mjs';

function switchDirectory(from,to){
  renameSync(from,to);
  syncDirectory(dirname(to));
}
function revert(root,{original,failed}){
  if(!existsSync(original))return;
  if(existsSync(root))switchDirectory(root,failed);
  switchDirectory(original,root);
}

/** If a process died after a directory move, recover the preserved original before opening SQLite. */
export async function recoverInterrupted(root,store){
  for(const item of store.data.restores){
    const paths=restorePaths(root,item.id);
    if(['running','recovery_required'].includes(item.status)){
      if(item.stage==='switching')revert(root,paths);
      if(!existsSync(join(root,database)))throw Error('无法找到恢复前数据库，停止启动以保护数据');
      const message='共享服务在恢复期间退出，已保留恢复前数据库。';
      store.change(state=>Object.assign(state.restores.find(entry=>entry.id===item.id),{status:'failed',error:message,finishedAt:clock()}));
      store.event('restore_failed',{actor:item.actor,id:item.id,details:message});
    }
    await rm(paths.staged,{recursive:true,force:true}).catch(error=>console.error('清理临时恢复目录失败',error.message));
    if(item.status==='success'&&!item.originalRetained)await rm(paths.original,{recursive:true,force:true}).catch(error=>console.error('清理旧数据目录失败',error.message));
  }
}

/** Restore to a sibling, validate it, close live SQLite and atomically move each directory. */
export async function restoreLive({root,job,snapshot,source,protect,update,stopDatabase,openDatabase,onSwitch=()=>{}}){
  const paths=restorePaths(root,job.id);
  let retainOriginal=false;
  try{
    update('protecting');
    await diskSpace(dirname(root),snapshot.totalBytes);
    const protectionId=await protect();
    update('staging',{protectionId});
    await diskSpace(dirname(root),snapshot.totalBytes);
    await copyVerifiedFiles(source,paths.staged,snapshot);
    for(const name of ['manifest.json','checksums.json'])await copyFile(join(source,name),join(paths.staged,name));
    await verifySnapshot(paths.staged,{id:job.backupId,version:snapshot.version});
    // Session revocation must be durable before a recovered database can be opened to traffic.
    const candidate=new DatabaseSync(join(paths.staged,database));
    try{
      candidate.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; DELETE FROM sessions; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;');
      if(!candidate.prepare("SELECT 1 FROM users WHERE role='admin' AND status='active' LIMIT 1").get())
        throw operationError('备份没有可登录的管理员，无法恢复');
    }finally{candidate.close();}
    await Promise.all(['manifest.json','checksums.json'].map(name=>rm(join(paths.staged,name))));
    for(const name of Object.keys(snapshot.sums)){
      const handle=await open(join(paths.staged,name),'r+');
      try{await handle.sync();}finally{await handle.close();}
    }
    for(const name of [...snapshot.directories].reverse())syncDirectory(join(paths.staged,name));
    syncDirectory(paths.staged);
    const known=new Set([database,database+'-wal',database+'-shm','files']);
    retainOriginal=(await readdir(root)).some(name=>!known.has(name));
    update('switching');
    stopDatabase();
    switchDirectory(root,paths.original);
    onSwitch('original-parked');
    switchDirectory(paths.staged,root);
    onSwitch('candidate-installed');
    openDatabase();
    update('complete',{status:'success',finishedAt:clock(),originalRetained:retainOriginal?basename(paths.original):null});
  }catch(error){
    try{
      if(existsSync(paths.original)){
        stopDatabase();
        revert(root,paths);
      }
      openDatabase();
    }catch(rollback){
      throw Object.assign(Error('恢复失败且原目录暂无法重新打开，请重启服务以完成回滚。'+rollback.message),{recoveryRequired:true});
    }
    throw error;
  }finally{
    await rm(paths.staged,{force:true,recursive:true}).catch(error=>console.error('清理临时恢复目录失败',error.message));
  }
  if(!retainOriginal)await rm(paths.original,{force:true,recursive:true}).catch(error=>console.error('清理原数据目录失败',error.message));
}
