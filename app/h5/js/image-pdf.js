/* PDF assembly shared by the drawing label preview. */
(function(root){
function assemblePDF(imgs,pw,ph){
  const parts=[]; let pos=0;
  const add=u8=>{parts.push(u8);pos+=u8.length;};
  const addS=s=>{const b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i)&0xff;add(b);};
  const N=imgs.length,offs=[];
  addS('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  offs[1]=pos; addS('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offs[2]=pos;
  const kids=imgs.map((_,i)=>`${3+i*3} 0 R`).join(' ');
  addS(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${N} >>\nendobj\n`);
  imgs.forEach((im,i)=>{
    const pn=3+i*3,cn=4+i*3,ino=5+i*3;
    offs[pn]=pos;
    addS(`${pn} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im0 ${ino} 0 R >> >> /Contents ${cn} 0 R >>\nendobj\n`);
    const cs=`q\n${pw.toFixed(2)} 0 0 ${ph.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    offs[cn]=pos; addS(`${cn} 0 obj\n<< /Length ${cs.length} >>\nstream\n${cs}endstream\nendobj\n`);
    offs[ino]=pos;
    addS(`${ino} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n`);
    add(im.data);
    addS('\nendstream\nendobj\n');
  });
  const xref=pos,total=2+N*3;
  addS(`xref\n0 ${total+1}\n0000000000 65535 f \n`);
  for(let n=1;n<=total;n++) addS(String(offs[n]).padStart(10,'0')+' 00000 n \n');
  addS(`trailer\n<< /Size ${total+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const len=parts.reduce((a,p)=>a+p.length,0);
  const out=new Uint8Array(len); let o=0;
  parts.forEach(p=>{out.set(p,o);o+=p.length;});
  return out;
}
root.SimaxImagePDF={assemblePDF};
})(window);
