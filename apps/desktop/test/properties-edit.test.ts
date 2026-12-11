import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyPropertiesDraft,
  derivedBottomLevelMm,
  readPropertiesDraft,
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
      alongLength: { barDiameterMm: 16, spacingMm: 150 },
      alongWidth: { barDiameterMm: 12, spacingMm: 150 },
    },
    topMat: {
      topMatLowerDirection: 'alongLength',
      alongLength: { barDiameterMm: 12, spacingMm: 150 },
      alongWidth: { barDiameterMm: 12, spacingMm: 150 },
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
    assert.equal(draft['concreteGradeId'], 'C25');
    assert.equal(draft['reinforcement.bottomMat.alongLength.barDiameterMm'], '16');

    draft['planLengthMm'] = '2600';
    draft['concreteGradeId'] = 'C30';
    const built = applyPropertiesDraft(ORIGINAL as never, draft, 'mm');
    assert.ok(built.ok);
    if (!built.ok) return;
    const input = built.input as Record<string, never>;
    assert.equal(input['planLengthMm'], 2600);
    assert.equal(input['concreteGradeId'], 'C30');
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

  it('re-derives bottom level from top level − thickness (form contract §3B)', () => {
    const draft = readPropertiesDraft(ORIGINAL as never, 'mm');
    draft['topLevelMm'] = '-100';
    draft['thicknessMm'] = '450';
    const built = applyPropertiesDraft(ORIGINAL as never, draft, 'mm');
    assert.ok(built.ok);
    if (!built.ok) return;
    assert.equal(built.input['bottomLevelMm'], -550);
    assert.equal(derivedBottomLevelMm(draft, 'mm'), -550);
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

  it('rejects non-numeric values without touching the stored input', () => {
    const draft: PropertiesDraft = readPropertiesDraft(ORIGINAL as never, 'mm');
    draft['planWidthMm'] = 'twelve';
    const built = applyPropertiesDraft(ORIGINAL as never, draft, 'mm');
    assert.ok(!built.ok);
    if (built.ok) return;
    assert.equal(built.fieldPath, 'planWidthMm');
    assert.equal(built.message, 'Enter a valid number.');
  });
});
