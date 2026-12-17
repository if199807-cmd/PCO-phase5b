(function(root){
  'use strict';
  function line(label,value){
    const row=document.createElement('p');
    const name=document.createElement('strong');name.textContent=label+'：';
    const text=document.createElement('span');text.textContent=value==null?'':String(value);
    row.append(name,text);return row;
  }
  async function open(target){
    if(!root.SimaxShared)throw new Error('共享服务未连接');
    const status=await SimaxShared.request('mail-status');
    const dialog=document.createElement('dialog');
    dialog.id='mailDialog';dialog.className='business-dialog';
    const title=document.createElement('h2');title.textContent=target.reportId?'发送正式服务报告':'发送正式施工单';
    dialog.append(title);
    if(!status.enabled){
      dialog.append(line('邮件状态','邮件未配置。施工、巡查和归档不受影响。'));
      dialog.append(line('发件邮箱',status.from||'sxico@xicopco.cn'));
      const close=document.createElement('button');close.type='button';close.textContent='关闭';close.onclick=()=>dialog.close();
      dialog.append(close);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();return;
    }
    const preview=await SimaxShared.request(target.reportId
      ?'mail-preview?reportId='+encodeURIComponent(target.reportId)+'&version='+encodeURIComponent(target.version)
      :'mail-preview?workorderId='+encodeURIComponent(target.workorderId)+'&version='+encodeURIComponent(target.version));
    dialog.append(
      line('发件邮箱',preview.fromName+' <'+preview.from+'>'),
      line('客户',preview.customerName),
      line(target.reportId?'报告编号':'工单',preview.workorderNo),
      line(target.reportId?'报告期间':'施工日期',preview.serviceDate||'未记录'),
      line('附件',preview.filename+' · '+(preview.size||0)+' 字节 · V'+preview.version),
    );
    if(preview.redirectedToTest)dialog.append(line('测试重定向','真实发送会改投到 '+preview.testRecipient+'，不会发给客户原地址。'));
    const to=document.createElement('input');to.value=(preview.to||[]).join(', ');
    const cc=document.createElement('input');cc.value=(preview.cc||[]).join(', ');
    const subject=document.createElement('input');subject.value=preview.subject||'';
    const body=document.createElement('textarea');body.rows=6;body.value=preview.body||'';
    const saveCustomer=document.createElement('input');saveCustomer.type='checkbox';
    const confirm=document.createElement('input');confirm.type='checkbox';
    const message=document.createElement('p');
    const send=document.createElement('button');send.type='button';send.textContent=status.mode==='mock'?'确认模拟发送':'确认发送';
    const close=document.createElement('button');close.type='button';close.textContent='取消';
    let requestKey=crypto.randomUUID();
    let sending=false;
    let finished=false;
    const lock=locked=>{[to,cc,subject,body,saveCustomer,confirm,send].forEach(control=>{control.disabled=locked;});};
    send.disabled=true;
    confirm.onchange=()=>{if(!sending&&!finished)send.disabled=!confirm.checked;};
    close.onclick=()=>dialog.close();
    send.onclick=async()=>{
      if(sending||finished||!confirm.checked)return;
      sending=true;lock(true);
      const payload={confirm:true,version:Number(target.version),to:to.value,cc:cc.value,subject:subject.value,body:body.value,saveToCustomer:saveCustomer.checked};
      if(target.reportId)payload.reportId=target.reportId;else payload.workorderId=target.workorderId;
      try{
        let result;
        try{result=await SimaxShared.request('mail-dispatches',{method:'POST',key:requestKey,data:payload});}
        catch(error){
          try{
            const found=await SimaxShared.request('mail-dispatches?requestKey='+encodeURIComponent(requestKey));
            result=found.dispatches?.[0];
          }catch{}
          if(!result){sending=false;lock(false);confirm.disabled=false;send.disabled=!confirm.checked;message.textContent=error.message||'网络异常，已保留原请求标识，可再次提交同一封邮件。';return;}
        }
        finished=true;
        message.textContent=result.status==='模拟发送完成'
          ?'模拟发送完成，没有发给真实客户。'
          :(result.status||'已提交')+'。这只表示邮件处理结果，不表示客户已阅读。';
      }catch(error){sending=false;lock(false);send.disabled=!confirm.checked;message.textContent=error.message||'发送失败';}
    };
    function field(label,control){const wrap=document.createElement('label');wrap.append(label,control);return wrap;}
    dialog.append(field('收件人',to),field('抄送',cc),field('主题',subject),field('正文',body),field('把本次收件人保存到客户档案',saveCustomer),field('我已核对附件版本和收件人',confirm),message,send,close);
    dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
  }
  root.SimaxMail={open};
})(window);
