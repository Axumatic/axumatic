/**
 * DXF / DWG CAD exchange foundation adapter (`@axumatic/exchange-dxf`, `ADR-0003`).
 * Wraps `nasjidwg` (`0.19.0`, `MIT`) with `$INSUNITS` mapping from `@axumatic/engineering-units`,
 * standard structural CAD layers, `auditDrawing()` verification, and mandatory non-certification metadata.
 */

import {
  DXF_INSUNITS_CODE,
  fromCanonicalMm,
  type LengthUnit,
} from '@axumatic/engineering-units';
import {
  BY_LAYER,
  auditDrawing,
  emptyDrawing,
  readDxf,
  writeDwg2018,
  writeDxf,
  type AuditFinding,
  type Color,
  type Drawing,
  type Entity,
  type Layer,
} from 'nasjidwg';

export const AXUMATIC_ENGINEERING_LIMITATION_NOTICE =
  'Draft for engineering review — Generated from engineer-approved inputs. Axumatic does not perform structural analysis or certify structural adequacy.';

export interface StructuralCadLayerSpec {
  readonly name: string;
  readonly aciColor: number;
  readonly lineweightMm: number;
  readonly linetype?: string;
}

export const STANDARD_STRUCTURAL_DXF_LAYERS: readonly StructuralCadLayerSpec[] = Object.freeze([
  { name: 'S-CONC-OTLN', aciColor: 7, lineweightMm: 0.35 },
  { name: 'S-CONC-HIDD', aciColor: 8, lineweightMm: 0.18, linetype: 'DASHED' },
  { name: 'S-REBR-MAIN', aciColor: 1, lineweightMm: 0.5 },
  { name: 'S-REBR-DIST', aciColor: 4, lineweightMm: 0.35 },
  { name: 'S-REBR-TOP', aciColor: 6, lineweightMm: 0.35, linetype: 'DASHED' },
  { name: 'S-REBR-DOWL', aciColor: 30, lineweightMm: 0.5 },
  { name: 'S-CONC-BLND', aciColor: 8, lineweightMm: 0.18, linetype: 'DASHED' },
  { name: 'S-ANNO-DIMS', aciColor: 3, lineweightMm: 0.18 },
  { name: 'S-ANNO-TEXT', aciColor: 7, lineweightMm: 0.25 },
  { name: 'S-GRID-AXIS', aciColor: 8, lineweightMm: 0.13, linetype: 'CENTER' },
  { name: 'S-TITL-BLCK', aciColor: 7, lineweightMm: 0.25 },
]);

export function createStructuralCadDrawing(options: {
  readonly title: string;
  readonly dxfInsertUnits: LengthUnit;
  readonly revisionId?: string;
}): Drawing {
  const drawing = emptyDrawing();
  drawing.header.version = 'R2018';
  drawing.header.insUnits = DXF_INSUNITS_CODE[options.dxfInsertUnits];
  drawing.header.summary = {
    title: options.title,
    subject: 'Structural Reinforcement Detailing Sheet',
    comments: AXUMATIC_ENGINEERING_LIMITATION_NOTICE,
    ...(options.revisionId ? { revisionNumber: options.revisionId } : {}),
  };

  drawing.linetypes.push(
    {
      name: 'DASHED',
      description: 'Dashed __ __ __',
      pattern: [5, -2.5],
    },
    {
      name: 'CENTER',
      description: 'Center ____ _ ____',
      pattern: [12, -3, 2, -3],
    },
  );

  const existingLayerNames = new Set(drawing.layers.map((l) => l.name.toUpperCase()));
  for (const spec of STANDARD_STRUCTURAL_DXF_LAYERS) {
    if (existingLayerNames.has(spec.name.toUpperCase())) continue;
    const color: Color = { kind: 'aci', index: spec.aciColor };
    const layer: Layer = {
      name: spec.name,
      color,
      on: true,
      frozen: false,
      locked: false,
      plottable: true,
      lineweight: spec.lineweightMm,
      ...(spec.linetype ? { linetype: spec.linetype } : {}),
    };
    drawing.layers.push(layer);
  }

  return drawing;
}

/** Converts canonical `mm` coordinates to target DXF `$INSUNITS` drawing units. */
export function scaleMmPointToDxfUnits(
  ptMm: { readonly x: number; readonly y: number; readonly z?: number },
  dxfInsertUnits: LengthUnit,
): { x: number; y: number; z: number } {
  return {
    x: fromCanonicalMm(ptMm.x, dxfInsertUnits),
    y: fromCanonicalMm(ptMm.y, dxfInsertUnits),
    z: fromCanonicalMm(ptMm.z ?? 0, dxfInsertUnits),
  };
}

export function serializeDrawingToAsciiDxf(drawing: Drawing): {
  readonly dxfText: string;
  readonly auditFindings: readonly AuditFinding[];
} {
  const findings = auditDrawing(drawing);
  const dxfText = writeDxf(drawing);
  return Object.freeze({
    dxfText,
    auditFindings: Object.freeze(findings),
  });
}

export function serializeDrawingToDwg2018(drawing: Drawing): {
  readonly dwgBytes: Uint8Array;
  readonly skipped: readonly string[];
  readonly downgraded: readonly string[];
  readonly auditFindings: readonly AuditFinding[];
} {
  const findings = auditDrawing(drawing);
  const result = writeDwg2018(drawing);
  return Object.freeze({
    dwgBytes: result.data,
    skipped: Object.freeze(result.skipped),
    downgraded: Object.freeze(result.downgraded),
    auditFindings: Object.freeze(findings),
  });
}

export { BY_LAYER, auditDrawing, readDxf, type AuditFinding, type Drawing, type Entity };

// ============================================================================
// DELIVERABLE DXF FROM THE DRAWING-2D ARTIFACT PAYLOAD (V1 output package).
//
// PR-006 STATUS: DXF output is EXPERIMENTAL until the selected implementation
// passes target-CAD compatibility checks (entity/layer/unit/text/dimension
// fixtures in real CAD applications). Target products and drafting conventions
// remain an OPEN input (requirements open-input #5), so this exporter must not
// be advertised as supported DXF deliverable output yet.
//
// Consumes the versioned payload shape `axumatic.isolated-footing.drawing-2d/v1`
// via the structural interface below (schema contract pinned without coupling
// this adapter to any module package).
// ============================================================================

export const DXF_COMPATIBILITY_STATUS = 'experimental-pending-target-cad-verification' as const;

export const DXF_EXPERIMENTAL_NOTICE =
  'EXPERIMENTAL DXF EXPORT — pending target-CAD compatibility verification (PR-006). ' +
  'Entity, layer, unit, text and dimension conventions require target-application review before use as a supported deliverable.';

export interface DeliverableExportProvenance {
  readonly projectName: string;
  readonly elementMark: string;
  readonly sourceObjectRevision: number;
  readonly inputFingerprint: string;
  readonly rulePackLabel: string;
  readonly engineBuild: string;
  readonly generatedAtIso: string;
  readonly reviewStatus: string;
}

/** Structural pin of `axumatic.isolated-footing.drawing-2d/v1` plan data (keep in sync with the module payload schema). */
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

export interface FootingDeliverableDxfInput {
  readonly provenance: DeliverableExportProvenance;
  readonly dxfInsertUnits: LengthUnit;
  readonly drawing: FootingDrawing2DPayloadV1;
  /** Full BBS cut-length method disclosure label placed in the notes block. */
  readonly bbsMethodLabel: string;
}

/** FILE-005: revision-stamped export names so regeneration never silently overwrites a frozen deliverable. */
export function defaultDeliverableDxfFileName(
  provenance: Pick<DeliverableExportProvenance, 'elementMark' | 'sourceObjectRevision'>,
): string {
  const safeMark = provenance.elementMark.replace(/[^A-Za-z0-9._-]+/g, '_');
  return `${safeMark}-plan-rev${provenance.sourceObjectRevision}.dxf`;
}

function rebarLayerFor(mat: 'bottom' | 'top' | undefined, direction: 'alongLength' | 'alongWidth'): string {
  return mat === 'top' ? 'S-REBR-TOP' : REBAR_LAYER_BY_DIRECTION[direction];
}

const REBAR_LAYER_BY_DIRECTION = {
  alongLength: 'S-REBR-MAIN',
  alongWidth: 'S-REBR-DIST',
} as const;

const SECTION_GAP_MM = 1200;
const NOTE_LINE_MM = 400;
const TEXT_NOTE_MM = 150;
const TEXT_LABEL_MM = 200;

/**
 * Renders the isolated-footing drawing-2d payload as an ASCII DXF drawing in model
 * space (1:1, `$INSUNITS` from unit preferences) on the standard structural CAD
 * layers: concrete outlines, rebar per direction, annotations, dimensions and a
 * title block carrying provenance and review status.
 */
export function generateFootingDeliverableDxfText(input: FootingDeliverableDxfInput): {
  readonly dxfText: string;
  readonly auditFindings: readonly AuditFinding[];
} {
  const units = input.dxfInsertUnits;
  const drawing = createStructuralCadDrawing({
    title: `${input.provenance.projectName} — ${input.provenance.elementMark}`,
    dxfInsertUnits: units,
    revisionId: String(input.provenance.sourceObjectRevision),
  });

  const pt = (xMm: number, yMm: number) => scaleMmPointToDxfUnits({ x: xMm, y: yMm }, units);
  const p3 = (xMm: number, yMm: number) => ({ ...pt(xMm, yMm), z: 0 });
  const len = (valueMm: number) => fromCanonicalMm(valueMm, units);
  const pushLine = (layer: string, x1: number, y1: number, x2: number, y2: number) => {
    drawing.entities.push({
      type: 'line',
      layer,
      color: BY_LAYER,
      start: p3(x1, y1),
      end: p3(x2, y2),
    } satisfies Entity);
  };
  const pushPolyline = (layer: string, points: readonly (readonly [number, number])[], closed: boolean) => {
    drawing.entities.push({
      type: 'polyline',
      layer,
      color: BY_LAYER,
      closed,
      vertices: points.map(([x, y]) => pt(x, y)),
    } satisfies Entity);
  };
  const pushText = (layer: string, xMm: number, yMm: number, text: string, heightMm: number) => {
    drawing.entities.push({
      type: 'text',
      layer,
      color: BY_LAYER,
      position: p3(xMm, yMm),
      text,
      height: len(heightMm),
      rotation: 0,
    } satisfies Entity);
  };
  const pushCircle = (layer: string, xMm: number, yMm: number, radiusMm: number) => {
    drawing.entities.push({
      type: 'circle',
      layer,
      color: BY_LAYER,
      center: p3(xMm, yMm),
      radius: len(radiusMm),
    } satisfies Entity);
  };

  const { plan } = input.drawing;
  const planLengthMm = plan.outlineMm[2]![0] - plan.outlineMm[0]![0];
  const planWidthMm = plan.outlineMm[2]![1] - plan.outlineMm[0]![1];

  // --- Plan ---
  pushPolyline('S-CONC-OTLN', plan.outlineMm, true);
  if (plan.blinding) {
    pushPolyline('S-CONC-BLND', plan.blinding.outlineMm, true);
  }
  if (plan.pedestal) {
    pushPolyline('S-CONC-OTLN', plan.pedestal.outlineMm, true);
  }
  pushPolyline('S-CONC-OTLN', plan.column.outlineMm, true);
  if (plan.gridReference) {
    pushText('S-ANNO-TEXT', plan.outlineMm[2]![0] - 600, plan.outlineMm[2]![1] + 350, `GRID ${plan.gridReference}`, TEXT_LABEL_MM);
  }
  if (plan.starterBars) {
    for (const [x, y] of plan.starterBars.positionsMm) {
      pushCircle('S-REBR-DOWL', x, y, plan.starterBars.barDiameterMm / 2);
    }
    const anchor = plan.starterBars.positionsMm[0] ?? [0, 0];
    pushText(
      'S-ANNO-TEXT',
      anchor[0] + 250,
      anchor[1] + 250,
      `${plan.starterBars.barMark} · ${plan.starterBars.callout}`,
      TEXT_NOTE_MM,
    );
  }

  for (const layerSpec of plan.matLayers) {
    const rebarLayer = rebarLayerFor(layerSpec.mat, layerSpec.direction);
    for (const positionMm of layerSpec.positionsMm) {
      if (layerSpec.direction === 'alongLength') {
        const y = positionMm - planWidthMm / 2;
        pushLine(rebarLayer, layerSpec.runStartMm, y, layerSpec.runEndMm, y);
      } else {
        const x = positionMm - planLengthMm / 2;
        pushLine(rebarLayer, x, layerSpec.runStartMm, x, layerSpec.runEndMm);
      }
    }
    // Group mark callout near the first bar (all bars of the group share the mark).
    const first = layerSpec.positionsMm[0] ?? 0;
    const mid = (layerSpec.runStartMm + layerSpec.runEndMm) / 2;
    const label = `${layerSpec.barMark} · ${layerSpec.count}× Ø${layerSpec.barDiameterMm}${layerSpec.hookHeightMm > 0 ? ` U-hooks ${layerSpec.hookHeightMm}` : ''}${layerSpec.mat === 'top' ? ' (TOP)' : ''}`;
    if (layerSpec.direction === 'alongLength') {
      pushText('S-ANNO-TEXT', mid, first - planWidthMm / 2 + 250, label, TEXT_LABEL_MM);
    } else {
      pushText('S-ANNO-TEXT', first - planLengthMm / 2 + 250, mid, label, TEXT_LABEL_MM);
    }
  }

  // Dimensions (explicit dimension geometry + text labels on the annotation layers).
  for (const dimension of plan.dimensions) {
    const [x1, y1] = dimension.fromMm;
    const [x2, y2] = dimension.toMm;
    pushLine('S-ANNO-DIMS', x1, y1, x2, y2);
    const horizontal = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
    const offsetX = horizontal ? 0 : 300;
    const offsetY = horizontal ? 300 : 0;
    pushText(
      'S-ANNO-DIMS',
      (x1 + x2) / 2 + offsetX,
      (y1 + y2) / 2 + offsetY,
      dimension.label,
      TEXT_NOTE_MM,
    );
  }

  // --- Sections (below the plan, u-axis horizontal, z up from the footing bottom face) ---
  let sectionBaseY = -(planWidthMm / 2) - SECTION_GAP_MM - plan.thicknessMm;
  for (const section of input.drawing.sections) {
    const profileShifted = section.profileOutlineMm.map(
      ([u, z]) => [u, z + sectionBaseY] as const,
    );
    pushPolyline('S-CONC-OTLN', profileShifted, true);
    if (section.blindingProfileMm) {
      pushPolyline(
        'S-CONC-BLND',
        section.blindingProfileMm.map(([u, z]) => [u, z + sectionBaseY] as const),
        true,
      );
    }
    // Pedestal prism + column stub above its support.
    const colHalf = section.columnProfileMm.widthMm / 2;
    const topZ = sectionBaseY + plan.thicknessMm;
    let supportTopZ = topZ;
    if (section.pedestalProfileMm) {
      const pedHalf = section.pedestalProfileMm.widthMm / 2;
      pushPolyline(
        'S-CONC-OTLN',
        [
          [section.pedestalProfileMm.centerUMm - pedHalf, topZ],
          [section.pedestalProfileMm.centerUMm + pedHalf, topZ],
          [section.pedestalProfileMm.centerUMm + pedHalf, topZ + section.pedestalProfileMm.heightMm],
          [section.pedestalProfileMm.centerUMm - pedHalf, topZ + section.pedestalProfileMm.heightMm],
        ],
        true,
      );
      supportTopZ = topZ + section.pedestalProfileMm.heightMm;
    }
    pushPolyline(
      'S-CONC-OTLN',
      [
        [section.columnProfileMm.centerUMm - colHalf, supportTopZ],
        [section.columnProfileMm.centerUMm + colHalf, supportTopZ],
        [section.columnProfileMm.centerUMm + colHalf, supportTopZ + section.columnProfileMm.pedestalHeightMm],
        [section.columnProfileMm.centerUMm - colHalf, supportTopZ + section.columnProfileMm.pedestalHeightMm],
      ],
      true,
    );
    for (const bar of section.inPlaneBars) {
      pushLine(
        rebarLayerFor(bar.mat, bar.direction),
        bar.uFromMm,
        sectionBaseY + bar.zCenterMm,
        bar.uToMm,
        sectionBaseY + bar.zCenterMm,
      );
    }
    for (const bar of section.piercingBars) {
      pushCircle(
        rebarLayerFor(bar.mat, bar.direction),
        bar.uPositionMm,
        sectionBaseY + bar.zCenterMm,
        bar.barDiameterMm / 2,
      );
    }
    for (const dowel of section.dowels ?? []) {
      pushLine(
        'S-REBR-DOWL',
        dowel.uPositionMm,
        sectionBaseY + dowel.zFromMm,
        dowel.uPositionMm,
        sectionBaseY + dowel.zToMm,
      );
      if (dowel.hookUMm !== 0) {
        pushLine(
          'S-REBR-DOWL',
          dowel.uPositionMm,
          sectionBaseY + dowel.zFromMm,
          dowel.uPositionMm + dowel.hookUMm,
          sectionBaseY + dowel.zFromMm,
        );
      }
    }
    if (section.groundLevelZMm !== undefined) {
      const uHalfG = Math.abs(section.profileOutlineMm[0]![0]) + 300;
      pushLine(
        'S-CONC-BLND',
        -uHalfG,
        sectionBaseY + section.groundLevelZMm,
        uHalfG,
        sectionBaseY + section.groundLevelZMm,
      );
      pushText(
        'S-ANNO-TEXT',
        uHalfG + 100,
        sectionBaseY + section.groundLevelZMm,
        `GL ${section.groundLevelMm ?? ''}`.trim(),
        TEXT_NOTE_MM,
      );
    }
    const uHalf = Math.abs(section.profileOutlineMm[0]![0]);
    pushText(
      'S-ANNO-TEXT',
      -uHalf,
      topZ + 300,
      `SECTION ${section.id}  (Top ${section.levels.topLevelMm} / Bottom ${section.levels.bottomLevelMm} mm)`,
      TEXT_LABEL_MM,
    );
    sectionBaseY -= SECTION_GAP_MM + plan.thicknessMm;
  }

  // --- Notes block ---
  const notes: string[] = [
    AXUMATIC_ENGINEERING_LIMITATION_NOTICE,
    DXF_EXPERIMENTAL_NOTICE,
    ...plan.notes,
    `Cut-length method: ${input.bbsMethodLabel}`,
    `Rule pack: ${input.provenance.rulePackLabel}`,
    `Source object revision: ${input.provenance.sourceObjectRevision} — input fingerprint ${input.provenance.inputFingerprint}`,
  ];
  let noteY = sectionBaseY - SECTION_GAP_MM;
  for (const note of notes) {
    pushText('S-ANNO-TEXT', -(planLengthMm / 2), noteY, note, TEXT_NOTE_MM);
    noteY -= NOTE_LINE_MM;
  }

  // --- Title block (S-TITL-BLCK) ---
  const titleWidthMm = Math.max(planLengthMm, 6000);
  const titleHeightMm = 1600;
  const titleY = noteY - 400 - titleHeightMm;
  pushPolyline(
    'S-TITL-BLCK',
    [
      [-(planLengthMm / 2), titleY],
      [-(planLengthMm / 2) + titleWidthMm, titleY],
      [-(planLengthMm / 2) + titleWidthMm, titleY + titleHeightMm],
      [-(planLengthMm / 2), titleY + titleHeightMm],
    ],
    true,
  );
  const titleLines = [
    `PROJECT: ${input.provenance.projectName}`,
    `DRAWING: ${input.provenance.elementMark} — ISOLATED FOOTING PLAN & SECTIONS`,
    `REVISION: ${input.provenance.sourceObjectRevision}   UNITS: mm (canonical) / $INSUNITS ${units}`,
    `STATUS: ${input.provenance.reviewStatus}`,
    `GENERATED: ${input.provenance.generatedAtIso}   BUILD: ${input.provenance.engineBuild}`,
    AXUMATIC_ENGINEERING_LIMITATION_NOTICE,
  ];
  titleLines.forEach((line, index) => {
    pushText('S-TITL-BLCK', -(planLengthMm / 2) + 250, titleY + titleHeightMm - 350 - index * 250, line, TEXT_NOTE_MM);
  });

  return serializeDrawingToAsciiDxf(drawing);
}
