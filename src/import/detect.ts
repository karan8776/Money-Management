import {
  classify,
  detectDateOrder,
  detectDecimal,
  directionWord,
  extractRows,
  findHeaderRow,
  guessLayout,
  parseAmount,
  parseDate,
  type Decimal,
  type Field,
  type StatementLayout,
  type StatementRow,
} from './statement';
import type { Table } from './table';

/**
 * Smart, on-device layout detection for statements in any format. Instead of trusting column names alone,
 * it reads the cells: finds where the transactions start (skipping title and account details above them),
 * which columns hold dates, text and numbers, then tries each way the number columns could fit together
 * (one signed amount, withdrawal + deposit, which one is the running balance, which sign is money out)
 * and keeps the one whose amounts add up to the running balance. The same check scores a layout picked by
 * hand or suggested by an AI model.
 */

export type Confidence = 'high' | 'medium' | 'low';

export interface LayoutCheck {
  /** Rows read as transactions (in the sample checked). */
  rows: number;
  /** Rows that look like transactions: a date and a number. */
  candidates: number;
  /** Share of consecutive rows whose running balance matches the amounts; null without a balance column. */
  balanceAgreement: number | null;
  /** The column headings agree with the layout (date and money columns named as such). */
  headersAgree: boolean;
  /** Money in and out are certain: separate columns, a Dr/Cr column, or balances that add up. */
  directionProven: boolean;
  confidence: Confidence;
}

export interface Detection {
  /** -1 when the file has no headings row. */
  headerRow: number;
  layout: StatementLayout;
  check: LayoutCheck;
}

/** Rows checked when scoring layouts; the whole file is read once the layout is chosen. */
const SAMPLE = 150;

const hasDigit = (v: string) => /\d/.test(v);
const isSerial = (v: string) => /^\d{5}(\.\d+)?$/.test(v.trim());

function isTextDate(v: string): boolean {
  if (!v || isSerial(v) || !hasDigit(v)) return false;
  return parseDate(v, 'DMY') !== null || parseDate(v, 'MDY') !== null;
}

function isNumber(v: string, decimal: Decimal): boolean {
  return hasDigit(v) && !isTextDate(v) && parseAmount(v, decimal) !== null;
}

/** A row with a date and, in another cell, a number. Excel serial dates count as dates when nothing else is one. */
function isTxRow(row: string[], decimal: Decimal): boolean {
  let dateAt = row.findIndex(isTextDate);
  if (dateAt < 0) dateAt = row.findIndex((v) => isSerial(v) && parseDate(v, 'DMY') !== null);
  if (dateAt < 0) return false;
  return row.some((v, i) => i !== dateAt && isNumber(v, decimal));
}

/** First row of the transactions: a row that looks like one, followed by more within the next few rows. */
function findDataStart(table: Table, decimal: Decimal, maxScan = 400): number {
  const end = Math.min(table.length, maxScan);
  const tx = table.slice(0, end).map((r) => isTxRow(r, decimal));
  const total = tx.filter(Boolean).length;
  for (let i = 0; i < end; i++) {
    if (!tx[i]) continue;
    const next = tx.slice(i + 1, i + 6).filter(Boolean).length;
    if (next >= 2 || total < 3) return i;
  }
  return -1;
}

/** A headings row: two or more cells, mostly words rather than numbers or dates. */
function looksLikeHeader(row: string[] | undefined, decimal: Decimal): boolean {
  if (!row) return false;
  const filled = row.filter(Boolean);
  if (filled.length < 2) return false;
  const words = filled.filter((v) => !isNumber(v, decimal) && !isTextDate(v) && v.length <= 60).length;
  return words / filled.length >= 0.75;
}

/** Index of the headings row (-1 for none) and of the first transaction row. */
export function findHeader(table: Table, decimal: Decimal): { headerRow: number; dataStart: number } {
  const keyword = findHeaderRow(table);
  const dataStart = findDataStart(table, decimal);
  if (dataStart < 0) return { headerRow: keyword, dataStart: keyword + 1 };
  if (keyword >= 0 && keyword < dataStart && dataStart - keyword <= 3) return { headerRow: keyword, dataStart };
  for (let r = dataStart - 1; r >= Math.max(0, dataStart - 2); r--) {
    if (looksLikeHeader(table[r], decimal)) return { headerRow: r, dataStart };
  }
  return { headerRow: -1, dataStart };
}

interface Profile {
  col: number;
  header: string;
  field: Field | null;
  filled: number;
  dates: number;
  serialDates: number;
  numbers: number;
  negatives: number;
  withFraction: number;
  dirWords: number;
  textLength: number;
  /** 1, 2, 3... row numbers rather than amounts. */
  serialNumbers: boolean;
  /** Long whole numbers: cheque / reference numbers. */
  ids: boolean;
}

function profile(rows: Table, header: string[], col: number, decimal: Decimal): Profile {
  const vals = rows.map((r) => (r[col] ?? '').trim());
  const filled = vals.filter(Boolean);
  const nums = filled.filter((v) => isNumber(v, decimal));
  const serials = filled.filter(isSerial).map(Number);
  const serialSpan = serials.length ? Math.max(...serials) - Math.min(...serials) : Infinity;
  const ints = filled.filter((v) => /^\d{1,6}$/.test(v)).map(Number);
  let steps = 0;
  for (let i = 1; i < ints.length; i++) if (Math.abs(ints[i] - ints[i - 1]) === 1) steps++;
  return {
    col,
    header: header[col] ?? '',
    field: header[col] ? classify(header[col]) : null,
    filled: filled.length,
    dates: filled.filter(isTextDate).length,
    // Excel date cells come as day numbers; a column of them spans months, not decades.
    serialDates: serialSpan <= 1000 ? serials.length : 0,
    numbers: nums.length,
    negatives: nums.filter((v) => parseAmount(v, decimal)?.negative).length,
    withFraction: nums.filter((v) => (decimal === ',' ? /,\d{1,2}\b/ : /\.\d{1,2}\b/).test(v)).length,
    dirWords: filled.filter((v) => directionWord(v) !== null || /^(debit|credit)\b/i.test(v)).length,
    textLength: filled.reduce((s, v) => s + (isNumber(v, decimal) ? 0 : v.length), 0),
    serialNumbers: ints.length === filled.length && ints.length >= 3 && steps / (ints.length - 1) >= 0.7,
    ids: filled.length > 0 && filled.every((v) => /^\d{8,}$/.test(v)),
  };
}

/**
 * Best layout for a statement table, with how sure it is. Pass `headerRow` to force the headings row
 * (when the person moved it); otherwise it is found too.
 */
export function detectStatement(table: Table, opts: { headerRow?: number } = {}): Detection {
  const decimal = detectDecimal(table.slice(0, 300).flat());
  const found = findHeader(table, decimal);
  const headerRow = opts.headerRow ?? found.headerRow;
  const header = headerRow >= 0 ? table[headerRow] : [];
  const sample = table.slice(0, Math.max(0, headerRow + 1) + SAMPLE);
  const body = sample.slice(headerRow + 1).filter((r) => isTxRow(r, decimal));
  const fallback = (): Detection => {
    const layout = { ...guessLayout(table, headerRow), decimal };
    return { headerRow, layout, check: checkLayout(table, headerRow, layout) };
  };
  if (body.length === 0) return fallback();

  const width = Math.max(header.length, ...body.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, c) => profile(body, header, c, decimal));
  const n = body.length;

  // Date: the column (nearly) all dates; "Txn date" over "Value date" when both are.
  const dateCols = cols.filter((p) => (p.dates + p.serialDates) / Math.max(1, p.filled) >= 0.8 && p.filled / n >= 0.8);
  const date =
    dateCols.find((p) => p.field === 'date' && /txn|tran|post|^date$/i.test(p.header)) ??
    dateCols.find((p) => p.field === 'date') ??
    dateCols.find((p) => p.dates > 0) ??
    dateCols[0];
  if (!date) return fallback();

  // Dr / Cr: a column of DEBIT / CREDIT / Dr / Cr words.
  const drCr = cols.find((p) => p.col !== date.col && p.filled / n >= 0.8 && p.dirWords / Math.max(1, p.filled) >= 0.9);

  const used = new Set([date.col, drCr?.col]);
  const numeric = cols.filter(
    (p) =>
      !used.has(p.col) &&
      p.filled > 0 &&
      p.numbers / p.filled >= 0.9 &&
      !p.serialNumbers &&
      !p.ids &&
      p.field !== 'reference' &&
      p.field !== 'date' &&
      p.field !== 'description',
  );
  const texts = cols.filter((p) => !used.has(p.col) && !numeric.includes(p) && p.textLength > 0);
  const named = texts.filter((p) => p.field === 'description');
  const description = (named.length ? named : texts).reduce<Profile | undefined>((a, b) => (!a || b.textLength > a.textLength ? b : a), undefined);
  const reference = cols.find((p) => p.field === 'reference' && !used.has(p.col) && p.col !== description?.col && !numeric.includes(p));

  const base: StatementLayout = {
    date: date.col,
    description: description?.col ?? (date.col === 0 ? 1 : 0),
    debit: null,
    credit: null,
    amount: null,
    drCr: null,
    balance: null,
    reference: reference?.col ?? null,
    dateOrder: detectDateOrder(body.map((r) => r[date.col] ?? '').filter(Boolean)),
    outflowSign: 'negative',
    decimal,
  };

  // Every way the number columns could fit together.
  const money = numeric.slice(0, 6);
  const candidates: StatementLayout[] = [];
  for (const bal of [null, ...money]) {
    const rest = money.filter((p) => p !== bal);
    for (const a of rest) {
      if (drCr) candidates.push({ ...base, amount: a.col, drCr: drCr.col, balance: bal?.col ?? null });
      else {
        candidates.push({ ...base, amount: a.col, balance: bal?.col ?? null, outflowSign: 'negative' });
        candidates.push({ ...base, amount: a.col, balance: bal?.col ?? null, outflowSign: 'positive' });
      }
      for (const b of rest) if (b !== a) candidates.push({ ...base, debit: a.col, credit: b.col, balance: bal?.col ?? null });
    }
  }
  if (!candidates.length) return fallback();

  const byCol = new Map(cols.map((p) => [p.col, p]));
  let best: { layout: StatementLayout; score: number } | null = null;
  for (const layout of candidates) {
    const score = scoreLayout(sample, headerRow, layout, byCol, n);
    if (!best || score > best.score) best = { layout, score };
  }
  return { headerRow, layout: best!.layout, check: checkLayout(table, headerRow, best!.layout) };
}

function scoreLayout(sample: Table, headerRow: number, layout: StatementLayout, cols: Map<number, Profile>, txRows: number): number {
  const { rows } = extractRows(sample, headerRow, layout);
  const coverage = rows.length / Math.max(1, txRows);
  const agreement = balanceAgreement(rows);
  let score = coverage * 2;
  if (layout.balance !== null) score += agreement === null ? -0.5 : agreement.ratio * 3 - 1;

  // Column names that agree (or clash) with the roles given to them.
  const roles: [Field, number | null][] = [
    ['debit', layout.debit],
    ['credit', layout.credit],
    ['amount', layout.amount],
    ['balance', layout.balance],
  ];
  for (const [role, col] of roles) {
    if (col === null) continue;
    const p = cols.get(col)!;
    if (p.field === role) score += 0.4;
    else if (p.field && p.field !== 'drCr') score -= 0.8;
    if (role !== 'balance') score += (0.1 * p.withFraction) / Math.max(1, p.numbers);
  }

  // Withdrawal and deposit columns are rarely both filled on one row.
  if (layout.debit !== null && layout.credit !== null) {
    const both = sample.slice(headerRow + 1).filter((r) => nonZero(r[layout.debit!], layout) && nonZero(r[layout.credit!], layout)).length;
    if (both / Math.max(1, txRows) > 0.2) score -= 1;
  }

  // Without a balance to prove it: amounts that are never negative are spends; signed ones use minus for money out.
  if (layout.amount !== null && layout.drCr === null) {
    const p = cols.get(layout.amount)!;
    const noMinus = p.negatives === 0;
    if ((layout.outflowSign === 'positive') === noMinus) score += 0.05;
  }
  return score;
}

const nonZero = (v: string | undefined, layout: StatementLayout) => {
  const a = parseAmount(v ?? '', layout.decimal ?? '.');
  return !!a && a.paise > 0;
};

/** How often each row's balance equals the previous balance plus its movement, reading top-down or bottom-up. */
function balanceAgreement(rows: StatementRow[]): { ratio: number; pairs: number } | null {
  let pairs = 0;
  let down = 0;
  let up = 0;
  const signed = (r: StatementRow) => (r.direction === 'credit' ? r.amount : -r.amount);
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1];
    const cur = rows[i];
    if (prev.balance === null || cur.balance === null) continue;
    pairs++;
    if (prev.balance + signed(cur) === cur.balance) down++;
    if (cur.balance + signed(prev) === prev.balance) up++;
  }
  return pairs ? { ratio: Math.max(down, up) / pairs, pairs } : null;
}

/** Checks a layout against the file: rows read, balances adding up, headings agreeing, and how sure that makes it. */
export function checkLayout(table: Table, headerRow: number, layout: StatementLayout): LayoutCheck {
  const decimal = layout.decimal ?? '.';
  const sample = table.slice(0, Math.max(0, headerRow + 1) + SAMPLE);
  const candidates = sample.slice(headerRow + 1).filter((r) => isTxRow(r, decimal)).length;
  const { rows } = extractRows(sample, headerRow, layout);
  const agreement = balanceAgreement(rows);
  const header = headerRow >= 0 ? table[headerRow] : [];
  const named = (col: number | null, ...fields: Field[]) => col === null || fields.includes(classify(header[col] ?? '') as Field);
  const headersAgree =
    headerRow >= 0 &&
    named(layout.date, 'date') &&
    (layout.amount !== null ? named(layout.amount, 'amount') : named(layout.debit, 'debit') && named(layout.credit, 'credit')) &&
    named(layout.balance, 'balance');
  const coverage = rows.length / Math.max(1, candidates);
  const balanced = !!agreement && agreement.pairs >= 2 && agreement.ratio >= 0.9;
  const directionProven = layout.amount === null || layout.drCr !== null || balanced;

  let confidence: Confidence = 'low';
  if (rows.length && coverage >= 0.9 && balanced) confidence = 'high';
  else if (rows.length && coverage >= 0.95 && headersAgree && directionProven && !(layout.balance !== null && agreement && agreement.ratio < 0.5)) {
    confidence = 'high';
  }
  else if (rows.length && coverage >= 0.8 && !(agreement && agreement.pairs >= 2 && agreement.ratio < 0.5)) confidence = 'medium';

  return { rows: rows.length, candidates, balanceAgreement: agreement?.ratio ?? null, headersAgree, directionProven, confidence };
}
