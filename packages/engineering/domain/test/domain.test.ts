import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { point3 } from '@axumatic/engineering-geometry';
import { createUnitAndDraftingPreferences } from '@axumatic/engineering-units';
import type {
  ArtifactId,
  ArtifactRevisionId,
  PersistentBarId,
  ProjectId,
  ProjectRevisionId,
  StructuralObjectId,
  TaskId,
} from '@axumatic/platform-contracts';
import {
  ETHIOPIA_CES149_2015_RULE_PACK_V1,
  buildArtifactProvenance,
  computeCanonicalJsonSha256,
  evaluateArtifactFreshnessAfterPreferencesChange,
  reconcilePersistentObjectBarMarks,
  resolvePinnedRulePack,
  validateBarApplicabilityUnderRulePack,
} from '../src/index.ts';

describe('@axumatic/engineering-domain (Step 2 pure domain models, RulePack & provenance)', () => {
  it('resolves pinned CES 149:2015 RulePack without silent version upgrades and enforces bar/grade/welding rules', () => {
    const pack = resolvePinnedRulePack({
      rulePackId: ETHIOPIA_CES149_2015_RULE_PACK_V1.rulePackId,
      rulePackVersion: '1.0.0',
    });
    assert.equal(pack.version, '1.0.0');

    // Unknown or future rule pack version throws explicitly rather than silently upgrading
    assert.throws(
      () =>
        resolvePinnedRulePack({
          rulePackId: ETHIOPIA_CES149_2015_RULE_PACK_V1.rulePackId,
          rulePackVersion: '99.0.0',
        }),
      /not registered in this engine build/,
    );

    // Valid B500BWR Ø16 flexural mat bar passes cleanly
    const valid16Errors = validateBarApplicabilityUnderRulePack({
      rulePack: pack,
      barRole: 'footing-flexural-mat',
      diameterMm: 16,
      steelGradeId: 'B500BWR',
    });
    assert.equal(valid16Errors.length, 0);

    // Ø6 wire is rejected for primary footing flexural mat under CES 149 RulePack
    const wire6Errors = validateBarApplicabilityUnderRulePack({
      rulePack: pack,
      barRole: 'footing-flexural-mat',
      diameterMm: 6,
      steelGradeId: 'B500BWR',
    });
    assert.equal(wire6Errors.length, 1);
    assert.match(wire6Errors[0]!, /not permitted for role/);

    // Plain 300 MPa bar is rejected under CES 149 RulePack
    const plainErrors = validateBarApplicabilityUnderRulePack({
      rulePack: pack,
      barRole: 'footing-flexural-mat',
      diameterMm: 12,
      steelGradeId: 'B300A_PLAIN',
    });
    assert.equal(plainErrors.length, 1);
    assert.match(plainErrors[0]!, /not permitted under RulePack/);
  });

  it('builds deterministic SHA-256 provenance and scopes preference-change staleness accurately', () => {
    // Key-order independent canonical JSON hashing
    assert.equal(
      computeCanonicalJsonSha256({ b: 2, a: { y: [1, 2], x: 'ok' } }),
      computeCanonicalJsonSha256({ a: { x: 'ok', y: [1, 2] }, b: 2 }),
    );

    const prefsMm = createUnitAndDraftingPreferences('ethiopian-mm-standard');
    const prefsCm = createUnitAndDraftingPreferences('ethiopian-mm-standard', {
      memberDimensionUnit: 'cm',
    });
    const prefs2d = createUnitAndDraftingPreferences('ethiopian-mm-standard', {
      bbsCutLengthMethod: 'bend-deduction-2d',
    });

    const prov = buildArtifactProvenance({
      artifactId: '550e8400-e29b-41d4-a716-446655440001' as ArtifactId,
      revisionId: '550e8400-e29b-41d4-a716-446655440002' as ArtifactRevisionId,
      projectRevisionId: '550e8400-e29b-41d4-a716-446655440003' as ProjectRevisionId,
      sourceObjectId: '550e8400-e29b-41d4-a716-446655440004' as StructuralObjectId,
      sourceObjectRevision: 1,
      moduleId: 'rc-isolated-footing',
      moduleVersion: '0.1.0',
      engineBuild: 'step2-test',
      rulePack: {
        rulePackId: ETHIOPIA_CES149_2015_RULE_PACK_V1.rulePackId,
        rulePackVersion: '1.0.0',
      },
      canonicalInputFingerprint: 'abc123',
      preferences: prefsMm,
      payloadJson: '{"ok":true}',
      taskId: '550e8400-e29b-41d4-a716-446655440005' as TaskId,
      generatedAtIso: '2026-12-09T00:00:00.000Z',
    });

    // 3D scene slot does NOT depend on display/BBS preferences -> stays 'current' when mm -> cm
    const sceneSlot = {
      artifactId: prov.artifactId,
      projectId: '550e8400-e29b-41d4-a716-446655440000' as ProjectId,
      ownerObjectId: prov.sourceObjectId,
      kind: 'scene-3d' as const,
      title: '3D Rebar Cage',
      currentRevisionId: prov.revisionId,
      freshnessState: 'current' as const,
      reviewState: 'draft-unreviewed' as const,
      dependsOnDeliverablePreferences: false,
      dependsOnBbsPreferences: false,
      updatedAtIso: '2026-12-09T00:00:00.000Z',
    };
    assert.equal(
      evaluateArtifactFreshnessAfterPreferencesChange({
        slot: sceneSlot,
        latestRevisionProvenance: prov,
        nextPreferences: prefsCm,
      }),
      'current',
    );

    // 2D drawing slot DOES depend on deliverable preferences -> becomes 'stale' when mm -> cm
    const drawingSlot = {
      ...sceneSlot,
      kind: 'drawing-2d' as const,
      dependsOnDeliverablePreferences: true,
    };
    assert.equal(
      evaluateArtifactFreshnessAfterPreferencesChange({
        slot: drawingSlot,
        latestRevisionProvenance: prov,
        nextPreferences: prefsCm,
      }),
      'stale',
    );
    assert.equal(
      evaluateArtifactFreshnessAfterPreferencesChange({
        slot: drawingSlot,
        latestRevisionProvenance: prov,
        nextPreferences: prefs2d,
      }),
      'stale',
    );
  });

  it('reconciles persistent object bar identities without renumbering existing bar marks and maintains zero adapter leakage', async () => {
    let seq = 0;
    const nextUuid = () =>
      `550e8400-e29b-41d4-a716-44665544001${++seq}` as PersistentBarId;

    const first = reconcilePersistentObjectBarMarks({
      projectId: '550e8400-e29b-41d4-a716-446655440000' as ProjectId,
      ownerObjectId: '550e8400-e29b-41d4-a716-446655440004' as StructuralObjectId,
      existingEntries: [],
      existingHighWaterMarkNumber: 1,
      candidates: [
        {
          id: 'bot-x',
          barGroupRole: 'bottom-x',
          steelGradeId: 'B500BWR',
          barDiameterMm: 16,
          innerMandrelRadiusMm: 32,
          outerCornerVerticesMm: [point3(0, 0, 0), point3(1900, 0, 0)],
        },
      ],
      createBarUuid: nextUuid,
      nowIso: '2026-12-09T00:00:00.000Z',
    });
    assert.equal(first.activeMarksByCandidateId.get('bot-x'), '01');

    // Add smaller Ø12 top bar: bot-x stays '01', top-x gets '02'
    const second = reconcilePersistentObjectBarMarks({
      projectId: '550e8400-e29b-41d4-a716-446655440000' as ProjectId,
      ownerObjectId: '550e8400-e29b-41d4-a716-446655440004' as StructuralObjectId,
      existingEntries: first.entries,
      existingHighWaterMarkNumber: first.nextHighWaterMarkNumber,
      candidates: [
        {
          id: 'top-x',
          barGroupRole: 'top-x',
          steelGradeId: 'B500BWR',
          barDiameterMm: 12,
          innerMandrelRadiusMm: 24,
          outerCornerVerticesMm: [point3(0, 0, 400), point3(1900, 0, 400)],
        },
        {
          id: 'bot-x',
          barGroupRole: 'bottom-x',
          steelGradeId: 'B500BWR',
          barDiameterMm: 16,
          innerMandrelRadiusMm: 32,
          outerCornerVerticesMm: [point3(0, 0, 0), point3(1900, 0, 0)],
        },
      ],
      createBarUuid: nextUuid,
      nowIso: '2026-12-09T00:01:00.000Z',
    });
    assert.equal(second.activeMarksByCandidateId.get('bot-x'), '01');
    assert.equal(second.activeMarksByCandidateId.get('top-x'), '02');

    // Verify zero CAD/renderer/DB adapter leakage in @axumatic/engineering-domain
    const pkgRaw = await readFile(new URL('../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { dependencies?: Record<string, string> };
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}).sort(), [
      '@axumatic/engineering-geometry',
      '@axumatic/engineering-units',
      '@axumatic/platform-contracts',
    ]);
  });
});
