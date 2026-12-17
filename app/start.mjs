import catalog from './h5/js/module-catalog.js';
import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, extname, sep} from 'node:path';
import {networkInterfaces} from 'node:os';
import {fileURLToPath} from 'node:url';
import {openCompanyBackend} from './shared/backend.mjs';
import {canonicalData} from './shared/backup-state.mjs';
import {createLocalCompanyResources} from './shared/company-resources.mjs';
import {createLocalCompanyMaintenance} from './shared/company-maintenance.mjs';
import {startBackupScheduler} from './shared/backup-scheduler.mjs';

const host = process.env.SIMAX_HOST||'127.0.0.1';
const port = Number(process.env.SIMAX_PORT||31879);
const browserHost=host==='0.0.0.0'?'127.0.0.1':host;
/* 始终允许本进程实际监听地址；避免父进程残留的 SIMAX_ALLOWED_HOSTS（旧端口）导致本机探针/测试全部 400 */
const hosts = new Set((process.env.SIMAX_ALLOWED_HOSTS||'').split(',').map(value=>value.trim()).filter(Boolean));
hosts.add(browserHost+':'+port);
hosts.add('127.0.0.1:'+port);
hosts.add('localhost:'+port);
if(process.env.SIMAX_PUBLIC_ORIGIN){
  try{
    const origin=new URL(process.env.SIMAX_PUBLIC_ORIGIN);
    if(origin.hostname){
      hosts.add(origin.host);
      hosts.add(origin.hostname);
      const explicitPort=origin.port||(origin.protocol==='https:'?'443':origin.protocol==='http:'?'80':'');
      if(explicitPort) hosts.add(origin.hostname+':'+explicitPort);
    }
  }catch{
    console.error('SIMAX_PUBLIC_ORIGIN 不是有效地址，正式域名不会自动加入 Host 允许列表。');
  }
}
if(!process.env.SIMAX_DATA_DIR){
  console.error('共享服务暂时不可用，请使用共享启动脚本，或设置 SIMAX_DATA_DIR。');
  process.exit(1);
}
const root = fileURLToPath(new URL('./h5',import.meta.url));
const home = 'PCO工作台.html';
const backupPage='系统数据备份与恢复.html';
const dataRoot=canonicalData(process.env.SIMAX_DATA_DIR);
const company=createLocalCompanyResources(dataRoot);
let backend;
let draining=false,activeRequests=0,onDrained;
function openDatabase(){if(!backend)backend=openCompanyBackend(company);}
function stopDatabase(){if(backend){backend.close();backend=null;}}
function pauseBusiness(){
  draining=true;
  const drained=activeRequests?new Promise(resolve=>{onDrained=resolve;}):Promise.resolve();
  return {drained,release(){draining=false;}};
}
const maintenance=createLocalCompanyMaintenance(company,{staticRoot:root,getBackend:()=>backend,pauseBusiness,stopDatabase,openDatabase});
await maintenance.recoverOnStart();
openDatabase();
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.png':'image/png'};
const policy = "default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; frame-src 'self' blob:; media-src 'self' blob:; object-src 'none'; form-action 'self'; base-uri 'none'";

const server=createServer(async (request,response)=>{
  response.setHeader('Content-Security-Policy',policy);
  response.setHeader('Cache-Control','no-store');
  response.setHeader('X-Content-Type-Options','nosniff');
  if (!hosts.has(request.headers.host)) {
    response.writeHead(400).end('Use http://'+host+':'+port+'/');
    return;
  }
  const url=new URL(request.url,'http://localhost');
  if(url.pathname==='/api/status'&&request.method==='GET'){
    response.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});
    response.end(JSON.stringify({shared:true,maintenance:draining||!backend,testMode:process.env.SIMAX_TEST_MODE==='1'}));return;
  }
  if(url.pathname.startsWith('/api/admin/')){
    if(!draining||url.pathname.match(/^\/api\/admin\/restore\/[a-f0-9-]{36}$/)&&request.method==='GET'){
      await maintenance.handle(request,response,url);return;
    }
  }
  if(url.pathname.startsWith('/api/')){
    if(draining||!backend){
      response.writeHead(503,{'Content-Type':'application/json; charset=utf-8','Retry-After':'5'});
      response.end(JSON.stringify({code:'maintenance',error:'共享服务正在恢复数据，请稍后重试。'}));return;
    }
    activeRequests++;
    try{await backend.handle(request,response,url);}
    finally{if(--activeRequests===0&&onDrained){onDrained();onDrained=null;}}
    return;
  }
  if (request.method!=='GET' && request.method!=='HEAD') {
    response.writeHead(405,{Allow:'GET, HEAD'}).end();
    return;
  }
  try {
    const path=decodeURIComponent(new URL(request.url,'http://'+host).pathname);
    const file=resolve(root,'.'+(path==='/'?'/'+home:path));
    if(!file.startsWith(root+sep)){response.writeHead(404).end('Not found');return;}
    const type=types[extname(file)];
    if(!type){response.writeHead(404).end('Not found');return;}
    const page=file.slice(root.length+1),module=catalog.pages[page];
    const isPage=extname(file)==='.html';
    let identity;
    if(isPage){
      if(draining||!backend){
        response.writeHead(503,{'Content-Type':'text/plain; charset=utf-8','Retry-After':'5'}).end('共享服务正在恢复数据，请稍后重试。');return;
      }
      try{identity=backend.sessionFor(request);}
      catch(error){if(error.status!==401&&error.code!=='password_change_required')throw error;}
    }
    const user=identity?.u;
    if((module&&module!=='home'&&page!=='PCO共享巡查.html')||page==='审批通知.html'||page===backupPage){
      if(!user){response.writeHead(302,{Location:'/?returnTo='+encodeURIComponent(page+url.search)}).end();return;}
      if(page===backupPage?!maintenance.canManage(identity.context):page==='审批通知.html'?identity.context.principal.role!=='admin':!backend.canModule(user,module)){
        response.writeHead(403,{'Content-Type':'text/plain; charset=utf-8'}).end('没有此页面的访问权限。');return;
      }
    }
    let data=await readFile(file);
    if(isPage){
      const scope=user?{tenantId:user.role==='admin'?(user.tenant==='default'?null:'shared-company-'+user.tenant):'shared-user-'+user.id,
        tenantRole:user.role}:{tenantId:'signed-out',tenantRole:'employee'};
      const encoded=encodeURIComponent(JSON.stringify(scope));
      data=data.toString('utf8').replace(/<head(?:\s[^>]*)?>/i,tag=>tag+
        '<meta name="simax-draft-scope" content="'+encoded+'"><script src="/js/tenant-scope.js"></script>');
    }
    response.writeHead(200,{'Content-Type':type}).end(request.method==='HEAD'?undefined:data);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).on('error',error=>{
  console.error('Cannot start local server:',error.message);
  if(error.code==='EADDRINUSE') console.error('Close the previous Simax or identify the process listening on this port before restarting.');
  process.exitCode=1;
}).listen(port,host,()=>{
  startBackupScheduler(()=>{if(!draining&&backend)maintenance.tick();});
  const url = 'http://'+browserHost+':'+port+'/';
  console.log('Simax local test: '+url);
  console.log('Check service status: '+url+'api/status');
  if(backend){
    console.log('SQLite data: '+dataRoot);
    for(const address of Object.values(networkInterfaces()).flat())if(address.family==='IPv4'&&!address.internal)
      console.log('LAN IPv4: '+address.address+' (http://'+address.address+':'+port+'/ when enabled)');
  }
  if (process.platform==='win32' && process.argv.includes('--open')) {
    execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],error=>{
      if (error) console.log('Open this URL in your browser: '+url);
    });
  }
});
