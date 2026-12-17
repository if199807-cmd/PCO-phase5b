import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,mkdir,readdir,readFile,realpath,statfs,writeFile,copyFile} from 'node:fs/promises';
import {isAbsolute,join,relative,sep} from 'node:path';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {DatabaseSync} from 'node:sqlite';

export const database='simax.sqlite';
export const format=1;
export const systemVersion=readFileSync(new URL('../VERSION.txt',import.meta.url),'utf8').trim();
export const idRule=/^(?:backup|pre_restore)_\d{8}_\d{6}_[a-f0-9]{12}$/;
export const operationError=(message,status=422)=>Object.assign(new Error(message),{status});
export const inside=(parent,path)=>{
  const part=relative(parent,path);
  return part===''||(!isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+sep));
};
const safePart=part=>part&&part!=='.'&&part!=='..'&&!/[\\/:*\x00-\x1f]/.test(part);
const validDigest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);

export async function fileInfo(path,kind='file'){
  const info=await lstat(path).catch(error=>{
    throw operationError(path+'：无法读取（'+(error.code||error.message)+'）');
  });
  /* Windows junction 在 lstat 下常同时 isDirectory+isSymbolicLink；备份路径禁止链接/junction */
  if(info.isSymbolicLink()||(kind==='directory'?!info.isDirectory():!info.isFile()))
    throw operationError(path+'：类型不正确或为链接');
  return info;
}

/** Enumerate the files directory without following symlinks or Windows junctions. */
export async function inventory(root,prefix='files'){
  await fileInfo(join(root,prefix),'directory');
  const files=[],directories=[prefix];
  for(const item of (await readdir(join(root,prefix),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    if(!safePart(item.name))throw operationError('附件文件名不支持：'+item.name);
    const name=prefix+'/'+item.name;
    if(item.isDirectory()){
      const child=await inventory(root,name);
      files.push(...child.files);directories.push(...child.directories);
    }else if(item.isFile()){
      const {size}=await fileInfo(join(root,name));
      files.push({name,size});
    }else throw operationError('附件目录存在不支持的链接或文件：'+name);
  }
  return {files,directories};
}

export async function digest(path){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);
  return hash.digest('hex');
}
export async function diskSpace(directory,bytes){
  if(!Number.isSafeInteger(bytes)||bytes<0)throw operationError('备份大小无效');
  const disk=await statfs(directory,{bigint:true});
  if(disk.bavail*disk.bsize<BigInt(bytes)+4n*1024n*1024n)throw operationError('磁盘剩余空间不足',507);
}
async function json(path){
  await fileInfo(path);
  try{return JSON.parse(await readFile(path,'utf8'));}
  catch{throw operationError(path+'：JSON 清单不正确');}
}
function inspectDatabase(path){
  const db=new DatabaseSync(path,{readOnly:true,allowExtension:false});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    const integrity=db.prepare('PRAGMA integrity_check').all();
    if(integrity.length!==1||integrity[0].integrity_check!=='ok')throw operationError('simax.sqlite：SQLite 完整性检查未通过');
    if(db.prepare('PRAGMA foreign_key_check').get())throw operationError('simax.sqlite：外键关联检查未通过');
    const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name);
    for(const name of ['users','sessions','entities','tasks','task_batches','inspections','revisions','files','audit','requests']){
      if(!tables.includes(name))throw operationError('simax.sqlite：缺少共享数据表 '+name);
    }
    const definitions=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name").all();
    return {version:db.prepare('PRAGMA user_version').get().user_version,
      schemaSha256:createHash('sha256').update(JSON.stringify(definitions)).digest('hex'),
      files:db.prepare('SELECT id,bytes,digest FROM files').all()};
  }finally{db.close();}
}
if(!isMainThread&&workerData?.operation==='simax-backup-integrity'){
  try{parentPort.postMessage({value:inspectDatabase(workerData.path)});}
  catch(error){parentPort.postMessage({error:error.message});}
}
export function checkDatabase(path){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{operation:'simax-backup-integrity',path}});
    worker.once('message',result=>result.error?reject(operationError('SQLite 校验失败：'+result.error)):resolve(result.value));
    worker.once('error',reject);
    worker.once('exit',code=>{if(code)reject(operationError('SQLite 校验进程已退出'));});
  });
}

/** Convert the online snapshot to a single self-contained SQLite file. */
export function sealDatabase(path){
  const snapshot=new DatabaseSync(path);
  try{
    snapshot.exec('PRAGMA synchronous=FULL; PRAGMA wal_checkpoint(TRUNCATE);');
    if(snapshot.prepare('PRAGMA journal_mode=DELETE').get().journal_mode!=='delete')
      throw operationError('无法将 SQLite 快照封装为独立数据库文件');
  }finally{snapshot.close();}
}

/** Verify the database, complete inventory and DB-to-attachment references before use. */
export async function verifySnapshot(directory,{id,version,legacy=false}={}){
  await fileInfo(directory,'directory');
  const dbPath=join(directory,database),dbInfo=await fileInfo(dbPath);
  if(dbInfo.size<512||!Number.isSafeInteger(dbInfo.size))throw operationError('simax.sqlite：大小不正确');
  for(const suffix of ['-wal','-shm','-journal']){
    const sidecar=await lstat(dbPath+suffix).catch(error=>{if(error.code!=='ENOENT')throw error;});
    if(sidecar&&(!legacy||!sidecar.isFile()||suffix!=='-shm'&&sidecar.size))
      throw operationError(database+suffix+'：快照必须独立于日志文件');
  }
  const manifest=legacy?null:await json(join(directory,'manifest.json'));
  if(!legacy&&(!manifest||manifest.format!==format||manifest.system!=='Simax 1.0'||manifest.status!=='success'||
    !idRule.test(manifest.id)||(id&&id!==manifest.id)||!['manual','auto','pre-restore'].includes(manifest.type)||
    !Number.isFinite(Date.parse(manifest.finishedAt))))throw operationError('备份清单版本或编号不兼容');
  const expected=legacy?null:await json(join(directory,'checksums.json'));
  const tree=await inventory(directory);
  const list=[{name:database,size:dbInfo.size},...tree.files];
  if(!legacy){
    const present=new Set(list.map(item=>item.name));
    for(const name of Object.keys(expected??{}))if(!present.has(name))throw operationError(name+'：备份文件缺失');
  }
  const sums=Object.create(null);
  for(const {name,size} of list){
    const sha256=await digest(join(directory,name));
    sums[name]={size,sha256};
    if(!legacy&&(!validDigest(expected?.[name]?.sha256)||expected[name].size!==size||expected[name].sha256!==sha256))
      throw operationError(name+'：大小或 SHA256 与备份清单不一致');
  }
  if(!legacy&&(Object.keys(expected??{}).length!==list.length||
    !Array.isArray(manifest.directories)||JSON.stringify([...manifest.directories].sort())!==JSON.stringify([...tree.directories].sort())))
    throw operationError('备份文件或目录清单不一致');
  const contents=await checkDatabase(dbPath);
  if((version!==undefined&&contents.version!==version)||(!legacy&&
    (contents.version!==manifest.databaseVersion||contents.schemaSha256!==manifest.databaseSchemaSha256)))
    throw operationError('数据库版本不兼容');
  for(const {id:fileId,bytes,digest:sha256} of contents.files){
    const file=typeof fileId==='string'&&safePart(fileId)?sums['files/'+fileId]:null;
    if(!file||file.size!==bytes||file.sha256!==sha256)
      throw operationError('数据库引用的附件缺失或已改变：'+fileId);
  }
  const filesBytes=tree.files.reduce((total,entry)=>total+entry.size,0);
  if(!legacy&&(manifest.databaseBytes!==dbInfo.size||manifest.databaseSha256!==sums[database].sha256||
    manifest.fileCount!==tree.files.length||manifest.filesBytes!==filesBytes||manifest.totalBytes!==dbInfo.size+filesBytes))
    throw operationError('备份清单中的数据库大小、摘要或附件统计不一致');
  return {manifest,sums,directories:tree.directories,version:contents.version,schemaSha256:contents.schemaSha256,totalBytes:dbInfo.size+filesBytes};
}

/** Publish a manifest only after hashing the complete snapshot. */
export async function writeManifest(directory,record,configuration){
  const snapshot=await verifySnapshot(directory,{legacy:true});
  const db=snapshot.sums[database];
  const manifest={...record,system:'Simax 1.0',systemVersion,format,databaseVersion:snapshot.version,
    databaseBytes:db.size,databaseSha256:db.sha256,databaseSchemaSha256:snapshot.schemaSha256,fileCount:Object.keys(snapshot.sums).length-1,
    filesBytes:snapshot.totalBytes-db.size,totalBytes:snapshot.totalBytes,directories:snapshot.directories,configuration,status:'success'};
  await writeFile(join(directory,'checksums.json'),JSON.stringify(snapshot.sums,null,2),{mode:0o600,flag:'wx'});
  await writeFile(join(directory,'manifest.json'),JSON.stringify(manifest,null,2),{mode:0o600,flag:'wx'});
  return manifest;
}

export async function copyVerifiedFiles(source,target,snapshot,{existing=false}={}){
  if(!existing)await mkdir(target,{mode:0o700});
  for(const path of snapshot.directories)await mkdir(join(target,path),{mode:0o700});
  for(const path of Object.keys(snapshot.sums))await copyFile(join(source,path),join(target,path));
}

export async function safeBackupDirectory(path,protectedPaths,{create=false}={}){
  if(!isAbsolute(path))throw operationError('备份目录须为服务器上的绝对路径',400);
  if(protectedPaths.some(other=>inside(other,path)||inside(path,other)))throw operationError('备份目录必须独立于数据库、维护及网站目录',400);
  if(create)await mkdir(path,{mode:0o700}).catch(error=>{if(error.code!=='EEXIST')throw error;});
  await fileInfo(path,'directory');
  const canonical=await realpath(path);
  if(protectedPaths.some(other=>inside(other,canonical)||inside(canonical,other)))throw operationError('备份目录通过链接指向了受保护位置',400);
  return canonical;
}
