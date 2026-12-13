import type { Store } from '@/db/store';
import { budgetViews, type BudgetView } from './budgets';
import { type ISODate } from '@/domain/dates';
import { generateInsights, type Insight } from '@/domain/insights';
import { periodFor, recentPeriods, shiftPeriod, type Period } from '@/domain/period';

import { healthInputs } from './health';
import { patterns } from './insights';
import { upcomingItems, type UpcomingItem } from './recurring';
import {
  accountBalances,
  categoryHistory,
  categoryTotals,
  liquidBalance,
  memberSplit,
  merchantTotals,
  netWorth,
  periodTotals,
  trend,
  uncategorizedCount,
  type AccountBalance,
  type CategoryTotal,
  type MemberTotal,
  type MerchantTotal,
  type Totals,
} from './reports';
import { monthStartDay, SETTINGS } from './setup';

export interface Dashboard {
  period: Period;
  totals: Totals;
  categories: CategoryTotal[];
  trend: ({ label: string } & Totals)[];
  budgets: BudgetView[];
  merchants: MerchantTotal[];
  members: MemberTotal[];
  balances: AccountBalance[];
  netWorth: number;
  upcoming: UpcomingItem[];
  insights: Insight[];
}

/** Everything the home screen needs, computed on the phone. `offset` = months back from now. */
export function buildDashboard(store: Store, todayISO: ISODate, offset = 0): Dashboard {
  const startDay = monthStartDay(store);
  const current = periodFor(todayISO, startDay);
  const period = offset ? shiftPeriod(current, -offset, startDay) : current;
  // "Today" for pace calculations: the real day, or the last day of a past period.
  const refDay = offset ? period.end : todayISO;
  const previous = [3, 2, 1].map((n) => shiftPeriod(period, -n, startDay));

  const totals = periodTotals(store, period);
  const categories = categoryTotals(store, period);
  const history = categoryHistory(store, previous);
  const budgets = budgetViews(store, period, refDay);
  const merchants = merchantTotals(store, period);
  const balances = accountBalances(store);
  // The same emergency figures as the health score: cash plus emergency-goal investments, against spending without SIPs.
  const { input: health, basis } = healthInputs(store, todayISO);

  const monthly = generateInsights({
    today: offset ? period.end : todayISO,
    period,
    income: totals.income,
    expense: totals.expense,
    previous: previous.map((p) => periodTotals(store, p)),
    categories: categories
      .filter((c) => c.categoryId)
      .map((c) => ({ id: c.categoryId!, name: c.name, spent: c.total, history: history.get(c.categoryId!) ?? [] })),
    merchants,
    budgets: budgets.map((b) => ({ name: b.name, status: b.status })),
    liquidBalance: health.emergencyCash ?? liquidBalance(balances),
    emergencyMonthlySpend: basis === 'months' && health.spending > 0 ? Math.round(health.spending / health.months) : undefined,
    uncategorizedCount: uncategorizedCount(store, period),
    assumedReturnPct: store.getFamilySetting<number>(SETTINGS.assumedReturn, 12),
  });
  // Habits over the last few months (weekends, merchants, raises, subscriptions) only make sense for "now".
  const insights = offset ? monthly : [...monthly, ...patterns(store, todayISO).insights].sort((a, b) => b.priority - a.priority);

  return {
    period,
    totals,
    categories,
    trend: trend(store, recentPeriods(period.start, 6, startDay)),
    budgets,
    merchants,
    members: memberSplit(store, period),
    balances,
    netWorth: netWorth(balances),
    upcoming: offset ? [] : upcomingItems(store, todayISO, 14),
    insights,
  };
}
