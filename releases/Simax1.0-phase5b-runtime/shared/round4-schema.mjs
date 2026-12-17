export function applyRound4Schema(db){
  const files=new Set(db.prepare('PRAGMA table_info(files)').all().map(column=>column.name));
  if(files.size&&!files.has('binding'))db.exec("ALTER TABLE files ADD COLUMN binding TEXT NOT NULL DEFAULT 'bound'");
  db.exec(`
    CREATE INDEX IF NOT EXISTS tasks_by_facility ON tasks(tenant,facility,workorder);
    CREATE INDEX IF NOT EXISTS facilities_by_drawing ON entities(tenant,json_extract(data,'$.drawingId')) WHERE kind='facilities';
    CREATE TABLE IF NOT EXISTS drawing_deletions(tenant TEXT NOT NULL,drawing TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(tenant,drawing));
    CREATE TABLE IF NOT EXISTS drawing_file_cleanup(id TEXT PRIMARY KEY);
  `);
}
