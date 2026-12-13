import { allocation, DEFAULT_TARGET } from './allocation';
import { inflate, monthsUntil, planGoal, splitAcrossGoals } from './goals';
import { sipFutureValue } from './money';
import { xirr } from './xirr';

describe('xirr', () => {
  it('gives the yearly rate of a one-year investment', () => {
    const r = xirr([
      { date: '2025-01-01', amount: -100_000 },
      { date: '2026-01-01', amount: 112_000 },
    ]);
    expect(r).toBeCloseTo(0.12, 3);
  });

  it('handles monthly SIPs', () => {
    // ₹10,000 a month for 12 months at 1% a month ends near sipFutureValue(…, 12.68%)
    const flows = Array.from({ length: 12 }, (_, i) => ({ date: `2025-${String(i + 1).padStart(2, '0')}-01`, amount: -10_000_00 }));
    const end = sipFutureValue(10_000_00, 12, 1);
    const r = xirr([...flows, { date: '2026-01-01', amount: end }])!;
    expect(r).toBeGreaterThan(0.11);
    expect(r).toBeLessThan(0.14);
  });

  it('handles losses and refuses undefined cases', () => {
    expect(xirr([{ date: '2025-01-01', amount: -100 }, { date: '2026-01-01', amount: 80 }])).toBeCloseTo(-0.2, 3);
    expect(xirr([{ date: '2025-01-01', amount: -100 }])).toBeNull();
    expect(xirr([{ date: '2025-01-01', amount: -100 }, { date: '2025-01-10', amount: 101 }])).toBeNull();
  });
});

describe('goal planning', () => {
  it('inflates targets and counts months', () => {
    expect(monthsUntil('2026-12-13', '2031-12-13')).toBe(60);
    expect(monthsUntil('2026-12-13', '2025-01-01')).toBe(0);
    expect(inflate(10_00_000_00, 10, 15)).toBe(Math.round(10_00_000_00 * Math.pow(1.1, 15)));
  });

  it('works out the monthly SIP and status', () => {
    const base = { target: 10_00_000_00, targetDate: '2031-12-13', today: '2026-12-13', inflationPct: 6, returnPct: 12 };
    const fresh = planGoal({ ...base, saved: 0, monthlyPace: 0 });
    expect(fresh.status).toBe('not_started');
    expect(fresh.futureTarget).toBe(inflate(base.target, 6, 5));
    // Investing exactly the needed SIP gets there.
    expect(sipFutureValue(fresh.monthlyNeeded, 12, 5)).toBeGreaterThanOrEqual(fresh.futureTarget);

    const onTrack = planGoal({ ...base, saved: 0, monthlyPace: fresh.monthlyNeeded });
    expect(onTrack.status).toBe('on_track');
    const behind = planGoal({ ...base, saved: 1_00_000_00, monthlyPace: 1_000_00 });
    expect(behind.status).toBe('behind');
    expect(behind.shortfall).toBeGreaterThan(0);
    expect(behind.monthlyNeeded).toBeLessThan(fresh.monthlyNeeded);

    expect(planGoal({ ...base, saved: 20_00_000_00, monthlyPace: 0 }).status).toBe('achieved');
    expect(planGoal({ ...base, targetDate: '2026-12-01', saved: 5, monthlyPace: 0 }).status).toBe('overdue');
  });

  it('splits a surplus by need, in whole rupees, without losing paise', () => {
    const parts = splitAcrossGoals(10_001_50, [
      { id: 'a', monthlyNeeded: 3_000_00 },
      { id: 'b', monthlyNeeded: 1_000_00 },
      { id: 'c', monthlyNeeded: 0 },
    ]);
    expect(parts.reduce((s, p) => s + p.amount, 0)).toBe(10_001_50);
    expect(parts.find((p) => p.id === 'c')!.amount).toBe(0);
    expect(parts.find((p) => p.id === 'b')!.amount).toBe(2_500_00);
    expect(splitAcrossGoals(300_00, [{ id: 'a', monthlyNeeded: 0 }, { id: 'b', monthlyNeeded: 0 }]).map((p) => p.amount)).toEqual([150_00, 150_00]);
  });
});

describe('asset allocation', () => {
  it('compares with the target and suggests a move', () => {
    const a = allocation({ equity: 80_000_00, debt: 15_000_00, gold: 5_000_00 }, DEFAULT_TARGET);
    expect(a.total).toBe(1_00_000_00);
    expect(a.rows.map((r) => r.pct)).toEqual([80, 15, 5]);
    expect(a.rows[0].diff).toBe(20_000_00);
    expect(a.hints[0]).toMatch(/Equity is 80%.*Move about ₹15K to debt/);
  });

  it('stays quiet when close to the target', () => {
    expect(allocation({ equity: 62, debt: 29, gold: 9 }, DEFAULT_TARGET).hints).toEqual([]);
    expect(allocation({}, DEFAULT_TARGET).hints).toEqual([]);
  });
});
