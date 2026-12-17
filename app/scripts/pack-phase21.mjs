import {cpSync,copyFileSync,existsSync,mkdirSync,readdirSync,rmSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readUtf8ZipNames,writeUtf8Zip} from './zip-utf8.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
function copyTree(from,to,skip){
  mkdirSync(to,{recursive:true});
  for(const entry of readdirSync(from,{withFileTypes:true})){
    if(skip(entry.name))continue;
    const src=join(from,entry.name),dest=join(to,entry.name);
    if(entry.isDirectory())copyTree(src,dest,skip);
    else if(!/\.sqlite(-wal|-shm)?$/.test(entry.name))copyFileSync(src,dest);
  }
}
function stage(name,includeTests){
  const dir=join(root,'dist',name);
  rmSync(dir,{recursive:true,force:true});
  mkdirSync(dir,{recursive:true});
  for(const file of ['start.mjs','start-windows.bat','start-shared-windows.bat','env.example']){
    copyFileSync(join(root,file),join(dir,file));
  }
  cpSync(join(root,'h5'),join(dir,'h5'),{recursive:true});
  copyTree(join(root,'shared'),join(dir,'shared'),entry=>!includeTests&&entry==='test');
  if(includeTests)copyTree(join(root,'scripts'),join(dir,'scripts'),()=>false);
  cpSync(join(root,'docs','report-upgrade'),join(dir,'docs','report-upgrade'),{recursive:true});
  return dir;
}
function pack(dir,file,required){
  const zip=join(root,'dist',file);
  if(existsSync(zip))rmSync(zip,{force:true});
  writeUtf8Zip(dir,zip);
  const names=readUtf8ZipNames(zip);
  for(const item of required)if(!names.includes(item))throw new Error(file+' 缺少 '+item);
  console.log(zip);
  console.log(statSync(zip).size+' bytes');
}
const source=stage('Simax1.0-phase2.1-source',true);
const runtime=stage('Simax1.0-phase2.1-runtime',false);
pack(source,'Simax1.0-phase2.1-source.zip',[
  'shared/monitoring-stats.mjs','shared/test/phase21-monitoring.test.mjs','scripts/phase21-accept.mjs','h5/PCO虫害监测分析.html',
  'docs/report-upgrade/phase2.1/09-acceptance-summary.md',
]);
pack(runtime,'Simax1.0-phase2.1-runtime.zip',[
  'shared/monitoring-stats.mjs','h5/PCO虫害监测分析.html','h5/js/shared-inspection.js',
]);
const runtimeNames=readUtf8ZipNames(join(root,'dist','Simax1.0-phase2.1-runtime.zip'));
if(runtimeNames.some(name=>name.startsWith('shared/test/')))throw new Error('运行包不应包含测试');
