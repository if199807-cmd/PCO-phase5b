(function(root){
  'use strict';
  const modules = [
    { k: 'home',      nm: '业务工作台', file: 'PCO工作台.html',          desc: '全链路汇总 · 审批入口' },
    { k: 'customers', nm: '客户档案',   file: 'PCO客户信息.html',        desc: '客户信息 · 勘察一键带入' },
    { k: 'survey',    nm: '勘察风控',   file: 'PCO勘察风控.html',        desc: '现场勘察 · 风险分级' },
    { k: 'quote',     nm: '报价测算',   file: 'PCO现场报价器.html',      desc: '成本核算 · 三线定价' },
    { k: 'plan',      nm: '技术方案',   file: 'PCO方案智能模块.html',    desc: '八章 IPM 方案' },
    { k: 'contract',  nm: '合同签订',   file: 'PCO合同智能模块.html',    desc: '条款 · 签署 · 生效' },
    { k: 'workorder', nm: '工单计划',   file: 'PCO工单计划.html',        desc: '合同拆解为服务工单' },
    { k: 'service',   nm: '现场施工',   file: 'PCO现场施工服务工作单.html', desc: '作业记录 · 双签完工' },
    { k: 'facility',  nm: '设施平面图', file: 'PCO虫控设施平面图.html',  desc: '图纸布点 · 区域绘制' },
    { k: 'issue',     nm: '问题整改管理', file: 'PCO问题整改管理.html',  desc: '整改追踪 · 复查复发' },
    { k: 'mail',      nm: '邮件发送',   file: 'PCO邮件发送记录.html',    desc: '正式施工单邮件' },
    { k: 'report',    nm: '服务报告',   file: 'PCO报告智能模块.html',    desc: '月/季/年报告' },
    { k: 'invoice',   nm: '开票应收',   file: 'PCO开票与应收.html',      desc: '开票 · 回款 · 账龄' },
    { k: 'verify',    nm: '全链路验证', file: 'PCO全链路贯通验证报告.html', desc: '贯通断言 · 回归报告' },
    { k: 'operations', nm: '公司营运管理', file: 'PCO公司营运管理.html', desc: '成本预算 · 工资和外包结算' },
    { k: 'board',     nm: '客户看板',   file: 'PCO客户看板.html',          desc: '只读聚合 · 客户自助' }
  ];
  modules.push({k:'facility', nm:'共享巡查', file:'PCO共享巡查.html', auxiliary:true},
    {k:'facility', nm:'二维码标签管理', file:'PCO二维码标签管理.html', auxiliary:true},
    {k:'report', nm:'虫害监测分析', file:'PCO虫害监测分析.html', auxiliary:true});
  const primary=modules.filter(item=>!item.auxiliary);
  const pages=Object.fromEntries(modules.map(item=>[item.file,item.k]));
  const api={modules:primary,pages,defaults:['customers','workorder','service','facility'],
    actions:['view','create','edit','delete','export','submit','review','manage']};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SimaxModules=api;
})(typeof window==='object'?window:globalThis);
