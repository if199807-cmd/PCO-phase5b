import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,cp} from 'node:fs/promises';
import {resolve,relative,isAbsolute,sep} from 'node:path';
import {applyAccountSchema} from './account-schema.mjs';

const [mode,source,destination]=process.argv.slice(2);
if(!['check','apply'].includes(mode)||!source||mode==='apply'&&!destination){
  throw new Error('Usage: node shared/migrate-accounts.mjs check DATA_DIR | apply DATA_DIR NEW_BACKUP_DIR');
}
const root=resolve(source),output=destination&&resolve(destination);
const rel=output&&relative(root,output);
if(output&&(!rel||rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel)))throw new Error('Backup directory must be outside DATA_DIR');
const db=new DatabaseSync(resolve(root,'simax.sqlite'),{readOnly:mode==='check'});
try{
  db.exec('PRAGMA busy_timeout=5000');
  const inventory=()=>({
    users:db.prepare('SELECT tenant,role,count(*) AS total FROM users GROUP BY tenant,role ORDER BY tenant,role').all(),
    records:db.prepare('SELECT kind,count(*) AS total FROM entities GROUP BY kind ORDER BY kind').all(),
    inspections:db.prepare('SELECT count(*) AS total FROM inspections').get().total,
  });
  const before=inventory();
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)
    throw new Error('SQLite integrity or foreign key check failed');
  if(mode==='apply'){
    await mkdir(output,{recursive:false});
    await backup(db,resolve(output,'simax.sqlite'));
    await cp(resolve(root,'files'),resolve(output,'files'),{recursive:true,errorOnExist:true});
    applyAccountSchema(db);
    if(JSON.stringify(inventory())!==JSON.stringify(before))throw new Error('Record counts changed, restore from '+output);
  }
  console.log(JSON.stringify({backup:output,...before},null,2));
}finally{db.close();}
