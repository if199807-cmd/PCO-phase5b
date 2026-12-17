(function(root){
  'use strict';
  const defaults={w:297,h:210,labelW:65,labelH:180,gap:3,columns:4,scale:12};
  const mm=72/25.4;
  const logoUrl='assets/xico-print-logo.png';
  async function image(url){
    const img=new Image();img.src=url;
    try{await img.decode();}catch{throw new Error('标签底图加载失败');}
    return img;
  }
  function qrCanvas(ctx,text,cx,cy,side){
    const qr=qrcode(0,'M');
    qr.addData(text);qr.make();
    const n=qr.getModuleCount(),cell=side/n;
    const x=cx-side/2,y=cy-side/2;
    const columns=Array.from({length:n+1},(_,i)=>Math.round(x+i*cell));
    const rows=Array.from({length:n+1},(_,i)=>Math.round(y+i*cell));
    // Four clear modules surround the QR even when its data changes the grid size.
    ctx.fillStyle='white';
    ctx.fillRect(Math.floor(x-4*cell),Math.floor(y-4*cell),Math.ceil(side+8*cell)+1,Math.ceil(side+8*cell)+1);
    ctx.fillStyle='#000';
    for(let row=0;row<n;row++){
      for(let column=0;column<n;column++){
        if(qr.isDark(row,column)){
          ctx.fillRect(columns[column],rows[row],columns[column+1]-columns[column],rows[row+1]-rows[row]);
        }
      }
    }
  }
  function label(ctx,template,logo,facility,url,x,y,test,size){
    const px=value=>value*size.scale;
    ctx.save();
    const originX=x,originY=y;
    ctx.translate(x,y);
    ctx.scale(size.labelW/defaults.labelW,size.labelH/defaults.labelH);
    x=0;y=0;
    const cx=x+px(defaults.labelW/2);
    const text=(value,at,fontSize,color,maxWidth=55)=>{
      ctx.fillStyle=color;
      ctx.font=`400 ${px(fontSize)}px "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif`;
      ctx.textAlign='center';
      ctx.fillText(value,cx,y+px(at),px(maxWidth));
    };
    // The fixed artwork is cropped from the approved reference PDF.
    // The original example QR, code and name are removed from the image.
    ctx.drawImage(template,x,y,px(defaults.labelW),px(defaults.labelH));

    text(facility.code||facility.name||facility.id,113.3,5.1,'#171717');
    text(facility.type||facility.name||'设施',121.1,4.1,'#606060');
    ctx.restore();
    const sx=size.labelW/defaults.labelW,sy=size.labelH/defaults.labelH;
    const centerX=px(size.labelW/2),centerY=px(20.5*sy);
    ctx.save();
    ctx.translate(originX,originY);
    ctx.fillStyle='#fff';
    ctx.fillRect(px(13*sx),px(6*sy),px(39*sx),px(28*sy));
    const logoScale=Math.min(px(38*sx)/logo.naturalWidth,px(29*sy)/logo.naturalHeight);
    const logoW=logo.naturalWidth*logoScale,logoH=logo.naturalHeight*logoScale;
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(logo,centerX-logoW/2,centerY-logoH/2,logoW,logoH);
    qrCanvas(ctx,url,centerX,px(90*sy),px(24.2*Math.min(sx,sy)));
    if(test){
      const bannerH=px(5*sy),bannerY=px(71*sy);
      ctx.fillStyle='#c2410c';
      ctx.fillRect(px(4*sx),bannerY,px((defaults.labelW-8)*sx),bannerH);
      ctx.fillStyle='#fff';
      ctx.font=`700 ${px(3.6*Math.min(sx,sy))}px "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif`;
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.fillText('测试标签',px(defaults.labelW/2*sx),bannerY+bannerH/2,px((defaults.labelW-12)*sx));
    }
    ctx.restore();
  }
  const publicIpMessage='当前使用HTTPS公网IP测试环境，请切换至测试标签模式。正式标签需配置稳定的HTTPS域名。';
  function privateHost(host){
    if(host==='localhost'||host.endsWith('.localhost'))return true;
    const parts=/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if(!parts)return host==='::1'||host==='::'||host.startsWith('fe80:');
    const numbers=parts.slice(1).map(Number);
    if(numbers.some(part=>part>255))return true;
    const [a,b]=numbers;
    return a===0||a===10||a===127||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
  }
  function described(config={}){
    if(typeof config.officialEligible==='boolean'){
      return {origin:config.origin||'',kind:config.kind||'',officialEligible:!!config.officialEligible,
        testEligible:!!config.testEligible,reason:config.reason||''};
    }
    const raw=config.origin||'';
    if(!raw)return {origin:'',kind:'missing',officialEligible:false,testEligible:false,reason:'未配置公开访问地址'};
    let url;
    try{url=new URL(raw);}catch{return {origin:'',kind:'missing',officialEligible:false,testEligible:false,reason:'未配置公开访问地址'};}
    const host=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
    if(url.protocol==='https:'&&/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)&&!privateHost(host))
      return {origin:url.origin,kind:'public-ip',officialEligible:false,testEligible:true,reason:publicIpMessage};
    if(config.official&&url.protocol==='https:'&&host.includes('.')&&!privateHost(host))
      return {origin:url.origin,kind:'domain',officialEligible:true,testEligible:true,reason:''};
    return {origin:'',kind:'missing',officialEligible:false,testEligible:false,reason:'未配置公开访问地址'};
  }
  async function open(facilities,config={},options={}){
    const {mount,onOutput,onProgress,mode='test',...layout}=options;
    const report=text=>{if(onProgress)onProgress(text);};
    if(typeof qrcode!=='function')throw new Error('二维码组件加载失败');
    const size={...defaults,...layout};
    if(!Number.isInteger(size.columns)||size.columns<1||size.columns>4||
      ![size.labelW,size.labelH,size.gap].every(Number.isFinite)||
      size.labelW<46||size.labelW>150||size.labelH<120||size.labelH>190||size.gap<0||size.gap>15||
      size.labelW*size.columns+size.gap*(size.columns-1)>287)throw new Error('标签尺寸、列数或间距超出 A4 可打印范围');

    const wanted=Array.isArray(facilities)?facilities:[];
    if(!wanted.length||wanted.some(item=>!item?.qrToken))throw new Error('设施Token缺失');
    const selected=wanted.filter(item=>item.qrToken);
    const info=described(config);
    const official=mode==='official';
    if(official&&!info.officialEligible)
      throw new Error(info.kind==='public-ip'?info.reason:(info.reason||'当前地址不满足正式标签生成条件'));
    if(!official&&!info.testEligible)throw new Error(info.reason||'未配置公开访问地址');
    const origin=new URL(info.origin);
    if(origin.protocol!=='https:'||privateHost(origin.hostname.replace(/^\[|\]$/g,'').toLowerCase()))
      throw new Error(official?'当前地址不满足正式标签生成条件':'未配置公开访问地址');
    report('正在加载标签底图…');
    const [template,logo]=await Promise.all([image('assets/facility-label-template.png'),image(logoUrl)]);
    const total=Math.ceil(selected.length/size.columns);
    function page(index,scale=size.scale){
      const canvas=document.createElement('canvas');
      canvas.width=size.w*scale;canvas.height=size.h*scale;
      const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
      const start=(size.w-(size.labelW*size.columns+size.gap*(size.columns-1)))/2;
      selected.slice(index*size.columns,(index+1)*size.columns).forEach((facility,column)=>{
        const url=new URL('PCO共享巡查.html',origin.origin+'/');
        url.searchParams.set('facility',facility.qrToken);
        label(ctx,template,logo,facility,url.href,(start+column*(size.labelW+size.gap))*scale,
          (size.h-size.labelH)/2*scale,!official,{...size,scale});
      });
      return canvas;
    }
    const dialog=document.createElement(mount?'section':'dialog');
    dialog.className='simax-label-dialog';
    dialog.innerHTML='<header><h2>二维码标签预览</h2><button aria-label="关闭">×</button></header><div class="simax-label-actions"><button>上一页</button><span role="status"></span><button>下一页</button><button>缩小</button><button>放大</button><button>适应页面</button><button>打印</button><button>下载 PDF</button></div><div class="simax-label-preview"></div>';
    let current=0,zoom=1;
    const [close,previous,next,smaller,larger,fit,print,save]=dialog.querySelectorAll('button');
    const preview=dialog.querySelector('.simax-label-preview');
    function render(){
      report('正在生成第 '+(current+1)+' / '+total+' 页…');
      const canvas=page(current);
      canvas.style.width=zoom*100+'%';preview.replaceChildren(canvas);
      ['previous','next'].forEach((_,i)=>[previous,next][i].disabled=i?current===total-1:current===0);
      dialog.querySelector('[role=status]').textContent=(current+1)+' / '+total+' 页 · '+selected.length+' 枚'+(official?'':' · 测试标签');
    }
    async function createPDF(openForPrinting){
      save.disabled=print.disabled=true;
      try{
        const images=[];
        for(let i=0;i<total;i++){
          report('正在导出 PDF '+(i+1)+' / '+total+' 页…');
          const canvas=page(i,16);
          const data=Uint8Array.from(atob(canvas.toDataURL('image/jpeg',.99).split(',')[1]),character=>character.charCodeAt(0));
          images.push({data,w:canvas.width,h:canvas.height});
        }
        const pdf=new Blob([SimaxImagePDF.assemblePDF(images,size.w*mm,size.h*mm)],{type:'application/pdf'});
        if(onOutput)await onOutput(selected);
        const url=URL.createObjectURL(pdf),link=document.createElement('a');
        link.href=url;
        if(openForPrinting){link.target='_blank';link.rel='noopener';}
        else link.download='Simax_'+(official?'正式':'测试')+'_设施标签_'+selected.length+'.pdf';
        link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
      } finally{save.disabled=print.disabled=false;}
    }
    close.onclick=()=>mount?dialog.remove():dialog.close();
    fit.onclick=()=>{zoom=1;render();};
    previous.onclick=()=>{current--;render();};next.onclick=()=>{current++;render();};
    smaller.onclick=()=>{zoom=Math.max(.5,zoom-.2);render();};larger.onclick=()=>{zoom=Math.min(2,zoom+.2);render();};
    save.onclick=()=>createPDF(false).catch(error=>alert(error.message));
    print.onclick=()=>createPDF(true).catch(error=>alert(error.message));
    dialog.onclose=()=>dialog.remove();
    if(mount){mount.replaceChildren(dialog);render();}
    else{document.body.append(dialog);render();dialog.showModal();}
  }
  root.SimaxFacilityLabels={logoUrl,open,described};
})(window);
