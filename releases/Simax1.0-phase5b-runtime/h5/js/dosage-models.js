/* 现场施工药品分类用量。只计算调用方已经确认的参数，不预置稀释倍数或推荐剂量。 */
(function(root){
  'use strict';
  const models={
    M01:{name:'稀释型药剂计算',unit:'mL'},
    M02:{name:'鼠饵实际用量汇总',unit:'g'},
    M03:{name:'胶饵用量记录',unit:'g'},
    M04:{name:'颗粒剂用量记录',unit:'g'},
    M05:{name:'物理防治耗材',unit:'张'},
  };
  const libraryModels={
    '溴敌隆蜡块毒饵':'M02',
    '溴鼠灵毒饵':'M02',
    '氟鼠灵蜡块毒饵':'M02',
    '氟虫腈胶饵':'M03',
    '顺式氯氰菊酯悬浮剂':'M01',
    '高效氟氯氰菊酯悬浮剂':'M01',
    '残杀威·右旋苯醚氰菊酯乳油':'M01',
    '氯菊·四氟醚菊酯水乳剂':'M01',
    '吡丙醚颗粒剂（灭蚊幼）':'M04',
    '粘鼠板':'M05',
  };
  function round4(value){return Math.round(value*10000)/10000;}
  function modelFor(chem){
    const key=chem&&(chem.calcModel||chem.calcType);
    return models[key]?key:'';
  }
  function dilution(area,factor,coverage){
    if([area,factor,coverage].some(value=>value==null||String(value).trim()===''))
      return {ok:false,error:'请确认实际施药面积、稀释倍数和每升药液覆盖面积后再计算'};
    const treated=Number(area),ratio=Number(factor),cover=Number(coverage);
    if(!Number.isFinite(treated)||treated<0) return {ok:false,error:'实际施药面积须为非负数'};
    if(!Number.isFinite(ratio)||ratio<=0) return {ok:false,error:'稀释倍数须为正数'};
    if(!Number.isFinite(cover)||cover<=0) return {ok:false,error:'每升药液覆盖面积须为正数'};
    const solutionL=treated/cover;
    const productMl=treated/ratio/cover*1000;
    if(!Number.isFinite(solutionL)||!Number.isFinite(productMl)) return {ok:false,error:'无法计算，请核对参数'};
    return {ok:true,solutionL:round4(solutionL),productMl:round4(productMl),productL:round4(productMl/1000)};
  }
  const api={models,libraryModels,modelFor,dilution};
  root.SimaxDosage=api;
  if(typeof module==='object'&&module.exports) module.exports=api;
})(typeof window==='object'?window:globalThis);
