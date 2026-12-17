import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {request as httpRequest} from 'node:http';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {verifySnapshot,operationError} from '../backup-manifest.mjs';
import {openBackupState,restorePaths,stateDirectory} from '../backup-state.mjs';
import {createBackupService} from '../backup-service.mjs';
import {sharedBackend} from '../backend.mjs';

const app=fileURLToPath(new URL('../../',import.meta.url));
const secret='simax-test-'+randomUUID();
const employeeInitial='Tmp654';
const employeePassword='Abc123';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=','base64');

function pdf(label){
  const stream='BT /F1 14 Tf 72 700 Td ('+label+') Tj ET';
  const content=[
    '<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'
  ];
  let result='%PDF-1.4\n';
  const offsets=[];
  for(const [index,object] of content.entries()){
    offsets.push(result.length);result+=(index+1)+' 0 obj\n'+object+'\nendobj\n';
  }
  const start=result.length;
  result+='xref\n0 6\n0000000000 65535 f \n';
  for(const offset of offsets)result+=String(offset).padStart(10,'0')+' 00000 n \n';
  return Buffer.from(result+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
}
function port(){
  return new Promise(resolve=>{
    const socket=createServer().listen(0,'127.0.0.1',()=>{const number=socket.address().port;socket.close(()=>resolve(number));});
  });
}
async function wait(work,timeout=9000){
  const until=Date.now()+timeout;
  do{
    const result=await work();
    if(result)return result;
    await sleep(40);
  }while(Date.now()<until);
  assert.fail('operation timed out');
}
function start(root,number,{windowsLauncher=false}={}){
  const child=spawn(process.execPath,[windowsLauncher?'shared/start-local-shared.mjs':'start.mjs'],{cwd:app,
    env:{...process.env,SIMAX_DATA_DIR:root,SIMAX_BACKUP_DIR:join(root,'..','SimaxBackups'),SIMAX_PORT:String(number),
      SIMAX_HOST:'127.0.0.1',SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+number+',localhost:'+number,
      SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:secret,LOCALAPPDATA:join(root,'..','profile'),SIMAX_TEST_MODE:'1'},
    stdio:['ignore','pipe','pipe']});
  let output='';
  child.stdout.on('data',chunk=>{output+=chunk;});
  child.stderr.on('data',chunk=>{output+=chunk;});
  const base='http://127.0.0.1:'+number+'/';
  return {child,base,
    async ready(){await wait(async()=>{assert.equal(child.exitCode,null,output);return fetch(base+'api/status').then(response=>response.ok,()=>false);});},
    async close(signal='SIGTERM'){if(child.exitCode!==null||child.signalCode!==null)return;child.kill(signal);await once(child,'exit');},
    output:()=>output};
}
function api(base,cookie=''){
  return async(method,path,body,key)=>{
    const response=await fetch(base+'api/'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},
      body:body===undefined?undefined:JSON.stringify(body)});
    const value=response.headers.get('content-type')?.includes('application/json')?await response.json():Buffer.from(await response.arrayBuffer());
    return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
}
async function ok(call,method,path,data,key){
  const result=await call(method,path,data,key);
  assert.ok(result.status<300,JSON.stringify({path,status:result.status,value:result.value}));
  return result.value;
}
async function login(base,username='admin',password=secret){
  const result=await api(base)('POST','login',{username,password});
  assert.equal(result.status,200,JSON.stringify(result.value));
  return api(base,result.cookie);
}
async function fixture(t){
  const temp=await mkdtemp(join(tmpdir(),'simax-r6-'));
  const root=join(temp,'shared-data');
  const number=await port();
  let server=start(root,number);
  t.after(async()=>{await server.close();await rm(temp,{recursive:true,force:true});});
  await server.ready();
  return {temp,root,get server(){return server;},async restart(mode){
    await server.close(mode);
    server=start(root,number,{windowsLauncher:true});
    await server.ready();
  }};
}
async function finished(call,id){
  return wait(async()=>{
    const result=await call('GET','admin/backups/'+id);
    return result.value.status&&result.value.status!=='running'&&result.value;
  });
}

test('administrator backs up, verifies, downloads and restores linked business records and attachments',async t=>{
  const {temp,root,server}=await fixture(t),{base}=server;
  const admin=await login(base),anotherAdmin=await login(base);
  const customers=[];
  for(let i=1;i<=3;i++)customers.push(await ok(admin,'POST','customers',{name:'恢复测试客户 '+i}));
  const first=customers[0].id;
  const partner=[];
  for(let i=1;i<=2;i++)partner.push(await ok(admin,'POST','service-units',{name:'服务单位 '+i,addr:'备份测试地址 '+i,qualificationNo:'LIC-R6-'+i,enabled:true}));
  async function upload(payload,type='application/pdf'){
    return ok(admin,'POST','files',{customerId:first,type,base64:payload.toString('base64')});
  }
  const signed=await upload(pdf('Signed contract'));
  const partnerA=partner[0];
  const contract=await ok(admin,'POST','contracts',{
    customerId:first,name:'合同甲',signedFileId:signed.id,signMode:'offline',
    serviceUnitId:partnerA.id,serviceUnitVersion:partnerA.version,
    serviceUnitNameSnapshot:partnerA.name,serviceUnitLicenseSnapshot:partnerA.qualificationNo,
    serviceUnitAddrSnapshot:partnerA.addr,serviceUnitContactSnapshot:partnerA.contact||'',serviceUnitPhoneSnapshot:partnerA.phone||'',
    partyB:{name:partnerA.name,license:partnerA.qualificationNo,addr:partnerA.addr,contact:partnerA.contact||'',phone:partnerA.phone||''},
  });
  await ok(admin,'POST','contracts',{customerId:customers[1].id,name:'合同乙',serviceUnitId:partner[1].id});
  const plan=await upload(pdf('Published drawing'));
  const points=[{id:'p1',code:'SB-01',type:'粘鼠板'},{id:'p2',code:'SB-02',type:'粘鼠板'}];
  const extra=[{id:'p3',code:'SB-03',type:'粘鼠板'}];
  const drawing=await ok(admin,'PUT','drawings/restore-main/publish',{customerId:first,name:'恢复主图',pdfId:plan.id,
    document:{points},points},'drawing-restore');
  const discard=await ok(admin,'PUT','drawings/backup-deleted/publish',{customerId:customers[2].id,name:'备份后删除的图纸',
    document:{points:extra},points:extra},'drawing-deleted');
  const assets=drawing.facilities;
  const batch=await ok(admin,'POST','labels',{customerId:first,facilityIds:assets.map(item=>item.id)});
  const signature=await upload(png,'image/png');
  const archive=[];
  for(let i=1;i<=3;i++){
    const order=await ok(admin,'POST','workorders',{contractId:contract.id,name:'WO-R6-'+i,date:'2026-12-0'+i});
    await ok(admin,'POST','workorders/'+order.id+'/tasks/initialize');
    const versions={};
    for(const item of assets){
      const route='workorders/'+order.id+'/inspections/'+item.id;
      const check=await ok(admin,'PUT',route,{status:'已检查',counts:{老鼠:i},photoIds:[signature.id]},randomUUID());
      versions[item.id]=check.version;
    }
    if(i<3){
      const content=pdf('Service archive '+i);
      const file=await upload(content);
      await ok(admin,'POST','workorders/'+order.id+'/archive',{fileId:file.id,inspectionVersions:versions,
        signatures:{staff:{name:'员工',confirmed:true,fileId:signature.id},client:{name:'客户',confirmed:true,fileId:signature.id}},
        details:{meta:{workorderNo:order.name,date:order.date},devices:[]},attachments:{photos:[signature.id]}});
      archive.push({order,file,content});
    }else archive.push({order,versions});
  }
  const employee=await ok(admin,'POST','users',{username:'r6-employee',password:employeeInitial,confirmPassword:employeeInitial,
    customerIds:[first],modulePermissions:['facility','service'],actionPermissions:{facility:['view','submit'],service:['view','create']}});
  const temporary=await login(base,employee.username,employeeInitial);
  await ok(temporary,'POST','password',{currentPassword:employeeInitial,password:employeePassword,confirmPassword:employeePassword});
  const staff=await login(base,employee.username,employeePassword);
  for(const [method,path,data] of [['GET','backups'],['POST','backups'],['GET','backups/backup_20261209_020000_abcdefaaaaaa/download'],
    ['DELETE','backups/backup_20261209_020000_abcdefaaaaaa'],['POST','backups/backup_20261209_020000_abcdefaaaaaa/verify'],
    ['GET','backup-settings'],['PUT','backup-settings',{}],['POST','restore/prepare',{}],['POST','restore',{}],['GET','restore/'+randomUUID()]]){
    assert.equal((await staff(method,'admin/'+path,data)).status,403,path);
  }
  assert.equal((await api(base)('GET','admin/backups')).status,401);
  assert.equal((await admin('GET','admin/backups/%2e%2e%2foutside')).status,400);
  const idle=await ok(admin,'GET','admin/backup-settings');
  assert.equal(idle.time,'02:00');
  assert.equal(idle.retain,30);
  assert.equal((await admin('PUT','admin/backup-settings',{...idle,directory:root})).status,400);
  const link=join(temp,'outside-link');
  const {symlink}=await import('node:fs/promises');
  await symlink(root,link,'junction');
  assert.equal((await admin('PUT','admin/backup-settings',{...idle,directory:link})).status,422);
  const latest=archive[2],lastAsset=assets[0];
  const requests=await Promise.all([
    admin('POST','admin/backups'),anotherAdmin('POST','admin/backups'),
    staff('PUT','workorders/'+latest.order.id+'/inspections/'+lastAsset.id,
      {status:'已检查',version:latest.versions[lastAsset.id],counts:{老鼠:7}},'employee-while-creating-backup')
  ]);
  assert.deepEqual(requests.slice(0,2).map(item=>item.status).sort(),[202,409]);
  assert.equal(requests[2].status,200,JSON.stringify(requests[2].value));
  const id=requests.find(item=>item.status===202).value.id;
  const result=await finished(admin,id);
  assert.equal(result.status,'success',result.error);
  const folder=join(idle.directory,id);
  const snapshot=await verifySnapshot(folder,{id,version:0});
  assert.ok(snapshot.manifest.fileCount>=5);
  assert.equal(snapshot.sums['files/'+archive[0].file.id].sha256,archive[0].file.digest);
  assert.equal((await ok(admin,'POST','admin/backups/'+id+'/verify')).integrity,'valid');
  const tarFile=join(temp,'download.tar');
  const tar=await ok(admin,'GET','admin/backups/'+id+'/download');
  await writeFile(tarFile,tar);
  const unpacked=join(temp,'received');
  await mkdir(unpacked);
  assert.equal(spawnSync('tar',['-xf',tarFile,'-C',unpacked]).status,0);
  assert.deepEqual((await verifySnapshot(unpacked,{id})).sums,snapshot.sums);
  const moved=join(temp,'other-computer');
  assert.equal(spawnSync(process.execPath,['shared/backup.mjs','restore',unpacked,moved],{cwd:app,encoding:'utf8'}).status,0);
  const alternate=new DatabaseSync(join(moved,'simax.sqlite'),{readOnly:true});
  assert.equal(alternate.prepare('SELECT count(*) n FROM sessions').get().n,0);
  alternate.close();

  const badFolder=join(temp,'moved-backup');
  await rename(folder,badFolder);
  assert.equal((await admin('POST','admin/restore/prepare',{backupId:id})).status,422);
  await rename(badFolder,folder);
  const file=join(folder,'files',archive[0].file.id),good=await readFile(file);
  await rm(file);
  assert.equal((await admin('POST','admin/restore/prepare',{backupId:id})).status,422);
  await writeFile(file,Buffer.alloc(good.length,65));
  assert.match((await admin('POST','admin/restore/prepare',{backupId:id})).value.error,/SHA256/);
  await writeFile(file,good);
  const dbfile=join(folder,'simax.sqlite'),goodDb=await readFile(dbfile);
  const damaged=Buffer.alloc(goodDb.length,0);
  await writeFile(dbfile,damaged);
  assert.equal((await admin('POST','admin/restore/prepare',{backupId:id})).status,422);
  const sumsPath=join(folder,'checksums.json'),originalSums=await readFile(sumsPath),changed=JSON.parse(originalSums);
  changed['simax.sqlite'].sha256=createHash('sha256').update(damaged).digest('hex');
  await writeFile(sumsPath,JSON.stringify(changed));
  assert.match((await admin('POST','admin/restore/prepare',{backupId:id})).value.error,/SQLite 校验失败/);
  await writeFile(sumsPath,originalSums);
  await writeFile(dbfile,goodDb);
  const metadata=join(folder,'manifest.json'),goodManifest=await readFile(metadata);
  await writeFile(metadata,JSON.stringify({...JSON.parse(goodManifest),databaseVersion:999}));
  assert.match((await admin('POST','admin/restore/prepare',{backupId:id})).value.error,/版本/);
  await writeFile(metadata,goodManifest);

  const deleted=await ok(admin,'GET','drawings/backup-deleted/deletion-impact');
  await ok(admin,'DELETE','drawings/backup-deleted',{version:deleted.version,impactToken:deleted.impactToken,reason:'备份后删除'},'delete-after-backup');
  await ok(admin,'PUT','customers/'+first,{...customers[0],name:'新名称'});
  await ok(admin,'POST','customers',{name:'快照后新增'});
  await ok(admin,'PUT','users/'+employee.id+'/permissions',{permissionVersion:employee.permissionVersion+1,customerIds:[],modulePermissions:[],actionPermissions:{}});
  const preparation=await ok(admin,'POST','admin/restore/prepare',{backupId:id});
  const commit={backupId:id,token:preparation.token,confirmed:true,confirmedTime:preparation.backup.finishedAt,password:secret};
  assert.equal((await anotherAdmin('POST','admin/restore',commit)).status,409);
  assert.equal((await admin('POST','admin/restore',{...commit,confirmedTime:'wrong'})).status,400);
  assert.equal((await admin('POST','admin/restore',{...commit,password:'wrong password'})).status,401);
  // Use the other administrator's authenticated request to represent an already arriving field save.
  const workerCookie=(await api(base)('POST','login',{username:'admin',password:secret})).cookie;
  let writer;
  const change=JSON.stringify({status:'已检查',version:2,counts:{老鼠:8}});
  const drained=new Promise((resolve,reject)=>{
    writer=httpRequest(new URL('api/workorders/'+latest.order.id+'/inspections/'+lastAsset.id,base),
      {method:'PUT',headers:{Cookie:workerCookie,'Content-Type':'application/json','Content-Length':Buffer.byteLength(change),
        'Idempotency-Key':'arrived-before-maintenance'}},response=>{
        response.resume();response.on('end',()=>resolve(response.statusCode));
      });
    writer.on('error',reject);writer.write(change.slice(0,5));
  });
  await sleep(70);
  const job=await ok(admin,'POST','admin/restore',commit);
  assert.equal((await admin('GET','customers')).status,503);
  assert.equal((await admin('DELETE','admin/backups/'+id,{confirmId:id})).status,503);
  writer.end(change.slice(5));
  assert.equal(await drained,200);
  await wait(async()=>{const result=await api(base)('GET','status');return !result.value.maintenance;});
  assert.equal((await admin('GET','me')).status,401);
  assert.equal((await staff('GET','me')).status,401);
  const recovered=await login(base),recoveredStaff=await login(base,employee.username,employeePassword);
  const recovery=await ok(recovered,'GET','admin/restore/'+job.id);
  assert.equal(recovery.status,'success',recovery.error);
  assert.ok(recovery.protectionId.startsWith('pre_restore_'));
  assert.deepEqual((await ok(recovered,'GET','customers')).map(item=>item.name).sort(),customers.map(item=>item.name).sort());
  assert.equal((await ok(recovered,'GET','service-units')).length,2);
  assert.equal((await ok(recovered,'GET','contracts')).length,2);
  assert.equal((await ok(recovered,'GET','workorders')).length,3);
  assert.equal((await ok(recovered,'GET','drawings')).length,2);
  assert.equal((await ok(recovered,'GET','labels/'+batch.id)).facilityIds.length,2);
  assert.equal((await ok(recoveredStaff,'GET','qr/'+assets[0].qrToken)).id,assets[0].id);
  assert.equal((await ok(recovered,'GET','qr/'+discard.facilities[0].qrToken)).id,discard.facilities[0].id);
  assert.deepEqual((await ok(recoveredStaff,'GET','me')).customerIds,[first]);
  for(const {order,file,content} of archive.slice(0,2)){
    const stored=await ok(recovered,'GET','workorders/'+order.id+'/archive');
    assert.equal(stored.fileId,file.id);
    assert.equal(stored.inspections.length,2);
    const restoredPdf=await ok(recovered,'GET','files/'+file.id+'?inline=1');
    assert.deepEqual(restoredPdf,content);
    if(process.env.SIMAX_QA_EVIDENCE_DIR)
      await writeFile(join(process.env.SIMAX_QA_EVIDENCE_DIR,order.name+'.pdf'),restoredPdf);
  }
  assert.deepEqual(await ok(recovered,'GET','files/'+plan.id),pdf('Published drawing'));
  assert.deepEqual(await ok(recovered,'GET','files/'+signature.id),png);
  await verifySnapshot(join(idle.directory,recovery.protectionId));
  const logs=await readFile(join(stateDirectory(root),'operations.ndjson'),'utf8');
  for(const event of ['backup_started','backup_completed','backup_verification_failed','backup_downloaded','restore_started','restore_completed'])
    assert.ok(logs.includes(event),event);
  assert.ok(!logs.includes(secret));
  assert.equal((await recovered('DELETE','admin/backups/'+id,{confirmId:'wrong'})).status,400);
  assert.equal((await ok(recovered,'DELETE','admin/backups/'+id,{confirmId:id})).ok,true);
  assert.equal((await recovered('GET','admin/backups/'+id)).status,404);
  await ok(recovered,'PUT','admin/backup-settings',{...idle,retain:7});
  const generated=[];
  for(let i=0;i<8;i++){
    const item=await ok(recovered,'POST','admin/backups');
    generated.push(item.id);
    assert.equal((await finished(recovered,item.id)).status,'success');
    await wait(async()=>!(await ok(recovered,'GET','admin/backups')).active);
  }
  const retained=(await ok(recovered,'GET','admin/backups')).backups.map(item=>item.id);
  assert.ok(retained.includes(recovery.protectionId));
  assert.ok(!retained.includes(generated[0]));
  assert.deepEqual(new Set(retained.filter(id=>id.startsWith('backup_'))),new Set(generated.slice(1)));
  assert.match(await readFile(join(stateDirectory(root),'operations.ndjson'),'utf8'),/自动保留清理/);
});

test('scheduler catches up once per local date, preserves settings and records disk/path failures',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'simax-r6-schedule-'));
  const root=join(temp,'data'),storage=join(temp,'storage');
  const backend=sharedBackend(root);
  t.after(async()=>{backend.db.close();await rm(temp,{recursive:true,force:true});});
  const at=new Date(2026,11,12,10,0);
  const options={root,staticRoot:join(app,'h5'),getBackend:()=>backend,
    checkSpace:async()=>{},now:()=>at};
  let store=openBackupState(root);
  let service=createBackupService({...options,store});
  await service.configure('qa',{enabled:true,time:'10:01',retain:7,directory:storage});
  at.setDate(at.getDate()+1);
  service.tick(); // Today's slot has not arrived; catch yesterday's missed execution.
  await wait(()=>!service.busy);
  assert.equal(store.data.backups.length,1);
  assert.equal(store.data.backups[0].status,'success');
  assert.equal(store.data.backups[0].type,'auto');
  store.close();
  store=openBackupState(root);
  try{
    service=createBackupService({...options,store});
    assert.equal(service.settings().time,'10:01');
    service.tick();
    assert.equal(store.data.backups.length,1);
    at.setDate(at.getDate()+1);
    const spare=join(temp,'storage-unavailable');
    await rename(storage,spare);
    await writeFile(storage,'mount is unavailable');
    service.tick();
    await wait(()=>!service.busy);
    assert.equal(store.data.backups[0].status,'failed');
    assert.ok(store.data.backups[0].error);
    assert.equal(store.data.backups[1].status,'success');
    await rm(storage);
    await rename(spare,storage);
    const lowDisk=createBackupService({...options,store,checkSpace:async()=>{throw operationError('磁盘剩余空间不足',507);}});
    lowDisk.manual('qa');
    await wait(()=>!lowDisk.busy);
    assert.match(store.data.backups[0].error,/空间不足/);
    assert.equal(backend.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  }finally{store.close();}
});

test('a killed backup process is recorded and the earlier verified backup remains available',async t=>{
  const env=await fixture(t);
  let admin=await login(env.server.base);
  const first=await ok(admin,'POST','admin/backups');
  assert.equal((await finished(admin,first.id)).status,'success');
  // The file is deliberately unreferenced to also verify that the complete files tree is copied.
  await writeFile(join(env.root,'files','large-test-attachment'),Buffer.alloc(24*1024*1024,7));
  const interrupted=await ok(admin,'POST','admin/backups');
  assert.equal((await admin('GET','admin/backups/'+interrupted.id)).value.status,'running');
  await env.restart('SIGKILL');
  admin=await login(env.server.base);
  assert.equal((await ok(admin,'GET','admin/backups/'+interrupted.id)).status,'failed');
  assert.equal((await ok(admin,'POST','admin/backups/'+first.id+'/verify')).integrity,'valid');
});

for(const point of ['original-parked','candidate-installed'])test('startup rolls back when the restore process dies at '+point,async t=>{
  const temp=await mkdtemp(join(tmpdir(),'simax-r6-rollback-'));
  const root=join(temp,'shared-data'),source=join(temp,'source'),number=await port();
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const childCode=[
    "import {sharedBackend} from './shared/backend.mjs';",
    "import {createBackupService} from './shared/backup-service.mjs';",
    "import {openBackupState} from './shared/backup-state.mjs';",
    "const root=process.env.SIMAX_DATA_DIR;",
    "const store=openBackupState(root);",
    "let db=sharedBackend(root);",
    "const service=createBackupService({root,staticRoot:process.cwd()+'/h5',store,getBackend:()=>db,pauseBusiness:()=>({drained:Promise.resolve(),release(){}}),",
    "stopDatabase:()=>{db.db.close();db=null;},openDatabase:()=>{db=sharedBackend(root);},onSwitch:stage=>{if(stage==="+JSON.stringify(point)+")process.kill(process.pid,'SIGKILL');}});",
    "const old=service.manual('qa');",
    "while(service.busy)await new Promise(resolve=>setTimeout(resolve,15));",
    "db.db.exec('CREATE TABLE must_survive_restart (note TEXT); INSERT INTO must_survive_restart VALUES (\\'original still exists\\')');",
    "const {token,backup}=await service.prepare(old.id,'qa','test-session');",
    "service.restore({backupId:old.id,token,confirmed:true,confirmedTime:backup.finishedAt},'qa','test-session',()=>{});"
  ].join('\n');
  const child=spawn(process.execPath,['--eval',childCode],{cwd:app,
    env:{...process.env,SIMAX_DATA_DIR:root,SIMAX_BACKUP_DIR:source,SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:secret},stdio:['ignore','pipe','pipe']});
  let stderr='';
  child.stderr.on('data',chunk=>{stderr+=chunk;});
  const [code,signal]=await once(child,'exit');
  assert.equal(signal==='SIGKILL'||signal==null&&code===1,true,'child exited '+code+' signal '+signal+' '+stderr);
  assert.equal(existsSync(root),point==='candidate-installed');
  const state=JSON.parse(await readFile(join(stateDirectory(root),'state.json'),'utf8'));
  const job=state.restores[0];
  const parked=restorePaths(root,job.id).original;
  assert.ok(existsSync(parked));
  const server=start(root,number,{windowsLauncher:true});
  t.after(()=>server.close());
  await server.ready();
  assert.equal(existsSync(parked),false);
  const actual=new DatabaseSync(join(root,'simax.sqlite'),{readOnly:true});
  assert.equal(actual.prepare('SELECT note FROM must_survive_restart').get().note,'original still exists');
  actual.close();
  const admin=await login(server.base);
  assert.equal((await ok(admin,'GET','admin/restore/'+job.id)).status,'failed');
  assert.ok((await ok(admin,'GET','admin/backups')).backups.some(item=>item.type==='pre-restore'&&item.status==='success'));
  await server.close();
});
