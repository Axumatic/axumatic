import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BAR_FAMILIES,
  GL_BRAND_ACCENT,
  GL_CHIP,
  GL_LINE_WEIGHTS_PX,
  GL_MATERIALS,
  GL_SHEET_LAYOUT,
  GL_SHEET_THEMES,
  GRAPHIC_LANGUAGE_VERSION,
  LAYER_GRAPHICS,
  barFamilyColor,
  resolveSheetLayers,
  sheetPalette,
  sheetToneColor,
} from '../src/index.ts';

describe('@axumatic/graphic-language (system-wide 2D vocabulary — Study 01)', () => {
  it('pins the approved family colours and keeps them identical for every render role', () => {
    assert.equal(BAR_FAMILIES['rebar-x'].color, '#DF895E');
    assert.equal(BAR_FAMILIES['rebar-y'].color, '#DFD2C8');
    assert.equal(BAR_FAMILIES['rebar-starter'].color, '#DFD2C8');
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
    // Support marks (column/pedestal) are opaque paper knockouts over the bar
    // grid — their own solid mark, never footing poche or transparent speckle.
    assert.equal(LAYER_GRAPHICS['column-outline'].fill, 'paper');
    // No layer mixes hatch into plan semantics.
    assert.ok(!Object.values(LAYER_GRAPHICS).some((s) => s.fill === 'plan' && s.dashPx));
  });

  it('keeps linework monochrome-readable: chips are white with ink borders and ranked weights', () => {
    assert.equal(GL_CHIP.fill, '#FFFFFF');
    assert.equal(GL_CHIP.stroke, GL_MATERIALS.outline);
    // Reference lines terminate in ink arrowheads (ISO 3766) — the plan's
    // solid dots stay exclusive to steel seen end-on (no leader-dot spec).
    assert.ok(!('dotRadiusMm' in GL_CHIP), 'junction-dot terminator is gone from the language');
    assert.equal(GL_CHIP.leaderArrowMm, 46);
    assert.ok(GL_LINE_WEIGHTS_PX.rebar > GL_LINE_WEIGHTS_PX.outline, 'rebar is the boldest linework');
    assert.ok(GL_LINE_WEIGHTS_PX.outline > GL_LINE_WEIGHTS_PX.construction);
    assert.ok(GL_LINE_WEIGHTS_PX.construction > GL_LINE_WEIGHTS_PX.annotation);
  });

  it('carries a versioned vocabulary for forward extension (3D, new materials)', () => {
    assert.equal(GRAPHIC_LANGUAGE_VERSION, 'axumatic.gl/1');
  });
});

describe('@axumatic/graphic-language sheet themes (both app themes, one brand accent)', () => {
  it('keeps the brand accent identical across themes while paper and ink invert', () => {
    assert.equal(GL_SHEET_THEMES.light.accent, '#DF895E');
    assert.equal(GL_SHEET_THEMES.dark.accent, '#DF895E');
    assert.equal(GL_BRAND_ACCENT, '#DF895E');
    assert.equal(GL_SHEET_THEMES.light.paper, '#F7F6F2');
    assert.equal(GL_SHEET_THEMES.dark.paper, '#17100C');
    assert.notEqual(GL_SHEET_THEMES.light.ink, GL_SHEET_THEMES.dark.ink);
    // Plain-concrete poche is the brand accent in BOTH themes.
    assert.equal(sheetPalette('light').plainConcreteFill, GL_BRAND_ACCENT);
    assert.equal(sheetPalette('dark').plainConcreteFill, GL_BRAND_ACCENT);
  });

  it('resolves bar families through the theme palette (design colours) with one identity per family', () => {
    const light = resolveSheetLayers('light');
    const dark = resolveSheetLayers('dark');
    for (const family of ['rebar-x', 'rebar-y', 'rebar-starter'] as const) {
      // Rule 4 holds within a theme: one family token per render role; the
      // dark-theme token is the canonical family colour.
      assert.equal(dark[family].stroke, BAR_FAMILIES[family].color);
    }
    assert.equal(dark['rebar-x'].stroke, '#DF895E');
    assert.equal(light['rebar-x'].stroke, '#B85F38');
    assert.equal(dark['rebar-y'].stroke, '#DFD2C8');
    assert.equal(light['rebar-y'].stroke, '#2B2724');
    assert.notEqual(light['concrete-plan'].stroke, dark['concrete-plan'].stroke);
    assert.equal(light['concrete-plan'].stroke, GL_SHEET_THEMES.light.ink);
    assert.equal(dark['concrete-plan'].stroke, GL_SHEET_THEMES.dark.ink);
    assert.equal(light.accent.stroke, GL_BRAND_ACCENT);
    assert.equal(dark.accent.stroke, GL_BRAND_ACCENT);
    // Grid axes: centre-line dash-dot, muted per theme.
    assert.ok((light['grid-axis'].dashPx?.length ?? 0) >= 3);
    assert.equal(light['grid-axis'].stroke, GL_SHEET_THEMES.light.inkMuted);
    assert.equal(dark['grid-axis'].stroke, GL_SHEET_THEMES.dark.inkMuted);
    // Plain-concrete fill stays the symbolic 'plain' (renderers map to accent).
    assert.equal(light['plain-concrete'].fill, 'plain');
    assert.equal(dark['plain-concrete'].fill, 'plain');
  });

  it('maps text tones through the palette (ink, muted, accent, onAccent)', () => {
    const palette = sheetPalette('dark');
    assert.equal(sheetToneColor(palette, 'ink'), palette.ink);
    assert.equal(sheetToneColor(palette, 'muted'), palette.inkMuted);
    assert.equal(sheetToneColor(palette, 'accent'), GL_BRAND_ACCENT);
    assert.equal(sheetToneColor(palette, 'onAccent'), palette.onAccent);
    assert.ok(GL_SHEET_LAYOUT.bannerHeightMm > 0 && GL_SHEET_LAYOUT.gridBubbleRadiusMm > 0);
    // Section pills carry accent ink.
    assert.equal(GL_CHIP.inkByFamily.accent, GL_BRAND_ACCENT);
  });
});
