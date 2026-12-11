import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildFootingSheetViewModel, parseStructuralDxfSheet } from '../src/index.ts';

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
    const parsed = parseStructuralDxfSheet(SAMPLE_FOOTING_DXF, 'footing-f1.dxf');
    assert.equal(parsed.entityCount, 2);
    assert.deepEqual(parsed.layerNames, ['S-CONC-OTLN', 'S-REBR-MAIN']);
    assert.equal(parsed.statistics.totalEntities, 2);
    assert.ok(parsed.pickingIndex.entries.length === 2);
  });
});

// ---------------------------------------------------------------------------
// PR-004 sheet view model: plan, sections, dimensions & annotations (pins).
// ---------------------------------------------------------------------------

describe('@axumatic/viewer-2d footing sheet view model (PR-004 view fixtures)', () => {
  it('builds plan + section views with mat bars, hook symbols, mark callouts, dimensions and labels', () => {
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

    // View structure: PLAN + one view per specified section (PR-004).
    assert.equal(model.schema, 'axumatic.isolated-footing.drawing-2d/v1');
    assert.deepEqual(model.views.map((v) => v.id), ['PLAN', 'SECTION A-A', 'SECTION B-B']);
    assert.equal(model.notes.length, 1);

    const plan = model.views[0]!;
    // Concrete outline + column projection.
    const concrete = plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'concrete');
    assert.equal(concrete.length, 2);
    // Bars: 4 straight + 3 hooked runs + 3×2 hook ticks.
    const mainBars = plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'rebar-main');
    const distBars = plan.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'rebar-dist');
    assert.equal(mainBars.length, 4);
    assert.equal(distBars.length, 3 + 6, 'hooked group draws one run + two hook ticks per bar');
    // Mark callouts name every group with quantity and diameter (ISO 3766 bar marking).
    const texts = plan.primitives.filter((p): p is Extract<typeof p, { kind: 'text' }> => p.kind === 'text');
    const joined = texts.map((t) => t.text).join('\n');
    assert.match(joined, /01 · 4× Ø16/);
    assert.match(joined, /02 · 3× Ø12 U150/);
    assert.match(joined, /2400/);
    assert.match(joined, /1800/);
    // Annotation placement: dimension labels are centred on their lines and no
    // two text bounding boxes overlap (generous glyph width estimate).
    for (const t of texts) {
      if (t.text === '2400' || t.text === '1800' || t.text === '400') {
        assert.equal(t.textAnchor, 'middle', `dimension label ${t.text} must be centred`);
      }
    }
    const generousBox = (t: (typeof texts)[number]) => {
      const run = t.text.length * t.heightMm * 0.7;
      const vertical = (t.rotationDeg ?? 0) % 180 !== 0;
      const startOffset = (t.textAnchor ?? 'start') === 'start' ? 0 : (t.textAnchor ?? 'start') === 'middle' ? -run / 2 : -run;
      const w = vertical ? t.heightMm * 1.2 : run;
      const h = vertical ? run : t.heightMm * 1.4;
      const cx = vertical ? t.positionMm[0] : t.positionMm[0] + startOffset + run / 2;
      const cy = vertical ? t.positionMm[1] : t.positionMm[1] + t.heightMm * 0.4;
      return { minX: cx - w / 2, maxX: cx + w / 2, minY: cy - h / 2, maxY: cy + h / 2 };
    };
    for (let i = 0; i < texts.length; i += 1) {
      for (let j = i + 1; j < texts.length; j += 1) {
        const a = generousBox(texts[i]!);
        const b = generousBox(texts[j]!);
        const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
        assert.ok(!overlap, `annotations overlap: "${texts[i]!.text}" vs "${texts[j]!.text}"`);
      }
    }
    // View box covers the outline with padding.
    assert.ok(plan.viewBoxMm.minX < -1200 && plan.viewBoxMm.minX + plan.viewBoxMm.width > 1200);
    assert.ok(plan.viewBoxMm.minY < -900 && plan.viewBoxMm.minY + plan.viewBoxMm.height > 900);

    // Sections carry profiles, in-plane bars, piercing circles and level labels.
    const sectionA = model.views[1]!;
    assert.ok(sectionA.primitives.some((p) => p.kind === 'circle' && p.layer === 'rebar-main'));
    assert.ok(sectionA.primitives.some((p) => p.kind === 'text' && p.text === 'SECTION A-A'));
    assert.ok(
      sectionA.primitives.some((p) => p.kind === 'text' && p.text.includes('Top -150 / Bottom -550')),
    );
    const sectionB = model.views[2]!;
    assert.ok(sectionB.primitives.some((p) => p.kind === 'circle' && p.layer === 'rebar-dist'));
  });
});


describe('@axumatic/viewer-2d optional feature layers (spec §9/§13)', () => {
  it('renders construction, top-mat and starter-bar layers only when the payload enables them', () => {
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
          piercingBars: [],
          dowels: [
            { barMark: 'S1', barDiameterMm: 16, uPositionMm: -240, zFromMm: 300, zToMm: 700, hookUMm: 0 },
          ],
          levels: { topLevelMm: -150, bottomLevelMm: -550 },
        },
      ],
    } as const;

    const model = buildFootingSheetViewModel(drawing as never, 'F1');
    const layers = new Set<string>();
    for (const view of model.views) {
      for (const primitive of view.primitives) layers.add(primitive.layer);
    }
    assert.ok(layers.has('construction'), 'blinding + pedestal + grid on construction layer');
    assert.ok(layers.has('rebar-top'), 'top mat bars on rebar-top layer');
    assert.ok(layers.has('rebar-starter'), 'starter bars on rebar-starter layer');
    assert.ok(layers.has('concrete') && layers.has('rebar-main'), 'legacy layers unchanged');
  });
});
