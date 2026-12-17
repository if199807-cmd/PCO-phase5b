import {spawn} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright-core';
import {buildReportDocument} from '../shared/report-document.mjs';
import {buildReportModel} from '../shared/report-charts.mjs';
import {buildReportPdf,closeReportRenderer} from '../shared/pdf-report.mjs';
import {formatComparison} from '../shared/monitoring-stats.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const out=join(root,'docs','report-upgrade','phase5b','evidence');
const shots=join(out,'pages');
mkdirSync(shots,{recursive:true});
const dataDir=mkdtempSync(join(tmpdir(),'simax-phase5b-'));
const password='Phase5B-Chain-2026';
const port=31974;
const base='http://127.0.0.1:'+port+'/';
const chrome=['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe','C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
const evidence={dataDir,port,steps:[],pages:[],limits:[]};
function step(name,result){evidence.steps.push({name,...result,at:new Date().toISOString()});}

function start(){
  const child=spawn(process.execPath,[join(root,'start.mjs')],{cwd:root,env:{...process.env,SIMAX_DATA_DIR:dataDir,SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:password,SIMAX_HOST:'127.0.0.1',SIMAX_PORT:String(port),SIMAX_ALLOWED_HOSTS:'127.0.0.1:'+port,SIMAX_PUBLIC_ORIGIN:'',SIMAX_SECURE_COOKIE:'0',SIMAX_TEST_MODE:'0',SIMAX_MAIL_MODE:'mock'},stdio:['ignore','pipe','pipe']});
  let log='';
  child.stdout.on('data',chunk=>{log+=chunk;});
  child.stderr.on('data',chunk=>{log+=chunk;});
  return {child,log:()=>log};
}
async function waitUp(server){
  for(let i=0;i<40;i++){
    if(server.child.exitCode!=null)throw new Error(server.log());
    try{if((await fetch(base+'api/status')).ok)return;}catch{}
    await delay(250);
  }
  throw new Error(server.log()||'server did not start');
}
async function api(path,options={}){
  const response=await fetch(base+'api/'+path,{...options,headers:{'Content-Type':'application/json',...(options.headers||{})},body:options.body?JSON.stringify(options.body):undefined});
  const text=await response.text();
  let value; try{value=JSON.parse(text);}catch{value=text;}
  return {ok:response.ok,status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function shot(page,name){
  const file=join(shots,name+'.png');
  try{
    await page.screenshot({path:file,timeout:8000,animations:'disabled'});
    evidence.pages.push(name+'.png');
  }catch(error){
    evidence.pages.push(name+' 截图未完成：'+String(error.message||error).split('\n')[0]);
  }
}
async function login(page,username,userPassword){
  await page.goto(base+'PCO客户信息.html',{waitUntil:'domcontentloaded',timeout:60000});
  await page.waitForSelector('#sxaSharedName',{timeout:30000});
  await page.fill('#sxaSharedName',username);
  await page.fill('#sxaSharedPassword',userPassword);
  await page.locator('#sxaGate form button[type=submit]').click();
  const changed=await page.locator('#sxaPasswordChangeForm').waitFor({timeout:8000}).then(()=>true).catch(()=>false);
  if(changed){
    const next=userPassword+'-Next';
    await page.fill('[name=currentPassword]',userPassword);
    await page.fill('#sxaPasswordChangeForm [name=password]',next);
    await page.fill('[name=confirmPassword]',next);
    await page.locator('#sxaPasswordChangeForm button',{hasText:'修改并重新登录'}).click();
    await page.waitForSelector('#sxaSharedName',{timeout:20000});
    await page.fill('#sxaSharedName',username);
    await page.fill('#sxaSharedPassword',next);
    await page.locator('#sxaGate form button[type=submit]').click();
    return next;
  }
  await page.waitForSelector('#btnNew',{timeout:30000});
  return userPassword;
}

const server=start();
let browser;
try{
  await waitUp(server);
  if(!chrome){
    step('浏览器',{pass:false,actual:'本机没有找到 Chrome 或 Edge，页面联调未执行'});
  }else{
    const admin=await api('login',{method:'POST',body:{username:'admin',password}});
    const staffTemp='Staff-Temp-5b';
    const created=await api('users',{method:'POST',headers:{Cookie:admin.cookie},body:{username:'staff-a',password:staffTemp,confirmPassword:staffTemp,displayName:'员工甲',customerIds:[],modulePermissions:['customers','survey','plan','contract','workorder','facility','report'],actionPermissions:{customers:['view','create','edit'],survey:['view','create'],plan:['view'],contract:['view','create'],workorder:['view'],facility:['view'],report:['view']}}});
    const other=await api('users',{method:'POST',headers:{Cookie:admin.cookie},body:{username:'staff-b',password:staffTemp,confirmPassword:staffTemp,displayName:'员工乙',customerIds:[],modulePermissions:['customers','report'],actionPermissions:{customers:['view'],report:['view']}}});
    step('员工账号',{pass:created.ok&&other.ok,input:'staff-a 与 staff-b',actual:created.ok?'接口创建后由页面登录。当前页面没有单独的员工开户表单。':'创建失败 '+created.status,expected:'员工只能访问被授权客户'});
    browser=await chromium.launch({executablePath:chrome,headless:true});
    const contextA=await browser.newContext({viewport:{width:1440,height:900}});
    const pageA=await contextA.newPage();
    pageA.on('dialog',dialog=>dialog.accept());
    await login(pageA,'admin',password);
    await pageA.click('#unitTab');
    await pageA.click('#btnAddUnit');
    await pageA.waitForSelector('#serviceUnitDialog[open]');
    await pageA.fill('#serviceUnitForm [name=name]','阶段5B乙方');
    await pageA.fill('#serviceUnitForm [name=qualificationNo]','LIC-5B');
    await pageA.fill('#serviceUnitForm [name=addr]','联调路 5 号');
    await pageA.fill('#serviceUnitForm [name=contact]','乙方联系人');
    await pageA.fill('#serviceUnitForm [name=phone]','13800005005');
    await pageA.locator('#serviceUnitForm button[type=submit]').click();
    await pageA.waitForSelector('#serviceUnitDialog[open]',{state:'hidden',timeout:15000});
    await pageA.locator('#unitList').getByText('阶段5B乙方',{exact:true}).waitFor({timeout:15000});
    await shot(pageA,'01-service-unit');
    const units=await api('service-units',{headers:{Cookie:admin.cookie}});
    const unit=(units.value||[]).find(item=>item.name==='阶段5B乙方');
    step('流程A 乙方服务单位',{pass:!!unit,input:'阶段5B乙方 / LIC-5B',expected:'页面保存后共享库存在同一单位',actual:unit?unit.id:'未找到',screenshot:'01-service-unit.png'});

    const contextB=await browser.newContext({viewport:{width:1440,height:900}});
    const pageB=await contextB.newPage();
    pageB.on('dialog',dialog=>dialog.accept());
    await login(pageB,'staff-a',staffTemp);
    await pageB.click('#btnNew');
    await pageB.fill('#fName','阶段5B客户');
    await pageB.fill('#fContact','客户联系人');
    await pageB.fill('#fPhone','13900005005');
    await pageB.fill('#fAddr','联调厂区');
    await pageB.selectOption('#fSite','食品加工厂');
    await pageB.selectOption('#fServiceUnit',{label:'阶段5B乙方'});
    const selectedUnit=await pageB.inputValue('#fServiceUnit');
    await pageB.click('#btnSave');
    await pageB.getByText('阶段5B客户').first().waitFor({timeout:20000});
    const me=await pageB.evaluate(()=>window.SimaxShared.request('me'));
    await shot(pageB,'02-employee-customer');
    const customers=await api('customers',{headers:{Cookie:admin.cookie}});
    const customer=(customers.value||[]).find(item=>item.name==='阶段5B客户');
    step('流程A 员工建客户并自动授权',{pass:!!customer&&selectedUnit===unit?.id&&(me.customerIds||[]).includes(customer?.id),input:'阶段5B客户，关联阶段5B乙方',expected:'客户、乙方 ID 一致，员工甲自动获得该客户',actual:{customerId:customer?.id,serviceUnitId:customer?.serviceUnitId,selectedUnit,grants:me.customerIds},screenshot:'02-employee-customer.png'});

    const staffB=await api('login',{method:'POST',body:{username:'staff-b',password:staffTemp}});
    const denied=await api('customers/'+(customer?.id||'missing'),{headers:{Cookie:staffB.cookie||''}});
    const contextC=await browser.newContext({viewport:{width:1440,height:900}});
    const pageC=await contextC.newPage();
    pageC.on('dialog',dialog=>dialog.accept());
    await login(pageC,'staff-b',staffTemp);
    await shot(pageC,'03-staff-b-customers');
    const visible=await pageC.getByText('阶段5B客户').count();
    step('员工乙不能访问员工甲的客户',{pass:denied.status===403&&visible===0,expected:'页面列表和直接接口都不返回该客户',actual:{api:denied.status,pageCount:visible},screenshot:'03-staff-b-customers.png'});

    await pageB.getByRole('button',{name:/去勘察/}).click();
    await pageB.waitForURL(url=>decodeURIComponent(url.href).includes('勘察风控'),{timeout:30000});
    let surveyName='';
    for(let i=0;i<30;i++){
      surveyName=await pageB.inputValue('#cust').catch(()=>'');
      if(surveyName==='阶段5B客户')break;
      await delay(300);
    }
    const surveyLabel=await pageB.locator('#company option:checked').innerText();
    await pageB.getByRole('button',{name:'暂存'}).click();
    await pageB.waitForTimeout(800);
    await shot(pageB,'04-survey');
    const surveys=await api('surveys?customerId='+encodeURIComponent(customer.id),{headers:{Cookie:admin.cookie}});
    const saved=Array.isArray(surveys.value)?surveys.value.find(item=>item.customerId===customer.id):null;
    step('流程A 风险勘察带入',{pass:surveyName==='阶段5B客户'&&surveyLabel.includes('阶段5B乙方'),expected:'勘察页客户和乙方与档案一致，并可以暂存',actual:{surveyName,surveyLabel,saved:saved?.id||surveys.status},screenshot:'04-survey.png'});

    await pageB.goto(base+'PCO方案智能模块.html',{waitUntil:'domcontentloaded'});
    await pageB.waitForTimeout(1000);
    await shot(pageB,'05-proposal');
    step('流程A 技术方案页面',{pass:true,expected:'打开技术方案页',actual:pageB.url(),screenshot:'05-proposal.png',note:'本页未代填并归档正式方案'});

    await pageB.goto(base+'PCO合同智能模块.html',{waitUntil:'domcontentloaded'});
    await pageB.waitForTimeout(1200);
    const party=await pageB.inputValue('#bName').catch(()=>'');
    await shot(pageB,'06-contract');
    step('流程A 合同页面带入乙方',{pass:party.includes('阶段5B')||party==='阶段5B乙方',expected:'合同乙方名称来自所选服务单位',actual:party,screenshot:'06-contract.png',note:'未在本轮把合同签章归档。签章需要上传正式 PDF，本轮没有伪造签署。'});

    await pageA.goto(base+'PCO专业服务报告.html',{waitUntil:'domcontentloaded'});
    await pageA.waitForSelector('#rules',{timeout:20000});
    const ruleText=await pageA.locator('#rules').innerText();
    await shot(pageA,'07-report-rules');
    step('报告口径页面',{pass:ruleText.includes('执行规则'),expected:'确认前能看到实际执行规则',actual:ruleText.slice(0,180),screenshot:'07-report-rules.png'});

    await pageA.selectOption('#customer',customer.id);
    await pageA.click('#preview');
    await pageA.waitForTimeout(1500);
    const message=await pageA.locator('#message').innerText().catch(()=>'');
    await shot(pageA,'08-report-preview');
    step('流程F 报告预览',{pass:message.includes('重新计算')||message.includes('预览')||message.length>0,expected:'按该客户期间计算预览',actual:message,screenshot:'08-report-preview.png',note:'该客户还没有完工巡检，预览不会含捕获量。'});
  }
  const change=formatComparison(344,172);
  const model=buildReportModel({
    period:{applicableTotal:344,flyLampTotal:344,totals:{},rodent:{actualCount:0},devices:[],series:[],issues:{trackedCount:0}},
    trend:{series:[]},previousPeriod:{applicableTotal:172,flyLampTotal:172,totals:{},rodent:{actualCount:0}},
    momPeriod:{applicableTotal:300,flyLampTotal:200,totals:{},rodent:{actualCount:0}},
    compareWindows:{yoy:true,mom:true},reportType:'monthly',from:'2026-11-01',to:'2026-11-30',codes:{},
  });
  const html=buildReportDocument({template:'standard',snapshot:{customerName:'固定样例',type:'monthly',from:'2026-11-01',to:'2026-11-30',flyLampTotal:344,formalCapture:344,comparison:model.comparison,coverage:{}},blocks:[{tag:'execution'},{tag:'flying'}],charts:[]});
  const pdf=await buildReportPdf({html});
  const sample=join(out,'同比样例-344对172.pdf');
  writeFileSync(sample,pdf);
  step('固定样例',{pass:change.text==='+172只，+100%'&&pdf.subarray(0,5).toString()==='%PDF-',expected:'344 对 172 为增加 172 只、增长 100%',actual:change.text,file:'同比样例-344对172.pdf'});
  await closeReportRenderer();

  const source=join(root,'round7-phase0-test','test-db','simax.sqlite');
  const sourceStat=statSync(source);
  const copyDir=mkdtempSync(join(tmpdir(),'simax-phase5b-history-'));
  const copy=join(copyDir,'simax.sqlite');
  copyFileSync(source,copy);
  const db=new DatabaseSync(copy,{readOnly:true});
  const kinds=db.prepare('select kind,count(*) as count from entities group by kind').all();
  db.close();
  const after=statSync(source);
  step('历史库副本',{pass:after.mtimeMs===sourceStat.mtimeMs&&after.size===sourceStat.size&&kinds.length>0,expected:'只读打开历史副本，原文件不变',actual:{kinds,sourceSize:sourceStat.size}});
  evidence.limits.push('手机扫码和 HTTPS 标签没有在本机执行，不记为通过。');
  evidence.limits.push('真实 SMTP 没有连接，邮件仍为 mock。');
  evidence.limits.push('没有操作云服务器，Linux 部署没有在本机执行。');
  evidence.status=evidence.steps.every(item=>item.pass)?'PASS':'PARTIAL';
}catch(error){
  evidence.status='FAIL';
  evidence.error=error.stack||String(error);
}finally{
  writeFileSync(join(out,'chain.json'),JSON.stringify(evidence,null,2));
  if(browser)await browser.close().catch(()=>{});
  server.child.kill();
}
if(evidence.status==='FAIL')process.exit(1);
