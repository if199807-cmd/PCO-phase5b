import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {join} from 'node:path';

const dir='docs/report-upgrade/phase4.2/samples';
for(const name of ['专业标准版月报.pdf','整改照片报告.pdf','完整分析版月报.pdf','简明版月报.pdf']){
  const bytes=readFileSync(join(dir,name));
  const raw=bytes.toString('latin1');
  const pages=(raw.match(/\/Type\s*\/Page(?!s)/g)||[]).length;
  let text=raw;
  let at=0;
  while((at=bytes.indexOf(Buffer.from('stream'),at))>=0){
    let start=at+6;
    if(bytes[start]===13)start++;
    if(bytes[start]===10)start++;
    const end=bytes.indexOf(Buffer.from('endstream'),start);
    if(end<0)break;
    try{text+=inflateSync(bytes.subarray(start,end)).toString('latin1');}catch{}
    at=end+9;
  }
  console.log(JSON.stringify({
    name,bytes:bytes.length,pages,
    arc:/\sarc\s/.test(text),
    dct:text.includes('DCTDecode'),
    image:text.includes('/Subtype /Image')||text.includes('/Subtype/Image')
  }));
}
