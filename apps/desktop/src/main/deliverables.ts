/**
 * Deliverable export orchestration (DXF).
 *
 * Binds the generated isolated-footing drawing payload to `@axumatic/exchange-dxf`
 * (adapter isolation: this desktop composition layer is the only place the adapter is
 * consumed). Implements the FILE-005 deliverable naming rule: `{MARK}-plan-rev{N}.dxf`
 * stamped with the source object revision, full provenance in the drawing title block,
 * and export records that are marked outdated when element inputs change again.
 *
 * Status: experimental DXF export — pending target-CAD compatibility verification.
 */
import { randomUUID } from 'node:crypto';
import {
  defaultDeliverableDxfFileName,
  generateFootingDeliverableDxfText,
  type DeliverableExportProvenance,
  type FootingDrawing2DPayloadV1,
} from '@axumatic/exchange-dxf';
import {
  defaultDeliverablePdfFileName,
  generateFootingDeliverablePdfBytes,
  type DeliverableBbsRow,
} from '@axumatic/exchange-pdf';
import {
  defaultDeliverablesWorkbookFileName,
  generateDeliverablesWorkbookBuffer,
} from '@axumatic/exchange-excel';
import type { LengthUnit, UnitAndDraftingPreferences } from '@axumatic/engineering-units';

/** Review status stamped into exported deliverables (non-certification wording). */
export const REVIEW_STATUS_DRAFT = 'Draft for engineering review';

/** Lifecycle record of an exported deliverable file (FILE-005: revision-stamped, never silently reissued). */
export type DeliverableExportRecord = {
  readonly id: string;
  readonly kind: 'dxf' | 'pdf' | 'xlsx';
  readonly fileName: string;
  readonly filePath: string;
  readonly elementObjectId: string;
  readonly elementMark: string;
  readonly sourceObjectRevision: number;
  readonly inputFingerprint: string;
  readonly exportedAtIso: string;
};

/** Export record joined with its lifecycle freshness against the element's current inputs. */
export type DeliverableExportView = DeliverableExportRecord & {
  readonly outdated: boolean;
};

export type DxfAuditFinding = ReturnType<
  typeof generateFootingDeliverableDxfText
>['auditFindings'][number];

/** Provenance of the drawing revision being exported (artifact revision record). */
export type DxfExportDrawingProvenance = {
  readonly sourceObjectRevision: number;
  readonly canonicalInputFingerprint: string;
  readonly engineBuild: string;
  readonly generatedAtIso: string;
  readonly rulePack: { readonly rulePackId: string; readonly rulePackVersion: string };
};

export type DxfExportSource = {
  readonly projectName: string;
  readonly elementMark: string;
  readonly elementInputFingerprint: string;
  readonly dxfInsertUnits: LengthUnit;
  readonly bbsCutLengthMethod: string;
  readonly drawingPayload: unknown;
  readonly drawingProvenance: DxfExportDrawingProvenance;
};

export type PreparedDxfExport = {
  readonly fileName: string;
  readonly dxfText: string;
  readonly auditFindings: readonly DxfAuditFinding[];
  readonly provenance: DeliverableExportProvenance;
};

export type PdfExportSource = {
  readonly projectName: string;
  readonly elementMark: string;
  readonly elementInputFingerprint: string;
  readonly bbsCutLengthMethod: string;
  readonly drawingPayload: unknown;
  readonly drawingProvenance: DxfExportDrawingProvenance;
  readonly preferences: UnitAndDraftingPreferences;
  /** Schedule/BBS rows as emitted by the element module (full BBS row shape). */
  readonly scheduleRows: readonly DeliverableBbsRow[];
  /** Reinforcing steel grade for the sheet materials line (optional). */
  readonly steelGradeId?: string;
};

export type PreparedPdfExport = {
  readonly fileName: string;
  readonly pdfBytes: Uint8Array;
  readonly provenance: DeliverableExportProvenance;
};

export type ExcelExportSource = PdfExportSource;

export type PreparedExcelExport = {
  readonly fileName: string;
  readonly workbookBytes: Uint8Array;
  readonly provenance: DeliverableExportProvenance;
};

const BBS_METHOD_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'mandrel-centerline-arc': 'ISO 3766 Method B — Exact Centerline Arc',
  'bend-deduction-2d': 'Detailing Convention — 2Ø Deduction (90°)',
});

const RULE_PACK_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'ces-149-2015': 'CES 149:2015 RulePack',
  'es-en-1992-1-1-2015': 'ES EN 1992-1-1:2015 RulePack',
  'bs-8666-2020': 'BS 8666:2020 RulePack',
});

/** Human label for the BBS cut-length calculation method. */
export function bbsMethodLabel(bbsCutLengthMethod: string): string {
  return BBS_METHOD_LABELS[bbsCutLengthMethod] ?? bbsCutLengthMethod;
}

/** Human label for the pinned detailing rule pack (`{LABEL} @{version}`). */
export function rulePackLabel(rulePack: {
  readonly rulePackId: string;
  readonly rulePackVersion: string;
}): string {
  const label = RULE_PACK_LABELS[rulePack.rulePackId] ?? rulePack.rulePackId;
  return `${label} @${rulePack.rulePackVersion}`;
}

/**
 * FILE-005 lifecycle: an export is outdated as soon as the element's canonical input
 * fingerprint no longer matches the fingerprint the exported drawing was generated from.
 */
export function isExportOutdated(
  record: { readonly inputFingerprint: string },
  currentInputFingerprint: string | null | undefined,
): boolean {
  return !currentInputFingerprint || record.inputFingerprint !== currentInputFingerprint;
}

/** Builds the lifecycle record for a prepared export once its file path is known. */
export function createDeliverableExportRecord(args: {
  readonly kind: 'dxf' | 'pdf' | 'xlsx';
  readonly fileName: string;
  readonly filePath: string;
  readonly provenance: DeliverableExportProvenance;
  readonly elementObjectId: string;
}): DeliverableExportRecord {
  return Object.freeze({
    id: randomUUID(),
    kind: args.kind,
    fileName: args.fileName,
    filePath: args.filePath,
    elementObjectId: args.elementObjectId,
    elementMark: args.provenance.elementMark,
    sourceObjectRevision: args.provenance.sourceObjectRevision,
    inputFingerprint: args.provenance.inputFingerprint,
    exportedAtIso: new Date().toISOString(),
  });
}

/** Composes the deliverable provenance shared by every export format (title blocks, records). */
export function composeDeliverableProvenance(source: {
  readonly projectName: string;
  readonly elementMark: string;
  readonly bbsCutLengthMethod: string;
  readonly drawingProvenance: DxfExportDrawingProvenance;
}): DeliverableExportProvenance {
  return Object.freeze({
    projectName: source.projectName,
    elementMark: source.elementMark,
    sourceObjectRevision: source.drawingProvenance.sourceObjectRevision,
    inputFingerprint: source.drawingProvenance.canonicalInputFingerprint,
    rulePackLabel: rulePackLabel(source.drawingProvenance.rulePack),
    engineBuild: source.drawingProvenance.engineBuild,
    generatedAtIso: source.drawingProvenance.generatedAtIso,
    reviewStatus: REVIEW_STATUS_DRAFT,
  });
}

/**
 * Composes the deliverable provenance and renders the DXF text (title block carries
 * project, element, revision, status, generation time and the limitation notice).
 */
export function prepareFootingDxfExport(source: DxfExportSource): PreparedDxfExport {
  if (!source.drawingPayload || typeof source.drawingPayload !== 'object') {
    throw new Error('Generate artifacts before exporting the drawing.');
  }
  const provenance = composeDeliverableProvenance(source);
  const rendered = generateFootingDeliverableDxfText({
    provenance,
    dxfInsertUnits: source.dxfInsertUnits,
    drawing: source.drawingPayload as FootingDrawing2DPayloadV1,
    bbsMethodLabel: bbsMethodLabel(source.bbsCutLengthMethod),
  });
  return Object.freeze({
    fileName: defaultDeliverableDxfFileName(provenance),
    dxfText: rendered.dxfText,
    auditFindings: rendered.auditFindings,
    provenance,
  });
}

/**
 * Composes the PDF deliverable (drawing sheet + reinforcement/BBS schedules):
 * FILE-005 revision-stamped file name and provenance-stamped title block.
 */
export async function prepareFootingPdfExport(source: PdfExportSource): Promise<PreparedPdfExport> {
  if (!source.drawingPayload || typeof source.drawingPayload !== 'object') {
    throw new Error('Generate artifacts before exporting the drawing.');
  }
  const provenance = composeDeliverableProvenance(source);
  const pdfBytes = await generateFootingDeliverablePdfBytes({
    provenance,
    preferences: source.preferences,
    drawing: source.drawingPayload as FootingDrawing2DPayloadV1,
    bbsMethodLabel: bbsMethodLabel(source.bbsCutLengthMethod),
    steelGradeId: source.steelGradeId,
    scheduleRows: source.scheduleRows,
    bbsRows: source.scheduleRows,
    roundingNotes: [
      `Cut lengths exact to 0.001 mm; presentation rounding step ${source.preferences.bbsCutLengthRoundingStepMm} mm per BBS preference.`,
    ],
  });
  return Object.freeze({
    fileName: defaultDeliverablePdfFileName(provenance),
    pdfBytes,
    provenance,
  });
}

/**
 * Composes the reinforcement-schedule + BBS workbook (editable Excel deliverable):
 * FILE-005 revision-stamped file name and provenance in the workbook.
 */
export async function prepareFootingExcelExport(
  source: ExcelExportSource,
): Promise<PreparedExcelExport> {
  if (!source.drawingPayload || typeof source.drawingPayload !== 'object') {
    throw new Error('Generate artifacts before exporting the drawing.');
  }
  const provenance = composeDeliverableProvenance(source);
  const totalBars = source.scheduleRows.reduce((sum, row) => sum + row.quantity, 0);
  const totalMassKg = source.scheduleRows.reduce((sum, row) => sum + row.totalMassKg, 0);
  const workbookBytes = await generateDeliverablesWorkbookBuffer({
    provenance,
    preferences: source.preferences,
    cutLengthMethodLabel: bbsMethodLabel(source.bbsCutLengthMethod),
    scheduleRows: source.scheduleRows,
    bbsRows: source.scheduleRows,
    summaryNotes: [
      `Total: ${totalBars} bars — ${totalMassKg.toFixed(2)} kg.`,
      'Cut-length method reference: ES ISO 3766:2003 Clauses 7.2(e) / 7.3(e).',
    ],
    roundingNotes: [
      `Cut lengths exact to 0.001 mm; presentation rounding step ${source.preferences.bbsCutLengthRoundingStepMm} mm per BBS preference.`,
    ],
  });
  return Object.freeze({
    fileName: defaultDeliverablesWorkbookFileName(provenance),
    workbookBytes,
    provenance,
  });
}
