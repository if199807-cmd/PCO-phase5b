import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url));
const evidence=join(root,'release-rc1','rc11-evidence');
mkdirSync(evidence,{recursive:true});
const port=31921;
const password='Rc11-Accept-2026';
const dataDir=join(tmpdir(),'simax-rc11-'+Date.now());
mkdirSync(dataDir,{recursive:true});
const base='http://127.0.0.1:'+port+'/';
const png=join(evidence,'signed-contract.png');
writeFileSync(png,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSFQAAAY/A4kB4l4nAAAAAElFTkSuQmCC','base64'));

const child=spawn(process.execPath,[join(root,'start.mjs')],{
  cwd:root,
  env:{...process.env,SIMAX_HOST:'127.0.0.1',SIMAX_PORT:String(port),SIMAX_DATA_DIR:dataDir,SIMAX_ADMIN_USER:'admin',SIMAX_ADMIN_PASSWORD:password,SIMAX_TEST_MODE:''},
  stdio:['ignore','pipe','pipe']
});
let log='';
child.stdout.on('data',chunk=>{log+=chunk;});
child.stderr.on('data',chunk=>{log+=chunk;});
const report={dataDir,drawings:[],dialogs:[],ok:false};

function waitForReady(){
  const started=Date.now();
  return new Promise((resolve,reject)=>{
    const timer=setInterval(async()=>{
      if(Date.now()-started>30000){clearInterval(timer);reject(new Error('服务未启动：'+log.slice(-500)));return;}
      try{
        const response=await fetch(base+'api/status');
        if(response.ok){clearInterval(timer);resolve();}
      }catch{}
    },400);
  });
}

async function login(page){
  page.on('dialog',async dialog=>{
    report.dialogs.push(dialog.message());
    await dialog.accept();
  });
  await page.goto(base+'PCO工作台.html',{waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#sxaSharedName').waitFor({timeout:20000});
  await page.locator('#sxaSharedName').fill('admin');
  await page.locator('#sxaSharedPassword').fill(password);
  await page.locator('#sxaSharedForm button').first().click();
  await page.waitForSelector('#sxaSharedForm',{state:'detached',timeout:20000});
}

async function placeAndExport(page,paper,place){
  const result=await page.evaluate(({paper,place})=>{
    DOC.paperSize=paper;
    DOC.points=[];DOC.buildings=[];DOC.doors=[];DOC.regions=[];DOC.img='';DOC.imgW=0;DOC.imgH=0;baseImg=null;
    syncPaperUI();
    const rect=paperRect();
    const width=Math.round(rect.w*0.28);
    const spots={
      tl:[20,20],
      tr:[rect.w-width-20,20],
      bl:[20,rect.h*0.72],
      br:[rect.w-width-20,rect.h*0.72],
      mid:[rect.w*0.38,rect.h*0.42]
    };
    const [x,y]=spots[place];
    DOC.tb={x,y,width,height:120,scale:1,visible:true,locked:false,placed:true,style:'std',logoVisible:false};
    DOC.buildings=[{code:'A01',name:'主厂房',path:[[rect.w*0.18,rect.h*0.22],[rect.w*0.62,rect.h*0.22],[rect.w*0.62,rect.h*0.62],[rect.w*0.18,rect.h*0.62]]}];
    DOC.points=[{id:'p1',x:rect.w*0.3,y:rect.h*0.35,type:'SE',code:'SE-001'}];
    DOC.meta={client:'验收客户',site:'一车间',date:'2026-12-10',drawer:'验收',fields:[]};
    fitView();draw();
    const bounds=drawingBounds();
    const margin=64;
    const oldScale=Math.min(1,(rect.w-2*margin)/Math.max(1,bounds.x1-bounds.x0),(rect.h-2*margin)/Math.max(1,bounds.y1-bounds.y0));
    const oldOx=(rect.w-(bounds.x1-bounds.x0)*oldScale)/2-bounds.x0*oldScale;
    const oldOy=(rect.h-(bounds.y1-bounds.y0)*oldScale)/2-bounds.y0*oldScale;
    const out=renderDrawing('paper',true);
    const ratio=out.canvas.width/rect.w;
    const sampleX=Math.round(DOC.points[0].x*ratio);
    const sampleY=Math.round(DOC.points[0].y*ratio);
    const pixel=out.canvas.getContext('2d').getImageData(sampleX,sampleY,1,1).data;
    const shiftedX=Math.round((DOC.points[0].x*oldScale+oldOx)*ratio);
    const shiftedY=Math.round((DOC.points[0].y*oldScale+oldOy)*ratio);
    return {
      paper,place,tb:{x:DOC.tb.x,y:DOC.tb.y},
      exportView:out.view,widthMm:out.widthMm,heightMm:out.heightMm,
      oldView:{scale:oldScale,ox:oldOx,oy:oldOy},
      sample:[sampleX,sampleY,...pixel],
      shiftedSample:[shiftedX,shiftedY],
      preview:out.canvas.toDataURL('image/png')
    };
  },{paper,place});
  if(!(result.exportView.scale===1&&result.exportView.ox===0&&result.exportView.oy===0))
    throw new Error(paper+' '+place+' 出图仍被重新取景：'+JSON.stringify(result.exportView));
  const moved=Math.hypot(result.sample[0]-result.shiftedSample[0],result.sample[1]-result.shiftedSample[1]);
  result.oldShiftPx=moved;
  delete result.preview;
  return result;
}

async function main(){
  await waitForReady();
  const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:900},bypassCSP:true});
  const page=await context.newPage();
  await login(page);
  await page.goto(base+'PCO虫控设施平面图.html',{waitUntil:'domcontentloaded',timeout:60000});
  await page.waitForFunction(()=>typeof renderDrawing==='function'&&typeof paperRect==='function',{timeout:30000});
  const papers=['A4-P','A4-L','A3-P','A3-L'];
  const places=['tl','tr','bl','br','mid'];
  for(const paper of papers){
    for(const place of places) report.drawings.push(await placeAndExport(page,paper,place));
  }
  await page.evaluate(()=>{
    DOC.paperSize='A4-P';syncPaperUI();
    const rect=paperRect();
    DOC.tb={x:24,y:24,width:Math.round(rect.w*0.3),scale:1,visible:true,locked:false,placed:true,style:'std',logoVisible:false};
    DOC.buildings=[{code:'A01',name:'主厂房',path:[[180,220],[620,220],[620,620],[180,620]]}];
    DOC.points=[{id:'p1',x:280,y:320,type:'SE',code:'SE-001'}];
    DOC.meta={client:'验收客户',site:'一车间',date:'2026-12-10',drawer:'验收',fields:[]};
    fitView();draw();
  });
  await page.locator('#stage').screenshot({path:join(evidence,'design-a4p-tl.png')});
  await page.evaluate(()=>buildSheet('paper'));
  await page.waitForSelector('#printPage.drawing img',{timeout:15000});
  await page.locator('#printPage').screenshot({path:join(evidence,'preview-a4p-tl.png')});
  const pdfPath=join(evidence,'a4p-tl.pdf');
  const [download]=await Promise.all([
    page.waitForEvent('download',{timeout:20000}),
    page.click('#btnDrawingPdf')
  ]);
  await download.saveAs(pdfPath);
  await page.evaluate(()=>{
    document.getElementById('printPage').classList.remove('on');
    const rect=paperRect();
    DOC.tb.x=rect.w-DOC.tb.width-30;DOC.tb.y=rect.h*0.7;DOC.tb.placed=true;fitView();draw();
  });
  await page.locator('#stage').screenshot({path:join(evidence,'design-a4p-br.png')});
  await page.evaluate(()=>buildSheet('paper'));
  await page.waitForSelector('#printPage.drawing img');
  await page.locator('#printPage').screenshot({path:join(evidence,'preview-a4p-br.png')});
  await page.evaluate(()=>document.getElementById('printPage').classList.remove('on'));
  await page.evaluate(()=>{
    DOC.tb.x=80;DOC.tb.y=180;DOC.tb.placed=true;DOC.tb.locked=false;
    const box=tbGeom();
    view.autoFit=false;
    view.ox=CW/2-(DOC.tb.x+box.wImg/2)*view.scale;
    view.oy=CH/2-(DOC.tb.y+30)*view.scale;
    draw();
  });
  await page.locator('#cv').scrollIntoViewIfNeeded();
  const local=await page.evaluate(()=>{
    const box=tbRectScreen();
    return {x:+DOC.tb.x,y:+DOC.tb.y,ox:+box.x+20,oy:+box.y+16,scale:+view.scale,vx:+view.ox,vy:+view.oy,CW:+CW,CH:+CH,w:+box.w,h:+box.h};
  });
  const canvasBox=await page.locator('#cv').boundingBox();
  const before={x:local.x,y:local.y,sx:canvasBox.x+local.ox,sy:canvasBox.y+local.oy};
  if(![before.sx,before.sy].every(value=>Number.isFinite(value)&&value>=0&&value<=1440&&value<=890))
    throw new Error('图签屏幕坐标超出视口：'+JSON.stringify({before,local,canvasBox}));
  await page.mouse.move(before.sx,before.sy);
  await page.mouse.down();
  await page.mouse.move(before.sx+90,before.sy+40,{steps:8});
  await page.mouse.up();
  await page.waitForTimeout(300);
  const moved=await page.evaluate(()=>({x:DOC.tb.x,y:DOC.tb.y}));
  if(Math.hypot(moved.x-before.x,moved.y-before.y)<5) throw new Error('鼠标拖动没有改变图签坐标');
  const hops=[];
  for(let i=0;i<5;i++){
    await page.click('[aria-controls=mapFacilities]');
    await page.waitForTimeout(200);
    await page.click('[aria-controls=mapDesign]');
    await page.waitForTimeout(250);
    hops.push(await page.evaluate(()=>({x:DOC.tb.x,y:DOC.tb.y,locked:!!DOC.tb.locked})));
  }
  await page.evaluate(()=>zoomAt(1.25,CW/2,CH/2));
  hops.push(await page.evaluate(()=>({x:DOC.tb.x,y:DOC.tb.y,zoom:view.scale})));
  await page.evaluate(()=>{DOC.tb.locked=true;persistDrawing();});
  await page.evaluate(()=>resize());
  const locked=await page.evaluate(()=>({x:DOC.tb.x,y:DOC.tb.y,locked:DOC.tb.locked}));
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>typeof DOC!=='undefined'&&DOC.tb,{timeout:20000});
  await page.waitForTimeout(800);
  const reloaded=await page.evaluate(()=>({x:DOC.tb.x,y:DOC.tb.y,locked:!!DOC.tb.locked,width:DOC.tb.width,scale:DOC.tb.scale,visible:DOC.tb.visible}));
  report.titleBlock={before,moved,hops,locked,reloaded};
  if(hops.some(row=>Math.abs(row.x-moved.x)>0.5||Math.abs(row.y-moved.y)>0.5))
    throw new Error('切换页面后图签坐标变化：'+JSON.stringify(hops));
  if(Math.abs(locked.x-moved.x)>0.5||Math.abs(reloaded.x-moved.x)>0.5||!reloaded.locked)
    throw new Error('锁定或重新打开后图签坐标变化：'+JSON.stringify(report.titleBlock));
  await page.locator('#stage').screenshot({path:join(evidence,'design-after-reload.png')});

  await page.goto(base+'PCO客户信息.html',{waitUntil:'domcontentloaded'});
  await page.click('#unitTab');
  await page.click('#btnAddUnit');
  await page.fill('#serviceUnitForm input[name=name]','RC11验收乙方');
  await page.fill('#serviceUnitForm input[name=qualificationNo]','LIC-RC11');
  await page.fill('#serviceUnitForm input[name=addr]','验收路1号');
  await page.fill('#serviceUnitForm input[name=contact]','乙负责人');
  await page.fill('#serviceUnitForm input[name=phone]','13800001111');
  await page.click('#serviceUnitForm button[type=submit]');
  await page.waitForTimeout(800);
  await page.click('#customerTab');
  await page.click('#btnNew');
  await page.fill('#fName','RC11验收客户');
  await page.fill('#fContact','甲负责人');
  await page.fill('#fPhone','13900002222');
  await page.fill('#fAddr','验收路88号');
  await page.selectOption('#fSite','食品加工厂');
  await page.waitForFunction(()=>[...document.querySelectorAll('#fServiceUnit option')].some(option=>option.textContent.includes('RC11验收乙方')));
  const unitValue=await page.evaluate(()=>[...document.querySelectorAll('#fServiceUnit option')].find(option=>option.textContent.includes('RC11验收乙方')).value);
  await page.selectOption('#fServiceUnit',unitValue);
  await page.click('#btnSave');
  await page.waitForTimeout(1200);

  await page.goto(base+'PCO合同智能模块.html',{waitUntil:'domcontentloaded'});
  await page.click('#btnFromCust');
  await page.waitForTimeout(500);
  await page.waitForFunction(()=>document.getElementById('aName')?.value==='RC11验收客户',{timeout:15000});
  await page.fill('#cStart','2026-01-01');
  await page.fill('#cEnd','2026-12-31');
  await page.fill('#cFreq','1');
  await page.fill('#cFeeYear','12000');
  await page.click('#signChips button[data-v=offline]');
  const chooser=page.waitForEvent('filechooser');
  await page.click('#btnUpload');
  await (await chooser).setFiles(png);
  const archiveReady=page.locator('#btnArchiveContract:enabled');
  try{ await archiveReady.waitFor({timeout:10000}); }
  catch(error){
    const gate=await page.locator('#gateMsg').innerText().catch(()=>'');
    throw new Error('归档按钮没有放开：'+gate+' / '+error.message);
  }
  await page.click('#btnArchiveContract');
  await page.locator('#btnWork:enabled').waitFor({timeout:20000});
  await page.click('#btnWork');
  await page.waitForURL(/工单计划|%E5%B7%A5%E5%8D%95%E8%AE%A1%E5%88%92/,{timeout:30000,waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>{
    const active=JSON.parse(localStorage.getItem('pco_contract_active')||'null');
    return !!(active&&active.contractId&&active.contractVersionId&&active.customerId);
  });
  report.activeContract=await page.evaluate(()=>JSON.parse(localStorage.getItem('pco_contract_active')));
  await page.click('#btnGen');
  await page.waitForFunction(()=>(document.getElementById('planSync')?.textContent||'').includes('共享发布成功'),{timeout:60000});
  await page.screenshot({path:join(evidence,'plan-published.png'),fullPage:true});
  const firstCount=await page.evaluate(async()=>{
    const active=JSON.parse(localStorage.getItem('pco_contract_active'));
    const rows=await SimaxShared.request('workorders');
    return rows.filter(row=>row.contractId===active.contractId).length;
  });
  await page.click('#btnGen');
  await page.waitForFunction(()=>(document.getElementById('planSync')?.textContent||'').includes('共享发布成功'),{timeout:60000});
  const secondCount=await page.evaluate(async()=>{
    const active=JSON.parse(localStorage.getItem('pco_contract_active'));
    const rows=await SimaxShared.request('workorders');
    return rows.filter(row=>row.contractId===active.contractId).length;
  });
  report.workorders={firstCount,secondCount};
  if(firstCount!==12||secondCount!==12) throw new Error('工单数量不是 12，或重复发布新增了工单：'+JSON.stringify(report.workorders));

  const other=await browser.newContext({viewport:{width:1440,height:900},bypassCSP:true});
  const page2=await other.newPage();
  await login(page2);
  await page2.goto(base+'PCO现场施工服务工作单.html',{waitUntil:'domcontentloaded'});
  await page2.waitForFunction(()=>typeof sharedServicePlans!=='undefined'&&sharedServicePlans.some(plan=>plan.meta?.cust==='RC11验收客户'&&plan.wos.length===12),{timeout:20000});
  await page2.fill('#serviceCustomer','RC11验收客户');
  await page2.dispatchEvent('#serviceCustomer','change');
  await page2.waitForFunction(()=>document.querySelectorAll('#serviceContract option').length>1);
  await page2.screenshot({path:join(evidence,'browser2-plan-list.png'),fullPage:true});
  await page2.selectOption('#serviceContract',{index:1});
  await page2.click('#btnFromPlan');
  await page2.waitForSelector('#servicePlanPicker button');
  const choices=await page2.locator('#servicePlanPicker .plan-picker-list button').count();
  await page2.locator('#servicePlanPicker .plan-picker-list button').first().click();
  await page2.waitForFunction(()=>document.getElementById('cust')?.value==='RC11验收客户'&&document.getElementById('contractNo')?.value);
  await page2.screenshot({path:join(evidence,'browser2-picked-workorder.png'),fullPage:true});
  report.field={choices,cust:await page2.inputValue('#cust'),contract:await page2.inputValue('#contractNo'),workorder:await page2.inputValue('#workorderNo')};
  if(choices!==12) throw new Error('第二浏览器没有看到 12 张工单');

  try{
    const db=new DatabaseSync(join(dataDir,'simax.sqlite'),{readOnly:true});
    const contracts=db.prepare("SELECT id, data FROM entities WHERE kind='contracts'").all().map(row=>({id:row.id,...JSON.parse(row.data)}));
    const orders=db.prepare("SELECT id, data FROM entities WHERE kind='workorders'").all().map(row=>({id:row.id,...JSON.parse(row.data)}));
    const contract=contracts.find(row=>row.id===report.activeContract.contractId||row.no===report.activeContract.cNo);
    report.database={
      contractId:contract?.id,contractVersionId:contract?.contractVersionId,status:contract?.status,customerId:contract?.customerId,
      workorders:orders.filter(row=>row.contractId===contract?.id).length
    };
    db.close();
  }catch(error){report.database={error:error.message,apiCount:secondCount};}
  if(report.database.workorders!==12&&report.database.apiCount!==12)
    throw new Error('共享库工单数量异常：'+JSON.stringify(report.database));
  report.ok=true;
  writeFileSync(join(evidence,'report.json'),JSON.stringify(report,null,2));
  await browser.close();
  child.kill();
  console.log(JSON.stringify({ok:true,drawings:report.drawings.length,workorders:report.workorders,database:report.database,field:report.field},null,2));
}

main().catch(error=>{
  report.error=error.stack||error.message;
  writeFileSync(join(evidence,'report.json'),JSON.stringify(report,null,2));
  child.kill();
  console.error(error);
  process.exit(1);
});
