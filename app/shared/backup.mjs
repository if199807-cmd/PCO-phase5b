import {cp,mkdir,realpath,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {backupId,clock,openBackupState} from './backup-state.mjs';
import {copyVerifiedFiles,database,diskSpace,inside,inventory,sealDatabase,verifySnapshot,writeManifest} from './backup-manifest.mjs';

const [mode,sourceArg,targetArg]=process.argv.slice(2);
if(!['backup','restore'].includes(mode)||!sourceArg||!targetArg)throw Error('Usage: node shared/backup.mjs backup|restore SOURCE NEW_TARGET');
const source=await realpath(resolve(sourceArg)),requested=resolve(targetArg);
const target=join(await realpath(dirname(requested)),basename(requested));
if(inside(source,target)||existsSync(target))throw Error('目标必须是源目录之外尚未存在的新目录');
let created=false;
let offlineLease;
try{
  if(mode==='backup'){
    // For a running Simax, use the management page to coordinate attachment cleanup.
    offlineLease=openBackupState(source);
    await inventory(source);
    await mkdir(target,{mode:0o700});created=true;
    const db=new DatabaseSync(join(source,database),{readOnly:true});
    try{await backup(db,join(target,database));}finally{db.close();}
    sealDatabase(join(target,database));
    await cp(join(source,'files'),join(target,'files'),{recursive:true,errorOnExist:true,force:false});
    await writeManifest(target,{id:backupId('manual'),type:'manual',startedAt:clock(),finishedAt:clock()},{offline:true});
    await verifySnapshot(target);
  }else{
    const legacy=!existsSync(join(source,'manifest.json'))&&!existsSync(join(source,'checksums.json'));
    const snapshot=await verifySnapshot(source,{legacy});
    await diskSpace(dirname(target),snapshot.totalBytes);
    await mkdir(target,{mode:0o700});created=true;
    await copyVerifiedFiles(source,target,snapshot,{existing:true});
    const contents=new DatabaseSync(join(target,database));
    try{contents.exec('PRAGMA trusted_schema=OFF; DELETE FROM sessions; PRAGMA wal_checkpoint(TRUNCATE);');}finally{contents.close();}
    await verifySnapshot(target,{legacy:true,version:snapshot.version});
  }
  console.log(mode+' complete: '+target);
}catch(error){
  if(created)await rm(target,{recursive:true,force:true});
  throw error;
}finally{offlineLease?.close();}
