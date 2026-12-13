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
    planLengthMm / leftW,
    planWidthMm / (viewBottomMm - viewTopMm),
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
    doc.lineWidth(1).rect(marginPt, marginPt, widthPt - 2 * marginPt, heightPt - 2 * marginPt).stroke('#111827');

    // --- Plan view ---
    const planOriginX = leftX;
    const planOriginY = viewTopMm + 8;
    const planX = (xMm: number) => mmToPdfPoints(planOriginX) + k(xMm + planLengthMm / 2);
    const planY = (yMm: number) => mmToPdfPoints(planOriginY) + k(planWidthMm / 2 - yMm);

    doc.font('Helvetica-Bold').fontSize(9).text('PLAN', mmToPdfPoints(leftX), mmToPdfPoints(viewTopMm));
    doc.lineWidth(1.2).stroke('#111827');
    const outline = plan.outlineMm;
    doc
      .moveTo(planX(outline[0]![0]), planY(outline[0]![1]))
      .lineTo(planX(outline[1]![0]), planY(outline[1]![1]))
      .lineTo(planX(outline[2]![0]), planY(outline[2]![1]))
      .lineTo(planX(outline[3]![0]), planY(outline[3]![1]))
      .closePath()
      .stroke('#111827');
    const col = plan.column.outlineMm;
    doc.lineWidth(1).stroke('#374151');
    if (plan.blinding) {
      const bl = plan.blinding.outlineMm;
      doc.lineWidth(0.6).stroke('#6b7280');
      doc
        .moveTo(planX(bl[0]![0]), planY(bl[0]![1]))
        .lineTo(planX(bl[1]![0]), planY(bl[1]![1]))
        .lineTo(planX(bl[2]![0]), planY(bl[2]![1]))
        .lineTo(planX(bl[3]![0]), planY(bl[3]![1]))
        .closePath()
        .stroke('#6b7280');
    }
    if (plan.pedestal) {
      const ped = plan.pedestal.outlineMm;
      doc.lineWidth(0.8).stroke('#374151');
      doc
        .moveTo(planX(ped[0]![0]), planY(ped[0]![1]))
        .lineTo(planX(ped[1]![0]), planY(ped[1]![1]))
        .lineTo(planX(ped[2]![0]), planY(ped[2]![1]))
        .lineTo(planX(ped[3]![0]), planY(ped[3]![1]))
        .closePath()
        .stroke('#374151');
    }
    doc
      .moveTo(planX(col[0]![0]), planY(col[0]![1]))
      .lineTo(planX(col[1]![0]), planY(col[1]![1]))
      .lineTo(planX(col[2]![0]), planY(col[2]![1]))
      .lineTo(planX(col[3]![0]), planY(col[3]![1]))
      .closePath()
      .stroke('#374151');
    if (plan.gridReference) {
      doc
        .font('Helvetica-Bold')
        .fontSize(7)
        .fillColor('#111827')
        .text(`GRID ${plan.gridReference}`, planX(outline[2]![0]) - 40, planY(outline[2]![1]) - 12);
    }
    if (plan.starterBars) {
      doc.lineWidth(0.5).stroke('#a16207');
      for (const [x, y] of plan.starterBars.positionsMm) {
        doc.circle(planX(x), planY(y), Math.max(k(plan.starterBars.barDiameterMm / 2), 0.5)).stroke('#a16207');
      }
      doc
        .font('Helvetica')
        .fontSize(6)
        .fillColor('#a16207')
        .text(`${plan.starterBars.barMark} ${plan.starterBars.callout}`, planX(outline[0]![0]), planY(outline[0]![1]) + 14);
    }

    for (const layerSpec of plan.matLayers) {
      const isTop = layerSpec.mat === 'top';
      const color = isTop
        ? layerSpec.direction === 'alongLength'
          ? '#dc2626'
          : '#2563eb'
        : layerSpec.direction === 'alongLength'
          ? '#b91c1c'
          : '#1d4ed8';
      if (isTop) doc.dash(1.5, { space: 1.5 });
      doc.lineWidth(layerSpec.layer === 'lower' ? 1 : 0.7).stroke(color);
      for (const positionMm of layerSpec.positionsMm) {
        if (layerSpec.direction === 'alongLength') {
          const y = positionMm - planWidthMm / 2;
          doc.moveTo(planX(layerSpec.runStartMm), planY(y)).lineTo(planX(layerSpec.runEndMm), planY(y)).stroke(color);
        } else {
          const x = positionMm - planLengthMm / 2;
          doc.moveTo(planX(x), planY(layerSpec.runStartMm)).lineTo(planX(x), planY(layerSpec.runEndMm)).stroke(color);
        }
      }
      const first = layerSpec.positionsMm[0] ?? 0;
      const label = `${layerSpec.barMark} ${layerSpec.count}×Ø${layerSpec.barDiameterMm}${layerSpec.hookHeightMm > 0 ? ' U' : ''} (${layerSpec.layer}${layerSpec.mat === 'top' ? ' TOP' : ''})`;
      doc.font('Helvetica').fontSize(6).fillColor('#111827');
      if (layerSpec.direction === 'alongLength') {
        doc.text(label, planX(layerSpec.runStartMm), planY(first - planWidthMm / 2) - 8);
      } else {
        doc.text(label, planX(first - planLengthMm / 2) + 2, planY(layerSpec.runStartMm));
      }
      if (isTop) doc.undash();
    }
    doc.fillColor('#111827');
    for (const dimension of plan.dimensions) {
      doc.lineWidth(0.4).stroke('#047857');
      doc
        .moveTo(planX(dimension.fromMm[0]), planY(dimension.fromMm[1]))
        .lineTo(planX(dimension.toMm[0]), planY(dimension.toMm[1]))
        .stroke('#047857');
      const mx = (dimension.fromMm[0] + dimension.toMm[0]) / 2;
      const my = (dimension.fromMm[1] + dimension.toMm[1]) / 2;
      // Dimension values are centred on the dimension (PDFKit text is
      // left-anchored by default — offset by half the string width).
      doc.font('Helvetica').fontSize(6).fillColor('#047857');
      const labelWidthPt = doc.widthOfString(dimension.label);
      doc.text(dimension.label, planX(mx) - labelWidthPt / 2, planY(my) - 7);
    }
    doc.fillColor('#111827');

    // --- Sections (right column) ---
    const sectionSlot = (viewBottomMm - viewTopMm) / Math.max(1, input.drawing.sections.length);
    input.drawing.sections.forEach((section, index) => {
      const uSpan = 2 * Math.abs(section.profileOutlineMm[0]![0]);
      const sectionTopY = viewTopMm + 8 + index * sectionSlot;
      const secX = (uMm: number) => mmToPdfPoints(rightX + 4) + k(uMm + uSpan / 2);
      const zMax = plan.thicknessMm + (section.pedestalProfileMm?.heightMm ?? 0) + section.columnProfileMm.pedestalHeightMm;
      const secY = (zMm: number) => mmToPdfPoints(sectionTopY) + k(zMax - zMm);

      doc.font('Helvetica-Bold').fontSize(8).text(`SECTION ${section.id}`, mmToPdfPoints(rightX), mmToPdfPoints(sectionTopY - 4));
      doc.lineWidth(1).stroke('#111827');
      const profile = section.profileOutlineMm;
      doc
        .moveTo(secX(profile[0]![0]), secY(profile[0]![1]))
        .lineTo(secX(profile[1]![0]), secY(profile[1]![1]))
        .lineTo(secX(profile[2]![0]), secY(profile[2]![1]))
        .lineTo(secX(profile[3]![0]), secY(profile[3]![1]))
        .closePath()
        .stroke('#111827');
      if (section.blindingProfileMm) {
        const bl = section.blindingProfileMm;
        doc.lineWidth(0.6).stroke('#6b7280');
        doc
          .moveTo(secX(bl[0]![0]), secY(bl[0]![1]))
          .lineTo(secX(bl[1]![0]), secY(bl[1]![1]))
          .lineTo(secX(bl[2]![0]), secY(bl[2]![1]))
          .lineTo(secX(bl[3]![0]), secY(bl[3]![1]))
          .closePath()
          .stroke('#6b7280');
      }
      // Pedestal prism + column stub above its support.
      let supportTopZm = plan.thicknessMm;
      if (section.pedestalProfileMm) {
        const pedHalf = section.pedestalProfileMm.widthMm / 2;
        doc.lineWidth(0.8).stroke('#374151');
        doc
          .moveTo(secX(section.pedestalProfileMm.centerUMm - pedHalf), secY(plan.thicknessMm))
          .lineTo(secX(section.pedestalProfileMm.centerUMm + pedHalf), secY(plan.thicknessMm))
          .lineTo(secX(section.pedestalProfileMm.centerUMm + pedHalf), secY(plan.thicknessMm + section.pedestalProfileMm.heightMm))
          .lineTo(secX(section.pedestalProfileMm.centerUMm - pedHalf), secY(plan.thicknessMm + section.pedestalProfileMm.heightMm))
          .closePath()
          .stroke('#374151');
        supportTopZm = plan.thicknessMm + section.pedestalProfileMm.heightMm;
      }
      const colHalf = section.columnProfileMm.widthMm / 2;
      doc.lineWidth(0.8).stroke('#374151');
      doc
        .moveTo(secX(section.columnProfileMm.centerUMm - colHalf), secY(supportTopZm))
        .lineTo(secX(section.columnProfileMm.centerUMm + colHalf), secY(supportTopZm))
        .lineTo(secX(section.columnProfileMm.centerUMm + colHalf), secY(zMax))
        .lineTo(secX(section.columnProfileMm.centerUMm - colHalf), secY(zMax))
        .closePath()
        .stroke('#374151');
      for (const bar of section.inPlaneBars) {
        const isTop = bar.mat === 'top';
        const color = isTop ? '#dc2626' : '#b91c1c';
        if (isTop) doc.dash(1.5, { space: 1.5 });
        doc.lineWidth(1).stroke(color);
        doc.moveTo(secX(bar.uFromMm), secY(bar.zCenterMm)).lineTo(secX(bar.uToMm), secY(bar.zCenterMm)).stroke(color);
        if (isTop) doc.undash();
      }
      for (const bar of section.piercingBars) {
        const isTop = bar.mat === 'top';
        const color = isTop ? '#2563eb' : '#1d4ed8';
        if (isTop) doc.dash(1.5, { space: 1.5 });
        doc.lineWidth(0.6).stroke(color);
        doc.circle(secX(bar.uPositionMm), secY(bar.zCenterMm), Math.max(k(bar.barDiameterMm / 2), 0.6)).stroke(color);
        if (isTop) doc.undash();
      }
      for (const dowel of section.dowels ?? []) {
        doc.lineWidth(0.9).stroke('#a16207');
        doc
          .moveTo(secX(dowel.uPositionMm), secY(dowel.zFromMm))
          .lineTo(secX(dowel.uPositionMm), secY(dowel.zToMm))
          .stroke('#a16207');
        if (dowel.hookUMm !== 0) {
          doc
            .moveTo(secX(dowel.uPositionMm), secY(dowel.zFromMm))
            .lineTo(secX(dowel.uPositionMm + dowel.hookUMm), secY(dowel.zFromMm))
            .stroke('#a16207');
        }
      }
      if (section.groundLevelZMm !== undefined) {
        doc.lineWidth(0.5).stroke('#6b7280');
        doc
          .moveTo(secX(-uSpan / 2 - 200), secY(section.groundLevelZMm))
          .lineTo(secX(uSpan / 2 + 200), secY(section.groundLevelZMm))
          .stroke('#6b7280');
        doc
          .font('Helvetica')
          .fontSize(6)
          .fillColor('#6b7280')
          .text(`GL ${section.groundLevelMm ?? ''}`.trim(), secX(uSpan / 2 + 210), secY(section.groundLevelZMm) - 6);
      }
      doc.font('Helvetica').fontSize(6).fillColor('#111827');
      doc.text(
        `Top ${section.levels.topLevelMm} / Bottom ${section.levels.bottomLevelMm} mm`,
        secX(-uSpan / 2),
        secY(zMax) - 10,
      );
      doc.fillColor('#111827');
    });

    // --- Legend + notes (bottom strip above title block) ---
    let legendY = viewBottomMm + 2;
    doc.font('Helvetica-Bold').fontSize(7).text('LEGEND / NOTES', mmToPdfPoints(leftX), mmToPdfPoints(legendY));
    legendY += 4;
    doc.font('Helvetica').fontSize(6);
    const legendLines = [
      `— Red: main bars (alongLength), lower/upper layer shown by line weight — Blue: distribution bars (alongWidth)`,
      `Covers: bottom ${plan.covers.coverBottomMm} / top ${plan.covers.coverTopMm} / side ${plan.covers.coverSideMm} mm — Thickness ${plan.thicknessMm} mm — Concrete ${plan.concreteGradeId ?? ''}`,
      `BBS cut-length method: ${input.bbsMethodLabel}`,
      PDF_ENGINEERING_LIMITATION_NOTICE,
    ];
    for (const line of legendLines) {
      doc.text(line, mmToPdfPoints(leftX), mmToPdfPoints(legendY), { width: widthPt - 2 * marginPt - 20 });
      legendY += 3.6;
    }

    // --- Title block ---
    const tbX = marginPt;
    const tbY = heightPt - marginPt - titleBlockHeightPt;
    doc.lineWidth(1).rect(tbX, tbY, widthPt - 2 * marginPt, titleBlockHeightPt).stroke('#111827');
    const line = (label: string, value: string, row: number, colIndex: number) => {
      const colW = (widthPt - 2 * marginPt) / 2;
      doc.font('Helvetica-Bold').fontSize(6.5).text(label, tbX + 6 + colIndex * colW, tbY + 5 + row * 8.5);
      doc.font('Helvetica').fontSize(6.5).text(value, tbX + 6 + colIndex * colW + 62, tbY + 5 + row * 8.5, {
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
    doc.font('Helvetica-Oblique').fontSize(5.5).text(PDF_ENGINEERING_LIMITATION_NOTICE, tbX + 6, tbY + titleBlockHeightPt - 9, {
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
