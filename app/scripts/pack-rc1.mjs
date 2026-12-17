import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {cpSync,copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {request as httpRequest} from 'node:http';
import {tmpdir} from 'node:os';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {readUtf8ZipNames,writeUtf8Zip} from './zip-utf8.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const dist=join(root,'dist');
const releaseName='Simax1.0-RC1.1-release';
const verifyName='Simax1.0-RC1.1-verification';
const reportDir=join(root,'release-rc1/test-reports');
mkdirSync(dist,{recursive:true});
mkdirSync(reportDir,{recursive:true});

function skipRelease(relativePath){
  const n=relativePath.split(/[\\/]/).join('/');
  return n==='shared/test'||n.startsWith('shared/test/')
    ||n.includes('/node_modules/')||n.endsWith('/node_modules')
    ||n.startsWith('round6-')||n.startsWith('round7-')
    ||n.startsWith('release-rc1/')||n.startsWith('dist/')
    ||n.startsWith('browser-data')||n.startsWith('shared-data')
    ||n.endsWith('.sqlite')||n.endsWith('.sqlite-wal')||n.endsWith('.sqlite-shm')
    ||n.endsWith('.log')||n.includes('.playwright')||n.startsWith('.cursor');
}

function copyFiltered(from,to,predicate,base=from){
  mkdirSync(to,{recursive:true});
  for(const entry of readdirSync(from,{withFileTypes:true})){
    const src=join(from,entry.name);
    const rel=relative(base,src);
    if(!predicate(rel,entry)) continue;
    const dest=join(to,entry.name);
    if(entry.isDirectory()) copyFiltered(src,dest,predicate,base);
    else copyFileSync(src,dest);
  }
}

function run(command,args){
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{stdio:'inherit',shell:false});
    child.on('exit',code=>code===0?resolve():reject(new Error(command+' failed '+code)));
  });
}
function hostStatus(port,hostHeader,path='/'){
  return new Promise((resolve,reject)=>{
    const req=httpRequest({hostname:'127.0.0.1',port,path,headers:{Host:hostHeader}},res=>{
      res.resume();
      res.on('end',()=>resolve(res.statusCode));
    });
    req.on('error',reject);
    req.end();
  });
}

const staging=join(dist,releaseName);
rmSync(staging,{recursive:true,force:true});
mkdirSync(staging,{recursive:true});
for(const file of ['start.mjs','start-windows.bat','start-shared-windows.bat','env.example']){
  copyFileSync(join(root,file),join(staging,file));
}
cpSync(join(root,'h5'),join(staging,'h5'),{recursive:true});
copyFiltered(join(root,'shared'),join(staging,'shared'),(rel,entry)=>{
  const n=rel.split(/[\\/]/).join('/');
  if(n==='test'||n.startsWith('test/')) return false;
  if(entry.name.endsWith('.sqlite')||entry.name.endsWith('-wal')||entry.name.endsWith('-shm')) return false;
  return true;
});
cpSync(join(root,'docs/rc1'),join(staging,'docs'),{recursive:true});
writeFileSync(join(staging,'VERSION.txt'),'Simax 1.0 RC1.1\n');
writeFileSync(join(staging,'README.md'),readFileSync(join(root,'docs/rc1/部署及启动说明.md')));

const releaseZip=join(dist,releaseName+'.zip');
if(existsSync(releaseZip)) rmSync(releaseZip,{force:true});
writeUtf8Zip(staging,releaseZip);
const zipNames=readUtf8ZipNames(releaseZip);
if(!zipNames.includes('h5/PCO工作台.html')) throw new Error('UTF-8 压缩包里没有工作台文件名');
const freshRoot=mkdtempSync(join(tmpdir(),'simax-rc1-fresh-'));
await run('tar',['-xf',releaseZip,'-C',freshRoot]);
const pyExtract=mkdtempSync(join(tmpdir(),'simax-rc1-py-'));
const unzipExtract=mkdtempSync(join(tmpdir(),'simax-rc1-unzip-'));
const py=spawn('py',['-3','-c','import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',releaseZip,pyExtract],{stdio:'inherit'});
await new Promise((resolve,reject)=>py.on('exit',code=>code===0?resolve():reject(new Error('python extract failed '+code))));
const unzipBin='C:\\Program Files\\Git\\usr\\bin\\unzip.exe';
let infoZip='skipped';
if(existsSync(unzipBin)){
  await run(unzipBin,['-q','-d',unzipExtract,releaseZip]);
  infoZip=existsSync(join(unzipExtract,'h5','PCO工作台.html'))?'utf8-ok':'garbled';
}
const dataDir=join(freshRoot,'data');
mkdirSync(dataDir);
const port=31981;
const adminPassword='Rc1-Fresh-'+randomUUID().slice(0,8);
const childEnv={...process.env};
delete childEnv.SIMAX_TEST_MODE;
delete childEnv.SIMAX_ADMIN_PASSWORD;
const child=spawn(process.execPath,[join(freshRoot,'start.mjs')],{
  cwd:freshRoot,
  env:{
    ...childEnv,
    SIMAX_DATA_DIR:dataDir,
    SIMAX_HOST:'127.0.0.1',
    SIMAX_PORT:String(port),
    SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+port+',simax.example.com,simax.example.com:443',
    SIMAX_PUBLIC_ORIGIN:'https://simax.example.com',
    SIMAX_SECURE_COOKIE:'1',
    SIMAX_BACKUP_DIR:join(freshRoot,'backups'),
    SIMAX_ADMIN_USER:'admin',
    SIMAX_ADMIN_PASSWORD:adminPassword,
  },
  stdio:['ignore','pipe','pipe'],
});
let stdout='',stderr='';
child.stdout.on('data',chunk=>{stdout+=chunk;});
child.stderr.on('data',chunk=>{stderr+=chunk;});
const startResult={status:'FAIL',port,dataDir,stdout:'',stderr:''};
try{
  const deadline=Date.now()+20000;
  let status;
  while(Date.now()<deadline){
    try{
      const res=await fetch('http://127.0.0.1:'+port+'/api/status');
      if(res.ok){status=await res.json();break;}
    }catch{}
    await new Promise(r=>setTimeout(r,300));
  }
  if(!status||status.shared!==true) throw new Error('fresh start status failed '+JSON.stringify(status));
  const login=await fetch('http://127.0.0.1:'+port+'/api/login',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:'admin',password:adminPassword}),
  });
  const loginBody=await login.json();
  if(!login.ok) throw new Error('login failed '+JSON.stringify(loginBody));
  const cookie=login.headers.get('set-cookie')?.split(';')[0];
  const pages=['PCO工作台.html','PCO客户信息.html','PCO开票与应收.html','PCO合同智能模块.html'];
  const pageStatus={};
  for(const name of pages){
    const response=await fetch('http://127.0.0.1:'+port+'/'+encodeURIComponent(name),{headers:{Cookie:cookie},redirect:'manual'});
    pageStatus[name]=response.status;
    if(response.status!==200) throw new Error(name+' HTTP '+response.status);
  }
  const officialHost=await hostStatus(port,'simax.example.com','/api/status');
  const officialHostPort=await hostStatus(port,'simax.example.com:443','/api/status');
  const rejectedHost=await hostStatus(port,'wrong.example','/api/status');
  if(officialHost!==200||officialHostPort!==200||rejectedHost!==400){
    throw new Error('Host 允许列表不符合预期 '+officialHost+' '+officialHostPort+' '+rejectedHost);
  }
  const sqlite=join(dataDir,'simax.sqlite');
  if(!existsSync(sqlite)) throw new Error('sqlite missing');
  const db=new DatabaseSync(sqlite,{readOnly:true});
  const integrity=db.prepare('PRAGMA integrity_check').get();
  const users=db.prepare('SELECT username,role FROM users').all();
  const customers=db.prepare("SELECT count(*) n FROM entities WHERE kind='customers'").get().n;
  const invoices=db.prepare("SELECT count(*) n FROM entities WHERE kind='invoices'").get().n;
  db.close();
  const blocked=await fetch('http://127.0.0.1:'+port+'/simax.sqlite');
  Object.assign(startResult,{
    status:'PASS',
    apiStatus:status,
    login:login.status,
    pages:pageStatus,
    hosts:{officialHost,officialHostPort,rejectedHost},
    filenames:{
      windowsTar:existsSync(join(freshRoot,'h5','PCO工作台.html')),
      pythonZipfile:existsSync(join(pyExtract,'h5','PCO工作台.html')),
      infoZip,
      utf8Flag:true,
      sample:zipNames.filter(name=>name.includes('工作台')||name.includes('开票')||name.includes('客户')),
    },
    integrity:integrity.integrity_check,
    users,
    customers,
    invoices,
    sqlitePublic:blocked.status,
    passwordInLogs:/\b(Rc1-Fresh-|SIMAX_ADMIN_PASSWORD)\b/.test(stdout+stderr),
  });
  if(customers!==0||invoices!==0) startResult.status='FAIL';
  if(startResult.sqlitePublic===200) startResult.status='FAIL';
  if(startResult.passwordInLogs) startResult.status='FAIL';
  if(!startResult.filenames.windowsTar||!startResult.filenames.pythonZipfile||infoZip!=='utf8-ok') startResult.status='FAIL';
}catch(error){
  startResult.error=String(error.stack||error);
  startResult.status='FAIL';
}finally{
  child.kill();
  await new Promise(r=>setTimeout(r,500));
  startResult.stdout=stdout.slice(-2000);
  startResult.stderr=stderr.slice(-2000);
  writeFileSync(join(reportDir,'fresh-start.json'),JSON.stringify(startResult,null,2));
  rmSync(freshRoot,{recursive:true,force:true});
  rmSync(pyExtract,{recursive:true,force:true});
  rmSync(unzipExtract,{recursive:true,force:true});
}

const initReport={status:'FAIL'};
try{
  const baseEnv={...process.env,LOCALAPPDATA:mkdtempSync(join(tmpdir(),'simax-rc1-profile-'))};
  delete baseEnv.SIMAX_TEST_MODE;
  delete baseEnv.SIMAX_ADMIN_PASSWORD;
  const emptyDir=mkdtempSync(join(tmpdir(),'simax-rc1-nopass-'));
  const denied=spawn(process.execPath,[join(root,'shared/start-local-shared.mjs')],{
    cwd:root,env:{...baseEnv,SIMAX_DATA_DIR:emptyDir,SIMAX_ADMIN_USER:'admin'},stdio:['ignore','pipe','pipe'],
  });
  let deniedErr='';
  denied.stderr.on('data',chunk=>{deniedErr+=chunk;});
  const deniedCode=await new Promise(resolve=>denied.on('exit',resolve));
  const programDir=mkdtempSync(join(tmpdir(),'simax-rc1-prog-'));
  writeFileSync(join(programDir,'start.mjs'),'');
  mkdirSync(join(programDir,'h5'));
  const blocked=spawn(process.execPath,[join(root,'shared/start-local-shared.mjs')],{
    cwd:root,env:{...baseEnv,SIMAX_DATA_DIR:programDir,SIMAX_ADMIN_PASSWORD:'Temp-Init-1',SIMAX_ADMIN_USER:'admin'},stdio:['ignore','pipe','pipe'],
  });
  let blockedErr='';
  blocked.stderr.on('data',chunk=>{blockedErr+=chunk;});
  const blockedCode=await new Promise(resolve=>blocked.on('exit',resolve));
  const initDir=mkdtempSync(join(tmpdir(),'simax-rc1-init-'));
  const initPort=31982;
  const initPassword='Init-Pass-'+randomUUID().slice(0,8);
  const initChild=spawn(process.execPath,[join(root,'shared/start-local-shared.mjs')],{
    cwd:root,
    env:{...baseEnv,SIMAX_DATA_DIR:initDir,SIMAX_HOST:'127.0.0.1',SIMAX_PORT:String(initPort),
      SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+initPort,SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:initPassword},
    stdio:['ignore','pipe','pipe'],
  });
  let initOut='';
  initChild.stdout.on('data',chunk=>{initOut+=chunk;});
  initChild.stderr.on('data',chunk=>{initOut+=chunk;});
  const initDeadline=Date.now()+20000;
  let initReady=false;
  while(Date.now()<initDeadline){
    try{
      const res=await fetch('http://127.0.0.1:'+initPort+'/api/status');
      if(res.ok){initReady=true;break;}
    }catch{}
    await new Promise(r=>setTimeout(r,300));
  }
  const firstLogin=initReady?await fetch('http://127.0.0.1:'+initPort+'/api/login',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:'admin',password:initPassword}),
  }):null;
  initChild.kill();
  await new Promise(r=>setTimeout(r,400));
  const againPort=31983;
  const again=spawn(process.execPath,[join(root,'shared/start-local-shared.mjs')],{
    cwd:root,
    env:{...baseEnv,SIMAX_DATA_DIR:initDir,SIMAX_HOST:'127.0.0.1',SIMAX_PORT:String(againPort),
      SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+againPort,SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:'Different-Pass-9'},
    stdio:['ignore','pipe','pipe'],
  });
  const againDeadline=Date.now()+20000;
  let againReady=false;
  while(Date.now()<againDeadline){
    try{
      const res=await fetch('http://127.0.0.1:'+againPort+'/api/status');
      if(res.ok){againReady=true;break;}
    }catch{}
    await new Promise(r=>setTimeout(r,300));
  }
  const oldLogin=againReady?await fetch('http://127.0.0.1:'+againPort+'/api/login',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:'admin',password:initPassword}),
  }):null;
  const newLogin=againReady?await fetch('http://127.0.0.1:'+againPort+'/api/login',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:'admin',password:'Different-Pass-9'}),
  }):null;
  const userCount=new DatabaseSync(join(initDir,'simax.sqlite'),{readOnly:true}).prepare('SELECT count(*) n FROM users').get().n;
  again.kill();
  Object.assign(initReport,{
    status:'PASS',
    emptyWithoutPassword:{code:deniedCode,sqlite:existsSync(join(emptyDir,'simax.sqlite')),message:deniedErr.trim()},
    programDirectoryRejected:{code:blockedCode,message:blockedErr.trim()},
    firstLogin:firstLogin?.status||0,
    existingDatabaseKeepsPassword:{ready:againReady,oldPassword:oldLogin?.status||0,replacementPassword:newLogin?.status||0,users:userCount},
    passwordLogged:initOut.includes(initPassword),
  });
  if(deniedCode===0||existsSync(join(emptyDir,'simax.sqlite'))||!deniedErr.includes('管理员密码')) initReport.status='FAIL';
  if(blockedCode===0||!blockedErr.includes('程序目录')) initReport.status='FAIL';
  if(firstLogin?.status!==200||oldLogin?.status!==200||newLogin?.status===200||userCount!==1||initReport.passwordLogged) initReport.status='FAIL';
  await new Promise(resolve=>setTimeout(resolve,1000));
  for(const directory of [emptyDir,programDir,initDir]){
    try{rmSync(directory,{recursive:true,force:true});}catch(error){initReport.cleanup=String(error.message||error);}
  }
}catch(error){
  initReport.error=String(error.stack||error);
  initReport.status='FAIL';
}
writeFileSync(join(reportDir,'empty-init.json'),JSON.stringify(initReport,null,2));

const verifyStaging=join(dist,verifyName);
rmSync(verifyStaging,{recursive:true,force:true});
mkdirSync(verifyStaging,{recursive:true});
cpSync(join(root,'shared/test'),join(verifyStaging,'shared/test'),{recursive:true});
cpSync(join(root,'release-rc1'),join(verifyStaging,'release-rc1'),{recursive:true});
cpSync(join(root,'docs/rc1'),join(verifyStaging,'docs/rc1'),{recursive:true});
if(existsSync(join(root,'scripts'))){
  mkdirSync(join(verifyStaging,'scripts'),{recursive:true});
  for(const name of readdirSync(join(root,'scripts'))){
    if(name.startsWith('rc1')||name.startsWith('pack-rc1')||name.startsWith('dual-browser')){
      copyFileSync(join(root,'scripts',name),join(verifyStaging,'scripts',name));
    }
  }
}
for(const dir of readdirSync(root,{withFileTypes:true})){
  if(!dir.isDirectory()||!dir.name.startsWith('round7-')) continue;
  const from=join(root,dir.name);
  const to=join(verifyStaging,dir.name);
  copyFiltered(from,to,(rel,entry)=>{
    const n=rel.split(/[\\/]/).join('/');
    if(n.includes('browser-data')||n.includes('.simax-maintenance')) return false;
    if(entry.name.endsWith('.sqlite')||entry.name.endsWith('.sqlite-wal')||entry.name.endsWith('.sqlite-shm')) return false;
    if(entry.name==='server.log') return false;
    return true;
  });
}
const verificationZip=join(dist,verifyName+'.zip');
if(existsSync(verificationZip)) rmSync(verificationZip,{force:true});
writeUtf8Zip(verifyStaging,verificationZip);
readUtf8ZipNames(verificationZip);
const summary={
  releaseZip,
  verificationZip:join(dist,verifyName+'.zip'),
  releaseBytes:statSync(releaseZip).size,
  verificationBytes:statSync(join(dist,verifyName+'.zip')).size,
  freshStart:startResult.status,
  emptyInit:initReport.status,
};
writeFileSync(join(reportDir,'pack-rc1.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify(summary,null,2));
if(startResult.status!=='PASS'||initReport.status!=='PASS') process.exitCode=1;
