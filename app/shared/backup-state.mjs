import {appendFileSync,closeSync,existsSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {operationError} from './backup-manifest.mjs';

export const stateDirectory=root=>join(dirname(root),'.'+basename(root)+'.simax-maintenance');
export const clock=()=>new Date().toISOString();
export const restoreRule=/^[a-f0-9-]{36}$/;
const labels=['restore_stage','restore_original','restore_failed'];
export const restorePaths=(root,id)=>{
  if(!restoreRule.test(id))throw Error('恢复任务编号无效');
  const [staged,original,failed]=labels.map(label=>join(dirname(root),'.'+basename(root)+'.'+label+'_'+id));
  return {staged,original,failed};
};
export function backupId(type,date=new Date()){
  const stamp=date.toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','_');
  return (type==='pre-restore'?'pre_restore_':'backup_')+stamp+'_'+randomBytes(6).toString('hex');
}
export function syncDirectory(path){
  let fd;
  try{fd=openSync(path,'r');fsyncSync(fd);}
  catch(error){if(!['EISDIR','EPERM','EINVAL','ENOTSUP','EBADF','EACCES'].includes(error.code))throw error;}
  finally{if(fd!==undefined)closeSync(fd);}
}
function atomicJson(path,value){
  const temporary=path+'.'+randomUUID()+'.tmp';
  const fd=openSync(temporary,'wx',0o600);
  try{writeFileSync(fd,JSON.stringify(value,null,2));fsyncSync(fd);}
  finally{closeSync(fd);}
  renameSync(temporary,path);
  syncDirectory(dirname(path));
}

export function canonicalData(path){
  const full=resolve(path);
  mkdirSync(dirname(full),{recursive:true,mode:0o700});
  const root=join(realpathSync(dirname(full)),basename(full));
  if(existsSync(root)&&!lstatSync(root).isDirectory())throw Error('共享数据目录必须是真实目录');
  return root;
}

/** SQLite supplies a process-lifetime exclusive lease which is released after a crash. */
export function openBackupState(root){
  const directory=stateDirectory(root);
  mkdirSync(directory,{recursive:true,mode:0o700});
  if(!lstatSync(directory).isDirectory())throw Error('备份维护目录必须是真实目录');
  const leasePath=join(directory,'lease.sqlite');
  if(existsSync(leasePath)&&!lstatSync(leasePath).isFile())throw Error('数据服务锁文件类型不正确');
  const lease=new DatabaseSync(leasePath);
  try{lease.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');}
  catch(error){lease.close();throw Error('共享数据目录已被另一个 Simax 服务使用：'+error.message);}
  const file=join(directory,'state.json'),eventFile=join(directory,'operations.ndjson');
  let state;
  try{
    if(existsSync(file)){
      if(!lstatSync(file).isFile())throw Error('备份维护状态文件类型不正确');
      state=JSON.parse(readFileSync(file,'utf8'));
      if(state.format!==1||!state.settings||!Array.isArray(state.backups)||!Array.isArray(state.restores))throw Error('备份维护状态文件版本不兼容');
    }else{
      state={format:1,settings:{enabled:true,time:'02:00',retain:30,
        directory:resolve(process.env.SIMAX_BACKUP_DIR||join(dirname(root),'SimaxBackups')),
        effectiveSince:clock()},backups:[],restores:[],lastAutomatic:null};
      atomicJson(file,state);
    }
  }catch(error){lease.close();throw error;}
  return {directory,
    get data(){return state;},
    change(update){
      const next=structuredClone(state);
      update(next);
      atomicJson(file,next);
      state=next;
      return state;
    },
    event(name,{actor='system',id='',type='',details=''}={}){
      try{appendFileSync(eventFile,JSON.stringify({event:name,at:clock(),actor,id,type,details})+'\n',{mode:0o600});}
      catch(error){console.error('备份日志写入失败',error.message);}
    },
    close(){lease.close();},
  };
}

export function canRecover(directory){
  if(!directory)return false;
  try{
    const root=resolve(directory);
    const record=JSON.parse(readFileSync(join(stateDirectory(root),'state.json'),'utf8'));
    return record.restores.some(item=>['running','recovery_required'].includes(item.status)&&item.stage==='switching'&&restoreRule.test(item.id));
  }catch{return false;}
}
export function supportedId(value,rule){
  if(typeof value!=='string'||!rule.test(value))throw operationError('编号无效',400);
  return value;
}
