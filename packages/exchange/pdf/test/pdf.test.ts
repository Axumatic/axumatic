import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { createUnitAndDraftingPreferences } from '@axumatic/engineering-units';
import {
  PDF_ENGINEERING_LIMITATION_NOTICE,
  defaultDeliverablePdfFileName,
  generateFootingDeliverablePdfBytes,
  generateStructuralPdfSheetBytes,
  inspectPdfSheetMetadata,
  pickSheetScaleDenominator,
  STANDARD_PLAN_SCALE_N
} from '../src/index.ts';

/**
 * Independent ISO 32000-1 PDF 1.5+ `/ObjStm` & stream decompressor using only Node's `node:zlib`
 * (verifies Catalog, Page, and Content stream text without relying on `pdfkit` or `pdf-lib`).
 */
function decompressFlatePdfStreams(pdfBytes: Uint8Array): string {
  const buf = Buffer.from(pdfBytes);
  const raw = buf.toString('latin1');
  const chunks: string[] = [raw];

  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(raw)) !== null) {
    try {
      const compressed = Buffer.from(match[1]!, 'latin1');
      const inflated = inflateSync(compressed).toString('latin1');
      chunks.push(inflated);
    } catch {
      // Non-Flate stream or binary font stream
    }
  }
  return chunks.join('\n');
}

/**
 * Reconstructs the visible text layer from string operands of text-showing operators
 * (`Tj`/`TJ`), decoding pdfkit hex-string operands (`<504c414e>` = "PLAN") and joining
 * fragments whitespace-insensitively so assertions survive kerning splits.
 */
function extractPdfTextLayer(pdfBytes: Uint8Array): string {
  const corpus = decompressFlatePdfStreams(pdfBytes);
  const fragments: string[] = [];
  const operandRe = /\((?:[^()\\]|\\.)*\)|<([0-9A-Fa-f\s]+)>/g;
  let match: RegExpExecArray | null;
  while ((match = operandRe.exec(corpus)) !== null) {
    if (match[0]!.startsWith('<')) {
      const clean = match[1]!.replace(/\s+/g, '');
      if (clean.length > 0 && clean.length % 2 === 0) {
        fragments.push(Buffer.from(clean, 'hex').toString('latin1'));
      }
    } else {
      fragments.push(match[0]!.slice(1, -1).replace(/\\([()\\])/g, '$1'));
    }
  }
  return fragments.join('').replace(/\s+/g, '');
}

describe('@axumatic/exchange-pdf (pdfkit + pdf-lib + independent ISO 32000-1 zlib stream inspection)', () => {
  it('generates an ISO A3 landscape PDF verified by independent zlib /ObjStm decompression and pdf-lib MediaBox inspection', async () => {
    const pdfBytes = await generateStructuralPdfSheetBytes({
      sheetSize: 'A3',
      projectName: 'Kazanchis Commercial Tower',
      sheetTitle: 'Isolated Footing F-01 Detailing',
      scaleLabel: '1:20',
      revisionId: 'rev-001',
    });

    const rawAscii = Buffer.from(pdfBytes).toString('latin1');
    // 1. Independent raw ISO 32000-1 PDF 1.7 syntax & FlateDecode /ObjStm decompression check
    assert.match(rawAscii, /^%PDF-1\.[4-7]/);
    assert.match(rawAscii, /\bstartxref\b/);
    assert.match(rawAscii, /%%EOF\s*$/);

    const decompressedCorpus = decompressFlatePdfStreams(pdfBytes);
    assert.match(decompressedCorpus, /\/Type\s*\/Catalog/);
    assert.match(decompressedCorpus, /\/Type\s*\/Page\b/);
    assert.match(decompressedCorpus, /\/MediaBox/);

    // 2. Independent library (`pdf-lib`) verifies page count, MediaBox dimensions, and Info dictionary
    const parsedDoc = await PDFDocument.load(pdfBytes);
    assert.equal(parsedDoc.getPageCount(), 1);
    const page = parsedDoc.getPage(0);
    const { width, height } = page.getSize();
    // ISO A3 landscape = 420 mm x 297 mm => 1190.55 pt x 841.89 pt
    assert.ok(Math.abs(width - (420 / 25.4) * 72) < 1.0, `Unexpected A3 width pt: ${width}`);
    assert.ok(Math.abs(height - (297 / 25.4) * 72) < 1.0, `Unexpected A3 height pt: ${height}`);

    const metadata = await inspectPdfSheetMetadata(pdfBytes);
    assert.equal(metadata.pageCount, 1);
    assert.match(metadata.title ?? '', /Kazanchis Commercial Tower/);
    assert.equal(metadata.subject, PDF_ENGINEERING_LIMITATION_NOTICE);
  });
});

// ---------------------------------------------------------------------------
// Deliverable PDF sheets from the module drawing-2d + schedule payloads (PR-006).
// ---------------------------------------------------------------------------

describe('@axumatic/exchange-pdf deliverable sheets (V1 drawing sheet + schedules output package)', () => {
  it('renders plan/sections, title block, schedules and notices verified by zlib streams + pdf-lib', async () => {
    const provenance = {
      projectName: 'Bole Office Building',
      elementMark: 'F1',
      sourceObjectRevision: 2,
      inputFingerprint: 'a'.repeat(64),
      rulePackLabel: 'CES 149:2015 RulePack @1.0.0',
      engineBuild: 'axumatic-test@0.1.0',
      generatedAtIso: '2026-12-10T12:00:00.000Z',
      reviewStatus: 'Draft for engineering review',
    };
    const pdfBytes = await generateFootingDeliverablePdfBytes({
      provenance,
      preferences: createUnitAndDraftingPreferences(),
      drawing: {
        plan: {
          outlineMm: [
            [-1200, -900],
            [1200, -900],
            [1200, 900],
            [-1200, 900],
          ],
          orientationDeg: 0,
          thicknessMm: 400,
          topLevelMm: -150,
          bottomLevelMm: -550,
          concreteGradeId: 'C25',
          column: {
            outlineMm: [
              [-200, -200],
              [200, -200],
              [200, 200],
              [-200, 200],
            ],
            pedestalHeightMm: 300,
          },
          covers: { coverBottomMm: 50, coverTopMm: 50, coverSideMm: 50 },
          matLayers: [
            {
              direction: 'alongLength',
              layer: 'lower',
              barMark: '01',
              barDiameterMm: 16,
              hookHeightMm: 0,
              count: 4,
              positionsMm: [56, 600, 1200, 1744],
              runStartMm: -1150,
              runEndMm: 1150,
            },
            {
              direction: 'alongWidth',
              layer: 'upper',
              barMark: '02',
              barDiameterMm: 12,
              hookHeightMm: 150,
              count: 3,
              positionsMm: [56, 1200, 2344],
              runStartMm: -850,
              runEndMm: 850,
            },
          ],
          dimensions: [
            { id: 'overall-length', label: '2400', fromMm: [-1200, -900], toMm: [1200, -900] },
            { id: 'overall-width', label: '1800', fromMm: [-1200, -900], toMm: [-1200, 900] },
          ],
          notes: ['Dimension text is stored as label data only.'],
        },
        sections: [
          {
            id: 'A-A',
            uAxis: 'y',
            profileOutlineMm: [
              [-900, 0],
              [900, 0],
              [900, 400],
              [-900, 400],
            ],
            columnProfileMm: { centerUMm: 0, widthMm: 400, pedestalHeightMm: 300 },
            inPlaneBars: [
              {
                barMark: '02',
                direction: 'alongWidth',
                layer: 'upper',
                barDiameterMm: 12,
                hookHeightMm: 150,
                zCenterMm: 72,
                uFromMm: -850,
                uToMm: 850,
                representativePositionMm: 0,
              },
            ],
            piercingBars: [
              { barMark: '01', direction: 'alongLength', layer: 'lower', barDiameterMm: 16, zCenterMm: 58, uPositionMm: -400 },
              { barMark: '01', direction: 'alongLength', layer: 'lower', barDiameterMm: 16, zCenterMm: 58, uPositionMm: 400 },
            ],
            levels: { topLevelMm: -150, bottomLevelMm: -550 },
          },
          {
            id: 'B-B',
            uAxis: 'x',
            profileOutlineMm: [
              [-1200, 0],
              [1200, 0],
              [1200, 400],
              [-1200, 400],
            ],
            columnProfileMm: { centerUMm: 0, widthMm: 400, pedestalHeightMm: 300 },
            inPlaneBars: [
              {
                barMark: '01',
                direction: 'alongLength',
                layer: 'lower',
                barDiameterMm: 16,
                hookHeightMm: 0,
                zCenterMm: 58,
                uFromMm: -1150,
                uToMm: 1150,
                representativePositionMm: 0,
              },
            ],
            piercingBars: [
              { barMark: '02', direction: 'alongWidth', layer: 'upper', barDiameterMm: 12, zCenterMm: 72, uPositionMm: -600 },
              { barMark: '02', direction: 'alongWidth', layer: 'upper', barDiameterMm: 12, zCenterMm: 72, uPositionMm: 600 },
            ],
            levels: { topLevelMm: -150, bottomLevelMm: -550 },
          },
        ],
      },
      bbsMethodLabel: 'Exact Neutral-Axis Centerline Arc Geometry (ISO 3766:2003 Clause 7.2(e) Method B)',
      scheduleRows: [
        { barMark: '01', shapeDescription: 'Straight bar', shapeCode: '00', shapeDimensionsText: 'A=2300', barDiameterMm: 16, steelGradeId: 'B500BWR', quantity: 4, cutLengthMm: 2300, totalLengthMm: 9200, totalMassKg: 14.52 },
        { barMark: '02', shapeDescription: 'Straight bar with U-hooks', shapeCode: '21', shapeDimensionsText: 'A=150, B=1400, (C)=150', barDiameterMm: 12, steelGradeId: 'B500BWR', quantity: 3, cutLengthMm: 1700, totalLengthMm: 5100, totalMassKg: 4.54 },
      ],
      bbsRows: [
        { barMark: '01', shapeDescription: 'Straight bar', shapeCode: '00', shapeDimensionsText: 'A=2300', barDiameterMm: 16, steelGradeId: 'B500BWR', quantity: 4, cutLengthMm: 2300, totalLengthMm: 9200, totalMassKg: 14.52, outerLegLengthsMm: [2300], bendAnglesDeg: [], innerMandrelDiameterMm: 64 },
        { barMark: '02', shapeDescription: 'Straight bar with U-hooks', shapeCode: '21', shapeDimensionsText: 'A=150, B=1400, (C)=150', barDiameterMm: 12, steelGradeId: 'B500BWR', quantity: 3, cutLengthMm: 1700, totalLengthMm: 5100, totalMassKg: 4.54, outerLegLengthsMm: [150, 1400, 150], bendAnglesDeg: [90, 90], innerMandrelDiameterMm: 48 },
      ],
      roundingNotes: ['Cut lengths exact to 0.001 mm; presentation rounding step 5 mm per BBS preference.'],
    });

    // 1. Independent raw ISO 32000-1 syntax + zlib stream decompression.
    const rawAscii = Buffer.from(pdfBytes).toString('latin1');
    assert.match(rawAscii, /^%PDF-1\.[4-7]/);
    assert.match(rawAscii, /\bstartxref\b/);
    assert.match(rawAscii, /%%EOF\s*$/);
    const decompressedCorpus = decompressFlatePdfStreams(pdfBytes);
    assert.match(decompressedCorpus, /\/Type\s*\/Catalog/);
    assert.match(decompressedCorpus, /\/Type\s*\/Page\b/);
    // Text layer (whitespace-insensitive — pdfkit kerning splits runs across TJ operands).
    const textLayer = extractPdfTextLayer(pdfBytes);
    assert.match(textLayer, /SECTIONA-A/);
    assert.match(textLayer, /BARBENDINGSCHEDULE/);
    assert.match(textLayer, /LEGEND/);
    assert.match(textLayer, /2300\.0/);
    // BS 8666 shape identity: code + A/B/C bending dimensions with the free dimension marked.
    assert.match(textLayer, /BS8666shape/);
    assert.match(textLayer, /BendingDims/);
    assert.match(textLayer, /A=150,B=1400/);
    assert.match(textLayer, /TOTALLLENGTH|TOTALL/);
    // Standard foundation-sheet scale (ISO 5455 preferred series).
    assert.match(textLayer, /1:50/);
    assert.ok(!/1:(15|25)\b/.test(textLayer), 'only ISO 5455 preferred scales are designated');

    // 2. Independent pdf-lib verification: 2 pages, A3 landscape, full notice in metadata.
    const parsedDoc = await PDFDocument.load(pdfBytes);
    assert.equal(parsedDoc.getPageCount(), 2);
    const { width, height } = parsedDoc.getPage(0).getSize();
    assert.ok(Math.abs(width - (420 / 25.4) * 72) < 1.0, `Unexpected A3 width pt: ${width}`);
    assert.ok(Math.abs(height - (297 / 25.4) * 72) < 1.0, `Unexpected A3 height pt: ${height}`);
    const metadata = await inspectPdfSheetMetadata(pdfBytes);
    assert.equal(metadata.pageCount, 2);
    assert.match(metadata.title ?? '', /Bole Office Building/);
    assert.equal(metadata.subject, PDF_ENGINEERING_LIMITATION_NOTICE);

    // 3. FILE-005 revision-stamped default file name.
    assert.equal(defaultDeliverablePdfFileName(provenance), 'F1-plan-rev2.pdf');
  });
});


describe('@axumatic/exchange-pdf optional feature coverage (spec §13: only enabled features are drawn)', () => {
  it('renders grid reference, pedestal, blinding, ground level, starter dowels and top mat', async () => {
    const provenance = {
      projectName: 'Bole Office Building',
      elementMark: 'F1',
      sourceObjectRevision: 1,
      inputFingerprint: 'b'.repeat(64),
      rulePackLabel: 'CES 149:2015 RulePack @1.0.0',
      engineBuild: 'axumatic-test@0.1.0',
      generatedAtIso: '2026-12-11T12:00:00.000Z',
      reviewStatus: 'Draft for engineering review',
    };
    const pdfBytes = await generateFootingDeliverablePdfBytes({
      provenance,
      preferences: createUnitAndDraftingPreferences(),
      drawing: {
        plan: {
          outlineMm: [
            [-1200, -900],
            [1200, -900],
            [1200, 900],
            [-1200, 900],
          ],
          orientationDeg: 0,
          thicknessMm: 400,
          topLevelMm: -150,
          bottomLevelMm: -550,
          concreteGradeId: 'C25',
          gridReference: 'A/1',
          column: {
            outlineMm: [
              [-200, -200],
              [200, -200],
              [200, 200],
              [-200, 200],
            ],
            pedestalHeightMm: 300,
          },
          pedestal: {
            heightMm: 300,
            centerMm: [0, 0],
            outlineMm: [
              [-450, -450],
              [450, -450],
              [450, 450],
              [-450, 450],
            ],
          },
          blinding: {
            thicknessMm: 50,
            extensionMm: 100,
            outlineMm: [
              [-1300, -1000],
              [1300, -1000],
              [1300, 1000],
              [-1300, 1000],
            ],
          },
          groundLevelMm: -300,
          starterBars: {
            barMark: 'S1',
            barDiameterMm: 16,
            quantity: 8,
            shape: 'straight',
            positionsMm: [
              [-240, -240],
              [0, -240],
              [240, -240],
              [240, 0],
              [240, 240],
              [0, 240],
              [-240, 240],
              [-240, 0],
            ],
            arrangementConvention: 'Starter ring convention (module constant STARTER_RING_CONVENTION).',
            callout: '8× Ø16 Straight',
          },
          covers: { coverBottomMm: 50, coverTopMm: 50, coverSideMm: 50 },
          matLayers: [
            {
              direction: 'alongLength',
              layer: 'lower',
              mat: 'bottom',
              barMark: '01',
              barDiameterMm: 16,
              hookHeightMm: 0,
              count: 4,
              positionsMm: [56, 600, 1200, 1744],
              runStartMm: -1150,
              runEndMm: 1150,
            },
            {
              direction: 'alongLength',
              layer: 'upper',
              mat: 'top',
              barMark: 'T1',
              barDiameterMm: 12,
              hookHeightMm: 0,
              count: 4,
              positionsMm: [56, 600, 1200, 1744],
              runStartMm: -1150,
              runEndMm: 1150,
            },
          ],
          dimensions: [
            { id: 'overall-length', label: '2400', fromMm: [-1200, -900], toMm: [1200, -900] },
          ],
          notes: ['Optional feature coverage fixture.'],
        },
        sections: [
          {
            id: 'A-A',
            uAxis: 'y',
            profileOutlineMm: [
              [-900, 0],
              [900, 0],
              [900, 400],
              [-900, 400],
            ],
            columnProfileMm: { centerUMm: 0, widthMm: 400, pedestalHeightMm: 300 },
            pedestalProfileMm: { centerUMm: 0, widthMm: 900, heightMm: 300 },
            blindingProfileMm: [
              [-1000, -50],
              [1000, -50],
              [1000, 0],
              [-1000, 0],
            ],
            groundLevelZMm: 250,
            groundLevelMm: -300,
            inPlaneBars: [],
            piercingBars: [
              { barMark: '01', direction: 'alongLength', layer: 'lower', mat: 'bottom', barDiameterMm: 16, zCenterMm: 58, uPositionMm: -400 },
            ],
            dowels: [
              { barMark: 'S1', barDiameterMm: 16, uPositionMm: -240, zFromMm: 300, zToMm: 700, hookUMm: 0 },
              { barMark: 'S1', barDiameterMm: 16, uPositionMm: 240, zFromMm: 300, zToMm: 700, hookUMm: 0 },
            ],
            levels: { topLevelMm: -150, bottomLevelMm: -550 },
          },
        ],
      },
      bbsMethodLabel: 'Exact Neutral-Axis Centerline Arc Geometry (ISO 3766:2003 Clause 7.2(e) Method B)',
      scheduleRows: [],
      bbsRows: [],
      roundingNotes: [],
    });
    const textLayer = extractPdfTextLayer(pdfBytes);
    assert.match(textLayer, /GRIDA\/1/);
    assert.match(textLayer, /S1/);
    assert.match(textLayer, /GL/);
    assert.match(textLayer, /TOPT1|T1.*TOP|TOP/);
    assert.match(textLayer, /SECTIONA-A/);
  });
});

describe('@axumatic/exchange-pdf sheet scale policy (ISO 5455)', () => {
  it('standardises foundation sheets on 1:50 and only reduces for oversize views', () => {
    assert.equal(STANDARD_PLAN_SCALE_N, 50);
    // Typical footings: always the standard 1:50 (the plan keeps whitespace).
    assert.equal(pickSheetScaleDenominator(4.2), 50);
    assert.equal(pickSheetScaleDenominator(20.98), 50);
    assert.equal(pickSheetScaleDenominator(50), 50);
    // Oversize views step down the ISO preferred reduction series.
    assert.equal(pickSheetScaleDenominator(51), 100);
    assert.equal(pickSheetScaleDenominator(63.5), 100);
    assert.equal(pickSheetScaleDenominator(120), 200);
    assert.equal(pickSheetScaleDenominator(700), 1000);
    // Extreme fallback rounds up to a whole denominator (ISO intermediate).
    assert.equal(pickSheetScaleDenominator(1500), 1500);
  });
});
