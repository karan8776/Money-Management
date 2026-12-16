import { PasswordError, UnsupportedEncryptionError } from './crypt';
import { PdfDocument } from './document';
import type { Font } from './fonts';
import { glyphsToTable, pageLines } from './layout';
import type { PdfValue } from './objects';
import { pageGlyphs, type TextGlyph } from './text';

export { PasswordError } from './crypt';

/** A PDF that can't be turned into a statement table (scanned, damaged, unusual protection). */
export class PdfReadError extends Error {}

/** Characters read from one file at most, so a huge PDF can't freeze the phone. */
const MAX_GLYPHS = 1_500_000;

/** "%PDF" near the start (some files have a few junk bytes before it). */
export function isPdf(b: Uint8Array): boolean {
  for (let i = 0; i < Math.min(b.length - 4, 1024); i++) {
    if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46) return true;
  }
  return false;
}

/**
 * Reads the text of a PDF bank statement into rows of cells, the same shape as a CSV or Excel sheet.
 * Throws PasswordError when the PDF needs a password (or the one given is wrong).
 */
export function readPdf(bytes: Uint8Array, password?: string): string[][] {
  return glyphsToTable(readGlyphs(bytes, password));
}

/**
 * Reads a PDF as plain lines, top to bottom and page by page; each line is its pieces of text split where
 * there is a column-sized gap. For documents that aren't one table (a mutual fund CAS).
 */
export function readPdfLines(bytes: Uint8Array, password?: string): string[][] {
  return readGlyphs(bytes, password).flatMap((page) => pageLines(page).map((l) => l.segs.map((s) => s.text)));
}

function readGlyphs(bytes: Uint8Array, password?: string): TextGlyph[][] {
  let doc: PdfDocument;
  try {
    doc = new PdfDocument(bytes, password);
  } catch (e) {
    if (e instanceof PasswordError) throw e;
    if (e instanceof UnsupportedEncryptionError) throw new PdfReadError(e.message);
    throw new PdfReadError('This PDF looks damaged and could not be read.');
  }
  const list = doc.pages();
  if (!list.length) throw new PdfReadError('This PDF looks damaged and could not be read.');
  const fonts = new Map<PdfValue, Font>();
  const budget = { left: MAX_GLYPHS };
  const pages: TextGlyph[][] = [];
  for (const page of list) {
    try {
      pages.push(pageGlyphs(doc, page, fonts, budget));
    } catch {
      pages.push([]);
    }
    if (budget.left <= 0) break;
  }
  if (!pages.some((p) => p.length)) {
    throw new PdfReadError(
      'This PDF has no text to read: it is probably a scanned image. Download the statement again from net banking (PDF, Excel or CSV).',
    );
  }
  return pages;
}
