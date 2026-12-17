(function(root){
  'use strict';
  const dismissed=new Set();
  let requestToken=0;
  function host(){
    let box=document.getElementById('issueReminder');
    if(box)return box;
    box=document.createElement('section');
    box.id='issueReminder';
    box.style.cssText='margin:12px 0;padding:12px;border:1px solid #d7e3ea;border-radius:10px;background:#f4fbfa';
    const anchor=document.querySelector('header')||document.body;
    anchor.insertAdjacentElement('afterend',box);
    return box;
  }
  function text(parent,value,tag){
    const node=document.createElement(tag||'span');
    node.textContent=value==null?'':String(value);
    parent.append(node);
    return node;
  }
  function href(context,issue){
    const query=new URLSearchParams({
      customerId:context.customerId||'',
      visitContractId:context.contractId||'',
      visitWorkorderId:context.workorderId||'',
      returnTo:'service',
    });
    if(issue?.id)query.set('issueId',issue.id);
    if(!issue)query.set('create','1');
    return 'PCO问题整改管理.html?'+query;
  }
  async function leave(context,url){
    sessionStorage.setItem('simax-service-resume',JSON.stringify({
      customerName:context.customerName||'',contractNo:context.contractNo||'',workorderId:context.workorderId||'',
    }));
    try{await root.SimaxIssueNavigation?.save?.();}
    catch(error){host().textContent=error.message||'施工草稿没有保存，已停留在当前页。';return;}
    location.href=url;
  }
  async function open(context){
    const box=host();
    const mine=++requestToken;
    document.getElementById('issueReminderDialog')?.close();
    box.replaceChildren();
    if(!context?.customerId||!root.SimaxShared){box.hidden=true;return;}
    box.hidden=false;
    box.textContent='正在读取当前客户的待复查问题…';
    let data;
    try{data=await SimaxShared.request('issue-reminders?customerId='+encodeURIComponent(context.customerId)+(context.workorderId?'&workorderId='+encodeURIComponent(context.workorderId):''));}
    catch(error){
      if(mine!==requestToken)return;
      box.hidden=false;
      box.textContent=error.message||'读取待复查问题失败';
      return;
    }
    if(mine!==requestToken)return;
    box.replaceChildren();
    text(box,'历史待复查 '+data.total,'strong');
    text(box,' · 高风险 '+data.high);
    text(box,' · 本工单新增 '+data.createdOnWorkorder);
    text(box,' · 已复查问题 '+data.reviewedIssuesOnWorkorder);
    text(box,' · 复查事件 '+data.reviewedEventsOnWorkorder+' ');
    const view=document.createElement('a');view.href=href(context).replace('create=1','');view.textContent='查看问题';
    const add=document.createElement('a');add.href=href(context);add.textContent='新增问题';
    view.onclick=add.onclick=event=>{event.preventDefault();leave(context,event.currentTarget.href);};
    box.append(view,' ',add);
    if(!data.total||dismissed.has(context.workorderId||context.customerId))return;
    const dialog=document.createElement('dialog');
    dialog.id='issueReminderDialog';
    const title=document.createElement('h2');
    title.textContent=(context.customerName||'当前客户')+' 有 '+data.total+' 个待处理问题';
    const note=document.createElement('p');
    note.textContent='高风险 '+data.high+' 个。关闭窗口不会改变问题状态。';
    const list=document.createElement('ul');
    for(const issue of data.issues.slice(0,8)){
      const item=document.createElement('li');
      text(item,[issue.no,issue.title,issue.area||'未标注区域',issue.status,issue.foundOn].join(' · ')+' ');
      const link=document.createElement('a');
      link.href=href(context,issue);link.textContent='查看这个问题';
      link.onclick=event=>{event.preventDefault();dialog.close();leave(context,link.href);};
      item.append(link);list.append(item);
    }
    const footer=document.createElement('footer');
    const close=document.createElement('button');close.type='button';close.textContent='关闭提醒';
    close.onclick=()=>{dismissed.add(context.workorderId||context.customerId);dialog.close();};
    footer.append(close);
    dialog.append(title,note,list,footer);
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }
  root.SimaxIssueReminder={open};
})(window);
