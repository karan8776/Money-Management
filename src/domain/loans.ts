import type { Paise } from './money';

/**
 * Loans and debt payoff: EMIs, amortization, prepayments, and avalanche vs snowball.
 * Indian loans charge interest monthly on the reducing balance, so every month:
 * interest = balance × rate / 12, and the rest of the EMI repays principal.
 * Amounts are paise; interest is rounded to the paisa each month like a bank statement.
 */

/** Longest schedule simulated (50 years); anything longer is treated as "never paid off". */
export const MAX_MONTHS = 600;

const monthly = (ratePct: number) => Math.max(0, ratePct) / 1200;

/** One month's interest on a balance. */
export function monthInterest(balance: Paise, ratePct: number): Paise {
  return Math.round(Math.max(0, balance) * monthly(ratePct));
}

/** EMI for a loan, rounded up to whole rupees as banks do. */
export function emiFor(principal: Paise, ratePct: number, months: number): Paise {
  if (principal <= 0) return 0;
  const n = Math.max(1, Math.round(months));
  const r = monthly(ratePct);
  const raw = r === 0 ? principal / n : (principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  return Math.ceil(raw / 100) * 100;
}

export interface ScheduleRow {
  /** 1 = the first payment from now. */
  month: number;
  payment: Paise;
  interest: Paise;
  principal: Paise;
  /** Balance left after this payment. */
  balance: Paise;
}

export interface Amortization {
  /** Payments until the loan is closed; null when the payment doesn't cover the interest. */
  months: number | null;
  totalInterest: Paise;
  totalPaid: Paise;
  schedule: ScheduleRow[];
}

export interface AmortizeOptions {
  /** Paid on top of the EMI every month. */
  extraMonthly?: Paise;
  /** Paid off today, before the first EMI. */
  lumpSum?: Paise;
  /** Keep the per-month rows (off for quick comparisons). */
  keepSchedule?: boolean;
}

/** Month-by-month repayment of `balance` with a fixed monthly payment. */
export function amortize(balance: Paise, ratePct: number, emi: Paise, opts: AmortizeOptions = {}): Amortization {
  let bal = Math.max(0, balance - Math.max(0, opts.lumpSum ?? 0));
  const pay = Math.max(0, emi) + Math.max(0, opts.extraMonthly ?? 0);
  const schedule: ScheduleRow[] = [];
  let totalInterest = 0;
  let totalPaid = 0;
  let month = 0;
  if (bal > 0 && pay <= monthInterest(bal, ratePct)) return { months: null, totalInterest: 0, totalPaid: 0, schedule };
  while (bal > 0 && month < MAX_MONTHS) {
    month += 1;
    const interest = monthInterest(bal, ratePct);
    const payment = Math.min(pay, bal + interest);
    const principal = payment - interest;
    bal -= principal;
    totalInterest += interest;
    totalPaid += payment;
    if (opts.keepSchedule !== false) schedule.push({ month, payment, interest, principal, balance: bal });
  }
  return { months: bal > 0 ? null : month, totalInterest, totalPaid, schedule };
}

/** Whole months to repay `balance` with `emi`, or null when it never gets repaid. */
export function monthsToRepay(balance: Paise, ratePct: number, emi: Paise): number | null {
  return amortize(balance, ratePct, emi, { keepSchedule: false }).months;
}

/** Totals per year of a schedule (year 1 = the next 12 payments). */
export function yearlySchedule(schedule: ScheduleRow[]): { year: number; interest: Paise; principal: Paise; balance: Paise }[] {
  const out: { year: number; interest: Paise; principal: Paise; balance: Paise }[] = [];
  for (const row of schedule) {
    const year = Math.ceil(row.month / 12);
    let y = out[out.length - 1];
    if (!y || y.year !== year) {
      y = { year, interest: 0, principal: 0, balance: 0 };
      out.push(y);
    }
    y.interest += row.interest;
    y.principal += row.principal;
    y.balance = row.balance;
  }
  return out;
}

// -- prepayment ---------------------------------------------------------------------

export type PrepayMode = 'tenure' | 'emi';

export interface PrepaymentInput {
  balance: Paise;
  ratePct: number;
  emi: Paise;
  lumpSum: Paise;
  /** Only used when keeping the EMI (mode "tenure"). */
  extraMonthly: Paise;
  /** "tenure": keep paying the same EMI and finish sooner. "emi": keep the end date, pay a smaller EMI. */
  mode: PrepayMode;
}

export interface PrepaymentResult {
  before: { months: number | null; interest: Paise };
  after: { months: number | null; interest: Paise; emi: Paise };
  interestSaved: Paise;
  monthsSaved: number;
}

export function simulatePrepayment(p: PrepaymentInput): PrepaymentResult {
  const before = amortize(p.balance, p.ratePct, p.emi, { keepSchedule: false });
  let after: Amortization;
  let newEmi = p.emi;
  if (p.mode === 'emi' && before.months !== null) {
    const left = Math.max(0, p.balance - Math.max(0, p.lumpSum));
    newEmi = left > 0 ? Math.min(p.emi, emiFor(left, p.ratePct, before.months)) : 0;
    after = amortize(left, p.ratePct, newEmi, { keepSchedule: false });
  } else {
    after = amortize(p.balance, p.ratePct, p.emi, { lumpSum: p.lumpSum, extraMonthly: p.extraMonthly, keepSchedule: false });
    newEmi = p.emi + Math.max(0, p.extraMonthly);
  }
  const interestSaved = before.months !== null && after.months !== null ? Math.max(0, before.totalInterest - after.totalInterest) : 0;
  const monthsSaved = before.months !== null && after.months !== null ? Math.max(0, before.months - after.months) : 0;
  return {
    before: { months: before.months, interest: before.totalInterest },
    after: { months: after.months, interest: after.totalInterest, emi: newEmi },
    interestSaved,
    monthsSaved,
  };
}

// -- payoff strategies ---------------------------------------------------------------

export interface Debt {
  id: string;
  name: string;
  balance: Paise;
  ratePct: number;
  /** EMI or the monthly payment you make at least. */
  minPayment: Paise;
}

export type Strategy = 'avalanche' | 'snowball' | 'minimum';

export interface PayoffResult {
  strategy: Strategy;
  /** Months until every debt is cleared; null when some debt never gets repaid. */
  months: number | null;
  totalInterest: Paise;
  /** When each debt is cleared, in payoff order. */
  order: { id: string; name: string; month: number }[];
  /** Total balance at the end of each month (index 0 = today). */
  balances: Paise[];
  /** The monthly amount actually used (at least the sum of the minimums). */
  monthly: Paise;
}

/** Monthly payment assumed for a credit card without one: 5% of the balance, at least ₹500. */
export function cardMinimum(balance: Paise): Paise {
  if (balance <= 0) return 0;
  return Math.min(balance, Math.max(500_00, Math.ceil((balance * 0.05) / 100) * 100));
}

/**
 * Pays several debts with a fixed monthly budget. Every debt gets its minimum; the rest goes to one target:
 * - avalanche: highest interest rate first (least interest overall);
 * - snowball: smallest balance first (quick wins);
 * - minimum: no extra and no roll-over; each debt is paid only its own EMI.
 * When a debt is cleared, its payment rolls over to the next target.
 */
export function payoff(debts: Debt[], monthlyBudget: Paise, strategy: Strategy): PayoffResult {
  const live = debts.filter((d) => d.balance > 0).map((d) => ({ ...d, bal: d.balance }));
  const minSum = live.reduce((s, d) => s + Math.max(0, d.minPayment), 0);
  const monthly = strategy === 'minimum' ? minSum : Math.max(monthlyBudget, minSum);
  const order: PayoffResult['order'] = [];
  const balances: Paise[] = [live.reduce((s, d) => s + d.bal, 0)];
  let totalInterest = 0;
  let month = 0;

  const rank = (a: (typeof live)[number], b: (typeof live)[number]) =>
    strategy === 'snowball' ? a.bal - b.bal || b.ratePct - a.ratePct : b.ratePct - a.ratePct || a.bal - b.bal;

  while (live.some((d) => d.bal > 0) && month < MAX_MONTHS) {
    month += 1;
    for (const d of live) {
      if (d.bal <= 0) continue;
      const interest = monthInterest(d.bal, d.ratePct);
      d.bal += interest;
      totalInterest += interest;
    }
    let left = monthly;
    for (const d of live) {
      if (d.bal <= 0) continue;
      const pay = Math.min(d.bal, Math.max(0, d.minPayment), left);
      d.bal -= pay;
      left -= pay;
    }
    if (strategy !== 'minimum') {
      for (const d of live.filter((x) => x.bal > 0).sort(rank)) {
        if (left <= 0) break;
        const pay = Math.min(d.bal, left);
        d.bal -= pay;
        left -= pay;
      }
    }
    for (const d of live) {
      if (d.bal <= 0 && !order.some((o) => o.id === d.id)) order.push({ id: d.id, name: d.name, month });
    }
    balances.push(live.reduce((s, d) => s + Math.max(0, d.bal), 0));
    // Stop early when the debt only grows: the payments don't cover the interest.
    if (month >= 24 && balances[month] >= balances[month - 12]) break;
  }
  const done = live.every((d) => d.bal <= 0);
  return { strategy, months: done ? month : null, totalInterest, order, balances, monthly };
}
