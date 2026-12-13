import { formatINR, type Paise } from './money';

/**
 * Financial health score: five areas, each scored 0–100 from the family's own numbers, then
 * weighted into one score. An area without enough data is left out and the rest are reweighted,
 * so a new family isn't marked down for what the app doesn't know yet.
 *
 * Thresholds follow common Indian personal-finance rules of thumb: save 20%+ of income, keep
 * 6 months of expenses liquid, keep EMIs under 30% of income, hold term cover of 10× yearly
 * income plus loans and a ₹10 lakh family health cover, and invest 15–20% of income.
 */

export type HealthAreaKey = 'savings' | 'emergency' | 'debt' | 'insurance' | 'investing';
export type HealthStatus = 'good' | 'ok' | 'poor' | 'unknown';
export type HealthBand = 'excellent' | 'good' | 'fair' | 'poor';

export interface HealthArea {
  key: HealthAreaKey;
  label: string;
  icon: string;
  /** Share of the overall score, in percent (before reweighting for unknown areas). */
  weight: number;
  /** 0–100, or null when there isn't enough data. */
  score: number | null;
  status: HealthStatus;
  /** The headline figure: "18%", "4.2 months", "₹1.2Cr of ₹1.5Cr". */
  value: string;
  /** What the figure means, in a sentence. */
  detail: string;
  /** The next thing to do; empty when nothing is needed. */
  action: string;
}

export interface HealthInput {
  /** Income over the months looked at (usually the last 3 complete months). */
  income: Paise;
  /** Spending over the same months, not counting money put into investments. */
  spending: Paise;
  /** Money put into investments over the same months: transfers into investment accounts and "Investments" expenses. */
  invested: Paise;
  /** How many months `income`, `spending` and `invested` cover (months with any data). */
  months: number;
  /** Cash that can be reached quickly: bank, cash, wallets and anything set aside as an emergency fund. Null = no such accounts. */
  emergencyCash: Paise | null;
  /** Monthly EMIs on all loans. */
  monthlyEmi: Paise;
  /** What is owed on loans and on cards that carry a balance with interest. */
  loansOwed: Paise;
  /** Owed on cards carrying a balance with interest. */
  cardDebt: Paise;
  /** Insurance, or null when the family hasn't told the app about it yet. */
  insurance: {
    /** Term + life cover. */
    lifeCover: Paise;
    /** Health cover, including employer group cover. */
    healthCover: Paise;
    /** Part of `healthCover` that comes from an employer. */
    employerHealthCover: Paise;
    /** Members of the family, for the recommended health cover. */
    people: number;
  } | null;
}

export interface HealthResult {
  /** 0–100, or null when fewer than two areas can be scored. */
  score: number | null;
  band: HealthBand | null;
  areas: HealthArea[];
  /** The area where improving gains the most points, if any. */
  focus: HealthAreaKey | null;
  /** Recommended covers, for display. */
  recommended: { lifeCover: Paise | null; healthCover: Paise };
}

export const HEALTH_WEIGHTS: Record<HealthAreaKey, number> = {
  savings: 25,
  emergency: 20,
  debt: 20,
  insurance: 20,
  investing: 15,
};

/** Term cover: this many years of income, plus what is owed on loans. */
export const LIFE_COVER_YEARS = 10;
/** Health cover per family member, and the least for a family. */
export const HEALTH_COVER_PER_PERSON = 5_00_000_00;
export const HEALTH_COVER_MIN = 10_00_000_00;

/** Piecewise-linear interpolation through [x, y] points (x ascending), clamped at both ends. */
export function curve(x: number, points: [number, number][]): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

const statusFor = (score: number | null): HealthStatus => (score === null ? 'unknown' : score >= 75 ? 'good' : score >= 45 ? 'ok' : 'poor');

export function bandFor(score: number): HealthBand {
  return score >= 80 ? 'excellent' : score >= 60 ? 'good' : score >= 40 ? 'fair' : 'poor';
}

const inr = (p: Paise) => formatINR(p, { compact: true });
const pct = (x: number) => `${Math.round(x * 100)}%`;

function area(key: HealthAreaKey, label: string, icon: string, score: number | null, value: string, detail: string, action: string): HealthArea {
  const s = score === null ? null : Math.round(Math.max(0, Math.min(100, score)));
  return { key, label, icon, weight: HEALTH_WEIGHTS[key], score: s, status: statusFor(s), value, detail, action };
}

function savingsArea(i: HealthInput): HealthArea {
  const label = 'Savings rate';
  const icon = 'piggy-bank-outline';
  if (i.income <= 0) return area('savings', label, icon, null, '—', 'Record your income to see how much of it you keep.', 'Add your salary or other income.');
  const rate = (i.income - i.spending) / i.income;
  const score = curve(rate, [[0, 0], [0.1, 40], [0.2, 80], [0.3, 100]]);
  const target = Math.round(i.income * 0.2 / i.months);
  const detail =
    rate < 0
      ? `You spent more than you earned over the last ${monthsText(i.months)}.`
      : `You keep ${pct(rate)} of what you earn (money put into investments counts as kept).`;
  const action =
    rate >= 0.3
      ? ''
      : rate >= 0.2
        ? 'Good. Pushing towards 30% gets you to your goals sooner.'
        : `Aim to keep 20%: about ${inr(target)} a month. Set up a SIP for salary day so saving happens first.`;
  return area('savings', label, icon, score, pct(rate), detail, action);
}

function emergencyArea(i: HealthInput): HealthArea {
  const label = 'Emergency fund';
  const icon = 'lifebuoy';
  const monthly = i.months > 0 ? i.spending / i.months : 0;
  if (i.emergencyCash === null || monthly <= 0)
    return area('emergency', label, icon, null, '—', 'Needs a month of spending and your bank or cash balances.', 'Add your bank accounts and record spending for a month.');
  const cash = Math.max(0, i.emergencyCash);
  const months = cash / monthly;
  const score = curve(months, [[0, 0], [1, 20], [3, 60], [6, 100]]);
  const target = Math.round(monthly * 6);
  const action =
    months >= 6
      ? months > 12
        ? `More than a year of expenses is sitting as cash. Money beyond ${inr(target)} could go to your goals.`
        : ''
      : `Build up to 6 months of expenses (${inr(target)}): ${inr(target - cash)} more, in savings, a sweep FD or a liquid fund.`;
  return area('emergency', label, icon, score, `${months.toFixed(1)} months`, `Your bank, cash and emergency savings would cover ${months.toFixed(1)} months of spending.`, action);
}

function debtArea(i: HealthInput): HealthArea {
  const label = 'Loans & EMIs';
  const icon = 'scale-balance';
  if (i.monthlyEmi <= 0 && i.cardDebt <= 0 && i.loansOwed <= 0)
    return area('debt', label, icon, 100, 'No EMIs', 'You have no loans or card balances costing interest.', '');
  const monthlyIncome = i.months > 0 ? i.income / i.months : 0;
  if (monthlyIncome <= 0) return area('debt', label, icon, null, '—', 'Record your income to compare it with your EMIs.', 'Add your salary or other income.');
  const ratio = i.monthlyEmi / monthlyIncome;
  let score = curve(ratio, [[0, 100], [0.2, 90], [0.3, 75], [0.45, 35], [0.6, 0]]);
  // A card balance carried over costs ~40% a year: always the first thing to clear.
  const cardShare = i.cardDebt / monthlyIncome;
  if (i.cardDebt > 0) score = Math.min(score - curve(cardShare, [[0, 10], [1, 40]]), 60);
  const detail =
    i.cardDebt > 0
      ? `EMIs take ${pct(ratio)} of income, and ${inr(i.cardDebt)} on credit cards is costing interest.`
      : `EMIs take ${pct(ratio)} of your income${ratio <= 0.3 ? ': comfortable.' : ratio <= 0.45 ? ': manageable, but avoid new loans.' : ': stretched.'}`;
  const action =
    i.cardDebt > 0
      ? 'Clear the card balance first: it is the costliest debt you have. The debt planner shows the fastest way.'
      : ratio > 0.3
        ? 'Hold off new loans. Put bonuses and spare money into the loan with the highest rate.'
        : '';
  return area('debt', label, icon, score, `${pct(ratio)} of income`, detail, action);
}

function insuranceArea(i: HealthInput, rec: HealthResult['recommended']): HealthArea {
  const label = 'Insurance';
  const icon = 'shield-account-outline';
  if (!i.insurance)
    return area(
      'insurance',
      label,
      icon,
      null,
      'Not added',
      'Add your term and health policies to check whether they are enough.',
      'Add your policies, or tell the app you have none.',
    );
  const ins = i.insurance;
  const health = Math.min(1, ins.healthCover / rec.healthCover) * 100;
  // Employer cover ends with the job: on its own it can't score full marks.
  const healthScore = ins.healthCover > 0 && ins.employerHealthCover >= ins.healthCover ? Math.min(health, 60) : health;
  const life = rec.lifeCover ? Math.min(1, ins.lifeCover / rec.lifeCover) * 100 : null;
  const score = life === null ? healthScore : life * 0.6 + healthScore * 0.4;

  const parts: string[] = [];
  if (rec.lifeCover) parts.push(`Life cover ${inr(ins.lifeCover)} of ${inr(rec.lifeCover)} recommended`);
  parts.push(`health cover ${inr(ins.healthCover)} of ${inr(rec.healthCover)}`);
  const detail = `${parts.join('; ')}.`.replace(/^h/, 'H');

  let action = '';
  if (rec.lifeCover && ins.lifeCover < rec.lifeCover)
    action = `Top up term cover by ${inr(rec.lifeCover - ins.lifeCover)}. A pure term plan is the cheapest way to protect the family's income.`;
  else if (ins.healthCover < rec.healthCover)
    action = `Raise health cover by ${inr(rec.healthCover - ins.healthCover)}. A super top-up adds cover cheaply.`;
  else if (ins.employerHealthCover >= ins.healthCover && ins.healthCover > 0)
    action = 'All your health cover is from an employer. Buy your own policy too: it stays when you change jobs.';
  const value = rec.lifeCover ? `${Math.round(Math.min(1, ins.lifeCover / rec.lifeCover) * 100)}% life · ${Math.round(health)}% health` : `${Math.round(health)}% health`;
  return area('insurance', label, icon, score, value, detail, action);
}

function investingArea(i: HealthInput): HealthArea {
  const label = 'Investing';
  const icon = 'chart-line';
  if (i.income <= 0) return area('investing', label, icon, null, '—', 'Record your income to see how much of it you invest.', 'Add your salary or other income.');
  const rate = Math.max(0, i.invested) / i.income;
  const score = curve(rate, [[0, 0], [0.05, 25], [0.1, 55], [0.15, 80], [0.2, 100]]);
  const perMonth = Math.round(i.invested / i.months);
  const detail =
    i.invested > 0
      ? `You invest ${pct(rate)} of income: about ${inr(perMonth)} a month into SIPs, PPF, NPS and other investments.`
      : 'No money went into investments in the last few months (transfers to investment accounts or "Investments" spending).';
  const target = Math.round((i.income / i.months) * 0.15);
  const action =
    rate >= 0.2 ? '' : rate >= 0.15 ? 'Good. Step your SIPs up each year with your raise.' : `Invest at least 15% of income: about ${inr(target)} a month, through goal-based SIPs.`;
  return area('investing', label, icon, score, pct(rate), detail, action);
}

function monthsText(n: number): string {
  return n === 1 ? 'month' : `${n} months`;
}

export function recommendedCover(i: HealthInput): HealthResult['recommended'] {
  const yearlyIncome = i.months > 0 ? (i.income / i.months) * 12 : 0;
  return {
    lifeCover: yearlyIncome > 0 ? Math.round(yearlyIncome * LIFE_COVER_YEARS + i.loansOwed) : null,
    healthCover: Math.max(HEALTH_COVER_MIN, HEALTH_COVER_PER_PERSON * Math.max(1, i.insurance?.people ?? 2)),
  };
}

export function healthScore(input: HealthInput): HealthResult {
  const recommended = recommendedCover(input);
  const areas = [savingsArea(input), emergencyArea(input), debtArea(input), insuranceArea(input, recommended), investingArea(input)];
  const known = areas.filter((a) => a.score !== null);
  // Debt alone ("no EMIs") isn't enough to say anything.
  if (known.length < 2) return { score: null, band: null, areas, focus: null, recommended };
  const totalWeight = known.reduce((s, a) => s + a.weight, 0);
  const score = Math.round(known.reduce((s, a) => s + a.score! * a.weight, 0) / totalWeight);
  const gaps = known.filter((a) => a.score! < 100 && a.action).sort((a, b) => b.weight * (100 - b.score!) - a.weight * (100 - a.score!));
  return { score, band: bandFor(score), areas, focus: gaps[0]?.key ?? null, recommended };
}
