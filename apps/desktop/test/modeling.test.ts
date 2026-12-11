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
