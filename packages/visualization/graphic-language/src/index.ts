/**
 * AXUMATIC 2D Structural Graphic Language — the system-wide source of truth
 * ("Study 01" design, reviewed and approved).
 *
 * Governing rules (encoded here, enforced by every renderer):
 *   1. PLAN = outlines + object geometry + rebar lines. Concrete in plan is a
 *      SOLID fill — never hatched.
 *   2. HATCH = cut materials only (sections/cuts): concrete cut = sparse
 *      aggregate marks; soil cut = light diagonal hatch; steel sections = hatch.
 *   3. Colour supports identification; linework and symbols must remain
 *      readable in monochrome (chips are white with ink borders; families are
 *      separated by luminance as well as hue).
 *   4. BAR COLOURS ARE IDENTICAL IN EVERY VIEW — CUT DOTS INCLUDED. A bar
 *      family keeps one colour across plan, section and any future view (3D).
 *
 * This package is intentionally dependency-free and pure-data so the 2D
 * viewers, the desktop renderer, the deliverable exporters and (later) the 3D
 * scene all draw from one vocabulary. New materials / element families are
 * ADDED to the registries below — existing entries never change meaning.
 */

export const GRAPHIC_LANGUAGE_VERSION = 'axumatic.gl/1';

// ---------------------------------------------------------------------------
// Bar families — role-based colour identity (rule 4).
// ---------------------------------------------------------------------------

export type BarFamily = 'rebar-x' | 'rebar-y' | 'rebar-starter';

export interface BarFamilyGraphics {
  readonly color: string;
  readonly label: string;
  /** Luma-safe monochrome fallback stroke (for print / monochrome exports). */
  readonly monoStroke: string;
}

export const BAR_FAMILIES: Readonly<Record<BarFamily, BarFamilyGraphics>> = Object.freeze({
  'rebar-x': Object.freeze({
    color: '#F97316',
    label: 'X-direction reinforcement (runs parallel to X)',
    monoStroke: '#4A4A4A',
  }),
  'rebar-y': Object.freeze({
    color: '#2563EB',
    label: 'Y-direction reinforcement (runs parallel to Y)',
    monoStroke: '#7A7A7A',
  }),
  'rebar-starter': Object.freeze({
    color: '#B98415',
    label: 'Starter bars / column dowels',
    monoStroke: '#2E2E2E',
  }),
});

export function barFamilyColor(family: BarFamily): string {
  return BAR_FAMILIES[family].color;
}

// ---------------------------------------------------------------------------
// Materials & fills.
// ---------------------------------------------------------------------------

export const GL_MATERIALS = Object.freeze({
  /** Concrete in PLAN — solid fill, no hatch (rule 1). */
  planConcreteFill: '#D9DCDE',
  /** Concrete in CUT — base fill; sparse aggregate marks sit on top (rule 2). */
  cutConcreteFill: '#DEE1E3',
  cutAggregate: '#5A6470',
  /** Soil in CUT — light hatch (rule 2). */
  soilFill: '#F6E7C8',
  soilLine: '#C9A86B',
  /** Paper / chip surfaces. */
  chipFill: '#FFFFFF',
  outline: '#1F2A37',
});

// ---------------------------------------------------------------------------
// Line weights (pixels, non-scaling: identical at every zoom level).
// ---------------------------------------------------------------------------

export const GL_LINE_WEIGHTS_PX = Object.freeze({
  /** Reinforcement is the most prominent linework on the sheet. */
  rebar: 2.4,
  outline: 2.0,
  construction: 1.3,
  annotation: 1.1,
});

// ---------------------------------------------------------------------------
// Graphic layers — the render vocabulary. `fill` selects the surface language:
//   'none'        no fill
//   'ink'         solid ink (arrow heads, section-cut markers)
//   'plan'        solid concrete fill (plan geometry)
//   'cut'         concrete-cut fill (renderers add the aggregate pattern)
//   'soil'        soil fill (renderers add the hatch pattern)
//   'family'      solid family colour (bar CUT DOTS and starter dots — rule 4)
// ---------------------------------------------------------------------------

export type GraphicFill = 'none' | 'ink' | 'plan' | 'cut' | 'soil' | 'family';

export type GraphicLayer =
  | 'concrete-plan'
  | 'concrete-cut'
  | 'soil-cut'
  | 'rebar-x'
  | 'rebar-y'
  | 'rebar-starter'
  | 'construction'
  | 'annotation';

export interface GraphicLayerStyle {
  readonly stroke: string;
  readonly strokeWidthPx: number;
  readonly dashPx?: readonly [number, number];
  readonly fill: GraphicFill;
  /** Family identity for 'family' fills and chip styling; null for materials. */
  readonly family: BarFamily | null;
}

export const LAYER_GRAPHICS: Readonly<Record<GraphicLayer, GraphicLayerStyle>> = Object.freeze({
  'concrete-plan': Object.freeze({
    stroke: GL_MATERIALS.outline,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.outline,
    fill: 'plan',
    family: null,
  }),
  'concrete-cut': Object.freeze({
    stroke: GL_MATERIALS.outline,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.outline,
    fill: 'cut',
    family: null,
  }),
  'soil-cut': Object.freeze({
    stroke: GL_MATERIALS.outline,
    strokeWidthPx: 1,
    fill: 'soil',
    family: null,
  }),
  'rebar-x': Object.freeze({
    stroke: BAR_FAMILIES['rebar-x'].color,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.rebar,
    fill: 'family',
    family: 'rebar-x',
  }),
  'rebar-y': Object.freeze({
    stroke: BAR_FAMILIES['rebar-y'].color,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.rebar,
    fill: 'family',
    family: 'rebar-y',
  }),
  'rebar-starter': Object.freeze({
    stroke: BAR_FAMILIES['rebar-starter'].color,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.rebar,
    fill: 'family',
    family: 'rebar-starter',
  }),
  construction: Object.freeze({
    stroke: '#9A8F84',
    strokeWidthPx: GL_LINE_WEIGHTS_PX.construction,
    dashPx: [6, 4] as readonly [number, number],
    fill: 'none',
    family: null,
  }),
  annotation: Object.freeze({
    stroke: GL_MATERIALS.outline,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.annotation,
    fill: 'ink',
    family: null,
  }),
});

// ---------------------------------------------------------------------------
// Callout chips (rounded label + leader line + junction dot).
// ---------------------------------------------------------------------------

export const GL_CHIP = Object.freeze({
  fill: GL_MATERIALS.chipFill,
  stroke: GL_MATERIALS.outline,
  strokeWidthPx: 1.4,
  /** Chip text height as a fraction of the callout height (see SheetCallout). */
  textHeightRatio: 0.72,
  padXMm: 34,
  padYMm: 22,
  radiusMm: 34,
  /** Junction dot radius at the leader target. */
  dotRadiusMm: 22,
  /** Per-family chip ink: border + label text. */
  inkByFamily: Object.freeze({
    'rebar-x': BAR_FAMILIES['rebar-x'].color,
    'rebar-y': BAR_FAMILIES['rebar-y'].color,
    'rebar-starter': BAR_FAMILIES['rebar-starter'].color,
    ink: GL_MATERIALS.outline,
  } as Readonly<Record<BarFamily | 'ink', string>>),
});
