import { compareRegimes, EMPTY_TAX_INPUT, regimeTax, type TaxInput } from './tax';
import { taxRulesFor } from './tax-rules';

const RS = 100;
const L = 1_00_000 * RS;
const { rules } = taxRulesFor(2026);

const input = (over: Partial<TaxInput>): TaxInput => ({ ...EMPTY_TAX_INPUT, ...over });

describe('tax rules', () => {
  it('has 2025-26 and 2026-27, and falls back to the latest for a later year', () => {
    expect(taxRulesFor(2025).outOfDate).toBe(false);
    expect(taxRulesFor(2026).rules.act).toBe(2025);
    const later = taxRulesFor(2028);
    expect(later.outOfDate).toBe(true);
    expect(later.rules.label).toBe('2028-29');
    expect(later.rules.newRegime.standardDeduction).toBe(75_000 * RS);
  });
});

describe('new regime', () => {
  it('₹15 lakh salary: ₹97,500', () => {
    const t = regimeTax(rules, 'new', input({ salary: 15 * L }));
    expect(t.taxable).toBe(14.25 * L);
    expect(t.slabTax).toBe(93_750 * RS);
    expect(t.cess).toBe(3_750 * RS);
    expect(t.total).toBe(97_500 * RS);
  });

  it('no tax up to ₹12.75 lakh of salary (rebate)', () => {
    const t = regimeTax(rules, 'new', input({ salary: 12.75 * L }));
    expect(t.taxable).toBe(12 * L);
    expect(t.rebate).toBe(60_000 * RS);
    expect(t.total).toBe(0);
  });

  it('marginal relief just above ₹12 lakh: tax is at most the income above it', () => {
    const t = regimeTax(rules, 'new', input({ salary: 12.85 * L })); // taxable ₹12.1 lakh
    expect(t.slabTax).toBe(61_500 * RS);
    expect(t.rebate).toBe(51_500 * RS);
    expect(t.total).toBe(10_400 * RS);
  });

  it('surcharge above ₹50 lakh, with marginal relief near the edge', () => {
    expect(regimeTax(rules, 'new', input({ otherIncome: 55 * L })).total).toBe(14_07_120 * RS);
    const edge = regimeTax(rules, 'new', input({ otherIncome: 50.5 * L }));
    expect(edge.surcharge).toBe(35_000 * RS);
    expect(edge.total).toBe(11_75_200 * RS);
  });

  it('ignores old-regime deductions but allows the employer’s NPS (14% of basic)', () => {
    const t = regimeTax(rules, 'new', input({ salary: 20 * L, basic: 10 * L, employerNps: 2 * L, c80: 1.5 * L, healthSelf: 25_000 * RS }));
    const ccd2 = t.lines.find((l) => l.key === 'ccd2')!;
    expect(ccd2.allowed).toBe(1.4 * L);
    expect(t.lines.some((l) => l.key === 'c80' || l.key === 'd80')).toBe(false);
    expect(t.taxable).toBe(20 * L - 75_000 * RS - 1.4 * L);
  });
});

describe('old regime', () => {
  it('₹10 lakh salary with full 80C: ₹75,400', () => {
    const t = regimeTax(rules, 'old', input({ salary: 10 * L, c80: 2 * L }));
    expect(t.lines.find((l) => l.key === 'c80')).toMatchObject({ claimed: 2 * L, allowed: 1.5 * L });
    expect(t.taxable).toBe(8 * L);
    // 2.5–5L at 5% (12,500) + 5–8L at 20% (60,000) + 4% cess.
    expect(t.total).toBe(75_400 * RS);
  });

  it('rebate up to ₹5 lakh of taxable income', () => {
    expect(regimeTax(rules, 'old', input({ salary: 5.5 * L })).total).toBe(0);
    expect(regimeTax(rules, 'old', input({ salary: 5.6 * L })).total).toBe(Math.round(((12_500 + 2_000) * 1.04 * RS) / 1000) * 1000);
  });

  it('senior and super-senior exemptions', () => {
    // ₹6 lakh taxable: 2.5–5 at 5% + 1L at 20% = 32,500; senior 30,000; super 20,000.
    const tax = (age: TaxInput['age']) => regimeTax(rules, 'old', input({ age, otherIncome: 6 * L })).slabTax;
    expect(tax('below60')).toBe(32_500 * RS);
    expect(tax('senior')).toBe(30_000 * RS);
    expect(tax('super')).toBe(20_000 * RS);
  });

  it('HRA is the least of HRA received, rent less 10% of basic, and 50% / 40% of basic', () => {
    const base = { salary: 12 * L, basic: 6 * L, hraReceived: 2.4 * L, rentPaid: 3 * L };
    // rent − 10% basic = 2.4L; 50% basic = 3L; HRA = 2.4L → 2.4L
    expect(regimeTax(rules, 'old', input({ ...base, metro: true })).lines.find((l) => l.key === 'hra')!.allowed).toBe(2.4 * L);
    // Lower rent: 1.8L − 0.6L = 1.2L
    expect(regimeTax(rules, 'old', input({ ...base, rentPaid: 1.8 * L })).lines.find((l) => l.key === 'hra')!.allowed).toBe(1.2 * L);
    // Without basic it can't be worked out: the rent shows, nothing is allowed.
    expect(regimeTax(rules, 'old', input({ ...base, basic: null })).lines.find((l) => l.key === 'hra')).toMatchObject({ claimed: 3 * L, allowed: 0 });
  });

  it('caps 80D, 24(b), 80TTA and NPS; NPS beyond ₹50k joins 80C', () => {
    const t = regimeTax(
      rules,
      'old',
      input({
        salary: 20 * L,
        c80: 1 * L,
        npsOwn: 80_000 * RS,
        healthSelf: 30_000 * RS,
        healthParents: 60_000 * RS,
        parentsSenior: true,
        homeLoanInterest: 3 * L,
        educationLoanInterest: 90_000 * RS,
        otherIncome: 40_000 * RS,
        savingsInterest: 15_000 * RS,
        professionalTax: 2_500 * RS,
      }),
    );
    const allowed = Object.fromEntries(t.lines.map((l) => [l.key, l.allowed]));
    expect(allowed.c80).toBe(1.3 * L);
    expect(allowed.ccd1b).toBe(50_000 * RS);
    expect(allowed.d80).toBe(25_000 * RS + 50_000 * RS);
    expect(allowed.homeLoanInterest).toBe(2 * L);
    expect(allowed.e80).toBe(90_000 * RS);
    expect(allowed.tta).toBe(10_000 * RS);
    expect(allowed.professionalTax).toBe(2_500 * RS);
  });

  it('rent received is taxed after 30% for repairs in both regimes', () => {
    for (const regime of ['old', 'new'] as const) {
      expect(regimeTax(rules, regime, input({ rentReceived: 3 * L })).houseProperty).toBe(2.1 * L);
    }
  });
});

describe('comparison', () => {
  it('new regime wins with few deductions; break-even says how much the old one would need', () => {
    const c = compareRegimes(rules, input({ salary: 15 * L, c80: 50_000 * RS }));
    expect(c.better).toBe('new');
    expect(c.saving).toBe(c.old.total - c.new.total);
    expect(c.breakEven).toBeGreaterThan(0);
    // At the break-even amount the old regime costs no more.
    expect(regimeTax(rules, 'old', input({ salary: 15 * L, c80: 50_000 * RS }), c.breakEven).total).toBeLessThanOrEqual(c.new.total);
    // ₹1,000 less is not enough.
    expect(regimeTax(rules, 'old', input({ salary: 15 * L, c80: 50_000 * RS }), c.breakEven - 1000 * RS).total).toBeGreaterThan(c.new.total);
  });

  it('old regime wins with a home loan, HRA and full deductions', () => {
    const c = compareRegimes(
      rules,
      input({
        salary: 18 * L,
        basic: 9 * L,
        hraReceived: 3.6 * L,
        rentPaid: 4.2 * L,
        metro: true,
        c80: 1.5 * L,
        npsOwn: 50_000 * RS,
        healthSelf: 25_000 * RS,
        healthParents: 50_000 * RS,
        parentsSenior: true,
        homeLoanInterest: 2 * L,
      }),
    );
    expect(c.better).toBe('old');
    expect(c.breakEven).toBe(0);
    expect(c.room).toEqual([]);
  });

  it('lists unused limits with what each saves under the old regime', () => {
    const i = input({ salary: 11 * L, c80: 1 * L, healthSelf: 10_000 * RS });
    const c = compareRegimes(rules, i);
    const c80 = c.room.find((r) => r.key === 'c80')!;
    expect(c80.room).toBe(50_000 * RS);
    // Taxable income is in the 20% band: ₹50,000 saves ₹10,400 with cess.
    expect(c80.saves).toBe(10_400 * RS);
    expect(c.room.find((r) => r.key === 'ccd1b')!.room).toBe(50_000 * RS);
    expect(c.room.find((r) => r.key === 'd80Self')!.room).toBe(15_000 * RS);
    expect(c.oldIfFilled).toBeLessThan(c.old.total);
    expect(c.room[0].saves).toBeGreaterThanOrEqual(c.room[c.room.length - 1].saves);
  });

  it('₹12.75 lakh salary: the old regime needs ₹7.25 lakh of deductions to match a zero tax', () => {
    const c = compareRegimes(rules, input({ salary: 12.75 * L }));
    expect(c.new.total).toBe(0);
    expect(c.breakEven).toBe(7.25 * L);
  });
});
