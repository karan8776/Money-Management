import { and, asc, eq, gt, gte, lte } from 'drizzle-orm';

import { transactions, type AccountType } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, daysBetween, type ISODate } from '@/domain/dates';
import { cashForecast, forecastEvents, poolEffect, type Forecast, type ForecastEvent } from '@/domain/forecast';
import type { Paise } from '@/domain/money';
import { ONE_OFF_LIMIT } from '@/domain/patterns';
import { periodFor, type Period } from '@/domain/period';

import { listBudgets } from './budgets';
import { FIXED_CATEGORIES, topLevel } from './insights';
import { listRecurring } from './recurring';
import { accountBalances, periodTotals, type AccountBalance } from './reports';
import { listCategories, monthStartDay, SETTINGS } from './setup';

/** The money a forecast works on: what can be spent, less what is owed on cards. */
export const POOL_TYPES: readonly AccountType[] = ['bank', 'cash', 'wallet', 'credit_card'];

/** Days of history behind the usual daily spend. */
export const RATE_DAYS = 90;
/** Less history than this and the daily figure is a rough guess. */
const SETTLED_DAYS = 14;
const DAYS_PER_MONTH = 365.25 / 12;

export interface CashFlow {
  period: Period;
  /** Last day of the month (inclusive). */
  lastDay: ISODate;
  /** Bank, cash, wallets and cards, with today's balances. */
  accounts: AccountBalance[];
  /** Cash after card dues, today. */
  balance: Paise;
  /** The same on the day before the month started. */
  startBalance: Paise;
  /** True when records go back to before the month started, so `startBalance` is real. */
  coversMonth: boolean;
  /** Where `keep` came from: a fixed amount, what the month started with, or not set. */
  keepBasis: 'amount' | 'start' | 'unset';
  dailySpend: Paise;
  /** Days of history behind `dailySpend` (up to 90). */
  historyDays: number;
  /** True with under two weeks of history. */
  rough: boolean;
  /** Large one-off spends left out of the daily figure. */
  oneOffs: { count: number; total: Paise };
  spentToday: Paise;
  events: ForecastEvent[];
  /** Regular costs paid by hand with no recurring bill set up, so their dates are unknown. */
  untracked: { categoryId: string; name: string; perMonth: Paise }[];
  forecast: Forecast;
}

/** The "keep at least" setting: an amount in paise, or null for "what we started the month with". */
export function forecastKeepSetting(store: Store): Paise | null {
  const v = store.getFamilySetting<number | null>(SETTINGS.forecastKeep, null);
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function setForecastKeep(store: Store, amount: Paise | null): void {
  if (amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) throw new Error('Enter an amount of zero or more.');
  store.setFamilySetting(SETTINGS.forecastKeep, amount);
}

function firstTransactionDate(store: Store): ISODate | null {
  return (
    store.read
      .select({ date: transactions.date })
      .from(transactions)
      .where(eq(transactions.deleted, false))
      .orderBy(asc(transactions.date))
      .limit(1)
      .get()?.date ?? null
  );
}

/** Expected balance at the end of this month, the lowest point before then, and what is safe to spend today. */
export function cashFlow(store: Store, todayISO: ISODate): CashFlow | null {
  const period = periodFor(todayISO, monthStartDay(store));
  const lastDay = addDays(period.end, -1);
  const accounts = accountBalances(store, todayISO).filter((b) => POOL_TYPES.includes(b.account.type));
  if (!accounts.length) return null;
  const pool = new Set(accounts.map((b) => b.account.id));
  const balance = accounts.reduce((s, b) => s + b.balance, 0);
  const startBalance = accountBalances(store, addDays(period.start, -1))
    .filter((b) => pool.has(b.account.id))
    .reduce((s, b) => s + b.balance, 0);
  const first = firstTransactionDate(store);
  const coversMonth = !!first && first < period.start;

  // Usual day-to-day spending: no recurring items (they come on their dates) and no large one-offs.
  // Large regular costs (rent, fees, EMIs paid by hand) stay in, spread over the days.
  const cats = new Map(listCategories(store).map((c) => [c.id, c]));
  const cutoff = addDays(todayISO, -RATE_DAYS);
  // History starts with the first record; with none there is no history at all.
  const from = !first || first > todayISO ? todayISO : first > cutoff ? first : cutoff;
  const historyDays = Math.max(0, daysBetween(from, todayISO));
  const rows = store.read
    .select({
      date: transactions.date,
      amount: transactions.amount,
      accountId: transactions.accountId,
      categoryId: transactions.categoryId,
      source: transactions.source,
      recurringId: transactions.recurringId,
    })
    .from(transactions)
    .where(and(eq(transactions.deleted, false), eq(transactions.kind, 'expense'), gte(transactions.date, from), lte(transactions.date, todayISO)))
    .all()
    .filter((r) => pool.has(r.accountId) && r.source !== 'recurring' && !r.recurringId);
  let total = 0;
  let spentToday = 0;
  const oneOffs = { count: 0, total: 0 };
  const fixed = new Map<string, { name: string; total: number }>();
  for (const r of rows) {
    if (r.date === todayISO) {
      spentToday += r.amount;
      continue;
    }
    const top = topLevel(cats, r.categoryId);
    const isFixed = !!top && FIXED_CATEGORIES.has(top.id);
    if (isFixed) {
      const f = fixed.get(top.id) ?? { name: top.name, total: 0 };
      f.total += r.amount;
      fixed.set(top.id, f);
    }
    if (r.amount >= ONE_OFF_LIMIT && !isFixed) {
      oneOffs.count += 1;
      oneOffs.total += r.amount;
      continue;
    }
    total += r.amount;
  }
  const dailySpend = historyDays > 0 ? Math.round(total / historyDays) : 0;

  // Future-dated entries already recorded count on their day, like recurring items.
  const rules = listRecurring(store).map((r) => ({ ...r, active: r.active && (!r.endDate || r.endDate >= todayISO) }));
  const scheduled: ForecastEvent[] = store.read
    .select()
    .from(transactions)
    .where(and(eq(transactions.deleted, false), gt(transactions.date, todayISO), lte(transactions.date, lastDay)))
    .all()
    .map((t) => ({ t, sign: poolEffect(t, pool) }))
    .filter(({ sign }) => sign !== 0)
    .map(({ t, sign }) => ({
      key: t.id,
      ruleId: null,
      name: t.merchant || t.note || (t.kind === 'income' ? 'Income' : 'Payment'),
      date: t.date,
      amount: sign * t.amount,
      kind: t.kind,
      overdue: false,
    }));
  const events = [...forecastEvents(rules, pool, todayISO, lastDay), ...scheduled].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount,
  );

  // Regular costs with no recurring bill: the forecast spreads them over the month instead of on their day.
  const loanIds = new Set(accountBalances(store).filter((b) => b.account.type === 'loan').map((b) => b.account.id));
  const tracked = new Set<string>();
  for (const r of rules) {
    if (!r.active) continue;
    const top = topLevel(cats, r.categoryId);
    if (top) tracked.add(top.id);
    if (r.kind === 'transfer' && r.toAccountId && loanIds.has(r.toAccountId)) tracked.add('cat-emi');
  }
  const untracked = historyDays >= SETTLED_DAYS
    ? [...fixed]
        .filter(([id]) => !tracked.has(id))
        .map(([categoryId, f]) => ({ categoryId, name: f.name, perMonth: Math.round((f.total * DAYS_PER_MONTH) / historyDays / 100) * 100 }))
        .filter((u) => u.perMonth >= 500_00)
        .sort((a, b) => b.perMonth - a.perMonth)
        .slice(0, 3)
    : [];

  const setting = forecastKeepSetting(store);
  const keep = setting ?? (coversMonth ? startBalance : null);
  const keepBasis = setting !== null ? 'amount' : coversMonth ? 'start' : 'unset';
  const overall = listBudgets(store).find((b) => b.categoryId === null);

  const forecast = cashForecast({
    today: todayISO,
    lastDay,
    balance,
    dailySpend,
    spentToday,
    events,
    keep,
    budget: overall ? { limit: overall.amount, spent: periodTotals(store, period).expense } : null,
  });

  return {
    period,
    lastDay,
    accounts,
    balance,
    startBalance,
    coversMonth,
    keepBasis,
    dailySpend,
    historyDays,
    rough: historyDays < SETTLED_DAYS,
    oneOffs,
    spentToday,
    events,
    untracked,
    forecast,
  };
}
