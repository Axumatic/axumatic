import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  LAYER_GRAPHICS,
  buildFootingSheetViewModel,
  parseStructuralDxfSheet,
  type SheetCallout,
  type SheetPolyline,
  type SheetText,
} from '../src/index.ts';

const SAMPLE_FOOTING_DXF = [
  '0', 'SECTION',
  '2', 'HEADER',
  '9', '$INSUNITS',
  '70', '4',
  '0', 'ENDSEC',
  '0', 'SECTION',
  '2', 'TABLES',
  '0', 'TABLE',
  '2', 'LAYER',
  '70', '2',
  '0', 'LAYER',
  '2', 'S-CONC-OTLN',
  '70', '0',
  '62', '7',
  '6', 'CONTINUOUS',
  '0', 'LAYER',
  '2', 'S-REBR-MAIN',
  '70', '0',
  '62', '1',
  '6', 'CONTINUOUS',
  '0', 'ENDTAB',
  '0', 'ENDSEC',
  '0', 'SECTION',
  '2', 'ENTITIES',
  '0', 'LINE',
  '5', '101',
  '8', 'S-CONC-OTLN',
  '10', '0',
  '20', '0',
  '11', '2000',
  '21', '0',
  '0', 'LINE',
  '5', '102',
  '8', 'S-REBR-MAIN',
  '10', '50',
  '20', '58',
  '11', '1950',
  '21', '58',
  '0', 'ENDSEC',
  '0', 'EOF',
].join('\n');

describe('@axumatic/viewer-2d (dxf-render 1.7.2 + three 0.187.0 integration)', () => {
  it('parses structural DXF sheets, extracts layers, and builds entity & spatial picking indices', () => {
    const parsed = parseStructuralDxfSheet(SAMPLE_FOOTING_DXF, 'f1.dxf');
    assert.equal(parsed.entityCount, 2);
    assert.deepEqual(parsed.layerNames, ['S-CONC-OTLN', 'S-REBR-MAIN']);
    assert.ok(parsed.pickingIndex);
  });

  it('builds plan + section views in the graphic language: solid plan fill, continuous family rebar, chips, arrowed dimensions', () => {
    const drawing = {
      plan: {
        outlineMm: [[-1200, -900], [1200, -900], [1200, 900], [-1200, 900]],
        orientationDeg: 0,
        thicknessMm: 400,
        topLevelMm: -150,
        bottomLevelMm: -550,
        concreteGradeId: 'C25',
        column: {
          outlineMm: [[-200, -200], [200, -200], [200, 200], [-200, 200]],
          pedestalHeightMm: 300,
        },
        covers: { coverBottomMm: 50, coverTopMm: 50, coverSideMm: 50 },
        matLayers: [
          {
            direction: 'alongLength', layer: 'lower', barMark: '01', barDiameterMm: 16,
            hookHeightMm: 0, count: 4, positionsMm: [56, 600, 1200, 1744], runStartMm: -1150, runEndMm: 1150,
          },
          {
            direction: 'alongWidth', layer: 'upper', barMark: '02', barDiameterMm: 12,
            hookHeightMm: 150, count: 3, positionsMm: [56, 1200, 2344], runStartMm: -850, runEndMm: 850,
          },
        ],
        dimensions: [
          { id: 'overall-length', label: '2400', fromMm: [-1200, -900], toMm: [1200, -900] },
          { id: 'overall-width', label: '1800', fromMm: [-1200, -900], toMm: [-1200, 900] },
        ],
        notes: ['Dimension text is stored as label data only (ENG-003).'],
      },
      sections: [
        {
          id: 'A-A',
          uAxis: 'y',
          profileOutlineMm: [[-900, 0], [900, 0], [900, 400], [-900, 400]],
          columnProfileMm: { centerUMm: 0, widthMm: 400, pedestalHeightMm: 300 },
          inPlaneBars: [
            {
              barMark: '02', direction: 'alongWidth', layer: 'upper', barDiameterMm: 12,
              hookHeightMm: 150, zCenterMm: 72, uFromMm: -850, uToMm: 850, representativePositionMm: 0,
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
          profileOutlineMm: [[-1200, 0], [1200, 0], [1200, 400], [-1200, 400]],
          columnProfileMm: { centerUMm: 0, widthMm: 400, pedestalHeightMm: 300 },
          inPlaneBars: [
            {
              barMark: '01', direction: 'alongLength', layer: 'lower', barDiameterMm: 16,
              hookHeightMm: 0, zCenterMm: 58, uFromMm: -1150, uToMm: 1150, representativePositionMm: 0,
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

    const model = buildFootingSheetViewModel(drawing as never, 'F1');

    assert.equal(model.schema, 'axumatic.isolated-footing.drawing-2d/v1');
    assert.equal(model.graphicLanguage, 'axumatic.gl/1');
    assert.deepEqual(model.views.map((v) => v.id), ['PLAN', 'SECTION A-A', 'SECTION B-B']);
    assert.equal(model.notes.length, 1);

    const plan = model.views[0]!;
    // Study 01: plan geometry = solid fill (footing + column), no hatch.
    // The column carries its own bright mark layer (marker tone) so its lines
    // stay clearly visible against the bar grid.
    const planFill = plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'concrete-plan' && p.closed);
    assert.equal(planFill.length, 1);
    const columnOutline = plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'column-outline' && p.closed);
    assert.equal(columnOutline.length, 1, 'the column outline is its own mark tone');
    assert.equal(
      LAYER_GRAPHICS[columnOutline[0]!.layer].fill,
      'paper',
      'the support box is an opaque paper knockout that hides the bars under it',
    );
    // Continuous family rebar: X orange family, Y blue family — every run a plain line.
    const xRuns = plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'rebar-x');
    const yRuns = plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'rebar-y');
    assert.equal(xRuns.length, 4);
    assert.equal(yRuns.length, 3, 'one continuous run per bar — bent legs are end-on dots, never in-plane ticks');
    // End-on dot semantics: a solid dot marks steel turning out of the plane.
    // Straight X runs carry no dots; the legacy hooked group (hookHeightMm > 0,
    // no explicit shape = U-bar) shows one dot per turned-up leg.
    const xEndDots = plan.primitives.filter((p) => p.kind === 'circle' && p.layer === 'rebar-x');
    assert.equal(xEndDots.length, 0, 'straight bars have no end-on dots');
    const yEndDots = plan.primitives.filter((p) => p.kind === 'circle' && p.layer === 'rebar-y');
    assert.equal(yEndDots.length, 6, 'U-bar legs: one end-on dot per bar leg (3 bars × 2 legs)');
    // Chips: callouts with leaders (mark + quantity + diameter + spacing).
    const chips = plan.primitives.filter((p): p is SheetCallout => p.kind === 'callout');
    const chipText = chips.map((c) => c.label).join('\n');
    assert.match(chipText, /01 · 4× Ø16/);
    assert.match(chipText, /02 · 3× Ø12 U150/);
    assert.match(chipText, /RC FOOTING F1/);
    // Arrowed dimensions: value texts bold + centred; arrow heads are filled ink polygons.
    const texts = plan.primitives.filter((p): p is SheetText => p.kind === 'text');
    const dimTexts = texts.filter((t) => t.text === '2400' || t.text === '1800');
    assert.equal(dimTexts.length, 2);
    for (const t of dimTexts) {
      assert.equal(t.textAnchor, 'middle');
      assert.equal(t.bold, true);
    }
    const arrowHeads = plan.primitives.filter(
      (p) => p.kind === 'polyline' && p.layer === 'annotation' && p.closed,
    );
    assert.ok(arrowHeads.length >= 6, 'dimension arrow heads + section-cut markers are ink polygons');
    // Section cut A—A chain line exists (decomposed into segments).
    assert.ok(
      plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'annotation' && !p.closed).length > 4,
    );
    // View box covers the outline with padding.
    assert.ok(plan.viewBoxMm.minX < -1200 && plan.viewBoxMm.minX + plan.viewBoxMm.width > 1200);
    assert.ok(plan.viewBoxMm.minY < -900 && plan.viewBoxMm.minY + plan.viewBoxMm.height > 900);

    // Sections: cut concrete, family-coloured cut dots (rule 4), level labels.
    const sectionA = model.views[1]!;
    assert.ok(sectionA.primitives.some((p) => p.kind === 'polyline' && p.layer === 'concrete-cut' && p.closed));
    const cutDots = sectionA.primitives.filter((p) => p.kind === 'circle');
    assert.ok(cutDots.length >= 2, 'perpendicular bars appear as cut dots');
    for (const dot of cutDots) {
      assert.equal(LAYER_GRAPHICS[dot.layer].fill, 'family', 'cut dots are family-filled');
    }
    assert.ok(
      sectionA.primitives.some((p) => p.kind === 'text' && p.text.includes('Top -150 / Bottom -550')),
    );
    const sectionB = model.views[2]!;
    assert.ok(sectionB.primitives.some((p) => p.kind === 'circle' && p.layer === 'rebar-y'));
    assert.ok(sectionA.primitives.some((p) => p.kind === 'circle' && p.layer === 'rebar-x'));
  });
});

describe('@axumatic/viewer-2d optional feature coverage in the graphic language (spec §9/§13)', () => {
  it('renders construction, starter dots, soil hatch areas and TOP-labelled chips only when enabled', () => {
    const drawing = {
      plan: {
        outlineMm: [[-1200, -900], [1200, -900], [1200, 900], [-1200, 900]],
        orientationDeg: 0,
        thicknessMm: 400,
        topLevelMm: -150,
        bottomLevelMm: -550,
        concreteGradeId: 'C25',
        gridReference: 'A/1',
        column: {
          outlineMm: [[-200, -200], [200, -200], [200, 200], [-200, 200]],
          pedestalHeightMm: 300,
        },
        pedestal: {
          heightMm: 300,
          centerMm: [0, 0],
          outlineMm: [[-450, -450], [450, -450], [450, 450], [-450, 450]],
        },
        blinding: {
          thicknessMm: 50,
          extensionMm: 100,
          outlineMm: [[-1300, -1000], [1300, -1000], [1300, 1000], [-1300, 1000]],
        },
        groundLevelMm: -300,
        starterBars: {
          barMark: 'S1',
          barDiameterMm: 16,
          quantity: 4,
          shape: 'straight',
          positionsMm: [[-240, -240], [240, -240], [240, 240], [-240, 240]],
          arrangementConvention: 'Starter ring convention (module constant STARTER_RING_CONVENTION).',
          connectionNote: '',
          callout: '4× Ø16 Straight',
        },
        covers: { coverBottomMm: 50, coverTopMm: 50, coverSideMm: 50 },
        matLayers: [
          {
            direction: 'alongLength', layer: 'lower', mat: 'bottom', barMark: '01', barDiameterMm: 16,
            hookHeightMm: 0, count: 4, positionsMm: [56, 600, 1200, 1744], runStartMm: -1150, runEndMm: 1150,
          },
          {
            direction: 'alongWidth', layer: 'upper', mat: 'top', barMark: 'T1', barDiameterMm: 12,
            hookHeightMm: 0, count: 3, positionsMm: [56, 1200, 2344], runStartMm: -850, runEndMm: 850,
          },
        ],
        dimensions: [{ id: 'overall-length', label: '2400', fromMm: [-1200, -900], toMm: [1200, -900] }],
        notes: [],
      },
      sections: [
        {
          id: 'A-A',
          uAxis: 'y',
          profileOutlineMm: [[-900, 0], [900, 0], [900, 400], [-900, 400]],
          columnProfileMm: { centerUMm: 0, widthMm: 400, pedestalHeightMm: 300 },
          pedestalProfileMm: { centerUMm: 0, widthMm: 900, heightMm: 300 },
          blindingProfileMm: [[-1000, -50], [1000, -50], [1000, 0], [-1000, 0]],
          groundLevelZMm: 250,
          groundLevelMm: -300,
          inPlaneBars: [],
          piercingBars: [
            { barMark: '01', direction: 'alongLength', layer: 'lower', mat: 'bottom', barDiameterMm: 16, zCenterMm: 58, uPositionMm: -400 },
            { barMark: 'T1', direction: 'alongWidth', layer: 'upper', mat: 'top', barDiameterMm: 12, zCenterMm: 330, uPositionMm: 400 },
          ],
          dowels: [
            { barMark: 'S1', barDiameterMm: 16, uPositionMm: -240, zFromMm: 300, zToMm: 700, hookUMm: 0 },
          ],
          levels: { topLevelMm: -150, bottomLevelMm: -550 },
        },
      ],
    } as const;

    const model = buildFootingSheetViewModel(drawing as never, 'F1');
    const plan = model.views[0]!;
    const section = model.views[1]!;

    // Construction (blinding outline), family starter dots, chips incl. TOP.
    assert.ok(plan.primitives.some((p) => p.kind === 'polyline' && p.layer === 'construction'));
    assert.ok(plan.primitives.some((p) => p.kind === 'circle' && p.layer === 'rebar-starter'));
    const chips = plan.primitives.filter((p): p is SheetCallout => p.kind === 'callout');
    const labels = chips.map((c) => c.label).join('\n');
    // Grid alignment language: hollow end bubbles 'A' (vertical) + '1' (horizontal).
    assert.equal(plan.primitives.filter((p) => p.kind === 'circle' && p.hollow === true).length, 2);
    const planTexts = plan.primitives.flatMap((p) => (p.kind === 'text' ? [p.text] : []));
    assert.ok(planTexts.includes('A'));
    assert.ok(planTexts.includes('1'));
    assert.match(labels, /S1 · 4× Ø16/);
    assert.match(labels, /T1 · 3× Ø12.*TOP/);
    // Rule 4: starter family colour for starter chips, X/Y families per direction.
    assert.ok(chips.some((c) => c.family === 'rebar-starter'));
    assert.ok(chips.some((c) => c.family === 'rebar-x'));
    assert.ok(chips.some((c) => c.family === 'rebar-y'));

    // Cut sections: concrete-cut for blinding + prism + pedestal; soil hatch zones; family cut dots.
    assert.ok(section.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'concrete-cut' && p.closed).length >= 3);
    assert.ok(section.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'soil-cut' && p.closed).length >= 3);
    assert.ok(section.primitives.some((p) => p.kind === 'polyline' && p.layer === 'rebar-starter'));
    const dots = section.primitives.filter((p) => p.kind === 'circle');
    assert.equal(dots.length, 2);
    assert.equal(LAYER_GRAPHICS[dots[0]!.layer].family, 'rebar-x');
    assert.equal(LAYER_GRAPHICS[dots[1]!.layer].family, 'rebar-y');
  });
});

describe('@axumatic/viewer-2d annotation placement (no overlaps)', () => {
  it('keeps every label and chip in its own band — no two annotation boxes overlap', () => {
    const drawing = {
      plan: {
        outlineMm: [[-1200, -900], [1200, -900], [1200, 900], [-1200, 900]],
        orientationDeg: 0,
        thicknessMm: 400,
        topLevelMm: -150,
        bottomLevelMm: -550,
        concreteGradeId: 'C25',
        gridReference: 'A/1',
        column: {
          outlineMm: [[-200, -200], [200, -200], [200, 200], [-200, 200]],
          pedestalHeightMm: 300,
        },
        covers: { coverBottomMm: 50, coverTopMm: 50, coverSideMm: 50 },
        matLayers: [
          {
            direction: 'alongLength', layer: 'lower', barMark: '01', barDiameterMm: 16,
            hookHeightMm: 0, count: 4, callout: 'Ø16 @ 150 mm c/c', positionsMm: [56, 600, 1200, 1744], runStartMm: -1150, runEndMm: 1150,
          },
          {
            direction: 'alongWidth', layer: 'upper', barMark: '02', barDiameterMm: 12,
            hookHeightMm: 0, count: 3, callout: 'Ø12 @ 150 mm c/c', positionsMm: [56, 1200, 2344], runStartMm: -850, runEndMm: 850,
          },
        ],
        dimensions: [
          { id: 'overall-length', label: '2400', fromMm: [-1200, -900], toMm: [1200, -900] },
          { id: 'overall-width', label: '1800', fromMm: [-1200, -900], toMm: [-1200, 900] },
          // Interior sizes must clear the support outline (extension lines +
          // offset dim line) or they collide with the column and the cut line.
          { id: 'column-length', label: '400', fromMm: [-200, -200], toMm: [200, -200] },
          { id: 'column-width', label: '400', fromMm: [-200, -200], toMm: [-200, 200] },
        ],
        notes: [],
      },
      sections: [],
    } as const;

    const model = buildFootingSheetViewModel(drawing as never, 'F1');
    const plan = model.views[0]!;

    type Box = { minX: number; maxX: number; minY: number; maxY: number };
    const textBox = (t: SheetText): Box => {
      const run = t.text.length * t.heightMm * 0.7;
      const vertical = (t.rotationDeg ?? 0) % 180 !== 0;
      const anchor = t.textAnchor ?? 'start';
      const startOffset = anchor === 'start' ? 0 : anchor === 'middle' ? -run / 2 : -run;
      const w = vertical ? t.heightMm * 1.4 : run;
      const h = vertical ? run : t.heightMm * 1.5;
      const cx = vertical ? t.positionMm[0] : t.positionMm[0] + startOffset + run / 2;
      const cy = vertical ? t.positionMm[1] : t.positionMm[1] + t.heightMm * 0.4;
      return { minX: cx - w / 2, maxX: cx + w / 2, minY: cy - h / 2, maxY: cy + h / 2 };
    };
    const chipBox = (c: SheetCallout): Box => {
      const textH = c.heightMm * 0.72;
      const w = c.label.length * textH * 0.7 + 2 * 40;
      const h = c.heightMm + 2 * 30;
      return {
        minX: c.chipAt[0] - w / 2,
        maxX: c.chipAt[0] + w / 2,
        minY: c.chipAt[1] - h / 2,
        maxY: c.chipAt[1] + h / 2,
      };
    };
    const boxes: { name: string; box: Box }[] = [];
    for (const p of plan.primitives) {
      if (p.kind === 'text') boxes.push({ name: p.text, box: textBox(p) });
      if (p.kind === 'callout') boxes.push({ name: p.label, box: chipBox(p) });
    }
    assert.ok(boxes.length >= 6, 'plan carries chips and dimension labels');
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i]!.box;
        const b = boxes[j]!.box;
        const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
        assert.ok(!overlap, `annotations overlap: "${boxes[i]!.name}" vs "${boxes[j]!.name}"`);
      }
    }
  });

  it('routes every callout reference line around other annotation boxes and ends it in an ink arrowhead at the target', () => {
    // 2400 × 2400 state: the straight 02-mat leader runs through the COLUMN
    // chip and the A-A pill crosses the Y-chain dim line — both must resolve
    // by routing/line breaks, never by drawing through another annotation.
    const drawing = {
      plan: {
        outlineMm: [[-1200, -1200], [1200, -1200], [1200, 1200], [-1200, 1200]],
        orientationDeg: 0,
        thicknessMm: 400,
        topLevelMm: -150,
        bottomLevelMm: -550,
        concreteGradeId: 'C25',
        gridReference: 'A/1',
        column: {
          outlineMm: [[-200, -200], [200, -200], [200, 200], [-200, 200]],
          pedestalHeightMm: 300,
        },
        covers: { coverBottomMm: 50, coverTopMm: 50, coverSideMm: 50 },
        matLayers: [
          {
            direction: 'alongLength', layer: 'lower', barMark: '01', barDiameterMm: 25,
            hookHeightMm: 0, count: 8, callout: 'Ø25 @ 300 mm c/c', positionsMm: [-1050, -750, -450, -150, 150, 450, 750, 1050], runStartMm: -1050, runEndMm: 1050,
          },
          {
            direction: 'alongWidth', layer: 'upper', barMark: '02', barDiameterMm: 12,
            hookHeightMm: 0, count: 8, callout: 'Ø12 @ 300 mm c/c', positionsMm: [-1050, -750, -450, -150, 150, 450, 750, 1050], runStartMm: -1050, runEndMm: 1050,
          },
        ],
        dimensions: [
          { id: 'overall-length', label: '2400', fromMm: [-1200, -1200], toMm: [1200, -1200] },
          { id: 'overall-width', label: '2400', fromMm: [-1200, -1200], toMm: [-1200, 1200] },
          { id: 'column-length', label: '400', fromMm: [-200, -200], toMm: [200, -200] },
          { id: 'column-width', label: '400', fromMm: [-200, -200], toMm: [-200, 200] },
        ],
        notes: [],
      },
      sections: [],
    } as const;

    const model = buildFootingSheetViewModel(drawing as never, 'F1');
    const plan = model.views[0]!;
    const callouts = plan.primitives.filter((p): p is SheetCallout => p.kind === 'callout');
    assert.ok(callouts.length >= 6, 'pills, mat chips and labels are present');

    type Box = { minX: number; maxX: number; minY: number; maxY: number };
    const chipBox = (c: SheetCallout): Box => {
      const textH = c.heightMm * 0.72;
      const w = c.label.length * textH * 0.7 + 2 * 40;
      const h = c.heightMm + 2 * 30;
      return { minX: c.chipAt[0] - w / 2, maxX: c.chipAt[0] + w / 2, minY: c.chipAt[1] - h / 2, maxY: c.chipAt[1] + h / 2 };
    };
    const crosses = (a: readonly [number, number], b: readonly [number, number], box: Box, slack: number): boolean => {
      for (let t = 0; t <= 1.0001; t += 0.02) {
        const x = a[0] + (b[0] - a[0]) * t;
        const y = a[1] + (b[1] - a[1]) * t;
        if (x > box.minX + slack && x < box.maxX - slack && y > box.minY + slack && y < box.maxY - slack) return true;
      }
      return false;
    };

    for (const [i, c] of callouts.entries()) {
      const path = c.leaderPathMm;
      assert.ok(path && path.length >= 2, `callout ${c.label} carries a reference-line path`);
      assert.deepEqual(path![path!.length - 1], c.targetMm, `callout ${c.label} reference line ends at its target`);
      for (const [j, other] of callouts.entries()) {
        if (i === j) continue;
        const box = chipBox(other);
        for (let k = 0; k + 1 < path!.length; k += 1) {
          assert.ok(
            !crosses(path![k]!, path![k + 1]!, box, 10),
            `callout ${c.label} reference line strikes the ${other.label} chip`,
          );
        }
      }
      // Terminator: an ink arrowhead polygon at the target (the plan's solid
      // dots stay exclusive to steel seen end-on — never line terminators).
      const arrow = plan.primitives.find(
        (p) =>
          p.kind === 'polyline' &&
          p.closed &&
          p.layer === 'annotation' &&
          p.pointsMm.length === 3 &&
          Math.abs(p.pointsMm[0]![0] - c.targetMm[0]) < 1 &&
          Math.abs(p.pointsMm[0]![1] - c.targetMm[1]) < 1,
      );
      assert.ok(arrow, `callout ${c.label} ends in an arrowhead at the target`);
    }

    // Dimension chain lines break around the A-A pills instead of striking them.
    const pillBoxes = callouts.filter((c) => c.family === 'accent').map(chipBox);
    const linePolys = plan.primitives.filter((p): p is SheetPolyline => p.kind === 'polyline' && !p.closed && p.layer === 'annotation');
    for (const poly of linePolys) {
      for (let k = 0; k + 1 < poly.pointsMm.length; k += 1) {
        for (const box of pillBoxes) {
          assert.ok(
            !crosses(poly.pointsMm[k]!, poly.pointsMm[k + 1]!, box, 10),
            'annotation line strikes a section pill',
          );
        }
      }
    }
  });
});

describe('@axumatic/viewer-2d sheet presentation (structural-sheet language)', () => {
  it('presents the design sheet: title fields, bar end dots, grid bubbles, section pills and level markers — no frame, no banner', () => {
    const drawing = {
      plan: {
        outlineMm: [[-1200, -900], [1200, -900], [1200, 900], [-1200, 900]],
        orientationDeg: 0,
        thicknessMm: 400,
        topLevelMm: -150,
        bottomLevelMm: -550,
        concreteGradeId: 'C25',
        gridReference: 'A/1',
        column: { outlineMm: [[-200, -200], [200, -200], [200, 200], [-200, 200]], pedestalHeightMm: 300 },
        blinding: { thicknessMm: 50, extensionMm: 100, outlineMm: [[-1300, -1000], [1300, -1000], [1300, 1000], [-1300, 1000]] },
        groundLevelMm: -300,
        covers: { coverBottomMm: 50, coverTopMm: 50, coverSideMm: 50 },
        matLayers: [
          {
            direction: 'alongLength', layer: 'lower', mat: 'bottom', barMark: '01', barDiameterMm: 16,
            hookHeightMm: 0, count: 2, positionsMm: [600, 1200], runStartMm: -1150, runEndMm: 1150,
          },
          {
            direction: 'alongWidth', layer: 'upper', mat: 'top', barMark: 'T1', barDiameterMm: 12,
            barShape: 'l-bar', hookHeightMm: 120, count: 2, positionsMm: [450, 1350], runStartMm: -850, runEndMm: 850,
          },
        ],
        dimensions: [{ id: 'overall-length', label: '2400', fromMm: [-1200, -900], toMm: [1200, -900] }],
        notes: [],
      },
      sections: [
        {
          id: 'A-A',
          uAxis: 'y',
          profileOutlineMm: [[-900, 0], [900, 0], [900, 400], [-900, 400]],
          columnProfileMm: { centerUMm: 0, widthMm: 400, pedestalHeightMm: 300 },
          blindingProfileMm: [[-1000, -50], [1000, -50], [1000, 0], [-1000, 0]],
          groundLevelZMm: 250,
          groundLevelMm: -300,
          inPlaneBars: [],
          piercingBars: [
            { barMark: '01', direction: 'alongLength', layer: 'lower', mat: 'bottom', barDiameterMm: 16, zCenterMm: 58, uPositionMm: -400 },
          ],
          dowels: [],
          levels: { topLevelMm: -150, bottomLevelMm: -550 },
        },
      ],
    } as const;

    const model = buildFootingSheetViewModel(drawing as never, 'F1', {
      sheetScaleLabel: '1:50',
      steelGradeId: 'B500BWR',
    });
    const plan = model.views[0]!;
    const section = model.views[1]!;

    // UI title fields (rendered as the fixed pane header, not drawing furniture).
    assert.ok(plan.title.startsWith('PLAN — F1'));
    assert.equal(plan.scaleText, 'SCALE 1:50');
    assert.equal(plan.materialsLabel, 'CONCRETE C25 · REBAR B500BWR · ETHIOPIAN STANDARD');
    assert.equal(section.materialsLabel, 'CONCRETE C25 · REBAR B500BWR · ETHIOPIAN STANDARD');

    // No sheet furniture: no frame, no banner cells, no caption texts.
    const planTexts = plan.primitives.flatMap((p) => (p.kind === 'text' ? [{ text: p.text, tone: p.tone, bold: p.bold === true }] : []));
    assert.ok(!planTexts.some((t) => t.text.startsWith('PROJECT') || t.text.startsWith('SHEET :') || t.text.startsWith('SCALE :')));
    assert.ok(!planTexts.some((t) => t.tone === 'onAccent'));
    assert.equal(plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'accent' && p.closed).length, 0);

    // End-on dots mark steel turning out of the plane ONLY: the straight X runs
    // carry none; the staggered L-bars carry one leg dot per bar at alternate ends.
    const xDots = plan.primitives.filter((p) => p.kind === 'circle' && p.layer === 'rebar-x');
    assert.equal(xDots.length, 0, 'straight bars have no end-on dots');
    const yDots = plan.primitives.filter((p) => p.kind === 'circle' && p.layer === 'rebar-y');
    assert.equal(yDots.length, 2, 'staggered L-bars: one end-on dot per bar');
    const yDotEnds = yDots.map((p) => (p.kind === 'circle' ? p.centerMm[1] : 0));
    assert.ok(
      yDotEnds.includes(-850) && yDotEnds.includes(850),
      'L-bar legs alternate between the run ends (staggered placement)',
    );

    // Grid bubbles: hollow circles + letter/number labels.
    assert.equal(plan.primitives.filter((p) => p.kind === 'circle' && p.hollow === true).length, 2);
    assert.ok(planTexts.some((t) => t.text === 'A'));
    assert.ok(planTexts.some((t) => t.text === '1'));

    // Section-reference pills on the plan cut (accent chips).
    const pills = plan.primitives.filter((p) => p.kind === 'callout' && p.family === 'accent');
    assert.equal(pills.length, 2);
    assert.ok(pills.every((p) => p.kind === 'callout' && p.label === 'A-A'));

    // Section view: GL + TOF level markers (triangle + tag).
    const sectionTexts = section.primitives.flatMap((p) => (p.kind === 'text' ? [{ text: p.text, tone: p.tone }] : []));
    // Plain-concrete poche carries the brand accent in cut.
    assert.ok(section.primitives.some((p) => p.kind === 'polyline' && p.layer === 'plain-concrete' && p.closed));
    assert.ok(sectionTexts.some((t) => t.text === 'GL -300'));
    assert.ok(sectionTexts.some((t) => t.text === 'TOF -150'));
    assert.equal(
      section.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'annotation' && p.closed && p.pointsMm.length === 3).length,
      2,
    );
    assert.ok(!sectionTexts.some((t) => t.text.startsWith('PROJECT') || t.text.startsWith('SHEET :')));
  });
});
