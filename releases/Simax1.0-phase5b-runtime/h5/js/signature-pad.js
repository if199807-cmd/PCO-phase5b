(function(root){
  'use strict';
  function create(canvas,{canDraw=()=>true,onChange=()=>{}}={}){
    const context=canvas.getContext('2d');
    if(!context) throw new Error('当前浏览器无法使用手写签名');
    const ratio=Math.min(root.devicePixelRatio||1,3);
    canvas.width=640*ratio; canvas.height=200*ratio;
    canvas.style.touchAction='none';
    context.lineWidth=3*ratio; context.lineCap='round'; context.lineJoin='round';
    context.strokeStyle='#12305f';
    let active=null,last=null,distance=0,confirmed=null;
    const point=event=>{
      const rect=canvas.getBoundingClientRect();
      return [(event.clientX-rect.left)*canvas.width/rect.width,(event.clientY-rect.top)*canvas.height/rect.height];
    };
    canvas.addEventListener('pointerdown',event=>{
      if(active!==null||confirmed||!canDraw()||event.button!==0) return;
      event.preventDefault();
      active=event.pointerId; last=point(event);
      canvas.setPointerCapture?.(active);
    });
    canvas.addEventListener('pointermove',event=>{
      if(event.pointerId!==active) return;
      event.preventDefault();
      const next=point(event);
      distance+=Math.hypot(next[0]-last[0],next[1]-last[1])/ratio;
      context.beginPath();context.moveTo(...last);context.lineTo(...next);context.stroke();
      last=next;
    },{passive:false});
    const end=event=>{
      if(active!==event.pointerId) return;
      active=null;onChange();
    };
    for(const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event,end);
    const hasInk=()=>distance>=8;
    return {
      hasInk,
      state:()=>confirmed?'confirmed':hasInk()?'pending':'empty',
      data:()=>confirmed?.data||'',
      confirm(){
        if(!hasInk()||!canDraw()||active!==null) return null;
        if(!confirmed) confirmed={data:canvas.toDataURL('image/png'),at:new Date().toISOString()};
        onChange();return confirmed;
      },
      clear(){
        context.clearRect(0,0,canvas.width,canvas.height);
        active=null;last=null;distance=0;confirmed=null;onChange();
      },
      restore(record){
        if(!record?.data) return;
        const image=new Image();
        confirmed={data:record.data,at:record.at};
        image.onload=()=>{if(confirmed?.data===record.data) context.drawImage(image,0,0,canvas.width,canvas.height);};
        image.src=record.data;onChange();
      }
    };
  }
  function statusText(pad){
    return {empty:'尚未签名',pending:'签名待确认',confirmed:'签名已确认'}[pad?.state()||'empty'];
  }
  root.SignaturePad={create,statusText};
})(window);
