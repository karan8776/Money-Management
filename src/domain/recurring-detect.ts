import { addDays, addMonths, daysBetween, formatDate, fromISODate, type ISODate } from './dates';
import type { Insight } from './insights';
import { formatINR, type Paise } from './money';
import { subscriptionKey, subscriptionName } from './patterns';
import type { Frequency } from './recurring';

/**
 * Finds regular payments the family hasn't set up as recurring bills yet: rent paid by UPI,
 * Netflix on a card, an SIP transfer, the salary credit. "You pay ₹649 to Netflix every month. Track it?"
 *
 * Pure: the repo collects the rows, leaves out what existing rules already cover, and saves decisions.
 */

/** One past payment, as the detector needs it. */
export interface PastPayment {
  id: string;
  date: ISODate;
  amount: Paise;
  kind: 'expense' | 'income' | 'transfer';
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  memberId: string | null;
  merchant: string | null;
}

export type DetectedCadence = 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

interface CadenceSpec {
  days: number;
  /** How far a gap may be from `days` and still count. */
  tolerance: number;
  /** Payments needed before calling it regular. */
  minCount: number;
  frequency: Frequency;
  interval: number;
  label: string;
}

const DAYS_PER_MONTH = 365.25 / 12;

export const CADENCES: Record<DetectedCadence, CadenceSpec> = {
  weekly: { days: 7, tolerance: 1, minCount: 4, frequency: 'weekly', interval: 1, label: 'every week' },
  fortnightly: { days: 14, tolerance: 2, minCount: 3, frequency: 'weekly', interval: 2, label: 'every 2 weeks' },
  // Salary on the last working day or rent paid a few days late: 25–36 days apart.
  monthly: { days: DAYS_PER_MONTH, tolerance: 5.5, minCount: 3, frequency: 'monthly', interval: 1, label: 'every month' },
  quarterly: { days: DAYS_PER_MONTH * 3, tolerance: 12, minCount: 3, frequency: 'monthly', interval: 3, label: 'every 3 months' },
  half_yearly: { days: DAYS_PER_MONTH * 6, tolerance: 20, minCount: 2, frequency: 'monthly', interval: 6, label: 'every 6 months' },
  yearly: { days: 365.25, tolerance: 25, minCount: 2, frequency: 'yearly', interval: 1, label: 'every year' },
};

const ORDER = Object.keys(CADENCES) as DetectedCadence[];

/** History the detector looks at: a little over a year, so yearly plans show up twice. */
export const DETECT_DAYS = 430;

/** Amounts within this share of each other are "the same" (a ₹649 plan charged ₹649.00 or ₹650). */
const SAME_AMOUNT = 0.02;
/** A variable bill (electricity, salary with allowances) stays within this share of its usual amount. */
const VARIABLE_AMOUNT = 0.5;

export interface RecurringSuggestion {
  /** Stable id for the payee, used to remember "not regular" (e.g. `expense:netflix`, `transfer:<account>`). */
  key: string;
  /** Proper name when known (Netflix), else the latest merchant; null for the repo to fill from the account or category. */
  name: string | null;
  kind: PastPayment['kind'];
  /** The latest amount when steady, the usual (median) amount when it varies. */
  amount: Paise;
  /** True when every recent payment was the same amount: safe to record automatically. */
  steady: boolean;
  minAmount: Paise;
  maxAmount: Paise;
  /** The earlier amount, when a steady payment recently changed price. */
  previousAmount: Paise | null;
  cadence: DetectedCadence;
  frequency: Frequency;
  interval: number;
  /** For monthly and longer: the day of the month of the latest payment. */
  dayOfMonth: number | null;
  /** The cost spread over a month. */
  monthly: Paise;
  firstDate: ISODate;
  lastDate: ISODate;
  /** The next expected date on or after today. */
  nextDate: ISODate;
  count: number;
  /** Taken from the latest payment. */
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  memberId: string | null;
  merchant: string | null;
  /** The payments behind the suggestion, oldest first. */
  paymentIds: string[];
  /** 0–1: how cleanly the dates and amounts line up. */
  confidence: number;
}

// -- grouping ------------------------------------------------------------------------

/** Letters and digits only, with long numbers (references, dates) taken out. */
function normalizeMerchant(name: string): string {
  return name
    .toLowerCase()
    .replace(/\d{4,}/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Who the money goes to or comes from. Transfers group by the account they go into (an SIP fund, a loan);
 * the rest by merchant, or by category when there is no merchant (salary credited without a name).
 */
export function payeeKey(p: Pick<PastPayment, 'kind' | 'merchant' | 'categoryId' | 'toAccountId'>): string | null {
  if (p.kind === 'transfer') return p.toAccountId ? `transfer:${p.toAccountId}` : null;
  const merchant = p.merchant?.trim();
  if (merchant) {
    const known = subscriptionKey(merchant);
    const n = normalizeMerchant(merchant);
    if (n) return `${p.kind}:${subscriptionName(known) ? known : n}`;
  }
  return p.categoryId ? `${p.kind}:cat:${p.categoryId}` : null;
}

// -- maths -------------------------------------------------------------------------

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const near = (a: number, b: number, share: number) => Math.abs(a - b) <= Math.max(share * Math.max(a, b), 1_00);

/** Payments on the same day to the same payee are one payment split in parts (UPI limits): add them up. */
function byDay(payments: PastPayment[]): PastPayment[][] {
  const days = new Map<ISODate, PastPayment[]>();
  for (const p of payments) days.set(p.date, [...(days.get(p.date) ?? []), p]);
  return [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, ps]) => ps);
}

interface Fit {
  cadence: DetectedCadence;
  /** Share of gaps that are exactly one period apart. */
  regularity: number;
}

/**
 * The cadence the gaps between dates follow, if any. Every gap must be one period (give or take the
 * tolerance), or two when a month was skipped or not recorded; at most one gap in five may be a skip.
 */
export function fitCadence(dates: ISODate[]): Fit | null {
  if (dates.length < 2) return null;
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
  const typical = median(gaps);
  // Shorter than a week apart is shopping or top-ups, not a bill.
  if (typical < 5) return null;
  let best: DetectedCadence | null = null;
  for (const c of ORDER) {
    if (!best || Math.abs(Math.log(typical / CADENCES[c].days)) < Math.abs(Math.log(typical / CADENCES[best].days))) best = c;
  }
  if (!best) return null;
  const spec = CADENCES[best];
  let single = 0;
  let skipped = 0;
  for (const g of gaps) {
    if (Math.abs(g - spec.days) <= spec.tolerance) single += 1;
    else if (best !== 'yearly' && Math.abs(g - 2 * spec.days) <= spec.tolerance * 1.5) skipped += 1;
    else return null;
  }
  if (skipped > Math.floor(gaps.length / 5)) return null;
  // Enough payments, counting skipped periods as payments not recorded.
  if (dates.length < spec.minCount || single < spec.minCount - 1 - skipped) return null;
  return { cadence: best, regularity: single / gaps.length };
}

interface AmountFit {
  amount: Paise;
  steady: boolean;
  previousAmount: Paise | null;
}

/**
 * Steady: one price throughout, or one price and then another (a plan that went up), with at least two
 * payments at one of them. Variable: four in five payments within half of the usual amount. Anything else
 * isn't one bill.
 */
export function fitAmounts(amounts: Paise[]): AmountFit | null {
  const last = amounts[amounts.length - 1];
  const typical = median(amounts);
  // The run of same-amount payments at the end, and what came before it.
  let run = 1;
  while (run < amounts.length && near(amounts[amounts.length - 1 - run], last, SAME_AMOUNT)) run += 1;
  const older = amounts.slice(0, amounts.length - run);
  const before = older.length ? older[older.length - 1] : null;
  const olderSteady = older.every((a) => before !== null && near(a, before, SAME_AMOUNT));
  if (olderSteady && (run >= 2 || older.length >= 2)) return { amount: last, steady: true, previousAmount: before };
  const within = amounts.filter((a) => Math.abs(a - typical) <= typical * VARIABLE_AMOUNT).length;
  if (amounts.length >= 3 && within / amounts.length >= 0.8) {
    return { amount: Math.round(typical / 100) * 100, steady: false, previousAmount: null };
  }
  return null;
}

/** The first expected date on or after `today`, counting forward from the latest payment. */
function nextExpected(last: ISODate, cadence: DetectedCadence, today: ISODate): ISODate {
  const spec = CADENCES[cadence];
  const day = Number(last.slice(8));
  let next = last;
  for (let guard = 0; guard < 400 && next <= last; guard++) next = step(next);
  for (let guard = 0; guard < 400 && next < today; guard++) next = step(next);
  return next;

  function step(d: ISODate): ISODate {
    return spec.frequency === 'weekly' ? addDays(d, 7 * spec.interval) : addMonths(d, spec.frequency === 'yearly' ? 12 : spec.interval, day);
  }
}

/** Still being paid: the latest payment is no more than about one and a half periods old. */
function stillRunning(last: ISODate, cadence: DetectedCadence, today: ISODate): boolean {
  const spec = CADENCES[cadence];
  return daysBetween(last, today) <= spec.days + Math.max(2 * spec.tolerance, Math.min(spec.days / 2, 45));
}

function suggestionFrom(key: string, days: PastPayment[][], today: ISODate): RecurringSuggestion | null {
  const dates = days.map((ps) => ps[0].date);
  const fit = fitCadence(dates);
  if (!fit) return null;
  const amounts = days.map((ps) => ps.reduce((s, p) => s + p.amount, 0));
  const money = fitAmounts(amounts);
  if (!money) return null;
  // Twice a year or less, with only two payments: only a fixed amount is convincing.
  if (days.length < 3 && !money.steady) return null;
  const last = days[days.length - 1];
  const latest = last[last.length - 1];
  if (!stillRunning(latest.date, fit.cadence, today)) return null;
  const spec = CADENCES[fit.cadence];
  const merchant =
    [...days]
      .reverse()
      .flat()
      .find((p) => p.merchant?.trim())
      ?.merchant?.trim() ?? null;
  const known = merchant ? subscriptionName(subscriptionKey(merchant)) : null;
  const spread = Math.max(...amounts) / Math.max(1, Math.min(...amounts));
  return {
    key,
    // Transfers are named after the fund or loan they go into, which the repo knows.
    name: latest.kind === 'transfer' ? null : (known ?? merchant),
    kind: latest.kind,
    amount: money.amount,
    steady: money.steady,
    minAmount: Math.min(...amounts),
    maxAmount: Math.max(...amounts),
    previousAmount: money.previousAmount,
    cadence: fit.cadence,
    frequency: spec.frequency,
    interval: spec.interval,
    dayOfMonth: spec.frequency === 'weekly' ? null : Number(latest.date.slice(8)),
    monthly: Math.round((money.amount * DAYS_PER_MONTH) / spec.days / 100) * 100,
    firstDate: dates[0],
    lastDate: latest.date,
    nextDate: nextExpected(latest.date, fit.cadence, today),
    count: days.length,
    accountId: latest.accountId,
    toAccountId: latest.toAccountId,
    categoryId: latest.categoryId,
    memberId: latest.memberId,
    merchant,
    paymentIds: days.flat().map((p) => p.id),
    confidence:
      Math.round((0.5 * fit.regularity + 0.3 * Math.min(1, days.length / 6) + 0.2 * (money.steady ? 1 : Math.max(0, 2 - spread))) * 100) / 100,
  };
}

/**
 * Same-amount groups inside one payee, for a plan hidden among other payments to the same place
 * (Amazon Prime among Amazon orders, a ₹299 recharge among other Airtel payments).
 */
function amountClusters(days: PastPayment[][]): PastPayment[][][] {
  const clusters: { amount: number; days: PastPayment[][] }[] = [];
  for (const d of days) {
    const total = d.reduce((s, p) => s + p.amount, 0);
    const c = clusters.find((x) => near(x.amount, total, SAME_AMOUNT));
    if (c) c.days.push(d);
    else clusters.push({ amount: total, days: [d] });
  }
  return clusters.filter((c) => c.days.length >= 2 && c.days.length < days.length).map((c) => c.days);
}

/**
 * Regular payments in `payments`, biggest monthly cost first. Pass only payments that no recurring rule
 * covers yet; anything under a `dismissed` key is left out.
 */
export function detectRecurring(input: { payments: PastPayment[]; today: ISODate; dismissed?: ReadonlySet<string> }): RecurringSuggestion[] {
  const from = addDays(input.today, -DETECT_DAYS);
  const groups = new Map<string, PastPayment[]>();
  for (const p of input.payments) {
    if (p.date < from || p.date > input.today || p.amount <= 0) continue;
    const key = payeeKey(p);
    if (!key || input.dismissed?.has(key)) continue;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const out: RecurringSuggestion[] = [];
  // Payments whose payee showed no pattern get a second look by category: a salary whose narration changes
  // every month ("ACME SAL NOV26") or rent paid to a different UPI handle now and then.
  const byCategory = new Map<string, PastPayment[]>();
  for (const [key, payments] of groups) {
    const found = bestIn(key, byDay(payments), input.today);
    if (found) out.push(found);
    else
      for (const p of payments) {
        const catKey = p.kind !== 'transfer' && p.categoryId ? `${p.kind}:cat:${p.categoryId}` : null;
        if (catKey && catKey !== key && !groups.has(catKey) && !input.dismissed?.has(catKey))
          byCategory.set(catKey, [...(byCategory.get(catKey) ?? []), p]);
      }
  }
  for (const [key, payments] of byCategory) {
    const found = bestIn(key, byDay(payments), input.today);
    // Named after the category (by the repo), not one month's narration.
    if (found) out.push({ ...found, name: null });
  }
  return out.sort((a, b) => b.monthly - a.monthly || (a.key < b.key ? -1 : 1));
}

/** The whole group if it is regular, else the best same-amount cluster in it: the most recent, then the most payments. */
function bestIn(key: string, days: PastPayment[][], today: ISODate): RecurringSuggestion | null {
  let found = suggestionFrom(key, days, today);
  if (found) return found;
  for (const cluster of amountClusters(days)) {
    const s = suggestionFrom(key, cluster, today);
    if (s && (!found || s.lastDate > found.lastDate || (s.lastDate === found.lastDate && s.count > found.count))) found = s;
  }
  return found;
}

// -- words ---------------------------------------------------------------------------

/** "every month", "every 3 months"... */
export function cadenceLabel(c: DetectedCadence): string {
  return CADENCES[c].label;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

/** "around the 5th", "on Mondays". */
export function whenLabel(s: Pick<RecurringSuggestion, 'cadence' | 'dayOfMonth' | 'lastDate'>): string {
  if (s.cadence === 'weekly' || s.cadence === 'fortnightly') return `on ${WEEKDAYS[fromISODate(s.lastDate).getDay()]}s`;
  return s.dayOfMonth ? `around the ${ordinal(s.dayOfMonth)}` : '';
}

/**
 * The question to ask: "You pay ₹649 to Netflix every month", "About ₹2,100 goes to BESCOM every month",
 * "₹1,20,000 comes in from Acme every month", "You put ₹10,000 into Index fund every month".
 * `name` falls back to the suggestion's own name.
 */
export function suggestionSentence(s: Pick<RecurringSuggestion, 'kind' | 'amount' | 'steady' | 'cadence' | 'name'>, name = s.name ?? 'this'): string {
  const amt = formatINR(s.amount);
  const every = cadenceLabel(s.cadence);
  if (s.kind === 'income') return s.steady ? `${amt} comes in from ${name} ${every}` : `About ${amt} comes in from ${name} ${every}`;
  if (s.kind === 'transfer') return s.steady ? `You put ${amt} into ${name} ${every}` : `You put about ${amt} into ${name} ${every}`;
  return s.steady ? `You pay ${amt} to ${name} ${every}` : `About ${amt} goes to ${name} ${every}`;
}

/**
 * The feed's nudge: one payment by name ("You pay ₹649 to Netflix every month"), or how many there are.
 * `found` must carry display names (the repo fills them in).
 */
export function recurringInsight(found: (RecurringSuggestion & { name: string })[]): Insight | null {
  if (!found.length) return null;
  if (found.length === 1) {
    const s = found[0];
    return {
      id: 'recurring-found',
      tone: 'tip',
      icon: 'calendar-sync-outline',
      title: `${suggestionSentence(s, s.name)}. Track it?`,
      body: `${s.count} payments since ${formatDate(s.firstDate, false)}, ${whenLabel(s) || cadenceLabel(s.cadence)}. As a bill it is recorded on its day, you are reminded before it is due, and the forecast knows when it lands.`,
      priority: 50,
      target: 'recurring',
    };
  }
  const shown = found.slice(0, 3).map((s) => `${s.name} ${s.steady ? '' : '~'}${formatINR(s.amount)} ${cadenceLabel(s.cadence)}`);
  return {
    id: 'recurring-found',
    tone: 'tip',
    icon: 'calendar-sync-outline',
    title: `${found.length} regular payments aren’t set up as bills`,
    body: `${shown.join(', ')}${found.length > 3 ? '…' : ''}. As bills they are recorded on their day, you are reminded before they are due, and the forecast knows when they land.`,
    priority: 50 + Math.min(8, found.length * 2),
    target: 'recurring',
  };
}
