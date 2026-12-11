import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BAR_FAMILIES,
  GL_CHIP,
  GL_LINE_WEIGHTS_PX,
  GL_MATERIALS,
  GRAPHIC_LANGUAGE_VERSION,
  LAYER_GRAPHICS,
  barFamilyColor,
} from '../src/index.ts';

describe('@axumatic/graphic-language (system-wide 2D vocabulary — Study 01)', () => {
  it('pins the approved family colours and keeps them identical for every render role', () => {
    assert.equal(BAR_FAMILIES['rebar-x'].color, '#F97316');
    assert.equal(BAR_FAMILIES['rebar-y'].color, '#2563EB');
    assert.equal(BAR_FAMILIES['rebar-starter'].color, '#B98415');
    // Rule 4: cut dots use the same family colour — layers carry `family` so
    // every renderer fills dots from the identical token.
    for (const layer of ['rebar-x', 'rebar-y', 'rebar-starter'] as const) {
      const style = LAYER_GRAPHICS[layer];
      assert.equal(style.fill, 'family');
      assert.equal(style.stroke, barFamilyColor(style.family!));
    }
  });

  it('encodes the plan/hatch split: plan concrete is solid fill, hatch exists only as cut fills', () => {
    assert.equal(GL_MATERIALS.planConcreteFill, '#D9DCDE');
    assert.equal(LAYER_GRAPHICS['concrete-plan'].fill, 'plan');
    assert.equal(LAYER_GRAPHICS['concrete-cut'].fill, 'cut');
    assert.equal(LAYER_GRAPHICS['soil-cut'].fill, 'soil');
    // No layer mixes hatch into plan semantics.
    assert.ok(!Object.values(LAYER_GRAPHICS).some((s) => s.fill === 'plan' && s.dashPx));
  });

  it('keeps linework monochrome-readable: chips are white with ink borders and ranked weights', () => {
    assert.equal(GL_CHIP.fill, '#FFFFFF');
    assert.equal(GL_CHIP.stroke, GL_MATERIALS.outline);
    assert.ok(GL_LINE_WEIGHTS_PX.rebar > GL_LINE_WEIGHTS_PX.outline, 'rebar is the boldest linework');
    assert.ok(GL_LINE_WEIGHTS_PX.outline > GL_LINE_WEIGHTS_PX.construction);
    assert.ok(GL_LINE_WEIGHTS_PX.construction > GL_LINE_WEIGHTS_PX.annotation);
  });

  it('carries a versioned vocabulary for forward extension (3D, new materials)', () => {
    assert.equal(GRAPHIC_LANGUAGE_VERSION, 'axumatic.gl/1');
  });
});
