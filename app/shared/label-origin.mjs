export const publicIpLabelMessage='当前使用HTTPS公网IP测试环境，请切换至测试标签模式。正式标签需配置稳定的HTTPS域名。';

function ipv4(host){
  if(!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host))return null;
  const parts=host.split('.').map(Number);
  if(parts.some(part=>part>255))return null;
  return parts;
}
function privateIpv4(parts){
  const [a,b]=parts;
  return a===0||a===10||a===127||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||
    (a===172&&b>=16&&b<=31)||(a===192&&b===168);
}
function privateIpv6(host){
  const value=host.toLowerCase();
  if(value==='::1'||value==='::')return true;
  const head=value.split(':')[0]||'0';
  const prefix=parseInt(head,16);
  if(Number.isNaN(prefix))return true;
  if(value.startsWith('fe80:'))return true;
  return (prefix&0xfe00)===0xfc00;
}
function bareHost(hostname){
  return String(hostname||'').replace(/^\[|\]$/g,'').toLowerCase();
}
function outcome(origin,kind,officialEligible,testEligible,reason){
  return {origin,kind,officialEligible,testEligible,reason};
}

export function classifyLabelOrigin(value){
  const raw=String(value||'').trim();
  if(!raw)return outcome('','missing',false,false,'未配置公开访问地址');
  let url;
  try{url=new URL(raw);}catch{return outcome('','missing',false,false,'未配置公开访问地址');}
  if(url.username||url.password||url.protocol!=='https:')
    return outcome('','insecure',false,false,'未配置公开访问地址');
  const host=bareHost(url.hostname);
  if(!host||host==='localhost'||host.endsWith('.localhost'))
    return outcome('','private',false,false,'不得使用本机或内网地址生成标签');
  if(/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)){
    const address=ipv4(host);
    if(!address)return outcome('','invalid',false,false,'当前地址不满足正式标签生成条件');
    if(privateIpv4(address))return outcome('','private',false,false,'不得使用本机或内网地址生成标签');
    return outcome(url.origin,'public-ip',false,true,publicIpLabelMessage);
  }
  if(host.includes(':')){
    if(!/^[0-9a-f:]+$/.test(host)||privateIpv6(host))
      return outcome('','private',false,false,'不得使用本机或内网地址生成标签');
    return outcome(url.origin,'public-ip',false,true,publicIpLabelMessage);
  }
  if(!host.includes('.')||/\.(?:local|localhost|test)$/i.test(host))
    return outcome('','invalid',false,false,'当前地址不满足正式标签生成条件');
  return outcome(url.origin,'domain',true,true,'');
}

export function labelOriginConfig(value){
  const row=classifyLabelOrigin(value);
  return {...row,official:row.officialEligible};
}
