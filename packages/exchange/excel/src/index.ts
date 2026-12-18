/**
 * Excel (.xlsx) schedule & Bar Bending Schedule (BBS) exchange adapter (`@axumatic/exchange-excel`, `ADR-0003`, `ADR-0005`).
 * Wraps `exceljs` (`4.4.0`, `MIT`) with explicit BBS method disclosure, Ethiopian `kg` / `Quintal` / `Ton` summaries,
 * and mandatory non-certification notice.
 */

import {
  describeBbsCutLengthMethod,
  fromCanonicalMm,
  labelBbsShapeDimensions,
  summarizeMassKg,
  validateUnitAndDraftingPreferences,
  type UnitAndDraftingPreferences,
} from '@axumatic/engineering-units';
import ExcelJS from 'exceljs';
import { deflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// Brand presentation tokens (mirrors the sheet palette by VALUE only — adapter
// isolation, ADR-0003) + a minimal PNG encoder for the schedule shape glyphs.
// ---------------------------------------------------------------------------

const BRAND = Object.freeze({
  ink: 'FF2B2724',
  paper: 'FFF7F6F2',
  accent: 'FFDF895E',
  onAccent: 'FFFFFFFF',
  muted: 'FF6E675F',
  chipStroke: 'FFD8D3CC',
  zebra: 'FFEFEAE3',
  totalsFill: 'FFF6E7C8',
  glyphInk: 'FFB85F38',
});

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

/** Minimal RGBA PNG encoder (no dependencies — icon-sized images only). */
function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    raw[y * (1 + width * 4)] = 0; // filter: none
    rgba.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function setPixel(rgba: Buffer, w: number, x: number, y: number, r: number, g: number, b: number): void {
  if (x < 0 || y < 0 || x >= w) return;
  const idx = (y * w + x) * 4;
  if (idx < 0 || idx + 3 >= rgba.length) return;
  rgba[idx] = r;
  rgba[idx + 1] = g;
  rgba[idx + 2] = b;
  rgba[idx + 3] = 255;
}

/**
 * Tiny 3×5 bitmap font for the sketch's BS 8666 dimension letters (rows are
 * 3-bit masks, most significant bit = leftmost pixel).
 */
const TEXT_3X5: Readonly<Record<string, readonly number[]>> = {
  A: [0b010, 0b101, 0b111, 0b101, 0b101],
  B: [0b110, 0b101, 0b110, 0b101, 0b110],
  C: [0b011, 0b100, 0b100, 0b100, 0b011],
  D: [0b110, 0b101, 0b101, 0b101, 0b110],
  E: [0b111, 0b100, 0b110, 0b100, 0b111],
  '(': [0b001, 0b010, 0b010, 0b010, 0b001],
  ')': [0b100, 0b010, 0b010, 0b010, 0b100],
};

function text3x5Width(text: string): number {
  return text.length === 0 ? 0 : text.length * 4 - 1;
}

function drawText3x5(rgba: Buffer, w: number, h: number, x: number, y: number, text: string): void {
  let cursorX = x;
  for (const ch of text) {
    const rows = TEXT_3X5[ch];
    if (rows) {
      for (let r = 0; r < rows.length; r += 1) {
        for (let c = 0; c < 3; c += 1) {
          if (((rows[r]! >> (2 - c)) & 1) === 1) {
            const px = cursorX + c;
            const py = y + r;
            if (px >= 0 && px < w && py >= 0 && py < h) {
              setPixel(rgba, w, px, py, 0xb8, 0x5f, 0x38);
            }
          }
        }
      }
    }
    cursorX += 4;
  }
}

function drawThickLine(
  rgba: Buffer,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
  for (let i = 0; i <= steps; i += 1) {
    const x = x0 + ((x1 - x0) * i) / steps;
    const y = y0 + ((y1 - y0) * i) / steps;
    for (let dy = -thickness; dy <= thickness; dy += 1) {
      for (let dx = -thickness; dx <= thickness; dx += 1) {
        if (dx * dx + dy * dy <= thickness * thickness) {
          setPixel(rgba, w, Math.round(x + dx), Math.round(y + dy), 0xb8, 0x5f, 0x38);
        }
      }
    }
  }
}

/**
 * BS 8666-style shape sketch PNG (00 straight / 11 L / 21 U) derived from the
 * bar's own outer legs + bend angles — the same geometry the PDF schedule draws.
 */
function shapeGlyphPng(
  outerLegLengthsMm: readonly number[],
  bendAnglesDeg: readonly number[],
): Buffer {
  const W = 56;
  const H = 32;
  const rgba = Buffer.alloc(W * H * 4);
  const sorted = [...outerLegLengthsMm].sort((a, b) => b - a);
  const main = sorted[0] ?? 1;
  const hook = sorted[1] ?? 0;
  const hookRatio = main > 0 ? Math.min(Math.max(hook / main, 0.2), 0.6) : 0;
  const bendCount = bendAnglesDeg.length;
  const x0 = 8;
  const x1 = W - 8;
  const midY = H / 2;
  const hookPx = (H - 12) * hookRatio;
  const t = 2;
  if (bendCount >= 2 && hookPx > 0) {
    drawThickLine(rgba, W, H, x0, midY - hookPx / 2, x0, midY + hookPx / 2, t);
    drawThickLine(rgba, W, H, x0, midY + hookPx / 2, x1, midY + hookPx / 2, t);
    drawThickLine(rgba, W, H, x1, midY + hookPx / 2, x1, midY - hookPx / 2, t);
  } else if (bendCount === 1 && hookPx > 0) {
    drawThickLine(rgba, W, H, x0, midY - hookPx / 2, x1, midY - hookPx / 2, t);
    drawThickLine(rgba, W, H, x1, midY - hookPx / 2, x1, midY + hookPx / 2, t);
  } else {
    drawThickLine(rgba, W, H, x0, midY, x1, midY, t);
  }
  // BS 8666 dimension letters beside each leg (free dimension in parentheses).
  const { dimensions } = labelBbsShapeDimensions(outerLegLengthsMm, bendAnglesDeg);
  const labelFor = (index: number): string => {
    const dimension = dimensions[index];
    if (!dimension) return '';
    return dimension.isFreeDimension ? `(${dimension.letter})` : dimension.letter;
  };
  if (bendCount >= 2 && hookPx > 0) {
    drawText3x5(rgba, W, H, x0 + 3, midY - 2, labelFor(0));
    drawText3x5(rgba, W, H, 26, midY + hookPx / 2 - 7, labelFor(1));
    drawText3x5(rgba, W, H, x1 - 3 - text3x5Width(labelFor(2)), midY - 2, labelFor(2));
  } else if (bendCount === 1 && hookPx > 0) {
    drawText3x5(rgba, W, H, 18, midY - hookPx / 2 + 3, labelFor(1));
    drawText3x5(rgba, W, H, x1 - 3 - text3x5Width(labelFor(0)), midY - 2, labelFor(0));
  } else {
    drawText3x5(rgba, W, H, 26, midY - 9, labelFor(0));
  }
  return encodePng(W, H, rgba);
}

function shapeGlyphFor(row: {
  readonly shapeCode?: string;
  readonly outerLegLengthsMm?: readonly number[];
  readonly bendAnglesDeg?: readonly number[];
  readonly shapeDescription?: string;
}): { legs: readonly number[]; bends: readonly number[] } {
  let legs = row.outerLegLengthsMm ?? [];
  let bends = row.bendAnglesDeg ?? [];
  if (legs.length === 0) {
    const desc = row.shapeDescription ?? '';
    if (row.shapeCode === '21' || /U[- ]?bar|U[- ]?hooks/i.test(desc)) {
      legs = [150, 1000, 150];
      bends = [90, 90];
    } else if (row.shapeCode === '11' || /L[- ]?bar|L[- ]?leg/i.test(desc)) {
      legs = [150, 1000];
      bends = [90];
    }
  }
  return { legs, bends };
}

/** Shape name with its BS 8666 code, e.g. `BS 8666 shape 21 — U-bar with …`. */
function shapeNameWithCode(row: { readonly shapeCode?: string; readonly shapeDescription: string }): string {
  return row.shapeCode ? `BS 8666 shape ${row.shapeCode} — ${row.shapeDescription}` : row.shapeDescription;
}

type CellStyle = Partial<ExcelJS.Style>;

const headerFill: CellStyle = {
  fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND.ink } },
  font: { bold: true, color: { argb: BRAND.onAccent }, size: 10, name: 'Calibri' },
  alignment: { vertical: 'middle', wrapText: false },
  border: {
    bottom: { style: 'thin', color: { argb: BRAND.ink } },
  },
};

const zebraFill = (index: number): CellStyle =>
  index % 2 === 1
    ? { fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND.zebra } } }
    : {};

const bodyBorder: CellStyle = {
  border: {
    bottom: { style: 'hair', color: { argb: BRAND.chipStroke } },
  },
};

const totalsStyle: CellStyle = {
  fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND.totalsFill } },
  font: { bold: true, color: { argb: BRAND.ink }, size: 10, name: 'Calibri' },
  border: {
    top: { style: 'medium', color: { argb: BRAND.accent } },
    bottom: { style: 'thin', color: { argb: BRAND.accent } },
  },
};

function styleHeaderRow(row: ExcelJS.Row, widths: readonly number[]): void {
  row.eachCell({ includeEmpty: true }, (cell, col) => {
    cell.style = { ...headerFill };
    cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : 'center', wrapText: false };
  });
  row.height = 18;
  widths.forEach((w, i) => {
    row.worksheet.getColumn(i + 1).width = w;
  });
}

function styleBodyCell(cell: ExcelJS.Cell, rowIndex: number, align: 'left' | 'center' | 'right'): void {
  cell.style = { ...zebraFill(rowIndex), ...bodyBorder };
  cell.alignment = { vertical: 'middle', horizontal: align, wrapText: false };
  cell.font = { name: 'Calibri', size: 10, color: { argb: BRAND.ink } };
}

export const EXCEL_ENGINEERING_LIMITATION_NOTICE =
  'Draft for engineering review — Model-generated structural drawing for coordination and construction use. Axumatic does not perform structural analysis or certify structural adequacy.';

export interface BbsWorkbookRow {
  readonly barMark: string;
  /** BS 8666 shape code ('00' / '21' / '11') when the payload carries it. */
  readonly shapeCode?: string;
  /** Outer leg lengths (`mm`) — drives the schedule shape sketch. */
  readonly outerLegLengthsMm?: readonly number[];
  /** Interior bend angles (`deg`) — drives the schedule shape sketch. */
  readonly bendAnglesDeg?: readonly number[];
  /**
   * BS 8666 bending dimensions with letters and the free dimension in
   * parentheses (e.g. `A=450, B=1200, (C)=450`) when the payload carries them.
   */
  readonly shapeDimensionsText?: string;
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

  // --- Brand presentation block ---
  const titleRow = sheet.addRow([`Axumatic — Bar Bending Schedule`, ``, ``, ``, ``]);
  titleRow.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, size: 14, color: { argb: BRAND.ink }, name: 'Calibri' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND.paper } };
    cell.border = { bottom: { style: 'medium', color: { argb: BRAND.accent } } };
  });
  const metaRow = sheet.addRow([`Project: ${input.projectName}`, `Element: ${input.elementMark}`, `Revision: ${input.revisionId}`]);
  metaRow.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, size: 10, color: { argb: BRAND.muted }, name: 'Calibri' };
  });
  const noticeRow = sheet.addRow([EXCEL_ENGINEERING_LIMITATION_NOTICE]);
  noticeRow.getCell(1).font = { italic: true, size: 9, color: { argb: BRAND.muted }, name: 'Calibri' };
  const methodRow = sheet.addRow([
    `Cut-Length Method: ${methodLabel}`,
    `Mandrel Rule: ${input.mandrelRuleLabel}`,
    `Cut-Length Unit: ${prefs.bbsCutLengthUnit} (step ${prefs.bbsCutLengthRoundingStepMm} mm)`,
    `Stock Length: ${(prefs.stockBarLengthMm / 1000).toFixed(2)} m`,
  ]);
  methodRow.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { size: 9, color: { argb: BRAND.muted }, name: 'Calibri' };
  });
  sheet.addRow([]);

  const headerRow = sheet.addRow([
    'Bar Mark',
    'Shape',
    '',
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
  // The glyph sits in its own narrow column (2); column 3 carries the name.
  headerRow.getCell(2).value = 'Sketch';
  styleHeaderRow(headerRow, [10, 9, 24, 9, 13, 9, 10, 15, 14, 15, 14, 34]);
  sheet.views = [{ state: 'frozen', ySplit: headerRow.number }];

  let grandTotalMassKg = 0;
  input.rows.forEach((row, index) => {
    const totalBars = row.countPerMember * row.memberCount;
    const totalLengthM = (totalBars * row.cutLengthMm) / 1000;
    const totalMassKg = totalLengthM * row.unitMassKgPerM;
    grandTotalMassKg += totalMassKg;

    const { legs, bends } = shapeGlyphFor(row);
    const dataRow = sheet.addRow([
      row.barMark,
      '',
      shapeNameWithCode(row),
      row.diameterMm,
      row.countPerMember,
      row.memberCount,
      totalBars,
      Number(row.cutLengthDisplay.toFixed(3)),
      Number(totalLengthM.toFixed(3)),
      Number(row.unitMassKgPerM.toFixed(3)),
      Number(totalMassKg.toFixed(2)),
      row.shapeDimensionsText ?? row.shapeDescription,
    ]);
    dataRow.height = 22;
    const alignments: readonly ('left' | 'center' | 'right')[] = [
      'left', 'center', 'left', 'center', 'center', 'center', 'center', 'right', 'right', 'right', 'right', 'left',
    ];
    dataRow.eachCell({ includeEmpty: true }, (cell, col) => {
      styleBodyCell(cell, index, alignments[col - 1] ?? 'left');
    });
    const imageId = workbook.addImage({ buffer: // exceljs .d.ts pins a legacy non-generic Buffer type; never-cast bridges the two.
      Buffer.from(shapeGlyphPng(legs, bends)) as unknown as never, extension: 'png' });
    sheet.addImage(imageId, {
      tl: { col: 1.15, row: dataRow.number - 1 + 0.15 },
      ext: { width: 46, height: 26 },
    });
  });

  const massSummary = summarizeMassKg(grandTotalMassKg);
  sheet.addRow([]);
  const totals: readonly (readonly [string, number])[] = [
    ['Total Steel Mass (kg)', massSummary.kg],
    ...(prefs.showWeightInQuintals ? ([['Total Steel Mass (Quintal, 100 kg)', massSummary.quintals]] as const) : []),
    ...(prefs.showWeightInTons ? ([['Total Steel Mass (Metric Ton, 1000 kg)', massSummary.tons]] as const) : []),
  ];
  for (const [label, value] of totals) {
    const totalRow = sheet.addRow([label, '', '', '', '', '', '', '', '', '', Number(value.toFixed(3))]);
    totalRow.eachCell({ includeEmpty: true }, (cell) => {
      cell.style = { ...totalsStyle };
    });
    totalRow.getCell(11).numFmt = '0.000';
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
  /** BS 8666 shape code ('00' / '21' / '11') when the payload carries it. */
  readonly shapeCode?: string;
  /** Outer leg lengths (`mm`) — drives the schedule shape sketch. */
  readonly outerLegLengthsMm?: readonly number[];
  /** Interior bend angles (`deg`) — drives the schedule shape sketch. */
  readonly bendAnglesDeg?: readonly number[];
  /**
   * BS 8666 bending dimensions with letters and the free dimension in
   * parentheses (e.g. `A=450, B=1200, (C)=450`) when the payload carries them.
   */
  readonly shapeDimensionsText?: string;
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
  const s1Title = scheduleSheet.addRow([`Axumatic — Reinforcement Schedule`, '', '', '']);
  s1Title.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, size: 14, color: { argb: BRAND.ink }, name: 'Calibri' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND.paper } };
    cell.border = { bottom: { style: 'medium', color: { argb: BRAND.accent } } };
  });
  const s1Meta = scheduleSheet.addRow([
    `Project: ${provenance.projectName}`,
    `Element: ${provenance.elementMark}`,
    `Object Revision: ${provenance.sourceObjectRevision}`,
  ]);
  s1Meta.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, size: 10, color: { argb: BRAND.muted }, name: 'Calibri' };
  });
  const s1Notice = scheduleSheet.addRow([EXCEL_ENGINEERING_LIMITATION_NOTICE]);
  s1Notice.getCell(1).font = { italic: true, size: 9, color: { argb: BRAND.muted }, name: 'Calibri' };
  const s1Status = scheduleSheet.addRow([`Review Status: ${provenance.reviewStatus}`]);
  s1Status.getCell(1).font = { size: 9, color: { argb: BRAND.muted }, name: 'Calibri' };
  scheduleSheet.addRow([]);
  const s1Header = scheduleSheet.addRow([
    'Bar Mark',
    'Sketch',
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
  styleHeaderRow(s1Header, [10, 9, 30, 9, 12, 9, 17, 20, 14, 13, 15, 13]);
  scheduleSheet.views = [{ state: 'frozen', ySplit: s1Header.number }];
  input.scheduleRows.forEach((row, index) => {
    const mass = summarizeMassKg(row.totalMassKg);
    const { legs, bends } = shapeGlyphFor(row);
    const dataRow = scheduleSheet.addRow([
      row.barMark,
      '',
      shapeNameWithCode(row),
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
    dataRow.height = 22;
    const alignments: readonly ('left' | 'center' | 'right')[] = [
      'left', 'center', 'left', 'center', 'left', 'center', 'right', 'right', 'right', 'right', 'right', 'right',
    ];
    dataRow.eachCell({ includeEmpty: true }, (cell, col) => {
      styleBodyCell(cell, index, alignments[col - 1] ?? 'left');
    });
    const imageId = workbook.addImage({ buffer: // exceljs .d.ts pins a legacy non-generic Buffer type; never-cast bridges the two.
      Buffer.from(shapeGlyphPng(legs, bends)) as unknown as never, extension: 'png' });
    scheduleSheet.addImage(imageId, {
      tl: { col: 1.15, row: dataRow.number - 1 + 0.15 },
      ext: { width: 46, height: 26 },
    });
  });
  const totalMassKg = summarizeMassKg(
    input.scheduleRows.reduce((sum, row) => sum + row.totalMassKg, 0),
  );
  scheduleSheet.addRow([]);
  const s1Totals = scheduleSheet.addRow([
    'TOTALS',
    '',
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
  s1Totals.eachCell({ includeEmpty: true }, (cell) => {
    cell.style = { ...totalsStyle };
  });

  // --- Sheet 2: Bar bending schedule ---
  const bbsSheet = workbook.addWorksheet('Bar Bending Schedule', {
    pageSetup: { paperSize: 9, orientation: 'landscape' },
  });
  const s2Title = bbsSheet.addRow([`Axumatic — Bar Bending Schedule`, '', '', '']);
  s2Title.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, size: 14, color: { argb: BRAND.ink }, name: 'Calibri' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND.paper } };
    cell.border = { bottom: { style: 'medium', color: { argb: BRAND.accent } } };
  });
  const s2Meta = bbsSheet.addRow([
    `Project: ${provenance.projectName}`,
    `Element: ${provenance.elementMark}`,
    `Object Revision: ${provenance.sourceObjectRevision}`,
  ]);
  s2Meta.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, size: 10, color: { argb: BRAND.muted }, name: 'Calibri' };
  });
  const s2Notice = bbsSheet.addRow([EXCEL_ENGINEERING_LIMITATION_NOTICE]);
  s2Notice.getCell(1).font = { italic: true, size: 9, color: { argb: BRAND.muted }, name: 'Calibri' };
  const s2Method = bbsSheet.addRow([`Cut-Length Method: ${input.cutLengthMethodLabel}`]);
  s2Method.getCell(1).font = { size: 9, color: { argb: BRAND.muted }, name: 'Calibri' };
  bbsSheet.addRow([]);
  const s2Header = bbsSheet.addRow([
    'Bar Mark',
    'Sketch',
    'Shape',
    'Dia (mm)',
    'Steel Grade',
    'Quantity',
    'Bending Dims (mm)',
    'Bends (deg)',
    'Inner Mandrel Dia (mm)',
    'Outer Leg Sum (mm)',
    'Tangent Setback (mm)',
    'Bend Arc / Deduction (mm)',
    'Cut Length (mm, exact)',
    `Cut Length (${prefs.bbsCutLengthUnit}, rounded to ${step} mm)`,
    'Total Length (m)',
    'Total Mass (kg)',
  ]);
  styleHeaderRow(s2Header, [10, 9, 30, 9, 12, 9, 18, 11, 15, 15, 14, 17, 17, 20, 14, 13]);
  bbsSheet.views = [{ state: 'frozen', ySplit: s2Header.number }];
  input.bbsRows.forEach((row, index) => {
    const breakdown = row.cutLengthBreakdownMm;
    const { legs, bends } = shapeGlyphFor(row);
    const dataRow = bbsSheet.addRow([
      row.barMark,
      '',
      shapeNameWithCode(row),
      row.barDiameterMm,
      row.steelGradeId,
      row.quantity,
      row.shapeDimensionsText ?? row.outerLegLengthsMm.join(' + '),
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
    ]);
    dataRow.height = 22;
    const alignments: readonly ('left' | 'center' | 'right')[] = [
      'left', 'center', 'left', 'center', 'left', 'center', 'left', 'center', 'center', 'right', 'right', 'right', 'right', 'right', 'right', 'right',
    ];
    dataRow.eachCell({ includeEmpty: true }, (cell, col) => {
      styleBodyCell(cell, index, alignments[col - 1] ?? 'left');
    });
    const imageId = workbook.addImage({ buffer: // exceljs .d.ts pins a legacy non-generic Buffer type; never-cast bridges the two.
      Buffer.from(shapeGlyphPng(legs, bends)) as unknown as never, extension: 'png' });
    bbsSheet.addImage(imageId, {
      tl: { col: 1.15, row: dataRow.number - 1 + 0.15 },
      ext: { width: 46, height: 26 },
    });
  });

  // --- Sheet 3: Notes & provenance ---
  const notesSheet = workbook.addWorksheet('Notes & Provenance');
  const nTitle = notesSheet.addRow(['Axumatic Export — Notes & Provenance']);
  nTitle.getCell(1).font = { bold: true, size: 14, color: { argb: BRAND.ink }, name: 'Calibri' };
  nTitle.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND.paper } };
  nTitle.getCell(1).border = { bottom: { style: 'medium', color: { argb: BRAND.accent } } };
  const nNotice = notesSheet.addRow([EXCEL_ENGINEERING_LIMITATION_NOTICE]);
  nNotice.getCell(1).font = { italic: true, size: 9, color: { argb: BRAND.muted }, name: 'Calibri' };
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
