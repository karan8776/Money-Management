import { sha256 } from '@noble/hashes/sha2.js';
import { and, count, desc, eq, gte, inArray, lt, ne } from 'drizzle-orm';

import { smsInbox, transactions, type AccountType, type SmsInboxRow, type Transaction } from '@/db/schema';
import type { Store } from '@/db/store';
import { toISODate, today, type ISODate } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { parseBankMessage, type BankMessage } from '@/import/sms';
import { toHex, utf8Encode } from '@/lib/bytes';

import { DEVICE, listAccounts, listCategories } from './setup';
import { previewMessages, saveCaptured, type CaptureItem, type CapturePreview } from './sms-capture';

/**
 * Bank SMS auto-capture (Android). Messages read from the phone's SMS inbox, or caught
 * as they arrive (also while the app is closed), are kept here (phone-only, never synced).
 * With auto-add on, every new transaction message becomes a transaction straight away,
 * with the app's best guess of account and category (an account is created for card or
 * account digits it has never seen); only possible duplicates wait in a review list.
 * Messages from before auto-capture was turned on are never added without a review.
 */

export interface RawSms {
  /** Sender id, e.g. "VM-HDFCBK". */
  sender: string;
  body: string;
  /** When the phone received it (ms since epoch). */
  receivedAt: number;
}

/** Device keys for auto-capture. */
export const SMS_DEVICE = {
  /** '1' = on. */
  enabled: 'smsCaptureEnabled',
  /** '0' = send everything to review; otherwise every new transaction message is added by itself. */
  autoAdd: 'smsAutoAdd',
  /** '0' = no notification when a bank SMS arrives while the app is closed. */
  notify: 'smsNotify',
  /** Messages received after this (ms) are added automatically when sure; earlier ones always go to review. */
  enabledAt: 'smsEnabledAt',
  /** The inbox has been read up to this time (ms). */
  scannedTo: 'smsScannedTo',
  /** When the inbox was last read (ms). */
  lastScanAt: 'smsLastScanAt',
} as const;

/** How far back to read when turning auto-capture on, or when reading the inbox again. */
export type Backfill = 'none' | '30d' | '180d' | '365d';

const DAY = 24 * 3600 * 1000;

const BACKFILL_DAYS: Record<Backfill, number> = { none: 0, '30d': 30, '180d': 180, '365d': 365 };
/** Resolved messages are forgotten after this long. */
const KEEP_RESOLVED_MS = 60 * DAY;

/**
 * Indian banks send from registered alphanumeric sender ids ("VM-HDFCBK", "AX-ICICIT", "SBIUPI").
 * Messages from phone numbers are people (or scams), never read.
 */
export function isBankSender(sender: string): boolean {
  const s = sender.trim();
  if (!s || s.includes('@')) return false;
  return /[a-z]/i.test(s) && !/^\+?\d[\d\s-]*$/.test(s);
}

/** The same SMS caught live and again in an inbox scan (or sent twice by the bank) gets one id. */
export function messageId(body: string): string {
  return `sms:${toHex(sha256(utf8Encode(body.replace(/\s+/g, ' ').trim()))).slice(0, 32)}`;
}

export function isCaptureOn(store: Store): boolean {
  return store.getDevice(SMS_DEVICE.enabled) === '1';
}

export function captureSettings(store: Store) {
  return {
    enabled: isCaptureOn(store),
    autoAdd: store.getDevice(SMS_DEVICE.autoAdd) !== '0',
    notify: store.getDevice(SMS_DEVICE.notify) !== '0',
    lastScanAt: Number(store.getDevice(SMS_DEVICE.lastScanAt) ?? 0) || null,
  };
}

/** Turns auto-capture on: new messages from now, plus older ones (for review) as far back as asked. */
export function enableCapture(store: Store, opts: { backfill: Backfill; autoAdd: boolean; notify: boolean }, now = Date.now()): void {
  const back = BACKFILL_DAYS[opts.backfill] * DAY;
  store.batch(() => {
    store.setDevice(SMS_DEVICE.enabled, '1');
    store.setDevice(SMS_DEVICE.autoAdd, opts.autoAdd ? '1' : '0');
    store.setDevice(SMS_DEVICE.notify, opts.notify ? '1' : '0');
    store.setDevice(SMS_DEVICE.enabledAt, String(now));
    // Turning it on again later doesn't re-read what was read before.
    const scanned = Number(store.getDevice(SMS_DEVICE.scannedTo) ?? 0);
    store.setDevice(SMS_DEVICE.scannedTo, String(Math.max(scanned, now - back)));
  });
}

export function disableCapture(store: Store): void {
  store.setDevice(SMS_DEVICE.enabled, '0');
}

/**
 * "Re-sync": the next inbox read starts `backfill` ago again, so messages missed before
 * (capture was off, the phone was off, or an older version didn't recognise them) are
 * picked up. Messages already kept are not added twice, and ones dismissed stay dismissed.
 * As always, only messages from after auto-capture was turned on can be added without a review.
 */
export function rewindScan(store: Store, backfill: Exclude<Backfill, 'none'>, now = Date.now()): void {
  store.setDevice(SMS_DEVICE.scannedTo, String(now - BACKFILL_DAYS[backfill] * DAY));
}

/** Where the next inbox read starts (ms). */
export function scannedTo(store: Store): number {
  return Number(store.getDevice(SMS_DEVICE.scannedTo) ?? 0) || Date.now();
}

export interface IngestResult {
  /** New bank messages kept. */
  kept: number;
  /** Of those, added as transactions without a review. */
  autoAdded: number;
  /** The transactions added without a review (for a notification), in message order. */
  added: AutoAdded[];
}

/** A transaction added from an SMS without a review. */
export interface AutoAdded {
  id: string;
  amount: number;
  direction: BankMessage['direction'];
  merchant: string;
  accountId: string;
  categoryId: string | null;
  kind: CaptureItem['kind'];
  /** The account was created for this message (digits never seen before). */
  newAccount: boolean;
}

const NOTHING: IngestResult = { kept: 0, autoAdded: 0, added: [] };

/**
 * Keeps the bank messages among `messages` (others are dropped and never stored) and,
 * when auto-add is on, adds the new ones received since auto-capture was turned on as
 * transactions. Safe to call with messages seen before.
 */
export function ingestMessages(store: Store, messages: RawSms[], now = Date.now()): IngestResult {
  const fresh = new Map<string, RawSms>();
  for (const m of messages) {
    const body = m.body?.trim();
    if (!body || !isBankSender(m.sender ?? '') || !Number.isFinite(m.receivedAt)) continue;
    if (!parseBankMessage(body).ok) continue;
    const id = messageId(body);
    if (!fresh.has(id)) fresh.set(id, { sender: m.sender.trim(), body, receivedAt: m.receivedAt });
  }
  if (!fresh.size) return NOTHING;

  const ids = [...fresh.keys()];
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    for (const r of store.read.select({ id: smsInbox.id }).from(smsInbox).where(inArray(smsInbox.id, ids.slice(i, i + 500))).all()) known.add(r.id);
  }
  const rows = [...fresh].filter(([id]) => !known.has(id)).map(([id, m]) => ({ id, ...m, status: 'pending' as const, txId: null, updatedAt: now }));
  if (!rows.length) return NOTHING;

  let added: AutoAdded[] = [];
  store.batch(() => {
    store.writePhoneOnly((db) => {
      for (let i = 0; i < rows.length; i += 100) db.insert(smsInbox).values(rows.slice(i, i + 100)).onConflictDoNothing().run();
    });
    const { autoAdd } = captureSettings(store);
    const since = Number(store.getDevice(SMS_DEVICE.enabledAt) ?? now);
    const live = rows.filter((r) => r.receivedAt >= since);
    if (autoAdd && live.length) added = autoAddAll(store, live, now);
    forgetOld(store, now);
  });
  return { kept: rows.length, autoAdded: added.length, added };
}

function inputsFor(rows: Pick<SmsInboxRow, 'id' | 'body' | 'receivedAt'>[]) {
  return rows.map((r) => ({ text: r.body, receivedOn: toISODate(new Date(r.receivedAt)), key: r.id }));
}

function setStatus(store: Store, ids: string[], status: SmsInboxRow['status'], now: number, txIds?: Map<string, string>) {
  if (!ids.length) return;
  store.writePhoneOnly((db) => {
    for (const id of ids) {
      db.update(smsInbox)
        .set({ status, updatedAt: now, ...(txIds?.has(id) ? { txId: txIds.get(id)! } : {}) })
        .where(eq(smsInbox.id, id))
        .run();
    }
  });
}

/**
 * Adds these messages as transactions with the app's best guesses: the account matched (or
 * guessed) for the message, else one created for its bank and digits; the suggested category,
 * if any. Messages that look like a transaction already entered stay for a review; ones that
 * already are a transaction (the partner's phone or a paste added this same message) are resolved.
 */
function autoAddAll(store: Store, rows: Pick<SmsInboxRow, 'id' | 'body' | 'receivedAt'>[], now: number): AutoAdded[] {
  const on = toISODate(new Date(now));
  let { items } = previewMessages(store, inputsFor(rows), on);
  const created = new Set<string>();
  const unmatched = items.filter((i) => i.status === 'new' && !i.accountId);
  if (unmatched.length) {
    for (const i of unmatched) {
      const { id, isNew } = accountFor(store, i.message);
      if (isNew) created.add(id);
    }
    // Read again: the new accounts are named with their digits, so they now match.
    items = previewMessages(store, inputsFor(rows), on).items;
  }

  items = items.map((i) => (i.status === 'duplicate' && notSameAs(store, i) ? { ...i, status: 'new' as const, include: true, duplicateOf: undefined } : i));
  const add = items.filter((i) => i.status === 'new' && i.accountId && i.key);
  saveCaptured(store, add, { rememberGuesses: false });
  const tx = new Map(add.map((i) => [i.key!, i.id]));
  setStatus(store, [...tx.keys()], 'auto', now, tx);
  const before = items.filter((i) => i.status === 'added' && i.key);
  setStatus(store, before.map((i) => i.key!), 'added', now, new Map(before.map((i) => [i.key!, i.id])));

  return add.map((i) => ({
    id: i.id,
    amount: i.message.amount,
    direction: i.message.direction,
    merchant: i.merchant,
    accountId: i.accountId!,
    categoryId: i.kind === 'transfer' && i.counterAccountId ? null : i.categoryId,
    kind: i.kind === 'transfer' && !i.counterAccountId ? (i.message.direction === 'debit' ? 'expense' : 'income') : i.kind,
    newAccount: created.has(i.accountId!),
  }));
}

/**
 * A message flagged as a possible duplicate only because another bank SMS of the same amount was
 * added a few days around it (two ₹20 tea payments): both carry a reference and they differ.
 */
function notSameAs(store: Store, item: CaptureItem): boolean {
  const ref = item.message.reference;
  const other = item.duplicateOf;
  if (!ref || !other?.id || other.source !== 'sms') return false;
  const row = store.read.select({ body: smsInbox.body }).from(smsInbox).where(eq(smsInbox.txId, other.id)).get();
  if (!row) return false;
  const parsed = parseBankMessage(row.body);
  return parsed.ok && !!parsed.message.reference && parsed.message.reference !== ref;
}

/** One line about a transaction added from an SMS, for a notification: "₹450.00 to Swiggy · HDFC Savings · Food". */
export function describeAdded(store: Store, a: AutoAdded): string {
  const account = listAccounts(store, true).find((x) => x.id === a.accountId)?.name;
  const category = a.categoryId ? listCategories(store).find((c) => c.id === a.categoryId)?.name : undefined;
  const payee = a.merchant.trim();
  const head = `${formatINR(a.amount)} ${a.direction === 'debit' ? (payee ? `to ${payee}` : 'spent') : payee ? `from ${payee}` : 'received'}`;
  return [head, account ? `${account}${a.newAccount ? ' (new account)' : ''}` : '', category ?? ''].filter(Boolean).join(' · ');
}

/** The account type a message's instrument suggests, for an account created for it. */
function newAccountType(m: BankMessage): AccountType {
  if (m.instrument === 'credit_card') return 'credit_card';
  if (m.instrument === 'wallet') return 'wallet';
  return 'bank';
}

/** The name an account created for a message gets: its bank and digits, e.g. "HDFC Bank ··1234". */
export function newAccountName(m: BankMessage): string {
  const bank = m.bank.trim();
  const card = m.instrument === 'credit_card' || m.instrument === 'debit_card' || m.instrument === 'card';
  const what = m.instrument === 'wallet' ? 'Wallet' : card ? 'Card' : bank ? '' : 'Bank account';
  const base = [bank, what].filter(Boolean).join(' ');
  return m.last4 ? `${base} ··${m.last4}` : base;
}

/** The account a message with no matching account goes to: one made for its bank and digits before, or a new one. */
function accountFor(store: Store, m: BankMessage): { id: string; isNew: boolean } {
  const name = newAccountName(m);
  const type = newAccountType(m);
  const existing = listAccounts(store).find((a) => a.tracked && a.type === type && a.name.toLowerCase() === name.toLowerCase());
  if (existing) return { id: existing.id, isNew: false };
  const id = store.insert('accounts', {
    name,
    type,
    openingBalance: 0,
    ownerId: store.getDevice(DEVICE.meMemberId) ?? null,
    sort: 1000,
  });
  return { id, isNew: true };
}

function forgetOld(store: Store, now: number) {
  store.writePhoneOnly((db) => db.delete(smsInbox).where(and(ne(smsInbox.status, 'pending'), lt(smsInbox.updatedAt, now - KEEP_RESOLVED_MS))).run());
}

/** Messages waiting for a review, newest first, as review items. */
export function inboxPreview(store: Store, on: ISODate = today()): CapturePreview {
  const rows = store.read.select().from(smsInbox).where(eq(smsInbox.status, 'pending')).orderBy(desc(smsInbox.receivedAt)).all();
  return previewMessages(store, inputsFor(rows), on);
}

export function pendingCount(store: Store): number {
  return store.read.select({ n: count() }).from(smsInbox).where(eq(smsInbox.status, 'pending')).get()?.n ?? 0;
}

/**
 * Finishes a review: the ticked messages become transactions, the others are dismissed
 * (including ones already entered).
 */
export function resolveReview(store: Store, items: CaptureItem[], now = Date.now()): { added: number; dismissed: number } {
  let added = 0;
  let dismissed = 0;
  store.batch(() => {
    const save = items.filter((i) => i.include && i.status !== 'added' && i.accountId);
    added = saveCaptured(store, save);
    const saved = new Map(save.filter((i) => i.key).map((i) => [i.key!, i.id]));
    setStatus(store, [...saved.keys()], 'added', now, saved);
    const rest = items.filter((i) => i.key && !saved.has(i.key)).map((i) => i.key!);
    setStatus(store, rest, 'dismissed', now);
    dismissed = rest.length;
  });
  return { added, dismissed };
}

/** Messages that no longer read as transactions (shown as skipped) are cleared from the list. */
export function dismissMessages(store: Store, keys: string[], now = Date.now()): void {
  setStatus(store, keys, 'dismissed', now);
}

/** Transactions added without a review in the last `days` days, newest first (deleted ones left out). */
export function recentAutoAdded(store: Store, days = 7, now = Date.now()): Transaction[] {
  const ids = store.read
    .select({ txId: smsInbox.txId })
    .from(smsInbox)
    .where(and(eq(smsInbox.status, 'auto'), gte(smsInbox.updatedAt, now - days * DAY)))
    .all()
    .map((r) => r.txId)
    .filter((id): id is string => !!id);
  if (!ids.length) return [];
  return store.read
    .select()
    .from(transactions)
    .where(and(inArray(transactions.id, ids), eq(transactions.deleted, false)))
    .all()
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}
