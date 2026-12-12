import { budgetStatus, suggest503020, suggestLimitFromHistory } from './budget';
import { addMonths, formatDayHeading } from './dates';
import { generateInsights, type InsightInput } from './insights';
import { formatINR, paiseToInput, parseRupeesToPaise, sipFutureValue, sipRequiredForTarget } from './money';
import { daysElapsed, periodFor, periodLengthDays, recentPeriods } from './period';
import { advance, dueOccurrences, upcoming } from './recurring';

describe('money', () => {
  it('formats with Indian digit grouping', () => {
    expect(formatINR(0)).toBe('₹0');
    expect(formatINR(99900)).toBe('₹999');
    expect(formatINR(1234500)).toBe('₹12,345');
    expect(formatINR(12345650)).toBe('₹1,23,456.50');
    expect(formatINR(123456789_00)).toBe('₹12,34,56,789');
    expect(formatINR(1234567890_00)).toBe('₹1,23,45,67,890');
    expect(formatINR(-50050)).toBe('-₹500.50');
    expect(formatINR(50000, { showPlus: true })).toBe('+₹500');
    expect(formatINR(100, { showPaise: true })).toBe('₹1.00');
  });

  it('formats compact lakh / crore', () => {
    expect(formatINR(45000, { compact: true })).toBe('₹450');
    expect(formatINR(10000000, { compact: true })).toBe('₹1L');
    expect(formatINR(1250000, { compact: true })).toBe('₹12.5K');
    expect(formatINR(12000000, { compact: true })).toBe('₹1.2L');
    expect(formatINR(3_45_00_000_00, { compact: true })).toBe('₹3.45Cr');
  });

  it('parses user input to paise', () => {
    expect(parseRupeesToPaise('1,234.5')).toBe(123450);
    expect(parseRupeesToPaise('₹ 99')).toBe(9900);
    expect(parseRupeesToPaise('Rs.250')).toBe(25000);
    expect(parseRupeesToPaise('.5')).toBe(50);
    expect(parseRupeesToPaise('12.345')).toBeNull();
    expect(parseRupeesToPaise('abc')).toBeNull();
    expect(parseRupeesToPaise('')).toBeNull();
    expect(paiseToInput(12350)).toBe('123.5');
    expect(paiseToInput(12305)).toBe('123.05');
    expect(paiseToInput(12300)).toBe('123');
  });

  it('computes SIP maths', () => {
    // ₹10,000/month for 10 years at 12% ≈ ₹23.2 lakh
    const fv = sipFutureValue(10_000_00, 12, 10);
    expect(fv / 100).toBeGreaterThan(23_00_000);
    expect(fv / 100).toBeLessThan(23_40_000);
    const need = sipRequiredForTarget(fv, 12, 10);
    expect(Math.abs(need - 10_000_00)).toBeLessThan(100);
    expect(sipFutureValue(1000, 0, 1)).toBe(12000);
  });
});

describe('dates & periods', () => {
  it('clamps month-end dates', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-02-28', 1, 31)).toBe('2026-03-31');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('uses calendar months by default', () => {
    const p = periodFor('2026-12-12');
    expect(p).toMatchObject({ start: '2026-12-01', end: '2027-01-01', label: 'Dec 2026' });
    expect(periodLengthDays(p)).toBe(31);
    expect(daysElapsed(p, '2026-12-12')).toBe(12);
  });

  it('supports salary-cycle months', () => {
    const p = periodFor('2026-12-12', 25);
    expect(p.start).toBe('2026-11-25');
    expect(p.end).toBe('2026-12-25');
    expect(p.label).toBe('Dec 2026');
    expect(p.rangeLabel).toBe('25 Nov – 24 Dec');
    expect(periodFor('2026-01-03', 25).start).toBe('2025-12-25');
    const recent = recentPeriods('2026-12-12', 3, 25);
    expect(recent.map((r) => r.start)).toEqual(['2026-09-25', '2026-10-25', '2026-11-25']);
  });

  it('labels days', () => {
    expect(formatDayHeading('2026-12-12', '2026-12-12')).toBe('Today');
    expect(formatDayHeading('2026-12-11', '2026-12-12')).toBe('Yesterday');
    expect(formatDayHeading('2026-12-07', '2026-12-12')).toBe('Mon, 7 Dec');
  });
});

describe('budget', () => {
  const p = periodFor('2026-12-10');
  it('detects pace', () => {
    // 10 of 31 days gone, 60% used → too fast
    expect(budgetStatus(10_000_00, 6_000_00, p, '2026-12-10').pace).toBe('too_fast');
    expect(budgetStatus(10_000_00, 3_200_00, p, '2026-12-10').pace).toBe('on_track');
    expect(budgetStatus(10_000_00, 1_000_00, p, '2026-12-10').pace).toBe('under');
    expect(budgetStatus(10_000_00, 11_000_00, p, '2026-12-10').pace).toBe('exceeded');
    expect(budgetStatus(0, 100, p, '2026-12-10').pace).toBe('no_budget');
  });
  it('computes a daily allowance', () => {
    const s = budgetStatus(31_000_00, 10_000_00, p, '2026-12-10');
    expect(s.dailyAllowance).toBe(1_000_00);
    expect(budgetStatus(30_000_00, 10_000_00, p, '2026-12-10').dailyAllowance).toBe(952_00);
    expect(s.remaining).toBe(21_000_00);
  });
  it('suggests limits', () => {
    expect(suggest503020(100_000_00)).toEqual({ needs: 50_000_00, wants: 30_000_00, savings: 20_000_00 });
    expect(suggestLimitFromHistory([4_100_00, 0, 3_900_00])).toBe(4_000_00);
    expect(suggestLimitFromHistory([4_100_00, 4_200_00])).toBe(4_500_00);
    expect(suggestLimitFromHistory([])).toBe(0);
  });
});

describe('recurring', () => {
  it('keeps the 31st across short months', () => {
    const s = { frequency: 'monthly' as const, interval: 1, dayOfMonth: 31 };
    expect(advance('2026-01-31', s)).toBe('2026-02-28');
    expect(advance('2026-02-28', s)).toBe('2026-03-31');
  });
  it('lists due occurrences and the next date', () => {
    const r = dueOccurrences({ frequency: 'monthly', interval: 1, dayOfMonth: 5, nextDate: '2026-10-05' }, '2026-12-12');
    expect(r.dates).toEqual(['2026-10-05', '2026-11-05', '2026-12-05']);
    expect(r.nextDate).toBe('2027-01-05');
  });
  it('respects end dates and caps', () => {
    const r = dueOccurrences({ frequency: 'weekly', interval: 1, nextDate: '2026-11-01', endDate: '2026-11-15' }, '2026-12-31');
    expect(r.dates).toEqual(['2026-11-01', '2026-11-08', '2026-11-15']);
    const capped = dueOccurrences({ frequency: 'daily', interval: 1, nextDate: '2020-01-01' }, '2026-12-31', 10);
    expect(capped.dates).toHaveLength(10);
  });
  it('lists upcoming dates', () => {
    expect(upcoming({ frequency: 'yearly', interval: 1, dayOfMonth: 1, nextDate: '2026-04-01' }, '2026-12-12', '2027-12-31')).toEqual([
      '2027-04-01',
    ]);
  });
});

describe('insights', () => {
  const base: InsightInput = {
    today: '2026-12-15',
    period: periodFor('2026-12-15'),
    income: 100_000_00,
    expense: 60_000_00,
    previous: [
      { income: 100_000_00, expense: 70_000_00 },
      { income: 100_000_00, expense: 72_000_00 },
      { income: 100_000_00, expense: 68_000_00 },
    ],
    categories: [{ id: 'food', name: 'Food delivery', spent: 9_000_00, history: [4_000_00, 5_000_00, 4_500_00] }],
    merchants: [{ name: 'Swiggy', count: 14, total: 5_600_00 }],
    budgets: [],
    liquidBalance: 1_00_000_00,
    uncategorizedCount: 2,
  };

  it('flags pace, spikes, frequent spends and low emergency cover', () => {
    const ids = generateInsights(base).map((i) => i.id);
    expect(ids).toContain('pace-high');
    expect(ids).toContain('spike-food');
    expect(ids).toContain('frequent-swiggy');
    expect(ids).toContain('emergency-low');
    expect(ids).toContain('budgets-none');
    expect(ids).toContain('uncategorized');
  });

  it('praises a healthy month', () => {
    const ids = generateInsights({
      ...base,
      expense: 20_000_00,
      categories: [],
      merchants: [],
      liquidBalance: 6_00_000_00,
      uncategorizedCount: 0,
    }).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['pace-low', 'savings-great', 'emergency-ok']));
    expect(ids).not.toContain('pace-high');
  });

  it('warns when spending exceeds income, first', () => {
    const list = generateInsights({ ...base, expense: 120_000_00 });
    expect(list[0].id).toBe('savings-negative');
  });
});
