const userColumns={
  display_name:"TEXT NOT NULL DEFAULT ''",phone:"TEXT NOT NULL DEFAULT ''",department:"TEXT NOT NULL DEFAULT ''",
  position:"TEXT NOT NULL DEFAULT ''",status:"TEXT NOT NULL DEFAULT 'active'",module_permissions:'TEXT',
  action_permissions:'TEXT',must_change_password:'INTEGER NOT NULL DEFAULT 0',created_by:'TEXT',created_at:'TEXT',
  updated_at:'TEXT',reviewed_by:'TEXT',reviewed_at:'TEXT',review_note:"TEXT NOT NULL DEFAULT ''",
  last_login_at:'TEXT',permission_version:'INTEGER NOT NULL DEFAULT 1',application_data:'TEXT',
  source:"TEXT NOT NULL DEFAULT 'existing'",
};

export function applyAccountSchema(db){
  db.exec('BEGIN IMMEDIATE');
  try{
    const existing=new Set(db.prepare('PRAGMA table_info(users)').all().map(column=>column.name));
    if(!existing.size)throw new Error('Existing Simax users table is required');
    for(const [column,definition] of Object.entries(userColumns)){
      if(!existing.has(column))db.exec('ALTER TABLE users ADD COLUMN '+column+' '+definition);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS users_application_phone ON users(tenant,phone,created_at);
      CREATE TABLE IF NOT EXISTS account_history(id INTEGER PRIMARY KEY,tenant TEXT NOT NULL,subject TEXT NOT NULL,
       actor TEXT NOT NULL,event TEXT NOT NULL,at TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS account_history_subject ON account_history(tenant,subject,id);
      CREATE TABLE IF NOT EXISTS account_legacy_review(tenant TEXT NOT NULL,legacy_id TEXT NOT NULL,
       snapshot TEXT NOT NULL,shared_user TEXT,PRIMARY KEY(tenant,legacy_id));
    `);
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
}
