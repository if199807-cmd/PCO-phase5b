import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';
import {captureValue,compareValues} from '../monitoring-stats.mjs';

const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const fly=n=>({苍蝇:n,蚊子:0,绿化飞虫:0,仓储害虫:0,卫生性飞虫:0,其他:0});

test('phase 2 monitoring stats T01-T13',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'simax-phase2-'));
  process.env.SIMAX_ADMIN_USER='phase2-admin';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  const backend=sharedBackend(dir);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    try{backend.db.close();}catch{}
    rmSync(dir,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  async function call(method,path,data,cookie,headers={}){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers,Cookie:cookie||''},
      body:data===undefined?undefined:JSON.stringify(data)});
    const value=await response.json().catch(()=>({}));
    return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function ok(method,path,data,cookie,headers){
    const reply=await call(method,path,data,cookie,headers);
    assert.ok(reply.status<300,method+' '+path+' '+reply.status+' '+JSON.stringify(reply.value));
    return reply.value;
  }
  async function publish(customerId,id,points){
    return ok('PUT','drawings/'+id+'/publish',{customerId,name:id,document:{points},points},admin,{'Idempotency-Key':randomUUID()});
  }
  async function orderAndInspect(contractId,name,date,rows){
    const order=await ok('POST','workorders',{contractId,name,date},admin);
    await ok('POST','workorders/'+order.id+'/tasks/initialize',undefined,admin);
    const saved=[];
    for(const row of rows){
      saved.push(await ok('PUT','workorders/'+order.id+'/inspections/'+row.facilityId,{
        status:row.status||'已检查',counts:row.counts,observedOn:row.observedOn||date,observedAt:row.observedAt,
      },admin,{'Idempotency-Key':randomUUID()}));
    }
    return {order,saved};
  }
  const admin=(await call('POST','login',{username:'phase2-admin',password})).cookie;
  const customer=await ok('POST','customers',{name:'监测客户A'},admin);
  const other=await ok('POST','customers',{name:'监测客户B'},admin);
  const contract=await ok('POST','contracts',{customerId:customer.id,name:'监测合同'},admin);
  const otherContract=await ok('POST','contracts',{customerId:other.id,name:'其他合同'},admin);

  const lamp= (await publish(customer.id,'p2-lamp',[{id:'p1',code:'MY-053',type:'灭蝇灯',area:'仓储',defenseLine:'outer'}])).facilities[0];
  const token=lamp.qrToken;
  const first=await orderAndInspect(contract.id,'WO-53-1','2026-12-01',[{facilityId:lamp.id,counts:fly(10)}]);
  await orderAndInspect(contract.id,'WO-53-2','2026-12-08',[{facilityId:lamp.id,counts:fly(18)}]);
  const third=await orderAndInspect(contract.id,'WO-53-3','2026-12-15',[{facilityId:lamp.id,counts:fly(25)}]);
  const stats53=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&pest=苍蝇&facilityIds='+lamp.id,undefined,admin);
  assert.equal(stats53.totals.苍蝇,53);
  assert.equal(stats53.devices[0].total.苍蝇,53);
  const denied=await call('PUT','workorders/'+third.order.id+'/inspections/'+lamp.id,{
    version:third.saved[0].version,status:'已检查',counts:fly(20),observedOn:'2026-12-20',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(denied.status,409);
  const revised=await ok('PUT','workorders/'+third.order.id+'/inspections/'+lamp.id,{
    version:third.saved[0].version,status:'已检查',counts:fly(20),observedOn:'2026-12-15',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(revised.observedOn,'2026-12-15');
  const after=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&pest=苍蝇&facilityIds='+lamp.id,undefined,admin);
  assert.equal(after.totals.苍蝇,48);
  assert.equal(after.records.reduce((sum,row)=>sum+row.counts.苍蝇,0),48);

  const lamps=(await publish(customer.id,'p2-multi',[
    {id:'a',code:'MY-A',type:'灭蝇灯',area:'仓储',defenseLine:'buffer'},
    {id:'b',code:'MY-B',type:'灭蝇灯',area:'仓储',defenseLine:'buffer'},
    {id:'c',code:'MY-C',type:'灭蝇灯',area:'通道',defenseLine:'buffer'},
  ])).facilities;
  const byCode=Object.fromEntries(lamps.map(row=>[row.code,row]));
  await orderAndInspect(contract.id,'WO-T02','2026-12-02',[
    {facilityId:byCode['MY-A'].id,counts:{苍蝇:20,蚊子:5,绿化飞虫:30,仓储害虫:0,卫生性飞虫:0,其他:0}},
    {facilityId:byCode['MY-B'].id,counts:{苍蝇:10,蚊子:3,绿化飞虫:15,仓储害虫:0,卫生性飞虫:0,其他:0}},
    {facilityId:byCode['MY-C'].id,counts:{苍蝇:4,蚊子:1,绿化飞虫:2,仓储害虫:0,卫生性飞虫:0,其他:0}},
  ]);
  const ids=[byCode['MY-A'].id,byCode['MY-B'].id,byCode['MY-C'].id].join(',');
  const t02=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+ids,undefined,admin);
  assert.equal(t02.totals.苍蝇,34);
  assert.equal(t02.totals.蚊子,9);
  assert.equal(t02.totals.绿化飞虫,47);
  assert.equal(t02.flyLampTotal,90);
  assert.equal(t02.devices.length,3);

  const baitPoints=Array.from({length:10},(_,index)=>({id:'b'+index,code:'SE-'+index,type:'鼠饵站',defenseLine:'outer'}));
  const baits=(await publish(customer.id,'p2-bait',baitPoints)).facilities;
  const baitRows=baits.map((facility,index)=>({facilityId:facility.id,counts:{'盗食情况':index<2?'少量盗食':'无盗食'}}));
  await orderAndInspect(contract.id,'WO-B1','2026-12-03',baitRows);
  await orderAndInspect(contract.id,'WO-B2','2026-12-04',[{facilityId:baits[0].id,counts:{'盗食情况':'大量盗食'}}]);
  await orderAndInspect(contract.id,'WO-B3','2026-12-05',[{facilityId:baits[0].id,counts:{'盗食情况':'少量盗食'}}]);
  const t03=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&facilityType='+encodeURIComponent('鼠饵站'),undefined,admin);
  assert.equal(t03.bait.stolenCount,2);
  assert.equal(t03.bait.judgedCount,10);
  assert.equal(t03.bait.rate,20);
  assert.equal(t03.bait.ruleStatus.formula,'suggested');

  const rodentPoints=[
    ...Array.from({length:60},(_,index)=>({id:'sb'+index,code:'SB'+index,type:'粘鼠板'})),
    ...Array.from({length:30},(_,index)=>({id:'sl'+index,code:'SL'+index,type:'鼠笼'})),
    ...Array.from({length:10},(_,index)=>({id:'sc'+index,code:'SC'+index,type:'视窗捕鼠器'})),
    {id:'se-extra',code:'SE-EXTRA',type:'鼠饵站'},
    {id:'sj-extra',code:'SJ-EXTRA',type:'捕鼠夹'},
  ];
  const rodents=(await publish(customer.id,'p2-rodent',rodentPoints)).facilities;
  const positive=rodents.filter(row=>['粘鼠板','鼠笼','视窗捕鼠器'].includes(row.type)).slice(0,5);
  const rodentOrder=await orderAndInspect(contract.id,'WO-RODENT','2026-12-06',positive.map((facility,index)=>({
    facilityId:facility.id,counts:{老鼠:[2,1,1,2,2][index]},
  })));
  const snap=rodents.find(row=>row.type==='捕鼠夹');
  await ok('PUT','workorders/'+rodentOrder.order.id+'/inspections/'+snap.id,{
    status:'已检查',counts:{老鼠:4},observedOn:'2026-12-06',
  },admin,{'Idempotency-Key':randomUUID()});
  const t04=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&workorderIds='+rodentOrder.order.id,undefined,admin);
  assert.equal(t04.rodent.trapFacilityCount,100);
  assert.equal(t04.rodent.baitStationExcludedCount,11);
  assert.equal(t04.rodent.positiveCount,5);
  assert.equal(t04.rodent.actualCount,8);
  assert.equal(t04.rodent.recommendedRate,5);
  assert.equal(t04.rodent.ruleStatus.rateFormula,'suggested');
  assert.equal(t04.rodent.snapTrapCaptured,4);
  assert.equal(t04.rodent.dataGaps.snapTrapCount,1);

  const moved=(await publish(customer.id,'p2-line',[{id:'m1',code:'MY-LINE',type:'灭蝇灯',area:'外环境',defenseLine:'outer'}])).facilities[0];
  await orderAndInspect(contract.id,'WO-LINE-1','2026-11-02',[{facilityId:moved.id,counts:fly(30),observedOn:'2026-11-02'}]);
  await ok('POST','facility-defense-line',{customerId:customer.id,facilityIds:[moved.id],defenseLine:'passage'},admin,{'Idempotency-Key':randomUUID()});
  const secondLine=await orderAndInspect(contract.id,'WO-LINE-2','2026-12-02',[{facilityId:moved.id,counts:fly(20),observedOn:'2026-12-02'}]);
  const t05=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-11-01&to=2026-12-31&facilityIds='+moved.id+'&pest=苍蝇',undefined,admin);
  assert.equal(t05.defense.outer.byPest.苍蝇,30);
  assert.equal(t05.defense.passage.byPest.苍蝇,20);
  assert.equal(t05.totals.苍蝇,50);
  const edited=await ok('PUT','workorders/'+secondLine.order.id+'/inspections/'+moved.id,{
    version:secondLine.saved[0].version,status:'已检查',counts:fly(21),observedOn:'2026-12-02',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(edited.context.defenseLine,'passage');
  const history=await ok('GET','facilities/'+moved.id+'/history',undefined,admin);
  assert.equal(history.find(row=>row.observedOn==='2026-11-02').historicalDefenseLine,'outer');
  assert.equal((await ok('GET','facilities/'+moved.id,undefined,admin)).qrToken,moved.qrToken);

  const formalCustomer=await ok('POST','customers',{name:'正式月报客户'},admin);
  const formalContract=await ok('POST','contracts',{customerId:formalCustomer.id,name:'正式合同'},admin);
  const formalLamp=(await publish(formalCustomer.id,'p2-formal',[{id:'f1',code:'MY-F',type:'灭蝇灯'}])).facilities[0];
  const formalOrders=[];
  for(const [name,count,date] of [['WO-F1',30,'2026-12-01'],['WO-F2',25,'2026-12-08'],['WO-F3',40,'2026-12-12'],['WO-F4',20,'2026-12-16']]){
    formalOrders.push(await orderAndInspect(formalContract.id,name,date,[{facilityId:formalLamp.id,counts:fly(count)}]));
  }
  const sig=await ok('POST','files',{customerId:formalCustomer.id,type:'image/png',base64:pngB64},admin);
  for(const item of formalOrders.slice(0,3)){
    const tasks=await ok('GET','workorders/'+item.order.id+'/tasks',undefined,admin);
    const pdf=await ok('POST','files',{customerId:formalCustomer.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\n'+item.order.id+'\n%%EOF\n').toString('base64')},admin);
    await ok('POST','workorders/'+item.order.id+'/archive',{
      fileId:pdf.id,
      inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
      signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
      details:{meta:{workorderNo:item.order.no||item.order.name,date:item.order.date,customerId:formalCustomer.id,contractId:formalContract.id},devices:[]},
    },admin);
  }
  const formalQuery='monitoring-stats?customerId='+formalCustomer.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+formalLamp.id+'&pest=苍蝇&scope=';
  const internal=await ok('GET',formalQuery+'internal',undefined,admin);
  const formal=await ok('GET',formalQuery+'formal',undefined,admin);
  assert.equal(internal.totals.苍蝇,115);
  assert.equal(formal.totals.苍蝇,95);

  const gapLamp=(await publish(customer.id,'p2-gap',[{id:'g1',code:'MY-GAP',type:'灭蝇灯'}])).facilities[0];
  await orderAndInspect(contract.id,'WO-SEP','2026-09-10',[{facilityId:gapLamp.id,counts:fly(0),observedOn:'2026-09-10'}]);
  await orderAndInspect(contract.id,'WO-NOV','2026-11-10',[{facilityId:gapLamp.id,status:'新增',counts:{蚊子:2},observedOn:'2026-11-10'}]);
  const t07=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-09-01&to=2026-11-30&facilityIds='+gapLamp.id+'&pest=苍蝇&grain=month',undefined,admin);
  const byPeriod=Object.fromEntries(t07.series.map(row=>[row.period,row.values.苍蝇]));
  assert.equal(byPeriod['2026-09'],0);
  assert.equal(byPeriod['2026-10'],null);
  assert.equal(byPeriod['2026-11'],null);
  assert.equal(captureValue([],'苍蝇').value,null);
  assert.equal(captureValue([{status:'已检查',counts:{苍蝇:0}}], '苍蝇').value,0);

  const retired=(await publish(customer.id,'p2-retire',[{id:'r1',code:'SB-RET',type:'粘鼠板'}])).facilities[0];
  await orderAndInspect(contract.id,'WO-NOV-RET','2026-11-12',[{facilityId:retired.id,counts:{老鼠:3},observedOn:'2026-11-12'}]);
  const retiredRow=await ok('GET','facilities/'+retired.id,undefined,admin);
  await ok('PUT','facilities/'+retired.id,{
    version:retiredRow.version,customerId:customer.id,code:retiredRow.code,type:retiredRow.type,
    drawingId:retiredRow.drawingId,pointId:retiredRow.pointId,status:'retired',
  },admin);
  const november=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-11-01&to=2026-11-30&facilityIds='+retired.id+'&pest=老鼠',undefined,admin);
  assert.equal(november.totals.老鼠,3);
  assert.equal(november.monitoredPointCount,1);
  assert.equal(november.records[0].facilityId,retired.id);

  const dated=(await publish(customer.id,'p2-date',[{id:'d1',code:'MY-DATE',type:'灭蝇灯'}])).facilities[0];
  const datedOrder=await orderAndInspect(contract.id,'WO-DATE','2026-11-28',[{facilityId:dated.id,counts:fly(6),observedOn:'2026-11-28'}]);
  await ok('PUT','workorders/'+datedOrder.order.id+'/inspections/'+dated.id,{
    version:datedOrder.saved[0].version,status:'已检查',counts:fly(7),observedOn:'2026-11-28',
  },admin,{'Idempotency-Key':randomUUID()});
  const stay=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-11-01&to=2026-11-30&facilityIds='+dated.id+'&pest=苍蝇',undefined,admin);
  assert.equal(stay.totals.苍蝇,7);
  const december=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+dated.id+'&pest=苍蝇',undefined,admin);
  assert.equal(december.totals.苍蝇,null);

  const zero=(await publish(other.id,'p2-zero',[{id:'z1',code:'MY-Z',type:'灭蝇灯'}])).facilities[0];
  await orderAndInspect(otherContract.id,'WO-ZERO','2026-11-01',[{facilityId:zero.id,counts:fly(0),observedOn:'2026-11-01'}]);
  await orderAndInspect(otherContract.id,'WO-TEN','2026-12-01',[{facilityId:zero.id,counts:fly(10),observedOn:'2026-12-01'}]);
  const mom=await ok('GET','monitoring-stats?customerId='+other.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+zero.id+'&pest=苍蝇&compare=mom',undefined,admin);
  assert.equal(mom.comparison.count.absolute,10);
  assert.equal(mom.comparison.count.relative,null);
  assert.equal(mom.comparison.count.display,'不适用');
  assert.ok(Number.isFinite(mom.comparison.count.absolute));
  const missing=await ok('GET','monitoring-stats?customerId='+other.id+'&from=2026-10-01&to=2026-10-31&facilityIds='+zero.id+'&pest=苍蝇&compare=mom',undefined,admin);
  assert.equal(missing.comparison.count.display,'暂无对比数据');
  assert.notEqual(missing.comparison.count.relative,Infinity);

  const staffPassword=randomUUID();
  await ok('POST','users',{username:'phase2-staff',password:staffPassword,confirmPassword:staffPassword,customerIds:[customer.id],modulePermissions:['report']},admin);
  const firstLogin=await call('POST','login',{username:'phase2-staff',password:staffPassword});
  const nextPassword=randomUUID();
  await ok('POST','password',{currentPassword:staffPassword,password:nextPassword,confirmPassword:nextPassword},firstLogin.cookie);
  const staff=(await call('POST','login',{username:'phase2-staff',password:nextPassword})).cookie;
  assert.equal((await call('GET','monitoring-stats?customerId='+other.id+'&from=2026-12-01&to=2026-12-31',undefined,staff)).status,403);
  const own=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+lamp.id+'&pest=苍蝇',undefined,staff);
  assert.equal(own.totals.苍蝇,48);
  assert.equal((await ok('GET','facilities/'+lamp.id,undefined,admin)).qrToken,token);

  const drawingA=await publish(customer.id,'p2-draw-a',[{id:'da',code:'MY-DA',type:'灭蝇灯',defenseLine:'outer'}]);
  const drawingB=await publish(customer.id,'p2-draw-b',[{id:'db',code:'MY-DB',type:'灭蝇灯',defenseLine:'outer'}]);
  const versionA=drawingA.drawing.version;
  const batched=await ok('POST','facility-defense-line',{
    customerId:customer.id,facilityIds:[drawingB.facilities[0].id],defenseLine:'buffer',
  },admin,{'Idempotency-Key':randomUUID()});
  assert.equal(batched.drawings.length,1);
  assert.equal(batched.drawings[0].id,'p2-draw-b');
  assert.equal(batched.drawings[0].version>drawingB.drawing.version,true);
  const stillA=await ok('GET','drawings/p2-draw-a',undefined,admin);
  assert.equal(stillA.version,versionA);
  assert.equal((await ok('GET','facilities/'+drawingA.facilities[0].id,undefined,admin)).qrToken,drawingA.facilities[0].qrToken);
  assert.equal(compareValues(10,0).relative,null);
  assert.equal(compareValues(null,null).display,'暂无对比数据');
});
