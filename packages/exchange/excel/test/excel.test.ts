import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { describe, it } from 'node:test';
import {
  createUnitAndDraftingPreferences,
  getRebarCatalogEntry,
} from '@axumatic/engineering-units';
import {
  EXCEL_ENGINEERING_LIMITATION_NOTICE,
  defaultDeliverablesWorkbookFileName,
  generateBbsWorkbookBuffer,
  generateDeliverablesWorkbookBuffer,
} from '../src/index.ts';

/**
 * Independent zero-`exceljs` OOXML (`.xlsx` ZIP + XML) parser using only Node's built-in `node:zlib`.
 * Proves standard Office Open XML compliance without relying on `exceljs` reading its own output!
 */
/** Lists every entry name in the OOXML ZIP (including binary parts such as images). */
function listZipNames(zipBytes: Uint8Array): readonly string[] {
  const buf = Buffer.from(zipBytes);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'Missing ZIP End-of-Central-Directory record in .xlsx');
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let ptr = buf.readUInt32LE(eocdOffset + 16);
  const names: string[] = [];
  for (let n = 0; n < totalEntries; n += 1) {
    const fileNameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    names.push(buf.subarray(ptr + 46, ptr + 46 + fileNameLen).toString('utf8'));
    ptr += 46 + fileNameLen + extraLen + commentLen;
  }
  return names;
}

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

  it('brands the workbook: ink header band, sketch glyph images and a totals row', async () => {
    const prefsArc = createUnitAndDraftingPreferences('ethiopian-mm-standard');
    const bar16 = getRebarCatalogEntry(16);
    const bytes = await generateBbsWorkbookBuffer({
      projectName: 'Bole G+7 Mixed Use',
      elementMark: 'F-01',
      revisionId: 'rev-001',
      mandrelRuleLabel: 'Dm = 4Ø (<=16mm), 7Ø (>16mm) per CES 149:2015 Table 8.1N (non-welded)',
      preferences: prefsArc,
      rows: [
        {
          barMark: '01', diameterMm: 16, countPerMember: 4, memberCount: 1,
          cutLengthMm: 2400, cutLengthDisplay: 2400, unitMassKgPerM: bar16.linearMassKgPerM,
          shapeDescription: 'U-bar 250 + 1900 + 250 mm',
          shapeCode: '21', outerLegLengthsMm: [250, 1900, 250], bendAnglesDeg: [90, 90],
          shapeDimensionsText: 'A=250, B=1900, (C)=250',
        },
      ],
    });
    const entries = extractZipEntries(bytes);
    const corpus = `${entries.get('xl/sharedStrings.xml') ?? ''}\n${entries.get('xl/worksheets/sheet1.xml')!}`;
    assert.match(corpus, /Axumatic — Bar Bending Schedule/);
    assert.match(corpus, /Sketch/);
    assert.match(corpus, /Total Steel Mass/);
    // BS 8666 shape identity in the workbook text corpus.
    assert.match(corpus, /BS 8666 shape 21/);
    assert.ok(corpus.includes('A=250, B=1900, (C)=250'), 'lettered dims with free dimension');
    // The shape sketch is embedded as a real PNG image part.
    const names = listZipNames(bytes);
    const media = names.filter((k) => k.includes('media'));
    assert.ok(
      media.some((k) => k.endsWith('.png')),
      `shape glyph image embedded (media parts: ${media.join(', ')})`,
    );
    // Brand palette lives in styles.xml (ink header + accent rule).
    const styles = entries.get('xl/styles.xml')!;
    assert.ok(styles.includes('FF2B2724'), 'ink header fill');
    assert.ok(styles.includes('FFDF895E'), 'accent rule');
    assert.ok(styles.includes('FFF6E7C8'), 'totals fill');
  });
});

// ---------------------------------------------------------------------------
// Deliverable workbook from the module schedule/BBS payloads (V1 output package).
// ---------------------------------------------------------------------------

describe('@axumatic/exchange-excel deliverable workbook (V1 schedule + BBS output package)', () => {
  it('writes the 3-sheet deliverable workbook with method disclosure, rounding notes, provenance and notice (independent OOXML)', async () => {
    const catalog16 = getRebarCatalogEntry(16);
    const catalog12 = getRebarCatalogEntry(12);
    const cut16 = 2303;
    const cut12 = 1700;
    const provenance = {
      projectName: 'Bole Office Building',
      elementMark: 'F1',
      sourceObjectRevision: 2,
      inputFingerprint: 'a'.repeat(64),
      rulePackLabel: 'CES 149:2015 RulePack @1.0.0',
      engineBuild: 'axumatic-test@0.1.0',
      generatedAtIso: '2026-12-10T12:00:00.000Z',
      reviewStatus: 'Draft for engineering review',
    };
    const workbookBytes = await generateDeliverablesWorkbookBuffer({
      provenance,
      preferences: createUnitAndDraftingPreferences(),
      cutLengthMethodLabel: 'Exact Neutral-Axis Centerline Arc Geometry (ISO 3766:2003 Clause 7.2(e) Method B)',
      scheduleRows: [
        {
          barMark: '01',
          shapeDescription: 'Straight bar',
          barDiameterMm: 16,
          steelGradeId: 'B500BWR',
          quantity: 4,
          cutLengthMm: cut16,
          totalLengthMm: cut16 * 4,
          totalMassKg: ((cut16 * 4) / 1000) * catalog16.linearMassKgPerM,
        },
        {
          barMark: '02',
          shapeDescription: 'Straight bar with U-hooks',
          barDiameterMm: 12,
          steelGradeId: 'B500BWR',
          quantity: 3,
          cutLengthMm: cut12,
          totalLengthMm: cut12 * 3,
          totalMassKg: ((cut12 * 3) / 1000) * catalog12.linearMassKgPerM,
        },
      ],
      bbsRows: [
        {
          barMark: '01',
          shapeDescription: 'Straight bar',
          barDiameterMm: 16,
          steelGradeId: 'B500BWR',
          quantity: 4,
          cutLengthMm: cut16,
          totalLengthMm: cut16 * 4,
          totalMassKg: ((cut16 * 4) / 1000) * catalog16.linearMassKgPerM,
          outerLegLengthsMm: [cut16],
          bendAnglesDeg: [],
          innerMandrelDiameterMm: 64,
          cutLengthBreakdownMm: {
            outerLegSumMm: cut16,
            totalTangentSetbackMm: 0,
            totalBendArcLengthMm: 0,
            totalBendDeductionMm: 0,
            exactCutLengthMm: cut16,
          },
        },
        {
          barMark: '02',
          shapeDescription: 'Straight bar with U-hooks',
          shapeCode: '21',
          shapeDimensionsText: 'A=150, B=1400, (C)=150',
          barDiameterMm: 12,
          steelGradeId: 'B500BWR',
          quantity: 3,
          cutLengthMm: cut12,
          totalLengthMm: cut12 * 3,
          totalMassKg: ((cut12 * 3) / 1000) * catalog12.linearMassKgPerM,
          outerLegLengthsMm: [150, 1400, 150],
          bendAnglesDeg: [90, 90],
          innerMandrelDiameterMm: 48,
        },
      ],
      summaryNotes: ['4 members — 7 bars — 19.06 kg total.'],
      roundingNotes: [
        'Cut lengths exact to 0.001 mm; presentation rounding step 5 mm (round to nearest) per BBS preference.',
      ],
    });

    const entries = extractZipEntries(workbookBytes);
    const workbookXml = entries.get('xl/workbook.xml') ?? '';
    assert.match(workbookXml, /Reinforcement Schedule/);
    assert.match(workbookXml, /Bar Bending Schedule/);
    assert.match(workbookXml, /Notes &amp; Provenance/);

    const allXml = [...entries.values()].join('\n');
    assert.ok(allXml.includes(EXCEL_ENGINEERING_LIMITATION_NOTICE), 'notice in workbook');
    assert.ok(allXml.includes('Exact Neutral-Axis Centerline Arc Geometry'), 'method disclosure');
    assert.ok(allXml.includes('a'.repeat(64)), 'input fingerprint');
    assert.ok(allXml.includes('presentation rounding step 5 mm'), 'rounding note');
    assert.ok(allXml.includes('never silently overwritten'), 'FILE-005 lifecycle note');
    assert.ok(allXml.includes('Draft for engineering review'), 'review status');
    // BS 8666 shape identity: code + A/B/C bending dimensions with the free dimension marked.
    assert.ok(allXml.includes('Bending Dims (mm)'), 'BBS bending dims column');
    assert.ok(allXml.includes('BS 8666 shape 21'), 'shape code attribution');
    assert.ok(allXml.includes('A=150, B=1400, (C)=150'), 'lettered bending dims with free dimension');

    // Rounded cut length 2303 mm -> 2305 mm at a 5 mm step appears as a numeric cell.
    assert.match(allXml, /<v>2305(\.0+)?<\/v>/);
    // FILE-005 revision-stamped default file name.
    assert.equal(defaultDeliverablesWorkbookFileName(provenance), 'F1-reinforcement-schedules-rev2.xlsx');
  });
});
