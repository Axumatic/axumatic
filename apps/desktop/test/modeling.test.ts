import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { projectStorage } from '@axumatic/data-database';
import { DesktopProjectSessionController, WorkstationDefaultsStore } from '../src/main/session-controller.ts';
import { ModelingValidationError } from '../src/main/modeling-service.ts';

const VALID_FOOTING_INPUT = {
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
];

async function createSession(): Promise<{
  dir: string;
  session: DesktopProjectSessionController;
}> {
  const dir = await mkdtemp(join(tmpdir(), 'ax-desktop-modeling-'));
  const session = new DesktopProjectSessionController({
    storage: projectStorage,
    workstationStore: new WorkstationDefaultsStore(join(dir, 'workstation.json')),
    workerEntryUrl: new URL('../src/main/module-worker.ts', import.meta.url),
  });
  await session.createProjectAtPath(join(dir, 'Modeling.axp'), 'Modeling Workspace E2E');
  return { dir, session };
}

describe('@axumatic/desktop modeling workspace (PR-003/PR-004/ART-003/TASK-002 through the real worker pipeline)', () => {
  it('rejects invalid footing input with field-specific feedback before anything persists', async () => {
    const { dir, session } = await createSession();
    try {
      const badInput = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      badInput['reinforcement']['coverBottomMm'] = 2600; // covers exceed the member
      try {
        session.modeling.createFooting(badInput);
        assert.fail('expected ModelingValidationError');
      } catch (error) {
        assert.ok(error instanceof ModelingValidationError, `unexpected error: ${String(error)}`);
        assert.ok(error.issues.length > 0);
        assert.ok(
          error.issues.some((issue) => issue.fieldPath !== null && issue.severity === 'error'),
          'PR-003: rejection feedback must be field-specific',
        );
      }
      assert.equal(session.modeling.listElements().length, 0, 'nothing persists on rejection');
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('creates an isolated footing, generates all five artifacts in a worker, and serves viewer payloads', async () => {
    const { dir, session } = await createSession();
    try {
      const modeling = session.modeling;
      assert.equal(modeling.listElements().length, 0);

      const element = modeling.createFooting(structuredClone(VALID_FOOTING_INPUT));
      assert.equal(element.humanMark, 'F1');
      assert.equal(element.authoritativeRevision, 1);
      assert.equal(modeling.listElements().length, 1);

      // TASK-002: task records expose identity, state and progress.
      const outcome = await modeling.generate(element.objectId);
      assert.equal(outcome.status, 'completed', outcome.errorMessage ?? '');
      // MODEL SUMMARY feeds on real schedule totals (no fabricated mass).
      const withSteel = modeling.listElements()[0];
      assert.equal(typeof withSteel.reinforcementSteelKg, 'number');
      assert.equal(withSteel.reinforcementSteelKg, 67.7, 'exact schedule total mass');
      const tasks = modeling.listTasks();
      assert.equal(tasks.length, 1);
      assert.equal(tasks[0]!.taskId, outcome.taskId);
      assert.ok(['completed'].includes(tasks[0]!.state));

      // ART-001/ART-003: five stable slots, all current after generation.
      const after = modeling.getElement(element.objectId)!;
      assert.deepEqual(after.slots.map((s) => s.kind).sort(), [...EXPECTED_KINDS].sort());
      assert.ok(after.slots.every((s) => s.freshnessState === 'current' && s.currentRevisionId));

      // PR-004: workspace serves the viewer payloads (plan/sections/3D/schedules).
      const workspace = modeling.getWorkspace(element.objectId)!;
      assert.deepEqual(Object.keys(workspace.payloads).sort(), [...EXPECTED_KINDS].sort());
      const drawing = workspace.payloads['drawing-2d'] as any;
      assert.equal(drawing['schema'], 'axumatic.isolated-footing.drawing-2d/v1');
      assert.equal(drawing['plan']['outlineMm'][2][0], 1200);
      assert.equal(drawing['sections'].length, 2);
      const scene = workspace.payloads['scene-3d'] as any;
      assert.equal(scene['schema'], 'axumatic.isolated-footing.scene-3d/v1');
      assert.equal(scene['rebarBars'].length, 28);
      const schedule = workspace.payloads['reinforcement-schedule'] as any;
      assert.deepEqual(schedule['rows'].map((r: any) => r['barMark']).sort(), ['01', '02']);

      // ART-003 at the UI boundary: stale output is never served to viewers.
      const edited = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      edited['thicknessMm'] = 450;
      edited['bottomLevelMm'] = -600; // keep levels consistent with the new thickness
      session.activeRepository!.updateStructuralObjectInput({
        objectId: element.objectId as never,
        authoritativeInput: edited,
      });
      const staleWorkspace = modeling.getWorkspace(element.objectId)!;
      assert.equal(staleWorkspace.element.slots.every((s) => s.freshnessState === 'stale'), true);
      assert.deepEqual(Object.keys(staleWorkspace.payloads), [], 'stale payloads are withheld');

      // Regeneration restores current payloads (new immutable revisions).
      const regen = await modeling.generate(element.objectId);
      assert.equal(regen.status, 'completed', regen.errorMessage ?? '');
      const freshWorkspace = modeling.getWorkspace(element.objectId)!;
      assert.deepEqual(Object.keys(freshWorkspace.payloads).sort(), [...EXPECTED_KINDS].sort());
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });
});


describe('@axumatic/desktop footing live preview + migration flags (spec §3/§7/§11)', () => {
  it('previews the exact engine output without persisting anything', async () => {
    const { dir, session } = await createSession();
    try {
      const preview = await session.modeling.previewFooting(VALID_FOOTING_INPUT);
      assert.equal(preview.status, 'valid');
      for (const kind of EXPECTED_KINDS) {
        assert.ok(preview.payloads[kind], `preview payload missing: ${kind}`);
      }
      assert.ok(preview.quantities, 'preview carries derived quantities');
      assert.ok((preview.quantities as Record<string, number>)['padConcreteM3']! > 0);
      assert.equal(session.modeling.listElements().length, 0, 'preview never persists elements');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports validation issues instead of a preview when the input is invalid', async () => {
    const { dir, session } = await createSession();
    try {
      const bad = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      bad['planLengthMm'] = 0;
      const preview = await session.modeling.previewFooting(bad);
      assert.equal(preview.status, 'invalid');
      assert.ok(preview.issues.length > 0);
      assert.ok(preview.issues.some((issue) => issue.fieldPath === 'planLengthMm'));
      assert.equal(session.modeling.listElements().length, 0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('previews optional features (pedestal, top mat, starter bars, blinding) in every payload', async () => {
    const { dir, session } = await createSession();
    try {
      const full = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      full['pedestal'] = { lengthMm: 900, widthMm: 900, heightMm: 300 };
      full['reinforcement']['coverTopMm'] = 50;
      full['reinforcement']['topMat'] = {
        topMatLowerDirection: 'alongLength',
        alongLength: { barDiameterMm: 12, spacingMm: 150 },
        alongWidth: { barDiameterMm: 12, spacingMm: 150 },
      };
      full['starterBars'] = {
        barDiameterMm: 16,
        quantity: 8,
        arrangement: 'rectangular-ring',
        offsetFromColumnFaceMm: 40,
        projectionAboveSupportMm: 400,
        embedmentIntoFootingMm: 300,
        shape: 'straight',
        connectionNote: 'Lap with column bars per engineer detail',
      };
      full['constructionDetails'] = {
        groundLevelMm: -300,
        blinding: { thicknessMm: 50, extensionMm: 100 },
      };
      const preview = await session.modeling.previewFooting(full);
      assert.equal(preview.status, 'valid', JSON.stringify(preview.issues));
      const drawing = preview.payloads['drawing-2d'] as any;
      assert.ok(drawing.plan.starterBars, 'plan carries starter bar callout');
      assert.equal(drawing.plan.starterBars.quantity, 8);
      assert.ok(drawing.plan.blinding, 'plan carries blinding outline');
      assert.ok(drawing.plan.pedestal, 'plan carries pedestal outline');
      assert.equal(drawing.sections[0].dowels.length, 8, 'section carries every dowel');
      assert.ok(drawing.sections[0].blindingProfileMm, 'section carries blinding profile');
      assert.ok(drawing.sections[0].groundLevelZMm !== null, 'section carries ground level');
      const scene = preview.payloads['scene-3d'] as any;
      assert.equal(scene.solids.length, 4, 'scene: blinding + footing + pedestal + column');
      assert.ok(scene.rebarBars.some((bar: any) => bar.role === 'starter-bar'));
      assert.ok(scene.rebarBars.some((bar: any) => bar.mat === 'top'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('flags legacy records: missing pedestal data and inconsistent BOF are computed, never auto-applied', async () => {
    const { dir, session } = await createSession();
    try {
      // Legacy record (18-field schema): no pedestal block -> flag, no rewrite.
      const created = session.modeling.createFooting(VALID_FOOTING_INPUT);
      const flags = created.migrationFlags;
      assert.ok(flags.some((flag) => flag.code === 'legacy-pedestal'));
      for (const flag of flags) {
        assert.ok(flag.title.length > 0, 'flags carry a human title');
        assert.ok(
          !/(ENG-|PR-|TASK-|ART-|legacy|flagged for review|phase [0-9])/i.test(flag.message),
          `product text must stay professional: ${flag.message}`,
        );
        assert.ok(!/(ENG-|PR-|TASK-|ART-)/.test(flag.title), `title must stay clean: ${flag.title}`);
      }
      assert.ok(!('pedestal' in created.authoritativeInput), 'flag is diagnostic only — input untouched');

      // Inconsistent BOF as an old database row could hold it (bypasses service validation):
      const repository = session.activeRepository!;
      const buildingId = repository.getPrimaryBuilding()!.buildingId as any;
      const legacyInput = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      legacyInput['bottomLevelMm'] = -999; // inconsistent with TOF − thickness
      repository.createStructuralObject({
        buildingId,
        elementType: 'isolated-footing',
        moduleId: 'isolated-footing',
        moduleSchemaVersion: 1,
        humanMark: 'F-OLD',
        authoritativeInput: legacyInput,
      });
      const summaries = session.modeling.listElements();
      const flagged = summaries.find((summary) => summary.humanMark === 'F-OLD');
      assert.ok(flagged, 'legacy row visible in summaries');
      assert.ok(flagged.migrationFlags.some((flag) => flag.code === 'bof-inconsistent'));
      const bofFlag = flagged.migrationFlags.find((flag) => flag.code === 'bof-inconsistent');
      assert.ok(bofFlag);
      assert.equal(bofFlag.title, 'Levels need confirmation');
      assert.ok(!/(ENG-|PR-|TASK-|legacy|flagged)/i.test(bofFlag.message));
      assert.equal(flagged.authoritativeInput['bottomLevelMm'], -999, 'stored value preserved verbatim');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});


describe('@axumatic/desktop properties inspector input editing (inline updates)', () => {
  it('applies an edit as a new input revision and marks generated slots stale', async () => {
    const { dir, session } = await createSession();
    try {
      const modeling = session.modeling;
      const element = modeling.createFooting(structuredClone(VALID_FOOTING_INPUT));
      const outcome = await modeling.generate(element.objectId);
      assert.equal(outcome.status, 'completed', outcome.errorMessage ?? '');

      const edited = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      edited['planLengthMm'] = 2600;
      edited['bottomLevelMm'] = -550;
      const updated = modeling.updateElementInput(element.objectId, edited);
      assert.equal(updated.authoritativeRevision, 2);
      assert.equal((updated.authoritativeInput as Record<string, unknown>)['planLengthMm'], 2600);

      const workspace = modeling.getWorkspace(element.objectId);
      assert.ok(workspace);
      assert.ok(
        workspace.element.slots.every((slot) => slot.freshnessState === 'stale'),
        'generated artifacts must report stale after an input edit',
      );
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('round-trips shape edits end to end: u-bar with leg applies, u-bar without leg is rejected at the field', async () => {
    const { dir, session } = await createSession();
    try {
      const modeling = session.modeling;
      const element = modeling.createFooting(structuredClone(VALID_FOOTING_INPUT));

      const shaped = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      shaped['reinforcement']['bottomMat']['alongLength']['barShape'] = 'u-bar';
      shaped['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 150;
      const updated = modeling.updateElementInput(element.objectId, shaped);
      assert.equal(updated.authoritativeRevision, 2);
      const stored = updated.authoritativeInput as Record<string, any>;
      assert.equal(stored['reinforcement']['bottomMat']['alongLength']['barShape'], 'u-bar');
      assert.equal(stored['reinforcement']['bottomMat']['alongLength']['hookHeightMm'], 150);

      const missing = structuredClone(shaped) as Record<string, any>;
      delete missing['reinforcement']['bottomMat']['alongLength']['hookHeightMm'];
      try {
        modeling.updateElementInput(element.objectId, missing);
        assert.fail('expected ModelingValidationError');
      } catch (error) {
        assert.ok(error instanceof ModelingValidationError, `unexpected error: ${String(error)}`);
        assert.ok(
          error.issues.some(
            (issue) => issue.fieldPath === 'reinforcement.bottomMat.alongLength.hookHeightMm',
          ),
          'leg-height issue maps onto the inspector field path',
        );
      }
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects an invalid edit with field-specific issues and stores nothing', async () => {
    const { dir, session } = await createSession();
    try {
      const modeling = session.modeling;
      const element = modeling.createFooting(structuredClone(VALID_FOOTING_INPUT));

      const bad = structuredClone(VALID_FOOTING_INPUT) as Record<string, any>;
      bad['reinforcement']['coverBottomMm'] = 2600;
      try {
        modeling.updateElementInput(element.objectId, bad);
        assert.fail('expected ModelingValidationError');
      } catch (error) {
        assert.ok(error instanceof ModelingValidationError, `unexpected error: ${String(error)}`);
        assert.ok(error.issues.some((issue) => issue.severity === 'error'));
      }

      const unchanged = modeling.getElement(element.objectId);
      assert.ok(unchanged);
      assert.equal(unchanged.authoritativeRevision, 1, 'rejection stores nothing');
      assert.equal(
        (unchanged.authoritativeInput as Record<string, any>)['reinforcement']['coverBottomMm'],
        50,
      );
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses to edit an unknown element', async () => {
    const { dir, session } = await createSession();
    try {
      assert.throws(
        () =>
          session.modeling.updateElementInput(
            '00000000-0000-4000-8000-000000000000',
            structuredClone(VALID_FOOTING_INPUT),
          ),
        /not found/i,
      );
    } finally {
      session.closeActiveProject();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
