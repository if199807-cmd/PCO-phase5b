(function(root){
  'use strict';
  const species=[
    {id:'mouse',name:'老鼠',color:'#0f766e',fields:['老鼠','鼠','鼠类']},
    {id:'fly',name:'苍蝇',color:'#1d4ed8',fields:['苍蝇','蝇']},
    {id:'mosquito',name:'蚊子',color:'#7e22ce',fields:['蚊子','蚊']},
    {id:'roach',name:'蟑螂',color:'#b45309',fields:['蟑螂','蟑']},
    {id:'other',name:'其他虫害',color:'#b91c1c',fields:['绿化飞虫','仓储害虫','卫生性飞虫','其他','数量','果蝇','蛾蚋','蚂蚁','白蚁']}
  ];
  function number(value){
    if(value==null||value===''||typeof value==='boolean'||String(value).trim()==='')return null;
    const result=Number(value);
    return Number.isSafeInteger(result)&&result>=0?result:null;
  }
  function sample(devices,definition,fieldsFor){
    let measured=0,total=0,missing=false;
    const visited=new Set();
    for(const device of devices){
      if(device.sharedFacility&&visited.has(device.sharedFacility))continue;
      if(device.sharedFacility)visited.add(device.sharedFacility);
      const counts=device.counts||{},expected=fieldsFor(device.type).filter(field=>definition.fields.includes(field));
      const actual=definition.fields.filter(field=>Object.hasOwn(counts,field));
      if(!expected.length&&!actual.length)continue;
      if(!['已检查','正常','新增'].includes(device.st)){missing=true;continue;}
      if(definition.id==='other'){
        const fields=expected.length?Array.from(new Set([...expected,...actual])):actual;
        for(const field of fields){
          const value=number(counts[field]);
          if(value===null)missing=true;else{total+=value;measured++;}
        }
      }else{
        // Aliases identify the same insect at a single point and must not be added twice.
        const value=actual.map(field=>number(counts[field])).find(value=>value!==null);
        if(value===undefined)missing=true;else{total+=value;measured++;}
      }
    }
    return measured&&!missing?total:null;
  }
  function build(services,selected,fieldsFor=()=>[]){
    const series=species.filter(item=>selected.includes(item.id));
    const seen=new Set();
    const ordered=[...services].sort((a,b)=>(b.version||0)-(a.version||0)).filter((service,index)=>{
      const key=service.id||service.meta?.orderNo||index;
      if(seen.has(key))return false;
      seen.add(key);return true;
    }).sort((a,b)=>String(a.meta?.date).localeCompare(String(b.meta?.date))||String(a.meta?.orderNo).localeCompare(String(b.meta?.orderNo)));
    return {series,points:ordered.map(service=>({id:service.id,number:service.meta?.workorderNo||service.meta?.orderNo,
      date:service.meta?.date,values:Object.fromEntries(series.map(item=>[item.id,sample(service.devices||[],item,fieldsFor)]))}))};
  }
  function chart(model){
    if(!model.series.length||!model.points.some(point=>Object.values(point.values).some(value=>value!==null)))return '';
    const {series,points}=model,w=730,h=225,margin={left:46,right:20,top:25,bottom:54};
    const canvas=document.createElement('canvas');canvas.width=w*2;canvas.height=h*2;
    const ctx=canvas.getContext('2d');ctx.scale(2,2);ctx.fillStyle='white';ctx.fillRect(0,0,w,h);
    const max=Math.max(1,...points.flatMap(p=>Object.values(p.values).filter(value=>value!==null)));
    const step=Math.max(1,Math.ceil(max/4)),limit=step*4;
    const xs=i=>margin.left+(w-margin.left-margin.right)*(points.length===1?.5:i/(points.length-1));
    const ys=v=>h-margin.bottom-(h-margin.top-margin.bottom)*v/limit;
    ctx.font='11px sans-serif';ctx.strokeStyle='#d5e4ee';ctx.fillStyle='#344d65';ctx.textAlign='right';
    for(let i=0;i<=4;i++){
      const y=ys(i*step);ctx.beginPath();ctx.moveTo(margin.left,y);ctx.lineTo(w-margin.right,y);ctx.stroke();
      ctx.fillText(i*step,margin.left-7,y+4);
    }
    ctx.fillText('数量',margin.left-7,margin.top-10);
    for(const item of series){
      let last=false;ctx.beginPath();ctx.strokeStyle=item.color;ctx.lineWidth=2;
      points.forEach((point,index)=>{
        const value=point.values[item.id];
        if(value===null){last=false;return;}
        if(last)ctx.lineTo(xs(index),ys(value));else ctx.moveTo(xs(index),ys(value));
        last=true;
      });
      ctx.stroke();
      ctx.fillStyle=item.color;
      points.forEach((point,index)=>{
        const value=point.values[item.id];if(value===null)return;
        ctx.beginPath();ctx.arc(xs(index),ys(value),3,0,Math.PI*2);ctx.fill();
      });
    }
    ctx.fillStyle='#344d65';ctx.textAlign='center';
    const skip=Math.max(1,Math.ceil(points.length/8));
    points.forEach((point,index)=>{
      if(index%skip&&index!==points.length-1)return;
      ctx.fillText(String(point.date||'').slice(5),xs(index),h-margin.bottom+16);
    });
    ctx.fillText('实际服务日期 · 每张工单一个点',w/2,h-16);
    return canvas.toDataURL('image/png');
  }
  root.SimaxPestTrend={species,build,chart};
})(typeof window==='undefined'?globalThis:window);
