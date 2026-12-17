import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,cp} from 'node:fs/promises';
import {resolve,relative,isAbsolute,sep} from 'node:path';
import {applyRound4Schema} from './round4-schema.mjs';

const [action,source,backupDirectory]=process.argv.slice(2);
if(!['check','apply'].includes(action)||!source||(action==='apply'&&!backupDirectory)){
  throw new Error('Usage: node shared/migrate-stage5-round4.mjs check DATA_DIR | apply DATA_DIR NEW_BACKUP_DIR');
}
const root=resolve(source),path=resolve(root,'simax.sqlite');
const db=new DatabaseSync(path,{readOnly:action==='check'});
function inventory(){
  const integrity=db.prepare('PRAGMA integrity_check').all();
  if(integrity.length!==1||integrity[0].integrity_check!=='ok')throw new Error('SQLite integrity check failed');
  const foreignKeys=db.prepare('PRAGMA foreign_key_check').all();
  if(foreignKeys.length)throw new Error('Foreign key check failed. Review the database before migration.');
  return {
    entities:db.prepare('SELECT kind,count(*) AS total FROM entities GROUP BY kind ORDER BY kind').all(),
    history:db.prepare('SELECT kind,count(*) AS total FROM revisions GROUP BY kind ORDER BY kind').all(),
    tasks:db.prepare('SELECT count(*) AS total FROM tasks').get().total,
    inspections:db.prepare('SELECT count(*) AS total FROM inspections').get().total,
    files:db.prepare('SELECT count(*) AS total FROM files').get().total,
    duplicatePointKeys:db.prepare(`SELECT count(*) AS total FROM (
      SELECT tenant,json_extract(data,'$.drawingId'),json_extract(data,'$.pointId') FROM entities
      WHERE kind='facilities' AND json_extract(data,'$.drawingId') IS NOT NULL AND json_extract(data,'$.pointId') IS NOT NULL
      GROUP BY 1,2,3 HAVING count(*)>1)`).get().total,
    baitUnitUnknown:db.prepare(`SELECT count(*) AS total FROM inspections
      WHERE json_type(data,'$.materials.bait') IS NOT NULL AND coalesce(json_extract(data,'$.materialUnits.bait'),'')<>'g'`).get().total
  };
}
try{
  db.exec('PRAGMA busy_timeout=5000');
  const before=inventory();
  if(action==='apply'){
    const destination=resolve(backupDirectory),inside=relative(root,destination);
    if(!inside||(inside!=='..'&&!inside.startsWith('..'+sep)&&!isAbsolute(inside)))throw new Error('Backup must be outside the live data directory');
    await mkdir(destination,{recursive:false});
    await backup(db,resolve(destination,'simax.sqlite'));
    await cp(resolve(root,'files'),resolve(destination,'files'),{recursive:true,errorOnExist:true});
    db.exec('BEGIN IMMEDIATE');
    try{
      applyRound4Schema(db);
      if(JSON.stringify(before)!==JSON.stringify(inventory()))throw new Error('Business record counts changed');
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    console.log('Backup: '+destination);
  }
  console.log(JSON.stringify(before,null,2));
}finally{
  db.close();
}
