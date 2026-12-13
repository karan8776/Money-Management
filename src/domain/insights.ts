import type { BudgetStatus } from './budget';
import { suggest503020 } from './budget';
import type { ISODate } from './dates';
import { formatINR, sipFutureValue, type Paise } from './money';
import { daysElapsed, periodLengthDays, type Period } from './period';

/**
 * Deterministic, on-device insights. Each rule looks at aggregated numbers
 * and returns plain-language observations with a concrete next step.
 */

export type InsightTone = 'warning' | 'tip' | 'good' | 'info';

/** The screen that acts on an insight. */
export type InsightTarget =
  | 'budgets'
  | 'assign-surplus'
  | 'goals'
  | 'recurring'
  | 'subscriptions'
  | 'uncategorized'
  | 'debts'
  | 'insurance';

export interface Insight {
  id: string;
  tone: InsightTone;
  icon: string;
  title: string;
  body: string;
  /** Higher shows first. */
  priority: number;
  /** Where to go to act on it. */
  target?: InsightTarget;
}

export interface CategoryHistory {
  id: string;
  name: string;
  /** Spent in the current period so far. */
  spent: Paise;
  /** Spent in each of the previous periods, oldest first. */
  history: Paise[];
}

export interface MerchantStat {
  name: string;
  count: number;
  total: Paise;
}

export interface InsightInput {
  today: ISODate;
  period: Period;
  income: Paise;
  expense: Paise;
  /** Previous periods' totals, oldest first (usually 3). */
  previous: { income: Paise; expense: Paise }[];
  categories: CategoryHistory[];
  merchants: MerchantStat[];
  budgets: { name: string; status: BudgetStatus }[];
  /** Bank + cash + wallet balances, or null when unknown. */
  liquidBalance: Paise | null;
  /**
   * Monthly spending an emergency fund must cover (without money put into investments).
   * Defaults to the average of `previous` expenses.
   */
  emergencyMonthlySpend?: Paise;
  uncategorizedCount: number;
  /** Expected yearly return used for "if you invested this" examples. */
  assumedReturnPct?: number;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const inr = (p: Paise) => formatINR(p);
const inrC = (p: Paise) => formatINR(p, { compact: true });

export function generateInsights(input: InsightInput): Insight[] {
  const out: Insight[] = [];
  const ret = input.assumedReturnPct ?? 12;
  const len = periodLengthDays(input.period);
  const elapsed = Math.max(1, daysElapsed(input.period, input.today));
  const fractionGone = elapsed / len;
  const prevExpenses = input.previous.map((p) => p.expense).filter((v) => v > 0);
  const avgExpense = avg(prevExpenses);

  // 1. Overall pace versus usual months.
  if (avgExpense > 0 && elapsed >= 5 && fractionGone < 1) {
    const projected = Math.round((input.expense / elapsed) * len);
    if (projected > avgExpense * 1.15) {
      out.push({
        id: 'pace-high',
        tone: 'warning',
        icon: 'speedometer',
        title: `On pace to spend ${inrC(projected)} this month`,
        body: `That is ${inr(Math.round(projected - avgExpense))} more than your recent average of ${inr(Math.round(avgExpense))}. Slowing down now keeps the month on track.`,
        priority: 90,
      });
    } else if (projected < avgExpense * 0.9) {
      out.push({
        id: 'pace-low',
        tone: 'good',
        icon: 'thumb-up-outline',
        title: 'Spending is below your usual pace',
        body: `Projected ${inrC(projected)} versus your ${inrC(Math.round(avgExpense))} average. Consider moving the difference to savings at month end.`,
        priority: 40,
      });
    }
  }

  // 2. Categories well above their own average.
  const spikes = input.categories
    .map((c) => {
      const usual = avg(c.history.filter((v) => v > 0));
      return { c, usual, diff: c.spent - usual };
    })
    .filter(({ c, usual, diff }) => usual > 0 && c.spent > usual * 1.3 && diff >= 1000_00)
    .sort((a, b) => b.diff - a.diff)
    .slice(0, 3);
  for (const { c, usual, diff } of spikes) {
    const pct = Math.round((diff / usual) * 100);
    out.push({
      id: `spike-${c.id}`,
      tone: 'warning',
      icon: 'trending-up',
      title: `${c.name} is up ${pct}% this month`,
      body: `${inr(c.spent)} so far versus about ${inr(Math.round(usual))} usually (${inr(Math.round(diff))} more).`,
      priority: 80 + Math.min(9, Math.round(pct / 20)),
    });
  }

  // 3. Savings rate.
  if (input.income > 0) {
    const saved = input.income - input.expense;
    const rate = Math.round((saved / input.income) * 100);
    if (saved < 0) {
      out.push({
        id: 'savings-negative',
        tone: 'warning',
        icon: 'alert-circle-outline',
        title: 'Spending more than you earned this month',
        body: `Expenses exceed income by ${inr(-saved)}. Review the biggest categories below and pause non-essential spends.`,
        priority: 95,
        target: 'budgets',
      });
    } else if (rate >= 30) {
      out.push({
        id: 'savings-great',
        tone: 'good',
        icon: 'piggy-bank-outline',
        title: `Great: you're saving ${rate}% of income`,
        body: `${inr(saved)} saved so far. Invest it with purpose: emergency fund first, then goal-based SIPs.`,
        priority: 50,
      });
    } else if (rate < 20 && fractionGone >= 0.5) {
      const target = suggest503020(input.income).savings;
      out.push({
        id: 'savings-low',
        tone: 'tip',
        icon: 'piggy-bank-outline',
        title: `Savings rate is ${rate}%: aim for 20%`,
        body: `With ${inr(input.income)} income, 20% means keeping ${inr(target)}. Automate it: start a SIP right after salary day so saving happens first.`,
        priority: 70,
        target: 'recurring',
      });
    }
  }

  // 4. Frequent small spends (the "latte factor").
  const frequent = input.merchants
    .filter((m) => m.count >= 5 && m.total / m.count < 800_00)
    .sort((a, b) => b.total - a.total)
    .slice(0, 2);
  for (const m of frequent) {
    const half = Math.round(m.total / 2);
    const fv = sipFutureValue(half, ret, 10);
    out.push({
      id: `frequent-${m.name.toLowerCase()}`,
      tone: 'tip',
      icon: 'repeat',
      title: `${m.count} spends at ${m.name} this month`,
      body: `They add up to ${inr(m.total)}. Halving it and investing ${inr(half)}/month could grow to about ${inrC(fv)} in 10 years at ${ret}% a year.`,
      priority: 60,
    });
  }

  // 5. Emergency fund coverage.
  const monthlyNeed = input.emergencyMonthlySpend ?? avgExpense;
  if (input.liquidBalance !== null && monthlyNeed > 0) {
    const months = input.liquidBalance / monthlyNeed;
    const target = Math.round(monthlyNeed * 6);
    if (months < 3) {
      out.push({
        id: 'emergency-low',
        tone: 'warning',
        icon: 'lifebuoy',
        title: `Emergency cash covers ${months.toFixed(1)} months`,
        body: `Build up to 6 months of expenses (${inrC(target)}) in a savings account or liquid fund before investing for long-term goals.`,
        priority: 75,
        target: 'goals',
      });
    } else if (months >= 6) {
      out.push({
        id: 'emergency-ok',
        tone: 'good',
        icon: 'shield-check-outline',
        title: `Emergency fund: ${months.toFixed(1)} months covered`,
        body:
          months > 12
            ? `You hold more than a year of expenses as cash. Money beyond ${inrC(target)} could work harder in goal-based investments.`
            : 'Your safety net is in place. Surplus can go to goal-based investments.',
        priority: months > 12 ? 55 : 30,
      });
    }
  }

  // 6. Budgets in trouble.
  const exceeded = input.budgets.filter((b) => b.status.pace === 'exceeded');
  const tooFast = input.budgets.filter((b) => b.status.pace === 'too_fast');
  if (exceeded.length) {
    out.push({
      id: 'budgets-exceeded',
      tone: 'warning',
      icon: 'wallet-outline',
      title: `${exceeded.length} budget${exceeded.length > 1 ? 's' : ''} over the limit`,
      body: exceeded.map((b) => `${b.name} (${b.status.usedPct}%)`).join(', '),
      priority: 85,
      target: 'budgets',
    });
  }
  if (tooFast.length) {
    out.push({
      id: 'budgets-fast',
      tone: 'tip',
      icon: 'timer-sand',
      title: `${tooFast.length} budget${tooFast.length > 1 ? 's' : ''} running fast`,
      body: tooFast
        .map((b) => `${b.name}: keep to ${inr(b.status.dailyAllowance)}/day`)
        .join(' · '),
      priority: 65,
      target: 'budgets',
    });
  }
  if (input.budgets.length === 0 && input.income > 0) {
    const s = suggest503020(input.income);
    out.push({
      id: 'budgets-none',
      tone: 'tip',
      icon: 'chart-donut',
      title: 'Set budgets with the 50/30/20 rule',
      body: `For ${inr(input.income)} income: needs ${inrC(s.needs)}, wants ${inrC(s.wants)}, savings ${inrC(s.savings)}.`,
      priority: 45,
      target: 'budgets',
    });
  }

  // 7. Housekeeping.
  if (input.uncategorizedCount > 0) {
    out.push({
      id: 'uncategorized',
      tone: 'info',
      icon: 'tag-outline',
      title: `${input.uncategorizedCount} transaction${input.uncategorizedCount > 1 ? 's' : ''} without a category`,
      body: 'Categorize them so the insights stay accurate.',
      priority: 20,
      target: 'uncategorized',
    });
  }

  return out.sort((a, b) => b.priority - a.priority);
}
