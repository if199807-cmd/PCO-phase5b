(function(){
  'use strict';
  const request=window.SimaxShared.request;
  const el=id=>document.getElementById('bk-'+id);
  const dialog=el('dialog');
  const kinds={manual:'手动',auto:'自动','pre-restore':'恢复前保护'};
  const states={running:'进行中',success:'成功',failed:'失败',recovery_required:'待服务重启回滚'};
  const stages={checking:'检查数据库和存储空间',database:'生成 SQLite 快照',attachments:'复制附件',verifying:'校验快照与 SHA256',
    draining:'等待已接收的业务请求完成',protecting:'创建恢复前安全备份',staging:'准备并核验临时数据库及附件',
    switching:'关闭数据库连接并切换数据目录',complete:'已完成',failed:'失败'};
  const integrity={valid:'正常',invalid:'异常',pending:'待校验'};
  const historySection=el('backups');
  let data=null,loading=false,busy=false,oldestFirst=false,restoring=false,lastRender='',manualId;
  const pretty=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'—';
  const size=value=>Number.isFinite(value)?value>=1048576?(value/1048576).toFixed(2)+' MB':(value/1024).toFixed(1)+' KB':'—';
  function node(tag,value,className){
    const element=document.createElement(tag);
    if(value!=null)element.textContent=value;
    if(className)element.className=className;
    return element;
  }
  function button(label,action,className){
    const element=node('button',label,className);
    element.type='button';element.onclick=action;
    return element;
  }
  function tell(message,error=false,target=el('notice')){
    target.textContent=message;
    target.classList.toggle('bk-error',error);
  }
  function signIn(){
    const destination=decodeURIComponent(location.pathname.slice(1))+location.search;
    location.href='/?returnTo='+encodeURIComponent(destination);
  }
  function show(title,contents){
    el('dialog-title').textContent=title;
    el('dialog-body').replaceChildren(...contents);
    tell('',false,el('dialog-status'));
    if(!dialog.open)dialog.showModal();
  }
  function detail(backup,compact=false){
    const list=node('dl');
    const fields={
      '备份编号':backup.id,'完成时间':pretty(backup.finishedAt),'数据库大小':size(backup.databaseBytes),
      '附件数量':backup.fileCount??'—','附件大小':size(backup.filesBytes),'完整性':integrity[backup.integrity],
      '数据库版本':backup.databaseVersion??'—','备份格式':backup.format??'—',
    };
    if(!compact)Object.assign(fields,{'系统版本':backup.systemVersion??'—','数据库 SHA256':backup.databaseSha256||'—',
      '错误':backup.error||backup.verifyError||'—'});
    for(const [key,value] of Object.entries(fields))list.append(node('dt',key),node('dd',value));
    return list;
  }
  function render(){
    if(!data)return;
    const stops=!!data.active||busy;
    el('create').disabled=stops;
    el('settings').querySelector('button').disabled=stops;
    const key=JSON.stringify([data,oldestFirst,stops]);
    if(key===lastRender)return;
    lastRender=key;
    el('last-time').textContent=pretty(data.lastSuccess);
    el('db-size').textContent=size(data.databaseBytes);
    el('count').textContent=data.backups.filter(item=>item.status==='success').length;
    const last=el('last-status');
    last.textContent=states[data.lastStatus]||'尚无记录';
    last.className=data.lastStatus==='failed'?'bk-error':data.lastStatus==='success'?'bk-ok':'';
    const item=data.backups[0];
    const requested=data.backups.find(item=>item.id===manualId);
    if(requested&&requested.status!=='running'){
      tell(requested.status==='success'?'备份完成，SQLite 和附件已通过校验。':requested.error,requested.status==='failed');
      manualId=null;
    }
    const activeStages=['checking','database','attachments','verifying'];
    const progress=node('ol',null,'bk-progress-list');
    if(item){
      const complete=item.status==='success'?activeStages.length:Math.max(0,activeStages.indexOf(item.stage));
      for(const [index,stage] of activeStages.entries()){
        const prefix=index<complete?'已完成 · ':item.status==='running'&&item.stage===stage?'进行中 · ':'';
        progress.append(node('li',prefix+stages[stage],index<complete?'bk-ok':null));
      }
      el('progress').replaceChildren(node('p',states[item.status]+' · 开始于 '+pretty(item.startedAt)+' · '+size(item.totalBytes),item.error?'bk-error':null),
        progress);
      if(item.error)el('progress').append(node('p',item.error,'bk-warning'));
    }else el('progress').replaceChildren(node('p','暂无备份。','bk-muted'));
    const items=[...data.backups].sort((a,b)=>(oldestFirst?1:-1)*(a.finishedAt||a.startedAt).localeCompare(b.finishedAt||b.startedAt));
    historySection.replaceChildren();
    if(!items.length){const empty=historySection.insertRow().insertCell();empty.colSpan=8;empty.textContent='暂无备份记录。';}
    for(const backup of items){
      const row=historySection.insertRow();
      for(const text of [backup.id,pretty(backup.finishedAt),size(backup.databaseBytes),size(backup.filesBytes),size(backup.totalBytes),kinds[backup.type]])row.insertCell().textContent=text;
      const view=row.insertCell();
      view.className=backup.integrity==='invalid'?'bk-error':backup.integrity==='valid'?'bk-ok':'';
      view.textContent=integrity[backup.integrity]||'—';
      if(backup.error||backup.verifyError)view.title=backup.error||backup.verifyError;
      const action=row.insertCell(),group=node('div',null,'bk-actions');
      action.append(group);
      group.append(button('详情',()=>perform(async()=>show('备份详情',[detail(await request('admin/backups/'+backup.id))]))));
      const remove=button('删除',()=>askDelete(backup.id));
      remove.disabled=stops;
      if(backup.status!=='success'){
        if(backup.status==='failed')group.append(remove);
        continue;
      }
      const link=node('a','下载','s5-button');
      link.href='/api/admin/backups/'+backup.id+'/download';link.download=backup.id+'.tar';
      if(stops){link.removeAttribute('href');link.setAttribute('aria-disabled','true');}
      const verify=button('校验',()=>perform(async()=>{
        const result=await request('admin/backups/'+backup.id+'/verify',{method:'POST'});
        show('完整性校验通过',[detail(result)]);
      }));
      const restore=button('恢复',()=>prepare(backup.id));
      for(const control of [verify,restore,remove])control.disabled=stops;
      group.append(verify,link,restore,remove);
    }
    const records=el('restores');
    records.replaceChildren();
    for(const entry of data.restores){
      const note=node('div',null,'bk-restoration');
      note.append(node('strong',states[entry.status]+' · '+(stages[entry.stage]||entry.stage),entry.status==='failed'?'bk-error':null),
        node('div',pretty(entry.finishedAt||entry.startedAt)+' · '+entry.backupId,'bk-muted'));
      if(entry.protectionId)note.append(node('div','保护备份 '+entry.protectionId,'bk-muted'));
      if(entry.error)note.append(node('div',entry.error,'bk-error'));
      if(entry.originalRetained)note.append(node('div','原数据目录含其他文件，已保留 '+entry.originalRetained,'bk-muted'));
      records.append(note);
    }
    if(!data.restores.length)records.append(node('p','暂无恢复记录。','bk-muted'));
  }
  async function refresh(){
    if(loading||restoring)return;
    loading=true;
    try{data=await request('admin/backups');render();}
    catch(error){
      if(error.status===401)signIn();
      else tell(error.message,true);
    }finally{loading=false;}
  }
  async function perform(work,target=el('notice')){
    if(busy)return;
    busy=true;render();tell('',false,target);
    try{await work();}
    catch(error){tell(error.message,true,target);}
    finally{busy=false;await refresh();render();}
  }
  async function settings(){
    const saved=await request('admin/backup-settings');
    el('enabled').checked=saved.enabled;
    el('time').value=saved.time;
    el('retain').value=saved.retain;
    el('directory').value=saved.directory;
    el('schedule-note').textContent='按服务器时区 '+saved.timeZone+' 执行。关机错过时，下次启动补做最近一次。';
  }
  function askDelete(id){
    show('确认删除备份',[node('p','删除后无法再使用此备份恢复。请确认备份编号 '+id,'bk-warning'),
      button('确认删除',()=>perform(async()=>{
        await request('admin/backups/'+id,{method:'DELETE',data:{confirmId:id}});
        dialog.close();tell('备份已删除。');
      },el('dialog-status')),'bk-primary')]);
  }
  async function monitor(id){
    const status=el('dialog-status');
    for(;;){
      await new Promise(resolve=>setTimeout(resolve,800));
      try{
        const entry=await request('admin/restore/'+id);
        tell(stages[entry.stage]||entry.stage,false,status);
        if(['failed','recovery_required'].includes(entry.status)){
          restoring=false;
          el('close').disabled=false;
          tell(entry.error,true,status);
          await refresh();
          return;
        }
        if(entry.status==='success'){signIn();return;}
      }catch(error){
        if(error.status===401){signIn();return;}
        tell('维护中，正在等待共享服务重新开放。',false,status);
      }
    }
  }
  function prepare(id){
    return perform(async()=>{
      show('正在检查备份',[node('p','正在验证 SQLite、附件 SHA256、数据库版本和恢复磁盘空间。')]);
      const prepared=await request('admin/restore/prepare',{method:'POST',data:{backupId:id}}).catch(error=>{
        tell(error.message,true,el('dialog-status'));return null;
      });
      if(!prepared)return;
      const {backup}=prepared;
      const form=node('form');
      const time=node('input'),password=node('input'),ack=node('input'),submit=node('button','确认恢复','bk-primary');
      time.required=true;time.autocomplete='off';time.placeholder=backup.finishedAt;
      password.required=true;password.type='password';password.autocomplete='current-password';
      ack.required=true;ack.type='checkbox';submit.type='submit';
      const timeLabel=node('label','输入上方备份时间（包括时间和时区）');timeLabel.append(time);
      const passLabel=node('label','输入当前管理员密码');passLabel.append(password);
      const confirmLabel=node('label');confirmLabel.append(ack,'我已阅读提示，确认恢复全库数据');
      form.append(timeLabel,passLabel,confirmLabel,submit);
      show('确认恢复共享数据库',[node('p','恢复备份将使当前共享数据库的数据回到所选备份时间点。备份时间之后新增或修改的数据可能不再出现在恢复后的数据库中。系统会先自动保存当前数据库，确认后再继续。','bk-warning'),
        detail(backup,true),node('p',backup.finishedAt,'bk-date-code'),form]);
      form.onsubmit=async event=>{
        event.preventDefault();
        if(submit.disabled)return;
        submit.disabled=true;
        try{
          const job=await request('admin/restore',{method:'POST',data:{token:prepared.token,backupId:id,confirmed:ack.checked,confirmedTime:time.value.trim(),password:password.value}});
          form.reset();restoring=true;
          show('正在恢复共享数据库',[node('p','系统正在维护。恢复完成后请重新登录并查看恢复记录。')]);
          el('close').disabled=true;
          tell(stages[job.stage],false,el('dialog-status'));
          await monitor(job.id);
        }catch(error){tell(error.message,true,el('dialog-status'));}
        finally{submit.disabled=false;}
      };
    });
  }
  el('close').onclick=()=>dialog.close();
  dialog.addEventListener('cancel',event=>{if(restoring)event.preventDefault();});
  el('create').onclick=()=>perform(async()=>{
    const job=await request('admin/backups',{method:'POST'});
    manualId=job.id;
    tell('已开始备份，完成后会显示校验结果。');
  });
  el('settings').onsubmit=event=>{
    event.preventDefault();
    perform(async()=>{
      await request('admin/backup-settings',{method:'PUT',data:{enabled:el('enabled').checked,time:el('time').value,
        retain:Number(el('retain').value),directory:el('directory').value}});
      await settings();tell('自动备份设置已保存。');
    });
  };
  el('sort').onclick=()=>{
    oldestFirst=!oldestFirst;el('sort').textContent=oldestFirst?'最早完成优先':'最近完成优先';render();
  };
  el('export-legacy').onclick=()=>perform(async()=>{
    const result=await window.SimaxMigration.exportBackup();
    tell('已导出 '+result.records+' 项旧版业务数据及 '+result.archive+' 份本机归档。');
  });
  el('choose-legacy').onclick=()=>el('legacy').click();
  el('legacy').onchange=event=>{
    const file=event.target.files[0];event.target.value='';
    if(file)perform(async()=>{
      const result=await window.SimaxMigration.stage(file);
      tell('已暂存 '+result.staged+' 项，重复 '+result.duplicates+' 项。请先预览再正式导入。');
    });
  };
  const reportBox=document.getElementById('bk-legacy-report');
  document.getElementById('bk-legacy-preview').onclick=()=>perform(async()=>{
    const preview=await window.SimaxMigration.preview();
    reportBox.textContent=JSON.stringify({import:preview.import,pending:preview.pending,skip:preview.skip,items:preview.items},null,2);
    tell('预览完成：可导入 '+preview.import+'，待核对 '+preview.pending+'，跳过 '+preview.skip+'。');
  });
  document.getElementById('bk-legacy-commit').onclick=()=>perform(async()=>{
    if(!confirm('正式导入前将创建迁移快照。无法自动匹配的记录进入待核对，不会按名称合并。是否继续？')) return;
    const backup=await window.SimaxMigration.guard();
    const result=await window.SimaxMigration.commit(backup.id);
    reportBox.textContent=JSON.stringify(result,null,2);
    tell('已导入 '+result.counts.imported+' 条，待核对 '+result.counts.pending+' 条，跳过 '+result.counts.skipped+' 条。备份 '+backup.id);
  });
  async function start(){
    try{await settings();await refresh();}
    catch(error){
      if(error.status===401)signIn();
      else tell(error.message,true);
    }
    if(location.hash==='#restore')el('history').scrollIntoView();
    setInterval(refresh,1500);
  }
  void start();
})();
