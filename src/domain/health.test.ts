import { bandFor, curve, healthScore, recommendedCover, type HealthInput } from './health';
import { nextPremiumDue, yearlyPremium } from './insurance';

const L = 1_00_000_00; // ₹1 lakh in paise

/** A family earning ₹1L a month for 3 months. */
function base(over: Partial<HealthInput> = {}): HealthInput {
  return {
    income: 3 * L,
    spending: 2.1 * L, // keeps 30%
    invested: 0.6 * L, // 20%
    months: 3,
    emergencyCash: 4.2 * L, // 6 months of ₹70k
    monthlyEmi: 0,
    loansOwed: 0,
    cardDebt: 0,
    insurance: { lifeCover: 120 * L, healthCover: 10 * L, employerHealthCover: 0, people: 2 },
    ...over,
  };
}

describe('curve', () => {
  const pts: [number, number][] = [[0, 0], [10, 50], [20, 100]];
  it('interpolates and clamps', () => {
    expect(curve(-5, pts)).toBe(0);
    expect(curve(5, pts)).toBe(25);
    expect(curve(15, pts)).toBe(75);
    expect(curve(99, pts)).toBe(100);
  });
});

describe('healthScore', () => {
  it('gives full marks to a family doing everything right', () => {
    const r = healthScore(base());
    expect(r.areas.map((a) => [a.key, a.score])).toEqual([
      ['savings', 100],
      ['emergency', 100],
      ['debt', 100],
      ['insurance', 100],
      ['investing', 100],
    ]);
    expect(r.score).toBe(100);
    expect(r.band).toBe('excellent');
    expect(r.focus).toBeNull();
  });

  it('recommends 10× yearly income plus loans for life cover and ₹10L+ health cover', () => {
    expect(recommendedCover(base({ loansOwed: 30 * L }))).toEqual({ lifeCover: 150 * L, healthCover: 10 * L });
    expect(recommendedCover(base({ insurance: { lifeCover: 0, healthCover: 0, employerHealthCover: 0, people: 4 } })).healthCover).toBe(20 * L);
    expect(recommendedCover(base({ income: 0 })).lifeCover).toBeNull();
  });

  it('scores each area on its thresholds', () => {
    // Keeps 10%, 3 months of cash, EMIs 30% of income, half the cover, invests 10%.
    const r = healthScore(
      base({
        spending: 2.7 * L,
        invested: 0.3 * L,
        emergencyCash: 2.7 * L,
        monthlyEmi: 0.3 * L,
        insurance: { lifeCover: 60 * L, healthCover: 5 * L, employerHealthCover: 0, people: 2 },
      }),
    );
    const by = Object.fromEntries(r.areas.map((a) => [a.key, a.score]));
    expect(by).toEqual({ savings: 40, emergency: 60, debt: 75, insurance: 50, investing: 55 });
    // (40·25 + 60·20 + 75·20 + 50·20 + 55·15) / 100 = 55.25
    expect(r.score).toBe(55);
    expect(r.band).toBe('fair');
    // Biggest weighted gap: savings (25 × 60 = 1500).
    expect(r.focus).toBe('savings');
  });

  it('marks spending more than income as zero savings', () => {
    const r = healthScore(base({ spending: 3.3 * L }));
    const s = r.areas.find((a) => a.key === 'savings')!;
    expect(s.score).toBe(0);
    expect(s.status).toBe('poor');
    expect(s.detail).toMatch(/spent more than you earned/);
  });

  it('penalises credit card balances that carry interest', () => {
    const r = healthScore(base({ cardDebt: 0.5 * L, loansOwed: 0.5 * L }));
    const d = r.areas.find((a) => a.key === 'debt')!;
    expect(d.score).toBeLessThanOrEqual(60);
    expect(d.action).toMatch(/card balance first/);
  });

  it('caps health cover that is only from an employer', () => {
    const r = healthScore(base({ insurance: { lifeCover: 120 * L, healthCover: 10 * L, employerHealthCover: 10 * L, people: 2 } }));
    const ins = r.areas.find((a) => a.key === 'insurance')!;
    expect(ins.score).toBe(Math.round(100 * 0.6 + 60 * 0.4));
    expect(ins.action).toMatch(/employer/);
  });

  it('leaves out areas it cannot score and reweights the rest', () => {
    const r = healthScore(base({ insurance: null, emergencyCash: null }));
    expect(r.areas.find((a) => a.key === 'insurance')!.status).toBe('unknown');
    expect(r.areas.find((a) => a.key === 'emergency')!.status).toBe('unknown');
    expect(r.score).toBe(100);
  });

  it('needs at least two areas for a score', () => {
    const r = healthScore(base({ income: 0, spending: 0, invested: 0, emergencyCash: null, insurance: null }));
    // Only "no EMIs" is known.
    expect(r.score).toBeNull();
    expect(r.band).toBeNull();
  });

  it('can score debt without income only when there is none', () => {
    const noIncome = base({ income: 0, monthlyEmi: 0.2 * L, loansOwed: 10 * L });
    expect(healthScore(noIncome).areas.find((a) => a.key === 'debt')!.score).toBeNull();
  });

  it('bands', () => {
    expect([85, 70, 45, 20].map(bandFor)).toEqual(['excellent', 'good', 'fair', 'poor']);
  });
});

describe('premiums', () => {
  it('finds the next due date by stepping from a past one', () => {
    const p = { dueDate: '2025-01-31', frequency: 'quarterly' as const, endDate: null };
    expect(nextPremiumDue(p, '2026-12-13')).toBe('2027-01-31');
    expect(nextPremiumDue({ ...p, frequency: 'monthly' }, '2026-12-13')).toBe('2026-12-31');
    expect(nextPremiumDue({ ...p, frequency: 'monthly' }, '2027-02-01')).toBe('2027-02-28');
    expect(nextPremiumDue({ ...p, frequency: 'yearly' }, '2026-12-13')).toBe('2027-01-31');
    expect(nextPremiumDue({ ...p, frequency: 'yearly' }, '2027-01-31')).toBe('2027-01-31');
  });

  it('stops at the end of the policy and after a single premium', () => {
    expect(nextPremiumDue({ dueDate: '2025-03-01', frequency: 'yearly', endDate: '2027-01-01' }, '2026-12-13')).toBeNull();
    expect(nextPremiumDue({ dueDate: '2025-03-01', frequency: 'single', endDate: null }, '2026-12-13')).toBeNull();
    expect(nextPremiumDue({ dueDate: '2027-03-01', frequency: 'single', endDate: null }, '2026-12-13')).toBe('2027-03-01');
    expect(nextPremiumDue({ dueDate: null, frequency: 'yearly', endDate: null }, '2026-12-13')).toBeNull();
  });

  it('works out the yearly premium', () => {
    expect(yearlyPremium(1000_00, 'monthly')).toBe(12000_00);
    expect(yearlyPremium(5000_00, 'half_yearly')).toBe(10000_00);
    expect(yearlyPremium(5000_00, 'single')).toBe(0);
  });
});
