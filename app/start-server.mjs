// Existing Linux installation only. Never bootstrap an empty site on a path error.
import {statSync,accessSync,constants} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {systemVersion} from './shared/backup-manifest.mjs';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const env=process.env;
env.SIMAX_HOST='127.0.0.1';
env.SIMAX_PORT ||= '31879';
env.SIMAX_DATA_DIR=resolve(env.SIMAX_DATA_DIR||'../data');
env.SIMAX_BACKUP_DIR=resolve(env.SIMAX_BACKUP_DIR||'../backups');
env.SIMAX_SECURE_COOKIE='1';
env.SIMAX_MAIL_MODE ||= 'mock';
env.TZ ||= 'Asia/Shanghai';
const origin=new URL(env.SIMAX_PUBLIC_ORIGIN||'https://invalid.local');
if(!env.SIMAX_PUBLIC_ORIGIN || origin.protocol!=='https:' || origin.origin!==env.SIMAX_PUBLIC_ORIGIN){
  throw Error('请设置 SIMAX_PUBLIC_ORIGIN 为实际 HTTPS 地址，不带路径和结尾斜杠');
}
env.SIMAX_ALLOWED_HOSTS ||= '127.0.0.1:'+env.SIMAX_PORT+',localhost:'+env.SIMAX_PORT+','+origin.host;
const db=join(env.SIMAX_DATA_DIR,'simax.sqlite');
const files=join(env.SIMAX_DATA_DIR,'files');
if(!statSync(db).isFile()||statSync(db).size<100||!statSync(files).isDirectory()){
  throw Error('历史数据库或附件目录异常，请先检查部署路径');
}
for(const path of [db,files,env.SIMAX_DATA_DIR])accessSync(path,constants.R_OK|constants.W_OK);
console.log(systemVersion);
await import('./start.mjs');
