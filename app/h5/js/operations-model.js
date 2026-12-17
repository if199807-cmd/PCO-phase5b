(function(root){
  'use strict';
  const percent=(cents,rate)=>Math.round(cents*rate/100);
  function cents(value){
    const input=String(value).trim();
    if(!/^\d+(?:\.\d{1,2})?$/.test(input)) throw new Error('金额须为非负数，最多两位小数。');
    const result=Math.round(Number(input)*100);
    if(!Number.isSafeInteger(result)||result>1000000000000) throw new Error('金额超出试算范围。');
    return result;
  }
  function estimate(contract){
    const {total,promotion,equipment,external}=contract;
    if(total<=0||promotion>total) throw new Error('合同金额须大于零，推广费不能超过合同金额。');
    const rows={
      '设备费用':equipment,
      '推广费':promotion,
      '业务提成预算':percent(total-promotion,5),
      '服务执行预算':percent(total,external?60:25),
      '药械费预算':external?0:percent(total,10),
      '管理费预算':percent(total,external?15:10),
      '税费预算':percent(total,6)
    };
    const cost=Object.values(rows).reduce((sum,value)=>sum+value,0);
    return {rows,cost,margin:total-cost};
  }
  // Commission is the difference between rounded cumulative entitlements.
  function earnedCommission(contract,receipts){
    const eligible=Math.min(contract.total,Math.max(0,receipts));
    const denominator=BigInt(contract.total)*100n;
    const numerator=BigInt(eligible)*BigInt(contract.total-contract.promotion)*5n;
    return Number((numerator+denominator/2n)/denominator);
  }
  function settle(contract,entries,month){
    const payroll=new Map();
    let previousReceipts=0, receipts=0;
    for(const entry of entries){
      if(entry.kind!=='receipt') continue;
      if(entry.date.slice(0,7)<month) previousReceipts+=entry.amount;
      if(entry.date.slice(0,7)===month) receipts+=entry.amount;
    }
    function credit(name,type,amount){
      const key=JSON.stringify([type,name]);
      const row=payroll.get(key)||{type,name,amount:0};
      row.amount+=amount;
      payroll.set(key,row);
    }
    const commission=earnedCommission(contract,previousReceipts+receipts)-earnedCommission(contract,previousReceipts);
    credit(contract.sales,'业务提成',commission);
    for(const entry of entries.filter(row=>row.date.slice(0,7)===month)){
      if(entry.kind==='service') credit(entry.name,'服务工单工资',percent(entry.amount,25));
      if(entry.kind==='vendor') credit(entry.name,'外包公司应付',percent(entry.amount,60));
      if(entry.kind==='internal') credit(entry.name,'内部员工外包应付',percent(entry.amount,60));
      if(entry.kind==='salesBase') credit(entry.name,'业务基本工资',entry.amount);
      if(entry.kind==='adminBase') credit(entry.name,'管理员工工资',entry.amount);
      if(entry.kind==='serviceBase') credit(entry.name,'服务员工基本工资',entry.amount);
    }
    return {receipts,commission,payroll:[...payroll.values()]};
  }
  const api={cents,estimate,settle};
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.SimaxOperations=api;
})(globalThis);
