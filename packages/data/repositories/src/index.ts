/**
 * Typed domain repositories backed by driver-neutral `ProjectDatabase` / `StorageTransaction` (`@axumatic/data-repositories`).
 *
 * Guarantees:
 * - Zero direct `better-sqlite3` coupling (depends only on `@axumatic/data-storage-contract`).
 * - Strictly isolated per-project `UnitAndDraftingPreferences` + pinned `RulePackBinding` (never silently auto-upgraded).
 * - Scoped artifact invalidation (`ART-003`, `ART-004`, `ADR-0002`):
 *     - Display unit changes mark drawing/export slots `stale`, while canonical 3D scene slots remain `current`!
 *     - Authoritative structural object input edits mark all owned slots `stale` without deleting last-known-good revisions (`ART-005`).
 * - Atomic artifact batch publication guarded by source snapshot revision & canonical input fingerprint (`ART-005`).
 * - Persistent, edit-stable bar marks (`ax_persistent_bars`) with monotonic high-water counters (`ADR-0005` §3).
 * - Explicit engineer-confirmed relationships (`ENG-005`) rejecting unresolved or deleted targets.
 */

import { randomUUID } from 'node:crypto';
import type { ProjectDatabase, StorageTransaction } from '@axumatic/data-storage-contract';
import {
  ETHIOPIA_CES149_2015_RULE_PACK_V1,
  buildArtifactProvenance,
  computeCanonicalJsonSha256,
  evaluateArtifactFreshnessAfterPreferencesChange,
  reconcilePersistentObjectBarMarks,
  resolvePinnedRulePack,
  type ArtifactRevisionRecord,
  type ArtifactSlotRecord,
  type BuildingRecord,
  type GridAxisRecord,
  type PersistentBarIdentityRecord,
  type ProjectRecord,
  type ReferenceLevelRecord,
  type StructuralObjectEnvelope,
} from '@axumatic/engineering-domain';
import {
  WORLD_FRAME_3D,
  createFrame3D,
  point2,
  point3,
  type Frame3D,
  type RebarGroupCandidate,
} from '@axumatic/engineering-geometry';
import {
  CANONICAL_UNIT_MANIFEST,
  UNIT_AND_DRAFTING_PRESETS,
  computeBbsCalculationPreferencesFingerprint,
  computeDeliverablePreferencesFingerprint,
  lengthMm,
  validateUnitAndDraftingPreferences,
  type UnitAndDraftingPreferences,
} from '@axumatic/engineering-units';
import {
  assertNonEmptyLabel,
  assertValidRulePackId,
  assertValidUuid,
  type ArtifactFreshnessState,
  type ArtifactId,
  type ArtifactKind,
  type ArtifactProvenance,
  type ArtifactReviewState,
  type ArtifactRevisionId,
  type BuildingId,
  type ExplicitRelationshipRecord,
  type GeneratedArtifactDraft,
  type GridAxisId,
  type LevelId,
  type PersistentBarId,
  type ProjectId,
  type ProjectRevisionId,
  type RelationshipId,
  type RulePackBinding,
  type StructuralObjectId,
  type StructuralRelationshipKind,
  type TaskId,
} from '@axumatic/platform-contracts';

function parseFrame3D(json: string): Frame3D {
  const parsed = JSON.parse(json) as Frame3D;
  return createFrame3D(
    point3(parsed.o.x, parsed.o.y, parsed.o.z),
    point3(parsed.a.x, parsed.a.y, parsed.a.z),
    point3(parsed.b.x, parsed.b.y, parsed.b.z),
    point3(parsed.c.x, parsed.c.y, parsed.c.z),
  );
}

interface ProjectRow {
  project_id: string;
  name: string;
  project_code: string | null;
  client_name: string | null;
  site_location: string | null;
  current_project_revision_id: string;
  rule_pack_id: string;
  rule_pack_version: string;
  preferences_json: string;
  deliverable_prefs_fingerprint: string;
  bbs_prefs_fingerprint: string;
  created_at: string;
  updated_at: string;
}

function mapProjectRow(row: ProjectRow): ProjectRecord {
  const preferences = validateUnitAndDraftingPreferences(JSON.parse(row.preferences_json));
  return Object.freeze({
    projectId: assertValidUuid<ProjectId>(row.project_id, 'projectId'),
    name: row.name,
    ...(row.project_code ? { projectCode: row.project_code } : {}),
    ...(row.client_name ? { clientName: row.client_name } : {}),
    ...(row.site_location ? { siteLocation: row.site_location } : {}),
    currentProjectRevisionId: assertValidUuid<ProjectRevisionId>(
      row.current_project_revision_id,
      'currentProjectRevisionId',
    ),
    pinnedRulePack: Object.freeze({
      rulePackId: assertValidRulePackId(row.rule_pack_id),
      rulePackVersion: row.rule_pack_version,
    }),
    preferences,
    deliverablePreferencesFingerprint: row.deliverable_prefs_fingerprint,
    bbsCalculationPreferencesFingerprint: row.bbs_prefs_fingerprint,
    createdAtIso: row.created_at,
    updatedAtIso: row.updated_at,
  });
}

export interface InitializeProjectDomainInput {
  readonly name: string;
  readonly buildingName?: string;
  readonly projectCode?: string;
  readonly clientName?: string;
  readonly siteLocation?: string;
  readonly preferences?: UnitAndDraftingPreferences;
  readonly pinnedRulePack?: RulePackBinding;
  readonly nowIso?: string;
}

export interface UpdatePreferencesOutcome {
  readonly project: ProjectRecord;
  readonly deliverableFingerprintChanged: boolean;
  readonly bbsCalculationFingerprintChanged: boolean;
  readonly invalidatedArtifactIds: readonly ArtifactId[];
}

export interface PublishElementArtifactsInput {
  readonly objectId: StructuralObjectId;
  readonly expectedObjectRevision: number;
  readonly expectedCanonicalInputFingerprint: string;
  readonly moduleId: string;
  readonly moduleVersion: string;
  readonly engineBuild: string;
  readonly taskId: TaskId;
  readonly drafts: readonly GeneratedArtifactDraft[];
  readonly nowIso?: string;
}

export class ProjectDomainRepository {
  readonly #db: ProjectDatabase;

  constructor(database: ProjectDatabase) {
    if (!database || typeof database.transaction !== 'function') {
      throw new TypeError('ProjectDomainRepository requires a valid ProjectDatabase handle.');
    }
    this.#db = database;
  }

  /**
   * Initializes the single Phase 1 project + primary building record (`PR-002`),
   * or upgrades legacy schema-v1 metadata (`ax_storage_metadata`) into `ax_projects` cleanly on first access.
   */
  initializeProject(input: InitializeProjectDomainInput): {
    readonly project: ProjectRecord;
    readonly building: BuildingRecord;
  } {
    const projectName = assertNonEmptyLabel(input.name, 'project name', 120);
    const buildingName = assertNonEmptyLabel(
      input.buildingName ?? 'Main Building',
      'building name',
      120,
    );
    const preferences = validateUnitAndDraftingPreferences(
      input.preferences ?? UNIT_AND_DRAFTING_PRESETS['ethiopian-mm-standard'],
    );
    const rulePack: RulePackBinding = input.pinnedRulePack ?? {
      rulePackId: ETHIOPIA_CES149_2015_RULE_PACK_V1.rulePackId,
      rulePackVersion: ETHIOPIA_CES149_2015_RULE_PACK_V1.version,
    };
    // Verify RulePack exists in engine before persisting
    resolvePinnedRulePack(rulePack);

    const nowIso = input.nowIso ?? new Date().toISOString();
    const projectId = assertValidUuid<ProjectId>(randomUUID(), 'projectId');
    const buildingId = assertValidUuid<BuildingId>(randomUUID(), 'buildingId');
    const revisionId = assertValidUuid<ProjectRevisionId>(
      randomUUID(),
      'currentProjectRevisionId',
    );
    const deliverableFp = computeDeliverablePreferencesFingerprint(preferences);
    const bbsFp = computeBbsCalculationPreferencesFingerprint(preferences);

    return this.#db.transaction((tx) => {
      const existing = tx.get<ProjectRow>('SELECT * FROM ax_projects LIMIT 1');
      if (existing) {
        throw new Error('Project domain record is already initialized in this .axp database.');
      }

      tx.run(
        `INSERT INTO ax_projects (
          project_id, name, project_code, client_name, site_location,
          current_project_revision_id, rule_pack_id, rule_pack_version,
          preferences_json, deliverable_prefs_fingerprint, bbs_prefs_fingerprint,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          projectId,
          projectName,
          input.projectCode ?? null,
          input.clientName ?? null,
          input.siteLocation ?? null,
          revisionId,
          rulePack.rulePackId,
          rulePack.rulePackVersion,
          JSON.stringify(preferences),
          deliverableFp,
          bbsFp,
          nowIso,
          nowIso,
        ],
      );

      tx.run(
        `INSERT INTO ax_buildings (building_id, project_id, name, origin_frame_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [buildingId, projectId, buildingName, JSON.stringify(WORLD_FRAME_3D), nowIso],
      );

      // Keep storage metadata synchronized for lightweight header/summary inspection
      tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
        'project_name',
        projectName,
      ]);
      tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
        'canonical_units',
        JSON.stringify(CANONICAL_UNIT_MANIFEST),
      ]);
      tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
        'unit_and_drafting_preferences',
        JSON.stringify(preferences),
      ]);

      const projectRow = tx.get<ProjectRow>('SELECT * FROM ax_projects WHERE project_id = ?', [
        projectId,
      ])!;
      return Object.freeze({
        project: mapProjectRow(projectRow),
        building: Object.freeze({
          buildingId,
          projectId,
          name: buildingName,
          worldOriginFrame: WORLD_FRAME_3D,
          createdAtIso: nowIso,
        }),
      });
    });
  }

  /**
   * Ensures a legacy v1 `.axp` file (which stored `project_name` & `unit_and_drafting_preferences` only in `ax_storage_metadata`)
   * has a hydrated `ax_projects` + `ax_buildings` domain record without losing its stored preferences.
   */
  ensureProjectHydrated(): ProjectRecord {
    return this.#db.transaction((tx) => {
      const existing = tx.get<ProjectRow>('SELECT * FROM ax_projects LIMIT 1');
      if (existing) {
        return mapProjectRow(existing);
      }

      const metaName = tx.get<{ value: string }>(
        'SELECT value FROM ax_storage_metadata WHERE key = ?',
        ['project_name'],
      );
      const metaPrefs = tx.get<{ value: string }>(
        'SELECT value FROM ax_storage_metadata WHERE key = ?',
        ['unit_and_drafting_preferences'],
      );
      const preferences = metaPrefs?.value
        ? validateUnitAndDraftingPreferences(JSON.parse(metaPrefs.value))
        : UNIT_AND_DRAFTING_PRESETS['ethiopian-mm-standard'];

      const nowIso = new Date().toISOString();
      const projectId = assertValidUuid<ProjectId>(randomUUID(), 'projectId');
      const buildingId = assertValidUuid<BuildingId>(randomUUID(), 'buildingId');
      const revisionId = assertValidUuid<ProjectRevisionId>(
        randomUUID(),
        'currentProjectRevisionId',
      );
      const deliverableFp = computeDeliverablePreferencesFingerprint(preferences);
      const bbsFp = computeBbsCalculationPreferencesFingerprint(preferences);
      const name = metaName?.value?.trim() || 'Untitled Project';

      tx.run(
        `INSERT INTO ax_projects (
          project_id, name, project_code, client_name, site_location,
          current_project_revision_id, rule_pack_id, rule_pack_version,
          preferences_json, deliverable_prefs_fingerprint, bbs_prefs_fingerprint,
          created_at, updated_at
        ) VALUES (?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          projectId,
          name,
          revisionId,
          ETHIOPIA_CES149_2015_RULE_PACK_V1.rulePackId,
          ETHIOPIA_CES149_2015_RULE_PACK_V1.version,
          JSON.stringify(preferences),
          deliverableFp,
          bbsFp,
          nowIso,
          nowIso,
        ],
      );
      tx.run(
        `INSERT INTO ax_buildings (building_id, project_id, name, origin_frame_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [buildingId, projectId, 'Main Building', JSON.stringify(WORLD_FRAME_3D), nowIso],
      );

      return mapProjectRow(
        tx.get<ProjectRow>('SELECT * FROM ax_projects WHERE project_id = ?', [projectId])!,
      );
    });
  }

  getProject(): ProjectRecord | null {
    return this.#db.transaction((tx) => {
      const row = tx.get<ProjectRow>('SELECT * FROM ax_projects LIMIT 1');
      return row ? mapProjectRow(row) : null;
    });
  }

  getPrimaryBuilding(): BuildingRecord | null {
    return this.#db.transaction((tx) => {
      const row = tx.get<{
        building_id: string;
        project_id: string;
        name: string;
        origin_frame_json: string;
        created_at: string;
      }>('SELECT * FROM ax_buildings LIMIT 1');
      if (!row) return null;
      return Object.freeze({
        buildingId: assertValidUuid<BuildingId>(row.building_id, 'buildingId'),
        projectId: assertValidUuid<ProjectId>(row.project_id, 'projectId'),
        name: row.name,
        worldOriginFrame: parseFrame3D(row.origin_frame_json),
        createdAtIso: row.created_at,
      });
    });
  }

  /**
   * Transactionally updates project `UnitAndDraftingPreferences` and selectively invalidates ONLY
   * artifact slots that depend on the changed preference scope (`ART-003`, `ART-004`, `ADR-0002`).
   * If any step inside the transaction fails, SQLite rolls back the entire mutation atomically.
   */
  updateUnitAndDraftingPreferences(
    rawPreferences: unknown,
    options?: {
      readonly nowIso?: string;
      /** Test hook to verify full SQLite transaction rollback on mid-transaction failure. */
      readonly beforeCommitHook?: (tx: StorageTransaction) => void;
    },
  ): UpdatePreferencesOutcome {
    const validated = validateUnitAndDraftingPreferences(rawPreferences);
    const nextDeliverableFp = computeDeliverablePreferencesFingerprint(validated);
    const nextBbsFp = computeBbsCalculationPreferencesFingerprint(validated);
    const nowIso = options?.nowIso ?? new Date().toISOString();

    return this.#db.transaction((tx) => {
      const currentRow = tx.get<ProjectRow>('SELECT * FROM ax_projects LIMIT 1');
      if (!currentRow) {
        throw new Error('Project domain record is not initialized.');
      }

      const deliverableFingerprintChanged =
        currentRow.deliverable_prefs_fingerprint !== nextDeliverableFp;
      const bbsCalculationFingerprintChanged = currentRow.bbs_prefs_fingerprint !== nextBbsFp;
      const nextProjectRevisionId =
        deliverableFingerprintChanged || bbsCalculationFingerprintChanged
          ? assertValidUuid<ProjectRevisionId>(randomUUID(), 'projectRevisionId')
          : currentRow.current_project_revision_id;

      tx.run(
        `UPDATE ax_projects
         SET preferences_json = ?,
             deliverable_prefs_fingerprint = ?,
             bbs_prefs_fingerprint = ?,
             current_project_revision_id = ?,
             updated_at = ?
         WHERE project_id = ?`,
        [
          JSON.stringify(validated),
          nextDeliverableFp,
          nextBbsFp,
          nextProjectRevisionId,
          nowIso,
          currentRow.project_id,
        ],
      );

      tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
        'unit_and_drafting_preferences',
        JSON.stringify(validated),
      ]);
      tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
        'unit_and_drafting_preferences_fingerprint',
        nextDeliverableFp,
      ]);

      const invalidatedArtifactIds: ArtifactId[] = [];
      const slots = tx.all<{
        artifact_id: string;
        project_id: string;
        owner_object_id: string;
        kind: ArtifactKind;
        title: string;
        current_revision_id: string | null;
        freshness_state: ArtifactFreshnessState;
        review_state: ArtifactReviewState;
        depends_on_deliverable_prefs: number;
        depends_on_bbs_prefs: number;
        updated_at: string;
      }>('SELECT * FROM ax_artifact_slots WHERE project_id = ?', [currentRow.project_id]);

      for (const s of slots) {
        const slotRecord: ArtifactSlotRecord = {
          artifactId: assertValidUuid<ArtifactId>(s.artifact_id, 'artifactId'),
          projectId: assertValidUuid<ProjectId>(s.project_id, 'projectId'),
          ownerObjectId: assertValidUuid<StructuralObjectId>(s.owner_object_id, 'ownerObjectId'),
          kind: s.kind,
          title: s.title,
          currentRevisionId: s.current_revision_id
            ? assertValidUuid<ArtifactRevisionId>(s.current_revision_id, 'currentRevisionId')
            : null,
          freshnessState: s.freshness_state,
          reviewState: s.review_state,
          dependsOnDeliverablePreferences: s.depends_on_deliverable_prefs === 1,
          dependsOnBbsPreferences: s.depends_on_bbs_prefs === 1,
          updatedAtIso: s.updated_at,
        };

        let provenance: ArtifactProvenance | null = null;
        if (slotRecord.currentRevisionId) {
          const revRow = tx.get<{ provenance_json: string }>(
            'SELECT provenance_json FROM ax_artifact_revisions WHERE revision_id = ?',
            [slotRecord.currentRevisionId],
          );
          if (revRow) {
            provenance = JSON.parse(revRow.provenance_json) as ArtifactProvenance;
          }
        }

        const nextFreshness = evaluateArtifactFreshnessAfterPreferencesChange({
          slot: slotRecord,
          latestRevisionProvenance: provenance,
          nextPreferences: validated,
        });

        if (nextFreshness !== slotRecord.freshnessState) {
          tx.run(
            'UPDATE ax_artifact_slots SET freshness_state = ?, updated_at = ? WHERE artifact_id = ?',
            [nextFreshness, nowIso, slotRecord.artifactId],
          );
          if (nextFreshness === 'stale') {
            invalidatedArtifactIds.push(slotRecord.artifactId);
          }
        }
      }

      if (deliverableFingerprintChanged) {
        tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
          'deliverables_freshness_state',
          'stale',
        ]);
      }

      if (options?.beforeCommitHook) {
        options.beforeCommitHook(tx);
      }

      const updatedProjectRow = tx.get<ProjectRow>(
        'SELECT * FROM ax_projects WHERE project_id = ?',
        [currentRow.project_id],
      )!;

      return Object.freeze({
        project: mapProjectRow(updatedProjectRow),
        deliverableFingerprintChanged,
        bbsCalculationFingerprintChanged,
        invalidatedArtifactIds: Object.freeze(invalidatedArtifactIds),
      });
    });
  }

  // ============================================================================
  // REFERENCE LEVELS & GRIDS
  // ============================================================================

  createReferenceLevel(params: {
    readonly buildingId: BuildingId;
    readonly name: string;
    readonly elevationMm: number;
    readonly sortOrder?: number;
  }): ReferenceLevelRecord {
    const buildingId = assertValidUuid<BuildingId>(params.buildingId, 'buildingId');
    const name = assertNonEmptyLabel(params.name, 'level name', 80);
    const elevation = lengthMm(params.elevationMm);
    const sortOrder = params.sortOrder ?? 0;
    const levelId = assertValidUuid<LevelId>(randomUUID(), 'levelId');

    return this.#db.transaction((tx) => {
      tx.run(
        `INSERT INTO ax_reference_levels (level_id, building_id, name, elevation_mm, sort_order)
         VALUES (?, ?, ?, ?, ?)`,
        [levelId, buildingId, name, elevation, sortOrder],
      );
      return Object.freeze({
        levelId,
        buildingId,
        name,
        elevationMm: elevation,
        sortOrder,
      });
    });
  }

  createGridAxis(params: {
    readonly buildingId: BuildingId;
    readonly label: string;
    readonly family: 'X-line' | 'Y-line' | 'arbitrary';
    readonly startPointMm: { readonly x: number; readonly y: number };
    readonly endPointMm: { readonly x: number; readonly y: number };
  }): GridAxisRecord {
    const buildingId = assertValidUuid<BuildingId>(params.buildingId, 'buildingId');
    const label = assertNonEmptyLabel(params.label, 'grid label', 32);
    const startPt = point2(params.startPointMm.x, params.startPointMm.y);
    const endPt = point2(params.endPointMm.x, params.endPointMm.y);
    if (Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y) <= 1e-6) {
      throw new RangeError('Grid axis start and end points cannot be coincident.');
    }
    const gridAxisId = assertValidUuid<GridAxisId>(randomUUID(), 'gridAxisId');

    return this.#db.transaction((tx) => {
      tx.run(
        `INSERT INTO ax_grid_axes (grid_axis_id, building_id, label, family, start_x_mm, start_y_mm, end_x_mm, end_y_mm)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [gridAxisId, buildingId, label, params.family, startPt.x, startPt.y, endPt.x, endPt.y],
      );
      return Object.freeze({
        gridAxisId,
        buildingId,
        label,
        family: params.family,
        startPointMm: startPt,
        endPointMm: endPt,
      });
    });
  }

  // ============================================================================
  // ELEMENT-NEUTRAL STRUCTURAL OBJECT ENVELOPES (`ENG-002`, `ENG-003`, `ENG-007`)
  // ============================================================================

  createStructuralObject<TPayload extends Record<string, unknown>>(params: {
    readonly buildingId: BuildingId;
    readonly elementType: string;
    readonly moduleId: string;
    readonly moduleSchemaVersion: number;
    readonly humanMark: string;
    readonly localFrame?: Frame3D;
    readonly authoritativeInput: TPayload;
    readonly nowIso?: string;
  }): StructuralObjectEnvelope<TPayload> {
    const buildingId = assertValidUuid<BuildingId>(params.buildingId, 'buildingId');
    const elementType = assertNonEmptyLabel(params.elementType, 'elementType', 64);
    const moduleId = assertNonEmptyLabel(params.moduleId, 'moduleId', 128);
    const humanMark = assertNonEmptyLabel(params.humanMark, 'humanMark', 64);
    const localFrame = params.localFrame ?? WORLD_FRAME_3D;
    const nowIso = params.nowIso ?? new Date().toISOString();
    const objectId = assertValidUuid<StructuralObjectId>(randomUUID(), 'objectId');

    return this.#db.transaction((tx) => {
      const projectRow = tx.get<ProjectRow>('SELECT * FROM ax_projects LIMIT 1');
      if (!projectRow) throw new Error('Project domain is not initialized.');
      const canonicalInputFingerprint = computeCanonicalJsonSha256({
        elementType,
        moduleId,
        moduleSchemaVersion: params.moduleSchemaVersion,
        localFrame,
        authoritativeInput: params.authoritativeInput,
      });

      tx.run(
        `INSERT INTO ax_structural_objects (
          object_id, project_id, building_id, element_type, module_id,
          module_schema_version, human_mark, local_frame_json, authoritative_revision,
          authoritative_input_json, canonical_input_fingerprint, bar_mark_high_water,
          deleted_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1, NULL, ?, ?)`,
        [
          objectId,
          projectRow.project_id,
          buildingId,
          elementType,
          moduleId,
          params.moduleSchemaVersion,
          humanMark,
          JSON.stringify(localFrame),
          JSON.stringify(params.authoritativeInput),
          canonicalInputFingerprint,
          nowIso,
          nowIso,
        ],
      );

      return Object.freeze({
        objectId,
        projectId: assertValidUuid<ProjectId>(projectRow.project_id, 'projectId'),
        buildingId,
        elementType,
        moduleId,
        moduleSchemaVersion: params.moduleSchemaVersion,
        humanMark,
        localFrame,
        authoritativeRevision: 1,
        authoritativeInput: structuredClone(params.authoritativeInput),
        canonicalInputFingerprint,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      });
    });
  }

  /**
   * Renames `humanMark` without changing `objectId` or breaking explicit relationships (`ENG-003`).
   * Marks deliverable-dependent artifacts (`drawing-2d`, schedules, exports) `stale` while preserving `scene-3d`.
   */
  renameStructuralObjectMark(
    objectId: StructuralObjectId,
    nextHumanMark: string,
    nowIso: string = new Date().toISOString(),
  ): StructuralObjectEnvelope {
    const validId = assertValidUuid<StructuralObjectId>(objectId, 'objectId');
    const mark = assertNonEmptyLabel(nextHumanMark, 'humanMark', 64);

    return this.#db.transaction((tx) => {
      const existing = tx.get<{ object_id: string }>(
        'SELECT object_id FROM ax_structural_objects WHERE object_id = ? AND deleted_at IS NULL',
        [validId],
      );
      if (!existing) throw new Error(`Structural object not found: ${validId}`);

      tx.run(
        'UPDATE ax_structural_objects SET human_mark = ?, updated_at = ? WHERE object_id = ?',
        [mark, nowIso, validId],
      );
      tx.run(
        `UPDATE ax_artifact_slots
         SET freshness_state = CASE WHEN current_revision_id IS NOT NULL THEN 'stale' ELSE freshness_state END,
             updated_at = ?
         WHERE owner_object_id = ? AND kind != 'scene-3d'`,
        [nowIso, validId],
      );

      return this.#readStructuralObjectInTx(tx, validId)!;
    });
  }

  /**
   * Updates authoritative engineer inputs, increments `authoritativeRevision`, and marks owned current artifacts `stale`
   * while preserving their last-known-good immutable revisions (`ENG-002`, `ART-004`, `ART-005`).
   */
  updateStructuralObjectInput<TPayload extends Record<string, unknown>>(params: {
    readonly objectId: StructuralObjectId;
    readonly authoritativeInput: TPayload;
    readonly localFrame?: Frame3D;
    readonly nowIso?: string;
  }): StructuralObjectEnvelope<TPayload> {
    const validId = assertValidUuid<StructuralObjectId>(params.objectId, 'objectId');
    const nowIso = params.nowIso ?? new Date().toISOString();

    return this.#db.transaction((tx) => {
      const current = this.#readStructuralObjectInTx<TPayload>(tx, validId);
      if (!current) {
        throw new Error(`Structural object not found: ${validId}`);
      }
      const nextFrame = params.localFrame ?? current.localFrame;
      const nextFingerprint = computeCanonicalJsonSha256({
        elementType: current.elementType,
        moduleId: current.moduleId,
        moduleSchemaVersion: current.moduleSchemaVersion,
        localFrame: nextFrame,
        authoritativeInput: params.authoritativeInput,
      });

      if (nextFingerprint === current.canonicalInputFingerprint) {
        return current;
      }

      const nextRevision = current.authoritativeRevision + 1;
      tx.run(
        `UPDATE ax_structural_objects
         SET local_frame_json = ?,
             authoritative_revision = ?,
             authoritative_input_json = ?,
             canonical_input_fingerprint = ?,
             updated_at = ?
         WHERE object_id = ?`,
        [
          JSON.stringify(nextFrame),
          nextRevision,
          JSON.stringify(params.authoritativeInput),
          nextFingerprint,
          nowIso,
          validId,
        ],
      );

      tx.run(
        `UPDATE ax_artifact_slots
         SET freshness_state = CASE WHEN current_revision_id IS NOT NULL THEN 'stale' ELSE freshness_state END,
             updated_at = ?
         WHERE owner_object_id = ?`,
        [nowIso, validId],
      );

      tx.run(
        'UPDATE ax_projects SET current_project_revision_id = ?, updated_at = ? WHERE project_id = ?',
        [randomUUID(), nowIso, current.projectId],
      );

      return this.#readStructuralObjectInTx<TPayload>(tx, validId)!;
    });
  }

  /** Soft-deletes an object so its UUID is never reused (`ENG-003`) and removes dangling relationships. */
  deleteStructuralObject(
    objectId: StructuralObjectId,
    nowIso: string = new Date().toISOString(),
  ): void {
    const validId = assertValidUuid<StructuralObjectId>(objectId, 'objectId');
    this.#db.transaction((tx) => {
      tx.run(
        'UPDATE ax_structural_objects SET deleted_at = ?, updated_at = ? WHERE object_id = ? AND deleted_at IS NULL',
        [nowIso, nowIso, validId],
      );
      tx.run(
        'DELETE FROM ax_explicit_relationships WHERE source_object_id = ? OR (target_entity_kind = ? AND target_entity_id = ?)',
        [validId, 'structural-object', validId],
      );
    });
  }

  getStructuralObject<TPayload = Record<string, unknown>>(
    objectId: StructuralObjectId,
  ): StructuralObjectEnvelope<TPayload> | null {
    const validId = assertValidUuid<StructuralObjectId>(objectId, 'objectId');
    return this.#db.transaction((tx) => this.#readStructuralObjectInTx<TPayload>(tx, validId));
  }

  listStructuralObjects(): readonly StructuralObjectEnvelope[] {
    return this.#db.transaction((tx) => {
      const rows = tx.all<{ object_id: string }>(
        'SELECT object_id FROM ax_structural_objects WHERE deleted_at IS NULL ORDER BY created_at ASC',
      );
      return Object.freeze(
        rows.map(
          (r) =>
            this.#readStructuralObjectInTx(
              tx,
              assertValidUuid<StructuralObjectId>(r.object_id, 'objectId'),
            )!,
        ),
      );
    });
  }

  #readStructuralObjectInTx<TPayload = Record<string, unknown>>(
    tx: StorageTransaction,
    objectId: StructuralObjectId,
  ): StructuralObjectEnvelope<TPayload> | null {
    const row = tx.get<{
      object_id: string;
      project_id: string;
      building_id: string;
      element_type: string;
      module_id: string;
      module_schema_version: number;
      human_mark: string;
      local_frame_json: string;
      authoritative_revision: number;
      authoritative_input_json: string;
      canonical_input_fingerprint: string;
      created_at: string;
      updated_at: string;
    }>(
      'SELECT * FROM ax_structural_objects WHERE object_id = ? AND deleted_at IS NULL',
      [objectId],
    );
    if (!row) return null;
    return Object.freeze({
      objectId: assertValidUuid<StructuralObjectId>(row.object_id, 'objectId'),
      projectId: assertValidUuid<ProjectId>(row.project_id, 'projectId'),
      buildingId: assertValidUuid<BuildingId>(row.building_id, 'buildingId'),
      elementType: row.element_type,
      moduleId: row.module_id,
      moduleSchemaVersion: row.module_schema_version,
      humanMark: row.human_mark,
      localFrame: parseFrame3D(row.local_frame_json),
      authoritativeRevision: row.authoritative_revision,
      authoritativeInput: JSON.parse(row.authoritative_input_json) as TPayload,
      canonicalInputFingerprint: row.canonical_input_fingerprint,
      createdAtIso: row.created_at,
      updatedAtIso: row.updated_at,
    });
  }

  // ============================================================================
  // EXPLICIT ENGINEER-CONFIRMED RELATIONSHIPS (`ENG-005`)
  // ============================================================================

  createExplicitRelationship(params: {
    readonly kind: StructuralRelationshipKind;
    readonly sourceObjectId: StructuralObjectId;
    readonly targetEntityId: LevelId | GridAxisId | StructuralObjectId;
    readonly targetEntityKind: 'level' | 'grid-axis' | 'structural-object';
    readonly confirmedByEngineer: true;
    readonly nowIso?: string;
  }): ExplicitRelationshipRecord {
    if (params.confirmedByEngineer !== true) {
      throw new Error('Explicit relationships require confirmedByEngineer === true.');
    }
    const sourceId = assertValidUuid<StructuralObjectId>(
      params.sourceObjectId,
      'sourceObjectId',
    );
    const targetId = assertValidUuid<LevelId | GridAxisId | StructuralObjectId>(
      params.targetEntityId,
      'targetEntityId',
    );
    const nowIso = params.nowIso ?? new Date().toISOString();
    const relationshipId = assertValidUuid<RelationshipId>(randomUUID(), 'relationshipId');

    return this.#db.transaction((tx) => {
      const sourceObj = this.#readStructuralObjectInTx(tx, sourceId);
      if (!sourceObj) {
        throw new Error(`Source structural object '${sourceId}' does not exist or was deleted.`);
      }

      // Explicitly verify target exists and is not soft-deleted (`ENG-005`)
      if (params.targetEntityKind === 'level') {
        const lvl = tx.get('SELECT level_id FROM ax_reference_levels WHERE level_id = ?', [
          targetId,
        ]);
        if (!lvl) throw new Error(`Target reference level '${targetId}' does not exist.`);
      } else if (params.targetEntityKind === 'grid-axis') {
        const grid = tx.get('SELECT grid_axis_id FROM ax_grid_axes WHERE grid_axis_id = ?', [
          targetId,
        ]);
        if (!grid) throw new Error(`Target grid axis '${targetId}' does not exist.`);
      } else {
        if (targetId === sourceId) {
          throw new Error('Structural object cannot reference itself.');
        }
        const targetObj = this.#readStructuralObjectInTx(
          tx,
          targetId as StructuralObjectId,
        );
        if (!targetObj) {
          throw new Error(
            `Target structural object '${targetId}' does not exist or was deleted.`,
          );
        }
      }

      tx.run(
        `INSERT INTO ax_explicit_relationships (
          relationship_id, project_id, kind, source_object_id,
          target_entity_id, target_entity_kind, confirmed_by_engineer, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          relationshipId,
          sourceObj.projectId,
          params.kind,
          sourceId,
          targetId,
          params.targetEntityKind,
          nowIso,
        ],
      );

      return Object.freeze({
        relationshipId,
        projectId: sourceObj.projectId,
        kind: params.kind,
        sourceObjectId: sourceId,
        targetEntityId: targetId,
        targetEntityKind: params.targetEntityKind,
        confirmedByEngineer: true,
        createdAtIso: nowIso,
      });
    });
  }

  listRelationshipsForObject(
    sourceObjectId: StructuralObjectId,
  ): readonly ExplicitRelationshipRecord[] {
    const validId = assertValidUuid<StructuralObjectId>(sourceObjectId, 'sourceObjectId');
    return this.#db.transaction((tx) => {
      const rows = tx.all<{
        relationship_id: string;
        project_id: string;
        kind: StructuralRelationshipKind;
        source_object_id: string;
        target_entity_id: string;
        target_entity_kind: 'level' | 'grid-axis' | 'structural-object';
        created_at: string;
      }>('SELECT * FROM ax_explicit_relationships WHERE source_object_id = ?', [validId]);

      return Object.freeze(
        rows.map((r) =>
          Object.freeze({
            relationshipId: assertValidUuid<RelationshipId>(r.relationship_id, 'relationshipId'),
            projectId: assertValidUuid<ProjectId>(r.project_id, 'projectId'),
            kind: r.kind,
            sourceObjectId: assertValidUuid<StructuralObjectId>(
              r.source_object_id,
              'sourceObjectId',
            ),
            targetEntityId: assertValidUuid<LevelId | GridAxisId | StructuralObjectId>(
              r.target_entity_id,
              'targetEntityId',
            ),
            targetEntityKind: r.target_entity_kind,
            confirmedByEngineer: true as const,
            createdAtIso: r.created_at,
          }),
        ),
      );
    });
  }

  // ============================================================================
  // PERSISTENT BAR MARKS (`ADR-0005` §3)
  // ============================================================================

  /**
   * Reads the persisted persistent bar-identity ledger for an object (`ADR-0005` §3).
   * Used by the generation service to hand modules an edit-stable bar-mark state snapshot.
   */
  listPersistentBarIdentityRecords(
    ownerObjectId: StructuralObjectId,
  ): readonly PersistentBarIdentityRecord[] {
    const validId = assertValidUuid<StructuralObjectId>(ownerObjectId, 'ownerObjectId');
    return this.#db.transaction((tx) => {
      const rows = tx.all<{
        persistent_bar_id: string;
        project_id: string;
        owner_object_id: string;
        bar_group_role: string;
        shape_key: string;
        bar_mark: string;
        bar_mark_number: number;
        diameter_mm: number;
        steel_grade_id: string;
        active_in_latest_revision: number;
        created_at: string;
        updated_at: string;
      }>('SELECT * FROM ax_persistent_bars WHERE owner_object_id = ? ORDER BY bar_mark_number ASC', [
        validId,
      ]);
      return Object.freeze(
        rows.map((r) =>
          Object.freeze({
            persistentBarId: assertValidUuid<PersistentBarId>(r.persistent_bar_id, 'persistentBarId'),
            projectId: assertValidUuid<ProjectId>(r.project_id, 'projectId'),
            ownerObjectId: assertValidUuid<StructuralObjectId>(r.owner_object_id, 'ownerObjectId'),
            barGroupRole: r.bar_group_role,
            shapeKey: r.shape_key,
            barMark: r.bar_mark,
            barMarkNumber: r.bar_mark_number,
            diameterMm: r.diameter_mm,
            steelGradeId: r.steel_grade_id,
            activeInLatestRevision: r.active_in_latest_revision === 1,
            createdAtIso: r.created_at,
            updatedAtIso: r.updated_at,
          }),
        ),
      );
    });
  }

  reconcileAndPersistObjectBarMarks(params: {
    readonly ownerObjectId: StructuralObjectId;
    readonly candidates: readonly (RebarGroupCandidate<string> & {
      readonly barGroupRole: string;
      readonly steelGradeId: string;
    })[];
    readonly markPrefix?: string;
    readonly nowIso?: string;
  }): {
    readonly entries: readonly PersistentBarIdentityRecord[];
    readonly activeMarksByCandidateId: ReadonlyMap<string, string>;
  } {
    const ownerObjectId = assertValidUuid<StructuralObjectId>(
      params.ownerObjectId,
      'ownerObjectId',
    );
    const nowIso = params.nowIso ?? new Date().toISOString();

    return this.#db.transaction((tx) => {
      const objRow = tx.get<{
        project_id: string;
        bar_mark_high_water: number;
      }>(
        'SELECT project_id, bar_mark_high_water FROM ax_structural_objects WHERE object_id = ? AND deleted_at IS NULL',
        [ownerObjectId],
      );
      if (!objRow) {
        throw new Error(`Structural object not found: ${ownerObjectId}`);
      }
      const projectId = assertValidUuid<ProjectId>(objRow.project_id, 'projectId');

      const existingRows = tx.all<{
        persistent_bar_id: string;
        project_id: string;
        owner_object_id: string;
        bar_group_role: string;
        shape_key: string;
        bar_mark: string;
        bar_mark_number: number;
        diameter_mm: number;
        steel_grade_id: string;
        active_in_latest_revision: number;
        created_at: string;
        updated_at: string;
      }>('SELECT * FROM ax_persistent_bars WHERE owner_object_id = ? ORDER BY bar_mark_number ASC', [
        ownerObjectId,
      ]);

      const existingEntries: PersistentBarIdentityRecord[] = existingRows.map((r) =>
        Object.freeze({
          persistentBarId: assertValidUuid<PersistentBarId>(
            r.persistent_bar_id,
            'persistentBarId',
          ),
          projectId: assertValidUuid<ProjectId>(r.project_id, 'projectId'),
          ownerObjectId: assertValidUuid<StructuralObjectId>(
            r.owner_object_id,
            'ownerObjectId',
          ),
          barGroupRole: r.bar_group_role,
          shapeKey: r.shape_key,
          barMark: r.bar_mark,
          barMarkNumber: r.bar_mark_number,
          diameterMm: r.diameter_mm,
          steelGradeId: r.steel_grade_id,
          activeInLatestRevision: r.active_in_latest_revision === 1,
          createdAtIso: r.created_at,
          updatedAtIso: r.updated_at,
        }),
      );

      const reconciled = reconcilePersistentObjectBarMarks({
        projectId,
        ownerObjectId,
        existingEntries,
        existingHighWaterMarkNumber: objRow.bar_mark_high_water,
        candidates: params.candidates,
        createBarUuid: () => assertValidUuid<PersistentBarId>(randomUUID(), 'persistentBarId'),
        nowIso,
        markPrefix: params.markPrefix,
      });

      for (const entry of reconciled.entries) {
        tx.run(
          `INSERT INTO ax_persistent_bars (
            persistent_bar_id, project_id, owner_object_id, bar_group_role,
            shape_key, bar_mark, bar_mark_number, diameter_mm, steel_grade_id,
            active_in_latest_revision, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(persistent_bar_id) DO UPDATE SET
            bar_group_role = excluded.bar_group_role,
            steel_grade_id = excluded.steel_grade_id,
            active_in_latest_revision = excluded.active_in_latest_revision,
            updated_at = excluded.updated_at`,
          [
            entry.persistentBarId,
            entry.projectId,
            entry.ownerObjectId,
            entry.barGroupRole,
            entry.shapeKey,
            entry.barMark,
            entry.barMarkNumber,
            entry.diameterMm,
            entry.steelGradeId,
            entry.activeInLatestRevision ? 1 : 0,
            entry.createdAtIso,
            entry.updatedAtIso,
          ],
        );
      }

      tx.run(
        'UPDATE ax_structural_objects SET bar_mark_high_water = ?, updated_at = ? WHERE object_id = ?',
        [reconciled.nextHighWaterMarkNumber, nowIso, ownerObjectId],
      );

      return Object.freeze({
        entries: reconciled.entries,
        activeMarksByCandidateId: reconciled.activeMarksByCandidateId,
      });
    });
  }

  // ============================================================================
  // ATOMIC ARTIFACT PUBLICATION & REVISION HISTORY (`ART-001`..`ART-005`)
  // ============================================================================

  /**
   * Atomically publishes a complete generated artifact batch ONLY if the target object's
   * `authoritativeRevision` and `canonicalInputFingerprint` still match the frozen task snapshot (`ART-005`).
   * Preserves all historical `ax_artifact_revisions` rows (`ART-001`).
   */
  publishElementArtifactSet(input: PublishElementArtifactsInput): {
    readonly slots: readonly ArtifactSlotRecord[];
    readonly revisions: readonly ArtifactRevisionRecord[];
  } {
    if (input.drafts.length === 0) {
      throw new RangeError('Artifact publication batch cannot be empty.');
    }
    const objectId = assertValidUuid<StructuralObjectId>(input.objectId, 'objectId');
    const taskId = assertValidUuid<TaskId>(input.taskId, 'taskId');
    const nowIso = input.nowIso ?? new Date().toISOString();

    return this.#db.transaction((tx) => {
      const projectRow = tx.get<ProjectRow>('SELECT * FROM ax_projects LIMIT 1');
      if (!projectRow) throw new Error('Project domain is not initialized.');
      const project = mapProjectRow(projectRow);

      const currentObj = this.#readStructuralObjectInTx(tx, objectId);
      if (!currentObj) {
        throw new Error(`Cannot publish artifacts: structural object '${objectId}' does not exist.`);
      }
      if (
        currentObj.authoritativeRevision !== input.expectedObjectRevision ||
        currentObj.canonicalInputFingerprint !== input.expectedCanonicalInputFingerprint
      ) {
        throw new Error(
          `Stale task snapshot rejected: object '${objectId}' moved from revision ${input.expectedObjectRevision} to ${currentObj.authoritativeRevision}. Previous valid artifacts preserved.`,
        );
      }

      const publishedSlots: ArtifactSlotRecord[] = [];
      const publishedRevisions: ArtifactRevisionRecord[] = [];

      for (const draft of input.drafts) {
        const existingSlot = tx.get<{
          artifact_id: string;
        }>(
          'SELECT artifact_id FROM ax_artifact_slots WHERE owner_object_id = ? AND kind = ?',
          [objectId, draft.kind],
        );

        const artifactId = existingSlot
          ? assertValidUuid<ArtifactId>(existingSlot.artifact_id, 'artifactId')
          : assertValidUuid<ArtifactId>(randomUUID(), 'artifactId');
        const revisionId = assertValidUuid<ArtifactRevisionId>(randomUUID(), 'revisionId');

        const provenance = buildArtifactProvenance({
          artifactId,
          revisionId,
          projectRevisionId: project.currentProjectRevisionId,
          sourceObjectId: objectId,
          sourceObjectRevision: currentObj.authoritativeRevision,
          moduleId: input.moduleId,
          moduleVersion: input.moduleVersion,
          engineBuild: input.engineBuild,
          rulePack: project.pinnedRulePack,
          canonicalInputFingerprint: currentObj.canonicalInputFingerprint,
          preferences: project.preferences,
          payloadJson: draft.payloadJson ?? null,
          payloadBytes: draft.payloadBytes ?? null,
          taskId,
          generatedAtIso: nowIso,
        });

        if (existingSlot) {
          tx.run(
            `INSERT INTO ax_artifact_revisions (
              revision_id, artifact_id, media_type, payload_json, payload_bytes, provenance_json, generated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              revisionId,
              artifactId,
              draft.mediaType,
              draft.payloadJson ?? null,
              draft.payloadBytes ? Buffer.from(draft.payloadBytes) : null,
              JSON.stringify(provenance),
              nowIso,
            ],
          );

          // New revision resets human review state back to `'draft-unreviewed'` (`ART-003`)
          tx.run(
            `UPDATE ax_artifact_slots
             SET title = ?,
                 current_revision_id = ?,
                 freshness_state = 'current',
                 review_state = 'draft-unreviewed',
                 depends_on_deliverable_prefs = ?,
                 depends_on_bbs_prefs = ?,
                 updated_at = ?
             WHERE artifact_id = ?`,
            [
              draft.title,
              revisionId,
              draft.dependsOnDeliverablePreferences ? 1 : 0,
              draft.dependsOnBbsPreferences ? 1 : 0,
              nowIso,
              artifactId,
            ],
          );
        } else {
          // Insert parent slot BEFORE child revision so PRAGMA foreign_keys = ON is satisfied immediately
          tx.run(
            `INSERT INTO ax_artifact_slots (
              artifact_id, project_id, owner_object_id, kind, title,
              current_revision_id, freshness_state, review_state,
              depends_on_deliverable_prefs, depends_on_bbs_prefs, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'current', 'draft-unreviewed', ?, ?, ?)`,
            [
              artifactId,
              project.projectId,
              objectId,
              draft.kind,
              draft.title,
              revisionId,
              draft.dependsOnDeliverablePreferences ? 1 : 0,
              draft.dependsOnBbsPreferences ? 1 : 0,
              nowIso,
            ],
          );

          tx.run(
            `INSERT INTO ax_artifact_revisions (
              revision_id, artifact_id, media_type, payload_json, payload_bytes, provenance_json, generated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              revisionId,
              artifactId,
              draft.mediaType,
              draft.payloadJson ?? null,
              draft.payloadBytes ? Buffer.from(draft.payloadBytes) : null,
              JSON.stringify(provenance),
              nowIso,
            ],
          );
        }

        publishedSlots.push(
          Object.freeze({
            artifactId,
            projectId: project.projectId,
            ownerObjectId: objectId,
            kind: draft.kind,
            title: draft.title,
            currentRevisionId: revisionId,
            freshnessState: 'current',
            reviewState: 'draft-unreviewed',
            dependsOnDeliverablePreferences: draft.dependsOnDeliverablePreferences,
            dependsOnBbsPreferences: draft.dependsOnBbsPreferences,
            updatedAtIso: nowIso,
          }),
        );

        publishedRevisions.push(
          Object.freeze({
            revisionId,
            artifactId,
            mediaType: draft.mediaType,
            payloadJson: draft.payloadJson ?? null,
            payloadBytes: draft.payloadBytes ?? null,
            provenance,
          }),
        );
      }

      tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [
        'deliverables_freshness_state',
        'current',
      ]);

      return Object.freeze({
        slots: Object.freeze(publishedSlots),
        revisions: Object.freeze(publishedRevisions),
      });
    });
  }

  setArtifactReviewState(
    artifactId: ArtifactId,
    reviewState: ArtifactReviewState,
    nowIso: string = new Date().toISOString(),
  ): ArtifactSlotRecord {
    const validId = assertValidUuid<ArtifactId>(artifactId, 'artifactId');
    return this.#db.transaction((tx) => {
      const slot = this.#readArtifactSlotInTx(tx, validId);
      if (!slot) throw new Error(`Artifact slot not found: ${validId}`);
      if (slot.freshnessState !== 'current' && reviewState === 'reviewed-for-drafting') {
        throw new Error('Stale or uninitialized artifacts cannot be marked reviewed.');
      }
      tx.run('UPDATE ax_artifact_slots SET review_state = ?, updated_at = ? WHERE artifact_id = ?', [
        reviewState,
        nowIso,
        validId,
      ]);
      return this.#readArtifactSlotInTx(tx, validId)!;
    });
  }

  listArtifactSlotsForObject(ownerObjectId: StructuralObjectId): readonly ArtifactSlotRecord[] {
    const validId = assertValidUuid<StructuralObjectId>(ownerObjectId, 'ownerObjectId');
    return this.#db.transaction((tx) => {
      const rows = tx.all<{ artifact_id: string }>(
        'SELECT artifact_id FROM ax_artifact_slots WHERE owner_object_id = ? ORDER BY kind ASC',
        [validId],
      );
      return Object.freeze(
        rows.map(
          (r) =>
            this.#readArtifactSlotInTx(
              tx,
              assertValidUuid<ArtifactId>(r.artifact_id, 'artifactId'),
            )!,
        ),
      );
    });
  }

  listArtifactRevisions(artifactId: ArtifactId): readonly ArtifactRevisionRecord[] {
    const validId = assertValidUuid<ArtifactId>(artifactId, 'artifactId');
    return this.#db.transaction((tx) => {
      const rows = tx.all<{
        revision_id: string;
        artifact_id: string;
        media_type: string;
        payload_json: string | null;
        payload_bytes: Buffer | null;
        provenance_json: string;
      }>(
        'SELECT * FROM ax_artifact_revisions WHERE artifact_id = ? ORDER BY rowid ASC',
        [validId],
      );
      return Object.freeze(
        rows.map((r) =>
          Object.freeze({
            revisionId: assertValidUuid<ArtifactRevisionId>(r.revision_id, 'revisionId'),
            artifactId: assertValidUuid<ArtifactId>(r.artifact_id, 'artifactId'),
            mediaType: r.media_type,
            payloadJson: r.payload_json,
            payloadBytes: r.payload_bytes ? new Uint8Array(r.payload_bytes) : null,
            provenance: JSON.parse(r.provenance_json) as ArtifactProvenance,
          }),
        ),
      );
    });
  }

  #readArtifactSlotInTx(
    tx: StorageTransaction,
    artifactId: ArtifactId,
  ): ArtifactSlotRecord | null {
    const s = tx.get<{
      artifact_id: string;
      project_id: string;
      owner_object_id: string;
      kind: ArtifactKind;
      title: string;
      current_revision_id: string | null;
      freshness_state: ArtifactFreshnessState;
      review_state: ArtifactReviewState;
      depends_on_deliverable_prefs: number;
      depends_on_bbs_prefs: number;
      updated_at: string;
    }>('SELECT * FROM ax_artifact_slots WHERE artifact_id = ?', [artifactId]);
    if (!s) return null;
    return Object.freeze({
      artifactId: assertValidUuid<ArtifactId>(s.artifact_id, 'artifactId'),
      projectId: assertValidUuid<ProjectId>(s.project_id, 'projectId'),
      ownerObjectId: assertValidUuid<StructuralObjectId>(s.owner_object_id, 'ownerObjectId'),
      kind: s.kind,
      title: s.title,
      currentRevisionId: s.current_revision_id
        ? assertValidUuid<ArtifactRevisionId>(s.current_revision_id, 'currentRevisionId')
        : null,
      freshnessState: s.freshness_state,
      reviewState: s.review_state,
      dependsOnDeliverablePreferences: s.depends_on_deliverable_prefs === 1,
      dependsOnBbsPreferences: s.depends_on_bbs_prefs === 1,
      updatedAtIso: s.updated_at,
    });
  }

  /** Lightweight key/value project metadata (`ax_storage_metadata`), e.g. deliverable export records. */
  readProjectMetadata(key: string): string | null {
    return this.#db.transaction((tx) => {
      const row = tx.get<{ value: string }>('SELECT value FROM ax_storage_metadata WHERE key = ?', [key]);
      return row ? row.value : null;
    });
  }

  /** Upserts lightweight key/value project metadata (`ax_storage_metadata`). */
  writeProjectMetadata(key: string, value: string): void {
    this.#db.transaction((tx) => {
      tx.run('INSERT OR REPLACE INTO ax_storage_metadata (key, value) VALUES (?, ?)', [key, value]);
    });
  }
}
