(function(root){
  'use strict';
  const types={
    food:['食品加工厂','食品厂','食品加工场所'],
    hotel:['酒店宾馆','酒店','宾馆'],
    mall:['商场超市','商场','超市','商业综合体'],
    rest:['餐饮场所','餐饮服务场所'],
    med:['医院','学校','医院 / 学校'],
    logi:['物流园区','物流仓储','物流仓库'],
    office:['写字楼','办公楼','办公场所'],
    other:['其他']
  };
  function quoteCode(value){
    const name=String(value||'').trim();
    return Object.keys(types).find(code=>code===name||types[code].includes(name))||'';
  }
  const api={types,quoteCode};
  root.SimaxSiteType=api;
  if(typeof module!=='undefined') module.exports=api;
})(typeof window==='undefined'?globalThis:window);
