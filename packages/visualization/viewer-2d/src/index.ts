/**
 * 2D CAD Sheet Viewer adapter (`@axumatic/viewer-2d`, `ADR-0003`).
 * Wraps `dxf-render` (`1.7.2`, `MIT`) + `three` (`0.187.0`, `MIT`) for parsing DXF sheets,
 * indexing entities/layers for selection & picking, and building Three.js 2D scene graphs.
 *
 * The footing sheet view model renders the AXUMATIC 2D Structural Graphic
 * Language (`@axumatic/graphic-language`, "Study 01"): plan = outlines + solid
 * fills + continuous family-coloured rebar lines; hatch only in cuts; chips
 * with leaders + junction dots; bar colours identical in every view — cut
 * dots included.
 */

import {
  buildEntityIndex,
  buildPickingIndex,
  collectDXFStatistics,
  createThreeObjectsFromDXF,
  parseDxf,
  type CreateDXFSceneOptions,
  type DxfData,
  type DxfStatistics,
  type PickingIndex,
} from 'dxf-render';
import {
  BAR_FAMILIES,
  GL_CHIP,
  GL_SHEET_LAYOUT,
  GRAPHIC_LANGUAGE_VERSION,
  LAYER_GRAPHICS,
  barFamilyColor,
  type BarFamily,
  type GraphicLayer,
  type SheetTextTone,
} from '@axumatic/graphic-language';

export {
  BAR_FAMILIES,
  GL_CHIP,
  GRAPHIC_LANGUAGE_VERSION,
  LAYER_GRAPHICS,
  barFamilyColor,
  type BarFamily,
  type GraphicLayer,
};

export interface ParsedCadSheet2D {
  readonly dxf: DxfData;
  readonly statistics: DxfStatistics;
  readonly entityCount: number;
  readonly layerNames: readonly string[];
  readonly pickingIndex: PickingIndex;
}

export function parseStructuralDxfSheet(
  dxfText: string,
  fileName: string = 'sheet.dxf',
): ParsedCadSheet2D {
  const dxf = parseDxf(dxfText);
  // TextEncoder is browser- and Node-safe (viewers must not require Node builtins).
  const statistics = collectDXFStatistics(dxf, fileName, new TextEncoder().encode(dxfText).length);
  const entityIndex = buildEntityIndex(dxf);
  const pickingIndex = buildPickingIndex(dxf);
  const layerRecord = dxf.tables?.layer?.layers ?? {};
  const layerNames = Object.keys(layerRecord).sort();

  return Object.freeze({
    dxf,
    statistics,
    entityCount: entityIndex.size,
    layerNames: Object.freeze(layerNames),
    pickingIndex,
  });
}

export { createThreeObjectsFromDXF, type CreateDXFSceneOptions, type DxfData, type DxfStatistics };

// ============================================================================
// ISOLATED-FOOTING SHEET VIEW MODEL (graphic language "Study 01"). Pure
// payload -> view-model transform with LOCAL structural types pinning
// `axumatic.isolated-footing.drawing-2d/v1` (keep in sync with the module
// payload schema and the exchange-* deliverable pins). Coordinates are
// millimetres in the payload's view frame: plan X right / Y up, sections U
// right / Z up from the footing bottom face. Renderers own the Y flip into
// screen space; colours and fills come from `@axumatic/graphic-language`.
// ============================================================================

export type SheetLayer = GraphicLayer;

export interface SheetPolyline {
  readonly kind: 'polyline';
  readonly layer: SheetLayer;
  readonly pointsMm: readonly (readonly [number, number])[];
  readonly closed: boolean;
}

export interface SheetCircle {
  readonly kind: 'circle';
  readonly layer: SheetLayer;
  readonly centerMm: readonly [number, number];
  readonly radiusMm: number;
  /** Outline-only circle (grid bubbles) — renderers stroke it without fill. */
  readonly hollow?: boolean;
}

export interface SheetText {
  readonly kind: 'text';
  readonly layer: 'annotation';
  readonly positionMm: readonly [number, number];
  readonly text: string;
  readonly heightMm: number;
  /** Horizontal anchor of the text run at `positionMm` (default `start`). */
  readonly textAnchor?: 'start' | 'middle' | 'end';
  /** Rotation in the model frame (degrees, counter-clockwise positive; e.g. 90 = vertical, reads bottom-to-top). */
  readonly rotationDeg?: number;
  readonly bold?: boolean;
  /** Ink tone (default 'ink'); renderers resolve via the theme palette. */
  readonly tone?: SheetTextTone;
}

/** Callout chip: rounded label + leader line to `targetMm` + junction dot. */
export interface SheetCallout {
  readonly kind: 'callout';
  readonly layer: 'annotation';
  readonly chipAt: readonly [number, number];
  readonly targetMm: readonly [number, number];
  readonly label: string;
  readonly heightMm: number;
  readonly family: BarFamily | 'ink' | 'accent';
  /**
   * Routed reference-line path from the chip edge to the target (ISO 3766
   * reference line: never strikes another annotation box; kinked at most twice
   * around obstacles). Absent = straight chipAt→target line. The terminator is
   * an ink arrowhead at the target — the plan's solid dots stay exclusive to
   * steel seen end-on.
   */
  readonly leaderPathMm?: readonly (readonly [number, number])[];
}

export type SheetPrimitive = SheetPolyline | SheetCircle | SheetText | SheetCallout;

export interface Sheet2DView {
  /** `PLAN`, `SECTION A-A`, `SECTION B-B`, … */
  readonly id: string;
  readonly title: string;
  /** Scale line shown with the view title (e.g. `SCALE 1:50`). */
  readonly scaleText: string;
  /** Materials line shown with the view title (grades + standard). */
  readonly materialsLabel: string;
  readonly viewBoxMm: {
    readonly minX: number;
    readonly minY: number;
    readonly width: number;
    readonly height: number;
  };
  readonly primitives: readonly SheetPrimitive[];
}

export interface FootingSheetViewModel {
  readonly schema: 'axumatic.isolated-footing.drawing-2d/v1';
  readonly elementMark: string;
  readonly graphicLanguage: string;
  readonly views: readonly Sheet2DView[];
  readonly notes: readonly string[];
}

/** Sheet presentation context (view titles). Unknown values stay blank — never invented. */
export interface FootingSheetOptions {
  /** Plot scale label shown with each view title (default `1:50`). */
  readonly sheetScaleLabel?: string;
  /** Reinforcing-steel grade shown on the materials line (e.g. `B500BWR`). */
  readonly steelGradeId?: string;
}

export interface FootingDrawing2DPayloadV1 {
  readonly plan: {
    readonly outlineMm: readonly (readonly [number, number])[];
    readonly orientationDeg: number;
    readonly thicknessMm: number;
    readonly topLevelMm: number;
    readonly bottomLevelMm: number;
    readonly concreteGradeId: string;
    readonly gridReference?: string;
    readonly column: {
      readonly outlineMm: readonly (readonly [number, number])[];
      readonly pedestalHeightMm: number;
    };
    readonly pedestal?: {
      readonly heightMm: number;
      readonly centerMm: readonly [number, number];
      readonly outlineMm: readonly (readonly [number, number])[];
    };
    readonly blinding?: {
      readonly thicknessMm: number;
      readonly extensionMm: number;
      readonly outlineMm: readonly (readonly [number, number])[];
    };
    readonly groundLevelMm?: number;
    readonly starterBars?: {
      readonly barMark: string;
      readonly barDiameterMm: number;
      readonly quantity: number;
      readonly shape: 'straight' | 'bent-90-bottom';
      readonly positionsMm: readonly (readonly [number, number])[];
      readonly arrangementConvention: string;
      readonly connectionNote: string;
      readonly callout: string;
    };
    readonly covers: {
      readonly coverBottomMm: number;
      readonly coverTopMm: number;
      readonly coverSideMm: number;
    };
    readonly outerTopLayerCenterZMm?: number;
    readonly innerTopLayerCenterZMm?: number;
    readonly matLayers: readonly {
      readonly mat?: 'bottom' | 'top';
      readonly direction: 'alongLength' | 'alongWidth';
      readonly layer: 'lower' | 'upper';
      readonly barMark: string;
      readonly barDiameterMm: number;
      readonly hookHeightMm: number;
      readonly barShape?: 'straight' | 'u-bar' | 'l-bar';
      readonly count: number;
      readonly callout?: string;
      readonly positionsMm: readonly number[];
      readonly runStartMm: number;
      readonly runEndMm: number;
    }[];
    readonly dimensions: readonly {
      readonly id: string;
      readonly label: string;
      readonly fromMm: readonly [number, number];
      readonly toMm: readonly [number, number];
    }[];
    readonly notes: readonly string[];
  };
  readonly sections: readonly {
    readonly id: string;
    readonly uAxis: 'x' | 'y';
    readonly profileOutlineMm: readonly (readonly [number, number])[];
    readonly columnProfileMm: {
      readonly centerUMm: number;
      readonly widthMm: number;
      readonly pedestalHeightMm: number;
    };
    readonly pedestalProfileMm?: {
      readonly centerUMm: number;
      readonly widthMm: number;
      readonly heightMm: number;
    };
    readonly blindingProfileMm?: readonly (readonly [number, number])[];
    readonly groundLevelZMm?: number;
    readonly groundLevelMm?: number;
    readonly inPlaneBars: readonly {
      readonly mat?: 'bottom' | 'top';
      readonly barMark: string;
      readonly direction: 'alongLength' | 'alongWidth';
      readonly layer: 'lower' | 'upper';
      readonly barDiameterMm: number;
      readonly hookHeightMm: number;
      readonly barShape?: 'straight' | 'u-bar' | 'l-bar';
      /** Which run end(s) carry an out-of-plane leg on the representative bar. */
      readonly legEnds?: 'none' | 'start' | 'end' | 'both';
      readonly zCenterMm: number;
      readonly uFromMm: number;
      readonly uToMm: number;
      readonly representativePositionMm: number;
    }[];
    readonly piercingBars: readonly {
      readonly mat?: 'bottom' | 'top';
      readonly barMark: string;
      readonly direction: 'alongLength' | 'alongWidth';
      readonly layer: 'lower' | 'upper';
      readonly barDiameterMm: number;
      readonly zCenterMm: number;
      readonly uPositionMm: number;
    }[];
    readonly dowels?: readonly {
      readonly barMark: string;
      readonly barDiameterMm: number;
      readonly uPositionMm: number;
      readonly zFromMm: number;
      readonly zToMm: number;
      readonly hookUMm: number;
    }[];
    readonly levels: { readonly topLevelMm: number; readonly bottomLevelMm: number };
  }[];
}

/** Direction → bar family (colour identity shared with cut dots and 3D). */
export function barFamilyFor(direction: 'alongLength' | 'alongWidth'): BarFamily {
  return direction === 'alongLength' ? 'rebar-x' : 'rebar-y';
}

function planLengthHalf(drawing: FootingDrawing2DPayloadV1): number {
  return Math.abs(drawing.plan.outlineMm[0]![0]);
}

function planWidthHalf(drawing: FootingDrawing2DPayloadV1): number {
  return Math.abs(drawing.plan.outlineMm[0]![1]);
}

function paddedViewBox(
  points: readonly (readonly [number, number])[],
  padRatio = 0.08,
): { minX: number; minY: number; width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const width = Math.max(maxX - minX, 1);
  const height = Math.max(maxY - minY, 1);
  const pad = Math.max(width, height) * padRatio;
  return {
    minX: minX - pad,
    minY: minY - pad,
    width: width + 2 * pad,
    height: height + 2 * pad,
  };
}

/** Approximate run width of monospace annotation text (generous 0.68 × height per glyph). */
function textRunWidthMm(text: string, heightMm: number): number {
  return text.length * heightMm * 0.68;
}

/**
 * Corner points of a text's bounding box in model coordinates, honouring anchor
 * and rotation — used so every annotation is guaranteed inside the view box.
 */
function textBoxPoints(
  positionMm: readonly [number, number],
  text: string,
  heightMm: number,
  textAnchor: 'start' | 'middle' | 'end' = 'start',
  rotationDeg = 0,
): (readonly [number, number])[] {
  const run = textRunWidthMm(text, heightMm);
  const startOffset = textAnchor === 'start' ? 0 : textAnchor === 'middle' ? -run / 2 : -run;
  const local: (readonly [number, number])[] = [
    [startOffset, -heightMm * 0.3],
    [startOffset + run, heightMm * 1.1],
  ];
  const cos = Math.cos((rotationDeg * Math.PI) / 180);
  const sin = Math.sin((rotationDeg * Math.PI) / 180);
  return local.map(([dx, dy]) => [
    positionMm[0] + dx * cos - dy * sin,
    positionMm[1] + dx * sin + dy * cos,
  ] as const);
}

function chipBoxPoints(
  chipAt: readonly [number, number],
  label: string,
  heightMm: number,
): (readonly [number, number])[] {
  const textH = heightMm * GL_CHIP.textHeightRatio;
  const w = textRunWidthMm(label, textH) + 2 * GL_CHIP.padXMm;
  const h = heightMm + 2 * GL_CHIP.padYMm;
  return [
    [chipAt[0] - w / 2, chipAt[1] - h / 2],
    [chipAt[0] + w / 2, chipAt[1] + h / 2],
  ];
}

function chipWidthMm(label: string, heightMm: number): number {
  return textRunWidthMm(label, heightMm * GL_CHIP.textHeightRatio) + 2 * GL_CHIP.padXMm;
}

interface MmBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function primitiveBox(primitive: SheetPrimitive): MmBox | null {
  const corners =
    primitive.kind === 'text'
      ? textBoxPoints(primitive.positionMm, primitive.text, primitive.heightMm, primitive.textAnchor, primitive.rotationDeg)
      : primitive.kind === 'callout'
        ? chipBoxPoints(primitive.chipAt, primitive.label, primitive.heightMm)
        : null;
  if (!corners) return null;
  const xs = corners.map((q) => q[0]);
  const ys = corners.map((q) => q[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

function pointInBox(p: readonly [number, number], b: MmBox, clearance: number): boolean {
  return p[0] >= b.minX - clearance && p[0] <= b.maxX + clearance && p[1] >= b.minY - clearance && p[1] <= b.maxY + clearance;
}

function segmentIntersectsBox(
  a: readonly [number, number],
  b: readonly [number, number],
  box: MmBox,
  clearance: number,
): boolean {
  if (pointInBox(a, box, clearance) || pointInBox(b, box, clearance)) return true;
  // Liang–Barsky clip against the inflated box: any part of the segment inside counts.
  const minX = box.minX - clearance;
  const maxX = box.maxX + clearance;
  const minY = box.minY - clearance;
  const maxY = box.maxY + clearance;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return (
    clip(-dx, a[0] - minX) &&
    clip(dx, maxX - a[0]) &&
    clip(-dy, a[1] - minY) &&
    clip(dy, maxY - a[1])
  );
}

function segmentClear(
  a: readonly [number, number],
  b: readonly [number, number],
  boxes: readonly MmBox[],
  clearance: number,
): boolean {
  return !boxes.some((box) => segmentIntersectsBox(a, b, box, clearance));
}

/**
 * ISO 3766 reference-line routing: straight when clear, else kinked around the
 * obstructing annotation boxes (at most two kinks). Deterministic: candidate
 * kinks are the obstacle corners sorted by detour length.
 */
function leaderPathAvoiding(
  fromMm: readonly [number, number],
  toMm: readonly [number, number],
  boxes: readonly MmBox[],
): (readonly [number, number])[] {
  const clearance = 60;
  // Kink candidates sit CLEAR of the clearance band so the detour segments
  // themselves graze nothing (a corner exactly on the inflated boundary would
  // read as intersecting the very box it routes around).
  const kinkOffset = clearance + 80;
  // The target lies on geometry (and may sit under an annotation of its own
  // chain): boxes containing an endpoint never obstruct the line.
  const obstacles = boxes.filter((b) => !pointInBox(fromMm, b, 0) && !pointInBox(toMm, b, 0));
  if (segmentClear(fromMm, toMm, obstacles, clearance)) return [fromMm, toMm];
  const candidates: (readonly [number, number])[] = [];
  for (const b of obstacles) {
    if (!segmentIntersectsBox(fromMm, toMm, b, clearance)) continue;
    candidates.push(
      [b.minX - kinkOffset, b.minY - kinkOffset],
      [b.minX - kinkOffset, b.maxY + kinkOffset],
      [b.maxX + kinkOffset, b.minY - kinkOffset],
      [b.maxX + kinkOffset, b.maxY + kinkOffset],
    );
  }
  const detour = (c: readonly [number, number]): number =>
    Math.hypot(c[0] - fromMm[0], c[1] - fromMm[1]) + Math.hypot(toMm[0] - c[0], toMm[1] - c[1]);
  candidates.sort((p, q) => detour(p) - detour(q) || p[0] - q[0] || p[1] - q[1]);
  for (const c of candidates) {
    if (segmentClear(fromMm, c, obstacles, clearance) && segmentClear(c, toMm, obstacles, clearance)) {
      return [fromMm, c, toMm];
    }
  }
  for (const c of candidates) {
    for (const c2 of [
      [c[0], toMm[1]] as const,
      [toMm[0], c[1]] as const,
    ]) {
      if (
        segmentClear(fromMm, c, obstacles, clearance) &&
        segmentClear(c, c2, obstacles, clearance) &&
        segmentClear(c2, toMm, obstacles, clearance)
      ) {
        return [fromMm, c, c2, toMm];
      }
    }
  }
  return [fromMm, toMm];
}

/**
 * Split an axis-aligned line into segments that avoid existing annotation
 * boxes (texts and callout chips) — drafting practice: lines break around
 * annotation, never strike it.
 */
function segmentsAvoidingTexts(
  fromMm: readonly [number, number],
  toMm: readonly [number, number],
  existing: readonly SheetPrimitive[],
): (readonly (readonly [number, number])[])[] {
  const horizontal = Math.abs(toMm[1] - fromMm[1]) < 1e-6;
  const t0 = horizontal ? Math.min(fromMm[0], toMm[0]) : Math.min(fromMm[1], toMm[1]);
  const t1 = horizontal ? Math.max(fromMm[0], toMm[0]) : Math.max(fromMm[1], toMm[1]);
  const fixed = horizontal ? fromMm[1] : fromMm[0];
  const blocked: (readonly [number, number])[] = [];
  for (const primitive of existing) {
    const box =
      primitive.kind === 'text'
        ? textBoxPoints(
            primitive.positionMm,
            primitive.text,
            primitive.heightMm,
            primitive.textAnchor,
            primitive.rotationDeg,
          )
        : primitive.kind === 'callout'
          ? chipBoxPoints(primitive.chipAt, primitive.label, primitive.heightMm)
          : null;
    if (!box) continue;
    const xs = box.map((q) => q[0]);
    const ys = box.map((q) => q[1]);
    const lo = horizontal ? Math.min(...ys) : Math.min(...xs);
    const hi = horizontal ? Math.max(...ys) : Math.max(...xs);
    if (fixed < lo - 24 || fixed > hi + 24) continue;
    const bLo = horizontal ? Math.min(...xs) : Math.min(...ys);
    const bHi = horizontal ? Math.max(...xs) : Math.max(...ys);
    blocked.push([bLo - 48, bHi + 48]);
  }
  blocked.sort((a, b) => a[0] - b[0]);
  const segments: (readonly (readonly [number, number])[])[] = [];
  let cursor = t0;
  for (const [b0, b1] of blocked) {
    if (b1 <= cursor || b0 >= t1) continue;
    if (b0 > cursor) {
      segments.push(
        horizontal
          ? [[cursor, fixed], [Math.min(b0, t1), fixed]]
          : [[fixed, cursor], [fixed, Math.min(b0, t1)]],
      );
    }
    cursor = Math.max(cursor, b1);
  }
  if (cursor < t1) {
    segments.push(horizontal ? [[cursor, fixed], [t1, fixed]] : [[fixed, cursor], [fixed, t1]]);
  }
  return segments;
}

/** Dash-dot (chain) line decomposed into plain polyline segments (section cuts). */
function chainSegments(
  p1: readonly [number, number],
  p2: readonly [number, number],
): (readonly (readonly [number, number])[])[] {
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const L = Math.hypot(x2 - x1, y2 - y1);
  if (L === 0) return [];
  const ux = (x2 - x1) / L;
  const uy = (y2 - y1) / L;
  const segments: (readonly (readonly [number, number])[])[] = [];
  let t = 0;
  while (t < L) {
    for (const seg of [70, 18]) {
      const t2 = Math.min(t + seg, L);
      if (t2 > t) {
        segments.push([
          [x1 + ux * t, y1 + uy * t],
          [x1 + ux * t2, y1 + uy * t2],
        ]);
      }
      t = t2 + 18;
      if (t >= L) break;
    }
  }
  return segments;
}

/** Filled arrow head (closed annotation polyline) with tip at `tip` pointing along `deg`. */
function arrowHeadPoints(
  tip: readonly [number, number],
  deg: number,
  size = 46,
): (readonly [number, number])[] {
  const a = (deg * Math.PI) / 180;
  const p1: readonly [number, number] = [tip[0] - size * Math.cos(a - 0.42), tip[1] - size * Math.sin(a - 0.42)];
  const p2: readonly [number, number] = [tip[0] - size * Math.cos(a + 0.42), tip[1] - size * Math.sin(a + 0.42)];
  return [tip, p1, p2];
}

/**
 * Builds the deterministic footing sheet view model rendered in the AXUMATIC
 * 2D graphic language: clean plan (solid fills + continuous family-coloured
 * rebar + chips) and cut sections (aggregate hatch, family-coloured cut dots).
 */
export function buildFootingSheetViewModel(
  drawing: FootingDrawing2DPayloadV1,
  elementMark: string,
  options: FootingSheetOptions = {},
): FootingSheetViewModel {
  const { plan } = drawing;
  // Standard sheet scale (ISO 5455 preferred): sheets are set out at 1:50.
  const scaleLabel = options.sheetScaleLabel ?? '1:50';
  const primitives: SheetPrimitive[] = [];
  const allPoints: (readonly [number, number])[] = [...plan.outlineMm];
  const deferredAxisLines: { from: readonly [number, number]; to: readonly [number, number] }[] = [];

  // --- Plan geometry (z-order: fill, bars, opaque supports, annotations) ---
  if (plan.blinding) {
    primitives.push({ kind: 'polyline', layer: 'construction', pointsMm: plan.blinding.outlineMm, closed: true });
  }
  primitives.push({ kind: 'polyline', layer: 'concrete-plan', pointsMm: plan.outlineMm, closed: true });

  // Annotation layout bands (no two texts can collide): grid + element chips on
  // the top row, X-family chips below them, Y-family chips on the right band,
  // column chip under those, starter chip in the bottom band.
  const geomPoints: (readonly [number, number])[] = [...plan.outlineMm];
  if (plan.blinding) geomPoints.push(...plan.blinding.outlineMm);
  if (plan.pedestal) geomPoints.push(...plan.pedestal.outlineMm);
  const geomMinX = Math.min(...geomPoints.map((p) => p[0]));
  const geomMaxX = Math.max(...geomPoints.map((p) => p[0]));
  const geomMinY = Math.min(...geomPoints.map((p) => p[1]));
  const geomMaxY = Math.max(...geomPoints.map((p) => p[1]));
  const outlineMinX = Math.min(...plan.outlineMm.map((p) => p[0]));
  const outlineMaxX = Math.max(...plan.outlineMm.map((p) => p[0]));
  const outlineMinY = Math.min(...plan.outlineMm.map((p) => p[1]));
  const outlineMaxY = Math.max(...plan.outlineMm.map((p) => p[1]));

  const pushText = (
    positionMm: readonly [number, number],
    text: string,
    heightMm: number,
    textAnchor: 'start' | 'middle' | 'end' = 'start',
    rotationDeg = 0,
    bold = false,
    tone?: SheetTextTone,
  ): void => {
    primitives.push({ kind: 'text', layer: 'annotation', positionMm, text, heightMm, textAnchor, rotationDeg, bold, tone });
    allPoints.push(...textBoxPoints(positionMm, text, heightMm, textAnchor, rotationDeg));
  };
  const pushCallout = (
    chipAt: readonly [number, number],
    targetMm: readonly [number, number],
    label: string,
    family: BarFamily | 'ink' | 'accent',
    heightMm = 150,
  ): void => {
    primitives.push({ kind: 'callout', layer: 'annotation', chipAt, targetMm, label, heightMm, family });
    allPoints.push(...chipBoxPoints(chipAt, label, heightMm), targetMm);
  };

  // --- Rebar: continuous family-coloured lines (one family per direction) ---
  const chipLabelsX: { label: string; family: BarFamily; target: readonly [number, number] }[] = [];
  const chipLabelsY: typeof chipLabelsX = [];
  for (const layerSpec of plan.matLayers) {
    const family = barFamilyFor(layerSpec.direction);
    const barShape =
      layerSpec.barShape ?? (layerSpec.hookHeightMm > 0 ? 'u-bar' : 'straight');
    for (const [barIndex, positionMm] of layerSpec.positionsMm.entries()) {
      const run: (readonly [number, number])[] =
        layerSpec.direction === 'alongLength'
          ? [
              [layerSpec.runStartMm, positionMm - planWidthHalf(drawing)],
              [layerSpec.runEndMm, positionMm - planWidthHalf(drawing)],
            ]
          : [
              [positionMm - planLengthHalf(drawing), layerSpec.runStartMm],
              [positionMm - planLengthHalf(drawing), layerSpec.runEndMm],
            ];
      primitives.push({ kind: 'polyline', layer: family, pointsMm: run, closed: false });
      // A solid dot marks a bar seen END-ON — only where steel turns out of the
      // plane: U-bar legs at both run ends, L-bar legs staggered at alternate
      // ends (even bars bend at the run start, odd bars at the run end). Straight
      // bars stay plain lines (their ends do not turn up, so no end-on dots).
      const legEnds: readonly ('start' | 'end')[] =
        barShape === 'u-bar'
          ? ['start', 'end']
          : barShape === 'l-bar'
            ? [barIndex % 2 === 0 ? 'start' : 'end']
            : [];
      for (const whichEnd of legEnds) {
        const endMm = whichEnd === 'start' ? layerSpec.runStartMm : layerSpec.runEndMm;
        primitives.push({
          kind: 'circle',
          layer: family,
          centerMm:
            layerSpec.direction === 'alongLength'
              ? [endMm, positionMm - planWidthHalf(drawing)]
              : [positionMm - planLengthHalf(drawing), endMm],
          radiusMm: Math.max(layerSpec.barDiameterMm / 2, GL_SHEET_LAYOUT.barEndDotMinRadiusMm),
        });
      }
    }
    // The leader attaches to the group's bar nearest its chip band (greatest
    // cross-axis offset): short, direct leaders that never sweep across the
    // plan to the farthest bar of the group.
    const near = layerSpec.positionsMm.reduce((m, p) => Math.max(m, p), 0);
    const mid = (layerSpec.runStartMm + layerSpec.runEndMm) / 2;
    const label =
      `${layerSpec.barMark} · ${layerSpec.count}× ` +
      `${layerSpec.callout ?? `Ø${layerSpec.barDiameterMm}`}` +
      `${barShape === 'u-bar' ? ` U${layerSpec.hookHeightMm}` : barShape === 'l-bar' ? ` L${layerSpec.hookHeightMm}` : ''}` +
      `${layerSpec.mat === 'top' ? ' · TOP' : ''}`;
    const target: readonly [number, number] =
      layerSpec.direction === 'alongLength'
        ? [mid, near - planWidthHalf(drawing)]
        : [near - planLengthHalf(drawing), mid];
    (layerSpec.direction === 'alongLength' ? chipLabelsX : chipLabelsY).push({ label, family, target });
  }

  // --- Starter bars: filled family dots (rule 4) ---
  if (plan.starterBars) {
    for (const [x, y] of plan.starterBars.positionsMm) {
      primitives.push({
        kind: 'circle',
        layer: 'rebar-starter',
        centerMm: [x, y],
        radiusMm: Math.max(plan.starterBars.barDiameterMm / 2, 30),
      });
    }
  }

  // Opaque supports over the bars (Study 01: the column hides what passes under).
  // Support marks are paper knockouts with the bright marker edge — the same
  // treatment the PDF deliverable gives column + pedestal — so the support box
  // reads as its own solid mark, never as footing poche.
  if (plan.pedestal) {
    primitives.push({ kind: 'polyline', layer: 'column-outline', pointsMm: plan.pedestal.outlineMm, closed: true });
  }
  primitives.push({ kind: 'polyline', layer: 'column-outline', pointsMm: plan.column.outlineMm, closed: true });

  // --- Dimensions: extension ticks + arrow heads + centred bold values ---
  for (const dimension of plan.dimensions) {
    const horizontal =
      Math.abs(dimension.toMm[0] - dimension.fromMm[0]) >= Math.abs(dimension.toMm[1] - dimension.fromMm[1]);
    const from = dimension.fromMm;
    const to = dimension.toMm;
    const midX = (from[0] + to[0]) / 2;
    const midY = (from[1] + to[1]) / 2;
    if (horizontal) {
      const edgeY = from[1];
      const shiftedY =
        edgeY <= outlineMinY + 5 ? geomMinY - 320 : edgeY >= outlineMaxY - 5 ? geomMaxY + 320 : null;
      let lineY = edgeY;
      let awayY = 0;
      if (shiftedY !== null) {
        lineY = shiftedY;
      } else {
        // Interior dimension (column / pedestal sizes): step the line clear of
        // the feature and run extension lines from the measured edge, so the
        // value never sits inside the support outline.
        const colPts = plan.column.outlineMm;
        const colCenterY = colPts.reduce((s, p) => s + p[1], 0) / colPts.length;
        awayY = edgeY < colCenterY ? -1 : 1;
        lineY = edgeY + awayY * 320;
        for (const wx of [from[0], to[0]]) {
          primitives.push({
            kind: 'polyline',
            layer: 'annotation',
            pointsMm: [
              [wx, edgeY],
              [wx, lineY + awayY * 60],
            ],
            closed: false,
          });
          allPoints.push([wx, lineY + awayY * 60]);
        }
      }
      // Main chain line defers to the end of the build so it can break
      // around chips placed later (pills, callouts) as well as texts.
      deferredAxisLines.push({ from: [from[0], lineY], to: [to[0], lineY] });
      for (const wx of [from[0], to[0]]) {
        primitives.push({
          kind: 'polyline',
          layer: 'annotation',
          pointsMm: [
            [wx, lineY - 26],
            [wx, lineY + 26],
          ],
          closed: false,
        });
      }
      primitives.push({
        kind: 'polyline',
        layer: 'annotation',
        pointsMm: arrowHeadPoints([from[0], lineY], 180),
        closed: true,
      });
      primitives.push({
        kind: 'polyline',
        layer: 'annotation',
        pointsMm: arrowHeadPoints([to[0], lineY], 0),
        closed: true,
      });
      const textY =
        shiftedY !== null
          ? shiftedY > edgeY
            ? lineY - 150
            : lineY + 150
          : lineY - awayY * 150;
      pushText([midX, textY], dimension.label, 105, 'middle', 0, true);
      allPoints.push([from[0], lineY], [to[0], lineY]);
    } else {
      const edgeX = from[0];
      const shiftedX =
        edgeX <= outlineMinX + 5 ? geomMinX - 320 : edgeX >= outlineMaxX - 5 ? geomMaxX + 320 : null;
      let lineX = edgeX;
      let awayX = 0;
      if (shiftedX !== null) {
        lineX = shiftedX;
      } else {
        const colPts = plan.column.outlineMm;
        const colCenterX = colPts.reduce((s, p) => s + p[0], 0) / colPts.length;
        awayX = edgeX < colCenterX ? -1 : 1;
        lineX = edgeX + awayX * 320;
        for (const wy of [from[1], to[1]]) {
          primitives.push({
            kind: 'polyline',
            layer: 'annotation',
            pointsMm: [
              [edgeX, wy],
              [lineX + awayX * 60, wy],
            ],
            closed: false,
          });
          allPoints.push([lineX + awayX * 60, wy]);
        }
      }
      deferredAxisLines.push({ from: [lineX, from[1]], to: [lineX, to[1]] });
      for (const wy of [from[1], to[1]]) {
        primitives.push({
          kind: 'polyline',
          layer: 'annotation',
          pointsMm: [
            [lineX - 26, wy],
            [lineX + 26, wy],
          ],
          closed: false,
        });
      }
      primitives.push({
        kind: 'polyline',
        layer: 'annotation',
        pointsMm: arrowHeadPoints([lineX, from[1]], 270),
        closed: true,
      });
      primitives.push({
        kind: 'polyline',
        layer: 'annotation',
        pointsMm: arrowHeadPoints([lineX, to[1]], 90),
        closed: true,
      });
      const textX =
        shiftedX !== null
          ? shiftedX > edgeX
            ? lineX + 150
            : lineX - 150
          : lineX - awayX * 150;
      pushText([textX, midY], dimension.label, 105, 'middle', 90, true);
      allPoints.push([lineX, from[1]], [lineX, to[1]]);
    }
  }

  // --- Section cut A—A: chain line + view arrows + marks ---
  {
    const cutY = (outlineMinY + outlineMaxY) / 2;
    // When the cut runs along the numbered grid axis, that axis's chain-dot
    // line already lies here — drawing a second chain on top produced doubled
    // dashed annotation lines. The chain appears only for an off-grid cut.
    const numberAxis = plan.gridReference?.split('/')[1];
    const colPointsForCut = plan.column.outlineMm;
    const colYForCut = colPointsForCut.reduce((s, p) => s + p[1], 0) / colPointsForCut.length;
    const cutOnGridAxis = Boolean(numberAxis) && Math.abs(cutY - colYForCut) <= 250;
    if (!cutOnGridAxis) {
      for (const seg of chainSegments([outlineMinX - 240, cutY], [outlineMaxX + 240, cutY])) {
        primitives.push({ kind: 'polyline', layer: 'annotation', pointsMm: seg, closed: false });
      }
    }
    for (const ax of [outlineMinX, outlineMaxX]) {
      primitives.push({
        kind: 'polyline',
        layer: 'annotation',
        pointsMm: [
          [ax - 12, cutY],
          [ax + 12, cutY],
          [ax, cutY + 34],
        ],
        closed: true,
      });
    }
    // Section-reference pills (accent): just above the cut-line ends, tied to
    // them by short steep stubs — never long diagonal leaders sweeping across
    // the chip and dimension bands, and clear of the dimension value texts.
    pushCallout([outlineMinX - 300, cutY + 560], [outlineMinX - 240, cutY], 'A-A', 'accent', 170);
    pushCallout([outlineMaxX + 300, cutY + 560], [outlineMaxX + 240, cutY], 'A-A', 'accent', 170);
  }

  // --- Callout chips (banded; leader + junction dot rendered per chip) ---
  const CHIP_H = 150;
  {
    // Grid alignment language: centre-line axes through the column with hollow
    // end bubbles (letter = vertical axis at the top, number = horizontal axis
    // at the left — the bands the dimension chains never occupy). Lines break
    // around text; opaque chips cover whatever crosses their boxes.
    if (plan.gridReference) {
      const [letterRef, numberRef] = plan.gridReference.split('/');
      const colPoints = plan.column.outlineMm;
      const colX = colPoints.reduce((s, p) => s + p[0], 0) / colPoints.length;
      const colY = colPoints.reduce((s, p) => s + p[1], 0) / colPoints.length;
      const bubbleR = GL_SHEET_LAYOUT.gridBubbleRadiusMm;
      const pushBubble = (centerMm: readonly [number, number], label: string): void => {
        primitives.push({ kind: 'circle', layer: 'grid-axis', centerMm, radiusMm: bubbleR, hollow: true });
        pushText([centerMm[0], centerMm[1] - GL_SHEET_LAYOUT.gridBubbleTextHeightMm * 0.42], label, GL_SHEET_LAYOUT.gridBubbleTextHeightMm, 'middle', 0, true);
        allPoints.push([centerMm[0] - bubbleR, centerMm[1] - bubbleR], [centerMm[0] + bubbleR, centerMm[1] + bubbleR]);
      };
      if (letterRef) {
        const axisTop = geomMaxY + 340 + Math.max(chipLabelsX.length, 1) * 330 + 700;
        for (const seg of segmentsAvoidingTexts([colX, outlineMinY], [colX, axisTop - bubbleR], primitives)) {
          primitives.push({ kind: 'polyline', layer: 'grid-axis', pointsMm: seg, closed: false });
        }
        pushBubble([colX, axisTop], letterRef);
      }
      if (numberRef) {
        const axisLeft = outlineMinX - 1050;
        for (const seg of segmentsAvoidingTexts([outlineMaxX + 160, colY], [axisLeft + bubbleR, colY], primitives)) {
          primitives.push({ kind: 'polyline', layer: 'grid-axis', pointsMm: seg, closed: false });
        }
        pushBubble([axisLeft, colY], numberRef);
      }
    }
    let row = 1;
    for (const entry of chipLabelsX) {
      pushCallout([geomMinX + chipWidthMm(entry.label, CHIP_H) / 2, geomMaxY + 340 + row * 330], entry.target, entry.label, entry.family, CHIP_H);
      row += 1;
    }
    let yRow = 0;
    for (const entry of chipLabelsY) {
      pushCallout([geomMaxX + 640 + chipWidthMm(entry.label, CHIP_H) / 2, geomMaxY - 220 - yRow * 330], entry.target, entry.label, entry.family, CHIP_H);
      yRow += 1;
    }
    const elementLabel = `RC FOOTING ${elementMark}`;
    pushCallout(
      [geomMaxX - chipWidthMm(elementLabel, CHIP_H) / 2, geomMaxY + 340],
      [geomMaxX - 260, geomMaxY - 260],
      elementLabel,
      'ink',
      CHIP_H,
    );
    const columnLabel = plan.pedestal ? 'COLUMN / PEDESTAL' : 'COLUMN';
    const colXs = plan.column.outlineMm.map((p) => p[0]);
    const colYs = plan.column.outlineMm.map((p) => p[1]);
    const colCenterY2 = colYs.reduce((a, b) => a + b, 0) / colYs.length;
    // Leader targets the nearest column edge (right face), not the centre —
    // short direct leaders only.
    const columnTarget: readonly [number, number] = [Math.max(...colXs), colCenterY2];
    pushCallout(
      [geomMaxX + 640 + chipWidthMm(columnLabel, CHIP_H) / 2, geomMaxY - 220 - yRow * 330],
      columnTarget,
      columnLabel,
      'ink',
      CHIP_H,
    );
    if (plan.starterBars) {
      const anchor = plan.starterBars.positionsMm[0] ?? [0, 0];
      const label = `${plan.starterBars.barMark} · ${plan.starterBars.callout}`;
      const starterX = Math.min(Math.max(anchor[0], geomMinX + 500), geomMaxX - 500);
      pushCallout([starterX, geomMinY - 560], anchor, label, 'rebar-starter', CHIP_H);
    }
  }

  // Resolve the deferred dimension chain lines now that every annotation box
  // (texts + chips) is known: reference lines break around annotation.
  for (const line of deferredAxisLines) {
    for (const seg of segmentsAvoidingTexts(line.from, line.to, primitives)) {
      primitives.push({ kind: 'polyline', layer: 'annotation', pointsMm: seg, closed: false });
    }
  }
  // Route every callout reference line around other annotation boxes and end
  // it in an ink arrowhead at the target (the plan's solid dots stay exclusive
  // to steel seen end-on).
  const annotationBoxes = primitives.map((primitive) => primitiveBox(primitive));
  for (const [index, primitive] of primitives.entries()) {
    if (primitive.kind !== 'callout') continue;
    const others = annotationBoxes.filter((_, j) => j !== index).filter((b): b is MmBox => b !== null);
    const path = leaderPathAvoiding(primitive.chipAt, primitive.targetMm, others);
    primitives[index] = { ...primitive, leaderPathMm: path };
    allPoints.push(...path);
    const prev = path[path.length - 2] ?? primitive.chipAt;
    const deg = (Math.atan2(primitive.targetMm[1] - prev[1], primitive.targetMm[0] - prev[0]) * 180) / Math.PI;
    primitives.push({
      kind: 'polyline',
      layer: 'annotation',
      pointsMm: arrowHeadPoints(primitive.targetMm, deg, GL_CHIP.leaderArrowMm),
      closed: true,
    });
  }

  const materialsLabel = options.steelGradeId
    ? `CONCRETE ${plan.concreteGradeId} · REBAR ${options.steelGradeId} · ETHIOPIAN STANDARD`
    : `CONCRETE ${plan.concreteGradeId} · ETHIOPIAN STANDARD`;
  const planView: Sheet2DView = {
    id: 'PLAN',
    title: `PLAN — ${elementMark} · ${plan.thicknessMm} mm · ${plan.concreteGradeId}`,
    scaleText: `SCALE ${scaleLabel}`,
    materialsLabel,
    viewBoxMm: paddedViewBox(allPoints),
    primitives,
  };

  // --- Section views (cut language: aggregate hatch, family-coloured dots) ---
  const sectionViews: Sheet2DView[] = drawing.sections.map((section) => {
    const sectionPrimitives: SheetPrimitive[] = [];
    const points: (readonly [number, number])[] = [...section.profileOutlineMm];

    const pushSectionText = (
      positionMm: readonly [number, number],
      text: string,
      heightMm: number,
      textAnchor: 'start' | 'middle' | 'end' = 'start',
      rotationDeg = 0,
      bold = false,
    ): void => {
      sectionPrimitives.push({ kind: 'text', layer: 'annotation', positionMm, text, heightMm, textAnchor, rotationDeg, bold });
      points.push(...textBoxPoints(positionMm, text, heightMm, textAnchor, rotationDeg));
    };

    // Soil below the ground line (cut hatch) — outside the member footprint.
    const secMinU0 = Math.min(...points.map((p) => p[0]));
    const secMaxU0 = Math.max(...points.map((p) => p[0]));
    if (section.groundLevelZMm !== undefined) {
      const soilDepth = 320;
      const bl = section.blindingProfileMm;
      const footMinU = Math.min(...section.profileOutlineMm.map((p) => p[0]));
      const footMaxU = Math.max(...section.profileOutlineMm.map((p) => p[0]));
      const soilMinU = bl ? Math.min(footMinU, ...bl.map((p) => p[0])) : footMinU;
      const soilMaxU = bl ? Math.max(footMaxU, ...bl.map((p) => p[0])) : footMaxU;
      const zones: (readonly [number, number])[][] = [
        [
          [secMinU0 - 240, section.groundLevelZMm],
          [soilMinU, section.groundLevelZMm],
          [soilMinU, section.groundLevelZMm - soilDepth],
          [secMinU0 - 240, section.groundLevelZMm - soilDepth],
        ],
        [
          [soilMaxU, section.groundLevelZMm],
          [secMaxU0 + 240, section.groundLevelZMm],
          [secMaxU0 + 240, section.groundLevelZMm - soilDepth],
          [soilMaxU, section.groundLevelZMm - soilDepth],
        ],
      ];
      const blBottom = bl ? Math.min(...bl.map((p) => p[1])) : 0;
      zones.push([
        [soilMinU, blBottom],
        [soilMaxU, blBottom],
        [soilMaxU, blBottom - soilDepth],
        [soilMinU, blBottom - soilDepth],
      ]);
      for (const zone of zones) {
        sectionPrimitives.push({ kind: 'polyline', layer: 'soil-cut', pointsMm: zone, closed: true });
        points.push(...zone);
      }
    }

    // Blinding (concrete in cut) + dashed construction outline over it.
    if (section.blindingProfileMm) {
      // Plain (unreinforced) concrete poche — SOLID brand accent in cut.
      sectionPrimitives.push({ kind: 'polyline', layer: 'plain-concrete', pointsMm: section.blindingProfileMm, closed: true });
    }

    // Cut concrete prism + pedestal + column stub.
    const topZ = Math.max(...section.profileOutlineMm.map((p) => p[1]));
    sectionPrimitives.push({ kind: 'polyline', layer: 'concrete-cut', pointsMm: section.profileOutlineMm, closed: true });
    let supportTopZ = topZ;
    const colHalf = section.columnProfileMm.widthMm / 2;
    if (section.pedestalProfileMm) {
      const pedHalf = section.pedestalProfileMm.widthMm / 2;
      sectionPrimitives.push({
        kind: 'polyline',
        layer: 'concrete-cut',
        pointsMm: [
          [section.pedestalProfileMm.centerUMm - pedHalf, topZ],
          [section.pedestalProfileMm.centerUMm + pedHalf, topZ],
          [section.pedestalProfileMm.centerUMm + pedHalf, topZ + section.pedestalProfileMm.heightMm],
          [section.pedestalProfileMm.centerUMm - pedHalf, topZ + section.pedestalProfileMm.heightMm],
        ],
        closed: true,
      });
      supportTopZ = topZ + section.pedestalProfileMm.heightMm;
    }
    sectionPrimitives.push({
      kind: 'polyline',
      layer: 'concrete-cut',
      pointsMm: [
        [section.columnProfileMm.centerUMm - colHalf, supportTopZ],
        [section.columnProfileMm.centerUMm + colHalf, supportTopZ],
        [section.columnProfileMm.centerUMm + colHalf, supportTopZ + section.columnProfileMm.pedestalHeightMm],
        [section.columnProfileMm.centerUMm - colHalf, supportTopZ + section.columnProfileMm.pedestalHeightMm],
      ],
      closed: true,
    });

    // Bars: in-plane family lines + hook geometry; cut dots in the SAME family colour.
    for (const bar of section.inPlaneBars) {
      const family = barFamilyFor(bar.direction);
      sectionPrimitives.push({
        kind: 'polyline',
        layer: family,
        pointsMm: [
          [bar.uFromMm, bar.zCenterMm],
          [bar.uToMm, bar.zCenterMm],
        ],
        closed: false,
      });
      points.push([bar.uFromMm, bar.zCenterMm], [bar.uToMm, bar.zCenterMm]);
      // Out-of-plane end legs (U/L bars): vertical stubs at the bent run end(s).
      const legEnds =
        bar.legEnds ??
        (bar.barShape === 'u-bar'
          ? 'both'
          : bar.barShape === 'l-bar'
            ? 'start'
            : bar.hookHeightMm > 0
              ? 'both'
              : 'none');
      const legSign = bar.mat === 'top' ? -1 : 1;
      const legTopZ = bar.zCenterMm + legSign * bar.hookHeightMm;
      const stubs: readonly ('start' | 'end')[] =
        legEnds === 'both' ? ['start', 'end'] : legEnds === 'none' ? [] : [legEnds];
      for (const whichEnd of stubs) {
        const u = whichEnd === 'start' ? bar.uFromMm : bar.uToMm;
        sectionPrimitives.push({
          kind: 'polyline',
          layer: family,
          pointsMm: [
            [u, bar.zCenterMm],
            [u, legTopZ],
          ],
          closed: false,
        });
        points.push([u, legTopZ]);
      }
    }
    for (const bar of section.piercingBars) {
      sectionPrimitives.push({
        kind: 'circle',
        layer: barFamilyFor(bar.direction),
        centerMm: [bar.uPositionMm, bar.zCenterMm],
        radiusMm: Math.max(bar.barDiameterMm / 2, 30),
      });
      points.push([bar.uPositionMm, bar.zCenterMm]);
    }
    for (const dowel of section.dowels ?? []) {
      sectionPrimitives.push({
        kind: 'polyline',
        layer: 'rebar-starter',
        pointsMm: [
          [dowel.uPositionMm, dowel.zFromMm],
          [dowel.uPositionMm, dowel.zToMm],
        ],
        closed: false,
      });
      if (dowel.hookUMm !== 0) {
        sectionPrimitives.push({
          kind: 'polyline',
          layer: 'rebar-starter',
          pointsMm: [
            [dowel.uPositionMm, dowel.zFromMm],
            [dowel.uPositionMm + dowel.hookUMm, dowel.zFromMm],
          ],
          closed: false,
        });
      }
      points.push([dowel.uPositionMm, dowel.zFromMm], [dowel.uPositionMm, dowel.zToMm]);
    }

    const secMinU = Math.min(...points.map((p) => p[0]));
    const secMaxU = Math.max(...points.map((p) => p[0]));
    const levelMarker = (xMm: number, zMm: number): void => {
      const s = GL_SHEET_LAYOUT.levelMarkerSizeMm;
      points.push([xMm - s, zMm], [xMm + s, zMm + 2 * s]);
      sectionPrimitives.push({
        kind: 'polyline',
        layer: 'annotation',
        pointsMm: [
          [xMm, zMm],
          [xMm - s, zMm + 2 * s],
          [xMm + s, zMm + 2 * s],
        ],
        closed: true,
      });
    };
    if (section.groundLevelZMm !== undefined) {
      sectionPrimitives.push({
        kind: 'polyline',
        layer: 'construction',
        pointsMm: [
          [secMinU, section.groundLevelZMm],
          [secMaxU, section.groundLevelZMm],
        ],
        closed: false,
      });
      levelMarker(secMaxU + 150, section.groundLevelZMm);
      pushSectionText([secMaxU + 340, section.groundLevelZMm + 40], `GL ${section.groundLevelMm ?? ''}`.trim(), 85, 'start');
    }
    levelMarker(secMaxU + 150, topZ);
    pushSectionText([secMaxU + 340, topZ + 40], `TOF ${section.levels.topLevelMm}`, 85, 'start');
    pushSectionText([secMinU, -340], `Top ${section.levels.topLevelMm} / Bottom ${section.levels.bottomLevelMm} mm`, 85, 'start');

    return {
      id: `SECTION ${section.id}`,
      title: `SECTION ${section.id}`,
      scaleText: `SCALE ${scaleLabel}`,
      materialsLabel,
      viewBoxMm: paddedViewBox(points),
      primitives: sectionPrimitives,
    };
  });

  return Object.freeze({
    schema: 'axumatic.isolated-footing.drawing-2d/v1',
    elementMark,
    graphicLanguage: GRAPHIC_LANGUAGE_VERSION,
    views: Object.freeze([planView, ...sectionViews]),
    notes: Object.freeze([...plan.notes]),
  });
}
