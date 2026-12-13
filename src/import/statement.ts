import type { ISODate } from '@/domain/dates';
import type { Paise } from '@/domain/money';

import { isAtmWithdrawal } from './categorize';
import type { Table } from './table';

/**
 * Turns a bank statement table into transactions. Pure logic, no database:
 * finds the header row, guesses which column is which, parses Indian date and
 * amount formats, and pulls a readable merchant name out of bank narrations.
 */

export type DateOrder = 'DMY' | 'MDY' | 'YMD';
export type Direction = 'debit' | 'credit';

/** Which column holds what. Column numbers are 0-based; null = not in this statement. */
export interface StatementLayout {
  date: number;
  description: number;
  /** Separate withdrawal / deposit columns... */
  debit: number | null;
  credit: number | null;
  /** ...or one amount column, signed or with a Dr/Cr column next to it. */
  amount: number | null;
  drCr: number | null;
  balance: number | null;
  reference: number | null;
  dateOrder: DateOrder;
  /** For a single amount column without Dr/Cr: which sign is money going out. */
  outflowSign: 'negative' | 'positive';
  /** Decimal mark of amounts: "1,234.50" ('.', the default) or "1.234,50" (','). Missing in layouts saved by older versions. */
  decimal?: Decimal;
}

export type Decimal = '.' | ',';

export interface StatementRow {
  /** 1-based row number in the file, for error messages. */
  line: number;
  date: ISODate;
  amount: Paise;
  direction: Direction;
  description: string;
  reference: string | null;
  /** Running balance after this row, when the statement has one. */
  balance: Paise | null;
}

export interface ParsedStatement {
  rows: StatementRow[];
  /** Rows that looked like transactions but could not be read. */
  errors: { line: number; message: string }[];
}

// -- header detection ----------------------------------------------------------

export type Field = 'date' | 'description' | 'debit' | 'credit' | 'amount' | 'drCr' | 'balance' | 'reference';

const PATTERNS: Record<Field, RegExp> = {
  date: /^(txn\.?|tran(saction)?\.?|post(ing|ed)?|value|book(ing)?)?\s*(date|dt\.?)$|^date$|^(tarikh|tareekh|dinank)$/i,
  description: /narration|description|particulars|remarks|details|transaction\s*(details|remarks|description)|^merchant|^payee|^memo$|^vivaran$|^vivran$/i,
  debit: /withdrawal|debit|^dr\.?$|paid\s*out|money\s*out|^withdraw|^outflow|^spent$|^nikasi$|^nikaasi$/i,
  credit: /deposit|credit|^cr\.?$|paid\s*in|money\s*in|receipt|^inflow|^received$|^jama$/i,
  amount: /^(transaction\s*|txn\.?\s*)?amount|^amt\.?|amount\s*\(|^(inr|rs\.?|₹)$|^value\s*\(/i,
  drCr: /^(dr\s*\/\s*cr|cr\s*\/\s*dr|type|debit\s*\/\s*credit|txn\s*type|transaction\s*type)\.?$/i,
  balance: /balance|bal\.?$|^running\s*total$|^shesh$|^baki$/i,
  reference: /ref|chq|cheque|utr|instrument/i,
};

/** Normalized header text used to recognize the same bank's layout next time. */
export function headerSignature(header: string[]): string {
  return header.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, '')).join('|');
}

export function classify(cell: string): Field | null {
  const c = cell.trim();
  if (!c || c.length > 60) return null;
  if (PATTERNS.balance.test(c)) return 'balance';
  if (PATTERNS.drCr.test(c)) return 'drCr';
  if (PATTERNS.debit.test(c) && !PATTERNS.credit.test(c)) return 'debit';
  if (PATTERNS.credit.test(c) && !PATTERNS.debit.test(c)) return 'credit';
  if (PATTERNS.date.test(c)) return 'date';
  if (PATTERNS.amount.test(c)) return 'amount';
  if (PATTERNS.description.test(c)) return 'description';
  if (PATTERNS.reference.test(c)) return 'reference';
  return null;
}

/** Index of the header row: the first row naming a date column and an amount column. -1 when there is none. */
export function findHeaderRow(table: Table, maxScan = 60): number {
  for (let r = 0; r < Math.min(table.length, maxScan); r++) {
    const fields = table[r].map(classify);
    const hasDate = fields.includes('date');
    const hasMoney = fields.includes('debit') || fields.includes('credit') || fields.includes('amount');
    if (hasDate && hasMoney && table[r].filter(Boolean).length >= 3) return r;
  }
  return -1;
}

/** Best guess at the layout from the header row and the rows under it. */
export function guessLayout(table: Table, headerRow: number): StatementLayout {
  const header = headerRow >= 0 ? table[headerRow] : [];
  const data = table.slice(headerRow + 1, headerRow + 41);
  const pick = (f: Field): number | null => {
    const idx = header.map(classify).flatMap((x, i) => (x === f ? [i] : []));
    if (!idx.length) return null;
    // Prefer "Txn Date" / "Transaction Date" over "Value Date" when both exist.
    if (f === 'date' && idx.length > 1) return idx.find((i) => /txn|tran|post|^date$/i.test(header[i])) ?? idx[0];
    // "Details" and "Description" both present: the narration is the column with the longer text.
    if (f === 'description' && idx.length > 1) return idx.reduce((a, b) => (textLength(data, b) > textLength(data, a) ? b : a));
    return idx[0];
  };
  let date = pick('date');
  let description = pick('description');
  const width = Math.max(header.length, ...data.map((r) => r.length));

  if (date === null) date = columnWhere(data, width, (v) => parseDate(v, 'DMY') !== null) ?? 0;
  if (description === null) {
    // The column with the longest text on average.
    let best = -1;
    let bestLen = 0;
    for (let c = 0; c < width; c++) {
      if (c === date) continue;
      const len = data.reduce((s, r) => s + (parseAmount(r[c] ?? '') === null ? (r[c] ?? '').length : 0), 0);
      if (len > bestLen) [best, bestLen] = [c, len];
    }
    description = best >= 0 ? best : 1;
  }
  const debit = pick('debit');
  const credit = pick('credit');
  const decimal = detectDecimal(data.flat());
  const amount =
    debit === null && credit === null ? pick('amount') ?? columnWhere(data, width, (v) => parseAmount(v, decimal) !== null, [date]) : null;
  const drCr = amount !== null ? pick('drCr') : null;
  const samples = data.map((r) => r[date!] ?? '').filter(Boolean);
  return {
    date,
    description,
    debit,
    credit,
    amount,
    drCr,
    balance: pick('balance'),
    reference: pick('reference'),
    dateOrder: detectDateOrder(samples),
    outflowSign: 'negative',
    decimal,
  };
}

function textLength(data: Table, c: number): number {
  return data.reduce((s, r) => s + (r[c] ?? '').length, 0);
}

function columnWhere(data: Table, width: number, test: (v: string) => boolean, skip: (number | null)[] = []): number | null {
  for (let c = 0; c < width; c++) {
    if (skip.includes(c)) continue;
    const vals = data.map((r) => r[c] ?? '').filter(Boolean);
    if (vals.length && vals.filter(test).length / vals.length > 0.8) return c;
  }
  return null;
}

// -- dates ---------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');

function makeDate(y: number, m: number, d: number): ISODate | null {
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Picks the day/month order from sample dates: a first part above 12 means day first. India defaults to DMY. */
export function detectDateOrder(samples: string[]): DateOrder {
  let dmy = false;
  let mdy = false;
  for (const s of samples) {
    const m = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(s.trim());
    if (!m) continue;
    if (m[1].length === 4) return 'YMD';
    if (Number(m[1]) > 12) dmy = true;
    if (Number(m[2]) > 12) mdy = true;
  }
  return mdy && !dmy ? 'MDY' : 'DMY';
}

/**
 * Parses statement dates: 05/12/2026, 05-12-26, 05.12.2026, 2026-12-05, 05 Dec 2026, 05-Dec-26,
 * Dec 5, 2026, with or without a time, and Excel serial day numbers.
 */
export function parseDate(raw: string, order: DateOrder): ISODate | null {
  const s = raw.trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?$/i, '').replace(/T\d{2}:\d{2}.*$/, '');
  if (!s) return null;

  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial < 25_000 || serial > 80_000) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
    return makeDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  let m = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/.exec(s);
  if (m) {
    const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (m[1].length === 4) return makeDate(a, b, c);
    return order === 'MDY' ? makeDate(c, a, b) : makeDate(c, b, a);
  }
  m = /^(\d{1,2})[\s/.-]*([a-z]{3,9})[\s/.,'-]*(\d{2,4})$/i.exec(s);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, 3)];
    return mon ? makeDate(Number(m[3]), mon, Number(m[1])) : null;
  }
  m = /^([a-z]{3,9})[\s.-]*(\d{1,2})(?:st|nd|rd|th)?[\s,-]*(\d{2,4})$/i.exec(s);
  if (m) {
    const mon = MONTHS[m[1].toLowerCase().slice(0, 3)];
    return mon ? makeDate(Number(m[3]), mon, Number(m[2])) : null;
  }
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

// -- amounts -------------------------------------------------------------------

/**
 * Picks the decimal mark from sample cells: "15000,00" and "1.234,56" mean a decimal comma (European exports);
 * Indian and English "1,23,456.78" and "1,234.56" mean a decimal point, the default.
 */
export function detectDecimal(cells: string[]): Decimal {
  let comma = 0;
  let point = 0;
  for (const raw of cells) {
    const c = raw.trim().replace(/[₹\s]|^(inr|rs\.?|eur|usd|€|\$)|(inr|eur|usd|€|dr|cr)\.?$/gi, '');
    if (/^[-+(]?\d{1,3}(\.\d{3})+,\d{1,2}\)?-?$|^[-+(]?\d+,\d{2}\)?-?$/.test(c)) comma++;
    else if (/^[-+(]?\d{1,3}(,\d{2,3})+\.\d{1,2}\)?-?$|^[-+(]?\d+\.\d{1,2}\)?-?$/.test(c)) point++;
  }
  return comma > point ? ',' : '.';
}

/**
 * Parses statement amounts: "1,23,456.78", "₹ 450", "INR 99.5", "(1,200.00)", "-450", "450.00 Dr", "1200 CR",
 * and with a decimal comma "1.234,50". Returns paise (always positive), the sign, and a direction when the cell
 * says Dr/Cr. Null when it is not a number.
 */
export function parseAmount(raw: string, decimal: Decimal = '.'): { paise: Paise; negative: boolean; direction: Direction | null } | null {
  let s = raw.trim().replace(/[₹\s]/g, '').replace(/^(inr|rs\.?)/i, '').replace(/(inr)$/i, '');
  s = decimal === ',' ? s.replace(/[.']/g, '').replace(',', '.') : s.replace(/,/g, '');
  if (!s) return null;
  let direction: Direction | null = null;
  const dc = /(dr|cr|db|d|c)\.?$/i.exec(s);
  if (dc && /\d/.test(s.slice(0, dc.index))) {
    direction = /^(dr|db|d)$/i.test(dc[1]) ? 'debit' : 'credit';
    s = s.slice(0, dc.index);
  }
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) [negative, s] = [true, s.slice(1)];
  else if (s.endsWith('-')) [negative, s] = [true, s.slice(0, -1)];
  else if (s.startsWith('+')) s = s.slice(1);
  const m = /^(\d+)(?:\.(\d*))?$/.exec(s) ?? /^()\.(\d+)$/.exec(s);
  if (!m) return null;
  const frac = (m[2] ?? '').padEnd(3, '0');
  const paise = Number(m[1] || '0') * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
  if (!Number.isSafeInteger(paise)) return null;
  return { paise, negative, direction };
}

export function directionWord(raw: string): Direction | null {
  const s = raw.trim().toLowerCase();
  if (/^(dr|d|db|debit|withdrawal|wdl|out)\.?$/.test(s)) return 'debit';
  if (/^(cr|c|credit|deposit|dep|in)\.?$/.test(s)) return 'credit';
  return null;
}

// -- rows ----------------------------------------------------------------------

/** Reads the transactions under the header with a layout. Footer lines, opening-balance rows and blanks are skipped. */
export function extractRows(table: Table, headerRow: number, layout: StatementLayout): ParsedStatement {
  const rows: StatementRow[] = [];
  const amountOf = (raw: string) => parseAmount(raw, layout.decimal ?? '.');
  const errors: ParsedStatement['errors'] = [];
  const cell = (r: string[], c: number | null) => (c === null ? '' : (r[c] ?? '').trim());
  /** Table index of the last row that belonged to a transaction (its own row or a wrapped narration line). */
  let lastTxIndex = -2;

  for (let i = headerRow + 1; i < table.length; i++) {
    const r = table[i];
    const line = i + 1;
    const rawDate = cell(r, layout.date);
    const description = cell(r, layout.description);
    const date = parseDate(rawDate, layout.dateOrder);

    if (!date) {
      // A narration that wrapped onto the next row: no date, no amounts, just more text.
      const prev = rows[rows.length - 1];
      const moneyCells = [layout.debit, layout.credit, layout.amount].map((c) => cell(r, c)).filter(Boolean);
      if (prev && !rawDate && description && !moneyCells.length && lastTxIndex === i - 1) {
        prev.description = `${prev.description} ${description}`.trim();
        lastTxIndex = i;
      } else if (rawDate && /\d/.test(rawDate) && moneyCells.length && !/total|balance|opening|closing/i.test(r.join(' '))) {
        errors.push({ line, message: `Could not read the date "${rawDate}"` });
      }
      continue;
    }

    let amount: Paise = 0;
    let direction: Direction | null = null;
    if (layout.debit !== null || layout.credit !== null) {
      const dr = amountOf(cell(r, layout.debit));
      const cr = amountOf(cell(r, layout.credit));
      if (dr && dr.paise > 0) [amount, direction] = [dr.paise, dr.negative ? 'credit' : 'debit'];
      else if (cr && cr.paise > 0) [amount, direction] = [cr.paise, cr.negative ? 'debit' : 'credit'];
    } else if (layout.amount !== null) {
      const a = amountOf(cell(r, layout.amount));
      if (a && a.paise > 0) {
        amount = a.paise;
        direction =
          directionWord(cell(r, layout.drCr)) ??
          a.direction ??
          (a.negative === (layout.outflowSign === 'negative') ? 'debit' : 'credit');
      }
    }
    if (!amount || !direction) {
      // Opening-balance lines and zero rows have a date but no movement.
      const unreadable = [layout.debit, layout.credit, layout.amount].some((c) => cell(r, c) && amountOf(cell(r, c)) === null);
      if (unreadable && !/opening|closing|balance b\/?f|brought forward|total/i.test(r.join(' '))) {
        errors.push({ line, message: 'Could not read the amount' });
      }
      continue;
    }
    const bal = amountOf(cell(r, layout.balance));
    const ref = cell(r, layout.reference);
    rows.push({
      line,
      date,
      amount,
      direction,
      description,
      reference: ref && !/^[0\s-]*$/.test(ref) ? ref : null,
      balance: bal ? (bal.negative || bal.direction === 'debit' ? -bal.paise : bal.paise) : null,
    });
    lastTxIndex = i;
  }
  return { rows, errors };
}

/** The statement's rows in date order (many banks list newest first), keeping same-day order stable. */
export function chronological(rows: StatementRow[]): StatementRow[] {
  if (rows.length < 2) return rows.slice();
  const descending = rows[0].date > rows[rows.length - 1].date;
  const ordered = descending ? rows.slice().reverse() : rows.slice();
  return ordered.map((r, i) => ({ r, i })).sort((a, b) => (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.i - b.i)).map((x) => x.r);
}

/** The balance at the end of the statement, from the last row in date order that has one. */
export function closingBalance(rows: StatementRow[]): { date: ISODate; balance: Paise } | null {
  const ordered = chronological(rows);
  for (let i = ordered.length - 1; i >= 0; i--) {
    const b = ordered[i].balance;
    if (b !== null) return { date: ordered[i].date, balance: b };
  }
  return null;
}

// -- narrations ----------------------------------------------------------------

const NOISE = new Set(
  [
    'upi', 'dr', 'cr', 'p2m', 'p2a', 'p2p', 'payment', 'paymen', 'pay', 'pmt', 'neft', 'imps', 'rtgs', 'pos', 'ecom', 'mb', 'ib', 'inb', 'net',
    'to transfer', 'by transfer', 'transfer', 'trf', 'transfer to', 'transfer from', 'payment from phone', 'payment from ph', 'paid via',
    'collect', 'request', 'upi intent', 'sent using paytm u', 'na', 'nil', 'none', 'ref', 'txn', 'debit', 'credit', 'ach', 'ach d', 'ach c',
    'nach', 'ecs', 'mandate', 'si', 'billpay', 'bil', 'onl', 'vps', 'vin', 'pci', 'mmt', 'ft', 'self', 'cms', 'ib billpay', 'ok', 'tpt',
    'yes bank limited', 'yes bank', 'hdfc bank', 'icici bank', 'state bank of india', 'axis bank', 'kotak mahindra bank', 'paytm payments bank',
    'yesb', 'hdfc', 'icic', 'sbin', 'utib', 'kkbk', 'pytm', 'idfb', 'barb', 'punb', 'cnrb', 'ubin', 'indb', 'fdrl', 'airp', 'yesbank',
    'nwd', 'atw', 'awb', 'eaw', 'atm', 'cash', 'wdl', 'cash wdl', 'atm wdl',
  ].map((s) => s.toLowerCase()),
);

const isNoise = (t: string): boolean => {
  const s = t.trim().toLowerCase();
  if (s.length < 2) return true;
  if (NOISE.has(s)) return true;
  if (/^[\d\s.:]+$/.test(s)) return true; // numbers, dates, times
  if (/^[a-z]{4}0[a-z0-9]{6}$/i.test(s)) return true; // IFSC
  if (/^[a-z]{4}[a-z0-9]*upi$/i.test(s)) return true; // e.g. YESB0YBLUPI
  if (/x{3,}|\*{3,}/i.test(s)) return true; // masked card / account numbers
  if (/^[a-z]{0,6}\d{6,}[a-z0-9]*$/i.test(s)) return true; // UTRs, card numbers, ids
  if (/^(s1|s\d)[a-z]{2}\d+/i.test(s)) return true; // ATM ids
  if (s.includes('@')) return true;
  return false;
};

const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s&(.-])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase()).replace(/\b(Pvt|Ltd|Llp|Inc)\b\.?/g, '').replace(/\s+/g, ' ').trim();

/**
 * A readable merchant / person name from a bank narration, e.g.
 * "UPI-SWIGGY-SWIGGY8@YBL-YESB0YBLUPI-634512345678-PAYMENT" → "Swiggy",
 * "NEFT CR-CITI0000001-ACME TECHNOLOGIES PVT LTD-SALARY" → "Acme Technologies".
 */
export function merchantFromNarration(narration: string): string {
  const text = narration.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (isAtmWithdrawal(text)) return 'ATM withdrawal';
  const body = text
    .replace(/^(to|by) transfer[-\s]*/i, '')
    .replace(/^(neft|imps|rtgs)\s*(cr|dr)?\b/i, '$1')
    .replace(/^pos\s+\d*x+\d*\s*/i, 'POS ');
  const tokens = body.split(/\s*[/|:]\s*|(?<=\S)-(?=\S)|\s+-\s+|--+/).map((t) => t.trim()).filter(Boolean);
  const candidate = tokens.find((t) => !isNoise(t) && /[a-z]{2}/i.test(t) && !/^[a-z]{1,3}\d/i.test(t)) ?? '';
  if (candidate) return titleCase(candidate.replace(/^pos\s+/i, ''));
  const vpa = /([a-z][a-z0-9._-]{1,40})@[a-z]+/i.exec(text)?.[1];
  if (vpa) return titleCase(vpa.replace(/[._-]?\d+$/, '').replace(/[._-]+/g, ' '));
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

/** A UPI/IMPS reference (12-digit RRN) or NEFT/RTGS UTR found in the narration, if any. */
export function referenceFromNarration(narration: string): string | null {
  return /\b(\d{12})\b/.exec(narration)?.[1] ?? /\b([A-Z]{4}[A-Z0-9]?\d{10,18})\b/.exec(narration)?.[1] ?? null;
}
