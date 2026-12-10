import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import {
  AXUMATIC_APPLICATION_ID,
  AXUMATIC_SCHEMA_VERSION,
  inspectProjectFile,
  projectStorage,
  validateProjectDatabase,
} from '../src/index.js';

const crashWorkerPath = fileURLToPath(new URL('./crash-worker.cjs', import.meta.url));

async function withTempDir(run) {
  const dir = await mkdtemp(join(tmpdir(), 'axumatic-storage-test-'));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('creates, inspects, transacts, backs up, saves as, moves, and restores .axp databases', async () => {
  await withTempDir(async (dir) => {
    const projectPath = join(dir, 'office-tower.axp');
    const backupPath = join(dir, 'backups', 'office-tower.backup.axp');
    const saveAsPath = join(dir, 'copies', 'office-tower-copy.axp');
    const restoredPath = join(dir, 'restored', 'office-tower-restored.axp');
    const movedPath = join(dir, 'moved', 'office-tower.axp');

    const project = await projectStorage.create(projectPath);
    try {
      assert.equal(project.schemaVersion, AXUMATIC_SCHEMA_VERSION);
      assert.equal(project.integrityCheck(), 'ok');
      assert.equal(await inspectProjectFile(projectPath), true);

      project.transaction((tx) => {
        tx.run('INSERT INTO ax_storage_metadata (key, value) VALUES (?, ?)', ['project_title', 'Office Tower']);
      });

      const walBytes = existsSync(`${projectPath}-wal`) ? (await stat(`${projectPath}-wal`)).size : 0;
      assert.ok(walBytes > 0, 'Expected committed WAL changes while database remains open');

      await project.backup(backupPath);
      const backupValidation = validateProjectDatabase(backupPath);
      assert.equal(backupValidation.integrity, 'ok');
      assert.equal(backupValidation.schemaVersion, AXUMATIC_SCHEMA_VERSION);

      await project.saveAs(saveAsPath);
      const saveAsValidation = validateProjectDatabase(saveAsPath);
      assert.equal(saveAsValidation.integrity, 'ok');
    } finally {
      project.close();
    }

    await mkdir(join(dir, 'moved'), { recursive: true });
    await rename(projectPath, movedPath);
    const reopened = projectStorage.open(movedPath);
    try {
      const row = reopened.transaction((tx) =>
        tx.get('SELECT value FROM ax_storage_metadata WHERE key = ?', ['project_title']),
      );
      assert.equal(row?.value, 'Office Tower');
    } finally {
      reopened.close();
    }

    const restored = await projectStorage.restore(backupPath, restoredPath);
    try {
      const row = restored.transaction((tx) =>
        tx.get('SELECT value FROM ax_storage_metadata WHERE key = ?', ['project_title']),
      );
      assert.equal(row?.value, 'Office Tower');
      assert.equal(restored.integrityCheck(), 'ok');
    } finally {
      restored.close();
    }
  });
});

test('atomic create cleanly replaces an existing project file without preserving old rows', async () => {
  await withTempDir(async (dir) => {
    const projectPath = join(dir, 'reusable.axp');

    const first = await projectStorage.create(projectPath);
    first.transaction((tx) => {
      tx.run('INSERT INTO ax_storage_metadata (key, value) VALUES (?, ?)', ['legacy_marker', 'keep-out']);
    });
    first.close();

    const second = await projectStorage.create(projectPath);
    try {
      const marker = second.transaction((tx) =>
        tx.get('SELECT value FROM ax_storage_metadata WHERE key = ?', ['legacy_marker']),
      );
      assert.equal(marker, undefined);
    } finally {
      second.close();
    }
  });
});

test('opening a non-Axumatic SQLite database rejects without mutating its journal mode', async () => {
  await withTempDir(async (dir) => {
    const foreignDbPath = join(dir, 'foreign.sqlite');
    const foreignDb = new Database(foreignDbPath);
    foreignDb.pragma('journal_mode = DELETE');
    foreignDb.exec('CREATE TABLE items (id INTEGER PRIMARY KEY)');
    foreignDb.close();

    assert.equal(await inspectProjectFile(foreignDbPath), false);
    assert.throws(() => projectStorage.open(foreignDbPath), /not an Axumatic project database/);

    const verifyDb = new Database(foreignDbPath, { readonly: true });
    try {
      const mode = verifyDb.prepare('PRAGMA journal_mode').get().journal_mode;
      assert.equal(mode, 'delete');
      assert.equal(existsSync(`${foreignDbPath}-wal`), false);
    } finally {
      verifyDb.close();
    }
  });
});

test('rejects unsupported newer schema versions without modifying the file', async () => {
  await withTempDir(async (dir) => {
    const futurePath = join(dir, 'future.axp');
    const db = new Database(futurePath);
    db.pragma(`application_id = ${AXUMATIC_APPLICATION_ID}`);
    db.pragma(`user_version = ${AXUMATIC_SCHEMA_VERSION + 5}`);
    db.close();

    assert.throws(() => projectStorage.open(futurePath), /newer than this application supports/);
  });
});

test('prevents backing up over the open project file or restoring onto the backup source', async () => {
  await withTempDir(async (dir) => {
    const projectPath = join(dir, 'active.axp');
    const project = await projectStorage.create(projectPath);
    try {
      await assert.rejects(() => project.backup(projectPath), /currently open project file/);
    } finally {
      project.close();
    }

    await assert.rejects(() => projectStorage.restore(projectPath, projectPath), /must be different/);
  });
});

test('rolls back uncommitted transactions after forced process termination', async () => {
  await withTempDir(async (dir) => {
    const projectPath = join(dir, 'crash-recovery.axp');
    const project = await projectStorage.create(projectPath);
    project.close();

    const crash = spawnSync(process.execPath, [crashWorkerPath, projectPath], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(crash.status, 17, `Expected crash worker exit code 17, got ${crash.status}: ${crash.stderr}`);

    const recovered = projectStorage.open(projectPath);
    try {
      assert.equal(recovered.integrityCheck(), 'ok');
      const uncommitted = recovered.transaction((tx) =>
        tx.get('SELECT value FROM ax_storage_metadata WHERE key = ?', ['uncommitted_crash_key']),
      );
      assert.equal(uncommitted, undefined);
    } finally {
      recovered.close();
    }
  });
});

test('cleanly migrates a Schema v1 .axp project database to Schema v2 on open', async () => {
  await withTempDir(async (dir) => {
    const v1Path = join(dir, 'legacy-v1.axp');
    const rawV1 = new Database(v1Path);
    rawV1.pragma(`application_id = ${AXUMATIC_APPLICATION_ID}`);
    rawV1.exec(`
      CREATE TABLE ax_storage_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE ax_storage_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    rawV1.prepare('INSERT INTO ax_storage_migrations (version, applied_at) VALUES (1, ?)').run('2026-12-01T00:00:00.000Z');
    rawV1.prepare('INSERT INTO ax_storage_metadata (key, value) VALUES (?, ?)').run('project_name', 'Legacy Schema V1');
    rawV1.pragma('user_version = 1');
    rawV1.close();

    assert.equal(validateProjectDatabase(v1Path).schemaVersion, 1);

    const upgraded = projectStorage.open(v1Path);
    try {
      assert.equal(upgraded.schemaVersion, AXUMATIC_SCHEMA_VERSION);
      assert.equal(upgraded.integrityCheck(), 'ok');
      const formatRow = upgraded.transaction((tx) =>
        tx.get('SELECT value FROM ax_storage_metadata WHERE key = ?', ['format_version']),
      );
      assert.equal(formatRow?.value, String(AXUMATIC_SCHEMA_VERSION));
    } finally {
      upgraded.close();
    }
  });
});
