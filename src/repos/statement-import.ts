import { sha256 } from '@noble/hashes/sha2.js';
import { and, eq, gte, inArray, like, lte, or } from 'drizzle-orm';

import { accounts, familySettings, transactions, type TxKind } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, daysBetween, type ISODate } from '@/domain/dates';
import type { AiLayoutResult } from '@/import/ai-layout';
import { guessBank, isAtmWithdrawal, isCardBillPayment, isCardPaymentReceived } from '@/import/categorize';
import { checkLayout, detectStatement, type LayoutCheck } from '@/import/detect';
import {
  chronological,
  extractRows,
  headerSignature,
  merchantFromNarration,
  referenceFromNarration,
  type Direction,
  type ParsedStatement,
  type StatementLayout,
  type StatementRow,
} from '@/import/statement';
import { readTable, type Table } from '@/import/table';
import { toHex, utf8Encode } from '@/lib/bytes';

import { defaultPayBack } from './between';
import { accountBalances } from './reports';
import { DEVICE, listAccounts } from './setup';
import { learnFromCorrections, suggestCategoryDetail, type Correction } from './categorize';

/**
 * Bank statement import: open a file, remember each bank's column layout (synced to
 * the partner's phone), suggest kinds and categories, flag duplicates, and post the
 * chosen rows. Imported rows get ids derived from their content, so importing the same
 * or an overlapping statement again (on either phone) never creates copies.
 */

const LAYOUT_PREFIX = 'importLayout:';
const ACCOUNT_PREFIX = 'importAccount:';

export interface SavedLayout {
  /** Bank / statement name shown to the user, e.g. "HDFC Bank". */
  name: string;
  signature: string;
  layout: StatementLayout;
}

export interface OpenedStatement {
  table: Table;
  /** -1 when the file has no header row. */
  headerRow: number;
  /** Column names (the header row, or "Column 1".. when there is none). */
  columns: string[];
  layout: StatementLayout;
  signature: string;
  /** Name of the saved layout that matched, or a guessed bank name. */
  name: string;
  /** True when a layout saved earlier was recognized. */
  recognized: boolean;
  /** Where the layout came from: saved for this bank, worked out on the phone, or suggested by the AI assistant. */
  source: 'saved' | 'detected' | 'ai';
  /** How well the layout reads the file (rows, balances adding up) and how sure that makes it. */
  check: LayoutCheck;
  /** A note from the AI assistant about the file, if it was asked. */
  aiNote?: string | null;
  /** Suggested account to import into. */
  accountId: string | null;
}

const hash = (s: string, len = 16) => toHex(sha256(utf8Encode(s))).slice(0, len);
const layoutKey = (signature: string) => `${LAYOUT_PREFIX}${hash(signature)}`;

export function savedLayouts(store: Store): SavedLayout[] {
  return store.read
    .select()
    .from(familySettings)
    .where(and(like(familySettings.id, `${LAYOUT_PREFIX}%`), eq(familySettings.deleted, false)))
    .all()
    .flatMap((r) => {
      try {
        return [JSON.parse(r.value) as SavedLayout];
      } catch {
        return [];
      }
    });
}

export function saveLayout(store: Store, saved: SavedLayout): void {
  store.setFamilySetting(layoutKey(saved.signature), saved);
}

/**
 * Reads a statement file and works out its layout, using one saved for this bank when the header matches.
 * A locked PDF throws PasswordError (from '@/import/pdf') until the right `password` is given.
 */
export function openStatement(store: Store, bytes: Uint8Array, fileName: string, password?: string): OpenedStatement {
  const table = readTable(bytes, fileName, { password });
  if (!table.length) throw new Error('This file is empty.');
  const saved = new Map(savedLayouts(store).map((s) => [s.signature, s]));

  let headerRow = -1;
  let match: SavedLayout | undefined;
  for (let r = 0; r < Math.min(table.length, 60) && !match; r++) {
    match = saved.get(headerSignature(table[r]));
    if (match) headerRow = r;
  }
  const detected = match ? null : detectStatement(table);
  if (detected) headerRow = detected.headerRow;
  const { columns, signature } = describeHeader(table, headerRow);
  const layout = match?.layout ?? detected!.layout;
  const check = detected?.check ?? checkLayout(table, headerRow, layout);
  const preamble = table.slice(0, Math.max(0, headerRow)).flat().join(' ');
  const name = match?.name ?? guessBank(`${fileName} ${preamble}`);

  const accs = listAccounts(store).filter((a) => a.tracked && a.type !== 'investment');
  const remembered = store.getDevice(`${ACCOUNT_PREFIX}${hash(signature)}`);
  const byName = name ? accs.find((a) => a.name.toLowerCase().includes(name.split(' ')[0].toLowerCase())) : undefined;
  const last = store.getDevice(DEVICE.lastAccountId);
  const accountId =
    (remembered && accs.some((a) => a.id === remembered) ? remembered : null) ??
    byName?.id ??
    (accs.some((a) => a.id === last) ? last : null) ??
    accs.find((a) => a.type === 'bank')?.id ??
    null;

  return { table, headerRow, columns, layout, signature, name, recognized: !!match, source: match ? 'saved' : 'detected', check, accountId };
}

function describeHeader(table: Table, headerRow: number): { columns: string[]; signature: string } {
  const width = Math.max(1, ...table.slice(Math.max(0, headerRow), headerRow + 50).map((r) => r.length));
  const header = headerRow >= 0 ? table[headerRow] : [];
  return {
    columns: Array.from({ length: width }, (_, i) => header[i] || `Column ${i + 1}`),
    signature: headerRow >= 0 ? headerSignature(header) : `noheader:${width}`,
  };
}

/** The same file with a different header row (when the guess was wrong); the layout is worked out again. */
export function withHeaderRow(opened: OpenedStatement, headerRow: number): OpenedStatement {
  const row = Math.max(-1, Math.min(opened.table.length - 2, headerRow));
  const detected = detectStatement(opened.table, { headerRow: row });
  return {
    ...opened,
    ...describeHeader(opened.table, row),
    headerRow: row,
    layout: detected.layout,
    check: detected.check,
    recognized: false,
    source: 'detected',
  };
}

/** The same file read with the layout the AI assistant suggested, checked like any other layout. */
export function withAiLayout(opened: OpenedStatement, ai: AiLayoutResult): OpenedStatement {
  const row = Math.max(-1, Math.min(opened.table.length - 2, ai.headerRow));
  return {
    ...opened,
    ...describeHeader(opened.table, row),
    headerRow: row,
    layout: ai.layout,
    check: checkLayout(opened.table, row, ai.layout),
    recognized: false,
    source: 'ai',
    aiNote: ai.note,
    name: opened.recognized || !ai.bankName ? opened.name : ai.bankName,
  };
}

export function parseStatement(opened: OpenedStatement, layout: StatementLayout): ParsedStatement {
  const parsed = extractRows(opened.table, opened.headerRow, layout);
  return { ...parsed, rows: chronological(parsed.rows) };
}

// -- review ----------------------------------------------------------------------

export type ImportStatus = 'new' | 'imported' | 'duplicate';

export interface ImportItem {
  /** Transaction id this row will get (derived from its content). */
  id: string;
  row: StatementRow;
  merchant: string;
  kind: TxKind;
  categoryId: string | null;
  /** The category the app suggested; a different one chosen in the review becomes a rule for the payee. */
  suggestedCategoryId: string | null;
  categorySure: boolean;
  /** The other account of a transfer (card paid, cash withdrawn into...). */
  counterAccountId: string | null;
  /** new; imported = this exact row was imported before; duplicate = looks like a transaction already entered. */
  status: ImportStatus;
  duplicateOf?: { date: ISODate; merchant: string | null; source: string };
  include: boolean;
}

export interface MovementHints {
  /** Cash taken out at an ATM. */
  atm?: boolean;
  /** Money out of an account paying a credit card bill. */
  cardBill?: boolean;
  /** A credit card's bill being paid (money into the card). */
  cardPaymentReceived?: boolean;
  /** Text searched for the name of the card or account on the other side (defaults to the text). */
  matchText?: string;
}

export interface Movement {
  kind: TxKind;
  categoryId: string | null;
  /** The category is certain enough to add without a review (a rule, a clear history, a well-known merchant). */
  categorySure: boolean;
  counterAccountId: string | null;
}

/** A category for a payee: a rule, the one you used for it before, a similar payee's, else a common Indian merchant's. */
export function suggestCategoryFor(store: Store, merchant: string, text: string, kind: 'expense' | 'income'): string | null {
  return suggestCategoryDetail(store, merchant, kind, text)?.categoryId ?? null;
}

/**
 * Suggests the kind, category and other account for money moving in or out of `accountId`:
 * ATM cash and card bills become transfers, categories come from your own history first,
 * then from common Indian merchants. Hints not given are read from the text.
 */
export function movementClassifier(store: Store, accountId: string): (direction: Direction, merchant: string, text: string, hints?: MovementHints) => Movement {
  const account = store.read.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!account) throw new Error('Pick an account.');
  const accs = listAccounts(store).filter((a) => a.tracked);
  const cashAccount = accs.find((a) => a.type === 'cash' && a.id !== accountId);
  const cards = accs.filter((a) => a.type === 'credit_card' && a.id !== accountId);
  const banks = accs.filter((a) => a.type === 'bank' && a.id !== accountId);
  const isCard = account.type === 'credit_card';

  const named = <T extends { name: string }>(list: T[], text: string): T | undefined =>
    list.find((a) => text.toLowerCase().includes(a.name.split(' ')[0].toLowerCase()));

  return (direction, merchant, text, hints = {}) => {
    const atm = hints.atm ?? isAtmWithdrawal(text);
    const cardBill = hints.cardBill ?? isCardBillPayment(text);
    const cardPaymentReceived = hints.cardPaymentReceived ?? isCardPaymentReceived(text);
    const match = hints.matchText ?? text;
    if (direction === 'debit' && atm && cashAccount) return { kind: 'transfer', categoryId: null, categorySure: false, counterAccountId: cashAccount.id };
    if (direction === 'debit' && !isCard && cardBill && cards.length) {
      return { kind: 'transfer', categoryId: null, categorySure: false, counterAccountId: (named(cards, match) ?? cards[0]).id };
    }
    if (direction === 'credit' && isCard && cardPaymentReceived && banks.length) {
      return { kind: 'transfer', categoryId: null, categorySure: false, counterAccountId: (named(banks, match) ?? banks[0]).id };
    }
    const kind = direction === 'debit' ? 'expense' : 'income';
    const s = suggestCategoryDetail(store, merchant, kind, text);
    return { kind, categoryId: s?.categoryId ?? null, categorySure: !!s?.sure, counterAccountId: null };
  };
}

/** Which of these transaction ids exist already (deleted ones included: a deleted row stays deleted). */
export function existingTransactionIds(store: Store, ids: string[]): Set<string> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    for (const r of store.read.select({ id: transactions.id }).from(transactions).where(inArray(transactions.id, ids.slice(i, i + 500))).all()) {
      found.add(r.id);
    }
  }
  return found;
}

export interface AlreadyEntered {
  /** The transaction's id (absent for the other message of the same card payment). */
  id?: string;
  date: ISODate;
  merchant: string | null;
  source: string;
}

/**
 * Transactions already entered by hand, by SMS, by a statement or by a recurring rule that look like these
 * movements: same account, amount and direction, within 3 days, each existing transaction matched once.
 * Returns the match for each movement's id.
 */
export function findAlreadyEntered(
  store: Store,
  accountId: string,
  movements: { id: string; date: ISODate; amount: number; direction: Direction }[],
): Map<string, AlreadyEntered> {
  const out = new Map<string, AlreadyEntered>();
  if (!movements.length) return out;
  const dates = movements.map((m) => m.date).sort();
  const own = new Set(movements.map((m) => m.id));
  const candidates = store.read
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.deleted, false),
        gte(transactions.date, addDays(dates[0], -3)),
        lte(transactions.date, addDays(dates[dates.length - 1], 3)),
        or(eq(transactions.accountId, accountId), eq(transactions.toAccountId, accountId)),
      ),
    )
    .all()
    .filter((t) => !own.has(t.id));
  const used = new Set<string>();
  for (const mv of movements) {
    const outflow = mv.direction === 'debit';
    const match = candidates
      .filter((t) => {
        if (used.has(t.id) || t.amount !== mv.amount) return false;
        if (Math.abs(daysBetween(t.date, mv.date)) > 3) return false;
        if (t.kind === 'transfer') return outflow ? t.accountId === accountId : t.toAccountId === accountId;
        return t.accountId === accountId && t.kind === (outflow ? 'expense' : 'income');
      })
      .sort((a, b) => Math.abs(daysBetween(a.date, mv.date)) - Math.abs(daysBetween(b.date, mv.date)))[0];
    if (match) {
      used.add(match.id);
      out.set(mv.id, { id: match.id, date: match.date, merchant: match.merchant, source: match.source });
    }
  }
  return out;
}

/** Builds the review list for rows going into `accountId`: ids, suggestions and duplicate checks. */
export function prepareImport(store: Store, accountId: string, rows: StatementRow[]): ImportItem[] {
  const classify = movementClassifier(store, accountId);

  // Deterministic ids: same account + date + amount + direction + reference (or narration), numbered within the file.
  const seen = new Map<string, number>();
  const items: ImportItem[] = rows.map((row) => {
    const ref = row.reference ?? referenceFromNarration(row.description) ?? row.description.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const base = `${accountId}|${row.date}|${row.amount}|${row.direction}|${ref}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const id = `imp-${hash(`${base}|${n}`, 24)}`;
    const merchant = merchantFromNarration(row.description);
    const movement = classify(row.direction, merchant, row.description);
    return { id, row, merchant, ...movement, suggestedCategoryId: movement.categoryId, status: 'new', include: true };
  });

  // Rows imported before (even if deleted since: a deleted row stays deleted).
  const existingIds = existingTransactionIds(store, items.map((i) => i.id));
  for (const item of items) {
    if (existingIds.has(item.id)) Object.assign(item, { status: 'imported', include: false });
  }

  // Transactions already entered by hand, by SMS or by a recurring rule: same account, amount and direction, within 3 days.
  const fresh = items.filter((i) => i.status === 'new');
  const matches = findAlreadyEntered(
    store,
    accountId,
    fresh.map((i) => ({ id: i.id, date: i.row.date, amount: i.row.amount, direction: i.row.direction })),
  );
  for (const item of fresh) {
    const match = matches.get(item.id);
    if (match) Object.assign(item, { status: 'duplicate', include: false, duplicateOf: match });
  }
  return items;
}

export interface ImportOutcome {
  imported: number;
  /** Statement vs app balance on the statement's last date (bank, cash and wallet accounts). */
  reconcile: { date: ISODate; statement: number; app: number; difference: number } | null;
}

/** Saves the included rows as transactions, remembers the layout and account, and compares closing balances. */
export function commitImport(
  store: Store,
  opts: { accountId: string; items: ImportItem[]; opened: OpenedStatement; layout: StatementLayout; name: string },
): ImportOutcome {
  const account = store.read.select().from(accounts).where(eq(accounts.id, opts.accountId)).get();
  if (!account) throw new Error('Pick an account to import into.');
  const me = store.getDevice(DEVICE.meMemberId);
  const now = new Date().toISOString();
  let imported = 0;
  const corrections: Correction[] = [];
  store.batch(() => {
    for (const item of opts.items) {
      if (!item.include || item.status === 'imported') continue;
      const transfer = item.kind === 'transfer' && item.counterAccountId && item.counterAccountId !== opts.accountId;
      const kind: TxKind = transfer ? 'transfer' : item.kind === 'transfer' ? (item.row.direction === 'debit' ? 'expense' : 'income') : item.kind;
      const outflow = item.row.direction === 'debit';
      const note = item.row.description && item.row.description !== item.merchant ? item.row.description.slice(0, 300) : null;
      const moved = {
        kind,
        accountId: transfer && !outflow ? item.counterAccountId! : opts.accountId,
        toAccountId: transfer ? (outflow ? item.counterAccountId : opts.accountId) : null,
        // Moving money out of or into a joint account: the person importing stands for it (see `domain/between.ts`).
        memberId: account.ownerId ?? (transfer ? me : null),
      };
      store.insert('transactions', {
        ...moved,
        id: item.id,
        date: item.row.date,
        amount: item.row.amount,
        categoryId: kind === 'transfer' ? null : item.categoryId,
        payBack: defaultPayBack(store, moved),
        merchant: item.merchant.trim() || null,
        note,
        isShared: true,
        source: 'import',
        createdAt: now,
      });
      imported += 1;
      if (kind !== 'transfer') {
        corrections.push({ merchant: item.merchant, kind, categoryId: item.categoryId, suggestedCategoryId: item.suggestedCategoryId, accountId: opts.accountId });
      }
    }
    learnFromCorrections(store, corrections);
    saveLayout(store, { name: opts.name.trim() || 'Bank statement', signature: opts.opened.signature, layout: opts.layout });
    store.setDevice(`${ACCOUNT_PREFIX}${hash(opts.opened.signature)}`, opts.accountId);
  });

  let reconcile: ImportOutcome['reconcile'] = null;
  if (['bank', 'cash', 'wallet'].includes(account.type)) {
    const rows = opts.items.map((i) => i.row).filter((r) => r.balance !== null);
    const last = rows[rows.length - 1];
    if (last) {
      const app = accountBalances(store, last.date, { untracked: true }).find((b) => b.account.id === opts.accountId)?.balance;
      if (app !== undefined) reconcile = { date: last.date, statement: last.balance!, app, difference: last.balance! - app };
    }
  }
  return { imported, reconcile };
}

/** Shifts an account's starting balance so the app matches the bank statement. */
export function adjustOpeningBalance(store: Store, accountId: string, difference: number): void {
  const account = store.read.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!account || !difference) return;
  store.update('accounts', accountId, { openingBalance: account.openingBalance + difference });
}
