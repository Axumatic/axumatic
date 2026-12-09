import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export { projectStorage } from './project-storage.js';

// Internal POC markers only. These values and tables are not the production .axp format.
const POC_APPLICATION_ID = 0x4158554d;
const POC_SCHEMA_VERSION = 2;
const crashChildPath = fileURLToPath(new URL('../scripts/crash-child.cjs', import.meta.url));

function pragmaValue(db, name) {
  return db.prepare(`PRAGMA ${name}`).get()[name];
}

function setPragma(db, name, value) {
  db.exec(`PRAGMA ${name} = ${value}`);
}

function inTransaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.inTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function assertAxumaticPocFile(db) {
  const applicationId = pragmaValue(db, 'application_id');
  if (applicationId !== POC_APPLICATION_ID) {
    throw new Error(`Not an Axumatic POC project (application_id ${applicationId}).`);
  }
}

function initializePocV1(db) {
  inTransaction(db, () => {
    setPragma(db, 'application_id', POC_APPLICATION_ID);
    db.exec(`
      CREATE TABLE ax_poc_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE ax_poc_records (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE ax_poc_assets (
        asset_id TEXT PRIMARY KEY,
        content_type TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
        content BLOB NOT NULL
      );
      CREATE TABLE ax_poc_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);
    setPragma(db, 'user_version', 1);
    db.prepare('INSERT INTO ax_poc_metadata (key, value) VALUES (?, ?)').run('format', 'axp-poc-1');
    db.prepare('INSERT INTO ax_poc_migrations (version, applied_at) VALUES (1, ?)').run(new Date().toISOString());
  });
}

export function openProjectFile(projectPath) {
  const existed = existsSync(projectPath);
  const db = new Database(projectPath, { timeout: 5000 });
  try {
    if (!existed) {
      initializePocV1(db);
    } else {
      assertAxumaticPocFile(db);
    }

    db.prepare('PRAGMA journal_mode = WAL').get();
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  } catch (error) {
    if (db.open) db.close();
    throw error;
  }
}

export function migratePocSchema(db) {
  assertAxumaticPocFile(db);
  const version = pragmaValue(db, 'user_version');
  if (version > POC_SCHEMA_VERSION) throw new Error(`Unsupported POC schema version ${version}.`);
  if (version === 2) return;
  if (version !== 1) throw new Error(`No POC migration path from schema version ${version}.`);

  inTransaction(db, () => {
    db.exec("ALTER TABLE ax_poc_records ADD COLUMN payload_schema_version TEXT NOT NULL DEFAULT '1'");
    db.prepare('INSERT INTO ax_poc_migrations (version, applied_at) VALUES (2, ?)').run(new Date().toISOString());
    setPragma(db, 'user_version', 2);
  });
}

export async function createConsistentSnapshot(db, destinationPath) {
  await mkdir(dirname(destinationPath), { recursive: true });
  await db.backup(destinationPath);
  validatePocDatabase(destinationPath);
  return destinationPath;
}

export async function saveAsSnapshot(db, destinationPath) {
  const temporaryPath = `${destinationPath}.partial-${process.pid}`;
  await rm(temporaryPath, { force: true });
  await createConsistentSnapshot(db, temporaryPath);
  await rename(temporaryPath, destinationPath);
  return destinationPath;
}

export function validatePocDatabase(projectPath) {
  const db = new Database(projectPath, { readonly: true, fileMustExist: true });
  try {
    assertAxumaticPocFile(db);
    const integrity = pragmaValue(db, 'integrity_check');
    if (integrity !== 'ok') throw new Error(`SQLite integrity check failed: ${integrity}`);
    return {
      schemaVersion: pragmaValue(db, 'user_version'),
      recordCount: db.prepare('SELECT COUNT(*) AS count FROM ax_poc_records').get().count,
      assetCount: db.prepare('SELECT COUNT(*) AS count FROM ax_poc_assets').get().count,
      integrity,
    };
  } finally {
    db.close();
  }
}

function addSampleData(db, asset) {
  inTransaction(db, () => {
    db.prepare('INSERT INTO ax_poc_records (id, kind, payload_json, created_at) VALUES (?, ?, ?, ?)').run(
      'poc-project-record-001',
      'fixture-module-envelope',
      JSON.stringify({ moduleId: 'axumatic.fixture.distinct', payload: { label: 'storage-proof', revision: 1 } }),
      new Date().toISOString(),
    );
    db.prepare(`
      INSERT INTO ax_poc_assets (asset_id, content_type, sha256, byte_size, content)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      'poc-asset-001',
      'application/octet-stream',
      createHash('sha256').update(asset).digest('hex'),
      asset.byteLength,
      asset,
    );
  });
}

function verifySampleData(projectPath, expectedAssetHash) {
  const db = new Database(projectPath, { readonly: true, fileMustExist: true });
  try {
    assertAxumaticPocFile(db);
    const record = db.prepare('SELECT kind, payload_json FROM ax_poc_records WHERE id = ?').get('poc-project-record-001');
    if (!record || record.kind !== 'fixture-module-envelope') throw new Error('Snapshot is missing the sample module record.');
    const asset = db.prepare('SELECT sha256, byte_size, content FROM ax_poc_assets WHERE asset_id = ?').get('poc-asset-001');
    if (!asset) throw new Error('Snapshot is missing the embedded asset.');
    const actualHash = createHash('sha256').update(asset.content).digest('hex');
    if (actualHash !== expectedAssetHash || asset.sha256 !== expectedAssetHash) throw new Error('Embedded asset checksum mismatch.');
    if (asset.byte_size !== asset.content.byteLength) throw new Error('Embedded asset size mismatch.');
    const parsed = JSON.parse(record.payload_json);
    if (parsed.payload?.label !== 'storage-proof') throw new Error('Sample record payload did not round-trip.');
    const integrity = pragmaValue(db, 'integrity_check');
    if (integrity !== 'ok') throw new Error(`SQLite integrity check failed: ${integrity}`);
    return { schemaVersion: pragmaValue(db, 'user_version'), integrity };
  } finally {
    db.close();
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export async function runStorageProof() {
  const workDirectory = await mkdtemp(join(tmpdir(), 'axumatic-axp-proof-'));
  const sourcePath = join(workDirectory, 'source.axp');
  const backupPath = join(workDirectory, 'backup.axp');
  const saveAsPath = join(workDirectory, 'save-as.axp');
  const restorePath = join(workDirectory, 'restore.axp');
  const movedPath = join(workDirectory, 'moved', 'source.axp');
  const asset = Buffer.alloc(256 * 1024, 0x5a);
  const assetHash = createHash('sha256').update(asset).digest('hex');
  const checks = [];
  let db;

  try {
    db = openProjectFile(sourcePath);
    addSampleData(db, asset);
    const sqliteVersion = db.prepare('SELECT sqlite_version() AS version').get().version;
    const walPath = `${sourcePath}-wal`;
    const walBytes = existsSync(walPath) ? (await stat(walPath)).size : 0;
    assert(walBytes > 0, 'Expected committed changes to remain in the WAL while the source is open.');
    checks.push(`WAL mode retained committed data in a ${walBytes}-byte sidecar while the project remained open`);

    const backupStart = performance.now();
    await createConsistentSnapshot(db, backupPath);
    const backupMilliseconds = Math.round(performance.now() - backupStart);
    const backupState = verifySampleData(backupPath, assetHash);
    assert(backupState.schemaVersion === 1, 'The first snapshot should preserve the original POC schema version.');
    checks.push('SQLite online backup captured the committed record and embedded BLOB from the open WAL database');

    await saveAsSnapshot(db, saveAsPath);
    verifySampleData(saveAsPath, assetHash);
    checks.push('Save As created and validated a separate consistent snapshot before finalizing its destination');

    migratePocSchema(db);
    assert(pragmaValue(db, 'user_version') === 2, 'POC migration did not advance user_version.');
    assert(db.prepare('SELECT payload_schema_version FROM ax_poc_records WHERE id = ?').get('poc-project-record-001').payload_schema_version === '1', 'POC migration did not preserve the prior record.');
    checks.push('Versioned schema migration preserved project data and advanced the POC schema transactionally');

    await mkdir(dirname(restorePath), { recursive: true });
    await copyFile(backupPath, restorePath);
    const restored = openProjectFile(restorePath);
    migratePocSchema(restored);
    assert(pragmaValue(restored, 'user_version') === 2, 'Restored project could not be migrated.');
    restored.close();
    verifySampleData(restorePath, assetHash);
    checks.push('Backup restored to a new path, validated, and migrated without modifying the source backup');

    db.close();
    db = undefined;
    await mkdir(dirname(movedPath), { recursive: true });
    await rename(sourcePath, movedPath);
    db = openProjectFile(movedPath);
    assert(pragmaValue(db, 'user_version') === 2, 'Project did not reopen after a clean move.');
    verifySampleData(movedPath, assetHash);
    checks.push('Closed project moved to a new directory and reopened with data and schema intact');

    db.close();
    db = undefined;
    const crash = spawnSync(process.execPath, [crashChildPath, movedPath], { encoding: 'utf8', windowsHide: true });
    assert(crash.status === 17, `Crash-recovery helper did not exit at the intended point (status ${crash.status}). ${crash.stderr ?? ''}`);
    db = openProjectFile(movedPath);
    const interruptedRecord = db.prepare('SELECT id FROM ax_poc_records WHERE id = ?').get('uncommitted-crash-record');
    assert(!interruptedRecord, 'An uncommitted write survived the forced process exit.');
    const integrity = pragmaValue(db, 'integrity_check');
    assert(integrity === 'ok', `Project integrity failed after forced process exit: ${integrity}`);
    verifySampleData(movedPath, assetHash);
    checks.push('Forced process exit rolled back the uncommitted write and the project reopened with integrity_check=ok');

    const finalSize = (await stat(movedPath)).size;
    return {
      status: 'passed',
      driver: 'better-sqlite3',
      sqliteVersion,
      checks,
      projectBytes: finalSize,
      backupMilliseconds,
      temporaryProject: basename(movedPath),
    };
  } finally {
    if (db?.open) db.close();
    await rm(workDirectory, { recursive: true, force: true });
  }
}

export async function inspectProjectFile(projectPath) {
  const buffer = await readFile(projectPath);
  return buffer.subarray(0, 16).toString('ascii') === 'SQLite format 3\u0000';
}
