import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const AXUMATIC_APPLICATION_ID = 0x4158554d;
export const AXUMATIC_SCHEMA_VERSION = 1;
const SQLITE_HEADER = 'SQLite format 3\u0000';

function pragma(db, name) {
  return db.prepare(`PRAGMA ${name}`).get()[name];
}

function normalizeFilePath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('A valid file path is required.');
  }
  return resolve(filePath);
}

function assertValidHeaderAndIdentity(filePath) {
  const probe = new Database(filePath, { readonly: true, fileMustExist: true, timeout: 5000 });
  try {
    const applicationId = pragma(probe, 'application_id');
    if (applicationId !== AXUMATIC_APPLICATION_ID) {
      throw new Error('This file is not an Axumatic project database.');
    }
    const version = pragma(probe, 'user_version');
    if (version > AXUMATIC_SCHEMA_VERSION) {
      throw new Error(`Project schema ${version} is newer than this application supports (${AXUMATIC_SCHEMA_VERSION}).`);
    }
    if (version < 1) {
      throw new Error(`Invalid project schema version (${version}).`);
    }
  } finally {
    probe.close();
  }
}

function initializeSchema(db) {
  const tx = db.transaction(() => {
    db.exec(`
      CREATE TABLE ax_storage_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE ax_storage_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    const appliedAt = new Date().toISOString();
    db.prepare('INSERT INTO ax_storage_metadata (key, value) VALUES (?, ?)').run('storage_engine', 'sqlite');
    db.prepare('INSERT INTO ax_storage_metadata (key, value) VALUES (?, ?)').run('format_version', String(AXUMATIC_SCHEMA_VERSION));
    db.prepare('INSERT INTO ax_storage_migrations (version, applied_at) VALUES (?, ?)').run(AXUMATIC_SCHEMA_VERSION, appliedAt);
    db.pragma(`user_version = ${AXUMATIC_SCHEMA_VERSION}`);
  });
  tx.immediate();
}

function migrateExisting(db) {
  const current = pragma(db, 'user_version');
  if (current > AXUMATIC_SCHEMA_VERSION) {
    throw new Error(`Project schema ${current} is newer than this application supports (${AXUMATIC_SCHEMA_VERSION}).`);
  }
  if (current === AXUMATIC_SCHEMA_VERSION) {
    const metadataTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ax_storage_metadata'")
      .get();
    const migrationsTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ax_storage_migrations'")
      .get();
    if (!metadataTable || !migrationsTable) {
      throw new Error('Project database structure is invalid or incomplete.');
    }
    return;
  }
  throw new Error(`Unsupported project schema version (${current}).`);
}

export function validateProjectDatabase(filePath) {
  const resolvedPath = normalizeFilePath(filePath);
  const db = new Database(resolvedPath, { readonly: true, fileMustExist: true, timeout: 5000 });
  try {
    const applicationId = pragma(db, 'application_id');
    if (applicationId !== AXUMATIC_APPLICATION_ID) {
      throw new Error('This file is not an Axumatic project database.');
    }
    const schemaVersion = pragma(db, 'user_version');
    if (schemaVersion > AXUMATIC_SCHEMA_VERSION) {
      throw new Error(`Project schema ${schemaVersion} is newer than this application supports (${AXUMATIC_SCHEMA_VERSION}).`);
    }
    if (schemaVersion < 1) {
      throw new Error(`Invalid project schema version (${schemaVersion}).`);
    }
    const metadataTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ax_storage_metadata'")
      .get();
    const migrationsTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ax_storage_migrations'")
      .get();
    if (!metadataTable || !migrationsTable) {
      throw new Error('Project database structure is invalid or incomplete.');
    }
    const integrity = pragma(db, 'integrity_check');
    if (integrity !== 'ok') {
      throw new Error(`Project database integrity check failed: ${integrity}`);
    }
    return {
      filePath: resolvedPath,
      schemaVersion,
      integrity,
    };
  } finally {
    db.close();
  }
}

export async function inspectProjectFile(filePath) {
  const resolvedPath = normalizeFilePath(filePath);
  const buffer = await readFile(resolvedPath);
  if (buffer.byteLength < 72) return false;
  if (buffer.subarray(0, 16).toString('ascii') !== SQLITE_HEADER) return false;
  const appId = buffer.readUInt32BE(68);
  return appId === AXUMATIC_APPLICATION_ID;
}

async function atomicSnapshot(sourceDb, destinationPath, suffix = 'snapshot') {
  const resolvedDestination = normalizeFilePath(destinationPath);
  if (sourceDb.name && resolve(sourceDb.name) === resolvedDestination) {
    throw new Error('Destination file cannot be the currently open project file.');
  }
  await mkdir(dirname(resolvedDestination), { recursive: true });
  const tempPath = `${resolvedDestination}.${suffix}-${process.pid}-${Date.now()}.tmp`;
  await rm(tempPath, { force: true });
  try {
    await sourceDb.backup(tempPath);
    validateProjectDatabase(tempPath);
    await rm(`${resolvedDestination}-wal`, { force: true });
    await rm(`${resolvedDestination}-shm`, { force: true });
    await rm(resolvedDestination, { force: true });
    await rename(tempPath, resolvedDestination);
    return resolvedDestination;
  } catch (error) {
    await rm(`${tempPath}-wal`, { force: true });
    await rm(`${tempPath}-shm`, { force: true });
    await rm(tempPath, { force: true });
    throw error;
  }
}

function wrap(db, filePath) {
  const runImmediateTransaction = db.transaction((operation) =>
    operation({
      run: (statement, parameters = []) => db.prepare(statement).run(...parameters),
      get: (statement, parameters = []) => db.prepare(statement).get(...parameters),
      all: (statement, parameters = []) => db.prepare(statement).all(...parameters),
    }),
  );

  return {
    filePath,
    get schemaVersion() {
      return pragma(db, 'user_version');
    },
    transaction: (operation) => runImmediateTransaction.immediate(operation),
    async backup(destinationPath) {
      return atomicSnapshot(db, destinationPath, 'backup');
    },
    async saveAs(destinationPath) {
      return atomicSnapshot(db, destinationPath, 'saveas');
    },
    integrityCheck() {
      return pragma(db, 'integrity_check');
    },
    close() {
      if (db.open) {
        db.close();
      }
    },
  };
}

function openExisting(filePath) {
  const resolvedPath = normalizeFilePath(filePath);
  if (!existsSync(resolvedPath)) {
    throw new Error(`Project file does not exist: ${resolvedPath}`);
  }
  assertValidHeaderAndIdentity(resolvedPath);

  const db = new Database(resolvedPath, { fileMustExist: true, timeout: 5000 });
  try {
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    migrateExisting(db);
    const integrity = pragma(db, 'integrity_check');
    if (integrity !== 'ok') {
      throw new Error(`Project database integrity check failed: ${integrity}`);
    }
    return wrap(db, resolvedPath);
  } catch (error) {
    if (db.open) db.close();
    throw error;
  }
}

async function createNew(filePath) {
  const resolvedPath = normalizeFilePath(filePath);
  await mkdir(dirname(resolvedPath), { recursive: true });
  const tempPath = `${resolvedPath}.create-${process.pid}-${Date.now()}.tmp`;
  await rm(tempPath, { force: true });

  let stagingDb;
  try {
    stagingDb = new Database(tempPath, { timeout: 5000 });
    stagingDb.pragma('foreign_keys = ON');
    stagingDb.pragma('busy_timeout = 5000');
    stagingDb.pragma('journal_mode = DELETE');
    stagingDb.pragma('synchronous = FULL');
    stagingDb.pragma(`application_id = ${AXUMATIC_APPLICATION_ID}`);
    initializeSchema(stagingDb);
    const integrity = pragma(stagingDb, 'integrity_check');
    if (integrity !== 'ok') {
      throw new Error(`Project initialization failed integrity check: ${integrity}`);
    }
    stagingDb.close();
    stagingDb = undefined;

    await rm(`${resolvedPath}-wal`, { force: true });
    await rm(`${resolvedPath}-shm`, { force: true });
    await rm(resolvedPath, { force: true });
    await rename(tempPath, resolvedPath);
  } catch (error) {
    if (stagingDb?.open) stagingDb.close();
    await rm(`${tempPath}-wal`, { force: true });
    await rm(`${tempPath}-shm`, { force: true });
    await rm(tempPath, { force: true });
    throw error;
  }

  return openExisting(resolvedPath);
}

async function restoreFromBackup(backupPath, destinationPath) {
  const resolvedSource = normalizeFilePath(backupPath);
  const resolvedDestination = normalizeFilePath(destinationPath);
  if (resolvedSource === resolvedDestination) {
    throw new Error('Restore destination must be different from the source backup file.');
  }
  validateProjectDatabase(resolvedSource);

  await mkdir(dirname(resolvedDestination), { recursive: true });
  const tempPath = `${resolvedDestination}.restore-${process.pid}-${Date.now()}.tmp`;
  await rm(tempPath, { force: true });

  let sourceDb;
  try {
    sourceDb = new Database(resolvedSource, { readonly: true, fileMustExist: true, timeout: 5000 });
    await sourceDb.backup(tempPath);
    sourceDb.close();
    sourceDb = undefined;

    validateProjectDatabase(tempPath);
    await rm(`${resolvedDestination}-wal`, { force: true });
    await rm(`${resolvedDestination}-shm`, { force: true });
    await rm(resolvedDestination, { force: true });
    await rename(tempPath, resolvedDestination);
  } catch (error) {
    if (sourceDb?.open) sourceDb.close();
    await rm(`${tempPath}-wal`, { force: true });
    await rm(`${tempPath}-shm`, { force: true });
    await rm(tempPath, { force: true });
    throw error;
  }

  return openExisting(resolvedDestination);
}

export const projectStorage = Object.freeze({
  create: createNew,
  open: openExisting,
  restore: restoreFromBackup,
  inspect: inspectProjectFile,
  validate: validateProjectDatabase,
});
