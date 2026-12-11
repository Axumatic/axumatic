/**
 * `@axumatic/module-isolated-footing` — Axumatic structural detailing module for isolated
 * (pad) footings (`OD-004`, Roadmap Phase 1 Step 4).
 *
 * V1 approved configuration (PR-003 supported cases):
 * - Rectangular or square rigid pad footing on soil, engineer-entered plan/thickness/levels.
 * - Bottom reinforcement mat only, two orthogonal groups (`alongLength`, `alongWidth`),
 *   each straight or with 90° upturned end hooks; explicit inner mandrel diameter on input.
 * - Column above the footing is geometry only (no column design, no starter/dowel bars).
 * - `reinforcement.topMat` is rejected with a field-specific unsupported-configuration error.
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
  /** Outer vertical leg height of 90° upturned end hooks (`mm`, `0` = straight bars). */
  readonly hookHeightMm?: number;
}

export interface NormalizedIsolatedFootingBarGroupInput {
  readonly barDiameterMm: number;
  readonly spacingMm?: number;
  readonly count?: number;
  readonly startOffsetMm: number;
  readonly hookHeightMm: number;
}

export interface NormalizedIsolatedFootingInput {
  readonly footingMark: string;
  readonly description: string;
  /** Plan dimension along the local X axis (`mm`). */
  readonly planLengthMm: number;
  /** Plan dimension along the local Y axis (`mm`). */
  readonly planWidthMm: number;
  readonly thicknessMm: number;
  /** Top of footing elevation, project datum (`mm`). Must equal `bottomLevelMm + thicknessMm`. */
  readonly topLevelMm: number;
  /** Bottom of footing elevation, project datum (`mm`). */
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
    /** Column/pedestal height above the footing top face (`mm`, `>= 0`). */
    readonly pedestalHeightMm: number;
  };
  /** Concrete grade identifier (recorded on deliverables; no mix design is performed). */
  readonly concreteGradeId: string;
  /** Reinforcing steel grade identifier (`CES 101` / `ISO 6935-2` catalog). */
  readonly steelGradeId: string;
  readonly reinforcement: {
    readonly coverBottomMm: number;
    readonly coverTopMm: number;
    readonly coverSideMm: number;
    /** Which direction occupies the LOWER mat layer (the other is stacked above it). */
    readonly bottomMatLowerDirection: 'alongLength' | 'alongWidth';
    readonly bottomMat: {
      readonly alongLength: NormalizedIsolatedFootingBarGroupInput;
      readonly alongWidth: NormalizedIsolatedFootingBarGroupInput;
    };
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
  'planLengthMm',
  'planWidthMm',
  'thicknessMm',
  'topLevelMm',
  'bottomLevelMm',
  'orientationDeg',
  'column',
  'concreteGradeId',
  'steelGradeId',
  'reinforcement',
  'innerMandrelDiameterMm',
]);
const COLUMN_KEYS = Object.freeze([
  'lengthMm',
  'widthMm',
  'positionXmm',
  'positionYmm',
  'pedestalHeightMm',
]);
const REINFORCEMENT_KEYS = Object.freeze([
  'coverBottomMm',
  'coverTopMm',
  'coverSideMm',
  'bottomMatLowerDirection',
  'bottomMat',
  'topMat',
]);
const BOTTOM_MAT_KEYS = Object.freeze(['alongLength', 'alongWidth']);
const BAR_GROUP_KEYS = Object.freeze([
  'barDiameterMm',
  'spacingMm',
  'count',
  'startOffsetMm',
  'hookHeightMm',
]);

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
  /** Outer-to-outer polyline in the bar's local frame (x = run direction, z up). */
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
  readonly direction: Direction;
  readonly input: NormalizedIsolatedFootingInput;
  readonly method: BbsCutLengthMethod;
  readonly layer: 'lower' | 'upper';
  readonly layerCenterZMm: number;
}): BarGroupPlan {
  const { direction, input } = params;
  const group = input.reinforcement.bottomMat[direction];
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

  const outerPolylineMm: readonly Point3D[] =
    group.hookHeightMm > 0
      ? [
          point3(0, 0, group.hookHeightMm),
          point3(0, 0, 0),
          point3(barLengthOuterMm, 0, 0),
          point3(barLengthOuterMm, 0, group.hookHeightMm),
        ]
      : [point3(0, 0, 0), point3(barLengthOuterMm, 0, 0)];

  const outerLegLengthsMm: readonly number[] =
    group.hookHeightMm > 0
      ? [group.hookHeightMm, barLengthOuterMm, group.hookHeightMm]
      : [barLengthOuterMm];
  const bendAnglesDeg: readonly number[] = group.hookHeightMm > 0 ? [90, 90] : [];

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
    direction,
    runAxis,
    distributionAxis,
    runSpanMm,
    distributionSpanMm,
    barLengthOuterMm,
    barDiameterMm: group.barDiameterMm,
    hookHeightMm: group.hookHeightMm,
    layer: params.layer,
    layerCenterZMm: params.layerCenterZMm,
    count: positions.length,
    positionsMm: positions,
    actualPitchMm,
    zoning,
    ...(zoningSummary !== undefined ? { zoningSummary } : {}),
    shapeKey,
    shapeDescription: group.hookHeightMm > 0 ? 'U-bar with 90 degree upturned end hooks' : 'Straight bar',
    outerPolylineMm,
    outerLegLengthsMm,
    bendAnglesDeg,
    cut,
    barMark: '', // assigned below
  };
}

interface FootingModel {
  readonly groups: readonly BarGroupPlan[];
  readonly lowerLayerCenterZMm: number;
  readonly upperLayerCenterZMm: number;
  readonly barShapeCandidates: readonly PersistentBarShapeCandidate[];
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
    direction: lowerDirection,
    input,
    method,
    layer: 'lower',
    layerCenterZMm: layers.lowerLayerCenterZMm,
  });
  const upperPlan = planBarGroup({
    direction: upperDirection,
    input,
    method,
    layer: 'upper',
    layerCenterZMm: layers.upperLayerCenterZMm,
  });

  // Persistent bar marks from canonical shape identity (ADR-0005): identical shapes
  // share one mark; fixed candidate order keeps marks deterministic (01, 02, ...).
  const candidates: readonly RebarGroupCandidate<Direction>[] = [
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
  const markByDirection = new Map<Direction, string>();
  for (const markGroup of markGroups) {
    for (const memberId of markGroup.memberIds) {
      markByDirection.set(memberId, markGroup.barMark);
    }
  }

  const groups: BarGroupPlan[] = [lowerPlan, upperPlan]
    .map((plan) => ({ ...plan, barMark: markByDirection.get(plan.direction)! }))
    .sort((a, b) => (a.direction === 'alongLength' ? -1 : 1));

  return {
    groups,
    lowerLayerCenterZMm: layers.lowerLayerCenterZMm,
    upperLayerCenterZMm: layers.upperLayerCenterZMm,
    barShapeCandidates: candidates.map((candidate) => ({
      id: candidate.id,
      outerCornerVerticesMm: candidate.outerCornerVerticesMm.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      barDiameterMm: candidate.barDiameterMm,
      innerMandrelRadiusMm: candidate.innerMandrelRadiusMm,
      barGroupRole: 'footing-flexural-mat',
      steelGradeId: input.steelGradeId,
    })),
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
  readNestedNumber(groupRaw, fieldPath, 'hookHeightMm', collector, { defaultValue: 0, min: 0 });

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

  // topMat is explicitly rejected with field-specific feedback (PR-003): V1 covers the
  // approved bottom-mat-only configuration; top-mat cases are unsupported, not guessed at.
  if (raw['reinforcement'] !== undefined && isPlainObject(raw['reinforcement'])) {
    const reinforcement = raw['reinforcement'];
    if (reinforcement['topMat'] !== undefined) {
      collector.error(
        'UNSUPPORTED_V1_CONFIGURATION',
        'reinforcement.topMat',
        'Top reinforcement mats are not part of the approved V1 isolated-footing configuration (rectangular/square pad, bottom mat only). Remove reinforcement.topMat — top-mat cases will be handled by a future approved configuration, never by silent approximation.',
      );
    }
    rejectUnknownKeys(reinforcement, REINFORCEMENT_KEYS, 'reinforcement', collector);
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
            };
          };
          const alongLength = readGroup(alongLengthRaw);
          const alongWidth = readGroup(alongWidthRaw);
          if (alongLength && alongWidth) {
            bottomMat = { alongLength, alongWidth };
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
        };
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

    const normalized: NormalizedIsolatedFootingInput = {
      footingMark: footingMark!,
      description,
      planLengthMm: planLength,
      planWidthMm: planWidth,
      thicknessMm: thickness,
      topLevelMm: topLevelMm!,
      bottomLevelMm: bottomLevelMm!,
      orientationDeg: orientationDeg!,
      column,
      concreteGradeId: concreteGradeId!,
      steelGradeId: steelGradeId!,
      reinforcement,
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

    // Mandrel advisory against ES EN 1992-1-1:2015 Table 8.1N minima for bent bars
    // (non-blocking: the engineer owns input acceptance; Axumatic never certifies).
    if (steelGrade) {
      for (const direction of ['alongLength', 'alongWidth'] as const) {
        const group = normalized.reinforcement.bottomMat[direction];
        if (group.hookHeightMm <= 0) continue;
        try {
          const mandrel = resolveEc2Table8_1NMandrel({
            barDiameterMm: group.barDiameterMm,
            steelGrade,
          });
          if (normalized.innerMandrelDiameterMm < mandrel.minimumMandrelDiameterMm) {
            collector.advisory(
              'MANDREL_BELOW_EC2_MINIMUM',
              'innerMandrelDiameterMm',
              `innerMandrelDiameterMm (${normalized.innerMandrelDiameterMm} mm) is below the ${mandrel.multiplier}Ø minimum (${mandrel.minimumMandrelDiameterMm} mm) for bent Ø${group.barDiameterMm} mm bars ('${direction}' hooks ${group.hookHeightMm} mm). Bending below this mandrel risks bar damage.`,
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

  return plan.positionsMm.map((position) => {
    const lateral = position - halfDist;
    if (plan.runAxis === 'x') {
      if (h > 0) {
        const x0 = runStart + d / 2;
        const x1 = runEnd - d / 2;
        return [
          point3(x0, lateral, z + h - d),
          point3(x0, lateral, z),
          point3(x1, lateral, z),
          point3(x1, lateral, z + h - d),
        ];
      }
      return [point3(runStart, lateral, z), point3(runEnd, lateral, z)];
    }
    if (h > 0) {
      const y0 = runStart + d / 2;
      const y1 = runEnd - d / 2;
      return [
        point3(lateral, y0, z + h - d),
        point3(lateral, y0, z),
        point3(lateral, y1, z),
        point3(lateral, y1, z + h - d),
      ];
    }
    return [point3(lateral, runStart, z), point3(lateral, runEnd, z)];
  });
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
    return {
      direction: plan.direction,
      layer: plan.layer,
      barMark: plan.barMark,
      barDiameterMm: plan.barDiameterMm,
      hookHeightMm: plan.hookHeightMm,
      count: plan.count,
      positionsMm: plan.positionsMm.map(round6),
      runStartMm: round6(-halfRun + input.reinforcement.coverSideMm),
      runEndMm: round6(halfRun - input.reinforcement.coverSideMm),
      zoning: plan.zoning,
      ...(plan.zoningSummary !== undefined ? { zoningSummary: plan.zoningSummary } : {}),
    };
  });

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
      column: {
        outlineMm: [
          [round6(col.positionXmm - col.lengthMm / 2), round6(col.positionYmm - col.widthMm / 2)],
          [round6(col.positionXmm + col.lengthMm / 2), round6(col.positionYmm - col.widthMm / 2)],
          [round6(col.positionXmm + col.lengthMm / 2), round6(col.positionYmm + col.widthMm / 2)],
          [round6(col.positionXmm - col.lengthMm / 2), round6(col.positionYmm + col.widthMm / 2)],
        ],
        pedestalHeightMm: col.pedestalHeightMm,
      },
      covers: {
        coverBottomMm: input.reinforcement.coverBottomMm,
        coverTopMm: input.reinforcement.coverTopMm,
        coverSideMm: input.reinforcement.coverSideMm,
      },
      lowerLayerCenterZMm: round6(model.lowerLayerCenterZMm),
      upperLayerCenterZMm: round6(model.upperLayerCenterZMm),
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
      ],
      notes: [
        'Dimension text is stored as label data only (ENG-003).',
        `Concrete grade ${input.concreteGradeId} is recorded from engineer input; no mix design is performed.`,
        `Inner mandrel Ø${input.innerMandrelDiameterMm} mm stated per ES ISO 3766:2003 Clause 6.2.`,
      ],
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
    const inPlanePlan = model.groups.find((g) => g.distributionAxis === cutAxis)!;
    const piercingPlan = model.groups.find((g) => g.distributionAxis !== cutAxis)!;

    // Representative in-plane bar: the one nearest the cut centerline (ties -> first).
    let representativeIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    inPlanePlan.positionsMm.forEach((position, index) => {
      const distance = Math.abs(position - inPlanePlan.distributionSpanMm / 2);
      if (distance < bestDistance) {
        bestDistance = distance;
        representativeIndex = index;
      }
    });

    return {
      id,
      convention:
        'One representative bar of each in-plane layer in elevation; all perpendicular bars shown as dots at their exact cut positions.',
      uAxis: cutAxis === 'x' ? 'y' : 'x',
      profileOutlineMm: [
        [-uHalf, 0],
        [uHalf, 0],
        [uHalf, input.thicknessMm],
        [-uHalf, input.thicknessMm],
      ],
      levels: { topLevelMm: input.topLevelMm, bottomLevelMm: input.bottomLevelMm },
      columnProfileMm: {
        centerUMm: round6(cutAxis === 'x' ? input.column.positionYmm : input.column.positionXmm),
        widthMm: cutAxis === 'x' ? input.column.widthMm : input.column.lengthMm,
        pedestalHeightMm: input.column.pedestalHeightMm,
      },
      inPlaneBars: [
        {
          barMark: inPlanePlan.barMark,
          direction: inPlanePlan.direction,
          layer: inPlanePlan.layer,
          barDiameterMm: inPlanePlan.barDiameterMm,
          hookHeightMm: inPlanePlan.hookHeightMm,
          zCenterMm: round6(inPlanePlan.layerCenterZMm),
          uFromMm: round6(-inPlanePlan.runSpanMm / 2 + input.reinforcement.coverSideMm),
          uToMm: round6(inPlanePlan.runSpanMm / 2 - input.reinforcement.coverSideMm),
          representativePositionMm: round6(
            inPlanePlan.positionsMm[representativeIndex]! - inPlanePlan.distributionSpanMm / 2,
          ),
          representative: true,
        },
      ],
      piercingBars: piercingPlan.positionsMm.map((position) => ({
        barMark: piercingPlan.barMark,
        direction: piercingPlan.direction,
        layer: piercingPlan.layer,
        barDiameterMm: piercingPlan.barDiameterMm,
        zCenterMm: round6(piercingPlan.layerCenterZMm),
        uPositionMm: round6(position - piercingPlan.distributionSpanMm / 2),
      })),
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

  const box = (cx: number, cy: number, zMin: number, zMax: number, lx: number, ly: number): Point3D[] =>
    [
      point3(cx - lx / 2, cy - ly / 2, zMin),
      point3(cx + lx / 2, cy - ly / 2, zMin),
      point3(cx + lx / 2, cy + ly / 2, zMin),
      point3(cx - lx / 2, cy + ly / 2, zMin),
      point3(cx - lx / 2, cy - ly / 2, zMax),
      point3(cx + lx / 2, cy - ly / 2, zMax),
      point3(cx + lx / 2, cy + ly / 2, zMax),
      point3(cx - lx / 2, cy + ly / 2, zMax),
    ];

  const rebarBars = model.groups.flatMap((plan) =>
    barCenterlinesWorld(plan, input).map((centerlineMm) => ({
      barMark: plan.barMark,
      direction: plan.direction,
      layer: plan.layer,
      barDiameterMm: plan.barDiameterMm,
      shapeKey: plan.shapeKey,
      centerlineMm: centerlineMm.map((p) => [round6(p.x), round6(p.y), round6(p.z)] as const),
    })),
  );

  return {
    schema: 'axumatic.isolated-footing.scene-3d/v1',
    elementMark: input.footingMark,
    notice: MANDATORY_NON_CERTIFICATION_NOTICE,
    source: sourceBlock(context, inputFingerprint),
    frame: 'local-plan-frame (origin at plan center, Z up from the footing bottom face)',
    solids: [
      {
        role: 'footing',
        concreteGradeId: input.concreteGradeId,
        cornersMm: box(0, 0, 0, input.thicknessMm, input.planLengthMm, input.planWidthMm),
      },
      {
        role: 'column',
        concreteGradeId: input.concreteGradeId,
        cornersMm: box(
          col.positionXmm,
          col.positionYmm,
          input.thicknessMm,
          input.thicknessMm + col.pedestalHeightMm,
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
  const byMark = new Map<
    string,
    {
      readonly plan: BarGroupPlan;
      quantity: number;
      readonly usedIn: Record<string, unknown>[];
    }
  >();
  for (const plan of model.groups) {
    const existing = byMark.get(plan.barMark);
    const usage = { direction: plan.direction, layer: plan.layer, count: plan.count };
    if (existing) {
      existing.quantity += plan.count;
      existing.usedIn.push(usage);
    } else {
      byMark.set(plan.barMark, { plan, quantity: plan.count, usedIn: [usage] });
    }
  }

  return [...byMark.values()].map(({ plan, quantity, usedIn }) => {
    const catalogEntry = getRebarCatalogEntry(plan.barDiameterMm);
    const totalLengthMm = plan.cut.exactCutLengthMm * quantity;
    return {
      barMark: plan.barMark,
      shapeKey: plan.shapeKey,
      shapeDescription: plan.shapeDescription,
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
      const plan = model.groups.find((g) => g.barMark === row['barMark'])!;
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
    limitations: [
      'V1 configuration: rectangular/square pad footing, bottom reinforcement mat only (topMat rejected).',
      'No structural analysis or code certification of adequacy is performed.',
      'DXF/DWG/PDF/XLSX exchange exporters consume this JSON payload set (roadmap Step 5).',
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
        buildExportManifestPayload(normalized, context, inputFingerprint, rulePack, SUPPORTED_ARTIFACT_KINDS),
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
