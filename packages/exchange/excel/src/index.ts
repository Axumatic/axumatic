/**
 * Excel (.xlsx) schedule & Bar Bending Schedule (BBS) exchange adapter (`@axumatic/exchange-excel`, `ADR-0003`, `ADR-0005`).
 * Wraps `exceljs` (`4.4.0`, `MIT`) with explicit BBS method disclosure, Ethiopian `kg` / `Quintal` / `Ton` summaries,
 * and mandatory non-certification notice.
 */

import {
  describeBbsCutLengthMethod,
  fromCanonicalMm,
  summarizeMassKg,
  validateUnitAndDraftingPreferences,
  type UnitAndDraftingPreferences,
} from '@axumatic/engineering-units';
import ExcelJS from 'exceljs';

export const EXCEL_ENGINEERING_LIMITATION_NOTICE =
  'Draft for engineering review — Generated from engineer-approved inputs. Axumatic does not perform structural analysis or certify structural adequacy.';

export interface BbsWorkbookRow {
  readonly barMark: string;
  readonly diameterMm: number;
  readonly spacingMm?: number;
  readonly countPerMember: number;
  readonly memberCount: number;
  readonly cutLengthDisplay: number;
  readonly unitMassKgPerM: number;
  readonly cutLengthMm: number;
  readonly shapeDescription: string;
}

export interface CreateBbsWorkbookInput {
  readonly projectName: string;
  readonly elementMark: string;
  readonly revisionId: string;
  readonly mandrelRuleLabel: string;
  readonly preferences: UnitAndDraftingPreferences;
  readonly rows: readonly BbsWorkbookRow[];
}

export async function generateBbsWorkbookBuffer(
  input: CreateBbsWorkbookInput,
): Promise<Uint8Array> {
  const prefs = validateUnitAndDraftingPreferences(input.preferences);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Axumatic';
  workbook.subject = 'Bar Bending Schedule (BBS)';
  workbook.description = EXCEL_ENGINEERING_LIMITATION_NOTICE;

  const sheet = workbook.addWorksheet('Bar Bending Schedule', {
    pageSetup: { paperSize: 9, orientation: 'landscape' },
  });

  const methodLabel = describeBbsCutLengthMethod(prefs.bbsCutLengthMethod);

  sheet.addRow([`Project: ${input.projectName}`, `Element: ${input.elementMark}`, `Revision: ${input.revisionId}`]);
  sheet.addRow([EXCEL_ENGINEERING_LIMITATION_NOTICE]);
  sheet.addRow([
    `Cut-Length Method: ${methodLabel}`,
    `Mandrel Rule: ${input.mandrelRuleLabel}`,
    `Cut-Length Unit: ${prefs.bbsCutLengthUnit} (step ${prefs.bbsCutLengthRoundingStepMm} mm)`,
    `Stock Length: ${(prefs.stockBarLengthMm / 1000).toFixed(2)} m`,
  ]);
  sheet.addRow([]);

  sheet.addRow([
    'Bar Mark',
    'Dia (mm)',
    'Bars / Member',
    'Members',
    'Total Bars',
    `Cut Length (${prefs.bbsCutLengthUnit})`,
    'Total Length (m)',
    'Unit Mass (kg/m)',
    'Total Mass (kg)',
    'Shape / Dimensions',
  ]);

  let grandTotalMassKg = 0;
  for (const row of input.rows) {
    const totalBars = row.countPerMember * row.memberCount;
    const totalLengthM = (totalBars * row.cutLengthMm) / 1000;
    const totalMassKg = totalLengthM * row.unitMassKgPerM;
    grandTotalMassKg += totalMassKg;

    sheet.addRow([
      row.barMark,
      row.diameterMm,
      row.countPerMember,
      row.memberCount,
      totalBars,
      Number(row.cutLengthDisplay.toFixed(3)),
      Number(totalLengthM.toFixed(3)),
      Number(row.unitMassKgPerM.toFixed(3)),
      Number(totalMassKg.toFixed(2)),
      row.shapeDescription,
    ]);
  }

  const massSummary = summarizeMassKg(grandTotalMassKg);
  sheet.addRow([]);
  sheet.addRow(['Total Steel Mass (kg)', Number(massSummary.kg.toFixed(2))]);
  if (prefs.showWeightInQuintals) {
    sheet.addRow(['Total Steel Mass (Quintal, 100 kg)', Number(massSummary.quintals.toFixed(3))]);
  }
  if (prefs.showWeightInTons) {
    sheet.addRow(['Total Steel Mass (Metric Ton, 1000 kg)', Number(massSummary.tons.toFixed(3))]);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer);
}

// ============================================================================
// DELIVERABLE WORKBOOK FROM SCHEDULE/BBS ARTIFACT PAYLOADS (V1 output package,
// PR-006). Consumes the versioned schedule payload row shapes emitted by
// `@axumatic/module-isolated-footing` (`axumatic.isolated-footing.reinforcement-schedule/v1`,
// `axumatic.isolated-footing.bar-bending-schedule/v1`); the structural interfaces
// below pin that schema contract without coupling this adapter to any module.
// ============================================================================

export interface DeliverableScheduleRow {
  readonly barMark: string;
  readonly shapeDescription: string;
  readonly barDiameterMm: number;
  readonly steelGradeId: string;
  readonly quantity: number;
  /** Exact geometric cut length per bar (`mm`, before presentation rounding). */
  readonly cutLengthMm: number;
  readonly totalLengthMm: number;
  readonly totalMassKg: number;
}

export interface DeliverableBbsRow extends DeliverableScheduleRow {
  /** Outer-to-outer straight leg lengths (`mm`). */
  readonly outerLegLengthsMm: readonly number[];
  /** Interior bend deflection angles (`deg`). */
  readonly bendAnglesDeg: readonly number[];
  readonly innerMandrelDiameterMm: number;
  readonly cutLengthBreakdownMm?: {
    readonly outerLegSumMm: number;
    readonly totalTangentSetbackMm: number;
    readonly totalBendArcLengthMm: number;
    readonly totalBendDeductionMm: number;
    readonly exactCutLengthMm: number;
  };
}

export interface DeliverableExportProvenance {
  readonly projectName: string;
  readonly elementMark: string;
  readonly sourceObjectRevision: number;
  readonly inputFingerprint: string;
  readonly rulePackLabel: string;
  readonly engineBuild: string;
  readonly generatedAtIso: string;
  readonly reviewStatus: string;
}

export interface DeliverablesWorkbookInput {
  readonly provenance: DeliverableExportProvenance;
  readonly preferences: UnitAndDraftingPreferences;
  /** Fully qualified BBS cut-length method disclosure label (`ADR-0005`, `ES ISO 3766:2003` Clauses 7.2(e)/7.3(e)). */
  readonly cutLengthMethodLabel: string;
  readonly scheduleRows: readonly DeliverableScheduleRow[];
  readonly bbsRows: readonly DeliverableBbsRow[];
  readonly summaryNotes: readonly string[];
  readonly roundingNotes: readonly string[];
}

/** FILE-005: revision-stamped export names so regeneration never silently overwrites a frozen deliverable. */
export function defaultDeliverablesWorkbookFileName(
  provenance: Pick<DeliverableExportProvenance, 'elementMark' | 'sourceObjectRevision'>,
): string {
  const safeMark = provenance.elementMark.replace(/[^A-Za-z0-9._-]+/g, '_');
  return `${safeMark}-reinforcement-schedules-rev${provenance.sourceObjectRevision}.xlsx`;
}

function roundToStep(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/**
 * Generates the editable reinforcement-schedule + BBS workbook (V1 output package
 * "Excel output"): traceable source values, exact and rounded cut lengths, explicit
 * formula/rounding notes, full provenance, and the mandatory non-certification notice.
 */
export async function generateDeliverablesWorkbookBuffer(
  input: DeliverablesWorkbookInput,
): Promise<Uint8Array> {
  const prefs = validateUnitAndDraftingPreferences(input.preferences);
  const { provenance } = input;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Axumatic';
  workbook.subject = `${provenance.elementMark} — Reinforcement Schedule & Bar Bending Schedule`;
  workbook.description = EXCEL_ENGINEERING_LIMITATION_NOTICE;

  const step = prefs.bbsCutLengthRoundingStepMm;

  // --- Sheet 1: Reinforcement schedule ---
  const scheduleSheet = workbook.addWorksheet('Reinforcement Schedule', {
    pageSetup: { paperSize: 9, orientation: 'landscape' },
  });
  scheduleSheet.addRow([
    `Project: ${provenance.projectName}`,
    `Element: ${provenance.elementMark}`,
    `Object Revision: ${provenance.sourceObjectRevision}`,
  ]);
  scheduleSheet.addRow([EXCEL_ENGINEERING_LIMITATION_NOTICE]);
  scheduleSheet.addRow([`Review Status: ${provenance.reviewStatus}`]);
  scheduleSheet.addRow([]);
  scheduleSheet.addRow([
    'Bar Mark',
    'Shape',
    'Dia (mm)',
    'Steel Grade',
    'Quantity',
    'Cut Length (mm, exact)',
    `Cut Length (${prefs.bbsCutLengthUnit}, rounded to ${step} mm)`,
    'Total Length (m)',
    'Total Mass (kg)',
    'Total Mass (Quintal)',
    'Total Mass (Ton)',
  ]);
  for (const row of input.scheduleRows) {
    const mass = summarizeMassKg(row.totalMassKg);
    scheduleSheet.addRow([
      row.barMark,
      row.shapeDescription,
      row.barDiameterMm,
      row.steelGradeId,
      row.quantity,
      row.cutLengthMm,
      Number(fromCanonicalMm(roundToStep(row.cutLengthMm, step), prefs.bbsCutLengthUnit).toFixed(3)),
      Number((row.totalLengthMm / 1000).toFixed(3)),
      Number(mass.kg.toFixed(2)),
      Number(mass.quintals.toFixed(3)),
      Number(mass.tons.toFixed(4)),
    ]);
  }
  const totalMassKg = summarizeMassKg(
    input.scheduleRows.reduce((sum, row) => sum + row.totalMassKg, 0),
  );
  scheduleSheet.addRow([]);
  scheduleSheet.addRow([
    'TOTALS',
    '',
    '',
    '',
    input.scheduleRows.reduce((sum, row) => sum + row.quantity, 0),
    '',
    '',
    Number((input.scheduleRows.reduce((sum, row) => sum + row.totalLengthMm, 0) / 1000).toFixed(3)),
    Number(totalMassKg.kg.toFixed(2)),
    Number(totalMassKg.quintals.toFixed(3)),
    Number(totalMassKg.tons.toFixed(4)),
  ]);

  // --- Sheet 2: Bar bending schedule ---
  const bbsSheet = workbook.addWorksheet('Bar Bending Schedule', {
    pageSetup: { paperSize: 9, orientation: 'landscape' },
  });
  bbsSheet.addRow([
    `Project: ${provenance.projectName}`,
    `Element: ${provenance.elementMark}`,
    `Object Revision: ${provenance.sourceObjectRevision}`,
  ]);
  bbsSheet.addRow([EXCEL_ENGINEERING_LIMITATION_NOTICE]);
  bbsSheet.addRow([`Cut-Length Method: ${input.cutLengthMethodLabel}`]);
  bbsSheet.addRow([]);
  bbsSheet.addRow([
    'Bar Mark',
    'Dia (mm)',
    'Steel Grade',
    'Quantity',
    'Outer Legs (mm)',
    'Bends (deg)',
    'Inner Mandrel Dia (mm)',
    'Outer Leg Sum (mm)',
    'Tangent Setback (mm)',
    'Bend Arc / Deduction (mm)',
    'Cut Length (mm, exact)',
    `Cut Length (${prefs.bbsCutLengthUnit}, rounded to ${step} mm)`,
    'Total Length (m)',
    'Total Mass (kg)',
    'Shape',
  ]);
  for (const row of input.bbsRows) {
    const breakdown = row.cutLengthBreakdownMm;
    bbsSheet.addRow([
      row.barMark,
      row.barDiameterMm,
      row.steelGradeId,
      row.quantity,
      row.outerLegLengthsMm.join(' + '),
      row.bendAnglesDeg.join(', ') || '—',
      row.innerMandrelDiameterMm,
      breakdown ? breakdown.outerLegSumMm : row.outerLegLengthsMm.reduce((a, b) => a + b, 0),
      breakdown ? breakdown.totalTangentSetbackMm : '',
      breakdown
        ? row.cutLengthBreakdownMm!.totalBendArcLengthMm || row.cutLengthBreakdownMm!.totalBendDeductionMm
        : '',
      row.cutLengthMm,
      Number(fromCanonicalMm(roundToStep(row.cutLengthMm, step), prefs.bbsCutLengthUnit).toFixed(3)),
      Number((row.totalLengthMm / 1000).toFixed(3)),
      Number(row.totalMassKg.toFixed(2)),
      row.shapeDescription,
    ]);
  }

  // --- Sheet 3: Notes & provenance ---
  const notesSheet = workbook.addWorksheet('Notes & Provenance');
  notesSheet.addRow(['Axumatic Export — Notes & Provenance']);
  notesSheet.addRow([EXCEL_ENGINEERING_LIMITATION_NOTICE]);
  notesSheet.addRow([]);
  notesSheet.addRow(['Review Status', provenance.reviewStatus]);
  notesSheet.addRow(['Project', provenance.projectName]);
  notesSheet.addRow(['Element Mark', provenance.elementMark]);
  notesSheet.addRow(['Source Object Revision', provenance.sourceObjectRevision]);
  notesSheet.addRow(['Canonical Input Fingerprint', provenance.inputFingerprint]);
  notesSheet.addRow(['Rule Pack', provenance.rulePackLabel]);
  notesSheet.addRow(['Generator Build', provenance.engineBuild]);
  notesSheet.addRow(['Export Timestamp (UTC)', provenance.generatedAtIso]);
  notesSheet.addRow(['Cut-Length Method', input.cutLengthMethodLabel]);
  notesSheet.addRow([]);
  notesSheet.addRow(['Rounding & Formula Notes']);
  for (const note of input.roundingNotes) {
    notesSheet.addRow([note]);
  }
  notesSheet.addRow([]);
  notesSheet.addRow(['Summary Notes']);
  for (const note of input.summaryNotes) {
    notesSheet.addRow([note]);
  }
  notesSheet.addRow([]);
  notesSheet.addRow([
    'Export lifecycle (FILE-005): this file is a frozen deliverable of the source object revision shown above; it is marked outdated when inputs change and is never silently overwritten (revision-stamped file name).',
  ]);

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer);
}
