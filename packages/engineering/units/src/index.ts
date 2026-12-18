/**
 * Dimensionally typed canonical engineering unit system, separated computational vs. fabrication tolerances,
 * separated Ethiopian rebar physical geometry / steel grades / EC2 Table 8.1N mandrel provisions,
 * and configurable UnitAndDraftingPreferences (`ADR-0002`, `ADR-0005`).
 *
 * Pure engineering foundation package: zero React, Electron, SQLite, or CAD runtime dependencies.
 */

declare const QUANTITY_BRAND: unique symbol;

/** Nominal compile-time dimensional brand (`Quantity<Dimension>`). */
export type Quantity<Dimension extends string> = number & {
  readonly [QUANTITY_BRAND]: Dimension;
};

export type LengthMm = Quantity<'LengthMm'>;
export type AreaMm2 = Quantity<'AreaMm2'>;
export type VolumeMm3 = Quantity<'VolumeMm3'>;
export type AngleRad = Quantity<'AngleRad'>;
export type MassKg = Quantity<'MassKg'>;
export type ForceN = Quantity<'ForceN'>;
export type MomentNmm = Quantity<'MomentNmm'>;
export type StressMPa = Quantity<'StressMPa'>;
export type LineLoadNPerMm = Quantity<'LineLoadNPerMm'>;
export type DensityKgPerMm3 = Quantity<'DensityKgPerMm3'>;
export type UnitWeightNPerMm3 = Quantity<'UnitWeightNPerMm3'>;

export const CANONICAL_LENGTH_UNIT = 'mm' as const;
export const CANONICAL_AREA_UNIT = 'mm2' as const;
export const CANONICAL_VOLUME_UNIT = 'mm3' as const;
export const CANONICAL_ANGLE_UNIT = 'rad' as const;
export const CANONICAL_MASS_UNIT = 'kg' as const;
export const CANONICAL_FORCE_UNIT = 'N' as const;
export const CANONICAL_MOMENT_UNIT = 'N*mm' as const;
export const CANONICAL_STRESS_UNIT = 'MPa' as const;
export const CANONICAL_LINE_LOAD_UNIT = 'N/mm' as const;
export const CANONICAL_DENSITY_UNIT = 'kg/mm3' as const;
export const CANONICAL_UNIT_WEIGHT_UNIT = 'N/mm3' as const;

export const CANONICAL_UNIT_MANIFEST = Object.freeze({
  length: CANONICAL_LENGTH_UNIT,
  area: CANONICAL_AREA_UNIT,
  volume: CANONICAL_VOLUME_UNIT,
  angle: CANONICAL_ANGLE_UNIT,
  mass: CANONICAL_MASS_UNIT,
  force: CANONICAL_FORCE_UNIT,
  moment: CANONICAL_MOMENT_UNIT,
  stress: CANONICAL_STRESS_UNIT,
  lineLoad: CANONICAL_LINE_LOAD_UNIT,
  density: CANONICAL_DENSITY_UNIT,
  unitWeight: CANONICAL_UNIT_WEIGHT_UNIT,
});

// ============================================================================
// 1. COMPUTATIONAL FLOATING-POINT TOLERANCES (NEVER CONFLATE WITH SHOP TOLERANCES)
// ============================================================================

/** Computational IEEE-754 point equality, colinearity, and zero-length vector guard (`1e-6 mm`). */
export const COMPUTATIONAL_LINEAR_EPSILON_MM = 1e-6;
/** Backward-compatible alias for computational linear epsilon (`1e-6 mm`). */
export const LINEAR_EPSILON_MM = COMPUTATIONAL_LINEAR_EPSILON_MM;

/** Computational floating-point inequality guard (`required <= available + 1e-4 mm`). */
export const COMPUTATIONAL_FIT_TOLERANCE_MM = 1e-4;
/** Backward-compatible alias for computational fit tolerance (`1e-4 mm`). */
export const FIT_TOLERANCE_MM = COMPUTATIONAL_FIT_TOLERANCE_MM;

/** Computational angular orthogonality / parallelism / bend classification tolerance (`1e-9 rad`). */
export const COMPUTATIONAL_ANGULAR_EPSILON_RAD = 1e-9;
/** Backward-compatible alias for computational angular epsilon (`1e-9 rad`). */
export const ANGULAR_EPSILON_RAD = COMPUTATIONAL_ANGULAR_EPSILON_RAD;

/** Canonical geometric bar-shape signature quantization (`0.1 mm` and `0.1 deg`). */
export const BAR_KEY_QUANTIZATION_MM = 0.1;
export const BAR_KEY_ANGLE_QUANTIZATION_DEG = 0.1;

// ============================================================================
// 2. PHYSICAL CONSTANTS & DISPLAY UNIT DEFINITIONS
// ============================================================================

/** Standard mass density of carbon reinforcing steel (`7850 kg/m³` = `7.85e-6 kg/mm³`). */
export const STEEL_DENSITY_KG_PER_M3 = 7850;
export const STEEL_DENSITY_KG_PER_MM3 = 7.85e-6 as DensityKgPerMm3;

export type LengthUnit = 'mm' | 'cm' | 'm';
export type AreaDisplayUnit = 'mm2' | 'cm2' | 'm2';
export type RebarSpacingUnit = 'mm' | 'cm';
export type VolumeDisplayUnit = 'm3' | 'cm3' | 'mm3';
export type AngleUnit = 'rad' | 'deg';
export type MassUnit = 'kg' | 'quintal' | 'ton';
export type ForceDisplayUnit = 'N' | 'kN' | 'MN';
export type MomentDisplayUnit = 'N*mm' | 'N*m' | 'kN*m';
export type StressDisplayUnit = 'kPa' | 'MPa' | 'GPa';
export type LineLoadDisplayUnit = 'N/mm' | 'kN/m';
export type DensityDisplayUnit = 'kg/mm3' | 'kg/m3';
export type UnitWeightDisplayUnit = 'N/mm3' | 'kN/m3';

export type DrawingSheetSize = 'A4' | 'A3' | 'A2' | 'A1' | 'A0';
export type RebarCalloutStyle =
  | 'diameter-at-spacing'
  | 'count-diameter-spacing'
  | 'mark-diameter-spacing';
export type ConcreteGradeLabelStyle = 'ethiopian-c-prefix' | 'eurocode-cylinder-cube';
export type BbsCutLengthMethod = 'mandrel-centerline-arc' | 'bend-deduction-2d';
export type UnitPresetId = 'ethiopian-mm-standard' | 'ethiopian-cm-plan-hybrid' | 'si-meters';

/** AutoCAD DXF `$INSUNITS` integer codes corresponding to `LengthUnit`. */
export const DXF_INSUNITS_CODE: Readonly<Record<LengthUnit, 4 | 5 | 6>> = Object.freeze({
  mm: 4,
  cm: 5,
  m: 6,
});

const LENGTH_TO_MM_FACTOR: Readonly<Record<LengthUnit, number>> = Object.freeze({
  mm: 1,
  cm: 10,
  m: 1000,
});

const AREA_TO_MM2_FACTOR: Readonly<Record<AreaDisplayUnit, number>> = Object.freeze({
  mm2: 1,
  cm2: 100,
  m2: 1_000_000,
});

const VOLUME_TO_MM3_FACTOR: Readonly<Record<VolumeDisplayUnit, number>> = Object.freeze({
  mm3: 1,
  cm3: 1_000,
  m3: 1_000_000_000,
});

const MASS_TO_KG_FACTOR: Readonly<Record<MassUnit, number>> = Object.freeze({
  kg: 1,
  quintal: 100,
  ton: 1000,
});

const FORCE_TO_N_FACTOR: Readonly<Record<ForceDisplayUnit, number>> = Object.freeze({
  N: 1,
  kN: 1_000,
  MN: 1_000_000,
});

const MOMENT_TO_NMM_FACTOR: Readonly<Record<MomentDisplayUnit, number>> = Object.freeze({
  'N*mm': 1,
  'N*m': 1_000,
  'kN*m': 1_000_000,
});

const STRESS_TO_MPA_FACTOR: Readonly<Record<StressDisplayUnit, number>> = Object.freeze({
  kPa: 1e-3,
  MPa: 1,
  GPa: 1_000,
});

const LINE_LOAD_TO_N_PER_MM_FACTOR: Readonly<Record<LineLoadDisplayUnit, number>> = Object.freeze({
  'N/mm': 1,
  'kN/m': 1, // Exact identity: 1000 N / 1000 mm = 1 N/mm
});

const DENSITY_TO_KG_PER_MM3_FACTOR: Readonly<Record<DensityDisplayUnit, number>> = Object.freeze({
  'kg/mm3': 1,
  'kg/m3': 1e-9,
});

const UNIT_WEIGHT_TO_N_PER_MM3_FACTOR: Readonly<Record<UnitWeightDisplayUnit, number>> =
  Object.freeze({
    'N/mm3': 1,
    'kN/m3': 1e-6, // 1000 N / 1e9 mm³ = 1e-6 N/mm³
  });

// ============================================================================
// 3. NUMERIC VALIDATION & DIMENSIONALLY BRANDED CONSTRUCTORS
// ============================================================================

export function assertFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return value;
}

export function assertPositiveNumber(value: unknown, label: string): number {
  const checked = assertFiniteNumber(value, label);
  if (checked <= 0) {
    throw new RangeError(`${label} must be strictly positive (> 0); received ${checked}.`);
  }
  return checked;
}

export function assertNonNegativeNumber(value: unknown, label: string): number {
  const checked = assertFiniteNumber(value, label);
  if (checked < 0) {
    throw new RangeError(`${label} must be non-negative (>= 0); received ${checked}.`);
  }
  return checked;
}

export function lengthMm(value: number): LengthMm {
  return assertFiniteNumber(value, 'lengthMm') as LengthMm;
}

export function areaMm2(value: number): AreaMm2 {
  return assertFiniteNumber(value, 'areaMm2') as AreaMm2;
}

export function volumeMm3(value: number): VolumeMm3 {
  return assertFiniteNumber(value, 'volumeMm3') as VolumeMm3;
}

export function angleRad(value: number): AngleRad {
  return assertFiniteNumber(value, 'angleRad') as AngleRad;
}

export function massKg(value: number): MassKg {
  return assertFiniteNumber(value, 'massKg') as MassKg;
}

export function forceN(value: number): ForceN {
  return assertFiniteNumber(value, 'forceN') as ForceN;
}

export function momentNmm(value: number): MomentNmm {
  return assertFiniteNumber(value, 'momentNmm') as MomentNmm;
}

export function stressMPa(value: number): StressMPa {
  return assertFiniteNumber(value, 'stressMPa') as StressMPa;
}

export function lineLoadNPerMm(value: number): LineLoadNPerMm {
  return assertFiniteNumber(value, 'lineLoadNPerMm') as LineLoadNPerMm;
}

export function densityKgPerMm3(value: number): DensityKgPerMm3 {
  return assertFiniteNumber(value, 'densityKgPerMm3') as DensityKgPerMm3;
}

export function unitWeightNPerMm3(value: number): UnitWeightNPerMm3 {
  return assertFiniteNumber(value, 'unitWeightNPerMm3') as UnitWeightNPerMm3;
}

/** Coherent dimensional algebra helpers (`mm–N–MPa`). */
export function computeMomentFromForceAndArm(force: ForceN, leverArm: LengthMm): MomentNmm {
  return momentNmm(force * leverArm);
}

export function computeStressFromForceAndArea(force: ForceN, area: AreaMm2): StressMPa {
  assertPositiveNumber(area, 'area');
  // 1 N / 1 mm² === 1 MPa
  return stressMPa(force / area);
}

export function computeForceFromLineLoadAndLength(
  lineLoad: LineLoadNPerMm,
  span: LengthMm,
): ForceN {
  return forceN(lineLoad * span);
}

// ============================================================================
// 4. SEPARATED REBAR PHYSICAL SIZES, STEEL GRADES & EC2 TABLE 8.1N MANDREL RULES
// ============================================================================

/**
 * Nominal bar diameters (`mm`) manufactured or supplied in the Ethiopian market
 * (including ECAE-certified `Ø14` and `Ø24` sizes alongside ISO/EN series diameters).
 *
 * IMPORTANT: Market availability of a diameter does NOT automatically make it valid for
 * every structural member, steel grade, or seismic/welded application; applicability is governed
 * by `ReinforcingSteelGradeSpec` and versioned `RulePack` rules in `@axumatic/engineering-domain`.
 */
export const ETHIOPIAN_REBAR_DIAMETERS_MM = Object.freeze([
  6, 8, 10, 12, 14, 16, 20, 24, 25, 28, 32, 40,
] as const);

export type EthiopianRebarDiameterMm = (typeof ETHIOPIAN_REBAR_DIAMETERS_MM)[number];

/** Pure physical geometry & mass of a nominal circular reinforcing bar (`ADR-0002` §2.1). */
export interface RebarPhysicalSpec {
  readonly diameterMm: EthiopianRebarDiameterMm;
  readonly crossSectionAreaMm2: AreaMm2;
  readonly linearMassKgPerM: number;
  readonly linearMassKgPerMm: number;
  readonly locallyCertifiedInEthiopia: boolean;
  /** True when `diameterMm > 32` (`ES EN 1992-1-1:2015` Clause 8.8 additional rules for large-diameter bars). */
  readonly requiresLargeDiameterDetailingRulesEc2: boolean;
}

/** Backward-compatible combined catalog entry retaining explicit EC2 Table 8.1N non-welded reference fields. */
export interface RebarCatalogEntry extends RebarPhysicalSpec {
  /**
   * Recommended minimum mandrel multiplier for NON-WELDED ribbed bars (`f_yk = 400–600 MPa`)
   * per `ES EN 1992-1-1:2015` (`CES 149:2015`) Clause 8.3(2), Table 8.1N (steel damage limit only;
   * excludes bent welded reinforcement and Clause 8.3(3) concrete bearing failure inside bends).
   */
  readonly ec2Table8_1NNonWeldedMandrelMultiplier: 4 | 7;
  /** Alias preserved for Step 1 callers; prefer `resolveNonWeldedEc2Table8_1NMandrel()` in new code. */
  readonly defaultMandrelMultiplier: 4 | 7;
  readonly defaultInnerMandrelDiameterMm: LengthMm;
  readonly defaultInnerMandrelRadiusMm: LengthMm;
}

const ECAE_COMMON_LOCAL_DIAMETERS = new Set<number>([8, 10, 12, 14, 16, 20, 24, 25, 32]);

function buildRebarEntry(diameterMm: EthiopianRebarDiameterMm): RebarCatalogEntry {
  const area = areaMm2((Math.PI * diameterMm * diameterMm) / 4);
  const linearMassKgPerMm = area * STEEL_DENSITY_KG_PER_MM3;
  const linearMassKgPerM = linearMassKgPerMm * 1000;
  const multiplier: 4 | 7 = diameterMm <= 16 ? 4 : 7;
  const mandrelDia = lengthMm(multiplier * diameterMm);
  const mandrelRad = lengthMm(mandrelDia / 2);
  return Object.freeze({
    diameterMm,
    crossSectionAreaMm2: area,
    linearMassKgPerM,
    linearMassKgPerMm,
    locallyCertifiedInEthiopia: ECAE_COMMON_LOCAL_DIAMETERS.has(diameterMm),
    requiresLargeDiameterDetailingRulesEc2: diameterMm > 32,
    ec2Table8_1NNonWeldedMandrelMultiplier: multiplier,
    defaultMandrelMultiplier: multiplier,
    defaultInnerMandrelDiameterMm: mandrelDia,
    defaultInnerMandrelRadiusMm: mandrelRad,
  });
}

export const ETHIOPIAN_REBAR_CATALOG: Readonly<
  Record<EthiopianRebarDiameterMm, RebarCatalogEntry>
> = Object.freeze(
  Object.fromEntries(
    ETHIOPIAN_REBAR_DIAMETERS_MM.map((d) => [d, buildRebarEntry(d)]),
  ) as Record<EthiopianRebarDiameterMm, RebarCatalogEntry>,
);

/** Reinforcing steel material grade specification (`CES 101` / `ISO 6935-2` & `ES EN 1992-1-1:2015` §3.2). */
export interface ReinforcingSteelGradeSpec {
  readonly gradeId: string;
  readonly standardReference: string;
  readonly surfaceProfile: 'ribbed' | 'plain';
  readonly characteristicYieldStrengthMPa: StressMPa;
  readonly ductilityClass: 'A' | 'B' | 'C' | 'unspecified';
  readonly weldable: boolean;
  /** `ES EN 1992-1-1:2015` Clause 3.2.2(3)P restricts design/detailing rules to ribbed bars with `f_yk = 400–600 MPa`. */
  readonly withinEc2RibbedDesignScope: boolean;
}

export const ETHIOPIAN_STEEL_GRADES: Readonly<Record<string, ReinforcingSteelGradeSpec>> =
  Object.freeze({
    B400BWR: Object.freeze({
      gradeId: 'B400BWR',
      standardReference: 'CES 101 / ISO 6935-2',
      surfaceProfile: 'ribbed',
      characteristicYieldStrengthMPa: stressMPa(400),
      ductilityClass: 'B',
      weldable: true,
      withinEc2RibbedDesignScope: true,
    }),
    B500BWR: Object.freeze({
      gradeId: 'B500BWR',
      standardReference: 'CES 101 / ISO 6935-2',
      surfaceProfile: 'ribbed',
      characteristicYieldStrengthMPa: stressMPa(500),
      ductilityClass: 'B',
      weldable: true,
      withinEc2RibbedDesignScope: true,
    }),
    B500CWR: Object.freeze({
      gradeId: 'B500CWR',
      standardReference: 'CES 101 / ISO 6935-2',
      surfaceProfile: 'ribbed',
      characteristicYieldStrengthMPa: stressMPa(500),
      ductilityClass: 'C',
      weldable: true,
      withinEc2RibbedDesignScope: true,
    }),
    B300A_PLAIN: Object.freeze({
      gradeId: 'B300A_PLAIN',
      standardReference: 'CES 100 / ISO 6935-1',
      surfaceProfile: 'plain',
      characteristicYieldStrengthMPa: stressMPa(300),
      ductilityClass: 'A',
      weldable: false,
      withinEc2RibbedDesignScope: false,
    }),
  });

export interface MandrelResolutionInput {
  readonly barDiameterMm: number;
  readonly steelGrade?: ReinforcingSteelGradeSpec;
  /** True if the bar has welded cross-bars/splices at or near the bend (`ES EN 1992-1-1:2015` Table 8.1N welded provisions). */
  readonly isBentAfterWelding?: boolean;
}

export interface MandrelResolutionResult {
  readonly minimumMandrelDiameterMm: LengthMm;
  readonly minimumInnerMandrelRadiusMm: LengthMm;
  readonly multiplier: 4 | 7;
  readonly clauseReference: string;
  readonly conditionsAndLimitations: readonly string[];
}

/**
 * Resolves the recommended minimum mandrel diameter strictly under `ES EN 1992-1-1:2015` (`CES 149:2015`)
 * Clause 8.3(2), Table 8.1N for NON-WELDED ribbed bars (`400–600 MPa`).
 * Explicitly rejects welded bent reinforcement or out-of-scope steel grades rather than silently applying `4Ø / 7Ø`.
 */
export function resolveEc2Table8_1NMandrel(
  input: MandrelResolutionInput,
): MandrelResolutionResult {
  const d = assertPositiveNumber(input.barDiameterMm, 'barDiameterMm');
  if (input.isBentAfterWelding) {
    throw new RangeError(
      'ES EN 1992-1-1:2015 Clause 8.3(2) Table 8.1N (4Ø / 7Ø) applies only to non-welded bars; welded reinforcement bent after welding requires explicit welded mandrel provisions (e.g. 5Ø or 20Ø).',
    );
  }
  if (input.steelGrade && !input.steelGrade.withinEc2RibbedDesignScope) {
    throw new RangeError(
      `Steel grade ${input.steelGrade.gradeId} (${input.steelGrade.characteristicYieldStrengthMPa} MPa, ${input.steelGrade.surfaceProfile}) is outside ES EN 1992-1-1:2015 Clause 3.2.2(3)P ribbed 400–600 MPa scope; supply an explicit engineer-approved mandrel diameter.`,
    );
  }

  const multiplier: 4 | 7 = d <= 16 ? 4 : 7;
  const minimumMandrelDiameterMm = lengthMm(multiplier * d);
  const minimumInnerMandrelRadiusMm = lengthMm(minimumMandrelDiameterMm / 2);

  const limitations: string[] = [
    'Minimum mandrel to avoid reinforcement bending damage only (ES EN 1992-1-1:2015 / CES 149:2015 Clause 8.3(2), Table 8.1N).',
    'Concrete bearing failure inside bends (Clause 8.3(3), Expression 8.1) is not verified by Axumatic and must be confirmed by the responsible engineer.',
  ];
  if (d > 32) {
    limitations.push(
      'Bar diameter exceeds 32 mm: ES EN 1992-1-1:2015 Clause 8.8 additional rules for large-diameter bars apply.',
    );
  }

  return Object.freeze({
    minimumMandrelDiameterMm,
    minimumInnerMandrelRadiusMm,
    multiplier,
    clauseReference: 'ES EN 1992-1-1:2015 (CES 149:2015) Clause 8.3(2), Table 8.1N',
    conditionsAndLimitations: Object.freeze(limitations),
  });
}

export function isEthiopianRebarDiameterMm(value: number): value is EthiopianRebarDiameterMm {
  return (ETHIOPIAN_REBAR_DIAMETERS_MM as readonly number[]).includes(value);
}

export function getRebarCatalogEntry(diameterMm: number): RebarCatalogEntry {
  assertPositiveNumber(diameterMm, 'diameterMm');
  if (!isEthiopianRebarDiameterMm(diameterMm)) {
    throw new RangeError(
      `Unsupported rebar diameter ${diameterMm} mm. Supported Ethiopian catalog diameters: ${ETHIOPIAN_REBAR_DIAMETERS_MM.join(', ')} mm.`,
    );
  }
  return ETHIOPIAN_REBAR_CATALOG[diameterMm];
}

/** Exact cross-sectional area (`mm²`) for any positive nominal diameter (`mm`). */
export function computeRebarAreaMm2(diameterMm: number): AreaMm2 {
  const d = assertPositiveNumber(diameterMm, 'diameterMm');
  return areaMm2((Math.PI * d * d) / 4);
}

/** Exact nominal steel linear mass (`kg/m`) based on `7850 kg/m³`. */
export function computeRebarLinearMassKgPerM(diameterMm: number): number {
  return computeRebarAreaMm2(diameterMm) * STEEL_DENSITY_KG_PER_MM3 * 1000;
}

// ============================================================================
// 5. FULL CANONICAL <-> DISPLAY CONVERSIONS ACROSS ALL PHYSICAL DIMENSIONS
// ============================================================================

export function toCanonicalMm(value: number, unit: LengthUnit): LengthMm {
  const checked = assertFiniteNumber(value, 'length value');
  const factor = LENGTH_TO_MM_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported length unit: ${String(unit)}`);
  return lengthMm(checked * factor);
}

export function fromCanonicalMm(valueMm: number, unit: LengthUnit): number {
  const checked = assertFiniteNumber(valueMm, 'valueMm');
  const factor = LENGTH_TO_MM_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported length unit: ${String(unit)}`);
  return checked / factor;
}

export function convertLength(value: number, fromUnit: LengthUnit, toUnit: LengthUnit): number {
  if (fromUnit === toUnit) return assertFiniteNumber(value, 'length value');
  return fromCanonicalMm(toCanonicalMm(value, fromUnit), toUnit);
}

export function toCanonicalAreaMm2(value: number, unit: AreaDisplayUnit): AreaMm2 {
  const checked = assertFiniteNumber(value, 'area value');
  const factor = AREA_TO_MM2_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported area unit: ${String(unit)}`);
  return areaMm2(checked * factor);
}

export function fromCanonicalAreaMm2(valueMm2: number, unit: AreaDisplayUnit): number {
  const checked = assertFiniteNumber(valueMm2, 'valueMm2');
  const factor = AREA_TO_MM2_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported area unit: ${String(unit)}`);
  return checked / factor;
}

export function toCanonicalVolumeMm3(value: number, unit: VolumeDisplayUnit): VolumeMm3 {
  const checked = assertFiniteNumber(value, 'volume value');
  const factor = VOLUME_TO_MM3_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported volume unit: ${String(unit)}`);
  return volumeMm3(checked * factor);
}

export function fromCanonicalVolumeMm3(valueMm3: number, unit: VolumeDisplayUnit): number {
  const checked = assertFiniteNumber(valueMm3, 'valueMm3');
  const factor = VOLUME_TO_MM3_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported volume unit: ${String(unit)}`);
  return checked / factor;
}

export function toCanonicalRadians(value: number, unit: AngleUnit): AngleRad {
  const checked = assertFiniteNumber(value, 'angle value');
  if (unit === 'rad') return angleRad(checked);
  if (unit === 'deg') return angleRad((checked * Math.PI) / 180);
  throw new RangeError(`Unsupported angle unit: ${String(unit)}`);
}

export function fromCanonicalRadians(valueRad: number, unit: AngleUnit): number {
  const checked = assertFiniteNumber(valueRad, 'valueRad');
  if (unit === 'rad') return checked;
  if (unit === 'deg') return (checked * 180) / Math.PI;
  throw new RangeError(`Unsupported angle unit: ${String(unit)}`);
}

export function toCanonicalMassKg(value: number, unit: MassUnit): MassKg {
  const checked = assertFiniteNumber(value, 'mass value');
  const factor = MASS_TO_KG_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported mass unit: ${String(unit)}`);
  return massKg(checked * factor);
}

export function fromCanonicalMassKg(valueKg: number, unit: MassUnit): number {
  const checked = assertFiniteNumber(valueKg, 'valueKg');
  const factor = MASS_TO_KG_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported mass unit: ${String(unit)}`);
  return checked / factor;
}

export function toCanonicalForceN(value: number, unit: ForceDisplayUnit): ForceN {
  const checked = assertFiniteNumber(value, 'force value');
  const factor = FORCE_TO_N_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported force unit: ${String(unit)}`);
  return forceN(checked * factor);
}

export function fromCanonicalForceN(valueN: number, unit: ForceDisplayUnit): number {
  const checked = assertFiniteNumber(valueN, 'valueN');
  const factor = FORCE_TO_N_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported force unit: ${String(unit)}`);
  return checked / factor;
}

export function toCanonicalMomentNmm(value: number, unit: MomentDisplayUnit): MomentNmm {
  const checked = assertFiniteNumber(value, 'moment value');
  const factor = MOMENT_TO_NMM_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported moment unit: ${String(unit)}`);
  return momentNmm(checked * factor);
}

export function fromCanonicalMomentNmm(valueNmm: number, unit: MomentDisplayUnit): number {
  const checked = assertFiniteNumber(valueNmm, 'valueNmm');
  const factor = MOMENT_TO_NMM_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported moment unit: ${String(unit)}`);
  return checked / factor;
}

export function toCanonicalStressMPa(value: number, unit: StressDisplayUnit): StressMPa {
  const checked = assertFiniteNumber(value, 'stress value');
  const factor = STRESS_TO_MPA_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported stress unit: ${String(unit)}`);
  return stressMPa(checked * factor);
}

export function fromCanonicalStressMPa(valueMPa: number, unit: StressDisplayUnit): number {
  const checked = assertFiniteNumber(valueMPa, 'valueMPa');
  const factor = STRESS_TO_MPA_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported stress unit: ${String(unit)}`);
  return checked / factor;
}

export function toCanonicalLineLoadNPerMm(
  value: number,
  unit: LineLoadDisplayUnit,
): LineLoadNPerMm {
  const checked = assertFiniteNumber(value, 'lineLoad value');
  const factor = LINE_LOAD_TO_N_PER_MM_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported line-load unit: ${String(unit)}`);
  return lineLoadNPerMm(checked * factor);
}

export function fromCanonicalLineLoadNPerMm(
  valueNPerMm: number,
  unit: LineLoadDisplayUnit,
): number {
  const checked = assertFiniteNumber(valueNPerMm, 'valueNPerMm');
  const factor = LINE_LOAD_TO_N_PER_MM_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported line-load unit: ${String(unit)}`);
  return checked / factor;
}

export function toCanonicalDensityKgPerMm3(
  value: number,
  unit: DensityDisplayUnit,
): DensityKgPerMm3 {
  const checked = assertFiniteNumber(value, 'density value');
  const factor = DENSITY_TO_KG_PER_MM3_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported density unit: ${String(unit)}`);
  return densityKgPerMm3(checked * factor);
}

export function fromCanonicalDensityKgPerMm3(
  valueKgPerMm3: number,
  unit: DensityDisplayUnit,
): number {
  const checked = assertFiniteNumber(valueKgPerMm3, 'valueKgPerMm3');
  const factor = DENSITY_TO_KG_PER_MM3_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported density unit: ${String(unit)}`);
  return checked / factor;
}

export function toCanonicalUnitWeightNPerMm3(
  value: number,
  unit: UnitWeightDisplayUnit,
): UnitWeightNPerMm3 {
  const checked = assertFiniteNumber(value, 'unitWeight value');
  const factor = UNIT_WEIGHT_TO_N_PER_MM3_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported unit-weight unit: ${String(unit)}`);
  return unitWeightNPerMm3(checked * factor);
}

export function fromCanonicalUnitWeightNPerMm3(
  valueNPerMm3: number,
  unit: UnitWeightDisplayUnit,
): number {
  const checked = assertFiniteNumber(valueNPerMm3, 'valueNPerMm3');
  const factor = UNIT_WEIGHT_TO_N_PER_MM3_FACTOR[unit];
  if (!factor) throw new RangeError(`Unsupported unit-weight unit: ${String(unit)}`);
  return checked / factor;
}

export interface WeightSummaryBreakdown {
  readonly kg: MassKg;
  readonly quintals: number;
  readonly tons: number;
}

/** Computes synchronized `kg`, Ethiopian `Quintal (100 kg)`, and metric `Ton (1000 kg)` summaries. */
export function summarizeMassKg(totalMassKg: number): WeightSummaryBreakdown {
  const kg = massKg(assertNonNegativeNumber(totalMassKg, 'totalMassKg'));
  return Object.freeze({
    kg,
    quintals: fromCanonicalMassKg(kg, 'quintal'),
    tons: fromCanonicalMassKg(kg, 'ton'),
  });
}

export function nearlyEqualMm(
  aMm: number,
  bMm: number,
  toleranceMm: number = COMPUTATIONAL_LINEAR_EPSILON_MM,
): boolean {
  assertFiniteNumber(aMm, 'aMm');
  assertFiniteNumber(bMm, 'bMm');
  const tol = assertNonNegativeNumber(toleranceMm, 'toleranceMm');
  return Math.abs(aMm - bMm) <= tol;
}

export function nearlyEqualRad(
  aRad: number,
  bRad: number,
  toleranceRad: number = COMPUTATIONAL_ANGULAR_EPSILON_RAD,
): boolean {
  assertFiniteNumber(aRad, 'aRad');
  assertFiniteNumber(bRad, 'bRad');
  const tol = assertNonNegativeNumber(toleranceRad, 'toleranceRad');
  return Math.abs(aRad - bRad) <= tol;
}

export function roundToStep(value: number, step: number): number {
  const v = assertFiniteNumber(value, 'value');
  const s = assertPositiveNumber(step, 'step');
  const rounded = Math.round(v / s) * s;
  return Object.is(rounded, -0) ? 0 : Number(rounded.toFixed(10));
}

// ============================================================================
// 6. UNIT & DRAFTING PREFERENCES + SCOPE-SEPARATED FINGERPRINTING
// ============================================================================

export interface UnitAndDraftingPreferences {
  readonly schemaVersion: 1;
  readonly presetId: UnitPresetId | 'custom';
  readonly memberDimensionUnit: LengthUnit;
  readonly elevationAndGridUnit: LengthUnit;
  readonly rebarDiameterUnit: 'mm';
  readonly rebarSpacingUnit: RebarSpacingUnit;
  readonly bbsCutLengthUnit: LengthUnit;
  readonly bbsCutLengthRoundingStepMm: number;
  readonly concreteVolumeUnit: 'm3';
  readonly weightPrimaryUnit: 'kg';
  readonly showWeightInQuintals: boolean;
  readonly showWeightInTons: boolean;
  readonly stockBarLengthMm: number;
  readonly rebarCalloutStyle: RebarCalloutStyle;
  readonly rebarGradePrefix: 'Ø' | 'H' | 'T' | 'Y';
  readonly concreteGradeLabelStyle: ConcreteGradeLabelStyle;
  readonly drawingSheetSize: DrawingSheetSize;
  readonly planScale: number;
  readonly detailScale: number;
  readonly dxfInsertUnits: LengthUnit;
  readonly bbsCutLengthMethod: BbsCutLengthMethod;
}

export const UNIT_AND_DRAFTING_PRESETS: Readonly<
  Record<UnitPresetId, UnitAndDraftingPreferences>
> = Object.freeze({
  'ethiopian-mm-standard': Object.freeze({
    schemaVersion: 1,
    presetId: 'ethiopian-mm-standard',
    memberDimensionUnit: 'mm',
    elevationAndGridUnit: 'm',
    rebarDiameterUnit: 'mm',
    rebarSpacingUnit: 'mm',
    bbsCutLengthUnit: 'mm',
    bbsCutLengthRoundingStepMm: 5,
    concreteVolumeUnit: 'm3',
    weightPrimaryUnit: 'kg',
    showWeightInQuintals: true,
    showWeightInTons: true,
    stockBarLengthMm: 12_000,
    rebarCalloutStyle: 'diameter-at-spacing',
    rebarGradePrefix: 'Ø',
    concreteGradeLabelStyle: 'ethiopian-c-prefix',
    drawingSheetSize: 'A3',
    planScale: 50,
    detailScale: 20,
    dxfInsertUnits: 'mm',
    bbsCutLengthMethod: 'mandrel-centerline-arc',
  }),
  'ethiopian-cm-plan-hybrid': Object.freeze({
    schemaVersion: 1,
    presetId: 'ethiopian-cm-plan-hybrid',
    memberDimensionUnit: 'cm',
    elevationAndGridUnit: 'm',
    rebarDiameterUnit: 'mm',
    rebarSpacingUnit: 'cm',
    bbsCutLengthUnit: 'm',
    bbsCutLengthRoundingStepMm: 10,
    concreteVolumeUnit: 'm3',
    weightPrimaryUnit: 'kg',
    showWeightInQuintals: true,
    showWeightInTons: true,
    stockBarLengthMm: 12_000,
    rebarCalloutStyle: 'count-diameter-spacing',
    rebarGradePrefix: 'Ø',
    concreteGradeLabelStyle: 'ethiopian-c-prefix',
    drawingSheetSize: 'A3',
    planScale: 50,
    detailScale: 25,
    dxfInsertUnits: 'cm',
    bbsCutLengthMethod: 'mandrel-centerline-arc',
  }),
  'si-meters': Object.freeze({
    schemaVersion: 1,
    presetId: 'si-meters',
    memberDimensionUnit: 'm',
    elevationAndGridUnit: 'm',
    rebarDiameterUnit: 'mm',
    rebarSpacingUnit: 'mm',
    bbsCutLengthUnit: 'm',
    bbsCutLengthRoundingStepMm: 5,
    concreteVolumeUnit: 'm3',
    weightPrimaryUnit: 'kg',
    showWeightInQuintals: false,
    showWeightInTons: true,
    stockBarLengthMm: 12_000,
    rebarCalloutStyle: 'mark-diameter-spacing',
    rebarGradePrefix: 'H',
    concreteGradeLabelStyle: 'eurocode-cylinder-cube',
    drawingSheetSize: 'A1',
    planScale: 50,
    detailScale: 20,
    dxfInsertUnits: 'm',
    bbsCutLengthMethod: 'mandrel-centerline-arc',
  }),
});

const VALID_LENGTH_UNITS = new Set<string>(['mm', 'cm', 'm']);
const VALID_SPACING_UNITS = new Set<string>(['mm', 'cm']);
const VALID_SHEET_SIZES = new Set<string>(['A4', 'A3', 'A2', 'A1', 'A0']);
const VALID_CALLOUT_STYLES = new Set<string>([
  'diameter-at-spacing',
  'count-diameter-spacing',
  'mark-diameter-spacing',
]);
const VALID_GRADE_PREFIXES = new Set<string>(['Ø', 'H', 'T', 'Y']);
const VALID_CONCRETE_STYLES = new Set<string>([
  'ethiopian-c-prefix',
  'eurocode-cylinder-cube',
]);
const VALID_BBS_METHODS = new Set<string>(['mandrel-centerline-arc', 'bend-deduction-2d']);
const VALID_PRESET_IDS = new Set<string>([
  'ethiopian-mm-standard',
  'ethiopian-cm-plan-hybrid',
  'si-meters',
  'custom',
]);

/** Validates a complete `UnitAndDraftingPreferences` object without applying silent fallbacks. */
export function validateUnitAndDraftingPreferences(
  input: unknown,
): UnitAndDraftingPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('UnitAndDraftingPreferences must be a non-null plain object.');
  }
  const candidate = input as Record<string, unknown>;
  if (candidate.schemaVersion !== 1) {
    throw new RangeError(
      `Unsupported UnitAndDraftingPreferences schemaVersion: ${String(candidate.schemaVersion)}.`,
    );
  }
  if (typeof candidate.presetId !== 'string' || !VALID_PRESET_IDS.has(candidate.presetId)) {
    throw new RangeError(`Invalid presetId: ${String(candidate.presetId)}.`);
  }
  if (
    typeof candidate.memberDimensionUnit !== 'string' ||
    !VALID_LENGTH_UNITS.has(candidate.memberDimensionUnit)
  ) {
    throw new RangeError(
      `Invalid memberDimensionUnit: ${String(candidate.memberDimensionUnit)}.`,
    );
  }
  if (
    typeof candidate.elevationAndGridUnit !== 'string' ||
    !VALID_LENGTH_UNITS.has(candidate.elevationAndGridUnit)
  ) {
    throw new RangeError(
      `Invalid elevationAndGridUnit: ${String(candidate.elevationAndGridUnit)}.`,
    );
  }
  if (candidate.rebarDiameterUnit !== 'mm') {
    throw new RangeError(
      `Invalid rebarDiameterUnit: ${String(candidate.rebarDiameterUnit)} (must be 'mm').`,
    );
  }
  if (
    typeof candidate.rebarSpacingUnit !== 'string' ||
    !VALID_SPACING_UNITS.has(candidate.rebarSpacingUnit)
  ) {
    throw new RangeError(`Invalid rebarSpacingUnit: ${String(candidate.rebarSpacingUnit)}.`);
  }
  if (
    typeof candidate.bbsCutLengthUnit !== 'string' ||
    !VALID_LENGTH_UNITS.has(candidate.bbsCutLengthUnit)
  ) {
    throw new RangeError(`Invalid bbsCutLengthUnit: ${String(candidate.bbsCutLengthUnit)}.`);
  }
  const bbsCutLengthRoundingStepMm = assertPositiveNumber(
    candidate.bbsCutLengthRoundingStepMm,
    'bbsCutLengthRoundingStepMm',
  );
  if (bbsCutLengthRoundingStepMm > 100) {
    throw new RangeError('bbsCutLengthRoundingStepMm cannot exceed 100 mm.');
  }
  if (candidate.concreteVolumeUnit !== 'm3') {
    throw new RangeError(
      `Invalid concreteVolumeUnit: ${String(candidate.concreteVolumeUnit)} (must be 'm3').`,
    );
  }
  if (candidate.weightPrimaryUnit !== 'kg') {
    throw new RangeError(
      `Invalid weightPrimaryUnit: ${String(candidate.weightPrimaryUnit)} (must be 'kg').`,
    );
  }
  if (typeof candidate.showWeightInQuintals !== 'boolean') {
    throw new TypeError('showWeightInQuintals must be a boolean.');
  }
  if (typeof candidate.showWeightInTons !== 'boolean') {
    throw new TypeError('showWeightInTons must be a boolean.');
  }
  const stockBarLengthMm = assertPositiveNumber(candidate.stockBarLengthMm, 'stockBarLengthMm');
  if (stockBarLengthMm < 1000 || stockBarLengthMm > 30_000) {
    throw new RangeError('stockBarLengthMm must be between 1000 mm and 30000 mm.');
  }
  if (
    typeof candidate.rebarCalloutStyle !== 'string' ||
    !VALID_CALLOUT_STYLES.has(candidate.rebarCalloutStyle)
  ) {
    throw new RangeError(`Invalid rebarCalloutStyle: ${String(candidate.rebarCalloutStyle)}.`);
  }
  if (
    typeof candidate.rebarGradePrefix !== 'string' ||
    !VALID_GRADE_PREFIXES.has(candidate.rebarGradePrefix)
  ) {
    throw new RangeError(`Invalid rebarGradePrefix: ${String(candidate.rebarGradePrefix)}.`);
  }
  if (
    typeof candidate.concreteGradeLabelStyle !== 'string' ||
    !VALID_CONCRETE_STYLES.has(candidate.concreteGradeLabelStyle)
  ) {
    throw new RangeError(
      `Invalid concreteGradeLabelStyle: ${String(candidate.concreteGradeLabelStyle)}.`,
    );
  }
  if (
    typeof candidate.drawingSheetSize !== 'string' ||
    !VALID_SHEET_SIZES.has(candidate.drawingSheetSize)
  ) {
    throw new RangeError(`Invalid drawingSheetSize: ${String(candidate.drawingSheetSize)}.`);
  }
  const planScale = assertPositiveNumber(candidate.planScale, 'planScale');
  const detailScale = assertPositiveNumber(candidate.detailScale, 'detailScale');
  if (!Number.isInteger(planScale) || planScale < 1 || planScale > 1000) {
    throw new RangeError('planScale must be an integer denominator between 1 and 1000.');
  }
  if (!Number.isInteger(detailScale) || detailScale < 1 || detailScale > 1000) {
    throw new RangeError('detailScale must be an integer denominator between 1 and 1000.');
  }
  if (
    typeof candidate.dxfInsertUnits !== 'string' ||
    !VALID_LENGTH_UNITS.has(candidate.dxfInsertUnits)
  ) {
    throw new RangeError(`Invalid dxfInsertUnits: ${String(candidate.dxfInsertUnits)}.`);
  }
  if (
    typeof candidate.bbsCutLengthMethod !== 'string' ||
    !VALID_BBS_METHODS.has(candidate.bbsCutLengthMethod)
  ) {
    throw new RangeError(`Invalid bbsCutLengthMethod: ${String(candidate.bbsCutLengthMethod)}.`);
  }

  return Object.freeze({
    schemaVersion: 1,
    presetId: candidate.presetId as UnitPresetId | 'custom',
    memberDimensionUnit: candidate.memberDimensionUnit as LengthUnit,
    elevationAndGridUnit: candidate.elevationAndGridUnit as LengthUnit,
    rebarDiameterUnit: 'mm',
    rebarSpacingUnit: candidate.rebarSpacingUnit as RebarSpacingUnit,
    bbsCutLengthUnit: candidate.bbsCutLengthUnit as LengthUnit,
    bbsCutLengthRoundingStepMm,
    concreteVolumeUnit: 'm3',
    weightPrimaryUnit: 'kg',
    showWeightInQuintals: candidate.showWeightInQuintals,
    showWeightInTons: candidate.showWeightInTons,
    stockBarLengthMm,
    rebarCalloutStyle: candidate.rebarCalloutStyle as RebarCalloutStyle,
    rebarGradePrefix: candidate.rebarGradePrefix as 'Ø' | 'H' | 'T' | 'Y',
    concreteGradeLabelStyle: candidate.concreteGradeLabelStyle as ConcreteGradeLabelStyle,
    drawingSheetSize: candidate.drawingSheetSize as DrawingSheetSize,
    planScale,
    detailScale,
    dxfInsertUnits: candidate.dxfInsertUnits as LengthUnit,
    bbsCutLengthMethod: candidate.bbsCutLengthMethod as BbsCutLengthMethod,
  });
}

function matchesPreset(
  candidate: Omit<UnitAndDraftingPreferences, 'presetId'>,
  preset: UnitAndDraftingPreferences,
): boolean {
  return (
    candidate.memberDimensionUnit === preset.memberDimensionUnit &&
    candidate.elevationAndGridUnit === preset.elevationAndGridUnit &&
    candidate.rebarDiameterUnit === preset.rebarDiameterUnit &&
    candidate.rebarSpacingUnit === preset.rebarSpacingUnit &&
    candidate.bbsCutLengthUnit === preset.bbsCutLengthUnit &&
    candidate.bbsCutLengthRoundingStepMm === preset.bbsCutLengthRoundingStepMm &&
    candidate.concreteVolumeUnit === preset.concreteVolumeUnit &&
    candidate.weightPrimaryUnit === preset.weightPrimaryUnit &&
    candidate.showWeightInQuintals === preset.showWeightInQuintals &&
    candidate.showWeightInTons === preset.showWeightInTons &&
    candidate.stockBarLengthMm === preset.stockBarLengthMm &&
    candidate.rebarCalloutStyle === preset.rebarCalloutStyle &&
    candidate.rebarGradePrefix === preset.rebarGradePrefix &&
    candidate.concreteGradeLabelStyle === preset.concreteGradeLabelStyle &&
    candidate.drawingSheetSize === preset.drawingSheetSize &&
    candidate.planScale === preset.planScale &&
    candidate.detailScale === preset.detailScale &&
    candidate.dxfInsertUnits === preset.dxfInsertUnits &&
    candidate.bbsCutLengthMethod === preset.bbsCutLengthMethod
  );
}

export function createUnitAndDraftingPreferences(
  basePresetId: UnitPresetId = 'ethiopian-mm-standard',
  overrides?: Partial<Omit<UnitAndDraftingPreferences, 'schemaVersion' | 'presetId'>>,
): UnitAndDraftingPreferences {
  const base = UNIT_AND_DRAFTING_PRESETS[basePresetId];
  if (!base) {
    throw new RangeError(`Unknown base preset: ${String(basePresetId)}`);
  }
  const mergedWithoutPreset: Omit<UnitAndDraftingPreferences, 'presetId'> = {
    ...base,
    ...(overrides ?? {}),
    schemaVersion: 1,
  };

  let resolvedPresetId: UnitPresetId | 'custom' = 'custom';
  for (const preset of Object.values(UNIT_AND_DRAFTING_PRESETS)) {
    if (matchesPreset(mergedWithoutPreset, preset)) {
      resolvedPresetId = preset.presetId as UnitPresetId;
      break;
    }
  }

  return validateUnitAndDraftingPreferences({
    ...mergedWithoutPreset,
    presetId: resolvedPresetId,
  });
}

/**
 * Presentation/Deliverable fingerprint: invalidates generated 2D sheets, PDFs, DXFs, and Excel schedules
 * when display units, scales, callout notation, or BBS conventions change (`ADR-0002`).
 * NOTE: Canonical 3D geometry & canonical structural inputs do NOT depend on display units!
 */
export function computeDeliverablePreferencesFingerprint(
  preferences: UnitAndDraftingPreferences,
): string {
  const valid = validateUnitAndDraftingPreferences(preferences);
  const canonicalEntries: readonly [string, unknown][] = [
    ['bbsCutLengthMethod', valid.bbsCutLengthMethod],
    ['bbsCutLengthRoundingStepMm', valid.bbsCutLengthRoundingStepMm],
    ['bbsCutLengthUnit', valid.bbsCutLengthUnit],
    ['concreteGradeLabelStyle', valid.concreteGradeLabelStyle],
    ['concreteVolumeUnit', valid.concreteVolumeUnit],
    ['detailScale', valid.detailScale],
    ['drawingSheetSize', valid.drawingSheetSize],
    ['dxfInsertUnits', valid.dxfInsertUnits],
    ['elevationAndGridUnit', valid.elevationAndGridUnit],
    ['memberDimensionUnit', valid.memberDimensionUnit],
    ['planScale', valid.planScale],
    ['rebarCalloutStyle', valid.rebarCalloutStyle],
    ['rebarDiameterUnit', valid.rebarDiameterUnit],
    ['rebarGradePrefix', valid.rebarGradePrefix],
    ['rebarSpacingUnit', valid.rebarSpacingUnit],
    ['schemaVersion', valid.schemaVersion],
    ['showWeightInQuintals', valid.showWeightInQuintals],
    ['showWeightInTons', valid.showWeightInTons],
    ['stockBarLengthMm', valid.stockBarLengthMm],
    ['weightPrimaryUnit', valid.weightPrimaryUnit],
  ];
  return JSON.stringify(Object.fromEntries(canonicalEntries));
}

/**
 * Schedule/BBS calculation convention fingerprint: changes ONLY when parameters affecting numeric BBS
 * quantities (`bbsCutLengthMethod`, `bbsCutLengthRoundingStepMm`, `stockBarLengthMm`) change.
 * Pure drawing display unit switches (`memberDimensionUnit` `mm` <-> `cm`) leave this unchanged!
 */
export function computeBbsCalculationPreferencesFingerprint(
  preferences: UnitAndDraftingPreferences,
): string {
  const valid = validateUnitAndDraftingPreferences(preferences);
  return JSON.stringify({
    bbsCutLengthMethod: valid.bbsCutLengthMethod,
    bbsCutLengthRoundingStepMm: valid.bbsCutLengthRoundingStepMm,
    stockBarLengthMm: valid.stockBarLengthMm,
  });
}

/** Human-readable standards-accurate disclosure string for BBS headers (`ISO 3766:2003` Clause 7.2(e)/7.3(e), `ADR-0005`). */
/**
 * One scheduled bending dimension with its BS 8666 letter (Table 5 / 8.1.3):
 * letters run along the bar's outer legs in order (A, B, C, …) and the free
 * dimension — the one absorbing fabrication tolerances — is printed in
 * parentheses. BS 8666 Table 5 marks the LAST dimension as free for the bent
 * shapes (11: A + (B) − 0.5r − d; 21: A + B + (C) − r − 2d); straight bars
 * (00) carry a single dimension A with no free dimension.
 */
export type BbsShapeDimension = {
  readonly letter: string;
  readonly valueMm: number;
  readonly isFreeDimension: boolean;
};

export type BbsShapeDimensionLabel = {
  readonly dimensions: readonly BbsShapeDimension[];
  /** Rendered form, e.g. `A=450, B=1200, (C)=450`. */
  readonly text: string;
};

const BBS_DIMENSION_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Label a bar's outer legs with BS 8666 bending-dimension letters.
 * The dimension letters follow the scheduled leg order; the free dimension is
 * the last leg whenever the bar carries at least one bend.
 */
export function labelBbsShapeDimensions(
  outerLegLengthsMm: readonly number[],
  bendAnglesDeg: readonly number[],
): BbsShapeDimensionLabel {
  const hasBend = bendAnglesDeg.length > 0;
  const last = outerLegLengthsMm.length - 1;
  const dimensions: BbsShapeDimension[] = outerLegLengthsMm.map((valueMm, index) => ({
    letter: BBS_DIMENSION_LETTERS[index] ?? `D${index + 1}`,
    valueMm,
    isFreeDimension: hasBend && outerLegLengthsMm.length >= 2 && index === last,
  }));
  const text = dimensions
    .map((dimension) => `${dimension.isFreeDimension ? `(${dimension.letter})` : dimension.letter}=${dimension.valueMm}`)
    .join(', ');
  return { dimensions, text };
}

export function describeBbsCutLengthMethod(method: BbsCutLengthMethod): string {
  if (method === 'mandrel-centerline-arc') {
    return 'Exact Neutral-Axis Centerline Arc Geometry (ISO 3766:2003 Clause 7.2(e) Method B — Centreline)';
  }
  if (method === 'bend-deduction-2d') {
    return 'Selected Detailing Convention: 2Ø Bend Deduction per 90° Bend (Empirical Outside-Dimension Correction — Non-Codified)';
  }
  throw new RangeError(`Unsupported BbsCutLengthMethod: ${String(method)}`);
}

function defaultFractionDigitsForUnit(unit: LengthUnit): number {
  if (unit === 'mm') return 0;
  if (unit === 'cm') return 1;
  return 3;
}

function trimTrailingZeros(formatted: string): string {
  if (!formatted.includes('.')) return formatted;
  return formatted.replace(/\.?0+$/, '');
}

export function formatLengthFromMm(
  valueMm: number,
  unit: LengthUnit,
  options?: {
    readonly decimals?: number;
    readonly includeUnit?: boolean;
    readonly trimZeros?: boolean;
  },
): string {
  const converted = fromCanonicalMm(valueMm, unit);
  const decimals = options?.decimals ?? defaultFractionDigitsForUnit(unit);
  const fixed = converted.toFixed(decimals);
  const numeric = options?.trimZeros ? trimTrailingZeros(fixed) : fixed;
  const normalizedNumeric = numeric === '-0' ? '0' : numeric;
  return options?.includeUnit ? `${normalizedNumeric} ${unit}` : normalizedNumeric;
}

export function formatElevationLevelFromMm(
  elevationMm: number,
  unit: LengthUnit = 'm',
): string {
  const checked = assertFiniteNumber(elevationMm, 'elevationMm');
  if (Math.abs(checked) <= COMPUTATIONAL_LINEAR_EPSILON_MM) {
    return unit === 'mm' ? '±0' : '±0.00';
  }
  const converted = fromCanonicalMm(checked, unit);
  const decimals = unit === 'mm' ? 0 : unit === 'cm' ? 1 : 2;
  const absFormatted = Math.abs(converted).toFixed(decimals);
  const sign = converted > 0 ? '+' : '-';
  return `${sign}${absFormatted}`;
}

export interface RebarCalloutInput {
  readonly count: number;
  readonly diameterMm: number;
  readonly spacingMm: number;
  readonly barMark?: string;
}

export function formatRebarCallout(
  input: RebarCalloutInput,
  preferences: UnitAndDraftingPreferences,
): string {
  const validPrefs = validateUnitAndDraftingPreferences(preferences);
  const count = assertPositiveNumber(input.count, 'count');
  if (!Number.isInteger(count)) {
    throw new RangeError(`Bar count must be an integer; received ${count}.`);
  }
  const diameterMm = assertPositiveNumber(input.diameterMm, 'diameterMm');
  const spacingMm = assertPositiveNumber(input.spacingMm, 'spacingMm');

  const spacingValue = fromCanonicalMm(spacingMm, validPrefs.rebarSpacingUnit);
  const spacingText =
    validPrefs.rebarSpacingUnit === 'cm'
      ? `${trimTrailingZeros(spacingValue.toFixed(1))}`
      : `${Math.round(spacingValue)}`;
  const spacingSuffix = validPrefs.rebarSpacingUnit === 'cm' ? ' cm' : '';
  const prefix = validPrefs.rebarGradePrefix;
  const diaText = `${trimTrailingZeros(diameterMm.toFixed(1))}`;

  switch (validPrefs.rebarCalloutStyle) {
    case 'diameter-at-spacing':
      return `${prefix}${diaText} @ ${spacingText}${spacingSuffix} c/c`;
    case 'count-diameter-spacing':
      return `${count}${prefix}${diaText} c/c ${spacingText}${spacingSuffix}`;
    case 'mark-diameter-spacing': {
      const mark = input.barMark?.trim();
      if (!mark) {
        throw new Error(
          "barMark is required when rebarCalloutStyle is 'mark-diameter-spacing'.",
        );
      }
      const markPrefix = prefix === 'Ø' ? 'H' : prefix;
      return `${markPrefix}${diaText}-${mark}-${spacingText}`;
    }
  }
}

export function formatConcreteGradeLabel(
  cylinderStrengthMpa: number,
  cubeStrengthMpa: number,
  style: ConcreteGradeLabelStyle,
): string {
  const fck = assertPositiveNumber(cylinderStrengthMpa, 'cylinderStrengthMpa');
  const fckCube = assertPositiveNumber(cubeStrengthMpa, 'cubeStrengthMpa');
  if (style === 'ethiopian-c-prefix') {
    return `C-${trimTrailingZeros(fckCube.toFixed(1))}`;
  }
  return `C${trimTrailingZeros(fck.toFixed(1))}/${trimTrailingZeros(fckCube.toFixed(1))}`;
}

export function formatBbsCutLength(
  rawCutLengthMm: number,
  preferences: UnitAndDraftingPreferences,
): { readonly roundedMm: LengthMm; readonly displayValue: number; readonly formatted: string } {
  const validPrefs = validateUnitAndDraftingPreferences(preferences);
  const checkedMm = assertPositiveNumber(rawCutLengthMm, 'rawCutLengthMm');
  const roundedMm = lengthMm(roundToStep(checkedMm, validPrefs.bbsCutLengthRoundingStepMm));
  const displayValue = fromCanonicalMm(roundedMm, validPrefs.bbsCutLengthUnit);
  const decimals =
    validPrefs.bbsCutLengthUnit === 'mm'
      ? 0
      : validPrefs.bbsCutLengthUnit === 'cm'
        ? 1
        : 3;
  return Object.freeze({
    roundedMm,
    displayValue,
    formatted: `${displayValue.toFixed(decimals)} ${validPrefs.bbsCutLengthUnit}`,
  });
}
