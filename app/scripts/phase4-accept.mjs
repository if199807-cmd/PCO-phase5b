import {spawn} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url));
const evidence=join(root,'docs','report-upgrade','phase4','evidence');
const samples=join(root,'docs','report-upgrade','phase4','samples');
mkdirSync(evidence,{recursive:true});
mkdirSync(samples,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase4-accept-'));
const password='Phase4-Accept-2026';
const port=31967;
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const fly=n=>({苍蝇:n,蚊子:1,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:3});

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
const cookie=login.cookie;
const customer=(await api(server.base,'POST','customers',{name:'阶段4报告客户',email:'owner@example.com'},cookie)).value;
const contract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'阶段4合同'},cookie)).value;
const points=[
  {id:'outer',code:'SB-外',type:'粘鼠板',defenseLine:'outer',area:'外围',site:'厂一',building:'主楼',floor:'1'},
  {id:'passage',code:'SB-通道',type:'粘鼠板',defenseLine:'passage',area:'通道',site:'厂一',building:'主楼',floor:'1'},
  {id:'buffer',code:'SB-内',type:'粘鼠板',defenseLine:'buffer',area:'缓冲',site:'厂一',building:'仓库',floor:'2'},
  ...Array.from({length:9},(_,index)=>({id:'lamp-'+index,code:'MY-'+index,type:'灭蝇灯',defenseLine:'passage',area:'飞虫区'+index,site:'厂一',building:'楼'+index,floor:'1'})),
];
const facilities=(await api(server.base,'PUT','drawings/p4-ui/publish',{customerId:customer.id,name:'阶段4图',document:{points},points},cookie,{'Idempotency-Key':randomUUID()})).value.facilities;
async function inspect(name,date,countsFor){
  const order=(await api(server.base,'POST','workorders',{contractId:contract.id,name,date},cookie)).value;
  await api(server.base,'POST','workorders/'+order.id+'/tasks/initialize',undefined,cookie);
  for(const facility of facilities){
    await api(server.base,'PUT','workorders/'+order.id+'/inspections/'+facility.id,{status:'已检查',counts:countsFor(facility),observedOn:date},cookie,{'Idempotency-Key':randomUUID()});
  }
  const tasks=(await api(server.base,'GET','workorders/'+order.id+'/tasks',undefined,cookie)).value;
  const sig=(await api(server.base,'POST','files',{customerId:customer.id,type:'image/png',base64:png},cookie)).value;
  const pdf=(await api(server.base,'POST','files',{customerId:customer.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\n'+name+'\n%%EOF\n').toString('base64')},cookie)).value;
  await api(server.base,'POST','workorders/'+order.id+'/archive',{
    fileId:pdf.id,
    inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
    signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
    details:{meta:{workorderNo:order.no||order.name,date,customerId:customer.id,contractId:contract.id},devices:[]},
  },cookie);
}
const countsFor=facility=>facility.type==='粘鼠板'?{老鼠:facility.code==='SB-外'?2:0}:fly(Number(facility.code.slice(3))+1);
await inspect('WO-2026','2026-11-12',countsFor);
await inspect('WO-2025','2025-11-12',facility=>facility.type==='粘鼠板'?{老鼠:0}:fly(1));
const issue=(await api(server.base,'POST','issues',{
  customerId:customer.id,category:'门窗及通道问题',title:'物流门缝',description:'门缝超过3毫米',
  risk:'中',party:'甲方负责',foundOn:'2026-11-12',defenseLine:'outer',
},cookie,{'Idempotency-Key':randomUUID()})).value;
await api(server.base,'POST','issues/'+issue.id+'/reviews',{version:issue.version,result:'已改善',reviewedOn:'2026-11-20',note:'已封堵'},cookie,{'Idempotency-Key':randomUUID()});

async function archiveReport(type,from,to,facilityIds,fileName){
  const draft=(await api(server.base,'POST','service-reports',{
    customerId:customer.id,type,from,to,facilityIds,narrative:{analysis:type+'分析说明'},authorName:'编制人',
  },cookie,{'Idempotency-Key':randomUUID()})).value;
  const formal=(await api(server.base,'POST','service-reports/'+draft.id+'/archive',{version:draft.version,ruleDecision:'acknowledge-suggested'},cookie,{'Idempotency-Key':randomUUID()})).value;
  copyFileSync(join(dataDir,'files',formal.pdfFileId),join(samples,fileName));
  return formal;
}
const monthly=await archiveReport('monthly','2026-11-01','2026-11-30',[], '月报-2026-11.pdf');
const quarterly=await archiveReport('quarterly','2026-10-01','2026-12-31',[], '季报-2026-Q4.pdf');
const annual=await archiveReport('annual','2026-01-01','2026-12-31',[], '年报-2026.pdf');
const lamps=facilities.filter(item=>item.type==='灭蝇灯').map(item=>item.id);
const multi=await archiveReport('monthly','2026-11-01','2026-11-30',lamps,'多设备报告-2026-11.pdf');
writeFileSync(join(evidence,'report-api-sample.json'),JSON.stringify({
  monthly:{id:monthly.id,reportNo:monthly.reportNo,formalCapture:monthly.snapshot.formalCapture,pdfDigest:monthly.pdfDigest,version:monthly.version,dateBasis:monthly.snapshot.dateBasis,coverage:monthly.snapshot.coverage,issues:monthly.snapshot.issues},
  quarterly:{id:quarterly.id,formalCapture:quarterly.snapshot.formalCapture,pdfDigest:quarterly.pdfDigest},
  annual:{id:annual.id,formalCapture:annual.snapshot.formalCapture,pdfDigest:annual.pdfDigest},
  multi:{id:multi.id,devices:multi.snapshot.devices.length,formalCapture:multi.snapshot.formalCapture,pdfDigest:multi.pdfDigest},
},null,2));

let browser;
try{
  browser=await launchBrowser();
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
  await page.goto(server.base+'/PCO专业服务报告.html',{waitUntil:'domcontentloaded'});
  await page.locator('#customer option').first().waitFor({state:'attached',timeout:15000});
  await page.screenshot({path:join(evidence,'report-settings.png')});
  await page.locator('#preview').click();
  await page.locator('#defense-outer').waitFor({timeout:20000});
  await page.locator('#defense-outer').screenshot({path:join(evidence,'defense-yoy.png')});
  await page.locator('#areaChart').screenshot({path:join(evidence,'area-species.png')});
  await page.locator('.device-chart').first().screenshot({path:join(evidence,'device-curve.png')});
  await page.locator('#charts').screenshot({path:join(evidence,'multi-device.png')});
  await page.locator('#issueChart').screenshot({path:join(evidence,'issue-chart.png')});
  await page.locator('#analysis').fill('门缝已封堵，原因需现场确认，不根据数量自动解释。');
  await page.locator('#step3').screenshot({path:join(evidence,'analysis-edit.png')});
  await page.locator('#previewBox').screenshot({path:join(evidence,'report-preview.png')});
  await page.locator('#draft').click();
  await page.getByText('草稿已保存到共享数据库。').waitFor({timeout:15000});
  await page.locator('#archive').click();
  await page.getByText('已正式归档').waitFor({timeout:20000});
  await page.locator('#history').screenshot({path:join(evidence,'report-archive.png')});
  await page.locator('#send').click();
  const dialogDeadline=Date.now()+15000;
  while(Date.now()<dialogDeadline&&!await page.locator('#mailDialog').count())await page.waitForTimeout(200);
  if(!await page.locator('#mailDialog').count())throw new Error('发送窗口没有打开：'+(await page.locator('#message').innerText()));
  await page.locator('#mailDialog').waitFor({timeout:15000});
  await page.screenshot({path:join(evidence,'mail-confirm.png')});
  await page.locator('#mailDialog input[type=checkbox]').last().check();
  await page.getByRole('button',{name:'确认模拟发送'}).click();
  await page.getByText('模拟发送完成，没有发给真实客户。').waitFor({timeout:15000});
  await page.goto(server.base+'/PCO邮件发送记录.html',{waitUntil:'domcontentloaded'});
  await page.locator('#rows').getByText('模拟发送完成').first().waitFor({timeout:15000});
  await page.screenshot({path:join(evidence,'mail-history.png')});
  for(const [fileId,name] of [[monthly.pdfFileId,'pdf-monthly.png'],[quarterly.pdfFileId,'pdf-quarterly.png'],[annual.pdfFileId,'pdf-annual.png'],[multi.pdfFileId,'pdf-multi.png']]){
    await page.goto(server.base+'/api/files/'+fileId+'?inline=1',{waitUntil:'domcontentloaded'});
    await page.waitForTimeout(1200);
    await page.screenshot({path:join(evidence,name)});
  }
  if(errors.length)throw new Error(errors.join('\n'));
  console.log('phase4 ui ok');
}finally{
  await browser?.close();
  server.child.kill();
}
