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
  type HatchDefLine,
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
  { name: 'S-CONC-PATT', aciColor: 8, lineweightMm: 0.13 },
  { name: 'S-SOIL-PATT', aciColor: 33, lineweightMm: 0.13 },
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
// STATUS: supported DXF deliverable output (target-CAD verified — the wording
// gate was cleared by user review on 2026-12-13).
//
// Consumes the versioned payload shape `axumatic.isolated-footing.drawing-2d/v1`
// via the structural interface below (schema contract pinned without coupling
// this adapter to any module package).
// ============================================================================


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

// ============================================================================
// PROFESSIONAL SHEET COMPOSITION (target-CAD drafting conventions).
//
// Layout follows standard structural detailing practice:
// - ISO 3766 marking: bar callouts carry mark, quantity, diameter and spacing,
//   attached to the bars by reference lines (leaders) when space is tight.
// - Dimensioning rules: dimension text above the dimension line and centered,
//   smaller dimensions closest to the object with overall dimensions outside,
//   first chain >= 4x text height from the object, chains spaced 3x text height,
//   extension lines gapped from the feature and overshooting the dimension line.
// - Leader notes: horizontal shoulder from the text then one inclined segment
//   terminating in a filled arrowhead at the feature.
// - Section identifiers: short thick cut lines just outside the object with
//   arrows showing the true direction of sight.
// - ISO 7200 title block bottom-right: owner, drawing number, title, sheet,
//   revision, date, creator, checked, approved, status, document type.
// - Plan upper area, sections below in rows with level tags and titles,
//   general notes above the title block band.
// - Text is target-CAD safe: printable ASCII only, with diameter/degree/plus-
//   minus written as the %%c / %%d / %%p control codes that SHX text fonts
//   render correctly (plain Unicode punctuation degrades to "?" in target CAD).
// ============================================================================

// --- Sheet-furniture metrics -------------------------------------------------
// The structure is drawn at true size (1:1 real mm). Every furniture metric
// below is paper mm x 50 — the standard plot scale is 1:50 (ISO 5455 preferred
// series; 1:50 is also the conventional foundation-plan scale). At a 1:50 plot
// these land at the intended paper sizes: text heights 3.0-5.6 mm (ISO 3098
// legible; heights were tuned at the previous half-scale composition and are
// doubled for the 1:50 standard).
const CHAR_WIDTH_FACTOR = 0.66;
const T_TITLE_MM = 280; // 5.6 mm on paper
const T_VIEW_MM = 220; // 4.4 mm
const T_LABEL_MM = 170; // 3.4 mm
const T_DIM_MM = 150; // 3.0 mm
const T_NOTE_MM = 150; // 3.0 mm
const T_BUBBLE_MM = 180; // 3.6 mm

const DIM_CHAIN_START_MM = 640;
const DIM_CHAIN_STEP_MM = 480;
const EXT_GAP_MM = 80;
const EXT_OVERSHOOT_MM = 140;
const ARROW_LEN_MM = 200;
const ARROW_HALF_W_MM = 32;

const BUBBLE_R_MM = 440;
const GRID_TAIL_MM = 1000;

const CALLOUT_ROW_MM = 660;
const CALLOUT_SHOULDER_MM = 500;
const TOP_CALLOUT_Y0_MM = 1400;
const RIGHT_CALLOUT_X0_MM = 1600;

const CUT_MARK_GAP_MM = 80;
const CUT_MARK_LEN_MM = 280;

const SECTION_ROW0_DROP_MM = 6800;
const SECTION_ROW_STEP_MM = 6400;
const SECTION_TOP_DROP_MM = 2200;
const LEVEL_TAG_X0_MM = 1400;
const LEVEL_TAG_ROW_MM = 680;

const NOTES_LINE_MM = 320;
const NOTES_WRAP_CHARS = 130;

/**
 * Cut-hatching patterns: the AutoCAD ISO pattern line families (acadiso.pat
 * values, mm at hatch scale 1) for `AR-CONC` (concrete) and `EARTH` (soil),
 * embedded as DXF pattern definition lines so the HATCH renders identically in
 * every target CAD without external .pat files and round-trips through
 * AutoCAD's own pattern editor. `patternType: 1` (predefined) + the canonical
 * pattern name keep that round-trip lossless.
 */
const CONCRETE_PATTERN_LINES_MM: readonly HatchDefLine[] = [
  {
    angle: 50.0,
    base: { x: 0.0, y: 0.0 },
    offset: { x: 182.184668996, y: -15.9390855389 },
    dashes: [19.05, -209.55],
  },
  {
    angle: 355.0,
    base: { x: 0.0, y: 0.0 },
    offset: { x: -35.243421425, y: 191.056845239 },
    dashes: [15.24, -167.64058417],
  },
  {
    angle: 100.4514447,
    base: { x: 15.182007, y: -1.3282535 },
    offset: { x: 146.9412470904, y: 175.1177519122 },
    dashes: [16.1900088, -178.0902446],
  },
  {
    angle: 46.1842,
    base: { x: 0.0, y: 50.8 },
    offset: { x: 271.0790408921, y: -42.0423279327 },
    dashes: [28.575, -314.325],
  },
  {
    angle: 96.63555761,
    base: { x: 22.5899, y: 47.2965 },
    offset: { x: 237.4041340515, y: 247.4261245977 },
    dashes: [24.28502314, -267.13560816],
  },
  {
    angle: 351.18415117,
    base: { x: 0.0, y: 50.8 },
    offset: { x: 237.404134065, y: 247.4261245855 },
    dashes: [22.85996707, -251.45973192],
  },
  {
    angle: 21.0,
    base: { x: 25.4, y: 38.1 },
    offset: { x: 151.6143912691, y: -102.2651981871 },
    dashes: [19.05, -209.55],
  },
  {
    angle: 326.0,
    base: { x: 25.4, y: 38.1 },
    offset: { x: 61.8020283476, y: 184.1879661223 },
    dashes: [15.24, -167.64],
  },
  {
    angle: 71.451445,
    base: { x: 38.0345326, y: 29.5779001 },
    offset: { x: 213.4164192787, y: 81.9227688859 },
    dashes: [16.1900088, -178.0899376],
  },
  {
    angle: 37.5,
    base: { x: 0.0, y: 0.0 },
    offset: { x: 3.0886032506, y: 84.5550388732 },
    dashes: [0.0, -165.608, 0.0, -170.18, 0.0, -168.275],
  },
  {
    angle: 7.5,
    base: { x: 0.0, y: 0.0 },
    offset: { x: 66.8196625103, y: 100.1805748181 },
    dashes: [0.0, -97.028, 0.0, -161.798, 0.0, -64.135],
  },
  {
    angle: -32.5,
    base: { x: -56.642, y: 0.0 },
    offset: { x: 135.5905951669, y: -5.7287439927 },
    dashes: [0.0, -63.5, 0.0, -198.12, 0.0, -262.89],
  },
  {
    angle: -42.5,
    base: { x: -82.042, y: 0.0 },
    offset: { x: 148.129181386, y: 25.4264910333 },
    dashes: [0.0, -82.55, 0.0, -131.572, 0.0, -186.69],
  },
];

const SOIL_PATTERN_LINES_MM: readonly HatchDefLine[] = [
  {
    angle: 0.0,
    base: { x: 0.0, y: 0.0 },
    offset: { x: 6.35, y: 6.35 },
    dashes: [6.35, -6.35],
  },
  {
    angle: 0.0,
    base: { x: 0.0, y: 2.38125 },
    offset: { x: 6.35, y: 6.35 },
    dashes: [6.35, -6.35],
  },
  {
    angle: 0.0,
    base: { x: 0.0, y: 4.7625 },
    offset: { x: 6.35, y: 6.35 },
    dashes: [6.35, -6.35],
  },
  {
    angle: 90.0,
    base: { x: 0.79375, y: 5.55625 },
    offset: { x: -6.35, y: 6.35 },
    dashes: [6.35, -6.35],
  },
  {
    angle: 90.0,
    base: { x: 3.175, y: 5.55625 },
    offset: { x: -6.35, y: 6.35 },
    dashes: [6.35, -6.35],
  },
  {
    angle: 90.0,
    base: { x: 5.55625, y: 5.55625 },
    offset: { x: -6.35, y: 6.35 },
    dashes: [6.35, -6.35],
  },
];

const CONCRETE_PATTERN_NAME = 'AR-CONC';
const SOIL_PATTERN_NAME = 'EARTH';
/** Pattern scales tuned for the sheet's stated 1:50 plot (1-2 mm marks on paper). */
const CONCRETE_HATCH_SCALE = 1;
const SOIL_HATCH_SCALE = 10;
/** Ground hatch band continues this far below the lowest concrete of the section. */
const SOIL_UNDERLAY_MM = 100;
/**
 * The band's top edge sits this far above the ground-level line and the member
 * island loops stop exactly at it. Strictly-interior islands keep the
 * odd-parity fill exact (a loop outside the band would be odd-parity filled)
 * and avoid the tangential contact that CAD hatch engines mis-render (verified
 * against ezdxf's hatching engine: an island edge coincident with the band
 * edge leaks pattern lines into the island; a clear gap renders cleanly). The
 * ground-level line strokes over the margin.
 */
const SOIL_BAND_TOP_MARGIN_MM = 0.25;

const TITLE_BLOCK_W_MM = 12400;
const TITLE_BLOCK_H_MM = 5200;
const FRAME_MARGIN_MM = 800;
const TITLE_BLOCK_CLEAR_MM = 5800;

/**
 * Target-CAD safe text: printable ASCII only. Diameter, degree and plus/minus
 * become the %%c / %%d / %%p control codes that every SHX text font renders.
 */
export function sanitizeDxfText(raw: string): string {
  let text = raw.replace(/%/g, '%%%');
  text = text.replace(/[Øø]/g, '%%c').replace(/°/g, '%%d').replace(/±/g, '%%p');
  text = text.replace(/[—–−]/g, '-').replace(/[·•]/g, '-').replace(/[×✕]/g, 'X');
  text = text.replace(/["“”«»]/g, '"').replace(/['‘’]/g, "'");
  text = text.replace(/…/g, '...').replace(/≥/g, '>=').replace(/≤/g, '<=');
  text = text.replace(/[^\x20-\x7E]/g, '-');
  return text;
}

function estimateTextWidthMm(text: string, heightMm: number): number {
  return text.length * CHAR_WIDTH_FACTOR * heightMm;
}

function spacingOfPositionsMm(positions: readonly number[]): number | null {
  if (positions.length < 2) return null;
  const step = (positions[positions.length - 1]! - positions[0]!) / (positions.length - 1);
  for (let i = 1; i < positions.length; i += 1) {
    if (Math.abs(positions[i]! - positions[i - 1]! - step) > 1) return null;
  }
  return Math.round(step);
}

/**
 * Sutherland-Hodgman clip of a polygon to an axis-aligned rectangle (mm).
 * Used to keep soil-hatch island loops inside the ground band even when a
 * member crosses the ground-level line (e.g. a buried footing).
 */
function clipPolygonToRect(
  points: readonly (readonly [number, number])[],
  uMin: number,
  uMax: number,
  yMin: number,
  yMax: number,
): (readonly [number, number])[] {
  let poly = points.map(([x, y]) => [x, y] as [number, number]);
  const clipAxis = (axis: 0 | 1, value: number, keepBelow: boolean): void => {
    const output: [number, number][] = [];
    const inside = (p: readonly [number, number]) => (keepBelow ? p[axis] <= value : p[axis] >= value);
    for (let i = 0; i < poly.length; i += 1) {
      const current = poly[i]!;
      const previous = poly[(i + poly.length - 1) % poly.length]!;
      const currentIn = inside(current);
      const previousIn = inside(previous);
      if (currentIn !== previousIn) {
        const t = (value - previous[axis]) / (current[axis] - previous[axis]);
        output.push([
          previous[0] + (current[0] - previous[0]) * t,
          previous[1] + (current[1] - previous[1]) * t,
        ]);
      }
      if (currentIn) output.push(current);
    }
    poly = output;
  };
  clipAxis(1, yMax, true);
  clipAxis(1, yMin, false);
  clipAxis(0, uMax, true);
  clipAxis(0, uMin, false);
  return poly;
}

function wrapNoteLines(text: string, maxChars: number): readonly string[] {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

/**
 * Renders the isolated-footing drawing-2d payload as a professional ASCII DXF
 * sheet in model space (1:1, `$INSUNITS` from unit preferences). Sheet
 * furniture (text, arrows, title block) is sized for the standard 1:50 plot
 * of the model (3.0-5.6 mm text on paper).
 */
export function generateFootingDeliverableDxfText(input: FootingDeliverableDxfInput): {
  readonly dxfText: string;
  readonly auditFindings: readonly AuditFinding[];
} {
  const units = input.dxfInsertUnits;
  const drawing = createStructuralCadDrawing({
    title: sanitizeDxfText(`${input.provenance.projectName} - ${input.provenance.elementMark}`),
    dxfInsertUnits: units,
    revisionId: String(input.provenance.sourceObjectRevision),
  });

  const bounds = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
    add(x: number, y: number): void {
      this.minX = Math.min(this.minX, x);
      this.minY = Math.min(this.minY, y);
      this.maxX = Math.max(this.maxX, x);
      this.maxY = Math.max(this.maxY, y);
    },
  };

  const pt = (xMm: number, yMm: number) => scaleMmPointToDxfUnits({ x: xMm, y: yMm }, units);
  const p3 = (xMm: number, yMm: number) => ({ ...pt(xMm, yMm), z: 0 });
  const len = (valueMm: number) => fromCanonicalMm(valueMm, units);

  const pushLine = (layer: string, x1: number, y1: number, x2: number, y2: number): void => {
    drawing.entities.push({
      type: 'line',
      layer,
      color: BY_LAYER,
      start: p3(x1, y1),
      end: p3(x2, y2),
    } satisfies Entity);
    bounds.add(x1, y1);
    bounds.add(x2, y2);
  };
  const pushPolyline = (
    layer: string,
    points: readonly (readonly [number, number])[],
    closed: boolean,
  ): void => {
    drawing.entities.push({
      type: 'polyline',
      layer,
      color: BY_LAYER,
      closed,
      vertices: points.map(([x, y]) => pt(x, y)),
    } satisfies Entity);
    for (const [x, y] of points) bounds.add(x, y);
  };
  const pushText = (
    layer: string,
    xMm: number,
    yMm: number,
    text: string,
    heightMm: number,
    rotationDeg = 0,
  ): void => {
    drawing.entities.push({
      type: 'text',
      layer,
      color: BY_LAYER,
      position: p3(xMm, yMm),
      text: sanitizeDxfText(text),
      height: len(heightMm),
      rotation: rotationDeg,
    } satisfies Entity);
    const width = estimateTextWidthMm(text, heightMm);
    if (rotationDeg === 0) {
      bounds.add(xMm, yMm - heightMm * 0.3);
      bounds.add(xMm + width, yMm + heightMm * 1.1);
    } else {
      bounds.add(xMm - heightMm * 1.1, yMm);
      bounds.add(xMm + heightMm * 0.3, yMm + width);
    }
  };
  const pushCircle = (layer: string, xMm: number, yMm: number, radiusMm: number): void => {
    drawing.entities.push({
      type: 'circle',
      layer,
      color: BY_LAYER,
      center: p3(xMm, yMm),
      radius: len(radiusMm),
    } satisfies Entity);
    bounds.add(xMm - radiusMm, yMm - radiusMm);
    bounds.add(xMm + radiusMm, yMm + radiusMm);
  };
  /**
   * Non-associative HATCH (cut hatching). Boundary loops carry no entity
   * handles on purpose: an associative hatch whose boundary objects are not
   * in the file is a target-CAD AUDIT error. The first loop is written with
   * the external bit — required for style 1 (outer) hatches so the target CAD
   * can name its outer ring. Pattern definition lines are embedded (mm
   * converted to drawing units) so no external .pat file is needed.
   */
  const pushHatch = (
    layer: string,
    loopsMm: readonly (readonly (readonly [number, number])[])[],
    seedMm: readonly [number, number],
    options: {
      readonly solid?: boolean;
      readonly patternName?: string;
      readonly patternLinesMm?: readonly HatchDefLine[];
      readonly scale?: number;
      readonly styleFlag?: number;
    } = {},
  ): void => {
    const solid = options.solid ?? false;
    drawing.entities.push({
      type: 'hatch',
      layer,
      color: BY_LAYER,
      patternName: solid ? 'SOLID' : (options.patternName ?? CONCRETE_PATTERN_NAME),
      solid,
      angle: 0,
      scale: solid ? 1 : (options.scale ?? 1),
      patternType: 1,
      styleFlag: options.styleFlag ?? 0,
      loops: loopsMm.map((points, index) => ({
        kind: 'polyline' as const,
        closed: true,
        vertices: points.map(([x, y]) => pt(x, y)),
        ...(index === 0 ? { external: true } : {}),
      })),
      seeds: [pt(seedMm[0], seedMm[1])],
      ...(solid
        ? {}
        : {
            definitionLines: (options.patternLinesMm ?? CONCRETE_PATTERN_LINES_MM).map((line) => ({
              angle: line.angle,
              base: pt(line.base.x, line.base.y),
              offset: pt(line.offset.x, line.offset.y),
              dashes: line.dashes.map((dash) => len(dash)),
            })),
          }),
    } satisfies Entity);
    for (const points of loopsMm) {
      for (const [x, y] of points) bounds.add(x, y);
    }
  };
  /** Axis-aligned rectangle corners (mm) as a closed hatch/polyline loop. */
  const rectLoopMm = (
    uMin: number,
    uMax: number,
    yMin: number,
    yMax: number,
  ): readonly (readonly [number, number])[] => [
    [uMin, yMin],
    [uMax, yMin],
    [uMax, yMax],
    [uMin, yMax],
  ];
  /** Seed point at the centre of a shape's bounding box (mm). */
  const bboxCenterMm = (
    points: readonly (readonly [number, number])[],
  ): readonly [number, number] => {
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  };

  /** Filled-look triangular arrowhead (two oblique segments) at a leader/dimension end. */
  const pushArrowhead = (
    layer: string,
    tipX: number,
    tipY: number,
    fromX: number,
    fromY: number,
  ): void => {
    const dx = tipX - fromX;
    const dy = tipY - fromY;
    const magnitude = Math.hypot(dx, dy) || 1;
    const ux = dx / magnitude;
    const uy = dy / magnitude;
    const baseX = tipX - ux * ARROW_LEN_MM;
    const baseY = tipY - uy * ARROW_LEN_MM;
    const px = -uy * ARROW_HALF_W_MM;
    const py = ux * ARROW_HALF_W_MM;
    pushLine(layer, tipX, tipY, baseX + px, baseY + py);
    pushLine(layer, tipX, tipY, baseX - px, baseY - py);
  };

  /** Professional dimension: extension lines, arrowheads, value above the line. */
  const pushDimension = (args: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    normalX: number;
    normalY: number;
    offsetMm: number;
    text: string;
  }): void => {
    const { x1, y1, x2, y2, normalX: nx, normalY: ny, offsetMm, text } = args;
    const d1x = x1 + nx * offsetMm;
    const d1y = y1 + ny * offsetMm;
    const d2x = x2 + nx * offsetMm;
    const d2y = y2 + ny * offsetMm;
    pushLine('S-ANNO-DIMS', x1 + nx * EXT_GAP_MM, y1 + ny * EXT_GAP_MM, d1x + nx * EXT_OVERSHOOT_MM, d1y + ny * EXT_OVERSHOOT_MM);
    pushLine('S-ANNO-DIMS', x2 + nx * EXT_GAP_MM, y2 + ny * EXT_GAP_MM, d2x + nx * EXT_OVERSHOOT_MM, d2y + ny * EXT_OVERSHOOT_MM);
    pushLine('S-ANNO-DIMS', d1x, d1y, d2x, d2y);
    pushArrowhead('S-ANNO-DIMS', d1x, d1y, d2x, d2y);
    pushArrowhead('S-ANNO-DIMS', d2x, d2y, d1x, d1y);
    const rotated = Math.abs(nx) > Math.abs(ny);
    const textWidth = estimateTextWidthMm(text, T_DIM_MM);
    if (rotated) {
      // Vertical dimension line: text parallel to the line, reading from the right.
      pushText('S-ANNO-DIMS', d1x - T_DIM_MM * 0.35 - 50, (d1y + d2y) / 2 - textWidth / 2, text, T_DIM_MM, 90);
    } else {
      pushText('S-ANNO-DIMS', (d1x + d2x) / 2 - textWidth / 2, d1y + 50, text, T_DIM_MM, 0);
    }
  };

  /** Reference-line callout (ISO 3766 marking): text, shoulder, inclined leader, arrowhead. */
  const pushCallout = (
    text: string,
    textX: number,
    textBaselineY: number,
    anchor: 'start' | 'end',
    targetX: number,
    targetY: number,
  ): void => {
    pushText('S-ANNO-TEXT', textX, textBaselineY, text, T_LABEL_MM);
    const width = estimateTextWidthMm(text, T_LABEL_MM);
    const midY = textBaselineY + T_LABEL_MM * 0.35;
    const shoulderX = anchor === 'start' ? textX : textX + width;
    const elbowX = shoulderX + (anchor === 'start' ? -CALLOUT_SHOULDER_MM : CALLOUT_SHOULDER_MM);
    pushLine('S-ANNO-DIMS', shoulderX, midY, elbowX, midY);
    pushLine('S-ANNO-DIMS', elbowX, midY, targetX, targetY);
    pushArrowhead('S-ANNO-DIMS', targetX, targetY, elbowX, midY);
  };

  /** Datum level marker: triangle on the true level; label fans out when levels are close. */
  const pushLevelTag = (xMm: number, zMm: number, labelZ: number, text: string): void => {
    pushLine('S-ANNO-DIMS', xMm - 480, zMm, xMm, zMm);
    pushLine('S-ANNO-DIMS', xMm, zMm, xMm - 180, zMm + 300);
    pushLine('S-ANNO-DIMS', xMm - 180, zMm + 300, xMm + 180, zMm + 300);
    pushLine('S-ANNO-DIMS', xMm + 180, zMm + 300, xMm, zMm);
    if (Math.abs(labelZ - zMm) > 40) {
      pushLine('S-ANNO-DIMS', xMm + 240, zMm, xMm + 240, labelZ);
    }
    pushText('S-ANNO-TEXT', xMm + 360, labelZ - 70, text, T_NOTE_MM);
  };

  const { plan } = input.drawing;
  const planLengthMm = plan.outlineMm[2]![0] - plan.outlineMm[0]![0];
  const planWidthMm = plan.outlineMm[2]![1] - plan.outlineMm[0]![1];
  const halfL = planLengthMm / 2;
  const halfW = planWidthMm / 2;

  // --- Plan geometry ---
  pushPolyline('S-CONC-OTLN', plan.outlineMm, true);
  if (plan.blinding) {
    pushPolyline('S-CONC-BLND', plan.blinding.outlineMm, true);
  }
  if (plan.pedestal) {
    pushPolyline('S-CONC-OTLN', plan.pedestal.outlineMm, true);
  }
  pushPolyline('S-CONC-OTLN', plan.column.outlineMm, true);

  if (plan.starterBars) {
    for (const [x, y] of plan.starterBars.positionsMm) {
      pushCircle('S-REBR-DOWL', x, y, plan.starterBars.barDiameterMm / 2);
    }
  }

  for (const layerSpec of plan.matLayers) {
    const rebarLayer = rebarLayerFor(layerSpec.mat, layerSpec.direction);
    for (const positionMm of layerSpec.positionsMm) {
      if (layerSpec.direction === 'alongLength') {
        const y = positionMm - halfW;
        pushLine(rebarLayer, layerSpec.runStartMm, y, layerSpec.runEndMm, y);
      } else {
        const x = positionMm - halfL;
        pushLine(rebarLayer, x, layerSpec.runStartMm, x, layerSpec.runEndMm);
      }
    }
  }

  // --- Grid axes with bubbles at one end of each axis (A vertical, 1 horizontal) ---
  if (plan.gridReference) {
    pushLine('S-GRID-AXIS', 0, -halfW - 3460, 0, halfW + CUT_MARK_GAP_MM + CUT_MARK_LEN_MM + 160);
    pushCircle('S-GRID-AXIS', 0, -halfW - 3900, BUBBLE_R_MM);
    pushText('S-ANNO-TEXT', -estimateTextWidthMm('A', T_BUBBLE_MM) / 2, -halfW - 3900 - T_BUBBLE_MM * 0.35, 'A', T_BUBBLE_MM);
    pushLine('S-GRID-AXIS', -halfL - 4460, 0, halfL + GRID_TAIL_MM, 0);
    pushCircle('S-GRID-AXIS', -halfL - 4900, 0, BUBBLE_R_MM);
    pushText('S-ANNO-TEXT', -halfL - 4900 - estimateTextWidthMm('1', T_BUBBLE_MM) / 2, -T_BUBBLE_MM * 0.35, '1', T_BUBBLE_MM);
  }

  // --- Dimension chains: bottom (lengths) and left (widths), small dims inside ---
  const horizontalDims = plan.dimensions
    .filter((d) => Math.abs(d.toMm[0] - d.fromMm[0]) >= Math.abs(d.toMm[1] - d.fromMm[1]))
    .slice()
    .sort((a, b) => Math.abs(a.toMm[0] - a.fromMm[0]) - Math.abs(b.toMm[0] - b.fromMm[0]));
  horizontalDims.forEach((dimension, index) => {
    pushDimension({
      x1: dimension.fromMm[0],
      y1: dimension.fromMm[1],
      x2: dimension.toMm[0],
      y2: dimension.toMm[1],
      normalX: 0,
      normalY: -1,
      offsetMm: dimension.fromMm[1] + halfW + DIM_CHAIN_START_MM + index * DIM_CHAIN_STEP_MM,
      text: dimension.label,
    });
  });
  const verticalDims = plan.dimensions
    .filter((d) => Math.abs(d.toMm[0] - d.fromMm[0]) < Math.abs(d.toMm[1] - d.fromMm[1]))
    .slice()
    .sort((a, b) => Math.abs(a.toMm[1] - a.fromMm[1]) - Math.abs(b.toMm[1] - b.fromMm[1]));
  verticalDims.forEach((dimension, index) => {
    pushDimension({
      x1: dimension.fromMm[0],
      y1: dimension.fromMm[1],
      x2: dimension.toMm[0],
      y2: dimension.toMm[1],
      normalX: -1,
      normalY: 0,
      offsetMm: dimension.fromMm[0] + halfL + DIM_CHAIN_START_MM + index * DIM_CHAIN_STEP_MM,
      text: dimension.label,
    });
  });

  // --- Bar callouts (ISO 3766 reference lines): above for along-length, right for along-width ---
  const matCalloutText = (g: (typeof plan.matLayers)[number]): string => {
    const spacing = spacingOfPositionsMm(g.positionsMm);
    const shape = g.barShape ?? (g.hookHeightMm > 0 ? 'u-bar' : 'straight');
    const legSuffix =
      shape === 'u-bar'
        ? ` U-HOOKS ${g.hookHeightMm}`
        : shape === 'l-bar'
          ? ` L-LEG ${g.hookHeightMm} (STAGGERED)`
          : '';
    return `${g.barMark}  ${g.count}-Ø${g.barDiameterMm}${spacing !== null ? ` @ ${spacing}` : ''}${legSuffix}${g.mat === 'top' ? ' (TOP)' : ''}`;
  };
  const topGroups = plan.matLayers
    .filter((g) => g.direction === 'alongLength')
    .slice()
    .sort((a, b) => (a.mat === 'top' ? 1 : 0) - (b.mat === 'top' ? 1 : 0));
  const TARGET_FRACTIONS: readonly number[] = [-0.4, 0.3, -0.2, 0.4, -0.32];
  topGroups.forEach((group, index) => {
    const rowY = halfW + TOP_CALLOUT_Y0_MM + index * CALLOUT_ROW_MM;
    const targetX = (TARGET_FRACTIONS[index % TARGET_FRACTIONS.length] ?? 0) * planLengthMm;
    const targetY = Math.max(...group.positionsMm.map((p) => p)) - halfW;
    pushCallout(matCalloutText(group), -halfL, rowY, 'end', targetX, targetY);
  });
  const rightGroups: readonly {
    text: string;
    targetX: number;
    targetY: number;
  }[] = [
    ...plan.matLayers
      .filter((g) => g.direction === 'alongWidth')
      .slice()
      .sort((a, b) => (a.mat === 'top' ? 1 : 0) - (b.mat === 'top' ? 1 : 0))
      .map((group, index) => ({
        text: matCalloutText(group),
        targetX: Math.max(...group.positionsMm.map((p) => p)) - halfL,
        targetY: halfW - ((index + 1) * planWidthMm) / (plan.matLayers.filter((g) => g.direction === 'alongWidth').length + (plan.starterBars ? 2 : 1)),
      })),
    ...(plan.starterBars
      ? [
          {
            text: `${plan.starterBars.barMark}  ${plan.starterBars.quantity}-Ø${plan.starterBars.barDiameterMm} STARTER BARS${plan.starterBars.shape === 'bent-90-bottom' ? ' WITH BENT FEET' : ''}`,
            targetX: plan.starterBars.positionsMm[0]?.[0] ?? 0,
            targetY: plan.starterBars.positionsMm[0]?.[1] ?? 0,
          },
        ]
      : []),
  ];
  rightGroups.forEach((entry, index) => {
    const rowY = halfW - 200 - index * CALLOUT_ROW_MM;
    pushCallout(entry.text, halfL + RIGHT_CALLOUT_X0_MM, rowY, 'start', entry.targetX, entry.targetY);
  });

  // --- View title over the plan ---
  const topStackTop = halfW + TOP_CALLOUT_Y0_MM + Math.max(0, topGroups.length - 1) * CALLOUT_ROW_MM + T_LABEL_MM;
  pushText('S-ANNO-TEXT', -estimateTextWidthMm('PLAN', T_VIEW_MM) / 2, topStackTop + 1000, 'PLAN', T_VIEW_MM);
  pushText(
    'S-ANNO-TEXT',
    -estimateTextWidthMm('SCALE 1:50', T_NOTE_MM) / 2,
    topStackTop + 440,
    'SCALE 1:50',
    T_NOTE_MM,
  );

  // --- Section cut marks just outside the plan, arrows show the true sight direction ---
  for (const section of input.drawing.sections) {
    const letter = (section.id.split('-')[0] ?? section.id.slice(0, 1)) || 'A';
    if (section.uAxis === 'x') {
      // Cut plane along x at y = 0; views drawn below, sight downward.
      for (const sideX of [-halfL - CUT_MARK_GAP_MM - CUT_MARK_LEN_MM, halfL + CUT_MARK_GAP_MM] as const) {
        pushLine('S-ANNO-DIMS', sideX, 0, sideX + CUT_MARK_LEN_MM, 0);
      }
      for (const arrowX of [-halfL - CUT_MARK_GAP_MM - CUT_MARK_LEN_MM, halfL + CUT_MARK_GAP_MM + CUT_MARK_LEN_MM] as const) {
        pushArrowhead('S-ANNO-DIMS', arrowX, 0, arrowX, 480);
        pushText('S-ANNO-TEXT', arrowX - 140, 360, letter, T_LABEL_MM);
      }
    } else {
      // Cut plane along y at x = 0; sight toward +x, view orientation retained below.
      for (const sideY of [halfW + CUT_MARK_GAP_MM, -halfW - CUT_MARK_GAP_MM - CUT_MARK_LEN_MM] as const) {
        pushLine('S-ANNO-DIMS', 0, sideY, 0, sideY + CUT_MARK_LEN_MM);
      }
      for (const arrowY of [halfW + CUT_MARK_GAP_MM + CUT_MARK_LEN_MM, -halfW - CUT_MARK_GAP_MM - CUT_MARK_LEN_MM] as const) {
        pushArrowhead('S-ANNO-DIMS', 0, arrowY, -480, arrowY);
        pushText('S-ANNO-TEXT', 520, arrowY - 60, letter, T_LABEL_MM);
      }
    }
  }

  // --- Section views below the plan (orientation retained), with titles and level tags ---
  let rowTopY = -halfW - SECTION_ROW0_DROP_MM;
  for (const section of input.drawing.sections) {
    const topZ = rowTopY - SECTION_TOP_DROP_MM;
    const sectionBaseY = topZ - plan.thicknessMm;
    const profileShifted = section.profileOutlineMm.map(
      ([u, z]) => [u, z + sectionBaseY] as const,
    );
    const blindingShifted = section.blindingProfileMm?.map(
      ([u, z]) => [u, z + sectionBaseY] as const,
    );
    const colHalf = section.columnProfileMm.widthMm / 2;
    const supportTopZ = topZ + (section.pedestalProfileMm?.heightMm ?? 0);
    const pedestalRectMm = section.pedestalProfileMm
      ? rectLoopMm(
          section.pedestalProfileMm.centerUMm - section.pedestalProfileMm.widthMm / 2,
          section.pedestalProfileMm.centerUMm + section.pedestalProfileMm.widthMm / 2,
          topZ,
          topZ + section.pedestalProfileMm.heightMm,
        )
      : undefined;
    const columnRectMm = rectLoopMm(
      section.columnProfileMm.centerUMm - colHalf,
      section.columnProfileMm.centerUMm + colHalf,
      supportTopZ,
      supportTopZ + section.columnProfileMm.pedestalHeightMm,
    );
    const uHalf = section.profileOutlineMm.reduce((max, [u]) => Math.max(max, Math.abs(u)), 0);

    // --- Cut hatching, pushed before outlines and reinforcement so those stay on top ---
    // Soil band below the ground-level line: outer loop + the cut members as
    // island loops. Odd-parity (style 0) excludes the islands exactly: the
    // member loops are interior-disjoint by construction (stacked concrete
    // only ever touches, never overlaps), which is also the portable rule
    // third-party CAD renderers implement consistently.
    if (section.groundLevelZMm !== undefined) {
      const yGl = sectionBaseY + section.groundLevelZMm;
      const lowestZMm = Math.min(
        ...profileShifted.map(([, z]) => z),
        ...(blindingShifted ? blindingShifted.map(([, z]) => z) : []),
      );
      const yBandBottom = lowestZMm - SOIL_UNDERLAY_MM;
      const bandHalfU = uHalf + 400;
      if (yGl > yBandBottom) {
        const islandLoops: (readonly (readonly [number, number])[])[] = [];
        for (const shape of [profileShifted, pedestalRectMm, columnRectMm, blindingShifted]) {
          if (!shape) continue;
          const clipped = clipPolygonToRect(shape, -bandHalfU, bandHalfU, yBandBottom, yGl);
          if (clipped.length >= 3) islandLoops.push(clipped);
        }
        pushHatch(
          'S-SOIL-PATT',
          [
            rectLoopMm(-bandHalfU, bandHalfU, yBandBottom, yGl + SOIL_BAND_TOP_MARGIN_MM),
            ...islandLoops,
          ],
          [0, yBandBottom + SOIL_UNDERLAY_MM / 2],
          {
            patternName: SOIL_PATTERN_NAME,
            patternLinesMm: SOIL_PATTERN_LINES_MM,
            scale: SOIL_HATCH_SCALE,
          },
        );
      }
    }
    // Cut concrete poche: AR-CONC on every cut profile; blinding (plain
    // concrete) gets the solid poche.
    pushHatch('S-CONC-PATT', [profileShifted], bboxCenterMm(profileShifted), {
      patternName: CONCRETE_PATTERN_NAME,
      patternLinesMm: CONCRETE_PATTERN_LINES_MM,
      scale: CONCRETE_HATCH_SCALE,
    });
    if (pedestalRectMm) {
      pushHatch('S-CONC-PATT', [pedestalRectMm], bboxCenterMm(pedestalRectMm), {
        patternName: CONCRETE_PATTERN_NAME,
        patternLinesMm: CONCRETE_PATTERN_LINES_MM,
        scale: CONCRETE_HATCH_SCALE,
      });
    }
    pushHatch('S-CONC-PATT', [columnRectMm], bboxCenterMm(columnRectMm), {
      patternName: CONCRETE_PATTERN_NAME,
      patternLinesMm: CONCRETE_PATTERN_LINES_MM,
      scale: CONCRETE_HATCH_SCALE,
    });
    if (blindingShifted) {
      pushHatch('S-CONC-PATT', [blindingShifted], bboxCenterMm(blindingShifted), { solid: true });
    }

    pushPolyline('S-CONC-OTLN', profileShifted, true);
    if (blindingShifted) {
      pushPolyline('S-CONC-BLND', blindingShifted, true);
    }
    if (pedestalRectMm) {
      pushPolyline('S-CONC-OTLN', pedestalRectMm, true);
    }
    pushPolyline('S-CONC-OTLN', columnRectMm, true);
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

    // Ground level line + datum level tags on the section's right side.
    const levelTags: readonly { z: number; text: string }[] = [
      { z: topZ, text: `TOF  ${section.levels.topLevelMm}` },
      { z: sectionBaseY, text: `BOF  ${section.levels.bottomLevelMm}` },
      ...(section.groundLevelZMm !== undefined
        ? [{ z: sectionBaseY + section.groundLevelZMm, text: `GL  ${section.groundLevelMm ?? ''}`.trim() }]
        : []),
      ...(section.blindingProfileMm
        ? [
            {
              z: sectionBaseY + Math.min(...section.blindingProfileMm.map(([, z]) => z)),
              text: `BLINDING  ${section.levels.bottomLevelMm + Math.min(...section.blindingProfileMm.map(([, z]) => z))}`,
            },
          ]
        : []),
    ].slice().sort((a, b) => b.z - a.z);
    if (section.groundLevelZMm !== undefined) {
      const uHalfG = uHalf + 400;
      pushLine('S-ANNO-DIMS', -uHalfG, sectionBaseY + section.groundLevelZMm, uHalfG, sectionBaseY + section.groundLevelZMm);
    }
    let lastLabelZ = Number.POSITIVE_INFINITY;
    for (const tag of levelTags) {
      const labelZ = Math.min(tag.z, lastLabelZ - LEVEL_TAG_ROW_MM);
      pushLevelTag(uHalf + LEVEL_TAG_X0_MM, tag.z, labelZ, tag.text);
      lastLabelZ = labelZ;
    }

    // Thickness dimension on the section's left.
    pushDimension({
      x1: -uHalf,
      y1: sectionBaseY,
      x2: -uHalf,
      y2: topZ,
      normalX: -1,
      normalY: 0,
      offsetMm: 1000,
      text: `${plan.thicknessMm}`,
    });

    // View titles.
    const titleText = `SECTION ${section.id}`;
    pushText('S-ANNO-TEXT', -estimateTextWidthMm(titleText, T_VIEW_MM) / 2, rowTopY, titleText, T_VIEW_MM);
    const subtitle = 'SCALE 1:50   LEVELS IN mm';
    pushText('S-ANNO-TEXT', -estimateTextWidthMm(subtitle, T_NOTE_MM) / 2, rowTopY - 640, subtitle, T_NOTE_MM);

    rowTopY -= SECTION_ROW_STEP_MM;
  }

  // --- General notes above the title block band ---
  const notesX = -halfL - 4900;
  let notesY = rowTopY - 1400;
  const noteLines: string[] = [];
  const pushNote = (text: string): void => {
    noteLines.push(...wrapNoteLines(text, NOTES_WRAP_CHARS));
  };
  noteLines.push('NOTES:');
  pushNote('DO NOT SCALE DRAWING. ALL DIMENSIONS ARE IN MILLIMETRES UNLESS NOTED OTHERWISE.');
  if (plan.gridReference) {
    pushNote(`GRID REFERENCE: ${plan.gridReference}`);
  }
  for (const note of plan.notes) {
    pushNote(note);
  }
  pushNote(AXUMATIC_ENGINEERING_LIMITATION_NOTICE);
  pushNote(`CUT-LENGTH METHOD: ${input.bbsMethodLabel}`);
  pushNote(`RULE PACK: ${input.provenance.rulePackLabel}`);
  pushNote(
    `SOURCE OBJECT REVISION: ${input.provenance.sourceObjectRevision} - INPUT FINGERPRINT ${input.provenance.inputFingerprint}`,
  );
  for (const line of noteLines) {
    pushText('S-ANNO-TEXT', notesX, notesY, line, line === 'NOTES:' ? T_LABEL_MM : T_NOTE_MM);
    notesY -= line === 'NOTES:' ? 760 : NOTES_LINE_MM;
  }
  const notesBottom = notesY + NOTES_LINE_MM;

  // --- Sheet frame + ISO 7200 title block (bottom-right) ---
  const frameRight = bounds.maxX + FRAME_MARGIN_MM;
  const frameTop = bounds.maxY + FRAME_MARGIN_MM;
  const frameBottom = notesBottom - TITLE_BLOCK_CLEAR_MM;
  const tbRight = frameRight;
  const tbLeft = tbRight - TITLE_BLOCK_W_MM;
  const frameLeft = Math.min(bounds.minX, tbLeft) - FRAME_MARGIN_MM;
  pushPolyline(
    'S-TITL-BLCK',
    [
      [frameLeft, frameBottom],
      [frameRight, frameBottom],
      [frameRight, frameTop],
      [frameLeft, frameTop],
    ],
    true,
  );

  const tbBottom = frameBottom;
  const tbTop = tbBottom + TITLE_BLOCK_H_MM;
  pushPolyline(
    'S-TITL-BLCK',
    [
      [tbLeft, tbBottom],
      [tbRight, tbBottom],
      [tbRight, tbTop],
      [tbLeft, tbTop],
    ],
    true,
  );

  // Row heights (top to bottom) sized to their content.
  const rowHeights: readonly number[] = [880, 1200, 760, 760, 760, 840];
  const rowTopYs: number[] = [];
  let cursorY = tbTop;
  for (const height of rowHeights) {
    rowTopYs.push(cursorY);
    cursorY -= height;
    pushLine('S-TITL-BLCK', tbLeft, cursorY, tbRight, cursorY);
  }
  const pad = 320;
  const dividerX = tbLeft + TITLE_BLOCK_W_MM * 0.62;
  pushLine('S-TITL-BLCK', dividerX, rowTopYs[0]!, dividerX, rowTopYs[0]! - rowHeights[0]!);
  pushLine('S-TITL-BLCK', dividerX, rowTopYs[2]!, dividerX, rowTopYs[2]! - rowHeights[2]!);
  pushLine('S-TITL-BLCK', dividerX, rowTopYs[3]!, dividerX, rowTopYs[3]! - rowHeights[3]!);

  const dateIso = input.provenance.generatedAtIso.slice(0, 10);
  const revIndex = input.provenance.sourceObjectRevision;
  /** Baseline sits so the text is vertically centred in its row. */
  const tbText = (rowIndex: number, xMm: number, text: string, heightMm: number): void => {
    const rowTop = rowTopYs[rowIndex]!;
    const rowBottom = rowTop - rowHeights[rowIndex]!;
    const baselineY = (rowTop + rowBottom) / 2 - heightMm * 0.35;
    pushText('S-TITL-BLCK', xMm, baselineY, text, heightMm);
  };

  tbText(0, tbLeft + pad, 'AXUMATIC', T_TITLE_MM);
  tbText(0, dividerX + pad, `PROJECT: ${input.provenance.projectName}`, T_NOTE_MM);
  tbText(1, tbLeft + pad, `ISOLATED FOOTING ${input.provenance.elementMark}`, T_VIEW_MM);
  pushText(
    'S-TITL-BLCK',
    tbLeft + pad,
    rowTopYs[1]! - rowHeights[1]! + 240,
    'PLAN, SECTIONS & REINFORCEMENT',
    T_NOTE_MM,
  );
  tbText(2, tbLeft + pad, `DWG NO: ${input.provenance.elementMark}-PLAN-REV${revIndex}`, T_LABEL_MM);
  tbText(2, dividerX + pad, `REV ${revIndex}   SCALE 1:50   SHEET 1/1`, T_LABEL_MM);
  tbText(3, tbLeft + pad, 'CREATED BY: AXUMATIC ENGINE', T_LABEL_MM);
  tbText(3, dividerX + pad, `DATE: ${dateIso}`, T_LABEL_MM);
  tbText(4, tbLeft + pad, 'CHECKED: FOR ENGINEERING REVIEW', T_LABEL_MM);
  tbText(4, dividerX + pad, 'APPROVED: FOR ENGINEERING REVIEW', T_LABEL_MM);
  tbText(
    5,
    tbLeft + pad,
    `STATUS: ${input.provenance.reviewStatus}   DOC TYPE: DETAIL DRAWING   BUILD: ${input.provenance.engineBuild}`,
    T_NOTE_MM,
  );

  return serializeDrawingToAsciiDxf(drawing);
}
