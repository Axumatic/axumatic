/**
 * 2D CAD Sheet Viewer adapter (`@axumatic/viewer-2d`, `ADR-0003`).
 * Wraps `dxf-render` (`1.7.2`, `MIT`) + `three` (`0.187.0`, `MIT`) for parsing DXF sheets,
 * indexing entities/layers for selection & picking, and building Three.js 2D scene graphs.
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
// ISOLATED-FOOTING SHEET VIEW MODEL (PR-004: plan, sections, dimensions,
// annotations). Pure payload -> view-model transform with LOCAL structural types
// pinning `axumatic.isolated-footing.drawing-2d/v1` (keep in sync with the
// module payload schema and the exchange-* deliverable pins). Coordinates are
// millimetres in the payload's view frame: plan X right / Y up, sections U
// right / Z up from the footing bottom face. Renderers own colors and the Y
// flip into screen space.
// ============================================================================

export type SheetLayer =
  | 'concrete'
  | 'construction'
  | 'rebar-main'
  | 'rebar-dist'
  | 'rebar-top'
  | 'rebar-starter'
  | 'annotation';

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
}

export type SheetPrimitive = SheetPolyline | SheetCircle | SheetText;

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

const REBAR_SHEET_LAYER = {
  alongLength: 'rebar-main',
  alongWidth: 'rebar-dist',
} as const satisfies Record<'alongLength' | 'alongWidth', SheetLayer>;

function matSheetLayer(mat: 'bottom' | 'top' | undefined, direction: 'alongLength' | 'alongWidth'): SheetLayer {
  if (mat === 'top') return 'rebar-top';
  return REBAR_SHEET_LAYER[direction];
}

function paddedViewBox(
  points: readonly (readonly [number, number])[],
  padRatio = 0.12,
): Sheet2DView['viewBoxMm'] {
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

/**
 * Builds the deterministic PR-004 sheet view model for an isolated footing:
 * plan with mat bars, mark callouts, hook symbols and dimension lines, plus one
 * section view per specified section (profiles, in-plane bars, piercing bars,
 * level labels).
 */
export function buildFootingSheetViewModel(
  drawing: FootingDrawing2DPayloadV1,
  elementMark: string,
): FootingSheetViewModel {
  const { plan } = drawing;
  const primitives: SheetPrimitive[] = [];
  const allPoints: (readonly [number, number])[] = [...plan.outlineMm];

  // --- Concrete outline + column projection ---
  primitives.push({ kind: 'polyline', layer: 'concrete', pointsMm: plan.outlineMm, closed: true });
  if (plan.blinding) {
    primitives.push({ kind: 'polyline', layer: 'construction', pointsMm: plan.blinding.outlineMm, closed: true });
  }
  if (plan.pedestal) {
    primitives.push({ kind: 'polyline', layer: 'concrete', pointsMm: plan.pedestal.outlineMm, closed: true });
  }
  primitives.push({ kind: 'polyline', layer: 'concrete', pointsMm: plan.column.outlineMm, closed: true });
  if (plan.gridReference) {
    primitives.push({
      kind: 'text',
      layer: 'annotation',
      positionMm: [plan.outlineMm[2]![0], plan.outlineMm[2]![1] + 420],
      text: `GRID ${plan.gridReference}`,
      heightMm: 160,
    });
    allPoints.push([plan.outlineMm[2]![0], plan.outlineMm[2]![1] + 580]);
  }

  // --- Starter bars (plan dots at exact positions + callout) ---
  if (plan.starterBars) {
    for (const [x, y] of plan.starterBars.positionsMm) {
      primitives.push({
        kind: 'circle',
        layer: 'rebar-starter',
        centerMm: [x, y],
        radiusMm: Math.max(plan.starterBars.barDiameterMm / 2, 40),
      });
    }
    const anchor = plan.starterBars.positionsMm[0] ?? [0, 0];
    primitives.push({
      kind: 'text',
      layer: 'annotation',
      positionMm: [anchor[0] + 260, anchor[1] + 260],
      text: `${plan.starterBars.barMark} · ${plan.starterBars.callout}`,
      heightMm: 140,
    });
  }

  // --- Mat layers: bar lines, mark callouts, hook symbols ---
  for (const layerSpec of plan.matLayers) {
    const layer = matSheetLayer(layerSpec.mat, layerSpec.direction);
    for (const positionMm of layerSpec.positionsMm) {
      const run: (readonly [number, number])[] =
        layerSpec.direction === 'alongLength'
          ? [
              [layerSpec.runStartMm, positionMm - planWidthHalf(drawing) ],
              [layerSpec.runEndMm, positionMm - planWidthHalf(drawing)],
            ]
          : [
              [positionMm - planLengthHalf(drawing), layerSpec.runStartMm],
              [positionMm - planLengthHalf(drawing), layerSpec.runEndMm],
            ];
      primitives.push({ kind: 'polyline', layer, pointsMm: run, closed: false });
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
          primitives.push({ kind: 'polyline', layer, pointsMm: hook, closed: false });
        }
      }
    }
    // Group mark callout at the first bar (all bars of the group share the mark).
    const first = layerSpec.positionsMm[0] ?? 0;
    const mid = (layerSpec.runStartMm + layerSpec.runEndMm) / 2;
    const label = layerSpec.callout
      ? `${layerSpec.barMark} · ${layerSpec.count}× ${layerSpec.callout}${layerSpec.hookHeightMm > 0 ? ` U${layerSpec.hookHeightMm}` : ''}`
      : `${layerSpec.barMark} · ${layerSpec.count}× Ø${layerSpec.barDiameterMm}${layerSpec.hookHeightMm > 0 ? ` U${layerSpec.hookHeightMm}` : ''}`;
    const position: readonly [number, number] =
      layerSpec.direction === 'alongLength'
        ? [mid, first - planWidthHalf(drawing) + 260]
        : [first - planLengthHalf(drawing) + 260, mid];
    primitives.push({ kind: 'text', layer: 'annotation', positionMm: position, text: label, heightMm: 150 });
  }

  // --- Dimensions (labelled dimension lines) ---
  for (const dimension of plan.dimensions) {
    primitives.push({
      kind: 'polyline',
      layer: 'annotation',
      pointsMm: [dimension.fromMm, dimension.toMm],
      closed: false,
    });
    const horizontal = Math.abs(dimension.toMm[0] - dimension.fromMm[0]) >= Math.abs(dimension.toMm[1] - dimension.fromMm[1]);
    const offsetX = horizontal ? 0 : 320;
    const offsetY = horizontal ? 320 : 0;
    primitives.push({
      kind: 'text',
      layer: 'annotation',
      positionMm: [
        (dimension.fromMm[0] + dimension.toMm[0]) / 2 + offsetX,
        (dimension.fromMm[1] + dimension.toMm[1]) / 2 + offsetY,
      ],
      text: dimension.label,
      heightMm: 130,
    });
    allPoints.push(dimension.fromMm, dimension.toMm);
  }

  const planView: Sheet2DView = {
    id: 'PLAN',
    title: `PLAN — ${elementMark} · ${plan.thicknessMm} mm · ${plan.concreteGradeId}`,
    viewBoxMm: paddedViewBox(allPoints),
    primitives,
  };

  // --- Section views ---
  const sectionViews: Sheet2DView[] = drawing.sections.map((section) => {
    const sectionPrimitives: SheetPrimitive[] = [];
    const points: (readonly [number, number])[] = [...section.profileOutlineMm];
    sectionPrimitives.push({
      kind: 'polyline',
      layer: 'concrete',
      pointsMm: section.profileOutlineMm,
      closed: true,
    });
    const colHalf = section.columnProfileMm.widthMm / 2;
    const topZ = Math.max(...section.profileOutlineMm.map((p) => p[1]));
    let supportTopZ = topZ;
    if (section.pedestalProfileMm) {
      const pedHalf = section.pedestalProfileMm.widthMm / 2;
      const pedestalProjection: (readonly [number, number])[] = [
        [section.pedestalProfileMm.centerUMm - pedHalf, topZ],
        [section.pedestalProfileMm.centerUMm + pedHalf, topZ],
        [section.pedestalProfileMm.centerUMm + pedHalf, topZ + section.pedestalProfileMm.heightMm],
        [section.pedestalProfileMm.centerUMm - pedHalf, topZ + section.pedestalProfileMm.heightMm],
      ];
      sectionPrimitives.push({ kind: 'polyline', layer: 'concrete', pointsMm: pedestalProjection, closed: true });
      points.push(...pedestalProjection);
      supportTopZ = topZ + section.pedestalProfileMm.heightMm;
    }
    const columnProjection: (readonly [number, number])[] = [
      [section.columnProfileMm.centerUMm - colHalf, supportTopZ],
      [section.columnProfileMm.centerUMm + colHalf, supportTopZ],
      [section.columnProfileMm.centerUMm + colHalf, supportTopZ + section.columnProfileMm.pedestalHeightMm],
      [section.columnProfileMm.centerUMm - colHalf, supportTopZ + section.columnProfileMm.pedestalHeightMm],
    ];
    sectionPrimitives.push({ kind: 'polyline', layer: 'concrete', pointsMm: columnProjection, closed: true });
    points.push(...columnProjection);

    if (section.blindingProfileMm) {
      sectionPrimitives.push({
        kind: 'polyline',
        layer: 'construction',
        pointsMm: section.blindingProfileMm,
        closed: true,
      });
      points.push(...section.blindingProfileMm);
    }

    for (const bar of section.inPlaneBars) {
      sectionPrimitives.push({
        kind: 'polyline',
        layer: matSheetLayer(bar.mat, bar.direction),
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
        layer: matSheetLayer(bar.mat, bar.direction),
        centerMm: [bar.uPositionMm, bar.zCenterMm],
        radiusMm: Math.max(bar.barDiameterMm / 2, 40),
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
    if (section.groundLevelZMm !== undefined) {
      const minX = Math.min(...points.map((p) => p[0]));
      const maxX = Math.max(...points.map((p) => p[0]));
      sectionPrimitives.push({
        kind: 'polyline',
        layer: 'construction',
        pointsMm: [
          [minX, section.groundLevelZMm],
          [maxX, section.groundLevelZMm],
        ],
        closed: false,
      });
      sectionPrimitives.push({
        kind: 'text',
        layer: 'annotation',
        positionMm: [maxX + 120, section.groundLevelZMm],
        text: `GL ${section.groundLevelMm ?? ''}`.trim(),
        heightMm: 110,
      });
    }
    sectionPrimitives.push({
      kind: 'text',
      layer: 'annotation',
      positionMm: [Math.min(...points.map((p) => p[0])), topZ + 260],
      text: `SECTION ${section.id}`,
      heightMm: 180,
    });
    sectionPrimitives.push({
      kind: 'text',
      layer: 'annotation',
      positionMm: [Math.min(...points.map((p) => p[0])), -260],
      text: `Top ${section.levels.topLevelMm} / Bottom ${section.levels.bottomLevelMm} mm`,
      heightMm: 120,
    });

    return {
      id: `SECTION ${section.id}`,
      title: `SECTION ${section.id}`,
      viewBoxMm: paddedViewBox(points),
      primitives: sectionPrimitives,
    };
  });

  return Object.freeze({
    schema: 'axumatic.isolated-footing.drawing-2d/v1' as const,
    elementMark,
    views: Object.freeze([planView, ...sectionViews]),
    notes: Object.freeze([...plan.notes]),
  });
}

function planLengthHalf(drawing: FootingDrawing2DPayloadV1): number {
  return Math.abs(drawing.plan.outlineMm[0]![0]);
}

function planWidthHalf(drawing: FootingDrawing2DPayloadV1): number {
  return Math.abs(drawing.plan.outlineMm[0]![1]);
}
