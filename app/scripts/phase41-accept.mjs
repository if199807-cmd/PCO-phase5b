import {spawn} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';

const root=fileURLToPath(new URL('..',import.meta.url));
const evidence=join(root,'docs','report-upgrade','phase4.1','evidence');
const samples=join(root,'docs','report-upgrade','phase4.1','samples');
mkdirSync(evidence,{recursive:true});
mkdirSync(samples,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase41-accept-'));
const password='Phase41-Accept-2026';
const port=31971;
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const fly=(flies,mosquitoes,green)=>({苍蝇:flies,蚊子:mosquitoes,绿化飞虫:green,仓储害虫:0,卫生性飞虫:0,其他:0});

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
const customer=(await api(server.base,'POST','customers',{name:'阶段4.1报告客户',email:'owner@example.com'},cookie)).value;
const contract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'阶段4.1合同'},cookie)).value;
const points=[
  {id:'outer',code:'SB-外',type:'粘鼠板',defenseLine:'outer',area:'外围',site:'厂一',building:'主楼',floor:'1'},
  {id:'passage',code:'SB-通道',type:'粘鼠板',defenseLine:'passage',area:'通道',site:'厂一',building:'主楼',floor:'1'},
  {id:'buffer',code:'SB-内',type:'粘鼠板',defenseLine:'buffer',area:'缓冲',site:'厂一',building:'仓库',floor:'2'},
  ...Array.from({length:9},(_,index)=>({id:'lamp-'+index,code:'MY-'+index,type:'灭蝇灯',defenseLine:'passage',area:index<3?'成品区':index<6?'原料区':'办公区',site:'厂一',building:'楼'+(index%3),floor:String((index%3)+1)})),
];
const facilities=(await api(server.base,'PUT','drawings/p41-ui/publish',{customerId:customer.id,name:'阶段4.1图',document:{points},points},cookie,{'Idempotency-Key':randomUUID()})).value.facilities;
async function inspect(name,date){
  const month=Number(date.slice(5,7));
  const year=Number(date.slice(0,4));
  const scale=year===2026?2:1;
  const order=(await api(server.base,'POST','workorders',{contractId:contract.id,name,date},cookie)).value;
  await api(server.base,'POST','workorders/'+order.id+'/tasks/initialize',undefined,cookie);
  for(const facility of facilities){
    const lamp=Number(String(facility.code||'').replace('MY-',''));
    const counts=facility.type==='粘鼠板'
      ?{老鼠:facility.code==='SB-外'?(year===2026?month%4:(month%3)+1):facility.code==='SB-通道'?(year===2026?1:2):0}
      :fly((month+lamp)*scale,(lamp%2)*scale,(lamp%3===0?month:0)*scale);
    await api(server.base,'PUT','workorders/'+order.id+'/inspections/'+facility.id,{status:'已检查',counts,observedOn:date},cookie,{'Idempotency-Key':randomUUID()});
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
  return sig;
}
const photoIds=[];
for(const year of [2025,2026]){
  for(const month of [6,7,8,9,10,11]){
    const date=year+'-'+String(month).padStart(2,'0')+'-12';
    const sig=await inspect('WO-'+date,date);
    if(!photoIds.length)photoIds.push(sig.id);
  }
}
const issue=(await api(server.base,'POST','issues',{
  customerId:customer.id,category:'门窗及通道问题',title:'物流门缝',description:'门缝超过3毫米',
  risk:'中',party:'甲方负责',foundOn:'2026-11-02',area:'成品区',defenseLine:'outer',photoIds,
},cookie,{'Idempotency-Key':randomUUID()})).value;
const improved=await api(server.base,'POST','issues/'+issue.id+'/reviews',{version:issue.version,result:'已改善',reviewedOn:'2026-11-20',note:'已封堵',photoIds},cookie,{'Idempotency-Key':randomUUID()});
await api(server.base,'POST','issues',{
  customerId:customer.id,category:'门窗及通道问题',title:'原料区地漏',description:'地漏未封闭',
  risk:'中',party:'甲方负责',foundOn:'2026-11-05',area:'原料区',defenseLine:'passage',
},cookie,{'Idempotency-Key':randomUUID()});

async function archiveReport(type,from,to,facilityIds,fileName,decision='internal-candidate'){
  const draft=(await api(server.base,'POST','service-reports',{
    customerId:customer.id,type,from,to,facilityIds,authorName:'编制人',reviewerName:'审核人',
    narrative:{monitor:'本期按完工工单统计。',cause:'数量变化只作记录，不推断原因。',measure:'对异常点位安排复查。',client:'请甲方封闭门缝和地漏。',plan:'乙方下月复测异常点位。'},
  },cookie,{'Idempotency-Key':randomUUID()})).value;
  const saved=(await api(server.base,'POST','service-reports/'+draft.id+'/archive',{version:draft.version,ruleDecision:decision,narrative:draft.narrative},cookie,{'Idempotency-Key':randomUUID()})).value;
  copyFileSync(join(dataDir,'files',saved.pdfFileId),join(samples,fileName));
  return saved;
}
const monthly=await archiveReport('monthly','2026-11-01','2026-11-30',[], '月报-2026-11.pdf');
const quarterly=await archiveReport('quarterly','2026-10-01','2026-12-31',[], '季报-2026-Q4.pdf');
const annual=await archiveReport('annual','2026-01-01','2026-12-31',[], '年报-2026.pdf');
const lamps=facilities.filter(item=>item.type==='灭蝇灯').map(item=>item.id);
const multi=await archiveReport('monthly','2026-11-01','2026-11-30',lamps,'多设备报告-2026-11.pdf');
writeFileSync(join(evidence,'report-api-sample.json'),JSON.stringify({
  monthly:{id:monthly.id,reportNo:monthly.reportNo,reportRevision:monthly.reportRevision,status:monthly.status,releaseClass:monthly.releaseClass,formalCapture:monthly.snapshot.formalCapture,flyLampTotal:monthly.snapshot.flyLampTotal,comparison:monthly.snapshot.comparison,pdfDigest:monthly.pdfDigest,charts:monthly.charts.map(chart=>chart.id)},
  quarterly:{formalCapture:quarterly.snapshot.formalCapture,pdfDigest:quarterly.pdfDigest,status:quarterly.status},
  annual:{formalCapture:annual.snapshot.formalCapture,pdfDigest:annual.pdfDigest,status:annual.status},
  multi:{devices:multi.snapshot.devices.length,formalCapture:multi.snapshot.formalCapture,pdfDigest:multi.pdfDigest},
  issueReview:improved.value.issue?.status||'',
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
  await page.locator('#template').selectOption('full');
  await page.locator('#monthValue').fill('2026-11');
  await page.locator('#pickMonth').click();
  await page.screenshot({path:join(evidence,'report-settings.png')});
  await page.locator('#preview').click();
  await page.frameLocator('#reportFrame').locator('h1').waitFor({timeout:20000});
  async function showChart(id){
    const node=page.frameLocator('#reportFrame').locator('[data-chart-id="'+id+'"]');
    await node.first().waitFor({timeout:5000}).catch(()=>{});
    if(await node.count())return node.first();
    throw new Error('没有找到图表 '+id+'：'+(await page.locator('#message').innerText()));
  }
  await (await showChart('rodent-outer-actual')).screenshot({path:join(evidence,'defense-yoy.png')});
  await (await showChart('rodent-passage-actual')).screenshot({path:join(evidence,'defense-passage.png')});
  await (await showChart('rodent-buffer-actual')).screenshot({path:join(evidence,'defense-buffer.png')});
  await (await showChart('flying-yoy')).screenshot({path:join(evidence,'flying-yoy.png')});
  await (await showChart('area-species')).screenshot({path:join(evidence,'area-species.png')});
  const lamp=facilities.find(item=>item.type==='灭蝇灯');
  await (await showChart('device-'+lamp.id)).screenshot({path:join(evidence,'device-curve.png')});
  await (await showChart('issue-pie')).screenshot({path:join(evidence,'issue-pie.png')});
  await (await showChart('issue-bars')).screenshot({path:join(evidence,'issue-bars.png')});
  await page.locator('#previewBox').screenshot({path:join(evidence,'report-preview.png')});
  await page.locator('#cause').fill('数量变化只记录统计结果，不推断入侵原因。');
  await page.locator('#draft').click();
  await page.getByText('草稿已保存').waitFor({timeout:20000});
  await page.locator('#candidate').click();
  await page.getByText('内部候选').first().waitFor({timeout:20000});
  await page.locator('#history').screenshot({path:join(evidence,'report-versions.png')});
  for(const [fileId,name] of [[monthly.pdfFileId,'pdf-monthly.png'],[quarterly.pdfFileId,'pdf-quarterly.png'],[annual.pdfFileId,'pdf-annual.png'],[multi.pdfFileId,'pdf-multi.png']]){
    await page.goto(server.base+'/api/files/'+fileId+'?inline=1',{waitUntil:'domcontentloaded'});
    await page.waitForTimeout(1500);
    await page.screenshot({path:join(evidence,name)});
    if(name==='pdf-monthly.png'){
      await page.keyboard.press('PageDown');
      await page.waitForTimeout(600);
      await page.screenshot({path:join(evidence,'pdf-monthly-chart.png')});
    }
  }
  if(errors.length)throw new Error(errors.join('\n'));
  console.log('phase41 ui ok');
}finally{
  await browser?.close();
  server.child.kill();
}
