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
