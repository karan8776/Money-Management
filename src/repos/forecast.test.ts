import type { Store } from '@/db/store';
import { addDays } from '@/domain/dates';
import { makeStore } from '@/test/make-store';

import { setBudget } from './budgets';
import { buildDashboard } from './dashboard';
import { cashFlow, forecastKeepSetting, setForecastKeep } from './forecast';
import { saveRecurring, type RecurringInput } from './recurring';
import { accountBalances } from './reports';
import { createFamily, listAccounts } from './setup';
import { addTransaction } from './transactions';

const TODAY = '2026-12-13';
const K = 1_000_00;

function family(): { s: Store; bank: string; card: string; mf: string } {
  const s = makeStore('aaaa');
  createFamily(s, {
    familyName: 'Test family',
    members: [{ name: 'A', emoji: '😀' }],
    monthStartDay: 1,
    accounts: [
      { name: 'Savings', type: 'bank', openingBalance: 1_00_000_00, ownerIndex: null },
      { name: 'Card', type: 'credit_card', openingBalance: 0, ownerIndex: null },
      { name: 'Index fund', type: 'investment', openingBalance: 0, ownerIndex: null },
    ],
  });
  const id = (name: string) => listAccounts(s).find((a) => a.name === name)!.id;
  return { s, bank: id('Savings'), card: id('Card'), mf: id('Index fund') };
}

const rule = (over: Partial<RecurringInput> & Pick<RecurringInput, 'name' | 'kind' | 'amount' | 'accountId' | 'nextDate'>): RecurringInput => ({
  toAccountId: null,
  categoryId: null,
  memberId: null,
  merchant: null,
  note: null,
  frequency: 'monthly',
  interval: 1,
  dayOfMonth: null,
  endDate: null,
  autoPost: true,
  remindDaysBefore: 1,
  active: true,
  ...over,
});

/** Sep–Dec: salary, rent paid by hand, ₹500 a day on the card, the card bill, one phone. */
function history(s: Store, bank: string, card: string) {
  for (const m of ['09', '10', '11', '12']) {
    addTransaction(s, { date: `2026-${m}-01`, amount: 100 * K, kind: 'income', accountId: bank, categoryId: 'cat-salary' });
    addTransaction(s, { date: `2026-${m}-02`, amount: 30 * K, kind: 'expense', accountId: bank, categoryId: 'cat-rent', merchant: 'Landlord' });
    addTransaction(s, { date: `2026-${m}-10`, amount: 15 * K, kind: 'transfer', accountId: bank, toAccountId: card });
  }
  for (let d = '2026-09-01'; d < TODAY; d = addDays(d, 1)) {
    addTransaction(s, { date: d, amount: 500_00, kind: 'expense', accountId: card, categoryId: 'cat-groceries', merchant: 'DMart' });
  }
  addTransaction(s, { date: '2026-11-20', amount: 40 * K, kind: 'expense', accountId: card, categoryId: 'cat-shopping', merchant: 'Phone' });
}

describe('cash-flow forecast', () => {
  it('forecasts the month end from recurring items and the usual daily spend', () => {
    const { s, bank, card, mf } = family();
    history(s, bank, card);
    saveRecurring(s, rule({ name: 'SIP', kind: 'transfer', amount: 10 * K, accountId: bank, toAccountId: mf, nextDate: '2026-12-20' }));
    const netflix = saveRecurring(
      s,
      rule({ name: 'Netflix', kind: 'expense', amount: 649_00, accountId: card, categoryId: 'cat-subscriptions', nextDate: '2026-12-25' }),
    );
    // Last month's auto-posted Netflix is not day-to-day spending.
    addTransaction(s, { date: '2026-11-25', amount: 649_00, kind: 'expense', accountId: card, source: 'recurring', recurringId: netflix });
    addTransaction(s, { date: TODAY, amount: 300_00, kind: 'expense', accountId: card, categoryId: 'cat-groceries' });
    addTransaction(s, { date: '2026-12-28', amount: 5 * K, kind: 'income', accountId: bank, merchant: 'Bonus' });

    const cf = cashFlow(s, TODAY)!;
    expect(cf.lastDay).toBe('2026-12-31');
    expect(cf.accounts.map((a) => a.account.name)).toEqual(['Savings', 'Card']);
    const pool = accountBalances(s, TODAY).filter((b) => b.account.id === bank || b.account.id === card);
    expect(cf.balance).toBe(pool.reduce((t, b) => t + b.balance, 0));
    expect(cf.coversMonth).toBe(true);
    expect(cf.keepBasis).toBe('start');

    // 90 days: ₹45,000 of groceries and three rents of ₹30,000; the phone and Netflix are left out.
    expect(cf.historyDays).toBe(90);
    expect(cf.dailySpend).toBe(1_500_00);
    expect(cf.oneOffs).toEqual({ count: 1, total: 40 * K });
    expect(cf.spentToday).toBe(300_00);
    expect(cf.rough).toBe(false);

    expect(cf.events.map((e) => [e.name, e.date, e.amount])).toEqual([
      ['SIP', '2026-12-20', -10 * K],
      ['Netflix', '2026-12-25', -649_00],
      ['Bonus', '2026-12-28', 5 * K],
    ]);
    expect(cf.untracked).toEqual([{ categoryId: 'cat-rent', name: 'Rent', perMonth: 30_438_00 }]);

    const f = cf.forecast;
    expect(f.daysLeft).toBe(19);
    expect(f.endBalance).toBe(cf.balance - 10 * K - 649_00 + 5 * K - (1_200_00 + 18 * 1_500_00));
    // End the month with what it started with.
    expect(f.keep).toBe(cf.startBalance);
    expect(f.limitedBy).toBe('cash');
    const perDay = Math.floor((cf.balance + 300_00 - 10 * K - 649_00 + 5 * K - cf.startBalance) / 19 / 100) * 100;
    expect(f.perDay).toBe(Math.max(0, perDay));
  });

  it('uses a fixed amount to keep, and the monthly budget when it is tighter', () => {
    const { s, bank, card } = family();
    history(s, bank, card);
    setForecastKeep(s, 20 * K);
    expect(forecastKeepSetting(s)).toBe(20 * K);
    const cf = cashFlow(s, TODAY)!;
    expect(cf.keepBasis).toBe('amount');
    expect(cf.forecast.keep).toBe(20 * K);
    expect(cf.forecast.perDay).toBe(Math.floor((cf.balance - 20 * K) / 19 / 100) * 100);

    setBudget(s, null, 30 * K);
    const capped = cashFlow(s, TODAY)!.forecast;
    expect(capped.limitedBy).toBe('budget');
    // ₹30,000 budget, ₹6,000 of groceries and the ₹30,000 rent already spent this month.
    expect(capped.perDay).toBe(0);

    setForecastKeep(s, null);
    expect(cashFlow(s, TODAY)!.keepBasis).toBe('start');
    expect(() => setForecastKeep(s, -1)).toThrow();
  });

  it('asks for an amount to keep in the first month, and needs a spending account', () => {
    const { s } = family();
    const cf = cashFlow(s, TODAY)!;
    expect(cf.coversMonth).toBe(false);
    expect(cf.keepBasis).toBe('unset');
    expect(cf.forecast.safeToday).toBeNull();
    expect(cf.historyDays).toBe(0);
    expect(cf.dailySpend).toBe(0);
    expect(cf.forecast.endBalance).toBe(1_00_000_00);

    const empty = makeStore('bbbb');
    createFamily(empty, { familyName: 'F', members: [{ name: 'A', emoji: '😀' }], monthStartDay: 1, accounts: [] });
    expect(cashFlow(empty, TODAY)).toBeNull();
    // Home still builds without one.
    expect(buildDashboard(empty, TODAY).balances).toEqual([]);
  });

  it('follows the salary-day month', () => {
    const { s, bank, card } = family();
    s.setFamilySetting('monthStartDay', 25);
    history(s, bank, card);
    const cf = cashFlow(s, TODAY)!;
    expect(cf.period.start).toBe('2026-11-25');
    expect(cf.lastDay).toBe('2026-12-24');
    expect(cf.forecast.daysLeft).toBe(12);
  });
});
