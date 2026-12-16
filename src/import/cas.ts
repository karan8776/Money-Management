import type { ISODate } from '@/domain/dates';
import type { Paise } from '@/domain/money';

import { isPdf, readPdfLines } from './pdf';

/**
 * Mutual fund Consolidated Account Statements (CAS) from CAMS and KFintech: the "detailed" statement (every
 * transaction of every folio over a period) and the "summary" (holdings on a date). Both RTAs send the same
 * consolidated layout, covering funds serviced by either of them, as a PDF locked with the password chosen
 * when asking for it.
 *
 * The PDF is read as plain lines (pieces of text split at column gaps) and parsed line by line:
 *   AMC name                      → "Axis Mutual Fund"
 *   Folio No: 91012345678 / 0 …   → the folio, then the holder's name on the next line
 *   CODE-Scheme name - ISIN: … (Advisor: …) Registrar : CAMS   (may wrap onto a second line)
 *   Opening Unit Balance: 0.000
 *   10-Apr-2022  Systematic Investment  1,999.90  38.386  52.1000  38.386
 *   10-Apr-2022  *** Stamp Duty ***  0.10
 *   Closing Unit Balance: 1,645.431  NAV on 30-Nov-2026: INR 95.4567  Total Cost Value: …  Market Value on …: INR …
 */

export class NotCasError extends Error {}

export interface CasTransaction {
  date: ISODate;
  description: string;
  /** As printed, signed: negative for redemptions, switch-outs and reversals. */
  amount: Paise | null;
  /** Signed units bought or sold, when the line moves units. */
  units: number | null;
  nav: number | null;
  /** Units held after this line. */
  balance: number | null;
  /** Money from the investor's side: negative = paid in (purchases, stamp duty), positive = paid out (redemptions, IDCW paid). */
  flow: Paise;
}

export interface CasFund {
  amc: string | null;
  /** "91012345678/0". */
  folio: string;
  /** First holder's name, as printed under the folio. */
  holder: string | null;
  /** Scheme name without the code, ISIN, advisor and registrar. */
  name: string;
  isin: string | null;
  /** "CAMS" or "KFINTECH". */
  rta: string | null;
  openingUnits: number | null;
  closingUnits: number;
  nav: number | null;
  /** Date of the NAV and market value. */
  valueDate: ISODate;
  /** Cost of the units held, as the RTA works it out. */
  cost: Paise | null;
  value: Paise;
  transactions: CasTransaction[];
  /** Opening units plus every line's units add up to the closing units (null for a summary). */
  unitsAgree: boolean | null;
}

export interface CasStatement {
  kind: 'detailed' | 'summary';
  /** Start of the period of a detailed statement. */
  from: ISODate | null;
  /** End of the period, or the "as on" date of a summary. */
  to: ISODate;
  /** The name that holds most folios. */
  investor: string | null;
  funds: CasFund[];
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DATE = String.raw`\d{1,2}-[A-Za-z]{3}-\d{4}`;
const NUM = String.raw`\(?-?[\d,]*\d(?:\.\d+)?\)?`;
const ISIN = /\b(IN[EF][0-9A-Z]{8}\d)\b/;

/** "10-Apr-2022" → "2022-04-10". */
export function casDate(s: string): ISODate | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s.trim());
  const mon = m && MONTHS[m[2].toLowerCase()];
  if (!m || !mon) return null;
  const d = Number(m[1]);
  if (d < 1 || d > 31) return null;
  return `${m[3]}-${String(mon).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** "(1,234.567)" → -1234.567. */
function num(s: string): number | null {
  const t = s.trim();
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-');
  const v = Number(t.replace(/[(),\s-]/g, ''));
  return Number.isFinite(v) && /\d/.test(t) ? (neg ? -v : v) : null;
}

const paise = (rupees: number) => Math.round(rupees * 100);

/** Reads a CAS PDF. Throws PasswordError (from './pdf') until the right password is given, NotCasError for other PDFs. */
export function readCas(bytes: Uint8Array, password?: string): CasStatement {
  if (!isPdf(bytes)) throw new NotCasError('Choose the CAS PDF from CAMS or KFintech.');
  return parseCasLines(readPdfLines(bytes, password));
}

interface Draft {
  amc: string | null;
  folio: string;
  holder: string | null;
  header: string;
  openingUnits: number | null;
  closingUnits: number | null;
  nav: number | null;
  valueDate: ISODate | null;
  cost: Paise | null;
  value: Paise | null;
  transactions: CasTransaction[];
}

export function parseCasLines(lines: string[][]): CasStatement {
  const text = lines.map((l) => l.join('\t').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const head = text.slice(0, 60).join('\n');
  const kindMatch = /consolidated\s+account\s+(statement|summary)/i.exec(head);
  const period = new RegExp(`(${DATE})\\s+to\\s+(${DATE})`, 'i').exec(head);
  const asOn = new RegExp(`as\\s+on\\s+(${DATE})`, 'i').exec(head);
  if (!kindMatch && !period && !asOn) {
    throw new NotCasError('This doesn’t look like a CAS from CAMS or KFintech. Ask camsonline.com or kfintech.com for a “Consolidated Account Statement”.');
  }
  const kind = /summary/i.test(kindMatch?.[1] ?? '') || (!period && asOn) ? 'summary' : 'detailed';
  const from = period ? casDate(period[1]) : null;
  const to = casDate((period ? period[2] : asOn?.[1]) ?? '');
  const funds = kind === 'summary' ? parseSummary(text, to) : parseDetailed(text, to);
  if (!funds.length) throw new NotCasError('No mutual fund holdings were found in this statement.');
  const end = to ?? funds.reduce((m, f) => (f.valueDate > m ? f.valueDate : m), funds[0].valueDate);
  return { kind, from, to: end, investor: mostCommon(funds.map((f) => f.holder)), funds };
}

function mostCommon(xs: (string | null)[]): string | null {
  const n = new Map<string, number>();
  for (const x of xs) if (x) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// -- detailed -----------------------------------------------------------------------------------------

const FOLIO = /Folio\s*No\.?\s*:?\s*([0-9A-Z]+(?:\s*\/\s*[0-9A-Z]+)?)/i;
const OPENING = /Opening\s+Unit\s+Balance\s*:?\s*([\d,.()-]+)/i;
const CLOSING = /Closing\s+Unit\s+Balance\s*:?\s*([\d,.()-]+)/i;
const NAV_ON = new RegExp(`NAV\\s+on\\s+(${DATE})\\s*:?\\s*(?:INR|Rs\\.?)?\\s*(${NUM})`, 'i');
const COST = new RegExp(`(?:Total\\s+)?Cost\\s+Value\\s*:?\\s*(?:INR|Rs\\.?)?\\s*(${NUM})`, 'i');
const VALUE = new RegExp(`(?:Market\\s+Value|Valuation)\\s+on\\s+(${DATE})\\s*:?\\s*(?:INR|Rs\\.?)?\\s*(${NUM})`, 'i');
/** Figures on a transaction line always have decimals, so "Systematic Investment (1)" keeps its "(1)". */
const TX_NUM = String.raw`\(?-?[\d,]*\d\.\d+\)?`;
const TX = new RegExp(`^(${DATE})\\s+(.*?)((?:\\s+${TX_NUM})*)$`);
const SCHEME_START = /ISIN|Registrar\s*:|^[A-Z0-9]*\d[A-Z0-9]*\s*-\s*[A-Za-z]/;
const NOT_A_NAME = /mutual\s*fund|registrar|nominee|isin|opening|closing|page|statement|summary|consolidated|portfolio|folio|pan\b|kyc|email|mobile|advisor|\d/i;

function parseDetailed(text: string[], to: ISODate | null): CasFund[] {
  const out: CasFund[] = [];
  let amc: string | null = null;
  let folio: string | null = null;
  let holder: string | null = null;
  let wantHolder = false;
  let header: string[] | null = null;
  let fund: Draft | null = null;

  const finish = () => {
    if (fund) {
      const f = toFund(fund, to);
      if (f) out.push(f);
    }
    fund = null;
  };
  const startFund = (h: string) => {
    finish();
    fund = {
      amc,
      folio: folio ?? '',
      holder,
      header: h,
      openingUnits: null,
      closingUnits: null,
      nav: null,
      valueDate: null,
      cost: null,
      value: null,
      transactions: [],
    };
    header = null;
  };
  const closingFigures = (f: Draft, line: string) => {
    let m = NAV_ON.exec(line);
    if (m) [f.valueDate, f.nav] = [casDate(m[1]) ?? f.valueDate, num(m[2]) ?? f.nav];
    m = COST.exec(line);
    if (m && num(m[1]) !== null) f.cost = paise(num(m[1])!);
    m = VALUE.exec(line);
    if (m && num(m[2]) !== null) [f.valueDate, f.value] = [casDate(m[1]) ?? f.valueDate, paise(num(m[2])!)];
  };

  for (const line of text) {
    const folioMatch = FOLIO.exec(line);
    if (folioMatch) {
      finish();
      folio = folioMatch[1].replace(/\s+/g, '');
      holder = null;
      wantHolder = true;
      header = null;
      continue;
    }
    if (/^nominee/i.test(line)) continue;

    // Inside a scheme: transactions until the closing balance.
    const f = fund as Draft | null;
    if (f && f.closingUnits === null) {
      const open = OPENING.exec(line);
      if (open) {
        f.openingUnits = num(open[1]);
        continue;
      }
      const close = CLOSING.exec(line);
      if (close) {
        f.closingUnits = num(close[1]);
        closingFigures(f, line);
        continue;
      }
      const tx = TX.exec(line);
      if (tx) {
        const t = toTransaction(tx[1], tx[2], tx[3]);
        if (t) f.transactions.push(t);
        continue;
      }
      // A scheme without a closing line (a damaged page): a new scheme starts here.
      if (!SCHEME_START.test(line) || f.transactions.length === 0) continue;
    }
    // Closing figures that wrapped onto the line after "Closing Unit Balance".
    if (f && f.closingUnits !== null && (f.value === null || f.nav === null) && /NAV\s+on|Cost\s+Value|Market\s+Value|Valuation\s+on/i.test(line)) {
      closingFigures(f, line);
      continue;
    }

    // The scheme heading, which can wrap over a few lines.
    if (header) {
      if (OPENING.test(line)) {
        startFund(header.join(' '));
        (fund as Draft | null)!.openingUnits = num(OPENING.exec(line)![1]);
        continue;
      }
      header.push(line);
      if (/Registrar\s*:/i.test(line)) startFund(header.join(' '));
      else if (header.length > 4) header = null;
      continue;
    }
    if (folio && SCHEME_START.test(line) && !/^(date|\(inr\))/i.test(line)) {
      wantHolder = false;
      header = [line];
      if (/Registrar\s*:/i.test(line)) startFund(line);
      continue;
    }
    if (wantHolder && /^[A-Za-z][A-Za-z .'&]{1,80}$/.test(line) && !NOT_A_NAME.test(line)) {
      holder = line;
      wantHolder = false;
      continue;
    }
    if (/mutual\s*fund$/i.test(line) && line.length < 80 && !/\d/.test(line)) amc = line;
  }
  finish();
  return out;
}

function toTransaction(dateText: string, desc: string, nums: string): CasTransaction | null {
  const date = casDate(dateText);
  if (!date) return null;
  const description = desc.replace(/\s+/g, ' ').trim();
  const values = nums
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(num)
    .filter((v): v is number => v !== null);
  let amount: number | null = null;
  let units: number | null = null;
  let nav: number | null = null;
  let balance: number | null = null;
  if (values.length >= 4) [amount, units, nav, balance] = values.slice(-4);
  else if (values.length === 3) {
    // Amount, units, NAV when they agree; otherwise units, NAV, balance without an amount.
    const [a, b, c] = values;
    if (Math.abs(Math.abs(b * c) - Math.abs(a)) <= Math.max(1, 0.01 * Math.abs(a))) [amount, units, nav] = values;
    else [units, nav, balance] = values;
  } else if (values.length === 2) [units, balance] = values;
  else if (values.length === 1) amount = values[0];
  if (!description && amount === null && units === null) return null;

  return { date, description, amount: amount === null ? null : paise(amount), units, nav, balance, flow: flowOf(description, amount, units) };
}

/** Money from the investor's side for a CAS line. */
function flowOf(desc: string, amount: number | null, units: number | null): Paise {
  if (amount === null || amount === 0) return 0;
  // Reinvested IDCW and bonus units: no money moves.
  if (/re-?invest|bonus/i.test(desc)) return 0;
  if (units !== null && units !== 0) return -paise(amount);
  // Lines with an amount but no units.
  if (/stamp\s*duty|\bstt\b|\btds\b|tax/i.test(desc)) return -paise(Math.abs(amount));
  if (/idcw|dividend|payout|paid/i.test(desc)) return paise(Math.abs(amount));
  return 0;
}

function toFund(d: Draft, to: ISODate | null): CasFund | null {
  const h = schemeHeading(d.header);
  if (!h.name) return null;
  const sumUnits = d.transactions.reduce((s, t) => s + (t.units ?? 0), 0);
  const lastBalance = [...d.transactions].reverse().find((t) => t.balance !== null)?.balance ?? null;
  const closing = d.closingUnits ?? lastBalance ?? (d.openingUnits ?? 0) + sumUnits;
  const valueDate = d.valueDate ?? to ?? d.transactions[d.transactions.length - 1]?.date;
  if (!valueDate) return null;
  const value = d.value ?? (d.nav !== null ? paise(closing * d.nav) : null);
  if (value === null) return null;
  return {
    amc: d.amc,
    folio: d.folio,
    holder: d.holder,
    ...h,
    openingUnits: d.openingUnits,
    closingUnits: closing,
    nav: d.nav,
    valueDate,
    cost: d.cost,
    value,
    transactions: d.transactions,
    unitsAgree: Math.abs((d.openingUnits ?? 0) + sumUnits - closing) < 0.0015 * Math.max(1, d.transactions.length),
  };
}

/** "B205RG-Aditya Birla … - Growth-Direct Plan - ISIN: INF209K01UN8(Advisor: DIRECT) Registrar : CAMS" → its parts. */
export function schemeHeading(raw: string): { name: string; isin: string | null; rta: string | null } {
  const rta = /Registrar\s*:\s*([A-Za-z]+)/i.exec(raw)?.[1]?.toUpperCase() ?? null;
  const isin = ISIN.exec(raw)?.[1] ?? null;
  const name = raw
    .replace(/Registrar\s*:\s*[A-Za-z]*/gi, ' ')
    .replace(/\(\s*Advisor\s*:[^)]*\)?/gi, ' ')
    .replace(/[-–\s]*ISIN\s*:?\s*[A-Z0-9]{12}/gi, ' ')
    .replace(/\(?\b(non-?\s*demat|demat)\b\)?/gi, ' ')
    .replace(/^\s*[A-Z0-9]*\d[A-Z0-9]*\s*-\s*/, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s\-–(]+$/, '')
    .trim();
  return { name, isin, rta };
}

// -- summary ------------------------------------------------------------------------------------------

const SUMMARY_ROW = new RegExp(
  `^([0-9A-Z]+(?:\\s*/\\s*[0-9A-Z]+)?)\\s+(IN[EF][0-9A-Z]{8}\\d)\\s+(.+?)\\s+(${NUM})\\s+(${NUM})\\s+(${DATE})\\s+(${NUM})\\s+(${NUM})(?:\\s+([A-Za-z]+))?$`,
);

function parseSummary(text: string[], to: ISODate | null): CasFund[] {
  const out: CasFund[] = [];
  let investor: string | null = null;
  let last: { fund: CasFund; raw: string } | null = null;
  for (const line of text) {
    const m = SUMMARY_ROW.exec(line);
    if (m) {
      const h = schemeHeading(`${m[3]} Registrar : ${m[9] ?? ''}`);
      const units = num(m[5]) ?? 0;
      const nav = num(m[7]);
      const fund: CasFund = {
        amc: null,
        folio: m[1].replace(/\s+/g, ''),
        holder: investor,
        name: h.name,
        isin: m[2],
        rta: m[9] ? m[9].toUpperCase() : null,
        openingUnits: null,
        closingUnits: units,
        nav,
        valueDate: casDate(m[6]) ?? to ?? '',
        cost: num(m[4]) === null ? null : paise(num(m[4])!),
        value: paise(num(m[8]) ?? 0),
        transactions: [],
        unitsAgree: null,
      };
      out.push(fund);
      last = { fund, raw: m[3] };
      continue;
    }
    // A scheme name that wrapped in its cell continues on the next line.
    if (last && /[A-Za-z]/.test(line) && !/^total\b/i.test(line) && !/\d{2}-[A-Za-z]{3}-\d{4}/.test(line) && line.length < 80) {
      last.raw = `${last.raw} ${line}`;
      last.fund.name = schemeHeading(last.raw).name;
      continue;
    }
    last = null;
    if (!out.length && !investor && /^[A-Za-z][A-Za-z .'&]{1,80}$/.test(line) && !NOT_A_NAME.test(line)) investor = line;
  }
  return out;
}
