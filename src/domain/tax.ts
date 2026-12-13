import type { AgeBand, RegimeRules, Slab, TaxRules } from './tax-rules';

/**
 * Income tax for one person under the old and new regimes, and how to pay less: unused deduction room,
 * what filling it saves, and the deductions at which the old regime starts to win.
 * Amounts are paise. Taxable income and the tax are rounded to the nearest ₹10, as the Act does.
 */

export type Regime = 'old' | 'new';

export interface TaxInput {
  age: AgeBand;
  /** Gross salary for the year (before the standard deduction), including HRA and the employer's NPS share. */
  salary: number;
  /** Basic + DA for the year, for HRA and the employer-NPS limit; null = not known. */
  basic: number | null;
  hraReceived: number;
  rentPaid: number;
  metro: boolean;
  professionalTax: number;
  employerNps: number;
  /** Interest, dividends and other income taxed at slab rates. */
  otherIncome: number;
  /** The part of `otherIncome` that is bank interest (80TTA: savings only; seniors 80TTB: deposits too). */
  savingsInterest: number;
  /** Rent received for the year. */
  rentReceived: number;
  /** Everything that counts towards 80C: EPF, PPF, ELSS, life premiums, home-loan principal, children's fees... */
  c80: number;
  /** Own NPS contributions: 80CCD(1B) first, the rest towards 80C. */
  npsOwn: number;
  /** Health insurance for yourself, spouse and children. */
  healthSelf: number;
  healthParents: number;
  parentsSenior: boolean;
  /** Preventive health check-ups (counted within the 80D limits). */
  checkup: number;
  /** Self-occupied home: interest paid this year. */
  homeLoanInterest: number;
  educationLoanInterest: number;
  /** 80G donations and anything else, entered as the deductible amount. */
  otherDeductions: number;
}

export const EMPTY_TAX_INPUT: TaxInput = {
  age: 'below60',
  salary: 0,
  basic: null,
  hraReceived: 0,
  rentPaid: 0,
  metro: false,
  professionalTax: 0,
  employerNps: 0,
  otherIncome: 0,
  savingsInterest: 0,
  rentReceived: 0,
  c80: 0,
  npsOwn: 0,
  healthSelf: 0,
  healthParents: 0,
  parentsSenior: false,
  checkup: 0,
  homeLoanInterest: 0,
  educationLoanInterest: 0,
  otherDeductions: 0,
};

export type DeductionKey =
  | 'standard'
  | 'professionalTax'
  | 'hra'
  | 'rentRepairs'
  | 'homeLoanInterest'
  | 'c80'
  | 'ccd1b'
  | 'ccd2'
  | 'd80'
  | 'e80'
  | 'tta'
  | 'other';

export interface DeductionLine {
  key: DeductionKey;
  label: string;
  section: string;
  /** What was spent or claimed. */
  claimed: number;
  /** What the law allows of it. */
  allowed: number;
  limit: number | null;
}

export interface BandTax {
  from: number;
  to: number;
  ratePct: number;
  tax: number;
}

export interface RegimeTax {
  regime: Regime;
  salaryIncome: number;
  houseProperty: number;
  otherIncome: number;
  grossIncome: number;
  lines: DeductionLine[];
  totalDeductions: number;
  taxable: number;
  bands: BandTax[];
  slabTax: number;
  rebate: number;
  surcharge: number;
  cess: number;
  total: number;
}

const TEN_RUPEES = 1000;

function round10(paise: number): number {
  return Math.round(paise / TEN_RUPEES) * TEN_RUPEES;
}

function pct(amount: number, p: number): number {
  return Math.round((amount * p) / 100);
}

export function slabTax(slabs: Slab[], income: number): { tax: number; bands: BandTax[] } {
  let from = 0;
  let tax = 0;
  const bands: BandTax[] = [];
  for (const s of slabs) {
    const top = s.upTo ?? Infinity;
    if (income > from) {
      const to = Math.min(income, top);
      const t = pct(to - from, s.ratePct);
      bands.push({ from, to, ratePct: s.ratePct, tax: t });
      tax += t;
    }
    if (s.upTo === null) break;
    from = s.upTo;
  }
  return { tax, bands };
}

/** Tax on a taxable income: slabs, the 87A rebate, surcharge (with marginal relief) and cess. */
export function taxOnIncome(
  rules: Pick<TaxRules, 'cessPct'>,
  r: RegimeRules,
  age: AgeBand,
  taxable: number,
): Pick<RegimeTax, 'bands' | 'slabTax' | 'rebate' | 'surcharge' | 'cess' | 'total'> {
  const slabs = r.slabs[age];
  const { tax, bands } = slabTax(slabs, taxable);

  let rebate = 0;
  if (taxable <= r.rebate.incomeUpTo) rebate = Math.min(tax, r.rebate.max);
  else if (r.rebate.marginalRelief) rebate = Math.max(0, tax - (taxable - r.rebate.incomeUpTo));
  const afterRebate = tax - rebate;

  let surcharge = 0;
  const bandIdx = r.surcharge.reduce((idx, s, i) => (taxable > s.above ? i : idx), -1);
  if (bandIdx >= 0) {
    const band = r.surcharge[bandIdx];
    const prevRate = bandIdx > 0 ? r.surcharge[bandIdx - 1].ratePct : 0;
    surcharge = pct(afterRebate, band.ratePct);
    // Marginal relief: crossing the threshold can't cost more than the income above it.
    const atEdge = slabTax(slabs, band.above).tax;
    const cap = atEdge + pct(atEdge, prevRate) + (taxable - band.above);
    if (afterRebate + surcharge > cap) surcharge = Math.max(0, cap - afterRebate);
  }
  const cess = pct(afterRebate + surcharge, rules.cessPct);
  return { bands, slabTax: tax, rebate, surcharge, cess, total: round10(afterRebate + surcharge + cess) };
}

function hraExemption(rules: TaxRules, i: TaxInput): number {
  if (!i.hraReceived || !i.rentPaid || i.basic === null) return 0;
  const share = pct(i.basic, i.metro ? rules.limits.hraMetroPct : rules.limits.hraOtherPct);
  return Math.max(0, Math.min(i.hraReceived, i.rentPaid - pct(i.basic, 10), share));
}

/** Tax under one regime. `extraDeduction` is an imagined extra deduction (old regime), for break-even. */
export function regimeTax(rules: TaxRules, regime: Regime, i: TaxInput, extraDeduction = 0): RegimeTax {
  const r = regime === 'old' ? rules.oldRegime : rules.newRegime;
  const L = rules.limits;
  const old = regime === 'old';
  const lines: DeductionLine[] = [];
  const line = (key: DeductionKey, label: string, section: string, claimed: number, allowed: number, limit: number | null) => {
    if (claimed > 0 || allowed > 0) lines.push({ key, label, section, claimed, allowed, limit });
    return allowed;
  };

  // Salary
  const salary = Math.max(0, i.salary);
  let salaryIncome = salary;
  salaryIncome -= line('standard', 'Standard deduction', '16(ia)', Math.min(salary, r.standardDeduction), Math.min(salary, r.standardDeduction), r.standardDeduction);
  if (old) {
    salaryIncome -= line('professionalTax', 'Professional tax', '16(iii)', i.professionalTax, Math.min(i.professionalTax, L.professionalTax), L.professionalTax);
    const hra = hraExemption(rules, i);
    salaryIncome -= line('hra', 'HRA exemption', '10(13A)', i.hraReceived && i.rentPaid ? i.rentPaid : 0, hra, null);
  }
  salaryIncome = Math.max(0, salaryIncome);

  // House property: rent received less 30% for repairs; self-occupied home-loan interest (old regime).
  const rentRepairs = pct(i.rentReceived, rules.rentDeductionPct);
  line('rentRepairs', 'Rent received: 30% for repairs', '24(a)', rentRepairs, rentRepairs, null);
  let houseProperty = i.rentReceived - rentRepairs;
  if (old) houseProperty -= line('homeLoanInterest', 'Home loan interest', '24(b)', i.homeLoanInterest, Math.min(i.homeLoanInterest, L.homeLoanInterest), L.homeLoanInterest);

  const otherIncome = Math.max(0, i.otherIncome);
  const grossIncome = Math.max(0, salaryIncome + houseProperty + otherIncome);

  // Chapter VI-A deductions
  let via = 0;
  const ccd2Limit = i.basic === null ? null : pct(i.basic, r.employerNpsPct);
  via += line('ccd2', 'Employer’s NPS contribution', '80CCD(2)', i.employerNps, ccd2Limit === null ? i.employerNps : Math.min(i.employerNps, ccd2Limit), ccd2Limit);
  if (old) {
    const ccd1b = Math.min(i.npsOwn, L.ccd1b);
    const c80Claimed = i.c80 + (i.npsOwn - ccd1b);
    via += line('c80', 'EPF, PPF, ELSS, life cover, home-loan principal, fees', '80C', c80Claimed, Math.min(c80Claimed, L.c80), L.c80);
    via += line('ccd1b', 'NPS (your own, extra)', '80CCD(1B)', i.npsOwn, ccd1b, L.ccd1b);
    const senior = i.age !== 'below60';
    const selfLimit = senior ? L.d80SelfSenior : L.d80Self;
    const parentsLimit = i.parentsSenior ? L.d80ParentsSenior : L.d80Parents;
    // Check-ups (up to ₹5,000) count within the family's limit.
    const checkup = Math.min(i.checkup, L.d80Checkup);
    const self = Math.min(i.healthSelf + checkup, selfLimit);
    const parents = Math.min(i.healthParents, parentsLimit);
    via += line('d80', 'Health insurance', '80D', i.healthSelf + i.healthParents + checkup, self + parents, selfLimit + parentsLimit);
    via += line('e80', 'Education loan interest', '80E', i.educationLoanInterest, i.educationLoanInterest, null);
    const ttLimit = senior ? L.ttb : L.tta;
    via += line('tta', senior ? 'Interest on deposits' : 'Savings account interest', senior ? '80TTB' : '80TTA', i.savingsInterest, Math.min(i.savingsInterest, ttLimit), ttLimit);
    via += line('other', 'Donations and other deductions', '80G…', i.otherDeductions, i.otherDeductions, null);
  }
  via += Math.max(0, extraDeduction);
  via = Math.min(via, grossIncome);

  const taxable = round10(Math.max(0, grossIncome - via));
  const totalDeductions = lines.reduce((s, l) => s + l.allowed, 0);
  return {
    regime,
    salaryIncome,
    houseProperty,
    otherIncome,
    grossIncome,
    lines,
    totalDeductions,
    taxable,
    ...taxOnIncome(rules, r, i.age, taxable),
  };
}

export type RoomKey = 'c80' | 'ccd1b' | 'd80Self';

export interface RoomItem {
  key: RoomKey;
  label: string;
  section: string;
  /** Unused limit. */
  room: number;
  /** Old-regime tax saved by using all of it. */
  saves: number;
}

export interface TaxComparison {
  old: RegimeTax;
  new: RegimeTax;
  better: Regime;
  /** How much less the better regime costs. */
  saving: number;
  /**
   * Extra deductions the old regime needs to cost no more than the new one, rounded up to ₹1,000;
   * 0 when it already does.
   */
  breakEven: number;
  /** Unused old-regime limits, biggest saving first. */
  room: RoomItem[];
  /** Old-regime tax if every unused limit were used. */
  oldIfFilled: number;
}

function withRoomFilled(rules: TaxRules, i: TaxInput, keys: RoomKey[]): TaxInput {
  const L = rules.limits;
  const next = { ...i };
  const npsBeyond = Math.max(0, i.npsOwn - L.ccd1b);
  const checkup = Math.min(i.checkup, L.d80Checkup);
  for (const k of keys) {
    if (k === 'c80') next.c80 = Math.max(i.c80, L.c80 - npsBeyond);
    if (k === 'ccd1b') next.npsOwn = Math.max(i.npsOwn, L.ccd1b);
    if (k === 'd80Self') next.healthSelf = Math.max(i.healthSelf, (i.age !== 'below60' ? L.d80SelfSenior : L.d80Self) - checkup);
  }
  return next;
}

function roomFor(rules: TaxRules, i: TaxInput): Omit<RoomItem, 'saves'>[] {
  const L = rules.limits;
  const npsBeyond = Math.max(0, i.npsOwn - L.ccd1b);
  const checkup = Math.min(i.checkup, L.d80Checkup);
  const selfLimit = i.age !== 'below60' ? L.d80SelfSenior : L.d80Self;
  return [
    { key: 'c80' as const, label: 'EPF, PPF, ELSS, life cover…', section: '80C', room: Math.max(0, L.c80 - i.c80 - npsBeyond) },
    { key: 'ccd1b' as const, label: 'NPS (your own, extra)', section: '80CCD(1B)', room: Math.max(0, L.ccd1b - i.npsOwn) },
    { key: 'd80Self' as const, label: 'Health insurance: your family', section: '80D', room: Math.max(0, selfLimit - i.healthSelf - checkup) },
  ].filter((x) => x.room > 0);
}

/** Old vs new regime, what unused limits would save, and the break-even deductions. */
export function compareRegimes(rules: TaxRules, i: TaxInput): TaxComparison {
  const oldT = regimeTax(rules, 'old', i);
  const newT = regimeTax(rules, 'new', i);
  const better: Regime = oldT.total < newT.total ? 'old' : 'new';

  const room: RoomItem[] = roomFor(rules, i)
    .map((r) => ({ ...r, saves: oldT.total - regimeTax(rules, 'old', withRoomFilled(rules, i, [r.key])).total }))
    .sort((a, b) => b.saves - a.saves);
  const oldIfFilled = regimeTax(rules, 'old', withRoomFilled(rules, i, room.map((r) => r.key))).total;

  let breakEven = 0;
  if (oldT.total > newT.total) {
    // More deductions never raise the tax (and enough of them bring it to zero), so search for the
    // smallest amount that is enough, to the nearest ₹100.
    let lo = 0;
    let hi = oldT.taxable;
    while (hi - lo > 100 * 100) {
      const mid = Math.floor((lo + hi) / 2);
      if (regimeTax(rules, 'old', i, mid).total <= newT.total) hi = mid;
      else lo = mid;
    }
    const thousand = 1000 * 100;
    const down = Math.floor(hi / thousand) * thousand;
    breakEven = regimeTax(rules, 'old', i, down).total <= newT.total ? down : down + thousand;
  }

  return { old: oldT, new: newT, better, saving: Math.abs(oldT.total - newT.total), breakEven, room, oldIfFilled };
}
