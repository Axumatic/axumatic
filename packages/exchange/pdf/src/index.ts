/**
 * Deterministic Vector PDF sheet & report exchange adapter (`@axumatic/exchange-pdf`, `ADR-0003`).
 * Verifies both `pdfkit` (`0.21.0`, `MIT`) stream generation and `pdf-lib` (`1.17.1`, `MIT`) metadata/inspection,
 * embedding ISO A0–A4 sheet dimensions and mandatory engineering non-certification notices.
 */

import {
  labelBbsShapeDimensions,
  validateUnitAndDraftingPreferences,
  type DrawingSheetSize,
  type UnitAndDraftingPreferences,
} from '@axumatic/engineering-units';
import { PDFDocument as PdfLibDocument } from 'pdf-lib';
import PDFDocument from 'pdfkit';

export const PDF_ENGINEERING_LIMITATION_NOTICE =
  'Draft for engineering review — Model-generated structural drawing for coordination and construction use. Axumatic does not perform structural analysis or certify structural adequacy.';

/** Landscape ISO A-series dimensions in PostScript points (`1 pt = 1/72 in`, `1 mm = 72 / 25.4 pt`). */
export const ISO_LANDSCAPE_SHEET_MM: Readonly<
  Record<DrawingSheetSize, { readonly widthMm: number; readonly heightMm: number }>
> = Object.freeze({
  A4: { widthMm: 297, heightMm: 210 },
  A3: { widthMm: 420, heightMm: 297 },
  A2: { widthMm: 594, heightMm: 420 },
  A1: { widthMm: 841, heightMm: 594 },
  A0: { widthMm: 1189, heightMm: 841 },
});

export function mmToPdfPoints(mm: number): number {
  return (mm * 72) / 25.4;
}

export interface StructuralPdfSheetSpec {
  readonly sheetSize: DrawingSheetSize;
  readonly projectName: string;
  readonly sheetTitle: string;
  readonly scaleLabel: string;
  readonly revisionId: string;
}

export async function generateStructuralPdfSheetBytes(
  spec: StructuralPdfSheetSpec,
): Promise<Uint8Array> {
  const dims = ISO_LANDSCAPE_SHEET_MM[spec.sheetSize];
  const widthPt = mmToPdfPoints(dims.widthMm);
  const heightPt = mmToPdfPoints(dims.heightMm);

  const rawBytes = await new Promise<Uint8Array>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [widthPt, heightPt],
      margin: mmToPdfPoints(10),
      info: {
        Title: `${spec.projectName} — ${spec.sheetTitle}`,
        Author: 'Axumatic',
        Subject: PDF_ENGINEERING_LIMITATION_NOTICE,
        Keywords: `Axumatic,Structural Detailing,${spec.revisionId}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));

    const borderMargin = mmToPdfPoints(10);
    doc
      .lineWidth(1)
      .rect(
        borderMargin,
        borderMargin,
        widthPt - 2 * borderMargin,
        heightPt - 2 * borderMargin,
      )
      .stroke('#111827');

    doc
      .font('Helvetica-Bold')
      .fontSize(12)
      .text(`${spec.projectName} — ${spec.sheetTitle}`, borderMargin + 12, borderMargin + 12);

    doc
      .font('Helvetica')
      .fontSize(9)
      .text(
        `Scale: ${spec.scaleLabel}   |   Sheet: ${spec.sheetSize}   |   Revision: ${spec.revisionId}`,
        borderMargin + 12,
        borderMargin + 30,
      );

    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .text(
        PDF_ENGINEERING_LIMITATION_NOTICE,
        borderMargin + 12,
        heightPt - borderMargin - 18,
      );

    doc.end();
  });

  // Stamp custom PDF metadata deterministically via pdf-lib and verify page count/integrity
  const pdfDoc = await PdfLibDocument.load(rawBytes);
  pdfDoc.setProducer('Axumatic Offline Detailing Engine');
  return pdfDoc.save();
}

export async function inspectPdfSheetMetadata(pdfBytes: Uint8Array): Promise<{
  readonly pageCount: number;
  readonly title: string | undefined;
  readonly subject: string | undefined;
}> {
  const doc = await PdfLibDocument.load(pdfBytes);
  return Object.freeze({
    pageCount: doc.getPageCount(),
    title: doc.getTitle(),
    subject: doc.getSubject(),
  });
}

// ============================================================================
// DELIVERABLE PDF SHEETS FROM DRAWING-2D + SCHEDULE ARTIFACT PAYLOADS
// (V1 output package "Drawing sheet / PDF", PR-006). Page 1 is the drawing
// sheet (title block, plan, orthogonal sections, legend, notes, review status);
// page 2 is the reinforcement schedule + bar bending schedule with method
// disclosure and provenance. Consumes the versioned payload shapes emitted by
// `@axumatic/module-isolated-footing` (`axumatic.isolated-footing.drawing-2d/v1`,
// `*-schedule/v1`) via the structural interfaces below (schema contracts pinned
// without coupling this adapter to any module package).
// ============================================================================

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

/** Structural pin of `axumatic.isolated-footing.drawing-2d/v1` (keep in sync with `@axumatic/exchange-dxf` and the module payload schema). */
export interface FootingDrawing2DPayloadV1 {
  readonly plan: {
    readonly outlineMm: readonly (readonly [number, number])[];
    readonly orientationDeg: number;
    readonly thicknessMm: number;
    readonly topLevelMm: number;
    readonly bottomLevelMm: number;
    readonly concreteGradeId: string;
    readonly gridReference?: string;
    readonly column: {
      readonly outlineMm: readonly (readonly [number, number])[];
      readonly pedestalHeightMm: number;
    };
    readonly pedestal?: {
      readonly heightMm: number;
      readonly centerMm: readonly [number, number];
      readonly outlineMm: readonly (readonly [number, number])[];
    };
    readonly blinding?: {
      readonly thicknessMm: number;
      readonly extensionMm: number;
      readonly outlineMm: readonly (readonly [number, number])[];
    };
    readonly groundLevelMm?: number;
    readonly starterBars?: {
      readonly barMark: string;
      readonly barDiameterMm: number;
      readonly quantity: number;
      readonly shape: 'straight' | 'bent-90-bottom';
      readonly positionsMm: readonly (readonly [number, number])[];
      readonly arrangementConvention: string;
      readonly connectionNote?: string;
      readonly callout: string;
    };
    readonly covers: {
      readonly coverBottomMm: number;
      readonly coverTopMm: number;
      readonly coverSideMm: number;
    };
    readonly matLayers: readonly {
      readonly mat?: 'bottom' | 'top';
      readonly direction: 'alongLength' | 'alongWidth';
      readonly layer: 'lower' | 'upper';
      readonly barMark: string;
      readonly barDiameterMm: number;
      readonly barShape?: 'straight' | 'u-bar' | 'l-bar';
      readonly hookHeightMm: number;
      readonly count: number;
      readonly callout?: string;
      readonly positionsMm: readonly number[];
      readonly runStartMm: number;
      readonly runEndMm: number;
    }[];
    readonly dimensions: readonly {
      readonly id: string;
      readonly label: string;
      readonly fromMm: readonly [number, number];
      readonly toMm: readonly [number, number];
    }[];
    readonly notes: readonly string[];
  };
  readonly sections: readonly {
    readonly id: string;
    readonly uAxis: 'x' | 'y';
    readonly profileOutlineMm: readonly (readonly [number, number])[];
    readonly columnProfileMm: {
      readonly centerUMm: number;
      readonly widthMm: number;
      readonly pedestalHeightMm: number;
    };
    readonly pedestalProfileMm?: {
      readonly centerUMm: number;
      readonly widthMm: number;
      readonly heightMm: number;
    };
    readonly blindingProfileMm?: readonly (readonly [number, number])[];
    readonly groundLevelZMm?: number;
    readonly groundLevelMm?: number;
    readonly inPlaneBars: readonly {
      readonly mat?: 'bottom' | 'top';
      readonly barMark: string;
      readonly direction: 'alongLength' | 'alongWidth';
      readonly layer: 'lower' | 'upper';
      readonly barDiameterMm: number;
      readonly barShape?: 'straight' | 'u-bar' | 'l-bar';
      readonly legEnds?: 'both' | 'start' | 'end';
      readonly hookHeightMm: number;
      readonly zCenterMm: number;
      readonly uFromMm: number;
      readonly uToMm: number;
      readonly representativePositionMm: number;
    }[];
    readonly piercingBars: readonly {
      readonly mat?: 'bottom' | 'top';
      readonly barMark: string;
      readonly direction: 'alongLength' | 'alongWidth';
      readonly layer: 'lower' | 'upper';
      readonly barDiameterMm: number;
      readonly zCenterMm: number;
      readonly uPositionMm: number;
    }[];
    readonly dowels?: readonly {
      readonly barMark: string;
      readonly barDiameterMm: number;
      readonly uPositionMm: number;
      readonly zFromMm: number;
      readonly zToMm: number;
      readonly hookUMm: number;
    }[];
    readonly levels: { readonly topLevelMm: number; readonly bottomLevelMm: number };
  }[];
}

export interface DeliverableScheduleRow {
  readonly barMark: string;
  readonly shapeDescription: string;
  /** BS 8666 shape code ('00' straight, '21' U, '11' L) when the payload carries it. */
  readonly shapeCode?: string;
  /** Outer leg lengths (`mm`) — drives the schedule shape glyph. */
  readonly outerLegLengthsMm?: readonly number[];
  /** Interior bend angles (`deg`) — drives the schedule shape glyph. */
  readonly bendAnglesDeg?: readonly number[];
  /**
   * BS 8666 bending dimensions with letters and the free dimension in
   * parentheses (e.g. `A=450, B=1200, (C)=450`) when the payload carries them.
   */
  readonly shapeDimensionsText?: string;
  readonly barDiameterMm: number;
  readonly steelGradeId: string;
  readonly quantity: number;
  readonly cutLengthMm: number;
  readonly totalLengthMm: number;
  readonly totalMassKg: number;
}

export interface DeliverableBbsRow extends DeliverableScheduleRow {
  readonly outerLegLengthsMm: readonly number[];
  readonly bendAnglesDeg: readonly number[];
  readonly innerMandrelDiameterMm: number;
}

export interface FootingDeliverablePdfInput {
  readonly provenance: DeliverableExportProvenance;
  readonly preferences: UnitAndDraftingPreferences;
  readonly drawing: FootingDrawing2DPayloadV1;
  /** Reinforcing steel grade for the sheet materials line (mirrors the sheet header). */
  readonly steelGradeId?: string;
  readonly bbsMethodLabel: string;
  readonly scheduleRows: readonly DeliverableScheduleRow[];
  readonly bbsRows: readonly DeliverableBbsRow[];
  readonly roundingNotes: readonly string[];
}

/** FILE-005: revision-stamped export names so regeneration never silently overwrites a frozen deliverable. */
export function defaultDeliverablePdfFileName(
  provenance: Pick<DeliverableExportProvenance, 'elementMark' | 'sourceObjectRevision'>,
): string {
  const safeMark = provenance.elementMark.replace(/[^A-Za-z0-9._-]+/g, '_');
  return `${safeMark}-plan-rev${provenance.sourceObjectRevision}.pdf`;
}

/**
 * Standard sheet scale for isolated-foundation drawings: 1:50 — an ISO 5455
 * preferred reduction scale and the conventional foundation-plan scale. The
 * plan deliberately keeps whitespace on the sheet instead of being enlarged to
 * fill the page. Oversize views step down the ISO preferred series (1:100,
 * 1:200, ...) until they fit; intermediate denominators are only used in the
 * exceptional fallback (ISO 5455 allows them where the preferred scales cannot
 * apply).
 */
export const STANDARD_PLAN_SCALE_N = 50;
const ISO_REDUCTION_DENOMINATORS = [50, 100, 200, 500, 1000] as const;

/**
 * Picks the scale denominator per ISO 5455: start at the standard 1:50 and
 * only reduce (larger denominator) until the views fit. Never enlarges past
 * 1:50 — foundation sheets carry their plans at the standard scale with room
 * for dimension chains, notes and schedules.
 */
export function pickSheetScaleDenominator(requiredN: number): number {
  return ISO_REDUCTION_DENOMINATORS.find((n) => n >= requiredN) ?? Math.ceil(requiredN);
}

/**
 * Design-cloned sheet presentation, light (print) variant. These values mirror
 * the workspace sheet's resolved light palette by VALUE only — this adapter
 * never imports the graphic-language module (adapter isolation, ADR-0003).
 */
const SHEET = Object.freeze({
  paper: '#F7F6F2',
  ink: '#2B2724',
  inkMuted: '#6E675F',
  accent: '#DF895E',
  rebarX: '#B85F38',
  rebarY: '#2B2724',
  rebarStarter: '#2B2724',
  marker: '#1E2126',
  chipFill: '#FFFFFF',
  chipText: '#2B2724',
  chipStroke: '#D8D3CC',
  cutFill: '#EAE3D9',
  aggregate: '#8A8178',
  soilFill: '#F6E7C8',
  soilLine: '#C9A86B',
});

type PdfDoc = InstanceType<typeof PDFDocument>;

/** Shape glyph cell: a small BS 8666-style sketch alongside its name. */
export interface ShapeGlyphCell {
  readonly glyph: true;
  readonly outerLegLengthsMm: readonly number[];
  readonly bendAnglesDeg: readonly number[];
  /** Shape name drawn to the right of the sketch. */
  readonly text?: string;
}

export interface ScheduleColumn {
  readonly header: string;
  /** Optional unit line drawn under the header INSIDE the header cell. */
  readonly unit?: string;
  readonly width: number;
  readonly align?: 'left' | 'center' | 'right';
}

/** Fit a single text line into `maxWpt`, ellipsising rather than ever wrapping. */
function fitLine(doc: PdfDoc, text: string, maxWpt: number): string {
  if (doc.widthOfString(text) <= maxWpt) return text;
  let t = text;
  while (t.length > 1 && doc.widthOfString(`${t}...`) > maxWpt) t = t.slice(0, -1);
  return `${t}...`;
}

/**
 * BS 8666-style shape sketch (shape codes 00 straight / 11 L / 21 U) drawn
 * from the bar's own outer legs + bend angles inside the cell box.
 */
function drawShapeGlyph(
  doc: PdfDoc,
  x: number,
  y: number,
  w: number,
  h: number,
  outerLegLengthsMm: readonly number[],
  bendAnglesDeg: readonly number[],
  color: string,
): void {
  const sorted = [...outerLegLengthsMm].sort((a, b) => b - a);
  const main = sorted[0] ?? 1;
  const hook = sorted[1] ?? 0;
  const hookRatio = main > 0 ? Math.min(Math.max(hook / main, 0.18), 0.55) : 0;
  const bendCount = bendAnglesDeg.length;
  const pad = 1;
  const gw = w - 2 * pad;
  const gh = h - 2 * pad;
  const px = x + pad;
  const py = y + pad;
  const hookPx = gh * hookRatio;
  const midY = py + gh / 2;
  doc.lineWidth(1).strokeColor(color);
  if (bendCount >= 2 && hookPx > 0) {
    doc
      .moveTo(px, midY - hookPx / 2)
      .lineTo(px, midY + hookPx / 2)
      .lineTo(px + gw, midY + hookPx / 2)
      .lineTo(px + gw, midY - hookPx / 2)
      .stroke();
  } else if (bendCount === 1 && hookPx > 0) {
    doc.moveTo(px, midY - hookPx / 2).lineTo(px + gw, midY - hookPx / 2).lineTo(px + gw, midY + hookPx / 2).stroke();
  } else {
    doc.moveTo(px, midY).lineTo(px + gw, midY).stroke();
  }
  // BS 8666 dimension letters beside each leg (free dimension in parentheses).
  const { dimensions } = labelBbsShapeDimensions(outerLegLengthsMm, bendAnglesDeg);
  const labelFor = (index: number): string => {
    const dimension = dimensions[index];
    if (!dimension) return '';
    return dimension.isFreeDimension ? `(${dimension.letter})` : dimension.letter;
  };
  doc.font('Helvetica').fontSize(3.5).fillColor(color);
  const drawLetter = (label: string, lx: number, ly: number): void => {
    if (label === '') return;
    doc.text(label, lx, ly, { lineBreak: false });
  };
  const twFor = (label: string): number => doc.widthOfString(label);
  if (bendCount >= 2 && hookPx > 0) {
    drawLetter(labelFor(0), px + 1.2, midY - 2.6);
    drawLetter(labelFor(1), px + gw / 2 - twFor(labelFor(1)) / 2, midY + hookPx / 2 - 4.2);
    drawLetter(labelFor(2), px + gw - twFor(labelFor(2)) - 1.2, midY - 2.6);
  } else if (bendCount === 1 && hookPx > 0) {
    drawLetter(labelFor(1), px + gw / 2 - twFor(labelFor(1)) / 2, midY - hookPx / 2 + 1.2);
    drawLetter(labelFor(0), px + gw - twFor(labelFor(0)) - 1.2, midY - 2.6);
  } else {
    drawLetter(labelFor(0), px + gw / 2 - twFor(labelFor(0)) / 2, midY - 4.2);
  }
}

function drawTable(
  doc: PdfDoc,
  startX: number,
  startY: number,
  columns: readonly ScheduleColumn[],
  rows: readonly (readonly (string | ShapeGlyphCell)[])[],
  options: { readonly headerHeight: number; readonly rowHeight: number },
): number {
  let y = startY;
  const totalW = columns.reduce((sum, c) => sum + c.width, 0);
  // Branded header band: ink fill, paper text, unit line inside the cell.
  doc.rect(startX, y, totalW, options.headerHeight).fill(SHEET.ink);
  let x = startX;
  for (const column of columns) {
    doc.font('Helvetica-Bold').fontSize(6.5).fillColor(SHEET.paper);
    const headerY = column.unit ? y + 2.2 : y + options.headerHeight / 2 - 2.6;
    doc.text(fitLine(doc, column.header, column.width - 6), x + 3, headerY, { lineBreak: false });
    if (column.unit) {
      doc.font('Helvetica').fontSize(5.5).fillColor(SHEET.chipStroke);
      doc.text(fitLine(doc, column.unit, column.width - 6), x + 3, y + options.headerHeight - 5.5, { lineBreak: false });
    }
    x += column.width;
  }
  y += options.headerHeight;
  let rowIndex = 0;
  for (const row of rows) {
    x = startX;
    // Zebra rows on the brand paper tint; hairline chip-stroke grid.
    if (rowIndex % 2 === 1) {
      doc.rect(startX, y, totalW, options.rowHeight).fill('#EFEAE3');
    }
    for (let c = 0; c < columns.length; c += 1) {
      const cell = row[c] ?? '';
      const column = columns[c]!;
      if (typeof cell === 'object' && cell !== null && 'glyph' in cell) {
        const glyphW = 26;
        drawShapeGlyph(doc, x + 3, y + 1.5, glyphW, options.rowHeight - 3, cell.outerLegLengthsMm, cell.bendAnglesDeg, SHEET.rebarX);
        if (cell.text) {
          doc.font('Helvetica').fontSize(7).fillColor(SHEET.ink);
          const text = fitLine(doc, cell.text, column.width - glyphW - 10);
          doc.text(text, x + 6 + glyphW, y + options.rowHeight / 2 - 2.7, { lineBreak: false });
        }
      } else {
        doc.font('Helvetica').fontSize(7).fillColor(SHEET.ink);
        const text = fitLine(doc, String(cell), column.width - 6);
        const tw = doc.widthOfString(text);
        const tx = column.align === 'right' ? x + column.width - 3 - tw : column.align === 'center' ? x + (column.width - tw) / 2 : x + 3;
        doc.text(text, tx, y + options.rowHeight / 2 - 2.7, { lineBreak: false });
      }
      x += column.width;
    }
    doc.lineWidth(0.4).strokeColor(SHEET.chipStroke).rect(startX, y, totalW, options.rowHeight).stroke();
    y += options.rowHeight;
    rowIndex += 1;
  }
  // Outer + vertical hairlines last so the zebra fills stay clean.
  doc.lineWidth(0.6).strokeColor(SHEET.ink);
  doc.rect(startX, startY, totalW, y - startY).stroke();
  x = startX;
  for (let c = 0; c < columns.length - 1; c += 1) {
    x += columns[c]!.width;
    doc.moveTo(x, startY).lineTo(x, y).stroke();
  }
  return y;
}

/** Derive a shape glyph cell from schedule-row shape fields (with text fallback). */
function shapeGlyphFor(row: {
  readonly shapeCode?: string;
  readonly outerLegLengthsMm?: readonly number[];
  readonly bendAnglesDeg?: readonly number[];
  readonly shapeDescription?: string;
}): ShapeGlyphCell {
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
  return {
    glyph: true,
    outerLegLengthsMm: legs,
    bendAnglesDeg: bends,
    text: row.shapeCode ? `BS 8666 shape ${row.shapeCode} — ${row.shapeDescription}` : row.shapeDescription,
  };
}

/**
 * Generates the isolated-footing drawing sheet + schedules PDF (V1 output package):
 * title block with project metadata, drawing number, scale, units, issue/revision and
 * review status; plan and orthogonal sections rendered from actual artifact geometry;
 * legend, notes, and the mandatory non-certification notice on every page.
 */
export async function generateFootingDeliverablePdfBytes(
  input: FootingDeliverablePdfInput,
): Promise<Uint8Array> {
  const prefs = validateUnitAndDraftingPreferences(input.preferences);
  const dims = ISO_LANDSCAPE_SHEET_MM[prefs.drawingSheetSize];
  const widthPt = mmToPdfPoints(dims.widthMm);
  const heightPt = mmToPdfPoints(dims.heightMm);
  const marginPt = mmToPdfPoints(12);
  const titleBlockHeightPt = mmToPdfPoints(38);

  const { plan } = input.drawing;
  const planLengthMm = plan.outlineMm[2]![0] - plan.outlineMm[0]![0];
  const planWidthMm = plan.outlineMm[2]![1] - plan.outlineMm[0]![1];
  const maxPedestalMm = Math.max(
    plan.column.pedestalHeightMm,
    ...input.drawing.sections.map((s) => s.columnProfileMm.pedestalHeightMm),
    0,
  );

  // View areas on page 1 (in paper mm): plan left, sections right.
  const viewTopMm = 18;
  const viewBottomMm = dims.heightMm - 12 - 38 - 26;
  const leftX = 14;
  const leftW = dims.widthMm * 0.52;
  const rightX = leftX + leftW + 10;
  const rightW = dims.widthMm - rightX - 14;

  // Standard 1:50 for foundation sheets (ISO 5455); the ISO ladder reduces
  // further only when the views do not fit.
  const fitRatios = [
    planLengthMm / (leftW - 40),
    planWidthMm / (viewBottomMm - viewTopMm - 30),
    ...input.drawing.sections.flatMap((s) => {
      const uSpan = 2 * Math.abs(s.profileOutlineMm[0]![0]);
      return [
        uSpan / rightW,
        (plan.thicknessMm + s.columnProfileMm.pedestalHeightMm + 600) /
          ((viewBottomMm - viewTopMm - 8) / Math.max(1, input.drawing.sections.length)),
      ];
    }),
  ];
  const requiredN = Math.max(...fitRatios, 0.0001);
  const scaleN = pickSheetScaleDenominator(requiredN);
  // ISO 5455 designation: "SCALE 1:N" (the title block prefixes SCALE).
  const scaleLabel = `1:${scaleN}`;
  const k = (vMm: number) => mmToPdfPoints(vMm) / scaleN;

  const rawBytes = await new Promise<Uint8Array>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [widthPt, heightPt],
      margin: marginPt,
      info: {
        Title: `${input.provenance.projectName} — ${input.provenance.elementMark} Isolated Footing`,
        Author: 'Axumatic',
        Subject: PDF_ENGINEERING_LIMITATION_NOTICE,
        Keywords: `Axumatic,Structural Detailing,${input.provenance.elementMark},rev${input.provenance.sourceObjectRevision}`,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));

    // ================= PAGE 1 — DRAWING SHEET =================
    // Design-cloned sheet presentation (light / print variant) inside the ISO
    // deliverable frame: warm-white paper, ink line work, clay accents, cream
    // callout chips, aggregate cut poche and end-on bar-leg dots. Values mirror
    // the workspace sheet's resolved light palette; this adapter never imports
    // the graphic-language module (adapter isolation, ADR-0003).

    doc.rect(0, 0, widthPt, heightPt).fill(SHEET.paper);
    doc.lineWidth(1).rect(marginPt, marginPt, widthPt - 2 * marginPt, heightPt - 2 * marginPt).stroke(SHEET.ink);

    const materialsLabel = input.steelGradeId
      ? `CONCRETE ${plan.concreteGradeId} · REBAR ${input.steelGradeId} · ETHIOPIAN STANDARD`
      : `CONCRETE ${plan.concreteGradeId} · ETHIOPIAN STANDARD`;
    const drawViewTitle = (xMm: number, yMm: number, title: string, scaleText: string): void => {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(SHEET.ink).text(title, mmToPdfPoints(xMm), mmToPdfPoints(yMm));
      const underlineWpt = doc.widthOfString(title);
      doc
        .lineWidth(1.4)
        .strokeColor(SHEET.accent)
        .moveTo(mmToPdfPoints(xMm), mmToPdfPoints(yMm) + 10.5)
        .lineTo(mmToPdfPoints(xMm) + underlineWpt, mmToPdfPoints(yMm) + 10.5)
        .stroke();
      doc.font('Helvetica').fontSize(6).fillColor(SHEET.ink).text(scaleText, mmToPdfPoints(xMm), mmToPdfPoints(yMm) + 13);
      doc
        .font('Helvetica')
        .fontSize(5)
        .fillColor(SHEET.inkMuted)
        .text(materialsLabel, mmToPdfPoints(xMm), mmToPdfPoints(yMm) + 21);
    };

    // --- Plan view --- (sheet-mm mapping: y grows downward from the page top)
    const planOriginX = leftX + Math.max(0, (leftW - planLengthMm / scaleN) / 2);
    const planOriginY = viewTopMm + 26;
    const planX = (xMm: number) => mmToPdfPoints(planOriginX) + k(xMm + planLengthMm / 2);
    const planY = (yMm: number) => mmToPdfPoints(planOriginY) + k(planWidthMm / 2 - yMm);
    const planSheetX = (xMm: number) => planOriginX + (xMm + planLengthMm / 2) / scaleN;
    const planSheetY = (yMm: number) => planOriginY + (planWidthMm / 2 - yMm) / scaleN;
    drawViewTitle(
      leftX,
      viewTopMm,
      `PLAN — ${input.provenance.elementMark} · ${plan.thicknessMm} mm · ${plan.concreteGradeId}`,
      `SCALE ${scaleLabel}`,
    );

    /** Deterministic aggregate speckle (mirrors the sheet's aggregate-plan pattern). */
    const SPECKLE: readonly (readonly [number, number])[] = [
      [40, 55], [120, 30], [210, 70], [265, 140], [75, 150],
      [160, 130], [240, 230], [50, 250], [140, 215], [200, 175],
    ];
    const drawSpeckle = (
      minXpt: number,
      minYpt: number,
      maxXpt: number,
      maxYpt: number,
      stepPt: number,
      color: string,
    ): void => {
      doc.fillColor(color);
      for (let ty = minYpt; ty <= maxYpt + 1; ty += stepPt) {
        for (let tx = minXpt; tx <= maxXpt + 1; tx += stepPt) {
          for (const [sx, sy] of SPECKLE) {
            const px = tx + (sx / 300) * stepPt;
            const py = ty + (sy / 300) * stepPt;
            if (px < minXpt || px > maxXpt || py < minYpt || py > maxYpt) continue;
            doc.circle(px, py, Math.max(stepPt * 0.035, 0.35)).fill(color);
          }
        }
      }
    };

    // Chips + leaders render LAST: opaque chips cover crossing lines and dots
    // (the sheet's chip rule). Geometry draws first; leaders and junction dots
    // flush before the chips so every chip covers the lines it crosses.
    const deferredLeaders: (() => void)[] = [];
    const deferredChips: (() => void)[] = [];
    const deferLeader = (draw: () => void): void => {
      deferredLeaders.push(draw);
    };
    const deferChip = (draw: () => void): void => {
      deferredChips.push(draw);
    };
    /** Callout chip (cream label, ink text) centred at sheet-mm coordinates. */
    const drawChip = (
      atXmm: number,
      atYmm: number,
      label: string,
      options: { readonly pill?: boolean } = {},
    ): void => {
      const textPt = 5.6;
      doc.font('Helvetica').fontSize(textPt);
      const wMm = doc.widthOfString(label) / mmToPdfPoints(1) + 3.4;
      const hMm = 5.2;
      const x = mmToPdfPoints(atXmm - wMm / 2);
      const y = mmToPdfPoints(atYmm - hMm / 2);
      doc.roundedRect(x, y, mmToPdfPoints(wMm), mmToPdfPoints(hMm), mmToPdfPoints(1.1));
      if (options.pill) {
        doc.fillAndStroke(SHEET.accent, SHEET.accent);
        doc.font('Helvetica-Bold').fontSize(textPt).fillColor(SHEET.paper);
      } else {
        doc.fillAndStroke(SHEET.chipFill, SHEET.chipStroke);
        doc.font('Helvetica').fontSize(textPt).fillColor(SHEET.chipText);
      }
      doc.text(label, x, y + mmToPdfPoints(hMm / 2) - textPt * 0.62, {
        width: mmToPdfPoints(wMm),
        align: 'center',
        lineBreak: false,
      });
    };
    /** Reference leader + junction dot (ISO 3766 marking language). */
    const drawLeader = (fromXmm: number, fromYmm: number, toXmm: number, toYmm: number): void => {
      doc
        .lineWidth(0.4)
        .strokeColor(SHEET.ink)
        .moveTo(mmToPdfPoints(fromXmm), mmToPdfPoints(fromYmm))
        .lineTo(mmToPdfPoints(toXmm), mmToPdfPoints(toYmm))
        .stroke();
      doc.circle(mmToPdfPoints(toXmm), mmToPdfPoints(toYmm), 1.1).fill(SHEET.ink);
    };
    /** Filled triangular arrowhead pointing along (tipX, tipY) → (tailX, tailY). */
    const drawArrow = (tipXpt: number, tipYpt: number, tailXpt: number, tailYpt: number): void => {
      const dx = tailXpt - tipXpt;
      const dy = tailYpt - tipYpt;
      const mag = Math.hypot(dx, dy) || 1;
      const ux = dx / mag;
      const uy = dy / mag;
      const len = 3.2;
      const half = 1.15;
      doc
        .polygon(
          [tipXpt, tipYpt],
          [tipXpt + ux * len - uy * half, tipYpt + uy * len + ux * half],
          [tipXpt + ux * len + uy * half, tipYpt + uy * len - ux * half],
        )
        .fill(SHEET.ink);
    };
    /** Dimension: extension lines + arrowed line + bold centred value. */
    const drawDimension = (dim: {
      readonly label: string;
      readonly fromMm: readonly [number, number];
      readonly toMm: readonly [number, number];
    }): void => {
      const horizontal =
        Math.abs(dim.toMm[0] - dim.fromMm[0]) >= Math.abs(dim.toMm[1] - dim.fromMm[1]);
      const colPts = plan.column.outlineMm;
      const colCenterX = colPts.reduce((s, p) => s + p[0], 0) / colPts.length;
      const colCenterY = colPts.reduce((s, p) => s + p[1], 0) / colPts.length;
      if (horizontal) {
        const edgeY = dim.fromMm[1];
        const shifted =
          edgeY <= -planWidthMm / 2 + 5 ? -planWidthMm / 2 - 320 : edgeY >= planWidthMm / 2 - 5 ? planWidthMm / 2 + 320 : null;
        let lineY = edgeY;
        let awayY = 0;
        if (shifted !== null) {
          lineY = shifted;
        } else {
          awayY = edgeY < colCenterY ? -1 : 1;
          lineY = edgeY + awayY * 320;
          for (const wx of [dim.fromMm[0], dim.toMm[0]]) {
            doc
              .lineWidth(0.35)
              .strokeColor(SHEET.inkMuted)
              .moveTo(planX(wx), planY(edgeY))
              .lineTo(planX(wx), planY(lineY + awayY * 60))
              .stroke();
          }
        }
        doc
          .lineWidth(0.5)
          .strokeColor(SHEET.ink)
          .moveTo(planX(dim.fromMm[0]), planY(lineY))
          .lineTo(planX(dim.toMm[0]), planY(lineY))
          .stroke();
        drawArrow(planX(dim.fromMm[0]), planY(lineY), planX(dim.toMm[0]), planY(lineY));
        drawArrow(planX(dim.toMm[0]), planY(lineY), planX(dim.fromMm[0]), planY(lineY));
        for (const wx of [dim.fromMm[0], dim.toMm[0]]) {
          doc
            .lineWidth(0.35)
            .strokeColor(SHEET.ink)
            .moveTo(planX(wx), planY(lineY) - 2)
            .lineTo(planX(wx), planY(lineY) + 2)
            .stroke();
        }
        const textY =
          shifted !== null ? (shifted > edgeY ? lineY - 150 : lineY + 150) : lineY - awayY * 150;
        const mx = (dim.fromMm[0] + dim.toMm[0]) / 2;
        doc.font('Helvetica-Bold').fontSize(6).fillColor(SHEET.ink);
        // PDFKit left-anchors text; centre the value on the dim line manually.
        doc.text(dim.label, planX(mx) - doc.widthOfString(dim.label) / 2, planY(textY), {
          lineBreak: false,
        });
      } else {
        const edgeX = dim.fromMm[0];
        const shifted =
          edgeX <= -planLengthMm / 2 + 5 ? -planLengthMm / 2 - 320 : edgeX >= planLengthMm / 2 - 5 ? planLengthMm / 2 + 320 : null;
        let lineX = edgeX;
        let awayX = 0;
        if (shifted !== null) {
          lineX = shifted;
        } else {
          awayX = edgeX < colCenterX ? -1 : 1;
          lineX = edgeX + awayX * 320;
          for (const wy of [dim.fromMm[1], dim.toMm[1]]) {
            doc
              .lineWidth(0.35)
              .strokeColor(SHEET.inkMuted)
              .moveTo(planX(edgeX), planY(wy))
              .lineTo(planX(lineX + awayX * 60), planY(wy))
              .stroke();
          }
        }
        doc
          .lineWidth(0.5)
          .strokeColor(SHEET.ink)
          .moveTo(planX(lineX), planY(dim.fromMm[1]))
          .lineTo(planX(lineX), planY(dim.toMm[1]))
          .stroke();
        drawArrow(planX(lineX), planY(dim.fromMm[1]), planX(lineX), planY(dim.toMm[1]));
        drawArrow(planX(lineX), planY(dim.toMm[1]), planX(lineX), planY(dim.fromMm[1]));
        for (const wy of [dim.fromMm[1], dim.toMm[1]]) {
          doc
            .lineWidth(0.35)
            .strokeColor(SHEET.ink)
            .moveTo(planX(lineX) - 2, planY(wy))
            .lineTo(planX(lineX) + 2, planY(wy))
            .stroke();
        }
        const textX =
          shifted !== null ? (shifted > edgeX ? lineX + 150 : lineX - 150) : lineX - awayX * 150;
        const my = (dim.fromMm[1] + dim.toMm[1]) / 2;
        doc.font('Helvetica-Bold').fontSize(6).fillColor(SHEET.ink);
        doc.text(dim.label, planX(textX) - doc.widthOfString(dim.label) / 2, planY(my) - 2, {
          lineBreak: false,
        });
      }
    };

    // Blinding (construction outline, continuous light line) around the footing.
    if (plan.blinding) {
      const bl = plan.blinding.outlineMm;
      doc.lineWidth(0.5).strokeColor(SHEET.inkMuted);
      doc
        .moveTo(planX(bl[0]![0]), planY(bl[0]![1]))
        .lineTo(planX(bl[1]![0]), planY(bl[1]![1]))
        .lineTo(planX(bl[2]![0]), planY(bl[2]![1]))
        .lineTo(planX(bl[3]![0]), planY(bl[3]![1]))
        .closePath()
        .stroke();
    }

    // Plan concrete: aggregate speckle poche clipped to the footing outline.
    const outline = plan.outlineMm;
    doc.save();
    doc
      .moveTo(planX(outline[0]![0]), planY(outline[0]![1]))
      .lineTo(planX(outline[1]![0]), planY(outline[1]![1]))
      .lineTo(planX(outline[2]![0]), planY(outline[2]![1]))
      .lineTo(planX(outline[3]![0]), planY(outline[3]![1]))
      .closePath()
      .clip();
    drawSpeckle(
      planX(-planLengthMm / 2),
      planY(planWidthMm / 2),
      planX(planLengthMm / 2),
      planY(-planWidthMm / 2),
      34,
      SHEET.aggregate,
    );
    doc.restore();
    doc
      .lineWidth(0.9)
      .strokeColor(SHEET.ink)
      .moveTo(planX(outline[0]![0]), planY(outline[0]![1]))
      .lineTo(planX(outline[1]![0]), planY(outline[1]![1]))
      .lineTo(planX(outline[2]![0]), planY(outline[2]![1]))
      .lineTo(planX(outline[3]![0]), planY(outline[3]![1]))
      .closePath()
      .stroke();

    // Rebar runs (family colours, continuous lines) + end-on leg dots + chips.
    const chipRowsX: number[] = [];
    const chipRowsY: number[] = [];
    for (const layerSpec of plan.matLayers) {
      const color = layerSpec.direction === 'alongLength' ? SHEET.rebarX : SHEET.rebarY;
      doc.lineWidth(layerSpec.layer === 'lower' ? 1.1 : 0.7).strokeColor(color);
      for (const positionMm of layerSpec.positionsMm) {
        if (layerSpec.direction === 'alongLength') {
          const y = positionMm - planWidthMm / 2;
          doc
            .moveTo(planX(layerSpec.runStartMm), planY(y))
            .lineTo(planX(layerSpec.runEndMm), planY(y))
            .stroke();
        } else {
          const x = positionMm - planLengthMm / 2;
          doc
            .moveTo(planX(x), planY(layerSpec.runStartMm))
            .lineTo(planX(x), planY(layerSpec.runEndMm))
            .stroke();
        }
      }
      // End-on dots (the sheet's plan symbol): U-bar legs at both run ends,
      // L-bar one leg per bar staggered, straight bars none.
      const barShape = layerSpec.barShape ?? (layerSpec.hookHeightMm > 0 ? 'u-bar' : 'straight');
      for (const [barIndex, positionMm] of layerSpec.positionsMm.entries()) {
        const legEnds: readonly ('start' | 'end')[] =
          barShape === 'u-bar'
            ? ['start', 'end']
            : barShape === 'l-bar'
              ? [barIndex % 2 === 0 ? 'start' : 'end']
              : [];
        for (const whichEnd of legEnds) {
          const runMm = whichEnd === 'start' ? layerSpec.runStartMm : layerSpec.runEndMm;
          const cx = layerSpec.direction === 'alongLength' ? runMm : positionMm - planLengthMm / 2;
          const cy = layerSpec.direction === 'alongLength' ? positionMm - planWidthMm / 2 : runMm;
          doc
            .circle(planX(cx), planY(cy), Math.max(k(layerSpec.barDiameterMm / 2), 1.1))
            .fill(color);
        }
      }
      // Chip (mark + quantity + diameter + spacing, ISO 3766) inside the plan,
      // attached to the group's nearest bar — opaque chips cover crossings.
      const near = layerSpec.positionsMm.reduce((m, p) => Math.max(m, p), 0);
      const mid = (layerSpec.runStartMm + layerSpec.runEndMm) / 2;
      const label =
        `${layerSpec.barMark} · ${layerSpec.count}× ` +
        `${layerSpec.callout ?? `Ø${layerSpec.barDiameterMm}`}` +
        `${barShape === 'u-bar' ? ` U${layerSpec.hookHeightMm}` : barShape === 'l-bar' ? ` L${layerSpec.hookHeightMm}` : ''}` +
        `${layerSpec.mat === 'top' ? ' · TOP' : ''}`;
      if (layerSpec.direction === 'alongLength') {
        const targetY = near - planWidthMm / 2;
        const row = chipRowsX.length;
        chipRowsX.push(row);
        // Band above the plan: one chip row per X family, clear of the geometry.
        const chipYmm = planSheetY(planWidthMm / 2) - 7 - row * 8.5;
        deferLeader(() => {
          drawLeader(planSheetX(mid), chipYmm + 2.6, planSheetX(mid), planSheetY(targetY));
        });
        deferChip(() => {
          drawChip(planSheetX(mid), chipYmm, label);
        });
      } else {
        const targetX = near - planLengthMm / 2;
        const row = chipRowsY.length;
        chipRowsY.push(row);
        // Right band at a fixed sheet offset from the plan edge — clear of the
        // section-pill zone at the cut height.
        const chipHalfW = (doc.widthOfString(label) / mmToPdfPoints(1) + 3.4) / 2;
        const chipXmm = planSheetX(planLengthMm / 2) + 38 + chipHalfW + row * 6;
        deferLeader(() => {
          drawLeader(chipXmm - chipHalfW - 1, planSheetY(mid), planSheetX(targetX), planSheetY(mid));
        });
        deferChip(() => {
          drawChip(chipXmm, planSheetY(mid) - 3.5 + row * 7, label);
        });
      }
    }

    // Starter bars: filled dots + chip near the first bar.
    const starterBars = plan.starterBars;
    if (starterBars) {
      for (const [x, y] of starterBars.positionsMm) {
        doc.circle(planX(x), planY(y), Math.max(k(starterBars.barDiameterMm / 2), 1)).fill(SHEET.rebarStarter);
      }
      const anchor = starterBars.positionsMm[0] ?? [0, 0];
      const chipXmm = planSheetX(-planLengthMm / 2) + 22;
      const chipYmm = planSheetY(-planWidthMm / 2) - 7;
      const starterLabel = `${starterBars.barMark} · ${starterBars.callout}`;
      deferLeader(() => {
        drawLeader(chipXmm + 4, chipYmm - 2.6, planSheetX(anchor[0]), planSheetY(anchor[1]));
      });
      deferChip(() => {
        drawChip(chipXmm, chipYmm, starterLabel);
      });
    }

    // Column + pedestal: opaque support marks over the bars (Study 01).
    const drawSupport = (pts: readonly (readonly [number, number])[]): void => {
      doc
        .moveTo(planX(pts[0]![0]), planY(pts[0]![1]))
        .lineTo(planX(pts[1]![0]), planY(pts[1]![1]))
        .lineTo(planX(pts[2]![0]), planY(pts[2]![1]))
        .lineTo(planX(pts[3]![0]), planY(pts[3]![1]))
        .closePath();
      // The column carries its own bright mark tone at a heavier weight so its
      // lines stay clearly visible against the bar grid.
      doc.lineWidth(1.4).fillAndStroke(SHEET.paper, SHEET.marker);
    };
    if (plan.pedestal) drawSupport(plan.pedestal.outlineMm);
    drawSupport(plan.column.outlineMm);

    // Grid alignment language: chain-dot axes + hollow end bubbles.
    if (plan.gridReference) {
      const [letterRef, numberRef] = plan.gridReference.split('/');
      const colPts = plan.column.outlineMm;
      const colX = colPts.reduce((s, p) => s + p[0], 0) / colPts.length;
      const colY = colPts.reduce((s, p) => s + p[1], 0) / colPts.length;
      const bubbleRSheetMm = 2.8;
      const pushBubble = (xmm: number, ymm: number, label: string): void => {
        doc.circle(mmToPdfPoints(xmm), mmToPdfPoints(ymm), mmToPdfPoints(bubbleRSheetMm));
        doc.fillAndStroke(SHEET.paper, SHEET.inkMuted);
        doc
          .font('Helvetica-Bold')
          .fontSize(6)
          .fillColor(SHEET.ink)
          .text(label, mmToPdfPoints(xmm) - 6, mmToPdfPoints(ymm) - 2.2, { width: 12, align: 'center', lineBreak: false });
      };
      if (letterRef) {
        const axisTopYmm = planSheetY(planWidthMm / 2) - 7 - chipRowsX.length * 8.5 - 12;
        doc.dash([5, 2, 1, 2]);
        doc
          .lineWidth(0.45)
          .strokeColor(SHEET.inkMuted)
          .moveTo(planX(colX), planY(-planWidthMm / 2))
          .lineTo(mmToPdfPoints(planSheetX(colX)), mmToPdfPoints(axisTopYmm))
          .stroke();
        doc.undash();
        pushBubble(planSheetX(colX), axisTopYmm - 3.5, letterRef);
      }
      if (numberRef) {
        const axisLeftXmm = planSheetX(-planLengthMm / 2 - 1750);
        doc.dash([5, 2, 1, 2]);
        doc
          .lineWidth(0.45)
          .strokeColor(SHEET.inkMuted)
          .moveTo(mmToPdfPoints(axisLeftXmm), planY(colY))
          .lineTo(planX(planLengthMm / 2), planY(colY))
          .stroke();
        doc.undash();
        pushBubble(axisLeftXmm - 3.5, planSheetY(colY), numberRef);
      }
    }

    // Dimensions (ink arrows, bold centred values; interior sizes clear the support).
    for (const dim of plan.dimensions) drawDimension(dim);

    // Element + column callouts (the sheet's opaque chips).
    {
      const elementLabel = `RC FOOTING ${input.provenance.elementMark}`;
      const ex = planSheetX(planLengthMm / 2) - 18;
      const ey = planSheetY(planWidthMm / 2) - 7;
      deferLeader(() => {
        drawLeader(ex - 4, ey + 2.6, planSheetX(planLengthMm / 2 - 260), planSheetY(planWidthMm / 2 - 260));
      });
      deferChip(() => {
        drawChip(ex, ey, elementLabel);
      });
      const columnLabel = plan.pedestal ? 'COLUMN / PEDESTAL' : 'COLUMN';
      const colXs = plan.column.outlineMm.map((p) => p[0]!);
      const colRight = Math.max(...colXs);
      const colHalfW = (doc.widthOfString(columnLabel) / mmToPdfPoints(1) + 3.4) / 2;
      const cx = planSheetX(planLengthMm / 2) + 38 + colHalfW;
      const cy = planSheetY(0) - 3.5 + chipRowsY.length * 7 + 11;
      // Short direct leader to the column's nearest edge — never across the plan.
      deferLeader(() => {
        drawLeader(cx - colHalfW - 1, cy + 2.6, planSheetX(colRight), planSheetY(0));
      });
      deferChip(() => {
        drawChip(cx, cy, columnLabel);
      });
    }

    // Section cut A—A: chain line only off-grid; arrows at the plan edges;
    // pills tied to the cut-line ends by short direct stubs (the sheet language).
    {
      const cutY = 0;
      const numberAxis = plan.gridReference?.split('/')[1];
      const colPts = plan.column.outlineMm;
      const colYForCut = colPts.reduce((s, p) => s + p[1], 0) / colPts.length;
      const cutOnGridAxis = Boolean(numberAxis) && Math.abs(cutY - colYForCut) <= 250;
      if (!cutOnGridAxis) {
        doc.dash([6, 2, 1, 2]);
        doc
          .lineWidth(0.55)
          .strokeColor(SHEET.ink)
          .moveTo(planX(-planLengthMm / 2 - 240), planY(cutY))
          .lineTo(planX(planLengthMm / 2 + 240), planY(cutY))
          .stroke();
        doc.undash();
      }
      for (const ax of [-planLengthMm / 2, planLengthMm / 2]) {
        doc
          .polygon(
            [planX(ax), planY(cutY)],
            [planX(ax) - 1.4, planY(cutY) + 3],
            [planX(ax) + 1.4, planY(cutY) + 3],
          )
          .fill(SHEET.ink);
      }
      const stubTargetL = planSheetX(-planLengthMm / 2 - 200);
      const stubTargetR = planSheetX(planLengthMm / 2 + 200);
      // Pills sit at the cut height, capped by short horizontal stubs — no
      // long diagonal leaders sweeping across the sheet.
      const pillYmm = planSheetY(cutY);
      const pillLX = stubTargetL - 9.5;
      const pillRX = stubTargetR + 9.5;
      deferLeader(() => {
        drawLeader(pillLX + 7, pillYmm, stubTargetL, planSheetY(cutY));
        drawLeader(pillRX - 7, pillYmm, stubTargetR, planSheetY(cutY));
      });
      deferChip(() => {
        drawChip(pillLX, pillYmm, 'A-A', { pill: true });
        drawChip(pillRX, pillYmm, 'A-A', { pill: true });
      });
    }

    // Flush the chip layer (opaque chips cover crossing lines and dots).
    for (const draw of deferredLeaders) draw();
    for (const draw of deferredChips) draw();

    // --- Section views (cut language: aggregate poche, family dots, leg stubs) ---
    const sectionSlot = (viewBottomMm - viewTopMm) / Math.max(1, input.drawing.sections.length);
    input.drawing.sections.forEach((section, index) => {
      const uSpan = 2 * Math.abs(section.profileOutlineMm[0]![0]);
      const sectionTopY = viewTopMm + 8 + index * sectionSlot;
      const secX = (uMm: number) => mmToPdfPoints(rightX + 4) + k(uMm + uSpan / 2);
      const zMax = plan.thicknessMm + (section.pedestalProfileMm?.heightMm ?? 0) + section.columnProfileMm.pedestalHeightMm;
      const secY = (zMm: number) => mmToPdfPoints(sectionTopY) + k(zMax - zMm);

      doc.font('Helvetica-Bold').fontSize(8).fillColor(SHEET.ink).text(`SECTION ${section.id}`, mmToPdfPoints(rightX), mmToPdfPoints(sectionTopY - 8));
      doc.font('Helvetica').fontSize(5.5).fillColor(SHEET.inkMuted).text(`SCALE ${scaleLabel}`, mmToPdfPoints(rightX), mmToPdfPoints(sectionTopY - 1.5));

      const profile = section.profileOutlineMm;
      // Cut concrete: aggregate poche clipped to the profile.
      doc.save();
      doc
        .moveTo(secX(profile[0]![0]), secY(profile[0]![1]))
        .lineTo(secX(profile[1]![0]), secY(profile[1]![1]))
        .lineTo(secX(profile[2]![0]), secY(profile[2]![1]))
        .lineTo(secX(profile[3]![0]), secY(profile[3]![1]))
        .closePath()
        .clip();
      doc.rect(secX(profile[0]![0]), secY(zMax), secX(uSpan) - secX(0), secY(0) - secY(zMax)).fill(SHEET.cutFill);
      drawSpeckle(secX(-uSpan / 2), secY(zMax), secX(uSpan / 2), secY(0), 22, SHEET.aggregate);
      doc.restore();
      doc
        .lineWidth(0.9)
        .strokeColor(SHEET.ink)
        .moveTo(secX(profile[0]![0]), secY(profile[0]![1]))
        .lineTo(secX(profile[1]![0]), secY(profile[1]![1]))
        .lineTo(secX(profile[2]![0]), secY(profile[2]![1]))
        .lineTo(secX(profile[3]![0]), secY(profile[3]![1]))
        .closePath()
        .stroke();

      // Blinding: solid brand-accent poche (plain concrete).
      if (section.blindingProfileMm) {
        const bl = section.blindingProfileMm;
        doc
          .moveTo(secX(bl[0]![0]), secY(bl[0]![1]))
          .lineTo(secX(bl[1]![0]), secY(bl[1]![1]))
          .lineTo(secX(bl[2]![0]), secY(bl[2]![1]))
          .lineTo(secX(bl[3]![0]), secY(bl[3]![1]))
          .closePath()
          .fill(SHEET.accent);
      }
      // Pedestal prism + column stub above the footing (cut poche).
      let supportTopZm = plan.thicknessMm;
      if (section.pedestalProfileMm) {
        const pedHalf = section.pedestalProfileMm.widthMm / 2;
        doc
          .moveTo(secX(section.pedestalProfileMm.centerUMm - pedHalf), secY(plan.thicknessMm))
          .lineTo(secX(section.pedestalProfileMm.centerUMm + pedHalf), secY(plan.thicknessMm))
          .lineTo(secX(section.pedestalProfileMm.centerUMm + pedHalf), secY(plan.thicknessMm + section.pedestalProfileMm.heightMm))
          .lineTo(secX(section.pedestalProfileMm.centerUMm - pedHalf), secY(plan.thicknessMm + section.pedestalProfileMm.heightMm))
          .closePath();
        doc.fillAndStroke(SHEET.cutFill, SHEET.ink);
        supportTopZm = plan.thicknessMm + section.pedestalProfileMm.heightMm;
      }
      const colHalf = section.columnProfileMm.widthMm / 2;
      doc
        .moveTo(secX(section.columnProfileMm.centerUMm - colHalf), secY(supportTopZm))
        .lineTo(secX(section.columnProfileMm.centerUMm + colHalf), secY(supportTopZm))
        .lineTo(secX(section.columnProfileMm.centerUMm + colHalf), secY(zMax))
        .lineTo(secX(section.columnProfileMm.centerUMm - colHalf), secY(zMax))
        .closePath();
      doc.fillAndStroke(SHEET.cutFill, SHEET.ink);

      // In-plane bars (family lines) + out-of-plane leg stubs (U/L semantics).
      for (const bar of section.inPlaneBars) {
        const color = bar.direction === 'alongLength' ? SHEET.rebarX : SHEET.rebarY;
        doc.lineWidth(1).strokeColor(color);
        doc.moveTo(secX(bar.uFromMm), secY(bar.zCenterMm)).lineTo(secX(bar.uToMm), secY(bar.zCenterMm)).stroke();
        const barShape = bar.barShape ?? (bar.hookHeightMm > 0 ? 'u-bar' : 'straight');
        const legEnds =
          bar.legEnds ??
          (barShape === 'u-bar' ? 'both' : barShape === 'l-bar' ? 'start' : bar.hookHeightMm > 0 ? 'both' : 'none');
        const legSign = bar.mat === 'top' ? -1 : 1;
        const legTopZ = bar.zCenterMm + legSign * bar.hookHeightMm;
        const stubs: readonly ('start' | 'end')[] =
          legEnds === 'both' ? ['start', 'end'] : legEnds === 'none' ? [] : [legEnds];
        for (const whichEnd of stubs) {
          const u = whichEnd === 'start' ? bar.uFromMm : bar.uToMm;
          doc
            .lineWidth(1)
            .strokeColor(color)
            .moveTo(secX(u), secY(bar.zCenterMm))
            .lineTo(secX(u), secY(legTopZ))
            .stroke();
        }
      }
      // Perpendicular bars: family-filled cut dots (end-on).
      for (const bar of section.piercingBars) {
        const color = bar.direction === 'alongLength' ? SHEET.rebarX : SHEET.rebarY;
        doc.circle(secX(bar.uPositionMm), secY(bar.zCenterMm), Math.max(k(bar.barDiameterMm / 2), 1.1)).fill(color);
      }
      for (const dowel of section.dowels ?? []) {
        doc.lineWidth(0.9).strokeColor(SHEET.rebarStarter);
        doc
          .moveTo(secX(dowel.uPositionMm), secY(dowel.zFromMm))
          .lineTo(secX(dowel.uPositionMm), secY(dowel.zToMm))
          .stroke();
        if (dowel.hookUMm !== 0) {
          doc
            .moveTo(secX(dowel.uPositionMm), secY(dowel.zFromMm))
            .lineTo(secX(dowel.uPositionMm + dowel.hookUMm), secY(dowel.zFromMm))
            .stroke();
        }
      }
      // Soil below the ground line (cut hatch) OUTSIDE the member footprint:
      // side strips beside the footing and a full-width strip under the base —
      // the hatch never runs under the member or under the level tags.
      const drawSoilBand = (u1: number, u2: number, zTop: number, zBottom: number): void => {
        const x1 = secX(u1);
        const x2 = secX(u2);
        const yTop = secY(zTop);
        const yBot = secY(zBottom);
        doc.save();
        doc.rect(x1, yTop, x2 - x1, yBot - yTop).clip();
        doc.rect(x1, yTop, x2 - x1, yBot - yTop).fill(SHEET.soilFill);
        doc.lineWidth(0.35).strokeColor(SHEET.soilLine);
        for (let hx = x1; hx < x2 + 6; hx += 5) {
          doc.moveTo(hx, yTop).lineTo(hx + 4, yBot).stroke();
        }
        doc.restore();
      };
      const soilEdge = uSpan / 2 + 260;
      /** Level tag: marker triangle + paper-backed label (covers any linework). */
      const drawLevelTag = (zMm: number, label: string): void => {
        const tx = secX(uSpan / 2 + 150);
        const ty = secY(zMm);
        doc.polygon([tx, ty], [tx - 3, ty - 4], [tx + 3, ty - 4]).fill(SHEET.marker);
        doc.font('Helvetica').fontSize(6);
        const w = doc.widthOfString(label) + 4;
        doc.rect(tx + 5, ty - 8.5, w, 8).fill(SHEET.paper);
        doc.fillColor(SHEET.ink).text(label, tx + 7, ty - 7);
      };
      if (section.groundLevelZMm !== undefined) {
        const groundZ = section.groundLevelZMm;
        drawSoilBand(-soilEdge, -uSpan / 2, groundZ, 0);
        drawSoilBand(uSpan / 2, soilEdge, groundZ, 0);
        drawSoilBand(-soilEdge, soilEdge, 0, -120);
        doc
          .lineWidth(0.5)
          .strokeColor(SHEET.inkMuted)
          .moveTo(secX(-uSpan / 2 - 200), secY(groundZ))
          .lineTo(secX(uSpan / 2 + 200), secY(groundZ))
          .stroke();
        drawLevelTag(groundZ, `GL ${section.groundLevelMm ?? ''}`.trim());
      }
      // Level tags (the sheet's level marker language).
      drawLevelTag(plan.thicknessMm, `TOF ${section.levels.topLevelMm}`);
      {
        const note = `Top ${section.levels.topLevelMm} / Bottom ${section.levels.bottomLevelMm} mm`;
        doc.font('Helvetica').fontSize(6);
        const nw = doc.widthOfString(note) + 4;
        doc.rect(secX(-uSpan / 2), secY(0) + 1, nw, 8).fill(SHEET.paper);
        doc.fillColor(SHEET.inkMuted).text(note, secX(-uSpan / 2) + 2, secY(0) + 2.5);
      }
      doc.fillColor(SHEET.ink);
    });

    // --- Legend + notes (bottom strip above title block) ---
    let legendY = viewBottomMm + 2;
    doc.font('Helvetica-Bold').fontSize(7).fillColor(SHEET.ink).text('LEGEND / NOTES', mmToPdfPoints(leftX), mmToPdfPoints(legendY));
    legendY += 4;
    doc.font('Helvetica').fontSize(6).fillColor(SHEET.ink);
    const legendLines = [
      plan.gridReference ? `GRID ${plan.gridReference}` : '',
      `— Clay: main bars (alongLength) · Ink: distribution bars (alongWidth) · filled dot = bar leg seen end-on`,
      `Covers: bottom ${plan.covers.coverBottomMm} / top ${plan.covers.coverTopMm} / side ${plan.covers.coverSideMm} mm — Thickness ${plan.thicknessMm} mm — Concrete ${plan.concreteGradeId ?? ''}${input.steelGradeId ? ` — Rebar ${input.steelGradeId}` : ''}`,
      `BBS cut-length method: ${input.bbsMethodLabel}`,
      PDF_ENGINEERING_LIMITATION_NOTICE,
    ];
    for (const line of legendLines) {
      if (line) {
        doc.text(line, mmToPdfPoints(leftX), mmToPdfPoints(legendY), { width: widthPt - 2 * marginPt - 20 });
      }
      legendY += 3.6;
    }

    // --- Title block ---
    const tbX = marginPt;
    const tbY = heightPt - marginPt - titleBlockHeightPt;
    doc.lineWidth(1).strokeColor(SHEET.ink).rect(tbX, tbY, widthPt - 2 * marginPt, titleBlockHeightPt).stroke();
    const line = (label: string, value: string, row: number, colIndex: number) => {
      const colW = (widthPt - 2 * marginPt) / 2;
      doc.font('Helvetica-Bold').fontSize(6.5).fillColor(SHEET.ink).text(label, tbX + 6 + colIndex * colW, tbY + 5 + row * 8.5);
      doc.font('Helvetica').fontSize(6.5).fillColor(SHEET.ink).text(value, tbX + 6 + colIndex * colW + 62, tbY + 5 + row * 8.5, {
        width: colW - 70,
        ellipsis: true,
        lineBreak: false,
      });
    };
    line('PROJECT', input.provenance.projectName, 0, 0);
    line('DRAWING NO.', `${input.provenance.elementMark} — PLAN & SECTIONS`, 1, 0);
    line('SCALE', `${scaleLabel} (${prefs.drawingSheetSize})`, 2, 0);
    line('UNITS', `mm canonical · display ${prefs.memberDimensionUnit}`, 3, 0);
    line('REVISION', `${input.provenance.sourceObjectRevision} · ${input.provenance.generatedAtIso}`, 0, 1);
    line('STATUS', input.provenance.reviewStatus, 1, 1);
    line('RULE PACK', input.provenance.rulePackLabel, 2, 1);
    line('BUILD', input.provenance.engineBuild, 3, 1);
    doc.font('Helvetica-Oblique').fontSize(5.5).fillColor(SHEET.inkMuted).text(PDF_ENGINEERING_LIMITATION_NOTICE, tbX + 6, tbY + titleBlockHeightPt - 9, {
      width: widthPt - 2 * marginPt - 12,
    });

    // ================= PAGE 2 — SCHEDULES =================
    // Brand presentation (light / print): warm-white paper, ink table headers,
    // clay accents, zebra rows, shape sketches alongside every shape name.
    doc.addPage({ size: [widthPt, heightPt], margin: marginPt });
    doc.rect(0, 0, widthPt, heightPt).fill(SHEET.paper);
    doc.lineWidth(1).rect(marginPt, marginPt, widthPt - 2 * marginPt, heightPt - 2 * marginPt).stroke(SHEET.ink);
    const p2Title = `${input.provenance.elementMark} — REINFORCEMENT SCHEDULE & BAR BENDING SCHEDULE`;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(SHEET.ink).text(p2Title, marginPt + 10, marginPt + 10);
    doc
      .lineWidth(1.4)
      .strokeColor(SHEET.accent)
      .moveTo(marginPt + 10, marginPt + 24)
      .lineTo(marginPt + 10 + doc.widthOfString(p2Title), marginPt + 24)
      .stroke();
    doc.font('Helvetica').fontSize(7).fillColor(SHEET.ink).text(
      `Revision ${input.provenance.sourceObjectRevision} · ${input.provenance.reviewStatus} · Generator ${input.provenance.engineBuild}`,
      marginPt + 10,
      marginPt + 28,
    );
    doc.font('Helvetica-Oblique').fontSize(6.5).fillColor(SHEET.inkMuted).text(PDF_ENGINEERING_LIMITATION_NOTICE, marginPt + 10, marginPt + 37);

    const scheduleCols: ScheduleColumn[] = [
      { header: 'Mark', width: 30 },
      { header: 'Shape', width: 150 },
      { header: 'Dia', unit: 'mm', width: 30, align: 'center' },
      { header: 'Grade', width: 48 },
      { header: 'Qty', width: 28, align: 'center' },
      { header: 'Cut L', unit: '(mm)', width: 48, align: 'right' },
      { header: 'Total L', unit: '(m)', width: 48, align: 'right' },
      { header: 'Mass', unit: '(kg)', width: 44, align: 'right' },
    ];
    let y = drawTable(
      doc,
      marginPt + 10,
      marginPt + 46,
      scheduleCols,
      input.scheduleRows.map((row) => [
        row.barMark,
        // Shape: sketch alongside the name (the schedule's shape language).
        shapeGlyphFor(row) as unknown as string,
        String(row.barDiameterMm),
        row.steelGradeId,
        String(row.quantity),
        row.cutLengthMm.toFixed(1),
        (row.totalLengthMm / 1000).toFixed(3),
        row.totalMassKg.toFixed(2),
      ]),
      { headerHeight: 15, rowHeight: 13 },
    );

    const totalMass = input.scheduleRows.reduce((s, r) => s + r.totalMassKg, 0);
    const totalBars = input.scheduleRows.reduce((s, r) => s + r.quantity, 0);
    const totalLenM = input.scheduleRows.reduce((s, r) => s + r.totalLengthMm, 0) / 1000;
    doc.lineWidth(1.2).strokeColor(SHEET.accent).moveTo(marginPt + 10, y + 2).lineTo(marginPt + 10 + 240, y + 2).stroke();
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(SHEET.ink).text(
      `TOTAL MASS ${totalMass.toFixed(2)} kg   ·   TOTAL BARS ${totalBars}   ·   TOTAL LENGTH ${totalLenM.toFixed(3)} m`,
      marginPt + 10,
      y + 6,
      { lineBreak: false },
    );

    y += 24;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(SHEET.ink).text('BAR BENDING SCHEDULE', marginPt + 10, y);
    doc
      .lineWidth(1.4)
      .strokeColor(SHEET.accent)
      .moveTo(marginPt + 10, y + 12)
      .lineTo(marginPt + 10 + doc.widthOfString('BAR BENDING SCHEDULE'), y + 12)
      .stroke();
    y += 16;
    doc.font('Helvetica-Oblique').fontSize(6.5).fillColor(SHEET.inkMuted).text(`Cut-length method: ${input.bbsMethodLabel}`, marginPt + 10, y);
    y += 10;
    const bbsCols: ScheduleColumn[] = [
      { header: 'Mark', width: 28 },
      { header: 'Shape', width: 36 },
      { header: 'Dia', unit: 'mm', width: 28, align: 'center' },
      { header: 'Qty', width: 26, align: 'center' },
      { header: 'Bending Dims', unit: '(mm)', width: 92 },
      { header: 'Bends', unit: '(deg)', width: 42, align: 'center' },
      { header: 'Mandrel', unit: 'dia (mm)', width: 50, align: 'center' },
      { header: 'Cut L', unit: '(mm)', width: 48, align: 'right' },
      { header: 'Total L', unit: '(m)', width: 48, align: 'right' },
      { header: 'Mass', unit: '(kg)', width: 44, align: 'right' },
    ];
    y = drawTable(
      doc,
      marginPt + 10,
      y,
      bbsCols,
      input.bbsRows.map((row) => [
        row.barMark,
        // BBS sketch only — the legs/bends columns spell out the shape itself.
        { ...shapeGlyphFor(row), text: undefined } as unknown as string,
        String(row.barDiameterMm),
        String(row.quantity),
        row.shapeDimensionsText ?? row.outerLegLengthsMm.join(' + '),
        row.bendAnglesDeg.map((d) => `${d}`).join(', ') || '—',
        String(row.innerMandrelDiameterMm),
        row.cutLengthMm.toFixed(1),
        (row.totalLengthMm / 1000).toFixed(3),
        row.totalMassKg.toFixed(2),
      ]),
      { headerHeight: 15, rowHeight: 13 },
    );

    y += 10;
    doc.font('Helvetica').fontSize(6.5).fillColor(SHEET.inkMuted);
    for (const note of input.roundingNotes) {
      doc.text(note, marginPt + 10, y, { width: widthPt - 2 * marginPt - 20, lineBreak: true });
      y += 8;
    }
    doc.text(
      `Canonical input fingerprint: ${input.provenance.inputFingerprint}   ·   Export: ${input.provenance.generatedAtIso}`,
      marginPt + 10,
      y + 2,
    );
    doc.text(
      'Export lifecycle (FILE-005): frozen deliverable of the source object revision shown; marked outdated when inputs change; never silently overwritten.',
      marginPt + 10,
      y + 10,
    );
    doc.font('Helvetica-Oblique').fontSize(6.5).fillColor(SHEET.inkMuted).text(PDF_ENGINEERING_LIMITATION_NOTICE, marginPt + 10, y + 18);

    doc.end();
  });

  const pdfDoc = await PdfLibDocument.load(rawBytes);
  pdfDoc.setProducer('Axumatic Offline Detailing Engine');
  pdfDoc.setTitle(`${input.provenance.projectName} — ${input.provenance.elementMark}`);
  return pdfDoc.save();
}
