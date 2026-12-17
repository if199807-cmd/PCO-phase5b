import {DatabaseSync,backup} from 'node:sqlite';
import {join} from 'node:path';
import {applyAccountSchema} from './account-schema.mjs';
import {applyRound4Schema} from './round4-schema.mjs';

function initialize(db){
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, tenant TEXT NOT NULL, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL, customers TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expiry INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS entities(tenant TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, customer TEXT NOT NULL, version INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(tenant,kind,id));
    CREATE INDEX IF NOT EXISTS entities_customer ON entities(tenant,kind,customer);
    CREATE TABLE IF NOT EXISTS tasks(tenant TEXT NOT NULL, workorder TEXT NOT NULL, facility TEXT NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(tenant,workorder,facility));
    CREATE TABLE IF NOT EXISTS task_batches(tenant TEXT NOT NULL, workorder TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(tenant,workorder));
    CREATE TABLE IF NOT EXISTS inspections(tenant TEXT NOT NULL, workorder TEXT NOT NULL, facility TEXT NOT NULL, version INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(tenant,workorder,facility), FOREIGN KEY(tenant,workorder,facility) REFERENCES tasks(tenant,workorder,facility));
    CREATE TABLE IF NOT EXISTS revisions(tenant TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, version INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(tenant,kind,object,version));
    CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, tenant TEXT NOT NULL, customer TEXT NOT NULL, owner TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL, digest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS requests(tenant TEXT NOT NULL, actor TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(tenant,actor,key));`);
}
function migrate(db){
  applyRound4Schema(db);
  applyAccountSchema(db);
}

/** DatabaseProvider for a company backed by its existing SQLite file. */
export function createSQLiteDatabaseProvider(tenantContext,dataRoot){
  const path=join(dataRoot,'simax.sqlite');
  return Object.freeze({
    tenantContext,initialize,migrate,
    open(){
      const db=new DatabaseSync(path);
      try{
        initialize(db);
        migrate(db);
        return db;
      }catch(error){db.close();throw error;}
    },
    close(db){db.close();},
    snapshot(db,destination){return backup(db,destination);},
  });
}
