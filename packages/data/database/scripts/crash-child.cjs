const Database = require('better-sqlite3');

const projectPath = process.argv[2];
if (!projectPath) process.exit(2);

const db = new Database(projectPath, { timeout: 5000 });
db.exec('BEGIN IMMEDIATE');
db.prepare(`
  INSERT INTO ax_poc_records (id, kind, payload_json, created_at, payload_schema_version)
  VALUES (?, ?, ?, ?, ?)
`).run('uncommitted-crash-record', 'crash-fixture', '{}', new Date().toISOString(), '1');
process.exit(17);
