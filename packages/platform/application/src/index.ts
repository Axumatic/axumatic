/**
 * Application orchestration (`@axumatic/platform-application`).
 *
 * Owns the Element-neutral application layer between the desktop shell and the engineering core:
 * - `StructuralModuleRegistry`: strict, deterministic registration of `StructuralDetailingModule`
 *   implementations with frozen manifests and zero element-specific core branches (`ENG-006`, `ENG-007`, `OD-011`).
 * - `ValidationEngine`: pre-flight input validation under a pinned, engine-resolved `RulePack`,
 *   enforcing the three permitted `ValidationClass`es (`V1 Spec §18`) and JSON-safe normalized inputs.
 * - `TaskTracker`: `BackgroundTaskRecord` lifecycle (`TASK-001`..`TASK-003`) with legal state
 *   transitions and per-task `AbortSignal`s for cooperative cancellation.
 * - `GenerationWorkerRunner` / `runModuleWorkerHost`: background execution of pure module
 *   computation on a `worker_threads` worker with cooperative cancellation (message flag +
 *   `throwIfJobCancelled()`) and a hard-terminate grace fallback; workers never touch SQLite.
 * - `ElementArtifactGenerationService`: the generate-element-artifacts use case — pre-flight,
 *   worker generation, and atomic artifact publication through `ProjectDomainRepository`
 *   (stale-snapshot guarded, last-known-good revisions always preserved on failure/cancel).
 *
 * This package is Node/Electron-main-side only and must never be imported by the renderer.
 */

import { randomUUID } from 'node:crypto';
import { Worker, parentPort } from 'node:worker_threads';
import type { ProjectDomainRepository } from '@axumatic/data-repositories';
import {
  computeCanonicalJsonSha256,
  resolvePinnedRulePack,
  type ArtifactRevisionRecord,
  type ArtifactSlotRecord,
} from '@axumatic/engineering-domain';
import {
  assertNonEmptyLabel,
  assertValidUuid,
  type ArtifactKind,
  type BackgroundTaskRecord,
  type BackgroundTaskState,
  type GeneratedArtifactDraft,
  type ModuleGenerationContext,
  type PersistentBarShapeCandidate,
  type ProjectId,
  type RulePackBinding,
  type StructuralDetailingModule,
  type StructuralModuleManifest,
  type StructuralObjectId,
  type TaskId,
  type ValidationIssue,
  type ValidationOutcomeStatus,
  type ValidationReport,
} from '@axumatic/platform-contracts';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class ModuleRegistryError extends Error {
  override readonly name: string = 'ModuleRegistryError';
}

export class ValidationEngineError extends Error {
  override readonly name: string = 'ValidationEngineError';
}

export class TaskTransitionError extends Error {
  override readonly name: string = 'TaskTransitionError';
}

/** Base class for background generation job failures. */
export class GenerationJobError extends Error {
  override readonly name: string = 'GenerationJobError';
}

/** The job was cancelled (cooperatively or by hard termination). No artifacts are published. */
export class JobCancelledError extends GenerationJobError {
  override readonly name: string = 'JobCancelledError';
}

/** The job exceeded its wall-clock budget and the worker was terminated. */
export class JobTimeoutError extends GenerationJobError {
  override readonly name: string = 'JobTimeoutError';
}

/** The worker crashed or failed to load. The task is marked `interrupted`. */
export class WorkerCrashError extends GenerationJobError {
  override readonly name: string = 'WorkerCrashError';
}

// ---------------------------------------------------------------------------
// Module registry (`ENG-006`, `ENG-007`, `OD-011`)
// ---------------------------------------------------------------------------

const SUPPORTED_ARTIFACT_KINDS: ReadonlySet<string> = new Set<ArtifactKind>([
  'drawing-2d',
  'scene-3d',
  'reinforcement-schedule',
  'bar-bending-schedule',
  'export-dxf',
  'export-dwg',
  'export-pdf',
  'export-xlsx',
  'export-manifest',
]);

function assertStructuralModuleShape(
  module: StructuralDetailingModule,
): asserts module is StructuralDetailingModule {
  if (!module || typeof module !== 'object') {
    throw new ModuleRegistryError('A structural detailing module must be an object.');
  }
  for (const method of ['validateInput', 'computeCanonicalInputFingerprint', 'generateArtifacts'] as const) {
    if (typeof module[method] !== 'function') {
      throw new ModuleRegistryError(
        `Structural detailing module is missing required method '${method}'.`,
      );
    }
  }
}

function freezeManifest(raw: StructuralModuleManifest): StructuralModuleManifest {
  if (!raw || typeof raw !== 'object') {
    throw new ModuleRegistryError('Module manifest is required.');
  }
  const moduleId = assertNonEmptyLabel(raw.moduleId, 'manifest.moduleId', 128);
  const moduleVersion = assertNonEmptyLabel(raw.moduleVersion, 'manifest.moduleVersion', 64);
  const elementType = assertNonEmptyLabel(raw.elementType, 'manifest.elementType', 64);
  const displayName = assertNonEmptyLabel(raw.displayName, 'manifest.displayName', 120);
  if (typeof raw.shippingInPhase1 !== 'boolean') {
    throw new ModuleRegistryError(
      `manifest.shippingInPhase1 for '${moduleId}' must be a boolean.`,
    );
  }
  if (!Array.isArray(raw.supportedArtifactKinds) || raw.supportedArtifactKinds.length === 0) {
    throw new ModuleRegistryError(
      `manifest.supportedArtifactKinds for '${moduleId}' must be a non-empty array.`,
    );
  }
  const seen = new Set<string>();
  for (const kind of raw.supportedArtifactKinds) {
    if (typeof kind !== 'string' || !SUPPORTED_ARTIFACT_KINDS.has(kind)) {
      throw new ModuleRegistryError(
        `manifest.supportedArtifactKinds for '${moduleId}' contains unknown artifact kind '${String(kind)}'.`,
      );
    }
    if (seen.has(kind)) {
      throw new ModuleRegistryError(
        `manifest.supportedArtifactKinds for '${moduleId}' contains duplicate kind '${kind}'.`,
      );
    }
    seen.add(kind);
  }
  return Object.freeze({
    moduleId,
    moduleVersion,
    elementType,
    displayName,
    shippingInPhase1: raw.shippingInPhase1,
    supportedArtifactKinds: Object.freeze([...raw.supportedArtifactKinds]) as readonly ArtifactKind[],
  });
}

/**
 * Deterministic registry of `StructuralDetailingModule` implementations.
 * Core services resolve modules exclusively through this registry — never through
 * element-type branches (`ENG-007`, `OD-011`).
 */
export class StructuralModuleRegistry {
  readonly #modules = new Map<string, StructuralDetailingModule>();
  readonly #manifests = new Map<string, StructuralModuleManifest>();

  register(module: StructuralDetailingModule): StructuralModuleManifest {
    assertStructuralModuleShape(module);
    const manifest = freezeManifest(module.manifest);
    if (this.#modules.has(manifest.moduleId)) {
      throw new ModuleRegistryError(
        `Module '${manifest.moduleId}' is already registered.`,
      );
    }
    this.#modules.set(manifest.moduleId, module);
    this.#manifests.set(manifest.moduleId, manifest);
    return manifest;
  }

  has(moduleId: string): boolean {
    return this.#modules.has(moduleId);
  }

  get(moduleId: string): StructuralDetailingModule | null {
    return this.#modules.get(moduleId) ?? null;
  }

  require(moduleId: unknown): StructuralDetailingModule {
    const module = typeof moduleId === 'string' ? this.#modules.get(moduleId) : undefined;
    if (!module) {
      throw new ModuleRegistryError(
        `No structural detailing module is registered for id '${String(moduleId)}'.`,
      );
    }
    return module;
  }

  manifest(moduleId: unknown): StructuralModuleManifest {
    const manifest = typeof moduleId === 'string' ? this.#manifests.get(moduleId) : undefined;
    if (!manifest) {
      throw new ModuleRegistryError(
        `No structural detailing module is registered for id '${String(moduleId)}'.`,
      );
    }
    return manifest;
  }

  manifests(): readonly StructuralModuleManifest[] {
    return Object.freeze(
      [...this.#manifests.keys()].sort().map((id) => this.#manifests.get(id)!),
    );
  }

  shippingManifests(): readonly StructuralModuleManifest[] {
    return Object.freeze(this.manifests().filter((m) => m.shippingInPhase1));
  }

  get size(): number {
    return this.#modules.size;
  }
}

// ---------------------------------------------------------------------------
// Validation engine (`V1 Spec §18`)
// ---------------------------------------------------------------------------

const VALID_OUTCOME_STATUSES: ReadonlySet<string> = new Set<ValidationOutcomeStatus>([
  'valid',
  'hold-incomplete',
  'invalid',
]);

const VALID_ISSUE_CLASSES: ReadonlySet<string> = new Set([
  'input-validity',
  'geometric-consistency',
  'output-consistency',
]);

const VALID_ISSUE_SEVERITIES: ReadonlySet<string> = new Set([
  'error',
  'warning',
  'hold-incomplete',
  'advisory',
]);

function jsonSafeClone<T>(value: T, label: string): T {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new ValidationEngineError(`${label} must be JSON-serializable.`);
  }
  if (serialized === undefined) {
    throw new ValidationEngineError(`${label} must be JSON-serializable.`);
  }
  return JSON.parse(serialized) as T;
}

export interface ValidateInputModuleInput {
  readonly moduleId: string;
  readonly rawInput: unknown;
  readonly rulePack: RulePackBinding;
}

export interface ValidatedModuleInput<TInput = unknown> extends ValidationReport {
  readonly normalizedInput: TInput;
}

/**
 * Pre-flight validation of a module's authoritative input under a pinned rule pack.
 *
 * Guarantees:
 * - The pinned `RulePackBinding` must resolve in this engine build (never silently substituted).
 * - The module's report is sanitized against the three permitted `ValidationClass`es and the
 *   declared severity vocabulary; contract breaches throw `ValidationEngineError`.
 * - `status: 'valid'` never carries `error`-severity issues; `status: 'invalid'` requires at least one.
 * - The returned `normalizedInput` is a deep JSON round-trip clone, safe for structured-clone
 *   transport into a worker; `validateInput` must be idempotent on its own normalized output.
 */
export class ValidationEngine {
  readonly #registry: StructuralModuleRegistry;

  constructor(registry: StructuralModuleRegistry) {
    if (!(registry instanceof StructuralModuleRegistry)) {
      throw new TypeError('ValidationEngine requires a StructuralModuleRegistry.');
    }
    this.#registry = registry;
  }

  validate<TInput = unknown>(input: ValidateInputModuleInput): ValidatedModuleInput<TInput> {
    resolvePinnedRulePack(input.rulePack);
    const module = this.#registry.require(input.moduleId);

    const report = module.validateInput(input.rawInput, input.rulePack);
    if (!report || typeof report !== 'object') {
      throw new ValidationEngineError(
        `Module '${input.moduleId}' validateInput() must return a ValidationReport object.`,
      );
    }
    if (typeof report.status !== 'string' || !VALID_OUTCOME_STATUSES.has(report.status)) {
      throw new ValidationEngineError(
        `Module '${input.moduleId}' returned unknown validation status '${String(report.status)}'.`,
      );
    }
    if (!Array.isArray(report.issues)) {
      throw new ValidationEngineError(
        `Module '${input.moduleId}' validateInput() must return an issues array.`,
      );
    }

    const issues: ValidationIssue[] = report.issues.map((raw, index) => {
      if (!raw || typeof raw !== 'object') {
        throw new ValidationEngineError(
          `Module '${input.moduleId}' issue #${index} must be an object.`,
        );
      }
      const code = typeof raw.code === 'string' ? raw.code.trim() : '';
      if (!code) {
        throw new ValidationEngineError(
          `Module '${input.moduleId}' issue #${index} must carry a non-empty code.`,
        );
      }
      if (typeof raw.validationClass !== 'string' || !VALID_ISSUE_CLASSES.has(raw.validationClass)) {
        throw new ValidationEngineError(
          `Module '${input.moduleId}' issue '${code}' uses invalid validationClass '${String(raw.validationClass)}'. ` +
            'Only input-validity, geometric-consistency, and output-consistency are permitted.',
        );
      }
      if (typeof raw.severity !== 'string' || !VALID_ISSUE_SEVERITIES.has(raw.severity)) {
        throw new ValidationEngineError(
          `Module '${input.moduleId}' issue '${code}' uses invalid severity '${String(raw.severity)}'.`,
        );
      }
      if (typeof raw.message !== 'string' || !raw.message.trim()) {
        throw new ValidationEngineError(
          `Module '${input.moduleId}' issue '${code}' must carry a non-empty message.`,
        );
      }
      return Object.freeze({
        code,
        validationClass: raw.validationClass as ValidationIssue['validationClass'],
        severity: raw.severity as ValidationIssue['severity'],
        ...(raw.fieldPath !== undefined ? { fieldPath: raw.fieldPath } : {}),
        message: raw.message,
        ...(raw.clauseReference !== undefined ? { clauseReference: raw.clauseReference } : {}),
      });
    });

    const hasErrorIssue = issues.some((i) => i.severity === 'error');
    if (report.status === 'valid' && hasErrorIssue) {
      throw new ValidationEngineError(
        `Module '${input.moduleId}' reported status 'valid' while carrying error-severity issues.`,
      );
    }
    if (report.status === 'invalid' && !hasErrorIssue) {
      throw new ValidationEngineError(
        `Module '${input.moduleId}' reported status 'invalid' without any error-severity issue.`,
      );
    }

    const candidate =
      'normalizedInput' in report && report.normalizedInput !== undefined
        ? report.normalizedInput
        : input.rawInput;
    const normalizedInput = jsonSafeClone(
      candidate as TInput,
      `Module '${input.moduleId}' normalizedInput`,
    );

    return Object.freeze({
      status: report.status,
      issues: Object.freeze(issues),
      normalizedInput,
    });
  }
}

// ---------------------------------------------------------------------------
// Background task lifecycle (`TASK-001`..`TASK-003`)
// ---------------------------------------------------------------------------

const TERMINAL_TASK_STATES: ReadonlySet<BackgroundTaskState> = new Set([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

const ACTIVE_TASK_STATES: readonly BackgroundTaskState[] = ['running', 'cancelling'];

const ALLOWED_TRANSITIONS: Readonly<Record<BackgroundTaskState, readonly BackgroundTaskState[]>> =
  Object.freeze({
    queued: ['running', 'cancelling', 'failed'] as readonly BackgroundTaskState[],
    running: ['completed', 'failed', 'cancelling', 'interrupted'] as readonly BackgroundTaskState[],
    cancelling: ['cancelled', 'failed', 'completed'] as readonly BackgroundTaskState[],
    completed: [] as readonly BackgroundTaskState[],
    failed: [] as readonly BackgroundTaskState[],
    cancelled: [] as readonly BackgroundTaskState[],
    interrupted: [] as readonly BackgroundTaskState[],
  });

export interface TaskTrackerBeginParams {
  readonly projectId: ProjectId;
  readonly kind: BackgroundTaskRecord['kind'];
  readonly sourceCanonicalFingerprint: string;
  readonly targetObjectId?: StructuralObjectId;
  readonly taskId?: TaskId;
  readonly nowIso?: string;
}

/**
 * In-process background task lifecycle tracker with cooperative cancellation.
 *
 * Each task owns an `AbortController`; `requestCancel()` transitions the record to
 * `cancelling` and aborts its signal, which the `GenerationWorkerRunner` observes.
 * All terminal states are immutable — records are frozen snapshots.
 */
export class TaskTracker {
  readonly #records = new Map<string, BackgroundTaskRecord>();
  readonly #controllers = new Map<string, AbortController>();

  begin(params: TaskTrackerBeginParams): BackgroundTaskRecord {
    const projectId = assertValidUuid<ProjectId>(params.projectId, 'projectId');
    const taskId = assertValidUuid<TaskId>(
      (params.taskId ?? randomUUID()) as string,
      'taskId',
    );
    if (this.#records.has(taskId)) {
      throw new TaskTransitionError(`Task '${taskId}' already exists.`);
    }
    const kind = params.kind;
    if (kind !== 'generate-element-artifacts' && kind !== 'export-deliverable-bundle') {
      throw new TaskTransitionError(`Unknown background task kind '${String(kind)}'.`);
    }
    const nowIso = params.nowIso ?? new Date().toISOString();
    const record: BackgroundTaskRecord = Object.freeze({
      taskId: taskId as TaskId,
      projectId: projectId as ProjectId,
      ...(params.targetObjectId
        ? { targetObjectId: assertValidUuid<StructuralObjectId>(params.targetObjectId, 'targetObjectId') }
        : {}),
      kind,
      state: 'queued' as const,
      progressPercent: 0,
      message: 'Queued.',
      sourceCanonicalFingerprint: assertNonEmptyLabel(
        params.sourceCanonicalFingerprint,
        'sourceCanonicalFingerprint',
        256,
      ),
      startedAtIso: nowIso,
      updatedAtIso: nowIso,
    });
    this.#records.set(taskId, record);
    this.#controllers.set(taskId, new AbortController());
    return record;
  }

  get(taskId: string): BackgroundTaskRecord | null {
    return this.#records.get(taskId) ?? null;
  }

  list(projectId?: ProjectId): readonly BackgroundTaskRecord[] {
    const all = [...this.#records.values()];
    return Object.freeze(
      projectId ? all.filter((r) => r.projectId === projectId) : all,
    );
  }

  getSignal(taskId: string): AbortSignal {
    const controller = this.#controllers.get(taskId);
    if (!controller) {
      throw new TaskTransitionError(`Unknown background task '${taskId}'.`);
    }
    return controller.signal;
  }

  #require(taskId: string): BackgroundTaskRecord {
    const record = this.#records.get(taskId);
    if (!record) {
      throw new TaskTransitionError(`Unknown background task '${taskId}'.`);
    }
    return record;
  }

  #transition(
    taskId: string,
    to: BackgroundTaskState | 'stay',
    patch: Partial<BackgroundTaskRecord>,
    action: string,
    nowIso?: string,
  ): BackgroundTaskRecord {
    const current = this.#require(taskId);
    const legal = to === 'stay'
      ? ACTIVE_TASK_STATES.includes(current.state)
      : ALLOWED_TRANSITIONS[current.state].includes(to);
    if (!legal) {
      const allowedFrom =
        to === 'stay'
          ? ACTIVE_TASK_STATES.join(', ')
          : (Object.keys(ALLOWED_TRANSITIONS) as BackgroundTaskState[])
              .filter((state) => ALLOWED_TRANSITIONS[state].includes(to))
              .join(', ') || 'none';
      throw new TaskTransitionError(
        `Cannot ${action} task '${taskId}' from state '${current.state}' (allowed from: ${allowedFrom}).`,
      );
    }
    const next: BackgroundTaskRecord = Object.freeze({
      ...current,
      ...patch,
      updatedAtIso: nowIso ?? new Date().toISOString(),
    });
    this.#records.set(taskId, next);
    return next;
  }

  start(taskId: string, nowIso?: string): BackgroundTaskRecord {
    return this.#transition(taskId, 'running', { state: 'running' }, 'start', nowIso);
  }

  progress(taskId: string, percent: number, message: string, nowIso?: string): BackgroundTaskRecord {
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      throw new RangeError(`Task progress must be within 0..100; received ${String(percent)}.`);
    }
    const safeMessage = assertNonEmptyLabel(message, 'progress message', 500);
    return this.#transition(
      taskId,
      'stay',
      { progressPercent: Math.round(percent), message: safeMessage },
      'report progress on',
      nowIso,
    );
  }

  /** Requests cooperative cancellation: `queued`/`running` → `cancelling`, aborting the task signal. */
  requestCancel(taskId: string, nowIso?: string): BackgroundTaskRecord {
    const current = this.#require(taskId);
    if (current.state === 'cancelling') {
      return current;
    }
    const next = this.#transition(
      taskId,
      'cancelling',
      { state: 'cancelling', message: 'Cancellation requested.' },
      'request cancellation of',
      nowIso,
    );
    this.#controllers.get(taskId)?.abort();
    return next;
  }

  complete(taskId: string, message?: string, nowIso?: string): BackgroundTaskRecord {
    return this.#transition(
      taskId,
      'completed',
      {
        state: 'completed',
        progressPercent: 100,
        message: assertNonEmptyLabel(message ?? 'Completed.', 'completion message', 500),
      },
      'complete',
      nowIso,
    );
  }

  fail(taskId: string, errorMessage: string, nowIso?: string): BackgroundTaskRecord {
    const safeError = assertNonEmptyLabel(errorMessage, 'errorMessage', 1000);
    return this.#transition(
      taskId,
      'failed',
      { state: 'failed', errorMessage: safeError, message: safeError },
      'fail',
      nowIso,
    );
  }

  /** Transitions a task that was already moved to `cancelling` into `cancelled`. */
  cancel(taskId: string, message?: string, nowIso?: string): BackgroundTaskRecord {
    return this.#transition(
      taskId,
      'cancelled',
      {
        state: 'cancelled',
        message: assertNonEmptyLabel(message ?? 'Cancelled.', 'cancel message', 500),
      },
      'cancel',
      nowIso,
    );
  }

  interrupt(taskId: string, errorMessage: string, nowIso?: string): BackgroundTaskRecord {
    const safeError = assertNonEmptyLabel(errorMessage, 'errorMessage', 1000);
    return this.#transition(
      taskId,
      'interrupted',
      { state: 'interrupted', errorMessage: safeError, message: safeError },
      'interrupt',
      nowIso,
    );
  }

  isTerminal(taskId: string): boolean {
    const record = this.#records.get(taskId);
    return record ? TERMINAL_TASK_STATES.has(record.state) : false;
  }
}

// ---------------------------------------------------------------------------
// Worker execution protocol
// ---------------------------------------------------------------------------

export interface GenerationWorkerJob {
  /** Correlation id — the originating `TaskId`. */
  readonly jobId: string;
  readonly moduleId: string;
  readonly moduleVersion: string;
  readonly rulePack: RulePackBinding;
  /** Deep JSON-clone-safe normalized module input. */
  readonly normalizedInput: unknown;
  /** Main-thread fingerprint; the worker must echo an identical value or publication is refused. */
  readonly expectedCanonicalInputFingerprint: string;
  readonly context: ModuleGenerationContext;
}

export interface GenerationWorkerResult {
  readonly validation: ValidationReport;
  readonly artifacts: readonly GeneratedArtifactDraft[];
  /** `null` when the worker-side validation did not succeed. */
  readonly canonicalInputFingerprint: string | null;
}

export interface RunGenerationJobOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly onProgress?: (percent: number, message: string) => void;
}

/** Injectable execution strategy — the service depends only on this shape. */
export interface GenerationJobRunner {
  run(job: GenerationWorkerJob, options?: RunGenerationJobOptions): Promise<GenerationWorkerResult>;
}

type MainToWorkerMessage =
  | { readonly type: 'generate'; readonly job: GenerationWorkerJob }
  | { readonly type: 'cancel' }
  | { readonly type: 'shutdown' };

type WorkerToMainMessage =
  | { readonly type: 'progress'; readonly jobId: string; readonly percent: number; readonly message: string }
  | {
      readonly type: 'complete';
      readonly jobId: string;
      readonly validation: ValidationReport;
      readonly artifacts: readonly GeneratedArtifactDraft[];
      readonly canonicalInputFingerprint: string | null;
    }
  | { readonly type: 'failed'; readonly jobId: string; readonly error: { readonly name: string; readonly message: string; readonly stack?: string } }
  | { readonly type: 'cancelled'; readonly jobId: string };

export interface GenerationWorkerRunnerOptions {
  /** URL of the worker entry script that calls `runModuleWorkerHost(...)`. */
  readonly workerEntryUrl: string | URL;
  /** Grace period between a cooperative cancel request and hard worker termination. */
  readonly cancelGraceMs?: number;
  readonly defaultTimeoutMs?: number;
}

const DEFAULT_CANCEL_GRACE_MS = 2_000;
const DEFAULT_JOB_TIMEOUT_MS = 120_000;

/**
 * Runs one generation job per dedicated `worker_threads` worker.
 *
 * Cancellation: aborting the provided `AbortSignal` posts a `cancel` message; the worker
 * cooperatively aborts via `throwIfJobCancelled()` at module-defined checkpoints. If the
 * worker does not acknowledge within `cancelGraceMs`, it is hard-terminated. Either way the
 * returned promise rejects with `JobCancelledError` — never with partial artifacts.
 */
export class GenerationWorkerRunner implements GenerationJobRunner {
  readonly #workerEntryUrl: string | URL;
  readonly #cancelGraceMs: number;
  readonly #defaultTimeoutMs: number;

  constructor(options: GenerationWorkerRunnerOptions) {
    if (!options || options.workerEntryUrl === undefined || options.workerEntryUrl === null || options.workerEntryUrl === '') {
      throw new TypeError('GenerationWorkerRunner requires a workerEntryUrl.');
    }
    this.#workerEntryUrl = options.workerEntryUrl;
    this.#cancelGraceMs = options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS;
    this.#defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_JOB_TIMEOUT_MS;
    if (!Number.isFinite(this.#cancelGraceMs) || this.#cancelGraceMs < 0) {
      throw new RangeError('cancelGraceMs must be a non-negative finite number.');
    }
    if (!Number.isFinite(this.#defaultTimeoutMs) || this.#defaultTimeoutMs <= 0) {
      throw new RangeError('defaultTimeoutMs must be a positive finite number.');
    }
  }

  run(job: GenerationWorkerJob, options: RunGenerationJobOptions = {}): Promise<GenerationWorkerResult> {
    const { signal, timeoutMs = this.#defaultTimeoutMs, onProgress } = options;
    if (signal?.aborted) {
      return Promise.reject(
        new JobCancelledError('Generation job was cancelled before it started.'),
      );
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(new RangeError('timeoutMs must be a positive finite number.'));
    }

    return new Promise<GenerationWorkerResult>((resolve, reject) => {
      let settled = false;
      let graceTimer: NodeJS.Timeout | null = null;
      let timeoutTimer: NodeJS.Timeout | null = null;
      const worker = new Worker(this.#workerEntryUrl);

      const cleanup = (): void => {
        if (graceTimer) clearTimeout(graceTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        graceTimer = null;
        timeoutTimer = null;
        signal?.removeEventListener('abort', onAbort);
      };

      const settle = (settleWith: () => void): void => {
        if (settled) return;
        settled = true;
        cleanup();
        void worker.terminate().catch(() => undefined);
        settleWith();
      };

      const onAbort = (): void => {
        if (settled) return;
        worker.postMessage({ type: 'cancel' } satisfies MainToWorkerMessage);
        graceTimer = setTimeout(() => {
          settle(() =>
            reject(
              new JobCancelledError(
                `Generation job '${job.jobId}' exceeded the cancellation grace period and its worker was terminated.`,
              ),
            ),
          );
        }, this.#cancelGraceMs);
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      timeoutTimer = setTimeout(() => {
        settle(() =>
          reject(
            new JobTimeoutError(
              `Generation job '${job.jobId}' exceeded its ${timeoutMs} ms budget and its worker was terminated.`,
            ),
          ),
        );
      }, timeoutMs);

      worker.on('message', (raw: WorkerToMainMessage) => {
        if (settled || !raw || typeof raw !== 'object' || raw.jobId !== job.jobId) return;
        switch (raw.type) {
          case 'progress':
            try {
              onProgress?.(raw.percent, raw.message);
            } catch {
              // Progress observers must never break job completion.
            }
            break;
          case 'complete':
            settle(() =>
              resolve(
                Object.freeze({
                  validation: raw.validation,
                  artifacts: Object.freeze([...raw.artifacts]),
                  canonicalInputFingerprint: raw.canonicalInputFingerprint,
                }),
              ),
            );
            break;
          case 'failed':
            settle(() =>
              reject(
                new GenerationJobError(
                  `Module '${job.moduleId}' failed during generation: [${raw.error.name}] ${raw.error.message}`,
                ),
              ),
            );
            break;
          case 'cancelled':
            settle(() =>
              reject(new JobCancelledError(`Generation job '${job.jobId}' was cancelled.`)),
            );
            break;
          default:
            break;
        }
      });

      worker.on('error', (error: Error) => {
        settle(() =>
          reject(
            new WorkerCrashError(
              `Generation worker for job '${job.jobId}' crashed: ${error.message}`,
              { cause: error },
            ),
          ),
        );
      });

      worker.on('exit', (code: number) => {
        if (settled) return;
        settle(() =>
          reject(
            new WorkerCrashError(
              `Generation worker for job '${job.jobId}' exited unexpectedly with code ${String(code)}.`,
            ),
          ),
        );
      });

      worker.postMessage({ type: 'generate', job } satisfies MainToWorkerMessage);
    });
  }
}

// ---------------------------------------------------------------------------
// Worker-side host
// ---------------------------------------------------------------------------

interface ActiveWorkerJob {
  readonly jobId: string;
  cancelled: boolean;
}

let hostModules: StructuralModuleRegistry | null = null;
let activeWorkerJob: ActiveWorkerJob | null = null;
let hostStarted = false;

/**
 * Cooperative cancellation checkpoint for module code running inside the worker.
 * No-op when no job is active (e.g., direct in-process execution on the main thread).
 */
export function throwIfJobCancelled(): void {
  if (activeWorkerJob?.cancelled) {
    throw new JobCancelledError(
      `Generation job '${activeWorkerJob.jobId}' was cancelled cooperatively.`,
    );
  }
}

/** Reports coarse progress for the active worker job; no-op when no job is active. */
export function reportJobProgress(percent: number, message: string): void {
  const job = activeWorkerJob;
  if (!job || !parentPort) return;
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return;
  parentPort.postMessage({
    type: 'progress',
    jobId: job.jobId,
    percent: Math.round(percent),
    message: String(message),
  } satisfies WorkerToMainMessage);
}

/**
 * Worker-thread bootstrap: registers modules and serves generation jobs from the runner.
 * Must be called exactly once, inside a `worker_threads` Worker.
 */
export function runModuleWorkerHost(modules: readonly StructuralDetailingModule[]): void {
  if (!parentPort) {
    throw new Error('runModuleWorkerHost() must be called inside a worker thread.');
  }
  if (hostStarted) {
    throw new Error('runModuleWorkerHost() was already started in this worker.');
  }
  hostStarted = true;
  const registry = new StructuralModuleRegistry();
  for (const module of modules) {
    registry.register(module);
  }
  hostModules = registry;
  const port = parentPort;

  port.on('message', (raw: MainToWorkerMessage) => {
    if (!raw || typeof raw !== 'object') return;
    switch (raw.type) {
      case 'cancel':
        if (activeWorkerJob) activeWorkerJob.cancelled = true;
        break;
      case 'shutdown':
        port.close();
        break;
      case 'generate':
        void handleGenerateJob(raw.job);
        break;
      default:
        break;
    }
  });

  async function handleGenerateJob(job: GenerationWorkerJob): Promise<void> {
    if (activeWorkerJob) {
      port.postMessage({
        type: 'failed',
        jobId: job.jobId,
        error: {
          name: 'ModuleRegistryError',
          message: 'A generation job is already active in this worker.',
        },
      } satisfies WorkerToMainMessage);
      return;
    }
    const jobState: ActiveWorkerJob = { jobId: job.jobId, cancelled: false };
    activeWorkerJob = jobState;
    try {
      const module = hostModules!.require(job.moduleId);

      // Defense-in-depth: re-validate the transported normalized input.
      const validation = module.validateInput(job.normalizedInput, job.rulePack);
      if (validation.status !== 'valid') {
        port.postMessage({
          type: 'complete',
          jobId: job.jobId,
          validation: { status: validation.status, issues: validation.issues },
          artifacts: [],
          canonicalInputFingerprint: null,
        } satisfies WorkerToMainMessage);
        return;
      }

      throwIfJobCancelled();
      const normalized = validation.normalizedInput ?? job.normalizedInput;
      const generated = await module.generateArtifacts(normalized, job.context);
      throwIfJobCancelled();

      const fingerprint = module.computeCanonicalInputFingerprint(normalized, job.rulePack);
      port.postMessage({
        type: 'complete',
        jobId: job.jobId,
        validation: generated.validation,
        artifacts: generated.artifacts,
        canonicalInputFingerprint: fingerprint,
      } satisfies WorkerToMainMessage);
    } catch (error) {
      if (error instanceof JobCancelledError || (error as Error | undefined)?.name === 'JobCancelledError') {
        port.postMessage({ type: 'cancelled', jobId: job.jobId } satisfies WorkerToMainMessage);
      } else {
        const err = error as Error;
        port.postMessage({
          type: 'failed',
          jobId: job.jobId,
          error: {
            name: err?.name ?? 'Error',
            message: err?.message ?? String(error),
            ...(err?.stack ? { stack: err.stack } : {}),
          },
        } satisfies WorkerToMainMessage);
      }
    } finally {
      if (activeWorkerJob === jobState) activeWorkerJob = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Generate-element-artifacts use case
// ---------------------------------------------------------------------------

export interface ElementArtifactGenerationServiceOptions {
  readonly repository: ProjectDomainRepository;
  readonly registry: StructuralModuleRegistry;
  readonly runner: GenerationJobRunner;
  readonly tasks: TaskTracker;
  /** Engine build identifier recorded in artifact provenance. */
  readonly engineBuild: string;
  readonly nowIso?: () => string;
}

export interface GenerateElementArtifactsParams {
  readonly objectId: StructuralObjectId;
  readonly taskId?: TaskId;
}

export type GenerateElementArtifactsResult =
  | {
      readonly status: 'completed';
      readonly task: BackgroundTaskRecord;
      readonly publication: {
        readonly slots: readonly ArtifactSlotRecord[];
        readonly revisions: readonly ArtifactRevisionRecord[];
      };
    }
  | {
      readonly status: 'validation-blocked';
      readonly task: BackgroundTaskRecord;
      readonly validation: ValidationReport;
    }
  | {
      readonly status: 'failed';
      readonly task: BackgroundTaskRecord;
      readonly errorMessage: string;
      readonly validation?: ValidationReport;
    }
  | { readonly status: 'cancelled'; readonly task: BackgroundTaskRecord }
  | {
      readonly status: 'interrupted';
      readonly task: BackgroundTaskRecord;
      readonly errorMessage: string;
    };

/**
 * The generate-element-artifacts use case (`TASK-001`, `ART-005`).
 *
 * Flow: load snapshot → registry/rule-pack pre-flight → validation + fingerprint →
 * worker generation (cooperatively cancellable) → atomic publication guarded by the
 * snapshot revision and canonical input fingerprint.
 *
 * Failure, cancellation, and stale-snapshot paths NEVER publish: the previous valid
 * artifact revisions remain current-or-stale but untouched (`ART-005`).
 */
export class ElementArtifactGenerationService {
  readonly #repository: ProjectDomainRepository;
  readonly #registry: StructuralModuleRegistry;
  readonly #runner: GenerationJobRunner;
  readonly #tasks: TaskTracker;
  readonly #validation: ValidationEngine;
  readonly #engineBuild: string;
  readonly #now: () => string;

  constructor(options: ElementArtifactGenerationServiceOptions) {
    if (!options.repository || typeof options.repository.publishElementArtifactSet !== 'function') {
      throw new TypeError('ElementArtifactGenerationService requires a ProjectDomainRepository.');
    }
    if (!(options.registry instanceof StructuralModuleRegistry)) {
      throw new TypeError('ElementArtifactGenerationService requires a StructuralModuleRegistry.');
    }
    if (!options.runner || typeof options.runner.run !== 'function') {
      throw new TypeError('ElementArtifactGenerationService requires a GenerationJobRunner.');
    }
    if (!(options.tasks instanceof TaskTracker)) {
      throw new TypeError('ElementArtifactGenerationService requires a TaskTracker.');
    }
    this.#repository = options.repository;
    this.#registry = options.registry;
    this.#runner = options.runner;
    this.#tasks = options.tasks;
    this.#validation = new ValidationEngine(options.registry);
    this.#engineBuild = assertNonEmptyLabel(options.engineBuild, 'engineBuild', 128);
    this.#now = options.nowIso ?? (() => new Date().toISOString());
  }

  get tasks(): TaskTracker {
    return this.#tasks;
  }

  /**
   * Defensive cooperative-cancel settlement: ensures the task is first moved to
   * `cancelling` (aborting its signal if needed) and then into `cancelled`,
   * tolerating races where the runner rejected before/without a cancel request.
   */
  #markCancelled(taskId: TaskId, message: string): void {
    const current = this.#tasks.get(taskId);
    if (!current || current.state === 'cancelled') return;
    if (current.state !== 'cancelling') {
      try {
        this.#tasks.requestCancel(taskId, this.#now());
      } catch {
        return; // Already terminal — nothing further to settle.
      }
    }
    try {
      this.#tasks.cancel(taskId, message, this.#now());
    } catch {
      // Settled concurrently; keep the existing terminal record.
    }
  }

  async generateElementArtifacts(
    params: GenerateElementArtifactsParams,
  ): Promise<GenerateElementArtifactsResult> {
    const objectId = assertValidUuid<StructuralObjectId>(params.objectId, 'objectId');

    // --- Synchronous pre-flight (programmer/data errors throw; no task record needed) ---
    const project = this.#repository.getProject();
    if (!project) {
      throw new Error('Project domain is not initialized; cannot generate element artifacts.');
    }
    const envelope = this.#repository.getStructuralObject(objectId);
    if (!envelope) {
      throw new Error(`Structural object not found: ${objectId}`);
    }
    const module = this.#registry.require(envelope.moduleId);
    const manifest = this.#registry.manifest(envelope.moduleId);
    if (manifest.elementType !== envelope.elementType) {
      throw new Error(
        `Module '${manifest.moduleId}' is registered for element type '${manifest.elementType}' but object '${objectId}' is of type '${envelope.elementType}'.`,
      );
    }
    const rulePack = project.pinnedRulePack;
    resolvePinnedRulePack(rulePack);

    const task = this.#tasks.begin({
      projectId: project.projectId,
      kind: 'generate-element-artifacts',
      targetObjectId: objectId,
      sourceCanonicalFingerprint: envelope.canonicalInputFingerprint,
      ...(params.taskId ? { taskId: params.taskId } : {}),
      nowIso: this.#now(),
    });
    const taskId = task.taskId;

    // --- Validation + canonical fingerprint pre-flight ---
    let validation: ValidatedModuleInput;
    let canonicalInputFingerprint: string;
    try {
      validation = this.#validation.validate({
        moduleId: envelope.moduleId,
        rawInput: envelope.authoritativeInput,
        rulePack,
      });
      canonicalInputFingerprint = module.computeCanonicalInputFingerprint(
        validation.normalizedInput,
        rulePack,
      );
      if (typeof canonicalInputFingerprint !== 'string' || !canonicalInputFingerprint) {
        throw new ValidationEngineError(
          `Module '${envelope.moduleId}' returned an empty canonical input fingerprint.`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#tasks.fail(taskId, message, this.#now());
      return {
        status: 'failed',
        task: this.#tasks.get(taskId)!,
        errorMessage: message,
      };
    }

    if (validation.status !== 'valid') {
      const summary = `Input validation ${validation.status} (${validation.issues.length} issue(s)).`;
      this.#tasks.fail(taskId, summary, this.#now());
      return {
        status: 'validation-blocked',
        task: this.#tasks.get(taskId)!,
        validation,
      };
    }

    // --- Worker generation (cooperatively cancellable) ---
    this.#tasks.start(taskId, this.#now());
    // Persistent bar-mark ledger snapshot (`ADR-0005` §3): modules assign edit-stable
    // marks from this state; reconciliation persists them after successful generation.
    const barLedgerEntries = this.#repository.listPersistentBarIdentityRecords(objectId);
    let nextAvailableBarMarkNumber = 1;
    for (const entry of barLedgerEntries) {
      if (entry.barMarkNumber >= nextAvailableBarMarkNumber) {
        nextAvailableBarMarkNumber = entry.barMarkNumber + 1;
      }
    }
    const context: ModuleGenerationContext = {
      projectId: project.projectId,
      projectRevisionId: project.currentProjectRevisionId,
      objectId,
      objectRevision: envelope.authoritativeRevision,
      elementMark: envelope.humanMark,
      rulePack,
      preferences: project.preferences,
      engineBuild: this.#engineBuild,
      taskId,
      persistentBarMarks: {
        entries: barLedgerEntries.map((entry) => ({
          shapeKey: entry.shapeKey,
          barMark: entry.barMark,
          barMarkNumber: entry.barMarkNumber,
        })),
        nextAvailableBarMarkNumber,
      },
    };
    const job: GenerationWorkerJob = {
      jobId: taskId,
      moduleId: manifest.moduleId,
      moduleVersion: manifest.moduleVersion,
      rulePack,
      normalizedInput: validation.normalizedInput,
      expectedCanonicalInputFingerprint: canonicalInputFingerprint,
      context,
    };

    let workerResult: GenerationWorkerResult;
    try {
      workerResult = await this.#runner.run(job, {
        signal: this.#tasks.getSignal(taskId),
        onProgress: (percent, message) => {
          try {
            this.#tasks.progress(taskId, percent, message, this.#now());
          } catch {
            // Progress is advisory; never fail a settled task over it.
          }
        },
      });
    } catch (error) {
      if (error instanceof JobCancelledError) {
        this.#markCancelled(taskId, 'Generation cancelled; no artifacts published.');
        return { status: 'cancelled', task: this.#tasks.get(taskId)! };
      }
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof WorkerCrashError) {
        this.#tasks.interrupt(taskId, message, this.#now());
        return { status: 'interrupted', task: this.#tasks.get(taskId)!, errorMessage: message };
      }
      this.#tasks.fail(taskId, message, this.#now());
      return { status: 'failed', task: this.#tasks.get(taskId)!, errorMessage: message };
    }

    // --- Publish-window cancellation check ---
    if (this.#tasks.getSignal(taskId).aborted) {
      this.#markCancelled(taskId, 'Cancelled before publication; no artifacts published.');
      return { status: 'cancelled', task: this.#tasks.get(taskId)! };
    }

    // --- Output consistency gates (nothing published on violation) ---
    if (workerResult.validation.status !== 'valid') {
      const summary = `Output validation ${workerResult.validation.status} (${workerResult.validation.issues.length} issue(s)); no artifacts published.`;
      this.#tasks.fail(taskId, summary, this.#now());
      return {
        status: 'validation-blocked',
        task: this.#tasks.get(taskId)!,
        validation: workerResult.validation,
      };
    }
    if (workerResult.canonicalInputFingerprint !== canonicalInputFingerprint) {
      const message = 'Canonical input fingerprint drift detected between main thread and worker; no artifacts published.';
      this.#tasks.fail(taskId, message, this.#now());
      return { status: 'failed', task: this.#tasks.get(taskId)!, errorMessage: message };
    }
    if (workerResult.artifacts.length === 0) {
      const message = `Module '${manifest.moduleId}' produced no artifacts; nothing published.`;
      this.#tasks.fail(taskId, message, this.#now());
      return { status: 'failed', task: this.#tasks.get(taskId)!, errorMessage: message };
    }

    // --- Persistent bar-mark reconciliation (`ADR-0005` §3) ---
    // Modules return reinforcement shape candidates on their drafts; reconcile them
    // against the `.axp` ledger BEFORE publication so payload marks and ledger marks
    // can never diverge. Modules without candidates (or without marks) skip this step.
    const candidateById = new Map<string, PersistentBarShapeCandidate>();
    for (const draft of workerResult.artifacts) {
      for (const candidate of draft.barShapeCandidates ?? []) {
        if (!candidateById.has(candidate.id)) {
          candidateById.set(candidate.id, candidate);
        }
      }
    }
    if (candidateById.size > 0) {
      try {
        this.#repository.reconcileAndPersistObjectBarMarks({
          ownerObjectId: objectId,
          candidates: [...candidateById.values()],
        });
      } catch (error) {
        const message = `Persistent bar-mark reconciliation failed; no artifacts published. ${error instanceof Error ? error.message : String(error)}`;
        this.#tasks.fail(taskId, message, this.#now());
        return { status: 'failed', task: this.#tasks.get(taskId)!, errorMessage: message };
      }
    }

    // --- Atomic publication (stale-snapshot guarded; last-known-good preserved) ---
    try {
      const published = this.#repository.publishElementArtifactSet({
        objectId,
        expectedObjectRevision: envelope.authoritativeRevision,
        expectedCanonicalInputFingerprint: envelope.canonicalInputFingerprint,
        moduleId: manifest.moduleId,
        moduleVersion: manifest.moduleVersion,
        engineBuild: this.#engineBuild,
        taskId,
        drafts: workerResult.artifacts,
        nowIso: this.#now(),
      });
      this.#tasks.complete(
        taskId,
        `Published ${published.revisions.length} artifact revision(s).`,
        this.#now(),
      );
      return {
        status: 'completed',
        task: this.#tasks.get(taskId)!,
        publication: published,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#tasks.fail(taskId, message, this.#now());
      return { status: 'failed', task: this.#tasks.get(taskId)!, errorMessage: message };
    }
  }
}

// Re-exported for convenience so hosts can fingerprint fixture/diagnostic payloads
// with the same primitive the domain uses for artifact provenance.
export { computeCanonicalJsonSha256 };
