import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fileInfo,operationError} from './backup-manifest.mjs';

const block=512;
function header(name,size,directory){
  const raw=Buffer.from(name);
  const entry=Buffer.alloc(block);
  if(raw.length>100){
    let slash=raw.lastIndexOf(47);
    while(slash>155)slash=raw.lastIndexOf(47,slash-1);
    if(slash<1||raw.length-slash-1>100)throw operationError('附件路径超过 TAR 格式限制：'+name);
    raw.copy(entry,345,0,slash);
    raw.copy(entry,0,slash+1);
  }else raw.copy(entry);
  entry.write(directory?'0000700':'0000600',100);
  entry.write('0000000',108);entry.write('0000000',116);
  if(size<=0o77777777777)entry.write(size.toString(8).padStart(11,'0'),124);
  else{entry[124]=0x80;entry.writeBigUInt64BE(BigInt(size),128);}
  entry.write('00000000000',136);
  entry.fill(32,148,156);entry[156]=directory?53:48;
  entry.write('ustar\0'+'00',257);
  entry.write(entry.reduce((sum,value)=>sum+value,0).toString(8).padStart(6,'0')+'\0 ',148);
  return entry;
}

/** Stream a standard TAR attachment without loading the database or PDFs into memory. */
export async function sendArchive(res,directory,snapshot){
  const entries=[];
  for(const name of snapshot.directories)entries.push({header:header(name,0,true),size:0});
  for(const name of ['manifest.json','checksums.json',...Object.keys(snapshot.sums)]){
    const path=join(directory,name),{size}=await fileInfo(path);
    entries.push({path,header:header(name,size,false),size});
  }
  const padding=size=>(block-size%block)%block;
  const length=entries.reduce((sum,item)=>sum+block+item.size+padding(item.size),2*block);
  res.writeHead(200,{'Content-Type':'application/x-tar','Content-Length':length,'Content-Disposition':'attachment; filename="'+snapshot.manifest.id+'.tar"',
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  await pipeline(Readable.from((async function*(){
    for(const entry of entries){
      yield entry.header;
      if(entry.path)yield* createReadStream(entry.path);
      if(padding(entry.size))yield Buffer.alloc(padding(entry.size));
    }
    yield Buffer.alloc(2*block);
  })()),res);
}
