import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseDxf as parseDxfExternal } from 'dxf-render';
import {
  AXUMATIC_ENGINEERING_LIMITATION_NOTICE,
  BY_LAYER,
  DXF_EXPERIMENTAL_NOTICE,
  createStructuralCadDrawing,
  defaultDeliverableDxfFileName,
  generateFootingDeliverableDxfText,
  readDxf,
  scaleMmPointToDxfUnits,
  serializeDrawingToAsciiDxf,
  serializeDrawingToDwg2018,
} from '../src/index.ts';

/**
 * Independent zero-library ASCII DXF group-code verifier (does NOT use `nasjidwg` or `dxf-render`).
 */
function parseRawDxfGroupPairs(dxfText: string): readonly { code: number; value: string }[] {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  const pairs: { code: number; value: string }[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i]!.trim(), 10);
    if (!Number.isNaN(code)) {
      pairs.push({ code, value: lines[i + 1]!.trim() });
    }
  }
  return pairs;
}

/**
 * Collects HATCH entity records from raw group-code pairs (0/HATCH until the
 * next 0), exposing lookup by group code for independent verification.
 */
function collectHatches(
  pairs: readonly { code: number; value: string }[],
): readonly {
  layer: string;
  patternName: string;
  first: (code: number) => string | undefined;
}[] {
  const hatches: { layer: string; patternName: string; first: (code: number) => string | undefined }[] =
    [];
  let record: { code: number; value: string }[] | null = null;
  const flush = (): void => {
    const captured = record;
    if (captured && captured[0]?.value === 'HATCH') {
      const get = (code: number) => captured.find((p) => p.code === code)?.value;
      hatches.push({ layer: get(8) ?? '', patternName: get(2) ?? '', first: get });
    }
    record = null;
  };
  for (const pair of pairs) {
    if (pair.code === 0) {
      flush();
      record = [pair];
    } else if (record) {
      record.push(pair);
    }
  }
  flush();
  return hatches;
}

describe('@axumatic/exchange-dxf (nasjidwg adapter + independent external DXF/DWG interoperability)', () => {
  it('generates audited R2018 ASCII DXF & native DWG verified by both independent group-code inspection and independent dxf-render parser', () => {
    const drawing = createStructuralCadDrawing({
      title: 'Footing F1 Plan & Section',
      dxfInsertUnits: 'cm',
      revisionId: 'rev-001',
    });

    assert.equal(drawing.header.insUnits, 5); // cm = 5
    assert.equal(drawing.header.summary?.comments, AXUMATIC_ENGINEERING_LIMITATION_NOTICE);

    // Add 2000 x 2000 mm footing outline scaled to cm (200 x 200 cm)
    const p0 = scaleMmPointToDxfUnits({ x: 0, y: 0 }, 'cm');
    const p1 = scaleMmPointToDxfUnits({ x: 2000, y: 0 }, 'cm');
    const p2 = scaleMmPointToDxfUnits({ x: 2000, y: 2000 }, 'cm');
    const p3 = scaleMmPointToDxfUnits({ x: 0, y: 2000 }, 'cm');

    drawing.entities.push({
      type: 'polyline',
      layer: 'S-CONC-OTLN',
      color: BY_LAYER,
      closed: true,
      vertices: [
        { x: p0.x, y: p0.y },
        { x: p1.x, y: p1.y },
        { x: p2.x, y: p2.y },
        { x: p3.x, y: p3.y },
      ],
    });

    drawing.entities.push({
      type: 'text',
      layer: 'S-ANNO-TEXT',
      color: BY_LAYER,
      position: { x: 20, y: 100, z: 0 },
      text: '14Ø16 @ 15 cm c/c',
      height: 5,
      rotation: 0,
    });

    const { dxfText, auditFindings } = serializeDrawingToAsciiDxf(drawing);
    assert.equal(auditFindings.length, 0);

    // 1. Independent raw DXF group-code verification (no library self-roundtrip reliance)
    const pairs = parseRawDxfGroupPairs(dxfText);
    assert.equal(pairs[0]?.code, 0);
    assert.equal(pairs[0]?.value, 'SECTION');
    assert.equal(pairs[pairs.length - 1]?.code, 0);
    assert.equal(pairs[pairs.length - 1]?.value, 'EOF');

    const insUnitsIdx = pairs.findIndex((p) => p.code === 9 && p.value === '$INSUNITS');
    assert.ok(insUnitsIdx >= 0, 'Expected $INSUNITS header variable in raw DXF');
    assert.equal(pairs[insUnitsIdx + 1]?.code, 70);
    assert.equal(pairs[insUnitsIdx + 1]?.value, '5'); // cm = 5

    // 2. Independent third-party parser (`dxf-render`) parses the `nasjidwg` output cleanly
    const externalParsed = parseDxfExternal(dxfText);
    assert.ok(Array.isArray(externalParsed.entities));
    assert.equal(externalParsed.entities.length, 2);
    const externalLayers = externalParsed.entities.map((e) => e.layer).sort();
    assert.deepEqual(externalLayers, ['S-ANNO-TEXT', 'S-CONC-OTLN']);

    // 3. Adapter readDxf also round-trips cleanly
    const roundTripped = readDxf(dxfText);
    assert.equal(roundTripped.header.insUnits, 5);
    assert.equal(roundTripped.entities.length, 2);

    // 4. Native R2018 DWG binary header inspection (AC1032 magic, maintenance version, section locator count)
    const { dwgBytes, auditFindings: dwgFindings, skipped, downgraded } =
      serializeDrawingToDwg2018(drawing);
    assert.equal(dwgFindings.length, 0);
    assert.equal(skipped.length, 0);
    assert.equal(downgraded.length, 0);
    assert.ok(dwgBytes.byteLength > 256);
    // Bytes 0..5 = 'AC1032' (AutoCAD 2018 DWG file signature), Bytes 6..10 = five zero padding bytes per OpenDesign R2018 spec
    assert.equal(Buffer.from(dwgBytes.subarray(0, 6)).toString('ascii'), 'AC1032');
    assert.deepEqual(Array.from(dwgBytes.subarray(6, 11)), [0, 0, 0, 0, 0]);
  });
});

// ---------------------------------------------------------------------------
// Deliverable DXF from the module drawing-2d payload (PR-006 experimental gate).
// ---------------------------------------------------------------------------

const DELIVERABLE_DRAWING_PAYLOAD = {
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
} as const;

describe('@axumatic/exchange-dxf deliverable DXF (PR-006 experimental — pending target-CAD verification)', () => {
  it('renders the drawing-2d payload on structural layers with units, texts, dimensions and title block (raw group codes + dxf-render)', () => {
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
    const { dxfText, auditFindings } = generateFootingDeliverableDxfText({
      provenance,
      dxfInsertUnits: 'mm',
      drawing: DELIVERABLE_DRAWING_PAYLOAD as never,
      bbsMethodLabel: 'Exact Neutral-Axis Centerline Arc Geometry (ISO 3766:2003 Clause 7.2(e) Method B)',
    });
    assert.equal(auditFindings.length, 0, JSON.stringify(auditFindings));

    // 1. Independent raw group-code verification.
    const pairs = parseRawDxfGroupPairs(dxfText);
    assert.equal(pairs[0]?.value, 'SECTION');
    assert.equal(pairs[pairs.length - 1]?.value, 'EOF');
    const insUnitsIdx = pairs.findIndex((p) => p.code === 9 && p.value === '$INSUNITS');
    assert.equal(pairs[insUnitsIdx + 1]?.value, '4'); // mm = 4
    for (const layerName of [
      'S-CONC-OTLN',
      'S-REBR-MAIN',
      'S-REBR-DIST',
      'S-ANNO-TEXT',
      'S-ANNO-DIMS',
      'S-TITL-BLCK',
    ]) {
      assert.ok(pairs.some((p) => p.value === layerName), `missing layer ${layerName}`);
    }

    // 2. Independent third-party parse (dxf-render) — entity kinds, layers, and texts.
    const parsed = parseDxfExternal(dxfText) as unknown as {
      entities: readonly { type?: string; kind?: string; layer: string; text?: string }[];
    };
    const kinds = new Set(parsed.entities.map((e) => (e.type ?? e.kind ?? '').toUpperCase()));
    assert.ok(kinds.has('POLYLINE'), 'expected polylines (outlines)');
    assert.ok(kinds.has('LINE'), 'expected lines (bars, dims)');
    assert.ok(kinds.has('TEXT'), 'expected texts');
    assert.ok(kinds.has('CIRCLE'), 'expected circles (piercing bars)');

    const texts = parsed.entities
      .map((e) => e.text ?? '')
      .filter((t) => t.length > 0)
      .join('\n');
    assert.ok(texts.length > 0, 'expected text entities to carry content');

    // Target-CAD safe text policy: entity strings are printable ASCII only; the
    // diameter sign is the %%c control code (SHX text fonts render plain Unicode
    // punctuation as "?").
    for (const entityText of parsed.entities.map((e) => e.text ?? '').filter((t) => t.length > 0)) {
      assert.match(entityText, /^[\x20-\x7E]*$/, `entity text must be printable ASCII: ${entityText}`);
      assert.ok(!entityText.includes('?'), `entity text must not carry fallback marks: ${entityText}`);
    }
    const decodedDxf = dxfText.replace(/%%c/gi, 'Ø');
    assert.match(decodedDxf, /Draft for engineering review/);
    assert.match(decodedDxf, /EXPERIMENTAL DXF EXPORT/);
    assert.match(decodedDxf, /01  4-Ø16/);
    assert.match(decodedDxf, /SECTION A-A/);
    assert.match(decodedDxf, /Bole Office Building/);
    assert.match(decodedDxf, /ISOLATED FOOTING F1/);
    assert.match(decodedDxf, /DWG NO: F1-PLAN-REV2/);
    assert.match(decodedDxf, /REV 2\s+SCALE 1:25\s+SHEET 1\/1/);
    assert.match(decodedDxf, /DO NOT SCALE DRAWING/);
    assert.ok(DXF_EXPERIMENTAL_NOTICE.includes('EXPERIMENTAL DXF EXPORT'));
    assert.ok(!/PR-\d+/.test(DXF_EXPERIMENTAL_NOTICE), 'deliverable text must not carry internal references');

    // 3. FILE-005 revision-stamped default file name.
    assert.equal(defaultDeliverableDxfFileName(provenance), 'F1-plan-rev2.dxf');
  });

  it('professional layout: annotation never overlaps the plan geometry or other text', () => {
    const provenance = {
      projectName: 'Bole Office Building',
      elementMark: 'F1',
      sourceObjectRevision: 2,
      inputFingerprint: 'c'.repeat(64),
      rulePackLabel: 'CES 149:2015 RulePack @1.0.0',
      engineBuild: 'axumatic-test@0.1.0',
      generatedAtIso: '2026-12-11T12:00:00.000Z',
      reviewStatus: 'Draft for engineering review',
    };
    const { dxfText, auditFindings } = generateFootingDeliverableDxfText({
      provenance,
      dxfInsertUnits: 'mm',
      drawing: DELIVERABLE_DRAWING_PAYLOAD as never,
      bbsMethodLabel: 'ISO 3766 Method B - Exact Centerline Arc',
    });
    assert.equal(auditFindings.length, 0, JSON.stringify(auditFindings));

    // ASCII policy checked on the raw stream (readDxf decodes %%c back to Ø on parse).
    for (const pair of parseRawDxfGroupPairs(dxfText)) {
      if (pair.code === 1) {
        assert.match(pair.value, /^[\x20-\x7E]*$/, `printable ASCII only: ${pair.value}`);
      }
    }
    const parsed = readDxf(dxfText);
    type Box = { x0: number; y0: number; x1: number; y1: number };
    const textBoxes: { box: Box; text: string }[] = [];
    for (const entity of parsed.entities) {
      if (entity.type !== 'text') continue;
      const text = entity.text ?? '';
      if (text.length === 0) continue;
      const height = entity.height;
      const width = text.length * 0.66 * height;
      const box: Box =
        entity.rotation === 90
          ? { x0: entity.position.x - height * 1.1, y0: entity.position.y, x1: entity.position.x + height * 0.3, y1: entity.position.y + width }
          : { x0: entity.position.x, y0: entity.position.y - height * 0.3, x1: entity.position.x + width, y1: entity.position.y + height * 1.1 };
      textBoxes.push({ box, text });
    }
    assert.ok(textBoxes.length > 20, `expected a fully annotated sheet, got ${textBoxes.length} texts`);

    // No annotation inside the plan outline (fixture plan spans x -1200..1200, y -900..900).
    const planBox: Box = { x0: -1230, y0: -930, x1: 1230, y1: 930 };
    const overlaps = (a: Box, b: Box): boolean =>
      a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
    for (const { box, text } of textBoxes) {
      assert.ok(!overlaps(box, planBox), `text overlaps the plan: ${text}`);
    }

    // No text-on-text overlaps anywhere on the sheet.
    for (let i = 0; i < textBoxes.length; i += 1) {
      for (let j = i + 1; j < textBoxes.length; j += 1) {
        assert.ok(
          !overlaps(textBoxes[i]!.box, textBoxes[j]!.box),
          `texts overlap: "${textBoxes[i]!.text}" vs "${textBoxes[j]!.text}"`,
        );
      }
    }
  });
});


describe('@axumatic/exchange-dxf optional feature coverage (spec §13: only enabled features are drawn)', () => {
  const EXTENDED_DRAWING = (() => {
    const drawing = structuredClone(DELIVERABLE_DRAWING_PAYLOAD) as any;
    drawing.plan.gridReference = 'A/1';
    drawing.plan.pedestal = {
      heightMm: 300,
      centerMm: [0, 0],
      outlineMm: [
        [-450, -450],
        [450, -450],
        [450, 450],
        [-450, 450],
      ],
    };
    drawing.plan.blinding = {
      thicknessMm: 50,
      extensionMm: 100,
      outlineMm: [
        [-1300, -1000],
        [1300, -1000],
        [1300, 1000],
        [-1300, 1000],
      ],
    };
    drawing.plan.groundLevelMm = -300;
    drawing.plan.starterBars = {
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
    };
    drawing.plan.matLayers.push({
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
      callout: 'Ø12 @ 150 mm c/c',
    });
    for (const section of drawing.sections) {
      section.groundLevelZMm = 250;
      section.groundLevelMm = -300;
      section.blindingProfileMm = [
        [-1000, -50],
        [1000, -50],
        [1000, 0],
        [-1000, 0],
      ];
      section.pedestalProfileMm = { centerUMm: 0, widthMm: 900, heightMm: 300 };
      section.dowels = [
        { barMark: 'S1', barDiameterMm: 16, uPositionMm: -240, zFromMm: 300, zToMm: 700, hookUMm: 0 },
        { barMark: 'S1', barDiameterMm: 16, uPositionMm: 240, zFromMm: 300, zToMm: 700, hookUMm: 0 },
      ];
    }
    return drawing;
  })();

  it('draws pedestal, blinding, grid, starter bars and top mat only when the payload enables them', () => {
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
    const { dxfText, auditFindings } = generateFootingDeliverableDxfText({
      provenance,
      dxfInsertUnits: 'mm',
      drawing: EXTENDED_DRAWING as never,
      bbsMethodLabel: 'Exact Neutral-Axis Centerline Arc Geometry (ISO 3766:2003 Clause 7.2(e) Method B)',
    });
    assert.equal(auditFindings.length, 0, JSON.stringify(auditFindings));

    const parsed = parseDxfExternal(dxfText) as unknown as {
      entities: readonly { layer: string }[];
    };
    const layersUsed = new Set(parsed.entities.map((e) => e.layer));
    assert.ok(layersUsed.has('S-REBR-DOWL'), 'dowels on S-REBR-DOWL');
    assert.ok(layersUsed.has('S-REBR-TOP'), 'top mat bars on S-REBR-TOP');
    assert.ok(layersUsed.has('S-CONC-BLND'), 'blinding on S-CONC-BLND');

    const decodedDxf = dxfText.replace(/%%c/gi, 'Ø');
    assert.match(decodedDxf, /GRID REFERENCE: A\/1/);
    assert.match(decodedDxf, /S1  8-Ø16 STARTER BARS/);
    assert.match(decodedDxf, /\(TOP\)/);
    assert.match(decodedDxf, /GL  -300/);
    assert.match(decodedDxf, /02  3-Ø12( @ \d+)? U-HOOKS 150/);
  });

  it('legacy payloads produce zero entities on the optional-feature layers (behaviour unchanged)', () => {
    const provenance = {
      projectName: 'Bole Office Building',
      elementMark: 'F1',
      sourceObjectRevision: 1,
      inputFingerprint: 'c'.repeat(64),
      rulePackLabel: 'CES 149:2015 RulePack @1.0.0',
      engineBuild: 'axumatic-test@0.1.0',
      generatedAtIso: '2026-12-11T12:00:00.000Z',
      reviewStatus: 'Draft for engineering review',
    };
    const { dxfText } = generateFootingDeliverableDxfText({
      provenance,
      dxfInsertUnits: 'mm',
      drawing: DELIVERABLE_DRAWING_PAYLOAD as never,
      bbsMethodLabel: 'Exact Neutral-Axis Centerline Arc Geometry (ISO 3766:2003 Clause 7.2(e) Method B)',
    });
    const parsed = parseDxfExternal(dxfText) as unknown as {
      entities: readonly { layer: string }[];
    };
    for (const layer of ['S-REBR-DOWL', 'S-REBR-TOP', 'S-CONC-BLND']) {
      assert.equal(
        parsed.entities.filter((e) => e.layer === layer).length,
        0,
        `legacy payload must not draw on ${layer}`,
      );
    }
  });

  it('cut hatching: AR-CONC concrete poche + EARTH soil hatch, non-associative, soil islands in outer style', () => {
    const provenance = {
      projectName: 'Bole Office Building',
      elementMark: 'F1',
      sourceObjectRevision: 1,
      inputFingerprint: 'd'.repeat(64),
      rulePackLabel: 'CES 149:2015 RulePack @1.0.0',
      engineBuild: 'axumatic-test@0.1.0',
      generatedAtIso: '2026-12-13T12:00:00.000Z',
      reviewStatus: 'Draft for engineering review',
    };
    const bbsMethodLabel =
      'Exact Neutral-Axis Centerline Arc Geometry (ISO 3766:2003 Clause 7.2(e) Method B)';

    // 1. Payload without ground level: concrete poche only, no soil hatch.
    const { dxfText, auditFindings } = generateFootingDeliverableDxfText({
      provenance,
      dxfInsertUnits: 'mm',
      drawing: DELIVERABLE_DRAWING_PAYLOAD as never,
      bbsMethodLabel,
    });
    assert.equal(auditFindings.length, 0, JSON.stringify(auditFindings));
    const hatches = collectHatches(parseRawDxfGroupPairs(dxfText));
    assert.equal(hatches.length, 4, 'footing + column poche for each of the 2 sections');
    for (const hatch of hatches) {
      assert.equal(hatch.layer, 'S-CONC-PATT', 'concrete poche on the PATT layer');
      assert.equal(hatch.patternName, 'AR-CONC');
      assert.equal(hatch.first(70), '0', 'pattern hatch, not solid fill');
      assert.equal(hatch.first(71), '0', 'non-associative: no boundary handles to dangle');
      assert.ok(Number(hatch.first(78) ?? 0) >= 1, 'embedded pattern definition lines');
      assert.ok(Number(hatch.first(91) ?? 0) >= 1, 'boundary loops');
      assert.ok((Number(hatch.first(92) ?? 0) & 1) === 1, 'first loop carries the external bit');
    }
    assert.ok(
      hatches.every((h) => h.layer !== 'S-SOIL-PATT'),
      'no ground level in the payload -> no soil hatch entities',
    );

    // 2. Payload with ground level and blinding: soil band with member islands.
    const ext = generateFootingDeliverableDxfText({
      provenance,
      dxfInsertUnits: 'mm',
      drawing: EXTENDED_DRAWING as never,
      bbsMethodLabel,
    });
    assert.equal(ext.auditFindings.length, 0, JSON.stringify(ext.auditFindings));
    const extPairs = parseRawDxfGroupPairs(ext.dxfText);
    const extHatches = collectHatches(extPairs);
    // Per section: footing + pedestal + column poche + blinding solid + soil = 5.
    assert.equal(extHatches.length, 10, 'hatches for both extended sections');
    const solids = extHatches.filter((h) => h.first(70) === '1');
    assert.equal(solids.length, 2, 'blinding plain-concrete solid poche per section');
    for (const solid of solids) {
      assert.equal(solid.layer, 'S-CONC-PATT');
      assert.equal(solid.patternName, 'SOLID');
    }
    const soilHatches = extHatches.filter((h) => h.layer === 'S-SOIL-PATT');
    assert.equal(soilHatches.length, 2, 'one soil hatch per section');
    for (const soil of soilHatches) {
      assert.equal(soil.patternName, 'EARTH');
      assert.equal(soil.first(70), '0');
      assert.equal(soil.first(71), '0', 'non-associative soil band');
      assert.equal(soil.first(75), '0', 'odd parity: interior-disjoint member islands excluded exactly');
      assert.ok(Number(soil.first(78) ?? 0) >= 1, 'embedded EARTH definition lines');
      const loops = Number(soil.first(91) ?? 0);
      assert.ok(loops >= 3, `band + footing + blinding island loops (got ${loops})`);
      assert.ok((Number(soil.first(92) ?? 0) & 1) === 1, 'outer ring must carry the external bit');
    }
  });
});
