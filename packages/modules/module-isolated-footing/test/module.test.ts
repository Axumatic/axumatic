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

  it('rejects topMat with a field-specific unsupported-configuration error (PR-003)', () => {
    const withTopMat = structuredClone(VALID_INPUT) as Record<string, any>;
    withTopMat['reinforcement']['topMat'] = { alongLength: { barDiameterMm: 12, spacingMm: 200 } };
    const result = ISOLATED_FOOTING_MODULE.validateInput(withTopMat, CES_RULE_PACK);
    assert.equal(result.status, 'invalid');
    const issue = result.issues.find((i) => i.code === 'UNSUPPORTED_V1_CONFIGURATION');
    assert.ok(issue);
    assert.equal(issue!.fieldPath, 'reinforcement.topMat');
    assert.match(issue!.message, /bottom mat only/);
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
  });

  it('returns an invalid report with zero artifacts when generation receives an unsupported input', async () => {
    const withTopMat = structuredClone(VALID_INPUT) as Record<string, any>;
    withTopMat['reinforcement']['topMat'] = { alongLength: { barDiameterMm: 12, spacingMm: 200 } };
    const generated = await ISOLATED_FOOTING_MODULE.generateArtifacts(withTopMat as any, makeContext());
    assert.equal(generated.validation.status, 'invalid');
    assert.equal(generated.artifacts.length, 0);
    assert.ok(generated.validation.issues.some((i) => i.code === 'UNSUPPORTED_V1_CONFIGURATION'));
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
