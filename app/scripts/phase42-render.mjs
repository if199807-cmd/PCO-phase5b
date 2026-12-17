import {execFileSync,spawn} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {chromium} from 'playwright-core';

const root=fileURLToPath(new URL('..',import.meta.url));
const samples=join(root,'docs','report-upgrade','phase4.2','samples');
const pagesDir=join(root,'docs','report-upgrade','phase4.2','evidence','pages');
mkdirSync(samples,{recursive:true});
mkdirSync(pagesDir,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase42-'));
const password='Phase42-Report-2026';
const port=31972;
function crc32(buf){
  let c=0xffffffff;
  for(const byte of buf){c^=byte;for(let i=0;i<8;i++)c=(c>>>1)^(c&1?0xedb88320:0);}
  return (c^0xffffffff)>>>0;
}
function pngChunk(type,data){
  const body=Buffer.concat([Buffer.from(type),data]);
  const out=Buffer.alloc(12+data.length);
  out.writeUInt32BE(data.length,0);
  body.copy(out,4);
  out.writeUInt32BE(crc32(body),8+data.length);
  return out;
}
function solidPng(w,h,rgb){
  const raw=Buffer.alloc((w*3+1)*h);
  for(let y=0;y<h;y++){
    const row=(w*3+1)*y;
    raw[row]=0;
    for(let x=0;x<w;x++){
      const edge=x<24||y<24||x>w-25||y>h-25;
      const band=y>h*0.62;
      const color=edge?[23,55,71]:band?[255,255,255]:rgb;
      const i=row+1+x*3;
      raw[i]=color[0];raw[i+1]=color[1];raw[i+2]=color[2];
    }
  }
  const ihdr=Buffer.alloc(13);
  ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',ihdr),pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
}
const photoDir=join(root,'docs','report-upgrade','phase4.2','evidence','photos');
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
function start(){
  const child=spawn(process.execPath,['start.mjs'],{cwd:root,env:{...process.env,SIMAX_DATA_DIR:dataDir,SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:password,SIMAX_HOST:'127.0.0.1',SIMAX_PORT:String(port),SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+port,SIMAX_PUBLIC_ORIGIN:'',SIMAX_SECURE_COOKIE:'0',SIMAX_TEST_MODE:'0',SIMAX_MAIL_MODE:'mock',SIMAX_PDF_MEMORY:'1'},stdio:['ignore','pipe','pipe']});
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
  const customer=(await api(server.base,'POST','customers',{name:'阶段4.2报告客户',email:'owner@example.com'},cookie)).value;
  const contract=(await api(server.base,'POST','contracts',{customerId:customer.id,name:'阶段4.2合同'},cookie)).value;
  const points=[
    {id:'outer',code:'SB-外',type:'粘鼠板',defenseLine:'outer',area:'外围',site:'厂一',building:'主楼',floor:'1'},
    {id:'passage',code:'SB-通道',type:'粘鼠板',defenseLine:'passage',area:'通道',site:'厂一',building:'主楼',floor:'1'},
    {id:'buffer',code:'SB-内',type:'粘鼠板',defenseLine:'buffer',area:'缓冲',site:'厂一',building:'仓库',floor:'2'},
    ...Array.from({length:9},(_,index)=>({id:'lamp-'+index,code:'MY-'+index,type:'灭蝇灯',defenseLine:'passage',area:index===0?'成品区东侧物流通道及原料接收区':index<3?'成品区':index<6?'原料区':'办公区',site:'厂一',building:'楼'+(index%3),floor:String((index%3)+1)})),
  ];
  const facilities=(await api(server.base,'PUT','drawings/p42/publish',{customerId:customer.id,name:'阶段4.2图',document:{points},points},cookie,{'Idempotency-Key':randomUUID()})).value.facilities;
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
  const narrative={monitor:'本期按完工工单统计。',cause:'数量变化只作记录，不推断原因。',measure:'对异常点位安排复查。',client:'请甲方封闭门缝和地漏。',plan:'乙方下月复测异常点位。'};
  async function archiveReport(template,type,from,to,facilityIds,fileName){
    const draft=(await api(server.base,'POST','service-reports',{
      customerId:customer.id,template,type,from,to,facilityIds,authorName:'编制人',reviewerName:'审核人',narrative,
    },cookie,{'Idempotency-Key':randomUUID()})).value;
    const saved=(await api(server.base,'POST','service-reports/'+draft.id+'/archive',{version:draft.version,ruleDecision:'internal-candidate',narrative},cookie,{'Idempotency-Key':randomUUID()})).value;
    copyFileSync(join(dataDir,'files',saved.pdfFileId),join(samples,fileName));
    console.log(fileName,saved.status,saved.pdfBytes);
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
  const stats=await api(server.base,'GET','service-reports/render-stats',undefined,cookie);
  writeFileSync(join(root,'docs','report-upgrade','phase4.2','evidence','render-stats.json'),JSON.stringify(stats.value,null,2));
  console.log('stats',JSON.stringify(stats.value));
  for(const name of readdirSync(pagesDir))if(name.endsWith('.png'))rmSync(join(pagesDir,name));
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  const ui=await context.newPage();
  await ui.goto(server.base+'/PCO工作台.html',{waitUntil:'domcontentloaded'});
  await ui.locator('#sxaSharedName').fill('admin');
  await ui.locator('#sxaSharedPassword').fill(password);
  const navigated=ui.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}).catch(()=>null);
  await ui.locator('#sxaSharedForm button[type=submit]').click();
  await navigated;
  await ui.goto(server.base+'/PCO专业服务报告.html',{waitUntil:'domcontentloaded'});
  await ui.locator('#customer option',{hasText:'阶段4.2报告客户'}).waitFor({state:'attached',timeout:15000});
  await ui.locator('#facilities option').first().waitFor({state:'attached',timeout:20000});
  await ui.waitForTimeout(500);
  await ui.locator('#template').selectOption('standard');
  await ui.locator('#monthValue').fill('2026-11');
  await ui.locator('#pickMonth').click();
  await ui.locator('#preview').click();
  try{await ui.frameLocator('#reportFrame').locator('h1').waitFor({timeout:30000});}
  catch(error){await ui.screenshot({path:join(pagesDir,'preview-failed.png')});throw new Error((await ui.locator('#message').textContent())+' '+error.message);}
  const previewTitle=await ui.frameLocator('#reportFrame').locator('h1').innerText();
  if(!previewTitle.includes('虫害防制服务报告'))throw new Error('预览封面标题不对：'+previewTitle);
  await ui.screenshot({path:join(pagesDir,'preview-standard.png')});
  console.log('preview ok',previewTitle);
  await context.close();
  const page=await browser.newPage({viewport:{width:1200,height:1600}});
  function pageCount(fileName){
    const raw=readFileSync(join(samples,fileName)).toString('latin1');
    return (raw.match(/\/Type\s*\/Page(?!s)/g)||[]).length||1;
  }
  async function shoot(fileName){
    const limit=pageCount(fileName);
    await page.goto('file:///'+join(samples,fileName).replace(/\\/g,'/'),{waitUntil:'networkidle'});
    const pdf=page.frames().find(frame=>frame.url().startsWith('file:')&&frame!==page.mainFrame());
    const el=await pdf.frameElement();
    await el.click({position:{x:400,y:200}});
    const stem=fileName.replace(/\.pdf$/,'');
    for(let index=0;index<limit;index++){
      await page.screenshot({path:join(pagesDir,stem+'-p'+(index+1)+'.png')});
      await page.keyboard.press('PageDown');
      await page.waitForTimeout(200);
    }
    console.log('shot',fileName,limit);
  }
  for(const name of ['简明版月报.pdf','专业标准版月报.pdf','完整分析版月报.pdf','季报-2026-Q4.pdf','年报-2026.pdf','多设备独立分析.pdf','整改照片报告.pdf'])await shoot(name);
  await browser.close();
  console.log('phase42 render ok');
}finally{
  server.child.kill();
}
