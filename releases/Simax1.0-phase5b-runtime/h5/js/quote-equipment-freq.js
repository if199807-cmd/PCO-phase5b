/* Equipment annual inspection frequency parser shared by quote UI and tests.
   Unit is always 次/年. Zero is a valid explicit value and must not fall back. */
(function(root,factory){
  const api=factory();
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  root.QuoteEquipmentFreq=api;
})(typeof globalThis!=='undefined'?globalThis:window,function(){
  'use strict';
  function parseEquipmentAnnualFreq(raw,{contractAnnualFreq=null}={}){
    const original=raw==null?'':String(raw).trim();
    if(original===''){
      const fallback=Number(contractAnnualFreq);
      if(Number.isFinite(fallback)&&fallback>0){
        return {ok:true,value:fallback,source:'contract-default',original,note:'空白频次已按合同全年服务次数 '+fallback+' 次/年计算'};
      }
      return {ok:false,value:null,source:'blank',original,note:'设备年检查次数为空，且合同全年服务次数不可用，请人工填写（次/年）'};
    }
    if(/^-?\d+(\.\d+)?$/.test(original)){
      const value=Number(original);
      if(!Number.isFinite(value)) return {ok:false,value:null,source:'invalid',original,note:'无法识别的数值频次'};
      if(value<0) return {ok:false,value:null,source:'negative',original,note:'年检查次数不能为负数'};
      return {ok:true,value,source:'number',original,note:value===0?'已按 0 次/年计（不回退合同频次）':null};
    }
    let match=original.match(/^(\d+(?:\.\d+)?)\s*次\s*\/\s*年$/);
    if(match){
      const value=Number(match[1]);
      return {ok:true,value,source:'per-year',original,note:'已将「'+original+'」转换为 '+value+' 次/年'};
    }
    match=original.match(/^每月\s*(\d+(?:\.\d+)?)\s*次$/);
    if(match){
      const value=Number(match[1])*12;
      return {ok:true,value,source:'per-month-zh',original,note:'已将「'+original+'」转换为 '+value+' 次/年'};
    }
    match=original.match(/^(\d+(?:\.\d+)?)\s*次\s*\/\s*月$/);
    if(match){
      const value=Number(match[1])*12;
      return {ok:true,value,source:'per-month',original,note:'已将「'+original+'」转换为 '+value+' 次/年'};
    }
    return {ok:false,value:null,source:'unparsed',original,note:'无法可靠转换「'+original+'」，请改为次/年数值并人工确认'};
  }
  function equipmentServiceHours(rows,contractAnnualFreq,typeHours){
    const warnings=[];
    const blockers=[];
    let svc=0,pts=0;
    const detail=[];
    let index=0;
    for(const row of rows||[]){
      index+=1;
      const qty=+row.qty||0;
      if(qty<=0) continue;
      const parsed=parseEquipmentAnnualFreq(row.freq,{contractAnnualFreq});
      const line=Number.isFinite(+row.line)?+row.line:index;
      if(!parsed.ok){
        const item={area:row.area||'',type:row.type,message:parsed.note,original:parsed.original,line,blocking:true};
        warnings.push(item);
        blockers.push(item);
        continue;
      }
      if(parsed.note) warnings.push({area:row.area||'',type:row.type,message:parsed.note,original:parsed.original,line,blocking:false});
      const hours=typeof typeHours==='function'?typeHours(row):(+row.h>0?+row.h:0);
      svc+=qty*parsed.value*hours;
      pts+=qty;
      detail.push({type:row.type,area:row.area||'',qty,freq:parsed.value,freqSource:parsed.source,hours,line});
    }
    return {svc,pts,detail,warnings,blockers,hasBlockingErrors:blockers.length>0};
  }
  return {parseEquipmentAnnualFreq,equipmentServiceHours};
});
