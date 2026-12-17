import {operationError} from './backup-manifest.mjs';

const fail=(status,message)=>{throw operationError(message,status);};
const reply=(res,status,value)=>{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(value));
};
async function readBody(req){
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))fail(415,'请提交 JSON 数据');
  const chunks=[];
  let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    if(size>16384)fail(413,'请求内容过大');
    chunks.push(chunk);
  }
  let body;
  try{body=JSON.parse(Buffer.concat(chunks));}catch{fail(400,'无效 JSON');}
  if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'请求必须为 JSON 对象');
  return body;
}
export function backupRoutes({getBackend,service,store,tenantContext}){
  const recentReads=new Map();
  return async function route(req,res,url){
    let actor;
    try{
      const backend=getBackend();
      if(!backend)fail(503,'共享服务正在恢复数据，请稍后重新登录。');
      const auth=()=>{
        const {u,token,context}=backend.sessionFor(req);
        if(!tenantContext.canManageBackups(context))fail(403,'仅系统所属公司的管理员可管理整库备份');
        return {u,token};
      };
      let token;
      ({u:actor,token}=auth());
      const method=req.method;
      if(!['GET','HEAD'].includes(method)&&req.headers.origin){
        let origin;
        try{origin=new URL(req.headers.origin).host;}catch{fail(403,'请求来源不匹配');}
        if(origin!==req.headers.host)fail(403,'请求来源不匹配');
      }
      const [kind,id,action,...rest]=url.pathname.slice('/api/admin/'.length).split('/');
      if(rest.length)fail(404,'接口不存在');
      let value,status=200;
      if(kind==='backups'){
        if(!id&&method==='GET')value=service.history();
        else if(!id&&method==='POST'){
          value=service.manual(actor.id);status=202;
        }else if(id&&action==='download'&&method==='GET'){
          await service.download(id,actor.id,res);return;
        }else if(id&&action==='verify'&&method==='POST')value=await service.verify(id,actor.id);
        else if(id&&!action&&method==='GET')value=service.details(id);
        else if(id&&!action&&method==='DELETE'){
          const body=await readBody(req);
          if(body.confirmId!==id)fail(400,'删除前须确认备份编号');
          if(service.busy)fail(409,'有数据维护任务正在执行');
          auth();
          value=await service.delete(id,actor.id);
        }
      }else if(kind==='backup-settings'&&!id){
        if(method==='GET')value=service.settings();
        else if(method==='PUT'){
          const body=await readBody(req);
          if(service.busy)fail(409,'有数据维护任务正在执行');
          auth();
          value=await service.configure(actor.id,body);
        }
      }else if(kind==='restore'&&!action){
        if(id==='prepare'&&method==='POST'){
          const body=await readBody(req);
          if(service.busy)fail(409,'有数据维护任务正在执行');
          auth();
          value=await service.prepare(body.backupId,actor.id,token);
        }else if(!id&&method==='POST'){
          const body=await readBody(req);
          if(service.busy)fail(409,'有数据维护任务正在执行');
          const current=auth();
          value=service.restore(body,current.u.id,current.token,password=>backend.reauthenticate(current.u,password));status=202;
        }else if(id&&method==='GET')value=service.restoreDetails(id);
      }
      if(value===undefined)fail(404,'接口不存在');
      if(method==='GET'){
        const time=Date.now(),key=actor.id+'/'+kind;
        if(time-(recentReads.get(key)||0)>60000){
          for(const [name,last] of recentReads)if(time-last>60000)recentReads.delete(name);
          recentReads.set(key,time);
          store.event('backup_admin_viewed',{actor:actor.id,id:id||'',type:kind});
        }
      }
      reply(res,status,value);
    }catch(error){
      if(req.method!=='GET'||!actor)store.event('backup_request_rejected',{actor:actor?.id,details:(error.status||500)+' '+error.message});
      if(!error.status)console.error('数据维护接口失败',error);
      if(res.headersSent){res.destroy();return;}
      reply(res,error.status||500,{error:error.message||'数据维护请求失败'});
    }
  };
}
