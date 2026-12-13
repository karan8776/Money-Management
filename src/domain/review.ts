import type { InsightTarget } from './insights';
import { formatINR, type Paise } from './money';
import {
  dominantMerchant,
  round500,
  summarizeSubscriptions,
  toRupee,
  weekendStandsOut,
  type Concentration,
  type Creep,
  type Subscription,
  type WeekdayPattern,
} from './patterns';

/**
 * Month in review: how the last complete month went, and the three most useful
 * things to do this month. Deterministic rules over numbers the repos collect.
 */

const inr = (p: Paise) => formatINR(toRupee(p));

export interface ReviewCategory {
  id: string | null;
  name: string;
  group: 'needs' | 'wants' | 'savings' | null;
  total: Paise;
  /** Average of the three months before, counting only months with spending. */
  usual: Paise;
  hasBudget: boolean;
}

export interface ReviewInput {
  label: string;
  income: Paise;
  expense: Paise;
  previous: { label: string; income: Paise; expense: Paise } | null;
  categories: ReviewCategory[];
  /** The merchant paid most often. */
  topMerchant: { name: string; count: number; total: Paise } | null;
  /** Budgets as they ended the month; `category` false for the overall limit. */
  budgets: { name: string; limit: Paise; spent: Paise; category: boolean }[];
  /** Last month's income − spending not yet put towards goals. */
  unassignedSurplus: Paise;
  goalsCount: number;
  uncategorized: number;
  weekday: WeekdayPattern | null;
  concentration: Concentration | null;
  creep: Creep | null;
  subscriptions: Subscription[];
}

export interface ReviewAction {
  id: string;
  icon: string;
  text: string;
  target?: InsightTarget;
  priority: number;
}

export interface MonthReview {
  label: string;
  income: Paise;
  expense: Paise;
  saved: Paise;
  /** Whole percent; null without income. */
  savingsRate: number | null;
  previousRate: number | null;
  highlights: { icon: string; text: string; tone: 'good' | 'warning' | 'info' }[];
  /** Up to three, most useful first. */
  actions: ReviewAction[];
}

const rate = (income: Paise, expense: Paise) => (income > 0 ? Math.round(((income - expense) / income) * 100) : null);

export function monthReview(input: ReviewInput): MonthReview | null {
  if (input.income + input.expense <= 0) return null;
  const saved = input.income - input.expense;
  const savingsRate = rate(input.income, input.expense);
  const prev = input.previous && input.previous.income + input.previous.expense > 0 ? input.previous : null;
  const previousRate = prev ? rate(prev.income, prev.expense) : null;
  const highlights: MonthReview['highlights'] = [];

  // Highlights.
  if (input.income > 0) {
    if (saved >= 0) {
      highlights.push({
        icon: 'piggy-bank-outline',
        tone: (savingsRate ?? 0) >= 20 ? 'good' : 'info',
        text: `Kept ${inr(saved)}, ${savingsRate}% of income${previousRate !== null ? ` (${previousRate}% in ${prev!.label})` : ''}.`,
      });
    } else {
      highlights.push({ icon: 'alert-circle-outline', tone: 'warning', text: `Spent ${inr(-saved)} more than you earned.` });
    }
  }
  if (prev && prev.expense > 0) {
    const diff = input.expense - prev.expense;
    if (Math.abs(diff) >= 500_00) {
      highlights.push({
        icon: diff > 0 ? 'arrow-up-bold-outline' : 'arrow-down-bold-outline',
        tone: diff > 0 ? 'warning' : 'good',
        text: `Spent ${inr(input.expense)}: ${inr(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${prev.label}.`,
      });
    }
  }
  const spending = input.categories.filter((c) => c.total > 0 && c.group !== 'savings');
  const biggest = [...spending].sort((a, b) => b.total - a.total)[0];
  if (biggest) highlights.push({ icon: 'chart-donut', tone: 'info', text: `Biggest spend: ${biggest.name} (${inr(biggest.total)}).` });
  const changes = spending.filter((c) => c.usual > 0).map((c) => ({ c, diff: c.total - c.usual }));
  const up = changes.filter((x) => x.diff >= 1_000_00).sort((a, b) => b.diff - a.diff)[0];
  const down = changes.filter((x) => x.diff <= -1_000_00).sort((a, b) => a.diff - b.diff)[0];
  if (up) highlights.push({ icon: 'trending-up', tone: 'warning', text: `${up.c.name} was ${inr(up.diff)} above usual.` });
  if (down) highlights.push({ icon: 'trending-down', tone: 'good', text: `${down.c.name} was ${inr(-down.diff)} below usual.` });
  if (input.budgets.length) {
    const over = input.budgets.filter((b) => b.spent > b.limit);
    highlights.push({
      icon: 'wallet-outline',
      tone: over.length ? 'warning' : 'good',
      text: over.length
        ? `${input.budgets.length - over.length} of ${input.budgets.length} budgets kept; over: ${over.map((b) => b.name).join(', ')}.`
        : `All ${input.budgets.length} budget${input.budgets.length > 1 ? 's' : ''} kept.`,
    });
  }
  if (input.topMerchant && input.topMerchant.count >= 4) {
    highlights.push({
      icon: 'store-outline',
      tone: 'info',
      text: `${input.topMerchant.count} payments at ${input.topMerchant.name} (${inr(input.topMerchant.total)}).`,
    });
  }

  return { label: input.label, income: input.income, expense: input.expense, saved, savingsRate, previousRate, highlights, actions: reviewActions(input) };
}

/** Candidate actions, scored; the best three with no more than two pointing at the same screen. */
export function reviewActions(input: ReviewInput): ReviewAction[] {
  const out: ReviewAction[] = [];
  const saved = input.income - input.expense;

  if (input.income > 0 && saved < 0) {
    out.push({
      id: 'overspent',
      icon: 'alert-circle-outline',
      text: `Spending was ${inr(-saved)} more than income in ${input.label}. Pick the two biggest wants and set budgets for them.`,
      target: 'budgets',
      priority: 100,
    });
  }

  for (const s of input.subscriptions.filter((x) => x.chargedAfterCancel).slice(0, 1)) {
    out.push({
      id: `refund-${s.key}`,
      icon: 'credit-card-refund-outline',
      text: `Ask ${s.name} for a refund: it charged ${inr(s.amount)} after you cancelled.`,
      target: 'subscriptions',
      priority: 95,
    });
  }

  const overBudget = input.budgets
    .filter((b) => b.category && b.spent > b.limit)
    .sort((a, b) => b.spent - b.limit - (a.spent - a.limit))[0];
  if (overBudget) {
    out.push({
      id: 'over-budget',
      icon: 'wallet-outline',
      text: `${overBudget.name} went ${inr(overBudget.spent - overBudget.limit)} over budget. Keep it to about ${inr(
        (overBudget.limit * 7) / 30.44,
      )} a week this month.`,
      target: 'budgets',
      priority: 90,
    });
  }

  if (input.unassignedSurplus >= 1_000_00) {
    out.push(
      input.goalsCount > 0
        ? {
            id: 'surplus',
            icon: 'piggy-bank-outline',
            text: `Put ${input.label}'s ${inr(input.unassignedSurplus)} surplus towards your goals before it gets spent.`,
            target: 'assign-surplus',
            priority: 85,
          }
        : {
            id: 'surplus',
            icon: 'flag-checkered',
            text: `Start a goal (an emergency fund first) and put ${input.label}'s ${inr(input.unassignedSurplus)} surplus in it.`,
            target: 'goals',
            priority: 85,
          },
    );
  }

  const spike = input.categories
    .filter((c) => c.group !== 'needs' && c.group !== 'savings' && !c.hasBudget && c.usual > 0)
    .map((c) => ({ c, diff: c.total - c.usual }))
    .filter(({ c, diff }) => diff >= 1_000_00 && c.total >= c.usual * 1.25)
    .sort((a, b) => b.diff - a.diff)[0];
  if (spike) {
    out.push({
      id: `budget-${spike.c.id ?? 'none'}`,
      icon: 'chart-donut',
      text: `Set a ${inr(round500(spike.c.usual))} budget for ${spike.c.name}: it was ${inr(spike.c.total)} in ${input.label}, about ${inr(
        spike.c.usual,
      )} usually.`,
      target: 'budgets',
      priority: 80,
    });
  }

  const subs = summarizeSubscriptions(input.subscriptions);
  if (subs.unreviewed.length && subs.monthly >= 300_00) {
    out.push({
      id: 'subscriptions',
      icon: 'television-play',
      text: `Check your ${subs.active.length} subscription${subs.active.length > 1 ? 's' : ''} (${inr(subs.monthly)} a month) and cancel what you don't use.`,
      target: 'subscriptions',
      priority: 75,
    });
  }

  const c = input.creep;
  if (c?.status === 'creep') {
    out.push({
      id: 'creep',
      icon: 'trending-up',
      text: `Save ${inr(c.stepUp)} more a month so at least half of your raise is kept: trim the new spending and step up your SIP.`,
      target: 'recurring',
      priority: 72,
    });
  } else if (c?.status === 'drift') {
    out.push({
      id: 'creep',
      icon: 'trending-up',
      text: `Spending is up ${inr(c.spendingChange)} a month since ${c.earlierLabel}${
        c.rises.length ? `: set budgets for ${c.rises.slice(0, 2).map((r) => r.name).join(' and ')}` : ''
      }.`,
      target: 'budgets',
      priority: 68,
    });
  }

  const savingsRate = rate(input.income, input.expense);
  if (savingsRate !== null && savingsRate >= 0 && savingsRate < 20) {
    const gap = Math.round(input.income * 0.2) - saved;
    out.push({
      id: 'savings-rate',
      icon: 'piggy-bank-outline',
      text: `Save ${inr(round500(gap))} more a month to reach a 20% savings rate: set up a SIP or RD on salary day.`,
      target: 'recurring',
      priority: 70,
    });
  }

  const w = input.weekday;
  if (weekendStandsOut(w)) {
    out.push({
      id: 'weekend',
      icon: 'calendar-weekend-outline',
      text: `Plan weekends: ${inr(w.weekendPerDay)} a day versus ${inr(w.weekdayPerDay)} on weekdays. Halving the gap saves ${inr(w.extraPerMonth / 2)} a month.`,
      priority: 60,
    });
  }

  const m = dominantMerchant(input.concentration);
  if (m) {
    out.push({
      id: 'merchant',
      icon: 'store-outline',
      text: `Cut back at ${m.name}: a third less saves ${inr(m.perMonth / 3)} a month.`,
      priority: 55,
    });
  }

  if (c?.status === 'kept' && c.stepUp > 0) {
    out.push({
      id: 'creep',
      icon: 'hand-coin-outline',
      text: `Lock in your raise: step up a SIP by ${inr(c.stepUp)} a month.`,
      target: 'recurring',
      priority: 50,
    });
  }

  if (!input.budgets.length && input.income > 0) {
    out.push({
      id: 'no-budgets',
      icon: 'chart-donut',
      text: 'Set a monthly budget: the Budgets tab suggests limits from your own averages.',
      target: 'budgets',
      priority: 45,
    });
  }
  if (!input.goalsCount && input.unassignedSurplus < 1_000_00) {
    out.push({ id: 'no-goals', icon: 'flag-checkered', text: 'Create an emergency fund goal: 6 months of spending.', target: 'goals', priority: 40 });
  }
  if (input.uncategorized > 0) {
    out.push({
      id: 'uncategorized',
      icon: 'tag-outline',
      text: `Categorize ${input.uncategorized} transaction${input.uncategorized > 1 ? 's' : ''} from ${input.label} so the numbers stay right.`,
      target: 'uncategorized',
      priority: 30,
    });
  }

  const picked: ReviewAction[] = [];
  const perTarget = new Map<string, number>();
  for (const a of out.sort((x, y) => y.priority - x.priority)) {
    if (picked.some((p) => p.id === a.id)) continue;
    const key = a.target ?? a.id;
    if ((perTarget.get(key) ?? 0) >= 2) continue;
    perTarget.set(key, (perTarget.get(key) ?? 0) + 1);
    picked.push(a);
    if (picked.length === 3) break;
  }
  return picked;
}
