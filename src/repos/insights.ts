import { and, eq, gte, like, lt } from 'drizzle-orm';

import { familySettings, transactions, type Category } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, type ISODate } from '@/domain/dates';
import type { Insight } from '@/domain/insights';
import {
  detectSubscriptions,
  lifestyleCreep,
  looksLikeSubscription,
  merchantConcentration,
  patternInsights,
  weekdayPattern,
  type Concentration,
  type Creep,
  type SpendRow,
  type SubReview,
  toRupee,
  type Subscription,
  type WeekdayPattern,
} from '@/domain/patterns';
import { periodFor, shiftPeriod, type Period } from '@/domain/period';
import { recurringInsight } from '@/domain/recurring-detect';
import { monthReview, type MonthReview } from '@/domain/review';

import { budgetViews, listBudgets } from './budgets';
import { lastMonthSurplus, listGoals } from './goals';
import { listRecurring } from './recurring';
import { recurringSuggestions, type Suggestion } from './recurring-detect';
import { categoryHistory, categoryTotals, merchantTotals, periodTotals, uncategorizedCount } from './reports';
import { listCategories, monthStartDay } from './setup';

/** Days of history behind the weekday and merchant patterns. */
export const PATTERN_DAYS = 90;

/**
 * Regular commitments, left out of "everyday" spending: they are paid on a fixed day
 * and say nothing about habits.
 */
export const FIXED_CATEGORIES = new Set([
  'cat-rent',
  'cat-emi',
  'cat-insurance',
  'cat-education',
  'cat-taxes',
  'cat-parents',
  'cat-utilities',
  'cat-telecom',
  'cat-help',
]);
const SUBSCRIPTIONS_CATEGORY = 'cat-subscriptions';
const REVIEW_PREFIX = 'subReview-';

export function topLevel(cats: Map<string, Category>, id: string | null): Category | undefined {
  let c = id ? cats.get(id) : undefined;
  if (c?.parentId && cats.get(c.parentId)) c = cats.get(c.parentId);
  return c;
}

function expensesBetween(store: Store, from: ISODate, to: ISODate) {
  return store.read
    .select({
      date: transactions.date,
      amount: transactions.amount,
      merchant: transactions.merchant,
      categoryId: transactions.categoryId,
      source: transactions.source,
    })
    .from(transactions)
    .where(and(eq(transactions.deleted, false), eq(transactions.kind, 'expense'), gte(transactions.date, from), lt(transactions.date, to)))
    .all();
}

/** Day-to-day spending in [from, to): no fixed bills, investments or auto-posted recurring items. */
export function everydaySpending(store: Store, from: ISODate, to: ISODate): SpendRow[] {
  const cats = new Map(listCategories(store).map((c) => [c.id, c]));
  const out: SpendRow[] = [];
  for (const r of expensesBetween(store, from, to)) {
    if (r.source === 'recurring') continue;
    const own = r.categoryId ? cats.get(r.categoryId) : undefined;
    const top = topLevel(cats, r.categoryId);
    if (top && (FIXED_CATEGORIES.has(top.id) || top.group === 'savings')) continue;
    if (own?.group === 'savings') continue;
    out.push({ date: r.date, amount: r.amount, merchant: r.merchant, categoryId: top?.id ?? null, categoryName: top?.name ?? null });
  }
  return out;
}

// -- subscriptions ------------------------------------------------------------------

export function subscriptionReviews(store: Store): Record<string, SubReview> {
  const rows = store.read
    .select({ id: familySettings.id, value: familySettings.value })
    .from(familySettings)
    .where(and(eq(familySettings.deleted, false), like(familySettings.id, `${REVIEW_PREFIX}%`)))
    .all();
  const out: Record<string, SubReview> = {};
  for (const r of rows) {
    try {
      const v = JSON.parse(r.value) as SubReview;
      if (v && (v.decision === 'keep' || v.decision === 'cancel') && typeof v.date === 'string') out[r.id.slice(REVIEW_PREFIX.length)] = v;
    } catch {
      // Ignore a malformed value.
    }
  }
  return out;
}

export function subscriptions(store: Store, todayISO: ISODate): Subscription[] {
  const cats = new Map(listCategories(store).map((c) => [c.id, c]));
  const isSubCategory = (id: string | null) => topLevel(cats, id)?.id === SUBSCRIPTIONS_CATEGORY;
  const charges = expensesBetween(store, addDays(todayISO, -400), addDays(todayISO, 1))
    .filter((r) => isSubCategory(r.categoryId) || looksLikeSubscription(r.merchant))
    .map((r) => ({ date: r.date, amount: r.amount, merchant: r.merchant }));
  const rules = listRecurring(store)
    .filter((r) => r.kind === 'expense' && (isSubCategory(r.categoryId) || looksLikeSubscription(r.merchant || r.name)))
    .map((r) => ({
      id: r.id,
      name: r.name,
      merchant: r.merchant,
      amount: r.amount,
      frequency: r.frequency,
      interval: r.interval,
      active: r.active && (!r.endDate || r.endDate >= todayISO),
      nextDate: r.nextDate,
    }));
  return detectSubscriptions({ charges, rules, reviews: subscriptionReviews(store), today: todayISO });
}

/**
 * Records "still using it" or "cancelled" for a subscription (synced, one setting per service).
 * Cancelling also stops its recurring rule, if it has one.
 */
export function reviewSubscription(store: Store, sub: Pick<Subscription, 'key' | 'ruleId'>, decision: SubReview['decision'], todayISO: ISODate): void {
  store.batch(() => {
    store.setFamilySetting(`${REVIEW_PREFIX}${sub.key}`, { decision, date: todayISO } satisfies SubReview);
    if (decision === 'cancel' && sub.ruleId) store.update('recurring_rules', sub.ruleId, { active: false });
  });
}

/** Forgets a decision, so the subscription is up for review again. Undoing a cancel restarts its recurring rule. */
export function clearSubscriptionReview(store: Store, sub: Pick<Subscription, 'key' | 'ruleId' | 'status'>): void {
  store.batch(() => {
    store.remove('family_settings', `${REVIEW_PREFIX}${sub.key}`);
    if (sub.status === 'cancelled' && sub.ruleId) store.update('recurring_rules', sub.ruleId, { active: true });
  });
}

// -- patterns ----------------------------------------------------------------------

const shortRange = (ps: Period[]) => `${ps[0].label.split(' ')[0]}–${ps[ps.length - 1].label.split(' ')[0]}`;

function monthFigure(store: Store, p: Period) {
  const t = periodTotals(store, p);
  const cats = categoryTotals(store, p);
  const savings = cats.filter((c) => c.group === 'savings').reduce((s, c) => s + c.total, 0);
  return { income: t.income, spending: t.expense - savings, cats: cats.filter((c) => c.group !== 'savings') };
}

/** Average monthly income and spending, last three complete months against the three before. */
export function creepFor(store: Store, todayISO: ISODate): Creep | null {
  const startDay = monthStartDay(store);
  const current = periodFor(todayISO, startDay);
  const recentP = [3, 2, 1].map((n) => shiftPeriod(current, -n, startDay));
  const earlierP = [6, 5, 4].map((n) => shiftPeriod(current, -n, startDay));
  const recent = recentP.map((p) => monthFigure(store, p));
  const earlier = earlierP.map((p) => monthFigure(store, p));
  const withData = (ms: typeof recent) => ms.filter((m) => m.income + m.spending > 0);
  const avgByCat = (ms: typeof recent) => {
    const used = withData(ms);
    const sums = new Map<string, { name: string; total: number }>();
    for (const m of used)
      for (const c of m.cats) {
        const key = c.categoryId ?? 'none';
        const s = sums.get(key) ?? { name: c.name, total: 0 };
        s.total += c.total;
        sums.set(key, s);
      }
    return new Map([...sums].map(([k, v]) => [k, { name: v.name, avg: used.length ? toRupee(v.total / used.length) : 0 }]));
  };
  const r = avgByCat(recent);
  const e = avgByCat(earlier);
  const keys = new Set([...r.keys(), ...e.keys()]);
  return lifestyleCreep({
    recent,
    earlier,
    recentLabel: shortRange(recentP),
    earlierLabel: shortRange(earlierP),
    categories: [...keys].map((k) => ({ name: (r.get(k) ?? e.get(k))!.name, recent: r.get(k)?.avg ?? 0, earlier: e.get(k)?.avg ?? 0 })),
  });
}

export interface Patterns {
  from: ISODate;
  to: ISODate;
  weekday: WeekdayPattern | null;
  concentration: Concentration | null;
  creep: Creep | null;
  subscriptions: Subscription[];
  /** Regular payments with no recurring bill yet. */
  untrackedRecurring: Suggestion[];
  insights: Insight[];
}

/** Weekend vs weekday, merchants, lifestyle creep, subscriptions and untracked bills, as of today. */
export function patterns(store: Store, todayISO: ISODate): Patterns {
  const from = addDays(todayISO, -PATTERN_DAYS);
  const rows = everydaySpending(store, from, todayISO);
  // Need at least a month of history before talking about habits.
  const first = rows.reduce<ISODate | null>((m, r) => (m === null || r.date < m ? r.date : m), null);
  const start = first && first > from ? first : from;
  const weekday = weekdayPattern(rows, start, todayISO);
  const concentration = weekday ? merchantConcentration(rows, PATTERN_DAYS) : null;
  const creep = creepFor(store, todayISO);
  const subs = subscriptions(store, todayISO);
  const untrackedRecurring = recurringSuggestions(store, todayISO);
  const found = recurringInsight(untrackedRecurring);
  return {
    from,
    to: todayISO,
    weekday,
    concentration,
    creep,
    subscriptions: subs,
    untrackedRecurring,
    insights: [...patternInsights({ today: todayISO, weekday, concentration, creep, subscriptions: subs }), ...(found ? [found] : [])].sort(
      (a, b) => b.priority - a.priority,
    ),
  };
}

// -- month in review -------------------------------------------------------------------

export interface InsightsFeed extends Patterns {
  reviewPeriod: Period;
  review: MonthReview | null;
}

export function insightsFeed(store: Store, todayISO: ISODate): InsightsFeed {
  const p = patterns(store, todayISO);
  const startDay = monthStartDay(store);
  const period = shiftPeriod(periodFor(todayISO, startDay), -1, startDay);
  const before = shiftPeriod(period, -1, startDay);
  const totals = periodTotals(store, period);
  const prevTotals = periodTotals(store, before);
  const history = categoryHistory(store, [3, 2, 1].map((n) => shiftPeriod(period, -n, startDay)));
  const budgeted = new Set(listBudgets(store).map((b) => b.categoryId));
  const usual = (id: string | null) => {
    const h = (id ? history.get(id) : undefined)?.filter((v) => v > 0) ?? [];
    return h.length ? toRupee(h.reduce((a, b) => a + b, 0) / h.length) : 0;
  };
  const lastDay = addDays(period.end, -1);
  const merchants = merchantTotals(store, period, 50);
  const topMerchant = [...merchants].sort((a, b) => b.count - a.count || b.total - a.total)[0] ?? null;

  const review = monthReview({
    label: period.label,
    income: totals.income,
    expense: totals.expense,
    previous: { label: before.label, income: prevTotals.income, expense: prevTotals.expense },
    categories: categoryTotals(store, period).map((c) => ({
      id: c.categoryId,
      name: c.name,
      group: c.group as 'needs' | 'wants' | 'savings' | null,
      total: c.total,
      usual: usual(c.categoryId),
      hasBudget: budgeted.has(c.categoryId),
    })),
    topMerchant,
    budgets: budgetViews(store, period, lastDay).map((b) => ({
      name: b.name,
      limit: b.status.limit,
      spent: b.status.spent,
      category: b.budget.categoryId !== null,
    })),
    unassignedSurplus: lastMonthSurplus(store, todayISO).unassigned,
    goalsCount: listGoals(store).length,
    uncategorized: uncategorizedCount(store, period),
    weekday: p.weekday,
    concentration: p.concentration,
    creep: p.creep,
    subscriptions: p.subscriptions,
  });
  return { ...p, reviewPeriod: period, review };
}

