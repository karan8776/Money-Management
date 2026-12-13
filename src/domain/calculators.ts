import type { Paise } from './money';

/**
 * Savings and planning calculators, with the conventions Indian banks and funds use:
 * SIPs compound monthly (invested at the start of each month), FDs and RDs compound quarterly,
 * PPF compounds yearly. Results are general estimates, not advice.
 */

export interface GrowthYear {
  year: number;
  /** Total put in by the end of this year. */
  invested: Paise;
  /** Value at the end of this year. */
  value: Paise;
}

export interface GrowthResult {
  invested: Paise;
  value: Paise;
  gain: Paise;
  years: GrowthYear[];
}

const pct = (r: number) => Math.max(0, r) / 100;

function result(invested: number, value: number, years: GrowthYear[]): GrowthResult {
  const v = Math.round(value);
  const inv = Math.round(invested);
  return { invested: inv, value: v, gain: v - inv, years };
}

/**
 * Monthly SIP, optionally stepped up every year (step-up 10% = each year's SIP is 10% more than the last).
 * Matches `sipFutureValue` when the step-up is 0.
 */
export function sipGrowth(monthly: Paise, returnPct: number, years: number, stepUpPct = 0): GrowthResult {
  const i = pct(returnPct) / 12;
  const months = Math.round(years * 12);
  let value = 0;
  let invested = 0;
  let sip = monthly;
  const rows: GrowthYear[] = [];
  for (let m = 1; m <= months; m++) {
    value = (value + sip) * (1 + i);
    invested += sip;
    if (m % 12 === 0 || m === months) {
      rows.push({ year: Math.ceil(m / 12), invested: Math.round(invested), value: Math.round(value) });
      if (m % 12 === 0) sip = sip * (1 + pct(stepUpPct));
    }
  }
  return result(invested, value, rows);
}

/** One-time investment compounded yearly. */
export function lumpSumGrowth(amount: Paise, returnPct: number, years: number): GrowthResult {
  const r = pct(returnPct);
  const n = Math.max(0, years);
  const rows: GrowthYear[] = [];
  for (let y = 1; y <= Math.ceil(n); y++) rows.push({ year: y, invested: amount, value: Math.round(amount * Math.pow(1 + r, Math.min(y, n))) });
  return result(amount, amount * Math.pow(1 + r, n), rows);
}

export type Compounding = 12 | 4 | 2 | 1;

/** Fixed deposit maturity; Indian banks compound quarterly by default. */
export function fdMaturity(principal: Paise, ratePct: number, months: number, compounding: Compounding = 4): GrowthResult {
  const r = pct(ratePct);
  const rows: GrowthYear[] = [];
  for (let y = 1; y <= Math.ceil(months / 12); y++) {
    const m = Math.min(y * 12, months);
    rows.push({ year: y, invested: principal, value: Math.round(principal * Math.pow(1 + r / compounding, (compounding * m) / 12)) });
  }
  return result(principal, principal * Math.pow(1 + r / compounding, (compounding * months) / 12), rows);
}

/** Interest paid out each period instead of reinvested (monthly/quarterly payout FDs). */
export function fdPayout(principal: Paise, ratePct: number, perYear: 12 | 4): Paise {
  return Math.round((principal * pct(ratePct)) / perYear);
}

/**
 * Recurring deposit maturity: each monthly instalment compounds quarterly for the months it stays
 * deposited (the formula Indian banks and the post office use).
 */
export function rdMaturity(monthly: Paise, ratePct: number, months: number): GrowthResult {
  const q = pct(ratePct) / 4;
  const n = Math.max(0, Math.round(months));
  const valueAt = (elapsed: number) => {
    // Value after `elapsed` months of instalments, each compounding until then.
    let v = 0;
    for (let k = 1; k <= elapsed; k++) v += monthly * Math.pow(1 + q, (elapsed - k + 1) / 3);
    return v;
  };
  const rows: GrowthYear[] = [];
  for (let y = 1; y <= Math.ceil(n / 12); y++) {
    const m = Math.min(y * 12, n);
    rows.push({ year: y, invested: monthly * m, value: Math.round(valueAt(m)) });
  }
  return result(monthly * n, valueAt(n), rows);
}

/** PPF limits per financial year. */
export const PPF_MIN_YEARLY = 500_00;
export const PPF_MAX_YEARLY = 1_50_000_00;

/**
 * PPF with the same deposit every year, made before 5 April so it earns the whole year's interest,
 * compounded yearly. The account runs 15 years and can be extended in blocks of 5.
 */
export function ppfMaturity(yearly: Paise, ratePct: number, years = 15): GrowthResult {
  const r = pct(ratePct);
  let value = 0;
  const rows: GrowthYear[] = [];
  for (let y = 1; y <= years; y++) {
    value = (value + yearly) * (1 + r);
    rows.push({ year: y, invested: yearly * y, value: Math.round(value) });
  }
  return result(yearly * years, value, rows);
}

// -- inflation -----------------------------------------------------------------------

/** What something costing `amount` today will cost after `years`. */
export function futureCost(amount: Paise, inflationPct: number, years: number): Paise {
  return Math.round(amount * Math.pow(1 + pct(inflationPct), Math.max(0, years)));
}

/** What `amount` received after `years` is worth in today's money. */
export function presentValue(amount: Paise, inflationPct: number, years: number): Paise {
  return Math.round(amount / Math.pow(1 + pct(inflationPct), Math.max(0, years)));
}

// -- retirement & FIRE ----------------------------------------------------------------

/** Monthly rate equivalent to a yearly rate. */
const monthlyRate = (yearlyPct: number) => Math.pow(1 + yearlyPct / 100, 1 / 12) - 1;

/**
 * Money needed on the first day of retirement to pay `monthlyExpense` (in money of that day),
 * rising with inflation, for `months`, while the rest stays invested at `returnPct`.
 * Withdrawals happen at the start of each month.
 */
export function corpusForIncome(monthlyExpense: Paise, months: number, inflationPct: number, returnPct: number): Paise {
  const g = monthlyRate(inflationPct);
  const i = monthlyRate(returnPct);
  const ratio = (1 + g) / (1 + i);
  const n = Math.max(0, Math.round(months));
  const sum = Math.abs(1 - ratio) < 1e-12 ? n : (1 - Math.pow(ratio, n)) / (1 - ratio);
  return Math.round(monthlyExpense * sum);
}

/** Monthly investment (at the start of each month) needed to grow `target` in `months`, at `returnPct` a year. */
export function monthlyNeededFor(target: Paise, months: number, returnPct: number): Paise {
  if (target <= 0) return 0;
  const n = Math.round(months);
  if (n <= 0) return target;
  const i = pct(returnPct) / 12;
  const factor = i === 0 ? n : ((Math.pow(1 + i, n) - 1) / i) * (1 + i);
  return Math.ceil(target / factor / 100) * 100;
}

export interface RetirementInput {
  age: number;
  retireAge: number;
  lifeExpectancy: number;
  /** Today's monthly household spending. */
  monthlyExpense: Paise;
  inflationPct: number;
  /** Expected return until retirement. */
  returnBeforePct: number;
  /** Expected return during retirement (usually safer, lower). */
  returnAfterPct: number;
  /** Saved for retirement already (EPF, PPF, NPS, funds). */
  saved: Paise;
}

export interface RetirementResult {
  yearsToRetire: number;
  yearsInRetirement: number;
  /** Monthly spending at the start of retirement. */
  expenseAtRetirement: Paise;
  corpus: Paise;
  /** What today's savings grow to by retirement. */
  savedGrowsTo: Paise;
  gap: Paise;
  /** Monthly SIP needed to fill the gap. */
  monthlyNeeded: Paise;
}

export function planRetirement(p: RetirementInput): RetirementResult {
  const yearsToRetire = Math.max(0, p.retireAge - p.age);
  const yearsInRetirement = Math.max(0, p.lifeExpectancy - Math.max(p.retireAge, p.age));
  const expenseAtRetirement = futureCost(p.monthlyExpense, p.inflationPct, yearsToRetire);
  const corpus = corpusForIncome(expenseAtRetirement, yearsInRetirement * 12, p.inflationPct, p.returnAfterPct);
  const savedGrowsTo = Math.round(Math.max(0, p.saved) * Math.pow(1 + pct(p.returnBeforePct), yearsToRetire));
  const gap = Math.max(0, corpus - savedGrowsTo);
  return {
    yearsToRetire,
    yearsInRetirement,
    expenseAtRetirement,
    corpus,
    savedGrowsTo,
    gap,
    monthlyNeeded: monthlyNeededFor(gap, yearsToRetire * 12, p.returnBeforePct),
  };
}

export interface FireInput {
  age: number;
  /** Today's monthly spending you want to keep up. */
  monthlyExpense: Paise;
  /** Safe withdrawal rate, e.g. 3.5 means you spend 3.5% of the corpus in the first year. */
  withdrawalPct: number;
  inflationPct: number;
  returnPct: number;
  saved: Paise;
  monthlyInvestment: Paise;
}

export interface FireResult {
  /** The corpus needed in today's money (yearly spending ÷ withdrawal rate). */
  fireNumberToday: Paise;
  multiple: number;
  /** Months until savings reach the (inflation-growing) FIRE number; null if not within 60 years. */
  months: number | null;
  /** The FIRE number in money of that date. */
  fireNumberThen: Paise;
  fireAge: number | null;
}

export function planFire(p: FireInput): FireResult {
  const multiple = p.withdrawalPct > 0 ? 100 / p.withdrawalPct : Infinity;
  const fireNumberToday = Math.round(p.monthlyExpense * 12 * multiple);
  const g = monthlyRate(p.inflationPct);
  const i = monthlyRate(p.returnPct);
  let corpus = Math.max(0, p.saved);
  let target = fireNumberToday;
  let invest = Math.max(0, p.monthlyInvestment);
  let months: number | null = null;
  if (Number.isFinite(target)) {
    for (let m = 0; m <= 720; m++) {
      if (corpus >= target) {
        months = m;
        break;
      }
      corpus = (corpus + invest) * (1 + i);
      target *= 1 + g;
      // Investments usually rise with income; assume they keep pace with inflation.
      invest *= 1 + g;
    }
  }
  return {
    fireNumberToday,
    multiple: Math.round(multiple * 10) / 10,
    months,
    fireNumberThen: Math.round(months === null ? fireNumberToday : target),
    fireAge: months === null ? null : Math.floor(p.age + months / 12),
  };
}
