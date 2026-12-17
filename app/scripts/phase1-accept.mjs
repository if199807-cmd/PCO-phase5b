import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url));
const evidence=join(root,'docs','report-upgrade','phase1','evidence');
mkdirSync(evidence,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase1-accept-'));
const password='Phase1-Accept-2026';
const port=31961;

function start(){
  const child=spawn(process.execPath,['start.mjs'],{
    cwd:root,
    env:{
      ...process.env,
      SIMAX_DATA_DIR:dataDir,
      SIMAX_ADMIN_USER:'admin',
      SIMAX_ADMIN_PASSWORD:password,
      SIMAX_HOST:'127.0.0.1',
      SIMAX_PORT:String(port),
      SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+port,
      SIMAX_PUBLIC_ORIGIN:'',
      SIMAX_SECURE_COOKIE:'0',
      SIMAX_TEST_MODE:'0',
    },
    stdio:['ignore','pipe','pipe'],
  });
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
const customer=(await api(server.base,'POST','customers',{name:'防线验收客户'},login.cookie)).value;
const contract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'防线合同'},login.cookie)).value;
const points=Array.from({length:6},(_,index)=>({
  id:'p'+(index+1),code:'MY-00'+(index+1),type:'灭蝇灯',area:index<3?'仓储成品':'人流通道',
  defenseLine:index<2?'outer':index<4?'passage':'buffer',
}));
const published=(await api(server.base,'PUT','drawings/phase1-ui/publish',{
  customerId:customer.id,name:'防线验收图纸',document:{name:'防线验收图纸',points},points,
},login.cookie,{'Idempotency-Key':'phase1-ui-publish'})).value;
const lamp=published.facilities.find(row=>row.code==='MY-001');
const order=(await api(server.base,'POST','workorders',{contractId:contract.id,name:'WO-P1',date:'2026-12-16'},login.cookie)).value;
await api(server.base,'POST','workorders/'+order.id+'/tasks/initialize',undefined,login.cookie);
await api(server.base,'PUT','workorders/'+order.id+'/inspections/'+lamp.id,{
  status:'已检查',counts:{苍蝇:30,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},observedOn:'2026-11-28',
},login.cookie,{'Idempotency-Key':randomUUID()});
await api(server.base,'POST','facility-defense-line',{
  customerId:customer.id,facilityIds:[lamp.id],defenseLine:'passage',
},login.cookie,{'Idempotency-Key':'phase1-ui-batch'});
const history=(await api(server.base,'GET','facilities/'+lamp.id+'/history',undefined,login.cookie)).value;
writeFileSync(join(evidence,'facility-history.json'),JSON.stringify(history,null,2));

const executablePath=process.env.SIMAX_CHROME||process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||'';
const browser=executablePath
  ? await chromium.launch({executablePath,headless:true})
  : await chromium.launch({channel:'chrome',headless:true}).catch(()=>chromium.launch({headless:true}));
const context=await browser.newContext({viewport:{width:1440,height:1100},bypassCSP:true});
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

await page.goto(server.base+'/PCO虫控设施平面图.html',{waitUntil:'domcontentloaded'});
await page.locator('#mapCustomer').waitFor({timeout:15000});
await page.locator('#mapCustomer').selectOption(customer.id);
await page.getByRole('tab',{name:'设施管理'}).click();
await page.locator('#mapFacilityRows table').waitFor({timeout:15000});
const defenseText=await page.locator('#mapFacilityRows').innerText();
if(!defenseText.includes('第一道防线')&&!defenseText.includes('第二道防线'))
  throw new Error('设施列表未显示防线：'+defenseText.slice(0,500));
await page.screenshot({path:join(evidence,'facility-defense-list.png'),fullPage:true});

await page.goto(server.base+'/PCO共享巡查.html?order='+encodeURIComponent(order.id),{waitUntil:'domcontentloaded'});
await page.locator('#tasks li').first().waitFor({timeout:15000});
await page.screenshot({path:join(evidence,'patrol-defense.png'),fullPage:true});
await page.locator('#tasks li').filter({hasText:'MY-001'}).getByRole('button').click();
await page.locator('#inspectionDialog').waitFor();
const contextText=await page.locator('#inspectionContext').innerText();
if(!contextText.includes('防线'))throw new Error('巡查表单未显示防线：'+contextText);
await page.screenshot({path:join(evidence,'patrol-form-defense.png')});

await browser.close();
server.child.kill();
const report={
  customerId:customer.id,facilityId:lamp.id,qrToken:lamp.qrToken,orderId:order.id,
  historySample:history[0]&&{
    facilityId:history[0].facilityId,workorderId:history[0].workorderId,observedOn:history[0].observedOn,
    dateSource:history[0].dateSource,historicalDefenseLine:history[0].historicalDefenseLine,
    historicalDefenseLineLabel:history[0].historicalDefenseLineLabel,counts:history[0].counts,version:history[0].version,
  },
  errors,
};
writeFileSync(join(evidence,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
if(errors.length)throw new Error(errors.join('\n'));
