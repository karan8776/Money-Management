import type { ISODate } from './dates';
import type { Paise } from './money';
import { daysElapsed, periodLengthDays, type Period } from './period';

export type BudgetPace = 'no_budget' | 'under' | 'on_track' | 'too_fast' | 'exceeded';

export interface BudgetStatus {
  limit: Paise;
  spent: Paise;
  remaining: Paise;
  /** spent / limit as a whole percent (can exceed 100). */
  usedPct: number;
  /** Share of the period already gone, whole percent. */
  timePct: number;
  /** Spending at the current daily rate projected to the end of the period. */
  projected: Paise;
  /** How much can still be spent per remaining day to stay within the limit. */
  dailyAllowance: Paise;
  pace: BudgetPace;
}

/**
 * Compares spending so far against how far we are into the period.
 * "too_fast" means the projection overshoots the limit by more than 10 %.
 */
export function budgetStatus(limit: Paise, spent: Paise, period: Period, today: ISODate): BudgetStatus {
  const len = periodLengthDays(period);
  const elapsed = Math.max(1, daysElapsed(period, today));
  const remainingDays = Math.max(0, len - elapsed);
  const projected = Math.round((spent / elapsed) * len);
  const remaining = limit - spent;
  const usedPct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
  const timePct = Math.round((elapsed / len) * 100);
  // Whole rupees per day; nobody plans spending in paise.
  const dailyAllowance =
    remainingDays > 0 ? Math.max(0, Math.floor(remaining / remainingDays / 100) * 100) : Math.max(0, remaining);

  let pace: BudgetPace;
  if (limit <= 0) pace = 'no_budget';
  else if (spent > limit) pace = 'exceeded';
  else if (projected > limit * 1.1 && usedPct > timePct) pace = 'too_fast';
  else if (usedPct < timePct * 0.8) pace = 'under';
  else pace = 'on_track';

  return { limit, spent, remaining, usedPct, timePct, projected, dailyAllowance, pace };
}

export type SpendGroup = 'needs' | 'wants' | 'savings';

/** The 50/30/20 rule: needs / wants / savings & investments, from monthly take-home income. */
export function suggest503020(monthlyIncome: Paise): Record<SpendGroup, Paise> {
  return {
    needs: Math.round(monthlyIncome * 0.5),
    wants: Math.round(monthlyIncome * 0.3),
    savings: Math.round(monthlyIncome * 0.2),
  };
}

/** Suggests a monthly limit from history: the recent average rounded up to the next ₹500. */
export function suggestLimitFromHistory(monthlyTotals: Paise[]): Paise {
  const nonZero = monthlyTotals.filter((v) => v > 0);
  if (nonZero.length === 0) return 0;
  const avg = nonZero.reduce((a, b) => a + b, 0) / nonZero.length;
  const step = 500_00;
  return Math.ceil(avg / step) * step;
}
