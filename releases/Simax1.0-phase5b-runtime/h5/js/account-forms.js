(function(){
  'use strict';
  const min=6,max=128;
  const passwordPolicy={
    min,max,
    valid:value=>typeof value==='string'&&value.length>=min&&value.length<=max,
    message:`密码须为 ${min} 至 ${max} 个字符`,
  };
  if(typeof module==='object'&&module.exports){
    module.exports=passwordPolicy;
    return;
  }
  const profileFields=[
    ['displayName','真实姓名',80,'text'],['phone','手机号',11,'tel'],
    ['department','部门',80,'text'],['position','岗位',80,'text'],
  ];
  function element(tag,text,attrs={}){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    return node;
  }
  function input(name,label,value='',options={}){
    const row=element('label',label);
    const field=element(options.multiline?'textarea':'input','',{name});
    if(!options.multiline)field.type=options.type||'text';
    if(options.maxLength)field.maxLength=options.maxLength;
    if(options.pattern)field.pattern=options.pattern;
    if(options.minLength)field.minLength=options.minLength;
    field.required=!!options.required;
    field.value=value||'';
    if(options.autocomplete)field.autocomplete=options.autocomplete;
    row.append(field);
    return row;
  }
  function profileRows(data={},required=false){
    return profileFields.map(([name,label,maxLength,type])=>input(name,label,data[name],{type,maxLength,
      required:required&&['displayName','phone'].includes(name),
      pattern:name==='phone'?'1[0-9]{10}':null}));
  }
  function applicationRows(data){
    return [...profileRows(data,true),input('applicationReason','申请说明',data?.applicationReason,{multiline:true,maxLength:1000}),
      input('requestedCustomers','希望负责的客户名称或编号',data?.requestedCustomers,{multiline:true,maxLength:500})];
  }
  const username=()=>input('username','登录用户名','',{required:true,pattern:'[a-zA-Z0-9_.\\-]{3,64}',maxLength:64,autocomplete:'username'});
  const password=(label='设置登录密码',name='password')=>input(name,label,'',{required:true,type:'password',
    minLength:min,maxLength:max,autocomplete:'new-password'});
  const textError=error=>error.status?error.message:'共享服务暂时不可用，请检查服务器连接后重试。';
  window.SimaxAccountForms={element,input,username,password,passwordPolicy,applicationRows,profileRows,textError};
})();
