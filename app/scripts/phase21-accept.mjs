import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url));
const evidence=join(root,'docs','report-upgrade','phase2.1','evidence');
mkdirSync(evidence,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase21-accept-'));
const password='Phase21-Accept-2026';
const port=31963;
const fly=(flies,mosquitoes=0,green=0)=>({苍蝇:flies,蚊子:mosquitoes,绿化飞虫:green,仓储害虫:0,卫生性飞虫:0,其他:0});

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
const customer=(await api(server.base,'POST','customers',{name:'阶段2.1验收客户'},login.cookie)).value;
const other=(await api(server.base,'POST','customers',{name:'阶段2.1另一客户'},login.cookie)).value;
const contract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'阶段2.1合同'},login.cookie)).value;
const points=[
    {id:'lamp',code:'MY-55',type:'灭蝇灯',area:'仓储',site:'厂一',building:'主楼',floor:'1',defenseLine:'outer'},
    {id:'a',code:'SB-A',type:'粘鼠板',area:'一区',defenseLine:'outer'},
    {id:'b',code:'SB-B',type:'粘鼠板',area:'一区',defenseLine:'passage'},
    ...['outer','passage','buffer'].flatMap(line=>[
      {id:line+'-se',code:line+'-SE',type:'鼠饵站',area:line,defenseLine:line},
      {id:line+'-sb',code:line+'-SB',type:'粘鼠板',area:line,defenseLine:line},
    ]),
    ...Array.from({length:9},(_,index)=>({id:'m'+index,code:'MY-'+index,type:'灭蝇灯',area:'仓储',defenseLine:'buffer'})),
];
const published=(await api(server.base,'PUT','drawings/phase21-ui/publish',{
  customerId:customer.id,name:'阶段2.1图',document:{points},points,
},login.cookie,{'Idempotency-Key':'phase21-ui-publish'})).value;
const byCode=Object.fromEntries(published.facilities.map(row=>[row.code,row]));
async function inspect(name,date,rows){
  const order=(await api(server.base,'POST','workorders',{contractId:contract.id,name,date},login.cookie)).value;
  await api(server.base,'POST','workorders/'+order.id+'/tasks/initialize',undefined,login.cookie);
  for(const row of rows){
    await api(server.base,'PUT','workorders/'+order.id+'/inspections/'+row.id,{status:'已检查',counts:row.counts,observedOn:date},login.cookie,{'Idempotency-Key':randomUUID()});
  }
}
await inspect('WO-LAMP','2026-12-04',[{id:byCode['MY-55'].id,counts:fly(20,5,30)}]);
await inspect('WO-BOARD','2026-12-04',[
  {id:byCode['SB-A'].id,counts:{老鼠:1}},
  {id:byCode['SB-B'].id,counts:{老鼠:0}},
]);
await inspect('WO-TREND','2026-12-08',['outer','passage','buffer'].flatMap(line=>[
  {id:byCode[line+'-SE'].id,counts:{'盗食情况':'少量盗食'}},
  {id:byCode[line+'-SB'].id,counts:{老鼠:1}},
]));
await inspect('WO-MANY','2026-12-05',Array.from({length:9},(_,index)=>({id:byCode['MY-'+index].id,counts:fly(1)})));
const outer=(await api(server.base,'GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&defenseLine=outer&facilityIds='+[byCode['SB-A'].id,byCode['SB-B'].id].join(','),undefined,login.cookie)).value;
if(outer.assignedPointCount!==1||outer.rodent.recommendedRate!==100)throw new Error('第一道防线分母不正确 '+JSON.stringify(outer.rodent));
const sample=(await api(server.base,'GET','monitoring-stats?customerId='+customer.id+'&from=2026-10-01&to=2026-12-31&grain=month',undefined,login.cookie)).value;
writeFileSync(join(evidence,'monitoring-stats-sample.json'),JSON.stringify({
  filter:sample.filter,applicableTotal:sample.applicableTotal,flyLampTotal:sample.flyLampTotal,
  assignedPointCount:sample.assignedPointCount,recordsTotal:sample.recordsTotal,recordsPage:sample.recordsPage,
  defenseTrends:sample.defenseTrends,rodent:sample.rodent,bait:sample.bait,ruleStatus:sample.ruleStatus,
},null,2));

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
await page.locator('#from').fill('2026-10-01');
await page.locator('#to').fill('2026-12-31');
await page.locator('#reload').click();
await page.getByText('统计已更新').waitFor({timeout:15000});
await page.locator('#chartLine').scrollIntoViewIfNeeded();
await page.screenshot({path:join(evidence,'overview.png')});
await page.locator('#customer').selectOption(other.id);
await page.getByText('已切换客户').waitFor({timeout:10000});
const cleared=await page.locator('#metrics').innerText();
if(cleared.trim())throw new Error('切换客户后仍显示旧统计：'+cleared);
await page.locator('#customer').selectOption(customer.id);
await page.locator('#reload').click();
await page.getByText('统计已更新').waitFor({timeout:15000});
await page.getByRole('button',{name:'单设备历史'}).click();
await page.locator('#facilitySearch').fill('MY-55');
await page.locator('#facilities input').first().check();
await page.locator('#reload').click();
await page.getByText('统计已更新').waitFor();
const deviceNote=await page.locator('#curveNote').innerText();
if(!deviceNote.includes('55'))throw new Error('单设备合计不是 55：'+deviceNote);
await page.locator('#chartLine').scrollIntoViewIfNeeded();
await page.screenshot({path:join(evidence,'device-total.png')});
await page.locator('#facilitySearch').fill('');
await page.locator('#clearFacilities').click();
for(let index=0;index<9;index++){
  await page.locator('#facilitySearch').fill('MY-'+index);
  await page.locator('#facilities input').first().check();
}
await page.locator('#facilitySearch').fill('');
await page.getByRole('button',{name:'多设备对比与汇总'}).click();
await page.locator('#reload').click();
await page.getByText('统计已更新').waitFor();
const compareNote=await page.locator('#curveNote').innerText();
if(!compareNote.includes('已选 9')||!compareNote.includes('其余'))throw new Error('多设备没有显示剩余数量：'+compareNote);
await page.locator('#curveNote').scrollIntoViewIfNeeded();
await page.screenshot({path:join(evidence,'compare-page.png')});
await page.locator('#clearFacilities').click();
await page.locator('#reload').click();
await page.getByText('统计已更新').waitFor();
await page.getByRole('button',{name:'鼠类防制'}).click();
const rodentNote=await page.locator('#curveNote').innerText();
if(!rodentNote.includes('第一道')||!rodentNote.includes('建议捕获率'))throw new Error('鼠类趋势缺失：'+rodentNote);
await page.locator('#curveNote').scrollIntoViewIfNeeded();
await page.screenshot({path:join(evidence,'rodent-trends.png')});
await page.getByRole('button',{name:'2026-12'}).click();
await page.getByText('统计已更新').waitFor({timeout:15000});
await page.locator('#rows tr').first().waitFor({timeout:15000});
const detail=await page.locator('#detailWrap').innerText();
if(!detail.includes('明细共')||!detail.includes('observedOn')&&!detail.includes('日期来源'))throw new Error('明细没有总数或日期来源：'+detail.slice(0,400));
await page.locator('#rows').scrollIntoViewIfNeeded();
await page.screenshot({path:join(evidence,'detail-page.png')});
await browser.close();
server.child.kill();
if(errors.length)throw new Error(errors.join('\n'));
console.log('phase21 ui ok');
