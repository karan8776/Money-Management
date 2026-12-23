import { sha256 } from '@noble/hashes/sha2.js';
import { eq } from 'drizzle-orm';

import { accounts, type Account, type TxKind } from '@/db/schema';
import type { Store } from '@/db/store';
import { merchantKey, normalizeText } from '@/domain/categorizer';
import { addDays, daysBetween, today, type ISODate } from '@/domain/dates';
import type { AiPick } from '@/import/ai-sms';
import { guessBank } from '@/import/categorize';
import { parseBankMessage, splitMessages, type BankMessage, type Instrument, type SkipReason } from '@/import/sms';
import { toHex, utf8Encode } from '@/lib/bytes';

import { defaultPayBack } from './between';
import { DEVICE, listAccounts, listCategories } from './setup';
import { learnFromCorrections, suggestCategoryDetail, type Correction } from './categorize';
import { existingTransactionIds, findAlreadyEntered, movementClassifier, type AlreadyEntered } from './statement-import';

/**
 * "Add from text": bank / UPI / card messages pasted (or sent to the app by a link)
 * become transactions after a review. Each message's account is found from the last
 * digits it mentions; the account chosen for those digits is remembered (and synced,
 * unless the account is private). So are the choices made for a payee: the name it was
 * given, its category when its name can't carry one (a phone number or QR code), and the
 * account it is a transfer to, so the next message from that payee needs no review.
 * Ids come from the message's content, so adding the same message twice, or on both
 * phones, keeps one transaction.
 */

const ACCOUNT_PREFIX = 'smsAccount:';
const PAYEE_PREFIX = 'smsPayee:';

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
  /** Changed by the person in the review: other messages from the same payee don't overwrite it. */
  confirmed?: boolean;
}

export interface CapturePreview {
  items: CaptureItem[];
  skipped: { text: string; reason: SkipReason; key?: string }[];
}

const hash = (s: string, len = 16) => toHex(sha256(utf8Encode(s))).slice(0, len);

/**
 * Where the account chosen for a message is remembered: its bank and last digits or, for a
 * message that names no digits, its bank and what the money moved through.
 */
function accountKey(m: BankMessage): string | null {
  if (m.last4) return `${ACCOUNT_PREFIX}${hash(`${m.bank.toLowerCase()}|${m.last4}`)}`;
  if (!m.bank) return null;
  return `${ACCOUNT_PREFIX}${hash(`${m.bank.toLowerCase()}|*${m.instrument ?? ''}`)}`;
}

/** What was chosen before for a payee in a bank message. */
export interface PayeeMemory {
  /** The name it was given, when not the one the message has. */
  name: string | null;
  /** Its category, kept only when the name has no words to learn a category from (a phone number, a QR code). */
  categoryId: string | null;
  /** Money to (or from) it is a transfer with this account. */
  counterAccountId: string | null;
}

/** Payee "names" that say nothing about who was paid. */
const GENERIC_PAYEES = new Set(['upi', 'neft', 'imps', 'rtgs', 'transfer', 'self', 'atm withdrawal', 'money out', 'money in']);

/** Where choices for the payee of a message are remembered (money out and money in kept apart). */
function payeeKey(m: BankMessage): string | null {
  if (m.atm || m.cardBill || m.cardPaymentReceived) return null;
  const id = normalizeText(m.merchant);
  if (id.length < 3 || GENERIC_PAYEES.has(id)) return null;
  return `${PAYEE_PREFIX}${hash(`${m.direction}|${id}`)}`;
}

function readPayee(store: Store, key: string): PayeeMemory | null {
  const own = store.getDevice(key);
  if (own) {
    try {
      return JSON.parse(own) as PayeeMemory;
    } catch {
      return null;
    }
  }
  return store.getFamilySetting<PayeeMemory | null>(key, null);
}

/** What was chosen before for this message's payee, if anything. */
export function recallPayee(store: Store, m: BankMessage): PayeeMemory | null {
  const key = payeeKey(m);
  return key ? readPayee(store, key) : null;
}

/** Keeps (or forgets) the choices for a payee: on this phone for a private account, synced otherwise. */
function rememberPayee(store: Store, m: BankMessage, memory: PayeeMemory, isPrivate: boolean) {
  const key = payeeKey(m);
  if (!key) return;
  const empty = !memory.name && !memory.categoryId && !memory.counterAccountId;
  const before = readPayee(store, key);
  if (empty && !before) return;
  if (!empty && before && JSON.stringify(before) === JSON.stringify(memory)) return;
  const shared = store.getFamilySetting<PayeeMemory | null>(key, null) !== null;
  if (empty) {
    if (store.getDevice(key) !== null) store.setDevice(key, null);
    if (shared && !isPrivate) store.remove('family_settings', key);
  } else if (isPrivate) {
    store.setDevice(key, JSON.stringify(memory));
  } else {
    if (store.getDevice(key) !== null) store.setDevice(key, null);
    store.setFamilySetting(key, memory);
  }
}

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
  const usable = accs.filter((a) => a.tracked && a.type !== 'investment' && a.type !== 'loan');
  const key = accountKey(m);
  if (key) {
    const remembered = store.getDevice(key) ?? store.getFamilySetting<string | null>(key, null);
    if (remembered && usable.some((a) => a.id === remembered)) return { accountId: remembered, sure: true };
  }
  if (m.last4) {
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

/** The category remembered for a payee whose name can't carry one (see `PayeeMemory`), if it still exists. */
function rememberedCategory(store: Store, memory: PayeeMemory | null, merchant: string, kind: TxKind): string | null {
  if (!memory?.categoryId || merchantKey(merchant) || kind === 'transfer') return null;
  return listCategories(store, kind).some((c) => c.id === memory.categoryId) ? memory.categoryId : null;
}

/** Kind, category and other account for a message going into `accountId`, with what was chosen before for its payee. */
function classify(store: Store, m: BankMessage, merchant: string, accountId: string) {
  const movement = movementClassifier(store, accountId)(m.direction, merchant, m.detail, {
    atm: m.atm,
    cardBill: m.cardBill,
    cardPaymentReceived: m.cardPaymentReceived,
    matchText: m.text,
  });
  if (movement.kind === 'transfer') return movement;
  const memory = recallPayee(store, m);
  const counter = memory?.counterAccountId;
  if (counter && counter !== accountId && listAccounts(store).some((a) => a.id === counter && a.type !== 'investment' && a.type !== 'loan')) {
    return { kind: 'transfer' as TxKind, categoryId: null, categorySure: false, counterAccountId: counter };
  }
  const remembered = movement.categorySure ? null : rememberedCategory(store, memory, merchant, movement.kind);
  return remembered ? { ...movement, categoryId: remembered, categorySure: true } : movement;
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
    const merchant = recallPayee(store, m)?.name || m.merchant;
    const movement = accountId
      ? classify(store, m, merchant, accountId)
      : (() => {
          const kind = m.direction === 'debit' ? 'expense' : 'income';
          const s = suggestCategoryDetail(store, merchant, kind, m.detail);
          const remembered = s?.sure ? null : rememberedCategory(store, recallPayee(store, m), merchant, kind);
          return {
            kind: kind as TxKind,
            categoryId: remembered ?? s?.categoryId ?? null,
            categorySure: !!remembered || !!s?.sure,
            counterAccountId: null,
          };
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

/** The message was read well enough: everything was found, or (no digits in it) its payee or reference was, and its account was chosen before. */
function readWell(item: CaptureItem): boolean {
  const m = item.message;
  return m.confidence === 'high' || (!m.last4 && item.accountSure && !!(m.merchant || m.reference));
}

/**
 * Sure enough to add without a review: every part of the message was read, its account
 * was chosen for these digits before (or is named with them), it has a category that is
 * certain (a rule, a clear history, a well-known merchant, the one chosen before for this
 * payee; not a guess from similar payees) or the other account of a transfer, and it isn't
 * a transaction already entered.
 */
export function isSure(item: CaptureItem): boolean {
  return (
    item.status === 'new' &&
    !!item.accountId &&
    item.accountSure &&
    readWell(item) &&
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

    const accountId = !i.accountSure && pick.accountId && usable.get(pick.accountId)?.tracked ? pick.accountId : i.accountId;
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

/** Messages from the same bank naming the same last digits (or, naming none, the same kind of account): they are about the same account. */
const sameDigits = (a: BankMessage, b: BankMessage) => {
  const key = accountKey(a);
  return !!key && key === accountKey(b);
};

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

/** The changes the person made to one message in the review (the edit dialog's Done). */
export type CaptureEdit = Pick<CaptureItem, 'kind' | 'categoryId' | 'counterAccountId' | 'merchant'>;

/**
 * Applies the person's changes to one message in the review. A new account (or a guessed one confirmed)
 * also goes to other messages with the same digits (see `withAccount`); the payee's name, category or
 * transfer go to other messages from the same payee that weren't changed by hand. Returns how many
 * other messages got the account (`sameAccount`) and the payee's choices (`samePayee`).
 */
export function applyEdit(
  store: Store,
  items: CaptureItem[],
  id: string,
  accountId: string,
  edit: CaptureEdit,
): { items: CaptureItem[]; sameAccount: number; samePayee: number } {
  const current = items.find((i) => i.id === id);
  if (!current) return { items, sameAccount: 0, samePayee: 0 };
  const reassign = accountId !== current.accountId || !current.accountSure;
  const base = reassign ? withAccount(store, items, id, accountId) : items;
  const sameAccount = base.filter((i, n) => i.id !== id && i.accountId !== items[n].accountId).length;

  const key = payeeKey(current.message);
  let samePayee = 0;
  const next = base.map((i) => {
    if (i.id === id) return { ...i, ...edit, include: true, confirmed: true };
    if (!key || i.status === 'added' || i.confirmed || payeeKey(i.message) !== key) return i;
    const natural: TxKind = i.message.direction === 'debit' ? 'expense' : 'income';
    const transfer = edit.kind === 'transfer' && !!edit.counterAccountId && edit.counterAccountId !== i.accountId;
    const kind: TxKind = transfer ? 'transfer' : natural;
    const categoryId = transfer ? null : edit.categoryId;
    const counterAccountId = transfer ? edit.counterAccountId : null;
    if (i.merchant === edit.merchant && i.kind === kind && i.categoryId === categoryId && i.counterAccountId === counterAccountId) return i;
    samePayee += 1;
    return { ...i, merchant: edit.merchant, kind, categoryId, counterAccountId };
  });
  return { items: next, sameAccount, samePayee };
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
 * Saves the included messages as transactions and remembers which account each set of digits belongs to,
 * and the choices made for each payee (with `rememberGuesses: false`, only accounts that were sure, not ones
 * the app guessed, and no payee choices).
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
      const moved = {
        kind,
        accountId: transfer && !outflow ? item.counterAccountId! : item.accountId,
        toAccountId: transfer ? (outflow ? item.counterAccountId : item.accountId) : null,
        memberId: account.ownerId ?? me,
      };
      store.insert('transactions', {
        ...moved,
        id: item.id,
        date: item.date,
        amount: item.message.amount,
        categoryId: kind === 'transfer' ? null : item.categoryId,
        payBack: defaultPayBack(store, moved),
        merchant: item.merchant.trim() || null,
        note: null,
        isShared: true,
        source: 'sms',
        createdAt: now,
      });
      saved += 1;
      const merchant = item.merchant.trim();
      if (kind !== 'transfer') {
        corrections.push({ merchant: item.merchant, kind, categoryId: item.categoryId, suggestedCategoryId: item.suggestedCategoryId, accountId: account.id });
      }
      // The payee's name, its category (when its name can't carry one) and a transfer to one of your accounts,
      // so the next message from this payee is filled in the same way. Like accounts, only what a person chose
      // or checked: the app's own guesses (added in the background) would otherwise come back as certain.
      if (rememberGuesses)
        rememberPayee(
          store,
          item.message,
          {
            name: merchant && merchant !== item.message.merchant ? merchant : null,
            categoryId: kind !== 'transfer' && item.categoryId && !merchantKey(merchant) ? item.categoryId : null,
            counterAccountId: transfer ? item.counterAccountId : null,
          },
          account.isPrivate,
        );
      const key = rememberGuesses || item.accountSure ? accountKey(item.message) : null;
      if (key) {
        // A private account's digits stay on this phone; a shared one's are synced so the partner's phone knows too.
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

