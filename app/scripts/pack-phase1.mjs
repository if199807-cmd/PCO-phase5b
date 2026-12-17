import {cpSync,copyFileSync,existsSync,mkdirSync,readdirSync,rmSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readUtf8ZipNames,writeUtf8Zip} from './zip-utf8.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const staging=join(root,'dist','Simax1.0-phase1');
rmSync(staging,{recursive:true,force:true});
mkdirSync(staging,{recursive:true});
for(const file of ['start.mjs','start-windows.bat','start-shared-windows.bat','env.example']){
  copyFileSync(join(root,file),join(staging,file));
}
cpSync(join(root,'h5'),join(staging,'h5'),{recursive:true});
function copyShared(from,to){
  mkdirSync(to,{recursive:true});
  for(const entry of readdirSync(from,{withFileTypes:true})){
    if(entry.name==='test') continue;
    const src=join(from,entry.name),dest=join(to,entry.name);
    if(entry.isDirectory()) copyShared(src,dest);
    else if(!/\.sqlite(-wal|-shm)?$/.test(entry.name)) copyFileSync(src,dest);
  }
}
copyShared(join(root,'shared'),join(staging,'shared'));
cpSync(join(root,'docs','report-upgrade'),join(staging,'docs','report-upgrade'),{recursive:true});
const zip=join(root,'dist','Simax1.0-phase1-release.zip');
if(existsSync(zip)) rmSync(zip,{force:true});
writeUtf8Zip(staging,zip);
const names=readUtf8ZipNames(zip);
for(const required of ['h5/js/defense-line.js','shared/inspection-context.mjs','shared/monitoring-rules.mjs','shared/backend.mjs','docs/report-upgrade/phase0/11-statistics-confirmation.md','docs/report-upgrade/phase1/08-phase1-summary.md']){
  if(!names.includes(required)) throw new Error('压缩包缺少 '+required);
}
console.log(zip);
console.log(statSync(zip).size+' bytes');
