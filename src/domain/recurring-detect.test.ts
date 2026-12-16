import { addDays, addMonths } from './dates';
import {
  detectRecurring,
  fitAmounts,
  fitCadence,
  payeeKey,
  recurringInsight,
  suggestionSentence,
  whenLabel,
  type PastPayment,
} from './recurring-detect';

const TODAY = '2026-12-16';
let seq = 0;

function pay(date: string, amount: number, merchant: string | null, extra: Partial<PastPayment> = {}): PastPayment {
  return {
    id: `t${++seq}`,
    date,
    amount,
    kind: 'expense',
    accountId: 'bank',
    toAccountId: null,
    categoryId: null,
    memberId: null,
    merchant,
    ...extra,
  };
}

/** `n` monthly payments ending on `last`, oldest first. */
function monthly(last: string, n: number, amount: number | ((i: number) => number), merchant: string | null, extra: Partial<PastPayment> = {}) {
  return Array.from({ length: n }, (_, i) => {
    const date = addMonths(last, i - (n - 1));
    return pay(date, typeof amount === 'number' ? amount : amount(i), merchant, extra);
  });
}

describe('fitCadence', () => {
  it('reads monthly dates that drift by a few days (salary on the last working day)', () => {
    expect(fitCadence(['2026-08-31', '2026-09-30', '2026-10-30', '2026-11-28'])?.cadence).toBe('monthly');
  });

  it('allows one skipped month in five gaps, but not two in four', () => {
    expect(fitCadence(['2026-06-05', '2026-07-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'])?.cadence).toBe('monthly');
    expect(fitCadence(['2026-05-05', '2026-07-05', '2026-08-05', '2026-10-05', '2026-11-05'])).toBeNull();
  });

  it('reads weekly, fortnightly, quarterly and yearly', () => {
    const weeks = (n: number, step: number) => Array.from({ length: n }, (_, i) => addDays('2026-10-05', i * step));
    expect(fitCadence(weeks(5, 7))?.cadence).toBe('weekly');
    expect(fitCadence(weeks(4, 14))?.cadence).toBe('fortnightly');
    expect(fitCadence(['2026-03-10', '2026-06-10', '2026-09-10', '2026-12-10'])?.cadence).toBe('quarterly');
    expect(fitCadence(['2025-12-01', '2026-12-02'])?.cadence).toBe('yearly');
  });

  it('refuses irregular dates, too few payments and near-daily ones', () => {
    expect(fitCadence(['2026-09-01', '2026-09-20', '2026-10-30', '2026-11-08'])).toBeNull();
    expect(fitCadence(['2026-10-05', '2026-11-05'])).toBeNull();
    expect(fitCadence(['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-07'])).toBeNull();
  });
});

describe('fitAmounts', () => {
  it('is steady at one price, or after a single price change', () => {
    expect(fitAmounts([649_00, 649_00, 649_00])).toEqual({ amount: 649_00, steady: true, previousAmount: null });
    expect(fitAmounts([499_00, 499_00, 499_00, 649_00, 649_00])).toEqual({ amount: 649_00, steady: true, previousAmount: 499_00 });
    expect(fitAmounts([499_00, 499_00, 649_00])).toEqual({ amount: 649_00, steady: true, previousAmount: 499_00 });
  });

  it('is variable when amounts stay near the usual one, and nothing when they jump around', () => {
    expect(fitAmounts([1_850_00, 2_400_00, 2_100_00, 1_990_00])).toEqual({ amount: 2_045_00, steady: false, previousAmount: null });
    expect(fitAmounts([200_00, 1_800_00, 650_00, 4_000_00])).toBeNull();
  });
});

describe('payeeKey', () => {
  it('merges spellings of a known service and drops reference numbers', () => {
    expect(payeeKey({ kind: 'expense', merchant: 'NETFLIX.COM', categoryId: null, toAccountId: null })).toBe('expense:netflix');
    expect(payeeKey({ kind: 'expense', merchant: 'Netflix', categoryId: null, toAccountId: null })).toBe('expense:netflix');
    expect(payeeKey({ kind: 'expense', merchant: 'BESCOM 0012345678', categoryId: null, toAccountId: null })).toBe('expense:bescom');
  });

  it('uses the account for transfers and the category without a merchant', () => {
    expect(payeeKey({ kind: 'transfer', merchant: 'SIP', categoryId: null, toAccountId: 'fund' })).toBe('transfer:fund');
    expect(payeeKey({ kind: 'income', merchant: null, categoryId: 'cat-salary', toAccountId: null })).toBe('income:cat:cat-salary');
    expect(payeeKey({ kind: 'expense', merchant: null, categoryId: null, toAccountId: null })).toBeNull();
  });
});

describe('detectRecurring', () => {
  it('finds a subscription with its price rise, schedule and next date', () => {
    const payments = monthly('2026-12-05', 6, (i) => (i >= 4 ? 649_00 : 499_00), 'NETFLIX.COM', { categoryId: 'cat-subscriptions' });
    const [s] = detectRecurring({ payments, today: TODAY });
    expect(s).toMatchObject({
      key: 'expense:netflix',
      name: 'Netflix',
      amount: 649_00,
      steady: true,
      previousAmount: 499_00,
      cadence: 'monthly',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 5,
      lastDate: '2026-12-05',
      nextDate: '2027-01-05',
      count: 6,
      monthly: 649_00,
    });
    expect(s.paymentIds).toHaveLength(6);
    expect(suggestionSentence(s)).toBe('You pay ₹649 to Netflix every month');
    expect(whenLabel(s)).toBe('around the 5th');
  });

  it('suggests a variable bill at its usual amount', () => {
    const amounts = [1_850_00, 2_400_00, 2_100_00, 1_990_00, 2_250_00];
    const [s] = detectRecurring({ payments: monthly('2026-12-08', 5, (i) => amounts[i], 'BESCOM'), today: TODAY });
    expect(s).toMatchObject({ name: 'BESCOM', steady: false, amount: 2_100_00, minAmount: 1_850_00, maxAmount: 2_400_00 });
    expect(suggestionSentence(s)).toBe('About ₹2,100 goes to BESCOM every month');
  });

  it('adds up a payment split over two UPI transfers on the same day', () => {
    const payments = monthly('2026-12-02', 4, 1_00_000_00, 'Landlord').flatMap((p) => [p, pay(p.date, 20_000_00, 'Landlord')]);
    const [s] = detectRecurring({ payments, today: TODAY });
    expect(s).toMatchObject({ amount: 1_20_000_00, steady: true, count: 4 });
    expect(s.paymentIds).toHaveLength(8);
  });

  it('finds a plan among other payments to the same place', () => {
    const orders = ['2026-07-09', '2026-08-21', '2026-09-02', '2026-10-17', '2026-11-25'].map((d, i) => pay(d, (i + 3) * 437_00, 'Airtel'));
    const recharge = monthly('2026-12-01', 5, 299_00, 'Airtel');
    const [s] = detectRecurring({ payments: [...orders, ...recharge], today: TODAY });
    expect(s).toMatchObject({ amount: 299_00, count: 5, cadence: 'monthly' });
  });

  it('finds a yearly plan paid twice at the same price', () => {
    const [s] = detectRecurring({
      payments: [pay('2025-11-20', 1_499_00, 'Amazon Prime'), pay('2026-11-20', 1_499_00, 'Amazon Prime')],
      today: TODAY,
    });
    expect(s).toMatchObject({ name: 'Amazon Prime', cadence: 'yearly', frequency: 'yearly', nextDate: '2027-11-20', monthly: 125_00 });
  });

  it('reads income and transfers', () => {
    const salary = monthly('2026-11-30', 4, 1_20_000_00, null, { kind: 'income', categoryId: 'cat-salary' });
    const sip = monthly('2026-12-10', 4, 10_000_00, 'SIP', { kind: 'transfer', toAccountId: 'fund' });
    const out = detectRecurring({ payments: [...salary, ...sip], today: TODAY });
    expect(out.map((s) => s.key)).toEqual(['income:cat:cat-salary', 'transfer:fund']);
    expect(suggestionSentence(out[0], 'Salary')).toBe('₹1,20,000 comes in from Salary every month');
    expect(suggestionSentence(out[1], 'Index fund')).toBe('You put ₹10,000 into Index fund every month');
  });

  it('finds a salary by its category when the narration changes every month', () => {
    const months = ['JUL', 'AUG', 'SEP', 'OCT', 'NOV'];
    const salary = monthly('2026-11-30', 5, 95_000_00, null, { kind: 'income', categoryId: 'cat-salary' }).map((p, i) => ({
      ...p,
      merchant: `ACME SAL ${months[i]}26`,
    }));
    const [s] = detectRecurring({ payments: salary, today: TODAY });
    expect(s).toMatchObject({ key: 'income:cat:cat-salary', name: null, amount: 95_000_00, merchant: 'ACME SAL NOV26', count: 5 });
    expect(detectRecurring({ payments: salary, today: TODAY, dismissed: new Set(['income:cat:cat-salary']) })).toEqual([]);
  });

  it('leaves out stopped payments, irregular shopping, dismissed payees and future entries', () => {
    const stopped = monthly('2026-09-05', 5, 199_00, 'Spotify');
    const shopping = ['2026-09-01', '2026-09-12', '2026-10-03', '2026-10-29', '2026-11-14', '2026-12-09'].map((d, i) =>
      pay(d, (i + 1) * 813_00, 'Myntra'),
    );
    const dismissed = monthly('2026-12-03', 4, 2_000_00, 'Maid');
    const future = monthly('2027-02-01', 4, 5_000_00, 'Future');
    expect(
      detectRecurring({ payments: [...stopped, ...shopping, ...dismissed, ...future], today: TODAY, dismissed: new Set(['expense:maid']) }),
    ).toEqual([]);
  });

  it('gives a weekly payment a weekday and no day of the month', () => {
    // Mondays.
    const [s] = detectRecurring({ payments: [0, 7, 14, 21, 28].map((d) => pay(addDays('2026-11-09', d), 800_00, 'Cook')), today: TODAY });
    expect(s).toMatchObject({ cadence: 'weekly', frequency: 'weekly', interval: 1, dayOfMonth: null, nextDate: '2026-12-21' });
    expect(whenLabel(s)).toBe('on Mondays');
  });
});

describe('recurringInsight', () => {
  const found = () => {
    const netflix = monthly('2026-12-05', 6, 649_00, 'NETFLIX.COM');
    const power = monthly('2026-12-08', 4, (i) => [1_850_00, 2_400_00, 2_100_00, 1_990_00][i], 'BESCOM');
    return detectRecurring({ payments: [...netflix, ...power], today: TODAY }).map((s) => ({ ...s, name: s.name! }));
  };

  it('names a single payment and asks to track it', () => {
    const one = recurringInsight(found().filter((s) => s.name === 'Netflix'));
    expect(one).toMatchObject({ id: 'recurring-found', target: 'recurring', title: 'You pay ₹649 to Netflix every month. Track it?' });
    expect(one?.body).toMatch(/^6 payments since 5 Jul, around the 5th\./);
  });

  it('counts several, marking amounts that vary', () => {
    const many = recurringInsight(found());
    expect(many?.title).toBe('2 regular payments aren’t set up as bills');
    expect(many?.body).toMatch(/^BESCOM ~₹2,045 every month, Netflix ₹649 every month\./);
    expect(recurringInsight([])).toBeNull();
  });
});
