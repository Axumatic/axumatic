/**
 * Clean-room shared 2D/3D structural geometry, orthonormal local `Frame3D`,
 * orthogonal layer Z-stacking, uniform & rectangular central/outer band bar distribution,
 * mandrel tangent/vertical fit verification, dual BBS cut-length calculation (`ADR-0005`),
 * reversal-invariant canonical bar-shape keys, and 3D rebar tube mesh generation (`ADR-0004`).
 *
 * Pure engineering foundation package: zero React, Electron, SQLite, or CAD runtime dependencies.
 * Attribution: see `THIRD_PARTY_NOTICES.md` (`IPedrax/BIMCraft` MIT & `Pravin-surawase/structural_engineering_lib` MIT).
 */

import {
  ANGULAR_EPSILON_RAD,
  BAR_KEY_ANGLE_QUANTIZATION_DEG,
  BAR_KEY_QUANTIZATION_MM,
  FIT_TOLERANCE_MM,
  LINEAR_EPSILON_MM,
  assertFiniteNumber,
  assertNonNegativeNumber,
  assertPositiveNumber,
  fromCanonicalRadians,
  roundToStep,
  type BbsCutLengthMethod,
} from '@axumatic/engineering-units';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface Point3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Vector3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface BoundingBox3D {
  readonly min: Point3D;
  readonly max: Point3D;
}

export function point2(x: number, y: number): Point2D {
  return Object.freeze({
    x: assertFiniteNumber(x, 'x'),
    y: assertFiniteNumber(y, 'y'),
  });
}

export function point3(x: number, y: number, z: number): Point3D {
  return Object.freeze({
    x: assertFiniteNumber(x, 'x'),
    y: assertFiniteNumber(y, 'y'),
    z: assertFiniteNumber(z, 'z'),
  });
}

export function add3(p: Point3D, v: Vector3D): Point3D {
  return point3(p.x + v.x, p.y + v.y, p.z + v.z);
}

export function sub3(a: Point3D, b: Point3D): Vector3D {
  return point3(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function scale3(v: Vector3D, scalar: number): Vector3D {
  const s = assertFiniteNumber(scalar, 'scalar');
  return point3(v.x * s, v.y * s, v.z * s);
}

export function dot3(a: Vector3D, b: Vector3D): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross3(a: Vector3D, b: Vector3D): Vector3D {
  return point3(
    a.y * b.z - a.z * b.y,
    a.z * b.x - a.x * b.z,
    a.x * b.y - a.y * b.x,
  );
}

export function norm3(v: Vector3D): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function distance3(a: Point3D, b: Point3D): number {
  return norm3(sub3(a, b));
}

export function normalize3(v: Vector3D, label: string = 'vector'): Vector3D {
  const length = norm3(v);
  if (length <= LINEAR_EPSILON_MM) {
    throw new RangeError(`Cannot normalize zero-length ${label} (|v| = ${length}).`);
  }
  return scale3(v, 1 / length);
}

export function pointsNearlyEqual3(
  a: Point3D,
  b: Point3D,
  toleranceMm: number = LINEAR_EPSILON_MM,
): boolean {
  return distance3(a, b) <= toleranceMm;
}

export function computeBoundingBox3D(points: readonly Point3D[]): BoundingBox3D {
  if (points.length === 0) {
    throw new RangeError('Cannot compute BoundingBox3D of an empty point set.');
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    assertFiniteNumber(p.x, 'point.x');
    assertFiniteNumber(p.y, 'point.y');
    assertFiniteNumber(p.z, 'point.z');
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (p.z > maxZ) maxZ = p.z;
  }
  return Object.freeze({
    min: point3(minX, minY, minZ),
    max: point3(maxX, maxY, maxZ),
  });
}

/**
 * Right-handed orthonormal 3D local coordinate frame `{ o, a, b, c }` (`ADR-0002`, `ADR-0004`).
 * - `o`: local origin in global `mm` coordinates
 * - `a`: local `+X` unit vector (length axis)
 * - `b`: local `+Y` unit vector (width axis)
 * - `c`: local `+Z` unit vector (upward elevation/thickness axis), `a × b = +c`
 */
export interface Frame3D {
  readonly o: Point3D;
  readonly a: Vector3D;
  readonly b: Vector3D;
  readonly c: Vector3D;
}

export const WORLD_FRAME_3D: Frame3D = Object.freeze({
  o: point3(0, 0, 0),
  a: point3(1, 0, 0),
  b: point3(0, 1, 0),
  c: point3(0, 0, 1),
});

/** Validates and normalizes a right-handed orthonormal `Frame3D`. */
export function createFrame3D(
  origin: Point3D,
  axisA: Vector3D,
  axisB: Vector3D,
  axisC?: Vector3D,
): Frame3D {
  const o = point3(origin.x, origin.y, origin.z);
  const a = normalize3(axisA, 'axisA');
  const rawB = normalize3(axisB, 'axisB');
  if (Math.abs(dot3(a, rawB)) > 1e-6) {
    throw new RangeError(
      `Frame3D axes a and b must be orthogonal; received a·b = ${dot3(a, rawB)}.`,
    );
  }
  const expectedC = normalize3(cross3(a, rawB), 'a × b');
  const b = normalize3(cross3(expectedC, a), 'c × a');
  if (axisC !== undefined) {
    const providedC = normalize3(axisC, 'axisC');
    const handedness = dot3(expectedC, providedC);
    if (Math.abs(1 - handedness) > 1e-6) {
      throw new RangeError(
        `Frame3D must be right-handed with c = a × b; received (a × b)·c = ${handedness}.`,
      );
    }
  }
  return Object.freeze({ o, a, b, c: expectedC });
}

/** Creates a horizontal `Frame3D` rotated counter-clockwise by `planRotationRad` around global `+Z`. */
export function createHorizontalFrame3D(
  origin: Point3D,
  planRotationRad: number = 0,
): Frame3D {
  const angle = assertFiniteNumber(planRotationRad, 'planRotationRad');
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return createFrame3D(origin, point3(cos, sin, 0), point3(-sin, cos, 0), point3(0, 0, 1));
}

/** Maps local coordinates `(u, v, w)` in `mm` to global `(x, y, z)` via `o + u·a + v·b + w·c`. */
export function localToGlobalPoint(frame: Frame3D, local: Point3D): Point3D {
  return point3(
    frame.o.x + local.x * frame.a.x + local.y * frame.b.x + local.z * frame.c.x,
    frame.o.y + local.x * frame.a.y + local.y * frame.b.y + local.z * frame.c.y,
    frame.o.z + local.x * frame.a.z + local.y * frame.b.z + local.z * frame.c.z,
  );
}

/** Projects a global point `(x, y, z)` in `mm` into local `(u, v, w)` coordinates of `frame`. */
export function globalToLocalPoint(frame: Frame3D, global: Point3D): Point3D {
  const delta = sub3(global, frame.o);
  return point3(dot3(delta, frame.a), dot3(delta, frame.b), dot3(delta, frame.c));
}

export function localToGlobalVector(frame: Frame3D, localVec: Vector3D): Vector3D {
  return point3(
    localVec.x * frame.a.x + localVec.y * frame.b.x + localVec.z * frame.c.x,
    localVec.x * frame.a.y + localVec.y * frame.b.y + localVec.z * frame.c.y,
    localVec.x * frame.a.z + localVec.y * frame.b.z + localVec.z * frame.c.z,
  );
}

export function globalToLocalVector(frame: Frame3D, globalVec: Vector3D): Vector3D {
  return point3(
    dot3(globalVec, frame.a),
    dot3(globalVec, frame.b),
    dot3(globalVec, frame.c),
  );
}

/**
 * Computes stacked orthogonal mesh centerline Z-elevations (`ADR-0004`, adapted from `BIMCraft`)
 * measured from the bottom face (`z = 0`) or top face (`z = memberThicknessMm`) so orthogonal X/Y mats never collide.
 */
export interface StackedMatElevationsResult {
  readonly lowerLayerCenterZMm: number;
  readonly upperLayerCenterZMm: number;
  readonly clearVerticalGapBetweenCentersMm: number;
}

export function computeBottomMatLayerElevationsMm(params: {
  readonly bottomClearCoverMm: number;
  readonly lowerLayerBarDiameterMm: number;
  readonly upperLayerBarDiameterMm: number;
}): StackedMatElevationsResult {
  const cover = assertPositiveNumber(params.bottomClearCoverMm, 'bottomClearCoverMm');
  const dLower = assertPositiveNumber(
    params.lowerLayerBarDiameterMm,
    'lowerLayerBarDiameterMm',
  );
  const dUpper = assertPositiveNumber(
    params.upperLayerBarDiameterMm,
    'upperLayerBarDiameterMm',
  );
  const lowerLayerCenterZMm = cover + dLower / 2;
  const upperLayerCenterZMm = cover + dLower + dUpper / 2;
  return Object.freeze({
    lowerLayerCenterZMm,
    upperLayerCenterZMm,
    clearVerticalGapBetweenCentersMm: (dLower + dUpper) / 2,
  });
}

export function computeTopMatLayerElevationsMm(params: {
  readonly memberThicknessMm: number;
  readonly topClearCoverMm: number;
  readonly outerTopLayerBarDiameterMm: number;
  readonly innerTopLayerBarDiameterMm: number;
}): {
  readonly outerTopLayerCenterZMm: number;
  readonly innerTopLayerCenterZMm: number;
} {
  const h = assertPositiveNumber(params.memberThicknessMm, 'memberThicknessMm');
  const cover = assertPositiveNumber(params.topClearCoverMm, 'topClearCoverMm');
  const dOuter = assertPositiveNumber(
    params.outerTopLayerBarDiameterMm,
    'outerTopLayerBarDiameterMm',
  );
  const dInner = assertPositiveNumber(
    params.innerTopLayerBarDiameterMm,
    'innerTopLayerBarDiameterMm',
  );
  const outerTopLayerCenterZMm = h - cover - dOuter / 2;
  const innerTopLayerCenterZMm = h - cover - dOuter - dInner / 2;
  if (innerTopLayerCenterZMm <= dInner / 2 + FIT_TOLERANCE_MM) {
    throw new RangeError(
      'Member thickness is insufficient to accommodate top clear cover and top reinforcement layers.',
    );
  }
  return Object.freeze({ outerTopLayerCenterZMm, innerTopLayerCenterZMm });
}

export type BarDistributionPlacement = 'centered-constant-pitch' | 'equal-pitch-span';

export interface UniformBarDistributionInput {
  readonly memberSpanMm: number;
  readonly startClearCoverMm: number;
  readonly endClearCoverMm: number;
  readonly barDiameterMm: number;
  readonly targetSpacingMm: number;
  /** Optional explicit bar count override; if supplied, must be >= 2 and fit clear spacing >= barDiameterMm. */
  readonly explicitCount?: number;
  readonly placement?: BarDistributionPlacement;
}

export interface UniformBarDistributionResult {
  readonly count: number;
  readonly availableCenterSpanMm: number;
  readonly actualPitchMm: number;
  readonly actualStartClearCoverMm: number;
  readonly actualEndClearCoverMm: number;
  /** Bar center coordinates in `[0, memberSpanMm]` measured from start face (`0`). */
  readonly positionsMm: readonly number[];
}

/**
 * Computes 1D reinforcement bar coordinates across `memberSpanMm` (`ADR-0004`, adapted from `structural_engineering_lib`).
 * Ensures edge clear cover >= specified cover and returns exact centerline coordinates.
 */
export function distributeBarsUniformly(
  input: UniformBarDistributionInput,
): UniformBarDistributionResult {
  const memberSpanMm = assertPositiveNumber(input.memberSpanMm, 'memberSpanMm');
  const startClearCoverMm = assertNonNegativeNumber(
    input.startClearCoverMm,
    'startClearCoverMm',
  );
  const endClearCoverMm = assertNonNegativeNumber(input.endClearCoverMm, 'endClearCoverMm');
  const barDiameterMm = assertPositiveNumber(input.barDiameterMm, 'barDiameterMm');
  const targetSpacingMm = assertPositiveNumber(input.targetSpacingMm, 'targetSpacingMm');
  const placement = input.placement ?? 'centered-constant-pitch';

  const availableCenterSpanMm =
    memberSpanMm - startClearCoverMm - endClearCoverMm - barDiameterMm;
  if (availableCenterSpanMm < -FIT_TOLERANCE_MM) {
    throw new RangeError(
      `Available bar centerline span (${availableCenterSpanMm.toFixed(3)} mm) is negative for memberSpan=${memberSpanMm} mm, covers=${startClearCoverMm}/${endClearCoverMm} mm, Ø=${barDiameterMm} mm.`,
    );
  }
  const clampedAvailSpan = Math.max(0, availableCenterSpanMm);

  let count: number;
  if (input.explicitCount !== undefined) {
    const explicit = assertPositiveNumber(input.explicitCount, 'explicitCount');
    if (!Number.isInteger(explicit) || explicit < 1) {
      throw new RangeError(`explicitCount must be a positive integer; received ${explicit}.`);
    }
    count = explicit;
  } else if (clampedAvailSpan <= LINEAR_EPSILON_MM) {
    count = 1;
  } else {
    count = Math.max(2, Math.floor((clampedAvailSpan + FIT_TOLERANCE_MM) / targetSpacingMm) + 1);
  }

  if (count === 1) {
    const center =
      startClearCoverMm + barDiameterMm / 2 + clampedAvailSpan / 2;
    return Object.freeze({
      count: 1,
      availableCenterSpanMm: clampedAvailSpan,
      actualPitchMm: 0,
      actualStartClearCoverMm: center - barDiameterMm / 2,
      actualEndClearCoverMm: memberSpanMm - center - barDiameterMm / 2,
      positionsMm: Object.freeze([center]),
    });
  }

  let actualPitchMm: number;
  let firstBarCenterMm: number;

  if (
    placement === 'equal-pitch-span' ||
    input.explicitCount !== undefined ||
    (count - 1) * targetSpacingMm > clampedAvailSpan + FIT_TOLERANCE_MM
  ) {
    actualPitchMm = clampedAvailSpan / (count - 1);
    firstBarCenterMm = startClearCoverMm + barDiameterMm / 2;
  } else {
    actualPitchMm = targetSpacingMm;
    const occupiedSpan = (count - 1) * actualPitchMm;
    const leftover = Math.max(0, clampedAvailSpan - occupiedSpan);
    firstBarCenterMm = startClearCoverMm + barDiameterMm / 2 + leftover / 2;
  }

  if (actualPitchMm + FIT_TOLERANCE_MM < barDiameterMm) {
    throw new RangeError(
      `Computed bar center-to-center pitch (${actualPitchMm.toFixed(3)} mm) is smaller than bar diameter (${barDiameterMm} mm).`,
    );
  }

  const positions: number[] = [];
  for (let i = 0; i < count; i += 1) {
    positions.push(Number((firstBarCenterMm + i * actualPitchMm).toFixed(6)));
  }
  const lastCenter = positions[positions.length - 1]!;

  return Object.freeze({
    count,
    availableCenterSpanMm: clampedAvailSpan,
    actualPitchMm,
    actualStartClearCoverMm: firstBarCenterMm - barDiameterMm / 2,
    actualEndClearCoverMm: memberSpanMm - lastCenter - barDiameterMm / 2,
    positionsMm: Object.freeze(positions),
  });
}

export interface RectangularBandDistributionInput {
  /** Long plan dimension $L$ (`mm`), along which transverse bars are distributed. */
  readonly longDimensionMm: number;
  /** Short plan dimension $B$ (`mm`), defining central band width (`B <= L`). */
  readonly shortDimensionMm: number;
  readonly endClearCoverMm: number;
  readonly barDiameterMm: number;
  /** Total number of transverse bars across full length $L$ (must be >= 3 when $L > B$). */
  readonly totalBarCount: number;
}

export interface RectangularBandDistributionResult {
  readonly aspectRatioBeta: number;
  /** Central band reinforcement ratio $\gamma = \frac{2}{\beta + 1}$. */
  readonly centralBandFraction: number;
  readonly centralBandWidthMm: number;
  readonly centralBandCount: number;
  readonly eachOuterBandCount: number;
  readonly totalBarCount: number;
  readonly centralPositionsMm: readonly number[];
  readonly startOuterPositionsMm: readonly number[];
  readonly endOuterPositionsMm: readonly number[];
  /** Strictly increasing combined coordinates across `[0, longDimensionMm]` with ZERO duplicate boundary bars. */
  readonly allPositionsMm: readonly number[];
}

/**
 * Partitions transverse footing reinforcement across a central band of width $B$ ($\gamma = 2 / (\beta + 1)$)
 * and two symmetric outer bands without duplicating boundary bars (`ADR-0004`, adapted from `structural_engineering_lib`).
 */
export function distributeRectangularFootingBands(
  input: RectangularBandDistributionInput,
): RectangularBandDistributionResult {
  const L = assertPositiveNumber(input.longDimensionMm, 'longDimensionMm');
  const B = assertPositiveNumber(input.shortDimensionMm, 'shortDimensionMm');
  const cover = assertNonNegativeNumber(input.endClearCoverMm, 'endClearCoverMm');
  const d = assertPositiveNumber(input.barDiameterMm, 'barDiameterMm');
  const requestedTotal = assertPositiveNumber(input.totalBarCount, 'totalBarCount');
  if (!Number.isInteger(requestedTotal) || requestedTotal < 2) {
    throw new RangeError(`totalBarCount must be an integer >= 2; received ${requestedTotal}.`);
  }
  if (B > L + FIT_TOLERANCE_MM) {
    throw new RangeError(
      `shortDimensionMm (${B} mm) cannot exceed longDimensionMm (${L} mm).`,
    );
  }

  // Square footing degenerate case: beta = 1 => single uniform zone
  if (Math.abs(L - B) <= FIT_TOLERANCE_MM) {
    const uniform = distributeBarsUniformly({
      memberSpanMm: L,
      startClearCoverMm: cover,
      endClearCoverMm: cover,
      barDiameterMm: d,
      targetSpacingMm: (L - 2 * cover - d) / Math.max(1, requestedTotal - 1),
      explicitCount: requestedTotal,
      placement: 'equal-pitch-span',
    });
    return Object.freeze({
      aspectRatioBeta: 1,
      centralBandFraction: 1,
      centralBandWidthMm: B,
      centralBandCount: uniform.count,
      eachOuterBandCount: 0,
      totalBarCount: uniform.count,
      centralPositionsMm: uniform.positionsMm,
      startOuterPositionsMm: Object.freeze([]),
      endOuterPositionsMm: Object.freeze([]),
      allPositionsMm: uniform.positionsMm,
    });
  }

  const beta = L / B;
  const centralBandFraction = 2 / (beta + 1);
  let centralBandCount = Math.max(2, Math.ceil(requestedTotal * centralBandFraction));
  let remaining = Math.max(2, requestedTotal - centralBandCount);
  // Keep symmetric outer bands; bump remaining by 1 if odd so total >= requestedTotal
  if (remaining % 2 !== 0) {
    remaining += 1;
  }
  const eachOuterBandCount = remaining / 2;
  const totalBarCount = centralBandCount + 2 * eachOuterBandCount;

  const centralStartMm = (L - B) / 2;
  const centralEndMm = (L + B) / 2;
  const firstOverallMm = cover + d / 2;
  const lastOverallMm = L - cover - d / 2;

  // Ensure central band respects overall end clear cover if B is very close to L
  const clampedCentralStart = Math.max(firstOverallMm, centralStartMm + d / 2);
  const clampedCentralEnd = Math.min(lastOverallMm, centralEndMm - d / 2);
  if (clampedCentralEnd - clampedCentralStart <= FIT_TOLERANCE_MM) {
    throw new RangeError(
      'Insufficient central-band width to distribute central reinforcement bars.',
    );
  }

  const centralPositions: number[] = [];
  const centralPitch = (clampedCentralEnd - clampedCentralStart) / (centralBandCount - 1);
  for (let i = 0; i < centralBandCount; i += 1) {
    centralPositions.push(Number((clampedCentralStart + i * centralPitch).toFixed(6)));
  }

  // Outer bands place `eachOuterBandCount` bars strictly outside `[clampedCentralStart, clampedCentralEnd]`
  // so the boundary bar at `clampedCentralStart` / `clampedCentralEnd` is NEVER duplicated.
  const startOuterSpan = clampedCentralStart - firstOverallMm;
  const endOuterSpan = lastOverallMm - clampedCentralEnd;
  if (startOuterSpan <= FIT_TOLERANCE_MM || endOuterSpan <= FIT_TOLERANCE_MM) {
    throw new RangeError(
      'Outer band width is too narrow to place outer reinforcement bars outside clear cover.',
    );
  }

  const startOuterPitch = startOuterSpan / eachOuterBandCount;
  const startOuterPositions: number[] = [];
  for (let i = 0; i < eachOuterBandCount; i += 1) {
    startOuterPositions.push(Number((firstOverallMm + i * startOuterPitch).toFixed(6)));
  }

  const endOuterPitch = endOuterSpan / eachOuterBandCount;
  const endOuterPositions: number[] = [];
  for (let i = 1; i <= eachOuterBandCount; i += 1) {
    endOuterPositions.push(Number((clampedCentralEnd + i * endOuterPitch).toFixed(6)));
  }

  const allPositions = [...startOuterPositions, ...centralPositions, ...endOuterPositions];
  for (let i = 1; i < allPositions.length; i += 1) {
    if (allPositions[i]! - allPositions[i - 1]! < d - FIT_TOLERANCE_MM) {
      throw new RangeError(
        `Adjacent bars at index ${i - 1}/${i} violate minimum bar diameter clearance (${(allPositions[i]! - allPositions[i - 1]!).toFixed(3)} mm < ${d} mm).`,
      );
    }
  }

  return Object.freeze({
    aspectRatioBeta: beta,
    centralBandFraction,
    centralBandWidthMm: B,
    centralBandCount,
    eachOuterBandCount,
    totalBarCount,
    centralPositionsMm: Object.freeze(centralPositions),
    startOuterPositionsMm: Object.freeze(startOuterPositions),
    endOuterPositionsMm: Object.freeze(endOuterPositions),
    allPositionsMm: Object.freeze(allPositions),
  });
}

export interface UBarEnvelopeFitInput {
  readonly memberSpanMm: number;
  readonly memberThicknessMm: number;
  readonly startClearCoverMm: number;
  readonly endClearCoverMm: number;
  readonly bottomClearCoverMm: number;
  readonly topClearCoverMm: number;
  /** Vertical offset from bottom clear cover to the bottom outer fiber of this bar layer (`0` for lower mat, `lowerBarDiameterMm` for upper mat). */
  readonly layerBottomOffsetMm?: number;
  readonly barDiameterMm: number;
  readonly innerMandrelRadiusMm: number;
  /** Outer vertical hook leg height (`mm`, `0` for straight bar without vertical hooks). */
  readonly hookOuterHeightMm: number;
}

export interface UBarEnvelopeFitResult {
  readonly fitsHorizontally: boolean;
  readonly fitsVertically: boolean;
  readonly fitsAll: boolean;
  readonly outerHorizontalWidthMm: number;
  readonly centerlineBendRadiusMm: number;
  readonly outerBendRadiusMm: number;
  readonly straightBetweenTangentsMm: number;
  readonly availableVerticalEnvelopeMm: number;
  readonly straightVerticalExtensionMm: number;
  readonly issues: readonly string[];
}

/**
 * Verifies exact horizontal tangent run and vertical hook envelope fit (`ADR-0004`, adapted from `structural_engineering_lib`).
 */
export function verifyBentBarEnvelopeFit(
  input: UBarEnvelopeFitInput,
): UBarEnvelopeFitResult {
  const memberSpanMm = assertPositiveNumber(input.memberSpanMm, 'memberSpanMm');
  const memberThicknessMm = assertPositiveNumber(input.memberThicknessMm, 'memberThicknessMm');
  const startCover = assertNonNegativeNumber(input.startClearCoverMm, 'startClearCoverMm');
  const endCover = assertNonNegativeNumber(input.endClearCoverMm, 'endClearCoverMm');
  const bottomCover = assertNonNegativeNumber(input.bottomClearCoverMm, 'bottomClearCoverMm');
  const topCover = assertNonNegativeNumber(input.topClearCoverMm, 'topClearCoverMm');
  const layerOffset = assertNonNegativeNumber(
    input.layerBottomOffsetMm ?? 0,
    'layerBottomOffsetMm',
  );
  const d = assertPositiveNumber(input.barDiameterMm, 'barDiameterMm');
  const rInner = assertPositiveNumber(input.innerMandrelRadiusMm, 'innerMandrelRadiusMm');
  const hookHeight = assertNonNegativeNumber(input.hookOuterHeightMm, 'hookOuterHeightMm');

  const rCenter = rInner + d / 2;
  const rOuter = rInner + d;
  const outerHorizontalWidthMm = memberSpanMm - startCover - endCover;
  const availableVerticalEnvelopeMm =
    memberThicknessMm - bottomCover - layerOffset - topCover;

  const issues: string[] = [];
  let straightBetweenTangentsMm: number;
  let straightVerticalExtensionMm: number;

  if (hookHeight <= LINEAR_EPSILON_MM) {
    straightBetweenTangentsMm = outerHorizontalWidthMm;
    straightVerticalExtensionMm = 0;
    if (outerHorizontalWidthMm <= FIT_TOLERANCE_MM) {
      issues.push(
        `Horizontal bar length (${outerHorizontalWidthMm.toFixed(2)} mm) is non-positive after subtracting clear covers.`,
      );
    }
    if (availableVerticalEnvelopeMm + FIT_TOLERANCE_MM < d) {
      issues.push(
        `Available vertical concrete envelope (${availableVerticalEnvelopeMm.toFixed(2)} mm) cannot fit bar diameter (${d} mm).`,
      );
    }
  } else {
    // Symmetric 90° upturned U-bar: two outer bend setbacks of `rOuter` along horizontal leg
    straightBetweenTangentsMm = outerHorizontalWidthMm - 2 * rOuter;
    straightVerticalExtensionMm = hookHeight - rOuter;

    if (straightBetweenTangentsMm < -FIT_TOLERANCE_MM) {
      issues.push(
        `Horizontal member span cannot accommodate two 90° mandrel bends (straight tangent run = ${straightBetweenTangentsMm.toFixed(2)} mm < 0).`,
      );
    }
    if (straightVerticalExtensionMm < -FIT_TOLERANCE_MM) {
      issues.push(
        `Hook outer height (${hookHeight.toFixed(2)} mm) is smaller than outer bend radius r_i + Ø (${rOuter.toFixed(2)} mm).`,
      );
    }
    if (hookHeight > availableVerticalEnvelopeMm + FIT_TOLERANCE_MM) {
      issues.push(
        `Hook outer height (${hookHeight.toFixed(2)} mm) exceeds available vertical concrete envelope (${availableVerticalEnvelopeMm.toFixed(2)} mm) between bottom and top covers.`,
      );
    }
  }

  const fitsHorizontally =
    outerHorizontalWidthMm > FIT_TOLERANCE_MM &&
    straightBetweenTangentsMm >= -FIT_TOLERANCE_MM;
  const fitsVertically =
    availableVerticalEnvelopeMm + FIT_TOLERANCE_MM >= d &&
    (hookHeight <= LINEAR_EPSILON_MM ||
      (straightVerticalExtensionMm >= -FIT_TOLERANCE_MM &&
        hookHeight <= availableVerticalEnvelopeMm + FIT_TOLERANCE_MM));

  return Object.freeze({
    fitsHorizontally,
    fitsVertically,
    fitsAll: fitsHorizontally && fitsVertically && issues.length === 0,
    outerHorizontalWidthMm,
    centerlineBendRadiusMm: rCenter,
    outerBendRadiusMm: rOuter,
    straightBetweenTangentsMm,
    availableVerticalEnvelopeMm,
    straightVerticalExtensionMm,
    issues: Object.freeze(issues),
  });
}

export interface BbsLegBendSpec {
  /** Outer-to-outer straight leg lengths $L_1, \dots, L_m$ (`mm`, at least 1 leg). */
  readonly outerLegLengthsMm: readonly number[];
  /**
   * Interior deflection angles $\alpha_1, \dots, \alpha_{m-1}$ (`rad`, length must equal `outerLegLengthsMm.length - 1`).
   * Example: `Math.PI / 2` for a `90°` L-bend or U-bend.
   */
  readonly bendAnglesRad: readonly number[];
  readonly barDiameterMm: number;
  readonly innerMandrelRadiusMm: number;
  readonly method: BbsCutLengthMethod;
}

export interface BbsCutLengthBreakdown {
  readonly method: BbsCutLengthMethod;
  readonly outerLegSumMm: number;
  readonly totalTangentSetbackMm: number;
  readonly totalBendArcLengthMm: number;
  readonly totalBendDeductionMm: number;
  readonly exactCutLengthMm: number;
  readonly straightTangentRunsMm: readonly number[];
}

/**
 * Computes deterministic reinforcement cut length using either:
 * - `'mandrel-centerline-arc'` (`ES ISO 3766` / `CES 149` exact neutral-axis arc around $r_i$), or
 * - `'bend-deduction-2d'` (Ethiopian site `2Ø` per `90°` bend rule-of-thumb)
 * per `ADR-0005`. Validates that every straight run between adjacent bend tangents is non-negative.
 */
export function computeBarCutLengthMm(spec: BbsLegBendSpec): BbsCutLengthBreakdown {
  if (spec.outerLegLengthsMm.length === 0) {
    throw new RangeError('outerLegLengthsMm must contain at least one leg.');
  }
  if (spec.bendAnglesRad.length !== spec.outerLegLengthsMm.length - 1) {
    throw new RangeError(
      `bendAnglesRad length (${spec.bendAnglesRad.length}) must equal outerLegLengthsMm.length - 1 (${spec.outerLegLengthsMm.length - 1}).`,
    );
  }

  const d = assertPositiveNumber(spec.barDiameterMm, 'barDiameterMm');
  const rInner = assertPositiveNumber(spec.innerMandrelRadiusMm, 'innerMandrelRadiusMm');
  const rOuter = rInner + d;
  const rCenter = rInner + d / 2;

  const legs = spec.outerLegLengthsMm.map((len, idx) =>
    assertPositiveNumber(len, `outerLegLengthsMm[${idx}]`),
  );
  const angles = spec.bendAnglesRad.map((ang, idx) => {
    const checked = assertPositiveNumber(ang, `bendAnglesRad[${idx}]`);
    if (checked >= Math.PI - ANGULAR_EPSILON_RAD) {
      throw new RangeError(
        `bendAnglesRad[${idx}] must be strictly in (0, π); received ${checked} rad.`,
      );
    }
    return checked;
  });

  const outerLegSumMm = legs.reduce((acc, v) => acc + v, 0);

  // Compute physical tangent setbacks on every leg regardless of mode to guarantee physical bendability
  const bendTangentPerSide = angles.map((alpha) => rOuter * Math.tan(alpha / 2));
  const straightTangentRunsMm = legs.map((legLen, idx) => {
    const leftSetback = idx > 0 ? bendTangentPerSide[idx - 1]! : 0;
    const rightSetback = idx < bendTangentPerSide.length ? bendTangentPerSide[idx]! : 0;
    const straightRun = legLen - leftSetback - rightSetback;
    if (straightRun < -FIT_TOLERANCE_MM) {
      throw new RangeError(
        `Leg ${idx} (${legLen} mm) is too short for adjacent mandrel tangent setbacks (${(leftSetback + rightSetback).toFixed(3)} mm).`,
      );
    }
    return Math.max(0, straightRun);
  });

  const totalTangentSetbackMm = bendTangentPerSide.reduce((acc, t) => acc + 2 * t, 0);
  const totalBendArcLengthMm = angles.reduce((acc, alpha) => acc + rCenter * alpha, 0);

  if (spec.method === 'mandrel-centerline-arc') {
    const exactCutLengthMm =
      outerLegSumMm - totalTangentSetbackMm + totalBendArcLengthMm;
    return Object.freeze({
      method: spec.method,
      outerLegSumMm,
      totalTangentSetbackMm,
      totalBendArcLengthMm,
      totalBendDeductionMm: totalTangentSetbackMm - totalBendArcLengthMm,
      exactCutLengthMm,
      straightTangentRunsMm: Object.freeze(straightTangentRunsMm),
    });
  }

  if (spec.method === 'bend-deduction-2d') {
    let totalBendDeductionMm = 0;
    for (let i = 0; i < angles.length; i += 1) {
      const alpha = angles[i]!;
      if (alpha > Math.PI / 2 + 1e-6) {
        throw new RangeError(
          `bend-deduction-2d only supports bend angles <= 90° (π/2 rad); bend ${i} is ${fromCanonicalRadians(alpha, 'deg').toFixed(2)}°. Use 'mandrel-centerline-arc' for acute/hook bends > 90°.`,
        );
      }
      totalBendDeductionMm += 2 * d * (alpha / (Math.PI / 2));
    }
    const exactCutLengthMm = outerLegSumMm - totalBendDeductionMm;
    if (exactCutLengthMm <= 0) {
      throw new RangeError('Computed cut length under bend-deduction-2d is non-positive.');
    }
    return Object.freeze({
      method: spec.method,
      outerLegSumMm,
      totalTangentSetbackMm,
      totalBendArcLengthMm,
      totalBendDeductionMm,
      exactCutLengthMm,
      straightTangentRunsMm: Object.freeze(straightTangentRunsMm),
    });
  }

  throw new RangeError(`Unsupported BbsCutLengthMethod: ${String(spec.method)}`);
}

/**
 * Computes a reversal- and rigid-motion-invariant canonical bar shape signature (`ADR-0004`, adapted from `BIMCraft` `Shape::key()`).
 * Two 3D outer-corner centerline polylines with identical bar diameter, mandrel diameter, leg lengths, bend angles,
 * and relative torsion angles produce the exact same string key regardless of orientation in space or start/end reversal.
 */
export function computeCanonicalBarShapeKey(params: {
  readonly outerCornerVerticesMm: readonly Point3D[];
  readonly barDiameterMm: number;
  readonly innerMandrelRadiusMm: number;
}): string {
  const pts = params.outerCornerVerticesMm;
  if (pts.length < 2) {
    throw new RangeError('Bar polyline must contain at least 2 vertices.');
  }
  const d = roundToStep(
    assertPositiveNumber(params.barDiameterMm, 'barDiameterMm'),
    BAR_KEY_QUANTIZATION_MM,
  );
  const rInner = roundToStep(
    assertPositiveNumber(params.innerMandrelRadiusMm, 'innerMandrelRadiusMm'),
    BAR_KEY_QUANTIZATION_MM,
  );

  function encodeTraversal(orderedPts: readonly Point3D[]): string {
    const dirs: Vector3D[] = [];
    const lengths: number[] = [];
    for (let i = 0; i < orderedPts.length - 1; i += 1) {
      const seg = sub3(orderedPts[i + 1]!, orderedPts[i]!);
      const len = norm3(seg);
      if (len <= LINEAR_EPSILON_MM) {
        throw new RangeError(`Zero-length bar segment at index ${i}.`);
      }
      lengths.push(roundToStep(len, BAR_KEY_QUANTIZATION_MM));
      dirs.push(scale3(seg, 1 / len));
    }

    const bendAnglesDeg: number[] = [];
    const normals: (Vector3D | null)[] = [];
    for (let i = 0; i < dirs.length - 1; i += 1) {
      const d1 = dirs[i]!;
      const d2 = dirs[i + 1]!;
      const clampedDot = Math.max(-1, Math.min(1, dot3(d1, d2)));
      const alphaDeg = roundToStep(
        fromCanonicalRadians(Math.acos(clampedDot), 'deg'),
        BAR_KEY_ANGLE_QUANTIZATION_DEG,
      );
      bendAnglesDeg.push(alphaDeg);
      const c = cross3(d1, d2);
      const cLen = norm3(c);
      normals.push(cLen > 1e-7 ? scale3(c, 1 / cLen) : null);
    }

    // Signed dihedral torsion angles between consecutive bend planes distinguish Z-bars from U-bars in 3D
    const torsionsDeg: number[] = [];
    for (let i = 0; i < normals.length - 1; i += 1) {
      const n1 = normals[i];
      const n2 = normals[i + 1];
      if (!n1 || !n2) {
        torsionsDeg.push(0);
      } else {
        const axis = dirs[i + 1]!;
        const cosPhi = Math.max(-1, Math.min(1, dot3(n1, n2)));
        const sinPhi = dot3(cross3(n1, n2), axis);
        let phiDeg = fromCanonicalRadians(Math.atan2(sinPhi, cosPhi), 'deg');
        // Quantize signed torsion cleanly so +0/-0 and +180/-180 match across forward/reversed traversal
        if (Math.abs(Math.abs(phiDeg) - 180) <= BAR_KEY_ANGLE_QUANTIZATION_DEG) {
          phiDeg = 180;
        } else if (Math.abs(phiDeg) <= BAR_KEY_ANGLE_QUANTIZATION_DEG / 2) {
          phiDeg = 0;
        }
        torsionsDeg.push(roundToStep(phiDeg, BAR_KEY_ANGLE_QUANTIZATION_DEG));
      }
    }

    const lenPart = lengths.map((v) => v.toFixed(1)).join(',');
    const angPart = bendAnglesDeg.map((v) => v.toFixed(1)).join(',');
    const torPart = torsionsDeg.map((v) => v.toFixed(1)).join(',');
    return `L[${lenPart}]|A[${angPart}]|T[${torPart}]`;
  }

  const forward = encodeTraversal(pts);
  const reversed = encodeTraversal([...pts].reverse());
  const canonicalPath = forward <= reversed ? forward : reversed;
  return `D${d.toFixed(1)}|R${rInner.toFixed(1)}|${canonicalPath}`;
}

export interface RebarGroupCandidate<TId = string> {
  readonly id: TId;
  readonly outerCornerVerticesMm: readonly Point3D[];
  readonly barDiameterMm: number;
  readonly innerMandrelRadiusMm: number;
}

export interface AssignedBarMarkGroup<TId = string> {
  readonly barMark: string;
  readonly barMarkNumber: number;
  readonly shapeKey: string;
  readonly memberIds: readonly TId[];
}

export interface PersistentBarMarkAllocationState {
  /** Existing persisted mapping from `shapeKey` -> `{ barMark, barMarkNumber }`. */
  readonly existingByShapeKey?: ReadonlyMap<
    string,
    { readonly barMark: string; readonly barMarkNumber: number }
  >;
  /** Monotonic high-water mark counter (`>= 1`) so retired/new shapes never renumber existing marks. */
  readonly nextAvailableBarMarkNumber?: number;
  readonly prefix?: string;
  readonly zeroPadDigits?: number;
}

export interface PersistentBarMarkAllocationResult<TId = string> {
  readonly groups: readonly AssignedBarMarkGroup<TId>[];
  readonly updatedRegistryByShapeKey: ReadonlyMap<
    string,
    { readonly barMark: string; readonly barMarkNumber: number }
  >;
  readonly nextAvailableBarMarkNumber: number;
}

/**
 * Allocates persistent, edit-stable bar marks (`ADR-0005` §3).
 * Existing shapes keep their previously persisted `barMark` regardless of candidate ordering or newly introduced shapes;
 * new shapes receive monotonically increasing marks starting from `nextAvailableBarMarkNumber`.
 */
export function allocatePersistentBarMarks<TId = string>(
  candidates: readonly RebarGroupCandidate<TId>[],
  state?: PersistentBarMarkAllocationState,
): PersistentBarMarkAllocationResult<TId> {
  const prefix = state?.prefix ?? '';
  const padDigits = state?.zeroPadDigits ?? 2;
  const registry = new Map<string, { readonly barMark: string; readonly barMarkNumber: number }>(
    state?.existingByShapeKey ? [...state.existingByShapeKey.entries()] : [],
  );

  let maxExistingNum = 0;
  for (const entry of registry.values()) {
    if (entry.barMarkNumber > maxExistingNum) {
      maxExistingNum = entry.barMarkNumber;
    }
  }
  let nextNumber = Math.max(state?.nextAvailableBarMarkNumber ?? 1, maxExistingNum + 1);
  const usedMarks = new Set<string>([...registry.values()].map((e) => e.barMark));

  const groupedMembers = new Map<string, TId[]>();
  for (const item of candidates) {
    const key = computeCanonicalBarShapeKey(item);
    const bucket = groupedMembers.get(key);
    if (bucket) {
      bucket.push(item.id);
    } else {
      groupedMembers.set(key, [item.id]);
    }
  }

  const groups: AssignedBarMarkGroup<TId>[] = [];
  for (const [shapeKey, memberIds] of groupedMembers.entries()) {
    let assigned = registry.get(shapeKey);
    if (!assigned) {
      let candidateMark: string;
      let candidateNumber = nextNumber;
      do {
        const numericLabel =
          padDigits > 0
            ? String(candidateNumber).padStart(padDigits, '0')
            : String(candidateNumber);
        candidateMark = `${prefix}${numericLabel}`;
        candidateNumber += 1;
      } while (usedMarks.has(candidateMark));

      const committedNumber = candidateNumber - 1;
      nextNumber = candidateNumber;
      usedMarks.add(candidateMark);
      assigned = Object.freeze({ barMark: candidateMark, barMarkNumber: committedNumber });
      registry.set(shapeKey, assigned);
    }

    groups.push(
      Object.freeze({
        barMark: assigned.barMark,
        barMarkNumber: assigned.barMarkNumber,
        shapeKey,
        memberIds: Object.freeze([...memberIds]),
      }),
    );
  }

  // Sort returned groups by barMarkNumber so schedules render in stable mark order (`01`, `02`, ...)
  groups.sort((a, b) => a.barMarkNumber - b.barMarkNumber);

  return Object.freeze({
    groups: Object.freeze(groups),
    updatedRegistryByShapeKey: registry,
    nextAvailableBarMarkNumber: nextNumber,
  });
}

/**
 * Deterministically deduplicates physical bar shapes into sequential marks (`01`, `02`, ... or `N1`, `N2`, ...)
 * when no prior persistent bar-mark registry exists. For stateful project edits, use `allocatePersistentBarMarks()`.
 */
export function assignDeterministicBarMarks<TId = string>(
  candidates: readonly RebarGroupCandidate<TId>[],
  options?: { readonly prefix?: string; readonly zeroPadDigits?: number },
): readonly AssignedBarMarkGroup<TId>[] {
  return allocatePersistentBarMarks(candidates, options).groups;
}

/**
 * Builds a filleted 3D centerline path by replacing sharp interior corners of a centerline corner polyline
 * with circular mandrel arcs of centerline radius `r_c = r_i + Ø/2`.
 */
export function sampleFilletedBarCenterline3D(params: {
  readonly centerlineCornerVerticesMm: readonly Point3D[];
  readonly barDiameterMm: number;
  readonly innerMandrelRadiusMm: number;
  readonly arcSegmentsPer90Deg?: number;
}): readonly Point3D[] {
  const corners = params.centerlineCornerVerticesMm;
  if (corners.length < 2) {
    throw new RangeError('centerlineCornerVerticesMm must contain at least 2 points.');
  }
  const d = assertPositiveNumber(params.barDiameterMm, 'barDiameterMm');
  const rInner = assertPositiveNumber(params.innerMandrelRadiusMm, 'innerMandrelRadiusMm');
  const rCenter = rInner + d / 2;
  const segsPer90 = params.arcSegmentsPer90Deg ?? 6;
  if (!Number.isInteger(segsPer90) || segsPer90 < 2) {
    throw new RangeError('arcSegmentsPer90Deg must be an integer >= 2.');
  }

  if (corners.length === 2) {
    return Object.freeze([point3(corners[0]!.x, corners[0]!.y, corners[0]!.z), point3(corners[1]!.x, corners[1]!.y, corners[1]!.z)]);
  }

  const sampled: Point3D[] = [point3(corners[0]!.x, corners[0]!.y, corners[0]!.z)];

  for (let i = 1; i < corners.length - 1; i += 1) {
    const prev = corners[i - 1]!;
    const curr = corners[i]!;
    const next = corners[i + 1]!;

    const inVec = sub3(curr, prev);
    const outVec = sub3(next, curr);
    const inLen = norm3(inVec);
    const outLen = norm3(outVec);
    if (inLen <= LINEAR_EPSILON_MM || outLen <= LINEAR_EPSILON_MM) {
      throw new RangeError(`Zero-length segment adjacent to corner ${i}.`);
    }

    const uIn = scale3(inVec, 1 / inLen);
    const uOut = scale3(outVec, 1 / outLen);
    const cosAlpha = Math.max(-1, Math.min(1, dot3(uIn, uOut)));
    const alpha = Math.acos(cosAlpha);

    if (alpha <= 1e-5) {
      sampled.push(point3(curr.x, curr.y, curr.z));
      continue;
    }
    if (alpha >= Math.PI - 1e-5) {
      throw new RangeError(`180° hairpin fold at single vertex ${i} requires two vertices.`);
    }

    const tangentOffset = rCenter * Math.tan(alpha / 2);
    if (tangentOffset > inLen + FIT_TOLERANCE_MM || tangentOffset > outLen + FIT_TOLERANCE_MM) {
      throw new RangeError(
        `Segment adjacent to corner ${i} cannot fit centerline bend tangent setback (${tangentOffset.toFixed(3)} mm).`,
      );
    }

    const pStart = add3(curr, scale3(uIn, -tangentOffset));
    const pEnd = add3(curr, scale3(uOut, tangentOffset));

    // Unit bisector pointing from corner toward arc center
    const bisectorRaw = sub3(uOut, uIn);
    const bisector = normalize3(bisectorRaw, 'bend bisector');
    const centerDist = rCenter / Math.cos(alpha / 2);
    const arcCenter = add3(curr, scale3(bisector, centerDist));

    const radialStart = sub3(pStart, arcCenter); // length rCenter
    const planeNormal = normalize3(cross3(radialStart, uIn), 'bend plane normal');
    // Tangent along arc at pStart is uIn; radialStart ⟂ uIn
    const steps = Math.max(2, Math.ceil((alpha / (Math.PI / 2)) * segsPer90));
    for (let s = 0; s <= steps; s += 1) {
      const theta = (alpha * s) / steps;
      // Rotate radialStart toward uIn by theta in bend plane (note cross(planeNormal, radialStart) aligns with -uIn or +uIn; use explicit orthonormal basis e1 = radialStart/rCenter, e2 = uIn)
      const pt = add3(
        arcCenter,
        add3(scale3(radialStart, Math.cos(theta)), scale3(uIn, rCenter * Math.sin(theta))),
      );
      void planeNormal;
      if (pointsNearlyEqual3(sampled[sampled.length - 1]!, pt, 1e-5)) {
        continue;
      }
      sampled.push(pt);
    }
    // Guarantee exact tangent exit point
    if (!pointsNearlyEqual3(sampled[sampled.length - 1]!, pEnd, 1e-5)) {
      sampled.push(pEnd);
    }
  }

  const last = corners[corners.length - 1]!;
  if (!pointsNearlyEqual3(sampled[sampled.length - 1]!, last, 1e-5)) {
    sampled.push(point3(last.x, last.y, last.z));
  }

  return Object.freeze(sampled);
}

export interface RebarTubeMeshBuffers {
  /** Interleaved `xyz` positions in canonical `mm` (`length = vertexCount * 3`). */
  readonly positions: Float32Array;
  /** Interleaved `xyz` unit normals (`length = vertexCount * 3`). */
  readonly normals: Float32Array;
  /** Triangle vertex indices (`length = triangleCount * 3`). */
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

/**
 * Generates a closed, twist-minimized (parallel-transport) 3D cylindrical tube mesh
 * along a sampled rebar centerline polyline (`ADR-0004`, adapted from `BIMCraft`), ready for `THREE.BufferGeometry`.
 */
export function buildRebarTubeMesh(params: {
  readonly centerlinePointsMm: readonly Point3D[];
  readonly barDiameterMm: number;
  readonly radialSegments?: number;
  readonly capEnds?: boolean;
}): RebarTubeMeshBuffers {
  const pts = params.centerlinePointsMm;
  if (pts.length < 2) {
    throw new RangeError('centerlinePointsMm must have at least 2 points.');
  }
  const radius = assertPositiveNumber(params.barDiameterMm, 'barDiameterMm') / 2;
  const radialSegments = params.radialSegments ?? 8;
  if (!Number.isInteger(radialSegments) || radialSegments < 3) {
    throw new RangeError('radialSegments must be an integer >= 3.');
  }
  const capEnds = params.capEnds ?? true;

  // Deduplicate near-coincident consecutive points
  const cleanPts: Point3D[] = [pts[0]!];
  for (let i = 1; i < pts.length; i += 1) {
    if (!pointsNearlyEqual3(cleanPts[cleanPts.length - 1]!, pts[i]!, 1e-5)) {
      cleanPts.push(pts[i]!);
    }
  }
  if (cleanPts.length < 2) {
    throw new RangeError('All centerline points are coincident.');
  }

  // Compute vertex tangents
  const tangents: Vector3D[] = [];
  for (let i = 0; i < cleanPts.length; i += 1) {
    if (i === 0) {
      tangents.push(normalize3(sub3(cleanPts[1]!, cleanPts[0]!), 'start tangent'));
    } else if (i === cleanPts.length - 1) {
      tangents.push(
        normalize3(sub3(cleanPts[i]!, cleanPts[i - 1]!), 'end tangent'),
      );
    } else {
      const tPrev = normalize3(sub3(cleanPts[i]!, cleanPts[i - 1]!), 'prev tangent');
      const tNext = normalize3(sub3(cleanPts[i + 1]!, cleanPts[i]!), 'next tangent');
      const sum = add3(tPrev, tNext);
      tangents.push(norm3(sum) > 1e-6 ? normalize3(sum, 'avg tangent') : tNext);
    }
  }

  // Initial normal perpendicular to tangents[0]
  const t0 = tangents[0]!;
  const seed = Math.abs(t0.z) < 0.9 ? point3(0, 0, 1) : point3(1, 0, 0);
  let normal = normalize3(cross3(seed, t0), 'initial normal');

  const posList: number[] = [];
  const normList: number[] = [];
  const idxList: number[] = [];

  for (let i = 0; i < cleanPts.length; i += 1) {
    const t = tangents[i]!;
    if (i > 0) {
      // Parallel transport previous normal onto plane perpendicular to current tangent `t`
      const projected = sub3(normal, scale3(t, dot3(normal, t)));
      if (norm3(projected) > 1e-6) {
        normal = normalize3(projected, 'transported normal');
      }
    }
    const binormal = normalize3(cross3(t, normal), 'binormal');
    const center = cleanPts[i]!;

    for (let r = 0; r < radialSegments; r += 1) {
      const phi = (2 * Math.PI * r) / radialSegments;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);
      const unitN = add3(scale3(normal, cosP), scale3(binormal, sinP));
      const vPos = add3(center, scale3(unitN, radius));
      posList.push(vPos.x, vPos.y, vPos.z);
      normList.push(unitN.x, unitN.y, unitN.z);
    }
  }

  // Connect ring i to ring i+1
  for (let i = 0; i < cleanPts.length - 1; i += 1) {
    const ringA = i * radialSegments;
    const ringB = (i + 1) * radialSegments;
    for (let r = 0; r < radialSegments; r += 1) {
      const rNext = (r + 1) % radialSegments;
      const a0 = ringA + r;
      const a1 = ringA + rNext;
      const b0 = ringB + r;
      const b1 = ringB + rNext;
      idxList.push(a0, b0, b1);
      idxList.push(a0, b1, a1);
    }
  }

  if (capEnds) {
    // Start cap (normal -t0)
    const startCenterIndex = posList.length / 3;
    const pStart = cleanPts[0]!;
    const nStart = scale3(tangents[0]!, -1);
    posList.push(pStart.x, pStart.y, pStart.z);
    normList.push(nStart.x, nStart.y, nStart.z);

    // Duplicate start ring vertices with flat cap normals
    const startCapRingOffset = posList.length / 3;
    for (let r = 0; r < radialSegments; r += 1) {
      const baseIdx = r * 3;
      posList.push(posList[baseIdx]!, posList[baseIdx + 1]!, posList[baseIdx + 2]!);
      normList.push(nStart.x, nStart.y, nStart.z);
    }
    for (let r = 0; r < radialSegments; r += 1) {
      const rNext = (r + 1) % radialSegments;
      idxList.push(startCenterIndex, startCapRingOffset + rNext, startCapRingOffset + r);
    }

    // End cap (normal +tLast)
    const endCenterIndex = posList.length / 3;
    const lastRingIdx = cleanPts.length - 1;
    const pEnd = cleanPts[lastRingIdx]!;
    const nEnd = tangents[lastRingIdx]!;
    posList.push(pEnd.x, pEnd.y, pEnd.z);
    normList.push(nEnd.x, nEnd.y, nEnd.z);

    const endCapRingOffset = posList.length / 3;
    for (let r = 0; r < radialSegments; r += 1) {
      const baseIdx = (lastRingIdx * radialSegments + r) * 3;
      posList.push(posList[baseIdx]!, posList[baseIdx + 1]!, posList[baseIdx + 2]!);
      normList.push(nEnd.x, nEnd.y, nEnd.z);
    }
    for (let r = 0; r < radialSegments; r += 1) {
      const rNext = (r + 1) % radialSegments;
      idxList.push(endCenterIndex, endCapRingOffset + r, endCapRingOffset + rNext);
    }
  }

  const positions = new Float32Array(posList);
  const normals = new Float32Array(normList);
  const indices = new Uint32Array(idxList);

  return Object.freeze({
    positions,
    normals,
    indices,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  });
}
