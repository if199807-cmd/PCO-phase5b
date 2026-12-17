import catalog from '../h5/js/module-catalog.js';

export const assignable=new Set(catalog.modules.filter(module=>!['home','verify'].includes(module.k)).map(module=>module.k));
export const actions=new Set(catalog.actions);
export const legacyActions=Object.freeze({
  customers:['view'],workorder:['view'],service:['view','create','edit','export','submit'],facility:['view','create','edit','export','submit'],
});
export const modulesFor=u=>u.module_permissions===null?catalog.defaults:JSON.parse(u.module_permissions);
export const actionsFor=u=>u.action_permissions===null?legacyActions:JSON.parse(u.action_permissions);
export const grant=(u,module,action='view')=>u.role==='admin'||module==='home'||
  modulesFor(u).includes(module)&&actionsFor(u)[module]?.includes('view')&&actionsFor(u)[module]?.includes(action);
export const canModule=(u,module)=>grant(u,module);

const entityModules={customers:'customers',surveys:'survey',quotes:'quote',proposals:'plan',contracts:'contract',
  workorders:'workorder',facilities:'facility',drawings:'facility',sites:'facility',buildings:'facility',floors:'facility',
  materials:'service',receivables:'invoice',labels:'facility','service-units':'customers',reports:'report'};
const references={
  customers:[...assignable],contracts:['contract','workorder','service','facility','invoice','report','operations'],
  workorders:['workorder','service','facility','invoice','report','operations'],
  'service-units':['customers','survey','quote','plan','contract','service'],
  surveys:['survey','quote','plan','contract'],
  quotes:['quote','plan','contract'],
  proposals:['plan','contract'],
  facilities:['facility','service'],drawings:['facility','service'],
  reports:['report'],
};
export function allowBusinessRoute(u,kind,id,action,child,method){
  if(u.role==='admin')return true;
  const view=(...modules)=>modules.some(module=>grant(u,module));
  const permit=(modules,operation)=>modules.some(module=>grant(u,module,operation));
  if(kind==='files')return method==='GET'?view(...assignable):permit(['facility','service','survey','quote','plan','contract','workorder','report','invoice'],'submit');
  if(kind==='invoice-pending') return method==='GET'&&view('invoice');
  if(kind==='invoices'){
    if(method==='GET') return view('invoice','operations');
    if(action==='void') return permit(['invoice'],'review')||permit(['invoice'],'delete');
    return permit(['invoice'],'create')||permit(['invoice'],'submit');
  }
  if(kind==='payments'){
    if(method==='GET') return view('invoice','operations');
    if(action==='reverse') return permit(['invoice'],'review');
    return permit(['invoice'],'review')||permit(['invoice'],'create');
  }
  if(kind==='finance-summary') return method==='GET'&&view('invoice','operations');
  if(kind==='material-usage') return method==='GET'&&view('service','operations','invoice');
  if(kind==='operations-snapshot') return method==='GET'&&view('operations');
  if(kind==='legacy-import-preview'||kind==='legacy-import-commit'||kind==='legacy-import-guard')
    return u.role==='admin';
  if(['surveys','quotes','proposals','reports'].includes(kind)&&action==='files')
    return method==='POST'?permit([entityModules[kind]],'edit')||permit([entityModules[kind]],'submit')||permit([entityModules[kind]],'create')||permit([entityModules[kind]],'export'):view(entityModules[kind]);
  if(kind==='workorders'&&action==='draft')
    return method==='GET'?view('service','workorder'):permit(['service'],'edit')||permit(['service'],'submit')||permit(['service'],'create');
  if(kind==='board-snapshot'||kind==='report-services')return view(kind==='board-snapshot'?'board':'report');
  if(kind==='customer-archive'||kind==='business-history'||kind==='business-timeline')
    return view('customers','board','workorder','service','survey','quote','plan','contract','facility','report','invoice','operations');
  if(['contracts','workorders','reports','surveys','quotes','proposals'].includes(kind)&&action==='trace')
    return method==='GET'&&view(...(references[kind]||[entityModules[kind]]));
  if(kind==='label-config'||kind==='qr'||kind==='facility-overview')return view('facility','service');
  if(kind==='monitoring-stats')return method==='GET'&&view('report');
  if(kind==='mail-admin')return u.role==='admin';
  if(kind==='service-reports'){
    if(method==='GET')return grant(u,'report');
    if(action==='archive')return grant(u,'report','submit');
    if(action==='revise')return grant(u,'report','edit')||grant(u,'report','submit');
    if(action==='refresh')return grant(u,'report','edit')||grant(u,'report','create');
    if(id==='preview'||id==='font-check')return grant(u,'report')||grant(u,'report','create')||grant(u,'report','edit')||grant(u,'report','submit');
    if(id==='rule-confirmations'&&method==='GET')return grant(u,'report')||grant(u,'report','submit')||grant(u,'report','create')||grant(u,'report','edit');
    if(id==='rule-confirmations')return method==='POST'&&grant(u,'report','submit');
    if(id==='render-stats')return method==='GET'&&(u.role==='admin'||grant(u,'report'));
    return grant(u,'report','create')||grant(u,'report','edit');
  }
  if(kind==='mail-status'||kind==='mail-preview'||kind==='mail-dispatches'){
    if(kind==='mail-status')return method==='GET'&&(u.role==='admin'||grant(u,'mail'));
    if(method==='GET')return grant(u,'mail');
    if(method==='POST')return grant(u,'mail','submit');
    return false;
  }
  if(kind==='issues'||kind==='issue-reminders'||kind==='issue-stats'){
    if(method==='GET')return grant(u,'issue');
    if(kind==='issues'&&!id&&method==='POST')return grant(u,'issue','create')||grant(u,'issue','submit');
    if(kind==='issues'&&action==='reviews')return grant(u,'issue','submit')||grant(u,'issue','edit');
    if(kind==='issues'&&action==='correct')return grant(u,'issue','edit');
    return false;
  }
  if(kind==='facility-defense-line')return method==='POST'&&(permit(['facility'],'edit')||permit(['facility'],'submit'));
  if(kind==='labels'&&method==='POST')return permit(['facility'],'export');
  if(kind==='workorders'&&action==='tasks'){
    if(method==='GET')return view('workorder','service','facility');
    if(child==='initialize')return permit(['service','facility'],'submit')||permit(['workorder'],'manage');
    return permit(['workorder'],'manage');
  }
  if(kind==='workorders'&&action==='inspections')return method==='GET'?view('facility','service'):permit(['facility'],'submit');
  if(kind==='workorders'&&action==='archive')return method==='GET'?view('service','workorder'):permit(['service'],method==='PUT'?'review':'submit');
  if(kind==='drawings'&&action){
    if(method==='GET'&&action==='history')return view('facility');
    if(['publish','publication-check'].includes(action))return permit(['facility'],'submit');
    return false;
  }
  if(!entityModules[kind])return true; // routes outside this catalog still enforce their own role
  if(method==='GET')return view(...(references[kind]||[entityModules[kind]]));
  return grant(u,entityModules[kind],method==='POST'?'create':method==='DELETE'?'delete':'edit');
}
