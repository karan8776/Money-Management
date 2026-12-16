import { sha256 } from '@noble/hashes/sha2.js';
import { eq } from 'drizzle-orm';

import { accounts, type Account, type TxKind } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, daysBetween, today, type ISODate } from '@/domain/dates';
import type { AiPick } from '@/import/ai-sms';
import { guessBank } from '@/import/categorize';
import { parseBankMessage, splitMessages, type BankMessage, type Instrument, type SkipReason } from '@/import/sms';
import { toHex, utf8Encode } from '@/lib/bytes';

import { DEVICE, listAccounts } from './setup';
import { learnFromCorrections, suggestCategoryDetail, type Correction } from './categorize';
import { existingTransactionIds, findAlreadyEntered, movementClassifier, type AlreadyEntered } from './statement-import';

/**
 * "Add from text": bank / UPI / card messages pasted (or sent to the app by a link)
 * become transactions after a review. Each message's account is found from the last
 * digits it mentions; the account chosen for those digits is remembered (and synced,
 * unless the account is private). Ids come from the message's content, so adding the
 * same message twice, or on both phones, keeps one transaction.
 */

const ACCOUNT_PREFIX = 'smsAccount:';

export type CaptureStatus = 'new' | 'added' | 'duplicate';

export interface CaptureItem {
  /** Transaction id this message will get (derived from its content). */
  id: string;
  /** The input's key (the SMS inbox row it came from). */
  key?: string;
  message: BankMessage;
  date: ISODate;
  /** null = no account matched; the user must pick one. */
  accountId: string | null;
  /** The account was chosen for these digits before, or its name has them. */
  accountSure: boolean;
  merchant: string;
  kind: TxKind;
  categoryId: string | null;
  /** The category the app suggested; a different one chosen in the review becomes a rule for the payee. */
  suggestedCategoryId: string | null;
  /** The suggested category is certain enough to add without a review. */
  categorySure: boolean;
  /** The other account of a transfer (cash withdrawn into, card paid...). */
  counterAccountId: string | null;
  /** new; added = this message was added before; duplicate = looks like a transaction already entered. */
  status: CaptureStatus;
  duplicateOf?: AlreadyEntered;
  include: boolean;
  /** Filled in by the AI assistant: its note, and whether it unticked the message as not a real transaction. */
  ai?: { note: string | null; skipped: boolean };
}

export interface CapturePreview {
  items: CaptureItem[];
  skipped: { text: string; reason: SkipReason; key?: string }[];
}

const hash = (s: string, len = 16) => toHex(sha256(utf8Encode(s))).slice(0, len);
const digitsKey = (m: BankMessage) => `${ACCOUNT_PREFIX}${hash(`${m.bank.toLowerCase()}|${m.last4}`)}`;

/** Account types a message's instrument can be. */
function typesFor(instrument: Instrument | null): Account['type'][] {
  switch (instrument) {
    case 'credit_card':
      return ['credit_card'];
    case 'account':
    case 'debit_card':
      return ['bank'];
    case 'wallet':
      return ['wallet'];
    case 'card':
      return ['credit_card', 'bank'];
    default:
      return ['bank', 'wallet', 'credit_card'];
  }
}

/** The account a message is about: remembered for its digits, named with them, or the only one of its bank and type. */
export function matchAccount(store: Store, m: BankMessage, accs: Account[] = listAccounts(store)): { accountId: string | null; sure: boolean } {
  const usable = accs.filter((a) => a.type !== 'investment' && a.type !== 'loan');
  if (m.last4) {
    const key = digitsKey(m);
    const remembered = store.getDevice(key) ?? store.getFamilySetting<string | null>(key, null);
    if (remembered && usable.some((a) => a.id === remembered)) return { accountId: remembered, sure: true };
    const byDigits = usable.filter((a) => a.name.includes(m.last4!));
    if (byDigits.length === 1) return { accountId: byDigits[0].id, sure: true };
  }
  const types = typesFor(m.instrument);
  const ofType = usable.filter((a) => types.includes(a.type));
  const word = m.bank.split(' ')[0].toLowerCase();
  const ofBank = word ? ofType.filter((a) => a.name.toLowerCase().includes(word)) : [];
  if (ofBank.length === 1) return { accountId: ofBank[0].id, sure: false };
  // The only account of its type, unless that account is named for another bank ("HDFC Savings" for an Axis message).
  const otherBank = (name: string) => {
    const named = guessBank(name);
    return !!named && !!m.bank && named !== m.bank;
  };
  const fallback = ofType.filter((a) => !otherBank(a.name));
  if (!ofBank.length && fallback.length === 1) return { accountId: fallback[0].id, sure: false };
  return { accountId: null, sure: false };
}

/** Kind, category and other account for a message going into `accountId`. */
function classify(store: Store, m: BankMessage, merchant: string, accountId: string) {
  return movementClassifier(store, accountId)(m.direction, merchant, m.detail, {
    atm: m.atm,
    cardBill: m.cardBill,
    cardPaymentReceived: m.cardPaymentReceived,
    matchText: m.text,
  });
}

/** Reads pasted text into a review list: skipped messages with reasons, and transactions with suggestions and duplicate checks. */
export function previewText(store: Store, text: string, on: ISODate = today()): CapturePreview {
  return previewMessages(
    store,
    splitMessages(text).map((t) => ({ text: t })),
    on,
  );
}

/** One message to read: pasted text, or an SMS from the phone's inbox. */
export interface MessageInput {
  text: string;
  /** The day the phone received it (inbox messages): used when the message has no date of its own. */
  receivedOn?: ISODate;
  /** Caller's key for it (the inbox row), carried to its item. */
  key?: string;
}

/** A date in a message is kept if it is close before the day it arrived; otherwise it is a misread. */
function dateFor(m: BankMessage, receivedOn: ISODate | undefined, on: ISODate): ISODate {
  if (!receivedOn) return m.date && m.date <= on ? m.date : on;
  if (m.date && m.date <= addDays(receivedOn, 1) && m.date >= addDays(receivedOn, -31)) return m.date;
  return receivedOn;
}

/** Reads messages into a review list. */
export function previewMessages(store: Store, inputs: MessageInput[], on: ISODate = today()): CapturePreview {
  const accs = listAccounts(store);
  const skipped: CapturePreview['skipped'] = [];
  const seen = new Map<string, number>();
  const items: CaptureItem[] = [];

  for (const input of inputs) {
    const r = parseBankMessage(input.text);
    if (!r.ok) {
      skipped.push({ text: r.text, reason: r.reason, key: input.key });
      continue;
    }
    const m = r.message;
    const date = dateFor(m, input.receivedOn, on);
    const ref = m.reference ?? m.text.toLowerCase().replace(/[^a-z0-9]+/g, '');
    // A message without a date of its own is told apart by the day it arrived (inbox messages only).
    const base = `${m.bank.toLowerCase()}|${m.last4 ?? ''}|${m.date ?? input.receivedOn ?? ''}|${m.amount}|${m.direction}|${ref}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const { accountId, sure } = matchAccount(store, m, accs);
    const merchant = m.merchant;
    const movement = accountId
      ? classify(store, m, merchant, accountId)
      : (() => {
          const kind = m.direction === 'debit' ? 'expense' : 'income';
          const s = suggestCategoryDetail(store, merchant, kind, m.detail);
          return { kind: kind as TxKind, categoryId: s?.categoryId ?? null, categorySure: !!s?.sure, counterAccountId: null };
        })();
    items.push({
      id: `sms-${hash(`${base}|${n}`, 24)}`,
      key: input.key,
      message: m,
      date,
      accountId,
      accountSure: sure,
      merchant,
      ...movement,
      suggestedCategoryId: movement.categoryId,
      status: 'new',
      include: true,
    });
  }
  return { items: checkDuplicates(store, items), skipped };
}

/**
 * Sure enough to add without a review: every part of the message was read, its account
 * was chosen for these digits before (or is named with them), it has a category that is
 * certain (a rule, a clear history, a well-known merchant; not a guess from similar payees)
 * or the other account of a transfer, and it isn't a transaction already entered.
 */
export function isSure(item: CaptureItem): boolean {
  return (
    item.status === 'new' &&
    !!item.accountId &&
    item.accountSure &&
    item.message.confidence === 'high' &&
    (item.kind === 'transfer' ? !!item.counterAccountId : !!item.categoryId && item.categorySure)
  );
}

/** Worth asking the AI about: a ticked new message the app isn't sure of, not asked about before. */
export function needsAi(item: CaptureItem): boolean {
  return item.status === 'new' && item.include && !item.ai && !isSure(item);
}

/** A payee the app read badly enough to take the AI's instead: none, a UPI id, or mostly digits. */
const rawPayee = (m: string) => !m.trim() || m.includes('@') || /\d{3,}/.test(m);

/**
 * The AI's suggestions applied to a review list (`picks[].index` points into `asked`, the items sent).
 * What the person or the app is already sure of wins: a remembered account, a category from a rule or a
 * clear history, the payee the app read well, and ATM / card-bill transfers. An account the AI picks stays
 * "guessed" until the person confirms it, and nothing is added until they do.
 */
export function applyAiPicks(store: Store, items: CaptureItem[], asked: CaptureItem[], picks: AiPick[]): CaptureItem[] {
  const usable = new Map(listAccounts(store).filter((a) => a.type !== 'investment' && a.type !== 'loan').map((a) => [a.id, a]));
  const byId = new Map<string, AiPick>();
  for (const p of picks) if (asked[p.index]) byId.set(asked[p.index].id, p);

  const next = items.map((i) => {
    const pick = byId.get(i.id);
    if (!pick || i.status === 'added') return i;
    const m = i.message;
    const natural: TxKind = m.direction === 'debit' ? 'expense' : 'income';
    const merchant = pick.payee && rawPayee(i.merchant) ? pick.payee : i.merchant;

    const accountId = !i.accountSure && pick.accountId && usable.has(pick.accountId) ? pick.accountId : i.accountId;
    const local = accountId ? classify(store, m, merchant, accountId) : null;
    const fixedTransfer = (m.atm || m.cardBill || m.cardPaymentReceived) && local?.kind === 'transfer';

    let kind: TxKind = local?.kind ?? i.kind;
    let counterAccountId = local?.counterAccountId ?? i.counterAccountId;
    if (!fixedTransfer && pick.kind === 'transfer' && pick.counterAccountId && pick.counterAccountId !== accountId && usable.has(pick.counterAccountId)) {
      kind = 'transfer';
      counterAccountId = pick.counterAccountId;
    } else if (!fixedTransfer && pick.kind === natural) {
      kind = natural;
      counterAccountId = null;
    }
    if (kind === 'transfer' && !counterAccountId) kind = natural;

    const keepCategory = i.categorySure && !!i.categoryId && i.kind === kind;
    const categoryId = kind === 'transfer' ? null : keepCategory ? i.categoryId : (pick.categoryId ?? (i.kind === kind ? i.categoryId : (local?.categoryId ?? null)));

    return {
      ...i,
      merchant,
      accountId,
      kind,
      counterAccountId: kind === 'transfer' ? counterAccountId : null,
      categoryId,
      include: pick.skip ? false : i.include,
      ai: { note: pick.note, skipped: pick.skip },
    };
  });
  return checkDuplicates(store, next);
}

/** Messages from the same bank naming the same last digits: they are about the same account. */
const sameDigits = (a: BankMessage, b: BankMessage) => !!a.last4 && a.last4 === b.last4 && a.bank.toLowerCase() === b.bank.toLowerCase();

/**
 * The same message pointed at another account: kind, category and duplicate check are worked out again.
 * Other messages in the list with the same bank and last digits get that account too, unless their
 * account is already sure (picked in this review, or remembered); unticked ones stay unticked.
 */
export function withAccount(store: Store, items: CaptureItem[], id: string, accountId: string): CaptureItem[] {
  const target = items.find((i) => i.id === id);
  const next = items.map((i) => {
    const picked = i.id === id;
    const sibling = !picked && !!target && i.status !== 'added' && !i.accountSure && sameDigits(i.message, target.message);
    if (!picked && !sibling) return i;
    const movement = classify(store, i.message, i.merchant, accountId);
    const categoryId = i.kind !== 'transfer' && movement.kind === i.kind && i.categoryId ? i.categoryId : movement.categoryId;
    return {
      ...i,
      ...movement,
      suggestedCategoryId: movement.categoryId,
      categoryId,
      accountId,
      accountSure: true,
      status: 'new' as const,
      duplicateOf: undefined,
      // A message held back only as a duplicate is ticked again; the check below holds it back if it still is one.
      include: picked || i.status === 'duplicate' ? true : i.include,
    };
  });
  return checkDuplicates(store, next);
}

/** Marks messages added before, transactions already entered, and the two sides of one card payment. */
function checkDuplicates(store: Store, items: CaptureItem[]): CaptureItem[] {
  const out = items.map((i) => (i.status === 'added' ? i : { ...i, status: 'new' as CaptureStatus, duplicateOf: undefined }));
  const existing = existingTransactionIds(store, out.map((i) => i.id));
  for (const i of out) if (existing.has(i.id)) Object.assign(i, { status: 'added', include: false });

  const byAccount = new Map<string, CaptureItem[]>();
  for (const i of out) {
    if (i.status !== 'new' || !i.accountId) continue;
    byAccount.set(i.accountId, [...(byAccount.get(i.accountId) ?? []), i]);
  }
  for (const [accountId, group] of byAccount) {
    const matches = findAlreadyEntered(
      store,
      accountId,
      group.map((i) => ({ id: i.id, date: i.date, amount: i.message.amount, direction: i.message.direction })),
    );
    for (const i of group) {
      const match = matches.get(i.id);
      if (match) Object.assign(i, { status: 'duplicate', include: false, duplicateOf: match });
    }
  }

  // A card bill paid from the bank often sends two messages: "debited from A/c" and "payment received on card".
  const ends = (i: CaptureItem) =>
    i.message.direction === 'debit' ? [i.accountId, i.counterAccountId] : [i.counterAccountId, i.accountId];
  const transfers = out.filter((i) => i.status === 'new' && i.kind === 'transfer' && i.accountId && i.counterAccountId);
  for (let a = 0; a < transfers.length; a++) {
    for (let b = a + 1; b < transfers.length; b++) {
      const [x, y] = [transfers[a], transfers[b]];
      if (y.status !== 'new' || x.message.amount !== y.message.amount || Math.abs(daysBetween(x.date, y.date)) > 3) continue;
      const [ex, ey] = [ends(x), ends(y)];
      if (ex[0] === ey[0] && ex[1] === ey[1]) Object.assign(y, { status: 'duplicate', include: false, duplicateOf: { date: x.date, merchant: 'the other message', source: 'sms' } });
    }
  }
  return out;
}

/**
 * Saves the included messages as transactions and remembers which account each set of digits belongs to
 * (with `rememberGuesses: false`, only accounts that were sure, not ones the app guessed).
 */
export function saveCaptured(store: Store, items: CaptureItem[], opts: { rememberGuesses?: boolean } = {}): number {
  const rememberGuesses = opts.rememberGuesses ?? true;
  const accs = new Map(listAccounts(store, true).map((a) => [a.id, a]));
  const me = store.getDevice(DEVICE.meMemberId);
  const now = new Date().toISOString();
  let saved = 0;
  const corrections: Correction[] = [];
  store.batch(() => {
    for (const item of items) {
      if (!item.include || item.status === 'added' || !item.accountId) continue;
      const account = accs.get(item.accountId) ?? store.read.select().from(accounts).where(eq(accounts.id, item.accountId)).get();
      if (!account) continue;
      const outflow = item.message.direction === 'debit';
      const transfer = item.kind === 'transfer' && !!item.counterAccountId && item.counterAccountId !== item.accountId;
      const kind: TxKind = transfer ? 'transfer' : outflow ? 'expense' : 'income';
      store.insert('transactions', {
        id: item.id,
        date: item.date,
        amount: item.message.amount,
        kind,
        accountId: transfer && !outflow ? item.counterAccountId! : item.accountId,
        toAccountId: transfer ? (outflow ? item.counterAccountId : item.accountId) : null,
        categoryId: kind === 'transfer' ? null : item.categoryId,
        memberId: account.ownerId ?? me,
        merchant: item.merchant.trim() || null,
        note: null,
        isShared: true,
        source: 'sms',
        createdAt: now,
      });
      saved += 1;
      if (kind !== 'transfer') {
        corrections.push({ merchant: item.merchant, kind, categoryId: item.categoryId, suggestedCategoryId: item.suggestedCategoryId, accountId: account.id });
      }
      if (item.message.last4 && (rememberGuesses || item.accountSure)) {
        // A private account's digits stay on this phone; a shared one's are synced so the partner's phone knows too.
        const key = digitsKey(item.message);
        if (account.isPrivate) store.setDevice(key, account.id);
        else {
          store.setDevice(key, null);
          if (store.getFamilySetting<string | null>(key, null) !== account.id) store.setFamilySetting(key, account.id);
        }
      }
    }
    learnFromCorrections(store, corrections);
  });
  return saved;
}

