import assert from 'node:assert/strict';
import {createHash,scryptSync} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {openCompanyBackend} from '../backend.mjs';
import {backupRoutes} from '../backup-routes.mjs';
import {createLocalCompanyResources} from '../company-resources.mjs';

const password='Existing-Test-Account!';
const owner={id:'existing-owner',username:'old-owner',tenant:'default',role:'admin',token:'stored-owner-session'};
const legacy={id:'existing-partition-admin',username:'old-partition-admin',tenant:'legacy-scope',role:'admin',token:'stored-legacy-session'};
const platform={id:'unrecognized-role',username:'fake-platform',tenant:'default',role:'platform-admin',token:'stored-platform-session'};

test('existing SQLite identities and sessions remain scoped to their deployment and legacy partition',async t=>{
  const temporary=await mkdtemp(join(tmpdir(),'simax-company-context-'));
  const dataRoot=join(temporary,'shared-data'),otherRoot=join(temporary,'other-deployment');
  let server,backend;
  t.after(async()=>{
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    backend?.close();
    await rm(temporary,{recursive:true,force:true});
  });
  await mkdir(dataRoot);
  const dbFile=join(dataRoot,'simax.sqlite');
  const original=new DatabaseSync(dbFile);
  try{
    original.exec(`
      CREATE TABLE users(id TEXT PRIMARY KEY, tenant TEXT NOT NULL, username TEXT UNIQUE NOT NULL,
        salt TEXT NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL, customers TEXT NOT NULL);
      CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expiry INTEGER NOT NULL);
    `);
    const salt='test-salt',hash=scryptSync(password,salt,64).toString('hex');
    for(const account of [owner,legacy,platform]){
      original.prepare('INSERT INTO users VALUES (?,?,?,?,?,?,?)')
        .run(account.id,account.tenant,account.username,salt,hash,account.role,'[]');
      original.prepare('INSERT INTO sessions VALUES (?,?,?)')
        .run(createHash('sha256').update(account.token).digest('hex'),account.id,Date.now()+600000);
    }
  }finally{original.close();}

  const company=createLocalCompanyResources(dataRoot);
  const other=createLocalCompanyResources(otherRoot);
  assert.throws(()=>openCompanyBackend({...company,storage:other.storage}),/上下文不匹配/);
  assert.throws(()=>openCompanyBackend({...company,database:other.database}),/上下文不匹配/);
  assert.equal(existsSync(otherRoot),false);
  backend=openCompanyBackend(company);
  const backupAdmin=backupRoutes({getBackend:()=>backend,tenantContext:company.tenantContext,
    service:{history:()=>({backups:[]})},store:{event(){}}});
  server=createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/admin/'))return backupAdmin(req,res,url);
    return backend.handle(req,res,url);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address='http://127.0.0.1:'+server.address().port+'/api/';
  const cookie=account=>account?'simax_session='+account.token:'';
  async function call(method,path,account,body,claimedTenant){
    const response=await fetch(address+path,{method,headers:{
      Cookie:cookie(account),'Content-Type':'application/json','X-Simax-Tenant':claimedTenant||'forged-tenant',
    },body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status,data:await response.json()};
  }
  const ownerContext=backend.sessionFor({headers:{cookie:cookie(owner)}}).context;
  const legacyContext=backend.sessionFor({headers:{cookie:cookie(legacy)}}).context;
  assert.equal(ownerContext.tenantId,legacyContext.tenantId);
  assert.equal(ownerContext.principal.dataPartition,owner.tenant);
  assert.equal(legacyContext.principal.dataPartition,legacy.tenant);
  assert.equal(company.tenantContext.canManageBackups(ownerContext),true);
  assert.equal(company.tenantContext.canManageBackups(legacyContext),false);
  assert.equal(company.tenantContext.canManageBackups(structuredClone(ownerContext)),false);
  assert.equal(other.tenantContext.canManageBackups(ownerContext),false);

  assert.equal((await call('GET','me?tenantId=legacy-scope',owner)).data.tenant,owner.tenant);
  assert.equal((await call('GET','me?tenantId=default',legacy)).data.tenant,legacy.tenant);
  assert.equal((await call('GET','me',platform)).status,401);
  assert.equal((await call('POST','login',null,{username:platform.username,password})).status,401);
  const loggedIn=await call('POST','login',null,{username:owner.username,password,tenantId:'legacy-scope'});
  assert.equal(loggedIn.status,200);
  assert.equal(loggedIn.data.tenant,owner.tenant);
  for(const attribute of ['dataRoot','database','storage','context'])assert.equal(Object.hasOwn(loggedIn.data,attribute),false);

  const created=await call('POST','customers?tenantId=legacy-scope',owner,{
    name:'Original company customer',tenant:'legacy-scope',tenantId:'legacy-scope',projectId:'legacy-scope',
  },'legacy-scope');
  assert.equal(created.status,201);
  assert.equal(backend.db.prepare('SELECT tenant FROM entities WHERE id=?').get(created.data.id).tenant,owner.tenant);
  assert.equal((await call('GET','customers/'+created.data.id+'?tenantId=default',legacy,undefined,'default')).status,404);
  assert.equal((await call('GET','admin/backups?tenantId=legacy-scope',owner)).status,200);
  assert.equal((await call('GET','admin/backups?tenantId=default',legacy,undefined,'default')).status,403);
  assert.equal((await call('POST','users',owner,{username:'new-platform',password,confirmPassword:password,role:'platform-admin'})).status,400);
  assert.throws(()=>company.storage.read('../simax.sqlite'),/附件标识/);
  assert.equal(existsSync(otherRoot),false);
});
