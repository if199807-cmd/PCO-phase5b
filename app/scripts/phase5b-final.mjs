import {execFileSync,spawn} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';

const root=fileURLToPath(new URL('..',import.meta.url));
const out=mkdtempSync(join(tmpdir(),'simax-accept-'));
console.log(out);
const samples=join(out,'samples');
const pagesDir=join(out,'evidence','pages');
mkdirSync(samples,{recursive:true});
mkdirSync(pagesDir,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase5b-'));
const password='Test-'+randomUUID();
const port=Number(process.env.SIMAX_ACCEPT_PORT||32107);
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
const png=solidPng(480,280,[232,155,53]).toString('base64');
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
  const setCookie=response.headers.get('set-cookie');
  return {value,cookie:setCookie?setCookie.split(';')[0]:cookie};
}
const server=start();
// Sample the server and only its renderer descendants, excluding the UI test browser.
function measurePdf(){
  const start=performance.now();
  let node=0,browser=0,nodePss=0,chromePss=0,combined=0,missed=0,children=0;
  if(process.platform!=='linux')return ()=>{};
  function sample(){
    const rows=execFileSync('ps',['-eo','pid=,ppid=,rss=,comm='],{encoding:'utf8'}).trim().split('\n').map(row=>row.trim().split(/\s+/));
    const tree=new Set([String(server.child.pid)]);
    let size;
    do{
      size=tree.size;
      for(const [pid,parent] of rows)if(tree.has(parent))tree.add(pid);
    }while(size!==tree.size);
    let rss=0,a=0,b=0;
    children=tree.size-1;
    for(const [pid,,kb] of rows){
      if(!tree.has(pid))continue;
      try{
        const kbPss=Number(readFileSync('/proc/'+pid+'/smaps_rollup','utf8').match(/^Pss:\s+(\d+)/m)[1]);
        if(pid===String(server.child.pid))a=kbPss;
        else b+=kbPss;
      }catch{missed++;}
      if(pid===String(server.child.pid))node=Math.max(node,+kb);
      else if(tree.has(pid))rss+=Number(kb);
    }
    nodePss=Math.max(nodePss,a);chromePss=Math.max(chromePss,b);combined=Math.max(combined,a+b);
    browser=Math.max(browser,rss);
  }
  const timer=setInterval(sample,150);
  timer.unref();
  return (name,bytes)=>{
    clearInterval(timer);sample();
    console.log('PDF',JSON.stringify({name,bytes,ms:Math.round(performance.now()-start),nodePeakKiB:node,browserTreePeakKiB:browser,nodePss,chromePss,combined,missed,children}));
  };
}
try{
  await waitUp(server);
  const login=await api(server.base,'POST','login',{username:'admin',password});
  const cookie=login.cookie;
  const post=async(path,data)=>(await api(server.base,'POST',path,data,cookie,{'Idempotency-Key':randomUUID()})).value;
  const unit=await post('service-units',{name:'测试乙方',qualificationNo:'TEST-5B',addr:'测试地址',contact:'测试员',phone:'13800000000',enabled:true});
  const customer=await post('customers',{name:'5B测试报告客户',serviceUnitId:unit.id,email:'owner@example.com'});
  const common={customerId:customer.id,status:'formal'};
  const survey=await post('surveys',{...common,name:'测试勘察',date:'2025-04-01',siteType:'食品加工厂',areas:['生产加工区'],devices:[{type:'灭蝇灯',qty:9,area:'生产加工区',freq:'12'}],meta:{cust:customer.name,sqm:'6000',site:'食品加工厂'}});
  Object.assign(common,{surveyId:survey.id,surveyVersion:survey.version});
  const quote=await post('quotes',{...common,name:'测试报价',proj:customer.name,area:6000,freq:12,finalP:18800,cost:9000,data:{eqRows:[{type:'st',qty:12,freq:'12',area:'生产加工区'}]}});
  Object.assign(common,{quoteId:quote.id,quoteVersion:quote.version});
  const proposal=await post('proposals',{...common,name:'测试方案',html:'<div class="doc">测试项目 9台灭蝇灯 3块粘鼠板</div>'});
  const pdfBrowser=await chromium.launch({executablePath:process.env.SIMAX_CHROME});
  const testPage=await pdfBrowser.newPage();
  await testPage.setContent('<h1>仅供测试 · 阶段5B模拟签约文件</h1><p>5B测试报告客户 / 测试乙方 · 测试签字 不具法律效力</p>');
  const signed=await post('files',{customerId:customer.id,type:'application/pdf',base64:(await testPage.pdf({path:join(out,'测试合同.pdf')})).toString('base64')});

  const contract=await post('contracts',{...common,proposalId:proposal.id,proposalVersion:proposal.version,name:'5B测试合同',no:'HT-TEST',start:'2026-11-01',end:'2026-11-30',freq:1,signedFileId:signed.id,signMode:'offline',serviceUnitId:unit.id,serviceUnitVersion:unit.version,serviceUnitNameSnapshot:unit.name,serviceUnitLicenseSnapshot:unit.qualificationNo,serviceUnitAddrSnapshot:unit.addr,serviceUnitContactSnapshot:unit.contact,serviceUnitPhoneSnapshot:unit.phone,partyB:{name:unit.name,license:unit.qualificationNo,addr:unit.addr,contact:unit.contact,phone:unit.phone}});
  console.log('upstream',customer.id,survey.id,quote.id,proposal.id,contract.id,contract.contractVersionId);
  if(!contract.contractVersionId||contract.proposalId!==proposal.id)throw Error('合同关联失败');
  const points=[
    {id:'outer',code:'SB-外',type:'粘鼠板',defenseLine:'outer',area:'建筑外环境',site:'厂一',building:'主楼',floor:'1'},
    {id:'passage',code:'SB-通道',type:'粘鼠板',defenseLine:'passage',area:'人流物流通道',site:'厂一',building:'主楼',floor:'1'},
    {id:'buffer',code:'SB-内',type:'粘鼠板',defenseLine:'buffer',area:'内部缓冲区',site:'厂一',building:'仓库',floor:'2'},
    ...Array.from({length:9},(_,index)=>({id:'lamp-'+index,code:'MY-'+index,type:'灭蝇灯',defenseLine:'passage',area:index===0?'成品区东侧物流通道及原料接收区':index<3?'成品区':index<6?'原料区':'办公区',site:'厂一',building:'楼'+(index%3),floor:String((index%3)+1)})),
  ];
  const facilities=(await api(server.base,'PUT','drawings/p5a/publish',{customerId:customer.id,name:'5B测试图',document:{points},points},cookie,{'Idempotency-Key':randomUUID()})).value.facilities;
  const browser=await chromium.launch({executablePath:process.env.SIMAX_CHROME,headless:true});
  const context=await browser.newContext({viewport:{width:1280,height:1000}});
  const ui=await context.newPage();
  await ui.goto(server.base+'/PCO工作台.html',{waitUntil:'domcontentloaded'});
  await ui.locator('#sxaSharedName').fill('admin');
  await ui.locator('#sxaSharedPassword').fill(password);
  const navigated=ui.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}).catch(()=>null);
  await ui.locator('#sxaSharedForm button[type=submit]').click();
  await navigated;

  ui.setDefaultTimeout(6500);
  ui.on('dialog',d=>{console.log('提示',d.message());d.accept()});
  ui.on('pageerror',e=>console.log('pageerror',e.message));
  await ui.goto(server.base+'/PCO工单计划.html');
  await ui.waitForTimeout(900);
  await ui.fill('#shortQ',customer.name);
  await ui.click('#btnFindShort');
  console.log('查找',await ui.innerText('#shortTip'));
  await ui.selectOption('#contractPick',contract.id);
  await ui.click('#btnGen');
  await ui.locator("#planSync").filter({hasText:"共享发布成功"}).waitFor();
  const orders=async()=>(await api(server.base,'GET','workorders',undefined,cookie)).value;
  const original=await orders();
  assert.equal(original[0].contractId,contract.id);
  assert.equal(original.length,1);
  await ui.click('#btnSave');await ui.waitForTimeout(600);
  assert.deepEqual((await orders()).map(x=>x.id),original.map(x=>x.id));
  console.log('工单',original[0].no,original[0].contractId);
  await ui.screenshot({path:join(pagesDir,'计划.png')});
  async function inspect(name,date){
    const month=Number(date.slice(5,7));
    const year=Number(date.slice(0,4));
    const scale=year===2026?2:1;
    const order=date==='2026-11-12'?original[0]:(await api(server.base,'POST','workorders',{contractId:contract.id,name,date},cookie)).value;
    await api(server.base,'POST','workorders/'+order.id+'/tasks/initialize',undefined,cookie);
    for(const facility of facilities){
      const lamp=Number(String(facility.code||'').replace('MY-',''));
      const counts=facility.type==='粘鼠板'
        ?{老鼠:facility.code==='SB-外'?(year===2026?month%4:(month%3)+1):facility.code==='SB-通道'?(year===2026?1:2):0}
        :fly((month+lamp)*scale,(lamp%2)*scale,(lamp%3===0?month:0)*scale);
      await api(server.base,'PUT','workorders/'+order.id+'/inspections/'+facility.id,{status:'已检查',counts,observedOn:date},cookie,{'Idempotency-Key':randomUUID()});
    }
    const tasks=(await api(server.base,'GET','workorders/'+order.id+'/tasks',undefined,cookie)).value;
    if(order.id===original[0].id){
      const unfinished=await post('service-reports',{customerId:customer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',template:'standard'});
      assert.equal(unfinished.snapshot.inspectionRefs.length,0);
      console.log('未完工时正式巡检引用',unfinished.snapshot.inspectionRefs.length);
      async function pick(){
        await ui.goto(server.base+'/PCO现场施工服务工作单.html');
        await ui.fill('#serviceCustomer',customer.name);
        await ui.dispatchEvent('#serviceCustomer','change');
        await ui.click('#btnFromPlan');
        await ui.waitForTimeout(400);
        await ui.getByRole('button',{name:/HT-TEST-202611-01/}).first().click();
        await ui.waitForTimeout(1300);
        if(await ui.isVisible('#issueReminderDialog'))await ui.getByRole('button',{name:'关闭提醒'}).click();
        console.log('接单',await ui.inputValue('#workorderNo'),await ui.innerText('#sharedInspectionStatus'));
      }
      await pick();
      await ui.fill('#signPco','测试施工');
      await ui.click('#btnSave');
      await ui.waitForTimeout(600);
      await ui.screenshot({path:join(pagesDir,'施工暂存.png')});
      await pick();
      assert.equal(await ui.inputValue('#signPco'),'测试施工');
      await ui.fill('#signPco','测试施工');await ui.fill('#signCust','测试客户');
      await ui.fill('#date',date);
      async function sign(){
      for(const [key,pad] of [['staff','Staff'],['client','Cust']]){
        const canvas=ui.locator('#pad'+pad);
        await canvas.scrollIntoViewIfNeeded();
        const box=await canvas.boundingBox();
        await ui.mouse.move(box.x+20,box.y+20);await ui.mouse.down();
        for(const [x,y] of [[65,60],[45,30],[100,50],[135,20],[160,45]])await ui.mouse.move(box.x+x,box.y+y,{steps:6});
        await ui.mouse.up();await ui.click('[data-confirm-sign='+key+']');
      }
      }
      await sign();
      console.log('签名',await ui.innerText('#signState'));
      await ui.screenshot({path:join(pagesDir,'双方签名.png')});
      await ui.click('#btnConfirmService');
      await ui.locator("#serviceNotice").filter({hasText:"已完成并保存"}).waitFor({timeout:25000});
      console.log('完工',await ui.innerText('#serviceNotice'));
      await ui.screenshot({path:join(pagesDir,'完工.png')});
      await pick();
      await ui.waitForSelector('#historyEdit');
      await ui.screenshot({path:join(pagesDir,'历史工单.png')});
      await ui.click('#historyEdit');
      await ui.selectOption('#rating','5');
      await sign();
      await ui.click('#historySave');
      await ui.fill('dialog[open] textarea','测试修订评价');
      await ui.click('dialog[open] [value=confirm]');
      await ui.waitForTimeout(3500);
      console.log('修订',await ui.innerText('#serviceNotice'));
      await ui.screenshot({path:join(pagesDir,'历史修订.png')});
      await ui.locator('#serviceNotice').filter({hasText:'已更新至 V2'}).waitFor({timeout:20000});
      return;
    }
    const sig=(await api(server.base,'POST','files',{customerId:customer.id,type:'image/png',base64:png},cookie)).value;
    await testPage.setContent('<h1>模拟施工报告 · 仅供测试</h1><p>'+name+' '+date+'</p>');
    const pdf=(await api(server.base,'POST','files',{customerId:customer.id,type:'application/pdf',base64:(await testPage.pdf()).toString('base64')},cookie)).value;
    await api(server.base,'POST','workorders/'+order.id+'/archive',{
      fileId:pdf.id,inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
      signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
      details:{meta:{workorderNo:order.no||order.name,date,customerId:customer.id,contractId:contract.id},devices:[]},
    },cookie);
  }
  for(const year of [2025,2026])for(const month of [6,7,8,9,10,11])await inspect('WO-'+year+'-'+month,year+'-'+String(month).padStart(2,'0')+'-12');
  await pdfBrowser.close();
  const viewerPassword='Viewer-'+randomUUID();
  await api(server.base,'POST','users',{username:'phase5b-viewer',password:viewerPassword,confirmPassword:viewerPassword,customerIds:[customer.id],modulePermissions:['report','customers','contract','facility'],actionPermissions:{report:['view'],customers:['view'],contract:['view'],facility:['view']}},cookie);
  const viewerLogin=await api(server.base,'POST','login',{username:'phase5b-viewer',password:viewerPassword});
  const viewerNext='Next-'+randomUUID();
  await api(server.base,'POST','password',{currentPassword:viewerPassword,password:viewerNext,confirmPassword:viewerNext},viewerLogin.cookie);
  ui.setDefaultTimeout(30000);
  await ui.goto(server.base+'/PCO问题整改管理.html?customerId='+customer.id+'&contractId='+contract.id);
  await ui.waitForSelector('#metrics strong');
  await ui.click('#create');
  for(const [k,v] of Object.entries({title:'物流门缝',description:'测试门缝超过3毫米',ownerName:'测试责任人',measure:'封堵',foundOn:'2026-11-02',area:'成品区'}))await ui.fill('#issueForm [name='+k+']',v);
  const img=i=>({name:'测试'+i+'.png',mimeType:'image/png',buffer:solidPng(480,280,[30*i,160,240-40*i])});
  await ui.setInputFiles('#issueForm [name=photos]',[img(1),img(2)]);
  await ui.screenshot({path:join(pagesDir,'新增问题.png')});
  await ui.click('#issueForm [value=save]');
  await ui.waitForSelector('#editor',{state:'hidden',timeout:5000});
  await ui.click('[data-tab=list]');
  for(const [result,date] of [['待复查','2026-11-10'],['已改善','2026-11-20'],['已复发','2026-11-21'],['已改善','2026-11-22']]){
    await ui.click('#rows button');
    await ui.waitForSelector("#detail[open] #reviewForm");
    await ui.selectOption('#reviewForm [name=result]',result);
    await ui.fill('#reviewForm [name=reviewedOn]',date);
    await ui.fill('#reviewForm textarea','测试记录 '+result);
    if(date==='2026-11-20')await ui.setInputFiles('#reviewForm [type=file]',[img(3),img(4),img(5)]);
    await ui.screenshot({path:join(pagesDir,date+'.png')});
    await ui.click('#reviewForm [type=submit]');
    await ui.waitForTimeout(500);
    if(await ui.isVisible('#reviewMessage'))throw Error(await ui.innerText('#reviewMessage'));
    console.log(date,await ui.innerText('#rows'));
  }
  await ui.click('#rows button');
  await ui.waitForSelector('#detail img');
  if(await ui.locator('#detail img').count()!==5)throw Error('照片数');
  await ui.click('#closeDetail');
  for(const name of ['报告智能模块','虫害监测分析','问题整改管理','专业服务报告']){
    const page=await context.newPage();
    page.on('pageerror',e=>console.log(name,e.message));
    await page.goto(server.base+'/PCO'+name+'.html');
    await page.waitForSelector('.web-links [aria-current]');
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.web-links [aria-current]').innerText(),name==='问题整改管理'?name:'服务报告');
    if(name==='虫害监测分析'){
      await page.selectOption('#preset','custom');
      await page.fill('#from','2026-11-01');await page.fill('#to','2026-11-30');
      await page.click('#reload');await page.waitForTimeout(700);
      await page.click('#selectAll');
      assert.equal(await page.locator('#facilities :checked').count(),12);
      await page.click('#clearFacilities');
      assert.equal(await page.locator('#facilities :checked').count(),0);
    }
    await page.screenshot({path:join(pagesDir,name+'.png')});
    for(const tab of await page.locator('.s5-tabs button').all()){await tab.click();await page.waitForTimeout(250);}
    await page.locator('.s5-tabs button').first().click({timeout:1000}).catch(()=>{});
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>scrollTo(0,0));
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    if(name==='报告智能模块'){
      const styles=await page.locator('.report-actions > *').evaluateAll(items=>items.map(el=>{
        const s=getComputedStyle(el);return [s.height,s.fontSize,s.borderRadius,s.padding];
      }));
      console.log(styles);
      assert.deepEqual(styles[0],styles[2]);
    }
    await page.screenshot({path:join(pagesDir,name+'手机.png')});
    await page.close();
  }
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
  await ui.locator('#customer option',{hasText:'5B测试报告客户'}).waitFor({state:'attached',timeout:15000});
  await ui.locator('#facilities option').first().waitFor({state:'attached',timeout:20000});
  await ui.waitForTimeout(500);
  const businessMonth=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date()).slice(0,7);
  assert.equal(await ui.inputValue('#from'),businessMonth+'-01');
  await ui.fill('#monthValue','2028-02');
  for(const [button,end] of [['pickYear','12-31'],['pickQuarter','03-31'],['pickMonth','02-29']]){
    await ui.click('#'+button);
    assert.equal(await ui.inputValue('#to'),'2028-'+end);
    assert.equal(await ui.inputValue('#monthValue'),'2028-02');
  }
  console.log('网页业务月、年季月切换和闰日通过');
  await ui.locator('#template').selectOption('standard');
  await ui.locator('#author').fill('编制人');
  await ui.locator('#reviewer').fill('审核人');
  await ui.locator('#monthValue').fill('2026-11');
  await ui.locator('#pickMonth').click();
  await ui.locator('#preview').click();
  await ui.frameLocator('#reportFrame').locator('h1').waitFor({timeout:30000});
  const previewText=await ui.frameLocator('#reportFrame').locator('body').innerText();
  assert.match(previewText,/WT-0001/);
  assert.doesNotMatch(previewText,/待整改问题/);
  console.log('预览复发后改善清单通过');
  await ui.screenshot({path:join(pagesDir,'preview-standard.png')});
  async function saveDraft(shot){
    await ui.locator('#message').evaluate(node=>{node.textContent='';});
    await ui.locator('#draft').click();
    await ui.locator('#message').getByText('草稿已保存').waitFor({timeout:30000});
    if(shot)await ui.screenshot({path:join(pagesDir,shot)});
  }
  await saveDraft();
  await ui.fill('#from','2024-02-01');
  await ui.locator('#history tr').filter({hasText:'2026-11-01'}).first().locator('button').click();
  await ui.locator('#message').filter({hasText:'业务版本'}).waitFor();
  assert.equal(await ui.inputValue('#from'),'2026-11-01');
  assert.equal(await ui.inputValue('#to'),'2026-11-30');
  assert.equal(await ui.inputValue('#monthValue'),'2026-11');
  console.log('历史草稿日期恢复通过');
  await ui.locator('#template').selectOption('brief');
  await saveDraft('template-brief.png');
  await ui.locator('#template').selectOption('standard');
  await saveDraft();
  const webMetric=measurePdf();
  await ui.locator('#omit').click();
  try{
    await ui.locator('#message').getByText('正式归档').waitFor({timeout:90000});
  }catch(error){
    await ui.screenshot({path:join(pagesDir,'archive-failed.png'),fullPage:true});
    throw new Error((await ui.locator('#message').textContent())+' | '+error.message);
  }
  webMetric('网页正式版',null);
  await ui.screenshot({path:join(pagesDir,'formal-archived.png'),fullPage:true});
  const popup=ui.waitForEvent('popup');
  const downloaded=context.waitForEvent('response',r=>r.url().includes('file'+'s/')&&r.url().includes('inline=1'));
  await ui.click('#download');
  const download=await context.request.get((await downloaded).url());
  assert.equal(download.status(),200);
  const attachment=await download.body();
  await (await popup).close();
  await ui.bringToFront();
  assert.equal(attachment.subarray(0,5).toString(),'%PDF-');
  await ui.locator('#send').click();
  await ui.locator('#mailDialog').waitFor({timeout:15000});
  await ui.locator('#mailDialog input[type=checkbox]').last().check();
  await ui.locator('#mailDialog button',{hasText:'确认模拟发送'}).click();
  await ui.locator('#mailDialog').getByText('模拟发送完成').waitFor({timeout:20000});
  await ui.screenshot({path:join(pagesDir,'mail-sent.png')});
  await ui.reload({waitUntil:'domcontentloaded'});
  await ui.locator('#history tr').filter({hasText:'2026-11-01'}).first().locator('button').click();
  await ui.locator('#message').filter({hasText:'正式归档'}).waitFor();
  assert.equal(await ui.inputValue('#from'),'2026-11-01');
  assert.equal(await ui.inputValue('#to'),'2026-11-30');
  console.log('重新打开正式归档日期通过');
  const viewer=await browser.newContext({viewport:{width:1280,height:900}});
  const viewerPage=await viewer.newPage();
  await viewerPage.goto(server.base+'/PCO工作台.html',{waitUntil:'domcontentloaded'});
  await viewerPage.locator('#sxaSharedName').fill('phase5b-viewer');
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
  assert.equal(await viewerPage.locator('.web-links a',{hasText:'公司营运管理'}).count(),0);
  await viewerPage.screenshot({path:join(pagesDir,'rules-denied.png'),fullPage:true});
  const reports=(await api(server.base,'GET','service-reports?customerId='+encodeURIComponent(customer.id),undefined,cookie)).value.reports;
  const formal=reports.find(item=>item.status==='formal');
  const formalRow=(await api(server.base,'GET','service-reports/'+formal.id,undefined,cookie)).value;
  if(formalRow.template!=='standard')throw new Error('正式报告模板不是刚才选择的标准版：'+formalRow.template);
  copyFileSync(join(dataDir,'files',formalRow.pdfFileId),join(samples,'网页正式标准版月报.pdf'));
  assert.ok(readFileSync(join(dataDir,'files',formalRow.pdfFileId)).equals(attachment));
  assert.equal(formalRow.snapshot.comparison.fly.current,344);
  assert.equal(formalRow.snapshot.comparison.fly.yoy.baseline,172);
  writeFileSync(join(out,'snapshot.json'),JSON.stringify(formalRow.snapshot,null,2));
  const mail=(await api(server.base,'GET','mail-dispatches?customerId='+encodeURIComponent(customer.id),undefined,cookie)).value.dispatches[0];
  if(mail.pdfDigest!==formalRow.pdfDigest||mail.fileId!==formalRow.pdfFileId)throw new Error('邮件附件与正式报告不一致');
  writeFileSync(join(out,'evidence','formal-mail.json'),JSON.stringify({reportId:formalRow.id,reportNo:formalRow.reportNo,template:formalRow.template,pdfDigest:formalRow.pdfDigest,mailDigest:mail.pdfDigest,fileId:mail.fileId,status:mail.status,denied},null,2));
  const narrative={monitor:'本期按完工工单统计。',cause:'数量变化只作记录，不推断原因。',measure:'对异常点位安排复查。',client:'请甲方封闭门缝和地漏。',plan:'乙方下月复测异常点位。'};
  async function archiveReport(template,type,from,to,facilityIds,fileName){
    const draft=(await api(server.base,'POST','service-reports',{
      customerId:customer.id,template,type,from,to,facilityIds,authorName:'编制人',reviewerName:'审核人',narrative,chartMode:facilityIds?.length?'device':'both',
    },cookie,{'Idempotency-Key':randomUUID()})).value;
    const record=measurePdf();
    const saved=(await api(server.base,'POST','service-reports/'+draft.id+'/archive',{version:draft.version,ruleDecision:'omit-pending',narrative},cookie,{'Idempotency-Key':randomUUID()})).value;
    record(fileName,saved.pdfBytes);
    if(saved.status!=='formal')throw new Error(fileName+' 没有成为正式报告：'+saved.status+' '+saved.releaseNote);
    copyFileSync(join(dataDir,'files',saved.pdfFileId),join(samples,fileName));
    console.log(fileName,saved.status,saved.pdfBytes,saved.template);
    return saved;
  }
  await browser.close();
  await new Promise(resolve=>setTimeout(resolve,5000));
  measurePdf()('baseline',0);
  const lamps=facilities.filter(item=>item.type==='灭蝇灯').map(item=>item.id);
  await archiveReport('brief','monthly','2026-11-01','2026-11-30',[],'简明版月报.pdf');
  await archiveReport('standard','monthly','2026-11-01','2026-11-30',[],'专业标准版月报.pdf');
  await archiveReport('full','monthly','2026-11-01','2026-11-30',[],'完整分析版月报.pdf');
  await archiveReport('standard','quarterly','2026-10-01','2026-12-31',[],'季报-2026-Q4.pdf');
  await archiveReport('standard','annual','2026-01-01','2026-12-31',[],'年报-2026.pdf');
  await archiveReport('full','monthly','2026-11-01','2026-11-30',lamps,'多设备独立分析.pdf');
  await archiveReport('standard','monthly','2026-11-01','2026-11-30',[],'整改照片报告.pdf');
  await new Promise(resolve=>setTimeout(resolve,8000));
  measurePdf()('idle8s',0);
  if(process.env.SIMAX_LONG_SAMPLE==='1'){
    await new Promise(resolve=>setTimeout(resolve,52000));
    measurePdf()('idle60s',0);
  }
  console.log('phase5b render ok');
}finally{
  if(server.child.exitCode===null){
    server.child.kill();
    const stop=setTimeout(()=>server.child.kill('SIGKILL'),3000);
    server.child.once('exit',()=>clearTimeout(stop));
  }
}
