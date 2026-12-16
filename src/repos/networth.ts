import { and, asc, desc, eq, inArray, min, or, sql } from 'drizzle-orm';

import { accounts, transactions, valuations, type Account, type Valuation } from '@/db/schema';
import type { Store } from '@/db/store';
import { allocation, defaultAssetClass, DEFAULT_TARGET, type AllocClass, type Allocation, type TargetAllocation } from '@/domain/allocation';
import { addDays, addMonths, daysBetween, monthName, type ISODate } from '@/domain/dates';
import { xirr, type CashFlow } from '@/domain/xirr';

import { casFlowsFor } from './cas-links';
import { accountBalances, type AccountBalance } from './reports';

/** Net worth, investments, valuations and returns. Everything is computed on the phone. */

export const TARGET_ALLOCATION_SETTING = 'targetAllocation';

export function targetAllocation(store: Store): TargetAllocation {
  const t = store.getFamilySetting<Partial<TargetAllocation>>(TARGET_ALLOCATION_SETTING, DEFAULT_TARGET);
  return { equity: t.equity ?? 0, debt: t.debt ?? 0, gold: t.gold ?? 0 };
}

export function setTargetAllocation(store: Store, t: TargetAllocation): void {
  const sum = t.equity + t.debt + t.gold;
  if (sum !== 100) throw new Error(`The targets add up to ${sum}%. Make them 100%.`);
  if ([t.equity, t.debt, t.gold].some((v) => v < 0 || !Number.isInteger(v))) throw new Error('Use whole percentages.');
  store.setFamilySetting(TARGET_ALLOCATION_SETTING, t);
}

// -- valuations ---------------------------------------------------------------

/** Records an account's market value on a date (one per account and day). */
export function recordValuation(store: Store, accountId: string, date: ISODate, value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Enter a valid value.');
  return store.insert('valuations', { id: `val-${accountId}-${date}`, accountId, date, value });
}

export function deleteValuation(store: Store, id: string): void {
  store.remove('valuations', id);
}

export function listValuations(store: Store, accountId: string): Valuation[] {
  return store.read
    .select()
    .from(valuations)
    .where(and(eq(valuations.accountId, accountId), eq(valuations.deleted, false)))
    .orderBy(desc(valuations.date))
    .all();
}

// -- returns ------------------------------------------------------------------

export interface InvestmentReturn {
  invested: number;
  value: number;
  gain: number;
  /** Absolute return in whole percent of the amount invested. */
  gainPct: number | null;
  /** Annualised return (fraction), or null with too little history. */
  xirr: number | null;
}

/** Cash flows of one investment account, from the investor's side, without the closing value. */
function investmentFlows(store: Store, a: Account, todayISO: ISODate): CashFlow[] {
  const txs = store.read
    .select({ date: transactions.date, amount: transactions.amount, accountId: transactions.accountId, toAccountId: transactions.toAccountId })
    .from(transactions)
    .where(
      and(
        eq(transactions.deleted, false),
        eq(transactions.kind, 'transfer'),
        or(eq(transactions.accountId, a.id), eq(transactions.toAccountId, a.id)),
        sql`${transactions.date} <= ${todayISO}`,
      ),
    )
    .all();
  const flows: CashFlow[] = txs.map((t) => ({ date: t.date, amount: t.toAccountId === a.id ? -t.amount : t.amount }));
  // Funds imported from a CAS carry their real dated purchases and redemptions in place of the opening balance.
  const fromCas = casFlowsFor(store, a.id);
  if (fromCas) flows.push(...fromCas.filter((f) => f.date <= todayISO));
  else if (a.openingBalance > 0) {
    const firstVal = store.read
      .select({ d: min(valuations.date) })
      .from(valuations)
      .where(and(eq(valuations.accountId, a.id), eq(valuations.deleted, false)))
      .get()?.d;
    const firstTx = txs.reduce<string | null>((m, t) => (!m || t.date < m ? t.date : m), null);
    const start = a.startDate ?? [firstVal, firstTx].filter((d): d is string => !!d).sort()[0] ?? todayISO;
    flows.push({ date: start, amount: -a.openingBalance });
  }
  return flows;
}

function toReturn(invested: number, value: number, flows: CashFlow[], todayISO: ISODate): InvestmentReturn {
  const gain = value - invested;
  return {
    invested,
    value,
    gain,
    gainPct: invested > 0 ? Math.round((gain / invested) * 1000) / 10 : null,
    xirr: xirr([...flows, { date: todayISO, amount: value }]),
  };
}

export function investmentReturn(store: Store, b: AccountBalance, todayISO: ISODate): InvestmentReturn {
  return toReturn(b.invested, b.value, investmentFlows(store, b.account, todayISO), todayISO);
}

// -- summary ------------------------------------------------------------------

export interface Maturity {
  account: Account;
  date: ISODate;
  value: number;
  daysLeft: number;
}

export interface NetWorthSummary {
  netWorth: number;
  assets: number;
  liabilities: number;
  /** Bank, cash and wallets. */
  cash: number;
  investments: number;
  owed: number;
  balances: AccountBalance[];
  /** Investment accounts with their returns, largest first. */
  holdings: (AccountBalance & { ret: InvestmentReturn })[];
  portfolio: InvestmentReturn | null;
  allocation: Allocation;
  target: TargetAllocation;
  property: number;
  maturing: Maturity[];
}

export function netWorthSummary(store: Store, todayISO: ISODate): NetWorthSummary {
  const balances = accountBalances(store);
  const sum = (xs: AccountBalance[]) => xs.reduce((s, b) => s + b.value, 0);
  const cashList = balances.filter((b) => ['bank', 'cash', 'wallet'].includes(b.account.type));
  const owedList = balances.filter((b) => ['credit_card', 'loan'].includes(b.account.type));
  const inv = balances.filter((b) => b.account.type === 'investment');

  const holdings = inv.map((b) => ({ ...b, ret: investmentReturn(store, b, todayISO) })).sort((a, b) => b.value - a.value);
  const classValues: Partial<Record<AllocClass, number>> = {};
  let property = 0;
  for (const h of holdings) {
    const cls = h.account.assetClass ?? defaultAssetClass(h.account.investKind);
    if (cls === 'real_estate') property += h.value;
    else classValues[cls] = (classValues[cls] ?? 0) + h.value;
  }
  const target = targetAllocation(store);
  const portfolioFlows = holdings.flatMap((h) => investmentFlows(store, h.account, todayISO));
  const portfolio = holdings.length
    ? toReturn(
        holdings.reduce((s, h) => s + h.invested, 0),
        sum(holdings),
        portfolioFlows,
        todayISO,
      )
    : null;

  const maturing = inv
    .filter((b) => b.account.maturityDate && b.account.maturityDate >= todayISO && b.account.maturityDate <= addDays(todayISO, 60))
    .map((b) => ({ account: b.account, date: b.account.maturityDate!, value: b.value, daysLeft: daysBetween(todayISO, b.account.maturityDate!) }))
    .sort((a, b) => a.daysLeft - b.daysLeft);

  return {
    netWorth: sum(balances),
    assets: balances.filter((b) => b.value > 0).reduce((s, b) => s + b.value, 0),
    liabilities: -balances.filter((b) => b.value < 0).reduce((s, b) => s + b.value, 0),
    cash: sum(cashList),
    investments: sum(inv),
    owed: -sum(owedList),
    balances,
    holdings,
    portfolio,
    allocation: allocation(classValues, target),
    target,
    property,
    maturing,
  };
}

/** Investment accounts maturing within `days` (for reminders). */
export function upcomingMaturities(store: Store, todayISO: ISODate, days: number): Account[] {
  return store.read
    .select()
    .from(accounts)
    .where(and(eq(accounts.deleted, false), eq(accounts.archived, false), eq(accounts.type, 'investment')))
    .orderBy(asc(accounts.maturityDate))
    .all()
    .filter((a) => a.maturityDate && a.maturityDate >= todayISO && a.maturityDate <= addDays(todayISO, days));
}

// -- history ------------------------------------------------------------------

export interface NetWorthPoint {
  date: ISODate;
  label: string;
  value: number;
}

/**
 * Net worth at the end of each month since tracking began (at most `months`), ending today.
 * Accounts with a later "invested since" date are left out of earlier months.
 */
export function netWorthHistory(store: Store, todayISO: ISODate, months = 12): NetWorthPoint[] {
  const firstTx = store.read.select({ d: min(transactions.date) }).from(transactions).where(eq(transactions.deleted, false)).get()?.d;
  const firstVal = store.read.select({ d: min(valuations.date) }).from(valuations).where(eq(valuations.deleted, false)).get()?.d;
  const first = [firstTx, firstVal].filter((d): d is string => !!d).sort()[0] ?? todayISO;

  const dates: ISODate[] = [];
  const thisMonth = `${todayISO.slice(0, 7)}-01`;
  for (let i = months - 1; i >= 1; i--) {
    const monthEnd = addDays(addMonths(thisMonth, -i + 1), -1);
    if (monthEnd >= first && monthEnd < todayISO) dates.push(monthEnd);
  }
  dates.push(todayISO);
  return dates.map((date) => {
    const value = accountBalances(store, date)
      .filter((b) => !b.account.startDate || b.account.startDate <= date)
      .reduce((s, b) => s + b.value, 0);
    const [y, m] = date.split('-').map(Number);
    return { date, label: date === todayISO ? 'Today' : `End of ${monthName(m)} ${y}`, value };
  });
}

/** Ids of accounts linked to a goal. */
export function accountsForGoals(store: Store, goalIds: string[]): Account[] {
  if (!goalIds.length) return [];
  return store.read.select().from(accounts).where(and(eq(accounts.deleted, false), inArray(accounts.goalId, goalIds))).all();
}
