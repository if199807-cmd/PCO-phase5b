import {randomUUID} from 'node:crypto';
import {grant} from './account-permissions.mjs';

let testTransport=null;
export function setMailTransportForTest(handler){testTransport=handler;}

const MAX_BYTES=8*1024*1024;
const MAX_RECIPIENTS=10;
const HOUR_LIMIT=30;

export function createMailService({run,get,all,transaction,fail,authorize,requireRow,row,parse,audit,hash,fileFor,storage}){
  function emailsOf(value){
    const source=Array.isArray(value)?value:String(value??'').split(/[,;\n]+/);
    const emails=[];
    for(const item of source){
      const email=String(item||'').trim().toLowerCase();
      if(!email)continue;
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'邮箱格式不正确：'+email);
      if(!emails.includes(email))emails.push(email);
    }
    return emails;
  }
  function settings(){
    const requested=String(process.env.SIMAX_MAIL_MODE||'disabled').toLowerCase();
    const mode=['disabled','mock','smtp'].includes(requested)?requested:'disabled';
    const port=Number(process.env.SIMAX_SMTP_PORT||465);
    const secure=process.env.SIMAX_SMTP_SECURE!=='0';
    const host=process.env.SIMAX_SMTP_HOST||'';
    const user=process.env.SIMAX_SMTP_USER||'';
    const password=process.env.SIMAX_SMTP_PASSWORD||'';
    const configured=mode==='smtp'&&!!host&&!!user&&!!password&&port!==25&&Number.isInteger(port);
    return {
      mode,port,secure,host,user,password,configured,
      from:process.env.SIMAX_MAIL_FROM||'sxico@xicopco.cn',
      fromName:process.env.SIMAX_MAIL_FROM_NAME||'希科智控',
      testRecipient:String(process.env.SIMAX_MAIL_TEST_RECIPIENT||'').trim().toLowerCase(),
    };
  }
  function publicStatus(){
    const mail=settings();
    return {
      mode:mail.mode,
      enabled:mail.mode==='mock'||mail.configured,
      configured:mail.configured,
      from:mail.from,
      fromName:mail.fromName,
      testRecipientSet:!!mail.testRecipient,
      port:mail.port===25?null:mail.port,
      secure:mail.secure,
      passwordConfigured:!!mail.password,
    };
  }
  function readDispatch(u,id){
    const current=requireRow(u,'mail-dispatches',id);
    return {...parse(current),id:current.id,version:current.version,customerId:current.customer};
  }
  function saveDispatch(u,dispatch){
    run('INSERT INTO entities VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,kind,id) DO UPDATE SET version=excluded.version,data=excluded.data,customer=excluded.customer',
      u.tenant,'mail-dispatches',dispatch.id,dispatch.customerId,dispatch.version,JSON.stringify(dispatch));
  }
  function recover(){
    const rows=all("SELECT tenant,id,version,data FROM entities WHERE kind='mail-dispatches' AND json_extract(data,'$.status')='发送中'");
    for(const item of rows){
      const data=JSON.parse(item.data);
      data.status='发送结果未知';
      data.unknownReason='服务重启时发送尚未完成。结果未知的邮件不会自动重试。';
      data.version=item.version+1;
      data.updatedAt=new Date().toISOString();
      run('UPDATE entities SET version=?,data=? WHERE tenant=? AND kind=? AND id=?',data.version,JSON.stringify(data),item.tenant,'mail-dispatches',item.id);
    }
  }
  recover();
  function resolveServicePdf(u,workorderId,version){
    const versionNo=Number(version);
    if(!Number.isInteger(versionNo)||versionNo<1)fail(400,'请选择正式归档版本');
    const woRow=requireRow(u,'workorders',workorderId);
    const wo=parse(woRow);
    if(wo.status!=='done')fail(409,'未完成或未归档的施工单不能发送');
    const archiveRow=row(u,'service-record',workorderId);
    if(!archiveRow)fail(409,'施工单尚未正式归档');
    let record,recordVersion;
    if(versionNo===archiveRow.version){record=parse(archiveRow);recordVersion=archiveRow.version;}
    else{
      const rev=get('SELECT version,data FROM revisions WHERE tenant=? AND kind=? AND object=? AND version=?',u.tenant,'service-record',workorderId,versionNo);
      if(!rev)fail(404,'找不到所选归档版本');
      record=JSON.parse(rev.data);recordVersion=rev.version;
    }
    if(!record.fileId)fail(409,'所选版本没有正式 PDF');
    const file=fileFor(u,record.fileId);
    if(file.customer!==woRow.customer||file.type!=='application/pdf')fail(409,'PDF 归属或类型不正确');
    const moduleName=record.recordType==='service-report'?'report':'service';
    if(!grant(u,moduleName,'view'))fail(403,'没有该正式文件的访问权限');
    let bytes;
    try{bytes=storage.read(file.id);}catch{fail(404,'PDF 文件不存在');}
    if(!bytes||!bytes.length)fail(404,'PDF 文件不存在');
    if(bytes.length>MAX_BYTES)fail(400,'附件超过 8MB，不能通过邮件发送');
    const contentDigest=hash(bytes);
    if(contentDigest!==file.digest)fail(409,'PDF 文件内容与文件摘要不一致');
    if(record.pdfDigest&&contentDigest!==record.pdfDigest)fail(409,'PDF 文件内容与归档摘要不一致');
    const customer=parse(requireRow(u,'customers',woRow.customer));
    return {
      customerId:woRow.customer,customerName:customer.name||'',
      contractId:wo.contractId||record.details?.meta?.contractId||null,
      workorderId,workorderNo:wo.no||wo.name||'',
      serviceDate:wo.serviceDate||wo.date||record.details?.meta?.date||'',
      recordType:'service-record',recordId:workorderId,
      fileId:file.id,version:recordVersion,digest:contentDigest,
      filename:(wo.no||wo.name||'施工单')+'_V'+recordVersion+'.pdf',
      bytes,size:bytes.length,
      email:customer.email||'',otherEmails:customer.otherEmails||[],ccEmails:customer.ccEmails||[],
    };
  }
  function resolveReportPdf(u,reportId,version){
    const current=requireRow(u,'service-reports',reportId);
    const report={...parse(current),id:current.id,version:current.version,customerId:current.customer};
    if(report.status==='internal-candidate')fail(409,'内部候选报告不能作为正式客户报告发送');
    if(report.status!=='formal'||!report.pdfFileId)fail(409,'草稿或未正式归档的报告不能发送');
    if(Number(version)!==report.version)fail(409,'请选择实际归档版本');
    if(!grant(u,'report','view'))fail(403,'没有该正式文件的访问权限');
    const file=fileFor(u,report.pdfFileId);
    if(file.customer!==report.customerId||file.type!=='application/pdf')fail(409,'PDF 归属或类型不正确');
    let bytes;
    try{bytes=storage.read(file.id);}catch{fail(404,'PDF 文件不存在');}
    const contentDigest=hash(bytes);
    if(contentDigest!==file.digest||report.pdfDigest&&contentDigest!==report.pdfDigest)fail(409,'PDF 文件内容与归档摘要不一致');
    if(bytes.length>MAX_BYTES)fail(400,'附件超过 8MB，不能通过邮件发送');
    const customer=parse(requireRow(u,'customers',report.customerId));
    return {
      customerId:report.customerId,customerName:customer.name||report.customerName||'',
      contractId:(report.contractIds||[])[0]||null,workorderId:'',workorderNo:report.reportNo||'',
      serviceDate:report.from+' 至 '+report.to,recordType:'service-report',recordId:report.id,
      fileId:file.id,version:report.version,digest:contentDigest,
      reportRevision:report.reportRevision||1,reportGroupId:report.reportGroupId||report.id,
      filename:(report.reportNo||'服务报告')+'_R'+(report.reportRevision||1)+'.pdf',
      bytes,size:bytes.length,email:customer.email||'',otherEmails:customer.otherEmails||[],ccEmails:customer.ccEmails||[],
    };
  }
  function preview(u,query){
    const pdf=query.reportId?resolveReportPdf(u,query.reportId,query.version):resolveServicePdf(u,query.workorderId,query.version);
    const mail=settings();
    const to=emailsOf([pdf.email,...(pdf.otherEmails||[])]);
    const subject=pdf.recordType==='service-report'
      ?'希科智控｜'+pdf.customerName+'｜'+(pdf.serviceDate||'')+'｜虫害防制服务报告'
      :'希科智控｜'+pdf.customerName+'｜'+(pdf.serviceDate||'施工日期')+'｜虫害防制施工服务单';
    const body='尊敬的客户：\n\n您好！附件为本次虫害防制施工服务单，请查收。\n\n感谢您对希科智控的信任与支持。';
    return {
      mode:mail.mode,enabled:mail.mode==='mock'||mail.configured,from:mail.from,fromName:mail.fromName,
      customerId:pdf.customerId,customerName:pdf.customerName,contractId:pdf.contractId,
      workorderId:pdf.workorderId,workorderNo:pdf.workorderNo,serviceDate:pdf.serviceDate,
      to,cc:emailsOf(pdf.ccEmails),subject,body,
      filename:pdf.filename,size:pdf.size,version:pdf.version,fileId:pdf.fileId,digest:pdf.digest,
      reportRevision:pdf.reportRevision||null,reportGroupId:pdf.reportGroupId||null,
      simulated:mail.mode==='mock',
      redirectedToTest:mail.mode==='smtp'&&!!mail.testRecipient,
      testRecipient:mail.mode==='smtp'?mail.testRecipient:'',
    };
  }
  function addressList(value){
    const list=Array.isArray(value)?value:[value];
    return emailsOf(list.map(item=>typeof item==='string'?item:item?.address||'').filter(Boolean));
  }
  function classifyDelivery(sent){
    const accepted=addressList(sent?.accepted);
    const rejected=addressList(sent?.rejected);
    let status='发送结果未知';
    if(accepted.length&&rejected.length)status='部分收件人被拒绝';
    else if(rejected.length&&!accepted.length)status='发送失败';
    else if(accepted.length)status='邮件服务器已接收';
    return {accepted,rejected,status,messageId:String(sent?.messageId||'')};
  }
  function assertReady(data){
    const mail=settings();
    if(mail.mode==='disabled'||(mail.mode==='smtp'&&!mail.configured))fail(409,'邮件服务未配置');
    if(mail.mode==='smtp'&&data.mockOutcome)fail(400,'正式发送不能指定模拟结果');
    if(data.confirm!==true)fail(400,'发送前需要明确确认');
    return mail;
  }
  async function transport(mail,message,behavior){
    if(mail.mode==='mock'){
      if(behavior==='auth')throw Object.assign(new Error('SMTP认证失败'),{mailResult:'fail'});
      if(behavior==='fail')throw Object.assign(new Error('邮件服务器拒绝发送'),{mailResult:'fail'});
      if(behavior==='timeout')throw Object.assign(new Error('SMTP连接超时，不能确定服务器是否接收'),{mailResult:'unknown'});
      if(behavior==='unknown')throw Object.assign(new Error('网络中断，发送结果未知'),{mailResult:'unknown'});
      if(behavior==='partial'){
        if(message.to.length<2)throw Object.assign(new Error('部分拒绝需要至少两个收件人'),{mailResult:'fail'});
        return {messageId:'mock-'+randomUUID(),accepted:message.to.slice(0,1),rejected:message.to.slice(1),status:'部分收件人被拒绝',mailMode:'mock'};
      }
      if(behavior==='rejected')return {messageId:'mock-'+randomUUID(),accepted:[],rejected:[...message.to,...message.cc],status:'发送失败',mailMode:'mock'};
      return {messageId:'mock-'+randomUUID(),accepted:[...message.to,...message.cc],rejected:[],status:'模拟发送完成',mailMode:'mock'};
    }
    if(mail.port===25)throw Object.assign(new Error('不使用 25 端口'),{mailResult:'fail'});
    let transporter=testTransport;
    if(!transporter){
      let nodemailer;
      try{nodemailer=await import('nodemailer');}
      catch{throw Object.assign(new Error('邮件组件未安装。请在程序目录执行 npm install 后再使用真实发送。'),{mailResult:'fail'});}
      transporter=nodemailer.createTransport({
        host:mail.host,port:mail.port,secure:mail.secure,
        auth:{user:mail.user,pass:mail.password},
        tls:{rejectUnauthorized:true},
        requireTLS:!mail.secure,
        connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000,
      });
    }
    const intended={to:message.to,cc:message.cc};
    const recipients=mail.testRecipient?{to:[mail.testRecipient],cc:[]}:intended;
    try{
      const sent=await transporter.sendMail({
        from:{name:mail.fromName,address:mail.from},
        to:recipients.to,cc:recipients.cc,
        subject:message.subject,text:message.body,
        attachments:message.bytes?[{filename:message.filename,content:message.bytes,contentType:'application/pdf'}]:undefined,
      });
      const delivery=classifyDelivery(sent);
      return {...delivery,redirectedToTest:!!mail.testRecipient,intendedTo:intended.to,intendedCc:intended.cc,actualTo:recipients.to,actualCc:recipients.cc,mailMode:'smtp'};
    }catch(error){
      const text=String(error&&error.message||'发送失败');
      const unknown=/timeout|ETIMEDOUT|ECONNRESET|socket/i.test(text);
      throw Object.assign(new Error(text.replace(mail.password,'')),{mailResult:unknown?'unknown':'fail'});
    }
  }
  function recipientsFrom(data,pdf){
    const to=emailsOf(data.to&&(data.to.length||data.to)?data.to:[pdf.email,...(pdf.otherEmails||[])]);
    const cc=emailsOf(data.cc!=null?data.cc:pdf.ccEmails);
    const all=[...to,...cc];
    if(!to.length)fail(400,'请填写收件邮箱');
    if(all.length>MAX_RECIPIENTS)fail(400,'单封邮件收件人不能超过 '+MAX_RECIPIENTS+' 个');
    return {to,cc};
  }
  function recentAttempts(u){
    const since=Date.now()-60*60*1000;
    return all("SELECT data FROM entities WHERE tenant=? AND kind='mail-dispatches'",u.tenant)
      .map(item=>JSON.parse(item.data))
      .filter(item=>item.createdBy===u.id)
      .reduce((count,item)=>count+(item.attempts||[{at:item.createdAt}]).filter(attempt=>Date.parse(attempt.at)>=since).length,0);
  }
  function sameMode(dispatch){
    const current=settings().mode;
    const origin=dispatch.mailMode||(dispatch.simulated?'mock':'smtp');
    if(origin!==current)fail(409,'这条记录属于'+origin+'模式，不能在'+current+'模式直接重试或变成真实发送。请重新打开正式文件确认窗口。');
  }
  function writeResult(u,dispatch,result){
    return transaction(()=>{
      const current=requireRow(u,'mail-dispatches',dispatch.id);
      const next={...parse(current),id:current.id,version:current.version+1,customerId:current.customer};
      const now=new Date().toISOString();
      next.status=result.status;
      next.messageId=result.messageId||next.messageId||'';
      next.accepted=result.accepted||[];
      next.rejected=result.rejected||[];
      next.redirectedToTest=!!result.redirectedToTest;
      next.intendedTo=result.intendedTo||next.to;
      next.intendedCc=result.intendedCc||next.cc;
      next.actualTo=result.actualTo||next.accepted;
      next.actualCc=result.actualCc||[];
      next.finishedAt=now;next.updatedAt=now;
      next.failureReason=String(result.failureReason||'').slice(0,500);
      next.smtpAccepted=!!result.smtpAccepted;
      next.mailMode=next.mailMode||result.mailMode||settings().mode;
      next.attempts=[...(next.attempts||[]),{at:now,status:next.status,messageId:next.messageId,failureReason:next.failureReason}];
      saveDispatch(u,next);audit(u,next.status==='发送失败'||next.status==='发送结果未知'?'mail.fail':'mail.finish',next.id);
      return readDispatch(u,next.id);
    });
  }
  async function execute(u,dispatch,pdf,behavior){
    const mail=settings();
    let result;
    try{
      result=await transport(mail,{to:dispatch.to,cc:dispatch.cc,subject:dispatch.subject,body:dispatch.body,filename:pdf.filename,bytes:pdf.bytes},behavior);
    }catch(error){
      const unknown=error.mailResult==='unknown';
      return writeResult(u,dispatch,{
        status:unknown?'发送结果未知':'发送失败',
        failureReason:String(error.message||'发送失败'),
        accepted:error.accepted||[],rejected:error.rejected||[],
        mailMode:mail.mode,
      });
    }
    const saved={...result,failureReason:result.status==='发送失败'?'全部收件人被拒绝':'',mailMode:mail.mode};
    try{return writeResult(u,dispatch,saved);}
    catch(dbError){
      try{
        return writeResult(u,dispatch,{
          ...saved,status:'发送结果未知',smtpAccepted:result.status!=='发送失败',
          failureReason:'邮件服务器已经返回结果，但本地保存失败，不能自动重试。'+String(dbError.message||'').slice(0,180),
        });
      }catch(again){again.mailResult='unknown';throw again;}
    }
  }
  async function submit(u,data,key){
    if(typeof key!=='string'||!/^[-\w]{8,100}$/.test(key))fail(400,'缺少有效幂等键');
    const mail=assertReady(data);
    const pdf=data.reportId?resolveReportPdf(u,data.reportId,data.version):resolveServicePdf(u,data.workorderId,data.version);
    const people=recipientsFrom(data,pdf);
    const subject=String(data.subject||'').trim().slice(0,120);
    const body=String(data.body||'').trim().slice(0,4000);
    if(!subject||!body)fail(400,'请填写邮件主题和正文');
    const digest=hash(JSON.stringify([pdf.recordType,pdf.recordId,pdf.workorderId,pdf.version,pdf.digest,people,subject,body]));
    const prepared=transaction(()=>{
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'mail:'+key);
      if(prior){
        if(prior.digest!==digest)fail(409,'幂等键已用于其他邮件');
        return {replayed:true,dispatch:readDispatch(u,JSON.parse(prior.data).id)};
      }
      if(recentAttempts(u)>=HOUR_LIMIT)fail(429,'发送过于频繁，请稍后再试');
      const now=new Date().toISOString();
      const dispatch={
        id:randomUUID(),customerId:pdf.customerId,customerName:pdf.customerName,contractId:pdf.contractId,
        workorderId:pdf.workorderId,workorderNo:pdf.workorderNo,serviceDate:pdf.serviceDate,
        recordType:pdf.recordType,recordId:pdf.recordId,fileId:pdf.fileId,archiveVersion:pdf.version,pdfDigest:pdf.digest,
        reportRevision:pdf.reportRevision||null,reportGroupId:pdf.reportGroupId||null,
        filename:pdf.filename,size:pdf.size,from:mail.from,fromName:mail.fromName,to:people.to,cc:people.cc,
        subject,body,createdBy:u.id,createdByName:u.username,createdAt:now,updatedAt:now,
        startedAt:now,finishedAt:null,status:'发送中',messageId:'',accepted:[],rejected:[],failureReason:'',
        attemptCount:1,attempts:[{at:now,status:'发送中'}],simulated:mail.mode==='mock',mailMode:mail.mode,
        resendOf:data.resendOf||null,requestKey:key,version:1,
      };
      saveDispatch(u,dispatch);
      if(data.saveToCustomer===true){
        if(!grant(u,'customers','edit'))fail(403,'修改客户档案邮箱需要客户编辑权限');
        const customerRow=requireRow(u,'customers',pdf.customerId);
        if(Number(data.customerVersion)!==customerRow.version)fail(409,'客户档案版本已更新');
        const customer={...parse(customerRow),email:people.to[0]||'',otherEmails:people.to.slice(1),ccEmails:people.cc};
        run('UPDATE entities SET version=version+1,data=? WHERE tenant=? AND kind=? AND id=?',JSON.stringify(customer),u.tenant,'customers',pdf.customerId);
        audit(u,'customers.save',pdf.customerId);
      }
      run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'mail:'+key,digest,JSON.stringify({id:dispatch.id}));
      audit(u,'mail.create',dispatch.id);
      return {replayed:false,dispatch:readDispatch(u,dispatch.id)};
    });
    if(prepared.replayed)return prepared.dispatch;
    return execute(u,prepared.dispatch,pdf,data.mockOutcome||'');
  }
  function list(u,query){
    let rows=all("SELECT id,version,customer,data FROM entities WHERE tenant=? AND kind='mail-dispatches'",u.tenant)
      .map(item=>({...JSON.parse(item.data),id:item.id,version:item.version,customerId:item.customer}))
      .filter(item=>{try{authorize(u,item.customerId);return true;}catch{return false;}});
    const match=(value,expected)=>!expected||String(value||'')===expected;
    rows=rows.filter(item=>{
      if(!match(item.customerId,query.customerId))return false;
      if(!match(item.contractId,query.contractId))return false;
      if(!match(item.workorderId,query.workorderId))return false;
      if(!match(item.recordType,query.recordType))return false;
      if(!match(item.status,query.status))return false;
      if(query.actor&&item.createdBy!==query.actor&&item.createdByName!==query.actor)return false;
      if(query.from&&String(item.createdAt).slice(0,10)<query.from)return false;
      if(query.to&&String(item.createdAt).slice(0,10)>query.to)return false;
      return true;
    });
    if(query.requestKey){
      const request=get('SELECT data FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'mail:'+query.requestKey)
        ||get('SELECT data FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'mail-retry:'+query.requestKey);
      const id=request?JSON.parse(request.data).id:'';
      rows=rows.filter(item=>item.id===id||item.requestKey===query.requestKey);
    }
    rows.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const pageSize=Math.min(100,Math.max(1,Number(query.pageSize)||20));
    const page=Math.max(1,Number(query.page)||1);
    return {total:rows.length,page,pageSize,pages:Math.max(1,Math.ceil(rows.length/pageSize)),dispatches:rows.slice((page-1)*pageSize,page*pageSize).map(item=>({...item,body:undefined}))};
  }
  async function retry(u,id,data,key){
    if(typeof key!=='string'||!/^[-\w]{8,100}$/.test(key))fail(400,'缺少有效幂等键');
    assertReady({...data,confirm:true});
    const looked=readDispatch(u,id);
    sameMode(looked);
    if(looked.smtpAccepted)fail(409,'邮件服务器可能已经接收，不能按失败重试');
    if(looked.status==='发送结果未知')fail(409,'发送结果未知，不能自动重试');
    if(looked.status!=='发送失败')fail(409,'只有明确失败且服务器未接收的邮件可以重试');
    const pdf=looked.recordType==='service-report'?resolveReportPdf(u,looked.recordId,looked.archiveVersion):resolveServicePdf(u,looked.workorderId,looked.archiveVersion);
    if(pdf.digest!==looked.pdfDigest)fail(409,'归档 PDF 已变化，请改为再次发送并重新确认');
    const digest=hash(JSON.stringify(['retry',id,key]));
    const current=transaction(()=>{
      const prior=get('SELECT * FROM requests WHERE tenant=? AND actor=? AND key=?',u.tenant,u.id,'mail-retry:'+key);
      if(prior){
        if(prior.digest!==digest)fail(409,'幂等键已用于其他操作');
        return {replayed:true,dispatch:readDispatch(u,id)};
      }
      const dispatch=readDispatch(u,id);
      if(dispatch.status==='发送结果未知')fail(409,'发送结果未知，不能自动重试');
      if(dispatch.status!=='发送失败')fail(409,'只有明确失败且服务器未接收的邮件可以重试');
      if(recentAttempts(u)>=HOUR_LIMIT)fail(429,'发送过于频繁，请稍后再试');
      dispatch.status='发送中';dispatch.startedAt=new Date().toISOString();
      dispatch.attemptCount=(dispatch.attemptCount||0)+1;dispatch.version+=1;
      dispatch.attempts=[...(dispatch.attempts||[]),{at:dispatch.startedAt,status:'发送中'}];
      saveDispatch(u,dispatch);
      run('INSERT INTO requests VALUES(?,?,?,?,?)',u.tenant,u.id,'mail-retry:'+key,digest,JSON.stringify({id}));
      return {replayed:false,dispatch};
    });
    if(current.replayed)return current.dispatch;
    return execute(u,current.dispatch,pdf,data.mockOutcome||'');
  }
  async function resend(u,id,data,key){
    if(data.confirmResend!==true)fail(400,'再次发送已成功的邮件需要明确确认');
    const source=readDispatch(u,id);
    sameMode(source);
    if(!['邮件服务器已接收','模拟发送完成','部分收件人被拒绝'].includes(source.status))fail(409,'当前状态不能再次发送');
    return submit(u,{
      ...data,confirm:true,workorderId:source.workorderId,
      reportId:source.recordType==='service-report'?source.recordId:undefined,
      version:source.archiveVersion,to:data.to||source.to,cc:data.cc||source.cc,
      subject:data.subject||source.subject,body:data.body||source.body,resendOf:source.id,
    },key);
  }
  function verify(u,id,data){
    const note=String(data.note||'').trim();
    if(!note)fail(400,'请填写人工核实说明');
    return transaction(()=>{
      const dispatch=readDispatch(u,id);
      if(dispatch.status!=='发送结果未知')fail(409,'只有发送结果未知的记录需要人工核实');
      dispatch.verifiedAt=new Date().toISOString();
      dispatch.verifiedBy=u.id;dispatch.verifyNote=note.slice(0,500);
      dispatch.version+=1;dispatch.updatedAt=dispatch.verifiedAt;
      saveDispatch(u,dispatch);audit(u,'mail.verify',id);return readDispatch(u,id);
    });
  }
  async function checkConnection(u){
    if(u.role!=='admin')fail(403,'只有管理员可以检查邮箱连接');
    const mail=settings();
    if(mail.mode==='disabled'||(mail.mode==='smtp'&&!mail.configured))return {ok:false,mode:mail.mode,configured:mail.configured,message:'邮件未配置'};
    if(mail.mode==='mock')return {ok:true,mode:'mock',simulated:true,message:'模拟连接成功。这不是真实企业邮箱联调。'};
    try{
      if(testTransport){
        if(testTransport.verify)await testTransport.verify();
      }else{
        const nodemailer=await import('nodemailer');
        const transporter=nodemailer.createTransport({host:mail.host,port:mail.port,secure:mail.secure,auth:{user:mail.user,pass:mail.password},tls:{rejectUnauthorized:true},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:10000});
        await transporter.verify();
      }
      return {ok:true,mode:'smtp',simulated:false,message:'SMTP 连接和认证通过。尚未代表客户邮件投递成功。'};
    }catch(error){
      return {ok:false,mode:'smtp',simulated:false,message:String(error.message||'连接失败').replace(mail.password,'')};
    }
  }
  return {publicStatus,preview,submit,list,read:readDispatch,retry,resend,verify,recover,checkConnection,resolveServicePdf};
}
