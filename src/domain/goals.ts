import { daysBetween, type ISODate } from './dates';
import { sipFutureValue, sipRequiredForTarget, type Paise } from './money';

/** Financial goals: inflation-adjusted targets, the monthly SIP each needs, and whether the family is on track. */

export type GoalStatus = 'achieved' | 'on_track' | 'behind' | 'not_started' | 'overdue';

export interface GoalPlanInput {
  /** Cost in today's money. */
  target: Paise;
  targetDate: ISODate;
  today: ISODate;
  inflationPct: number;
  returnPct: number;
  /** Saved so far (linked accounts + money set aside). */
  saved: Paise;
  /** Average added per month recently. */
  monthlyPace: Paise;
}

export interface GoalPlan {
  monthsLeft: number;
  /** The target in money of the target date. */
  futureTarget: Paise;
  /** Whole percent of the future target already saved (0–100). */
  progressPct: number;
  /** Monthly SIP needed from now on, on top of what is saved. */
  monthlyNeeded: Paise;
  /** What the goal reaches if the recent pace continues. */
  projected: Paise;
  /** futureTarget − projected, when positive. */
  shortfall: Paise;
  status: GoalStatus;
}

/** Whole months from `from` to `to` (0 when `to` has passed). */
export function monthsUntil(from: ISODate, to: ISODate): number {
  return Math.max(0, Math.round(daysBetween(from, to) / 30.4375));
}

export function inflate(amount: Paise, inflationPct: number, years: number): Paise {
  return Math.round(amount * Math.pow(1 + inflationPct / 100, Math.max(0, years)));
}

/** Value of a lump sum after `months` at `returnPct` a year, compounded monthly. */
export function growLumpSum(amount: Paise, returnPct: number, months: number): Paise {
  return Math.round(amount * Math.pow(1 + returnPct / 100 / 12, Math.max(0, months)));
}

export function planGoal(g: GoalPlanInput): GoalPlan {
  const monthsLeft = monthsUntil(g.today, g.targetDate);
  const years = monthsLeft / 12;
  const futureTarget = inflate(g.target, g.inflationPct, years);
  const saved = Math.max(0, g.saved);
  const savedLater = growLumpSum(saved, g.returnPct, monthsLeft);
  const gap = Math.max(0, futureTarget - savedLater);
  // Rounded up to whole rupees: nobody sets up a SIP of ₹37,926.42.
  const monthlyNeeded = gap === 0 ? 0 : Math.ceil((monthsLeft > 0 ? sipRequiredForTarget(gap, g.returnPct, years) : gap) / 100) * 100;
  const pace = Math.max(0, g.monthlyPace);
  const projected = savedLater + (pace > 0 && monthsLeft > 0 ? sipFutureValue(pace, g.returnPct, years) : 0);
  const shortfall = Math.max(0, futureTarget - projected);
  const progressPct = futureTarget > 0 ? Math.min(100, Math.floor((saved / futureTarget) * 100)) : 100;

  let status: GoalStatus;
  if (saved >= futureTarget) status = 'achieved';
  else if (monthsLeft === 0) status = 'overdue';
  else if (gap === 0 || projected >= futureTarget * 0.98) status = 'on_track';
  else if (saved === 0 && pace === 0) status = 'not_started';
  else status = 'behind';
  return { monthsLeft, futureTarget, progressPct, monthlyNeeded, projected, shortfall, status };
}

/**
 * Splits an amount across goals in proportion to what each still needs per month.
 * Goals needing nothing get nothing; if none needs anything, splits equally.
 */
export function splitAcrossGoals(amount: Paise, goals: { id: string; monthlyNeeded: Paise }[]): { id: string; amount: Paise }[] {
  if (amount <= 0 || goals.length === 0) return goals.map((g) => ({ id: g.id, amount: 0 }));
  const need = goals.reduce((s, g) => s + Math.max(0, g.monthlyNeeded), 0);
  const weights = need > 0 ? goals.map((g) => Math.max(0, g.monthlyNeeded) / need) : goals.map(() => 1 / goals.length);
  // Whole rupees; the remainder goes to the goal with the largest share.
  const parts = weights.map((w) => Math.floor((amount * w) / 100) * 100);
  const rest = amount - parts.reduce((s, p) => s + p, 0);
  const top = weights.indexOf(Math.max(...weights));
  parts[top] += rest;
  return goals.map((g, i) => ({ id: g.id, amount: parts[i] }));
}
