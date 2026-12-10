import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseStructuralDxfSheet } from '../src/index.ts';

const SAMPLE_FOOTING_DXF = [
  '0', 'SECTION',
  '2', 'HEADER',
  '9', '$INSUNITS',
  '70', '4',
  '0', 'ENDSEC',
  '0', 'SECTION',
  '2', 'TABLES',
  '0', 'TABLE',
  '2', 'LAYER',
  '70', '2',
  '0', 'LAYER',
  '2', 'S-CONC-OTLN',
  '70', '0',
  '62', '7',
  '6', 'CONTINUOUS',
  '0', 'LAYER',
  '2', 'S-REBR-MAIN',
  '70', '0',
  '62', '1',
  '6', 'CONTINUOUS',
  '0', 'ENDTAB',
  '0', 'ENDSEC',
  '0', 'SECTION',
  '2', 'ENTITIES',
  '0', 'LINE',
  '5', '101',
  '8', 'S-CONC-OTLN',
  '10', '0',
  '20', '0',
  '11', '2000',
  '21', '0',
  '0', 'LINE',
  '5', '102',
  '8', 'S-REBR-MAIN',
  '10', '50',
  '20', '58',
  '11', '1950',
  '21', '58',
  '0', 'ENDSEC',
  '0', 'EOF',
].join('\n');

describe('@axumatic/viewer-2d (dxf-render 1.7.2 + three 0.187.0 integration)', () => {
  it('parses structural DXF sheets, extracts layers, and builds entity & spatial picking indices', () => {
    const parsed = parseStructuralDxfSheet(SAMPLE_FOOTING_DXF, 'footing-f1.dxf');
    assert.equal(parsed.entityCount, 2);
    assert.deepEqual(parsed.layerNames, ['S-CONC-OTLN', 'S-REBR-MAIN']);
    assert.equal(parsed.statistics.totalEntities, 2);
    assert.ok(parsed.pickingIndex.entries.length === 2);
  });
});
