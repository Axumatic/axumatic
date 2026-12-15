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

/**
 * The AXUMATIC brand accent (clay). ONE accent per sheet — used exactly where
 * the reviewed structural-sheet language uses its accent: title underlines,
 * the sheet-number box, section-reference pills, and the plain-concrete poche.
 * IDENTICAL in both themes (brand exactness rule in DESIGN_RULES.md).
 */
export const GL_BRAND_ACCENT = '#DF895E';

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
    color: '#DF895E',
    label: 'X-direction reinforcement (runs parallel to X)',
    monoStroke: '#4A4A4A',
  }),
  'rebar-y': Object.freeze({
    color: '#DFD2C8',
    label: 'Y-direction reinforcement (runs parallel to Y)',
    monoStroke: '#7A7A7A',
  }),
  'rebar-starter': Object.freeze({
    color: '#DFD2C8',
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
  /** The column support outline is its own bright mark (marker tone). */
  column: 2.8,
  outline: 2.0,
  construction: 1.3,
  annotation: 1.1,
});

// ---------------------------------------------------------------------------
// Graphic layers — the render vocabulary. `fill` selects the surface language:
//   'none'        no fill
//   'ink'         solid ink (arrow heads, section-cut markers, accent bars)
//   'plan'        solid concrete fill (plan geometry)
//   'cut'         concrete-cut fill (renderers add the aggregate pattern)
//   'soil'        soil fill (renderers add the hatch pattern)
//   'family'      solid family colour (bar CUT DOTS and starter dots — rule 4)
//   'plain'       solid brand-accent poche (plain / unreinforced concrete in CUT)
//   'paper'       opaque paper knockout (support marks hide what passes under)
// ---------------------------------------------------------------------------

export type GraphicFill = 'none' | 'ink' | 'plan' | 'cut' | 'soil' | 'family' | 'plain' | 'paper';

export type GraphicLayer =
  | 'concrete-plan'
  | 'column-outline'
  | 'concrete-cut'
  | 'plain-concrete'
  | 'soil-cut'
  | 'rebar-x'
  | 'rebar-y'
  | 'rebar-starter'
  | 'grid-axis'
  | 'construction'
  | 'accent'
  | 'annotation';

export interface GraphicLayerStyle {
  readonly stroke: string;
  readonly strokeWidthPx: number;
  readonly dashPx?: readonly number[];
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
  'column-outline': Object.freeze({
    /** Resolved to the theme's `marker` tone (bright structural mark). */
    stroke: GL_MATERIALS.outline,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.column,
    /** Opaque paper knockout over the bar grid — the support reads as its own
     *  solid mark (Study 01), never as footing poche or transparent speckle. */
    fill: 'paper',
    family: null,
  }),
  'concrete-cut': Object.freeze({
    stroke: GL_MATERIALS.outline,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.outline,
    fill: 'cut',
    family: null,
  }),
  'plain-concrete': Object.freeze({
    stroke: GL_MATERIALS.outline,
    strokeWidthPx: GL_LINE_WEIGHTS_PX.outline,
    /** SOLID brand-accent poche — unreinforced ("plain") concrete in CUT. */
    fill: 'plain',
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
    dashPx: [6, 4] as readonly number[],
    fill: 'none',
    family: null,
  }),
  'grid-axis': Object.freeze({
    stroke: '#6E7A87',
    strokeWidthPx: GL_LINE_WEIGHTS_PX.construction,
    /** Centre line: long dash + dot. */
    dashPx: [22, 6, 4, 6] as readonly number[],
    fill: 'none',
    family: null,
  }),
  accent: Object.freeze({
    stroke: GL_BRAND_ACCENT,
    strokeWidthPx: 2.2,
    /** 'ink' = filled with its own stroke colour → solid accent bars/boxes. */
    fill: 'ink',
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
  /** Reference-line arrowhead size at the leader target (ink, ISO 3766). */
  leaderArrowMm: 46,
  /** Per-family chip ink: border + label text. 'accent' = section-reference pills. */
  inkByFamily: Object.freeze({
    'rebar-x': BAR_FAMILIES['rebar-x'].color,
    'rebar-y': BAR_FAMILIES['rebar-y'].color,
    'rebar-starter': BAR_FAMILIES['rebar-starter'].color,
    ink: GL_MATERIALS.outline,
    accent: GL_BRAND_ACCENT,
  } as Readonly<Record<BarFamily | 'ink' | 'accent', string>>),
});

// ---------------------------------------------------------------------------
// Sheet presentation language — the workspace sheet style, brand-adapted from
// the reviewed structural-sheet reference (design-reviews/2d-structural-plan-sample.png):
//   · paper + linework invert with the app theme; ONE accent (brand clay)
//     marks title underlines, the sheet-number box, section pills and the
//     plain-concrete poche — IDENTICAL in both themes.
//   · grid axes are centre lines with end bubbles; bar ends carry family dots;
//     levels carry a triangle marker; the bottom banner carries PROJECT |
//     SHEET | SCALE | sheet number (accent box).
// ---------------------------------------------------------------------------

export type SheetTheme = 'light' | 'dark';

export interface SheetThemePalette {
  readonly paper: string;
  readonly ink: string;
  readonly inkMuted: string;
  readonly accent: string;
  /** Text on accent surfaces (sheet-number box). */
  readonly onAccent: string;
  readonly planConcreteFill: string;
  readonly cutConcreteFill: string;
  readonly cutAggregate: string;
  readonly soilFill: string;
  readonly soilLine: string;
  readonly chipFill: string;
  /** Callout chip label ink (dark on the cream chip). */
  readonly chipText: string;
  /** Chip hairline edge. */
  readonly chipStroke: string;
  /** Plain-concrete poche — SOLID accent in both themes. */
  readonly plainConcreteFill: string;
  /** Main-family steel (runs along X) — brand clay. */
  readonly rebarX: string;
  /** Distribution-family steel (runs along Y) — high-contrast against paper. */
  readonly rebarY: string;
  /** Starter bars / dowels. */
  readonly rebarStarter: string;
  /** Bright structural marks (column outline, UI sheet title). */
  readonly marker: string;
}

export const GL_SHEET_THEMES: Readonly<Record<SheetTheme, SheetThemePalette>> = Object.freeze({
  light: Object.freeze({
    paper: '#F7F6F2',
    ink: '#2B2724',
    inkMuted: '#6E675F',
    accent: GL_BRAND_ACCENT,
    onAccent: '#FFFFFF',
    planConcreteFill: 'url(#gl-aggregate-plan)',
    cutConcreteFill: '#EAE3D9',
    cutAggregate: '#8A8178',
    soilFill: '#F6E7C8',
    soilLine: '#C9A86B',
    chipFill: '#FFFFFF',
    chipText: '#2B2724',
    chipStroke: '#D8D3CC',
    plainConcreteFill: GL_BRAND_ACCENT,
    rebarX: '#B85F38',
    rebarY: '#2B2724',
    rebarStarter: '#2B2724',
    marker: '#1E2126',
  }),
  dark: Object.freeze({
    paper: '#17100C',
    ink: '#DFD2C8',
    inkMuted: '#9E8C7E',
    accent: GL_BRAND_ACCENT,
    onAccent: '#FFFFFF',
    planConcreteFill: 'url(#gl-aggregate-plan)',
    cutConcreteFill: '#241C16',
    cutAggregate: '#9E9087',
    soilFill: '#2A2519',
    soilLine: '#D9C08A',
    chipFill: '#F6EFE9',
    chipText: '#47413E',
    chipStroke: '#EDE3DB',
    plainConcreteFill: GL_BRAND_ACCENT,
    rebarX: '#DF895E',
    rebarY: '#DFD2C8',
    rebarStarter: '#DFD2C8',
    marker: '#FFFFFF',
  }),
});

export function sheetPalette(theme: SheetTheme): SheetThemePalette {
  return GL_SHEET_THEMES[theme];
}

/**
 * Theme-resolved layer styles. Bar families NEVER change with the theme
 * (rule 4: identical colour in every render role); material and annotation
 * strokes follow the theme's ink. Fill values stay symbolic ('plan', 'cut',
 * 'plain', …) — renderers map them through `sheetPalette`.
 */
export function resolveSheetLayers(
  theme: SheetTheme,
): Readonly<Record<GraphicLayer, GraphicLayerStyle>> {
  const palette = sheetPalette(theme);
  const strokeFor = (layer: GraphicLayer): string => {
    const style = LAYER_GRAPHICS[layer];
    if (layer === 'column-outline') return palette.marker;
    if (style.family === 'rebar-x') return palette.rebarX;
    if (style.family === 'rebar-y') return palette.rebarY;
    if (style.family === 'rebar-starter') return palette.rebarStarter;
    if (style.family) return palette.ink;
    if (layer === 'accent') return palette.accent;
    if (layer === 'construction' || layer === 'grid-axis') return palette.inkMuted;
    return palette.ink;
  };
  const resolved: Record<GraphicLayer, GraphicLayerStyle> = {} as Record<GraphicLayer, GraphicLayerStyle>;
  for (const layer of Object.keys(LAYER_GRAPHICS) as GraphicLayer[]) {
    resolved[layer] = Object.freeze({ ...LAYER_GRAPHICS[layer], stroke: strokeFor(layer) });
  }
  return Object.freeze(resolved);
}

/** Text tones a SheetText may request; renderers resolve via `sheetPalette`. */
export type SheetTextTone = 'ink' | 'muted' | 'accent' | 'onAccent';

export function sheetToneColor(palette: SheetThemePalette, tone: SheetTextTone): string {
  switch (tone) {
    case 'muted':
      return palette.inkMuted;
    case 'accent':
      return palette.accent;
    case 'onAccent':
      return palette.onAccent;
    default:
      return palette.ink;
  }
}

/** Sheet furniture metrics (millimetres in the view frame). */
export const GL_SHEET_LAYOUT = Object.freeze({
  /** Outer frame margin around content + furniture. */
  frameMarginMm: 360,
  titleHeightMm: 190,
  titleGapMm: 620,
  underlineThicknessMm: 34,
  subtitleHeightMm: 115,
  subtitleGapMm: 240,
  topBandMm: 1500,
  bannerGapMm: 780,
  bannerHeightMm: 520,
  bannerTextHeightMm: 115,
  bannerCellPadMm: 180,
  codeBoxWidthMm: 1500,
  gridBubbleRadiusMm: 115,
  gridBubbleTextHeightMm: 130,
  levelMarkerSizeMm: 95,
  /** Radius of the family-coloured dot at each bar end in plan. */
  barEndDotMinRadiusMm: 22,
});
