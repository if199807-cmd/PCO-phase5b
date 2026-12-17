import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {buildReportDocument} from './report-document.mjs';

const FONT_CANDIDATES=[
  'C:\\Windows\\Fonts\\simhei.ttf',
  'C:\\Windows\\Fonts\\simkai.ttf',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttf',
  '/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttf',
];
function printTimeout(){
  const value=Number(process.env.SIMAX_PDF_TIMEOUT_MS);
  return Number.isFinite(value)&&value>0?value:90000;
}

function fontKind(bytes){
  if(!bytes||bytes.length<12)return 'unknown';
  const tag=bytes.subarray(0,4).toString('latin1');
  if(tag==='OTTO')return 'otf';
  if(tag==='ttcf')return 'ttc';
  if(bytes.readUInt32BE(0)===0x00010000||tag==='true')return 'ttf';
  return 'unknown';
}
function fontTables(bytes){
  if(fontKind(bytes)!=='ttf'||bytes.length<12)return null;
  const count=bytes.readUInt16BE(4);
  if(12+count*16>bytes.length)return null;
  const names=new Set();
  for(let index=0;index<count;index++)names.add(bytes.toString('latin1',12+index*16,16+index*16));
  return names;
}
export function inspectReportFont(){
  const forced=process.env.SIMAX_PDF_FONT;
  const candidates=forced?[forced]:FONT_CANDIDATES;
  const checked=[];
  for(const path of candidates){
    if(!existsSync(path)){checked.push({path,ok:false,reason:'文件不存在'});continue;}
    let bytes;
    try{bytes=readFileSync(path);}catch(error){checked.push({path,ok:false,reason:error.message});continue;}
    const format=fontKind(bytes);
    if(format==='ttc'){checked.push({path,ok:false,format,reason:'TTC 字体集合不能作为报告默认字体。请改用独立的 .ttf。'});continue;}
    if(format==='otf'){checked.push({path,ok:false,format,reason:'请使用带 glyf 表的 TrueType（.ttf）。OTF 不作为默认可用字体。'});continue;}
    if(format!=='ttf'){checked.push({path,ok:false,format,reason:'字体文件头不是 TrueType。'});continue;}
    const tables=fontTables(bytes);
    const missing=['cmap','glyf','loca','hmtx','head'].filter(name=>!tables?.has(name));
    if(missing.length){checked.push({path,ok:false,format,reason:'字体缺少 '+missing.join('、')});continue;}
    return {ok:true,path,format:'ttf',reason:'',checked};
  }
  return {ok:false,path:'',format:checked[0]?.format||'',reason:forced?'SIMAX_PDF_FONT 不是可用的中文 TrueType 字体。':'没有找到可用的中文 TrueType 字体。请设置 SIMAX_PDF_FONT 指向 .ttf 文件。',checked};
}
export function findReportFont(){
  return inspectReportFont().path||'';
}
function fontError(checked){
  const error=new Error(checked.reason||'没有找到中文报告字体。');
  error.status=409;
  error.code=checked.format==='ttc'||checked.format==='otf'||checked.format==='unknown'?'PDF_FONT_FORMAT':'PDF_FONT_MISSING';
  return error;
}

let queue=Promise.resolve();
let browserPromise=null;
let closeTimer=null;
const stats={peakRss:0,peakBrowserRss:0,jobs:0,active:0,maxActive:0,browserPid:0};

function rememberMemory(){
  const rss=process.memoryUsage().rss;
  if(rss>stats.peakRss)stats.peakRss=rss;
}
function browserWorkingSet(){
  if(process.env.SIMAX_PDF_MEMORY!=='1')return 0;
  try{
    if(process.platform==='win32'){
      const script=`$sum=0; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*playwright_chromiumdev_profile*' } | ForEach-Object { $sum += (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).WorkingSet64 }; $sum`;
      return Number(String(execFileSync('powershell',['-NoProfile','-Command',script],{encoding:'utf8',timeout:20000})).trim())||0;
    }
    const out=execFileSync('ps',['-eo','rss,args'],{encoding:'utf8',timeout:5000});
    return out.split('\n').filter(line=>line.includes('playwright_chromiumdev_profile')).reduce((sum,line)=>sum+(Number(line.trim().split(/\s+/)[0])||0)*1024,0);
  }catch{return 0;}
}
async function launchBrowser(){
  const {chromium}=await import('playwright-core');
  const executable=process.env.SIMAX_CHROME||process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||'';
  const attempts=[];
  if(executable)attempts.push({executablePath:executable});
  else{
    attempts.push({channel:'chrome'});
    attempts.push({channel:'msedge'});
    attempts.push({executablePath:'/usr/bin/google-chrome'});
    attempts.push({executablePath:'/usr/bin/chromium-browser'});
    attempts.push({executablePath:'/usr/bin/chromium'});
  }
  let last;
  for(const option of attempts){
    if(option.executablePath&&!existsSync(option.executablePath))continue;
    try{
      return await chromium.launch({headless:true,...option,args:['--disable-dev-shm-usage','--disable-gpu','--no-sandbox']});
    }catch(error){last=error;}
  }
  const error=new Error('没有可用的 Chrome 或 Chromium，不能生成报告 PDF。请安装浏览器或设置 SIMAX_CHROME。'+(last?last.message:''));
  error.status=409;
  error.code='PDF_RENDERER_MISSING';
  throw error;
}
async function getBrowser(){
  if(!browserPromise){
    browserPromise=launchBrowser().catch(error=>{browserPromise=null;throw error;});
  }
  return browserPromise;
}
function scheduleClose(){
  clearTimeout(closeTimer);
  closeTimer=setTimeout(()=>{
    const pending=browserPromise;
    browserPromise=null;
    pending?.then(browser=>browser.close()).catch(()=>{});
  },4000);
}
export function reportRenderStats(){
  rememberMemory();
  return {jobs:stats.jobs,active:stats.active,maxActive:stats.maxActive,peakRss:stats.peakRss,peakBrowserRss:stats.peakBrowserRss,browserPid:stats.browserPid};
}
export async function closeReportRenderer(){
  clearTimeout(closeTimer);
  const pending=browserPromise;
  browserPromise=null;
  if(pending)await pending.then(browser=>browser.close()).catch(()=>{});
}

function printJob(task){
  const run=queue.then(async()=>{
    clearTimeout(closeTimer);
    stats.active+=1;
    if(stats.active>stats.maxActive)stats.maxActive=stats.active;
    rememberMemory();
    const signal={cancelled:false};
    let timer;
    const work=Promise.resolve().then(()=>task(signal));
    try{
      return await Promise.race([
        work,
        new Promise((_,reject)=>{
          timer=setTimeout(()=>{
            signal.cancelled=true;
            const error=new Error('报告 PDF 生成超时，已停止本次任务并释放浏览器。');
            error.status=409;
            error.code='PDF_RENDER_TIMEOUT';
            closeReportRenderer().catch(()=>{});
            reject(error);
          },printTimeout());
        }),
      ]);
    }finally{
      clearTimeout(timer);
      const browserBytes=browserWorkingSet();
      if(browserBytes>stats.peakBrowserRss)stats.peakBrowserRss=browserBytes;
      stats.active=Math.max(0,stats.active-1);
      stats.jobs+=1;
      rememberMemory();
      scheduleClose();
    }
  });
  queue=run.then(()=>{},()=>{});
  return run;
}

export function renderReportHtml(model){
  const font=inspectReportFont();
  if(!font.ok)throw fontError(font);
  const css=`@font-face{font-family:"SimaxReport";src:url("${pathToFileURL(font.path).href}") format("truetype");}`;
  return buildReportDocument({...model,fontCss:css}).replace('</style>',css+'</style>');
}

export function buildReportPdf(model={}){
  const font=inspectReportFont();
  if(!font.ok)throw fontError(font);
  const html=model.html||buildReportDocument({...model});
  const css=`@font-face{font-family:"SimaxReport";src:url("${pathToFileURL(font.path).href}") format("truetype");}`;
  const styled=html.includes('SimaxReport')?html.replace('</style>',css+'</style>'):html;
  return printJob(async(signal)=>{
    if(signal?.cancelled)throw Object.assign(new Error('报告 PDF 生成超时，已停止本次任务并释放浏览器。'),{status:409,code:'PDF_RENDER_TIMEOUT'});
    const browser=await getBrowser();
    if(signal?.cancelled){await closeReportRenderer();throw Object.assign(new Error('报告 PDF 生成超时，已停止本次任务并释放浏览器。'),{status:409,code:'PDF_RENDER_TIMEOUT'});}
    stats.browserPid=browser.process?.()?.pid||stats.browserPid;
    const page=await browser.newPage();
    try{
      // Render in memory. Only the configured font is available to the print page.
      const fontUrl='https://report.invalid/font.ttf';
      await page.route('**/*',route=>route.request().url()===fontUrl
        ?route.fulfill({path:font.path,contentType:'font/ttf',headers:{'Access-Control-Allow-Origin':'*'}})
        :route.abort());
      await page.setContent(styled.replaceAll(pathToFileURL(font.path).href,fontUrl),{waitUntil:'load',timeout:printTimeout()});
      await page.evaluate(()=>document.fonts.ready.then(()=>true));
      const pdf=await page.pdf({
        format:'A4',printBackground:true,preferCSSPageSize:true,
        margin:{top:'0',right:'0',bottom:'0',left:'0'},
      });
      rememberMemory();
      return Buffer.from(pdf);
    }finally{
      await page.close().catch(()=>{});
    }
  });
}
