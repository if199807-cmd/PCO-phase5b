(function(root){
  'use strict';
  const configs=[
    [/鼠饵站|饵站|^SE$/,{fields:['盗食情况']}],
    [/灭蝇灯|吸蚊灯|电击灯|^MY$|^XW$|^DJ$/,{fields:['苍蝇','蚊子','绿化飞虫','仓储害虫','卫生性飞虫','其他']}],
    [/粘鼠|捕鼠|鼠笼|鼠夹|^SB$|^SL$|^SJ$|^SC$/,{fields:['老鼠']}],
    [/粘蟑|蟑螂|^ZJ$/,{fields:['蟑螂']}],
    [/捕蝇|^BY$/,{fields:['蝇']}],
    [/监测|信息素|^PJ$|^FJ$/,{fields:['数量']}]
  ];
  const fields=type=>configs.find(([rule])=>rule.test(type||''))?.[1].fields||[];
  const bait=['无盗食','少量盗食','大量盗食','无法判断'];
  root.SimaxInspectionFields={fields,bait};
})(window);
