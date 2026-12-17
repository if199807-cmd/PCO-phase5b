(function(root){
  'use strict';
  function prepare(canvas){
    const width=canvas.clientWidth||720;
    const height=canvas.clientHeight||280;
    canvas.width=width*2;canvas.height=height*2;
    const ctx=canvas.getContext('2d');
    ctx.setTransform(2,0,0,2,0,0);
    ctx.clearRect(0,0,width,height);
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);
    return {ctx,width,height};
  }
  function finite(values){
    return values.filter(value=>value!=null&&Number.isFinite(value));
  }
  function lineChart(canvas,model){
    const {ctx,width,height}=prepare(canvas);
    const margin={left:48,right:16,top:28,bottom:42};
    const labels=model.labels||[];
    const series=model.series||[];
    ctx.fillStyle='#14324f';ctx.font='13px sans-serif';ctx.textAlign='left';
    ctx.fillText(model.title||'',12,18);
    const max=Math.max(1,...series.flatMap(item=>finite(item.values)));
    const x=index=>labels.length<=1?margin.left+(width-margin.left-margin.right)/2:margin.left+(width-margin.left-margin.right)*index/(labels.length-1);
    const y=value=>height-margin.bottom-(height-margin.top-margin.bottom)*value/max;
    ctx.strokeStyle='#d5e4ee';ctx.fillStyle='#5b7286';ctx.font='11px sans-serif';ctx.textAlign='right';
    ctx.beginPath();ctx.moveTo(margin.left,margin.top);ctx.lineTo(margin.left,height-margin.bottom);ctx.lineTo(width-margin.right,height-margin.bottom);ctx.stroke();
    ctx.fillText(String(max),margin.left-6,margin.top+4);
    ctx.fillText('0',margin.left-6,height-margin.bottom);
    series.forEach(item=>{
      ctx.beginPath();ctx.strokeStyle=item.color||'#1d4ed8';ctx.lineWidth=2;
      let open=false;
      item.values.forEach((value,index)=>{
        if(value==null||!Number.isFinite(value)){open=false;return;}
        if(open)ctx.lineTo(x(index),y(value));else ctx.moveTo(x(index),y(value));
        open=true;
      });
      ctx.stroke();
      ctx.fillStyle=item.color||'#1d4ed8';
      item.values.forEach((value,index)=>{
        if(value==null||!Number.isFinite(value))return;
        ctx.beginPath();ctx.arc(x(index),y(value),3,0,Math.PI*2);ctx.fill();
      });
    });
    ctx.fillStyle='#34506a';ctx.textAlign='center';
    labels.forEach((label,index)=>{
      if(labels.length>8&&index%Math.ceil(labels.length/8)&&index!==labels.length-1)return;
      ctx.fillText(String(label),x(index),height-22);
    });
    ctx.textAlign='left';ctx.fillText(model.note||'',margin.left,height-6);
  }
  function barChart(canvas,model){
    const {ctx,width,height}=prepare(canvas);
    const margin={left:48,right:16,top:28,bottom:46};
    const labels=model.labels||[];
    const values=model.values||[];
    ctx.fillStyle='#14324f';ctx.font='13px sans-serif';ctx.fillText(model.title||'',12,18);
    const max=Math.max(1,...finite(values));
    const gap=8;
    const inner=width-margin.left-margin.right;
    const bar=Math.max(8,(inner-(labels.length-1)*gap)/Math.max(1,labels.length));
    ctx.strokeStyle='#d5e4ee';ctx.beginPath();ctx.moveTo(margin.left,margin.top);ctx.lineTo(margin.left,height-margin.bottom);ctx.lineTo(width-margin.right,height-margin.bottom);ctx.stroke();
    values.forEach((value,index)=>{
      const left=margin.left+index*(bar+gap);
      if(value==null||!Number.isFinite(value)){
        ctx.fillStyle='#94a3b8';ctx.font='11px sans-serif';ctx.textAlign='center';
        ctx.fillText('无',left+bar/2,height-margin.bottom-8);
      }else{
        const h=(height-margin.top-margin.bottom)*value/max;
        ctx.fillStyle=model.color||'#0f766e';
        ctx.fillRect(left,height-margin.bottom-h,bar,h);
      }
      ctx.fillStyle='#34506a';ctx.font='11px sans-serif';ctx.textAlign='center';
      ctx.fillText(String(labels[index]||''),left+bar/2,height-28);
    });
    ctx.textAlign='left';ctx.fillText(model.note||'',margin.left,height-6);
  }
  function pieChart(canvas,model){
    const {ctx,width,height}=prepare(canvas);
    ctx.fillStyle='#14324f';ctx.font='13px sans-serif';ctx.fillText(model.title||'',12,18);
    const slices=(model.slices||[]).filter(item=>item.value>0);
    const total=slices.reduce((sum,item)=>sum+item.value,0);
    const cx=150,cy=150,radius=78;
    if(!total){
      ctx.fillStyle='#64748b';ctx.fillText('暂无分布数据',40,150);
      return;
    }
    let angle=-Math.PI/2;
    slices.forEach(item=>{
      const next=angle+item.value/total*Math.PI*2;
      ctx.beginPath();ctx.moveTo(cx,cy);ctx.arc(cx,cy,radius,angle,next);ctx.closePath();
      ctx.fillStyle=item.color;ctx.fill();
      angle=next;
    });
    ctx.fillStyle='#14324f';ctx.font='12px sans-serif';ctx.textAlign='left';
    slices.forEach((item,index)=>ctx.fillText(item.name+' '+item.value,290,70+index*22));
  }
  root.SimaxMonitoringChart={lineChart,barChart,pieChart};
})(typeof window==='undefined'?globalThis:window);
