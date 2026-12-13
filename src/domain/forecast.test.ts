import { cashForecast, forecastEvents, type ForecastEvent, type ForecastRule } from './forecast';

const K = 1_000_00;
const pool = new Set(['bank', 'cash', 'card']);

function rule(over: Partial<ForecastRule>): ForecastRule {
  return {
    id: 'r',
    name: 'Rule',
    kind: 'expense',
    amount: 1 * K,
    accountId: 'bank',
    toAccountId: null,
    autoPost: true,
    active: true,
    frequency: 'monthly',
    interval: 1,
    dayOfMonth: null,
    nextDate: '2026-12-20',
    endDate: null,
    ...over,
  };
}

const ev = (date: string, amount: number, kind: ForecastEvent['kind'] = amount > 0 ? 'income' : 'expense'): ForecastEvent => ({
  key: `${date}-${amount}`,
  ruleId: 'r',
  name: 'x',
  date,
  amount,
  kind,
  overdue: false,
});

describe('forecast events', () => {
  it('counts only money crossing the edge of the pool', () => {
    const rules = [
      rule({ id: 'rent', kind: 'expense', amount: 30 * K, nextDate: '2026-12-15' }),
      rule({ id: 'salary', kind: 'income', amount: 100 * K, nextDate: '2027-01-01' }),
      rule({ id: 'sip', kind: 'transfer', amount: 10 * K, toAccountId: 'mf', nextDate: '2026-12-18' }),
      rule({ id: 'cardbill', kind: 'transfer', amount: 20 * K, toAccountId: 'card', nextDate: '2026-12-16' }),
      rule({ id: 'fd-payout', kind: 'transfer', amount: 2 * K, accountId: 'fd', toAccountId: 'bank', nextDate: '2026-12-28' }),
      rule({ id: 'mf-only', kind: 'expense', amount: 1 * K, accountId: 'mf', nextDate: '2026-12-17' }),
      rule({ id: 'paused', active: false, nextDate: '2026-12-19' }),
    ];
    const events = forecastEvents(rules, pool, '2026-12-13', '2026-12-31');
    expect(events.map((e) => [e.ruleId, e.date, e.amount])).toEqual([
      ['rent', '2026-12-15', -30 * K],
      ['sip', '2026-12-18', -10 * K],
      ['fd-payout', '2026-12-28', 2 * K],
    ]);
  });

  it('repeats weekly items and counts an overdue remind-only bill as due today', () => {
    const events = forecastEvents(
      [
        rule({ id: 'maid', frequency: 'weekly', nextDate: '2026-12-14', amount: 500_00 }),
        rule({ id: 'school', autoPost: false, nextDate: '2026-12-05', amount: 15 * K }),
      ],
      pool,
      '2026-12-13',
      '2026-12-31',
    );
    expect(events.filter((e) => e.ruleId === 'maid').map((e) => e.date)).toEqual(['2026-12-14', '2026-12-21', '2026-12-28']);
    const overdue = events.filter((e) => e.ruleId === 'school');
    expect(overdue).toEqual([expect.objectContaining({ date: '2026-12-13', overdue: true, amount: -15 * K })]);
  });

  it('stops at the end date', () => {
    const events = forecastEvents([rule({ frequency: 'weekly', nextDate: '2026-12-14', endDate: '2026-12-22' })], pool, '2026-12-13', '2026-12-31');
    expect(events.map((e) => e.date)).toEqual(['2026-12-14', '2026-12-21']);
  });
});

describe('cash forecast', () => {
  const base = { today: '2026-12-13', lastDay: '2026-12-31', dailySpend: 1 * K, spentToday: 0, keep: null };

  it('projects the month-end balance from bills and the usual daily spend', () => {
    const f = cashForecast({ ...base, balance: 80 * K, events: [ev('2026-12-15', -30 * K), ev('2026-12-20', 5 * K)] });
    expect(f.daysLeft).toBe(19);
    expect(f.days).toHaveLength(19);
    expect(f.days[0]).toEqual({ date: '2026-12-13', balance: 79 * K });
    expect(f.days[2]).toEqual({ date: '2026-12-15', balance: 47 * K });
    expect(f.endBalance).toBe(80 * K - 30 * K + 5 * K - 19 * K);
    expect(f.billsOut).toBe(30 * K);
    expect(f.moneyIn).toBe(5 * K);
    expect(f.expectedSpend).toBe(19 * K);
    expect(f.status).toBe('ok');
    expect(f.perDay).toBeNull();
    expect(f.safeToday).toBeNull();
  });

  it('takes what is already spent today out of today', () => {
    const f = cashForecast({ ...base, balance: 50 * K, spentToday: 600_00, events: [] });
    expect(f.days[0].balance).toBe(50 * K - 400_00);
    const over = cashForecast({ ...base, balance: 50 * K, spentToday: 3 * K, events: [] });
    expect(over.days[0].balance).toBe(50 * K);
    expect(over.expectedSpend).toBe(18 * K);
  });

  it('works out a daily allowance that ends the month at the amount to keep', () => {
    // 19 days, ₹1,00,000 now, rent of ₹30,000, keep ₹51,000: ₹19,000 to spend, ₹1,000 a day.
    const f = cashForecast({ ...base, balance: 100 * K, keep: 51 * K, events: [ev('2026-12-15', -30 * K)] });
    expect(f.perDay).toBe(1 * K);
    expect(f.safeToday).toBe(1 * K);
    expect(f.limitedBy).toBe('cash');
    expect(f.pinchDate).toBe('2026-12-31');
    expect(f.endBalance).toBe(51 * K);
    expect(f.status).toBe('ok');

    const spent = cashForecast({ ...base, balance: 100 * K - 400_00, spentToday: 400_00, keep: 51 * K, events: [ev('2026-12-15', -30 * K)] });
    expect(spent.perDay).toBe(1 * K);
    expect(spent.safeToday).toBe(600_00);
  });

  it('keeps the balance above zero before money comes in', () => {
    // ₹10,000 now, rent ₹9,000 tomorrow, salary on the 20th: ₹1,000 has to last the 7 days to the 19th.
    const f = cashForecast({
      ...base,
      balance: 10 * K,
      keep: 0,
      events: [ev('2026-12-14', -9 * K), ev('2026-12-20', 100 * K)],
    });
    expect(f.pinchDate).toBe('2026-12-19');
    expect(f.perDay).toBe(142_00);
    // At the usual ₹1,000 a day it runs out the day before salary.
    expect(f.status).toBe('short');
    expect(f.lowest).toEqual({ date: '2026-12-19', balance: -6 * K });
  });

  it('flags a shortfall and a month that ends below the amount to keep', () => {
    const short = cashForecast({ ...base, balance: 20 * K, keep: 0, events: [ev('2026-12-15', -30 * K)] });
    expect(short.status).toBe('short');
    expect(short.lowest.balance).toBeLessThan(0);
    expect(short.safeToday).toBe(0);

    const tight = cashForecast({ ...base, balance: 60 * K, keep: 50 * K, events: [] });
    expect(tight.endBalance).toBe(41 * K);
    expect(tight.status).toBe('tight');
    expect(tight.perDay).toBe(Math.floor((10 * K) / 19 / 100) * 100);
  });

  it('does not call cards already owed more than cash a new shortfall', () => {
    const f = cashForecast({ ...base, balance: -5 * K, dailySpend: 0, keep: -5 * K, events: [] });
    expect(f.status).toBe('ok');
    expect(f.perDay).toBe(0);
  });

  it('is capped by the monthly budget, counting recurring spending still to come', () => {
    // Budget ₹40,000, ₹21,000 spent, ₹5,000 of bills to come: ₹14,000 over 19 days.
    const f = cashForecast({
      ...base,
      balance: 200 * K,
      keep: 0,
      budget: { limit: 40 * K, spent: 21 * K },
      events: [ev('2026-12-20', -5 * K), ev('2026-12-22', -10 * K, 'transfer')],
    });
    expect(f.limitedBy).toBe('budget');
    expect(f.perDay).toBe(Math.floor((14 * K) / 19 / 100) * 100);
    expect(f.pinchDate).toBeNull();
  });

  it('handles the last day of the month', () => {
    const f = cashForecast({ ...base, today: '2026-12-31', balance: 5 * K, keep: 2 * K, events: [] });
    expect(f.daysLeft).toBe(1);
    expect(f.perDay).toBe(3 * K);
    expect(f.endBalance).toBe(4 * K);
  });
});
