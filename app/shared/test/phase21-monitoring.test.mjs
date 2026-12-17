import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';
import {captureValue} from '../monitoring-stats.mjs';

const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const fly=(flies,mosquitoes=0,green=0)=>({苍蝇:flies,蚊子:mosquitoes,绿化飞虫:green,仓储害虫:0,卫生性飞虫:0,其他:0});

test('phase 2.1 denominator, trend, empty values and draft date',async t=>{
  assert.equal(captureValue([{status:'已检查',counts:{苍蝇:0}}],'苍蝇').value,0);
  assert.equal(captureValue([{status:'已检查',counts:{苍蝇:0}}],'苍蝇').hasData,true);
  assert.equal(captureValue([],'苍蝇').value,null);
  assert.equal(captureValue([{status:'已检查',counts:{蚊子:1}}],'苍蝇').value,null);
  assert.equal(captureValue([{status:'已检查',counts:{苍蝇:null}}],'苍蝇').value,null);
  assert.equal(captureValue([{status:'已检查',counts:{苍蝇:null}}],'苍蝇').hasData,false);
  assert.equal(captureValue([{status:'已检查',counts:{苍蝇:''}}],'苍蝇').value,null);
  assert.equal(captureValue([{status:'已检查',counts:{苍蝇:-3}}],'苍蝇').value,null);
  assert.equal(captureValue([{status:'新增',counts:{苍蝇:null}}],'苍蝇').hasData,false);

  const dir=mkdtempSync(join(tmpdir(),'simax-phase21-'));
  process.env.SIMAX_ADMIN_USER='phase21-admin';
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
  async function inspect(contractId,name,date,rows){
    const order=await ok('POST','workorders',{contractId,name,date},admin);
    await ok('POST','workorders/'+order.id+'/tasks/initialize',undefined,admin);
    for(const row of rows){
      await ok('PUT','workorders/'+order.id+'/inspections/'+row.facilityId,{
        status:row.status||'已检查',counts:row.counts,observedOn:row.observedOn||date,observedAt:row.observedAt,
      },admin,{'Idempotency-Key':randomUUID()});
    }
    return order;
  }
  const admin=(await call('POST','login',{username:'phase21-admin',password})).cookie;

  const customer=await ok('POST','customers',{name:'阶段21客户'},admin);
  const contract=await ok('POST','contracts',{customerId:customer.id,name:'阶段21合同'},admin);
  const boards=(await publish(customer.id,'p21-boards',[
    {id:'a',code:'SB-A',type:'粘鼠板',defenseLine:'outer',area:'一区'},
    {id:'b',code:'SB-B',type:'粘鼠板',defenseLine:'passage',area:'一区'},
  ])).facilities;
  const boardByCode=Object.fromEntries(boards.map(row=>[row.code,row]));
  await inspect(contract.id,'WO-LINE','2026-12-02',[
    {facilityId:boardByCode['SB-A'].id,counts:{老鼠:1}},
    {facilityId:boardByCode['SB-B'].id,counts:{老鼠:0}},
  ]);
  const outer=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&defenseLine=outer',undefined,admin);
  assert.equal(outer.assignedPointCount,1);
  assert.equal(outer.monitoredPointCount,1);
  assert.equal(outer.rodent.trapFacilityCount,1);
  assert.equal(outer.rodent.positiveCount,1);
  assert.equal(outer.rodent.recommendedRate,100);

  const places=(await publish(customer.id,'p21-places',[
    {id:'se',code:'SE-食堂',type:'鼠饵站',area:'食堂',site:'厂一',building:'主楼',floor:'1',defenseLine:'outer'},
    {id:'sb',code:'SB-仓库',type:'粘鼠板',area:'仓库',site:'厂一',building:'主楼',floor:'1',defenseLine:'outer'},
    {id:'x',code:'SB-甲',type:'粘鼠板',area:'同名',site:'厂一',building:'甲楼',floor:'2',defenseLine:'buffer'},
    {id:'y',code:'SB-乙',type:'粘鼠板',area:'同名',site:'厂一',building:'乙楼',floor:'2',defenseLine:'buffer'},
  ])).facilities;
  const placeByCode=Object.fromEntries(places.map(row=>[row.code,row]));
  await inspect(contract.id,'WO-PLACE','2026-12-03',[
    {facilityId:placeByCode['SE-食堂'].id,counts:{'盗食情况':'少量盗食'}},
    {facilityId:placeByCode['SB-仓库'].id,counts:{老鼠:2}},
    {facilityId:placeByCode['SB-甲'].id,counts:{老鼠:3}},
    {facilityId:placeByCode['SB-乙'].id,counts:{老鼠:7}},
  ]);
  const canteen=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&area='+encodeURIComponent('食堂'),undefined,admin);
  assert.equal(canteen.bait.assignedCount,1);
  assert.equal(canteen.bait.stolenCount,1);
  assert.equal(canteen.rodent.trapFacilityCount,0);
  const warehouse=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&area='+encodeURIComponent('仓库'),undefined,admin);
  assert.equal(warehouse.rodent.trapFacilityCount,1);
  assert.equal(warehouse.rodent.positiveCount,1);
  assert.equal(warehouse.bait.assignedCount,0);
  assert.equal(warehouse.totals.老鼠,2);
  const buildingA=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&area='+encodeURIComponent('同名')+'&building='+encodeURIComponent('甲楼'),undefined,admin);
  assert.equal(buildingA.totals.老鼠,3);
  assert.equal(buildingA.recordsTotal,1);

  const trendCustomer=await ok('POST','customers',{name:'趋势客户'},admin);
  const trendContract=await ok('POST','contracts',{customerId:trendCustomer.id,name:'趋势合同'},admin);
  const trendPoints=['outer','passage','buffer'].flatMap(line=>[
    {id:line+'-se',code:line+'-SE',type:'鼠饵站',defenseLine:line,area:line},
    {id:line+'-sb',code:line+'-SB',type:'粘鼠板',defenseLine:line,area:line},
  ]);
  const trendFacilities=(await publish(trendCustomer.id,'p21-trend',trendPoints)).facilities;
  const trendByCode=Object.fromEntries(trendFacilities.map(row=>[row.code,row]));
  for(const [name,date] of [['WO-10','2026-10-08'],['WO-11','2026-11-08'],['WO-12','2026-12-08']]){
    await inspect(trendContract.id,name,date,trendPoints.map(point=>({
      facilityId:trendByCode[point.code].id,
      counts:point.type==='鼠饵站'?{'盗食情况':'少量盗食'}:{老鼠:1},
      observedOn:date,
    })));
  }
  await inspect(trendContract.id,'WO-10B','2026-10-18',[{
    facilityId:trendByCode['outer-SE'].id,counts:{'盗食情况':'大量盗食'},observedOn:'2026-10-18',
  }]);
  const trend=await ok('GET','monitoring-stats?customerId='+trendCustomer.id+'&from=2026-10-01&to=2026-12-31&grain=month',undefined,admin);
  for(const line of ['outer','passage','buffer']){
    assert.equal(trend.defenseTrends[line].length,3);
    for(const cell of trend.defenseTrends[line]){
      assert.equal(cell.bait.stolenCount,1);
      assert.equal(cell.bait.rate,100);
      assert.equal(cell.rodent.positiveCount,1);
      assert.equal(cell.rodent.actualCount,1);
      assert.equal(cell.rodent.recommendedRate,100);
    }
  }
  assert.equal(trend.defenseTrends.outer[0].bait.stolenCount,1);
  assert.equal(trend.defenseTrendsPreviousYear.outer.length,3);
  const lineSum=trend.defenseTrends.outer[0].rodent.trapFacilityCount
    +trend.defenseTrends.passage[0].rodent.trapFacilityCount
    +trend.defenseTrends.buffer[0].rodent.trapFacilityCount;
  assert.equal(lineSum,3);
  assert.equal(trend.rodent.trapFacilityCount,3);

  const lampCustomer=await ok('POST','customers',{name:'灯具客户'},admin);
  const lampContract=await ok('POST','contracts',{customerId:lampCustomer.id,name:'灯具合同'},admin);
  const lamp=(await publish(lampCustomer.id,'p21-lamp',[{id:'lamp',code:'MY-55',type:'灭蝇灯',area:'仓储',defenseLine:'outer'}])).facilities[0];
  await inspect(lampContract.id,'WO-LAMP','2026-12-04',[{facilityId:lamp.id,counts:fly(20,5,30)}]);
  const lampStats=await ok('GET','monitoring-stats?customerId='+lampCustomer.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+lamp.id,undefined,admin);
  assert.equal(lampStats.applicableTotal,55);
  assert.equal(lampStats.devices[0].applicableTotal,55);
  assert.equal(lampStats.series.find(row=>row.period==='2026-12').applicableTotal,55);
  assert.equal(lampStats.devices[0].series.find(row=>row.period==='2026-12').applicableTotal,55);
  assert.equal(lampStats.flyLampTotal,55);
  assert.equal((lampStats.totals.苍蝇||0)+(lampStats.totals.蚊子||0)+(lampStats.totals.绿化飞虫||0),55);

  const many=(await publish(lampCustomer.id,'p21-many',Array.from({length:9},(_,index)=>({
    id:'m'+index,code:'MY-'+index,type:'灭蝇灯',area:'仓储',defenseLine:'buffer',
  })))).facilities;
  await inspect(lampContract.id,'WO-MANY','2026-12-05',many.map(row=>({facilityId:row.id,counts:fly(1)})));
  const ids=many.map(row=>row.id).join(',');
  const manyStats=await ok('GET','monitoring-stats?customerId='+lampCustomer.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+ids+'&pest=苍蝇',undefined,admin);
  assert.equal(manyStats.devices.length,9);
  assert.equal(manyStats.totals.苍蝇,9);
  assert.equal(manyStats.devices.reduce((sum,device)=>sum+(device.total.苍蝇||0),0),9);

  const dated=(await publish(customer.id,'p21-date',[{id:'date',code:'MY-DATE',type:'灭蝇灯',area:'仓储'}])).facilities[0];
  const datedOrder=await inspect(contract.id,'WO-DATE','2026-11-30',[{
    facilityId:dated.id,counts:fly(4),observedOn:'2026-11-30',observedAt:'2026-12-01T01:00:00.000Z',
  }]);
  const datedTasks=await ok('GET','workorders/'+datedOrder.id+'/tasks',undefined,admin);
  const datedRow=datedTasks.tasks.find(row=>row.facilityId===dated.id);
  assert.equal(datedRow.result.observedOn,'2026-11-30');
  assert.equal(datedRow.result.observedAt,undefined);
  const november=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-11-01&to=2026-11-30&facilityIds='+dated.id+'&pest=苍蝇',undefined,admin);
  const december=await ok('GET','monitoring-stats?customerId='+customer.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+dated.id+'&pest=苍蝇',undefined,admin);
  assert.equal(november.totals.苍蝇,4);
  assert.equal(december.totals.苍蝇,null);

  const traced=await ok('GET','monitoring-stats?customerId='+lampCustomer.id+'&from=2026-12-01&to=2026-12-31&facilityIds='+lamp.id+'&area='+encodeURIComponent('仓储')+'&pest=苍蝇&page=1&pageSize=50',undefined,admin);
  assert.equal(traced.recordsTotal,1);
  assert.equal(traced.records.length,1);
  assert.equal(traced.records[0].counts.苍蝇,20);
  assert.equal(traced.series.find(row=>row.period==='2026-12').values.苍蝇,20);
  assert.equal(traced.records[0].dateSource,'observedOn');
  assert.equal(traced.records[0].contractId,lampContract.id);
  const badGrain=await call('GET','monitoring-stats?customerId='+lampCustomer.id+'&from=2026-12-01&to=2026-12-31&grain=week',undefined,admin);
  assert.equal(badGrain.status,400);
  const badRange=await call('GET','monitoring-stats?customerId='+lampCustomer.id+'&from=2026-12-31&to=2026-12-01',undefined,admin);
  assert.equal(badRange.status,400);

  const formalCustomer=await ok('POST','customers',{name:'正式候选客户'},admin);
  const formalContract=await ok('POST','contracts',{customerId:formalCustomer.id,name:'正式候选合同'},admin);
  const formalLamp=(await publish(formalCustomer.id,'p21-formal',[{id:'f',code:'MY-F',type:'灭蝇灯'}])).facilities[0];
  const doneOrder=await inspect(formalContract.id,'WO-DONE','2026-11-20',[{facilityId:formalLamp.id,counts:fly(30),observedOn:'2026-11-20'}]);
  await inspect(formalContract.id,'WO-OPEN','2026-12-02',[{facilityId:formalLamp.id,counts:fly(20),observedOn:'2026-12-02'}]);
  const sig=await ok('POST','files',{customerId:formalCustomer.id,type:'image/png',base64:pngB64},admin);
  const tasks=await ok('GET','workorders/'+doneOrder.id+'/tasks',undefined,admin);
  const pdf=await ok('POST','files',{customerId:formalCustomer.id,type:'application/pdf',base64:Buffer.from('%PDF-1.4\nphase21\n%%EOF\n').toString('base64')},admin);
  await ok('POST','workorders/'+doneOrder.id+'/archive',{
    fileId:pdf.id,
    inspectionVersions:Object.fromEntries(tasks.tasks.map(task=>[task.facilityId,task.version])),
    signatures:{staff:{confirmed:true,name:'施工员',fileId:sig.id},client:{confirmed:true,name:'客户',fileId:sig.id}},
    details:{meta:{workorderNo:doneOrder.no||doneOrder.name,date:'2026-12-16',customerId:formalCustomer.id,contractId:formalContract.id},devices:[]},
  },admin);
  const formal=await ok('GET','monitoring-stats?customerId='+formalCustomer.id+'&from=2026-11-01&to=2026-12-31&scope=formal&pest=苍蝇',undefined,admin);
  const internal=await ok('GET','monitoring-stats?customerId='+formalCustomer.id+'&from=2026-11-01&to=2026-12-31&scope=internal&pest=苍蝇',undefined,admin);
  assert.equal(formal.totals.苍蝇,30);
  assert.equal(internal.totals.苍蝇,50);
  assert.equal(formal.ruleStatus.crossMonthFormal,'pending');
  assert.ok(formal.records.some(row=>row.crossMonth===true));
});
