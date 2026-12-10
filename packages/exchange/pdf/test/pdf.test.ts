import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import {
  PDF_ENGINEERING_LIMITATION_NOTICE,
  generateStructuralPdfSheetBytes,
  inspectPdfSheetMetadata,
} from '../src/index.ts';

/**
 * Independent ISO 32000-1 PDF 1.5+ `/ObjStm` & stream decompressor using only Node's `node:zlib`
 * (verifies Catalog, Page, and Content stream text without relying on `pdfkit` or `pdf-lib`).
 */
function decompressFlatePdfStreams(pdfBytes: Uint8Array): string {
  const buf = Buffer.from(pdfBytes);
  const raw = buf.toString('latin1');
  const chunks: string[] = [raw];

  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(raw)) !== null) {
    try {
      const compressed = Buffer.from(match[1]!, 'latin1');
      const inflated = inflateSync(compressed).toString('latin1');
      chunks.push(inflated);
    } catch {
      // Non-Flate stream or binary font stream
    }
  }
  return chunks.join('\n');
}

describe('@axumatic/exchange-pdf (pdfkit + pdf-lib + independent ISO 32000-1 zlib stream inspection)', () => {
  it('generates an ISO A3 landscape PDF verified by independent zlib /ObjStm decompression and pdf-lib MediaBox inspection', async () => {
    const pdfBytes = await generateStructuralPdfSheetBytes({
      sheetSize: 'A3',
      projectName: 'Kazanchis Commercial Tower',
      sheetTitle: 'Isolated Footing F-01 Detailing',
      scaleLabel: '1:20',
      revisionId: 'rev-001',
    });

    const rawAscii = Buffer.from(pdfBytes).toString('latin1');
    // 1. Independent raw ISO 32000-1 PDF 1.7 syntax & FlateDecode /ObjStm decompression check
    assert.match(rawAscii, /^%PDF-1\.[4-7]/);
    assert.match(rawAscii, /\bstartxref\b/);
    assert.match(rawAscii, /%%EOF\s*$/);

    const decompressedCorpus = decompressFlatePdfStreams(pdfBytes);
    assert.match(decompressedCorpus, /\/Type\s*\/Catalog/);
    assert.match(decompressedCorpus, /\/Type\s*\/Page\b/);
    assert.match(decompressedCorpus, /\/MediaBox/);

    // 2. Independent library (`pdf-lib`) verifies page count, MediaBox dimensions, and Info dictionary
    const parsedDoc = await PDFDocument.load(pdfBytes);
    assert.equal(parsedDoc.getPageCount(), 1);
    const page = parsedDoc.getPage(0);
    const { width, height } = page.getSize();
    // ISO A3 landscape = 420 mm x 297 mm => 1190.55 pt x 841.89 pt
    assert.ok(Math.abs(width - (420 / 25.4) * 72) < 1.0, `Unexpected A3 width pt: ${width}`);
    assert.ok(Math.abs(height - (297 / 25.4) * 72) < 1.0, `Unexpected A3 height pt: ${height}`);

    const metadata = await inspectPdfSheetMetadata(pdfBytes);
    assert.equal(metadata.pageCount, 1);
    assert.match(metadata.title ?? '', /Kazanchis Commercial Tower/);
    assert.equal(metadata.subject, PDF_ENGINEERING_LIMITATION_NOTICE);
  });
});
