const Database = require('better-sqlite3');

const projectPath = process.argv[2];
if (!projectPath) process.exit(2);

const db = new Database(projectPath, { timeout: 5000 });
db.exec('BEGIN IMMEDIATE');
db.prepare('INSERT INTO ax_storage_metadata (key, value) VALUES (?, ?)').run(
  'uncommitted_crash_key',
  'should-rollback',
);
process.exit(17);
