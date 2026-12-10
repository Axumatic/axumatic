import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const AXUMATIC_APPLICATION_ID = 0x4158554d;
export const AXUMATIC_SCHEMA_VERSION = 2;
const SQLITE_HEADER = 'SQLite format 3\u0000';

const SCHEMA_V1_DDL = `
  CREATE TABLE ax_storage_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
  CREATE TABLE ax_storage_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

const SCHEMA_V2_DOMAIN_DDL = `
  CREATE TABLE ax_projects (
    project_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    project_code TEXT,
    client_name TEXT,
    site_location TEXT,
    current_project_revision_id TEXT NOT NULL,
    rule_pack_id TEXT NOT NULL,
    rule_pack_version TEXT NOT NULL,
    preferences_json TEXT NOT NULL,
    deliverable_prefs_fingerprint TEXT NOT NULL,
    bbs_prefs_fingerprint TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE ax_buildings (
    building_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES ax_projects(project_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    origin_frame_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE ax_reference_levels (
    level_id TEXT PRIMARY KEY,
    building_id TEXT NOT NULL REFERENCES ax_buildings(building_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    elevation_mm REAL NOT NULL,
    sort_order INTEGER NOT NULL,
    UNIQUE(building_id, name)
  );

  CREATE TABLE ax_grid_axes (
    grid_axis_id TEXT PRIMARY KEY,
    building_id TEXT NOT NULL REFERENCES ax_buildings(building_id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    family TEXT NOT NULL,
    start_x_mm REAL NOT NULL,
    start_y_mm REAL NOT NULL,
    end_x_mm REAL NOT NULL,
    end_y_mm REAL NOT NULL,
    UNIQUE(building_id, label)
  );

  CREATE TABLE ax_structural_objects (
    object_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES ax_projects(project_id) ON DELETE CASCADE,
    building_id TEXT NOT NULL REFERENCES ax_buildings(building_id) ON DELETE CASCADE,
    element_type TEXT NOT NULL,
    module_id TEXT NOT NULL,
    module_schema_version INTEGER NOT NULL,
    human_mark TEXT NOT NULL,
    local_frame_json TEXT NOT NULL,
    authoritative_revision INTEGER NOT NULL CHECK (authoritative_revision >= 1),
    authoritative_input_json TEXT NOT NULL,
    canonical_input_fingerprint TEXT NOT NULL,
    bar_mark_high_water INTEGER NOT NULL DEFAULT 1 CHECK (bar_mark_high_water >= 1),
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX idx_ax_structural_objects_project ON ax_structural_objects(project_id, deleted_at);

  CREATE TABLE ax_explicit_relationships (
    relationship_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES ax_projects(project_id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    source_object_id TEXT NOT NULL REFERENCES ax_structural_objects(object_id) ON DELETE CASCADE,
    target_entity_id TEXT NOT NULL,
    target_entity_kind TEXT NOT NULL CHECK (target_entity_kind IN ('level', 'grid-axis', 'structural-object')),
    confirmed_by_engineer INTEGER NOT NULL CHECK (confirmed_by_engineer = 1),
    created_at TEXT NOT NULL,
    UNIQUE(source_object_id, kind, target_entity_id)
  );

  CREATE TABLE ax_persistent_bars (
    persistent_bar_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES ax_projects(project_id) ON DELETE CASCADE,
    owner_object_id TEXT NOT NULL REFERENCES ax_structural_objects(object_id) ON DELETE CASCADE,
    bar_group_role TEXT NOT NULL,
    shape_key TEXT NOT NULL,
    bar_mark TEXT NOT NULL,
    bar_mark_number INTEGER NOT NULL CHECK (bar_mark_number >= 1),
    diameter_mm REAL NOT NULL,
    steel_grade_id TEXT NOT NULL,
    active_in_latest_revision INTEGER NOT NULL CHECK (active_in_latest_revision IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(owner_object_id, shape_key),
    UNIQUE(owner_object_id, bar_mark)
  );

  CREATE TABLE ax_artifact_slots (
    artifact_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES ax_projects(project_id) ON DELETE CASCADE,
    owner_object_id TEXT NOT NULL REFERENCES ax_structural_objects(object_id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    current_revision_id TEXT,
    freshness_state TEXT NOT NULL CHECK (freshness_state IN ('current', 'stale', 'failed', 'uninitialized')),
    review_state TEXT NOT NULL CHECK (review_state IN ('draft-unreviewed', 'reviewed-for-drafting', 'changes-requested')),
    depends_on_deliverable_prefs INTEGER NOT NULL CHECK (depends_on_deliverable_prefs IN (0, 1)),
    depends_on_bbs_prefs INTEGER NOT NULL CHECK (depends_on_bbs_prefs IN (0, 1)),
    updated_at TEXT NOT NULL,
    UNIQUE(owner_object_id, kind)
  );

  CREATE TABLE ax_artifact_revisions (
    revision_id TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL REFERENCES ax_artifact_slots(artifact_id) ON DELETE CASCADE,
    media_type TEXT NOT NULL,
    payload_json TEXT,
    payload_bytes BLOB,
    provenance_json TEXT NOT NULL,
    generated_at TEXT NOT NULL
  );

  CREATE INDEX idx_ax_artifact_revisions_slot ON ax_artifact_revisions(artifact_id, generated_at);
`;

const REQUIRED_SCHEMA_V2_TABLES = [
  'ax_storage_migrations',
  'ax_storage_metadata',
  'ax_projects',
  'ax_buildings',
  'ax_reference_levels',
  'ax_grid_axes',
  'ax_structural_objects',
  'ax_explicit_relationships',
  'ax_persistent_bars',
  'ax_artifact_slots',
  'ax_artifact_revisions',
];

function pragma(db, name) {
  return db.prepare(`PRAGMA ${name}`).get()[name];
}

function normalizeFilePath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('A valid file path is required.');
  }
  return resolve(filePath);
}

function hasRequiredTables(db, tableNames) {
  const stmt = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?");
  for (const name of tableNames) {
    if (!stmt.get(name)) {
      return false;
    }
  }
  return true;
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
      throw new Error(
        `Project schema ${version} is newer than this application supports (${AXUMATIC_SCHEMA_VERSION}).`,
      );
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
    const appliedAt = new Date().toISOString();
    db.exec(SCHEMA_V1_DDL);
    db.exec(SCHEMA_V2_DOMAIN_DDL);
    db.prepare('INSERT INTO ax_storage_metadata (key, value) VALUES (?, ?)').run(
      'storage_engine',
      'sqlite',
    );
    db.prepare('INSERT INTO ax_storage_metadata (key, value) VALUES (?, ?)').run(
      'format_version',
      String(AXUMATIC_SCHEMA_VERSION),
    );
    db.prepare('INSERT INTO ax_storage_migrations (version, applied_at) VALUES (?, ?)').run(
      1,
      appliedAt,
    );
    db.prepare('INSERT INTO ax_storage_migrations (version, applied_at) VALUES (?, ?)').run(
      2,
      appliedAt,
    );
    db.pragma(`user_version = ${AXUMATIC_SCHEMA_VERSION}`);
  });
  tx.immediate();
}

function migrateExisting(db) {
  const current = pragma(db, 'user_version');
  if (current > AXUMATIC_SCHEMA_VERSION) {
    throw new Error(
      `Project schema ${current} is newer than this application supports (${AXUMATIC_SCHEMA_VERSION}).`,
    );
  }
  if (current < 1) {
    throw new Error(`Unsupported project schema version (${current}).`);
  }

  if (current === 1) {
    if (!hasRequiredTables(db, ['ax_storage_migrations', 'ax_storage_metadata'])) {
      throw new Error('Project database v1 structure is invalid or incomplete.');
    }
    const migrateV1ToV2 = db.transaction(() => {
      const appliedAt = new Date().toISOString();
      db.exec(SCHEMA_V2_DOMAIN_DDL);
      db.prepare('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)').run(
        'format_version',
        '2',
      );
      db.prepare('INSERT INTO ax_storage_migrations (version, applied_at) VALUES (?, ?)').run(
        2,
        appliedAt,
      );
      db.pragma('user_version = 2');
    });
    migrateV1ToV2.immediate();
  }

  const finalVersion = pragma(db, 'user_version');
  if (finalVersion !== AXUMATIC_SCHEMA_VERSION) {
    throw new Error(`Unexpected project schema version after migration (${finalVersion}).`);
  }
  if (!hasRequiredTables(db, REQUIRED_SCHEMA_V2_TABLES)) {
    throw new Error('Project database structure is invalid or incomplete.');
  }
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
      throw new Error(
        `Project schema ${schemaVersion} is newer than this application supports (${AXUMATIC_SCHEMA_VERSION}).`,
      );
    }
    if (schemaVersion < 1) {
      throw new Error(`Invalid project schema version (${schemaVersion}).`);
    }
    const expectedTables =
      schemaVersion === 1
        ? ['ax_storage_migrations', 'ax_storage_metadata']
        : REQUIRED_SCHEMA_V2_TABLES;
    if (!hasRequiredTables(db, expectedTables)) {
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
