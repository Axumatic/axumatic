import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import {
  BAR_KEY_ANGLE_QUANTIZATION_DEG,
  BAR_KEY_QUANTIZATION_MM,
  CANONICAL_ANGLE_UNIT,
  CANONICAL_AREA_UNIT,
  CANONICAL_DENSITY_UNIT,
  CANONICAL_FORCE_UNIT,
  CANONICAL_LENGTH_UNIT,
  CANONICAL_LINE_LOAD_UNIT,
  CANONICAL_MASS_UNIT,
  CANONICAL_MOMENT_UNIT,
  CANONICAL_STRESS_UNIT,
  CANONICAL_UNIT_MANIFEST,
  CANONICAL_UNIT_WEIGHT_UNIT,
  CANONICAL_VOLUME_UNIT,
  COMPUTATIONAL_ANGULAR_EPSILON_RAD,
  COMPUTATIONAL_FIT_TOLERANCE_MM,
  COMPUTATIONAL_LINEAR_EPSILON_MM,
  DXF_INSUNITS_CODE,
  ETHIOPIAN_REBAR_CATALOG,
  ETHIOPIAN_REBAR_DIAMETERS_MM,
  ETHIOPIAN_STEEL_GRADES,
  UNIT_AND_DRAFTING_PRESETS,
  areaMm2,
  computeBbsCalculationPreferencesFingerprint,
  computeDeliverablePreferencesFingerprint,
  computeForceFromLineLoadAndLength,
  computeMomentFromForceAndArm,
  computeRebarAreaMm2,
  computeRebarLinearMassKgPerM,
  computeStressFromForceAndArea,
  convertLength,
  createUnitAndDraftingPreferences,
  describeBbsCutLengthMethod,
  forceN,
  formatBbsCutLength,
  formatConcreteGradeLabel,
  formatElevationLevelFromMm,
  formatLengthFromMm,
  formatRebarCallout,
  fromCanonicalAreaMm2,
  fromCanonicalDensityKgPerMm3,
  fromCanonicalForceN,
  fromCanonicalLineLoadNPerMm,
  fromCanonicalMassKg,
  fromCanonicalMm,
  fromCanonicalMomentNmm,
  fromCanonicalRadians,
  fromCanonicalStressMPa,
  fromCanonicalUnitWeightNPerMm3,
  fromCanonicalVolumeMm3,
  getRebarCatalogEntry,
  labelBbsShapeDimensions,
  lengthMm,
  lineLoadNPerMm,
  nearlyEqualMm,
  resolveEc2Table8_1NMandrel,
  roundToStep,
  summarizeMassKg,
  toCanonicalAreaMm2,
  toCanonicalDensityKgPerMm3,
  toCanonicalForceN,
  toCanonicalLineLoadNPerMm,
  toCanonicalMassKg,
  toCanonicalMm,
  toCanonicalMomentNmm,
  toCanonicalRadians,
  toCanonicalStressMPa,
  toCanonicalUnitWeightNPerMm3,
  toCanonicalVolumeMm3,
  validateUnitAndDraftingPreferences,
} from '../src/index.ts';

describe('@axumatic/engineering-units (Step 1.1 hardened)', () => {
  it('locks immutable canonical internal units across all 11 engineering dimensions (ADR-0002)', () => {
    assert.equal(CANONICAL_LENGTH_UNIT, 'mm');
    assert.equal(CANONICAL_AREA_UNIT, 'mm2');
    assert.equal(CANONICAL_VOLUME_UNIT, 'mm3');
    assert.equal(CANONICAL_ANGLE_UNIT, 'rad');
    assert.equal(CANONICAL_MASS_UNIT, 'kg');
    assert.equal(CANONICAL_FORCE_UNIT, 'N');
    assert.equal(CANONICAL_MOMENT_UNIT, 'N*mm');
    assert.equal(CANONICAL_STRESS_UNIT, 'MPa');
    assert.equal(CANONICAL_LINE_LOAD_UNIT, 'N/mm');
    assert.equal(CANONICAL_DENSITY_UNIT, 'kg/mm3');
    assert.equal(CANONICAL_UNIT_WEIGHT_UNIT, 'N/mm3');
    assert.equal(Object.keys(CANONICAL_UNIT_MANIFEST).length, 11);
    assert.deepEqual(DXF_INSUNITS_CODE, { mm: 4, cm: 5, m: 6 });
  });

  it('converts all engineering dimensions coherently (1 MPa = 1 N/mm², kN·m = 10^6 N·mm, kN/m = 1 N/mm)', () => {
    assert.equal(toCanonicalMm(2.4, 'm'), 2400);
    assert.equal(toCanonicalMm(240, 'cm'), 2400);
    assert.equal(fromCanonicalMm(2400, 'cm'), 240);
    assert.equal(convertLength(12, 'm', 'cm'), 1200);
    assert.equal(toCanonicalAreaMm2(2.5, 'm2'), 2_500_000);
    assert.equal(toCanonicalAreaMm2(12.5, 'cm2'), 1250);
    assert.equal(fromCanonicalAreaMm2(2_500_000, 'm2'), 2.5);
    assert.equal(toCanonicalVolumeMm3(1.5, 'm3'), 1_500_000_000);
    assert.equal(fromCanonicalVolumeMm3(1_500_000_000, 'm3'), 1.5);

    assert.ok(Math.abs(toCanonicalRadians(90, 'deg') - Math.PI / 2) < 1e-12);
    assert.ok(Math.abs(fromCanonicalRadians(Math.PI, 'deg') - 180) < 1e-12);
    assert.equal(toCanonicalMassKg(3.5, 'quintal'), 350);
    assert.equal(toCanonicalMassKg(1.25, 'ton'), 1250);
    assert.equal(fromCanonicalMassKg(850, 'quintal'), 8.5);
    assert.deepEqual(summarizeMassKg(1250), { kg: 1250, quintals: 12.5, tons: 1.25 });

    assert.equal(toCanonicalForceN(450, 'kN'), 450_000);
    assert.equal(fromCanonicalForceN(450_000, 'kN'), 450);

    assert.equal(toCanonicalMomentNmm(125, 'kN*m'), 125_000_000);
    assert.equal(fromCanonicalMomentNmm(125_000_000, 'kN*m'), 125);

    assert.equal(toCanonicalStressMPa(0.25, 'GPa'), 250);
    assert.equal(toCanonicalStressMPa(200, 'kPa'), 0.2);
    assert.equal(fromCanonicalStressMPa(500, 'GPa'), 0.5);

    assert.equal(toCanonicalLineLoadNPerMm(24.5, 'kN/m'), 24.5);
    assert.equal(fromCanonicalLineLoadNPerMm(24.5, 'kN/m'), 24.5);

    assert.ok(Math.abs(toCanonicalDensityKgPerMm3(7850, 'kg/m3') - 7.85e-6) < 1e-15);
    assert.ok(Math.abs(fromCanonicalDensityKgPerMm3(7.85e-6, 'kg/m3') - 7850) < 1e-9);

    assert.ok(Math.abs(toCanonicalUnitWeightNPerMm3(25, 'kN/m3') - 2.5e-5) < 1e-15);
    assert.ok(Math.abs(fromCanonicalUnitWeightNPerMm3(2.5e-5, 'kN/m3') - 25) < 1e-9);

    // Branded coherent dimensional algebra
    const footingArea = areaMm2(2000 * 2500);
    const soilBearing = computeStressFromForceAndArea(forceN(1_000_000), footingArea);
    assert.equal(soilBearing, 0.2); // 0.2 MPa === 200 kPa
    assert.equal(fromCanonicalStressMPa(soilBearing, 'kPa'), 200);

    const moment = computeMomentFromForceAndArm(forceN(200_000), lengthMm(800));
    assert.equal(fromCanonicalMomentNmm(moment, 'kN*m'), 160);

    const resultant = computeForceFromLineLoadAndLength(lineLoadNPerMm(25), lengthMm(4000));
    assert.equal(fromCanonicalForceN(resultant, 'kN'), 100);
  });

  it('strictly separates physical bar properties, CES 101 steel grades, and ES EN 1992-1-1 Clause 8.3 mandrel conditions', () => {
    assert.ok(ETHIOPIAN_REBAR_DIAMETERS_MM.includes(14));
    assert.ok(ETHIOPIAN_REBAR_DIAMETERS_MM.includes(24));

    assert.ok(Math.abs(computeRebarAreaMm2(14) - 153.93804) < 1e-3);
    assert.ok(Math.abs(computeRebarLinearMassKgPerM(14) - 1.2084) < 1e-3);

    const b400 = ETHIOPIAN_STEEL_GRADES.B400BWR!;
    assert.equal(b400.characteristicYieldStrengthMPa, 400);
    assert.equal(b400.withinEc2RibbedDesignScope, true);
    assert.match(b400.standardReference, /CES 101/);

    const b500 = ETHIOPIAN_STEEL_GRADES.B500BWR!;
    assert.equal(b500.characteristicYieldStrengthMPa, 500);
    assert.equal(b500.withinEc2RibbedDesignScope, true);

    const plain300 = ETHIOPIAN_STEEL_GRADES.B300A_PLAIN!;
    assert.equal(plain300.withinEc2RibbedDesignScope, false);

    // ES EN 1992-1-1:2015 / CES 149:2015 Clause 8.3(2) Table 8.1N mandrel rule resolution
    const m16 = resolveEc2Table8_1NMandrel({ barDiameterMm: 16, steelGrade: b500 });
    assert.equal(m16.multiplier, 4);
    assert.equal(m16.minimumMandrelDiameterMm, 64);
    assert.equal(m16.minimumInnerMandrelRadiusMm, 32);
    assert.match(m16.clauseReference, /Table 8\.1N/);
    assert.ok(m16.conditionsAndLimitations.some((c) => /Clause 8\.3\(3\)/.test(c)));

    const m24 = resolveEc2Table8_1NMandrel({ barDiameterMm: 24, steelGrade: b400 });
    assert.equal(m24.multiplier, 7);
    assert.equal(m24.minimumMandrelDiameterMm, 168);

    const m40 = resolveEc2Table8_1NMandrel({ barDiameterMm: 40, steelGrade: b500 });
    assert.ok(m40.conditionsAndLimitations.some((c) => /Clause 8\.8/.test(c)));

    // Explicitly reject bars bent after welding (Table 8.1N 4Ø/7Ø is for non-welded bars only!)
    assert.throws(
      () =>
        resolveEc2Table8_1NMandrel({
          barDiameterMm: 16,
          steelGrade: b500,
          isBentAfterWelding: true,
        }),
      /non-welded bars/,
    );

    // Explicitly reject out-of-scope f_yk = 300 MPa plain bars under CES 149 Clause 3.2.2(3)P
    assert.throws(
      () => resolveEc2Table8_1NMandrel({ barDiameterMm: 12, steelGrade: plain300 }),
      /400–600 MPa/,
    );

    assert.equal(getRebarCatalogEntry(16).defaultMandrelMultiplier, 4);
    assert.equal(ETHIOPIAN_REBAR_CATALOG[20].defaultMandrelMultiplier, 7);
    assert.equal(ETHIOPIAN_REBAR_CATALOG[40].requiresLargeDiameterDetailingRulesEc2, true);
    assert.throws(() => getRebarCatalogEntry(15), /Unsupported rebar diameter 15 mm/);
  });

  it('separates computational vs fabrication tolerances and scopes deliverable vs BBS preference fingerprints', () => {
    assert.equal(COMPUTATIONAL_LINEAR_EPSILON_MM, 1e-6);
    assert.equal(COMPUTATIONAL_FIT_TOLERANCE_MM, 1e-4);
    assert.equal(COMPUTATIONAL_ANGULAR_EPSILON_RAD, 1e-9);
    assert.equal(BAR_KEY_QUANTIZATION_MM, 0.1);
    assert.equal(BAR_KEY_ANGLE_QUANTIZATION_DEG, 0.1);

    const ethMm = createUnitAndDraftingPreferences('ethiopian-mm-standard');
    const ethCmDisplayOnly = createUnitAndDraftingPreferences('ethiopian-mm-standard', {
      memberDimensionUnit: 'cm',
      dxfInsertUnits: 'cm',
    });
    const eth2dConvention = createUnitAndDraftingPreferences('ethiopian-mm-standard', {
      bbsCutLengthMethod: 'bend-deduction-2d',
    });

    // Display-only unit change changes deliverable fingerprint, NOT BBS calculation fingerprint
    assert.notEqual(
      computeDeliverablePreferencesFingerprint(ethMm),
      computeDeliverablePreferencesFingerprint(ethCmDisplayOnly),
    );
    assert.equal(
      computeBbsCalculationPreferencesFingerprint(ethMm),
      computeBbsCalculationPreferencesFingerprint(ethCmDisplayOnly),
    );

    // BBS method change changes BOTH fingerprints
    assert.notEqual(
      computeBbsCalculationPreferencesFingerprint(ethMm),
      computeBbsCalculationPreferencesFingerprint(eth2dConvention),
    );

    // Standards attribution descriptions distinguish ISO 3766 Method B vs non-codified 2Ø detailing convention
    const descArc = describeBbsCutLengthMethod('mandrel-centerline-arc');
    assert.match(descArc, /ISO 3766:2003/);
    assert.match(descArc, /Method B/);

    const desc2d = describeBbsCutLengthMethod('bend-deduction-2d');
    assert.match(desc2d, /Selected Detailing Convention/);
    assert.match(desc2d, /Non-Codified/);

    assert.throws(() => validateUnitAndDraftingPreferences(null), /non-null plain object/);
    assert.throws(
      () =>
        validateUnitAndDraftingPreferences({
          ...UNIT_AND_DRAFTING_PRESETS['ethiopian-mm-standard'],
          rebarDiameterUnit: 'cm',
        }),
      /rebarDiameterUnit/,
    );
  });

  it('formats Ethiopian elevations, dimensions, rebar callouts, concrete grades, and BBS cut lengths without mutating canonical mm', () => {
    const canonicalFootingWidthMm = 2200;
    assert.equal(formatLengthFromMm(canonicalFootingWidthMm, 'mm'), '2200');
    assert.equal(formatLengthFromMm(canonicalFootingWidthMm, 'cm', { trimZeros: true }), '220');
    assert.equal(formatLengthFromMm(canonicalFootingWidthMm, 'm'), '2.200');
    assert.equal(canonicalFootingWidthMm, 2200);

    assert.equal(formatElevationLevelFromMm(0, 'm'), '±0.00');
    assert.equal(formatElevationLevelFromMm(-1800, 'm'), '-1.80');
    assert.equal(formatElevationLevelFromMm(3150, 'm'), '+3.15');

    const prefsA = createUnitAndDraftingPreferences('ethiopian-mm-standard');
    assert.equal(
      formatRebarCallout({ count: 14, diameterMm: 16, spacingMm: 150 }, prefsA),
      'Ø16 @ 150 c/c',
    );
    assert.equal(formatConcreteGradeLabel(20, 25, 'ethiopian-c-prefix'), 'C-25');
    assert.equal(formatConcreteGradeLabel(25, 30, 'eurocode-cylinder-cube'), 'C25/30');

    const cutFormatted = formatBbsCutLength(2343.2, prefsA);
    assert.equal(cutFormatted.roundedMm, 2345);
    assert.equal(cutFormatted.formatted, '2345 mm');
    assert.ok(nearlyEqualMm(1000, 1000 + 5e-7));
    assert.equal(roundToStep(-0, 5), 0);
  });

  it('labels BS 8666 bending dimensions with letters and the Table 5 free-dimension convention', () => {
    const straight = labelBbsShapeDimensions([2100], []);
    assert.equal(straight.text, 'A=2100');
    assert.equal(straight.dimensions[0]!.isFreeDimension, false);

    const lBar = labelBbsShapeDimensions([450, 1200], [90]);
    assert.equal(lBar.text, 'A=450, (B)=1200');
    assert.equal(lBar.dimensions[0]!.letter, 'A');
    assert.equal(lBar.dimensions[1]!.letter, 'B');
    assert.equal(lBar.dimensions[1]!.isFreeDimension, true);

    const uBar = labelBbsShapeDimensions([450, 1200, 450], [90, 90]);
    assert.equal(uBar.text, 'A=450, B=1200, (C)=450');
    assert.equal(uBar.dimensions[2]!.isFreeDimension, true);
    assert.equal(uBar.dimensions[0]!.isFreeDimension, false);

    // A single leg never carries a free dimension (nothing to absorb tolerance).
    const odd = labelBbsShapeDimensions([900], [90]);
    assert.equal(odd.text, 'A=900');
  });

  it('maintains strict package boundary purity (zero UI, Electron, SQLite, or CAD imports)', async () => {
    const pkgRaw = await readFile(new URL('../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { dependencies?: Record<string, string> };
    assert.equal(pkg.dependencies, undefined);
  });
});
