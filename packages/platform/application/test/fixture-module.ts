/**
 * OD-011 engineering fixture module — a non-shipping, meaningfully distinct payload/capability
 * module used to prove module registration, the persistence envelope, task/provenance flow,
 * cooperative cancellation checkpoints, and deterministic output — with zero footing-specific
 * logic anywhere in the core platform (`ENG-007`).
 */

import {
  computeCanonicalJsonSha256,
  reportJobProgress,
  throwIfJobCancelled,
} from '../src/index.ts';
import type {
  GeneratedArtifactDraft,
  StructuralDetailingModule,
  ValidationReport,
} from '@axumatic/platform-contracts';

export interface EngineeringFixturePlateInput {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly thicknessMm: number;
  /** Cooperative cancellation checkpoints inside generation (0..200 steps × ~10 ms). */
  readonly delaySteps?: number;
  /** Deliberate unresponsive load in ms — proves hard-terminate fallback (0..10000). */
  readonly busyLoopMs?: number;
  /** Deliberate generation failure — proves the failed-task path. */
  readonly failGeneration?: boolean;
  readonly note?: string;
}

interface NormalizedFixturePlateInput {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly thicknessMm: number;
  readonly delaySteps: number;
  readonly busyLoopMs: number;
  readonly failGeneration: boolean;
  readonly note: string;
}

interface FixtureIssue {
  readonly code: string;
  readonly validationClass: 'input-validity';
  readonly severity: 'error';
  readonly fieldPath: string;
  readonly message: string;
}

function issue(code: string, fieldPath: string, message: string): FixtureIssue {
  return { code, validationClass: 'input-validity', severity: 'error', fieldPath, message };
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export const FIXTURE_MODULE: StructuralDetailingModule<NormalizedFixturePlateInput> = {
  manifest: {
    moduleId: 'engineering-fixture-plate',
    moduleVersion: '1.0.0',
    elementType: 'fixture-plate',
    displayName: 'Engineering Fixture Plate (Non-Shipping)',
    shippingInPhase1: false,
    supportedArtifactKinds: ['drawing-2d', 'export-manifest'],
  },

  validateInput(rawInput: unknown, _rulePack) {
    const issues: FixtureIssue[] = [];
    const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;

    if (!isPositiveFinite(raw.widthMm) || raw.widthMm > 100_000) {
      issues.push(issue('FIXTURE_WIDTH_INVALID', 'widthMm', 'widthMm must be a finite number greater than 0 and at most 100000.'));
    }
    if (!isPositiveFinite(raw.heightMm) || raw.heightMm > 100_000) {
      issues.push(issue('FIXTURE_HEIGHT_INVALID', 'heightMm', 'heightMm must be a finite number greater than 0 and at most 100000.'));
    }
    if (!isPositiveFinite(raw.thicknessMm) || raw.thicknessMm > 5_000) {
      issues.push(issue('FIXTURE_THICKNESS_INVALID', 'thicknessMm', 'thicknessMm must be a finite number greater than 0 and at most 5000.'));
    }

    const delaySteps = raw.delaySteps === undefined ? 0 : raw.delaySteps;
    if (typeof delaySteps !== 'number' || !Number.isInteger(delaySteps) || delaySteps < 0 || delaySteps > 200) {
      issues.push(issue('FIXTURE_DELAY_STEPS_INVALID', 'delaySteps', 'delaySteps must be an integer within 0..200.'));
    }
    const busyLoopMs = raw.busyLoopMs === undefined ? 0 : raw.busyLoopMs;
    if (typeof busyLoopMs !== 'number' || !Number.isInteger(busyLoopMs) || busyLoopMs < 0 || busyLoopMs > 10_000) {
      issues.push(issue('FIXTURE_BUSY_LOOP_INVALID', 'busyLoopMs', 'busyLoopMs must be an integer within 0..10000.'));
    }
    if (raw.failGeneration !== undefined && typeof raw.failGeneration !== 'boolean') {
      issues.push(issue('FIXTURE_FAIL_FLAG_INVALID', 'failGeneration', 'failGeneration must be a boolean when provided.'));
    }
    if (raw.note !== undefined && (typeof raw.note !== 'string' || raw.note.length > 200)) {
      issues.push(issue('FIXTURE_NOTE_INVALID', 'note', 'note must be a string of at most 200 characters.'));
    }

    const report: ValidationReport = issues.length
      ? { status: 'invalid', issues }
      : { status: 'valid', issues: [] };

    const normalized: NormalizedFixturePlateInput = {
      widthMm: raw.widthMm as number,
      heightMm: raw.heightMm as number,
      thicknessMm: raw.thicknessMm as number,
      delaySteps: delaySteps as number,
      busyLoopMs: busyLoopMs as number,
      failGeneration: (raw.failGeneration ?? false) as boolean,
      note: (raw.note ?? '') as string,
    };

    return { ...report, normalizedInput: normalized };
  },

  computeCanonicalInputFingerprint(normalizedInput, rulePack): string {
    return computeCanonicalJsonSha256({
      fixture: 'engineering-fixture-plate',
      input: normalizedInput,
      rulePack,
    });
  },

  async generateArtifacts(normalizedInput, context) {
    const input = normalizedInput;
    if (input.failGeneration) {
      throw new Error('Fixture generation failure (deliberate test condition).');
    }

    const steps = input.delaySteps;
    for (let step = 0; step < steps; step += 1) {
      throwIfJobCancelled();
      reportJobProgress(
        (step / Math.max(steps, 1)) * 60,
        `Generating fixture plate (${step + 1}/${steps})`,
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throwIfJobCancelled();

    if (input.busyLoopMs > 0) {
      // Deliberately unresponsive to cancellation — proves the hard-terminate grace fallback.
      const deadline = Date.now() + input.busyLoopMs;
      while (Date.now() < deadline) {
        /* spin */
      }
    }
    throwIfJobCancelled();

    const artifacts: GeneratedArtifactDraft[] = [
      {
        kind: 'drawing-2d',
        title: `${context.elementMark} — Fixture Plate Plan`,
        mediaType: 'application/json',
        payloadJson: JSON.stringify({
          fixture: 'engineering-fixture-plate',
          elementMark: context.elementMark,
          rulePack: context.rulePack,
          plan: { widthMm: input.widthMm, heightMm: input.heightMm },
          thicknessMm: input.thicknessMm,
        }),
        dependsOnDeliverablePreferences: true,
        dependsOnBbsPreferences: false,
      },
      {
        kind: 'export-manifest',
        title: `${context.elementMark} — Fixture Export Manifest`,
        mediaType: 'application/json',
        payloadJson: JSON.stringify({
          fixture: 'engineering-fixture-plate',
          elementMark: context.elementMark,
          artifactKinds: ['drawing-2d', 'export-manifest'],
          deterministic: true,
        }),
        dependsOnDeliverablePreferences: false,
        dependsOnBbsPreferences: false,
      },
    ];

    return {
      validation: { status: 'valid', issues: [] } satisfies ValidationReport,
      artifacts,
    };
  },
};

/** Module whose validateInput breaches the ValidationClass contract — engine must reject it. */
export function createBogusValidationClassModule(): StructuralDetailingModule {
  return {
    manifest: {
      moduleId: 'bogus-validation-class',
      moduleVersion: '1.0.0',
      elementType: 'bogus-element',
      displayName: 'Bogus Validation Class Module',
      shippingInPhase1: false,
      supportedArtifactKinds: ['export-manifest'],
    },
    validateInput: () => ({
      status: 'invalid' as const,
      issues: [
        {
          code: 'BOGUS_STRUCTURAL_ADEQUACY',
          validationClass: 'structural-adequacy' as never,
          severity: 'error' as const,
          message: 'This issue class is never permitted.',
        },
      ],
    }),
    computeCanonicalInputFingerprint: () => 'bogus',
    generateArtifacts: async () => ({ validation: { status: 'valid', issues: [] }, artifacts: [] }),
  };
}

/** Module that reports `valid` while carrying an error issue — engine must reject it. */
export function createInconsistentStatusModule(): StructuralDetailingModule {
  return {
    manifest: {
      moduleId: 'inconsistent-validation-status',
      moduleVersion: '1.0.0',
      elementType: 'bogus-element',
      displayName: 'Inconsistent Validation Status Module',
      shippingInPhase1: false,
      supportedArtifactKinds: ['export-manifest'],
    },
    validateInput: () => ({
      status: 'valid' as const,
      issues: [
        {
          code: 'SHOULD_NOT_BE_HERE',
          validationClass: 'input-validity' as const,
          severity: 'error' as const,
          message: 'An error issue under status valid is a contract breach.',
        },
      ],
    }),
    computeCanonicalInputFingerprint: () => 'inconsistent',
    generateArtifacts: async () => ({ validation: { status: 'valid', issues: [] }, artifacts: [] }),
  };
}

/** Module that reports `invalid` without any error-severity issue — engine must reject it. */
export function createInvalidWithoutErrorModule(): StructuralDetailingModule {
  return {
    manifest: {
      moduleId: 'invalid-without-error',
      moduleVersion: '1.0.0',
      elementType: 'bogus-element',
      displayName: 'Invalid Without Error Module',
      shippingInPhase1: false,
      supportedArtifactKinds: ['export-manifest'],
    },
    validateInput: () => ({
      status: 'invalid' as const,
      issues: [
        {
          code: 'ONLY_A_WARNING',
          validationClass: 'input-validity' as const,
          severity: 'warning' as const,
          message: 'Status invalid requires at least one error-severity issue.',
        },
      ],
    }),
    computeCanonicalInputFingerprint: () => 'invalid-no-error',
    generateArtifacts: async () => ({ validation: { status: 'valid', issues: [] }, artifacts: [] }),
  };
}
