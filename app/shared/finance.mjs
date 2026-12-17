import {createHash,randomUUID} from 'node:crypto';

const hash=value=>createHash('sha256').update(value).digest('hex');
const BUSINESS_TZ='Asia/Shanghai';
const INVOICE_FILE_TYPES=['application/pdf','image/png','image/jpeg'];

export function businessToday(value=new Date()){
  return new Intl.DateTimeFormat('en-CA',{timeZone:BUSINESS_TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
}

export function addCalendarDays(ymd,days){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd||''))) return '';
  const [year,month,day]=String(ymd).split('-').map(Number);
  const date=new Date(year,month-1,day);
  if(date.getFullYear()!==year||date.getMonth()!==month-1||date.getDate()!==day) return '';
  date.setDate(date.getDate()+Number(days||0));
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}

export function normalizeInvoiceNo(value){
  return String(value||'').trim().replace(/\s+/g,'').toUpperCase();
}

export function parseTermDays(value,fail){
  if(value==null||value==='') return 30;
  const text=String(value).trim();
  if(!/^\d+$/.test(text)) fail(400,'账期天数无效');
  return Number(text);
}

export function taxSplit(amountCents,taxRate){
  const cents=Math.round(Number(amountCents)||0);
  const rate=Number(taxRate);
  const safe=Number.isFinite(rate)&&rate>=0?rate:0;
  const netCents=safe===0?cents:Math.round(cents*100/(100+safe));
  return {netCents,taxCents:cents-netCents,taxRate:safe};
}

export function toCents(value,fail){
  if(value==null||value==='') fail(400,'请填写金额');
  const text=String(value).trim().replace(/,/g,'');
  if(!/^\d+(\.\d{1,2})?$/.test(text)) fail(400,'金额须为非负且最多两位小数');
  const cents=Math.round(Number(text)*100);
  if(!Number.isSafeInteger(cents)||cents<0) fail(400,'金额无效');
  return cents;
}

export function moneyYuan(cents){
  return Math.round(Number(cents)||0)/100;
}

export function createFinance({get,all,run,parse,row,requireRow,authorize,allowed,grant,fail,audit,bindFile,assertOfficialFile}){
  const listKind=(u,kind,customerId)=>all('SELECT * FROM entities WHERE tenant=? AND kind=?'+(customerId?' AND customer=?':''),u.tenant,kind,...(customerId?[customerId]:[]))
    .filter(item=>allowed(u,item.customer)).map(parse);

  function workorderAmountCents(wo){
    if(wo.amt!=null&&wo.amt!=='') return Math.round(Number(wo.amt)*100);
    const fee=Number(wo.feeYear),freq=Number(wo.freq);
    if(Number.isFinite(fee)&&fee>=0&&Number.isFinite(freq)&&freq>0) return Math.round(fee*100/freq);
    return 0;
  }

  function activeInvoices(u,customerId){
    return listKind(u,'invoices',customerId).filter(item=>item.status!=='voided');
  }

  function allocatedCents(invoices,workorderId){
    return invoices.reduce((sum,invoice)=>{
      const row=(invoice.allocations||[]).find(item=>item.workorderId===workorderId);
      return sum+(row?Number(row.amountCents)||0:0);
    },0);
  }

  function invoicePaidCents(u,invoiceId){
    return listKind(u,'payments').filter(item=>item.invoiceId===invoiceId&&item.type==='receipt'&&item.status==='active')
      .reduce((sum,item)=>sum+(Number(item.amountCents)||0),0);
  }

  function enrichInvoice(u,invoice){
    const paid=invoicePaidCents(u,invoice.id);
    const amountCents=Number(invoice.amountCents)||0;
    const open=Math.max(0,amountCents-paid);
    const due=invoice.dueDate||'';
    let status=invoice.status||'invoiced';
    if(status!=='voided'){
      if(open<=0) status='paid';
      else if(paid>0) status=due&&due<businessToday()?'partial_overdue':'partial';
      else status=due&&due<businessToday()?'overdue':'invoiced';
    }
    const split=taxSplit(amountCents,invoice.taxRate);
    const netCents=invoice.netCents==null?split.netCents:Number(invoice.netCents);
    const taxCents=invoice.taxCents==null?split.taxCents:Number(invoice.taxCents);
    return {
      ...invoice,
      amount:moneyYuan(amountCents),
      paid:moneyYuan(paid),
      unpaid:moneyYuan(open),
      amountCents,
      paidCents:paid,
      unpaidCents:open,
      net:moneyYuan(netCents),
      taxAmt:moneyYuan(taxCents),
      netCents,
      taxCents,
      status,
    };
  }

  function pending(u,{customerId,contractId,cycle}={}){
    if(!grant(u,'invoice')) fail(403,'没有开票应收权限');
    if(customerId) requireRow(u,'customers',customerId);
    const invoices=activeInvoices(u,customerId);
    const orders=listKind(u,'workorders',customerId)
      .filter(item=>item.status==='done')
      .filter(item=>!contractId||item.contractId===contractId)
      .map(item=>{
        const amountCents=workorderAmountCents(item);
        const billed=allocatedCents(invoices,item.id);
        return {
          id:item.id,no:item.no||item.name,date:item.date,contractId:item.contractId,customerId:item.customerId,
          amountCents,billedCents:billed,remainingCents:Math.max(0,amountCents-billed),
          amount:moneyYuan(amountCents),remaining:moneyYuan(Math.max(0,amountCents-billed)),
        };
      })
      .filter(item=>item.remainingCents>0);
    const groups={};
    for(const item of orders){
      const ym=String(item.date||'').slice(0,7);
      const period=cycle==='year'?ym.slice(0,4):cycle==='quarter'?ym.slice(0,4)+'-Q'+Math.floor((Number(ym.slice(5,7))-1)/3+1):
        cycle==='half'?ym.slice(0,4)+'-H'+(Number(ym.slice(5,7))<=6?1:2):ym;
      const key=(item.contractId||'_none')+'|'+period;
      const group=groups[key]||(groups[key]={
        key,period,cycle:cycle||'month',contractId:item.contractId||null,workorders:[],remainingCents:0,
      });
      group.workorders.push(item);
      group.remainingCents+=item.remainingCents;
    }
    return Object.values(groups).map(group=>({...group,remaining:moneyYuan(group.remainingCents)}))
      .sort((a,b)=>String(a.key).localeCompare(String(b.key)));
  }

  function createInvoice(u,data,idempotencyKey){
    if(!grant(u,'invoice','create')&&!grant(u,'invoice','submit')) fail(403,'没有开票权限');
    const customer=requireRow(u,'customers',data.customerId);
    authorize(u,customer.id);
    const ids=[...new Set(Array.isArray(data.workorderIds)?data.workorderIds:[])];
    if(!ids.length) fail(400,'请选择要开票的工单');
    const contract=data.contractId?parse(requireRow(u,'contracts',data.contractId)):null;
    if(contract&&contract.customerId!==customer.id) fail(409,'合同不属于当前客户');
    const invoices=activeInvoices(u,customer.id);
    const workorders=ids.map(id=>{
      const wo=parse(requireRow(u,'workorders',id));
      if(wo.customerId!==customer.id) fail(409,'工单不属于当前客户');
      if(contract&&wo.contractId!==contract.id) fail(409,'不能合并不同合同的工单');
      if(wo.status!=='done') fail(409,'只能对已完成工单开票');
      const remaining=Math.max(0,workorderAmountCents(wo)-allocatedCents(invoices,id));
      return {wo,remaining};
    });
    const contracts=new Set(workorders.map(item=>item.wo.contractId).filter(Boolean));
    if(contracts.size>1) fail(409,'不能合并不同合同的工单');
    const contractId=contract?.id||workorders[0].wo.contractId||null;
    const maxCents=workorders.reduce((sum,item)=>sum+item.remaining,0);
    const amountCents=data.amount==null||data.amount===''?maxCents:toCents(data.amount,fail);
    const no=normalizeInvoiceNo(data.no);
    if(!no) fail(400,'请填写发票号码');
    const date=String(data.date||businessToday());
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!addCalendarDays(date,0)) fail(400,'开票日期无效');
    const digest=hash(JSON.stringify({customerId:customer.id,contractId,ids:[...ids].sort(),amountCents,no}));
    if(idempotencyKey){
      if(typeof idempotencyKey!=='string'||!/^[-\w]{8,120}$/.test(idempotencyKey)) fail(400,'缺少有效幂等键');
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'invoice:'+idempotencyKey);
      if(prior){
        if(prior.digest!==digest) fail(409,'幂等键已用于其他开票');
        return enrichInvoice(u,JSON.parse(prior.data));
      }
    }
    const twin=all("SELECT data FROM entities WHERE tenant=? AND kind='invoices'",u.tenant)
      .map(item=>JSON.parse(item.data))
      .find(item=>item.status!=='voided'&&item.digest===digest);
    if(twin) fail(409,'相同工单与金额的发票已存在，不能重复开票');
    const dupNo=all("SELECT data FROM entities WHERE tenant=? AND kind='invoices'",u.tenant)
      .map(item=>JSON.parse(item.data))
      .find(item=>item.status!=='voided'&&normalizeInvoiceNo(item.no)===no);
    if(dupNo) fail(409,'发票号码已存在，不能重复开具有效发票');
    if(maxCents<=0) fail(409,'所选工单已无剩余可开票金额');
    if(amountCents<=0) fail(400,'开票金额须大于 0');
    if(amountCents>maxCents) fail(409,'开票金额超过剩余可开票金额');
    const termDays=parseTermDays(data.termDays,fail);
    const dueDate=addCalendarDays(date,termDays);
    if(!dueDate) fail(400,'到期日期无效');
    const taxRateRaw=data.taxRate==null||data.taxRate===''?0:Number(data.taxRate);
    if(!Number.isFinite(taxRateRaw)||taxRateRaw<0) fail(400,'税率无效');
    const split=taxSplit(amountCents,taxRateRaw);
    const mode=data.mode==='offline'?'offline':'online';
    let fileId=null;
    if(mode==='offline'){
      if(typeof assertOfficialFile!=='function') fail(500,'发票附件校验未配置');
      fileId=assertOfficialFile(u,data.fileId,customer.id,{types:INVOICE_FILE_TYPES}).id;
    }else if(data.fileId){
      if(typeof assertOfficialFile!=='function') fail(500,'发票附件校验未配置');
      fileId=assertOfficialFile(u,data.fileId,customer.id,{types:INVOICE_FILE_TYPES}).id;
    }
    let remain=amountCents;
    const allocations=workorders.map(item=>{
      const take=Math.min(item.remaining,remain);
      remain-=take;
      return {workorderId:item.wo.id,amountCents:take};
    }).filter(item=>item.amountCents>0);
    if(remain>0) fail(409,'开票金额超过剩余可开票金额');
    if(fileId) bindFile(u,fileId);
    const id=randomUUID();
    const record={
      customerId:customer.id,contractId,contractVersionId:contract?.contractVersionId||workorders[0].wo.contractVersionId||null,
      workorderIds:allocations.map(item=>item.workorderId),allocations,
      no,date,dueDate,termDays,mode,
      type:data.type||'service',taxRate:split.taxRate,netCents:split.netCents,taxCents:split.taxCents,
      amountCents,status:'invoiced',note:String(data.note||''),fileId,
      digest,createdBy:u.id,createdAt:new Date().toISOString(),
    };
    run('INSERT INTO entities VALUES(?,?,?,?,?,?)',u.tenant,'invoices',id,customer.id,1,JSON.stringify(record));
    audit(u,'invoices.save',id);
    if(idempotencyKey) run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'invoice:'+idempotencyKey,digest,JSON.stringify({...record,id,version:1}));
    return enrichInvoice(u,{...record,id,version:1});
  }

  function voidInvoice(u,id,data){
    if(!grant(u,'invoice','review')&&!grant(u,'invoice','delete')) fail(403,'没有发票作废权限');
    const current=requireRow(u,'invoices',id);
    const invoice=parse(current);
    if(invoice.status==='voided') fail(409,'发票已经作废');
    if(invoicePaidCents(u,id)>0) fail(409,'已有有效回款，须先冲销回款再作废发票');
    const reason=String(data?.reason||'').trim();
    if(!reason) fail(400,'请填写作废原因');
    const next={...invoice,status:'voided',voidReason:reason,voidedBy:u.id,voidedAt:new Date().toISOString()};
    run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'invoice',id,current.version,current.data);
    run('UPDATE entities SET version=?,data=? WHERE tenant=? AND kind=? AND id=?',current.version+1,JSON.stringify(next),u.tenant,'invoices',id);
    audit(u,'invoices.void',id);
    return enrichInvoice(u,{...next,id,version:current.version+1});
  }

  function createPayment(u,data,idempotencyKey){
    if(!grant(u,'invoice','review')&&!grant(u,'invoice','create')) fail(403,'没有回款登记权限');
    const invoice=enrichInvoice(u,parse(requireRow(u,'invoices',data.invoiceId)));
    if(invoice.status==='voided') fail(409,'已作废发票不能登记回款');
    const amountCents=toCents(data.amount,fail);
    if(amountCents<=0) fail(400,'回款金额须大于 0');
    const date=String(data.date||businessToday());
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!addCalendarDays(date,0)) fail(400,'回款日期无效');
    const digest=hash(JSON.stringify({invoiceId:invoice.id,amountCents,date,method:data.method||'',note:data.note||''}));
    if(idempotencyKey){
      if(typeof idempotencyKey!=='string'||!/^[-\w]{8,120}$/.test(idempotencyKey)) fail(400,'缺少有效幂等键');
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'payment:'+idempotencyKey);
      if(prior){
        if(prior.digest!==digest) fail(409,'幂等键已用于其他回款');
        return JSON.parse(prior.data);
      }
    }
    if(amountCents>invoice.unpaidCents) fail(409,'回款金额超过未回款余额');
    if(data.fileId) bindFile(u,data.fileId);
    const id=randomUUID();
    const record={
      customerId:invoice.customerId,contractId:invoice.contractId,invoiceId:invoice.id,
      type:'receipt',status:'active',amountCents,date,method:String(data.method||'银行转账'),
      note:String(data.note||''),fileId:data.fileId||null,digest,
      createdBy:u.id,createdAt:new Date().toISOString(),
    };
    run('INSERT INTO entities VALUES(?,?,?,?,?,?)',u.tenant,'payments',id,invoice.customerId,1,JSON.stringify(record));
    audit(u,'payments.save',id);
    const saved={...record,id,version:1,amount:moneyYuan(amountCents)};
    if(idempotencyKey) run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'payment:'+idempotencyKey,digest,JSON.stringify(saved));
    return saved;
  }

  function reversePayment(u,id,data){
    if(!grant(u,'invoice','review')) fail(403,'没有回款冲销权限');
    const current=requireRow(u,'payments',id);
    const payment=parse(current);
    if(payment.type!=='receipt'||payment.status!=='active') fail(409,'该回款不能冲销或已经冲销');
    const reason=String(data?.reason||'').trim();
    if(!reason) fail(400,'请填写冲销原因');
    const next={...payment,status:'reversed',reversedBy:u.id,reversedAt:new Date().toISOString(),reverseReason:reason};
    run('INSERT INTO revisions VALUES(?,?,?,?,?)',u.tenant,'payment',id,current.version,current.data);
    run('UPDATE entities SET version=?,data=? WHERE tenant=? AND kind=? AND id=?',current.version+1,JSON.stringify(next),u.tenant,'payments',id);
    const reversalId=randomUUID();
    const reversal={
      customerId:payment.customerId,contractId:payment.contractId,invoiceId:payment.invoiceId,
      type:'reversal',status:'active',amountCents:payment.amountCents,reversesId:id,
      date:businessToday(),method:payment.method,note:reason,createdBy:u.id,createdAt:new Date().toISOString(),
    };
    run('INSERT INTO entities VALUES(?,?,?,?,?,?)',u.tenant,'payments',reversalId,payment.customerId,1,JSON.stringify(reversal));
    audit(u,'payments.reverse',id);
    return {payment:{...next,id,version:current.version+1,amount:moneyYuan(payment.amountCents)},
      reversal:{...reversal,id:reversalId,version:1,amount:moneyYuan(reversal.amountCents)}};
  }

  function summary(u,{customerId,contractId}={}){
    if(!grant(u,'invoice')&&!grant(u,'operations')&&u.role!=='admin') fail(403,'没有财务查看权限');
    if(customerId) requireRow(u,'customers',customerId);
    const contracts=listKind(u,'contracts',customerId).filter(item=>!contractId||item.id===contractId);
    const invoices=activeInvoices(u,customerId).filter(item=>!contractId||item.contractId===contractId).map(item=>enrichInvoice(u,item));
    const workorders=listKind(u,'workorders',customerId).filter(item=>!contractId||item.contractId===contractId);
    const contractCents=contracts.reduce((sum,item)=>sum+Math.round(Number(item.feeYear||0)*100),0);
    const invoicedCents=invoices.reduce((sum,item)=>sum+item.amountCents,0);
    const paidCents=invoices.reduce((sum,item)=>sum+item.paidCents,0);
    const unpaidCents=invoices.reduce((sum,item)=>sum+item.unpaidCents,0);
    const overdueCents=invoices.filter(item=>item.status==='overdue'||item.status==='partial_overdue').reduce((sum,item)=>sum+item.unpaidCents,0);
    return {
      contractAmount:moneyYuan(contractCents),invoiced:moneyYuan(invoicedCents),receivable:moneyYuan(invoicedCents),
      paid:moneyYuan(paidCents),unpaid:moneyYuan(unpaidCents),overdue:moneyYuan(overdueCents),
      contractCents,invoicedCents,paidCents,unpaidCents,overdueCents,
      contracts:contracts.length,workorders:workorders.length,done:workorders.filter(item=>item.status==='done').length,
      invoices:invoices.length,scope:contractId?'contract':'customer',
    };
  }

  function chemUsage(details){
    const totals=new Map();
    for(const item of details?.chems||[]){
      const qty=Number(item.useQty);
      if(!Number.isFinite(qty)||qty<0) continue;
      let materialId,name,unit;
      if(item.consKey==='bait'){
        if(item.unit&&item.unit!=='g') continue;
        materialId=item.productId||'bait';name=item.name||'鼠饵';unit='g';
      }else if(item.consKey||item.name){
        materialId=item.consKey||item.name;name=item.name||item.consKey;unit=item.unit||'张';
      }else continue;
      const key=materialId+'|'+unit;
      const prev=totals.get(key);
      if(prev) prev.qty+=qty;
      else totals.set(key,{materialId,name,unit,qty});
    }
    return [...totals.values()].map(item=>({...item,qty:Math.round(item.qty*1000)/1000}));
  }

  function applyMaterialDelta(u,workorder,previous,current){
    const wo=parse(workorder);
    const before=new Map(chemUsage(previous?.details).map(item=>[item.materialId+'|'+item.unit,item]));
    const after=new Map(chemUsage(current.details).map(item=>[item.materialId+'|'+item.unit,item]));
    const keys=new Set([...before.keys(),...after.keys()]);
    const at=new Date().toISOString();
    for(const key of keys){
      const prev=before.get(key),next=after.get(key);
      const previousQty=prev?.qty||0,currentQty=next?.qty||0,delta=Math.round((currentQty-previousQty)*1000)/1000;
      if(delta===0) continue;
      const record={
        customerId:wo.customerId,contractId:wo.contractId,workorderId:workorder.id,
        materialId:(next||prev).materialId,name:(next||prev).name,unit:(next||prev).unit,
        previousQty,currentQty,deltaQty:delta,serviceVersion:current.version||null,at,actor:u.id,
      };
      run('INSERT INTO entities VALUES(?,?,?,?,?,?)',u.tenant,'material-ledger',randomUUID(),wo.customerId,1,JSON.stringify(record));
    }
  }

  function materialUsage(u,{customerId,contractId}={}){
    if(!grant(u,'service')&&!grant(u,'operations')&&!grant(u,'invoice')&&u.role!=='admin') fail(403,'没有物料统计权限');
    if(customerId) requireRow(u,'customers',customerId);
    const workorders=listKind(u,'workorders',customerId).filter(item=>!contractId||item.contractId===contractId);
    const current=[];
    for(const wo of workorders){
      const archive=row(u,'service-record',wo.id);
      if(!archive) continue;
      const rec=parse(archive);
      for(const item of chemUsage(rec.details)) current.push({...item,workorderId:wo.id,contractId:wo.contractId,version:rec.version});
    }
    const ledger=listKind(u,'material-ledger',customerId).filter(item=>!contractId||item.contractId===contractId);
    const totals={};
    for(const item of current){
      const key=item.materialId+'|'+item.unit;
      const row=totals[key]||(totals[key]={materialId:item.materialId,name:item.name,unit:item.unit,qty:0});
      if(row.unit!==item.unit) continue;
      row.qty+=item.qty;
    }
    return {
      current:Object.values(totals).map(item=>({...item,qty:Math.round(item.qty*1000)/1000})),
      workorders:current,deltas:ledger,
      inventoryBalance:{status:'unavailable',reason:'尚无可靠期初库存、采购入库及库存主数据，本轮仅提供实际耗材台账及差额'},
    };
  }

  function operationsSnapshot(u,filters={}){
    if(!grant(u,'operations')&&u.role!=='admin') fail(403,'没有公司营运管理权限');
    const customers=all("SELECT * FROM entities WHERE tenant=? AND kind='customers'",u.tenant).filter(item=>allowed(u,item.customer)).map(parse)
      .filter(item=>!filters.customerId||item.id===filters.customerId);
    const finance=grant(u,'invoice')||grant(u,'operations')||u.role==='admin'?summary(u,filters):null;
    const materials=materialUsage(u,filters);
    return {
      customers:customers.length,
      contracts:finance?.contracts||listKind(u,'contracts',filters.customerId).filter(item=>!filters.contractId||item.id===filters.contractId).length,
      workorders:finance?.workorders,done:finance?.done,
      finance:finance?{
        contractAmount:finance.contractAmount,invoiced:finance.invoiced,paid:finance.paid,
        unpaid:finance.unpaid,overdue:finance.overdue,scope:finance.scope,
      }:{status:'hidden',reason:'无财务查看权限'},
      materials:materials.current,
      inventoryBalance:materials.inventoryBalance,
      cost:{status:'pending-review',reason:'暂无可靠采购单价或成本依据，不能生成公司利润'},
      profit:{status:'pending-review',reason:'暂无可靠收入确认与成本依据'},
    };
  }

  function redactRecord(u,kind,item){
    if(!item||u.role==='admin') return item;
    const copy={...item};
    if(kind==='quotes'&&!grant(u,'quote')){
      delete copy.finalP;delete copy.cost;delete copy.dead;delete copy.fair;delete copy.best;delete copy.data;delete copy.pdfFileId;
      copy.redacted=true;
    }
    if(kind==='contracts'){
      const moneyView=grant(u,'contract')||grant(u,'invoice')||grant(u,'operations');
      if(!moneyView){delete copy.feeYear;delete copy.amt;copy.amountHidden=true;}
      if(!grant(u,'contract')&&!grant(u,'invoice')){delete copy.signedFileId;copy.attachmentHidden=true;}
    }
    if(kind==='workorders'&&!grant(u,'invoice')&&!grant(u,'contract')&&!grant(u,'operations')){
      delete copy.feeYear;delete copy.amt;delete copy.fee;
    }
    if((kind==='invoices'||kind==='payments'||kind==='receivables')&&!grant(u,'invoice')&&!grant(u,'operations'))
      return null;
    return copy;
  }

  function filterArchive(u,archive,options={}){
    const financeView=u.role==='admin'||grant(u,'invoice')||grant(u,'operations');
    const contractId=options.contractId||archive.contractId||'';
    const withFinance={...archive,finance:financeView?summary(u,{
      customerId:archive.customer.id,
      ...(contractId?{contractId}:{}),
    }):{hidden:true,reason:'无财务查看权限'}};
    if(u.role==='admin') return withFinance;
    const modules={...archive.modules};
    if(!grant(u,'quote')) modules.quotes=[];
    if(!grant(u,'invoice')&&!grant(u,'operations')){
      modules.receivables=[];modules.invoices=[];modules.payments=[];
    }
    if(!grant(u,'contract')&&!grant(u,'invoice')){
      modules.contracts=(modules.contracts||[]).map(item=>({...item,files:[],fileStatus:'附件受权限保护'}));
    }
    return {...withFinance,modules};
  }

  return {
    pending,createInvoice,voidInvoice,createPayment,reversePayment,summary,
    applyMaterialDelta,materialUsage,operationsSnapshot,redactRecord,filterArchive,enrichInvoice,listKind,
  };
}
