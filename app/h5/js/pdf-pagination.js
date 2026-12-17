/* A4 document header and table-aware pagination shared by business exports. */
(function () {
  const widthPt=595.28, heightPt=841.89;
  function drawLogo(ctx,pageWidth){
    const unit=pageWidth/800;
    window.PDFBrand?.drawLogoOnCanvas(ctx,40*unit,15*unit,42*unit,31*unit);
  }

// Move a page break above any row, heading or text line it would cut.
function pageEnd(start,limit,blocks,lines){
  let end=limit;
  for(const ranges of [blocks,lines]){
    let crossing;
    while((crossing=ranges.find(([top,bottom])=>top>start && top<end && bottom>end))){
      end=crossing[0];
    }
  }
  return end;
}

function measureLayout(node,scale,bodyHeight){
  const origin=node.getBoundingClientRect().top;
  const bounds=rect=>[Math.floor((rect.top-origin)*scale),Math.ceil((rect.bottom-origin)*scale)];
  const blocks=[],lines=[],tables=[];
  for(const table of node.querySelectorAll('table')){
    const rows=Array.from(table.rows);
    const firstBody=rows.findIndex(row=>!Array.from(row.cells).every(cell=>cell.tagName==='TH'));
    if(firstBody>0){
      const [top,bottom]=bounds(table.getBoundingClientRect());
      const headerBottom=bounds(rows[firstBody-1].getBoundingClientRect())[1];
      const firstBottom=bounds(rows[firstBody].getBoundingClientRect())[1];
      if(headerBottom-top<bodyHeight/3){
        tables.push({top,bottom,headerBottom});
        if(firstBottom-top<=bodyHeight) blocks.push([top,firstBottom]);
      }
    }
  }
  for(const element of node.querySelectorAll('tr,.survey-pdf-heading,.pdf-brand-header,h1,h2,h3,h4,img')){
    const [top,bottom]=bounds(element.getBoundingClientRect());
    const next=element.matches('.survey-pdf-heading,h1,h2,h3,h4') && element.nextElementSibling;
    const end=next ? bounds((next.rows?.[0] || next).getBoundingClientRect())[1] : bottom;
    if(end-top<=bodyHeight) blocks.push([top,end]);
    else if(bottom-top<=bodyHeight) blocks.push([top,bottom]);
  }
  // Long narrative cells can exceed a page. Keep their individual lines intact.
  const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
  const range=document.createRange();
  for(let text=walker.nextNode();text;text=walker.nextNode()){
    if(!text.textContent.trim()) continue;
    range.selectNodeContents(text);
    for(const rect of range.getClientRects()) if(rect.height) lines.push(bounds(rect));
  }
  return {blocks,lines,tables};
}

  async function render(node,{width=800,onclone,pageNumbers=false,strictImages=false}={}){
    if(window.PDFBrand) await window.PDFBrand.ready();
    await Promise.all(Array.from(node.querySelectorAll('img'),img=>img.decode().catch(error=>{if(strictImages)throw error;})));
    if(document.fonts) await document.fonts.ready;
    const scale=2;
    const pageHpx=Math.floor(heightPt*width*scale/widthPt);
    const topMargin=Math.round(64*width*scale/800);
    const bottomMargin=Math.round(44*width*scale/800);
    const bodyHeight=pageHpx-topMargin-bottomMargin;
    const {blocks,lines,tables}=measureLayout(node,scale,bodyHeight);
    const canvas=await html2canvas(node,{scale,backgroundColor:'#fff',logging:false,
      width,windowWidth:width,useCORS:true,onclone});
    if(!canvas.width || !canvas.height) throw new Error('PDF 内容为空');
    const imgs=[],pages=[];
    for(let y=0;y<canvas.height;){
      const table=tables.find(t=>y>=t.headerBottom && y<t.bottom);
      const headerHeight=table ? table.headerBottom-table.top : 0;
      const limit=Math.min(canvas.height,y+bodyHeight-headerHeight);
      const end=limit===canvas.height ? limit : pageEnd(y,limit,blocks,lines);
      if(end<=y)throw new Error('PDF 分页无法继续，请检查过长的表格内容');
      pages.push({y,end,table,headerHeight});y=end;
    }
    for(const [index,{y,end,table,headerHeight}] of pages.entries()){
      const h=end-y;
      const c=document.createElement('canvas');
      c.width=canvas.width; c.height=pageHpx;
      const ctx=c.getContext('2d');
      ctx.fillStyle='#fff'; ctx.fillRect(0,0,c.width,c.height);
      drawLogo(ctx,canvas.width);
      if(headerHeight){
        ctx.drawImage(canvas,0,table.top,canvas.width,headerHeight,0,topMargin,canvas.width,headerHeight);
      }
      ctx.drawImage(canvas,0,y,canvas.width,h,0,topMargin+headerHeight,canvas.width,h);
      if(pageNumbers){
        ctx.fillStyle='#40566b';ctx.textAlign='right';ctx.textBaseline='middle';ctx.font='22px sans-serif';
        ctx.fillText((index+1)+' / '+pages.length,canvas.width-42,pageHpx-bottomMargin/2);
      }
      const k=Math.min(1,1240/c.width);
      let src=c;
      if(k<1){ const t=document.createElement('canvas'); t.width=Math.round(c.width*k); t.height=Math.round(c.height*k);
        t.getContext('2d').drawImage(c,0,0,t.width,t.height); src=t; }
      const blob=await new Promise(r=>src.toBlob(r,'image/jpeg',0.9));
      if(!blob) throw new Error('无法编码 PDF 页面');
      const ab=await blob.arrayBuffer();
      imgs.push({data:new Uint8Array(ab),w:src.width,h:src.height});
    }
    return imgs;
  }
  window.SimaxPDF={render,drawLogo,widthPt,heightPt};
})();
