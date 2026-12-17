import {execFileSync,spawn} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {chromium} from 'playwright-core';
import {chartSvg} from '../shared/report-document.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const out=join(root,'docs','report-upgrade','phase5a');
const samples=join(out,'samples');
const pagesDir=join(out,'evidence','pages');
mkdirSync(samples,{recursive:true});
mkdirSync(pagesDir,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase5a-'));
const password='Phase5A-Report-2026';
const port=31973;
function crc32(buf){
  let c=0xffffffff;
  for(const byte of buf){c^=byte;for(let i=0;i<8;i++)c=(c>>>1)^(c&1?0xedb88320:0);}
  return (c^0xffffffff)>>>0;
}
function pngChunk(type,data){
  const body=Buffer.concat([Buffer.from(type),data]);
  const bytes=Buffer.alloc(12+data.length);
  bytes.writeUInt32BE(data.length,0);
  body.copy(bytes,4);
  bytes.writeUInt32BE(crc32(body),8+data.length);
  return bytes;
}
function solidPng(w,h,rgb){
  const raw=Buffer.alloc((w*3+1)*h);
  for(let y=0;y<h;y++){
    const row=(w*3+1)*y;
    raw[row]=0;
    for(let x=0;x<w;x++){
      const edge=x<24||y<24||x>w-25||y>h-25;
      const color=edge?[23,55,71]:rgb;
      const i=row+1+x*3;
      raw[i]=color[0];raw[i+1]=color[1];raw[i+2]=color[2];
    }
  }
  const ihdr=Buffer.alloc(13);
  ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',ihdr),pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
}
const photoDir=join(out,'evidence','photos');
mkdirSync(photoDir,{recursive:true});
const beforeFile=join(photoDir,'before.png');
const afterSource=join(photoDir,'after-source.png');
const afterFile=join(photoDir,'after.jpg');
writeFileSync(beforeFile,solidPng(480,280,[232,155,53]));
writeFileSync(afterSource,solidPng(480,280,[25,135,84]));
execFileSync('powershell',['-NoProfile','-Command',`Add-Type -AssemblyName System.Drawing; $img=[System.Drawing.Image]::FromFile('${afterSource.replace(/'/g,"''")}'); $img.Save('${afterFile.replace(/'/g,"''")}',[System.Drawing.Imaging.ImageFormat]::Jpeg); $img.Dispose()`]);
const png=readFileSync(beforeFile).toString('base64');
const jpeg=readFileSync(afterFile).toString('base64');
const fly=(flies,mosquitoes,green)=>({苍蝇:flies,蚊子:mosquitoes,绿化飞虫:green,仓储害虫:0,卫生性飞虫:0,其他:0});
const gapHtml='<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:"Microsoft YaHei",sans-serif;display:grid;grid-template-columns:1fr 1fr;gap:12px;background:#fff}figure{border:1px solid #E2E8F0;margin:0;padding:8px}</style></head><body>'
  +[['缺失 [null, null]',[null,null]],['缺失后有值 [null, 5]',[null,5]],['中间断开 [5, null, 10]',[5,null,10]],['真实零值 [0, 0]',[0,0]],['零值与缺失 [0, null, 5]',[0,null,5]]]
    .map(([title,values])=>'<section><h2>'+title+'</h2>'+chartSvg({id:title,type:'line',title,unit:'只',labels:values.map((_,index)=>String(index+1)+'月'),series:[{name:'今年',values}]})+'</section>').join('')
  +'</body></html>';
writeFileSync(join(pagesDir,'missing-vs-zero.html'),gapHtml);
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
  const setCookie=response.headers.get('set-cookie');
  return {value,cookie:setCookie?setCookie.split(';')[0]:cookie};
}
const server=start();
try{
  await waitUp(server);
  const login=await api(server.base,'POST','login',{username:'admin',password});
  const cookie=login.cookie;
  const customer=(await api(server.base,'POST','customers',{name:'阶段5A报告客户',email:'owner@example.com'},cookie)).value;
  const contract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'阶段5A合同'},cookie)).value;
  const points=[
    {id:'outer',code:'SB-外',type:'粘鼠板',defenseLine:'outer',area:'建筑外环境',site:'厂一',building:'主楼',floor:'1'},
    {id:'passage',code:'SB-通道',type:'粘鼠板',defenseLine:'passage',area:'人流物流通道',site:'厂一',building:'主楼',floor:'1'},
    {id:'buffer',code:'SB-内',type:'粘鼠板',defenseLine:'buffer',area:'内部缓冲区',site:'厂一',building:'仓库',floor:'2'},
    ...Array.from({length:9},(_,index)=>({id:'lamp-'+index,code:'MY-'+index,type:'灭蝇灯',defenseLine:'passage',area:index===0?'成品区东侧物流通道及原料接收区':index<3?'成品区':index<6?'原料区':'办公区',site:'厂一',building:'楼'+(index%3),floor:String((index%3)+1)})),
  ];
  const facilities=(await api(server.base,'PUT','drawings/p5a/publish',{customerId:customer.id,name:'阶段5A图',document:{points},points},cookie,{'Idempotency-Key':randomUUID()})).value.facilities;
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
      fileId:pdf.id,inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
      signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
      details:{meta:{workorderNo:order.no||order.name,date,customerId:customer.id,contractId:contract.id},devices:[]},
    },cookie);
  }
  for(const year of [2025,2026])for(const month of [6,7,8,9,10,11])await inspect('WO-'+year+'-'+month,year+'-'+String(month).padStart(2,'0')+'-12');
  const before=(await api(server.base,'POST','files',{customerId:customer.id,type:'image/png',base64:png},cookie)).value;
  const after=(await api(server.base,'POST','files',{customerId:customer.id,type:'image/jpeg',base64:jpeg},cookie)).value;
  const issue=(await api(server.base,'POST','issues',{
    customerId:customer.id,category:'门窗及通道问题',title:'物流门缝',description:'门缝超过3毫米',
    risk:'中',party:'甲方负责',foundOn:'2026-11-02',area:'成品区',defenseLine:'outer',photoIds:[before.id],
  },cookie,{'Idempotency-Key':randomUUID()})).value;
  await api(server.base,'POST','issues/'+issue.id+'/reviews',{version:issue.version,result:'已改善',reviewedOn:'2026-11-20',note:'已封堵',photoIds:[after.id]},cookie,{'Idempotency-Key':randomUUID()});
  const viewerPassword='Phase5A-Viewer-2026';
  await api(server.base,'POST','users',{username:'phase5a-viewer',password:viewerPassword,confirmPassword:viewerPassword,customerIds:[customer.id],modulePermissions:['report','customers','contract','facility'],actionPermissions:{report:['view'],customers:['view'],contract:['view'],facility:['view']}},cookie);
  const viewerLogin=await api(server.base,'POST','login',{username:'phase5a-viewer',password:viewerPassword});
  const viewerNext='Phase5A-Viewer-Next';
  await api(server.base,'POST','password',{currentPassword:viewerPassword,password:viewerNext,confirmPassword:viewerNext},viewerLogin.cookie);
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1280,height:1000}});
  const ui=await context.newPage();
  await ui.goto(server.base+'/PCO工作台.html',{waitUntil:'domcontentloaded'});
  await ui.locator('#sxaSharedName').fill('admin');
  await ui.locator('#sxaSharedPassword').fill(password);
  const navigated=ui.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}).catch(()=>null);
  await ui.locator('#sxaSharedForm button[type=submit]').click();
  await navigated;
  await ui.goto(server.base+'/PCO专业服务报告.html',{waitUntil:'domcontentloaded'});
  try{
    await ui.locator('#rules').getByText('跨月工单归属').waitFor({timeout:15000});
  }catch(error){
    await ui.screenshot({path:join(pagesDir,'rules-failed.png'),fullPage:true});
    throw new Error((await ui.locator('#rules').textContent())+' | '+(await ui.locator('#message').textContent())+' | '+error.message);
  }
  await ui.screenshot({path:join(pagesDir,'rules-before.png'),fullPage:true});
  for(const name of ['跨月工单归属','问题期末改善判断']){
    await ui.locator('#rules label',{hasText:name}).locator('input').check();
  }
  await ui.locator('#ruleNote').fill('测试留痕，不是系统自动确认');
  await ui.locator('#confirmRule').click();
  await ui.locator('#message').getByText('口径已留痕').waitFor({timeout:15000});
  await ui.screenshot({path:join(pagesDir,'rules-confirmed.png'),fullPage:true});
  await ui.locator('#customer option',{hasText:'阶段5A报告客户'}).waitFor({state:'attached',timeout:15000});
  await ui.locator('#facilities option').first().waitFor({state:'attached',timeout:20000});
  await ui.waitForTimeout(500);
  await ui.locator('#template').selectOption('standard');
  await ui.locator('#author').fill('编制人');
  await ui.locator('#reviewer').fill('审核人');
  await ui.locator('#monthValue').fill('2026-11');
  await ui.locator('#pickMonth').click();
  await ui.locator('#preview').click();
  await ui.frameLocator('#reportFrame').locator('h1').waitFor({timeout:30000});
  await ui.screenshot({path:join(pagesDir,'preview-standard.png')});
  async function saveDraft(shot){
    await ui.locator('#message').evaluate(node=>{node.textContent='';});
    await ui.locator('#draft').click();
    await ui.locator('#message').getByText('草稿已保存').waitFor({timeout:30000});
    if(shot)await ui.screenshot({path:join(pagesDir,shot)});
  }
  await saveDraft();
  await ui.locator('#template').selectOption('brief');
  await saveDraft('template-brief.png');
  await ui.locator('#template').selectOption('standard');
  await saveDraft();
  await ui.locator('#omit').click();
  try{
    await ui.locator('#message').getByText('正式归档').waitFor({timeout:90000});
  }catch(error){
    await ui.screenshot({path:join(pagesDir,'archive-failed.png'),fullPage:true});
    throw new Error((await ui.locator('#message').textContent())+' | '+error.message);
  }
  await ui.screenshot({path:join(pagesDir,'formal-archived.png'),fullPage:true});
  await ui.locator('#send').click();
  await ui.locator('#mailDialog').waitFor({timeout:15000});
  await ui.locator('#mailDialog input[type=checkbox]').last().check();
  await ui.locator('#mailDialog button',{hasText:'确认模拟发送'}).click();
  await ui.locator('#mailDialog').getByText('模拟发送完成').waitFor({timeout:20000});
  await ui.screenshot({path:join(pagesDir,'mail-sent.png')});
  const viewer=await browser.newContext({viewport:{width:1280,height:900}});
  const viewerPage=await viewer.newPage();
  await viewerPage.goto(server.base+'/PCO工作台.html',{waitUntil:'domcontentloaded'});
  await viewerPage.locator('#sxaSharedName').fill('phase5a-viewer');
  await viewerPage.locator('#sxaSharedPassword').fill(viewerNext);
  const viewerNav=viewerPage.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}).catch(()=>null);
  await viewerPage.locator('#sxaSharedForm button[type=submit]').click();
  await viewerNav;
  await viewerPage.goto(server.base+'/PCO专业服务报告.html',{waitUntil:'domcontentloaded'});
  try{
    await viewerPage.locator('#rules').getByText('跨月工单归属').waitFor({timeout:15000});
  }catch(error){
    await viewerPage.screenshot({path:join(pagesDir,'viewer-failed.png'),fullPage:true});
    throw new Error((await viewerPage.locator('#message').textContent())+' | '+(await viewerPage.locator('#rules').textContent())+' | '+error.message);
  }
  if(await viewerPage.locator('#confirmRule').isVisible())throw new Error('无权限人员仍能看到确认按钮');
  const denied=await viewerPage.evaluate(async()=>{
    const response=await fetch('/api/service-reports/rule-confirmations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ruleId:'baitRate',note:'无权限尝试确认'})});
    return {status:response.status,body:await response.json()};
  });
  if(denied.status!==403)throw new Error('无权限确认没有被拒绝：'+JSON.stringify(denied));
  await viewerPage.locator('#message').evaluate((node,text)=>{node.textContent=text;},'无权限确认失败：'+denied.status+' '+denied.body.error);
  await viewerPage.screenshot({path:join(pagesDir,'rules-denied.png'),fullPage:true});
  const reports=(await api(server.base,'GET','service-reports?customerId='+encodeURIComponent(customer.id),undefined,cookie)).value.reports;
  const formal=reports.find(item=>item.status==='formal');
  const formalRow=(await api(server.base,'GET','service-reports/'+formal.id,undefined,cookie)).value;
  if(formalRow.template!=='standard')throw new Error('正式报告模板不是刚才选择的标准版：'+formalRow.template);
  copyFileSync(join(dataDir,'files',formalRow.pdfFileId),join(samples,'网页正式标准版月报.pdf'));
  const mail=(await api(server.base,'GET','mail-dispatches?customerId='+encodeURIComponent(customer.id),undefined,cookie)).value.dispatches[0];
  if(mail.pdfDigest!==formalRow.pdfDigest||mail.fileId!==formalRow.pdfFileId)throw new Error('邮件附件与正式报告不一致');
  writeFileSync(join(out,'evidence','formal-mail.json'),JSON.stringify({reportId:formalRow.id,reportNo:formalRow.reportNo,template:formalRow.template,pdfDigest:formalRow.pdfDigest,mailDigest:mail.pdfDigest,fileId:mail.fileId,status:mail.status,denied},null,2));
  const narrative={monitor:'本期按完工工单统计。',cause:'数量变化只作记录，不推断原因。',measure:'对异常点位安排复查。',client:'请甲方封闭门缝和地漏。',plan:'乙方下月复测异常点位。'};
  async function archiveReport(template,type,from,to,facilityIds,fileName){
    const draft=(await api(server.base,'POST','service-reports',{
      customerId:customer.id,template,type,from,to,facilityIds,authorName:'编制人',reviewerName:'审核人',narrative,chartMode:facilityIds?.length?'device':'both',
    },cookie,{'Idempotency-Key':randomUUID()})).value;
    const saved=(await api(server.base,'POST','service-reports/'+draft.id+'/archive',{version:draft.version,ruleDecision:'omit-pending',narrative},cookie,{'Idempotency-Key':randomUUID()})).value;
    if(saved.status!=='formal')throw new Error(fileName+' 没有成为正式报告：'+saved.status+' '+saved.releaseNote);
    copyFileSync(join(dataDir,'files',saved.pdfFileId),join(samples,fileName));
    console.log(fileName,saved.status,saved.pdfBytes,saved.template);
    return saved;
  }
  const lamps=facilities.filter(item=>item.type==='灭蝇灯').map(item=>item.id);
  await archiveReport('brief','monthly','2026-11-01','2026-11-30',[],'简明版月报.pdf');
  await archiveReport('standard','monthly','2026-11-01','2026-11-30',[],'专业标准版月报.pdf');
  await archiveReport('full','monthly','2026-11-01','2026-11-30',[],'完整分析版月报.pdf');
  await archiveReport('standard','quarterly','2026-10-01','2026-12-31',[],'季报-2026-Q4.pdf');
  await archiveReport('standard','annual','2026-01-01','2026-12-31',[],'年报-2026.pdf');
  await archiveReport('full','monthly','2026-11-01','2026-11-30',lamps,'多设备独立分析.pdf');
  await archiveReport('standard','monthly','2026-11-01','2026-11-30',[],'整改照片报告.pdf');
  const gapPage=await browser.newPage({viewport:{width:1400,height:1100}});
  await gapPage.goto('file:///'+join(pagesDir,'missing-vs-zero.html').replace(/\\/g,'/'));
  await gapPage.screenshot({path:join(pagesDir,'missing-vs-zero.png'),fullPage:true});
  const pdfPage=await browser.newPage({viewport:{width:1200,height:1600}});
  function pageCount(fileName){
    const raw=readFileSync(join(samples,fileName)).toString('latin1');
    return (raw.match(/\/Type\s*\/Page(?!s)/g)||[]).length||1;
  }
  async function shoot(fileName){
    const limit=Math.min(pageCount(fileName),6);
    await pdfPage.goto('file:///'+join(samples,fileName).replace(/\\/g,'/'),{waitUntil:'networkidle'});
    const pdf=pdfPage.frames().find(frame=>frame.url().startsWith('file:')&&frame!==pdfPage.mainFrame());
    const el=await pdf.frameElement();
    await el.click({position:{x:400,y:200}});
    const stem=fileName.replace(/\.pdf$/,'');
    for(let index=0;index<limit;index++){
      await pdfPage.screenshot({path:join(pagesDir,stem+'-p'+(index+1)+'.png')});
      await pdfPage.keyboard.press('PageDown');
      await pdfPage.waitForTimeout(250);
    }
    console.log('shot',fileName,pageCount(fileName));
  }
  for(const name of ['简明版月报.pdf','专业标准版月报.pdf','完整分析版月报.pdf','网页正式标准版月报.pdf','整改照片报告.pdf','多设备独立分析.pdf'])await shoot(name);
  await browser.close();
  console.log('phase5a render ok');
}finally{
  server.child.kill();
}
