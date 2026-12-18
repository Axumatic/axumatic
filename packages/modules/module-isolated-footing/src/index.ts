/**
 * `@axumatic/module-isolated-footing` — Axumatic structural detailing module for isolated
 * (pad) footings (`OD-004`, Roadmap Phase 1 Step 4).
 *
 * Approved configuration (V1 core + the Isolated-Footing Form & Detailing Workflow spec):
 * - Rectangular or square rigid pad footing on soil, engineer-entered plan/thickness/levels.
 * - Bottom reinforcement mat: two orthogonal groups (`alongLength` = X-direction bars running
 *   parallel to the plan X axis and distributed across Y; `alongWidth` = Y-direction bars),
 *   each straight or with 90° end hooks; explicit inner mandrel diameter on input.
 * - Optional top mat (`reinforcement.topMat`) with its own lower-layer direction convention.
 * - Optional starter bars / column dowels (`starterBars`) — engineer-supplied quantities and
 *   anchorage dimensions only; no development/lap/anchorage design is ever performed.
 * - Optional separate pedestal prism (`pedestal`), optional ground level and blinding
 *   (`constructionDetails`, drawing/quantity representation only), optional `gridReference`.
 * - Column above the support is geometry only (no column design).
 *
 * What this module computes (pure, deterministic, `ADR-0004` / `ADR-0005`):
 * - Bar positions across each group's distribution axis (uniform; central-band/outer-band
 *   zoning for transverse bars on rectangular plans per ADR-0004 β/γ rule).
 * - Bottom-mat layer Z elevations from bottom clear cover and the two group diameters.
 * - Bent-bar envelope fit checks against the concrete cover envelope.
 * - BBS cut lengths under the project's `bbsCutLengthMethod` (mandrel-centerline-arc or
 *   bend-deduction-2d) with the ISO 3766 disclosure labels, catalog masses, and
 *   shape-key-based persistent bar marks (`assignDeterministicBarMarks`).
 *
 * What this module NEVER does: structural analysis, reinforcement design, code
 * certification of adequacy. Validation classes are strictly `input-validity` and
 * `geometric-consistency` (V1 Spec §18). Outputs carry
 * {@link MANDATORY_NON_CERTIFICATION_NOTICE}.
 *
 * Known scope boundaries (disclosed, not silently approximated):
 * - DXF/DWG/PDF/XLSX exporters are roadmap Step 5 (`exchange-*` packages); this module
 *   emits the deterministic JSON payloads those exporters will consume.
 * - Bent-bar geometry uses the idealized outer-leg / tangent-setback model of ADR-0004;
 *   fabricator mandrel practice is validated against ES EN 1992-1-1:2015 Table 8.1N minima
 *   as a non-blocking advisory only (the engineer owns input acceptance).
 */

import {
  allocatePersistentBarMarks,
  assignDeterministicBarMarks,
  computeBarCutLengthMm,
  computeBottomMatLayerElevationsMm,
  computeCanonicalBarShapeKey,
  computeTopMatLayerElevationsMm,
  distributeBarsUniformly,
  distributeRectangularFootingBands,
  point3,
  verifyBentBarEnvelopeFit,
  type BbsCutLengthBreakdown,
  type Point3D,
  type RebarGroupCandidate,
  type UniformBarDistributionResult,
} from '@axumatic/engineering-geometry';
import {
  ETHIOPIAN_STEEL_GRADES,
  describeBbsCutLengthMethod,
  getRebarCatalogEntry,
  labelBbsShapeDimensions,
  isEthiopianRebarDiameterMm,
  resolveEc2Table8_1NMandrel,
  type BbsCutLengthMethod,
  type ReinforcingSteelGradeSpec,
} from '@axumatic/engineering-units';
import {
  computeCanonicalJsonSha256,
  resolvePinnedRulePack,
  validateBarApplicabilityUnderRulePack,
  type DetailingRulePack,
} from '@axumatic/engineering-domain';
import {
  MANDATORY_NON_CERTIFICATION_NOTICE,
  type ArtifactKind,
  type GeneratedArtifactDraft,
  type ModuleGenerationContext,
  type PersistentBarMarkState,
  type PersistentBarShapeCandidate,
  type RulePackBinding,
  type StructuralDetailingModule,
  type StructuralModuleManifest,
  type ValidationClass,
  type ValidationIssue,
  type ValidationOutcomeStatus,
  type ValidationReport,
  type ValidationSeverity,
} from '@axumatic/platform-contracts';
import { reportJobProgress, throwIfJobCancelled } from '@axumatic/platform-application';

// ============================================================================
// 1. INPUT SCHEMA (raw input === normalized input — V1 has no hidden defaults
//    beyond optional `description` / `startOffsetMm` / `hookHeightMm`)
// ============================================================================

export interface IsolatedFootingBarGroupInput {
  /** Nominal bar diameter (`mm`, Ethiopian catalog). */
  readonly barDiameterMm: number;
  /** Target center-to-center spacing (`mm`). Mutually exclusive with `count`. */
  readonly spacingMm?: number;
  /** Explicit bar count. Mutually exclusive with `spacingMm`. */
  readonly count?: number;
  /** Additional clear offset at the distribution start edge beyond `coverSideMm` (`mm`, default `0`). */
  readonly startOffsetMm?: number;
  /** Outer vertical leg height of 90° end legs (`mm`, `0` = straight bars). */
  readonly hookHeightMm?: number;
  /**
   * Bar shape for the mat run. Ethiopian footing practice uses straight bars
   * (BS 8666 shape 00), U-bars (shape 21, both ends bent) or staggered L-bars
   * (shape 11, one end bent, alternate bars mirrored). When omitted the legacy
   * rule applies: `hookHeightMm > 0` means `'u-bar'`, otherwise `'straight'`.
   */
  readonly barShape?: 'straight' | 'u-bar' | 'l-bar';
}

/**
 * Optional pedestal prism between footing and column (Form & Detailing Workflow §3C).
 * Position is the prism centre offset from the FOOTING centre; when omitted the pedestal
 * aligns with the column centre. Dimensions are always engineer-supplied — never derived.
 */
export interface IsolatedFootingPedestalInput {
  readonly lengthMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly positionXmm?: number;
  readonly positionYmm?: number;
}

/**
 * Optional starter bars / column dowels (§3D3). All anchorage dimensions are
 * engineer-supplied; this module performs NO development-length, lap-length or
 * anchorage-adequacy design (§12).
 */
export interface IsolatedFootingStarterBarsInput {
  readonly barDiameterMm: number;
  /** Total number of dowel bars (`>= 1`). */
  readonly quantity: number;
  readonly arrangement: 'rectangular-ring' | 'explicit-positions';
  /** Rectangular-ring: clear offset from each column face to the bar centreline (`mm`, `>= 0`). */
  readonly offsetFromColumnFaceMm?: number;
  /** Explicit-positions: bar centreline offsets from the footing centre (`mm`). */
  readonly positions?: readonly (readonly [number, number])[];
  /** Vertical projection above the footing/support top face (`mm`, `> 0`). */
  readonly projectionAboveSupportMm: number;
  /** Vertical embedment into the footing (`mm`, `> 0`, must fit above bottom cover). */
  readonly embedmentIntoFootingMm: number;
  readonly shape: 'straight' | 'bent-90-bottom';
  /** Bent-90-bottom: horizontal bottom leg length (`mm`, engineer-supplied). */
  readonly bottomHookLengthMm?: number;
  /** Free-text connection/embedment information into the supported column (presentation). */
  readonly connectionNote?: string;
}

/** Optional construction-interface representation (§5) — drawing/quantity data only. */
export interface IsolatedFootingConstructionDetailsInput {
  /** Existing ground level elevation on the project datum (`mm`). */
  readonly groundLevelMm?: number;
  /** Plain blinding concrete under the footing — no material grade is assumed. */
  readonly blinding?: {
    readonly thicknessMm: number;
    /** Blinding extends this far beyond every footing face (`mm`, `>= 0`). */
    readonly extensionMm: number;
  };
}

/** Top mat (§3D2): mirrored stacking convention with its own lower-layer direction. */
export interface IsolatedFootingTopMatInput {
  /** Which direction occupies the LOWER top-mat layer (the other stacks above it). */
  readonly topMatLowerDirection: 'alongLength' | 'alongWidth';
  readonly alongLength: IsolatedFootingBarGroupInput;
  readonly alongWidth: IsolatedFootingBarGroupInput;
}

export interface NormalizedIsolatedFootingBarGroupInput {
  readonly barDiameterMm: number;
  readonly spacingMm?: number;
  readonly count?: number;
  readonly startOffsetMm: number;
  readonly hookHeightMm: number;
  readonly barShape: 'straight' | 'u-bar' | 'l-bar';
}

export interface NormalizedIsolatedFootingStarterBarsInput {
  readonly barDiameterMm: number;
  readonly quantity: number;
  readonly arrangement: 'rectangular-ring' | 'explicit-positions';
  readonly offsetFromColumnFaceMm: number;
  /** Explicit positions (explicit-positions mode only; omitted otherwise so normalized input round-trips). */
  readonly positions?: readonly (readonly [number, number])[];
  readonly projectionAboveSupportMm: number;
  readonly embedmentIntoFootingMm: number;
  readonly shape: 'straight' | 'bent-90-bottom';
  /** Bottom hook leg length (bent-90-bottom only; omitted otherwise). */
  readonly bottomHookLengthMm?: number;
  readonly connectionNote: string;
}

export interface NormalizedIsolatedFootingInput {
  readonly footingMark: string;
  readonly description: string;
  /** Optional structural grid reference (e.g. `A/1`) — identification/presentation (§3A). */
  readonly gridReference: string;
  /** Plan dimension along the local X axis (`mm`). */
  readonly planLengthMm: number;
  /** Plan dimension along the local Y axis (`mm`). */
  readonly planWidthMm: number;
  readonly thicknessMm: number;
  /** Top of footing elevation (TOF), project datum (`mm`). Must equal `bottomLevelMm + thicknessMm`. */
  readonly topLevelMm: number;
  /** Bottom of footing elevation (BOF), project datum (`mm`). Derived as `topLevelMm - thicknessMm`; stored explicitly for provenance. */
  readonly bottomLevelMm: number;
  /** Rotation of the plan X axis about vertical (`deg`, `0..360`). */
  readonly orientationDeg: number;
  readonly column: {
    readonly lengthMm: number;
    readonly widthMm: number;
    /** Column center offset from plan center along local X (`mm`). */
    readonly positionXmm: number;
    /** Column center offset from plan center along local Y (`mm`). */
    readonly positionYmm: number;
    /** Column stub height above its support face (`mm`, `>= 0`). With a pedestal present the stub rises above the pedestal top. */
    readonly pedestalHeightMm: number;
  };
  /** Optional pedestal prism on the footing (§3C). Absent = no pedestal (legacy behavior). */
  readonly pedestal?: IsolatedFootingPedestalInput;
  /** Concrete grade identifier (recorded on deliverables; no mix design is performed). */
  readonly concreteGradeId: string;
  /** Reinforcing steel grade identifier (`CES 101` / `ISO 6935-2` catalog). */
  readonly steelGradeId: string;
  readonly reinforcement: {
    readonly coverBottomMm: number;
    readonly coverTopMm: number;
    readonly coverSideMm: number;
    /** Which direction occupies the LOWER bottom-mat layer (the other is stacked above it). */
    readonly bottomMatLowerDirection: 'alongLength' | 'alongWidth';
    readonly bottomMat: {
      readonly alongLength: NormalizedIsolatedFootingBarGroupInput;
      readonly alongWidth: NormalizedIsolatedFootingBarGroupInput;
    };
    /** Optional top mat (§3D2) — validated and generated only when present. */
    readonly topMat?: {
      readonly topMatLowerDirection: 'alongLength' | 'alongWidth';
      readonly alongLength: NormalizedIsolatedFootingBarGroupInput;
      readonly alongWidth: NormalizedIsolatedFootingBarGroupInput;
    };
  };
  /** Optional starter bars / column dowels (§3D3) — engineer-supplied anchorage data only. */
  readonly starterBars?: NormalizedIsolatedFootingStarterBarsInput;
  /** Optional construction-interface details (§5) — drawing/quantity representation only. */
  readonly constructionDetails?: {
    readonly groundLevelMm?: number;
    readonly blinding?: { readonly thicknessMm: number; readonly extensionMm: number };
  };
  /** Inner mandrel diameter used for bends (`mm`). Required — stated on schedules per ES ISO 3766:2003 Clause 6.2. */
  readonly innerMandrelDiameterMm: number;
}

// ============================================================================
// 2. VALIDATION HELPERS
// ============================================================================

type Direction = 'alongLength' | 'alongWidth';

const FIT_TOLERANCE_MM = 1e-6;
const LEVEL_CONSISTENCY_TOLERANCE_MM = 0.1;
const MAX_FOOTING_MARK_LENGTH = 50;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_GRADE_ID_LENGTH = 64;

const TOP_LEVEL_KEYS = Object.freeze([
  'footingMark',
  'description',
  'gridReference',
  'planLengthMm',
  'planWidthMm',
  'thicknessMm',
  'topLevelMm',
  'bottomLevelMm',
  'orientationDeg',
  'column',
  'pedestal',
  'concreteGradeId',
  'steelGradeId',
  'reinforcement',
  'starterBars',
  'constructionDetails',
  'innerMandrelDiameterMm',
]);
const COLUMN_KEYS = Object.freeze([
  'lengthMm',
  'widthMm',
  'positionXmm',
  'positionYmm',
  'pedestalHeightMm',
]);
const PEDESTAL_KEYS = Object.freeze([
  'lengthMm',
  'widthMm',
  'heightMm',
  'positionXmm',
  'positionYmm',
]);
const REINFORCEMENT_KEYS = Object.freeze([
  'coverBottomMm',
  'coverTopMm',
  'coverSideMm',
  'bottomMatLowerDirection',
  'bottomMat',
  'topMat',
]);
const TOP_MAT_KEYS = Object.freeze(['topMatLowerDirection', 'alongLength', 'alongWidth']);
const BOTTOM_MAT_KEYS = Object.freeze(['alongLength', 'alongWidth']);
const BAR_GROUP_KEYS = Object.freeze([
  'barDiameterMm',
  'spacingMm',
  'count',
  'startOffsetMm',
  'hookHeightMm',
  'barShape',
]);
const STARTER_BARS_KEYS = Object.freeze([
  'barDiameterMm',
  'quantity',
  'arrangement',
  'offsetFromColumnFaceMm',
  'positions',
  'projectionAboveSupportMm',
  'embedmentIntoFootingMm',
  'shape',
  'bottomHookLengthMm',
  'connectionNote',
]);
const CONSTRUCTION_DETAILS_KEYS = Object.freeze(['groundLevelMm', 'blinding']);
const BLINDING_KEYS = Object.freeze(['thicknessMm', 'extensionMm']);
const MAX_GRID_REFERENCE_LENGTH = 50;
const MAX_CONNECTION_NOTE_LENGTH = 200;

class IssueCollector {
  readonly issues: ValidationIssue[] = [];

  push(
    code: string,
    validationClass: ValidationClass,
    severity: ValidationSeverity,
    message: string,
    fieldPath?: string,
    clauseReference?: string,
  ): void {
    this.issues.push({
      code,
      validationClass,
      severity,
      ...(fieldPath !== undefined ? { fieldPath } : {}),
      message,
      ...(clauseReference !== undefined ? { clauseReference } : {}),
    });
  }

  error(code: string, fieldPath: string, message: string): void {
    this.push(code, 'input-validity', 'error', message, fieldPath);
  }

  geometricError(code: string, fieldPath: string, message: string): void {
    this.push(code, 'geometric-consistency', 'error', message, fieldPath);
  }

  hold(code: string, fieldPath: string, message: string): void {
    this.push(code, 'input-validity', 'hold-incomplete', message, fieldPath);
  }

  advisory(
    code: string,
    fieldPath: string,
    message: string,
    clauseReference?: string,
  ): void {
    this.push(code, 'geometric-consistency', 'advisory', message, fieldPath, clauseReference);
  }

  get errorCount(): number {
    return this.issues.filter((i) => i.severity === 'error').length;
  }

  get holdCount(): number {
    return this.issues.filter((i) => i.severity === 'hold-incomplete').length;
  }

  status(): ValidationOutcomeStatus {
    if (this.errorCount > 0) return 'invalid';
    if (this.holdCount > 0) return 'hold-incomplete';
    return 'valid';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
  raw: Record<string, unknown>,
  allowed: readonly string[],
  parentPath: string,
  collector: IssueCollector,
): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) {
      collector.error(
        'UNKNOWN_FIELD',
        parentPath ? `${parentPath}.${key}` : key,
        `Unknown field '${parentPath ? `${parentPath}.${key}` : key}'. Supported V1 isolated-footing fields: ${allowed.join(', ')}.`,
      );
    }
  }
}

function readNumberField(
  raw: Record<string, unknown>,
  fieldPath: string,
  collector: IssueCollector,
  options: {
    readonly required?: boolean;
    readonly defaultValue?: number;
    readonly minExclusive?: number;
    readonly min?: number;
    readonly max?: number;
    readonly integer?: boolean;
  } = {},
): number | undefined {
  const value = raw[fieldPath.includes('.') ? fieldPath.slice(fieldPath.lastIndexOf('.') + 1) : fieldPath];
  if (value === undefined || value === null) {
    if (options.required) {
      collector.hold(
        'MISSING_REQUIRED_FIELD',
        fieldPath,
        `Required numeric input '${fieldPath}' is missing — provide the engineer-approved value.`,
      );
      return undefined;
    }
    return options.defaultValue;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    collector.error('NOT_A_NUMBER', fieldPath, `'${fieldPath}' must be a finite number.`);
    return undefined;
  }
  if (options.integer && !Number.isInteger(value)) {
    collector.error('NOT_AN_INTEGER', fieldPath, `'${fieldPath}' must be an integer.`);
    return undefined;
  }
  if (options.minExclusive !== undefined && value <= options.minExclusive) {
    collector.error(
      'OUT_OF_RANGE',
      fieldPath,
      `'${fieldPath}' must be greater than ${options.minExclusive}; received ${value}.`,
    );
    return undefined;
  }
  if (options.min !== undefined && value < options.min) {
    collector.error(
      'OUT_OF_RANGE',
      fieldPath,
      `'${fieldPath}' must be at least ${options.min}; received ${value}.`,
    );
    return undefined;
  }
  if (options.max !== undefined && value > options.max) {
    collector.error(
      'OUT_OF_RANGE',
      fieldPath,
      `'${fieldPath}' must be at most ${options.max}; received ${value}.`,
    );
    return undefined;
  }
  return value;
}

function readNestedNumber(
  parent: Record<string, unknown>,
  parentPath: string,
  key: string,
  collector: IssueCollector,
  options: {
    readonly required?: boolean;
    readonly defaultValue?: number;
    readonly minExclusive?: number;
    readonly min?: number;
    readonly max?: number;
    readonly integer?: boolean;
  } = {},
): number | undefined {
  const value = parent[key];
  const fieldPath = `${parentPath}.${key}`;
  if (value === undefined || value === null) {
    if (options.required) {
      collector.hold(
        'MISSING_REQUIRED_FIELD',
        fieldPath,
        `Required numeric input '${fieldPath}' is missing — provide the engineer-approved value.`,
      );
      return undefined;
    }
    return options.defaultValue;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    collector.error('NOT_A_NUMBER', fieldPath, `'${fieldPath}' must be a finite number.`);
    return undefined;
  }
  if (options.integer && !Number.isInteger(value)) {
    collector.error('NOT_AN_INTEGER', fieldPath, `'${fieldPath}' must be an integer.`);
    return undefined;
  }
  if (options.minExclusive !== undefined && value <= options.minExclusive) {
    collector.error(
      'OUT_OF_RANGE',
      fieldPath,
      `'${fieldPath}' must be greater than ${options.minExclusive}; received ${value}.`,
    );
    return undefined;
  }
  if (options.min !== undefined && value < options.min) {
    collector.error(
      'OUT_OF_RANGE',
      fieldPath,
      `'${fieldPath}' must be at least ${options.min}; received ${value}.`,
    );
    return undefined;
  }
  if (options.max !== undefined && value > options.max) {
    collector.error(
      'OUT_OF_RANGE',
      fieldPath,
      `'${fieldPath}' must be at most ${options.max}; received ${value}.`,
    );
    return undefined;
  }
  return value;
}

function readRequiredString(
  raw: Record<string, unknown>,
  fieldPath: string,
  collector: IssueCollector,
  maxLength: number,
): string | undefined {
  const value = raw[fieldPath];
  if (value === undefined || value === null || value === '') {
    collector.hold(
      'MISSING_REQUIRED_FIELD',
      fieldPath,
      `Required input '${fieldPath}' is missing — provide the engineer-approved value.`,
    );
    return undefined;
  }
  if (typeof value !== 'string') {
    collector.error('NOT_A_STRING', fieldPath, `'${fieldPath}' must be a string.`);
    return undefined;
  }
  if (value.length > maxLength) {
    collector.error(
      'OUT_OF_RANGE',
      fieldPath,
      `'${fieldPath}' must be at most ${maxLength} characters; received ${value.length}.`,
    );
    return undefined;
  }
  return value;
}

// ============================================================================
// 3. BAR-GROUP PLANNING (shared by validation dry-runs and artifact generation)
// ============================================================================

interface BarGroupPlan {
  readonly mat: 'bottom' | 'top';
  readonly direction: Direction;
  /** Local plan axis the bars RUN along. */
  readonly runAxis: 'x' | 'y';
  /** Local plan axis the bars are DISTRIBUTED along. */
  readonly distributionAxis: 'x' | 'y';
  readonly runSpanMm: number;
  readonly distributionSpanMm: number;
  readonly barLengthOuterMm: number;
  readonly barDiameterMm: number;
  readonly hookHeightMm: number;
  readonly barShape: 'straight' | 'u-bar' | 'l-bar';
  readonly layer: 'lower' | 'upper';
  readonly layerCenterZMm: number;
  readonly count: number;
  /** Bar center coordinates along the distribution axis, measured from its start face. */
  readonly positionsMm: readonly number[];
  readonly actualPitchMm: number;
  readonly zoning: 'uniform' | 'central-outer-bands';
  readonly zoningSummary?: {
    readonly aspectRatioBeta: number;
    readonly centralBandFraction: number;
    readonly centralBandCount: number;
    readonly eachOuterBandCount: number;
  };
  readonly shapeKey: string;
  readonly shapeDescription: string;
  /** Outer-to-outer polyline in the bar's local frame (x = run direction, z up from the bar centerline). */
  readonly outerPolylineMm: readonly Point3D[];
  readonly outerLegLengthsMm: readonly number[];
  readonly bendAnglesDeg: readonly number[];
  readonly cut: BbsCutLengthBreakdown;
  readonly barMark: string;
}

function uniformDistribution(params: {
  readonly spanMm: number;
  readonly startCoverMm: number;
  readonly endCoverMm: number;
  readonly barDiameterMm: number;
  readonly spacingMm?: number;
  readonly count?: number;
}): UniformBarDistributionResult {
  if (params.count !== undefined) {
    const available = params.spanMm - params.startCoverMm - params.endCoverMm - params.barDiameterMm;
    const derivedPitch =
      params.count > 1 ? Math.max(available / (params.count - 1), params.barDiameterMm) : params.barDiameterMm;
    return distributeBarsUniformly({
      memberSpanMm: params.spanMm,
      startClearCoverMm: params.startCoverMm,
      endClearCoverMm: params.endCoverMm,
      barDiameterMm: params.barDiameterMm,
      targetSpacingMm: derivedPitch,
      explicitCount: params.count,
    });
  }
  return distributeBarsUniformly({
    memberSpanMm: params.spanMm,
    startClearCoverMm: params.startCoverMm,
    endClearCoverMm: params.endCoverMm,
    barDiameterMm: params.barDiameterMm,
    targetSpacingMm: params.spacingMm!,
  });
}

function planBarGroup(params: {
  readonly mat: 'bottom' | 'top';
  readonly direction: Direction;
  readonly input: NormalizedIsolatedFootingInput;
  readonly method: BbsCutLengthMethod;
  readonly layer: 'lower' | 'upper';
  readonly layerCenterZMm: number;
}): BarGroupPlan {
  const { direction, input } = params;
  const group =
    params.mat === 'top'
      ? input.reinforcement.topMat![direction]
      : input.reinforcement.bottomMat[direction];
  const coverSide = input.reinforcement.coverSideMm;
  const planLength = input.planLengthMm;
  const planWidth = input.planWidthMm;
  const longIsLength = planLength >= planWidth;
  const longDimensionMm = longIsLength ? planLength : planWidth;
  const shortDimensionMm = longIsLength ? planWidth : planLength;

  const runAxis: 'x' | 'y' = direction === 'alongLength' ? 'x' : 'y';
  const distributionAxis: 'x' | 'y' = direction === 'alongLength' ? 'y' : 'x';
  const runSpanMm = direction === 'alongLength' ? planLength : planWidth;
  const distributionSpanMm = direction === 'alongLength' ? planWidth : planLength;
  const barLengthOuterMm = runSpanMm - 2 * coverSide;

  // Central-band/outer-band zoning (ADR-0004) applies to bars distributed across
  // the LONG plan dimension of a rectangular plan (beta > 1); square plans and bars
  // distributed across the short dimension use uniform placement.
  const bandZoningApplies =
    distributionSpanMm >= longDimensionMm - FIT_TOLERANCE_MM &&
    longDimensionMm > shortDimensionMm + FIT_TOLERANCE_MM;

  if (bandZoningApplies && group.startOffsetMm !== 0) {
    throw new RangeError(
      `startOffsetMm (${group.startOffsetMm}) is not supported for central-band/outer-band zoned bars distributed across the long plan dimension (beta > 1) — the ADR-0004 zoning assumes symmetric end covers. Use startOffsetMm = 0 for '${direction}'.`,
    );
  }

  let positions: readonly number[];
  let actualPitchMm: number;
  let zoning: BarGroupPlan['zoning'] = 'uniform';
  let zoningSummary: BarGroupPlan['zoningSummary'];

  if (bandZoningApplies) {
    let totalBarCount: number;
    if (group.count !== undefined) {
      totalBarCount = group.count;
    } else {
      const preliminary = uniformDistribution({
        spanMm: distributionSpanMm,
        startCoverMm: coverSide,
        endCoverMm: coverSide,
        barDiameterMm: group.barDiameterMm,
        spacingMm: group.spacingMm,
      });
      totalBarCount = preliminary.count;
    }
    const bands = distributeRectangularFootingBands({
      longDimensionMm: distributionSpanMm,
      shortDimensionMm: longIsLength ? shortDimensionMm : shortDimensionMm,
      endClearCoverMm: coverSide,
      barDiameterMm: group.barDiameterMm,
      totalBarCount,
    });
    positions = bands.allPositionsMm;
    actualPitchMm = positions.length > 1 ? (positions[positions.length - 1]! - positions[0]!) / (positions.length - 1) : 0;
    zoning = 'central-outer-bands';
    zoningSummary = {
      aspectRatioBeta: bands.aspectRatioBeta,
      centralBandFraction: bands.centralBandFraction,
      centralBandCount: bands.centralBandCount,
      eachOuterBandCount: bands.eachOuterBandCount,
    };
  } else {
    const uniform = uniformDistribution({
      spanMm: distributionSpanMm,
      startCoverMm: coverSide + group.startOffsetMm,
      endCoverMm: coverSide,
      barDiameterMm: group.barDiameterMm,
      spacingMm: group.spacingMm,
      count: group.count,
    });
    positions = uniform.positionsMm;
    actualPitchMm = uniform.actualPitchMm;
  }

  // Bottom-mat legs turn upward (toward the top face); top-mat legs turn downward
  // (toward the footing) — mirrored outer polylines give distinct canonical shape keys.
  // U-bar: both ends bent (BS 8666 shape 21). L-bar: one end bent (shape 11); the
  // staggered mirror is a placement convention — the scheduled shape stays one L.
  const hookSign = params.mat === 'top' ? -1 : 1;
  const barShape = group.barShape;
  const outerPolylineMm: readonly Point3D[] =
    barShape === 'u-bar'
      ? [
          point3(0, 0, hookSign * group.hookHeightMm),
          point3(0, 0, 0),
          point3(barLengthOuterMm, 0, 0),
          point3(barLengthOuterMm, 0, hookSign * group.hookHeightMm),
        ]
      : barShape === 'l-bar'
        ? [
            point3(0, 0, hookSign * group.hookHeightMm),
            point3(0, 0, 0),
            point3(barLengthOuterMm, 0, 0),
          ]
        : [point3(0, 0, 0), point3(barLengthOuterMm, 0, 0)];

  const outerLegLengthsMm: readonly number[] =
    barShape === 'u-bar'
      ? [group.hookHeightMm, barLengthOuterMm, group.hookHeightMm]
      : barShape === 'l-bar'
        ? [group.hookHeightMm, barLengthOuterMm]
        : [barLengthOuterMm];
  const bendAnglesDeg: readonly number[] =
    barShape === 'u-bar' ? [90, 90] : barShape === 'l-bar' ? [90] : [];

  const shapeKey = computeCanonicalBarShapeKey({
    outerCornerVerticesMm: outerPolylineMm,
    barDiameterMm: group.barDiameterMm,
    innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
  });

  const cut = computeBarCutLengthMm({
    outerLegLengthsMm,
    bendAnglesRad: bendAnglesDeg.map((deg) => (deg * Math.PI) / 180),
    barDiameterMm: group.barDiameterMm,
    innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
    method: params.method,
  });

  return {
    mat: params.mat,
    direction,
    runAxis,
    distributionAxis,
    runSpanMm,
    distributionSpanMm,
    barLengthOuterMm,
    barDiameterMm: group.barDiameterMm,
    hookHeightMm: group.hookHeightMm,
    barShape,
    layer: params.layer,
    layerCenterZMm: params.layerCenterZMm,
    count: positions.length,
    positionsMm: positions,
    actualPitchMm,
    zoning,
    ...(zoningSummary !== undefined ? { zoningSummary } : {}),
    shapeKey,
    shapeDescription:
      barShape === 'u-bar'
        ? params.mat === 'top'
          ? 'U-bar with 90 degree downturned end hooks'
          : 'U-bar with 90 degree upturned end hooks'
        : barShape === 'l-bar'
          ? params.mat === 'top'
            ? 'L-bar with 90 degree downturned end leg, staggered'
            : 'L-bar with 90 degree upturned end leg, staggered'
          : 'Straight bar',
    outerPolylineMm,
    outerLegLengthsMm,
    bendAnglesDeg,
    cut,
    barMark: '', // assigned below
  };
}

interface StarterBarPlan {
  readonly barDiameterMm: number;
  readonly quantity: number;
  /** Plan positions of the dowel centrelines (footing-centre frame, `mm`). */
  readonly positionsMm: readonly (readonly [number, number])[];
  /** Z of the dowel bottom end (footing-local, `0` = bottom face). */
  readonly zFromMm: number;
  /** Z of the dowel top end (footing-local). */
  readonly zToMm: number;
  readonly shape: 'straight' | 'bent-90-bottom';
  readonly bottomHookLengthMm: number;
  readonly arrangement: 'rectangular-ring' | 'explicit-positions';
  readonly arrangementConvention: string;
  readonly connectionNote: string;
  readonly shapeKey: string;
  readonly shapeDescription: string;
  /** Canonical outer polyline (local frame: x = hook leg toward the column centre, z up). */
  readonly outerPolylineMm: readonly Point3D[];
  readonly outerLegLengthsMm: readonly number[];
  readonly bendAnglesDeg: readonly number[];
  readonly cut: BbsCutLengthBreakdown;
  readonly barMark: string;
}

/**
 * Rectangular-ring dowel placement convention (documented for review, spec §3D3):
 * bar centrelines lie on the rectangle obtained by offsetting each column face INWARD
 * by `offsetFromColumnFaceMm`; bars are placed at equal arc-length spacing along that
 * closed rectangle starting at the +X/+Y corner going clockwise in plan view, at
 * `s_k = (k + 0.5) · P / N` so no bar sits exactly on a corner. Exact resulting
 * positions are recorded in every output; the stored engineer inputs are never modified.
 */
const STARTER_RING_CONVENTION =
  'rectangular-ring: bar centrelines offset inward from each column face by offsetFromColumnFaceMm; equal arc-length spacing along the offset rectangle from the +X/+Y corner clockwise, s_k = (k + 0.5)·P/N. Exact positions recorded in outputs.';
const STARTER_EXPLICIT_CONVENTION = 'explicit-positions: engineer-supplied [xMm, yMm] offsets from the footing centre.';

function planStarterBars(input: NormalizedIsolatedFootingInput, method: BbsCutLengthMethod): StarterBarPlan {
  const starter = input.starterBars!;
  const col = input.column;

  let positions: (readonly [number, number])[];
  if (starter.arrangement === 'explicit-positions') {
    positions = (starter.positions ?? []).map(([x, y]) => [x, y] as const);
  } else {
    // Rectangular-ring: offset rectangle through the bar centrelines.
    const halfX = col.lengthMm / 2 - starter.offsetFromColumnFaceMm;
    const halfY = col.widthMm / 2 - starter.offsetFromColumnFaceMm;
    const perimeter = 2 * (2 * halfX + 2 * halfY);
    positions = [];
    for (let k = 0; k < starter.quantity; k += 1) {
      const s = ((k + 0.5) * perimeter) / starter.quantity;
      // Walk clockwise from the +X/+Y corner: +X edge (right→left along +Y side... clockwise in plan
      // with +X right / +Y up means: start corner (+halfX, +halfY), first travel along -X on the +Y edge).
      let remaining = s;
      const edges: readonly (readonly [readonly [number, number], readonly [number, number]])[] = [
        [
          [col.positionXmm + halfX, col.positionYmm + halfY],
          [col.positionXmm - halfX, col.positionYmm + halfY],
        ],
        [
          [col.positionXmm - halfX, col.positionYmm + halfY],
          [col.positionXmm - halfX, col.positionYmm - halfY],
        ],
        [
          [col.positionXmm - halfX, col.positionYmm - halfY],
          [col.positionXmm + halfX, col.positionYmm - halfY],
        ],
        [
          [col.positionXmm + halfX, col.positionYmm - halfY],
          [col.positionXmm + halfX, col.positionYmm + halfY],
        ],
      ];
      let placed = false;
      for (let edgeIndex = 0; edgeIndex < edges.length; edgeIndex += 1) {
        const [from, to] = edges[edgeIndex]!;
        const edgeLength = Math.hypot(to[0] - from[0], to[1] - from[1]);
        const isLastEdge = edgeIndex === edges.length - 1;
        if (remaining <= edgeLength || isLastEdge) {
          const t = edgeLength === 0 ? 0 : Math.min(Math.max(remaining / edgeLength, 0), 1);
          positions.push([
            round6(from[0] + (to[0] - from[0]) * t),
            round6(from[1] + (to[1] - from[1]) * t),
          ] as const);
          placed = true;
          break;
        }
        remaining -= edgeLength;
      }
      if (!placed) {
        positions.push([round6(col.positionXmm + halfX), round6(col.positionYmm + halfY)] as const);
      }
    }
  }

  const zFromMm = input.thicknessMm - starter.embedmentIntoFootingMm;
  const zToMm = input.thicknessMm + starter.projectionAboveSupportMm;
  const verticalOuterMm = zToMm - zFromMm;
  const hookLegMm = starter.bottomHookLengthMm ?? 0;

  // Canonical local frame: hook leg runs +x (toward the column centre at generation time).
  const outerPolylineMm: readonly Point3D[] =
    starter.shape === 'bent-90-bottom'
      ? [
          point3(0, 0, 0),
          point3(hookLegMm, 0, 0),
          point3(hookLegMm, 0, verticalOuterMm),
        ]
      : [point3(0, 0, 0), point3(0, 0, verticalOuterMm)];
  const outerLegLengthsMm: readonly number[] =
    starter.shape === 'bent-90-bottom' ? [hookLegMm, verticalOuterMm] : [verticalOuterMm];
  const bendAnglesDeg: readonly number[] = starter.shape === 'bent-90-bottom' ? [90] : [];

  const shapeKey = computeCanonicalBarShapeKey({
    outerCornerVerticesMm: outerPolylineMm,
    barDiameterMm: starter.barDiameterMm,
    innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
  });
  const cut = computeBarCutLengthMm({
    outerLegLengthsMm,
    bendAnglesRad: bendAnglesDeg.map((deg) => (deg * Math.PI) / 180),
    barDiameterMm: starter.barDiameterMm,
    innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
    method,
  });

  return {
    barDiameterMm: starter.barDiameterMm,
    quantity: starter.quantity,
    positionsMm: positions,
    zFromMm,
    zToMm,
    shape: starter.shape,
    bottomHookLengthMm: hookLegMm,
    arrangement: starter.arrangement,
    arrangementConvention:
      starter.arrangement === 'explicit-positions' ? STARTER_EXPLICIT_CONVENTION : STARTER_RING_CONVENTION,
    connectionNote: starter.connectionNote,
    shapeKey,
    shapeDescription:
      starter.shape === 'bent-90-bottom'
        ? 'Dowel bar with 90 degree bottom hook toward the column centre'
        : 'Straight dowel bar',
    outerPolylineMm,
    outerLegLengthsMm,
    bendAnglesDeg,
    cut,
    barMark: '', // assigned below
  };
}

interface FootingModel {
  /** Bottom-mat groups followed by top-mat groups (when enabled). */
  readonly groups: readonly BarGroupPlan[];
  readonly starterBars?: StarterBarPlan;
  readonly lowerLayerCenterZMm: number;
  readonly upperLayerCenterZMm: number;
  readonly outerTopLayerCenterZMm?: number;
  readonly innerTopLayerCenterZMm?: number;
  readonly barShapeCandidates: readonly PersistentBarShapeCandidate[];
  readonly quantities: {
    readonly planAreaMm2: number;
    readonly padConcreteMm3: number;
    readonly pedestalConcreteMm3: number;
    readonly blindingVolumeMm3: number;
  };
}

function buildFootingModel(
  input: NormalizedIsolatedFootingInput,
  method: BbsCutLengthMethod,
  markState?: PersistentBarMarkState,
): FootingModel {
  const lowerDirection = input.reinforcement.bottomMatLowerDirection;
  const upperDirection: Direction = lowerDirection === 'alongLength' ? 'alongWidth' : 'alongLength';
  const lowerGroup = input.reinforcement.bottomMat[lowerDirection];
  const upperGroup = input.reinforcement.bottomMat[upperDirection];

  const layers = computeBottomMatLayerElevationsMm({
    bottomClearCoverMm: input.reinforcement.coverBottomMm,
    lowerLayerBarDiameterMm: lowerGroup.barDiameterMm,
    upperLayerBarDiameterMm: upperGroup.barDiameterMm,
  });

  const lowerPlan = planBarGroup({
    mat: 'bottom',
    direction: lowerDirection,
    input,
    method,
    layer: 'lower',
    layerCenterZMm: layers.lowerLayerCenterZMm,
  });
  const upperPlan = planBarGroup({
    mat: 'bottom',
    direction: upperDirection,
    input,
    method,
    layer: 'upper',
    layerCenterZMm: layers.upperLayerCenterZMm,
  });

  // Optional top mat (§3D2): mirrored stacking under the top face.
  let outerTopPlan: BarGroupPlan | undefined;
  let innerTopPlan: BarGroupPlan | undefined;
  let outerTopLayerCenterZMm: number | undefined;
  let innerTopLayerCenterZMm: number | undefined;
  const topMat = input.reinforcement.topMat;
  if (topMat) {
    const topLowerDirection = topMat.topMatLowerDirection;
    const topUpperDirection: Direction = topLowerDirection === 'alongLength' ? 'alongWidth' : 'alongLength';
    const topLayers = computeTopMatLayerElevationsMm({
      memberThicknessMm: input.thicknessMm,
      topClearCoverMm: input.reinforcement.coverTopMm,
      outerTopLayerBarDiameterMm: topMat[topUpperDirection].barDiameterMm,
      innerTopLayerBarDiameterMm: topMat[topLowerDirection].barDiameterMm,
    });
    outerTopLayerCenterZMm = topLayers.outerTopLayerCenterZMm;
    innerTopLayerCenterZMm = topLayers.innerTopLayerCenterZMm;
    innerTopPlan = planBarGroup({
      mat: 'top',
      direction: topLowerDirection,
      input,
      method,
      layer: 'lower',
      layerCenterZMm: topLayers.innerTopLayerCenterZMm,
    });
    outerTopPlan = planBarGroup({
      mat: 'top',
      direction: topUpperDirection,
      input,
      method,
      layer: 'upper',
      layerCenterZMm: topLayers.outerTopLayerCenterZMm,
    });
  }

  const starterBarsPlan = input.starterBars ? planStarterBars(input, method) : undefined;

  // Persistent bar marks from canonical shape identity (ADR-0005): identical shapes
  // share one mark; fixed candidate order keeps marks deterministic (01, 02, ...).
  const candidates: RebarGroupCandidate<string>[] = [
    {
      id: 'alongLength',
      outerCornerVerticesMm: (lowerPlan.direction === 'alongLength' ? lowerPlan : upperPlan).outerPolylineMm,
      barDiameterMm: (lowerPlan.direction === 'alongLength' ? lowerPlan : upperPlan).barDiameterMm,
      innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
    },
    {
      id: 'alongWidth',
      outerCornerVerticesMm: (lowerPlan.direction === 'alongWidth' ? lowerPlan : upperPlan).outerPolylineMm,
      barDiameterMm: (lowerPlan.direction === 'alongWidth' ? lowerPlan : upperPlan).barDiameterMm,
      innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
    },
  ];
  const planCandidateIds = new Map<BarGroupPlan, string>([
    [lowerPlan, lowerPlan.direction === 'alongLength' ? 'alongLength' : 'alongWidth'],
    [upperPlan, upperPlan.direction === 'alongLength' ? 'alongLength' : 'alongWidth'],
  ]);
  if (innerTopPlan && outerTopPlan) {
    candidates.push(
      {
        id: 'top-alongLength',
        outerCornerVerticesMm: (innerTopPlan.direction === 'alongLength' ? innerTopPlan : outerTopPlan)
          .outerPolylineMm,
        barDiameterMm: (innerTopPlan.direction === 'alongLength' ? innerTopPlan : outerTopPlan).barDiameterMm,
        innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
      },
      {
        id: 'top-alongWidth',
        outerCornerVerticesMm: (innerTopPlan.direction === 'alongWidth' ? innerTopPlan : outerTopPlan)
          .outerPolylineMm,
        barDiameterMm: (innerTopPlan.direction === 'alongWidth' ? innerTopPlan : outerTopPlan).barDiameterMm,
        innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
      },
    );
    planCandidateIds.set(innerTopPlan, innerTopPlan.direction === 'alongLength' ? 'top-alongLength' : 'top-alongWidth');
    planCandidateIds.set(outerTopPlan, outerTopPlan.direction === 'alongLength' ? 'top-alongLength' : 'top-alongWidth');
  }
  if (starterBarsPlan) {
    candidates.push({
      id: 'starter-bars',
      outerCornerVerticesMm: starterBarsPlan.outerPolylineMm,
      barDiameterMm: starterBarsPlan.barDiameterMm,
      innerMandrelRadiusMm: input.innerMandrelDiameterMm / 2,
    });
  }

  // Persistent bar marks (ADR-0005 §3): when the application hands us the project
  // ledger state, marks are allocated edit-stably against it; the service reconciles
  // and persists the returned candidates after successful generation. Without ledger
  // state (pure/direct calls) marks fall back to deterministic shape-order assignment.
  const markGroups = markState
    ? allocatePersistentBarMarks(candidates, {
        existingByShapeKey: new Map(
          markState.entries.map((entry) => [
            entry.shapeKey,
            { barMark: entry.barMark, barMarkNumber: entry.barMarkNumber },
          ]),
        ),
        nextAvailableBarMarkNumber: markState.nextAvailableBarMarkNumber,
        prefix: markState.markPrefix ?? '',
      }).groups
    : assignDeterministicBarMarks(candidates);
  const markByCandidateId = new Map<string, string>();
  for (const markGroup of markGroups) {
    for (const memberId of markGroup.memberIds) {
      markByCandidateId.set(memberId, markGroup.barMark);
    }
  }

  const bottomGroups: BarGroupPlan[] = [lowerPlan, upperPlan]
    .map((plan) => ({ ...plan, barMark: markByCandidateId.get(planCandidateIds.get(plan)!)! }))
    .sort((a, b) => (a.direction === 'alongLength' ? -1 : 1));
  const topGroups: BarGroupPlan[] =
    innerTopPlan && outerTopPlan
      ? [innerTopPlan, outerTopPlan]
          .map((plan) => ({ ...plan, barMark: markByCandidateId.get(planCandidateIds.get(plan)!)! }))
          .sort((a, b) => (a.direction === 'alongLength' ? -1 : 1))
      : [];

  const starterBarsResolved = starterBarsPlan
    ? { ...starterBarsPlan, barMark: markByCandidateId.get('starter-bars')! }
    : undefined;

  // Derived quantities (category B data — never overwrites engineer inputs).
  const planAreaMm2 = input.planLengthMm * input.planWidthMm;
  const padConcreteMm3 = planAreaMm2 * input.thicknessMm;
  const pedestal = input.pedestal;
  const pedestalConcreteMm3 = pedestal ? pedestal.lengthMm * pedestal.widthMm * pedestal.heightMm : 0;
  const blinding = input.constructionDetails?.blinding;
  const blindingVolumeMm3 = blinding
    ? (input.planLengthMm + 2 * blinding.extensionMm) *
      (input.planWidthMm + 2 * blinding.extensionMm) *
      blinding.thicknessMm
    : 0;

  return {
    groups: [...bottomGroups, ...topGroups],
    ...(starterBarsResolved !== undefined ? { starterBars: starterBarsResolved } : {}),
    lowerLayerCenterZMm: layers.lowerLayerCenterZMm,
    upperLayerCenterZMm: layers.upperLayerCenterZMm,
    ...(outerTopLayerCenterZMm !== undefined ? { outerTopLayerCenterZMm } : {}),
    ...(innerTopLayerCenterZMm !== undefined ? { innerTopLayerCenterZMm } : {}),
    barShapeCandidates: candidates.map((candidate) => ({
      id: candidate.id,
      outerCornerVerticesMm: candidate.outerCornerVerticesMm.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      barDiameterMm: candidate.barDiameterMm,
      innerMandrelRadiusMm: candidate.innerMandrelRadiusMm,
      barGroupRole: candidate.id === 'starter-bars' ? 'column-starter-bar' : 'footing-flexural-mat',
      steelGradeId: input.steelGradeId,
    })),
    quantities: {
      planAreaMm2,
      padConcreteMm3,
      pedestalConcreteMm3,
      blindingVolumeMm3,
    },
  };
}

// ============================================================================
// 4. VALIDATION
// ============================================================================

function validateBarGroupInput(
  raw: unknown,
  fieldPath: string,
  collector: IssueCollector,
): void {
  if (!isPlainObject(raw)) {
    collector.error('NOT_AN_OBJECT', fieldPath, `'${fieldPath}' must be an object.`);
    return;
  }
  rejectUnknownKeys(raw, BAR_GROUP_KEYS, fieldPath, collector);
  const groupRaw = raw;

  const diameter = readNestedNumber(groupRaw, fieldPath, 'barDiameterMm', collector, {
    required: true,
    minExclusive: 0,
  });
  const spacing = readNestedNumber(groupRaw, fieldPath, 'spacingMm', collector, {
    minExclusive: 0,
  });
  const count = readNestedNumber(groupRaw, fieldPath, 'count', collector, {
    min: 1,
    integer: true,
  });
  readNestedNumber(groupRaw, fieldPath, 'startOffsetMm', collector, { defaultValue: 0, min: 0 });
  const hookHeight = readNestedNumber(groupRaw, fieldPath, 'hookHeightMm', collector, {
    defaultValue: 0,
    min: 0,
  });

  const barShapeRaw = groupRaw['barShape'];
  if (barShapeRaw !== undefined && barShapeRaw !== null) {
    if (barShapeRaw !== 'straight' && barShapeRaw !== 'u-bar' && barShapeRaw !== 'l-bar') {
      collector.error(
        'BAR_SHAPE_UNKNOWN',
        `${fieldPath}.barShape`,
        `'${fieldPath}.barShape' must be one of 'straight', 'u-bar', 'l-bar'.`,
      );
    } else if (barShapeRaw === 'straight' && (hookHeight ?? 0) > 0) {
      collector.error(
        'BAR_SHAPE_HOOK_CONTRADICTORY',
        `${fieldPath}.barShape`,
        `'${fieldPath}.barShape' is 'straight' but hookHeightMm is set — use 'u-bar'/'l-bar' or remove the leg height.`,
      );
    } else if (barShapeRaw !== 'straight' && !((hookHeight ?? 0) > 0)) {
      collector.error(
        'BAR_SHAPE_REQUIRES_LEG',
        `${fieldPath}.hookHeightMm`,
        `'${fieldPath}.barShape' '${barShapeRaw}' requires a positive hookHeightMm end-leg height.`,
      );
    }
  }

  const spacingPresent = groupRaw['spacingMm'] !== undefined && groupRaw['spacingMm'] !== null;
  const countPresent = groupRaw['count'] !== undefined && groupRaw['count'] !== null;
  if (spacingPresent && countPresent) {
    collector.error(
      'BAR_COUNT_CONTRADICTORY',
      fieldPath,
      `'${fieldPath}' must define exactly one of spacingMm or count — both were provided.`,
    );
  } else if (!spacingPresent && !countPresent) {
    collector.hold(
      'MISSING_REQUIRED_FIELD',
      fieldPath,
      `'${fieldPath}' must define exactly one of spacingMm or count — none was provided.`,
    );
  }

  if (diameter !== undefined && !isEthiopianRebarDiameterMm(diameter)) {
    collector.error(
      'BAR_DIAMETER_NOT_IN_CATALOG',
      `${fieldPath}.barDiameterMm`,
      `Bar diameter Ø${diameter} mm is not in the Ethiopian nominal rebar catalog (6, 8, 10, 12, 14, 16, 20, 24, 25, 28, 32, 40 mm).`,
    );
  }
}

function resolveBarShape(groupRaw: Record<string, unknown>): 'straight' | 'u-bar' | 'l-bar' {
  const raw = groupRaw['barShape'];
  const hook =
    typeof groupRaw['hookHeightMm'] === 'number' && Number.isFinite(groupRaw['hookHeightMm'])
      ? groupRaw['hookHeightMm']
      : 0;
  if (raw === 'u-bar' || raw === 'l-bar' || raw === 'straight') return raw;
  return hook > 0 ? 'u-bar' : 'straight';
}

function normalizeBarGroupInput(
  source: Record<string, unknown>,
): NormalizedIsolatedFootingBarGroupInput | undefined {
  const d = source['barDiameterMm'];
  const s = source['spacingMm'];
  const c = source['count'];
  const o = source['startOffsetMm'];
  const h = source['hookHeightMm'];
  if (typeof d !== 'number' || !Number.isFinite(d)) return undefined;
  return {
    barDiameterMm: d,
    ...(typeof s === 'number' && Number.isFinite(s) ? { spacingMm: s } : {}),
    ...(typeof c === 'number' && Number.isFinite(c) ? { count: c } : {}),
    startOffsetMm: typeof o === 'number' && Number.isFinite(o) ? o : 0,
    hookHeightMm: typeof h === 'number' && Number.isFinite(h) ? h : 0,
    barShape: resolveBarShape(source),
  };
}

function validateInputInternal(
  rawInput: unknown,
  rulePackBinding: RulePackBinding,
): {
  readonly report: ValidationReport;
  readonly normalized?: NormalizedIsolatedFootingInput;
  readonly rulePack: DetailingRulePack;
} {
  const rulePack = resolvePinnedRulePack(rulePackBinding);
  const collector = new IssueCollector();

  if (!isPlainObject(rawInput)) {
    collector.error(
      'INPUT_NOT_OBJECT',
      '',
      'Isolated-footing input must be a JSON object with the V1 supported-case fields.',
    );
    return { report: { status: collector.status(), issues: collector.issues }, rulePack };
  }
  const raw = rawInput;
  rejectUnknownKeys(raw, TOP_LEVEL_KEYS, '', collector);

  // topMat (§3D2) is validated as an optional configuration block in the reinforcement
  // section below — when present it must be complete and geometrically feasible; when
  // absent no top mat is generated (never silently approximated).
  if (raw['reinforcement'] !== undefined && isPlainObject(raw['reinforcement'])) {
    rejectUnknownKeys(raw['reinforcement'], REINFORCEMENT_KEYS, 'reinforcement', collector);
  }

  const footingMark = readRequiredString(raw, 'footingMark', collector, MAX_FOOTING_MARK_LENGTH);
  let description = '';
  if (raw['description'] !== undefined && raw['description'] !== null) {
    if (typeof raw['description'] !== 'string') {
      collector.error('NOT_A_STRING', 'description', "'description' must be a string.");
    } else if ((raw['description'] as string).length > MAX_DESCRIPTION_LENGTH) {
      collector.error(
        'OUT_OF_RANGE',
        'description',
        `'description' must be at most ${MAX_DESCRIPTION_LENGTH} characters.`,
      );
    } else {
      description = raw['description'];
    }
  }

  // Optional structural grid reference (§3A) — identification/presentation only.
  let gridReference = '';
  if (raw['gridReference'] !== undefined && raw['gridReference'] !== null && raw['gridReference'] !== '') {
    const value = raw['gridReference'];
    if (typeof value !== 'string') {
      collector.error('NOT_A_STRING', 'gridReference', "'gridReference' must be a string.");
    } else if (value.length > MAX_GRID_REFERENCE_LENGTH) {
      collector.error(
        'OUT_OF_RANGE',
        'gridReference',
        `'gridReference' must be at most ${MAX_GRID_REFERENCE_LENGTH} characters; received ${value.length}.`,
      );
    } else {
      gridReference = value;
    }
  }

  const planLengthMm = readNumberField(raw, 'planLengthMm', collector, { required: true, minExclusive: 0 });
  const planWidthMm = readNumberField(raw, 'planWidthMm', collector, { required: true, minExclusive: 0 });
  const thicknessMm = readNumberField(raw, 'thicknessMm', collector, { required: true, minExclusive: 0 });
  const topLevelMm = readNumberField(raw, 'topLevelMm', collector, { required: true });
  const bottomLevelMm = readNumberField(raw, 'bottomLevelMm', collector, { required: true });
  const orientationDeg = readNumberField(raw, 'orientationDeg', collector, {
    required: true,
    min: 0,
    max: 360,
  });
  const concreteGradeId = readRequiredString(raw, 'concreteGradeId', collector, MAX_GRADE_ID_LENGTH);
  const steelGradeId = readRequiredString(raw, 'steelGradeId', collector, MAX_GRADE_ID_LENGTH);
  const innerMandrelDiameterMm = readNumberField(raw, 'innerMandrelDiameterMm', collector, {
    required: true,
    minExclusive: 0,
  });

  // Column geometry
  let column: NormalizedIsolatedFootingInput['column'] | undefined;
  {
    const columnRaw = raw['column'];
    if (columnRaw === undefined || columnRaw === null) {
      collector.hold(
        'MISSING_REQUIRED_FIELD',
        'column',
        "Required input 'column' is missing — provide the column geometry above the footing.",
      );
    } else if (!isPlainObject(columnRaw)) {
      collector.error('NOT_AN_OBJECT', 'column', "'column' must be an object.");
    } else {
      rejectUnknownKeys(columnRaw, COLUMN_KEYS, 'column', collector);
      const columnLengthMm = readNestedNumber(columnRaw, 'column', 'lengthMm', collector, {
        required: true,
        minExclusive: 0,
      });
      const columnWidthMm = readNestedNumber(columnRaw, 'column', 'widthMm', collector, {
        required: true,
        minExclusive: 0,
      });
      const positionXmm = readNestedNumber(columnRaw, 'column', 'positionXmm', collector, {
        required: true,
      });
      const positionYmm = readNestedNumber(columnRaw, 'column', 'positionYmm', collector, {
        required: true,
      });
      const pedestalHeightMm = readNestedNumber(columnRaw, 'column', 'pedestalHeightMm', collector, {
        required: true,
        min: 0,
      });
      if (
        columnLengthMm !== undefined &&
        columnWidthMm !== undefined &&
        positionXmm !== undefined &&
        positionYmm !== undefined &&
        pedestalHeightMm !== undefined
      ) {
        column = {
          lengthMm: columnLengthMm,
          widthMm: columnWidthMm,
          positionXmm,
          positionYmm,
          pedestalHeightMm,
        };
      }
    }
  }

  // Optional pedestal prism (§3C) — dims always engineer-supplied, never derived.
  let pedestal: NormalizedIsolatedFootingInput['pedestal'] | undefined;
  {
    const pedestalRaw = raw['pedestal'];
    if (pedestalRaw !== undefined && pedestalRaw !== null) {
      if (!isPlainObject(pedestalRaw)) {
        collector.error('NOT_AN_OBJECT', 'pedestal', "'pedestal' must be an object.");
      } else {
        rejectUnknownKeys(pedestalRaw, PEDESTAL_KEYS, 'pedestal', collector);
        const pedestalLengthMm = readNestedNumber(pedestalRaw, 'pedestal', 'lengthMm', collector, {
          required: true,
          minExclusive: 0,
        });
        const pedestalWidthMm = readNestedNumber(pedestalRaw, 'pedestal', 'widthMm', collector, {
          required: true,
          minExclusive: 0,
        });
        const pedestalHeightMm = readNestedNumber(pedestalRaw, 'pedestal', 'heightMm', collector, {
          required: true,
          minExclusive: 0,
        });
        const pedestalPositionXmm = readNestedNumber(pedestalRaw, 'pedestal', 'positionXmm', collector, {});
        const pedestalPositionYmm = readNestedNumber(pedestalRaw, 'pedestal', 'positionYmm', collector, {});
        if (
          pedestalLengthMm !== undefined &&
          pedestalWidthMm !== undefined &&
          pedestalHeightMm !== undefined
        ) {
          pedestal = {
            lengthMm: pedestalLengthMm,
            widthMm: pedestalWidthMm,
            heightMm: pedestalHeightMm,
            ...(pedestalPositionXmm !== undefined ? { positionXmm: pedestalPositionXmm } : {}),
            ...(pedestalPositionYmm !== undefined ? { positionYmm: pedestalPositionYmm } : {}),
          };
        }
      }
    }
  }

  // Reinforcement covers + mat structure
  let reinforcement: NormalizedIsolatedFootingInput['reinforcement'] | undefined;
  {
    const reinforcementRaw = raw['reinforcement'];
    if (reinforcementRaw === undefined || reinforcementRaw === null) {
      collector.hold(
        'MISSING_REQUIRED_FIELD',
        'reinforcement',
        "Required input 'reinforcement' is missing — provide covers, lower-layer direction, and the bottom mat groups.",
      );
    } else if (!isPlainObject(reinforcementRaw)) {
      collector.error('NOT_AN_OBJECT', 'reinforcement', "'reinforcement' must be an object.");
    } else {
      const coverBottomMm = readNestedNumber(reinforcementRaw, 'reinforcement', 'coverBottomMm', collector, {
        required: true,
        minExclusive: 0,
      });
      const coverTopMm = readNestedNumber(reinforcementRaw, 'reinforcement', 'coverTopMm', collector, {
        required: true,
        minExclusive: 0,
      });
      const coverSideMm = readNestedNumber(reinforcementRaw, 'reinforcement', 'coverSideMm', collector, {
        required: true,
        minExclusive: 0,
      });

      let bottomMatLowerDirection: 'alongLength' | 'alongWidth' | undefined;
      const lowerDirectionRaw = reinforcementRaw['bottomMatLowerDirection'];
      if (lowerDirectionRaw === undefined || lowerDirectionRaw === null) {
        collector.hold(
          'MISSING_REQUIRED_FIELD',
          'reinforcement.bottomMatLowerDirection',
          "Required input 'reinforcement.bottomMatLowerDirection' is missing — state which direction occupies the lower mat layer ('alongLength' or 'alongWidth').",
        );
      } else if (lowerDirectionRaw !== 'alongLength' && lowerDirectionRaw !== 'alongWidth') {
        collector.error(
          'INVALID_ENUM',
          'reinforcement.bottomMatLowerDirection',
          `'reinforcement.bottomMatLowerDirection' must be 'alongLength' or 'alongWidth'; received ${JSON.stringify(lowerDirectionRaw)}.`,
        );
      } else {
        bottomMatLowerDirection = lowerDirectionRaw;
      }

      let bottomMat:
        | {
            readonly alongLength: NormalizedIsolatedFootingBarGroupInput;
            readonly alongWidth: NormalizedIsolatedFootingBarGroupInput;
          }
        | undefined;
      const bottomMatRaw = reinforcementRaw['bottomMat'];
      if (bottomMatRaw === undefined || bottomMatRaw === null) {
        collector.hold(
          'MISSING_REQUIRED_FIELD',
          'reinforcement.bottomMat',
          "Required input 'reinforcement.bottomMat' is missing — provide the alongLength and alongWidth bar groups.",
        );
      } else if (!isPlainObject(bottomMatRaw)) {
        collector.error('NOT_AN_OBJECT', 'reinforcement.bottomMat', "'reinforcement.bottomMat' must be an object.");
      } else {
        rejectUnknownKeys(bottomMatRaw, BOTTOM_MAT_KEYS, 'reinforcement.bottomMat', collector);
        for (const direction of ['alongLength', 'alongWidth'] as const) {
          const groupRaw = bottomMatRaw[direction];
          if (groupRaw === undefined || groupRaw === null) {
            collector.hold(
              'MISSING_REQUIRED_FIELD',
              `reinforcement.bottomMat.${direction}`,
              `Required input 'reinforcement.bottomMat.${direction}' is missing.`,
            );
          } else {
            validateBarGroupInput(groupRaw, `reinforcement.bottomMat.${direction}`, collector);
          }
        }
        const alongLengthRaw = bottomMatRaw['alongLength'];
        const alongWidthRaw = bottomMatRaw['alongWidth'];
        if (isPlainObject(alongLengthRaw) && isPlainObject(alongWidthRaw)) {
          const readGroup = (
            source: Record<string, unknown>,
          ): NormalizedIsolatedFootingBarGroupInput | undefined => {
            const d = source['barDiameterMm'];
            const s = source['spacingMm'];
            const c = source['count'];
            const o = source['startOffsetMm'];
            const h = source['hookHeightMm'];
            if (typeof d !== 'number' || !Number.isFinite(d)) return undefined;
            return {
              barDiameterMm: d,
              ...(typeof s === 'number' && Number.isFinite(s) ? { spacingMm: s } : {}),
              ...(typeof c === 'number' && Number.isFinite(c) ? { count: c } : {}),
              startOffsetMm: typeof o === 'number' && Number.isFinite(o) ? o : 0,
              hookHeightMm: typeof h === 'number' && Number.isFinite(h) ? h : 0,
              barShape: resolveBarShape(source),
            };
          };
          const alongLength = readGroup(alongLengthRaw);
          const alongWidth = readGroup(alongWidthRaw);
          if (alongLength && alongWidth) {
            bottomMat = { alongLength, alongWidth };
          }
        }
      }

      // Optional top mat (§3D2): complete block or absent — never partial.
      let topMat:
        | {
            readonly topMatLowerDirection: 'alongLength' | 'alongWidth';
            readonly alongLength: NormalizedIsolatedFootingBarGroupInput;
            readonly alongWidth: NormalizedIsolatedFootingBarGroupInput;
          }
        | undefined;
      const topMatRaw = reinforcementRaw['topMat'];
      if (topMatRaw !== undefined && topMatRaw !== null) {
        if (!isPlainObject(topMatRaw)) {
          collector.error('NOT_AN_OBJECT', 'reinforcement.topMat', "'reinforcement.topMat' must be an object.");
        } else {
          rejectUnknownKeys(topMatRaw, TOP_MAT_KEYS, 'reinforcement.topMat', collector);
          let topMatLowerDirection: 'alongLength' | 'alongWidth' | undefined;
          const topLowerRaw = topMatRaw['topMatLowerDirection'];
          if (topLowerRaw === undefined || topLowerRaw === null) {
            collector.hold(
              'MISSING_REQUIRED_FIELD',
              'reinforcement.topMat.topMatLowerDirection',
              "Required input 'reinforcement.topMat.topMatLowerDirection' is missing — state which direction occupies the lower top-mat layer ('alongLength' or 'alongWidth').",
            );
          } else if (topLowerRaw !== 'alongLength' && topLowerRaw !== 'alongWidth') {
            collector.error(
              'INVALID_ENUM',
              'reinforcement.topMat.topMatLowerDirection',
              `'reinforcement.topMat.topMatLowerDirection' must be 'alongLength' or 'alongWidth'; received ${JSON.stringify(topLowerRaw)}.`,
            );
          } else {
            topMatLowerDirection = topLowerRaw;
          }
          for (const direction of ['alongLength', 'alongWidth'] as const) {
            const groupRaw = topMatRaw[direction];
            if (groupRaw === undefined || groupRaw === null) {
              collector.hold(
                'MISSING_REQUIRED_FIELD',
                `reinforcement.topMat.${direction}`,
                `Required input 'reinforcement.topMat.${direction}' is missing.`,
              );
            } else if (!isPlainObject(groupRaw)) {
              collector.error('NOT_AN_OBJECT', `reinforcement.topMat.${direction}`, `'reinforcement.topMat.${direction}' must be an object.`);
            } else {
              validateBarGroupInput(groupRaw, `reinforcement.topMat.${direction}`, collector);
            }
          }
          const topAlongLength = isPlainObject(topMatRaw['alongLength'])
            ? normalizeBarGroupInput(topMatRaw['alongLength'])
            : undefined;
          const topAlongWidth = isPlainObject(topMatRaw['alongWidth'])
            ? normalizeBarGroupInput(topMatRaw['alongWidth'])
            : undefined;
          if (topMatLowerDirection !== undefined && topAlongLength && topAlongWidth) {
            topMat = {
              topMatLowerDirection,
              alongLength: topAlongLength,
              alongWidth: topAlongWidth,
            };
          }
        }
      }

      if (
        coverBottomMm !== undefined &&
        coverTopMm !== undefined &&
        coverSideMm !== undefined &&
        bottomMatLowerDirection !== undefined &&
        bottomMat !== undefined
      ) {
        reinforcement = {
          coverBottomMm,
          coverTopMm,
          coverSideMm,
          bottomMatLowerDirection,
          bottomMat,
          ...(topMat !== undefined ? { topMat } : {}),
        };
      }
    }
  }

  // Optional starter bars / column dowels (§3D3) — engineer-supplied data only.
  let starterBars: NormalizedIsolatedFootingStarterBarsInput | undefined;
  {
    const starterRaw = raw['starterBars'];
    if (starterRaw !== undefined && starterRaw !== null) {
      if (!isPlainObject(starterRaw)) {
        collector.error('NOT_AN_OBJECT', 'starterBars', "'starterBars' must be an object.");
      } else {
        rejectUnknownKeys(starterRaw, STARTER_BARS_KEYS, 'starterBars', collector);
        const barDiameterMm = readNestedNumber(starterRaw, 'starterBars', 'barDiameterMm', collector, {
          required: true,
          minExclusive: 0,
        });
        const quantity = readNestedNumber(starterRaw, 'starterBars', 'quantity', collector, {
          required: true,
          min: 1,
          integer: true,
        });
        const projectionAboveSupportMm = readNestedNumber(
          starterRaw,
          'starterBars',
          'projectionAboveSupportMm',
          collector,
          { required: true, minExclusive: 0 },
        );
        const embedmentIntoFootingMm = readNestedNumber(
          starterRaw,
          'starterBars',
          'embedmentIntoFootingMm',
          collector,
          { required: true, minExclusive: 0 },
        );
        const offsetFromColumnFaceMm = readNestedNumber(
          starterRaw,
          'starterBars',
          'offsetFromColumnFaceMm',
          collector,
          { defaultValue: 0, min: 0 },
        );

        let arrangement: 'rectangular-ring' | 'explicit-positions' | undefined;
        const arrangementRaw = starterRaw['arrangement'];
        if (arrangementRaw !== 'rectangular-ring' && arrangementRaw !== 'explicit-positions') {
          collector.error(
            'INVALID_ENUM',
            'starterBars.arrangement',
            `'starterBars.arrangement' must be 'rectangular-ring' or 'explicit-positions'; received ${JSON.stringify(arrangementRaw)}.`,
          );
        } else {
          arrangement = arrangementRaw;
        }

        let shape: 'straight' | 'bent-90-bottom' | undefined;
        const shapeRaw = starterRaw['shape'];
        if (shapeRaw !== 'straight' && shapeRaw !== 'bent-90-bottom') {
          collector.error(
            'INVALID_ENUM',
            'starterBars.shape',
            `'starterBars.shape' must be 'straight' or 'bent-90-bottom'; received ${JSON.stringify(shapeRaw)}.`,
          );
        } else {
          shape = shapeRaw;
        }

        let bottomHookLengthMm = 0;
        const hookRaw = starterRaw['bottomHookLengthMm'];
        if (shape === 'bent-90-bottom') {
          bottomHookLengthMm =
            readNestedNumber(starterRaw, 'starterBars', 'bottomHookLengthMm', collector, {
              required: true,
              minExclusive: 0,
            }) ?? 0;
        } else if (hookRaw !== undefined && hookRaw !== null) {
          collector.error(
            'UNEXPECTED_FIELD',
            'starterBars.bottomHookLengthMm',
            "'starterBars.bottomHookLengthMm' only applies when shape is 'bent-90-bottom'.",
          );
        }

        // Positions: required for explicit-positions; forbidden for rectangular-ring.
        let positions: readonly (readonly [number, number])[] = [];
        const positionsRaw = starterRaw['positions'];
        if (arrangement === 'explicit-positions') {
          if (!Array.isArray(positionsRaw) || positionsRaw.length === 0) {
            collector.hold(
              'MISSING_REQUIRED_FIELD',
              'starterBars.positions',
              "Required input 'starterBars.positions' is missing — provide each dowel position as [xMm, yMm] offsets from the footing centre.",
            );
          } else {
            const parsed: (readonly [number, number])[] = [];
            let positionsOk = true;
            positionsRaw.forEach((entry, index) => {
              if (
                !Array.isArray(entry) ||
                entry.length !== 2 ||
                typeof entry[0] !== 'number' ||
                typeof entry[1] !== 'number' ||
                !Number.isFinite(entry[0]) ||
                !Number.isFinite(entry[1])
              ) {
                collector.error(
                  'NOT_A_POSITION',
                  `starterBars.positions[${index}]`,
                  `'starterBars.positions[${index}]' must be [xMm, yMm] finite numbers.`,
                );
                positionsOk = false;
              } else {
                parsed.push([entry[0], entry[1]] as const);
              }
            });
            if (positionsOk) {
              if (parsed.length !== quantity) {
                collector.error(
                  'STARTER_BAR_COUNT_MISMATCH',
                  'starterBars.positions',
                  `starterBars.quantity (${quantity}) must match the number of explicit positions (${parsed.length}).`,
                );
              }
              positions = parsed;
            }
          }
        } else if (positionsRaw !== undefined && positionsRaw !== null) {
          collector.error(
            'UNEXPECTED_FIELD',
            'starterBars.positions',
            "'starterBars.positions' only applies when arrangement is 'explicit-positions'.",
          );
        }

        let connectionNote = '';
        const noteRaw = starterRaw['connectionNote'];
        if (noteRaw !== undefined && noteRaw !== null) {
          if (typeof noteRaw !== 'string') {
            collector.error('NOT_A_STRING', 'starterBars.connectionNote', "'starterBars.connectionNote' must be a string.");
          } else if (noteRaw.length > MAX_CONNECTION_NOTE_LENGTH) {
            collector.error(
              'OUT_OF_RANGE',
              'starterBars.connectionNote',
              `'starterBars.connectionNote' must be at most ${MAX_CONNECTION_NOTE_LENGTH} characters; received ${noteRaw.length}.`,
            );
          } else {
            connectionNote = noteRaw;
          }
        }

        if (
          barDiameterMm !== undefined &&
          quantity !== undefined &&
          projectionAboveSupportMm !== undefined &&
          embedmentIntoFootingMm !== undefined &&
          offsetFromColumnFaceMm !== undefined &&
          arrangement !== undefined &&
          shape !== undefined
        ) {
          if (!isEthiopianRebarDiameterMm(barDiameterMm)) {
            collector.error(
              'BAR_DIAMETER_NOT_IN_CATALOG',
              'starterBars.barDiameterMm',
              `Bar diameter Ø${barDiameterMm} mm is not in the Ethiopian nominal rebar catalog (6, 8, 10, 12, 14, 16, 20, 24, 25, 28, 32, 40 mm).`,
            );
          } else {
            starterBars = {
              barDiameterMm,
              quantity,
              arrangement,
              offsetFromColumnFaceMm,
              ...(arrangement === 'explicit-positions' ? { positions } : {}),
              projectionAboveSupportMm,
              embedmentIntoFootingMm,
              shape,
              ...(shape === 'bent-90-bottom' ? { bottomHookLengthMm } : {}),
              connectionNote,
            };
          }
        }
      }
    }
  }

  // Optional construction details (§5) — drawing/quantity representation only.
  let constructionDetails: NormalizedIsolatedFootingInput['constructionDetails'] | undefined;
  {
    const constructionRaw = raw['constructionDetails'];
    if (constructionRaw !== undefined && constructionRaw !== null) {
      if (!isPlainObject(constructionRaw)) {
        collector.error('NOT_AN_OBJECT', 'constructionDetails', "'constructionDetails' must be an object.");
      } else {
        rejectUnknownKeys(constructionRaw, CONSTRUCTION_DETAILS_KEYS, 'constructionDetails', collector);
        const groundLevelMm = readNestedNumber(constructionRaw, 'constructionDetails', 'groundLevelMm', collector, {});
        let blinding: { readonly thicknessMm: number; readonly extensionMm: number } | undefined;
        const blindingRaw = constructionRaw['blinding'];
        if (blindingRaw !== undefined && blindingRaw !== null) {
          if (!isPlainObject(blindingRaw)) {
            collector.error('NOT_AN_OBJECT', 'constructionDetails.blinding', "'constructionDetails.blinding' must be an object.");
          } else {
            rejectUnknownKeys(blindingRaw, BLINDING_KEYS, 'constructionDetails.blinding', collector);
            const thicknessMm = readNestedNumber(blindingRaw, 'constructionDetails.blinding', 'thicknessMm', collector, {
              required: true,
              minExclusive: 0,
            });
            const extensionMm = readNestedNumber(blindingRaw, 'constructionDetails.blinding', 'extensionMm', collector, {
              required: true,
              min: 0,
            });
            if (thicknessMm !== undefined && extensionMm !== undefined) {
              blinding = { thicknessMm, extensionMm };
            }
          }
        }
        if (groundLevelMm !== undefined || blinding !== undefined) {
          constructionDetails = {
            ...(groundLevelMm !== undefined ? { groundLevelMm } : {}),
            ...(blinding !== undefined ? { blinding } : {}),
          };
        }
      }
    }
  }

  // --- Geometric consistency (only when the form is otherwise complete) ---
  const formComplete =
    collector.errorCount === 0 &&
    collector.holdCount === 0 &&
    footingMark !== undefined &&
    planLengthMm !== undefined &&
    planWidthMm !== undefined &&
    thicknessMm !== undefined &&
    topLevelMm !== undefined &&
    bottomLevelMm !== undefined &&
    orientationDeg !== undefined &&
    concreteGradeId !== undefined &&
    steelGradeId !== undefined &&
    innerMandrelDiameterMm !== undefined &&
    column !== undefined &&
    reinforcement !== undefined;

  if (formComplete && column !== undefined && reinforcement !== undefined) {
    const planLength = planLengthMm!;
    const planWidth = planWidthMm!;
    const thickness = thicknessMm!;

    // Levels must describe the entered thickness exactly (top - bottom = thickness).
    const levelDelta = topLevelMm! - bottomLevelMm!;
    if (Math.abs(levelDelta - thickness) > LEVEL_CONSISTENCY_TOLERANCE_MM) {
      collector.geometricError(
        'LEVELS_INCONSISTENT_WITH_THICKNESS',
        'topLevelMm',
        `Entered levels imply a thickness of ${levelDelta} mm (topLevelMm ${topLevelMm} − bottomLevelMm ${bottomLevelMm}) but thicknessMm is ${thickness} mm. Levels and thickness must describe the same rigid body.`,
      );
    }

    // Column footprint must lie inside the plan.
    const colHalfLength = column.lengthMm / 2;
    const colHalfWidth = column.widthMm / 2;
    if (
      Math.abs(column.positionXmm) + colHalfLength > planLength / 2 + FIT_TOLERANCE_MM ||
      Math.abs(column.positionYmm) + colHalfWidth > planWidth / 2 + FIT_TOLERANCE_MM
    ) {
      collector.geometricError(
        'COLUMN_OUTSIDE_PLAN',
        'column',
        `Column footprint (${column.lengthMm} × ${column.widthMm} mm at ${column.positionXmm}, ${column.positionYmm} mm) extends outside the footing plan (${planLengthMm} × ${planWidthMm} mm).`,
      );
    }

    // Covers must leave a positive concrete envelope.
    if (reinforcement.coverBottomMm + reinforcement.coverTopMm >= thickness) {
      collector.geometricError(
        'COVERS_EXCEED_MEMBER',
        'reinforcement.coverBottomMm',
        `coverBottomMm (${reinforcement.coverBottomMm}) + coverTopMm (${reinforcement.coverTopMm}) must be less than thicknessMm (${thickness}).`,
      );
    }
    if (reinforcement.coverSideMm * 2 >= Math.min(planLength, planWidth)) {
      collector.geometricError(
        'COVERS_EXCEED_MEMBER',
        'reinforcement.coverSideMm',
        `coverSideMm (${reinforcement.coverSideMm}) × 2 must be less than the smaller plan dimension (${Math.min(planLength, planWidth)} mm).`,
      );
    }

    // Pedestal (§3C): must fit on the footing at its position; column must sit on it.
    if (pedestal) {
      const pedCenterX = pedestal.positionXmm ?? column.positionXmm;
      const pedCenterY = pedestal.positionYmm ?? column.positionYmm;
      if (
        Math.abs(pedCenterX) + pedestal.lengthMm / 2 > planLength / 2 + FIT_TOLERANCE_MM ||
        Math.abs(pedCenterY) + pedestal.widthMm / 2 > planWidth / 2 + FIT_TOLERANCE_MM
      ) {
        collector.geometricError(
          'PEDESTAL_OUTSIDE_PLAN',
          'pedestal',
          `Pedestal dimensions exceed the available footing geometry (${pedestal.lengthMm} × ${pedestal.widthMm} mm at ${round6(pedCenterX)}, ${round6(pedCenterY)} mm on a ${planLength} × ${planWidth} mm plan).`,
        );
      }
      if (
        column.lengthMm + FIT_TOLERANCE_MM > pedestal.lengthMm ||
        column.widthMm + FIT_TOLERANCE_MM > pedestal.widthMm ||
        Math.abs(column.positionXmm - pedCenterX) + column.lengthMm / 2 > pedestal.lengthMm / 2 + FIT_TOLERANCE_MM ||
        Math.abs(column.positionYmm - pedCenterY) + column.widthMm / 2 > pedestal.widthMm / 2 + FIT_TOLERANCE_MM
      ) {
        collector.geometricError(
          'COLUMN_OUTSIDE_PEDESTAL',
          'pedestal',
          `Column extends beyond the pedestal boundary (${column.lengthMm} × ${column.widthMm} mm at ${column.positionXmm}, ${column.positionYmm} mm on pedestal ${pedestal.lengthMm} × ${pedestal.widthMm} mm).`,
        );
      }
    }

    // Starter bars (§3D3): fit checks against the concrete — never silently adjusted.
    if (starterBars) {
      if (starterBars.embedmentIntoFootingMm > thickness - reinforcement.coverBottomMm + FIT_TOLERANCE_MM) {
        collector.geometricError(
          'STARTER_BARS_NOT_ACCOMMODATED',
          'starterBars.embedmentIntoFootingMm',
          `The selected cover cannot be accommodated by this geometry: starter bar embedment ${starterBars.embedmentIntoFootingMm} mm reaches below ${round6(thickness - reinforcement.coverBottomMm)} mm (thickness ${thickness} mm − bottom cover ${reinforcement.coverBottomMm} mm).`,
        );
      }
      const explicitPositions = starterBars.positions ?? [];
      for (let index = 0; index < explicitPositions.length; index += 1) {
        const [x, y] = explicitPositions[index]!;
        if (
          Math.abs(x) + starterBars.barDiameterMm / 2 > planLength / 2 + FIT_TOLERANCE_MM ||
          Math.abs(y) + starterBars.barDiameterMm / 2 > planWidth / 2 + FIT_TOLERANCE_MM
        ) {
          collector.geometricError(
            'STARTER_BARS_OUTSIDE_PLAN',
            `starterBars.positions[${index}]`,
            `Starter bar at (${x}, ${y}) mm lies outside the footing plan (${planLength} × ${planWidth} mm).`,
          );
        }
      }
    }

    const normalized: NormalizedIsolatedFootingInput = {
      footingMark: footingMark!,
      description,
      gridReference,
      planLengthMm: planLength,
      planWidthMm: planWidth,
      thicknessMm: thickness,
      topLevelMm: topLevelMm!,
      bottomLevelMm: bottomLevelMm!,
      orientationDeg: orientationDeg!,
      column,
      ...(pedestal !== undefined ? { pedestal } : {}),
      concreteGradeId: concreteGradeId!,
      steelGradeId: steelGradeId!,
      reinforcement,
      ...(starterBars !== undefined ? { starterBars } : {}),
      ...(constructionDetails !== undefined ? { constructionDetails } : {}),
      innerMandrelDiameterMm: innerMandrelDiameterMm!,
    };

    const steelGrade: ReinforcingSteelGradeSpec | undefined = ETHIOPIAN_STEEL_GRADES[normalized.steelGradeId];
    const seenApplicability = new Set<string>();
    for (const direction of ['alongLength', 'alongWidth'] as const) {
      const groupPath = `reinforcement.bottomMat.${direction}`;
      const group = normalized.reinforcement.bottomMat[direction];
      for (const message of validateBarApplicabilityUnderRulePack({
        rulePack,
        barRole: 'footing-flexural-mat',
        diameterMm: group.barDiameterMm,
        steelGradeId: normalized.steelGradeId,
      })) {
        if (seenApplicability.has(message)) continue;
        seenApplicability.add(message);
        collector.error(
          'BAR_APPLICABILITY_REJECTED',
          /grade/i.test(message) ? 'steelGradeId' : `${groupPath}.barDiameterMm`,
          message,
        );
      }
    }

    // Envelope fit + distribution dry-run per group (geometric-consistency).
    const lowerDirection = normalized.reinforcement.bottomMatLowerDirection;
    const upperDirection: Direction = lowerDirection === 'alongLength' ? 'alongWidth' : 'alongLength';
    const lowerGroup = normalized.reinforcement.bottomMat[lowerDirection];
    const upperGroup = normalized.reinforcement.bottomMat[upperDirection];
    let layers: ReturnType<typeof computeBottomMatLayerElevationsMm> | undefined;
    try {
      layers = computeBottomMatLayerElevationsMm({
        bottomClearCoverMm: normalized.reinforcement.coverBottomMm,
        lowerLayerBarDiameterMm: lowerGroup.barDiameterMm,
        upperLayerBarDiameterMm: upperGroup.barDiameterMm,
      });
    } catch (error) {
      collector.geometricError(
        'MAT_STACK_INFEASIBLE',
        'reinforcement.bottomMat',
        error instanceof Error ? error.message : String(error),
      );
    }

    if (collector.errorCount === 0 && layers !== undefined) {
      for (const direction of ['alongLength', 'alongWidth'] as const) {
        const groupPath = `reinforcement.bottomMat.${direction}`;
        const group = normalized.reinforcement.bottomMat[direction];
        const isLower = direction === lowerDirection;
        const runSpanMm = direction === 'alongLength' ? planLength : planWidth;

        // Bent-bar envelope fit against the concrete cover envelope.
        try {
          const fit = verifyBentBarEnvelopeFit({
            memberSpanMm: runSpanMm,
            memberThicknessMm: thickness,
            startClearCoverMm: normalized.reinforcement.coverSideMm,
            endClearCoverMm: normalized.reinforcement.coverSideMm,
            bottomClearCoverMm: normalized.reinforcement.coverBottomMm,
            topClearCoverMm: normalized.reinforcement.coverTopMm,
            layerBottomOffsetMm: isLower ? 0 : lowerGroup.barDiameterMm,
            barDiameterMm: group.barDiameterMm,
            innerMandrelRadiusMm: normalized.innerMandrelDiameterMm / 2,
            hookOuterHeightMm: group.hookHeightMm,
          });
          if (!fit.fitsAll) {
            collector.geometricError(
              'BAR_ENVELOPE_FIT_FAILED',
              groupPath,
              `Bars '${direction}' (Ø${group.barDiameterMm}${group.hookHeightMm > 0 ? `, hooks ${group.hookHeightMm} mm` : ''}) do not fit the concrete envelope: ${fit.issues.join(' ')}`,
            );
          }
        } catch (error) {
          collector.geometricError(
            'BAR_ENVELOPE_FIT_FAILED',
            groupPath,
            error instanceof Error ? error.message : String(error),
          );
        }

        // Distribution dry-run (uniform or central-band/outer-band zoning).
        try {
          planBarGroup({
            mat: 'bottom',
            direction,
            input: normalized,
            method: 'mandrel-centerline-arc',
            layer: isLower ? 'lower' : 'upper',
            layerCenterZMm: isLower ? layers.lowerLayerCenterZMm : layers.upperLayerCenterZMm,
          });
        } catch (error) {
          collector.geometricError(
            'BAR_DISTRIBUTION_INFEASIBLE',
            groupPath,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    }

    // Optional top mat (§3D2): mirrored stack feasibility, mat-to-mat collision,
    // envelope fit and distribution dry-run — errors, never silent adjustments.
    const topMat = normalized.reinforcement.topMat;
    if (topMat && collector.errorCount === 0) {
      const topLowerDirection = topMat.topMatLowerDirection;
      const topUpperDirection: Direction = topLowerDirection === 'alongLength' ? 'alongWidth' : 'alongLength';
      const topLowerGroup = topMat[topLowerDirection];
      const topUpperGroup = topMat[topUpperDirection];
      let topLayers: ReturnType<typeof computeTopMatLayerElevationsMm> | undefined;
      try {
        topLayers = computeTopMatLayerElevationsMm({
          memberThicknessMm: thickness,
          topClearCoverMm: normalized.reinforcement.coverTopMm,
          outerTopLayerBarDiameterMm: topUpperGroup.barDiameterMm,
          innerTopLayerBarDiameterMm: topLowerGroup.barDiameterMm,
        });
      } catch (error) {
        collector.geometricError(
          'MAT_STACK_INFEASIBLE',
          'reinforcement.topMat',
          `The selected cover cannot be accommodated by this geometry: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (topLayers !== undefined && layers !== undefined) {
        // Bottom-mat upper layer surface vs top-mat inner layer surface must not collide.
        const bottomMatTopSurfaceMm = layers.upperLayerCenterZMm + upperGroup.barDiameterMm / 2;
        const topMatBottomSurfaceMm = topLayers.innerTopLayerCenterZMm - topLowerGroup.barDiameterMm / 2;
        if (bottomMatTopSurfaceMm > topMatBottomSurfaceMm + FIT_TOLERANCE_MM) {
          collector.geometricError(
            'MAT_STACK_INFEASIBLE',
            'reinforcement.topMat',
            `The selected cover cannot be accommodated by this geometry: the bottom mat top surface (${round6(bottomMatTopSurfaceMm)} mm) collides with the top mat lower layer (${round6(topMatBottomSurfaceMm)} mm above the footing bottom face).`,
          );
        }
        for (const direction of ['alongLength', 'alongWidth'] as const) {
          const groupPath = `reinforcement.topMat.${direction}`;
          const group = topMat[direction];
          const isInner = direction === topLowerDirection;
          const runSpanMm = direction === 'alongLength' ? planLength : planWidth;
          try {
            const fit = verifyBentBarEnvelopeFit({
              memberSpanMm: runSpanMm,
              memberThicknessMm: thickness,
              startClearCoverMm: normalized.reinforcement.coverSideMm,
              endClearCoverMm: normalized.reinforcement.coverSideMm,
              // Mirrored Z about the member: the top face acts as the "bottom" for top bars.
              bottomClearCoverMm: normalized.reinforcement.coverTopMm,
              topClearCoverMm: normalized.reinforcement.coverBottomMm,
              layerBottomOffsetMm: isInner ? topUpperGroup.barDiameterMm : 0,
              barDiameterMm: group.barDiameterMm,
              innerMandrelRadiusMm: normalized.innerMandrelDiameterMm / 2,
              hookOuterHeightMm: group.hookHeightMm,
            });
            if (!fit.fitsAll) {
              collector.geometricError(
                'BAR_ENVELOPE_FIT_FAILED',
                groupPath,
                `Top bars '${direction}' (Ø${group.barDiameterMm}${group.hookHeightMm > 0 ? `, hooks ${group.hookHeightMm} mm` : ''}) do not fit the concrete envelope: ${fit.issues.join(' ')}`,
              );
            }
          } catch (error) {
            collector.geometricError(
              'BAR_ENVELOPE_FIT_FAILED',
              groupPath,
              error instanceof Error ? error.message : String(error),
            );
          }
          try {
            planBarGroup({
              mat: 'top',
              direction,
              input: normalized,
              method: 'mandrel-centerline-arc',
              layer: isInner ? 'lower' : 'upper',
              layerCenterZMm: isInner ? topLayers.innerTopLayerCenterZMm : topLayers.outerTopLayerCenterZMm,
            });
          } catch (error) {
            collector.geometricError(
              'BAR_DISTRIBUTION_INFEASIBLE',
              groupPath,
              error instanceof Error ? error.message : String(error),
            );
          }
        }
      }
    }

    // Optional starter bars (§3D3): planned-position dry-run (rectangular-ring or explicit).
    if (starterBars && collector.errorCount === 0) {
      if (
        starterBars.arrangement === 'rectangular-ring' &&
        starterBars.offsetFromColumnFaceMm + starterBars.barDiameterMm / 2 >
          Math.min(column.lengthMm, column.widthMm) / 2 + FIT_TOLERANCE_MM
      ) {
        collector.geometricError(
          'STARTER_BARS_NOT_ACCOMMODATED',
          'starterBars.offsetFromColumnFaceMm',
          `Starter bar offset (${starterBars.offsetFromColumnFaceMm} mm) plus half bar diameter exceeds the available column geometry (${column.lengthMm} × ${column.widthMm} mm).`,
        );
      }
      try {
        const planned = planStarterBars(normalized, 'mandrel-centerline-arc');
        for (let index = 0; index < planned.positionsMm.length; index += 1) {
          const [x, y] = planned.positionsMm[index]!;
          if (
            Math.abs(x) + starterBars.barDiameterMm / 2 > planLength / 2 + FIT_TOLERANCE_MM ||
            Math.abs(y) + starterBars.barDiameterMm / 2 > planWidth / 2 + FIT_TOLERANCE_MM
          ) {
            collector.geometricError(
              'STARTER_BARS_OUTSIDE_PLAN',
              `starterBars.positions[${index}]`,
              `Starter bar at (${x}, ${y}) mm lies outside the footing plan (${planLength} × ${planWidth} mm).`,
            );
          }
        }
      } catch (error) {
        collector.geometricError(
          'STARTER_BARS_NOT_ACCOMMODATED',
          'starterBars',
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    // Mandrel advisory against ES EN 1992-1-1:2015 Table 8.1N minima for bent bars
    // (non-blocking: the engineer owns input acceptance; Axumatic never certifies).
    if (steelGrade) {
      const bentGroups: { readonly label: string; readonly barDiameterMm: number; readonly bendMm: number }[] = [];
      for (const direction of ['alongLength', 'alongWidth'] as const) {
        const bottomGroup = normalized.reinforcement.bottomMat[direction];
        if (bottomGroup.hookHeightMm > 0) {
          bentGroups.push({
            label: `bottom '${direction}' hooks ${bottomGroup.hookHeightMm} mm`,
            barDiameterMm: bottomGroup.barDiameterMm,
            bendMm: bottomGroup.hookHeightMm,
          });
        }
        const topGroup = normalized.reinforcement.topMat?.[direction];
        if (topGroup && topGroup.hookHeightMm > 0) {
          bentGroups.push({
            label: `top '${direction}' hooks ${topGroup.hookHeightMm} mm`,
            barDiameterMm: topGroup.barDiameterMm,
            bendMm: topGroup.hookHeightMm,
          });
        }
      }
      if (normalized.starterBars && normalized.starterBars.shape === 'bent-90-bottom') {
        bentGroups.push({
          label: `starter bar bottom hooks ${normalized.starterBars.bottomHookLengthMm ?? 0} mm`,
          barDiameterMm: normalized.starterBars.barDiameterMm,
          bendMm: normalized.starterBars.bottomHookLengthMm ?? 0,
        });
      }
      for (const bent of bentGroups) {
        try {
          const mandrel = resolveEc2Table8_1NMandrel({
            barDiameterMm: bent.barDiameterMm,
            steelGrade,
          });
          if (normalized.innerMandrelDiameterMm < mandrel.minimumMandrelDiameterMm) {
            collector.advisory(
              'MANDREL_BELOW_EC2_MINIMUM',
              'innerMandrelDiameterMm',
              `innerMandrelDiameterMm (${normalized.innerMandrelDiameterMm} mm) is below the ${mandrel.multiplier}Ø minimum (${mandrel.minimumMandrelDiameterMm} mm) for bent Ø${bent.barDiameterMm} mm bars (${bent.label}). Bending below this mandrel risks bar damage.`,
              mandrel.clauseReference,
            );
          }
        } catch {
          // Grade outside the Table 8.1N scope is already reported by applicability checks.
        }
      }
    }

    const status = collector.status();
    return {
      report: {
        status,
        issues: collector.issues,
      },
      ...(status === 'valid' ? { normalized } : {}),
      rulePack,
    };
  }

  return {
    report: { status: collector.status(), issues: collector.issues },
    rulePack,
  };
}

// ============================================================================
// 5. ARTIFACT PAYLOAD BUILDERS (deterministic — no timestamps, no randomness;
//    generatedAt lives in the immutable revision provenance record, ART-002)
// ============================================================================

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

interface PayloadProvenanceSummary {
  readonly objectId: string;
  readonly objectRevision: number;
  readonly inputFingerprint: string;
  readonly rulePackId: string;
  readonly rulePackVersion: string;
  readonly engineBuild: string;
}

function sourceBlock(context: ModuleGenerationContext, inputFingerprint: string): PayloadProvenanceSummary {
  return {
    objectId: context.objectId,
    objectRevision: context.objectRevision,
    inputFingerprint,
    rulePackId: context.rulePack.rulePackId,
    rulePackVersion: context.rulePack.rulePackVersion,
    engineBuild: context.engineBuild,
  };
}

/** Bar world centerlines in the local plan frame (origin at plan center, Z up from the bottom face). */
function barCenterlinesWorld(plan: BarGroupPlan, input: NormalizedIsolatedFootingInput): readonly (readonly Point3D[])[] {
  const halfRun = plan.runSpanMm / 2;
  const runStart = -halfRun + input.reinforcement.coverSideMm;
  const runEnd = halfRun - input.reinforcement.coverSideMm;
  const halfDist = plan.distributionSpanMm / 2;
  const z = plan.layerCenterZMm;
  const d = plan.barDiameterMm;
  const h = plan.hookHeightMm;
  // Bottom-mat hooks rise (+z); top-mat hooks turn down toward the footing (−z).
  const hookEndZ = plan.mat === 'top' ? z - h + d : z + h - d;

  return plan.positionsMm.map((position, index) => {
    const lateral = position - halfDist;
    // L-bars stagger: even bars bend at the run start, odd bars at the run end.
    const legAtStart =
      plan.barShape === 'u-bar' || (plan.barShape === 'l-bar' && index % 2 === 0);
    const legAtEnd = plan.barShape === 'u-bar' || (plan.barShape === 'l-bar' && index % 2 === 1);
    if (plan.runAxis === 'x') {
      const x0 = legAtStart ? runStart + d / 2 : runStart;
      const x1 = legAtEnd ? runEnd - d / 2 : runEnd;
      return [
        ...(legAtStart ? [point3(x0, lateral, hookEndZ)] : []),
        point3(x0, lateral, z),
        point3(x1, lateral, z),
        ...(legAtEnd ? [point3(x1, lateral, hookEndZ)] : []),
      ];
    }
    const y0 = legAtStart ? runStart + d / 2 : runStart;
    const y1 = legAtEnd ? runEnd - d / 2 : runEnd;
    return [
      ...(legAtStart ? [point3(lateral, y0, hookEndZ)] : []),
      point3(lateral, y0, z),
      point3(lateral, y1, z),
      ...(legAtEnd ? [point3(lateral, y1, hookEndZ)] : []),
    ];
  });
}

/** Starter-bar world centerlines: verticals with an optional bottom hook toward the column centre. */
function starterBarCenterlinesWorld(
  starter: StarterBarPlan,
  input: NormalizedIsolatedFootingInput,
): readonly (readonly Point3D[])[] {
  const col = input.column;
  return starter.positionsMm.map(([x, y]) => {
    if (starter.shape === 'bent-90-bottom') {
      // Hook leg aims at the column centre (documented convention); degenerate offset falls back to +X.
      const dx = col.positionXmm - x;
      const dy = col.positionYmm - y;
      const length = Math.hypot(dx, dy);
      const dirX = length > FIT_TOLERANCE_MM ? dx / length : 1;
      const dirY = length > FIT_TOLERANCE_MM ? dy / length : 0;
      return [
        point3(x + dirX * starter.bottomHookLengthMm, y + dirY * starter.bottomHookLengthMm, starter.zFromMm),
        point3(x, y, starter.zFromMm),
        point3(x, y, starter.zToMm),
      ];
    }
    return [point3(x, y, starter.zFromMm), point3(x, y, starter.zToMm)];
  });
}

/** Presentation callout (§10 category C): `Ø16 @ 150 mm c/c` or `12 Ø16` for count mode. */
function formatBarCallout(group: NormalizedIsolatedFootingBarGroupInput): string {
  if (group.spacingMm !== undefined) {
    return `Ø${group.barDiameterMm} @ ${group.spacingMm} mm c/c`;
  }
  return `${group.count ?? 0} Ø${group.barDiameterMm}`;
}

function buildDrawing2DPayload(
  input: NormalizedIsolatedFootingInput,
  model: FootingModel,
  context: ModuleGenerationContext,
  inputFingerprint: string,
): Record<string, unknown> {
  const halfL = input.planLengthMm / 2;
  const halfW = input.planWidthMm / 2;
  const col = input.column;

  // Mat layer bar lines run in the local plan frame (origin at plan center).
  const matLayers = model.groups.map((plan) => {
    const halfRun = plan.runSpanMm / 2;
    const groupInput =
      plan.mat === 'top'
        ? input.reinforcement.topMat![plan.direction]
        : input.reinforcement.bottomMat[plan.direction];
    return {
      mat: plan.mat,
      direction: plan.direction,
      layer: plan.layer,
      barMark: plan.barMark,
      barDiameterMm: plan.barDiameterMm,
      hookHeightMm: plan.hookHeightMm,
      barShape: plan.barShape,
      count: plan.count,
      callout: formatBarCallout(groupInput),
      positionsMm: plan.positionsMm.map(round6),
      runStartMm: round6(-halfRun + input.reinforcement.coverSideMm),
      runEndMm: round6(halfRun - input.reinforcement.coverSideMm),
      zoning: plan.zoning,
      ...(plan.zoningSummary !== undefined ? { zoningSummary: plan.zoningSummary } : {}),
    };
  });

  const notes = [
    'Dimension text is stored as label data only.',
    `Concrete grade ${input.concreteGradeId} is recorded from engineer input; no mix design is performed.`,
    `Inner mandrel Ø${input.innerMandrelDiameterMm} mm stated per ES ISO 3766:2003 Clause 6.2.`,
  ];
  if (input.reinforcement.topMat) {
    notes.push(
      `Top mat: ${formatBarCallout(input.reinforcement.topMat.alongLength)} (X) / ${formatBarCallout(input.reinforcement.topMat.alongWidth)} (Y); lower top-mat layer direction '${input.reinforcement.topMat.topMatLowerDirection}'.`,
    );
  }
  if (model.starterBars) {
    notes.push(
      `Starter bars ${model.starterBars.barMark}: ${model.starterBars.quantity} Ø${model.starterBars.barDiameterMm}; ${model.starterBars.arrangementConvention}`,
    );
    if (model.starterBars.connectionNote) {
      notes.push(`Starter bar connection note: ${model.starterBars.connectionNote}`);
    }
  }
  if (input.constructionDetails?.blinding) {
    notes.push(
      `Blinding (plain concrete): ${input.constructionDetails.blinding.thicknessMm} mm thick, ${input.constructionDetails.blinding.extensionMm} mm beyond all faces; no material grade assumed.`,
    );
  }

  return {
    schema: 'axumatic.isolated-footing.drawing-2d/v1',
    elementMark: input.footingMark,
    notice: MANDATORY_NON_CERTIFICATION_NOTICE,
    source: sourceBlock(context, inputFingerprint),
    units: { length: 'mm', elevation: 'mm', angles: 'deg' },
    plan: {
      outlineMm: [
        [-halfL, -halfW],
        [halfL, -halfW],
        [halfL, halfW],
        [-halfL, halfW],
      ],
      orientationDeg: input.orientationDeg,
      thicknessMm: input.thicknessMm,
      topLevelMm: input.topLevelMm,
      bottomLevelMm: input.bottomLevelMm,
      concreteGradeId: input.concreteGradeId,
      gridReference: input.gridReference,
      column: {
        outlineMm: [
          [round6(col.positionXmm - col.lengthMm / 2), round6(col.positionYmm - col.widthMm / 2)],
          [round6(col.positionXmm + col.lengthMm / 2), round6(col.positionYmm - col.widthMm / 2)],
          [round6(col.positionXmm + col.lengthMm / 2), round6(col.positionYmm + col.widthMm / 2)],
          [round6(col.positionXmm - col.lengthMm / 2), round6(col.positionYmm + col.widthMm / 2)],
        ],
        pedestalHeightMm: col.pedestalHeightMm,
      },
      ...(input.pedestal
        ? {
            pedestal: {
              heightMm: input.pedestal.heightMm,
              centerMm: [
                round6(input.pedestal.positionXmm ?? col.positionXmm),
                round6(input.pedestal.positionYmm ?? col.positionYmm),
              ] as const,
              outlineMm: [
                [
                  round6((input.pedestal.positionXmm ?? col.positionXmm) - input.pedestal.lengthMm / 2),
                  round6((input.pedestal.positionYmm ?? col.positionYmm) - input.pedestal.widthMm / 2),
                ],
                [
                  round6((input.pedestal.positionXmm ?? col.positionXmm) + input.pedestal.lengthMm / 2),
                  round6((input.pedestal.positionYmm ?? col.positionYmm) - input.pedestal.widthMm / 2),
                ],
                [
                  round6((input.pedestal.positionXmm ?? col.positionXmm) + input.pedestal.lengthMm / 2),
                  round6((input.pedestal.positionYmm ?? col.positionYmm) + input.pedestal.widthMm / 2),
                ],
                [
                  round6((input.pedestal.positionXmm ?? col.positionXmm) - input.pedestal.lengthMm / 2),
                  round6((input.pedestal.positionYmm ?? col.positionYmm) + input.pedestal.widthMm / 2),
                ],
              ],
            },
          }
        : {}),
      ...(input.constructionDetails?.blinding
        ? {
            blinding: {
              thicknessMm: input.constructionDetails.blinding.thicknessMm,
              extensionMm: input.constructionDetails.blinding.extensionMm,
              outlineMm: [
                [-halfL - input.constructionDetails.blinding.extensionMm, -halfW - input.constructionDetails.blinding.extensionMm],
                [halfL + input.constructionDetails.blinding.extensionMm, -halfW - input.constructionDetails.blinding.extensionMm],
                [halfL + input.constructionDetails.blinding.extensionMm, halfW + input.constructionDetails.blinding.extensionMm],
                [-halfL - input.constructionDetails.blinding.extensionMm, halfW + input.constructionDetails.blinding.extensionMm],
              ],
            },
          }
        : {}),
      ...(input.constructionDetails?.groundLevelMm !== undefined
        ? { groundLevelMm: input.constructionDetails.groundLevelMm }
        : {}),
      ...(model.starterBars
        ? {
            starterBars: {
              barMark: model.starterBars.barMark,
              barDiameterMm: model.starterBars.barDiameterMm,
              quantity: model.starterBars.quantity,
              shape: model.starterBars.shape,
              positionsMm: model.starterBars.positionsMm.map(([x, y]) => [round6(x), round6(y)] as const),
              arrangementConvention: model.starterBars.arrangementConvention,
              connectionNote: model.starterBars.connectionNote,
              callout: `${model.starterBars.quantity} Ø${model.starterBars.barDiameterMm} starter bars`,
            },
          }
        : {}),
      covers: {
        coverBottomMm: input.reinforcement.coverBottomMm,
        coverTopMm: input.reinforcement.coverTopMm,
        coverSideMm: input.reinforcement.coverSideMm,
      },
      lowerLayerCenterZMm: round6(model.lowerLayerCenterZMm),
      upperLayerCenterZMm: round6(model.upperLayerCenterZMm),
      ...(model.outerTopLayerCenterZMm !== undefined
        ? { outerTopLayerCenterZMm: round6(model.outerTopLayerCenterZMm) }
        : {}),
      ...(model.innerTopLayerCenterZMm !== undefined
        ? { innerTopLayerCenterZMm: round6(model.innerTopLayerCenterZMm) }
        : {}),
      matLayers,
      dimensions: [
        {
          id: 'overall-length',
          label: `${input.planLengthMm}`,
          fromMm: [-halfL, -halfW],
          toMm: [halfL, -halfW],
        },
        {
          id: 'overall-width',
          label: `${input.planWidthMm}`,
          fromMm: [-halfL, -halfW],
          toMm: [-halfL, halfW],
        },
        {
          id: 'column-length',
          label: `${col.lengthMm}`,
          fromMm: [round6(col.positionXmm - col.lengthMm / 2), round6(col.positionYmm - col.widthMm / 2)],
          toMm: [round6(col.positionXmm + col.lengthMm / 2), round6(col.positionYmm - col.widthMm / 2)],
        },
        {
          id: 'column-width',
          label: `${col.widthMm}`,
          fromMm: [round6(col.positionXmm - col.lengthMm / 2), round6(col.positionYmm - col.widthMm / 2)],
          toMm: [round6(col.positionXmm - col.lengthMm / 2), round6(col.positionYmm + col.widthMm / 2)],
        },
        ...(input.pedestal
          ? [
              {
                id: 'pedestal-length',
                label: `${input.pedestal.lengthMm}`,
                fromMm: [
                  round6((input.pedestal.positionXmm ?? col.positionXmm) - input.pedestal.lengthMm / 2),
                  round6((input.pedestal.positionYmm ?? col.positionYmm) - input.pedestal.widthMm / 2),
                ] as readonly [number, number],
                toMm: [
                  round6((input.pedestal.positionXmm ?? col.positionXmm) + input.pedestal.lengthMm / 2),
                  round6((input.pedestal.positionYmm ?? col.positionYmm) - input.pedestal.widthMm / 2),
                ] as readonly [number, number],
              },
              {
                id: 'pedestal-width',
                label: `${input.pedestal.widthMm}`,
                fromMm: [
                  round6((input.pedestal.positionXmm ?? col.positionXmm) - input.pedestal.lengthMm / 2),
                  round6((input.pedestal.positionYmm ?? col.positionYmm) - input.pedestal.widthMm / 2),
                ] as readonly [number, number],
                toMm: [
                  round6((input.pedestal.positionXmm ?? col.positionXmm) - input.pedestal.lengthMm / 2),
                  round6((input.pedestal.positionYmm ?? col.positionYmm) + input.pedestal.widthMm / 2),
                ] as readonly [number, number],
              },
            ]
          : []),
      ],
      notes,
    },
    sections: buildSections(input, model),
  };
}

function buildSections(
  input: NormalizedIsolatedFootingInput,
  model: FootingModel,
): readonly Record<string, unknown>[] {
  const halfL = input.planLengthMm / 2;
  const halfW = input.planWidthMm / 2;

  const buildSection = (id: string, cutAxis: 'x' | 'y'): Record<string, unknown> => {
    // Cut plane perpendicular to `cutAxis`, at its center. `u` runs along the other axis.
    // Vertical datum: z = 0 at the footing bottom face (matches scene-3d and layer elevations).
    const uHalf = cutAxis === 'x' ? halfW : halfL;
    const matPairs: { readonly mat: 'bottom' | 'top'; readonly inPlane: BarGroupPlan; readonly piercing: BarGroupPlan }[] = [];
    for (const mat of ['bottom', 'top'] as const) {
      const matGroups = model.groups.filter((g) => g.mat === mat);
      if (matGroups.length === 2) {
        matPairs.push({
          mat,
          inPlane: matGroups.find((g) => g.distributionAxis === cutAxis)!,
          piercing: matGroups.find((g) => g.distributionAxis !== cutAxis)!,
        });
      }
    }

    const inPlaneBars: Record<string, unknown>[] = [];
    const piercingBars: Record<string, unknown>[] = [];
    for (const pair of matPairs) {
      // Representative in-plane bar: the one nearest the cut centerline (ties -> first).
      let representativeIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      pair.inPlane.positionsMm.forEach((position, index) => {
        const distance = Math.abs(position - pair.inPlane.distributionSpanMm / 2);
        if (distance < bestDistance) {
          bestDistance = distance;
          representativeIndex = index;
        }
      });
      inPlaneBars.push({
        mat: pair.mat,
        barMark: pair.inPlane.barMark,
        direction: pair.inPlane.direction,
        layer: pair.inPlane.layer,
        barDiameterMm: pair.inPlane.barDiameterMm,
        hookHeightMm: pair.inPlane.hookHeightMm,
        barShape: pair.inPlane.barShape,
        legEnds:
          pair.inPlane.barShape === 'u-bar'
            ? 'both'
            : pair.inPlane.barShape === 'l-bar'
              ? representativeIndex % 2 === 0
                ? 'start'
                : 'end'
              : 'none',
        zCenterMm: round6(pair.inPlane.layerCenterZMm),
        uFromMm: round6(-pair.inPlane.runSpanMm / 2 + input.reinforcement.coverSideMm),
        uToMm: round6(pair.inPlane.runSpanMm / 2 - input.reinforcement.coverSideMm),
        representativePositionMm: round6(
          pair.inPlane.positionsMm[representativeIndex]! - pair.inPlane.distributionSpanMm / 2,
        ),
        representative: true,
      });
      for (const position of pair.piercing.positionsMm) {
        piercingBars.push({
          mat: pair.mat,
          barMark: pair.piercing.barMark,
          direction: pair.piercing.direction,
          layer: pair.piercing.layer,
          barDiameterMm: pair.piercing.barDiameterMm,
          zCenterMm: round6(pair.piercing.layerCenterZMm),
          uPositionMm: round6(position - pair.piercing.distributionSpanMm / 2),
        });
      }
    }

    // Starter bars (vertical) projected at their exact u positions; the hook leg
    // aims at the column centre and is reported as its u-component.
    const dowels: Record<string, unknown>[] = [];
    if (model.starterBars) {
      const colCenterU = cutAxis === 'x' ? input.column.positionYmm : input.column.positionXmm;
      const colCenterPerp = cutAxis === 'x' ? input.column.positionXmm : input.column.positionYmm;
      for (const [x, y] of model.starterBars.positionsMm) {
        const u = cutAxis === 'x' ? y : x;
        const perp = cutAxis === 'x' ? x : y;
        let hookUMm = 0;
        if (model.starterBars.shape === 'bent-90-bottom') {
          const dPerp = colCenterPerp - perp;
          const dU = colCenterU - u;
          const length = Math.hypot(dPerp, dU);
          const dirU = length > FIT_TOLERANCE_MM ? dU / length : 0;
          hookUMm = round6(dirU * model.starterBars.bottomHookLengthMm);
        }
        dowels.push({
          barMark: model.starterBars.barMark,
          barDiameterMm: model.starterBars.barDiameterMm,
          uPositionMm: round6(u),
          zFromMm: round6(model.starterBars.zFromMm),
          zToMm: round6(model.starterBars.zToMm),
          hookUMm,
        });
      }
    }

    return {
      id,
      convention:
        'One representative bar of each in-plane layer in elevation; all perpendicular bars and dowels shown at their exact cut positions.',
      uAxis: cutAxis === 'x' ? 'y' : 'x',
      profileOutlineMm: [
        [-uHalf, 0],
        [uHalf, 0],
        [uHalf, input.thicknessMm],
        [-uHalf, input.thicknessMm],
      ],
      levels: { topLevelMm: input.topLevelMm, bottomLevelMm: input.bottomLevelMm },
      ...(input.constructionDetails?.groundLevelMm !== undefined
        ? {
            groundLevelZMm: round6(input.constructionDetails.groundLevelMm - input.bottomLevelMm),
            groundLevelMm: input.constructionDetails.groundLevelMm,
          }
        : {}),
      ...(input.constructionDetails?.blinding
        ? {
            blindingProfileMm: [
              [-uHalf - input.constructionDetails.blinding.extensionMm, -input.constructionDetails.blinding.thicknessMm],
              [uHalf + input.constructionDetails.blinding.extensionMm, -input.constructionDetails.blinding.thicknessMm],
              [uHalf + input.constructionDetails.blinding.extensionMm, 0],
              [-uHalf - input.constructionDetails.blinding.extensionMm, 0],
            ],
          }
        : {}),
      columnProfileMm: {
        centerUMm: round6(cutAxis === 'x' ? input.column.positionYmm : input.column.positionXmm),
        widthMm: cutAxis === 'x' ? input.column.widthMm : input.column.lengthMm,
        pedestalHeightMm: input.column.pedestalHeightMm,
      },
      ...(input.pedestal
        ? {
            pedestalProfileMm: {
              centerUMm: round6(
                cutAxis === 'x'
                  ? input.pedestal.positionYmm ?? input.column.positionYmm
                  : input.pedestal.positionXmm ?? input.column.positionXmm,
              ),
              widthMm: cutAxis === 'x' ? input.pedestal.widthMm : input.pedestal.lengthMm,
              heightMm: input.pedestal.heightMm,
            },
          }
        : {}),
      inPlaneBars,
      piercingBars,
      ...(dowels.length > 0 ? { dowels } : {}),
    };
  };

  return [
    buildSection('A-A', 'x'),
    buildSection('B-B', 'y'),
  ];
}

function buildScene3DPayload(
  input: NormalizedIsolatedFootingInput,
  model: FootingModel,
  context: ModuleGenerationContext,
  inputFingerprint: string,
): Record<string, unknown> {
  const halfL = input.planLengthMm / 2;
  const halfW = input.planWidthMm / 2;
  const col = input.column;

  // Corners as [x, y, z] tuples — the pinned `scene-3d/v1` shape (viewers read indices).
  const box = (
    cx: number,
    cy: number,
    zMin: number,
    zMax: number,
    lx: number,
    ly: number,
  ): (readonly [number, number, number])[] =>
    [
      [round6(cx - lx / 2), round6(cy - ly / 2), round6(zMin)],
      [round6(cx + lx / 2), round6(cy - ly / 2), round6(zMin)],
      [round6(cx + lx / 2), round6(cy + ly / 2), round6(zMin)],
      [round6(cx - lx / 2), round6(cy + ly / 2), round6(zMin)],
      [round6(cx - lx / 2), round6(cy - ly / 2), round6(zMax)],
      [round6(cx + lx / 2), round6(cy - ly / 2), round6(zMax)],
      [round6(cx + lx / 2), round6(cy + ly / 2), round6(zMax)],
      [round6(cx - lx / 2), round6(cy + ly / 2), round6(zMax)],
    ];

  const rebarBars = [
    ...model.groups.flatMap((plan) =>
      barCenterlinesWorld(plan, input).map((centerlineMm) => ({
        role: 'mat-bar' as const,
        mat: plan.mat,
        barMark: plan.barMark,
        direction: plan.direction,
        layer: plan.layer,
        barDiameterMm: plan.barDiameterMm,
        shapeKey: plan.shapeKey,
        centerlineMm: centerlineMm.map((p) => [round6(p.x), round6(p.y), round6(p.z)] as const),
      })),
    ),
    ...(model.starterBars
      ? starterBarCenterlinesWorld(model.starterBars, input).map((centerlineMm) => ({
          role: 'starter-bar' as const,
          mat: 'none' as const,
          barMark: model.starterBars!.barMark,
          direction: 'vertical' as const,
          layer: 'single' as const,
          barDiameterMm: model.starterBars!.barDiameterMm,
          shapeKey: model.starterBars!.shapeKey,
          centerlineMm: centerlineMm.map((p) => [round6(p.x), round6(p.y), round6(p.z)] as const),
        }))
      : []),
  ];

  return {
    schema: 'axumatic.isolated-footing.scene-3d/v1',
    elementMark: input.footingMark,
    notice: MANDATORY_NON_CERTIFICATION_NOTICE,
    source: sourceBlock(context, inputFingerprint),
    frame: 'local-plan-frame (origin at plan center, Z up from the footing bottom face)',
    solids: [
      ...(input.constructionDetails?.blinding
        ? [
            {
              role: 'blinding',
              concreteGradeId: null,
              cornersMm: box(
                0,
                0,
                -input.constructionDetails.blinding.thicknessMm,
                0,
                input.planLengthMm + 2 * input.constructionDetails.blinding.extensionMm,
                input.planWidthMm + 2 * input.constructionDetails.blinding.extensionMm,
              ),
            },
          ]
        : []),
      {
        role: 'footing',
        concreteGradeId: input.concreteGradeId,
        cornersMm: box(0, 0, 0, input.thicknessMm, input.planLengthMm, input.planWidthMm),
      },
      ...(input.pedestal
        ? [
            {
              role: 'pedestal',
              concreteGradeId: input.concreteGradeId,
              cornersMm: box(
                input.pedestal.positionXmm ?? col.positionXmm,
                input.pedestal.positionYmm ?? col.positionYmm,
                input.thicknessMm,
                input.thicknessMm + input.pedestal.heightMm,
                input.pedestal.lengthMm,
                input.pedestal.widthMm,
              ),
            },
          ]
        : []),
      {
        role: 'column',
        concreteGradeId: input.concreteGradeId,
        cornersMm: box(
          col.positionXmm,
          col.positionYmm,
          input.thicknessMm + (input.pedestal?.heightMm ?? 0),
          input.thicknessMm + (input.pedestal?.heightMm ?? 0) + col.pedestalHeightMm,
          col.lengthMm,
          col.widthMm,
        ),
      },
    ],
    rebarBars,
  };
}

function buildScheduleRows(
  input: NormalizedIsolatedFootingInput,
  model: FootingModel,
): readonly Record<string, unknown>[] {
  // Aggregate by persistent bar mark: identical shapes (same canonical shape key => same
  // mark) combine quantities across directions/layers (ADR-0005 bar-mark deduplication).
  type ScheduledPlan = BarGroupPlan | StarterBarPlan;
  const allPlans: readonly ScheduledPlan[] = [
    ...model.groups,
    ...(model.starterBars ? [model.starterBars] : []),
  ];
  const byMark = new Map<
    string,
    {
      readonly plan: ScheduledPlan;
      quantity: number;
      readonly usedIn: Record<string, unknown>[];
    }
  >();
  for (const plan of allPlans) {
    const existing = byMark.get(plan.barMark);
    const usage =
      'mat' in plan
        ? { role: 'mat-bar', mat: plan.mat, direction: plan.direction, layer: plan.layer, count: plan.count }
        : { role: 'starter-bar', count: plan.quantity, shape: plan.shape };
    if (existing) {
      existing.quantity += 'mat' in plan ? plan.count : plan.quantity;
      existing.usedIn.push(usage);
    } else {
      byMark.set(plan.barMark, {
        plan,
        quantity: 'mat' in plan ? plan.count : plan.quantity,
        usedIn: [usage],
      });
    }
  }

  const shapeCodeFor = (plan: ScheduledPlan): string => {
    if (!('mat' in plan)) return plan.shape === 'bent-90-bottom' ? '11' : '00';
    return plan.barShape === 'u-bar' ? '21' : plan.barShape === 'l-bar' ? '11' : '00';
  };

  return [...byMark.values()].map(({ plan, quantity, usedIn }) => {
    const catalogEntry = getRebarCatalogEntry(plan.barDiameterMm);
    const totalLengthMm = plan.cut.exactCutLengthMm * quantity;
    // BS 8666 bending dimensions: letters along the scheduled legs, free
    // dimension (tolerance absorber) in parentheses per Table 5 formulas.
    const shapeDimensions = labelBbsShapeDimensions(plan.outerLegLengthsMm, plan.bendAnglesDeg);
    return {
      barMark: plan.barMark,
      shapeCode: shapeCodeFor(plan),
      shapeKey: plan.shapeKey,
      shapeDescription: plan.shapeDescription,
      shapeDimensions: shapeDimensions.dimensions.map((dimension) => ({
        letter: dimension.letter,
        valueMm: round6(dimension.valueMm),
        isFreeDimension: dimension.isFreeDimension,
      })),
      shapeDimensionsText: shapeDimensions.text,
      barDiameterMm: plan.barDiameterMm,
      steelGradeId: input.steelGradeId,
      quantity,
      usedIn,
      outerLegLengthsMm: plan.outerLegLengthsMm.map(round6),
      bendAnglesDeg: plan.bendAnglesDeg,
      innerMandrelDiameterMm: input.innerMandrelDiameterMm,
      cutLengthMm: round6(plan.cut.exactCutLengthMm),
      totalLengthMm: round6(totalLengthMm),
      linearMassKgPerMm: catalogEntry.linearMassKgPerMm,
      totalMassKg: round6(totalLengthMm * catalogEntry.linearMassKgPerMm),
    };
  });
}

function buildBarBendingSchedulePayload(
  input: NormalizedIsolatedFootingInput,
  model: FootingModel,
  context: ModuleGenerationContext,
  inputFingerprint: string,
  method: BbsCutLengthMethod,
): Record<string, unknown> {
  const rows = buildScheduleRows(input, model);
  return {
    schema: 'axumatic.isolated-footing.bar-bending-schedule/v1',
    elementMark: input.footingMark,
    notice: MANDATORY_NON_CERTIFICATION_NOTICE,
    source: sourceBlock(context, inputFingerprint),
    bbs: {
      cutLengthMethod: method,
      methodLabel: describeBbsCutLengthMethod(method),
      clauseReference: 'ES ISO 3766:2003 Clauses 7.2(e) / 7.3(e)',
      disclosure:
        method === 'mandrel-centerline-arc'
          ? 'Cut lengths computed as exact neutral-axis centreline arc geometry around the stated inner mandrel (outside dimensions with tangent setbacks at bends).'
          : 'Cut lengths computed with the selected non-codified 2Ø-per-90° outside-dimension bend-deduction convention (ADR-0005).',
      innerMandrelDiameterMm: input.innerMandrelDiameterMm,
    },
    rows: rows.map((row) => {
      const plan = [...model.groups, ...(model.starterBars ? [model.starterBars] : [])].find(
        (g) => g.barMark === row['barMark'],
      )!;
      return {
        ...row,
        cutLengthBreakdownMm: {
          outerLegSumMm: round6(plan.cut.outerLegSumMm),
          totalTangentSetbackMm: round6(plan.cut.totalTangentSetbackMm),
          totalBendArcLengthMm: round6(plan.cut.totalBendArcLengthMm),
          totalBendDeductionMm: round6(plan.cut.totalBendDeductionMm),
          exactCutLengthMm: round6(plan.cut.exactCutLengthMm),
        },
      };
    }),
    totals: {
      barCount: rows.reduce((sum, row) => sum + (row['quantity'] as number), 0),
      totalLengthMm: round6(rows.reduce((sum, row) => sum + (row['totalLengthMm'] as number), 0)),
      totalMassKg: round6(rows.reduce((sum, row) => sum + (row['totalMassKg'] as number), 0)),
    },
  };
}

function buildReinforcementSchedulePayload(
  input: NormalizedIsolatedFootingInput,
  model: FootingModel,
  context: ModuleGenerationContext,
  inputFingerprint: string,
  method: BbsCutLengthMethod,
): Record<string, unknown> {
  const rows = buildScheduleRows(input, model);
  return {
    schema: 'axumatic.isolated-footing.reinforcement-schedule/v1',
    elementMark: input.footingMark,
    notice: MANDATORY_NON_CERTIFICATION_NOTICE,
    source: sourceBlock(context, inputFingerprint),
    summary: {
      concreteGradeId: input.concreteGradeId,
      steelGradeId: input.steelGradeId,
      covers: {
        coverBottomMm: input.reinforcement.coverBottomMm,
        coverTopMm: input.reinforcement.coverTopMm,
        coverSideMm: input.reinforcement.coverSideMm,
      },
      lowerLayerCenterZMm: round6(model.lowerLayerCenterZMm),
      upperLayerCenterZMm: round6(model.upperLayerCenterZMm),
      cutLengthMethodLabel: describeBbsCutLengthMethod(method),
    },
    rows: rows.map((row) => ({
      barMark: row['barMark'],
      shapeCode: row['shapeCode'],
      // Sketch data for the schedule shape glyph (BS 8666 drawing).
      outerLegLengthsMm: row['outerLegLengthsMm'],
      bendAnglesDeg: row['bendAnglesDeg'],
      shapeDescription: row['shapeDescription'],
      barDiameterMm: row['barDiameterMm'],
      steelGradeId: row['steelGradeId'],
      quantity: row['quantity'],
      cutLengthMm: row['cutLengthMm'],
      totalLengthMm: row['totalLengthMm'],
      totalMassKg: row['totalMassKg'],
    })),
    totals: {
      barCount: rows.reduce((sum, row) => sum + (row['quantity'] as number), 0),
      totalLengthMm: round6(rows.reduce((sum, row) => sum + (row['totalLengthMm'] as number), 0)),
      totalMassKg: round6(rows.reduce((sum, row) => sum + (row['totalMassKg'] as number), 0)),
    },
  };
}

function buildExportManifestPayload(
  input: NormalizedIsolatedFootingInput,
  model: FootingModel,
  context: ModuleGenerationContext,
  inputFingerprint: string,
  rulePack: DetailingRulePack,
  artifactKinds: readonly ArtifactKind[],
): Record<string, unknown> {
  return {
    schema: 'axumatic.isolated-footing.export-manifest/v1',
    moduleId: 'isolated-footing',
    moduleVersion: '1.0.0',
    elementType: 'isolated-footing',
    elementMark: input.footingMark,
    notice: MANDATORY_NON_CERTIFICATION_NOTICE,
    source: sourceBlock(context, inputFingerprint),
    rulePack: {
      rulePackId: rulePack.rulePackId,
      version: rulePack.version,
      title: rulePack.title,
      governingStandards: rulePack.governingStandards,
    },
    artifactKinds,
    deterministic: true,
    // Derived geometric data (spec §10 category B) — computed from engineer inputs,
    // never replacing them. Shapes the FORM's read-only derived quantities panel.
    quantities: {
      planAreaMm2: round6(model.quantities.planAreaMm2),
      padConcreteMm3: round6(model.quantities.padConcreteMm3),
      padConcreteM3: round6(model.quantities.padConcreteMm3 / 1_000_000_000),
      pedestalConcreteMm3: round6(model.quantities.pedestalConcreteMm3),
      blindingVolumeMm3: round6(model.quantities.blindingVolumeMm3),
    },
    limitations: [
      'Configuration: rectangular/square pad footing; optional top mat, starter bars, pedestal, ground level and blinding are represented only when supplied by the engineer (Form & Detailing Workflow spec).',
      'No structural analysis or code certification of adequacy is performed.',
      'DXF/DWG/PDF/XLSX exchange packages consume this JSON payload set.',
    ],
  };
}

// ============================================================================
// 6. MODULE
// ============================================================================

const SUPPORTED_ARTIFACT_KINDS: readonly ArtifactKind[] = Object.freeze([
  'drawing-2d',
  'scene-3d',
  'reinforcement-schedule',
  'bar-bending-schedule',
  'export-manifest',
]);

export const ISOLATED_FOOTING_MODULE: StructuralDetailingModule<NormalizedIsolatedFootingInput> = {
  manifest: Object.freeze({
    moduleId: 'isolated-footing',
    moduleVersion: '1.0.0',
    elementType: 'isolated-footing',
    displayName: 'Isolated Footing (Pad Foundation)',
    shippingInPhase1: true,
    supportedArtifactKinds: SUPPORTED_ARTIFACT_KINDS,
  }) satisfies StructuralModuleManifest,

  validateInput(rawInput, rulePack): ValidationReport & { readonly normalizedInput?: NormalizedIsolatedFootingInput } {
    const { report, normalized } = validateInputInternal(rawInput, rulePack);
    return {
      status: report.status,
      issues: report.issues,
      ...(normalized !== undefined ? { normalizedInput: normalized } : {}),
    };
  },

  computeCanonicalInputFingerprint(normalizedInput, rulePack): string {
    return computeCanonicalJsonSha256({
      module: 'isolated-footing',
      input: normalizedInput,
      rulePack,
    });
  },

  async generateArtifacts(normalizedInput, context) {
    throwIfJobCancelled();
    reportJobProgress(5, 'Validating isolated-footing input');

    const { report, normalized, rulePack } = validateInputInternal(normalizedInput, context.rulePack);
    if (report.status !== 'valid' || normalized === undefined) {
      return { validation: report, artifacts: [] };
    }

    const method = context.preferences.bbsCutLengthMethod;
    reportJobProgress(15, 'Planning reinforcement layout');
    throwIfJobCancelled();
    const model = buildFootingModel(normalized, method, context.persistentBarMarks);
    const inputFingerprint = ISOLATED_FOOTING_MODULE.computeCanonicalInputFingerprint(
      normalized,
      context.rulePack,
    );

    const drafts: GeneratedArtifactDraft[] = [];

    reportJobProgress(35, 'Building plan & section drawing payload');
    throwIfJobCancelled();
    drafts.push({
      kind: 'drawing-2d',
      title: `${normalized.footingMark} — Isolated Footing Plan & Sections`,
      mediaType: 'application/json',
      payloadJson: JSON.stringify(buildDrawing2DPayload(normalized, model, context, inputFingerprint)),
      dependsOnDeliverablePreferences: true,
      dependsOnBbsPreferences: false,
    });

    reportJobProgress(50, 'Building 3D scene payload');
    throwIfJobCancelled();
    drafts.push({
      kind: 'scene-3d',
      title: `${normalized.footingMark} — Isolated Footing 3D Scene`,
      mediaType: 'application/json',
      payloadJson: JSON.stringify(buildScene3DPayload(normalized, model, context, inputFingerprint)),
      dependsOnDeliverablePreferences: false,
      dependsOnBbsPreferences: false,
    });

    reportJobProgress(65, 'Building reinforcement schedule');
    throwIfJobCancelled();
    drafts.push({
      kind: 'reinforcement-schedule',
      title: `${normalized.footingMark} — Reinforcement Schedule`,
      mediaType: 'application/json',
      payloadJson: JSON.stringify(
        buildReinforcementSchedulePayload(normalized, model, context, inputFingerprint, method),
      ),
      dependsOnDeliverablePreferences: true,
      dependsOnBbsPreferences: true,
    });

    reportJobProgress(80, 'Building bar bending schedule');
    throwIfJobCancelled();
    drafts.push({
      kind: 'bar-bending-schedule',
      title: `${normalized.footingMark} — Bar Bending Schedule`,
      mediaType: 'application/json',
      payloadJson: JSON.stringify(
        buildBarBendingSchedulePayload(normalized, model, context, inputFingerprint, method),
      ),
      dependsOnDeliverablePreferences: true,
      dependsOnBbsPreferences: true,
    });

    reportJobProgress(92, 'Building export manifest');
    throwIfJobCancelled();
    drafts.push({
      kind: 'export-manifest',
      title: `${normalized.footingMark} — Export Manifest`,
      mediaType: 'application/json',
      payloadJson: JSON.stringify(
        buildExportManifestPayload(normalized, model, context, inputFingerprint, rulePack, SUPPORTED_ARTIFACT_KINDS),
      ),
      dependsOnDeliverablePreferences: false,
      dependsOnBbsPreferences: false,
    });

    reportJobProgress(100, 'Isolated-footing artifacts ready');
    return {
      validation: report,
      // Shape candidates let the application layer reconcile persistent bar marks
      // against the .axp ledger (ADR-0005 §3) — same candidates on every draft,
      // deduplicated by the service.
      artifacts: drafts.map((draft) => ({
        ...draft,
        barShapeCandidates: model.barShapeCandidates,
      })),
    };
  },
};
