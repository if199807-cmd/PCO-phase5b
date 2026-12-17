(function(root){
  function businessMonth(now=new Date()){
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'}).formatToParts(now);
    const field=type=>parts.find(part=>part.type===type).value;
    return field('year')+'-'+field('month');
  }
  function period(type,month=businessMonth()){
    const [year,m]=month.split('-').map(Number);
    const span={monthly:1,quarterly:3,annual:12}[type];
    const first=Math.floor((m-1)/span)*span;
    const date=(offset,day)=>new Date(Date.UTC(year,offset,day)).toISOString().slice(0,10);
    return {type,from:date(first,1),to:date(first+span,0)};
  }
  function restore($,report){
    $('type').value=report.type||'monthly';
    $('from').value=report.from||'';
    $('to').value=report.to||'';
    $('monthValue').value=$('from').value.slice(0,7);
  }
  const api={businessMonth,period,restore};
  if(typeof module==='object')module.exports=api;
  else root.ReportPeriod=api;
})(globalThis);
