import { addDays } from './dates';
import {
  detectSubscriptions,
  dominantMerchant,
  lifestyleCreep,
  looksLikeSubscription,
  merchantConcentration,
  patternInsights,
  subscriptionKey,
  summarizeSubscriptions,
  weekdayPattern,
  weekendStandsOut,
  type SpendRow,
} from './patterns';
import { monthReview, type ReviewInput } from './review';

const row = (date: string, amount: number, merchant: string | null = null, cat = 'cat-dining', name = 'Dining out'): SpendRow => ({
  date,
  amount,
  merchant,
  categoryId: cat,
  categoryName: name,
});

/** Four weeks from Monday 7 Sep 2026: ₹500 on weekdays, ₹2,000 on weekends. */
function fourWeeks(): SpendRow[] {
  const rows: SpendRow[] = [];
  for (let i = 0; i < 28; i++) {
    const d = addDays('2026-09-07', i);
    const weekend = i % 7 >= 5;
    rows.push(weekend ? row(d, 2_000_00, 'Barbeque Nation') : row(d, 500_00, 'DMart', 'cat-groceries', 'Groceries'));
  }
  return rows;
}

describe('weekend vs weekday', () => {
  it('averages spending per calendar day and finds what drives weekends', () => {
    const rows = [...fourWeeks(), row('2026-09-12', 45_000_00, 'Croma', 'cat-shopping', 'Shopping')];
    const w = weekdayPattern(rows, '2026-09-07', '2026-10-05')!;
    expect(w.weekdayDays).toBe(20);
    expect(w.weekendDays).toBe(8);
    // The ₹45,000 TV is a one-off and left out.
    expect(w.weekendPerDay).toBe(2_000_00);
    expect(w.weekdayPerDay).toBe(500_00);
    expect(w.byDay).toEqual([500_00, 500_00, 500_00, 500_00, 500_00, 2_000_00, 2_000_00]);
    // ₹1,500 more a weekend day × 8.7 weekend days a month, in whole rupees.
    expect(w.extraPerMonth).toBe(13_045_00);
    expect(w.drivers[0].name).toBe('Dining out');
    expect(weekendStandsOut(w)).toBe(true);
  });

  it('needs four weeks of history', () => {
    expect(weekdayPattern(fourWeeks(), '2026-09-07', '2026-09-30')).toBeNull();
  });

  it('stays quiet when weekends cost about the same', () => {
    const rows = Array.from({ length: 28 }, (_, i) => row(addDays('2026-09-07', i), 800_00));
    expect(weekendStandsOut(weekdayPattern(rows, '2026-09-07', '2026-10-05'))).toBe(false);
  });
});

describe('merchant concentration', () => {
  it('finds a merchant taking a big share of everyday spending', () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, i) => row(addDays('2026-09-01', i * 3), 400_00, i % 2 ? 'Swiggy' : 'SWIGGY', 'cat-delivery', 'Food delivery')),
      row('2026-09-10', 20_000_00, 'DMart', 'cat-groceries', 'Groceries'),
      row('2026-10-10', 18_000_00, null, 'cat-groceries', 'Groceries'),
    ];
    const c = merchantConcentration(rows, 90)!;
    expect(c.total).toBe(50_000_00);
    expect(c.top[0]).toMatchObject({ name: 'DMart', total: 20_000_00, count: 1 });
    expect(c.top[1]).toMatchObject({ name: 'SWIGGY', total: 12_000_00, count: 30 });
    // DMart has the biggest share but only one payment, so nothing stands out.
    expect(dominantMerchant(c)).toBeNull();
    const swiggyOnly = merchantConcentration(rows.filter((r) => r.merchant !== 'DMart'), 90)!;
    expect(dominantMerchant(swiggyOnly)?.name).toBe('SWIGGY');
    // ₹12,000 over 90 days ≈ ₹4,058 a month.
    expect(swiggyOnly.top[0].perMonth).toBe(4_058_00);
  });
});

describe('lifestyle creep', () => {
  const months = (income: number, spending: number) => [1, 2, 3].map(() => ({ income, spending }));
  const base = { recentLabel: 'Sep–Nov', earlierLabel: 'Jun–Aug', categories: [] };

  it('flags spending that rises with a raise', () => {
    const c = lifestyleCreep({
      ...base,
      earlier: months(1_00_000_00, 60_000_00),
      recent: months(1_20_000_00, 76_000_00),
      categories: [
        { name: 'Dining out', recent: 9_000_00, earlier: 3_000_00 },
        { name: 'Shopping', recent: 8_000_00, earlier: 5_000_00 },
        { name: 'Groceries', recent: 12_500_00, earlier: 12_000_00 },
      ],
    })!;
    expect(c.status).toBe('creep');
    expect(c.incomeChange).toBe(20_000_00);
    expect(c.spendingChange).toBe(16_000_00);
    expect(c.keptOfRaise).toBeCloseTo(0.2);
    expect(c.rises.map((r) => r.name)).toEqual(['Dining out', 'Shopping']);
    // Keeping half of ₹20,000 means saving ₹6,000 more.
    expect(c.stepUp).toBe(6_000_00);
  });

  it('praises a raise that was saved', () => {
    const c = lifestyleCreep({ ...base, earlier: months(1_00_000_00, 60_000_00), recent: months(1_20_000_00, 62_000_00) })!;
    expect(c.status).toBe('kept');
    expect(c.stepUp).toBe(18_000_00);
  });

  it('flags spending drifting up without a raise', () => {
    const c = lifestyleCreep({ ...base, earlier: months(1_00_000_00, 60_000_00), recent: months(1_01_000_00, 70_000_00) })!;
    expect(c.status).toBe('drift');
    expect(c.keptOfRaise).toBeNull();
  });

  it('needs two months of data in each window', () => {
    expect(
      lifestyleCreep({ ...base, earlier: [{ income: 1, spending: 1 }, { income: 0, spending: 0 }], recent: months(1, 1) }),
    ).toBeNull();
    expect(lifestyleCreep({ ...base, earlier: months(1_00_000_00, 60_000_00), recent: months(1_00_000_00, 61_000_00) })!.status).toBe('steady');
  });
});

describe('subscriptions', () => {
  it('recognises services from bank narrations', () => {
    expect(subscriptionKey('NETFLIX.COM')).toBe('netflix');
    expect(subscriptionKey('Amazon Prime Video')).toBe('prime');
    expect(subscriptionKey('Gym Membership')).toBe('gymmembership');
    expect(looksLikeSubscription('UPI-SPOTIFY INDIA')).toBe(true);
    expect(looksLikeSubscription('Swiggy')).toBe(false);
    expect(looksLikeSubscription('Swiggy One')).toBe(true);
    expect(looksLikeSubscription(null)).toBe(false);
  });

  const TODAY = '2026-12-13';
  const monthly = (merchant: string, amounts: number[], lastDate = '2026-12-05') =>
    amounts.map((amount, i) => ({ date: addDays(lastDate, -30 * (amounts.length - 1 - i)), amount, merchant }));

  it('works out cadence, monthly cost, price rises and status', () => {
    const subs = detectSubscriptions({
      today: TODAY,
      charges: [
        ...monthly('NETFLIX.COM', [499_00, 499_00, 649_00]),
        { date: '2026-03-02', amount: 1_499_00, merchant: 'Amazon Prime' },
        ...monthly('Spotify', [119_00, 119_00], '2026-08-01'),
        // Several Google Play top-ups a week are not a subscription.
        ...[1, 2, 3, 4].map((d) => ({ date: `2026-12-0${d}`, amount: 50_00, merchant: 'Game coins' })),
      ],
      rules: [
        { id: 'r1', name: 'Hotstar', merchant: null, amount: 299_00, frequency: 'monthly', interval: 3, active: true, nextDate: '2027-01-10' },
      ],
      reviews: { prime: { decision: 'keep', date: '2026-10-01' } },
    });
    const by = Object.fromEntries(subs.map((s) => [s.key, s]));
    expect(Object.keys(by).sort()).toEqual(['hotstar', 'netflix', 'prime', 'spotify']);
    expect(by.netflix).toMatchObject({ name: 'Netflix', cadence: 'monthly', amount: 649_00, previousAmount: 499_00, status: 'active', count: 3 });
    expect(by.netflix.monthly).toBe(649_00);
    expect(by.prime).toMatchObject({ cadence: 'yearly', guessed: true, status: 'active', reviewedOn: '2026-10-01' });
    // ₹1,499 a year ≈ ₹125 a month.
    expect(by.prime.monthly).toBe(125_00);
    expect(by.spotify.status).toBe('stopped');
    expect(by.hotstar).toMatchObject({ name: 'JioHotstar', cadence: 'quarterly', monthly: 100_00, nextDue: '2027-01-10', ruleId: 'r1' });

    const sum = summarizeSubscriptions(subs);
    expect(sum.active.map((s) => s.key)).toEqual(['netflix', 'prime', 'hotstar']);
    expect(sum.unreviewed.map((s) => s.key)).toEqual(['netflix', 'hotstar']);
    expect(sum.yearly).toBe(sum.monthly * 12);
  });

  it('hides cancelled services until they charge again', () => {
    const charges = monthly('Netflix', [649_00, 649_00], '2026-11-05');
    const cancelled = detectSubscriptions({ today: TODAY, charges, rules: [], reviews: { netflix: { decision: 'cancel', date: '2026-11-20' } } });
    expect(cancelled[0]).toMatchObject({ status: 'cancelled', chargedAfterCancel: false });
    const again = detectSubscriptions({
      today: TODAY,
      charges: [...charges, { date: '2026-12-05', amount: 649_00, merchant: 'Netflix' }],
      rules: [],
      reviews: { netflix: { decision: 'cancel', date: '2026-11-20' } },
    });
    expect(again[0]).toMatchObject({ status: 'active', chargedAfterCancel: true });
    const ids = patternInsights({ today: TODAY, weekday: null, concentration: null, creep: null, subscriptions: again }).map((i) => i.id);
    expect(ids).toContain('sub-recharged-netflix');
  });

  it('asks again six months after "still using it"', () => {
    const charges = monthly('Netflix', [649_00, 649_00]);
    const old = detectSubscriptions({ today: TODAY, charges, rules: [], reviews: { netflix: { decision: 'keep', date: '2026-05-01' } } });
    expect(old[0].reviewedOn).toBeNull();
  });
});

describe('pattern insights', () => {
  it('turns patterns into ranked insights with targets', () => {
    const w = weekdayPattern(fourWeeks(), '2026-09-07', '2026-10-05');
    const creep = lifestyleCreep({
      recentLabel: 'Sep–Nov',
      earlierLabel: 'Jun–Aug',
      categories: [],
      earlier: [1, 2, 3].map(() => ({ income: 1_00_000_00, spending: 60_000_00 })),
      recent: [1, 2, 3].map(() => ({ income: 1_20_000_00, spending: 80_000_00 })),
    });
    const subs = detectSubscriptions({
      today: '2026-12-13',
      charges: [
        { date: '2026-11-05', amount: 649_00, merchant: 'Netflix' },
        { date: '2026-12-05', amount: 649_00, merchant: 'Netflix' },
      ],
      rules: [],
      reviews: {},
    });
    const out = patternInsights({ today: '2026-12-13', weekday: w, concentration: null, creep, subscriptions: subs });
    expect(out.map((i) => i.id)).toEqual(['creep', 'subscriptions', 'weekend']);
    expect(out[0]).toMatchObject({ tone: 'warning', target: 'recurring' });
    expect(out[0].body).toContain('none of the raise');
    expect(out[1].title).toBe('1 subscription cost ₹649 a month');
    expect(out[2].body).toContain('Dining out');
  });
});

describe('month in review', () => {
  const base: ReviewInput = {
    label: 'Nov 2026',
    income: 1_00_000_00,
    expense: 85_000_00,
    previous: { label: 'Oct 2026', income: 1_00_000_00, expense: 75_000_00 },
    categories: [
      { id: 'cat-rent', name: 'Rent', group: 'needs', total: 30_000_00, usual: 30_000_00, hasBudget: false },
      { id: 'cat-delivery', name: 'Food delivery', group: 'wants', total: 9_000_00, usual: 4_000_00, hasBudget: false },
      { id: 'cat-groceries', name: 'Groceries', group: 'needs', total: 10_000_00, usual: 12_000_00, hasBudget: true },
    ],
    topMerchant: { name: 'Swiggy', count: 14, total: 6_000_00 },
    budgets: [
      { name: 'Groceries', limit: 11_000_00, spent: 10_000_00, category: true },
      { name: 'Total spending', limit: 80_000_00, spent: 85_000_00, category: false },
    ],
    unassignedSurplus: 15_000_00,
    goalsCount: 2,
    uncategorized: 3,
    weekday: null,
    concentration: null,
    creep: null,
    subscriptions: [],
  };

  it('sums up the month', () => {
    const r = monthReview(base)!;
    expect(r.saved).toBe(15_000_00);
    expect(r.savingsRate).toBe(15);
    expect(r.previousRate).toBe(25);
    expect(r.highlights.map((h) => h.text)).toEqual([
      'Kept ₹15,000, 15% of income (25% in Oct 2026).',
      'Spent ₹85,000: ₹10,000 more than Oct 2026.',
      'Biggest spend: Rent (₹30,000).',
      'Food delivery was ₹5,000 above usual.',
      'Groceries was ₹2,000 below usual.',
      '1 of 2 budgets kept; over: Total spending.',
      '14 payments at Swiggy (₹6,000).',
    ]);
  });

  it('picks the three most useful actions', () => {
    const r = monthReview(base)!;
    expect(r.actions.map((a) => a.id)).toEqual(['surplus', 'budget-cat-delivery', 'savings-rate']);
    expect(r.actions[0]).toMatchObject({ target: 'assign-surplus' });
    expect(r.actions[1].text).toBe('Set a ₹4,000 budget for Food delivery: it was ₹9,000 in Nov 2026, about ₹4,000 usually.');
    // 20% of ₹1L is ₹20,000; ₹15,000 was kept.
    expect(r.actions[2].text).toContain('Save ₹5,000 more a month');
  });

  it('puts overspending first and never more than two actions for one screen', () => {
    const r = monthReview({
      ...base,
      expense: 1_10_000_00,
      unassignedSurplus: 0,
      budgets: [{ name: 'Food delivery', limit: 5_000_00, spent: 9_000_00, category: true }],
      categories: [
        ...base.categories,
        { id: 'cat-shopping', name: 'Shopping', group: 'wants', total: 20_000_00, usual: 8_000_00, hasBudget: false },
      ],
    })!;
    expect(r.highlights[0]).toMatchObject({ tone: 'warning', text: 'Spent ₹10,000 more than you earned.' });
    expect(r.actions.map((a) => a.id)).toEqual(['overspent', 'over-budget', 'uncategorized']);
  });

  it('is empty for a month with no records', () => {
    expect(monthReview({ ...base, income: 0, expense: 0 })).toBeNull();
  });
});
