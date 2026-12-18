/**
 * Pure determinism, validation-rejection, and standards-attribution tests for
 * `@axumatic/module-isolated-footing` (`OD-004`). Expected values are hand-derived
 * from the ADR-0004/ADR-0005 formulas or cross-checked against the approved
 * `@axumatic/engineering-geometry` primitives — no AI-invented engineering
 * expectations (QA-001: no approved engineering fixtures exist yet).
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import {
  distributeRectangularFootingBands,
  computeBarCutLengthMm,
} from '@axumatic/engineering-geometry';
import {
  ETHIOPIA_CES149_2015_RULE_PACK_V1,
  computeCanonicalJsonSha256,
} from '@axumatic/engineering-domain';
import {
  createUnitAndDraftingPreferences,
  describeBbsCutLengthMethod,
  getRebarCatalogEntry,
} from '@axumatic/engineering-units';
import {
  MANDATORY_NON_CERTIFICATION_NOTICE,
  type ModuleGenerationContext,
  type RulePackBinding,
} from '@axumatic/platform-contracts';
import {
  ISOLATED_FOOTING_MODULE,
  type NormalizedIsolatedFootingInput,
} from '../src/index.ts';

const CES_RULE_PACK: RulePackBinding = {
  rulePackId: ETHIOPIA_CES149_2015_RULE_PACK_V1.rulePackId,
  rulePackVersion: ETHIOPIA_CES149_2015_RULE_PACK_V1.version,
};

const VALID_INPUT = {
  footingMark: 'F1',
  description: 'Isolated pad footing under grid A/1',
  planLengthMm: 2400,
  planWidthMm: 1800,
  thicknessMm: 400,
  topLevelMm: -150,
  bottomLevelMm: -550,
  orientationDeg: 0,
  column: {
    lengthMm: 400,
    widthMm: 400,
    positionXmm: 0,
    positionYmm: 0,
    pedestalHeightMm: 300,
  },
  concreteGradeId: 'C25',
  steelGradeId: 'B500BWR',
  reinforcement: {
    coverBottomMm: 50,
    coverTopMm: 50,
    coverSideMm: 50,
    bottomMatLowerDirection: 'alongLength',
    bottomMat: {
      alongLength: { barDiameterMm: 16, spacingMm: 150 },
      alongWidth: { barDiameterMm: 12, spacingMm: 150 },
    },
  },
  innerMandrelDiameterMm: 64,
} as const;

function makeContext(): ModuleGenerationContext {
  return {
    projectId: '11111111-1111-4111-8111-111111111111',
    projectRevisionId: '22222222-2222-4222-8222-222222222222',
    objectId: '33333333-3333-4333-8333-333333333333',
    objectRevision: 1,
    elementMark: 'F1',
    rulePack: CES_RULE_PACK,
    preferences: createUnitAndDraftingPreferences('ethiopian-mm-standard'),
    engineBuild: 'axumatic-test@0.1.0',
    taskId: '44444444-4444-4444-8444-444444444444',
  } as ModuleGenerationContext;
}

function normalizedOf(raw: unknown): NormalizedIsolatedFootingInput {
  const result = ISOLATED_FOOTING_MODULE.validateInput(raw, CES_RULE_PACK);
  assert.equal(result.status, 'valid', JSON.stringify(result.issues, null, 2));
  return result.normalizedInput!;
}

describe('@axumatic/module-isolated-footing (OD-004 module model, validation & deterministic artifacts)', () => {
  it('publishes a Phase-1 shipping manifest pinned to the isolated-footing element type', () => {
    const { manifest } = ISOLATED_FOOTING_MODULE;
    assert.equal(manifest.moduleId, 'isolated-footing');
    assert.equal(manifest.elementType, 'isolated-footing');
    assert.equal(manifest.shippingInPhase1, true);
    assert.deepEqual(manifest.supportedArtifactKinds, [
      'drawing-2d',
      'scene-3d',
      'reinforcement-schedule',
      'bar-bending-schedule',
      'export-manifest',
    ]);
  });

  it('validates a supported V1 case and normalizes optional fields to explicit zeros', () => {
    const result = ISOLATED_FOOTING_MODULE.validateInput(VALID_INPUT, CES_RULE_PACK);
    assert.equal(result.status, 'valid');
    assert.deepEqual(result.issues, []);
    const normalized = result.normalizedInput!;
    assert.equal(normalized.reinforcement.bottomMat.alongLength.startOffsetMm, 0);
    assert.equal(normalized.reinforcement.bottomMat.alongLength.hookHeightMm, 0);
    assert.equal(normalized.reinforcement.bottomMat.alongWidth.startOffsetMm, 0);
    assert.equal(normalized.description, 'Isolated pad footing under grid A/1');
  });

  it('supports footing bar shapes (straight / U-bar / staggered L-bar) with field-specific shape validation', () => {
    // Explicit shapes normalize as entered; the leg height stays engineer-supplied.
    const shaped = structuredClone(VALID_INPUT) as Record<string, any>;
    shaped['reinforcement']['bottomMat']['alongLength']['barShape'] = 'l-bar';
    shaped['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 150;
    shaped['reinforcement']['bottomMat']['alongWidth']['barShape'] = 'u-bar';
    shaped['reinforcement']['bottomMat']['alongWidth']['hookHeightMm'] = 120;
    const normalized = normalizedOf(shaped);
    assert.equal(normalized.reinforcement.bottomMat.alongLength.barShape, 'l-bar');
    assert.equal(normalized.reinforcement.bottomMat.alongWidth.barShape, 'u-bar');

    // Legacy rule preserved: a leg height without an explicit shape means U-bar;
    // no leg height means straight.
    assert.equal(normalizedOf(VALID_INPUT).reinforcement.bottomMat.alongLength.barShape, 'straight');
    const legacyHook = structuredClone(VALID_INPUT) as Record<string, any>;
    legacyHook['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 150;
    assert.equal(normalizedOf(legacyHook).reinforcement.bottomMat.alongLength.barShape, 'u-bar');

    // Bent shapes require a leg height — never invented.
    const noLeg = structuredClone(VALID_INPUT) as Record<string, any>;
    noLeg['reinforcement']['bottomMat']['alongLength']['barShape'] = 'l-bar';
    const noLegResult = ISOLATED_FOOTING_MODULE.validateInput(noLeg, CES_RULE_PACK);
    assert.equal(noLegResult.status, 'invalid');
    assert.ok(
      noLegResult.issues.some(
        (i) =>
          i.code === 'BAR_SHAPE_REQUIRES_LEG' &&
          i.fieldPath === 'reinforcement.bottomMat.alongLength.hookHeightMm',
      ),
    );

    // Unknown shapes are rejected with field-specific feedback.
    const unknownShape = structuredClone(VALID_INPUT) as Record<string, any>;
    unknownShape['reinforcement']['bottomMat']['alongLength']['barShape'] = 'cranked';
    const unknownResult = ISOLATED_FOOTING_MODULE.validateInput(unknownShape, CES_RULE_PACK);
    assert.equal(unknownResult.status, 'invalid');
    assert.ok(unknownResult.issues.some((i) => i.code === 'BAR_SHAPE_UNKNOWN'));

    // 'straight' contradicts a leg height.
    const contradictory = structuredClone(VALID_INPUT) as Record<string, any>;
    contradictory['reinforcement']['bottomMat']['alongLength']['barShape'] = 'straight';
    contradictory['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 150;
    const contradictionResult = ISOLATED_FOOTING_MODULE.validateInput(contradictory, CES_RULE_PACK);
    assert.equal(contradictionResult.status, 'invalid');
    assert.ok(contradictionResult.issues.some((i) => i.code === 'BAR_SHAPE_HOOK_CONTRADICTORY'));
  });

  it('reports missing required fields as hold-incomplete (ask for input), never as errors', () => {
    const { footingMark: _omitted, ...withoutMark } = VALID_INPUT;
    const result = ISOLATED_FOOTING_MODULE.validateInput(withoutMark, CES_RULE_PACK);
    assert.equal(result.status, 'hold-incomplete');
    assert.ok(result.issues.some((i) => i.code === 'MISSING_REQUIRED_FIELD' && i.fieldPath === 'footingMark'));

    const noBarValue = structuredClone(VALID_INPUT) as Record<string, any>;
    delete noBarValue['reinforcement']['bottomMat']['alongLength']['spacingMm'];
    const result2 = ISOLATED_FOOTING_MODULE.validateInput(noBarValue, CES_RULE_PACK);
    assert.equal(result2.status, 'hold-incomplete');
    assert.ok(
      result2.issues.some(
        (i) => i.code === 'MISSING_REQUIRED_FIELD' && i.fieldPath === 'reinforcement.bottomMat.alongLength',
      ),
    );
  });

  it('rejects contradictory or malformed input with field-specific input-validity errors', () => {
    const both = structuredClone(VALID_INPUT) as Record<string, any>;
    both['reinforcement']['bottomMat']['alongLength']['count'] = 12;
    const bothResult = ISOLATED_FOOTING_MODULE.validateInput(both, CES_RULE_PACK);
    assert.equal(bothResult.status, 'invalid');
    assert.ok(bothResult.issues.some((i) => i.code === 'BAR_COUNT_CONTRADICTORY'));

    const unknown = { ...VALID_INPUT, foundationDepthMm: 900 };
    const unknownResult = ISOLATED_FOOTING_MODULE.validateInput(unknown, CES_RULE_PACK);
    assert.equal(unknownResult.status, 'invalid');
    assert.ok(unknownResult.issues.some((i) => i.code === 'UNKNOWN_FIELD' && i.fieldPath === 'foundationDepthMm'));

    const badType = { ...VALID_INPUT, thicknessMm: '400' };
    const badTypeResult = ISOLATED_FOOTING_MODULE.validateInput(badType, CES_RULE_PACK);
    assert.equal(badTypeResult.status, 'invalid');
    assert.ok(badTypeResult.issues.some((i) => i.code === 'NOT_A_NUMBER' && i.fieldPath === 'thicknessMm'));

    const badRange = { ...VALID_INPUT, planWidthMm: -5 };
    const badRangeResult = ISOLATED_FOOTING_MODULE.validateInput(badRange, CES_RULE_PACK);
    assert.equal(badRangeResult.status, 'invalid');
    assert.ok(badRangeResult.issues.some((i) => i.code === 'OUT_OF_RANGE' && i.fieldPath === 'planWidthMm'));
  });

  it('accepts a complete topMat block and rejects partial topMat with field-specific feedback (Form Workflow §3D2)', () => {
    const withTopMat = structuredClone(VALID_INPUT) as Record<string, any>;
    withTopMat['reinforcement']['topMat'] = {
      topMatLowerDirection: 'alongLength',
      alongLength: { barDiameterMm: 12, spacingMm: 200 },
      alongWidth: { barDiameterMm: 12, spacingMm: 200 },
    };
    const result = ISOLATED_FOOTING_MODULE.validateInput(withTopMat, CES_RULE_PACK);
    assert.equal(result.status, 'valid');
    assert.ok(result.normalizedInput?.reinforcement.topMat);
    assert.equal(result.normalizedInput?.reinforcement.topMat?.topMatLowerDirection, 'alongLength');

    const partialTopMat = structuredClone(VALID_INPUT) as Record<string, any>;
    partialTopMat['reinforcement']['topMat'] = { alongLength: { barDiameterMm: 12, spacingMm: 200 } };
    const partial = ISOLATED_FOOTING_MODULE.validateInput(partialTopMat, CES_RULE_PACK);
    assert.equal(partial.status, 'hold-incomplete', 'partial optional blocks are never silently dropped');
    assert.ok(
      partial.issues.some(
        (i) => i.fieldPath === 'reinforcement.topMat.topMatLowerDirection' && i.code === 'MISSING_REQUIRED_FIELD',
      ),
    );
    assert.ok(
      partial.issues.some((i) => i.fieldPath === 'reinforcement.topMat.alongWidth' && i.code === 'MISSING_REQUIRED_FIELD'),
    );
  });

  it('rejects top-mat stacks that collide with the bottom mat (spec §4: cover must be accommodated)', () => {
    const colliding = structuredClone(VALID_INPUT) as Record<string, any>;
    // 4 × Ø25 layers + 2 × 50 mm covers need 200 mm; the member provides 180 mm.
    colliding['thicknessMm'] = 180;
    colliding['topLevelMm'] = -150;
    colliding['bottomLevelMm'] = -330;
    colliding['reinforcement']['bottomMat']['alongLength'] = { barDiameterMm: 25, spacingMm: 150 };
    colliding['reinforcement']['bottomMat']['alongWidth'] = { barDiameterMm: 25, spacingMm: 150 };
    colliding['reinforcement']['topMat'] = {
      topMatLowerDirection: 'alongLength',
      alongLength: { barDiameterMm: 25, spacingMm: 150 },
      alongWidth: { barDiameterMm: 25, spacingMm: 150 },
    };
    const result = ISOLATED_FOOTING_MODULE.validateInput(colliding, CES_RULE_PACK);
    assert.equal(result.status, 'invalid');
    const issue = result.issues.find((i) => i.code === 'MAT_STACK_INFEASIBLE');
    assert.ok(issue, 'mat-to-mat collision must be reported');
    assert.match(issue!.message, /cover cannot be accommodated|thickness is insufficient/i);
    assert.equal(issue!.validationClass, 'geometric-consistency');
  });

  it('rejects bar diameters and steel grades outside the Ethiopian catalog / pinned RulePack', () => {
    const offCatalog = structuredClone(VALID_INPUT) as Record<string, any>;
    offCatalog['reinforcement']['bottomMat']['alongLength']['barDiameterMm'] = 7;
    const offCatalogResult = ISOLATED_FOOTING_MODULE.validateInput(offCatalog, CES_RULE_PACK);
    assert.equal(offCatalogResult.status, 'invalid');
    assert.ok(offCatalogResult.issues.some((i) => i.code === 'BAR_DIAMETER_NOT_IN_CATALOG'));

    const notPermitted = structuredClone(VALID_INPUT) as Record<string, any>;
    notPermitted['reinforcement']['bottomMat']['alongLength']['barDiameterMm'] = 40;
    const notPermittedResult = ISOLATED_FOOTING_MODULE.validateInput(notPermitted, CES_RULE_PACK);
    assert.equal(notPermittedResult.status, 'invalid');
    assert.ok(notPermittedResult.issues.some((i) => i.code === 'BAR_APPLICABILITY_REJECTED'));

    const badGrade = { ...VALID_INPUT, steelGradeId: 'S355' };
    const badGradeResult = ISOLATED_FOOTING_MODULE.validateInput(badGrade, CES_RULE_PACK);
    assert.equal(badGradeResult.status, 'invalid');
    const gradeIssue = badGradeResult.issues.find((i) => i.fieldPath === 'steelGradeId');
    assert.ok(gradeIssue);
    assert.match(gradeIssue!.message, /grade/i);
  });

  it('flags geometric inconsistencies (levels, column bounds, covers) as geometric-consistency errors', () => {
    const levelMismatch = { ...VALID_INPUT, bottomLevelMm: -600 };
    const levelResult = ISOLATED_FOOTING_MODULE.validateInput(levelMismatch, CES_RULE_PACK);
    assert.equal(levelResult.status, 'invalid');
    const levelIssue = levelResult.issues.find((i) => i.code === 'LEVELS_INCONSISTENT_WITH_THICKNESS');
    assert.ok(levelIssue);
    assert.equal(levelIssue!.validationClass, 'geometric-consistency');

    const columnOutside = structuredClone(VALID_INPUT) as Record<string, any>;
    columnOutside['column']['positionXmm'] = 1200;
    const columnResult = ISOLATED_FOOTING_MODULE.validateInput(columnOutside, CES_RULE_PACK);
    assert.equal(columnResult.status, 'invalid');
    assert.ok(columnResult.issues.some((i) => i.code === 'COLUMN_OUTSIDE_PLAN'));

    const coversTooBig = structuredClone(VALID_INPUT) as Record<string, any>;
    coversTooBig['reinforcement']['coverBottomMm'] = 250;
    coversTooBig['reinforcement']['coverTopMm'] = 250;
    const coversResult = ISOLATED_FOOTING_MODULE.validateInput(coversTooBig, CES_RULE_PACK);
    assert.equal(coversResult.status, 'invalid');
    assert.ok(coversResult.issues.some((i) => i.code === 'COVERS_EXCEED_MEMBER'));
  });

  it('rejects bent-bar envelopes that cannot fit inside the concrete cover envelope', () => {
    const bigHooks = structuredClone(VALID_INPUT) as Record<string, any>;
    bigHooks['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 600;
    const result = ISOLATED_FOOTING_MODULE.validateInput(bigHooks, CES_RULE_PACK);
    assert.equal(result.status, 'invalid');
    const issue = result.issues.find((i) => i.code === 'BAR_ENVELOPE_FIT_FAILED');
    assert.ok(issue);
    assert.equal(issue!.validationClass, 'geometric-consistency');
  });

  it('rejects startOffsetMm on band-zoned transverse bars instead of silently approximating ADR-0004 zoning', () => {
    const offset = structuredClone(VALID_INPUT) as Record<string, any>;
    offset['reinforcement']['bottomMat']['alongWidth']['startOffsetMm'] = 100;
    const result = ISOLATED_FOOTING_MODULE.validateInput(offset, CES_RULE_PACK);
    assert.equal(result.status, 'invalid');
    const issue = result.issues.find((i) => i.code === 'BAR_DISTRIBUTION_INFEASIBLE');
    assert.ok(issue);
    assert.match(issue!.message, /startOffsetMm/);
  });

  it('advices when the stated inner mandrel is below the ES EN 1992-1-1 Table 8.1N minimum, without blocking', () => {
    const thinMandrel = structuredClone(VALID_INPUT) as Record<string, any>;
    thinMandrel['innerMandrelDiameterMm'] = 20;
    thinMandrel['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 150;
    const result = ISOLATED_FOOTING_MODULE.validateInput(thinMandrel, CES_RULE_PACK);
    assert.equal(result.status, 'valid');
    const issue = result.issues.find((i) => i.code === 'MANDREL_BELOW_EC2_MINIMUM');
    assert.ok(issue);
    assert.equal(issue!.severity, 'advisory');
    assert.equal(issue!.clauseReference, 'ES EN 1992-1-1:2015 (CES 149:2015) Clause 8.3(2), Table 8.1N');
  });

  it('computes canonical input fingerprints independent of key order, sensitive to input and RulePack', () => {
    const normalized = normalizedOf(VALID_INPUT);
    const reordered = Object.fromEntries(
      Object.entries(VALID_INPUT).reverse(),
    ) as unknown as typeof VALID_INPUT;
    const normalizedReordered = normalizedOf(reordered);

    const fp = ISOLATED_FOOTING_MODULE.computeCanonicalInputFingerprint(normalized, CES_RULE_PACK);
    const fpReordered = ISOLATED_FOOTING_MODULE.computeCanonicalInputFingerprint(
      normalizedReordered,
      CES_RULE_PACK,
    );
    assert.equal(fp, fpReordered);
    assert.equal(fp, computeCanonicalJsonSha256({ module: 'isolated-footing', input: normalized, rulePack: CES_RULE_PACK }));

    const changed = { ...normalized, thicknessMm: normalized.thicknessMm + 50 };
    assert.notEqual(
      fp,
      ISOLATED_FOOTING_MODULE.computeCanonicalInputFingerprint(changed, CES_RULE_PACK),
    );
    assert.notEqual(
      fp,
      ISOLATED_FOOTING_MODULE.computeCanonicalInputFingerprint(normalized, {
        ...CES_RULE_PACK,
        rulePackVersion: '9.9.9',
      }),
    );
  });

  it('generates deterministic, standards-attributed artifact payloads matching the ADR-0004/0005 math', async () => {
    const normalized = normalizedOf(VALID_INPUT);
    const context = makeContext();
    const first = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalized, context);
    assert.equal(first.validation.status, 'valid');
    assert.equal(first.artifacts.length, 5);

    const kinds = first.artifacts.map((a) => a.kind);
    assert.deepEqual(kinds, [
      'drawing-2d',
      'scene-3d',
      'reinforcement-schedule',
      'bar-bending-schedule',
      'export-manifest',
    ]);
    for (const draft of first.artifacts) {
      assert.equal(draft.mediaType, 'application/json');
      assert.ok(draft.payloadJson && draft.payloadJson.length > 0);
      const payload = JSON.parse(draft.payloadJson!) as Record<string, any>;
      assert.equal(payload['notice'], MANDATORY_NON_CERTIFICATION_NOTICE);
      assert.equal(payload['source']['objectId'], context.objectId);
      assert.equal(payload['source']['engineBuild'], context.engineBuild);
      assert.equal(payload['source']['rulePackId'], CES_RULE_PACK.rulePackId);
      assert.equal(payload['source']['rulePackVersion'], CES_RULE_PACK.rulePackVersion);
      assert.ok(typeof payload['source']['inputFingerprint'] === 'string');
      assert.equal(
        payload['source']['inputFingerprint'],
        ISOLATED_FOOTING_MODULE.computeCanonicalInputFingerprint(normalized, CES_RULE_PACK),
      );
      // Determinism: no timestamps inside payloads (generatedAt lives in revision provenance).
      assert.ok(!draft.payloadJson!.includes('generatedAt'));
    }

    const dependsByKind = Object.fromEntries(
      first.artifacts.map((a) => [a.kind, [a.dependsOnDeliverablePreferences, a.dependsOnBbsPreferences]]),
    );
    assert.deepEqual(dependsByKind['drawing-2d'], [true, false]);
    assert.deepEqual(dependsByKind['scene-3d'], [false, false]);
    assert.deepEqual(dependsByKind['reinforcement-schedule'], [true, true]);
    assert.deepEqual(dependsByKind['bar-bending-schedule'], [true, true]);
    assert.deepEqual(dependsByKind['export-manifest'], [false, false]);

    // Hand-derived anchors (ADR-0004 math): Ø16 @150 across W=1800, covers 50/50
    // => available = 1800-100-16 = 1684; n = floor(1684/150)+1 = 12; pitch 150;
    // first center = 50+8+17 = 75; last = 1725. Straight outer length 2400-100 = 2300.
    const drawing = JSON.parse(first.artifacts[0]!.payloadJson!) as Record<string, any>;
    const alongLengthLayer = drawing['plan']['matLayers'].find((l: any) => l.direction === 'alongLength');
    assert.equal(alongLengthLayer.count, 12);
    assert.equal(alongLengthLayer.positionsMm[0], 75);
    assert.equal(alongLengthLayer.positionsMm[11], 1725);
    assert.equal(alongLengthLayer.barDiameterMm, 16);
    assert.equal(alongLengthLayer.layer, 'lower');

    // Layer elevations from computeBottomMatLayerElevationsMm: 50+16/2 = 58; 50+16+12/2 = 72.
    assert.equal(drawing['plan']['lowerLayerCenterZMm'], 58);
    assert.equal(drawing['plan']['upperLayerCenterZMm'], 72);

    // Band zoning cross-check for the transverse group (distributed across L=2400).
    const preliminaryCount = 16; // floor((2400-100-12)/150)+1 = 16
    const bands = distributeRectangularFootingBands({
      longDimensionMm: 2400,
      shortDimensionMm: 1800,
      endClearCoverMm: 50,
      barDiameterMm: 12,
      totalBarCount: preliminaryCount,
    });
    const alongWidthLayer = drawing['plan']['matLayers'].find((l: any) => l.direction === 'alongWidth');
    assert.equal(alongWidthLayer.zoning, 'central-outer-bands');
    assert.deepEqual(alongWidthLayer.positionsMm, bands.allPositionsMm);
    assert.equal(alongWidthLayer.count, preliminaryCount);
    assert.equal(alongWidthLayer.layer, 'upper');

    // Schedules: marks are shape-deduplicated; cut lengths are the exact ADR-0005 values.
    const bbs = JSON.parse(first.artifacts[3]!.payloadJson!) as Record<string, any>;
    assert.equal(bbs['bbs']['cutLengthMethod'], 'mandrel-centerline-arc');
    assert.equal(bbs['bbs']['methodLabel'], describeBbsCutLengthMethod('mandrel-centerline-arc'));
    assert.equal(bbs['bbs']['clauseReference'], 'ES ISO 3766:2003 Clauses 7.2(e) / 7.3(e)');
    assert.equal(bbs['bbs']['innerMandrelDiameterMm'], 64);
    assert.equal(bbs['rows'].length, 2);
    const mark01 = bbs['rows'].find((r: any) => r.barMark === '01');
    const mark02 = bbs['rows'].find((r: any) => r.barMark === '02');
    assert.ok(mark01 && mark02);
    assert.equal(mark01.barDiameterMm, 16);
    assert.equal(mark01.cutLengthMm, 2300); // straight: outer length exactly
    assert.equal(mark01.quantity, 12);
    assert.equal(mark02.barDiameterMm, 12);
    assert.equal(mark02.cutLengthMm, 1700);
    assert.equal(mark02.quantity, preliminaryCount);
    const catalog16 = getRebarCatalogEntry(16);
    assert.equal(mark01.totalMassKg, Math.round(2300 * 12 * catalog16.linearMassKgPerMm * 1e6) / 1e6);
    assert.equal(bbs['totals']['barCount'], 12 + preliminaryCount);

    // Scene: concrete solids plus one centerline per bar at the computed layer elevations.
    const scene = JSON.parse(first.artifacts[1]!.payloadJson!) as Record<string, any>;
    assert.equal(scene['solids'].length, 2);
    assert.equal(scene['solids'][0].role, 'footing');
    assert.equal(scene['solids'][1].role, 'column');
    assert.equal(scene['rebarBars'].length, 12 + preliminaryCount);
    const lowerBar = scene['rebarBars'].find((b: any) => b.layer === 'lower');
    assert.equal(lowerBar.centerlineMm.length, 2);
    assert.equal(lowerBar.centerlineMm[0][2], 58);

    // Second run must be byte-identical (deterministic generation, QA-001).
    const second = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalized, makeContext());
    assert.equal(second.artifacts.length, 5);
    for (let i = 0; i < 5; i += 1) {
      assert.equal(second.artifacts[i]!.payloadJson, first.artifacts[i]!.payloadJson);
    }
  });

  it('deduplicates identical shapes into one persistent bar mark and aggregates quantities (ADR-0005)', async () => {
    const squareHooks = structuredClone(VALID_INPUT) as Record<string, any>;
    squareHooks['planLengthMm'] = 2000;
    squareHooks['planWidthMm'] = 2000;
    squareHooks['reinforcement']['bottomMat']['alongLength'] = {
      barDiameterMm: 16,
      count: 10,
      hookHeightMm: 150,
    };
    squareHooks['reinforcement']['bottomMat']['alongWidth'] = {
      barDiameterMm: 16,
      count: 10,
      hookHeightMm: 150,
    };
    const normalized = normalizedOf(squareHooks);
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalized, makeContext());
    assert.equal(generated.validation.status, 'valid');

    const bbs = JSON.parse(generated.artifacts[3]!.payloadJson!) as Record<string, any>;
    assert.equal(bbs['rows'].length, 1, 'identical shapes must share one bar mark');
    assert.equal(bbs['rows'][0].barMark, '01');
    assert.equal(bbs['rows'][0].quantity, 20);
    assert.equal(bbs['rows'][0].usedIn.length, 2);

    // Cut length cross-check against the approved geometry primitive (U-bar [150,1900,150], 2×90°).
    const expected = computeBarCutLengthMm({
      outerLegLengthsMm: [150, 1900, 150],
      bendAnglesRad: [Math.PI / 2, Math.PI / 2],
      barDiameterMm: 16,
      innerMandrelRadiusMm: 32,
      method: 'mandrel-centerline-arc',
    });
    assert.equal(bbs['rows'][0].cutLengthMm, Math.round(expected.exactCutLengthMm * 1e6) / 1e6);
    assert.deepEqual(bbs['rows'][0].bendAnglesDeg, [90, 90]);
    // BS 8666 bending dimensions: letters along the scheduled legs, free dim in parentheses.
    assert.equal(bbs['rows'][0].shapeDimensionsText, 'A=150, B=1900, (C)=150');
    assert.deepEqual(
      (bbs['rows'][0].shapeDimensions as { letter: string; isFreeDimension: boolean }[]).map((d) => d.isFreeDimension),
      [false, false, true],
    );
  });

  it('returns an invalid report with zero artifacts when generation receives an invalid input', async () => {
    const columnOutside = structuredClone(VALID_INPUT) as Record<string, any>;
    columnOutside['column']['positionXmm'] = 1200;
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(columnOutside as any, makeContext());
    assert.equal(generated.validation.status, 'invalid');
    assert.equal(generated.artifacts.length, 0);
    assert.ok(generated.validation.issues.some((i) => i.code === 'COLUMN_OUTSIDE_PLAN'));
  });

  it('maintains strict package boundary purity (engineering core + platform contracts/application only)', async () => {
    const pkgRaw = await readFile(new URL('../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { dependencies?: Record<string, string> };
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}).sort(), [
      '@axumatic/engineering-domain',
      '@axumatic/engineering-geometry',
      '@axumatic/engineering-units',
      '@axumatic/platform-application',
      '@axumatic/platform-contracts',
    ]);

    const srcRaw = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
    for (const forbidden of ['electron', 'react', 'better-sqlite3', 'sqlite', '@axumatic/data-']) {
      assert.ok(
        !srcRaw.includes(forbidden),
        `module source must not reference adapter/persistence layer '${forbidden}'`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Form & Detailing Workflow spec: optional top mat, starter bars, pedestal,
// construction details and grid reference — engineer-approved inputs only.
// ---------------------------------------------------------------------------
describe('@axumatic/module-isolated-footing (Form Workflow: optional configurations)', () => {
  function payloadOfKind(artifacts: readonly any[], kind: string): Record<string, any> {
    const draft = artifacts.find((a) => a.kind === kind)!;
    return JSON.parse(draft.payloadJson) as Record<string, any>;
  }

  it('generates top-mat bars with downturned hooks and X/Y direction integrity', async () => {
    const raw = structuredClone(VALID_INPUT) as Record<string, any>;
    raw['reinforcement']['topMat'] = {
      topMatLowerDirection: 'alongWidth',
      alongLength: { barDiameterMm: 16, spacingMm: 150, hookHeightMm: 100 },
      alongWidth: { barDiameterMm: 12, spacingMm: 150 },
    };
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalizedOf(raw), makeContext());
    assert.equal(generated.validation.status, 'valid');
    assert.equal(generated.artifacts.length, 5);

    const drawing = payloadOfKind(generated.artifacts, 'drawing-2d');
    const layers = drawing['plan']['matLayers'] as Record<string, any>[];
    assert.equal(layers.length, 4);
    const topX = layers.find((l) => l['mat'] === 'top' && l['direction'] === 'alongLength')!;
    const topY = layers.find((l) => l['mat'] === 'top' && l['direction'] === 'alongWidth')!;
    assert.equal(topX['callout'], 'Ø16 @ 150 mm c/c');
    assert.equal(topY['callout'], 'Ø12 @ 150 mm c/c');
    // X-direction bars run parallel to X (span ±(L/2 − cover)) and distribute across Y.
    assert.equal(topX['runStartMm'], -1150);
    assert.equal(topX['runEndMm'], 1150);
    assert.equal(topY['runStartMm'], -850);
    assert.equal(topY['runEndMm'], 850);
    // topMatLowerDirection 'alongWidth' => alongWidth bars occupy the LOWER (inner) top layer.
    assert.equal(topY['layer'], 'lower');
    assert.equal(topX['layer'], 'upper');

    // Section A-A (cut ⊥ X): in-plane bars run along Y (= alongWidth); X bars pierce.
    const sectionAA = (drawing['sections'] as Record<string, any>[]).find((s) => s['id'] === 'A-A')!;
    assert.equal(sectionAA['inPlaneBars'][0]['direction'], 'alongWidth');
    assert.equal(sectionAA['piercingBars'][0]['direction'], 'alongLength');

    // Scene: top-mat hooks turn DOWN (toward the footing), bottom-mat hooks turn UP.
    const scene = payloadOfKind(generated.artifacts, 'scene-3d');
    const topHooked = (scene['rebarBars'] as Record<string, any>[]).find(
      (b) => b['mat'] === 'top' && (b['centerlineMm'] as number[][]).length === 4,
    )!;
    assert.ok(topHooked['centerlineMm'][0][2] < topHooked['centerlineMm'][1][2], 'top hooks downturn');
    const bottomHooked = (scene['rebarBars'] as Record<string, any>[]).find(
      (b) => b['mat'] === 'bottom' && (b['centerlineMm'] as number[][]).length === 4,
    );
    if (bottomHooked) {
      assert.ok(bottomHooked['centerlineMm'][0][2] > bottomHooked['centerlineMm'][1][2], 'bottom hooks upturn');
    }
  });

  it('generates starter bars (rectangular-ring) with exact dowel geometry and BBS rows', async () => {
    const raw = structuredClone(VALID_INPUT) as Record<string, any>;
    raw['starterBars'] = {
      barDiameterMm: 16,
      quantity: 8,
      arrangement: 'rectangular-ring',
      offsetFromColumnFaceMm: 40,
      projectionAboveSupportMm: 400,
      embedmentIntoFootingMm: 300,
      shape: 'straight',
      connectionNote: 'Lap with column bars per engineer detail.',
    };
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalizedOf(raw), makeContext());
    assert.equal(generated.validation.status, 'valid');

    const drawing = payloadOfKind(generated.artifacts, 'drawing-2d');
    const starter = drawing['plan']['starterBars'];
    assert.equal(starter['quantity'], 8);
    assert.equal(starter['callout'], '8 Ø16 starter bars');
    assert.equal((starter['positionsMm'] as number[][]).length, 8);
    assert.match(starter['arrangementConvention'], /rectangular-ring/);
    assert.match(starter['connectionNote'], /Lap with column bars/);
    // Offset rectangle through centrelines: 400/2 − 40 = 160 mm half-size around the column.
    for (const [x, y] of starter['positionsMm'] as number[][]) {
      assert.ok(Math.abs(x) <= 160 + 1e-6 && Math.abs(y) <= 160 + 1e-6, `dowel (${x}, ${y}) on offset rectangle`);
    }

    const sectionAA = (drawing['sections'] as Record<string, any>[]).find((s) => s['id'] === 'A-A')!;
    assert.equal((sectionAA['dowels'] as unknown[]).length, 8);
    assert.equal(sectionAA['dowels'][0]['zFromMm'], 100); // 400 − 300 embedment
    assert.equal(sectionAA['dowels'][0]['zToMm'], 800); // 400 + 400 projection

    const scene = payloadOfKind(generated.artifacts, 'scene-3d');
    const dowels = (scene['rebarBars'] as Record<string, any>[]).filter((b) => b['role'] === 'starter-bar');
    assert.equal(dowels.length, 8);
    assert.ok(dowels.every((d) => (d['centerlineMm'] as number[][]).length === 2));

    // BBS row: straight dowel cut length = embedment + projection = 700 mm exactly.
    const bbs = payloadOfKind(generated.artifacts, 'bar-bending-schedule');
    const dowelRow = (bbs['rows'] as Record<string, any>[]).find((r) =>
      String(r['shapeDescription']).includes('dowel'),
    )!;
    assert.equal(dowelRow['quantity'], 8);
    assert.equal(dowelRow['cutLengthMm'], 700);
  });

  it('represents the optional pedestal in plan, sections and the 3D scene only when specified', async () => {
    const raw = structuredClone(VALID_INPUT) as Record<string, any>;
    raw['pedestal'] = { lengthMm: 900, widthMm: 900, heightMm: 300 };
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalizedOf(raw), makeContext());
    assert.equal(generated.validation.status, 'valid');

    const drawing = payloadOfKind(generated.artifacts, 'drawing-2d');
    assert.equal(drawing['plan']['pedestal']['heightMm'], 300);
    assert.deepEqual(drawing['plan']['pedestal']['outlineMm'][0], [-450, -450]);
    const sectionAA = (drawing['sections'] as Record<string, any>[]).find((s) => s['id'] === 'A-A')!;
    assert.equal(sectionAA['pedestalProfileMm']['widthMm'], 900);
    assert.equal(sectionAA['pedestalProfileMm']['heightMm'], 300);

    const scene = payloadOfKind(generated.artifacts, 'scene-3d');
    const roles = (scene['solids'] as Record<string, any>[]).map((s) => s['role']);
    assert.ok(roles.includes('pedestal'));
    const columnSolid = (scene['solids'] as Record<string, any>[]).find((s) => s['role'] === 'column')!;
    assert.equal(columnSolid['cornersMm'][0][2], 700, 'column stub rises above the pedestal (400 + 300)');
  });

  it('validates pedestal geometry against the footing and column (spec §8 messages)', () => {
    const oversized = structuredClone(VALID_INPUT) as Record<string, any>;
    oversized['pedestal'] = { lengthMm: 900, widthMm: 2000, heightMm: 300 };
    const outside = ISOLATED_FOOTING_MODULE.validateInput(oversized, CES_RULE_PACK);
    assert.equal(outside.status, 'invalid');
    const outsideIssue = outside.issues.find((i) => i.code === 'PEDESTAL_OUTSIDE_PLAN')!;
    assert.match(outsideIssue.message, /Pedestal dimensions exceed the available footing geometry/);

    const tooSmall = structuredClone(VALID_INPUT) as Record<string, any>;
    tooSmall['pedestal'] = { lengthMm: 300, widthMm: 300, heightMm: 300 };
    const columnIssue = ISOLATED_FOOTING_MODULE.validateInput(tooSmall, CES_RULE_PACK);
    assert.equal(columnIssue.status, 'invalid');
    const boundary = columnIssue.issues.find((i) => i.code === 'COLUMN_OUTSIDE_PEDESTAL')!;
    assert.match(boundary.message, /Column extends beyond the pedestal boundary/);
  });

  it('represents blinding and ground level only when specified (§5)', async () => {
    const raw = structuredClone(VALID_INPUT) as Record<string, any>;
    raw['constructionDetails'] = {
      groundLevelMm: -300,
      blinding: { thicknessMm: 50, extensionMm: 100 },
    };
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalizedOf(raw), makeContext());
    assert.equal(generated.validation.status, 'valid');

    const drawing = payloadOfKind(generated.artifacts, 'drawing-2d');
    assert.deepEqual(drawing['plan']['blinding']['outlineMm'][0], [-1300, -1000]);
    assert.equal(drawing['plan']['groundLevelMm'], -300);
    const sectionAA = (drawing['sections'] as Record<string, any>[]).find((s) => s['id'] === 'A-A')!;
    assert.equal(sectionAA['groundLevelZMm'], 250); // −300 − (−550) above the footing bottom face
    assert.equal(sectionAA['blindingProfileMm'][0][1], -50);
    assert.ok(String(drawing['plan']['notes'].join(' ')).includes('Blinding (plain concrete)'));
    assert.ok(String(drawing['plan']['notes'].join(' ')).includes('no material grade assumed'));

    const scene = payloadOfKind(generated.artifacts, 'scene-3d');
    assert.ok((scene['solids'] as Record<string, any>[]).some((s) => s['role'] === 'blinding'));

    // Absent features must not appear.
    const plain = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalizedOf(VALID_INPUT), makeContext());
    const plainDrawing = payloadOfKind(plain.artifacts, 'drawing-2d');
    assert.equal(plainDrawing['plan']['blinding'], undefined);
    assert.equal(plainDrawing['plan']['groundLevelMm'], undefined);
    assert.equal((plainDrawing['sections'] as Record<string, any>[])[0]['dowels'], undefined);
  });

  it('carries shape sketch data (code, outer legs, bends) on every schedule row', async () => {
    const raw = structuredClone(VALID_INPUT) as Record<string, any>;
    raw['reinforcement'] = {
      coverBottomMm: 50, coverTopMm: 50, coverSideMm: 50,
      bottomMatLowerDirection: 'alongLength',
      bottomMat: {
        alongLength: { barDiameterMm: 16, spacingMm: 150, hookHeightMm: 250, barShape: 'u-bar' },
        alongWidth: { barDiameterMm: 12, spacingMm: 150, hookHeightMm: 200, barShape: 'l-bar' },
      },
    };
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalizedOf(raw), makeContext());
    assert.equal(generated.validation.status, 'valid');

    const schedule = payloadOfKind(generated.artifacts, 'reinforcement-schedule');
    // Rows may sit at the payload root or inside a `schedule` block.
    let rows = (schedule['rows'] ?? schedule['schedule']?.['rows']) as Record<string, any>[] | undefined;
    if (!rows) {
      for (const value of Object.values(schedule)) {
        if (value && typeof value === 'object' && Array.isArray((value as any).rows)) rows = (value as any).rows;
      }
    }
    assert.ok(rows && rows.length >= 2, `schedule rows present (payload keys: ${Object.keys(schedule).join(', ')})`);
    const uRow = rows!.find((r) => r['shapeCode'] === '21')!;
    const lRow = rows!.find((r) => r['shapeCode'] === '11')!;
    assert.ok(uRow, 'U-bar row carries its BS 8666 shape code');
    assert.ok(lRow, 'L-bar row carries its BS 8666 shape code');
    // Sketch contract: outer legs in bar order [hook, main, hook] / [hook, main];
    // bend angles: two per U-bar, one per L-bar. Consumers derive the sketch
    // from legs + bends (main leg = longest).
    const uLegs = uRow['outerLegLengthsMm'] as number[];
    const lLegs = lRow['outerLegLengthsMm'] as number[];
    assert.ok(Array.isArray(uLegs) && uLegs.length === 3, `U-bar outer legs present (row keys: ${Object.keys(uRow).join(', ')})`);
    assert.ok(Array.isArray(lLegs) && lLegs.length === 2, 'L-bar outer legs present');
    assert.equal(Math.max(...uLegs), uLegs[1], 'U-bar main leg between the hooks');
    assert.equal((uRow['bendAnglesDeg'] as number[]).length, 2);
    assert.equal((lRow['bendAnglesDeg'] as number[]).length, 1);
  });

  it('labels the plan with the grid reference and validates starter bars against cover and bounds (§8)', async () => {
    const raw = structuredClone(VALID_INPUT) as Record<string, any>;
    raw['gridReference'] = 'A/1';
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(normalizedOf(raw), makeContext());
    const drawing = payloadOfKind(generated.artifacts, 'drawing-2d');
    assert.equal(drawing['plan']['gridReference'], 'A/1');

    const deepEmbedment = structuredClone(VALID_INPUT) as Record<string, any>;
    deepEmbedment['starterBars'] = {
      barDiameterMm: 16,
      quantity: 4,
      arrangement: 'explicit-positions',
      positions: [
        [-200, -200],
        [200, -200],
        [200, 200],
        [-200, 200],
      ],
      projectionAboveSupportMm: 400,
      embedmentIntoFootingMm: 380,
      shape: 'straight',
    };
    const result = ISOLATED_FOOTING_MODULE.validateInput(deepEmbedment, CES_RULE_PACK);
    assert.equal(result.status, 'invalid');
    const issue = result.issues.find((i) => i.code === 'STARTER_BARS_NOT_ACCOMMODATED')!;
    assert.match(issue.message, /cover cannot be accommodated/);

    const outside = structuredClone(VALID_INPUT) as Record<string, any>;
    outside['starterBars'] = {
      barDiameterMm: 16,
      quantity: 1,
      arrangement: 'explicit-positions',
      positions: [[1500, 0]],
      projectionAboveSupportMm: 400,
      embedmentIntoFootingMm: 300,
      shape: 'straight',
    };
    const outsideResult = ISOLATED_FOOTING_MODULE.validateInput(outside, CES_RULE_PACK);
    assert.equal(outsideResult.status, 'invalid');
    assert.ok(outsideResult.issues.some((i) => i.code === 'STARTER_BARS_OUTSIDE_PLAN'));
  });
});
