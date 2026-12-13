/**
 * Income-tax rules for individuals, one entry per financial (tax) year, so a new year is a data change.
 * Amounts are paise. Only what the tax helper uses is here: salary, interest/other income, rent received,
 * and the common deductions. Capital gains, business income and HUFs are not covered.
 *
 * Tax year 2026-27 is the first year under the Income-tax Act, 2025, which replaced the 1961 Act from
 * 1 April 2026. It renumbered the sections but kept the slabs, rebate and deduction limits of 2025-26
 * (the Finance Act, 2026 did not change them). The app keeps the familiar section names (80C, 80D...)
 * because that is how people and most payslips still refer to them.
 */

const RS = 100;
const L = 1_00_000 * RS;

export type AgeBand = 'below60' | 'senior' | 'super';

export interface Slab {
  /** Upper edge of the band (taxable income), paise; null = no upper edge. */
  upTo: number | null;
  ratePct: number;
}

export interface SurchargeBand {
  /** Applies when taxable income is above this. */
  above: number;
  ratePct: number;
}

export interface RegimeRules {
  slabs: Record<AgeBand, Slab[]>;
  standardDeduction: number;
  /** Rebate (87A): tax up to `max` is waived when taxable income is at most `incomeUpTo`. */
  rebate: { incomeUpTo: number; max: number; marginalRelief: boolean };
  surcharge: SurchargeBand[];
  /** Employer's NPS contribution allowed, as a percent of basic + DA (80CCD(2)). */
  employerNpsPct: number;
}

export interface TaxRules {
  /** Financial year start, e.g. 2026 for 2026-27. */
  startYear: number;
  label: string;
  /** Which Act applies, for the note shown to people. */
  act: 1961 | 2025;
  newRegime: RegimeRules;
  oldRegime: RegimeRules;
  cessPct: number;
  /** Old regime only, except where noted. */
  limits: {
    c80: number;
    /** NPS, own contribution, over and above 80C (80CCD(1B)). */
    ccd1b: number;
    /** Health insurance for yourself, spouse and children; a senior's limit. */
    d80Self: number;
    d80SelfSenior: number;
    d80Parents: number;
    d80ParentsSenior: number;
    /** Preventive health check-up, within the 80D limits. */
    d80Checkup: number;
    /** Interest on a home loan for a self-occupied house (24(b)). */
    homeLoanInterest: number;
    /** Savings-account interest (80TTA); seniors: all bank/post-office interest (80TTB). */
    tta: number;
    ttb: number;
    professionalTax: number;
    /** HRA: share of basic + DA in a metro / elsewhere. */
    hraMetroPct: number;
    hraOtherPct: number;
  };
  /** Cities where HRA can be 50% of basic. */
  hraMetroCities: string[];
  /** Rent received: standard deduction for repairs, both regimes. */
  rentDeductionPct: number;
  /** Shown under the figures. */
  note: string;
}

const OLD_SLABS: Record<AgeBand, Slab[]> = {
  below60: [
    { upTo: 2.5 * L, ratePct: 0 },
    { upTo: 5 * L, ratePct: 5 },
    { upTo: 10 * L, ratePct: 20 },
    { upTo: null, ratePct: 30 },
  ],
  senior: [
    { upTo: 3 * L, ratePct: 0 },
    { upTo: 5 * L, ratePct: 5 },
    { upTo: 10 * L, ratePct: 20 },
    { upTo: null, ratePct: 30 },
  ],
  super: [
    { upTo: 5 * L, ratePct: 0 },
    { upTo: 10 * L, ratePct: 20 },
    { upTo: null, ratePct: 30 },
  ],
};

const NEW_SLABS: Slab[] = [
  { upTo: 4 * L, ratePct: 0 },
  { upTo: 8 * L, ratePct: 5 },
  { upTo: 12 * L, ratePct: 10 },
  { upTo: 16 * L, ratePct: 15 },
  { upTo: 20 * L, ratePct: 20 },
  { upTo: 24 * L, ratePct: 25 },
  { upTo: null, ratePct: 30 },
];

const SURCHARGE_OLD: SurchargeBand[] = [
  { above: 50 * L, ratePct: 10 },
  { above: 100 * L, ratePct: 15 },
  { above: 200 * L, ratePct: 25 },
  { above: 500 * L, ratePct: 37 },
];

/** The new regime caps the surcharge at 25%. */
const SURCHARGE_NEW: SurchargeBand[] = SURCHARGE_OLD.filter((s) => s.ratePct <= 25);

const BASE = {
  newRegime: {
    slabs: { below60: NEW_SLABS, senior: NEW_SLABS, super: NEW_SLABS },
    standardDeduction: 75_000 * RS,
    rebate: { incomeUpTo: 12 * L, max: 60_000 * RS, marginalRelief: true },
    surcharge: SURCHARGE_NEW,
    employerNpsPct: 14,
  },
  oldRegime: {
    slabs: OLD_SLABS,
    standardDeduction: 50_000 * RS,
    rebate: { incomeUpTo: 5 * L, max: 12_500 * RS, marginalRelief: false },
    surcharge: SURCHARGE_OLD,
    employerNpsPct: 10,
  },
  cessPct: 4,
  limits: {
    c80: 1.5 * L,
    ccd1b: 50_000 * RS,
    d80Self: 25_000 * RS,
    d80SelfSenior: 50_000 * RS,
    d80Parents: 25_000 * RS,
    d80ParentsSenior: 50_000 * RS,
    d80Checkup: 5_000 * RS,
    homeLoanInterest: 2 * L,
    tta: 10_000 * RS,
    ttb: 50_000 * RS,
    professionalTax: 2_500 * RS,
    hraMetroPct: 50,
    hraOtherPct: 40,
  },
  rentDeductionPct: 30,
} satisfies Omit<TaxRules, 'startYear' | 'label' | 'act' | 'note' | 'hraMetroCities'>;

const METROS = ['Mumbai', 'Delhi', 'Kolkata', 'Chennai'];

export const TAX_RULES: TaxRules[] = [
  {
    ...BASE,
    startYear: 2025,
    label: '2025-26',
    act: 1961,
    hraMetroCities: METROS,
    note: 'Financial year 2025-26 under the Income-tax Act, 1961.',
  },
  {
    ...BASE,
    startYear: 2026,
    label: '2026-27',
    act: 2025,
    // The Income-tax Rules, 2026 (notified 20 March 2026) added four cities to the 50% list.
    hraMetroCities: [...METROS, 'Bengaluru', 'Hyderabad', 'Pune', 'Ahmedabad'],
    note:
      'Tax year 2026-27 under the Income-tax Act, 2025, which renumbered the sections: for example 80C is now section 123 and 80D ' +
      'section 126. Slabs, the rebate and the limits are the same as in 2025-26. Your employer’s forms may use either numbering.',
  },
];

/**
 * The rules for a financial year. A later year without its own entry uses the latest rules, marked
 * `outOfDate`, so the app keeps working until it is updated.
 */
export function taxRulesFor(startYear: number): { rules: TaxRules; outOfDate: boolean } {
  const exact = TAX_RULES.find((r) => r.startYear === startYear);
  if (exact) return { rules: exact, outOfDate: false };
  const sorted = [...TAX_RULES].sort((a, b) => a.startYear - b.startYear);
  const earlier = sorted.filter((r) => r.startYear < startYear);
  const rules = earlier.length ? earlier[earlier.length - 1] : sorted[0];
  return { rules: { ...rules, startYear, label: fyLabel(startYear) }, outOfDate: true };
}

export function fyLabel(startYear: number): string {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}
