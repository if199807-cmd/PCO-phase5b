import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {sharedBackend} from '../backend.mjs';
import {classifyLabelOrigin,publicIpLabelMessage} from '../label-origin.mjs';

test('label origin classifies public IP, domain, and private addresses',()=>{
  const ip=classifyLabelOrigin('https://122.51.218.126/');
  assert.equal(ip.kind,'public-ip');
  assert.equal(ip.origin,'https://122.51.218.126');
  assert.equal(ip.officialEligible,false);
  assert.equal(ip.testEligible,true);
  assert.equal(ip.reason,publicIpLabelMessage);
  const domain=classifyLabelOrigin('https://simax.xicopco.cn');
  assert.equal(domain.kind,'domain');
  assert.equal(domain.officialEligible,true);
  assert.equal(domain.testEligible,true);
  for(const blocked of ['','http://122.51.218.126','https://127.0.0.1','https://localhost','https://192.168.1.8','https://10.0.0.5','https://172.16.0.4']){
    const row=classifyLabelOrigin(blocked);
    assert.equal(row.officialEligible,false,blocked);
    assert.equal(row.testEligible,false,blocked);
    assert.equal(row.origin,'',blocked);
  }
});

test('label API keeps facility tokens and separates test labels from official labels',async t=>{
  const previous=process.env.SIMAX_PUBLIC_ORIGIN;
  const root=mkdtempSync(join(tmpdir(),'simax-label-origin-'));
  process.env.SIMAX_ADMIN_USER='admin_label';
  process.env.SIMAX_ADMIN_PASSWORD=randomUUID();
  process.env.SIMAX_PUBLIC_ORIGIN='https://122.51.218.126';
  const backend=sharedBackend(root);
  const password=process.env.SIMAX_ADMIN_PASSWORD;
  delete process.env.SIMAX_ADMIN_PASSWORD;
  const server=createServer((req,res)=>backend.handle(req,res,new URL(req.url,'http://localhost')));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    if(previous===undefined)delete process.env.SIMAX_PUBLIC_ORIGIN;
    else process.env.SIMAX_PUBLIC_ORIGIN=previous;
    await new Promise(resolve=>server.close(resolve));
    backend.db.close();
    rmSync(root,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  async function call(method,path,data,cookie){
    const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie||''},
      body:data===undefined?undefined:JSON.stringify(data)});
    const value=await response.json();
    return {status:response.status,value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  const admin=(await call('POST','login',{username:'admin_label',password})).cookie;
  const config=await call('GET','label-config',undefined,admin);
  assert.equal(config.value.kind,'public-ip');
  assert.equal(config.value.official,false);
  assert.equal(config.value.testEligible,true);
  const customer=await call('POST','customers',{name:'标签客户'},admin);
  assert.equal(customer.status,201);
  const created=[];
  for(let i=1;i<=2;i++){
    const asset=await call('POST','facilities',{customerId:customer.value.id,code:'LB-'+i,type:'鼠饵站',status:'active'},admin);
    assert.equal(asset.status,201);
    created.push(asset.value);
  }
  const blocked=await call('POST','labels',{customerId:customer.value.id,facilityIds:created.map(item=>item.id),mode:'official'},admin);
  assert.equal(blocked.status,400);
  assert.equal(blocked.value.error,publicIpLabelMessage);
  const batch=await call('POST','labels',{customerId:customer.value.id,facilityIds:created.map(item=>item.id),mode:'test'},admin);
  assert.equal(batch.status,201);
  assert.equal(batch.value.official,false);
  assert.equal(batch.value.labelMode,'test');
  assert.equal(batch.value.origin,'https://122.51.218.126');
  process.env.SIMAX_PUBLIC_ORIGIN='https://simax.xicopco.cn';
  const official=await call('POST','labels',{customerId:customer.value.id,facilityIds:created.map(item=>item.id),mode:'official'},admin);
  assert.equal(official.status,201);
  assert.equal(official.value.official,true);
  assert.equal(official.value.origin,'https://simax.xicopco.cn');
  for(const asset of created){
    const again=await call('GET','facilities/'+asset.id,undefined,admin);
    assert.equal(again.value.id,asset.id);
    assert.equal(again.value.qrToken,asset.qrToken);
  }
  const outsider=await call('GET','qr/'+created[0].qrToken);
  assert.equal(outsider.status,401);
});
