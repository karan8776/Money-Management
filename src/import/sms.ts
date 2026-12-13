import type { ISODate } from '@/domain/dates';
import type { Paise } from '@/domain/money';

import { guessBank, isAtmWithdrawal, isCardBillPayment } from './categorize';
import { merchantFromNarration, parseAmount, parseDate, type Direction } from './statement';

/**
 * Reads bank, card and UPI alert messages (SMS or notifications) sent by Indian banks
 * and turns each into a transaction: amount, money in or out, date, payee, the last
 * digits of the account or card, the bank's reference and the balance after it.
 * Pure logic, no database. OTPs, offers, failed payments and "will be debited" notices
 * are recognized and skipped with a reason.
 */

export type Instrument = 'account' | 'debit_card' | 'credit_card' | 'card' | 'wallet';

export interface BankMessage {
  /** The message as given, trimmed. */
  text: string;
  amount: Paise;
  direction: Direction;
  /** Date in the message; null when it has none (use the day it arrived). */
  date: ISODate | null;
  /** Readable payee / payer ("Swiggy", "Acme Technologies"), or ''. */
  merchant: string;
  /** The part of the message that names the payee (a narration or name), for category hints. */
  detail: string;
  /** UPI id of the other side, when given. */
  vpa: string | null;
  /** UPI RRN, IMPS/NEFT reference or transaction id. */
  reference: string | null;
  /** Bank name, e.g. "HDFC Bank", or ''. */
  bank: string;
  /** What the money moved through. */
  instrument: Instrument | null;
  /** Last digits of the account or card ("1234"), when given. */
  last4: string | null;
  /** Account balance after it, when the message says. */
  balance: Paise | null;
  /** Cash taken out at an ATM. */
  atm: boolean;
  /** Money from an account paying a credit card bill. */
  cardBill: boolean;
  /** A credit card's bill being paid (a credit on the card). */
  cardPaymentReceived: boolean;
  /** high = amount, direction, account digits and a payee or reference were all found. */
  confidence: 'high' | 'low';
}

export type SkipReason = 'otp' | 'failed' | 'upcoming' | 'request' | 'promo' | 'not-transaction';

export const SKIP_LABELS: Record<SkipReason, string> = {
  otp: 'OTP or code',
  failed: 'Failed or declined payment',
  upcoming: 'Reminder of a payment still to come',
  request: 'Payment request, not a payment',
  promo: 'Offer or advert',
  'not-transaction': 'No amount moved in or out',
};

export type ParseResult = { ok: true; message: BankMessage } | { ok: false; reason: SkipReason; text: string };

/** Several pasted messages, separated by blank lines. */
export function splitMessages(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((m) => m.trim())
    .filter((m) => m.length >= 10);
}

export function parseMessages(text: string): ParseResult[] {
  return splitMessages(text).map(parseBankMessage);
}

// -- recognizing what the message is -------------------------------------------

/** Verbs that say money has already moved. */
const DONE = /\b(debited|credited|spent|sent|received|withdrawn|deposited|transferred|paid|deducted|charged|refunded|purchase)\b/i;
const OTP = /\botp\b[^.\n]{0,40}?\b\d{4,8}\b|\b\d{4,8}\b[^.\n]{0,40}?\botp\b|one[\s-]*time[\s-]*pass(word|code)|verification\s*code/i;
const FAILED = /\b(declined|failed|unsuccessful|could not be (processed|completed)|was not successful|not processed|insufficient (funds|balance)|rejected)\b/i;
const UPCOMING =
  /\b(will be (auto[\s-]*)?(debited|deducted|charged|paid|presented)|is due|are due|due (on|by|date|today|tomorrow)|payable (by|on)|scheduled for|upcoming|reminder|min(imum)?\.?\s*(amt|amount)\s*due|total\s*(amt\.?\s*|amount\s*)?due|statement (is |has been )?generated|mandate (has been |is )?(registered|created|set up|successfully))\b/i;
const REQUEST = /\b(has requested|requested (money|rs|inr|₹)|collect request|is requesting|request(ed)? (for|of) (rs|inr|₹)|to approve|approve (the|this) request)\b/i;
const PROMO =
  /\b(offer|congratulations|congrats|pre[\s-]*approved|eligible|apply now|click|win|loan of (up to|upto)|limit (enhancement|increase)|get (up to|upto)|exclusive|hurry|discount|voucher|avail now|lowest emi)\b/i;

/** Text before "Not you? Call ..." and similar footers, which carry phone numbers that look like references. */
function body(text: string): string {
  const m = /\b(not you|if not (you|done|u|made|initiated|withdrawn|by you)|not (done|initiated|made) by you|if this (was|is) not you|call\s*(us\s*)?(on|at)?\s*\d|sms\s+block|to block|report (it|fraud)|for dispute|never share|do not share|t&c)\b/i.exec(
    text,
  );
  return m && m.index > 20 ? text.slice(0, m.index) : text;
}

// -- amounts -------------------------------------------------------------------

interface Mention {
  index: number;
  paise: Paise;
  /** "Avl bal", "balance" before it. */
  balance: boolean;
  /** "Avl limit", "outstanding", "due" before it. */
  other: boolean;
}

const NUMBER = '([0-9][0-9,]*(?:\\.\\d{1,2})?)';

function amountMentions(s: string): Mention[] {
  const found: Mention[] = [];
  const add = (index: number, raw: string) => {
    const a = parseAmount(raw);
    if (!a || a.paise <= 0) return;
    const before = s.slice(Math.max(0, index - 30), index);
    const balance = /\b(bal(ance)?|bal\.)\b[^0-9]{0,25}$/i.test(before) || /\bavl\.?\s*bal|avail(able)?\s*bal/i.test(before.slice(-20));
    const other = !balance && /\b(limit|lmt|outstanding|o\/s|due|cr\.?\s*lim)\b[^0-9]{0,20}$/i.test(before);
    found.push({ index, paise: a.paise, balance, other });
  };
  for (const m of s.matchAll(new RegExp(`(?:\\brs\\.?|\\binr|₹)\\s*${NUMBER}`, 'gi'))) add(m.index, m[1]);
  // SBI: "debited by 450.0 on date ...", without a currency sign.
  for (const m of s.matchAll(new RegExp(`\\b(?:debited|credited|withdrawn|spent|paid|sent|received|deposited)\\s+(?:by|for|with|of)\\s+${NUMBER}(?![\\d/-])`, 'gi'))) {
    const at = m.index + m[0].length - m[1].length;
    if (!found.some((f) => Math.abs(f.index - at) < 8)) add(at, m[1]);
  }
  return found.sort((a, b) => a.index - b.index);
}

// -- direction -----------------------------------------------------------------

function directionOf(s: string): Direction | null {
  // "debit card" / "credit card" / "credit limit" name things, not movements.
  const t = s.replace(/\b(debit|credit)\s*(card|limit|lmt)\b/gi, 'card');
  const debit = /\b(debited|debit|spent|sent|paid|withdrawn|withdrawal|purchased?|deducted|charged|transferred to|txn of|used (at|for|on)|money out)\b/i.exec(t);
  const credit = /\b(credited|credit|received|deposited|refund(ed)?|reversed|reversal|cashback|added to|money in)\b/i.exec(t);
  if (debit && credit) return debit.index <= credit.index ? 'debit' : 'credit';
  if (debit) return 'debit';
  if (credit) return 'credit';
  const dc = /\b(dr|cr)\b\.?/i.exec(t);
  return dc ? (dc[1].toLowerCase() === 'dr' ? 'debit' : 'credit') : null;
}

// -- account / card ------------------------------------------------------------

function instrumentOf(s: string): { instrument: Instrument | null; last4: string | null } {
  const account = /\b(?:a\/c|ac|acct|account)\.?\s*(?:no\.?|number)?\s*[:.#-]?\s*(?:ending(?:\s*(?:with|in))?\s*)?[x*.]*\s?(\d{3,6})\b/i.exec(s);
  const card = /\b(credit\s*card|debit\s*card|card)\s*(?:no\.?|number)?\s*(?:ending(?:\s*(?:with|in))?)?\s*[:.#-]?\s*[x*.]*\s?(\d{4})\b/i.exec(s);
  const creditLike = /credit\s*card|avl\.?\s*(lmt|limit)|available\s*(credit\s*)?limit|credit\s*limit/i.test(s);
  if (card && (!account || card.index < account.index)) {
    const word = card[1].toLowerCase().replace(/\s+/g, ' ');
    const instrument: Instrument = word === 'debit card' ? 'debit_card' : word === 'credit card' || creditLike ? 'credit_card' : 'card';
    return { instrument, last4: card[2] };
  }
  if (account) return { instrument: 'account', last4: account[1] };
  if (/\bwallet\b/i.test(s)) return { instrument: 'wallet', last4: null };
  if (/credit\s*card/i.test(s)) return { instrument: 'credit_card', last4: null };
  return { instrument: null, last4: null };
}

// -- payee -----------------------------------------------------------------------

const NOT_A_NAME =
  /^(?:(?:your|you|ur|a\/c|ac|acct|account|card|credit card|debit card|inr|block|report|dispute|us|call|the|date|ending|xx+|self|transfer|bank|beneficiary|mobile|net\s*banking|atm|branch|ref|refno|txn|transaction|info|details|avl|available|balance|limit)\b|rs\b|₹|upi\b(?![/-])|(?:imps|neft|rtgs)\s*$)/i;

function cleanName(raw: string): string {
  return raw
    .replace(/^(vpa|upi\s*id|m\/s\.?|merchant|beneficiary|payee)\s*[:-]?\s*/i, '')
    .replace(/\s*\b(via|using|thru|through)\b.*$/i, '')
    .replace(/[.\s]+$/, '')
    .trim();
}

function looksLikeName(c: string, bank: string): boolean {
  if (c.length < 2 || !/[a-z]{2}/i.test(c)) return false;
  if (NOT_A_NAME.test(c)) return false;
  if (/^\d/.test(c)) return false;
  // "HDFC Bank A/C *1234", "ICICI Bank Card XX5678": this account, not the payee.
  if (/\b(a\/c|ac|acct|account|card)\b/i.test(c)) return false;
  if (bank && guessBank(c) === bank && c.split(/\s+/).length <= 3) return false;
  return true;
}

/** A narration like "UPI/P2M/634512345678/SWIGGY" or "NEFT Cr-CITI0000001-ACME TECHNOLOGIES PVT LTD-SALARY". */
const NARRATION = /\b((?:upi|neft|imps|rtgs|ach|nach|pos|mmt|bil)\s*(?:cr|dr)?[/-][^\n;]*?)(?=\.(?=\s*[A-Z])|;|\n|$|\s+(?:on|avl|avail|ref)\b)/i;
const PREPOSITION =
  /\b(?:at|to|towards|from|by|for|on|in favou?r of|info:?)\s+([^\n;,()]{2,60}?)(?=\s+(?:on|via|ref|refno|upi|using|thru|through|with|avl|avail|txn|at|from|for|is|was|has|and|dated|date)\b|\s*[.,;(\n]|\s*$)/gi;

function payeeOf(s: string, bank: string, atm: boolean): { merchant: string; detail: string; vpa: string | null } {
  const vpa = /\b([a-z0-9][a-z0-9._-]{1,60}@[a-z][a-z0-9]{1,30})\b/i.exec(s)?.[1] ?? null;
  if (atm) return { merchant: 'ATM withdrawal', detail: '', vpa };
  const done = (detail: string) => {
    const merchant = merchantFromNarration(detail);
    return { merchant: merchant === detail && detail.length > 40 ? '' : merchant, detail, vpa };
  };

  // ICICI: "Acct XX234 debited for Rs 450.00 on 05-Dec-26; SWIGGY credited."
  const icici = /;\s*([^;.\n]{2,60}?)\s+credited\b/i.exec(s)?.[1];
  if (icici && looksLikeName(icici.trim(), bank)) return done(cleanName(icici));

  const narration = NARRATION.exec(s)?.[1];
  if (narration && /[a-z]{3}/i.test(narration.replace(/^(upi|neft|imps|rtgs|ach|nach|pos|mmt|bil)/i, ''))) {
    const m = merchantFromNarration(narration.trim());
    if (m && !/^(Upi|Neft|Imps)$/.test(m)) return { merchant: m, detail: narration.trim(), vpa };
  }

  // "to VPA swiggy@icici", "from priya@okaxis"
  const toVpa = /\b(?:to|from|by|at)\s+(?:vpa\s*)?([a-z0-9][a-z0-9._-]{1,60}@[a-z][a-z0-9]{1,30})\b/i.exec(s)?.[1];
  if (toVpa) return done(toVpa);

  // After a rejected candidate, look again right after its preposition: the capture may have swallowed the real name.
  const re = new RegExp(PREPOSITION.source, 'gi');
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const c = cleanName(m[1]);
    if (looksLikeName(c, bank)) return done(c);
    re.lastIndex = m.index + 1;
  }
  if (vpa) return done(vpa);
  return { merchant: '', detail: '', vpa };
}

// -- date and reference ----------------------------------------------------------

const DATE_TOKEN = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[-/.](?:\d{1,2}|[a-z]{3,9})[-/.]\d{2,4}|\d{1,2}[\s-]?[a-z]{3,9}[\s,'-]{0,3}\d{2,4})\b/gi;

function dateOf(s: string): ISODate | null {
  for (const m of s.matchAll(DATE_TOKEN)) {
    const d = parseDate(m[1], 'DMY');
    if (d) return d;
  }
  return null;
}

function referenceOf(s: string): string | null {
  const labelled =
    /\b(?:upi\s*ref(?:erence)?|imps\s*ref|ref(?:erence)?|rrn|utr|txn\s*(?:id|no|ref)|transaction\s*(?:id|number|no|ref))\.?\s*(?:no\.?|number|id)?\s*[:.#-]?\s*([a-z0-9]{6,22})\b/i.exec(s)?.[1];
  if (labelled && /\d{4}/.test(labelled)) return labelled.toUpperCase();
  const upi = /\bupi\s*[:/-]\s*(\d{12})\b/i.exec(s)?.[1];
  if (upi) return upi;
  return /\b(\d{12})\b/.exec(s)?.[1] ?? null;
}

// -- the whole message -----------------------------------------------------------

/** Reads one bank / UPI / card message. */
export function parseBankMessage(text: string): ParseResult {
  const raw = text.trim();
  const flat = raw.replace(/[ \t]+/g, ' ');
  const skip = (reason: SkipReason): ParseResult => ({ ok: false, reason, text: raw });

  if (OTP.test(flat) && !/\b(debited|credited|spent|withdrawn)\b/i.test(flat)) return skip('otp');
  if (FAILED.test(flat) && !/\bcredited\b|\b(has been|is|was) (refunded|reversed)\b|\brefunded to\b|\breversal of\b/i.test(flat)) return skip('failed');
  if (REQUEST.test(flat)) return skip('request');
  // "will be debited" is a notice; a message that also says money already moved is kept.
  const moved = flat.replace(/\b(will|to|would|shall) be (auto[\s-]*)?\w+ed\b|\bif \w+ed\b/gi, '');
  if (UPCOMING.test(flat) && !/\b(debited|credited|spent|withdrawn|received|deposited)\b/i.test(moved)) return skip('upcoming');
  if (PROMO.test(flat) && !DONE.test(flat)) return skip('promo');

  const s = body(flat);
  const mentions = amountMentions(s);
  const main = mentions.find((m) => !m.balance && !m.other);
  if (!main) return skip('not-transaction');

  // Without UPI ids and links: "@okicici" or "kotak.com" don't say whose bank sent it.
  const noIds = flat.replace(/\S+@\S+|https?:\/\/\S+/gi, ' ');
  const bank = guessBank(noIds) || (/\bsbi/i.test(noIds) ? 'SBI' : '');
  const { instrument, last4 } = instrumentOf(s);
  const isCard = instrument === 'credit_card';
  const cardPaymentReceived =
    (isCard || /credit\s*card|\bcard\b/i.test(s)) &&
    /payment\s*(of\s*(rs\.?|inr|₹)\s*[\d,.]+\s*)?(has been\s*|is\s*)?(received|credited)|received\s*(a\s*|your\s*)?payment|thank\s*you\s*for\s*(your\s*)?payment|payment\s*.{0,40}\s*received\s*(on|towards|against|for)\s*(your\s*)?.{0,25}card/i.test(s);
  const direction: Direction | null = cardPaymentReceived ? 'credit' : directionOf(s);
  if (!direction) return skip('not-transaction');

  const atm =
    direction === 'debit' &&
    (isAtmWithdrawal(s) || /withdrawn\s+(at|from)\s+(an?\s+)?atm|\batm\b.{0,30}withdraw|withdraw.{0,40}\batm\b|cash\s*withdrawal/i.test(s));
  const cardBill = direction === 'debit' && !isCard && !atm && isCardBillPayment(s);
  const payee = cardPaymentReceived ? { merchant: '', detail: '', vpa: null } : payeeOf(s, bank, atm);
  const balance = mentions.find((m) => m.balance && m.index > main.index) ?? mentions.find((m) => m.balance);
  const reference = referenceOf(s);

  return {
    ok: true,
    message: {
      text: raw,
      amount: main.paise,
      direction,
      date: dateOf(s),
      merchant: payee.merchant,
      detail: payee.detail,
      vpa: payee.vpa,
      reference,
      bank,
      instrument,
      last4,
      balance: balance?.paise ?? null,
      atm,
      cardBill,
      cardPaymentReceived,
      confidence: last4 && (payee.merchant || reference || atm || cardPaymentReceived) ? 'high' : 'low',
    },
  };
}
