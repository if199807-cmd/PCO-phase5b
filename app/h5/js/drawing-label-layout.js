(function(root){
  'use strict';
  const directions=[[0,-1],[1,-1],[1,0],[0,1],[-1,0],[-1,-1],[1,1],[-1,1]];
  const rect=(x,y,w,h)=>({x,y,w,h});
  const intersects=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
  function place(points,bounds,obstacles=[],showSymbols=true){
    const cellSize=48,grid=new Map(),placed=[],unplaced=[];
    function cells(box){
      const keys=[];
      for(let x=Math.floor(box.x/cellSize);x<=Math.floor((box.x+box.w)/cellSize);x++){
        for(let y=Math.floor(box.y/cellSize);y<=Math.floor((box.y+box.h)/cellSize);y++)keys.push(x+','+y);
      }
      return keys;
    }
    function reserve(box){
      for(const key of cells(box)){
        if(!grid.has(key))grid.set(key,[]);
        grid.get(key).push(box);
      }
    }
    function fits(box){
      return box.x>=bounds.x&&box.y>=bounds.y&&box.x+box.w<=bounds.x+bounds.w&&box.y+box.h<=bounds.y+bounds.h&&
        cells(box).every(key=>!(grid.get(key)||[]).some(other=>intersects(box,other)));
    }
    for(const obstacle of obstacles)reserve(obstacle);
    for(const point of points){
      if(!showSymbols&&point.r===0)continue;
      const r=showSymbols?point.r:0.5;
      reserve(rect(point.x-r,point.y-r,2*r,2*r));
    }
    const ordered=[...points].sort((a,b)=>a.y-b.y||a.x-b.x||String(a.code).localeCompare(String(b.code)));
    for(const point of ordered){
      const w=point.w+10,h=point.h+6;
      const r=showSymbols?point.r:0;
      let found;
      for(let extra=0;extra<=168&&!found;extra+=12){
        for(const [dx,dy] of directions){
          const x=point.x+dx*(r+5+w/2+extra);
          const y=point.y+dy*(r+5+h/2+extra);
          const box=rect(x-w/2,y-h/2,w,h);
          if(fits(box)){found={...point,box,leader:extra>0};break;}
        }
      }
      if(!found){
        // An orderly margin position also works when the nearby area is full.
        const xs=[bounds.x+2,bounds.x+bounds.w-w-2];
        for(const x of xs){
          if(found)break;
          for(let y=bounds.y+2;y+h<=bounds.y+bounds.h;y+=h+2){
            const box=rect(x,y,w,h);
            if(fits(box)){found={...point,box,leader:true};break;}
          }
        }
      }
      if(found){reserve(found.box);placed.push(found);}else unplaced.push(point);
    }
    return {placed,unplaced};
  }
  root.SimaxDrawingLabelLayout={place};
})(typeof window==='undefined'?globalThis:window);
