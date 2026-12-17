import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url));
const evidence=join(root,'docs','report-upgrade','phase3','evidence');
mkdirSync(evidence,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase3-accept-'));
const password='Phase3-Accept-2026';
const port=31964;
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';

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
async function launchBrowser(){
  const executablePath=process.env.SIMAX_CHROME||process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||'';
  if(executablePath)return chromium.launch({executablePath,headless:true});
  try{return await chromium.launch({channel:'chrome',headless:true});}catch{}
  return chromium.launch({headless:true});
}

const server=start();
await waitUp(server);
const login=await api(server.base,'POST','login',{username:'admin',password});
const customer=(await api(server.base,'POST','customers',{name:'阶段3验收客户'},login.cookie)).value;
const contract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'阶段3合同'},login.cookie)).value;
const first=(await api(server.base,'POST','workorders',{contractId:contract.id,name:'WO-P3-1',date:'2026-12-01'},login.cookie)).value;
const second=(await api(server.base,'POST','workorders',{contractId:contract.id,name:'WO-P3-2',date:'2026-12-16'},login.cookie)).value;
const photo=(await api(server.base,'POST','files',{customerId:customer.id,type:'image/png',base64:png},login.cookie)).value;
const issue=(await api(server.base,'POST','issues',{
  customerId:customer.id,contractId:contract.id,workorderId:first.id,
  category:'门窗及通道问题',title:'物流入口门缝',description:'物流入口门缝约8毫米',risk:'高',party:'甲方负责',
  measure:'封堵至3毫米以内',foundOn:'2026-12-01',photoIds:[photo.id],
},login.cookie,{'Idempotency-Key':randomUUID()})).value;
const other=(await api(server.base,'POST','issues',{
  customerId:customer.id,contractId:contract.id,workorderId:first.id,
  category:'环境卫生问题',title:'地漏异味',description:'地漏周围有积水',risk:'低',party:'乙方负责',foundOn:'2026-12-02',
},login.cookie,{'Idempotency-Key':randomUUID()})).value;
await api(server.base,'POST','issues/'+other.id+'/reviews',{
  version:other.version,result:'已改善',reviewedOn:'2026-12-03',note:'已清理',
},login.cookie,{'Idempotency-Key':randomUUID()});
const stats=(await api(server.base,'GET','issue-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31',undefined,login.cookie)).value;
writeFileSync(join(evidence,'issue-stats-sample.json'),JSON.stringify(stats,null,2));
if(stats.trackedCount!==2||stats.improvedCount!==1||stats.rate!==50)throw new Error('验收统计不符合预期 '+JSON.stringify({tracked:stats.trackedCount,improved:stats.improvedCount,rate:stats.rate}));

let browser;
try{
const browserSession=await launchBrowser();
browser=browserSession;
const context=await browser.newContext({viewport:{width:1440,height:1100}});
const page=await context.newPage();
const errors=[];
page.on('pageerror',error=>errors.push(String(error)));
page.on('dialog',dialog=>dialog.accept());
await page.goto(server.base+'/PCO工作台.html',{waitUntil:'domcontentloaded'});
await page.locator('#sxaSharedName').fill('admin');
await page.locator('#sxaSharedPassword').fill(password);
const navigated=page.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}).catch(()=>null);
await page.locator('#sxaSharedForm button[type=submit]').click();
await navigated;
await page.goto(server.base+'/PCO问题整改管理.html?customerId='+encodeURIComponent(customer.id),{waitUntil:'domcontentloaded'});
await page.getByText('问题数据已从服务器更新').waitFor({timeout:15000});
await page.getByRole('button',{name:'全部问题'}).click();
await page.getByText('物流入口门缝').waitFor({timeout:15000});
await page.screenshot({path:join(evidence,'issue-list.png')});
await page.getByRole('button',{name:'详情'}).first().click();
await page.getByText('整改与复查').waitFor({timeout:10000});
await page.screenshot({path:join(evidence,'issue-detail.png')});
await page.locator('#closeDetail').click();
await page.locator('details summary').click();
await page.locator('#from').fill('2026-12-01');
await page.locator('#to').fill('2026-12-31');
await page.getByRole('button',{name:'整改统计分析'}).click();
await page.getByText('50%').waitFor({timeout:15000});
await page.screenshot({path:join(evidence,'improvement-rate.png')});

await page.goto(server.base+'/PCO现场施工服务工作单.html',{waitUntil:'domcontentloaded'});
await page.locator('#serviceCustomer').fill(customer.name);
await page.locator('#serviceCustomer').dispatchEvent('change');
await page.waitForFunction(()=>!document.getElementById('btnFromPlan').disabled,{timeout:15000});
await page.locator('#btnFromPlan').click();
await page.getByRole('button',{name:/WO-P3-2/}).click();
await page.locator('#issueReminderDialog').waitFor({timeout:15000});
const reminder=await page.locator('#issueReminderDialog').innerText();
if(!reminder.includes('物流入口门缝')||!reminder.includes('1'))throw new Error('施工提醒内容不对：'+reminder);
await page.screenshot({path:join(evidence,'construction-reminder.png')});
await page.getByRole('button',{name:'关闭提醒'}).click();
const banner=await page.locator('#issueReminder').innerText();
if(!banner.includes('历史待复查 1')||!banner.includes('高风险 1'))throw new Error('关闭弹窗后数量入口不对：'+banner);
const still=(await api(server.base,'GET','issues/'+issue.id,undefined,login.cookie)).value;
if(still.issue.status!=='待整改')throw new Error('关闭提醒改变了问题状态');

await page.setViewportSize({width:390,height:844});
await page.goto(server.base+'/PCO问题整改管理.html?customerId='+encodeURIComponent(customer.id)+'&create=1',{waitUntil:'domcontentloaded'});
await page.locator('#editor').waitFor({timeout:15000});
await page.screenshot({path:join(evidence,'mobile-register.png')});
await page.locator('#editor button[value=cancel]').click();
await page.locator('#editor').waitFor({state:'hidden',timeout:5000});
await page.getByRole('button',{name:'全部问题'}).click();
await page.getByText('物流入口门缝').waitFor({timeout:15000});
await page.getByRole('button',{name:'详情'}).first().click();
await page.getByText('提交复查').waitFor({timeout:10000});
await page.screenshot({path:join(evidence,'mobile-review.png')});
if(errors.length)throw new Error(errors.join('\n'));
console.log('phase3 ui ok');
}finally{
  await browser?.close();
  server.child.kill();
}
