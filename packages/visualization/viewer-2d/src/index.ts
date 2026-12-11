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
  GRAPHIC_LANGUAGE_VERSION,
  LAYER_GRAPHICS,
  barFamilyColor,
  type BarFamily,
  type GraphicLayer,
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
}

/** Callout chip: rounded label + leader line to `targetMm` + junction dot. */
export interface SheetCallout {
  readonly kind: 'callout';
  readonly layer: 'annotation';
  readonly chipAt: readonly [number, number];
  readonly targetMm: readonly [number, number];
  readonly label: string;
  readonly heightMm: number;
  readonly family: BarFamily | 'ink';
}

export type SheetPrimitive = SheetPolyline | SheetCircle | SheetText | SheetCallout;

export interface Sheet2DView {
  /** `PLAN`, `SECTION A-A`, `SECTION B-B`, … */
  readonly id: string;
  readonly title: string;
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
): FootingSheetViewModel {
  const { plan } = drawing;
  const primitives: SheetPrimitive[] = [];
  const allPoints: (readonly [number, number])[] = [...plan.outlineMm];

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
  ): void => {
    primitives.push({ kind: 'text', layer: 'annotation', positionMm, text, heightMm, textAnchor, rotationDeg, bold });
    allPoints.push(...textBoxPoints(positionMm, text, heightMm, textAnchor, rotationDeg));
  };
  const pushCallout = (
    chipAt: readonly [number, number],
    targetMm: readonly [number, number],
    label: string,
    family: BarFamily | 'ink',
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
    for (const positionMm of layerSpec.positionsMm) {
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
      if (layerSpec.hookHeightMm > 0) {
        for (const endMm of [layerSpec.runStartMm, layerSpec.runEndMm]) {
          const hook: (readonly [number, number])[] =
            layerSpec.direction === 'alongLength'
              ? [
                  [endMm, positionMm - planWidthHalf(drawing)],
                  [endMm, positionMm - planWidthHalf(drawing) + layerSpec.hookHeightMm],
                ]
              : [
                  [positionMm - planLengthHalf(drawing), endMm],
                  [positionMm - planLengthHalf(drawing) + layerSpec.hookHeightMm, endMm],
                ];
          primitives.push({ kind: 'polyline', layer: family, pointsMm: hook, closed: false });
        }
      }
    }
    const first = layerSpec.positionsMm[0] ?? 0;
    const mid = (layerSpec.runStartMm + layerSpec.runEndMm) / 2;
    const label =
      `${layerSpec.barMark} · ${layerSpec.count}× ` +
      `${layerSpec.callout ?? `Ø${layerSpec.barDiameterMm}`}` +
      `${layerSpec.hookHeightMm > 0 ? ` U${layerSpec.hookHeightMm}` : ''}` +
      `${layerSpec.mat === 'top' ? ' · TOP' : ''}`;
    const target: readonly [number, number] =
      layerSpec.direction === 'alongLength'
        ? [mid, first - planWidthHalf(drawing)]
        : [first - planLengthHalf(drawing), mid];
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
  if (plan.pedestal) {
    primitives.push({ kind: 'polyline', layer: 'concrete-plan', pointsMm: plan.pedestal.outlineMm, closed: true });
  }
  primitives.push({ kind: 'polyline', layer: 'concrete-plan', pointsMm: plan.column.outlineMm, closed: true });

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
      const lineY = shiftedY ?? edgeY;
      primitives.push({
        kind: 'polyline',
        layer: 'annotation',
        pointsMm: [
          [from[0], lineY],
          [to[0], lineY],
        ],
        closed: false,
      });
      for (const wx of [from[0], to[0]]) {
        primitives.push({
          kind: 'polyline',
          layer: 'annotation',
          pointsMm: [
            [wx, lineY + (shiftedY !== null ? -26 : 26)],
            [wx, lineY + (shiftedY !== null ? 26 : -26)],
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
      const textY = shiftedY !== null && shiftedY > edgeY ? lineY - 150 : lineY + 150;
      pushText([midX, textY], dimension.label, 105, 'middle', 0, true);
      allPoints.push([from[0], lineY], [to[0], lineY]);
    } else {
      const edgeX = from[0];
      const shiftedX =
        edgeX <= outlineMinX + 5 ? geomMinX - 320 : edgeX >= outlineMaxX - 5 ? geomMaxX + 320 : null;
      const lineX = shiftedX ?? edgeX;
      primitives.push({
        kind: 'polyline',
        layer: 'annotation',
        pointsMm: [
          [lineX, from[1]],
          [lineX, to[1]],
        ],
        closed: false,
      });
      for (const wy of [from[1], to[1]]) {
        primitives.push({
          kind: 'polyline',
          layer: 'annotation',
          pointsMm: [
            [lineX + (shiftedX !== null ? -26 : 26), wy],
            [lineX + (shiftedX !== null ? 26 : -26), wy],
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
      const textX = shiftedX !== null && shiftedX > edgeX ? lineX + 150 : lineX - 150;
      pushText([textX, midY], dimension.label, 105, 'middle', 90, true);
      allPoints.push([lineX, from[1]], [lineX, to[1]]);
    }
  }

  // --- Section cut A—A: chain line + view arrows + marks ---
  {
    const cutY = (outlineMinY + outlineMaxY) / 2;
    for (const seg of chainSegments([outlineMinX - 240, cutY], [outlineMaxX + 240, cutY])) {
      primitives.push({ kind: 'polyline', layer: 'annotation', pointsMm: seg, closed: false });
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
    pushText([outlineMinX - 300, cutY + 60], 'A', 120, 'middle', 0, true);
    pushText([outlineMaxX + 300, cutY + 60], 'A', 120, 'middle', 0, true);
  }

  // --- Callout chips (banded; leader + junction dot rendered per chip) ---
  const CHIP_H = 150;
  {
    let row = 1;
    for (const entry of chipLabelsX) {
      pushCallout([geomMinX + chipWidthMm(entry.label, CHIP_H) / 2, geomMaxY + 340 + row * 330], entry.target, entry.label, entry.family, CHIP_H);
      row += 1;
    }
    let yRow = 0;
    for (const entry of chipLabelsY) {
      pushCallout([geomMaxX + 320 + chipWidthMm(entry.label, CHIP_H) / 2, geomMaxY - 220 - yRow * 330], entry.target, entry.label, entry.family, CHIP_H);
      yRow += 1;
    }
    if (plan.gridReference) {
      const label = `GRID ${plan.gridReference}`;
      pushCallout([geomMinX + chipWidthMm(label, CHIP_H) / 2, geomMaxY + 340], [geomMinX, geomMaxY], label, 'ink', CHIP_H);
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
    pushCallout(
      [geomMaxX + 320 + chipWidthMm(columnLabel, CHIP_H) / 2, geomMaxY - 220 - yRow * 330],
      [plan.column.outlineMm.reduce((s, p) => s + p[0], 0) / plan.column.outlineMm.length, plan.column.outlineMm.reduce((s, p) => s + p[1], 0) / plan.column.outlineMm.length],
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

  const planView: Sheet2DView = {
    id: 'PLAN',
    title: `PLAN — ${elementMark} · ${plan.thicknessMm} mm · ${plan.concreteGradeId}`,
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
      sectionPrimitives.push({ kind: 'polyline', layer: 'concrete-cut', pointsMm: section.blindingProfileMm, closed: true });
      sectionPrimitives.push({ kind: 'polyline', layer: 'construction', pointsMm: section.blindingProfileMm, closed: true });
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
      pushSectionText([secMaxU + 150, section.groundLevelZMm], `GL ${section.groundLevelMm ?? ''}`.trim(), 85, 'start');
    }
    pushSectionText([secMinU, topZ + 420], `SECTION ${section.id}`, 125, 'start', 0, true);
    pushSectionText([secMinU, -340], `Top ${section.levels.topLevelMm} / Bottom ${section.levels.bottomLevelMm} mm`, 85, 'start');

    return {
      id: `SECTION ${section.id}`,
      title: `SECTION ${section.id}`,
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
