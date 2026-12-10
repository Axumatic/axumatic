import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
  assertValidRulePackId,
  type BuildingId,
  type ModuleGenerationContext,
  type ProjectId,
  type ProjectRevisionId,
  type RulePackBinding,
  type StructuralDetailingModule,
  type StructuralObjectId,
  type TaskId,
} from '@axumatic/platform-contracts';
import {
  ElementArtifactGenerationService,
  GenerationWorkerRunner,
  JobCancelledError,
  JobTimeoutError,
  ModuleRegistryError,
  StructuralModuleRegistry,
  TaskTracker,
  TaskTransitionError,
  ValidationEngine,
  ValidationEngineError,
  type GenerateElementArtifactsResult,
  type GenerationJobRunner,
  type GenerationWorkerJob,
} from '../src/index.ts';
import {
  FIXTURE_MODULE,
  createBogusValidationClassModule,
  createInconsistentStatusModule,
  createInvalidWithoutErrorModule,
} from './fixture-module.ts';

const CES_RULE_PACK: RulePackBinding = {
  rulePackId: ETHIOPIA_CES149_2015_RULE_PACK_V1.rulePackId,
  rulePackVersion: ETHIOPIA_CES149_2015_RULE_PACK_V1.version,
};

const VALID_FIXTURE_INPUT = { widthMm: 1600, heightMm: 1200, thicknessMm: 400 } as const;

interface Harness {
  readonly dir: string;
  readonly db: Awaited<ReturnType<typeof projectStorage.create>>;
  readonly repo: ProjectDomainRepository;
  readonly buildingId: BuildingId;
  readonly registry: StructuralModuleRegistry;
  readonly tasks: TaskTracker;
  readonly runner: GenerationWorkerRunner;
  readonly service: ElementArtifactGenerationService;
}

async function createHarness(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'ax-platform-app-'));
  const db = await projectStorage.create(join(dir, 'Step3Orchestration.axp'));
  const repo = new ProjectDomainRepository(db);
  const { building } = repo.initializeProject({
    name: 'Step 3 Orchestration Fixture',
    preferences: createUnitAndDraftingPreferences('ethiopian-mm-standard'),
  });
  const registry = new StructuralModuleRegistry();
  registry.register(FIXTURE_MODULE);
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
  return { dir, db, repo, buildingId: building.buildingId, registry, tasks, runner, service };
}

async function destroyHarness(harness: Harness): Promise<void> {
  harness.db.close();
  await rm(harness.dir, { recursive: true, force: true });
}

function createFixtureObject(
  harness: Harness,
  input: Record<string, unknown>,
  humanMark = 'FX-01',
): StructuralObjectId {
  return harness.repo.createStructuralObject({
    buildingId: harness.buildingId,
    elementType: 'fixture-plate',
    moduleId: 'engineering-fixture-plate',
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

function buildUnresponsiveRunnerJob(): GenerationWorkerJob {
  return {
    jobId: randomUUID(),
    moduleId: 'engineering-fixture-plate',
    moduleVersion: '1.0.0',
    rulePack: CES_RULE_PACK,
    normalizedInput: {
      widthMm: 1600,
      heightMm: 1200,
      thicknessMm: 400,
      delaySteps: 0,
      busyLoopMs: 3000,
      failGeneration: false,
      note: '',
    },
    expectedCanonicalInputFingerprint: 'pre-computed-by-main-thread',
    context: {
      projectId: randomUUID() as ProjectId,
      projectRevisionId: randomUUID() as ProjectRevisionId,
      objectId: randomUUID() as StructuralObjectId,
      objectRevision: 1,
      elementMark: 'FX-BUSY',
      rulePack: CES_RULE_PACK,
      preferences: createUnitAndDraftingPreferences('ethiopian-mm-standard'),
      engineBuild: 'axumatic-test@0.1.0',
      taskId: randomUUID() as TaskId,
    } satisfies ModuleGenerationContext,
  };
}

describe('@axumatic/platform-application (Step 3 registry, validation, workers, cancellation & atomic publication)', () => {
  it('registers modules with strict manifest validation, frozen manifests, and deterministic lookup', () => {
    const registry = new StructuralModuleRegistry();
    const manifest = registry.register(FIXTURE_MODULE);

    assert.equal(manifest.moduleId, 'engineering-fixture-plate');
    assert.equal(manifest.shippingInPhase1, false);
    assert.ok(Object.isFrozen(manifest), 'registered manifests must be frozen');
    assert.ok(Object.isFrozen(manifest.supportedArtifactKinds));
    assert.equal(registry.size, 1);
    assert.equal(registry.has('engineering-fixture-plate'), true);
    assert.equal(registry.require('engineering-fixture-plate'), FIXTURE_MODULE);
    assert.equal(registry.manifest('engineering-fixture-plate').moduleId, 'engineering-fixture-plate');
    assert.equal(registry.shippingManifests().length, 0, 'OD-011 fixture must never ship in Phase 1');
    assert.deepEqual(
      registry.manifests().map((m) => m.moduleId),
      ['engineering-fixture-plate'],
    );

    assert.throws(
      () => registry.register(FIXTURE_MODULE),
      (err: unknown) => err instanceof ModuleRegistryError && /already registered/.test((err as Error).message),
    );
    assert.throws(() => registry.require('missing-module'), /No structural detailing module/);
    assert.throws(() => registry.manifest(42), /No structural detailing module/);

    const emptyKinds = {
      ...FIXTURE_MODULE,
      manifest: { ...FIXTURE_MODULE.manifest, moduleId: 'empty-kinds', supportedArtifactKinds: [] },
    } as unknown as StructuralDetailingModule;
    assert.throws(() => registry.register(emptyKinds), /non-empty array/);

    const unknownKind = {
      ...FIXTURE_MODULE,
      manifest: {
        ...FIXTURE_MODULE.manifest,
        moduleId: 'unknown-kind',
        supportedArtifactKinds: ['drawing-3d'],
      },
    } as unknown as StructuralDetailingModule;
    assert.throws(() => registry.register(unknownKind), /unknown artifact kind/);

    const duplicateKind = {
      ...FIXTURE_MODULE,
      manifest: {
        ...FIXTURE_MODULE.manifest,
        moduleId: 'duplicate-kind',
        supportedArtifactKinds: ['drawing-2d', 'drawing-2d'],
      },
    } as unknown as StructuralDetailingModule;
    assert.throws(() => registry.register(duplicateKind), /duplicate kind/);

    const missingMethod = {
      manifest: { ...FIXTURE_MODULE.manifest, moduleId: 'missing-method' },
      validateInput: null,
      computeCanonicalInputFingerprint: () => 'x',
      generateArtifacts: async () => ({ validation: { status: 'valid', issues: [] }, artifacts: [] }),
    } as unknown as StructuralDetailingModule;
    assert.throws(() => registry.register(missingMethod), /missing required method/);
  });

  it('validates inputs under the pinned rule pack and enforces validation-class contracts', () => {
    const registry = new StructuralModuleRegistry();
    registry.register(FIXTURE_MODULE);
    const engine = new ValidationEngine(registry);

    const ok = engine.validate({
      moduleId: 'engineering-fixture-plate',
      rawInput: { ...VALID_FIXTURE_INPUT },
      rulePack: CES_RULE_PACK,
    });
    assert.equal(ok.status, 'valid');
    assert.deepEqual(ok.normalizedInput, {
      widthMm: 1600,
      heightMm: 1200,
      thicknessMm: 400,
      delaySteps: 0,
      busyLoopMs: 0,
      failGeneration: false,
      note: '',
    });
    const rawAgain = { ...VALID_FIXTURE_INPUT };
    const second = engine.validate({
      moduleId: 'engineering-fixture-plate',
      rawInput: rawAgain,
      rulePack: CES_RULE_PACK,
    });
    assert.notEqual(second.normalizedInput, rawAgain, 'normalizedInput must be a deep clone');
    assert.deepEqual(second.normalizedInput, ok.normalizedInput, 'validateInput must be idempotent');

    const invalid = engine.validate({
      moduleId: 'engineering-fixture-plate',
      rawInput: { widthMm: -5, heightMm: 1200, thicknessMm: 400 },
      rulePack: CES_RULE_PACK,
    });
    assert.equal(invalid.status, 'invalid');
    assert.ok(
      invalid.issues.some(
        (i) =>
          i.code === 'FIXTURE_WIDTH_INVALID' &&
          i.validationClass === 'input-validity' &&
          i.severity === 'error' &&
          i.fieldPath === 'widthMm',
      ),
      'width issue must be input-validity/error with fieldPath',
    );

    assert.throws(
      () =>
        engine.validate({
          moduleId: 'engineering-fixture-plate',
          rawInput: { ...VALID_FIXTURE_INPUT },
          rulePack: { rulePackId: assertValidRulePackId('unknown-pack'), rulePackVersion: '9.9.9' },
        }),
      /not registered in this engine build/,
    );
    assert.throws(
      () => engine.validate({ moduleId: 'nope', rawInput: {}, rulePack: CES_RULE_PACK }),
      /No structural detailing module/,
    );

    const bogusRegistry = new StructuralModuleRegistry();
    bogusRegistry.register(createBogusValidationClassModule());
    bogusRegistry.register(createInconsistentStatusModule());
    bogusRegistry.register(createInvalidWithoutErrorModule());
    const bogusEngine = new ValidationEngine(bogusRegistry);

    assert.throws(
      () => bogusEngine.validate({ moduleId: 'bogus-validation-class', rawInput: {}, rulePack: CES_RULE_PACK }),
      (err: unknown) =>
        err instanceof ValidationEngineError && /invalid validationClass/.test((err as Error).message),
    );
    assert.throws(
      () => bogusEngine.validate({ moduleId: 'inconsistent-validation-status', rawInput: {}, rulePack: CES_RULE_PACK }),
      /status 'valid' while carrying error-severity issues/,
    );
    assert.throws(
      () => bogusEngine.validate({ moduleId: 'invalid-without-error', rawInput: {}, rulePack: CES_RULE_PACK }),
      /status 'invalid' without any error-severity issue/,
    );
    assert.throws(
      () =>
        bogusEngine.validate({
          moduleId: 'bogus-validation-class',
          rawInput: { weird: true },
          rulePack: CES_RULE_PACK,
        }),
      ValidationEngineError,
    );
  });

  it('enforces background task lifecycle transitions and cooperative cancellation signals', () => {
    const tracker = new TaskTracker();
    const projectId = randomUUID() as ProjectId;
    const task = tracker.begin({
      projectId,
      kind: 'generate-element-artifacts',
      sourceCanonicalFingerprint: 'fingerprint-abc',
    });
    assert.equal(task.state, 'queued');
    assert.equal(task.progressPercent, 0);
    assert.equal(tracker.get(task.taskId)?.state, 'queued');
    assert.equal(tracker.list(projectId).length, 1);
    assert.equal(tracker.isTerminal(task.taskId), false);

    assert.throws(() => tracker.complete(task.taskId), TaskTransitionError);
    assert.throws(() => tracker.progress(task.taskId, 50, 'too early'), /Cannot report progress/);
    assert.throws(() => tracker.cancel(task.taskId), /Cannot cancel/);

    const running = tracker.start(task.taskId);
    assert.equal(running.state, 'running');
    const progressing = tracker.progress(task.taskId, 42, 'Halfway there');
    assert.equal(progressing.progressPercent, 42);
    assert.equal(progressing.message, 'Halfway there');
    assert.throws(() => tracker.progress(task.taskId, 101, 'overshoot'), RangeError);
    assert.throws(() => tracker.progress(task.taskId, Number.NaN, 'nan'), RangeError);

    const cancelling = tracker.requestCancel(task.taskId);
    assert.equal(cancelling.state, 'cancelling');
    assert.ok(tracker.getSignal(task.taskId).aborted, 'requestCancel must abort the task signal');
    assert.equal(tracker.requestCancel(task.taskId).state, 'cancelling', 'cancel must be idempotent');
    assert.equal(tracker.progress(task.taskId, 50, 'still winding down').state, 'cancelling');

    const cancelled = tracker.cancel(task.taskId);
    assert.equal(cancelled.state, 'cancelled');
    assert.ok(tracker.isTerminal(task.taskId));
    assert.throws(() => tracker.start(task.taskId), /Cannot start/);
    assert.throws(() => tracker.requestCancel(task.taskId), /Cannot request cancellation/);
    assert.throws(() => tracker.getSignal('unknown-task-id'), /Unknown background task/);
    assert.throws(
      () =>
        tracker.begin({
          projectId,
          kind: 'generate-element-artifacts',
          sourceCanonicalFingerprint: 'fingerprint-abc',
          taskId: task.taskId,
        }),
      /already exists/,
    );

    const earlyFailure = tracker.begin({
      projectId,
      kind: 'generate-element-artifacts',
      sourceCanonicalFingerprint: 'fingerprint-xyz',
    });
    const failed = tracker.fail(earlyFailure.taskId, 'boom before start');
    assert.equal(failed.state, 'failed');
    assert.equal(failed.errorMessage, 'boom before start');

    const interruptedTask = tracker.begin({
      projectId,
      kind: 'generate-element-artifacts',
      sourceCanonicalFingerprint: 'fingerprint-abc',
    });
    tracker.start(interruptedTask.taskId);
    const interrupted = tracker.interrupt(interruptedTask.taskId, 'worker crashed');
    assert.equal(interrupted.state, 'interrupted');
    assert.throws(() => tracker.complete(interruptedTask.taskId), /Cannot complete/);
  });

  it('generates artifacts on a worker thread and publishes revisions atomically with provenance (OD-011)', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFixtureObject(harness, { ...VALID_FIXTURE_INPUT });
      const firstTaskId = randomUUID() as TaskId;

      const first = expectStatus(
        await harness.service.generateElementArtifacts({ objectId, taskId: firstTaskId }),
        'completed',
      );
      assert.equal(first.task.state, 'completed');
      assert.equal(first.task.progressPercent, 100);
      assert.equal(first.task.taskId, firstTaskId);
      assert.equal(first.task.sourceCanonicalFingerprint.length, 64, 'sha-256 hex of the source input');
      assert.match(first.task.message, /Published 2 artifact revision\(s\)\./);

      const slotKinds = first.publication.slots.map((s) => s.kind).sort();
      assert.deepEqual(slotKinds, ['drawing-2d', 'export-manifest']);
      for (const slot of first.publication.slots) {
        assert.equal(slot.freshnessState, 'current');
        assert.equal(slot.reviewState, 'draft-unreviewed');
        assert.equal(slot.ownerObjectId, objectId);
      }

      const drawingIndex = first.publication.slots.findIndex((s) => s.kind === 'drawing-2d');
      const drawingRevision = first.publication.revisions[drawingIndex];
      const provenance = drawingRevision.provenance;
      assert.equal(provenance.moduleId, 'engineering-fixture-plate');
      assert.equal(provenance.moduleVersion, '1.0.0');
      assert.equal(provenance.taskId, firstTaskId);
      assert.equal(provenance.sourceObjectRevision, 1);
      assert.equal(provenance.rulePack.rulePackId, CES_RULE_PACK.rulePackId);
      assert.equal(provenance.limitationNotice, MANDATORY_NON_CERTIFICATION_NOTICE);
      assert.match(provenance.canonicalInputFingerprint, /^[0-9a-f]{64}$/);
      assert.match(provenance.outputContentSha256, /^[0-9a-f]{64}$/);
      assert.equal(provenance.engineBuild, 'axumatic-test@0.1.0');

      // Deterministic output: an identical second run yields byte-identical payloads
      // and appends a new immutable revision without disturbing the first.
      const second = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      const secondDrawingIndex = second.publication.slots.findIndex((s) => s.kind === 'drawing-2d');
      assert.equal(
        second.publication.revisions[secondDrawingIndex].payloadJson,
        drawingRevision.payloadJson,
        'fixture output must be deterministic for identical inputs',
      );
      assert.notEqual(
        second.publication.revisions[secondDrawingIndex].revisionId,
        drawingRevision.revisionId,
      );

      const revisionHistory = harness.repo.listArtifactRevisions(drawingRevision.artifactId);
      assert.equal(revisionHistory.length, 2, 'artifact history must be immutable and append-only');
      assert.notEqual(revisionHistory[0].revisionId, revisionHistory[1].revisionId);
      const slotsAfter = harness.repo.listArtifactSlotsForObject(objectId);
      assert.equal(slotsAfter.length, 2);
      assert.ok(
        slotsAfter.every((s) => s.freshnessState === 'current' && s.reviewState === 'draft-unreviewed'),
        'publishing a fresh revision must reset review state',
      );
    } finally {
      await destroyHarness(harness);
    }
  });

  it('fails the task without publishing anything when input validation fails', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFixtureObject(harness, {
        widthMm: -5,
        heightMm: 1200,
        thicknessMm: 400,
      });
      const result = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'validation-blocked',
      );
      assert.equal(result.task.state, 'failed');
      assert.match(result.task.errorMessage ?? '', /Input validation invalid/);
      assert.equal(result.validation.status, 'invalid');
      assert.ok(result.validation.issues.some((i) => i.code === 'FIXTURE_WIDTH_INVALID'));
      assert.equal(
        harness.repo.listArtifactSlotsForObject(objectId).length,
        0,
        'blocked validation must never create artifact slots',
      );
    } finally {
      await destroyHarness(harness);
    }
  });

  it('rejects stale task snapshots and preserves the last valid revision', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFixtureObject(harness, { ...VALID_FIXTURE_INPUT });
      const first = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      const drawingSlot = first.publication.slots.find((s) => s.kind === 'drawing-2d')!;
      const revisionsBefore = harness.repo.listArtifactRevisions(drawingSlot.artifactId).length;
      assert.equal(revisionsBefore, 1);

      // Mutate the authoritative input after the service has snapshotted the object —
      // simulating an engineer editing the element while generation is in flight.
      const mutatingRunner: GenerationJobRunner = {
        run: async (job, options) => {
          const result = await harness.runner.run(job, options);
          harness.repo.updateStructuralObjectInput({
            objectId,
            authoritativeInput: { widthMm: 3000, heightMm: 1200, thicknessMm: 400 },
          });
          return result;
        },
      };
      const racingService = new ElementArtifactGenerationService({
        repository: harness.repo,
        registry: harness.registry,
        runner: mutatingRunner,
        tasks: harness.tasks,
        engineBuild: 'axumatic-test@0.1.0',
      });

      const result = expectStatus(
        await racingService.generateElementArtifacts({ objectId }),
        'failed',
      );
      assert.equal(result.task.state, 'failed');
      assert.match(result.errorMessage, /Stale task snapshot rejected/);

      const slotsAfter = harness.repo.listArtifactSlotsForObject(objectId);
      assert.equal(slotsAfter.length, 2, 'slots must survive the rejected publication');
      assert.ok(
        slotsAfter.every((s) => s.freshnessState === 'stale'),
        'the input edit must mark deliverables stale without deleting them',
      );
      assert.equal(
        harness.repo.listArtifactRevisions(drawingSlot.artifactId).length,
        revisionsBefore,
        'a rejected publication must not append revisions',
      );
    } finally {
      await destroyHarness(harness);
    }
  });

  it('cancels a running worker job cooperatively without publishing', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFixtureObject(harness, {
        ...VALID_FIXTURE_INPUT,
        delaySteps: 100, // ~1 s of cooperative checkpoints
      });
      const taskId = randomUUID() as TaskId;
      const pending = harness.service.generateElementArtifacts({ objectId, taskId });
      await new Promise((resolve) => setTimeout(resolve, 150));
      harness.tasks.requestCancel(taskId);

      const result = expectStatus(await pending, 'cancelled');
      assert.equal(result.task.state, 'cancelled');
      assert.equal(result.task.message, 'Generation cancelled; no artifacts published.');
      assert.equal(
        harness.repo.listArtifactSlotsForObject(objectId).length,
        0,
        'cancellation must never publish artifacts',
      );
    } finally {
      await destroyHarness(harness);
    }
  });

  it('refuses publication when cancellation arrives in the publish window', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFixtureObject(harness, { ...VALID_FIXTURE_INPUT });
      const taskId = randomUUID() as TaskId;
      const stubRunner: GenerationJobRunner = {
        run: async (job) => {
          harness.tasks.requestCancel(taskId);
          return {
            validation: { status: 'valid', issues: [] },
            artifacts: [
              {
                kind: 'drawing-2d',
                title: 'Stub drawing',
                mediaType: 'application/json',
                payloadJson: JSON.stringify({ stub: true }),
                dependsOnDeliverablePreferences: true,
                dependsOnBbsPreferences: false,
              },
            ],
            canonicalInputFingerprint: FIXTURE_MODULE.computeCanonicalInputFingerprint(
              job.normalizedInput as Parameters<typeof FIXTURE_MODULE.computeCanonicalInputFingerprint>[0],
              job.rulePack,
            ),
          };
        },
      };
      const windowService = new ElementArtifactGenerationService({
        repository: harness.repo,
        registry: harness.registry,
        runner: stubRunner,
        tasks: harness.tasks,
        engineBuild: 'axumatic-test@0.1.0',
      });

      const result = expectStatus(
        await windowService.generateElementArtifacts({ objectId, taskId }),
        'cancelled',
      );
      assert.equal(result.task.state, 'cancelled');
      assert.match(result.task.message, /Cancelled before publication/);
      assert.equal(harness.repo.listArtifactSlotsForObject(objectId).length, 0);
    } finally {
      await destroyHarness(harness);
    }
  });

  it('marks the task failed without publishing when module generation throws', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFixtureObject(harness, {
        ...VALID_FIXTURE_INPUT,
        failGeneration: true,
      });
      const result = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'failed',
      );
      assert.equal(result.task.state, 'failed');
      assert.match(result.errorMessage, /deliberate test condition/);
      assert.equal(harness.repo.listArtifactSlotsForObject(objectId).length, 0);
    } finally {
      await destroyHarness(harness);
    }
  });

  it('marks interrupted when the worker entry fails to load, preserving prior artifacts', async () => {
    const harness = await createHarness();
    try {
      const objectId = createFixtureObject(harness, { ...VALID_FIXTURE_INPUT });
      const first = expectStatus(
        await harness.service.generateElementArtifacts({ objectId }),
        'completed',
      );
      const drawingSlot = first.publication.slots.find((s) => s.kind === 'drawing-2d')!;
      const revisionBefore = harness.repo.listArtifactRevisions(drawingSlot.artifactId)[0].revisionId;

      const crashingService = new ElementArtifactGenerationService({
        repository: harness.repo,
        registry: harness.registry,
        runner: new GenerationWorkerRunner({
          workerEntryUrl: new URL('./definitely-missing-worker-entry.ts', import.meta.url),
          defaultTimeoutMs: 15_000,
        }),
        tasks: harness.tasks,
        engineBuild: 'axumatic-test@0.1.0',
      });
      const result = expectStatus(
        await crashingService.generateElementArtifacts({ objectId }),
        'interrupted',
      );
      assert.equal(result.task.state, 'interrupted');
      assert.ok(result.errorMessage.length > 0);

      const revisionsAfter = harness.repo.listArtifactRevisions(drawingSlot.artifactId);
      assert.equal(revisionsAfter.length, 1, 'an interrupted job must not append revisions');
      assert.equal(revisionsAfter[0].revisionId, revisionBefore);
      const slotsAfter = harness.repo.listArtifactSlotsForObject(objectId);
      assert.ok(
        slotsAfter.every((s) => s.freshnessState === 'current'),
        'the last valid revision stays current after an interrupted job',
      );
    } finally {
      await destroyHarness(harness);
    }
  });

  it('hard-terminates unresponsive workers on cancel and enforces job timeouts', async () => {
    const workerEntryUrl = new URL('./worker-entry.ts', import.meta.url);
    const job = buildUnresponsiveRunnerJob();

    // The fixture spins for 3000 ms ignoring cooperative cancellation — the runner's
    // grace period must hard-terminate the worker and reject with JobCancelledError.
    const cancellingRunner = new GenerationWorkerRunner({
      workerEntryUrl,
      cancelGraceMs: 150,
      defaultTimeoutMs: 30_000,
    });
    const controller = new AbortController();
    const startedAt = Date.now();
    const pending = cancellingRunner.run(job, { signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    await assert.rejects(pending, JobCancelledError);
    const elapsed = Date.now() - startedAt;
    assert.ok(
      elapsed < 2_500,
      `expected hard termination well before the 3000 ms spin; took ${elapsed} ms`,
    );

    // Timeout budget: the same unresponsive job must be terminated with JobTimeoutError.
    const timeoutRunner = new GenerationWorkerRunner({
      workerEntryUrl,
      cancelGraceMs: 100,
      defaultTimeoutMs: 250,
    });
    await assert.rejects(timeoutRunner.run(buildUnresponsiveRunnerJob()), JobTimeoutError);

    // Pre-aborted signals reject immediately without spawning a worker.
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(
      cancellingRunner.run(buildUnresponsiveRunnerJob(), { signal: aborted.signal }),
      JobCancelledError,
    );
  });

  it('rejects construction with invalid dependencies and job options', () => {
    const registry = new StructuralModuleRegistry();
    const tasks = new TaskTracker();
    assert.throws(() => new ValidationEngine(null as never), TypeError);
    assert.throws(
      () =>
        new ElementArtifactGenerationService({
          repository: null as never,
          registry,
          runner: { run: async () => ({ validation: { status: 'valid', issues: [] }, artifacts: [], canonicalInputFingerprint: null }) },
          tasks,
          engineBuild: 'x',
        }),
      /requires a ProjectDomainRepository/,
    );
    assert.throws(
      () => new GenerationWorkerRunner({ workerEntryUrl: '' }),
      /requires a workerEntryUrl/,
    );
    assert.throws(
      () => new GenerationWorkerRunner({ workerEntryUrl: 'x.ts', cancelGraceMs: -1 }),
      RangeError,
    );
    assert.throws(
      () => new GenerationWorkerRunner({ workerEntryUrl: 'x.ts', defaultTimeoutMs: 0 }),
      RangeError,
    );

    const runner = new GenerationWorkerRunner({
      workerEntryUrl: new URL('./worker-entry.ts', import.meta.url),
    });
    void runner
      .run(buildUnresponsiveRunnerJob(), { timeoutMs: -5 })
      .then(
        () => assert.fail('invalid timeout must reject'),
        (err: unknown) => assert.ok(err instanceof RangeError),
      );
  });
});
