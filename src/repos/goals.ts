import { and, asc, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';

import { accounts, goalContributions, goals, transactions, type Goal, type GoalContribution, type GoalKind } from '@/db/schema';
import type { Store } from '@/db/store';
import { addMonths, type ISODate } from '@/domain/dates';
import { planGoal, splitAcrossGoals, type GoalPlan } from '@/domain/goals';
import { periodFor, shiftPeriod, type Period } from '@/domain/period';

import { accountBalances, periodTotals, type AccountBalance } from './reports';
import { monthStartDay } from './setup';

export interface GoalInput {
  name: string;
  kind: GoalKind;
  icon: string;
  color: string;
  target: number;
  targetDate: ISODate;
  inflationBp: number;
  returnBp: number;
}

export function listGoals(store: Store, includeArchived = false): Goal[] {
  const rows = store.read.select().from(goals).where(eq(goals.deleted, false)).orderBy(asc(goals.sort), asc(goals.targetDate)).all();
  return includeArchived ? rows : rows.filter((g) => !g.archived);
}

export function getGoal(store: Store, id: string): Goal | undefined {
  return store.read.select().from(goals).where(and(eq(goals.id, id), eq(goals.deleted, false))).get();
}

export function saveGoal(store: Store, input: GoalInput, id?: string): string {
  if (!input.name.trim()) throw new Error('Give the goal a name.');
  if (!Number.isSafeInteger(input.target) || input.target <= 0) throw new Error('Enter how much the goal costs.');
  if (input.inflationBp < 0 || input.inflationBp > 3000 || input.returnBp < 0 || input.returnBp > 3000) {
    throw new Error('Use an inflation and return between 0% and 30%.');
  }
  const values = { ...input, name: input.name.trim() };
  if (id) {
    store.update('goals', id, values);
    return id;
  }
  return store.insert('goals', { ...values, sort: listGoals(store, true).length });
}

/** Links exactly these accounts to the goal (an account counts towards one goal at most). */
export function setGoalAccounts(store: Store, goalId: string, accountIds: string[]): void {
  store.batch(() => {
    const current = store.read.select({ id: accounts.id }).from(accounts).where(eq(accounts.goalId, goalId)).all();
    for (const a of current) if (!accountIds.includes(a.id)) store.update('accounts', a.id, { goalId: null });
    for (const id of accountIds) if (!current.some((a) => a.id === id)) store.update('accounts', id, { goalId });
  });
}

export function archiveGoal(store: Store, id: string, archived = true): void {
  store.update('goals', id, { archived });
}

/** Deletes the goal and the money set aside for it; linked accounts are kept, unlinked. */
export function deleteGoal(store: Store, id: string): void {
  store.batch(() => {
    setGoalAccounts(store, id, []);
    for (const c of contributions(store, id)) store.remove('goal_contributions', c.id);
    store.remove('goals', id);
  });
}

// -- money set aside -----------------------------------------------------------

export function contributions(store: Store, goalId: string): GoalContribution[] {
  return store.read
    .select()
    .from(goalContributions)
    .where(and(eq(goalContributions.goalId, goalId), eq(goalContributions.deleted, false)))
    .orderBy(desc(goalContributions.date))
    .all();
}

/** Sets money aside for a goal (negative = take it out). */
export function addContribution(store: Store, goalId: string, amount: number, date: ISODate, note?: string): string {
  if (!Number.isSafeInteger(amount) || amount === 0) throw new Error('Enter an amount.');
  return store.insert('goal_contributions', { goalId, amount, date, note: note?.trim() || null });
}

export function deleteContribution(store: Store, id: string): void {
  store.remove('goal_contributions', id);
}

// -- views ----------------------------------------------------------------------

export interface GoalView {
  goal: Goal;
  linked: AccountBalance[];
  /** Money set aside that is not in a linked account. */
  setAside: number;
  saved: number;
  /** Average added per month over the last three months. */
  monthlyPace: number;
  plan: GoalPlan;
}

const PACE_PERIODS = 3;

export function goalViews(store: Store, todayISO: ISODate, includeArchived = false): GoalView[] {
  const list = listGoals(store, includeArchived);
  if (!list.length) return [];
  const balances = accountBalances(store);
  const startDay = monthStartDay(store);
  const current = periodFor(todayISO, startDay);
  const window = { start: shiftPeriod(current, -PACE_PERIODS, startDay).start, end: current.start };

  const setAside = new Map<string, number>();
  const recent = new Map<string, number>();
  const rows = store.read
    .select({ goalId: goalContributions.goalId, date: goalContributions.date, periodStart: goalContributions.periodStart, amount: goalContributions.amount })
    .from(goalContributions)
    .where(and(eq(goalContributions.deleted, false), inArray(goalContributions.goalId, list.map((g) => g.id))))
    .all();
  for (const r of rows) {
    setAside.set(r.goalId, (setAside.get(r.goalId) ?? 0) + r.amount);
    // A month's surplus counts for that month, whenever it was assigned.
    const when = r.periodStart ?? r.date;
    if (when >= window.start && when < window.end) recent.set(r.goalId, (recent.get(r.goalId) ?? 0) + r.amount);
  }

  return list.map((goal) => {
    const linked = balances.filter((b) => b.account.goalId === goal.id && !['credit_card', 'loan'].includes(b.account.type));
    const ids = linked.map((b) => b.account.id);
    const aside = setAside.get(goal.id) ?? 0;
    const saved = linked.reduce((s, b) => s + Math.max(0, b.value), 0) + aside;
    const added = (recent.get(goal.id) ?? 0) + netTransfersInto(store, ids, window);
    const monthlyPace = Math.max(0, Math.round(added / PACE_PERIODS));
    const plan = planGoal({
      target: goal.target,
      targetDate: goal.targetDate,
      today: todayISO,
      inflationPct: goal.inflationBp / 100,
      returnPct: goal.returnBp / 100,
      saved,
      monthlyPace,
    });
    return { goal, linked, setAside: aside, saved, monthlyPace, plan };
  });
}

/** Transfers into a set of accounts minus transfers out to other accounts, within a period. */
function netTransfersInto(store: Store, ids: string[], p: { start: ISODate; end: ISODate }): number {
  if (!ids.length) return 0;
  const inRange = and(eq(transactions.deleted, false), eq(transactions.kind, 'transfer'), gte(transactions.date, p.start), lt(transactions.date, p.end));
  const rows = store.read
    .select({ accountId: transactions.accountId, toAccountId: transactions.toAccountId, total: sql<number>`sum(${transactions.amount})` })
    .from(transactions)
    .where(and(inRange, or(inArray(transactions.accountId, ids), inArray(transactions.toAccountId, ids))))
    .groupBy(transactions.accountId, transactions.toAccountId)
    .all();
  let net = 0;
  for (const r of rows) {
    const fromIn = ids.includes(r.accountId);
    const toIn = !!r.toAccountId && ids.includes(r.toAccountId);
    if (toIn && !fromIn) net += r.total;
    else if (fromIn && !toIn) net -= r.total;
  }
  return net;
}

/** Suggested target date `years` from today. */
export function targetDateIn(todayISO: ISODate, years: number): ISODate {
  return addMonths(todayISO, Math.max(1, Math.round(years * 12)));
}

/** Average monthly spending over the last three complete months, for goal suggestions. */
export function averageMonthlyExpense(store: Store, todayISO: ISODate): number {
  const startDay = monthStartDay(store);
  const current = periodFor(todayISO, startDay);
  const totals = [1, 2, 3].map((n) => periodTotals(store, shiftPeriod(current, -n, startDay)).expense).filter((v) => v > 0);
  if (!totals.length) return 0;
  return Math.round(totals.reduce((a, b) => a + b, 0) / totals.length);
}

// -- month-end surplus -------------------------------------------------------------

export interface Surplus {
  period: Period;
  /** Income − spending in that month. */
  saved: number;
  assigned: number;
  unassigned: number;
}

/** What last month left over, and how much of it is already put towards goals. */
export function lastMonthSurplus(store: Store, todayISO: ISODate): Surplus {
  const startDay = monthStartDay(store);
  const period = shiftPeriod(periodFor(todayISO, startDay), -1, startDay);
  const saved = periodTotals(store, period).net;
  const assigned =
    store.read
      .select({ total: sql<number>`coalesce(sum(${goalContributions.amount}), 0)` })
      .from(goalContributions)
      .where(and(eq(goalContributions.deleted, false), eq(goalContributions.periodStart, period.start)))
      .get()?.total ?? 0;
  return { period, saved, assigned, unassigned: Math.max(0, saved - assigned) };
}

/** Splits an amount across goals by what each still needs per month (achieved goals get nothing). */
export function suggestSurplusSplit(views: GoalView[], amount: number): { id: string; amount: number }[] {
  const open = views.filter((v) => v.plan.status !== 'achieved' && !v.goal.archived);
  return splitAcrossGoals(amount, open.map((v) => ({ id: v.goal.id, monthlyNeeded: v.plan.monthlyNeeded })));
}

/**
 * Puts part of a month's surplus towards goals. One row per goal and month
 * (`gc-<goal>-<period start>`), added to what was assigned before.
 */
export function assignSurplus(store: Store, period: Period, todayISO: ISODate, parts: { id: string; amount: number }[]): void {
  store.batch(() => {
    for (const p of parts) {
      if (!Number.isSafeInteger(p.amount) || p.amount <= 0) continue;
      const id = `gc-${p.id}-${period.start}`;
      const prev = store.read.select().from(goalContributions).where(eq(goalContributions.id, id)).get();
      const base = prev && !prev.deleted ? prev.amount : 0;
      store.insert('goal_contributions', {
        id,
        goalId: p.id,
        amount: base + p.amount,
        date: todayISO,
        periodStart: period.start,
        note: `Saved in ${period.label}`,
      });
    }
  });
}
