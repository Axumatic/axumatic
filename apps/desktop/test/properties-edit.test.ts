import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyPropertiesDraft,
  bottomBarFieldPaths,
  EDITABLE_PROPERTIES_FIELDS,
  hasDifferentXYBottomRebar,
  hasRectangularPlan,
  readPropertiesDraft,
  setSharedDraftValues,
  PRESERVED_PROPERTIES_PATHS,
  COVER_FIELD_PATHS,
  PLAN_SIZE_FIELD_PATHS,
  type PropertiesDraft,
} from '../src/renderer/src/properties-edit.ts';

const ORIGINAL = {
  footingMark: 'F1',
  description: 'Office footing',
  gridReference: 'A/1',
  planLengthMm: 2400,
  planWidthMm: 1800,
  thicknessMm: 400,
  topLevelMm: -150,
  bottomLevelMm: -550,
  orientationDeg: 0,
  concreteGradeId: 'C25',
  steelGradeId: 'B500BWR',
  innerMandrelDiameterMm: 64,
  column: { lengthMm: 400, widthMm: 400, positionXmm: 0, positionYmm: 0, pedestalHeightMm: 300 },
  reinforcement: {
    coverBottomMm: 50,
    coverTopMm: 50,
    coverSideMm: 50,
    bottomMatLowerDirection: 'alongLength',
    bottomMat: {
      alongLength: { barDiameterMm: 16, spacingMm: 150, barShape: 'straight' },
      alongWidth: { barDiameterMm: 12, spacingMm: 150, barShape: 'straight' },
    },
    topMat: {
      topMatLowerDirection: 'alongLength',
      alongLength: { barDiameterMm: 12, spacingMm: 150, barShape: 'straight' },
      alongWidth: { barDiameterMm: 12, spacingMm: 150, barShape: 'straight' },
    },
  },
  starterBars: {
    barDiameterMm: 16,
    quantity: 8,
    arrangement: 'rectangular-ring',
    shape: 'straight',
    ringOffsetFromColumnFaceMm: 40,
    projectionAboveTopMm: 400,
    embedmentBelowBottomMm: 300,
  },
  constructionDetails: { blindingThicknessMm: 50, blindingExtensionMm: 100, groundLevelMm: -300 },
};

describe('properties inspector editing (ENG-002: unedited values preserved)', () => {
  it('reads editable fields as display strings and merges edits back into the full input', () => {
    const draft = readPropertiesDraft(ORIGINAL as never, 'mm');
    assert.equal(draft['planLengthMm'], '2400');
    assert.equal(draft['concreteGradeId'], undefined);
    assert.equal(draft['reinforcement.bottomMat.alongLength.barDiameterMm'], '16');

    draft['planLengthMm'] = '2600';
    const built = applyPropertiesDraft(ORIGINAL as never, draft, 'mm');
    assert.ok(built.ok);
    if (!built.ok) return;
    const input = built.input as Record<string, never>;
    assert.equal(input['planLengthMm'], 2600);
    assert.equal(input['concreteGradeId'], 'C25');
    // Unedited fields and unlisted sections survive byte-for-byte.
    assert.equal(input['planWidthMm'], 1800);
    assert.equal(
      input['reinforcement']?.['bottomMat']?.['alongLength']?.['barDiameterMm'],
      16,
      'numeric-backed select values stay numbers',
    );
    assert.deepEqual(input['starterBars'], ORIGINAL.starterBars);
    assert.deepEqual(input['constructionDetails'], ORIGINAL.constructionDetails);
    assert.deepEqual(input['reinforcement']?.['topMat'], ORIGINAL.reinforcement.topMat);
    assert.equal(input['footingMark'], 'F1');
  });

  it('re-derives bottom level from preserved top level and current thickness (form contract §3B)', () => {
    const draft = readPropertiesDraft(ORIGINAL as never, 'mm');
    draft['topLevelMm'] = '-100';
    draft['thicknessMm'] = '450';
    const built = applyPropertiesDraft(ORIGINAL as never, draft, 'mm');
    assert.ok(built.ok);
    if (!built.ok) return;
    assert.equal(built.input['topLevelMm'], -150, 'hidden TOF edits are ignored');
    assert.equal(built.input['bottomLevelMm'], -600);
  });

  it('converts display units back to stored millimetres exactly', () => {
    const draftM = readPropertiesDraft(ORIGINAL as never, 'm');
    assert.equal(draftM['planLengthMm'], '2.400');
    draftM['planLengthMm'] = '2.650';
    const built = applyPropertiesDraft(ORIGINAL as never, draftM, 'm');
    assert.ok(built.ok);
    if (!built.ok) return;
    assert.equal(built.input['planLengthMm'], 2650);

    const draftCm = readPropertiesDraft(ORIGINAL as never, 'cm');
    draftCm['thicknessMm'] = '45.5';
    const builtCm = applyPropertiesDraft(ORIGINAL as never, draftCm, 'cm');
    assert.ok(builtCm.ok);
    if (!builtCm.ok) return;
    assert.equal(builtCm.input['thicknessMm'], 455);
  });

  it('preserves hidden independent inputs exactly in every display unit, even with hostile draft keys', () => {
    const precise = structuredClone(ORIGINAL) as Record<string, any>;
    precise['topLevelMm'] = -150.1254;
    precise['bottomLevelMm'] = 999; // Deliberately stale: Apply must derive it again.
    precise['concreteGradeId'] = 'C30';
    precise['steelGradeId'] = 'B500B';
    precise['innerMandrelDiameterMm'] = 80;
    precise['reinforcement']['coverBottomMm'] = 50.123456;
    precise['reinforcement']['coverTopMm'] = 40.654321;
    precise['reinforcement']['coverSideMm'] = 30.987654;

    const editablePaths = EDITABLE_PROPERTIES_FIELDS.map((field) => field.path);
    for (const path of PRESERVED_PROPERTIES_PATHS) {
      assert.equal(editablePaths.includes(path), false, `${path} is not inspector-editable`);
    }

    for (const unit of ['mm', 'cm', 'm'] as const) {
      const draft = readPropertiesDraft(precise as never, unit);
      for (const path of PRESERVED_PROPERTIES_PATHS) {
        assert.equal(path in draft, false, `${path} is not read into the ${unit} draft`);
        draft[path] = '999999';
      }
      draft['bottomLevelMm'] = '123';
      draft['thicknessMm'] = unit === 'mm' ? '450.25' : unit === 'cm' ? '45.025' : '0.45025';

      const built = applyPropertiesDraft(precise as never, draft, unit);
      assert.ok(built.ok, `${unit} Apply succeeds`);
      if (!built.ok) return;
      const input = built.input as Record<string, any>;
      assert.equal(input['concreteGradeId'], 'C30', unit);
      assert.equal(input['steelGradeId'], 'B500B', unit);
      assert.equal(input['topLevelMm'], -150.1254, unit);
      assert.equal(input['innerMandrelDiameterMm'], 80, unit);
      assert.equal(input['reinforcement']['coverBottomMm'], 50.123456, unit);
      assert.equal(input['reinforcement']['coverTopMm'], 40.654321, unit);
      assert.equal(input['reinforcement']['coverSideMm'], 30.987654, unit);
      assert.equal(input['thicknessMm'], 450.25, unit);
      assert.equal(input['bottomLevelMm'], -600.375, `${unit}: BOF uses preserved TOF − current thickness`);
    }
  });

  it('rejects non-numeric values without touching the stored input', () => {
    const draft: PropertiesDraft = readPropertiesDraft(ORIGINAL as never, 'mm');
    draft['planWidthMm'] = 'twelve';
    const built = applyPropertiesDraft(ORIGINAL as never, draft, 'mm');
    assert.ok(!built.ok);
    if (built.ok) return;
    assert.equal(built.fieldPath, 'planWidthMm');
    assert.equal(built.message, 'Enter a valid number.');
  });

  it('manages bar shapes end to end: u-bar with leg applies, straight drops the leg key', () => {
    const draft = readPropertiesDraft(ORIGINAL as never, 'mm');
    assert.equal(draft['reinforcement.bottomMat.alongLength.barShape'], 'straight');
    draft['reinforcement.bottomMat.alongLength.barShape'] = 'u-bar';
    draft['reinforcement.bottomMat.alongLength.hookHeightMm'] = '150';
    const built = applyPropertiesDraft(ORIGINAL as never, draft, 'mm');
    assert.ok(built.ok);
    if (!built.ok) return;
    const length = built.input['reinforcement'] as Record<string, any>;
    assert.equal(length['bottomMat']['alongLength']['barShape'], 'u-bar');
    assert.equal(length['bottomMat']['alongLength']['hookHeightMm'], 150);

    // Switching back to straight removes the end-leg key exactly like the form.
    const back = readPropertiesDraft(built.input as never, 'mm');
    assert.equal(back['reinforcement.bottomMat.alongLength.hookHeightMm'], '150');
    back['reinforcement.bottomMat.alongLength.barShape'] = 'straight';
    const straight = applyPropertiesDraft(built.input as never, back, 'mm');
    assert.ok(straight.ok);
    if (!straight.ok) return;
    const straightLength = (straight.input['reinforcement'] as Record<string, any>)['bottomMat']['alongLength'];
    assert.equal(straightLength['barShape'], 'straight');
    assert.equal('hookHeightMm' in straightLength, false, 'straight bars carry no end-leg height');
  });

  it('derives legacy shapes from the stored leg height and never fabricates optional sections', () => {
    // Legacy record: barShape keys predate the schema; hook height carries the signal.
    const legacy = structuredClone(ORIGINAL) as Record<string, any>;
    delete legacy['reinforcement']['bottomMat']['alongLength']['barShape'];
    delete legacy['reinforcement']['bottomMat']['alongWidth']['barShape'];
    legacy['reinforcement']['bottomMat']['alongLength']['hookHeightMm'] = 150;

    const draft = readPropertiesDraft(legacy as never, 'mm');
    assert.equal(draft['reinforcement.bottomMat.alongLength.barShape'], 'u-bar');
    assert.equal(draft['reinforcement.bottomMat.alongWidth.barShape'], 'straight');

    // A record with NO top mat and NO starter bars never gains those sections.
    const minimal = structuredClone(ORIGINAL) as Record<string, any>;
    delete minimal['reinforcement']['topMat'];
    delete minimal['starterBars'];
    const minimalDraft = readPropertiesDraft(minimal as never, 'mm');
    assert.ok(!('reinforcement.topMat.alongLength.barShape' in minimalDraft));
    assert.ok(!('starterBars.shape' in minimalDraft));
    const untouched = readPropertiesDraft(minimal as never, 'mm');
    const built = applyPropertiesDraft(minimal as never, untouched, 'mm');
    assert.ok(built.ok);
    if (!built.ok) return;
    assert.ok(!('topMat' in (built.input['reinforcement'] as Record<string, any>)));
    assert.ok(!('starterBars' in built.input));

    // Starter shape edits round-trip; straight drops the bottom-hook key.
    const starterDraft = readPropertiesDraft(ORIGINAL as never, 'mm');
    assert.equal(starterDraft['starterBars.shape'], 'straight');
    starterDraft['starterBars.shape'] = 'bent-90-bottom';
    starterDraft['starterBars.bottomHookLengthMm'] = '200';
    const bent = applyPropertiesDraft(ORIGINAL as never, starterDraft, 'mm');
    assert.ok(bent.ok);
    if (!bent.ok) return;
    const starters = bent.input['starterBars'] as Record<string, any>;
    assert.equal(starters['shape'], 'bent-90-bottom');
    assert.equal(starters['bottomHookLengthMm'], 200);

    const straightStarter = readPropertiesDraft(bent.input as never, 'mm');
    straightStarter['starterBars.shape'] = 'straight';
    const dropped = applyPropertiesDraft(bent.input as never, straightStarter, 'mm');
    assert.ok(dropped.ok);
    if (!dropped.ok) return;
    const droppedStarters = dropped.input['starterBars'] as Record<string, any>;
    assert.equal('bottomHookLengthMm' in droppedStarters, false);
  });
});

describe('shared form fields (simplification rules: shared applies to both, separate stays independent, switching never deletes)', () => {
  it('writes every shared path in one edit and leaves every other value untouched (rule 3)', () => {
    const draft: PropertiesDraft = {
      'planLengthMm': '2400',
      'planWidthMm': '1800',
      'thicknessMm': '400',
      'reinforcement.coverBottomMm': '50',
      'reinforcement.coverTopMm': '40',
      'reinforcement.coverSideMm': '30',
      'reinforcement.bottomMat.alongLength.barDiameterMm': '16',
      'reinforcement.bottomMat.alongWidth.barDiameterMm': '12',
    };
    const covered = setSharedDraftValues(draft, COVER_FIELD_PATHS, '75');
    assert.equal(covered['reinforcement.coverBottomMm'], '75');
    assert.equal(covered['reinforcement.coverTopMm'], '75');
    assert.equal(covered['reinforcement.coverSideMm'], '75');
    // every non-shared value survives exactly
    assert.equal(covered['planLengthMm'], '2400');
    assert.equal(covered['thicknessMm'], '400');
    assert.equal(covered['reinforcement.bottomMat.alongLength.barDiameterMm'], '16');
    // and the original draft is not mutated
    assert.equal(draft['reinforcement.coverTopMm'], '40');
  });

  it('shared diameter/spacing edits apply to both directions (rules 1 + 2)', () => {
    const draft = readPropertiesDraft(ORIGINAL, 'mm');
    assert.equal(hasDifferentXYBottomRebar(draft), true); // fixture is Ø16 / Ø12
    const shared = setSharedDraftValues(draft, bottomBarFieldPaths('barDiameterMm'), '25');
    const spaced = setSharedDraftValues(shared, bottomBarFieldPaths('spacingMm'), '200');
    assert.equal(spaced['reinforcement.bottomMat.alongLength.barDiameterMm'], '25');
    assert.equal(spaced['reinforcement.bottomMat.alongWidth.barDiameterMm'], '25');
    assert.equal(spaced['reinforcement.bottomMat.alongLength.spacingMm'], '200');
    assert.equal(spaced['reinforcement.bottomMat.alongWidth.spacingMm'], '200');
    assert.equal(hasDifferentXYBottomRebar(spaced), false);
    // the merged result carries the same values the engine reads (rule 4)
    const built = applyPropertiesDraft(ORIGINAL, spaced, 'mm');
    assert.equal(built.ok, true);
    if (built.ok) {
      const reinf = built.input['reinforcement'] as Record<string, unknown>;
      const bottom = reinf['bottomMat'] as Record<string, Record<string, unknown>>;
      assert.equal(bottom['alongLength']!['barDiameterMm'], 25);
      assert.equal(bottom['alongWidth']!['barDiameterMm'], 25);
      assert.equal(bottom['alongLength']!['spacingMm'], 200);
      assert.equal(bottom['alongWidth']!['spacingMm'], 200);
    }
  });

  it('detects rectangular plans and per-direction reinforcement from stored values', () => {
    const draft = readPropertiesDraft(ORIGINAL, 'mm');
    assert.equal(hasRectangularPlan(draft), true); // 2400 x 1800
    assert.equal(hasDifferentXYBottomRebar(draft), true);
    const square = setSharedDraftValues(draft, PLAN_SIZE_FIELD_PATHS, '2400');
    assert.equal(hasRectangularPlan(square), false);
    // equal diameters + equal spacings read as shared
    const sameDia = setSharedDraftValues(draft, bottomBarFieldPaths('barDiameterMm'), '20');
    assert.equal(hasDifferentXYBottomRebar(sameDia), false);
    // a differing spacing alone flips the X/Y mode even when diameters match
    const ySpacingOnly = setSharedDraftValues(sameDia, [bottomBarFieldPaths('spacingMm')[1]!], '175');
    assert.equal(hasDifferentXYBottomRebar(ySpacingOnly), true);
    const sameAll = setSharedDraftValues(ySpacingOnly, bottomBarFieldPaths('spacingMm'), '150');
    assert.equal(hasDifferentXYBottomRebar(sameAll), false);
  });

  it('keeps the shared cover helper for the creation form but ignores cover keys in an inspector draft', () => {
    const draft = readPropertiesDraft(ORIGINAL, 'mm');
    const covered = setSharedDraftValues(draft, COVER_FIELD_PATHS, '60');
    assert.equal(covered['reinforcement.coverBottomMm'], '60');
    assert.equal(covered['reinforcement.coverTopMm'], '60');
    assert.equal(covered['reinforcement.coverSideMm'], '60');

    const built = applyPropertiesDraft(ORIGINAL, covered, 'mm');
    assert.equal(built.ok, true);
    if (built.ok) {
      const reinf = built.input['reinforcement'] as Record<string, unknown>;
      assert.equal(reinf['coverBottomMm'], 50);
      assert.equal(reinf['coverTopMm'], 50);
      assert.equal(reinf['coverSideMm'], 50);
    }
  });
});
