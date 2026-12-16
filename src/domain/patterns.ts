import { addDays, daysBetween, formatDate, fromISODate, type ISODate } from './dates';
import type { Insight } from './insights';
import { formatINR, type Paise } from './money';
import { monthlyMultiplier, type Frequency } from './recurring';

/**
 * Spending patterns over the last few months, for the insights feed:
 * weekend vs weekday, merchant concentration, lifestyle creep and subscriptions.
 * Pure functions over rows the repos collect.
 */

const DAYS_PER_MONTH = 365.25 / 12;
const WEEKEND_DAYS_PER_MONTH = (365.25 * 2) / 7 / 12;

/** Whole rupees: averages and monthly figures never show paise. */
export const toRupee = (p: Paise) => Math.round(p / 100) * 100;
const inr = (p: Paise) => formatINR(toRupee(p));
const pct = (x: number) => Math.round(x * 100);
/** Rounds to the nearest ₹500, at least ₹500. */
export const round500 = (p: Paise) => Math.max(500_00, Math.round(p / 500_00) * 500_00);

/** One "everyday" expense: no rent, EMIs, insurance, fees, taxes, investments or auto-posted bills. */
export interface SpendRow {
  date: ISODate;
  amount: Paise;
  merchant: string | null;
  /** Top-level category. */
  categoryId: string | null;
  categoryName: string | null;
}

// -- weekend vs weekday ----------------------------------------------------------

/** Single spends this large are one-offs (a phone, a fridge) and are left out of the weekday pattern. */
export const ONE_OFF_LIMIT: Paise = 10_000_00;

export interface WeekdayPattern {
  /** Average spend per calendar day, Monday first. */
  byDay: Paise[];
  weekendPerDay: Paise;
  weekdayPerDay: Paise;
  weekendDays: number;
  weekdayDays: number;
  /** What weekends cost a month above the weekday rate (0 when they cost less). */
  extraPerMonth: Paise;
  /** Categories behind the difference, biggest first. */
  drivers: { name: string; extraPerMonth: Paise }[];
}

/** Monday = 0 … Sunday = 6. */
const weekday = (d: ISODate) => (fromISODate(d).getDay() + 6) % 7;
const isWeekend = (dow: number) => dow >= 5;

/** Daily spending by day of the week in [from, to). Null for less than four weeks. */
export function weekdayPattern(rows: SpendRow[], from: ISODate, to: ISODate): WeekdayPattern | null {
  const days = daysBetween(from, to);
  if (days < 28) return null;
  const count = new Array(7).fill(0);
  for (let i = 0; i < days; i++) count[weekday(addDays(from, i))] += 1;
  const total = new Array(7).fill(0);
  const byCat = new Map<string, { name: string; weekend: number; weekday: number }>();
  for (const r of rows) {
    if (r.date < from || r.date >= to || r.amount >= ONE_OFF_LIMIT) continue;
    const dow = weekday(r.date);
    total[dow] += r.amount;
    const key = r.categoryId ?? 'none';
    const c = byCat.get(key) ?? { name: r.categoryName ?? 'Uncategorized', weekend: 0, weekday: 0 };
    if (isWeekend(dow)) c.weekend += r.amount;
    else c.weekday += r.amount;
    byCat.set(key, c);
  }
  const weekendDays = count[5] + count[6];
  const weekdayDays = days - weekendDays;
  const weekendTotal = total[5] + total[6];
  const weekdayTotal = total.slice(0, 5).reduce((a, b) => a + b, 0);
  const weekendPerDay = toRupee(weekendTotal / weekendDays);
  const weekdayPerDay = toRupee(weekdayTotal / weekdayDays);
  const extra = (we: number, wd: number) => toRupee((we / weekendDays - wd / weekdayDays) * WEEKEND_DAYS_PER_MONTH);
  const drivers = [...byCat.values()]
    .map((c) => ({ name: c.name, extraPerMonth: extra(c.weekend, c.weekday) }))
    .filter((c) => c.extraPerMonth >= 300_00)
    .sort((a, b) => b.extraPerMonth - a.extraPerMonth)
    .slice(0, 2);
  return {
    byDay: total.map((t, i) => toRupee(t / count[i])),
    weekendPerDay,
    weekdayPerDay,
    weekendDays,
    weekdayDays,
    extraPerMonth: Math.max(0, extra(weekendTotal, weekdayTotal)),
    drivers,
  };
}

/** Weekends stand out: at least 1.4× the weekday rate and ₹1,500 more a month. */
export function weekendStandsOut(w: WeekdayPattern | null): w is WeekdayPattern {
  return !!w && w.weekendDays >= 8 && w.weekdayPerDay > 0 && w.weekendPerDay >= w.weekdayPerDay * 1.4 && w.extraPerMonth >= 1_500_00;
}

// -- merchant concentration --------------------------------------------------------

export interface MerchantShare {
  name: string;
  total: Paise;
  count: number;
  /** Share of all everyday spending, 0–1. */
  share: number;
  perMonth: Paise;
}

export interface Concentration {
  /** All everyday spending in the window, with or without a merchant. */
  total: Paise;
  perMonth: Paise;
  /** Up to five merchants, biggest first. */
  top: MerchantShare[];
  top3Share: number;
}

export function merchantConcentration(rows: SpendRow[], days: number): Concentration | null {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  if (total <= 0 || days <= 0) return null;
  const perMonth = (p: Paise) => toRupee((p * DAYS_PER_MONTH) / days);
  const groups = new Map<string, { name: string; total: number; count: number }>();
  for (const r of rows) {
    const name = r.merchant?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const g = groups.get(key) ?? { name, total: 0, count: 0 };
    g.total += r.amount;
    g.count += 1;
    groups.set(key, g);
  }
  const top = [...groups.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)
    .map((g) => ({ ...g, share: g.total / total, perMonth: perMonth(g.total) }));
  return { total, perMonth: perMonth(total), top, top3Share: top.slice(0, 3).reduce((s, m) => s + m.share, 0) };
}

/** The single merchant worth pointing out, if any: 15%+ of everyday spending and ₹2,000+ a month. */
export function dominantMerchant(c: Concentration | null): MerchantShare | null {
  if (!c || c.perMonth < 5_000_00) return null;
  const m = c.top[0];
  return m && m.share >= 0.15 && m.perMonth >= 2_000_00 && m.count >= 3 ? m : null;
}

// -- lifestyle creep -------------------------------------------------------------------

export interface MonthFigure {
  income: Paise;
  /** Spending without money put into investments. */
  spending: Paise;
}

export interface CreepInput {
  /** The last three complete months. */
  recent: MonthFigure[];
  /** The three months before those. */
  earlier: MonthFigure[];
  recentLabel: string;
  earlierLabel: string;
  /** Average monthly spending per category in each window. */
  categories: { name: string; recent: Paise; earlier: Paise }[];
}

export type CreepStatus = 'creep' | 'drift' | 'kept' | 'steady';

export interface Creep {
  status: CreepStatus;
  recentLabel: string;
  earlierLabel: string;
  incomeBefore: Paise;
  incomeNow: Paise;
  spendingBefore: Paise;
  spendingNow: Paise;
  incomeChange: Paise;
  spendingChange: Paise;
  /** Share of a raise that is being kept (0–1), or null without a raise. */
  keptOfRaise: number | null;
  /** Categories that grew by ₹1,000+ a month, biggest first. */
  rises: { name: string; change: Paise }[];
  /**
   * Creep: how much more to save a month so that half of the raise is kept (it can exceed the raise when
   * spending rose by more). Kept: the part of the raise not spent, to lock in with a SIP.
   */
  stepUp: Paise;
}

/** Compares average monthly income and spending between two three-month windows. */
export function lifestyleCreep(input: CreepInput): Creep | null {
  const recent = input.recent.filter((m) => m.income + m.spending > 0);
  const earlier = input.earlier.filter((m) => m.income + m.spending > 0);
  if (recent.length < 2 || earlier.length < 2) return null;
  const avg = (ms: MonthFigure[], k: keyof MonthFigure) => toRupee(ms.reduce((s, m) => s + m[k], 0) / ms.length);
  const incomeBefore = avg(earlier, 'income');
  const incomeNow = avg(recent, 'income');
  const spendingBefore = avg(earlier, 'spending');
  const spendingNow = avg(recent, 'spending');
  if (incomeBefore <= 0 || spendingBefore <= 0) return null;
  const incomeChange = incomeNow - incomeBefore;
  const spendingChange = spendingNow - spendingBefore;
  const raise = incomeChange >= incomeBefore * 0.05 && incomeChange >= 2_000_00;

  let status: CreepStatus = 'steady';
  let stepUp = 0;
  if (raise) {
    if (spendingChange >= incomeChange * 0.5) {
      status = 'creep';
      stepUp = round500(spendingChange - incomeChange / 2);
    } else {
      status = 'kept';
      stepUp = Math.max(0, Math.floor((incomeChange - Math.max(0, spendingChange)) / 500_00) * 500_00);
    }
  } else if (spendingChange >= spendingBefore * 0.1 && spendingChange >= 3_000_00) {
    status = 'drift';
  }
  const rises = input.categories
    .map((c) => ({ name: c.name, change: c.recent - c.earlier }))
    .filter((c) => c.change >= 1_000_00)
    .sort((a, b) => b.change - a.change)
    .slice(0, 3);
  return {
    status,
    recentLabel: input.recentLabel,
    earlierLabel: input.earlierLabel,
    incomeBefore,
    incomeNow,
    spendingBefore,
    spendingNow,
    incomeChange,
    spendingChange,
    keptOfRaise: raise ? Math.max(0, Math.min(1, (incomeChange - spendingChange) / incomeChange)) : null,
    rises,
    stepUp,
  };
}

// -- subscriptions ---------------------------------------------------------------------

export type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

export const CADENCE_DAYS: Record<Cadence, number> = {
  weekly: 7,
  monthly: DAYS_PER_MONTH,
  quarterly: DAYS_PER_MONTH * 3,
  half_yearly: DAYS_PER_MONTH * 6,
  yearly: 365.25,
};

export const CADENCE_LABEL: Record<Cadence, string> = {
  weekly: 'a week',
  monthly: 'a month',
  quarterly: 'a quarter',
  half_yearly: 'every 6 months',
  yearly: 'a year',
};

/** Normalized name fragment → [key, display name]. Matched against letters and digits only. */
const KNOWN_SUBSCRIPTIONS: [string, string, string][] = [
  ['netflix', 'netflix', 'Netflix'],
  ['primevideo', 'prime', 'Amazon Prime'],
  ['amazonprime', 'prime', 'Amazon Prime'],
  ['hotstar', 'hotstar', 'JioHotstar'],
  ['jiocinema', 'jiocinema', 'JioCinema'],
  ['sonyliv', 'sonyliv', 'SonyLIV'],
  ['zee5', 'zee5', 'ZEE5'],
  ['spotify', 'spotify', 'Spotify'],
  ['youtube', 'youtube', 'YouTube Premium'],
  ['gaana', 'gaana', 'Gaana'],
  ['wynk', 'wynk', 'Wynk Music'],
  ['applemusic', 'applemusic', 'Apple Music'],
  ['appletv', 'appletv', 'Apple TV+'],
  ['icloud', 'icloud', 'iCloud+'],
  ['googleone', 'googleone', 'Google One'],
  ['audible', 'audible', 'Audible'],
  ['linkedin', 'linkedin', 'LinkedIn Premium'],
  ['chatgpt', 'chatgpt', 'ChatGPT'],
  ['openai', 'chatgpt', 'ChatGPT'],
  ['swiggyone', 'swiggyone', 'Swiggy One'],
  ['zomatogold', 'zomatogold', 'Zomato Gold'],
  ['cultfit', 'cultfit', 'cult.fit'],
  ['curefit', 'cultfit', 'cult.fit'],
  ['microsoft365', 'microsoft365', 'Microsoft 365'],
  ['office365', 'microsoft365', 'Microsoft 365'],
  ['adobe', 'adobe', 'Adobe'],
  ['canva', 'canva', 'Canva'],
  ['dropbox', 'dropbox', 'Dropbox'],
];

const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A stable key for a subscription ("NETFLIX.COM", "Netflix" → "netflix"). */
export function subscriptionKey(name: string): string {
  const n = normalize(name);
  return KNOWN_SUBSCRIPTIONS.find(([frag]) => n.includes(frag))?.[1] ?? (n || 'unnamed');
}

/** True for well-known streaming, music, cloud and membership services. */
export function looksLikeSubscription(name: string | null | undefined): boolean {
  if (!name) return false;
  const n = normalize(name);
  return KNOWN_SUBSCRIPTIONS.some(([frag]) => n.includes(frag));
}

/** The service's proper name for a key from `subscriptionKey` ("netflix" → "Netflix"), if it is a known one. */
export function subscriptionName(key: string): string | null {
  return KNOWN_SUBSCRIPTIONS.find(([, k]) => k === key)?.[2] ?? null;
}

function displayName(key: string, fallback: string): string {
  return subscriptionName(key) ?? fallback;
}

export interface SubCharge {
  date: ISODate;
  amount: Paise;
  merchant: string | null;
}

export interface SubRule {
  id: string;
  name: string;
  merchant: string | null;
  amount: Paise;
  frequency: Frequency;
  interval: number;
  active: boolean;
  nextDate: ISODate;
}

export interface SubReview {
  decision: 'keep' | 'cancel';
  date: ISODate;
}

export type SubscriptionStatus = 'active' | 'stopped' | 'cancelled';

export interface Subscription {
  key: string;
  name: string;
  /** Latest charge (or the rule's amount). */
  amount: Paise;
  cadence: Cadence;
  /** True when the cadence is a guess from a single charge. */
  guessed: boolean;
  /** The cost spread over a month. */
  monthly: Paise;
  lastCharged: ISODate | null;
  nextDue: ISODate | null;
  count: number;
  /** The charge before the latest, when the price went up. */
  previousAmount: Paise | null;
  ruleId: string | null;
  status: SubscriptionStatus;
  /** When the family last said "still using it" (within six months). */
  reviewedOn: ISODate | null;
  /** Marked cancelled, then charged again. */
  chargedAfterCancel: boolean;
}

/** A "keep" decision is good for this long; after that the subscription is up for review again. */
export const REVIEW_VALID_DAYS = 180;

function cadenceOfRule(r: SubRule): Cadence {
  const days = DAYS_PER_MONTH / monthlyMultiplier(r);
  return nearestCadence(days);
}

function nearestCadence(days: number): Cadence {
  let best: Cadence = 'monthly';
  for (const c of Object.keys(CADENCE_DAYS) as Cadence[]) {
    if (Math.abs(Math.log(days / CADENCE_DAYS[c])) < Math.abs(Math.log(days / CADENCE_DAYS[best]))) best = c;
  }
  return best;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Groups subscription-like charges and recurring rules by service, works out how often each is charged,
 * what it costs a month, whether it is still running and whether the price went up.
 */
export function detectSubscriptions(input: {
  charges: SubCharge[];
  rules: SubRule[];
  reviews: Record<string, SubReview>;
  today: ISODate;
}): Subscription[] {
  const groups = new Map<string, { name: string; charges: SubCharge[]; rule: SubRule | null }>();
  const group = (key: string, name: string) => {
    const g = groups.get(key) ?? { name: displayName(key, name), charges: [], rule: null };
    groups.set(key, g);
    return g;
  };
  for (const r of input.rules) {
    const g = group(subscriptionKey(r.merchant || r.name), r.name);
    if (!g.rule || (r.active && !g.rule.active)) g.rule = r;
  }
  for (const c of input.charges) {
    if (c.date > input.today) continue;
    group(subscriptionKey(c.merchant ?? ''), c.merchant ?? 'Subscription').charges.push(c);
  }

  const out: Subscription[] = [];
  for (const [key, g] of groups) {
    const charges = g.charges.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const last = charges[charges.length - 1];
    let cadence: Cadence;
    let guessed = false;
    if (g.rule) cadence = cadenceOfRule(g.rule);
    else if (charges.length >= 2) {
      const dates = [...new Set(charges.map((c) => c.date))];
      const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
      const gap = gaps.length ? median(gaps) : 0;
      // Several charges a week is shopping or top-ups, not a subscription.
      if (gap < 5) continue;
      cadence = nearestCadence(gap);
    } else if (last) {
      if (daysBetween(last.date, input.today) > 400) continue;
      // One charge: plans of ₹999 or more are usually yearly in India; smaller ones monthly.
      cadence = last.amount >= 999_00 ? 'yearly' : 'monthly';
      guessed = true;
    } else continue;

    const amount = last?.amount ?? g.rule!.amount;
    const monthly = toRupee(g.rule && !last ? amount * monthlyMultiplier(g.rule) : (amount * DAYS_PER_MONTH) / CADENCE_DAYS[cadence]);
    const prev = charges.length >= 2 ? charges[charges.length - 2] : null;
    const review = input.reviews[key];
    const chargedAfterCancel = review?.decision === 'cancel' && !!last && last.date > review.date;
    const running =
      (g.rule?.active ?? false) || (!!last && daysBetween(last.date, input.today) <= CADENCE_DAYS[cadence] * 1.5 + 7);
    const status: SubscriptionStatus =
      review?.decision === 'cancel' && !chargedAfterCancel ? 'cancelled' : running ? 'active' : 'stopped';
    out.push({
      key,
      name: g.name,
      amount,
      cadence,
      guessed,
      monthly,
      lastCharged: last?.date ?? null,
      nextDue: g.rule?.active ? g.rule.nextDate : last ? addDays(last.date, Math.round(CADENCE_DAYS[cadence])) : null,
      count: charges.length,
      previousAmount: prev && last && last.amount - prev.amount >= 10_00 ? prev.amount : null,
      ruleId: g.rule?.id ?? null,
      status,
      reviewedOn:
        review?.decision === 'keep' && daysBetween(review.date, input.today) <= REVIEW_VALID_DAYS ? review.date : null,
      chargedAfterCancel,
    });
  }
  const rank = { active: 0, stopped: 1, cancelled: 2 } as const;
  return out.sort((a, b) => rank[a.status] - rank[b.status] || b.monthly - a.monthly);
}

export interface SubscriptionSummary {
  active: Subscription[];
  unreviewed: Subscription[];
  monthly: Paise;
  yearly: Paise;
}

export function summarizeSubscriptions(subs: Subscription[]): SubscriptionSummary {
  const active = subs.filter((s) => s.status === 'active');
  const monthly = active.reduce((s, x) => s + x.monthly, 0);
  return { active, unreviewed: active.filter((s) => !s.reviewedOn), monthly, yearly: monthly * 12 };
}

// -- insights -------------------------------------------------------------------------

export interface PatternInput {
  today: ISODate;
  weekday: WeekdayPattern | null;
  concentration: Concentration | null;
  creep: Creep | null;
  subscriptions: Subscription[];
}

const names = (xs: { name: string }[]) =>
  xs.length <= 1 ? (xs[0]?.name ?? '') : `${xs.slice(0, -1).map((x) => x.name).join(', ')} and ${xs[xs.length - 1].name}`;

/** Plain-language observations from the last few months' patterns, each with a next step. */
export function patternInsights(input: PatternInput): Insight[] {
  const out: Insight[] = [];
  const { weekday: w, creep: c } = input;

  // Weekend vs weekday.
  if (weekendStandsOut(w)) {
    const ratio = (w.weekendPerDay / w.weekdayPerDay).toFixed(1);
    out.push({
      id: 'weekend',
      tone: 'tip',
      icon: 'calendar-weekend-outline',
      title: `Weekends cost ${ratio}× a weekday`,
      body:
        `About ${inr(w.weekendPerDay)} a day on Saturdays and Sundays versus ${inr(w.weekdayPerDay)} on weekdays: ` +
        `${inr(w.extraPerMonth)} extra a month.` +
        (w.drivers.length ? ` Most of it is ${names(w.drivers)}.` : '') +
        ` Plan one treat each weekend and keep the rest to weekday levels to save about ${inr(w.extraPerMonth / 2)} a month.`,
      priority: 52,
    });
  }

  // Merchant concentration.
  const top = dominantMerchant(input.concentration);
  if (top) {
    const avgSpend = top.total / top.count;
    out.push({
      id: 'concentration',
      tone: 'info',
      icon: 'store-outline',
      title: `${top.name} takes ${pct(top.share)}% of your everyday spending`,
      body:
        `${inr(top.perMonth)} a month over ${top.count} payments in the last 3 months. ` +
        (avgSpend < 1_000_00 && top.count >= 8
          ? `Small, frequent payments add up: a third fewer would save ${inr(top.perMonth / 3)} a month.`
          : 'Compare prices elsewhere, buy in bulk or use a card with cashback there.'),
      priority: 48,
    });
  } else if (input.concentration && input.concentration.top3Share >= 0.45 && input.concentration.perMonth >= 10_000_00) {
    const t3 = input.concentration.top.slice(0, 3);
    out.push({
      id: 'concentration',
      tone: 'info',
      icon: 'store-outline',
      title: `3 places take ${pct(input.concentration.top3Share)}% of your everyday spending`,
      body: `${names(t3)}: ${inr(t3.reduce((s, m) => s + m.perMonth, 0))} a month. Small savings there go a long way.`,
      priority: 46,
    });
  }

  // Lifestyle creep.
  if (c?.status === 'creep') {
    const kept = pct(c.keptOfRaise ?? 0);
    out.push({
      id: 'creep',
      tone: 'warning',
      icon: 'trending-up',
      title: 'Spending is rising with your income',
      body:
        `Income is up ${inr(c.incomeChange)} a month (${c.recentLabel} vs ${c.earlierLabel}) and spending rose ${inr(c.spendingChange)}, ` +
        (kept > 0 ? `so only ${kept}% of the raise is being saved.` : 'so none of the raise is being saved.') +
        (c.rises.length ? ` Biggest rises: ${c.rises.map((r) => `${r.name} (+${inr(r.change)})`).join(', ')}.` : '') +
        ` To keep at least half of it, save ${inr(c.stepUp)} more a month: trim the new spending and step up your SIP by that much.`,
      priority: 72,
      target: 'recurring',
    });
  } else if (c?.status === 'drift') {
    out.push({
      id: 'creep',
      tone: 'warning',
      icon: 'trending-up',
      title: `Spending is up ${pct(c.spendingChange / c.spendingBefore)}% without a raise`,
      body:
        `${c.recentLabel} averaged ${inr(c.spendingNow)} a month versus ${inr(c.spendingBefore)} in ${c.earlierLabel}, ` +
        `while income ${c.incomeChange < -c.incomeBefore * 0.05 ? 'fell' : 'stayed about the same'}.` +
        (c.rises.length ? ` Biggest rises: ${c.rises.map((r) => `${r.name} (+${inr(r.change)})`).join(', ')}.` : '') +
        ' Budgets for these bring it back.',
      priority: 70,
      target: 'budgets',
    });
  } else if (c?.status === 'kept') {
    out.push({
      id: 'creep',
      tone: 'good',
      icon: 'hand-coin-outline',
      title: 'You kept most of your raise',
      body:
        `Income is up ${inr(c.incomeChange)} a month (${c.recentLabel} vs ${c.earlierLabel}) while spending ` +
        (c.spendingChange > 0 ? `rose only ${inr(c.spendingChange)}.` : 'did not go up.') +
        (c.stepUp > 0 ? ` Lock it in: step up a SIP by ${inr(c.stepUp)} so it doesn't get spent.` : ''),
      priority: 35,
      target: 'recurring',
    });
  }

  // Subscriptions.
  for (const s of input.subscriptions.filter((x) => x.chargedAfterCancel)) {
    out.push({
      id: `sub-recharged-${s.key}`,
      tone: 'warning',
      icon: 'credit-card-refund-outline',
      title: `${s.name} charged you after you cancelled`,
      body: `${inr(s.amount)} was paid on ${formatDate(s.lastCharged!, false)}. Check the cancellation in the app or website and ask for a refund.`,
      priority: 88,
      target: 'subscriptions',
    });
  }
  for (const s of input.subscriptions) {
    if (s.status !== 'active' || !s.previousAmount || !s.lastCharged || daysBetween(s.lastCharged, input.today) > 60) continue;
    const yearlyMore = toRupee(((s.amount - s.previousAmount) * 365.25) / CADENCE_DAYS[s.cadence]);
    out.push({
      id: `sub-price-${s.key}`,
      tone: 'tip',
      icon: 'tag-arrow-up-outline',
      title: `${s.name} went up to ${inr(s.amount)}`,
      body: `It was ${inr(s.previousAmount)}: ${inr(yearlyMore)} more a year. See whether a cheaper plan still works for you.`,
      priority: 62,
      target: 'subscriptions',
    });
  }
  const sum = summarizeSubscriptions(input.subscriptions);
  if (sum.unreviewed.length && sum.monthly >= 300_00) {
    const n = sum.active.length;
    out.push({
      id: 'subscriptions',
      tone: 'tip',
      icon: 'television-play',
      title: `${n} subscription${n > 1 ? 's' : ''} cost ${inr(sum.monthly)} a month`,
      body:
        `That is ${inr(sum.yearly)} a year: ${sum.active
          .slice(0, 4)
          .map((s) => `${s.name} ${inr(s.amount)} ${CADENCE_LABEL[s.cadence]}`)
          .join(', ')}${n > 4 ? '…' : ''}. ` +
        (sum.unreviewed.length === n
          ? 'Still using all of them? Cancel what nobody used last month and mark the rest as kept.'
          : `${sum.unreviewed.length} not checked in 6 months: still using ${sum.unreviewed.length > 1 ? 'them' : 'it'}?`),
      priority: 55 + Math.min(13, sum.unreviewed.length * 3),
      target: 'subscriptions',
    });
  }

  return out.sort((a, b) => b.priority - a.priority);
}
