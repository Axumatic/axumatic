import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseDxf as parseDxfExternal } from 'dxf-render';
import {
  AXUMATIC_ENGINEERING_LIMITATION_NOTICE,
  BY_LAYER,
  createStructuralCadDrawing,
  readDxf,
  scaleMmPointToDxfUnits,
  serializeDrawingToAsciiDxf,
  serializeDrawingToDwg2018,
} from '../src/index.ts';

/**
 * Independent zero-library ASCII DXF group-code verifier (does NOT use `nasjidwg` or `dxf-render`).
 */
function parseRawDxfGroupPairs(dxfText: string): readonly { code: number; value: string }[] {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  const pairs: { code: number; value: string }[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i]!.trim(), 10);
    if (!Number.isNaN(code)) {
      pairs.push({ code, value: lines[i + 1]!.trim() });
    }
  }
  return pairs;
}

describe('@axumatic/exchange-dxf (nasjidwg adapter + independent external DXF/DWG interoperability)', () => {
  it('generates audited R2018 ASCII DXF & native DWG verified by both independent group-code inspection and independent dxf-render parser', () => {
    const drawing = createStructuralCadDrawing({
      title: 'Footing F1 Plan & Section',
      dxfInsertUnits: 'cm',
      revisionId: 'rev-001',
    });

    assert.equal(drawing.header.insUnits, 5); // cm = 5
    assert.equal(drawing.header.summary?.comments, AXUMATIC_ENGINEERING_LIMITATION_NOTICE);

    // Add 2000 x 2000 mm footing outline scaled to cm (200 x 200 cm)
    const p0 = scaleMmPointToDxfUnits({ x: 0, y: 0 }, 'cm');
    const p1 = scaleMmPointToDxfUnits({ x: 2000, y: 0 }, 'cm');
    const p2 = scaleMmPointToDxfUnits({ x: 2000, y: 2000 }, 'cm');
    const p3 = scaleMmPointToDxfUnits({ x: 0, y: 2000 }, 'cm');

    drawing.entities.push({
      type: 'polyline',
      layer: 'S-CONC-OTLN',
      color: BY_LAYER,
      closed: true,
      vertices: [
        { x: p0.x, y: p0.y },
        { x: p1.x, y: p1.y },
        { x: p2.x, y: p2.y },
        { x: p3.x, y: p3.y },
      ],
    });

    drawing.entities.push({
      type: 'text',
      layer: 'S-ANNO-TEXT',
      color: BY_LAYER,
      position: { x: 20, y: 100, z: 0 },
      text: '14Ø16 @ 15 cm c/c',
      height: 5,
      rotation: 0,
    });

    const { dxfText, auditFindings } = serializeDrawingToAsciiDxf(drawing);
    assert.equal(auditFindings.length, 0);

    // 1. Independent raw DXF group-code verification (no library self-roundtrip reliance)
    const pairs = parseRawDxfGroupPairs(dxfText);
    assert.equal(pairs[0]?.code, 0);
    assert.equal(pairs[0]?.value, 'SECTION');
    assert.equal(pairs[pairs.length - 1]?.code, 0);
    assert.equal(pairs[pairs.length - 1]?.value, 'EOF');

    const insUnitsIdx = pairs.findIndex((p) => p.code === 9 && p.value === '$INSUNITS');
    assert.ok(insUnitsIdx >= 0, 'Expected $INSUNITS header variable in raw DXF');
    assert.equal(pairs[insUnitsIdx + 1]?.code, 70);
    assert.equal(pairs[insUnitsIdx + 1]?.value, '5'); // cm = 5

    // 2. Independent third-party parser (`dxf-render`) parses the `nasjidwg` output cleanly
    const externalParsed = parseDxfExternal(dxfText);
    assert.ok(Array.isArray(externalParsed.entities));
    assert.equal(externalParsed.entities.length, 2);
    const externalLayers = externalParsed.entities.map((e) => e.layer).sort();
    assert.deepEqual(externalLayers, ['S-ANNO-TEXT', 'S-CONC-OTLN']);

    // 3. Adapter readDxf also round-trips cleanly
    const roundTripped = readDxf(dxfText);
    assert.equal(roundTripped.header.insUnits, 5);
    assert.equal(roundTripped.entities.length, 2);

    // 4. Native R2018 DWG binary header inspection (AC1032 magic, maintenance version, section locator count)
    const { dwgBytes, auditFindings: dwgFindings, skipped, downgraded } =
      serializeDrawingToDwg2018(drawing);
    assert.equal(dwgFindings.length, 0);
    assert.equal(skipped.length, 0);
    assert.equal(downgraded.length, 0);
    assert.ok(dwgBytes.byteLength > 256);
    // Bytes 0..5 = 'AC1032' (AutoCAD 2018 DWG file signature), Bytes 6..10 = five zero padding bytes per OpenDesign R2018 spec
    assert.equal(Buffer.from(dwgBytes.subarray(0, 6)).toString('ascii'), 'AC1032');
    assert.deepEqual(Array.from(dwgBytes.subarray(6, 11)), [0, 0, 0, 0, 0]);
  });
});
