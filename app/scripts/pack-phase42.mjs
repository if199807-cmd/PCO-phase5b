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
  for(const file of ['start.mjs','start-windows.bat','start-shared-windows.bat','env.example','package.json','package-lock.json']){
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
  if(names.some(name=>name.startsWith('node_modules/')||name.includes('simax.sqlite')))throw new Error(file+' 包含了依赖或数据库');
  console.log(zip);
  console.log(names.length+' files');
  console.log(statSync(zip).size+' bytes');
}
const source=stage('Simax1.0-phase42-source',true);
const runtime=stage('Simax1.0-phase42-runtime',false);
pack(source,'Simax1.0-phase42-source.zip',[
  'shared/service-report.mjs','shared/report-document.mjs','shared/report-charts.mjs','shared/pdf-report.mjs',
  'shared/test/phase42-reports.test.mjs','shared/test/phase41-reports.test.mjs','h5/PCO专业服务报告.html',
  'docs/report-upgrade/phase4.2/13-阶段4.2验收报告.md',
  'docs/report-upgrade/phase4.2/evidence/node-test-output.txt',
  'docs/report-upgrade/phase4.2/samples/简明版月报.pdf',
  'docs/report-upgrade/phase4.2/samples/专业标准版月报.pdf',
  'docs/report-upgrade/phase4.2/samples/完整分析版月报.pdf',
  'docs/report-upgrade/phase4.2/samples/季报-2026-Q4.pdf',
  'docs/report-upgrade/phase4.2/samples/年报-2026.pdf',
  'docs/report-upgrade/phase4.2/samples/多设备独立分析.pdf',
  'docs/report-upgrade/phase4.2/samples/整改照片报告.pdf',
]);
pack(runtime,'Simax1.0-phase42-runtime.zip',[
  'shared/service-report.mjs','shared/report-document.mjs','shared/pdf-report.mjs','shared/mail-service.mjs',
  'h5/PCO专业服务报告.html','package.json','package-lock.json','env.example',
  'docs/report-upgrade/phase4.2/13-阶段4.2验收报告.md',
]);
const runtimeNames=readUtf8ZipNames(join(root,'dist','Simax1.0-phase42-runtime.zip'));
if(runtimeNames.some(name=>name.startsWith('shared/test/')))throw new Error('运行包不应包含测试');
if(!existsSync(join(root,'dist','Simax1.0-phase41-source.zip')))throw new Error('阶段4.1源码包被移走了');
