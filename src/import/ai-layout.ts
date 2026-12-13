import { z } from 'zod';

import { complete, type AiConfig } from '@/ai/providers';

import { findHeader } from './detect';
import { detectDecimal, parseAmount, parseDate, type StatementLayout } from './statement';
import type { Table } from './table';

/**
 * Asks an AI model which row holds the column headings and what each column means, for statements the
 * on-device detection is unsure about. Only the layout comes back; every row is still read on the phone,
 * and the result is checked against the running balance like any other layout.
 *
 * Only a masked sample is sent: the first rows of the file, with account / card / reference numbers,
 * emails, UPI ids and phones hidden, name and address lines blanked, and at most 15 transactions.
 */

const MAX_DATA_ROWS = 15;
/** Lines above the first transaction to include (title, account details, headings). */
const MAX_PREAMBLE = 25;
const MAX_CELL = 48;

export interface AiLayoutResult {
  headerRow: number;
  layout: StatementLayout;
  /** Bank or card name the model read from the file, if any. */
  bankName: string | null;
  /** Short note from the model about anything unusual. */
  note: string | null;
}

const PERSONAL = /\b(name|customer|holder|address|addr|email|e-mail|mobile|phone|contact|nominee|pan|aadhaar|dob|birth|city|pin\s*code|branch\s*address)\b/i;

const STATEMENT_WORDS = /\b(statement|account|a\/c|bank|period|summary|savings|current|transactions?|details|credit card|card)\b/i;

const isDateCell = (v: string) => /\d/.test(v) && (parseDate(v, 'DMY') !== null || parseDate(v, 'MDY') !== null);

/** An amount ("1,23,456.78", "-450", "15.000,00 Cr"), not an account or reference number that happens to be digits. */
function looksLikeAmount(v: string, decimal: StatementLayout['decimal']): boolean {
  if (v.length > 20 || parseAmount(v, decimal) === null) return false;
  const whole = v.replace(/[^\d.,]/g, '').split(decimal === ',' ? ',' : '.')[0].replace(/\D/g, '');
  return whole.length <= 9 && !/^0\d/.test(whole);
}

/** Hides identifying details in one cell; dates and plain amounts are kept (they show the format). */
export function maskCell(raw: string, decimal: StatementLayout['decimal'] = '.'): string {
  const v = raw.trim();
  if (!v) return '';
  if (isDateCell(v) && v.length <= 24) return v;
  if (looksLikeAmount(v, decimal)) return v;
  const masked = v
    .replace(/[\w.+]+@[a-z0-9]+(?:\.[a-z0-9]+)*/gi, 'xx@xx') // emails and UPI ids
    .replace(/\d[\d\s-]{2,}\d/g, (m) => m.replace(/\d/g, '#')) // account, card, phone, reference numbers
    .replace(/\d{4,}/g, (m) => m.replace(/\d/g, '#'));
  return masked.length > MAX_CELL ? `${masked.slice(0, MAX_CELL)}…` : masked;
}

/** The rows sent to the model, as numbered JSON lines, and the same text for the person to see first. */
export function buildSample(table: Table): { text: string; rows: number; width: number } {
  const decimal = detectDecimal(table.slice(0, 300).flat());
  const { dataStart } = findHeader(table, decimal);
  const start = dataStart >= 0 ? dataStart : 0;
  const from = Math.max(0, start - MAX_PREAMBLE);
  const end = Math.min(table.length, start + MAX_DATA_ROWS);
  const lines: string[] = [];
  if (from > 0) lines.push(`(rows 0-${from - 1} not shown)`);
  let width = 0;
  for (let r = from; r < end; r++) {
    const row = table[r];
    width = Math.max(width, row.length);
    const filled = row.filter(Boolean).length;
    let cells: string[];
    if (r < start && filled <= 2) {
      // Title and account-detail lines: only their shape matters. Wording like "Statement of account" is kept;
      // anything else (a name or address on its own line, as PDF statements print them) is hidden.
      cells = row.map((c) => (c ? (/^[a-z\s.:/-]{2,30}$/i.test(c) && STATEMENT_WORDS.test(c) && !PERSONAL.test(c) ? c : '[text]') : ''));
    } else {
      cells = row.map((c, i) => (i > 0 && PERSONAL.test(row[i - 1] ?? '') && r < start ? '[hidden]' : maskCell(c, decimal)));
    }
    lines.push(`${r}: ${JSON.stringify(cells)}`);
  }
  if (table.length > end) lines.push(`… ${table.length - end} more rows not shown`);
  return { text: lines.join('\n'), rows: end, width };
}

const SYSTEM = `You read the layout of bank, credit card and wallet statements exported as CSV or Excel or read from a PDF (rebuilt into rows and columns from where the text sits on the page), mostly from Indian banks but from anywhere.
You get the first rows of a file as numbered lines: "<row number>: [cells as a JSON array]". Column numbers are 0-based positions in that array.
Personal details are masked with # or [hidden]; ignore that.
Work out:
- headerRow: the row number holding the column headings, or -1 if the file has none. Title, account and period lines above it are not headings.
- the column number of each field, or null when the statement has no such column:
  date (transaction or posting date; prefer it over value date), description (narration / particulars / remarks / merchant),
  debit (money out: withdrawal, debit, paid out) and credit (money in: deposit, credit) when they are separate columns,
  amount when one column holds every amount, drCr when a separate column says Dr/Cr or Debit/Credit for that amount,
  balance (running / closing balance), reference (cheque no., ref no., UTR).
  Use either debit+credit or amount, never both. Column names can be in any language, abbreviated or generic; decide from the values too.
- dateOrder: "DMY", "MDY" or "YMD", from the dates (a first part above 12 means day first; Indian files are almost always DMY).
- outflowSign: for a single amount column without drCr, whether money going out is "negative" (e.g. -450) or "positive" (card statements, where charges are plain and payments are negative). Use the balance column to check if there is one. Use "negative" when it does not apply.
- decimal: "." if amounts look like 1,234.50 or 1,23,456.50; "," if they look like 1.234,50 or 15000,00.
- bankName: the bank or card name if the file shows it, else null.
- note: one short sentence if something is unusual, else null.
Reply with only a JSON object with keys headerRow, date, description, debit, credit, amount, drCr, balance, reference, dateOrder, outflowSign, decimal, bankName, note.`;

const col = z.number().int().min(0).nullable();
const ReplySchema = z.object({
  headerRow: z.number().int().min(-1),
  date: z.number().int().min(0),
  description: z.number().int().min(0),
  debit: col.optional().default(null),
  credit: col.optional().default(null),
  amount: col.optional().default(null),
  drCr: col.optional().default(null),
  balance: col.optional().default(null),
  reference: col.optional().default(null),
  dateOrder: z.enum(['DMY', 'MDY', 'YMD']).catch('DMY'),
  outflowSign: z.enum(['negative', 'positive']).catch('negative'),
  decimal: z.enum(['.', ',']).catch('.'),
  bankName: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
});

/** Pulls the JSON object out of a model reply (which may wrap it in a code fence or a sentence) and validates it. */
export function parseLayoutReply(reply: string, table: Table): AiLayoutResult {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI reply had no layout in it. Try again or pick another model.');
  let json: unknown;
  try {
    json = JSON.parse(reply.slice(start, end + 1));
  } catch {
    throw new Error('The AI reply was not valid JSON. Try again or pick another model.');
  }
  const parsed = ReplySchema.safeParse(json);
  if (!parsed.success) throw new Error('The AI reply was missing the date or description column. Try again or pick another model.');
  const r = parsed.data;
  if (r.headerRow >= table.length) throw new Error('The AI pointed at a headings row that is not in the file.');

  const width = Math.max(1, ...table.slice(Math.max(0, r.headerRow), r.headerRow + 50).map((row) => row.length));
  const inRange = (c: number | null) => (c !== null && c < width ? c : null);
  const split = inRange(r.debit) !== null || inRange(r.credit) !== null;
  const layout: StatementLayout = {
    date: Math.min(r.date, width - 1),
    description: Math.min(r.description, width - 1),
    debit: split ? inRange(r.debit) : null,
    credit: split ? inRange(r.credit) : null,
    amount: split ? null : inRange(r.amount),
    drCr: split ? null : inRange(r.drCr),
    balance: inRange(r.balance),
    reference: inRange(r.reference),
    dateOrder: r.dateOrder,
    outflowSign: r.outflowSign,
    decimal: r.decimal,
  };
  if (layout.debit === null && layout.credit === null && layout.amount === null) {
    throw new Error('The AI could not find an amount column in this file.');
  }
  return { headerRow: r.headerRow, layout, bankName: r.bankName?.trim() || null, note: r.note?.trim() || null };
}

export interface PromptHints {
  fileName?: string;
  accountType?: string;
}

/** The exact text sent to the model (shown to the person before sending). */
export function buildAiPrompt(table: Table, hints: PromptHints = {}): string {
  const sample = buildSample(table);
  const context = [
    hints.fileName ? `File name: ${hints.fileName.replace(/\d{4,}/g, (m) => m.replace(/\d/g, '#'))}` : null,
    hints.accountType ? `It is being imported into a ${hints.accountType.replace('_', ' ')} account.` : null,
    `The file has ${table.length} rows in total.`,
  ]
    .filter(Boolean)
    .join('\n');
  return `${context}\n\n${sample.text}`;
}

/** Sends the masked sample to the model and returns the layout it suggests. */
export async function suggestLayoutWithAi(config: AiConfig, apiKey: string | null, table: Table, hints: PromptHints = {}): Promise<AiLayoutResult> {
  const reply = await complete(config, apiKey, { system: SYSTEM, prompt: buildAiPrompt(table, hints), json: true, maxTokens: 8000 });
  return parseLayoutReply(reply, table);
}
