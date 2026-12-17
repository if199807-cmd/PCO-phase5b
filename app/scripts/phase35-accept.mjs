import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url));
const evidence=join(root,'docs','report-upgrade','phase3.5','evidence');
mkdirSync(evidence,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase35-accept-'));
const password='Phase35-Accept-2026';
const port=31965;
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const title='门缝<img src=x onerror="window.__xss=1">';

function start(){
  const child=spawn(process.execPath,['start.mjs'],{cwd:root,env:{...process.env,SIMAX_DATA_DIR:dataDir,SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:password,SIMAX_HOST:'127.0.0.1',SIMAX_PORT:String(port),SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+port,SIMAX_PUBLIC_ORIGIN:'',SIMAX_SECURE_COOKIE:'0',SIMAX_TEST_MODE:'0',SIMAX_MAIL_MODE:'mock'},stdio:['ignore','pipe','pipe']});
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
const customer=(await api(server.base,'POST','customers',{name:'阶段35验收客户',email:'owner@example.com',otherEmails:'copy@example.com',ccEmails:'cc@example.com'},login.cookie)).value;
const oldContract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'C01'},login.cookie)).value;
const nextContract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'C02'},login.cookie)).value;
const first=(await api(server.base,'POST','workorders',{contractId:oldContract.id,name:'WO-C01',date:'2026-12-01'},login.cookie)).value;
const current=(await api(server.base,'POST','workorders',{contractId:nextContract.id,name:'WO-C02',date:'2026-12-16'},login.cookie)).value;
const issue=(await api(server.base,'POST','issues',{
  customerId:customer.id,contractId:oldContract.id,workorderId:first.id,
  category:'门窗及通道问题',title,description:'描述含换行\n以及 <script>bad()</script> & "引号"',
  risk:'高',party:'甲方负责',foundOn:'2026-12-01',
},login.cookie,{'Idempotency-Key':randomUUID()})).value;
const drawing=(await api(server.base,'PUT','drawings/p35-ui/publish',{
  customerId:customer.id,name:'验收图',document:{points:[{id:'l',code:'MY-M',type:'灭蝇灯'}]},points:[{id:'l',code:'MY-M',type:'灭蝇灯'}],
},login.cookie,{'Idempotency-Key':randomUUID()})).value;
const facility=drawing.facilities[0];
const mailed=(await api(server.base,'POST','workorders',{contractId:nextContract.id,name:'WO-MAIL',date:'2026-12-02'},login.cookie)).value;
await api(server.base,'POST','workorders/'+mailed.id+'/tasks/initialize',undefined,login.cookie);
await api(server.base,'PUT','workorders/'+mailed.id+'/inspections/'+facility.id,{status:'已检查',counts:{苍蝇:1,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0},observedOn:'2026-12-02'},login.cookie,{'Idempotency-Key':randomUUID()});
const tasks=(await api(server.base,'GET','workorders/'+mailed.id+'/tasks',undefined,login.cookie)).value;
const sig=(await api(server.base,'POST','files',{customerId:customer.id,type:'image/png',base64:png},login.cookie)).value;
const pdf=(await api(server.base,'POST','files',{customerId:customer.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nphase35-ui\n%%EOF\n').toString('base64')},login.cookie)).value;
const archived=(await api(server.base,'POST','workorders/'+mailed.id+'/archive',{
  fileId:pdf.id,
  inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
  signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
  details:{meta:{workorderNo:mailed.no||mailed.name,date:'2026-12-02',customerId:customer.id,contractId:nextContract.id},devices:[]},
},login.cookie)).value;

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

await page.goto(server.base+'/PCO客户信息.html',{waitUntil:'domcontentloaded'});
await page.getByLabel('客户列表').getByText('阶段35验收客户').waitFor({timeout:15000});
await page.getByRole('button',{name:'编辑'}).first().click();
await page.locator('#fEmail').waitFor({timeout:10000});
const emailValue=await page.locator('#fEmail').inputValue();
if(emailValue!=='owner@example.com')throw new Error('客户邮箱没有恢复：'+emailValue);
await page.screenshot({path:join(evidence,'customer-email.png')});

await page.goto(server.base+'/PCO现场施工服务工作单.html',{waitUntil:'domcontentloaded'});
await page.locator('#serviceCustomer').fill(customer.name);
await page.locator('#serviceCustomer').dispatchEvent('change');
const contractLabel=nextContract.no||nextContract.name;
await page.locator('#serviceContract option[value="'+contractLabel+'"]').waitFor({state:'attached',timeout:15000});
await page.locator('#serviceContract').selectOption(contractLabel);
const planDeadline=Date.now()+15000;
while(Date.now()<planDeadline&&!await page.locator('#btnFromPlan').isEnabled())await page.waitForTimeout(200);
if(!await page.locator('#btnFromPlan').isEnabled())throw new Error('工单计划按钮没有启用 '+contractLabel+'\n'+errors.join('\n'));
await page.locator('#btnFromPlan').click();
await page.getByRole('button',{name:/WO-C02/}).click();
await page.locator('#issueReminderDialog').waitFor({timeout:15000});
const reminderImages=await page.locator('#issueReminderDialog img').count();
if(reminderImages)throw new Error('提醒把用户文本渲染成了图片');
const reminder=await page.locator('#issueReminderDialog').innerText();
if(!reminder.includes(title)||!reminder.includes('C01')&&!reminder.includes('门缝'))throw new Error('跨合同提醒没有显示旧问题：'+reminder);
await page.screenshot({path:join(evidence,'cross-contract-reminder.png')});
await page.getByRole('link',{name:'查看这个问题'}).click();
await page.locator('#detail h2').waitFor({timeout:20000});
const detailImages=await page.locator('#detail img').count();
if(detailImages)throw new Error('问题详情把文本渲染成了额外元素');
const heading=await page.locator('#detail h2').innerText();
if(!heading.includes('<img'))throw new Error('特殊字符没有按文本显示：'+heading);
const linked=await page.locator('#detail select[name=workorder]').inputValue();
if(linked!==current.id)throw new Error('本次复查没有关联当前施工工单：'+linked);
await page.screenshot({path:join(evidence,'review-workorder-link.png')});
await page.locator('#detail textarea').fill('新合同施工复查，仍未改善');
await page.locator('#detail button[type=submit]').click();
await page.locator('#detail').waitFor({state:'hidden',timeout:15000});
const reviewed=(await api(server.base,'GET','issues/'+issue.id,undefined,login.cookie)).value;
if(reviewed.issue.workorderId!==first.id||reviewed.issue.contractId!==oldContract.id)throw new Error('首次发现工单被改写');
if(reviewed.reviews.at(-1).workorderId!==current.id||reviewed.reviews.at(-1).contractId!==nextContract.id)throw new Error('本次复查没有关联新合同工单 '+JSON.stringify(reviewed.reviews.at(-1)));

await page.goto(server.base+'/PCO现场施工服务工作单.html',{waitUntil:'domcontentloaded'});
try{await page.locator('#issueReminderDialog').waitFor({timeout:8000});await page.getByRole('button',{name:'关闭提醒'}).click();}catch{}
await page.locator('#serviceCustomer').fill(customer.name);
await page.locator('#serviceCustomer').dispatchEvent('change');
const contractValue=nextContract.no||nextContract.name;
const settle=Date.now()+10000;
while(Date.now()<settle){
  const ready=await page.locator('#serviceContract option').count()>=3&&await page.locator('#serviceContract').inputValue()==='';
  if(ready)break;
  await page.waitForTimeout(100);
}
await page.locator('#serviceContract').selectOption(contractValue);
if(await page.locator('#issueReminderDialog').count())await page.getByRole('button',{name:'关闭提醒'}).click();
await page.getByRole('tab',{name:'已完成工单列表'}).click();
await page.getByRole('button',{name:'发送邮件'}).waitFor({timeout:15000});
await page.getByRole('button',{name:'发送邮件'}).click();
await page.locator('#mailDialog').waitFor({timeout:15000});
await page.screenshot({path:join(evidence,'mail-confirm.png')});
await page.locator('#mailDialog input[type=checkbox]').last().check();
await page.getByRole('button',{name:'确认模拟发送'}).click();
await page.getByText('模拟发送完成').waitFor({timeout:15000});
await page.screenshot({path:join(evidence,'mail-mock-success.png')});
const failed=(await api(server.base,'POST','mail-dispatches',{
  confirm:true,workorderId:mailed.id,version:archived.version,to:'owner@example.com',subject:'失败样例',body:'模拟失败',mockOutcome:'fail',
},login.cookie,{'Idempotency-Key':randomUUID()})).value;
if(failed.status!=='发送失败')throw new Error('失败状态不对');
await page.goto(server.base+'/PCO邮件发送记录.html',{waitUntil:'domcontentloaded'});
await page.locator('#mailStatus').getByText('模拟发送').waitFor({timeout:15000});
await page.screenshot({path:join(evidence,'mail-history.png')});
await page.getByRole('button',{name:'详情'}).first().click();
await page.getByText('失败原因').waitFor({timeout:10000});
await page.screenshot({path:join(evidence,'mail-mock-failure.png')});
writeFileSync(join(evidence,'mail-dispatch-sample.json'),JSON.stringify({archivedVersion:archived.version,fileId:pdf.id,failed},null,2));
if(errors.length)throw new Error(errors.join('\n'));
console.log('phase35 ui ok');
}finally{
  await browser?.close();
  server.child.kill();
}
