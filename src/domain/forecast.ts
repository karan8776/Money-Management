import type { TxKind } from '@/db/schema';

import { addDays, daysBetween, type ISODate } from './dates';
import type { Paise } from './money';
import { upcoming, type Schedule } from './recurring';

/**
 * Cash-flow forecast for the rest of the month: the expected balance on its last day,
 * the lowest point before then, and a "safe to spend today" figure.
 *
 * Works on one pool of money: bank, cash and wallets, less what is owed on credit cards.
 * Moving money inside the pool (paying a card bill, withdrawing cash) changes nothing;
 * income, bills, SIPs and EMIs that cross its edge do. Pure functions over rows the repos collect.
 */

/** A recurring rule as the forecast sees it. */
export interface ForecastRule extends Schedule {
  id: string;
  name: string;
  kind: TxKind;
  amount: Paise;
  accountId: string;
  toAccountId: string | null;
  autoPost: boolean;
  active: boolean;
}

export interface ForecastEvent {
  /** Unique within a forecast. */
  key: string;
  /** The recurring rule behind it; null for a future-dated transaction already entered. */
  ruleId: string | null;
  name: string;
  date: ISODate;
  /** Effect on the pool: positive = money in. */
  amount: Paise;
  kind: TxKind;
  /** A remind-only item whose date has passed without "Mark paid". It is counted as due today. */
  overdue: boolean;
}

/** +1 when money comes into the pool, -1 when it leaves, 0 when it moves inside it or never touches it. */
export function poolEffect(t: { kind: TxKind; accountId: string; toAccountId: string | null }, pool: ReadonlySet<string>): -1 | 0 | 1 {
  const from = pool.has(t.accountId);
  if (t.kind === 'income') return from ? 1 : 0;
  if (t.kind === 'expense') return from ? -1 : 0;
  const to = !!t.toAccountId && pool.has(t.toAccountId);
  return from === to ? 0 : from ? -1 : 1;
}

/** Money in and out of the pool from recurring rules, today to `lastDay` (inclusive), oldest first. */
export function forecastEvents(rules: ForecastRule[], pool: ReadonlySet<string>, todayISO: ISODate, lastDay: ISODate): ForecastEvent[] {
  const out: ForecastEvent[] = [];
  for (const r of rules) {
    if (!r.active || r.amount <= 0) continue;
    const sign = poolEffect(r, pool);
    if (!sign) continue;
    const event = (date: ISODate, overdue: boolean): ForecastEvent => ({
      key: overdue ? `${r.id}-overdue` : `${r.id}-${date}`,
      ruleId: r.id,
      name: r.name,
      date,
      amount: sign * r.amount,
      kind: r.kind,
      overdue,
    });
    // Auto-posted items are recorded on their date, so one still behind today has simply not been posted yet.
    if (!r.autoPost && r.nextDate < todayISO && (!r.endDate || r.nextDate <= r.endDate)) out.push(event(todayISO, true));
    for (const date of upcoming(r, todayISO, lastDay, 62)) out.push(event(date, false));
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount));
}

export interface ForecastInput {
  today: ISODate;
  /** Last day of the month being forecast (inclusive). */
  lastDay: ISODate;
  /** The pool now, including everything recorded up to today. */
  balance: Paise;
  /** Usual day-to-day spending per day (no recurring items, no one-offs). */
  dailySpend: Paise;
  /** Day-to-day spending already recorded today; it is part of today's usual spend. */
  spentToday: Paise;
  events: ForecastEvent[];
  /** What should be left on the last day; null = not set, so no safe-to-spend figure. */
  keep: Paise | null;
  /** The overall monthly budget, if there is one: its limit and everything spent this month so far. */
  budget?: { limit: Paise; spent: Paise } | null;
}

export type ForecastStatus = 'ok' | 'tight' | 'short';

export interface ForecastDay {
  date: ISODate;
  /** Expected balance at the end of the day. */
  balance: Paise;
}

export interface Forecast {
  /** Days from today to the last day, both included. */
  daysLeft: number;
  days: ForecastDay[];
  endBalance: Paise;
  lowest: ForecastDay;
  moneyIn: Paise;
  billsOut: Paise;
  /** Usual spending still expected this month, today's remainder included. */
  expectedSpend: Paise;
  keep: Paise | null;
  /** The most that can go on day-to-day spending each day from today; null without `keep`. */
  perDay: Paise | null;
  /** `perDay` less what is already spent today. */
  safeToday: Paise | null;
  /** What sets `perDay`: the cash (and when it runs lowest) or the budget. */
  limitedBy: 'cash' | 'budget' | null;
  /** The day the cash limit binds: the last day, or an earlier day before money comes in. */
  pinchDate: ISODate | null;
  /** short: the pool goes below zero; tight: it ends below `keep`; ok otherwise. */
  status: ForecastStatus;
}

/** Whole rupees, rounded down: an allowance never promises paise. */
const floorRupee = (p: Paise) => Math.floor(p / 100) * 100;
const roundRupee = (p: Paise) => Math.round(p / 100) * 100;

export function cashForecast(input: ForecastInput): Forecast {
  const { today, lastDay, balance, events } = input;
  const daily = Math.max(0, input.dailySpend);
  const spentToday = Math.max(0, input.spentToday);
  const daysLeft = Math.max(1, daysBetween(today, lastDay) + 1);

  // Running total of recurring money in and out, by day.
  const net: Paise[] = new Array(daysLeft).fill(0);
  for (const e of events) {
    const i = Math.min(daysLeft - 1, Math.max(0, daysBetween(today, e.date)));
    if (e.date <= lastDay) net[i] += e.amount;
  }
  const moneyIn = events.filter((e) => e.amount > 0 && e.date <= lastDay).reduce((s, e) => s + e.amount, 0);
  const billsOut = -events.filter((e) => e.amount < 0 && e.date <= lastDay).reduce((s, e) => s + e.amount, 0);

  const todayLeft = Math.max(0, daily - spentToday);
  const days: ForecastDay[] = [];
  let cumulative = 0;
  for (let i = 0; i < daysLeft; i++) {
    cumulative += net[i];
    const spend = todayLeft + daily * i;
    days.push({ date: addDays(today, i), balance: roundRupee(balance + cumulative - spend) });
  }
  const endBalance = days[days.length - 1].balance;
  const lowest = days.reduce((m, d) => (d.balance < m.balance ? d : m), days[0]);
  const expectedSpend = roundRupee(todayLeft + daily * (daysLeft - 1));

  // The allowance: the most a day such that the pool never goes below zero (or below where it already is)
  // and ends at `keep`. Today's spending so far is added back, since it comes out of today's allowance.
  let perDay: Paise | null = null;
  let limitedBy: Forecast['limitedBy'] = null;
  let pinchDate: ISODate | null = null;
  const keep = input.keep;
  if (keep !== null) {
    const floor = Math.min(0, balance, keep);
    let best = Infinity;
    cumulative = 0;
    for (let i = 0; i < daysLeft; i++) {
      cumulative += net[i];
      const need = i === daysLeft - 1 ? keep : floor;
      const allowance = (balance + spentToday + cumulative - need) / (i + 1);
      if (allowance < best) {
        best = allowance;
        pinchDate = addDays(today, i);
      }
    }
    perDay = best;
    limitedBy = 'cash';
    if (input.budget && input.budget.limit > 0) {
      // Recurring expenses still to come count against the budget too.
      const recurringSpend = -events.filter((e) => e.kind === 'expense' && e.amount < 0 && e.date <= lastDay).reduce((s, e) => s + e.amount, 0);
      const budgetPerDay = (input.budget.limit - input.budget.spent + spentToday - recurringSpend) / daysLeft;
      if (budgetPerDay < perDay) {
        perDay = budgetPerDay;
        limitedBy = 'budget';
        pinchDate = null;
      }
    }
    perDay = Math.max(0, floorRupee(perDay));
  }
  const safeToday = perDay === null ? null : Math.max(0, perDay - spentToday);

  let status: ForecastStatus = 'ok';
  if (lowest.balance < Math.min(0, balance)) status = 'short';
  else if (keep !== null && endBalance < keep) status = 'tight';

  return { daysLeft, days, endBalance, lowest, moneyIn, billsOut, expectedSpend, keep, perDay, safeToday, limitedBy, pinchDate, status };
}
