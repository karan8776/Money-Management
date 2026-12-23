import { and, desc, eq, gt, gte, isNull, lt, lte, or, sql } from 'drizzle-orm';

import { accounts, transactions, valuations, type Account } from '@/db/schema';
import type { Store } from '@/db/store';
import type { ISODate } from '@/domain/dates';
import type { Period } from '@/domain/period';

import { listAccounts, listCategories } from './setup';

const notDeleted = eq(transactions.deleted, false);
const inPeriod = (p: Period) => and(gte(transactions.date, p.start), lt(transactions.date, p.end));

export interface Totals {
  income: number;
  expense: number;
  /** income - expense */
  net: number;
  /** Whole percent of income kept; 0 without income. */
  savingsRate: number;
}

export function periodTotals(store: Store, p: Period): Totals {
  const rows = store.read
    .select({ kind: transactions.kind, total: sql<number>`coalesce(sum(${transactions.amount}), 0)` })
    .from(transactions)
    .where(and(notDeleted, inPeriod(p)))
    .groupBy(transactions.kind)
    .all();
  const income = rows.find((r) => r.kind === 'income')?.total ?? 0;
  const expense = rows.find((r) => r.kind === 'expense')?.total ?? 0;
  const net = income - expense;
  return { income, expense, net, savingsRate: income > 0 ? Math.round((net / income) * 100) : 0 };
}

export interface CategoryTotal {
  categoryId: string | null;
  name: string;
  color: string;
  icon: string;
  group: string | null;
  total: number;
  count: number;
}

/** Spending (or income) per top-level category, largest first. */
export function categoryTotals(store: Store, p: Period, kind: 'expense' | 'income' = 'expense'): CategoryTotal[] {
  const cats = new Map(listCategories(store).map((c) => [c.id, c]));
  const rows = store.read
    .select({
      categoryId: transactions.categoryId,
      total: sql<number>`sum(${transactions.amount})`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .where(and(notDeleted, eq(transactions.kind, kind), inPeriod(p)))
    .groupBy(transactions.categoryId)
    .all();
  const merged = new Map<string, CategoryTotal>();
  for (const r of rows) {
    let c = r.categoryId ? cats.get(r.categoryId) : undefined;
    if (c?.parentId && cats.get(c.parentId)) c = cats.get(c.parentId);
    const key = c?.id ?? 'none';
    const prev = merged.get(key);
    if (prev) {
      prev.total += r.total;
      prev.count += r.count;
    } else {
      merged.set(key, {
        categoryId: c?.id ?? null,
        name: c?.name ?? 'Uncategorized',
        color: c?.color ?? '#94A3B8',
        icon: c?.icon ?? 'help-circle-outline',
        group: c?.group ?? null,
        total: r.total,
        count: r.count,
      });
    }
  }
  return [...merged.values()].sort((a, b) => b.total - a.total);
}

/** Totals per category id for several periods (for "vs usual" comparisons). */
export function categoryHistory(store: Store, periods: Period[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  periods.forEach((p, i) => {
    for (const c of categoryTotals(store, p)) {
      if (!c.categoryId) continue;
      const arr = out.get(c.categoryId) ?? new Array(periods.length).fill(0);
      arr[i] = c.total;
      out.set(c.categoryId, arr);
    }
  });
  return out;
}

export function trend(store: Store, periods: Period[]): ({ label: string } & Totals)[] {
  return periods.map((p) => ({ label: p.label.slice(0, 3), ...periodTotals(store, p) }));
}

export interface MerchantTotal {
  name: string;
  count: number;
  total: number;
}

export function merchantTotals(store: Store, p: Period, limit = 10): MerchantTotal[] {
  return store.read
    .select({
      name: sql<string>`min(${transactions.merchant})`,
      count: sql<number>`count(*)`,
      total: sql<number>`sum(${transactions.amount})`,
    })
    .from(transactions)
    .where(and(notDeleted, eq(transactions.kind, 'expense'), inPeriod(p), sql`${transactions.merchant} is not null`))
    .groupBy(sql`lower(${transactions.merchant})`)
    .orderBy(desc(sql`sum(${transactions.amount})`))
    .limit(limit)
    .all();
}

export interface MemberTotal {
  memberId: string | null;
  total: number;
}

export function memberSplit(store: Store, p: Period): MemberTotal[] {
  return store.read
    .select({ memberId: transactions.memberId, total: sql<number>`sum(${transactions.amount})` })
    .from(transactions)
    .where(and(notDeleted, eq(transactions.kind, 'expense'), inPeriod(p)))
    .groupBy(transactions.memberId)
    .all();
}

export function uncategorizedCount(store: Store, p: Period): number {
  return (
    store.read
      .select({ n: sql<number>`count(*)` })
      .from(transactions)
      .where(and(notDeleted, inPeriod(p), isNull(transactions.categoryId), sql`${transactions.kind} != 'transfer'`))
      .get()?.n ?? 0
  );
}

export interface AccountBalance {
  account: Account;
  /** Book balance. Positive = money you have; negative = money you owe (cards, loans). */
  balance: number;
  /** Market value: the latest valuation plus flows after it, or the balance when never valued. */
  value: number;
  /** Opening balance + transfers in − transfers out (the cost of an investment). */
  invested: number;
  /** Date of the valuation behind `value`, if any. */
  valuedOn: ISODate | null;
}

/**
 * Balance = opening + income − expenses − transfers out + transfers in, up to `asOf` (inclusive).
 * Accounts that aren't tracked are left out unless asked for: the app doesn't see what is spent from them.
 */
export function accountBalances(store: Store, asOf?: ISODate, opts: { untracked?: boolean } = {}): AccountBalance[] {
  const dateCond = asOf ? sql`${transactions.date} <= ${asOf}` : sql`1 = 1`;
  const flows = store.read
    .select({
      accountId: transactions.accountId,
      toAccountId: transactions.toAccountId,
      kind: transactions.kind,
      total: sql<number>`sum(${transactions.amount})`,
    })
    .from(transactions)
    .where(and(notDeleted, dateCond))
    .groupBy(transactions.accountId, transactions.toAccountId, transactions.kind)
    .all();
  const delta = new Map<string, number>();
  const moved = new Map<string, number>();
  const add = (m: Map<string, number>, id: string | null, v: number) => id && m.set(id, (m.get(id) ?? 0) + v);
  for (const f of flows) {
    if (f.kind === 'income') add(delta, f.accountId, f.total);
    else if (f.kind === 'expense') add(delta, f.accountId, -f.total);
    else {
      add(delta, f.accountId, -f.total);
      add(delta, f.toAccountId, f.total);
      add(moved, f.accountId, -f.total);
      add(moved, f.toAccountId, f.total);
    }
  }
  const latest = latestValuations(store, asOf);
  return listAccounts(store).filter((a) => a.tracked || opts.untracked).map((a) => {
    const balance = a.openingBalance + (delta.get(a.id) ?? 0);
    const v = latest.get(a.id);
    const value = v ? v.value + flowsBetween(store, a.id, v.date, asOf) : balance;
    return { account: a, balance, value, invested: a.openingBalance + (moved.get(a.id) ?? 0), valuedOn: v?.date ?? null };
  });
}

/** The newest valuation per account on or before `asOf`. */
export function latestValuations(store: Store, asOf?: ISODate): Map<string, { date: ISODate; value: number }> {
  const rows = store.read
    .select({ accountId: valuations.accountId, date: valuations.date, value: valuations.value, hlc: valuations.hlc })
    .from(valuations)
    .where(and(eq(valuations.deleted, false), asOf ? lte(valuations.date, asOf) : undefined))
    .all();
  const out = new Map<string, { date: ISODate; value: number; hlc: string }>();
  for (const r of rows) {
    const prev = out.get(r.accountId);
    if (!prev || r.date > prev.date || (r.date === prev.date && r.hlc > prev.hlc)) out.set(r.accountId, r);
  }
  return out;
}

/** Net money into an account after `after` (exclusive) up to `until` (inclusive). */
function flowsBetween(store: Store, accountId: string, after: ISODate, until?: ISODate): number {
  const row = store.read
    .select({
      total: sql<number>`coalesce(sum(case
        when ${transactions.kind} = 'income' then ${transactions.amount}
        when ${transactions.kind} = 'expense' then -${transactions.amount}
        when ${transactions.toAccountId} = ${accountId} then ${transactions.amount}
        else -${transactions.amount} end), 0)`,
    })
    .from(transactions)
    .where(
      and(
        notDeleted,
        or(eq(transactions.accountId, accountId), eq(transactions.toAccountId, accountId)),
        gt(transactions.date, after),
        until ? lte(transactions.date, until) : undefined,
      ),
    )
    .get();
  return row?.total ?? 0;
}

/** Cash you can reach quickly: bank, cash and wallet balances. */
export function liquidBalance(balances: AccountBalance[]): number | null {
  const liquid = balances.filter((b) => ['bank', 'cash', 'wallet'].includes(b.account.type));
  if (!liquid.length) return null;
  return liquid.reduce((s, b) => s + b.balance, 0);
}

export function netWorth(balances: AccountBalance[]): number {
  return balances.reduce((s, b) => s + b.value, 0);
}

export function accountById(store: Store, id: string): Account | undefined {
  return store.read.select().from(accounts).where(eq(accounts.id, id)).get();
}
