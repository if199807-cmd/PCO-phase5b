import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';
import {buildReportDocument,chartGeometry,chartSvg} from '../report-document.mjs';
import {buildReportPdf,closeReportRenderer,reportRenderStats} from '../pdf-report.mjs';
import {writeUtf8Zip} from '../../scripts/zip-utf8.mjs';

function chart(type,values){
  return {id:'gap',type,title:'捕获',unit:'只',labels:values.map((_,index)=>String(index+1)+'月'),series:[{name:'今年',values}]};
}
function moves(svg){
  const path=svg.match(/<path d="([^"]*)"/)?.[1]||'';
  return path.split(/(?=[ML])/).filter(part=>part.startsWith('M')).length;
}

test('missing chart values stay missing and real zeros stay zero',()=>{
  const cases=[
    {values:[null,null],points:0,gaps:0,missing:2,note:'无有效监测数据'},
    {values:[null,5],points:1,gaps:0,missing:1,note:'5'},
    {values:[5,null,10],points:2,gaps:1,missing:1,note:'5'},
    {values:[0,0],points:2,gaps:0,missing:0,note:'真实零值'},
    {values:[0,null,5],points:2,gaps:1,missing:1,note:'0'},
  ];
  for(const item of cases){
    const geometry=chartGeometry(chart('line',item.values));
    assert.equal(geometry.pointCount,item.points,JSON.stringify(item.values));
    assert.equal(geometry.gaps.length,item.gaps,JSON.stringify(item.values));
    assert.equal(geometry.missingCount,item.missing,JSON.stringify(item.values));
    assert.equal(geometry.allMissing,item.points===0);
    assert.equal(geometry.allZero,item.values.every(value=>value===0)&&item.points>0);
    for(const type of ['line','bar']){
      const svg=chartSvg(chart(type,item.values));
      assert.match(svg,new RegExp('data-points="'+item.points+'"'));
      if(item.points===0){
        assert.match(svg,/无有效监测数据/);
        assert.equal(svg.includes('<circle'),false);
        assert.equal(svg.includes('<rect'),false);
      }else{
        assert.doesNotMatch(svg,/无有效监测数据/);
        assert.match(svg,new RegExp(item.note));
      }
      if(type==='line'&&item.points>1)assert.equal(moves(svg),item.gaps+1);
      if(type==='bar'&&item.missing)assert.equal((svg.match(/<rect /g)||[]).length,item.points);
    }
  }
  const blank=chartSvg(chart('line',['',null]));
  assert.match(blank,/无有效监测数据/);
  assert.equal(chartGeometry(chart('line',['',null])).pointCount,0);
  const pie=chartSvg({id:'pie',type:'pie',title:'分布',labels:['甲','乙'],series:[{name:'项',values:[0,0]}]});
  assert.match(pie,/真实零值/);
  assert.doesNotMatch(pie,/无有效监测数据/);
});

test('formal report hides unconfirmed improvement rate and escapes dynamic text',()=>{
  const formal=buildReportDocument({
    template:'standard',releaseClass:'customer-formal',status:'formal',
    snapshot:{
      customerName:'</style><script>alert(1)</script>',type:'monthly',from:'2026-11-01',to:'2026-11-30',
      flyLampTotal:12,validWorkorderCount:2,
      coverage:{assignedFacilityCount:4,checkedFacilityCount:3,validMonitoringFacilityCount:2,validMonitoringRecordCount:5},
      comparison:{flyCurrent:12,flyPrevious:null,yoyDisplay:'基期缺失'},
      rodent:{actualCount:0},issues:{trackedCount:3,improvedCount:1,rate:33,details:[]},rules:[],
    },
    blocks:[{tag:'execution'},{tag:'issues'}],
    charts:[{id:'issue-pie',section:'issues',type:'pie',rule:'suggested',ruleId:'improvementCutoff',title:'问题区域',labels:['仓库'],series:[{name:'追踪问题',values:[3]}]}],
  });
  assert.match(formal,/未纳入正式稿/);
  assert.doesNotMatch(formal,/33%/);
  assert.doesNotMatch(formal,/data-chart-id="issue-pie"/);
  assert.doesNotMatch(formal,/<\/style><script>/);
  assert.match(formal,/有效监测设施/);
  assert.match(formal,/>2</);
  assert.match(formal,/已检查设施 3/);
  assert.match(formal,/有效监测记录 5/);
  assert.match(formal,/SERVICE REPORT/);
  assert.match(formal,/XICO 希科智控/);
  assert.match(formal,/2026年11月度报告/);
  assert.doesNotMatch(formal,/内部候选/);
  const logged=buildReportDocument({
    template:'standard',releaseClass:'customer-formal',
    clearedRules:['improvementCutoff'],
    snapshot:{issues:{trackedCount:3,improvedCount:1,rate:33,details:[]},rules:[{id:'improvementCutoff',status:'logged'}],coverage:{}},
    blocks:[{tag:'issues'}],
    charts:[{id:'issue-pie',section:'issues',type:'pie',rule:'logged',ruleId:'improvementCutoff',title:'问题区域',labels:['仓库'],series:[{name:'追踪问题',values:[3]}]}],
  });
  assert.match(logged,/33%/);
  assert.match(logged,/data-chart-id="issue-pie"/);
});

test('runtime zip entries keep a normal unix file mode',()=>{
  const dir=mkdtempSync(join(tmpdir(),'simax-zip-'));
  const zip=join(dir,'pack.zip');
  writeFileSync(join(dir,'readme.txt'),'phase5a');
  writeUtf8Zip(dir,zip);
  const buf=readFileSync(zip);
  const marker=Buffer.from([0x50,0x4b,0x01,0x02]);
  const pos=buf.indexOf(marker);
  assert.ok(pos>=0);
  assert.equal(buf.readUInt32LE(pos+38)>>>16,0o100644);
  rmSync(dir,{recursive:true,force:true});
});

test('pdf jobs stay serial, and a timeout releases the renderer for the next job',async()=>{
  const html=buildReportDocument({template:'brief',snapshot:{customerName:'超时恢复',type:'monthly',from:'2026-11-01',to:'2026-11-30',coverage:{}},blocks:[{tag:'execution'}]});
  const first=buildReportPdf({html});
  const second=buildReportPdf({html});
  const done=await Promise.all([first,second]);
  assert.equal(reportRenderStats().maxActive,1);
  assert.equal(done[0].subarray(0,5).toString(),'%PDF-');
  assert.equal(done[1].subarray(0,5).toString(),'%PDF-');
  process.env.SIMAX_PDF_TIMEOUT_MS='1';
  await assert.rejects(buildReportPdf({html}),error=>error.code==='PDF_RENDER_TIMEOUT');
  delete process.env.SIMAX_PDF_TIMEOUT_MS;
  await closeReportRenderer();
  const recovered=await buildReportPdf({html});
  assert.equal(recovered.subarray(0,5).toString(),'%PDF-');
  await closeReportRenderer();
});

test('draft template can change, and only a logged rule can make a mailable formal report',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'simax-phase5a-'));
  process.env.SIMAX_ADMIN_USER='phase5a-admin';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  process.env.SIMAX_MAIL_MODE='mock';
  const backend=sharedBackend(dir);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{
    delete process.env.SIMAX_MAIL_MODE;
    server.closeAllConnections?.();
    server.close();
    try{backend.db.close();}catch{}
    rmSync(dir,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  async function call(method,path,data,cookie,headers={}){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',Connection:'close',...headers,Cookie:cookie||''},body:data===undefined?undefined:JSON.stringify(data)});
    const value=await response.json().catch(()=>({}));
    return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function ok(method,path,data,cookie,headers){
    const reply=await call(method,path,data,cookie,headers);
    assert.ok(reply.status<300,method+' '+path+' '+reply.status+' '+JSON.stringify(reply.value));
    return reply.value;
  }
  const admin=(await call('POST','login',{username:'phase5a-admin',password})).cookie;
  const rules=await ok('GET','service-reports/rule-confirmations',undefined,admin);
  assert.equal(rules.canConfirm,true);
  assert.ok(rules.rules.some(rule=>rule.id==='crossMonth'&&rule.status!=='logged'));
  const customer=await ok('POST','customers',{name:'阶段5A客户',email:'owner@example.com'},admin);
  const viewerPassword=randomUUID();
  await ok('POST','users',{username:'phase5a-viewer',password:viewerPassword,confirmPassword:viewerPassword,customerIds:[customer.id],modulePermissions:['report'],actionPermissions:{report:['view']}},admin);
  const viewerLogin=await call('POST','login',{username:'phase5a-viewer',password:viewerPassword});
  const viewerNext=randomUUID();
  await ok('POST','password',{currentPassword:viewerPassword,password:viewerNext,confirmPassword:viewerNext},viewerLogin.cookie);
  const viewer=(await call('POST','login',{username:'phase5a-viewer',password:viewerNext})).cookie;
  const denied=await call('POST','service-reports/rule-confirmations',{ruleId:'crossMonth',note:'没有权限不能确认'},viewer);
  assert.equal(denied.status,403);
  const listed=await ok('GET','service-reports/rule-confirmations',undefined,viewer);
  assert.equal(listed.canConfirm,false);
  const spec={customerId:customer.id,type:'monthly',from:'2026-11-01',to:'2026-11-30',template:'standard',sections:['cover','execution','narrative'],authorName:'编制人'};
  const draft=await ok('POST','service-reports',spec,admin,{'Idempotency-Key':randomUUID()});
  assert.equal(draft.template,'standard');
  assert.equal(draft.snapshot.coverage.validMonitoringFacilityCount,0);
  assert.equal(draft.snapshot.coverage.checkedFacilityCount,0);
  const brief=await ok('POST','service-reports',{...spec,id:draft.id,version:draft.version,template:'brief'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(brief.template,'brief');
  assert.match(brief.documentHtml,/XICO 希科智控/);
  assert.equal((await ok('GET','service-reports/'+draft.id,undefined,admin)).template,'brief');
  const candidate=await ok('POST','service-reports/'+draft.id+'/archive',{version:brief.version,ruleDecision:'internal-candidate'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(candidate.status,'internal-candidate');
  assert.equal((await call('POST','mail-dispatches',{confirm:true,reportId:candidate.id,version:candidate.version,to:'owner@example.com',subject:'不能发',body:'内部候选'},admin,{'Idempotency-Key':randomUUID()})).status,409);
  const oldPdf=candidate.pdfFileId;
  const revision=await ok('POST','service-reports/'+candidate.id+'/revise',{template:'full',changeNote:'改成完整版'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(revision.template,'full');
  assert.notEqual(revision.id,candidate.id);
  assert.equal((await ok('GET','service-reports/'+candidate.id,undefined,admin)).pdfFileId,oldPdf);
  await ok('POST','service-reports/rule-confirmations',{ruleId:'crossMonth',note:'测试留痕，不是系统自动确认'},admin);
  const formal=await ok('POST','service-reports/'+revision.id+'/archive',{version:revision.version,ruleDecision:'omit-pending'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(formal.status,'formal');
  assert.equal(formal.releaseClass,'customer-formal');
  const pdf=readFileSync(join(dir,'files',formal.pdfFileId));
  assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
  const sent=await ok('POST','mail-dispatches',{confirm:true,reportId:formal.id,version:formal.version,to:'owner@example.com',subject:'正式报告',body:'请查收'},admin,{'Idempotency-Key':randomUUID()});
  assert.equal(sent.pdfDigest,formal.pdfDigest);
  assert.equal(sent.fileId,formal.pdfFileId);
});
