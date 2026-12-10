/**
 * Excel (.xlsx) schedule & Bar Bending Schedule (BBS) exchange adapter (`@axumatic/exchange-excel`, `ADR-0003`, `ADR-0005`).
 * Wraps `exceljs` (`4.4.0`, `MIT`) with explicit BBS method disclosure, Ethiopian `kg` / `Quintal` / `Ton` summaries,
 * and mandatory non-certification notice.
 */

import {
  describeBbsCutLengthMethod,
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
