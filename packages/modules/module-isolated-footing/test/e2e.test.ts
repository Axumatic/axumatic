/**
 * End-to-end tests for `@axumatic/module-isolated-footing` (`OD-004`): real SQLite
 * project storage, real registry/ValidationEngine/`ElementArtifactGenerationService`,
 * real worker-thread generation — proving atomic publication, ART-001..ART-005
 * revision/provenance semantics, input-edit staleness, display-preference staleness
 * (scene-3d preserved), BBS-method staleness, and byte-identical regeneration.
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { projectStorage } from '@axumatic/data-database';
import { ProjectDomainRepository } from '@axumatic/data-repositories';
import { ETHIOPIA_CES149_2015_RULE_PACK_V1 } from '@axumatic/engineering-domain';
import { createUnitAndDraftingPreferences } from '@axumatic/engineering-units';
import {
  MANDATORY_NON_CERTIFICATION_NOTICE,
  type BuildingId,
  type RulePackBinding,
  type StructuralObjectId,
} from '@axumatic/platform-contracts';
import {
  ElementArtifactGenerationService,
  GenerationWorkerRunner,
  StructuralModuleRegistry,
  TaskTracker,
  type GenerateElementArtifactsResult,
} from '@axumatic/platform-application';
import { ISOLATED_FOOTING_MODULE } from '../src/index.ts';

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

const EXPECTED_KINDS = [
  'drawing-2d',
  'scene-3d',
  'reinforcement-schedule',
  'bar-bending-schedule',
  'export-manifest',
] as const;

interface Harness {
  readonly dir: string;
  readonly db: Awaited<ReturnType<typeof projectStorage.create>>;
  readonly repo: ProjectDomainRepository;
  readonly buildingId: BuildingId;
  readonly service: ElementArtifactGenerationService;
}

async function createHarness(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'ax-module-footing-'));
  const db = await projectStorage.create(join(dir, 'FootingModule.axp'));
  const repo = new ProjectDomainRepository(db);
  const { building } = repo.initializeProject({
    name: 'Isolated Footing Module E2E',
    preferences: createUnitAndDraftingPreferences('ethiopian-mm-standard'),
  });
  const registry = new StructuralModuleRegistry();
  registry.register(ISOLATED_FOOTING_MODULE);
  const tasks = new TaskTracker();
  const runner = new GenerationWorkerRunner({
    workerEntryUrl: new URL('./worker-entry.ts', import.meta.url),
    defaultTimeoutMs: 30_000,
  });
  const service = new ElementArtifactGenerationService({
    repository: repo,
    registry,
    runner,
    tasks,
    engineBuild: 'axumatic-test@0.1.0',
  });
  return { dir, db, repo, buildingId: building.buildingId, service };
}

async function destroyHarness(harness: Harness): Promise<void> {
  harness.db.close();
  await rm(harness.dir, { recursive: true, force: true });
}

function createFootingObject(
  harness: Harness,
  input: Record<string, unknown>,
  humanMark = 'F1',
): StructuralObjectId {
  return harness.repo.createStructuralObject({
    buildingId: harness.buildingId,
    elementType: 'isolated-footing',
    moduleId: 'isolated-footing',
    moduleSchemaVersion: 1,
    humanMark,
    authoritativeInput: input,
  }).objectId;
}

function expectStatus<T extends GenerateElementArtifactsResult['status']>(
  result: GenerateElementArtifactsResult,
  status: T,
): Extract<GenerateElementArtifactsResult, { status: T }> {
  if (result.status !== status) {
    throw new Error(`Expected generation status '${status}' but received '${result.status}'.`);
  }
  return result as Extract<GenerateElementArtifactsResult, { status: T }>;
}

describe('@axumatic/module-isolated-footing (OD-004 e2e: publication, provenance & staleness)', () => {
  it('publishes all five artifacts with ART-002 provenance and preserves last-known-good revisions across input edits', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFootingObject(harness, VALID_INPUT as unknown as Record<string, unknown>);
      const completed = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );

      const { slots, revisions } = completed.publication;
      assert.equal(slots.length, 5);
      assert.deepEqual(slots.map((s) => s.kind).sort(), [...EXPECTED_KINDS].sort());
      for (const slot of slots) {
        assert.equal(slot.freshnessState, 'current');
        assert.equal(slot.reviewState, 'draft-unreviewed');
        assert.ok(slot.currentRevisionId);
      }
      const drawingSlot = slots.find((s) => s.kind === 'drawing-2d')!;
      const sceneSlot = slots.find((s) => s.kind === 'scene-3d')!;
      assert.equal(drawingSlot.dependsOnDeliverablePreferences, true);
      assert.equal(sceneSlot.dependsOnDeliverablePreferences, false);
      assert.equal(sceneSlot.dependsOnBbsPreferences, false);

      assert.equal(revisions.length, 5);
      // Provenance binds to the object envelope fingerprint (snapshot identity guard).
      const envelope = harness.repo
        .listStructuralObjects()
        .find((o) => o.objectId === objectId)!;
      assert.ok(envelope.canonicalInputFingerprint.length === 64);
      for (const revision of revisions) {
        const provenance = revision.provenance;
        assert.equal(provenance.moduleId, 'isolated-footing');
        assert.equal(provenance.moduleVersion, '1.0.0');
        assert.equal(provenance.engineBuild, 'axumatic-test@0.1.0');
        assert.deepEqual(provenance.rulePack, CES_RULE_PACK);
        assert.equal(provenance.canonicalInputFingerprint, envelope.canonicalInputFingerprint);
        assert.equal(provenance.sourceObjectId, objectId);
        assert.equal(provenance.sourceObjectRevision, 1);
        assert.equal(provenance.limitationNotice, MANDATORY_NON_CERTIFICATION_NOTICE);
        assert.ok(provenance.outputContentSha256.length === 64);
        assert.ok(provenance.generatedAtIso.length > 0);
        assert.ok(revision.payloadJson && revision.payloadJson.length > 0);
      }

      // Input edit: thicken the footing (revision 2) — all owned slots go stale,
      // their last-known-good revisions are preserved untouched (ART-004/ART-005).
      const edited = structuredClone(VALID_INPUT) as Record<string, any>;
      edited['thicknessMm'] = 450;
      edited['bottomLevelMm'] = -600;
      harness.repo.updateStructuralObjectInput({ objectId, authoritativeInput: edited });

      const staleSlots = harness.repo.listArtifactSlotsForObject(objectId);
      assert.equal(staleSlots.length, 5);
      for (const slot of staleSlots) {
        assert.equal(slot.freshnessState, 'stale');
        assert.ok(slot.currentRevisionId, 'stale slots keep their last-known-good revision');
      }
      for (const slot of staleSlots) {
        assert.equal(harness.repo.listArtifactRevisions(slot.artifactId).length, 1);
      }

      // Regeneration: slot identities preserved (ART-001), new immutable revisions (ART-005).
      const slotIdsBefore = staleSlots.map((s) => s.artifactId).sort();
      const regen = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      assert.deepEqual(regen.publication.slots.map((s) => s.artifactId).sort(), slotIdsBefore);
      for (const slot of regen.publication.slots) {
        assert.equal(slot.freshnessState, 'current');
        assert.equal(harness.repo.listArtifactRevisions(slot.artifactId).length, 2);
      }
      const provenance = regen.publication.revisions[0]!.provenance;
      assert.equal(provenance.sourceObjectRevision, 2);
    } finally {
      await destroyHarness(harness);
    }
  });

  it('stales only deliverable-dependent slots on display-unit change and preserves the canonical 3D scene (ART-004)', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFootingObject(harness, VALID_INPUT as unknown as Record<string, unknown>);
      expectStatus(await harness.service.generateElementArtifacts({ objectId }), 'completed');

      // Display-only change (mm -> cm): deliverable fingerprint changes, BBS fingerprint does not.
      harness.repo.updateUnitAndDraftingPreferences({
        ...createUnitAndDraftingPreferences('ethiopian-mm-standard'),
        memberDimensionUnit: 'cm',
      });

      const slots = harness.repo.listArtifactSlotsForObject(objectId);
      const byKind = new Map(slots.map((s) => [s.kind, s.freshnessState]));
      assert.equal(byKind.get('drawing-2d'), 'stale');
      assert.equal(byKind.get('reinforcement-schedule'), 'stale');
      assert.equal(byKind.get('bar-bending-schedule'), 'stale');
      assert.equal(byKind.get('scene-3d'), 'current', 'canonical 3D scene must survive display-unit changes');
      assert.equal(byKind.get('export-manifest'), 'current');

      const regen = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      for (const slot of regen.publication.slots) {
        assert.equal(slot.freshnessState, 'current');
      }
    } finally {
      await destroyHarness(harness);
    }
  });

  it('stales schedules and drawings when the BBS cut-length method changes and regenerates the disclosed method', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFootingObject(harness, VALID_INPUT as unknown as Record<string, unknown>);
      expectStatus(await harness.service.generateElementArtifacts({ objectId }), 'completed');

      harness.repo.updateUnitAndDraftingPreferences({
        ...createUnitAndDraftingPreferences('ethiopian-mm-standard'),
        bbsCutLengthMethod: 'bend-deduction-2d',
      });

      const slots = harness.repo.listArtifactSlotsForObject(objectId);
      const byKind = new Map(slots.map((s) => [s.kind, s.freshnessState]));
      assert.equal(byKind.get('scene-3d'), 'current');
      assert.equal(byKind.get('export-manifest'), 'current');
      assert.equal(byKind.get('bar-bending-schedule'), 'stale');

      const regen = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      const bbsSlot = regen.publication.slots.find((s) => s.kind === 'bar-bending-schedule')!;
      const currentRevision = regen.publication.revisions.find(
        (r) => r.revisionId === bbsSlot.currentRevisionId,
      )!;
      const payload = JSON.parse(currentRevision.payloadJson!) as Record<string, any>;
      assert.equal(payload['bbs']['cutLengthMethod'], 'bend-deduction-2d');
      assert.match(payload['bbs']['methodLabel'], /2Ø Bend Deduction/);
      assert.match(payload['bbs']['disclosure'], /non-codified/);
    } finally {
      await destroyHarness(harness);
    }
  });

  it('regenerates byte-identical payloads for unchanged inputs through the real worker pipeline', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFootingObject(harness, VALID_INPUT as unknown as Record<string, unknown>);
      const first = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      const firstPayloads = new Map(
        first.publication.revisions.map((r) => [r.artifactId, r.payloadJson]),
      );
      const firstRevisionIds = new Set(first.publication.revisions.map((r) => r.revisionId));

      const second = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      for (const revision of second.publication.revisions) {
        assert.equal(revision.payloadJson, firstPayloads.get(revision.artifactId));
        assert.ok(!firstRevisionIds.has(revision.revisionId), 'regeneration appends new immutable revisions');
      }
      // New immutable revisions were appended, not mutated.
      for (const slot of second.publication.slots) {
        assert.equal(harness.repo.listArtifactRevisions(slot.artifactId).length, 2);
      }
    } finally {
      await destroyHarness(harness);
    }
  });

  it('blocks unsupported configurations with field-specific feedback and publishes nothing', async () => {
    const harness = await createHarness();
    try {
      const withTopMat = structuredClone(VALID_INPUT) as Record<string, any>;
      withTopMat['reinforcement']['topMat'] = { alongLength: { barDiameterMm: 12, spacingMm: 200 } };
      const objectId = createFootingObject(harness, withTopMat);

      const blocked = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'validation-blocked',
      );
      assert.ok(
        blocked.validation.issues.some(
          (i) => i.code === 'UNSUPPORTED_V1_CONFIGURATION' && i.fieldPath === 'reinforcement.topMat',
        ),
      );
      assert.deepEqual(harness.repo.listArtifactSlotsForObject(objectId), []);
    } finally {
      await destroyHarness(harness);
    }
  });
});
