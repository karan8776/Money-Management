import { and, eq, gte, lt, sql } from 'drizzle-orm';

import { transactions } from '@/db/schema';
import type { Store } from '@/db/store';
import type { ISODate } from '@/domain/dates';
import { healthScore, type HealthInput, type HealthResult } from '@/domain/health';
import { periodFor, shiftPeriod, type Period } from '@/domain/period';

import { debtSummary } from './debts';
import { listGoals } from './goals';
import { coverSummary, insuranceChecked } from './insurance';
import { accountBalances, categoryTotals, liquidBalance, periodTotals } from './reports';
import { listMembers, monthStartDay } from './setup';

/** Gathers the family's numbers for the financial health score. */

export interface HealthReport extends HealthResult {
  input: HealthInput;
  /** 'months' = the last complete months; 'current' = only this month so far (a new family). */
  basis: 'months' | 'current';
}

/** Net money moved into investment accounts from other accounts in the period (redemptions subtract). */
function investedByTransfer(store: Store, p: Period, investmentIds: Set<string>): number {
  if (!investmentIds.size) return 0;
  const rows = store.read
    .select({ from: transactions.accountId, to: transactions.toAccountId, total: sql<number>`sum(${transactions.amount})` })
    .from(transactions)
    .where(and(eq(transactions.deleted, false), eq(transactions.kind, 'transfer'), gte(transactions.date, p.start), lt(transactions.date, p.end)))
    .groupBy(transactions.accountId, transactions.toAccountId)
    .all();
  let net = 0;
  for (const r of rows) {
    const intoInv = !!r.to && investmentIds.has(r.to);
    const fromInv = investmentIds.has(r.from);
    if (intoInv && !fromInv) net += r.total;
    else if (fromInv && !intoInv) net -= r.total;
  }
  return net;
}

function monthFigures(store: Store, p: Period, investmentIds: Set<string>) {
  const t = periodTotals(store, p);
  // "Investments (SIP, PPF, NPS)" and other savings-group categories are money kept, not spent.
  const savingsSpend = categoryTotals(store, p)
    .filter((c) => c.group === 'savings')
    .reduce((s, c) => s + c.total, 0);
  return {
    income: t.income,
    spending: t.expense - savingsSpend,
    invested: savingsSpend + investedByTransfer(store, p, investmentIds),
    any: t.income + t.expense > 0,
  };
}

export function healthInputs(store: Store, todayISO: ISODate): { input: HealthInput; basis: HealthReport['basis'] } {
  const startDay = monthStartDay(store);
  const current = periodFor(todayISO, startDay);
  const balances = accountBalances(store);
  const investmentIds = new Set(balances.filter((b) => b.account.type === 'investment').map((b) => b.account.id));

  let months = [1, 2, 3].map((n) => monthFigures(store, shiftPeriod(current, -n, startDay), investmentIds)).filter((m) => m.any);
  let basis: HealthReport['basis'] = 'months';
  if (!months.length) {
    const now = monthFigures(store, current, investmentIds);
    months = now.any ? [now] : [];
    basis = 'current';
  }
  const sum = (k: 'income' | 'spending' | 'invested') => months.reduce((s, m) => s + m[k], 0);

  // Emergency money: bank, cash and wallets, plus investments (a liquid fund, an FD) saved for an emergency goal.
  const emergencyGoals = new Set(listGoals(store).filter((g) => g.kind === 'emergency').map((g) => g.id));
  const liquid = liquidBalance(balances);
  const earmarked = balances
    .filter((b) => b.account.type === 'investment' && b.account.goalId && emergencyGoals.has(b.account.goalId))
    .reduce((s, b) => s + Math.max(0, b.value), 0);
  const emergencyCash = liquid === null && !earmarked ? null : (liquid ?? 0) + earmarked;

  const debts = debtSummary(store, todayISO);
  const cardDebt = debts.cards.reduce((s, d) => s + d.owed, 0);

  const cover = coverSummary(store, todayISO);
  const known = cover.active.length > 0 || insuranceChecked(store);

  return {
    basis,
    input: {
      income: sum('income'),
      spending: sum('spending'),
      invested: sum('invested'),
      months: Math.max(1, months.length),
      emergencyCash,
      monthlyEmi: debts.monthlyEmi,
      loansOwed: debts.owed - debts.cardDues,
      cardDebt,
      insurance: known
        ? {
            lifeCover: cover.lifeCover,
            healthCover: cover.healthCover,
            employerHealthCover: cover.employerHealthCover,
            people: Math.max(1, listMembers(store).length),
          }
        : null,
    },
  };
}

export function healthReport(store: Store, todayISO: ISODate): HealthReport {
  const { input, basis } = healthInputs(store, todayISO);
  return { ...healthScore(input), input, basis };
}

