import { sha256 } from '@noble/hashes/sha2.js';
import { and, eq, gte, inArray, like, lte, or } from 'drizzle-orm';

import { accounts, familySettings, transactions, type TxKind } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, daysBetween, type ISODate } from '@/domain/dates';
import { categoryKeyFor, guessBank, isAtmWithdrawal, isCardBillPayment, isCardPaymentReceived } from '@/import/categorize';
import {
  chronological,
  extractRows,
  findHeaderRow,
  guessLayout,
  headerSignature,
  merchantFromNarration,
  referenceFromNarration,
  type ParsedStatement,
  type StatementLayout,
  type StatementRow,
} from '@/import/statement';
import { readTable, type Table } from '@/import/table';
import { toHex, utf8Encode } from '@/lib/bytes';

import { accountBalances } from './reports';
import { DEVICE, listAccounts, listCategories } from './setup';
import { suggestCategory } from './transactions';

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

/** Reads a statement file and works out its layout, using one saved for this bank when the header matches. */
export function openStatement(store: Store, bytes: Uint8Array, fileName: string): OpenedStatement {
  const table = readTable(bytes, fileName);
  if (!table.length) throw new Error('This file is empty.');
  const saved = new Map(savedLayouts(store).map((s) => [s.signature, s]));

  let headerRow = -1;
  let match: SavedLayout | undefined;
  for (let r = 0; r < Math.min(table.length, 60) && !match; r++) {
    match = saved.get(headerSignature(table[r]));
    if (match) headerRow = r;
  }
  if (!match) headerRow = findHeaderRow(table);
  const { columns, signature } = describeHeader(table, headerRow);
  const layout = match?.layout ?? guessLayout(table, headerRow);
  const preamble = table.slice(0, Math.max(0, headerRow)).flat().join(' ');
  const name = match?.name ?? guessBank(`${fileName} ${preamble}`);

  const accs = listAccounts(store).filter((a) => a.type !== 'investment');
  const remembered = store.getDevice(`${ACCOUNT_PREFIX}${hash(signature)}`);
  const byName = name ? accs.find((a) => a.name.toLowerCase().includes(name.split(' ')[0].toLowerCase())) : undefined;
  const last = store.getDevice(DEVICE.lastAccountId);
  const accountId =
    (remembered && accs.some((a) => a.id === remembered) ? remembered : null) ??
    byName?.id ??
    (accs.some((a) => a.id === last) ? last : null) ??
    accs.find((a) => a.type === 'bank')?.id ??
    null;

  return { table, headerRow, columns, layout, signature, name, recognized: !!match, accountId };
}

function describeHeader(table: Table, headerRow: number): { columns: string[]; signature: string } {
  const width = Math.max(1, ...table.slice(Math.max(0, headerRow), headerRow + 50).map((r) => r.length));
  const header = headerRow >= 0 ? table[headerRow] : [];
  return {
    columns: Array.from({ length: width }, (_, i) => header[i] || `Column ${i + 1}`),
    signature: headerRow >= 0 ? headerSignature(header) : `noheader:${width}`,
  };
}

/** The same file with a different header row (when the guess was wrong); the layout is guessed again. */
export function withHeaderRow(opened: OpenedStatement, headerRow: number): OpenedStatement {
  const row = Math.max(-1, Math.min(opened.table.length - 2, headerRow));
  return { ...opened, ...describeHeader(opened.table, row), headerRow: row, layout: guessLayout(opened.table, row), recognized: false };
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
  /** The other account of a transfer (card paid, cash withdrawn into...). */
  counterAccountId: string | null;
  /** new; imported = this exact row was imported before; duplicate = looks like a transaction already entered. */
  status: ImportStatus;
  duplicateOf?: { date: ISODate; merchant: string | null; source: string };
  include: boolean;
}

/** Builds the review list for rows going into `accountId`: ids, suggestions and duplicate checks. */
export function prepareImport(store: Store, accountId: string, rows: StatementRow[]): ImportItem[] {
  const account = store.read.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!account) throw new Error('Pick an account to import into.');
  const accs = listAccounts(store);
  const cats = listCategories(store);
  const catKind = new Map(cats.map((c) => [c.id, c.kind]));
  const cashAccount = accs.find((a) => a.type === 'cash' && a.id !== accountId);
  const cards = accs.filter((a) => a.type === 'credit_card' && a.id !== accountId);
  const banks = accs.filter((a) => a.type === 'bank' && a.id !== accountId);
  const isCard = account.type === 'credit_card';

  const categoryFor = (merchant: string, text: string, kind: 'expense' | 'income'): string | null => {
    const learned = suggestCategory(store, merchant);
    if (learned && catKind.get(learned) === kind) return learned;
    const key = categoryKeyFor(`${merchant} ${text}`, kind);
    return key && catKind.get(`cat-${key}`) === kind ? `cat-${key}` : null;
  };

  // Deterministic ids: same account + date + amount + direction + reference (or narration), numbered within the file.
  const seen = new Map<string, number>();
  const items: ImportItem[] = rows.map((row) => {
    const ref = row.reference ?? referenceFromNarration(row.description) ?? row.description.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const base = `${accountId}|${row.date}|${row.amount}|${row.direction}|${ref}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const id = `imp-${hash(`${base}|${n}`, 24)}`;

    const text = row.description;
    const merchant = merchantFromNarration(text);
    let kind: TxKind = row.direction === 'debit' ? 'expense' : 'income';
    let counterAccountId: string | null = null;
    if (row.direction === 'debit' && isAtmWithdrawal(text) && cashAccount) {
      kind = 'transfer';
      counterAccountId = cashAccount.id;
    } else if (row.direction === 'debit' && !isCard && isCardBillPayment(text) && cards.length) {
      kind = 'transfer';
      counterAccountId = (cards.find((c) => text.toLowerCase().includes(c.name.split(' ')[0].toLowerCase())) ?? cards[0]).id;
    } else if (row.direction === 'credit' && isCard && isCardPaymentReceived(text) && banks.length) {
      kind = 'transfer';
      counterAccountId = banks[0].id;
    }
    const categoryId = kind === 'transfer' ? null : categoryFor(merchant, text, kind);
    return { id, row, merchant, kind, categoryId, counterAccountId, status: 'new', include: true };
  });

  // Rows imported before (even if deleted since: a deleted row stays deleted).
  const ids = items.map((i) => i.id);
  const existingIds = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    for (const r of store.read.select({ id: transactions.id }).from(transactions).where(inArray(transactions.id, ids.slice(i, i + 500))).all()) {
      existingIds.add(r.id);
    }
  }
  for (const item of items) {
    if (existingIds.has(item.id)) Object.assign(item, { status: 'imported', include: false });
  }

  // Transactions already entered by hand, by SMS or by a recurring rule: same account, amount and direction, within 3 days.
  const fresh = items.filter((i) => i.status === 'new');
  if (fresh.length) {
    const from = addDays(fresh[0].row.date, -3);
    const to = addDays(fresh[fresh.length - 1].row.date, 3);
    const idSet = new Set(ids);
    const candidates = store.read
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.deleted, false),
          gte(transactions.date, from),
          lte(transactions.date, to),
          or(eq(transactions.accountId, accountId), eq(transactions.toAccountId, accountId)),
        ),
      )
      .all()
      .filter((t) => !idSet.has(t.id));
    const used = new Set<string>();
    for (const item of fresh) {
      const outflow = item.row.direction === 'debit';
      const match = candidates
        .filter((t) => {
          if (used.has(t.id) || t.amount !== item.row.amount) return false;
          if (Math.abs(daysBetween(t.date, item.row.date)) > 3) return false;
          if (t.kind === 'transfer') return outflow ? t.accountId === accountId : t.toAccountId === accountId;
          return t.accountId === accountId && t.kind === (outflow ? 'expense' : 'income');
        })
        .sort((a, b) => Math.abs(daysBetween(a.date, item.row.date)) - Math.abs(daysBetween(b.date, item.row.date)))[0];
      if (match) {
        used.add(match.id);
        Object.assign(item, { status: 'duplicate', include: false, duplicateOf: { date: match.date, merchant: match.merchant, source: match.source } });
      }
    }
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
  const now = new Date().toISOString();
  let imported = 0;
  store.batch(() => {
    for (const item of opts.items) {
      if (!item.include || item.status === 'imported') continue;
      const transfer = item.kind === 'transfer' && item.counterAccountId && item.counterAccountId !== opts.accountId;
      const kind: TxKind = transfer ? 'transfer' : item.kind === 'transfer' ? (item.row.direction === 'debit' ? 'expense' : 'income') : item.kind;
      const outflow = item.row.direction === 'debit';
      const note = item.row.description && item.row.description !== item.merchant ? item.row.description.slice(0, 300) : null;
      store.insert('transactions', {
        id: item.id,
        date: item.row.date,
        amount: item.row.amount,
        kind,
        accountId: transfer && !outflow ? item.counterAccountId! : opts.accountId,
        toAccountId: transfer ? (outflow ? item.counterAccountId : opts.accountId) : null,
        categoryId: kind === 'transfer' ? null : item.categoryId,
        memberId: account.ownerId,
        merchant: item.merchant.trim() || null,
        note,
        isShared: true,
        source: 'import',
        createdAt: now,
      });
      imported += 1;
    }
    saveLayout(store, { name: opts.name.trim() || 'Bank statement', signature: opts.opened.signature, layout: opts.layout });
    store.setDevice(`${ACCOUNT_PREFIX}${hash(opts.opened.signature)}`, opts.accountId);
  });

  let reconcile: ImportOutcome['reconcile'] = null;
  if (['bank', 'cash', 'wallet'].includes(account.type)) {
    const rows = opts.items.map((i) => i.row).filter((r) => r.balance !== null);
    const last = rows[rows.length - 1];
    if (last) {
      const app = accountBalances(store, last.date).find((b) => b.account.id === opts.accountId)?.balance;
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
