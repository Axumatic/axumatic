/**
 * Desktop modeling workspace service (roadmap Step 5, PR-003/PR-004/TASK-002).
 *
 * Owns the shipping-module registry, background task tracker and artifact
 * generation service for the ACTIVE project, and exposes JSON-safe DTOs for the
 * renderer: isolated-footing elements (PR-008 — Phase 1 exposes only available
 * capabilities), artifact slots with freshness vs review state (ART-003), and
 * the latest generated payloads for the 2D/3D viewers and schedules.
 *
 * Pure TypeScript — no Electron imports — so the full modeling pipeline is
 * covered by `node --test` integration tests.
 */

import {
  ElementArtifactGenerationService,
  GenerationWorkerRunner,
  StructuralModuleRegistry,
  TaskTracker,
  type GenerateElementArtifactsResult,
  type GenerationJobRunner,
} from '@axumatic/platform-application';
import { ISOLATED_FOOTING_MODULE } from '@axumatic/module-isolated-footing';
import type { ProjectDomainRepository } from '@axumatic/data-repositories';
import type { StructuralObjectEnvelope } from '@axumatic/engineering-domain';
import type {
  BackgroundTaskRecord,
  StructuralObjectId,
  ValidationIssue,
  ValidationReport,
} from '@axumatic/platform-contracts';

export interface ModelingSlotSummary {
  readonly artifactId: string;
  readonly kind: string;
  readonly freshnessState: string;
  readonly reviewState: string;
  readonly currentRevisionId: string | null;
  readonly dependsOnDeliverablePreferences: boolean;
  readonly dependsOnBbsPreferences: boolean;
}

export interface ModelingMigrationFlag {
  readonly code: string;
  readonly title: string;
  readonly message: string;
}

export interface ModelingElementSummary {
  readonly objectId: string;
  readonly humanMark: string;
  readonly elementType: string;
  readonly moduleId: string;
  readonly authoritativeRevision: number;
  readonly inputFingerprint: string;
  readonly authoritativeInput: Record<string, unknown>;
  readonly slots: readonly ModelingSlotSummary[];
  /** Total reinforcement mass from CURRENT schedules (`kg`); `null` when absent/stale (ART-003). */
  readonly reinforcementSteelKg: number | null;
  /** Spec §11 migration review flags — stored values are NEVER modified (ENG-002). */
  readonly migrationFlags: readonly ModelingMigrationFlag[];
}

export interface ModelingPreviewResult {
  readonly status: 'valid' | 'invalid' | 'hold-incomplete';
  readonly issues: readonly ModelingIssueDto[];
  /** Real pipeline payloads (same builders as generation) — PREVIEW provenance, never persisted. */
  readonly payloads: Readonly<Record<string, unknown>>;
  /** Derived quantities (spec §10 category B) from the export manifest; `null` when invalid. */
  readonly quantities: Readonly<Record<string, number>> | null;
}

export interface ModelingIssueDto {
  readonly code: string;
  readonly severity: string;
  readonly validationClass: string;
  readonly fieldPath: string | null;
  readonly message: string;
  readonly clauseReference: string | null;
}

export interface ModelingTaskDto {
  readonly taskId: string;
  readonly kind: string;
  readonly state: string;
  readonly progressPercent: number;
  readonly message: string;
  readonly targetObjectId: string | null;
  readonly startedAtIso: string;
  readonly updatedAtIso: string;
}

export interface ModelingGenerateOutcome {
  readonly status: 'completed' | 'validation-blocked' | 'failed' | 'cancelled';
  readonly taskId: string;
  readonly taskState: string;
  readonly errorMessage: string | null;
  readonly issues: readonly ModelingIssueDto[];
  readonly element: ModelingElementSummary | null;
}

export interface ModelingWorkspace {
  readonly element: ModelingElementSummary;
  /** Latest generated payload per artifact kind (parsed JSON), only for `current` slots. */
  readonly payloads: Readonly<Record<string, unknown>>;
  readonly tasks: readonly ModelingTaskDto[];
}

export class ModelingValidationError extends Error {
  readonly issues: readonly ModelingIssueDto[];

  constructor(issues: readonly ModelingIssueDto[]) {
    super(issues.map((issue) => issue.message).join(' ') || 'Input validation failed.');
    this.name = 'ModelingValidationError';
    this.issues = issues;
  }
}

function toIssueDto(issue: ValidationIssue): ModelingIssueDto {
  return Object.freeze({
    code: issue.code,
    severity: issue.severity,
    validationClass: issue.validationClass,
    fieldPath: issue.fieldPath ?? null,
    message: issue.message,
    clauseReference: issue.clauseReference ?? null,
  });
}

function toTaskDto(record: BackgroundTaskRecord): ModelingTaskDto {
  return Object.freeze({
    taskId: record.taskId,
    kind: record.kind,
    state: record.state,
    progressPercent: record.progressPercent,
    message: record.message,
    targetObjectId: record.targetObjectId ?? null,
    startedAtIso: record.startedAtIso,
    updatedAtIso: record.updatedAtIso,
  });
}

export class DesktopModelingService {
  readonly #repository: ProjectDomainRepository;
  readonly #registry: StructuralModuleRegistry;
  readonly #tasks: TaskTracker;
  readonly #service: ElementArtifactGenerationService;
  readonly #engineBuild: string;

  constructor(params: {
    readonly repository: ProjectDomainRepository;
    /** Injectable execution strategy (tests pass stubs; production passes the worker runner). */
    readonly runner?: GenerationJobRunner;
    readonly workerEntryUrl?: string | URL;
    readonly engineBuild?: string;
    readonly defaultTimeoutMs?: number;
  }) {
    this.#repository = params.repository;
    this.#registry = new StructuralModuleRegistry();
    this.#registry.register(ISOLATED_FOOTING_MODULE);
    this.#tasks = new TaskTracker();
    const runner =
      params.runner ??
      new GenerationWorkerRunner({
        workerEntryUrl: params.workerEntryUrl ?? new URL('./module-worker.js', import.meta.url),
        defaultTimeoutMs: params.defaultTimeoutMs ?? 60_000,
      });
    this.#service = new ElementArtifactGenerationService({
      repository: params.repository,
      registry: this.#registry,
      runner,
      tasks: this.#tasks,
      engineBuild: params.engineBuild ?? 'axumatic-desktop@0.1.0',
    });
    this.#engineBuild = params.engineBuild ?? 'axumatic-desktop@0.1.0';
  }

  listTasks(): readonly ModelingTaskDto[] {
    return this.#tasks.list().map(toTaskDto);
  }

  listElements(): readonly ModelingElementSummary[] {
    return this.#repository
      .listStructuralObjects()
      .filter((envelope) => envelope.moduleId === 'isolated-footing')
      .map((envelope) => this.#toSummary(envelope));
  }

  getElement(objectId: string): ModelingElementSummary | null {
    const envelope = this.#repository.getStructuralObject(objectId as StructuralObjectId);
    return envelope && envelope.moduleId === 'isolated-footing' ? this.#toSummary(envelope) : null;
  }

  /**
   * Creates an isolated footing after module pre-validation (PR-003: unsupported
   * inputs are rejected with field-specific feedback before anything persists).
   */
  createFooting(rawInput: unknown): ModelingElementSummary {
    const project = this.#repository.ensureProjectHydrated();
    const building = this.#repository.getPrimaryBuilding();
    if (!building) {
      throw new Error('Project building is not initialized; cannot create elements.');
    }
    const envelopeLike =
      rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
    const humanMark = typeof envelopeLike['footingMark'] === 'string'
      ? (envelopeLike['footingMark'] as string)
      : '';
    if (!humanMark.trim()) {
      throw new ModelingValidationError([
        Object.freeze({
          code: 'FIELD_REQUIRED',
          severity: 'error',
          validationClass: 'input-field',
          fieldPath: 'footingMark',
          message: 'Footing mark is required (1..64 characters).',
          clauseReference: null,
        }),
      ]);
    }

    const module = this.#registry.require('isolated-footing');
    const report: ValidationReport = module.validateInput(
      envelopeLike,
      project.pinnedRulePack,
    );
    const blocking = report.issues.filter((issue) => issue.severity === 'error');
    if (report.status === 'invalid' || blocking.length > 0) {
      throw new ModelingValidationError(report.issues.map(toIssueDto));
    }

    const objectId = this.#repository.createStructuralObject({
      buildingId: building.buildingId,
      elementType: 'isolated-footing',
      moduleId: 'isolated-footing',
      moduleSchemaVersion: 1,
      humanMark: humanMark.trim(),
      authoritativeInput: envelopeLike,
    }).objectId;
    return this.getElement(objectId)!;
  }

  /**
   * Inline input editing (Properties inspector): validates exactly like
   * creation, stores the edited authoritative input as a new input revision
   * and marks generated artifact slots stale. Stored values are preserved
   * unless the editor explicitly changes them (ENG-002).
   */
  updateElementInput(objectId: string, rawInput: unknown): ModelingElementSummary {
    const existing = this.getElement(objectId);
    if (!existing) {
      throw new Error('Structural element was not found.');
    }
    const envelopeLike =
      rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
    const humanMark = typeof envelopeLike['footingMark'] === 'string'
      ? (envelopeLike['footingMark'] as string)
      : '';
    if (!humanMark.trim()) {
      throw new ModelingValidationError([
        Object.freeze({
          code: 'FIELD_REQUIRED',
          severity: 'error',
          validationClass: 'input-field',
          fieldPath: 'footingMark',
          message: 'Footing mark is required (1..64 characters).',
          clauseReference: null,
        }),
      ]);
    }

    const project = this.#repository.ensureProjectHydrated();
    const module = this.#registry.require('isolated-footing');
    const report: ValidationReport = module.validateInput(
      envelopeLike,
      project.pinnedRulePack,
    );
    const blocking = report.issues.filter((issue) => issue.severity === 'error');
    if (report.status === 'invalid' || blocking.length > 0) {
      throw new ModelingValidationError(report.issues.map(toIssueDto));
    }

    this.#repository.updateStructuralObjectInput({
      objectId: objectId as StructuralObjectId,
      authoritativeInput: envelopeLike,
    });
    return this.getElement(objectId)!;
  }

  /**
   * Live form preview (Form & Detailing Workflow §7): runs the REAL module
   * validation + artifact builders in-process with preview provenance and NO
   * persistence — the preview shows exactly what generation would produce.
   */
  async previewFooting(rawInput: unknown): Promise<ModelingPreviewResult> {
    const project = this.#repository.ensureProjectHydrated();
    // The registered shipping module (same instance the registry serves).
    const module = ISOLATED_FOOTING_MODULE;
    const inputObj =
      rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
    const report = module.validateInput(inputObj, project.pinnedRulePack);
    const issues = Object.freeze(report.issues.map(toIssueDto));
    if (report.status !== 'valid') {
      return Object.freeze({ status: report.status, issues, payloads: Object.freeze({}), quantities: null });
    }

    const generated = await module.generateArtifacts(report.normalizedInput!, {
      projectId: 'preview',
      projectRevisionId: 'preview',
      objectId: 'preview',
      objectRevision: 0,
      elementMark: report.normalizedInput!.footingMark,
      rulePack: project.pinnedRulePack,
      preferences: project.preferences,
      engineBuild: this.#engineBuild,
      taskId: 'preview',
    } as never);
    const payloads: Record<string, unknown> = {};
    for (const draft of generated.artifacts) {
      if (draft.payloadJson) {
        payloads[draft.kind] = JSON.parse(draft.payloadJson) as unknown;
      }
    }
    const manifest = payloads['export-manifest'] as { quantities?: Record<string, number> } | undefined;
    return Object.freeze({
      status: generated.validation.status as ModelingPreviewResult['status'],
      issues: Object.freeze(generated.validation.issues.map(toIssueDto)),
      payloads: Object.freeze(payloads),
      quantities: manifest?.quantities ? Object.freeze(manifest.quantities) : null,
    });
  }

  /** Runs the full snapshot → validate → worker → atomic publish pipeline (ART-005). */
  async generate(objectId: string): Promise<ModelingGenerateOutcome> {
    let result: GenerateElementArtifactsResult;
    try {
      result = await this.#service.generateElementArtifacts({
        objectId: objectId as StructuralObjectId,
      });
    } catch (error) {
      return Object.freeze({
        status: 'failed' as const,
        taskId: '',
        taskState: 'failed',
        errorMessage: error instanceof Error ? error.message : String(error),
        issues: Object.freeze([]),
        element: this.getElement(objectId),
      });
    }

    const issues =
      'validation' in result && result.validation
        ? result.validation.issues.map(toIssueDto)
        : [];
    return Object.freeze({
      status: result.status as ModelingGenerateOutcome['status'],
      taskId: result.task.taskId,
      taskState: result.task.state,
      errorMessage:
        result.status === 'failed'
          ? result.errorMessage
          : result.status === 'validation-blocked'
            ? 'Generation is blocked until the reported validation issues are resolved.'
            : null,
      issues: Object.freeze(issues),
      element: this.getElement(objectId),
    });
  }

  /** Aggregates the selected element, its current payloads (PR-004 viewers) and task records. */
  getWorkspace(objectId: string): ModelingWorkspace | null {
    const element = this.getElement(objectId);
    if (!element) return null;

    const payloads: Record<string, unknown> = {};
    for (const slot of element.slots) {
      // ART-003: stale output is never shown as current — only current revisions feed viewers.
      if (slot.freshnessState !== 'current' || !slot.currentRevisionId) continue;
      const revision = this.#repository
        .listArtifactRevisions(slot.artifactId as never)
        .find((entry) => entry.revisionId === slot.currentRevisionId);
      if (revision?.payloadJson) {
        payloads[slot.kind] = JSON.parse(revision.payloadJson) as unknown;
      }
    }

    return Object.freeze({
      element,
      payloads: Object.freeze(payloads),
      tasks: this.listTasks(),
    });
  }

  #toSummary(envelope: StructuralObjectEnvelope): ModelingElementSummary {
    const slots = this.#repository
      .listArtifactSlotsForObject(envelope.objectId)
      .map((slot) =>
        Object.freeze({
          artifactId: slot.artifactId,
          kind: slot.kind,
          freshnessState: slot.freshnessState,
          reviewState: slot.reviewState,
          currentRevisionId: slot.currentRevisionId ?? null,
          dependsOnDeliverablePreferences: slot.dependsOnDeliverablePreferences,
          dependsOnBbsPreferences: slot.dependsOnBbsPreferences,
        }),
      );

    // Steel mass only from CURRENT schedules (stale output is never summarized as fact).
    let reinforcementSteelKg: number | null = null;
    const scheduleSlot = slots.find((slot) => slot.kind === 'reinforcement-schedule');
    if (scheduleSlot && scheduleSlot.freshnessState === 'current' && scheduleSlot.currentRevisionId) {
      const revision = this.#repository
        .listArtifactRevisions(scheduleSlot.artifactId as never)
        .find((entry) => entry.revisionId === scheduleSlot.currentRevisionId);
      if (revision?.payloadJson) {
        const payload = JSON.parse(revision.payloadJson) as {
          totals?: { totalMassKg?: number };
        };
        if (typeof payload.totals?.totalMassKg === 'number') {
          reinforcementSteelKg = Number(payload.totals.totalMassKg.toFixed(1));
        }
      }
    }

    // Spec §11 migration review flags — computed, never applied (ENG-002: stored
    // engineer-approved values are never overwritten).
    const migrationFlags: ModelingMigrationFlag[] = [];
    {
      const input = envelope.authoritativeInput as Record<string, unknown>;
      const top = input['topLevelMm'];
      const bottom = input['bottomLevelMm'];
      const thickness = input['thicknessMm'];
      if (typeof top === 'number' && typeof bottom === 'number' && typeof thickness === 'number') {
        if (Math.abs(top - thickness - bottom) > 0.1) {
          migrationFlags.push({
            code: 'bof-inconsistent',
            title: 'Levels need confirmation',
            message: `Bottom level ${bottom} mm does not match top level ${top} mm minus thickness ${thickness} mm (${top - thickness} mm). Confirm the levels or the thickness.`,
          });
        }
      }
      const column = (input['column'] ?? {}) as Record<string, unknown>;
      const stubHeight = column['pedestalHeightMm'];
      if (typeof stubHeight === 'number' && stubHeight > 0 && input['pedestal'] === undefined) {
        migrationFlags.push({
          code: 'legacy-pedestal',
          title: 'Pedestal dimensions missing',
          message: `Pedestal height ${stubHeight} mm is recorded without pedestal length and width. Enter explicit pedestal dimensions to complete this geometry.`,
        });
      }
    }

    return Object.freeze({
      objectId: envelope.objectId,
      humanMark: envelope.humanMark,
      elementType: envelope.elementType,
      moduleId: envelope.moduleId,
      authoritativeRevision: envelope.authoritativeRevision,
      inputFingerprint: envelope.canonicalInputFingerprint,
      authoritativeInput: envelope.authoritativeInput,
      slots,
      reinforcementSteelKg,
      migrationFlags: Object.freeze(migrationFlags),
    });
  }
}
