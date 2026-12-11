/**
 * Runtime-neutral platform contracts (`@axumatic/platform-contracts`).
 *
 * Owns branded entity UUID identities, explicit relationship contracts, artifact & revision provenance,
 * freshness vs. human review state separation, background task lifecycle contracts, module manifest contracts,
 * and cross-process IPC payload validation helpers (`PR-002`, `ENG-003`..`ENG-007`, `ART-001`..`ART-005`, `TASK-001`..`TASK-003`, `SEC-001`).
 */

import type { UnitAndDraftingPreferences } from '@axumatic/engineering-units';
import { validateUnitAndDraftingPreferences } from '@axumatic/engineering-units';

declare const ID_BRAND: unique symbol;

export type BrandedId<Tag extends string> = string & {
  readonly [ID_BRAND]: Tag;
};

export type ProjectId = BrandedId<'ProjectId'>;
export type BuildingId = BrandedId<'BuildingId'>;
export type LevelId = BrandedId<'LevelId'>;
export type GridAxisId = BrandedId<'GridAxisId'>;
export type StructuralObjectId = BrandedId<'StructuralObjectId'>;
export type RelationshipId = BrandedId<'RelationshipId'>;
export type PersistentBarId = BrandedId<'PersistentBarId'>;
export type ArtifactId = BrandedId<'ArtifactId'>;
export type ArtifactRevisionId = BrandedId<'ArtifactRevisionId'>;
export type ProjectRevisionId = BrandedId<'ProjectRevisionId'>;
export type TaskId = BrandedId<'TaskId'>;
export type RulePackId = BrandedId<'RulePackId'>;

const UUID_V4_OR_CANONICAL_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SLUG_ID_RE = /^[a-z0-9][a-z0-9._:-]{1,127}$/i;

export function assertValidUuid<T extends BrandedId<string>>(
  value: unknown,
  label: string,
): T {
  if (typeof value !== 'string' || !UUID_V4_OR_CANONICAL_RE.test(value)) {
    throw new TypeError(`${label} must be a valid canonical UUID; received ${String(value)}.`);
  }
  return value.toLowerCase() as T;
}

export function assertValidRulePackId(value: unknown): RulePackId {
  if (typeof value !== 'string' || !SLUG_ID_RE.test(value)) {
    throw new TypeError(
      `rulePackId must be an alphanumeric/slug identifier (2..128 chars); received ${String(value)}.`,
    );
  }
  return value as RulePackId;
}

export function assertNonEmptyLabel(
  value: unknown,
  label: string,
  maxLength: number = 200,
): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${label} must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new RangeError(`${label} cannot be empty.`);
  }
  if (trimmed.length > maxLength) {
    throw new RangeError(`${label} cannot exceed ${maxLength} characters.`);
  }
  if (trimmed.includes('\u0000')) {
    throw new RangeError(`${label} cannot contain NUL bytes.`);
  }
  return trimmed;
}

/**
 * Mandatory engineering responsibility & non-certification notice (`PR-007`, V1 Spec §§1–6, 18, 24).
 */
export const MANDATORY_NON_CERTIFICATION_NOTICE =
  'Draft for engineering review — Generated from engineer-approved inputs. Axumatic does not perform structural analysis or certify structural adequacy.' as const;

/**
 * V1 Spec §18: Validation classes strictly limited to Input validity, Geometric consistency,
 * and Output consistency (never structural adequacy / pass-fail code certification).
 */
export type ValidationClass =
  | 'input-validity'
  | 'geometric-consistency'
  | 'output-consistency';

export type ValidationSeverity = 'error' | 'warning' | 'hold-incomplete' | 'advisory';

export interface ValidationIssue {
  readonly code: string;
  readonly validationClass: ValidationClass;
  readonly severity: ValidationSeverity;
  readonly fieldPath?: string;
  readonly message: string;
  readonly clauseReference?: string;
}

export type ValidationOutcomeStatus = 'valid' | 'hold-incomplete' | 'invalid';

export interface ValidationReport {
  readonly status: ValidationOutcomeStatus;
  readonly issues: readonly ValidationIssue[];
}

/**
 * Freshness vs. human review state separation (`ART-003`).
 * Stale output is never presented as current; human review is never structural certification.
 */
export type ArtifactFreshnessState = 'current' | 'stale' | 'failed' | 'uninitialized';

export type ArtifactReviewState =
  | 'draft-unreviewed'
  | 'reviewed-for-drafting'
  | 'changes-requested';

export type ArtifactKind =
  | 'drawing-2d'
  | 'scene-3d'
  | 'reinforcement-schedule'
  | 'bar-bending-schedule'
  | 'export-dxf'
  | 'export-dwg'
  | 'export-pdf'
  | 'export-xlsx'
  | 'export-manifest';

export interface RulePackBinding {
  readonly rulePackId: RulePackId;
  readonly rulePackVersion: string;
}

/**
 * Immutable provenance recorded on every generated artifact revision (`ART-001`, `ART-002`, V1 Spec §17).
 */
export interface ArtifactProvenance {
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
  readonly deliverablePreferencesFingerprint: string;
  readonly bbsCalculationPreferencesFingerprint: string;
  readonly outputContentSha256: string;
  readonly taskId: TaskId;
  readonly generatedAtIso: string;
  readonly limitationNotice: typeof MANDATORY_NON_CERTIFICATION_NOTICE;
}

/**
 * Explicit engineer-confirmed structural relationship (`ENG-005`).
 * Geometric proximity or contact NEVER infers connectivity.
 */
export type StructuralRelationshipKind =
  | 'located-at-level'
  | 'aligned-to-grid-intersection'
  | 'supports-column-or-pedestal';

export interface ExplicitRelationshipRecord {
  readonly relationshipId: RelationshipId;
  readonly projectId: ProjectId;
  readonly kind: StructuralRelationshipKind;
  readonly sourceObjectId: StructuralObjectId;
  readonly targetEntityId: LevelId | GridAxisId | StructuralObjectId;
  readonly targetEntityKind: 'level' | 'grid-axis' | 'structural-object';
  readonly confirmedByEngineer: true;
  readonly createdAtIso: string;
}

/**
 * Background task lifecycle (`TASK-001`..`TASK-003`).
 */
export type BackgroundTaskState =
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface BackgroundTaskRecord {
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly targetObjectId?: StructuralObjectId;
  readonly kind: 'generate-element-artifacts' | 'export-deliverable-bundle';
  readonly state: BackgroundTaskState;
  readonly progressPercent: number;
  readonly message: string;
  readonly sourceCanonicalFingerprint: string;
  readonly startedAtIso: string;
  readonly updatedAtIso: string;
  readonly errorMessage?: string;
}

/**
 * Element-neutral structural module contract (`ENG-006`, `ENG-007`, `OD-011`).
 * Core platform services orchestrate modules exclusively through this interface without footing-specific branches.
 */
export interface StructuralModuleManifest {
  readonly moduleId: string;
  readonly moduleVersion: string;
  readonly elementType: string;
  readonly displayName: string;
  readonly shippingInPhase1: boolean;
  readonly supportedArtifactKinds: readonly ArtifactKind[];
}

/** Serializable snapshot of the persistent bar-mark ledger (`ADR-0005` §3) carried into module generation. */
export interface PersistentBarMarkState {
  readonly entries: readonly {
    readonly shapeKey: string;
    readonly barMark: string;
    readonly barMarkNumber: number;
  }[];
  readonly nextAvailableBarMarkNumber: number;
  readonly markPrefix?: string;
}

/**
 * A reinforcement shape candidate for persistent bar-mark reconciliation (`ADR-0005` §3).
 * Structurally compatible with `RebarGroupCandidate` in `@axumatic/engineering-geometry`
 * plus the project-domain metadata the ledger persists.
 */
export interface PersistentBarShapeCandidate {
  readonly id: string;
  readonly outerCornerVerticesMm: readonly {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  }[];
  readonly barDiameterMm: number;
  readonly innerMandrelRadiusMm: number;
  /** Detailing role of the bar group (e.g. `'footing-flexural-mat'`). */
  readonly barGroupRole: string;
  readonly steelGradeId: string;
}

export interface ModuleGenerationContext {
  readonly projectId: ProjectId;
  readonly projectRevisionId: ProjectRevisionId;
  readonly objectId: StructuralObjectId;
  readonly objectRevision: number;
  readonly elementMark: string;
  readonly rulePack: RulePackBinding;
  readonly preferences: UnitAndDraftingPreferences;
  readonly engineBuild: string;
  readonly taskId: TaskId;
  /** When present, modules must assign bar marks from this ledger state (`ADR-0005` edit-stability). */
  readonly persistentBarMarks?: PersistentBarMarkState;
}

export interface GeneratedArtifactDraft {
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly mediaType: string;
  readonly payloadJson?: string;
  readonly payloadBytes?: Uint8Array;
  readonly dependsOnDeliverablePreferences: boolean;
  readonly dependsOnBbsPreferences: boolean;
  /**
   * Reinforcement shape candidates whose persistent bar marks the application layer
   * reconciles against the `.axp` ledger after successful generation (`ADR-0005` §3).
   */
  readonly barShapeCandidates?: readonly PersistentBarShapeCandidate[];
}

export interface StructuralDetailingModule<TInput = unknown> {
  readonly manifest: StructuralModuleManifest;
  validateInput(rawInput: unknown, rulePack: RulePackBinding): ValidationReport & {
    readonly normalizedInput?: TInput;
  };
  computeCanonicalInputFingerprint(normalizedInput: TInput, rulePack: RulePackBinding): string;
  generateArtifacts(
    normalizedInput: TInput,
    context: ModuleGenerationContext,
  ): Promise<{
    readonly validation: ValidationReport;
    readonly artifacts: readonly GeneratedArtifactDraft[];
  }>;
}

/**
 * Strict untrusted IPC payload validators (`SEC-001`, `SEC-002`).
 */
export interface ValidatedCreateProjectIpcRequest {
  readonly projectName: string;
  readonly preferences: UnitAndDraftingPreferences;
}

export function validateCreateProjectIpcPayload(
  rawProjectName: unknown,
  rawPreferences: unknown,
  fallbackPresetPreferences: UnitAndDraftingPreferences,
): ValidatedCreateProjectIpcRequest {
  const projectName = assertNonEmptyLabel(rawProjectName, 'Project name', 120);
  const preferences =
    rawPreferences !== undefined
      ? validateUnitAndDraftingPreferences(rawPreferences)
      : validateUnitAndDraftingPreferences(fallbackPresetPreferences);
  return Object.freeze({ projectName, preferences });
}

export function validateOpenProjectPathIpcPayload(rawPath: unknown): string {
  if (typeof rawPath !== 'string') {
    throw new TypeError('Project file path must be a string.');
  }
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\u0000')) {
    throw new RangeError('Invalid project file path.');
  }
  if (!/\.axp$/i.test(trimmed)) {
    throw new RangeError('Only Axumatic project files (.axp) may be opened.');
  }
  return trimmed;
}
