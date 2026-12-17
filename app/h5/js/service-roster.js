(function () {
  const company=document.getElementById('company');
  const picker=document.getElementById('servicePerson');
  const selected=document.getElementById('servicePeople');
  const stored=document.getElementById('servicers');
  const names=()=>stored.value.split(/[，、,]/).map(name=>name.trim()).filter(Boolean);

  let directory;
  async function refreshOptions() {
    const auth=window.SIMAX_AUTH;
    const me=auth?.current();
    if(me?.status!=='approved') return;
    /* 施工页正式乙方以工单/合同快照为准；共享目录仅补充启用单位名称，停用单位不进新选择 */
    directory=await window.SimaxShared.request('service-units?active=1').catch(()=>directory||[]);
    const users=auth.users().users;
    const previous=company.value;
    const unitNames=[...new Set([previous,...(directory||[]).filter(unit=>unit.enabled!==false).map(unit=>unit.name)].filter(Boolean))];
    company.replaceChildren(new Option('请选择服务单位',''),...unitNames.map(name=>new Option(name,name)));
    if(previous&&![...company.options].some(option=>option.value===previous))
      company.add(new Option(previous+'（合同乙方快照）',previous));
    company.value=previous || (unitNames.length===1?unitNames[0]:'');
    const people=[...new Set(users.map(user=>String(user.name||'').trim()).filter(Boolean))];
    picker.replaceChildren(new Option(people.length?'选择人员，可逐个添加':'暂无已审批人员',''),...people.map(name=>new Option(name,name)));
  }

  function renderPeople() {
    selected.replaceChildren(...names().map(name=>{
      const button=document.createElement('button');
      button.type='button';
      button.textContent=picker.disabled?name:name+' ×';
      button.disabled=picker.disabled;
      button.setAttribute('aria-label',picker.disabled?name:'移除 '+name);
      button.onclick=()=>{
        stored.value=names().filter(value=>value!==name).join('，');
        renderPeople();
        picker.focus();
      };
      return button;
    }));
  }

  picker.onchange=()=>{
    if(!picker.value) return;
    stored.value=[...new Set([...names(),picker.value])].join('，');
    picker.value='';
    renderPeople();
  };
  company.addEventListener('focus',refreshOptions);
  picker.addEventListener('focus',refreshOptions);
  refreshOptions();
  renderPeople();
})();
