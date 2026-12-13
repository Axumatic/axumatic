/**
 * Deterministic Vector PDF sheet & report exchange adapter (`@axumatic/exchange-pdf`, `ADR-0003`).
 * Verifies both `pdfkit` (`0.21.0`, `MIT`) stream generation and `pdf-lib` (`1.17.1`, `MIT`) metadata/inspection,
 * embedding ISO A0–A4 sheet dimensions and mandatory engineering non-certification notices.
 */

import {
  validateUnitAndDraftingPreferences,
  type DrawingSheetSize,
  type UnitAndDraftingPreferences,
} from '@axumatic/engineering-units';
import { PDFDocument as PdfLibDocument } from 'pdf-lib';
import PDFDocument from 'pdfkit';

export const PDF_ENGINEERING_LIMITATION_NOTICE =
  'Draft for engineering review — Generated from engineer-approved inputs. Axumatic does not perform structural analysis or certify structural adequacy.';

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

const STANDARD_SHEET_SCALES = [10, 20, 25, 50, 100] as const;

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

function drawTable(
  doc: PdfDoc,
  startX: number,
  startY: number,
  columns: readonly { readonly header: string; readonly width: number }[],
  rows: readonly (readonly string[])[],
  options: { readonly headerHeight: number; readonly rowHeight: number },
): number {
  let y = startY;
  doc.lineWidth(0.5);
  let x = startX;
  for (const column of columns) {
    doc.rect(x, y, column.width, options.headerHeight).stroke('#111827');
    doc.font('Helvetica-Bold').fontSize(7).text(column.header, x + 2, y + 3, {
      width: column.width - 4,
      ellipsis: true,
      lineBreak: false,
    });
    x += column.width;
  }
  y += options.headerHeight;
  doc.font('Helvetica').fontSize(7);
  for (const row of rows) {
    x = startX;
    for (let c = 0; c < columns.length; c += 1) {
      doc.rect(x, y, columns[c]!.width, options.rowHeight).stroke('#111827');
      doc.text(row[c] ?? '', x + 2, y + 3, {
        width: columns[c]!.width - 4,
        ellipsis: true,
        lineBreak: false,
      });
      x += columns[c]!.width;
    }
    y += options.rowHeight;
  }
  return y;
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
  const leftW = dims.widthMm * 0.56;
  const rightX = leftX + leftW + 10;
  const rightW = dims.widthMm - rightX - 14;

  // Choose the smallest standard scale 1:N that fits both views (exact 1:N zoom).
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
  let scaleN = STANDARD_SHEET_SCALES.find((n) => n >= requiredN) ?? Math.ceil(requiredN);
  const scaleLabel = STANDARD_SHEET_SCALES.includes(scaleN as (typeof STANDARD_SHEET_SCALES)[number])
    ? `1:${scaleN}`
    : `1:${scaleN} (fit)`;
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
    // (the sheet's chip rule). Geometry draws first, annotations flush at the end.
    const deferredAnnotations: (() => void)[] = [];
    const deferAnnotation = (draw: () => void): void => {
      deferredAnnotations.push(draw);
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

    // Blinding (construction outline, dashed) around the footing.
    if (plan.blinding) {
      const bl = plan.blinding.outlineMm;
      doc.dash(3, { space: 2 }).lineWidth(0.5).strokeColor(SHEET.inkMuted);
      doc
        .moveTo(planX(bl[0]![0]), planY(bl[0]![1]))
        .lineTo(planX(bl[1]![0]), planY(bl[1]![1]))
        .lineTo(planX(bl[2]![0]), planY(bl[2]![1]))
        .lineTo(planX(bl[3]![0]), planY(bl[3]![1]))
        .closePath()
        .stroke();
      doc.undash();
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

    // Rebar runs (family colours, dashed when top) + end-on leg dots + chips.
    const chipRowsX: number[] = [];
    const chipRowsY: number[] = [];
    for (const layerSpec of plan.matLayers) {
      const color = layerSpec.direction === 'alongLength' ? SHEET.rebarX : SHEET.rebarY;
      const isTop = layerSpec.mat === 'top' || layerSpec.layer === 'upper';
      if (isTop) doc.dash(2.2, { space: 2.2 });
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
      if (isTop) doc.undash();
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
        const chipYmm = planSheetY(targetY) - 5 + row * 7;
        deferAnnotation(() => {
          drawLeader(planSheetX(mid), chipYmm + 2.6, planSheetX(mid), planSheetY(targetY));
          drawChip(planSheetX(mid), chipYmm, label);
        });
      } else {
        const targetX = near - planLengthMm / 2;
        const row = chipRowsY.length;
        chipRowsY.push(row);
        const chipXmm = planSheetX(targetX) + 14 + row * 5;
        deferAnnotation(() => {
          drawLeader(chipXmm - 6, planSheetY(mid), planSheetX(targetX), planSheetY(mid));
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
      deferAnnotation(() => {
        drawLeader(chipXmm + 4, chipYmm - 2.6, planSheetX(anchor[0]), planSheetY(anchor[1]));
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
      doc.fillAndStroke(SHEET.paper, SHEET.marker);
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
        const axisTopYmm = planSheetY(planWidthMm / 2) - 11;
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
        const axisLeftXmm = planSheetX(-planLengthMm / 2) - 11;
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
      const ey = planSheetY(planWidthMm / 2) - 5;
      deferAnnotation(() => {
        drawLeader(ex - 4, ey + 2.6, planSheetX(planLengthMm / 2 - 260), planSheetY(planWidthMm / 2 - 260));
        drawChip(ex, ey, elementLabel);
      });
      const columnLabel = plan.pedestal ? 'COLUMN / PEDESTAL' : 'COLUMN';
      const cx = planSheetX(0) + 26;
      const cy = planSheetY(0) - 14;
      deferAnnotation(() => {
        drawLeader(cx - 4, cy + 2.6, planSheetX(0), planSheetY(0));
        drawChip(cx + 6, cy, columnLabel);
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
      const stubTargetL = planSheetX(-planLengthMm / 2 - 240);
      const stubTargetR = planSheetX(planLengthMm / 2 + 240);
      const pillYmm = planSheetY(planWidthMm / 2) - 9;
      deferAnnotation(() => {
        drawLeader(planSheetX(-planLengthMm / 2 - 300), pillYmm + 2.6, stubTargetL, planSheetY(cutY));
        drawChip(planSheetX(-planLengthMm / 2 - 300), pillYmm, 'A-A', { pill: true });
        drawLeader(planSheetX(planLengthMm / 2 + 300), pillYmm + 2.6, stubTargetR, planSheetY(cutY));
        drawChip(planSheetX(planLengthMm / 2 + 300), pillYmm, 'A-A', { pill: true });
      });
    }

    // Flush the chip layer (opaque chips cover crossing lines and dots).
    for (const draw of deferredAnnotations) draw();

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
        const isTop = bar.mat === 'top' || bar.layer === 'upper';
        if (isTop) doc.dash(2.2, { space: 2.2 });
        doc.lineWidth(1).strokeColor(color);
        doc.moveTo(secX(bar.uFromMm), secY(bar.zCenterMm)).lineTo(secX(bar.uToMm), secY(bar.zCenterMm)).stroke();
        if (isTop) doc.undash();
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
      // Soil below the ground line (cut hatch) outside the member footprint.
      if (section.groundLevelZMm !== undefined) {
        const soilDepthMm = 320;
        const groundZ = section.groundLevelZMm;
        doc.save();
        doc.rect(mmToPdfPoints(rightX), secY(groundZ), mmToPdfPoints(rightW), secY(groundZ - soilDepthMm) - secY(groundZ)).clip();
        doc.rect(mmToPdfPoints(rightX), secY(groundZ), mmToPdfPoints(rightW), secY(groundZ - soilDepthMm) - secY(groundZ)).fill(SHEET.soilFill);
        doc.lineWidth(0.35).strokeColor(SHEET.soilLine);
        for (let hx = mmToPdfPoints(rightX); hx < mmToPdfPoints(rightX + rightW); hx += 5) {
          doc.moveTo(hx, secY(groundZ)).lineTo(hx + 4, secY(groundZ - soilDepthMm)).stroke();
        }
        doc.restore();
        doc
          .lineWidth(0.5)
          .strokeColor(SHEET.inkMuted)
          .moveTo(secX(-uSpan / 2 - 200), secY(groundZ))
          .lineTo(secX(uSpan / 2 + 200), secY(groundZ))
          .stroke();
        doc.polygon([secX(uSpan / 2 + 150), secY(groundZ)], [secX(uSpan / 2 + 130), secY(groundZ) - 4], [secX(uSpan / 2 + 170), secY(groundZ) - 4]).fill(SHEET.marker);
        doc
          .font('Helvetica')
          .fontSize(6)
          .fillColor(SHEET.ink)
          .text(`GL ${section.groundLevelMm ?? ''}`.trim(), secX(uSpan / 2 + 210), secY(groundZ) - 6);
      }
      // Level tags (the sheet's level marker language).
      doc.polygon([secX(uSpan / 2 + 150), secY(plan.thicknessMm)], [secX(uSpan / 2 + 130), secY(plan.thicknessMm) - 4], [secX(uSpan / 2 + 170), secY(plan.thicknessMm) - 4]).fill(SHEET.marker);
      doc
        .font('Helvetica')
        .fontSize(6)
        .fillColor(SHEET.ink)
        .text(`TOF ${section.levels.topLevelMm}`, secX(uSpan / 2 + 210), secY(plan.thicknessMm) - 6);
      doc
        .font('Helvetica')
        .fontSize(6)
        .fillColor(SHEET.inkMuted)
        .text(
          `Top ${section.levels.topLevelMm} / Bottom ${section.levels.bottomLevelMm} mm`,
          secX(-uSpan / 2),
          secY(0) + 4,
        );
      doc.fillColor(SHEET.ink);
    });

    // --- Legend + notes (bottom strip above title block) ---
    let legendY = viewBottomMm + 2;
    doc.font('Helvetica-Bold').fontSize(7).fillColor(SHEET.ink).text('LEGEND / NOTES', mmToPdfPoints(leftX), mmToPdfPoints(legendY));
    legendY += 4;
    doc.font('Helvetica').fontSize(6).fillColor(SHEET.ink);
    const legendLines = [
      plan.gridReference ? `GRID ${plan.gridReference}` : '',
      `— Clay: main bars (alongLength) · Ink: distribution bars (alongWidth) · dashed = top mat · solid = bottom mat · filled dot = bar leg seen end-on`,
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
    doc.addPage({ size: [widthPt, heightPt], margin: marginPt });
    doc.lineWidth(1).rect(marginPt, marginPt, widthPt - 2 * marginPt, heightPt - 2 * marginPt).stroke('#111827');
    doc.font('Helvetica-Bold').fontSize(11).text(
      `${input.provenance.elementMark} — REINFORCEMENT SCHEDULE & BAR BENDING SCHEDULE`,
      marginPt + 10,
      marginPt + 10,
    );
    doc.font('Helvetica').fontSize(7).text(
      `Revision ${input.provenance.sourceObjectRevision} · ${input.provenance.reviewStatus} · Generator ${input.provenance.engineBuild}`,
      marginPt + 10,
      marginPt + 24,
    );
    doc.font('Helvetica-Oblique').fontSize(6.5).text(PDF_ENGINEERING_LIMITATION_NOTICE, marginPt + 10, marginPt + 33);

    const scheduleCols = [
      { header: 'Mark', width: 26 },
      { header: 'Shape', width: 78 },
      { header: 'Ø mm', width: 20 },
      { header: 'Grade', width: 30 },
      { header: 'Qty', width: 20 },
      { header: 'Cut L (mm)', width: 32 },
      { header: 'Total L (m)', width: 32 },
      { header: 'Mass (kg)', width: 30 },
    ];
    let y = drawTable(
      doc,
      marginPt + 10,
      marginPt + 44,
      scheduleCols,
      input.scheduleRows.map((row) => [
        row.barMark,
        row.shapeDescription,
        String(row.barDiameterMm),
        row.steelGradeId,
        String(row.quantity),
        row.cutLengthMm.toFixed(1),
        (row.totalLengthMm / 1000).toFixed(3),
        row.totalMassKg.toFixed(2),
      ]),
      { headerHeight: 12, rowHeight: 9 },
    );
    doc.font('Helvetica-Bold').fontSize(7).text(
      `TOTAL MASS ${input.scheduleRows.reduce((s, r) => s + r.totalMassKg, 0).toFixed(2)} kg   ·   TOTAL BARS ${input.scheduleRows.reduce((s, r) => s + r.quantity, 0)}`,
      marginPt + 10,
      y + 4,
    );

    y += 22;
    doc.font('Helvetica-Bold').fontSize(9).text('BAR BENDING SCHEDULE', marginPt + 10, y);
    y += 12;
    doc.font('Helvetica-Oblique').fontSize(6.5).text(`Cut-length method: ${input.bbsMethodLabel}`, marginPt + 10, y);
    y += 10;
    const bbsCols = [
      { header: 'Mark', width: 24 },
      { header: 'Ø mm', width: 18 },
      { header: 'Qty', width: 18 },
      { header: 'Outer Legs (mm)', width: 74 },
      { header: 'Bends °', width: 30 },
      { header: 'Mandrel Ø', width: 28 },
      { header: 'Cut L (mm)', width: 32 },
      { header: 'Total L (m)', width: 32 },
      { header: 'Mass (kg)', width: 28 },
    ];
    y = drawTable(
      doc,
      marginPt + 10,
      y,
      bbsCols,
      input.bbsRows.map((row) => [
        row.barMark,
        String(row.barDiameterMm),
        String(row.quantity),
        row.outerLegLengthsMm.join('+'),
        row.bendAnglesDeg.join(',') || '—',
        String(row.innerMandrelDiameterMm),
        row.cutLengthMm.toFixed(1),
        (row.totalLengthMm / 1000).toFixed(3),
        row.totalMassKg.toFixed(2),
      ]),
      { headerHeight: 12, rowHeight: 9 },
    );

    y += 8;
    doc.font('Helvetica').fontSize(6.5);
    for (const note of input.roundingNotes) {
      doc.text(note, marginPt + 10, y, { width: widthPt - 2 * marginPt - 20 });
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
    doc.font('Helvetica-Oblique').fontSize(6.5).text(PDF_ENGINEERING_LIMITATION_NOTICE, marginPt + 10, y + 18);

    doc.end();
  });

  const pdfDoc = await PdfLibDocument.load(rawBytes);
  pdfDoc.setProducer('Axumatic Offline Detailing Engine');
  pdfDoc.setTitle(`${input.provenance.projectName} — ${input.provenance.elementMark}`);
  return pdfDoc.save();
}
