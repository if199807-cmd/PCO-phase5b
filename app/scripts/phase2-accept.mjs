import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url));
const evidence=join(root,'docs','report-upgrade','phase2','evidence');
mkdirSync(evidence,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase2-accept-'));
const password='Phase2-Accept-2026';
const port=31962;
const fly=n=>({苍蝇:n,蚊子:n?1:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0});

function start(){
  const child=spawn(process.execPath,['start.mjs'],{cwd:root,env:{...process.env,SIMAX_DATA_DIR:dataDir,SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:password,SIMAX_HOST:'127.0.0.1',SIMAX_PORT:String(port),SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+port,SIMAX_PUBLIC_ORIGIN:'',SIMAX_SECURE_COOKIE:'0',SIMAX_TEST_MODE:'0'},stdio:['ignore','pipe','pipe']});
  let log='';
  child.stdout.on('data',chunk=>{log+=chunk;});
  child.stderr.on('data',chunk=>{log+=chunk;});
  return {child,log:()=>log,base:'http://127.0.0.1:'+port};
}
async function waitUp(server){
  const deadline=Date.now()+20000;
  while(Date.now()<deadline){
    if(server.child.exitCode!=null)throw new Error(server.log());
    try{if((await fetch(server.base+'/api/status')).ok)return;}catch{}
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  throw new Error(server.log()||'server did not start');
}
async function api(base,method,path,data,cookie,extra={}){
  const headers={'Content-Type':'application/json',...extra};
  if(cookie)headers.Cookie=cookie;
  const response=await fetch(base+'/api/'+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data)});
  const value=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(method+' '+path+' '+response.status+' '+JSON.stringify(value));
  return {value,cookie:response.headers.get('set-cookie')?.split(';')[0]||cookie};
}

const server=start();
await waitUp(server);
const login=await api(server.base,'POST','login',{username:'admin',password});
const customer=(await api(server.base,'POST','customers',{name:'阶段2验收客户'},login.cookie)).value;
const contract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'阶段2合同'},login.cookie)).value;
const published=(await api(server.base,'PUT','drawings/phase2-ui/publish',{
  customerId:customer.id,name:'阶段2图',document:{points:[
    {id:'a',code:'MY-A',type:'灭蝇灯',area:'仓储',defenseLine:'outer'},
    {id:'b',code:'MY-B',type:'灭蝇灯',area:'通道',defenseLine:'passage'},
    {id:'c',code:'SB-1',type:'粘鼠板',area:'仓储',defenseLine:'buffer'},
    {id:'d',code:'SE-1',type:'鼠饵站',area:'外环境',defenseLine:'outer'},
  ]},points:[
    {id:'a',code:'MY-A',type:'灭蝇灯',area:'仓储',defenseLine:'outer'},
    {id:'b',code:'MY-B',type:'灭蝇灯',area:'通道',defenseLine:'passage'},
    {id:'c',code:'SB-1',type:'粘鼠板',area:'仓储',defenseLine:'buffer'},
    {id:'d',code:'SE-1',type:'鼠饵站',area:'外环境',defenseLine:'outer'},
  ],
},login.cookie,{'Idempotency-Key':'phase2-ui-publish'})).value;
const byCode=Object.fromEntries(published.facilities.map(row=>[row.code,row]));
async function inspect(name,date,facility,counts){
  const order=(await api(server.base,'POST','workorders',{contractId:contract.id,name,date},login.cookie)).value;
  await api(server.base,'POST','workorders/'+order.id+'/tasks/initialize',undefined,login.cookie);
  await api(server.base,'PUT','workorders/'+order.id+'/inspections/'+facility.id,{status:'已检查',counts,observedOn:date},login.cookie,{'Idempotency-Key':randomUUID()});
}
await inspect('WO-1','2026-12-01',byCode['MY-A'],fly(10));
await inspect('WO-2','2026-12-08',byCode['MY-A'],fly(18));
await inspect('WO-3','2026-12-15',byCode['MY-A'],fly(25));
await inspect('WO-B','2026-12-08',byCode['MY-B'],{苍蝇:4,蚊子:1,绿化飞虫:2,仓储害虫:0,卫生性飞虫:0,其他:0});
await inspect('WO-R','2026-12-08',byCode['SB-1'],{老鼠:2});
await inspect('WO-S','2026-12-08',byCode['SE-1'],{'盗食情况':'少量盗食'});
const sample=(await api(server.base,'GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&pest=苍蝇',undefined,login.cookie)).value;
writeFileSync(join(evidence,'monitoring-stats-sample.json'),JSON.stringify({
  filter:sample.filter,totals:sample.totals,flyLampTotal:sample.flyLampTotal,validWorkorderCount:sample.validWorkorderCount,
  series:sample.series,bait:sample.bait,rodent:sample.rodent,defense:sample.defense,records:sample.records?.slice(0,8),
},null,2));
if(sample.totals.苍蝇!==53+4)throw new Error('页面数据源不是 57 只苍蝇：'+sample.totals.苍蝇);

async function launchBrowser(){
  const executablePath=process.env.SIMAX_CHROME||process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||'';
  if(executablePath)return chromium.launch({executablePath,headless:true});
  try{return await chromium.launch({channel:'chrome',headless:true});}catch{}
  return chromium.launch({headless:true});
}
const browser=await launchBrowser();
const context=await browser.newContext({viewport:{width:1440,height:1100}});
const page=await context.newPage();
const errors=[];
page.on('pageerror',error=>errors.push(String(error)));
await page.goto(server.base+'/PCO工作台.html',{waitUntil:'domcontentloaded'});
await page.locator('#sxaSharedName').fill('admin');
await page.locator('#sxaSharedPassword').fill(password);
const navigated=page.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}).catch(()=>null);
await page.locator('#sxaSharedForm button[type=submit]').click();
await navigated;
await page.goto(server.base+'/PCO虫害监测分析.html',{waitUntil:'domcontentloaded'});
await page.locator('#customer').waitFor({timeout:15000});
await page.locator('#customer').selectOption(customer.id);
await page.locator('#preset').selectOption('custom');
await page.locator('details summary').click();
await page.locator('#grain').selectOption('day');
await page.locator('#from').fill('2026-12-01');
await page.locator('#to').fill('2026-12-31');
await page.locator('#reload').click();
await page.getByText('统计已更新').waitFor({timeout:15000});
const overview=await page.locator('#metrics').innerText();
if(!overview.includes(String(sample.flyLampTotal)))throw new Error('概览没有真实合计：'+overview+' 期望 '+sample.flyLampTotal);
await page.screenshot({path:join(evidence,'fly-overview.png')});
await page.getByRole('button',{name:'单设备历史'}).click();
await page.locator('#facilities input').first().check();
await page.locator('#reload').click();
await page.getByText('统计已更新').waitFor();
await page.screenshot({path:join(evidence,'device-curve.png')});
await page.locator('#clearFacilities').click();
await page.getByRole('button',{name:'多设备对比与汇总'}).click();
await page.locator('#reload').click();
await page.getByText('统计已更新').waitFor();
await page.screenshot({path:join(evidence,'multi-device.png')});
await page.getByRole('button',{name:'鼠类防制'}).click();
await page.screenshot({path:join(evidence,'rodent-defense.png')});
await page.getByRole('button',{name:'区域及防线'}).click();
await page.screenshot({path:join(evidence,'defense-area.png')});
await page.getByRole('button',{name:'飞虫防制'}).click();
await page.screenshot({path:join(evidence,'fly-species.png')});
await page.getByRole('button',{name:'监测数据明细'}).click();
await page.locator('#rows tr').first().waitFor();
await page.locator('#rows').scrollIntoViewIfNeeded();
const detail=await page.locator('#rows').innerText();
if(!detail.includes('MY-A')||!detail.includes('10'))throw new Error('明细无法追溯：'+detail.slice(0,300));
await page.screenshot({path:join(evidence,'detail-trace.png')});
await browser.close();
server.child.kill();
if(errors.length)throw new Error(errors.join('\n'));
console.log('phase2 ui ok');
