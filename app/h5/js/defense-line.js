(function(root){
  'use strict';
  const values=['outer','passage','buffer','unset'];
  const labels={
    outer:'第一道防线（建筑外环境）',
    passage:'第二道防线（人流物流通道）',
    buffer:'第三道防线（内部缓冲区）',
    unset:'未划分防线',
  };
  function normalize(value){
    if(value===undefined||value===null||value==='')return undefined;
    return values.includes(value)?value:null;
  }
  function label(value,missing){
    const line=normalize(value);
    if(line)return labels[line];
    return missing||'未划分防线';
  }
  function options(selected){
    return values.map(value=>'<option value="'+value+'"'+(value===(selected||'unset')?' selected':'')+'>'+labels[value]+'</option>').join('');
  }
  function shanghaiToday(){
    return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  }
  const api={values,labels,normalize,label,options,shanghaiToday};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.SimaxDefenseLine=api;
})(typeof window==='object'?window:globalThis);
