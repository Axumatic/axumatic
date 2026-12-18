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
import {
  defaultDeliverablesWorkbookFileName,
  generateDeliverablesWorkbookBuffer,
  type DeliverableBbsRow as ExcelDeliverableBbsRow,
} from '@axumatic/exchange-excel';
import {
  defaultDeliverablePdfFileName,
  generateFootingDeliverablePdfBytes,
  type FootingDrawing2DPayloadV1 as PdfDrawingPayloadV1,
} from '@axumatic/exchange-pdf';
import {
  defaultDeliverableDxfFileName,
  generateFootingDeliverableDxfText,
  type FootingDrawing2DPayloadV1 as DxfDrawingPayloadV1,
} from '@axumatic/exchange-dxf';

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

  it('blocks incomplete optional configurations with field-specific feedback and publishes nothing', async () => {
    const harness = await createHarness();
    try {
      const withPartialTopMat = structuredClone(VALID_INPUT) as Record<string, any>;
      withPartialTopMat['reinforcement']['topMat'] = { alongLength: { barDiameterMm: 12, spacingMm: 200 } };
      const objectId = createFootingObject(harness, withPartialTopMat);

      const blocked = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'validation-blocked',
      );
      assert.ok(
        blocked.validation.issues.some(
          (i) =>
            i.code === 'MISSING_REQUIRED_FIELD' &&
            i.fieldPath === 'reinforcement.topMat.topMatLowerDirection',
        ),
      );
      assert.deepEqual(harness.repo.listArtifactSlotsForObject(objectId), []);
    } finally {
      await destroyHarness(harness);
    }
  });
});

// ---------------------------------------------------------------------------
// Step 5 integration (PR-006/FILE-005): persistent bar marks across revisions
// (ADR-0005 §3) and the payload -> deliverable export pipeline (exchange-*).
// ---------------------------------------------------------------------------

function currentPayloadOfKind(
  harness: Harness,
  publication: Extract<GenerateElementArtifactsResult, { status: 'completed' }>['publication'],
  kind: string,
): Record<string, any> {
  const slot = publication.slots.find((s) => s.kind === kind)!;
  const revision = publication.revisions.find((r) => r.revisionId === slot.currentRevisionId)!;
  return JSON.parse(revision.payloadJson!) as Record<string, any>;
}

describe('@axumatic/module-isolated-footing (Step 5: persistent bar marks + deliverable exports)', () => {
  it('keeps persistent bar marks stable across revisions and allocates fresh marks on shape change (ADR-0005 §3)', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFootingObject(harness, VALID_INPUT as unknown as Record<string, unknown>);
      expectStatus(await harness.service.generateElementArtifacts({ objectId }), 'completed');

      const records1 = harness.repo.listPersistentBarIdentityRecords(objectId);
      assert.equal(records1.length, 2);
      assert.deepEqual(records1.map((r) => r.barMark).sort(), ['01', '02']);
      assert.ok(records1.every((r) => r.activeInLatestRevision));
      assert.deepEqual(records1.map((r) => r.barMarkNumber).sort(), [1, 2]);

      // Shape-changing edit: give the alongLength bars 90° end hooks — that bending
      // shape gets a new shape key; the unchanged alongWidth shape keeps its mark.
      const edited = structuredClone(VALID_INPUT) as Record<string, any>;
      edited['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 128;
      harness.repo.updateStructuralObjectInput({ objectId, authoritativeInput: edited });
      const regen = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      const bbsRows = currentPayloadOfKind(harness, regen.publication, 'bar-bending-schedule')['rows'] as {
        barMark: string;
        shapeKey: string;
        shapeDescription: string;
      }[];

      const records2 = harness.repo.listPersistentBarIdentityRecords(objectId);
      assert.equal(records2.length, 3, 'retired shapes remain in the append-only ledger');
      assert.deepEqual(records2.map((r) => r.barMark).sort(), ['01', '02', '03']);
      const active2 = records2.filter((r) => r.activeInLatestRevision);
      assert.deepEqual(active2.map((r) => r.barMark).sort(), ['02', '03'], 'unchanged shape keeps its mark; marks are never reused');
      assert.deepEqual(records2.filter((r) => !r.activeInLatestRevision).map((r) => r.barMark).sort(), ['01']);
      // Payload marks equal ledger marks (reconcile before publish).
      assert.deepEqual(bbsRows.map((r) => r.barMark).sort(), ['02', '03']);
      assert.ok(bbsRows.every((r) => typeof r.shapeKey === 'string' && r.shapeKey.length > 8));
      assert.equal(bbsRows.find((r) => r.barMark === '03')!.shapeDescription, 'U-bar with 90 degree upturned end hooks');

      // Unchanged regeneration keeps the marks (ISO 3766:2003 Clause 6.2 — no renumbering).
      expectStatus(await harness.service.generateElementArtifacts({ objectId }), 'completed');
      const records3 = harness.repo.listPersistentBarIdentityRecords(objectId);
      assert.equal(records3.length, 3);
      assert.deepEqual(records3.filter((r) => r.activeInLatestRevision).map((r) => r.barMark).sort(), ['02', '03']);
    } finally {
      await destroyHarness(harness);
    }
  });

  it('plans U-bar and staggered L-bar footing shapes end to end (BS 8666 shape codes 21 / 11 / 00)', async () => {
    const harness = await createHarness();
    try {
      const input = structuredClone(VALID_INPUT) as Record<string, any>;
      input['reinforcement']['bottomMat']['alongLength']['barShape'] = 'l-bar';
      input['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 150;
      input['reinforcement']['bottomMat']['alongWidth']['barShape'] = 'u-bar';
      input['reinforcement']['bottomMat']['alongWidth']['hookHeightMm'] = 120;
      const objectId = createFootingObject(harness, input);
      const completed = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );

      // BBS rows carry the schedule shape codes and exact bend geometry.
      const bbsRows = currentPayloadOfKind(harness, completed.publication, 'bar-bending-schedule')['rows'] as {
        barMark: string;
        shapeCode: string;
        shapeDescription: string;
        outerLegLengthsMm: number[];
        bendAnglesDeg: number[];
      }[];
      const lRow = bbsRows.find((r) => r.shapeDescription.startsWith('L-bar'))!;
      assert.ok(lRow, 'L-bar row is scheduled');
      assert.equal(lRow.shapeCode, '11');
      assert.equal(lRow.shapeDescription, 'L-bar with 90 degree upturned end leg, staggered');
      assert.deepEqual(lRow.bendAnglesDeg, [90]);
      assert.equal(lRow.outerLegLengthsMm.length, 2);
      assert.equal(lRow.outerLegLengthsMm[0], 150);
      const uRow = bbsRows.find((r) => r.shapeDescription.startsWith('U-bar'))!;
      assert.ok(uRow, 'U-bar row is scheduled');
      assert.equal(uRow.shapeCode, '21');
      assert.equal(uRow.outerLegLengthsMm.length, 3);
      const straightRow = bbsRows.find((r) => r.shapeDescription === 'Straight bar');
      if (straightRow) assert.equal(straightRow.shapeCode, '00');

      // Schedule rows expose the same shape code for procurement.
      const scheduleRows = currentPayloadOfKind(harness, completed.publication, 'reinforcement-schedule')['rows'] as {
        shapeCode: string;
        shapeDescription: string;
      }[];
      assert.ok(scheduleRows.some((r) => r.shapeCode === '11'));
      assert.ok(scheduleRows.some((r) => r.shapeCode === '21'));

      // Drawing-2d: mat runs state their shape; section in-plane bars state which
      // run end(s) carry the out-of-plane leg.
      const drawing = currentPayloadOfKind(harness, completed.publication, 'drawing-2d');
      const matLayers = (drawing['plan'] as Record<string, unknown>)['matLayers'] as {
        barShape: string;
        hookHeightMm: number;
      }[];
      assert.ok(matLayers.some((m) => m.barShape === 'l-bar' && m.hookHeightMm === 150));
      assert.ok(matLayers.some((m) => m.barShape === 'u-bar' && m.hookHeightMm === 120));
      const inPlaneBars = (drawing['sections'] as Record<string, unknown>[]).flatMap(
        (section) => (section['inPlaneBars'] ?? []) as { barShape?: string; legEnds?: string }[],
      );
      assert.ok(inPlaneBars.some((b) => b.barShape === 'u-bar' && b.legEnds === 'both'));
      assert.ok(inPlaneBars.some((b) => b.barShape === 'l-bar' && (b.legEnds === 'start' || b.legEnds === 'end')));

      // 3D: L-bars stagger — leg at the run start on even bars, at the run end on odd bars.
      const scene = currentPayloadOfKind(harness, completed.publication, 'scene-3d');
      const matBars = scene['rebarBars'] as {
        barMark: string;
        centerlineMm: (readonly [number, number, number])[];
      }[];
      const lBars = matBars.filter((b) => b.barMark === lRow.barMark && b.centerlineMm.length === 3);
      assert.ok(lBars.length >= 2, 'staggered L-bars carry one leg each');
      assert.ok(lBars[0]!.centerlineMm[0]![2] !== lBars[0]!.centerlineMm[1]![2], 'first L-bar bends at the run start');
      assert.ok(lBars[1]!.centerlineMm[2]![2] !== lBars[1]!.centerlineMm[1]![2], 'second L-bar bends at the run end');
      const uBars = matBars.filter((b) => b.barMark === uRow.barMark && b.centerlineMm.length === 4);
      assert.ok(uBars.length >= 2, 'U-bars carry a leg at each run end');
    } finally {
      await destroyHarness(harness);
    }
  });

  it('exports the generated payloads to Excel, PDF and DXF deliverables (FILE-005 names)', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFootingObject(harness, VALID_INPUT as unknown as Record<string, unknown>);
      const completed = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );

      const drawing = currentPayloadOfKind(harness, completed.publication, 'drawing-2d');
      const schedule = currentPayloadOfKind(harness, completed.publication, 'reinforcement-schedule');
      const bbs = currentPayloadOfKind(harness, completed.publication, 'bar-bending-schedule');
      const manifest = currentPayloadOfKind(harness, completed.publication, 'export-manifest');

      const provenance = {
        projectName: 'Isolated Footing Module E2E',
        elementMark: 'F1',
        sourceObjectRevision: 1,
        inputFingerprint: manifest['source']['inputFingerprint'] as string,
        rulePackLabel: `${CES_RULE_PACK.rulePackId} @${CES_RULE_PACK.rulePackVersion}`,
        engineBuild: 'axumatic-test@0.1.0',
        generatedAtIso: new Date().toISOString(),
        reviewStatus: 'Draft for engineering review',
      };
      const bbsMethodLabel = bbs['bbs']['methodLabel'] as string;
      assert.match(bbsMethodLabel, /ISO 3766:2003/);

      const scheduleRows = (schedule['rows'] as Record<string, any>[]).map((r) => ({
        barMark: r['barMark'] as string,
        shapeDescription: r['shapeDescription'] as string,
        shapeCode: r['shapeCode'] as string | undefined,
        shapeDimensionsText: r['shapeDimensionsText'] as string | undefined,
        barDiameterMm: r['barDiameterMm'] as number,
        steelGradeId: r['steelGradeId'] as string,
        quantity: r['quantity'] as number,
        cutLengthMm: r['cutLengthMm'] as number,
        totalLengthMm: r['totalLengthMm'] as number,
        totalMassKg: r['totalMassKg'] as number,
      }));
      const bbsRows: ExcelDeliverableBbsRow[] = (bbs['rows'] as Record<string, any>[]).map((r) => ({
        barMark: r['barMark'] as string,
        shapeDescription: r['shapeDescription'] as string,
        shapeCode: r['shapeCode'] as string | undefined,
        shapeDimensionsText: r['shapeDimensionsText'] as string | undefined,
        barDiameterMm: r['barDiameterMm'] as number,
        steelGradeId: r['steelGradeId'] as string,
        quantity: r['quantity'] as number,
        cutLengthMm: r['cutLengthMm'] as number,
        totalLengthMm: r['totalLengthMm'] as number,
        totalMassKg: r['totalMassKg'] as number,
        outerLegLengthsMm: r['outerLegLengthsMm'] as number[],
        bendAnglesDeg: r['bendAnglesDeg'] as number[],
        innerMandrelDiameterMm: r['innerMandrelDiameterMm'] as number,
        cutLengthBreakdownMm: r['cutLengthBreakdownMm'] as ExcelDeliverableBbsRow['cutLengthBreakdownMm'],
      }));

      // BS 8666 bending-dimension letters: letters follow the scheduled legs and
      // the free dimension (Table 5 tolerance absorber) is parenthesized.
      for (const r of bbs['rows'] as Record<string, any>[]) {
        const dims = r['shapeDimensions'] as { letter: string; valueMm: number; isFreeDimension: boolean }[];
        const legs = r['outerLegLengthsMm'] as number[];
        const bends = r['bendAnglesDeg'] as number[];
        assert.equal(dims.length, legs.length);
        assert.equal(
          dims.filter((d) => d.isFreeDimension).length,
          bends.length > 0 && legs.length >= 2 ? 1 : 0,
        );
        assert.equal(
          r['shapeDimensionsText'],
          dims
            .map((d) => `${d.isFreeDimension ? `(${d.letter})` : d.letter}=${d.valueMm}`)
            .join(', '),
        );
      }

      // Payload marks equal ledger marks (reconcile before publish invariant).
      const ledgerMarks = harness.repo
        .listPersistentBarIdentityRecords(objectId)
        .filter((r) => r.activeInLatestRevision)
        .map((r) => r.barMark)
        .sort();
      assert.deepEqual(ledgerMarks, scheduleRows.map((r) => r.barMark).sort());

      const preferences = createUnitAndDraftingPreferences('ethiopian-mm-standard');
      const workbookBytes = await generateDeliverablesWorkbookBuffer({
        provenance,
        preferences,
        cutLengthMethodLabel: bbsMethodLabel,
        scheduleRows,
        bbsRows,
        summaryNotes: [
          `4 members — ${scheduleRows.reduce((s, r) => s + r.quantity, 0)} bars — ${scheduleRows.reduce((s, r) => s + r.totalMassKg, 0).toFixed(2)} kg total.`,
        ],
        roundingNotes: [
          `Cut lengths exact to 0.001 mm; presentation rounding step ${preferences.bbsCutLengthRoundingStepMm} mm (round to nearest) per BBS preference.`,
        ],
      });
      assert.equal(Buffer.from(workbookBytes.slice(0, 2)).toString('latin1'), 'PK', 'workbook is a ZIP container');

      const pdfBytes = await generateFootingDeliverablePdfBytes({
        provenance,
        preferences,
        drawing: drawing as unknown as PdfDrawingPayloadV1,
        bbsMethodLabel,
        scheduleRows,
        bbsRows,
        roundingNotes: [
          `Cut lengths exact to 0.001 mm; presentation rounding step ${preferences.bbsCutLengthRoundingStepMm} mm per BBS preference.`,
        ],
      });
      assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('latin1'), '%PDF-');

      const { dxfText, auditFindings } = generateFootingDeliverableDxfText({
        provenance,
        dxfInsertUnits: 'mm',
        drawing: drawing as unknown as DxfDrawingPayloadV1,
        bbsMethodLabel,
      });
      assert.equal(auditFindings.length, 0);
      assert.match(dxfText, /EOF\s*$/);
      assert.match(dxfText, /S-REBR-MAIN/);
      assert.match(dxfText, /S-TITL-BLCK/);

      // FILE-005: revision-stamped deliverable names (never silently overwritten).
      assert.equal(defaultDeliverablesWorkbookFileName(provenance), 'F1-reinforcement-schedules-rev1.xlsx');
      assert.equal(defaultDeliverablePdfFileName(provenance), 'F1-plan-rev1.pdf');
      assert.equal(defaultDeliverableDxfFileName(provenance), 'F1-plan-rev1.dxf');
    } finally {
      await destroyHarness(harness);
    }
  });
});
