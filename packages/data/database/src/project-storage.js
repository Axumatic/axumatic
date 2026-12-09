import Database from 'better-sqlite3';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

const APPLICATION_ID = 0x4158554d;
const SCHEMA_VERSION = 1;

function pragma(db, name) {
  return db.prepare(`PRAGMA ${name}`).get()[name];
}

function migrate(db) {
  const current = pragma(db, 'user_version');
  if (current > SCHEMA_VERSION) throw new Error(`Project schema ${current} is newer than this application supports (${SCHEMA_VERSION}).`);
  if (current === SCHEMA_VERSION) return;
  if (current !== 0) throw new Error(`No project migration path from schema ${current}.`);
  const tx = db.transaction(() => {
    db.exec(`CREATE TABLE ax_storage_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE ax_storage_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO ax_storage_metadata (key, value) VALUES ('storage_engine', 'sqlite');
      INSERT INTO ax_storage_migrations VALUES (1, '${new Date().toISOString()}');
      PRAGMA user_version = 1;`);
  });
  tx.immediate();
}

function wrap(db, filePath) {
  const transaction = db.transaction((operation) => operation({
    run: (statement, parameters = []) => db.prepare(statement).run(...parameters),
    get: (statement, parameters = []) => db.prepare(statement).get(...parameters),
    all: (statement, parameters = []) => db.prepare(statement).all(...parameters),
  }));
  return {
    filePath,
    get schemaVersion() { return pragma(db, 'user_version'); },
    transaction: (operation) => transaction(operation),
    async backup(destinationPath) {
      await mkdir(dirname(destinationPath), { recursive: true });
      await db.backup(destinationPath);
      return destinationPath;
    },
    integrityCheck: () => pragma(db, 'integrity_check'),
    close: () => db.close(),
  };
}

function openExisting(filePath) {
  const db = new Database(filePath, { fileMustExist: true, timeout: 5000 });
  try {
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    if (pragma(db, 'application_id') !== APPLICATION_ID) throw new Error('This file is not an Axumatic project database.');
    migrate(db);
    return wrap(db, filePath);
  } catch (error) {
    db.close();
    throw error;
  }
}

export const projectStorage = Object.freeze({
  create(filePath) {
    const db = new Database(filePath, { timeout: 5000 });
    try {
      db.pragma('foreign_keys = ON');
      db.pragma('busy_timeout = 5000');
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = NORMAL');
      db.pragma(`application_id = ${APPLICATION_ID}`);
      migrate(db);
      return wrap(db, filePath);
    } catch (error) {
      db.close();
      throw error;
    }
  },
  open: openExisting,
  async restore(backupPath, destinationPath) {
    const tempPath = `${destinationPath}.restore-${process.pid}.partial`;
    await rm(tempPath, { force: true });
    const backup = openExisting(backupPath);
    try { await backup.backup(tempPath); } finally { backup.close(); }
    const restored = openExisting(tempPath);
    try {
      if (restored.integrityCheck() !== 'ok') throw new Error('Restored project failed SQLite integrity_check.');
    } finally { restored.close(); }
    await mkdir(dirname(destinationPath), { recursive: true });
    await rm(destinationPath, { force: true });
    await rename(tempPath, destinationPath);
    return openExisting(destinationPath);
  },
});
