import Papa from 'papaparse';

import { utf8Decode } from '@/lib/bytes';

import { isPdf, readPdf } from './pdf';
import { decodeEntities } from './text';
import { readXls } from './xls';
import { readXlsx } from './xlsx';

/** A sheet as rows of trimmed cell text. Numbers keep their plain form ("1234.5", Excel dates as serials). */
export type Table = string[][];

export class UnsupportedFileError extends Error {}

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);

/**
 * Reads a bank statement file into a table. Understands CSV / TSV / semicolon text,
 * Excel .xlsx, old Excel .xls, the HTML tables some banks save with an .xls name,
 * and PDF statements with text in them (password-protected ones with `password`).
 */
export function readTable(bytes: Uint8Array, fileName = '', options: { password?: string } = {}): Table {
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return clean(readXlsx(bytes));
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return clean(readXls(bytes));
  if (isPdf(bytes)) return clean(readPdf(bytes, options.password));
  const text = decodeText(bytes);
  if (/<table[\s>]/i.test(text.slice(0, 200_000))) return clean(readHtmlTables(text));
  if (/\.(numbers|ods)$/i.test(fileName)) throw new UnsupportedFileError('Save the sheet as CSV or Excel (.xlsx) first.');
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  return clean(parsed.data);
}

/** UTF-8 (with or without BOM), UTF-16 with BOM, otherwise Latin-1 / Windows-1252. No TextDecoder needed. */
export function decodeText(bytes: Uint8Array): string {
  if (startsWith(bytes, [0xff, 0xfe])) return decodeUtf16(bytes.subarray(2), true);
  if (startsWith(bytes, [0xfe, 0xff])) return decodeUtf16(bytes.subarray(2), false);
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return utf8Decode(bytes.subarray(3));
  if (isUtf8(bytes)) return utf8Decode(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

function decodeUtf16(b: Uint8Array, little: boolean): string {
  const units: number[] = [];
  for (let i = 0; i + 1 < b.length; i += 2) units.push(little ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
  let s = '';
  for (let i = 0; i < units.length; i += 8192) s += String.fromCharCode(...units.slice(i, i + 8192));
  return s;
}

function isUtf8(b: Uint8Array): boolean {
  for (let i = 0; i < b.length; ) {
    const c = b[i];
    const n = c < 0x80 ? 0 : c >= 0xc2 && c < 0xe0 ? 1 : c >= 0xe0 && c < 0xf0 ? 2 : c >= 0xf0 && c < 0xf5 ? 3 : -1;
    if (n < 0) return false;
    for (let k = 1; k <= n; k++) if ((b[i + k] & 0xc0) !== 0x80) return false;
    i += n + 1;
  }
  return true;
}

/** Rows of every <tr> in the document (statements put headers and data in one table, or a few). */
function readHtmlTables(html: string): Table {
  const rows: Table = [];
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  for (const tr of body.match(/<tr[\s\S]*?(?=<tr[\s>]|<\/table>|$)/gi) ?? []) {
    const cells: string[] = [];
    for (const m of tr.matchAll(/<t([dh])([^>]*)>([\s\S]*?)(?=<t[dh][\s>]|<\/tr>|$)/gi)) {
      const text = decodeEntities(m[3].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ''));
      cells.push(text);
      const span = /colspan\s*=\s*["']?(\d+)/i.exec(m[2]);
      for (let i = 1; i < Math.min(Number(span?.[1] ?? 1), 50); i++) cells.push('');
    }
    rows.push(cells);
  }
  return rows;
}

/** Trims cells, collapses whitespace, drops trailing empty cells and empty rows. */
function clean(rows: unknown[][]): Table {
  const out: Table = [];
  for (const row of rows) {
    const cells = row.map((c) => (c === null || c === undefined ? '' : String(c)).replace(/[\s ]+/g, ' ').trim());
    while (cells.length && !cells[cells.length - 1]) cells.pop();
    if (cells.length) out.push(cells);
  }
  return out;
}
