(function(root){
  'use strict';
  const configurations=[
    {pattern:/鼠饵站|饵站|诱饵站|^SE$/,fields:['盗食情况'],actions:['更换诱饵','清洁并更换'],materials:[['bait','鼠饵','g']]},
    {pattern:/灭蝇灯|吸蚊灯|电击灯|^MY$|^XW$|^DJ$/,fields:['苍蝇','蚊子','绿化飞虫','仓储害虫','卫生性飞虫','其他'],actions:['更换粘板','更换灯管','清洁并更换'],materials:[['paper','灭蝇灯粘纸','张'],['tube','灭蝇灯灯管','支']]},
    {pattern:/粘鼠|捕鼠|鼠笼|鼠夹|^SB$|^SL$|^SJ$|^SC$/,fields:['老鼠'],actions:['更换粘板','清洁并更换'],materials:[['bd','粘鼠板','张']]},
    {pattern:/粘蟑|蟑螂|^ZJ$/,fields:['蟑螂'],actions:['更换粘板'],materials:[['roach','粘蟑纸','张']]},
    {pattern:/捕蝇|^BY$/,fields:['蝇'],actions:['更换诱饵'],materials:[['flypaper','粘蝇条','条']]},
    {pattern:/监测|信息素|^PJ$|^FJ$/,fields:['数量'],actions:['更换诱饵'],materials:[]}
  ];
  const standard=['检查正常','清洁设备','维修','移位','新增布放','撤除'];
  const bait=['无盗食','少量盗食','大量盗食','无法判断'];
  const baitLabels={'无盗食':'无盗食','少量盗食':'少量盗食（该点盗食程度≤50%）','大量盗食':'大量盗食（该点盗食程度＞50%）','无法判断':'无法判断'};
  const statuses=['已检查','缺失','损坏','未检查','新增','撤除'];
  const normalize=value=>({正常:'已检查',无法巡查:'未检查'})[value]||value;
  function configuration(type){
    const match=configurations.find(item=>item.pattern.test(type||''));
    return {fields:match?.fields||[],actions:[...standard,...(match?.actions||[])],materials:match?.materials||[]};
  }
  function baitGrams(value,unit){
    if(value==null||value===''||!Number.isFinite(Number(value))||Number(value)<0)return null;
    const factor={g:1,克:1,kg:1000,千克:1000,mg:.001,毫克:.001}[String(unit||'').toLowerCase()];
    const grams=Number(value)*factor;
    return Number.isFinite(grams)?grams:null;
  }
  function validate(type,data){
    const status=normalize(data.status),config=configuration(type),counts=data.counts||{};
    if(!statuses.includes(status)) return '请选择核销状态';
    if(['缺失','损坏','未检查','撤除'].includes(status)&&!String(data.note||'').trim()) return '请填写异常情况或无法巡查的原因';
    if(Array.isArray(counts)||typeof counts!=='object') return '虫害监测数据格式不正确';
    for(const [name,value] of Object.entries(counts)){
      if(!config.fields.includes(name))return '存在不适用的监测字段';
      if(name==='盗食情况'?!bait.includes(value):!Number.isSafeInteger(value)||value<0)return '捕获数量须为非负整数';
    }
    if(status==='已检查'&&config.fields.some(name=>!Object.hasOwn(counts,name)))return '请填写必填监测数据，没有发现时填 0';
    if(data.actions!==undefined&&(!Array.isArray(data.actions)||data.actions.some(action=>!config.actions.includes(action))))return '检查动作不适用于该设施';
    if(data.materials!==undefined&&(data.materials===null||Array.isArray(data.materials)||typeof data.materials!=='object'||Object.values(data.materials).some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0)))return '耗材数量须为非负数字';
    if(data.materialUnits!==undefined&&(!data.materialUnits||Array.isArray(data.materialUnits)||typeof data.materialUnits!=='object'||
      Object.entries(data.materialUnits).some(([key,unit])=>key!=='bait'||baitGrams(data.materials?.bait,unit)===null)))
      return '鼠饵使用量须提供有效的计量单位';
    return '';
  }
  const baitProducts=['溴敌隆蜡块毒饵','溴鼠灵毒饵','氟鼠灵蜡块毒饵'];
  const baitDefaultGrams=20;
  function taskCode(task){return String(task?.facility?.code||task?.facility?.name||task?.code||task?.facilityId||'');}
  function sortTasks(list){
    return [...(list||[])].sort((a,b)=>{
      const group=Number(!!a?.result)-Number(!!b?.result);
      if(group) return group;
      return taskCode(a).localeCompare(taskCode(b),'zh-CN',{numeric:true,sensitivity:'base'});
    });
  }
  const api={configuration,fields:type=>configuration(type).fields,bait,baitLabels,baitGrams,baitProducts,baitDefaultGrams,statuses,normalize,validate,sortTasks};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.SimaxInspectionFields=api;
})(typeof window==='object'?window:globalThis);
