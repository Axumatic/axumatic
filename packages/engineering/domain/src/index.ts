/**
 * Renderer-, Electron-, and SQLite-independent structural engineering domain model (`@axumatic/engineering-domain`).
 *
 * Owns:
 * - Versioned `DetailingRulePack` definitions (pinned per project, never silently auto-upgraded on existing `.axp` files)
 * - Project, Building, Level, and GridAxis domain records in canonical `mm` / `rad`
 * - Element-neutral `StructuralObjectEnvelope` separating engineer-approved inputs from derived state
 * - Persistent Bar Identity & Edit-Stable Bar-Mark Ledger (`PersistentBarIdentityRecord`)
 * - Artifact Slot & Immutable Revision records with scoped dependency invalidation (`ART-001`..`ART-005`)
 */

import { createHash } from 'node:crypto';
import type { Frame3D, Point2D, Point3D } from '@axumatic/engineering-geometry';
import {
  allocatePersistentBarMarks,
  type RebarGroupCandidate,
} from '@axumatic/engineering-geometry';
import {
  ETHIOPIAN_REBAR_DIAMETERS_MM,
  ETHIOPIAN_STEEL_GRADES,
  assertFiniteNumber,
  assertNonNegativeNumber,
  assertPositiveNumber,
  computeBbsCalculationPreferencesFingerprint,
  computeDeliverablePreferencesFingerprint,
  validateUnitAndDraftingPreferences,
  type EthiopianRebarDiameterMm,
  type LengthMm,
  type StressMPa,
  type UnitAndDraftingPreferences,
} from '@axumatic/engineering-units';
import {
  MANDATORY_NON_CERTIFICATION_NOTICE,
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
  type GridAxisId,
  type LevelId,
  type PersistentBarId,
  type ProjectId,
  type ProjectRevisionId,
  type RulePackBinding,
  type RulePackId,
  type StructuralObjectId,
  type TaskId,
} from '@axumatic/platform-contracts';

// ============================================================================
// 1. VERSIONED DETAILING RULE PACKS (NEVER SILENTLY UPGRADED ON EXISTING PROJECTS)
// ============================================================================

export interface DetailingRulePack {
  readonly rulePackId: RulePackId;
  readonly version: string;
  readonly title: string;
  readonly jurisdiction: string;
  readonly governingStandards: readonly {
    readonly code: string;
    readonly title: string;
    readonly clauseScope: string;
  }[];
  /** Permitted nominal bar diameters (`mm`) for main foundation flexural reinforcement under this RulePack. */
  readonly permittedMainFootingBarDiametersMm: readonly EthiopianRebarDiameterMm[];
  /** Permitted nominal bar diameters (`mm`) for column starter/dowel bars under this RulePack. */
  readonly permittedDowelBarDiametersMm: readonly EthiopianRebarDiameterMm[];
  /** Permitted steel grades (`CES 101` / `ES EN 1992-1-1:2015` §3.2.2(3)P `400–600 MPa` ribbed). */
  readonly permittedSteelGradeIds: readonly string[];
  /** Non-welded mandrel multipliers (`ES EN 1992-1-1:2015` Clause 8.3(2), Table 8.1N). */
  readonly nonWeldedMandrelMultipliers: {
    readonly upTo16Mm: 4;
    readonly above16Mm: 7;
    readonly clauseReference: string;
  };
  /** Minimum straight tail beyond 90° bend (`ES EN 1992-1-1:2015` Fig. 8.1: `>= 5Ø`). */
  readonly minimumStraightHookTailMultiplier: number;
  /** Large-diameter threshold (`ES EN 1992-1-1:2015` Clause 8.8: `Ø_large > 32 mm`). */
  readonly largeBarDiameterThresholdMm: number;
  /** Physical construction tolerance metadata (distinct from computational float epsilons). */
  readonly constructionToleranceNotes: {
    readonly nominalCoverDeviationAllowanceMm: number;
    readonly coverClauseReference: string;
    readonly scheduleRepresentationReference: string;
  };
}

export const ETHIOPIA_CES149_2015_RULE_PACK_V1: DetailingRulePack = Object.freeze({
  rulePackId: assertValidRulePackId('et-ces149-2015-iso3766-2003'),
  version: '1.0.0',
  title: 'Ethiopian Structural Concrete Detailing Baseline (CES 149:2015 + ES ISO 3766:2003)',
  jurisdiction: 'ET',
  governingStandards: Object.freeze([
    Object.freeze({
      code: 'CES 149:2015 (ES EN 1992-1-1:2015)',
      title: 'Design of Concrete Structures — Part 1-1: General rules and rules for buildings',
      clauseScope:
        'Clause 3.2.2(3)P (400–600 MPa ribbed steel scope), Clause 4.4.1.3 (Δc_dev), Clause 8.3(2) Table 8.1N (non-welded mandrel diameters), Fig. 8.1 (5Ø hook tail), Clause 8.8 (large bars > 32 mm)',
    }),
    Object.freeze({
      code: 'CES 101 (ISO 6935-2)',
      title: 'Steel for the reinforcement of concrete — Part 2: Ribbed bars',
      clauseScope: 'Grades B400BWR, B500BWR, B500CWR and certified Ethiopian ribbed bar sizes',
    }),
    Object.freeze({
      code: 'ES ISO 3766:2003',
      title: 'Construction drawings — Simplified representation of concrete reinforcement',
      clauseScope:
        'Clause 6.2 (outside dimensions & inside mandrel dimension) and Clauses 7.2(e)/7.3(e) (bar schedule cut-length Method A / Method B disclosure)',
    }),
  ]),
  // Excludes Ø6 plain/stirrup wire from primary isolated-footing flexural mats; requires >= Ø8 ribbed
  permittedMainFootingBarDiametersMm: Object.freeze([
    8, 10, 12, 14, 16, 20, 24, 25, 28, 32,
  ] as const),
  // Column/pedestal starter dowels typically >= Ø12 per ES EN 1992-1-1:2015 Clause 9.5.2(1)
  permittedDowelBarDiametersMm: Object.freeze([12, 14, 16, 20, 24, 25, 28, 32, 40] as const),
  permittedSteelGradeIds: Object.freeze(['B400BWR', 'B500BWR', 'B500CWR']),
  nonWeldedMandrelMultipliers: Object.freeze({
    upTo16Mm: 4,
    above16Mm: 7,
    clauseReference: 'ES EN 1992-1-1:2015 (CES 149:2015) Clause 8.3(2), Table 8.1N',
  }),
  minimumStraightHookTailMultiplier: 5,
  largeBarDiameterThresholdMm: 32,
  constructionToleranceNotes: Object.freeze({
    nominalCoverDeviationAllowanceMm: 10,
    coverClauseReference: 'ES EN 1992-1-1:2015 (CES 149:2015) Clause 4.4.1.3',
    scheduleRepresentationReference: 'ES ISO 3766:2003 Clauses 6.2, 7.2(e), 7.3(e)',
  }),
});

export const BUILTIN_DETAILING_RULE_PACKS: ReadonlyMap<string, DetailingRulePack> = new Map([
  [
    `${ETHIOPIA_CES149_2015_RULE_PACK_V1.rulePackId}@${ETHIOPIA_CES149_2015_RULE_PACK_V1.version}`,
    ETHIOPIA_CES149_2015_RULE_PACK_V1,
  ],
]);

export function resolvePinnedRulePack(binding: RulePackBinding): DetailingRulePack {
  const key = `${binding.rulePackId}@${binding.rulePackVersion}`;
  const found = BUILTIN_DETAILING_RULE_PACKS.get(key);
  if (!found) {
    throw new RangeError(
      `Pinned RulePack '${key}' is not registered in this engine build. Existing projects are never silently migrated to a different RulePack version.`,
    );
  }
  return found;
}

export function validateBarApplicabilityUnderRulePack(params: {
  readonly rulePack: DetailingRulePack;
  readonly barRole: 'footing-flexural-mat' | 'column-starter-dowel';
  readonly diameterMm: number;
  readonly steelGradeId: string;
}): readonly string[] {
  const errors: string[] = [];
  if (!(ETHIOPIAN_REBAR_DIAMETERS_MM as readonly number[]).includes(params.diameterMm)) {
    errors.push(`Diameter ${params.diameterMm} mm is not in the Ethiopian nominal bar catalog.`);
  } else {
    const allowedList =
      params.barRole === 'footing-flexural-mat'
        ? params.rulePack.permittedMainFootingBarDiametersMm
        : params.rulePack.permittedDowelBarDiametersMm;
    if (!(allowedList as readonly number[]).includes(params.diameterMm)) {
      errors.push(
        `Diameter Ø${params.diameterMm} mm is not permitted for role '${params.barRole}' under RulePack ${params.rulePack.rulePackId}@${params.rulePack.version} (allowed: ${allowedList.map((d) => `Ø${d}`).join(', ')}).`,
      );
    }
  }

  const grade = ETHIOPIAN_STEEL_GRADES[params.steelGradeId];
  if (!grade) {
    errors.push(`Unknown reinforcing steel grade '${params.steelGradeId}'.`);
  } else if (!params.rulePack.permittedSteelGradeIds.includes(params.steelGradeId)) {
    errors.push(
      `Steel grade '${params.steelGradeId}' (${grade.characteristicYieldStrengthMPa as StressMPa} MPa, ${grade.surfaceProfile}) is not permitted under RulePack ${params.rulePack.rulePackId}@${params.rulePack.version}.`,
    );
  }
  return Object.freeze(errors);
}

// ============================================================================
// 2. PROJECT, BUILDING, LEVEL, GRID & STRUCTURAL OBJECT ENVELOPE RECORDS
// ============================================================================

export interface ProjectRecord {
  readonly projectId: ProjectId;
  readonly name: string;
  readonly projectCode?: string;
  readonly clientName?: string;
  readonly siteLocation?: string;
  readonly currentProjectRevisionId: ProjectRevisionId;
  readonly pinnedRulePack: RulePackBinding;
  readonly preferences: UnitAndDraftingPreferences;
  readonly deliverablePreferencesFingerprint: string;
  readonly bbsCalculationPreferencesFingerprint: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export interface BuildingRecord {
  readonly buildingId: BuildingId;
  readonly projectId: ProjectId;
  readonly name: string;
  readonly worldOriginFrame: Frame3D;
  readonly createdAtIso: string;
}

export interface ReferenceLevelRecord {
  readonly levelId: LevelId;
  readonly buildingId: BuildingId;
  readonly name: string;
  /** Canonical elevation in `mm` relative to project datum `±0.00`. */
  readonly elevationMm: LengthMm;
  readonly sortOrder: number;
}

export interface GridAxisRecord {
  readonly gridAxisId: GridAxisId;
  readonly buildingId: BuildingId;
  readonly label: string;
  readonly family: 'X-line' | 'Y-line' | 'arbitrary';
  readonly startPointMm: Point2D;
  readonly endPointMm: Point2D;
}

/**
 * Element-neutral persisted structural object envelope (`ENG-002`, `ENG-003`, `ENG-006`, `ENG-007`).
 * Keeps engineer-approved canonical inputs strictly separate from derived values and generated artifacts.
 */
export interface StructuralObjectEnvelope<TPayload = Record<string, unknown>> {
  readonly objectId: StructuralObjectId;
  readonly projectId: ProjectId;
  readonly buildingId: BuildingId;
  /** Module element type slug (e.g. `'isolated-footing'` or a Stage 4 non-shipping test fixture type). */
  readonly elementType: string;
  readonly moduleId: string;
  readonly moduleSchemaVersion: number;
  /** Human-readable mark (e.g. `'F1'`, `'F-02'`); mutable label only — identity is always `objectId` (`ENG-003`). */
  readonly humanMark: string;
  readonly localFrame: Frame3D;
  /** Monotonically increasing revision counter incremented on every authoritative input edit. */
  readonly authoritativeRevision: number;
  /** Authoritative engineer-approved input payload in canonical internal units (`mm`, `N`, `MPa`, `kg`, `rad`). */
  readonly authoritativeInput: TPayload;
  readonly canonicalInputFingerprint: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

// ============================================================================
// 3. PERSISTENT BAR IDENTITY & EDIT-STABLE BAR-MARK LEDGER
// ============================================================================

export interface PersistentBarIdentityRecord {
  readonly persistentBarId: PersistentBarId;
  readonly projectId: ProjectId;
  readonly ownerObjectId: StructuralObjectId;
  readonly barGroupRole: string;
  readonly shapeKey: string;
  readonly barMark: string;
  readonly barMarkNumber: number;
  readonly diameterMm: number;
  readonly steelGradeId: string;
  readonly activeInLatestRevision: boolean;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export interface ReconcileObjectBarMarksInput {
  readonly projectId: ProjectId;
  readonly ownerObjectId: StructuralObjectId;
  readonly existingEntries: readonly PersistentBarIdentityRecord[];
  readonly existingHighWaterMarkNumber: number;
  readonly candidates: readonly (RebarGroupCandidate<string> & {
    readonly barGroupRole: string;
    readonly steelGradeId: string;
  })[];
  readonly createBarUuid: () => PersistentBarId;
  readonly nowIso: string;
  readonly markPrefix?: string;
}

export interface ReconcileObjectBarMarksResult {
  readonly entries: readonly PersistentBarIdentityRecord[];
  readonly activeMarksByCandidateId: ReadonlyMap<string, string>;
  readonly nextHighWaterMarkNumber: number;
}

/**
 * Reconciles newly generated reinforcement bar shapes against previously persisted bar identities (`ADR-0005` §3):
 * - Matching `(shapeKey)` retains its exact historical `persistentBarId` and `barMark` (`01`, `02`, ...).
 * - Removing or modifying one bar group marks its old shape inactive (`activeInLatestRevision: false`) without reusing its mark number.
 * - Introducing a brand-new bar shape allocates `nextHighWaterMarkNumber`, guaranteeing zero unexpected renumbering of existing bars.
 */
export function reconcilePersistentObjectBarMarks(
  input: ReconcileObjectBarMarksInput,
): ReconcileObjectBarMarksResult {
  const existingByShape = new Map<
    string,
    { readonly barMark: string; readonly barMarkNumber: number; readonly record: PersistentBarIdentityRecord }
  >();
  for (const rec of input.existingEntries) {
    existingByShape.set(rec.shapeKey, {
      barMark: rec.barMark,
      barMarkNumber: rec.barMarkNumber,
      record: rec,
    });
  }

  const allocation = allocatePersistentBarMarks(input.candidates, {
    existingByShapeKey: new Map(
      [...existingByShape.entries()].map(([k, v]) => [
        k,
        { barMark: v.barMark, barMarkNumber: v.barMarkNumber },
      ]),
    ),
    nextAvailableBarMarkNumber: Math.max(1, input.existingHighWaterMarkNumber),
    prefix: input.markPrefix ?? '',
    zeroPadDigits: 2,
  });

  const candidateMetaById = new Map(input.candidates.map((c) => [c.id, c]));
  const activeShapeKeys = new Set<string>();
  const activeMarksByCandidateId = new Map<string, string>();
  const updatedRecordsByShape = new Map<string, PersistentBarIdentityRecord>();

  // Start with existing records marked inactive unless reactivated below
  for (const rec of input.existingEntries) {
    updatedRecordsByShape.set(
      rec.shapeKey,
      Object.freeze({
        ...rec,
        activeInLatestRevision: false,
      }),
    );
  }

  for (const group of allocation.groups) {
    activeShapeKeys.add(group.shapeKey);
    for (const memberId of group.memberIds) {
      activeMarksByCandidateId.set(memberId, group.barMark);
    }
    const firstMemberId = group.memberIds[0]!;
    const meta = candidateMetaById.get(firstMemberId)!;
    const prior = existingByShape.get(group.shapeKey)?.record;

    if (prior) {
      updatedRecordsByShape.set(
        group.shapeKey,
        Object.freeze({
          ...prior,
          barGroupRole: meta.barGroupRole,
          steelGradeId: meta.steelGradeId,
          activeInLatestRevision: true,
          updatedAtIso: input.nowIso,
        }),
      );
    } else {
      updatedRecordsByShape.set(
        group.shapeKey,
        Object.freeze({
          persistentBarId: assertValidUuid<PersistentBarId>(
            input.createBarUuid(),
            'persistentBarId',
          ),
          projectId: input.projectId,
          ownerObjectId: input.ownerObjectId,
          barGroupRole: meta.barGroupRole,
          shapeKey: group.shapeKey,
          barMark: group.barMark,
          barMarkNumber: group.barMarkNumber,
          diameterMm: meta.barDiameterMm,
          steelGradeId: meta.steelGradeId,
          activeInLatestRevision: true,
          createdAtIso: input.nowIso,
          updatedAtIso: input.nowIso,
        }),
      );
    }
  }

  const sortedEntries = [...updatedRecordsByShape.values()].sort(
    (a, b) => a.barMarkNumber - b.barMarkNumber,
  );

  return Object.freeze({
    entries: Object.freeze(sortedEntries),
    activeMarksByCandidateId,
    nextHighWaterMarkNumber: allocation.nextAvailableBarMarkNumber,
  });
}

// ============================================================================
// 4. ARTIFACT SLOTS, IMMUTABLE REVISIONS & SCOPED INVALIDATION
// ============================================================================

export interface ArtifactSlotRecord {
  readonly artifactId: ArtifactId;
  readonly projectId: ProjectId;
  readonly ownerObjectId: StructuralObjectId;
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly currentRevisionId: ArtifactRevisionId | null;
  readonly freshnessState: ArtifactFreshnessState;
  readonly reviewState: ArtifactReviewState;
  readonly dependsOnDeliverablePreferences: boolean;
  readonly dependsOnBbsPreferences: boolean;
  readonly updatedAtIso: string;
}

export interface ArtifactRevisionRecord {
  readonly revisionId: ArtifactRevisionId;
  readonly artifactId: ArtifactId;
  readonly mediaType: string;
  readonly payloadJson: string | null;
  readonly payloadBytes: Uint8Array | null;
  readonly provenance: ArtifactProvenance;
}

/**
 * Evaluates whether an artifact slot becomes `stale` after a preference update (`ART-003`, `ART-004`, `ADR-0002`):
 * - Pure 3D canonical scene artifacts (`dependsOnDeliverablePreferences = false`, `dependsOnBbsPreferences = false`)
 *   remain `'current'` when display units change!
 * - Drawing/DXF/PDF artifacts (`dependsOnDeliverablePreferences = true`) become `'stale'` when display/scale/callout units change.
 * - Schedule/BBS numeric calculation slots (`dependsOnBbsPreferences = true`, `dependsOnDeliverablePreferences = false`)
 *   only become `'stale'` when `bbsCutLengthMethod`, `bbsCutLengthRoundingStepMm`, or `stockBarLengthMm` changes.
 */
export function evaluateArtifactFreshnessAfterPreferencesChange(params: {
  readonly slot: ArtifactSlotRecord;
  readonly latestRevisionProvenance: ArtifactProvenance | null;
  readonly nextPreferences: UnitAndDraftingPreferences;
}): ArtifactFreshnessState {
  const validPrefs = validateUnitAndDraftingPreferences(params.nextPreferences);
  if (!params.slot.currentRevisionId || !params.latestRevisionProvenance) {
    return params.slot.freshnessState;
  }
  if (params.slot.freshnessState !== 'current') {
    return params.slot.freshnessState;
  }

  const nextDeliverableFp = computeDeliverablePreferencesFingerprint(validPrefs);
  const nextBbsFp = computeBbsCalculationPreferencesFingerprint(validPrefs);

  if (
    params.slot.dependsOnDeliverablePreferences &&
    params.latestRevisionProvenance.deliverablePreferencesFingerprint !== nextDeliverableFp
  ) {
    return 'stale';
  }
  if (
    params.slot.dependsOnBbsPreferences &&
    params.latestRevisionProvenance.bbsCalculationPreferencesFingerprint !== nextBbsFp
  ) {
    return 'stale';
  }
  return 'current';
}

// ============================================================================
// 5. DETERMINISTIC SHA-256 FINGERPRINTING HELPERS
// ============================================================================

function canonicalizeJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number') {
      assertFiniteNumber(value, 'fingerprint number');
      return Object.is(value, -0) ? 0 : value;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const result: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    result[key] = canonicalizeJsonValue(obj[key]);
  }
  return result;
}

export function computeSha256Hex(payload: string | Uint8Array): string {
  return createHash('sha256').update(payload).digest('hex');
}

export function computeCanonicalJsonSha256(value: unknown): string {
  const canonicalJson = JSON.stringify(canonicalizeJsonValue(value));
  return computeSha256Hex(canonicalJson);
}

export function buildArtifactProvenance(params: {
  readonly artifactId: ArtifactId;
  readonly revisionId: ArtifactRevisionId;
  readonly projectRevisionId: ProjectRevisionId;
  readonly sourceObjectId: StructuralObjectId;
  readonly sourceObjectRevision: number;
  readonly moduleId: string;
  readonly moduleVersion: string;
  readonly engineBuild: string;
  readonly rulePack: RulePackBinding;
  readonly canonicalInputFingerprint: string;
  readonly preferences: UnitAndDraftingPreferences;
  readonly payloadJson?: string | null;
  readonly payloadBytes?: Uint8Array | null;
  readonly taskId: TaskId;
  readonly generatedAtIso: string;
}): ArtifactProvenance {
  assertNonEmptyLabel(params.moduleId, 'moduleId');
  assertNonEmptyLabel(params.moduleVersion, 'moduleVersion');
  assertNonEmptyLabel(params.engineBuild, 'engineBuild');
  const hasJson = typeof params.payloadJson === 'string';
  const hasBytes = params.payloadBytes instanceof Uint8Array;
  if (!hasJson && !hasBytes) {
    throw new Error('Artifact revision must include either payloadJson or payloadBytes.');
  }
  const outputContentSha256 = hasBytes
    ? computeSha256Hex(params.payloadBytes!)
    : computeSha256Hex(params.payloadJson!);

  return Object.freeze({
    artifactId: assertValidUuid<ArtifactId>(params.artifactId, 'artifactId'),
    revisionId: assertValidUuid<ArtifactRevisionId>(params.revisionId, 'revisionId'),
    projectRevisionId: assertValidUuid<ProjectRevisionId>(
      params.projectRevisionId,
      'projectRevisionId',
    ),
    sourceObjectId: assertValidUuid<StructuralObjectId>(
      params.sourceObjectId,
      'sourceObjectId',
    ),
    sourceObjectRevision: assertNonNegativeNumber(
      params.sourceObjectRevision,
      'sourceObjectRevision',
    ),
    moduleId: params.moduleId,
    moduleVersion: params.moduleVersion,
    engineBuild: params.engineBuild,
    rulePack: Object.freeze({
      rulePackId: assertValidRulePackId(params.rulePack.rulePackId),
      rulePackVersion: assertNonEmptyLabel(params.rulePack.rulePackVersion, 'rulePackVersion'),
    }),
    canonicalInputFingerprint: assertNonEmptyLabel(
      params.canonicalInputFingerprint,
      'canonicalInputFingerprint',
    ),
    deliverablePreferencesFingerprint: computeDeliverablePreferencesFingerprint(
      params.preferences,
    ),
    bbsCalculationPreferencesFingerprint: computeBbsCalculationPreferencesFingerprint(
      params.preferences,
    ),
    outputContentSha256,
    taskId: assertValidUuid<TaskId>(params.taskId, 'taskId'),
    generatedAtIso: assertNonEmptyLabel(params.generatedAtIso, 'generatedAtIso'),
    limitationNotice: MANDATORY_NON_CERTIFICATION_NOTICE,
  });
}

export type { Point3D };
