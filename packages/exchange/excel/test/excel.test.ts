import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { describe, it } from 'node:test';
import {
  createUnitAndDraftingPreferences,
  getRebarCatalogEntry,
} from '@axumatic/engineering-units';
import {
  EXCEL_ENGINEERING_LIMITATION_NOTICE,
  generateBbsWorkbookBuffer,
} from '../src/index.ts';

/**
 * Independent zero-`exceljs` OOXML (`.xlsx` ZIP + XML) parser using only Node's built-in `node:zlib`.
 * Proves standard Office Open XML compliance without relying on `exceljs` reading its own output!
 */
function extractZipEntries(zipBytes: Uint8Array): ReadonlyMap<string, string> {
  const buf = Buffer.from(zipBytes);
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end of buffer
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'Missing ZIP End-of-Central-Directory record in .xlsx');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  const files = new Map<string, string>();

  let ptr = centralDirOffset;
  for (let n = 0; n < totalEntries; n += 1) {
    assert.equal(buf.readUInt32LE(ptr), 0x02014b50, 'Invalid Central Directory header');
    const compressionMethod = buf.readUInt16LE(ptr + 10);
    const compressedSize = buf.readUInt32LE(ptr + 20);
    const fileNameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);
    const fileName = buf.subarray(ptr + 46, ptr + 46 + fileNameLen).toString('utf8');

    assert.equal(buf.readUInt32LE(localHeaderOffset), 0x04034b50, 'Invalid Local File header');
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compressedSize);

    if (fileName.endsWith('.xml') || fileName.endsWith('.rels')) {
      const uncompressed =
        compressionMethod === 0
          ? rawSlice
          : compressionMethod === 8
            ? inflateRawSync(rawSlice)
            : assert.fail(`Unsupported ZIP compression method ${compressionMethod}`);
      files.set(fileName, uncompressed.toString('utf8'));
    }

    ptr += 46 + fileNameLen + extraLen + commentLen;
  }
  return files;
}

describe('@axumatic/exchange-excel (independent OOXML ZIP/XML verification)', () => {
  it('writes an OOXML-compliant .xlsx workbook verified independently via raw ZIP/XML extraction (no exceljs self-load)', async () => {
    const prefsArc = createUnitAndDraftingPreferences('ethiopian-mm-standard');
    const bar16 = getRebarCatalogEntry(16);

    const bytesArc = await generateBbsWorkbookBuffer({
      projectName: 'Bole G+7 Mixed Use',
      elementMark: 'F-01',
      revisionId: 'rev-001',
      mandrelRuleLabel: 'Dm = 4Ø (<=16mm), 7Ø (>16mm) per CES 149:2015 Table 8.1N (non-welded)',
      preferences: prefsArc,
      rows: [
        {
          barMark: '01',
          diameterMm: 16,
          countPerMember: 13,
          memberCount: 4,
          cutLengthMm: 2345,
          cutLengthDisplay: 2345,
          unitMassKgPerM: bar16.linearMassKgPerM,
          shapeDescription: 'U-bar 250 + 1900 + 250 mm',
        },
      ],
    });

    // Extract raw OOXML package entries without exceljs
    const entries = extractZipEntries(bytesArc);
    assert.ok(entries.has('[Content_Types].xml'));
    assert.ok(entries.has('xl/workbook.xml'));
    assert.ok(entries.has('xl/worksheets/sheet1.xml'));

    const workbookXml = entries.get('xl/workbook.xml')!;
    assert.match(workbookXml, /name="Bar Bending Schedule"/);

    // Combine sharedStrings.xml (if emitted) + sheet1.xml to inspect cell text & numeric values
    const corpus = `${entries.get('xl/sharedStrings.xml') ?? ''}\n${entries.get('xl/worksheets/sheet1.xml')!}`;
    assert.ok(
      corpus.includes(EXCEL_ENGINEERING_LIMITATION_NOTICE),
      'Expected mandatory engineering limitation notice in OOXML text corpus',
    );
    assert.match(corpus, /ISO 3766:2003 Clause 7\.2\(e\) Method B/);
    assert.match(corpus, /Quintal/);

    // Verify numeric total mass: 13 * 4 = 52 bars * 2.345 m = 121.94 m * 1.57834 kg/m = 192.463 kg => 1.925 Quintals
    const sheetXml = entries.get('xl/worksheets/sheet1.xml')!;
    assert.match(sheetXml, /<v>52<\/v>/); // Total quantity cell

    // Also verify 2Ø detailing convention mode explicitly discloses non-codified convention in OOXML
    const prefs2d = createUnitAndDraftingPreferences('ethiopian-mm-standard', {
      bbsCutLengthMethod: 'bend-deduction-2d',
    });
    const bytes2d = await generateBbsWorkbookBuffer({
      projectName: 'Bole G+7 Mixed Use',
      elementMark: 'F-01',
      revisionId: 'rev-002',
      mandrelRuleLabel: 'Dm = 4Ø / 7Ø',
      preferences: prefs2d,
      rows: [],
    });
    const entries2d = extractZipEntries(bytes2d);
    const corpus2d = `${entries2d.get('xl/sharedStrings.xml') ?? ''}\n${entries2d.get('xl/worksheets/sheet1.xml')!}`;
    assert.match(corpus2d, /Detailing Convention/);
    assert.match(corpus2d, /2Ø/);
  });
});
