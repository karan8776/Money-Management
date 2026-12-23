import { and, desc, eq, gte, isNull, like, lt, or, sql, type SQL } from 'drizzle-orm';

import { transactions, type Transaction, type TxKind } from '@/db/schema';
import type { Store } from '@/db/store';
import { today, type ISODate } from '@/domain/dates';

import { suggestCategoryDetail } from './categorize';
import { accountById } from './reports';
import { DEVICE } from './setup';

export interface TxInput {
  date: ISODate;
  amount: number;
  kind: TxKind;
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  memberId?: string | null;
  /** Who an expense was for; null = the household. */
  forMemberId?: string | null;
  /** Counts in the balance between two members (see `domain/between.ts`). */
  payBack?: boolean;
  merchant?: string | null;
  note?: string | null;
  isShared?: boolean;
  source?: Transaction['source'];
  recurringId?: string | null;
}

export class ValidationError extends Error {}

function clean(input: TxInput): TxInput {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new ValidationError('Enter an amount greater than zero.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new ValidationError('Pick a valid date.');
  if (!input.accountId) throw new ValidationError('Pick an account.');
  if (input.kind === 'transfer') {
    if (!input.toAccountId) throw new ValidationError('Pick the account the money goes to.');
    if (input.toAccountId === input.accountId) throw new ValidationError('Pick two different accounts.');
  }
  return {
    ...input,
    merchant: input.merchant?.trim() || null,
    note: input.note?.trim() || null,
    toAccountId: input.kind === 'transfer' ? input.toAccountId : null,
    categoryId: input.kind === 'transfer' ? null : input.categoryId ?? null,
    forMemberId: input.kind === 'expense' ? input.forMemberId : null,
    payBack: input.kind === 'income' ? false : input.payBack,
  };
}

export function addTransaction(store: Store, input: TxInput): string {
  const tx = clean(input);
  const id = store.insert('transactions', {
    ...tx,
    isShared: tx.isShared ?? true,
    source: tx.source ?? 'manual',
    createdAt: new Date().toISOString(),
  });
  // The next payment starts from this account, unless it is one you only send money to.
  if (accountById(store, tx.accountId)?.tracked !== false) store.setDevice(DEVICE.lastAccountId, tx.accountId);
  return id;
}

export function updateTransaction(store: Store, id: string, input: TxInput): void {
  const tx = clean(input);
  store.update('transactions', id, tx);
}

export function deleteTransaction(store: Store, id: string): void {
  store.batch(() => {
    store.remove('transactions', id);
    // A loan EMI is stored as two rows: the principal transfer `<id>` and the interest expense `<id>-i`.
    // They are one payment, so deleting either half deletes the other too.
    const pair = loanPaymentPair(store, id);
    if (pair) store.remove('transactions', pair);
  });
}

/** The other half of a split loan payment, if `id` is one half and the other is still there. */
function loanPaymentPair(store: Store, id: string): string | null {
  const principalId = id.endsWith('-i') ? id.slice(0, -2) : id;
  const interestId = `${principalId}-i`;
  const rows = store.read
    .select({ id: transactions.id, kind: transactions.kind, date: transactions.date, deleted: transactions.deleted })
    .from(transactions)
    .where(or(eq(transactions.id, principalId), eq(transactions.id, interestId)))
    .all();
  const principal = rows.find((r) => r.id === principalId);
  const interest = rows.find((r) => r.id === interestId);
  if (!principal || !interest || principal.kind !== 'transfer' || interest.kind !== 'expense' || principal.date !== interest.date) return null;
  const other = id === principalId ? interest : principal;
  return other.deleted ? null : other.id;
}

export function getTransaction(store: Store, id: string): Transaction | undefined {
  return store.read.select().from(transactions).where(eq(transactions.id, id)).get();
}

export interface TxFilter {
  from?: ISODate;
  /** Exclusive. */
  to?: ISODate;
  kind?: TxKind;
  categoryId?: string | 'none';
  accountId?: string;
  memberId?: string;
  search?: string;
  limit?: number;
}

export function listTransactions(store: Store, f: TxFilter = {}): Transaction[] {
  const where: SQL[] = [eq(transactions.deleted, false)];
  if (f.from) where.push(gte(transactions.date, f.from));
  if (f.to) where.push(lt(transactions.date, f.to));
  if (f.kind) where.push(eq(transactions.kind, f.kind));
  if (f.categoryId === 'none') where.push(isNull(transactions.categoryId));
  else if (f.categoryId) where.push(eq(transactions.categoryId, f.categoryId));
  if (f.accountId) where.push(or(eq(transactions.accountId, f.accountId), eq(transactions.toAccountId, f.accountId))!);
  if (f.memberId) where.push(eq(transactions.memberId, f.memberId));
  if (f.search?.trim()) {
    const q = `%${f.search.trim().replace(/[%_]/g, '')}%`;
    where.push(or(like(transactions.merchant, q), like(transactions.note, q))!);
  }
  return store.read
    .select()
    .from(transactions)
    .where(and(...where))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(f.limit ?? 500)
    .all();
}

/**
 * The category to suggest for a payee: a rule, your own history (recent choices first), similar payees,
 * or a common Indian merchant's. See `repos/categorize.ts`.
 */
export function suggestCategory(store: Store, merchant: string, kind: 'expense' | 'income' = 'expense'): string | null {
  if (merchant.trim().length < 2) return null;
  return suggestCategoryDetail(store, merchant, kind)?.categoryId ?? null;
}

/** Merchants used before, matching a prefix, most frequent first. */
export function merchantSuggestions(store: Store, prefix: string, limit = 5): string[] {
  const p = prefix.trim();
  if (!p) return [];
  return store.read
    .select({ merchant: transactions.merchant, n: sql<number>`count(*)` })
    .from(transactions)
    .where(and(eq(transactions.deleted, false), like(transactions.merchant, `${p.replace(/[%_]/g, '')}%`)))
    .groupBy(sql`lower(${transactions.merchant})`)
    .orderBy(desc(sql`count(*)`))
    .limit(limit)
    .all()
    .map((r) => r.merchant!)
    .filter((m) => m.toLowerCase() !== p.toLowerCase());
}

/** Categories used most in the last 60 days, for the quick-add grid. */
export function recentCategoryIds(store: Store, kind: 'expense' | 'income', limit = 8): string[] {
  const since = new Date();
  since.setDate(since.getDate() - 60);
  const sinceISO = since.toISOString().slice(0, 10);
  return store.read
    .select({ categoryId: transactions.categoryId, n: sql<number>`count(*)` })
    .from(transactions)
    .where(and(eq(transactions.deleted, false), eq(transactions.kind, kind), gte(transactions.date, sinceISO), sql`${transactions.categoryId} is not null`))
    .groupBy(transactions.categoryId)
    .orderBy(desc(sql`count(*)`))
    .limit(limit)
    .all()
    .map((r) => r.categoryId!);
}

export function duplicateTransaction(store: Store, id: string): string | null {
  const t = getTransaction(store, id);
  if (!t) return null;
  return addTransaction(store, {
    date: today(),
    amount: t.amount,
    kind: t.kind,
    accountId: t.accountId,
    toAccountId: t.toAccountId,
    categoryId: t.categoryId,
    memberId: t.memberId,
    forMemberId: t.forMemberId,
    payBack: t.payBack,
    merchant: t.merchant,
    note: t.note,
    isShared: t.isShared,
  });
}
