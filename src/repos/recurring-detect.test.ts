import { transactions } from '@/db/schema';
import type { Store } from '@/db/store';
import { addMonths } from '@/domain/dates';
import { makeStore } from '@/test/make-store';

import { cashFlow } from './forecast';
import { saveAccount } from './manage';
import { listRecurring, saveRecurring, type RecurringInput } from './recurring';
import { dismissSuggestion, recurringSuggestions, trackSuggestion, undismissSuggestion } from './recurring-detect';
import { createFamily, listAccounts } from './setup';
import { addTransaction } from './transactions';

const TODAY = '2026-12-16';
const K = 1_000_00;

function family() {
  const s = makeStore('aaaa');
  createFamily(s, {
    familyName: 'Test family',
    members: [{ name: 'A', emoji: '😀' }],
    monthStartDay: 1,
    accounts: [
      { name: 'Savings', type: 'bank', openingBalance: 5_00_000_00, ownerIndex: null },
      { name: 'Index fund', type: 'investment', openingBalance: 0, ownerIndex: null },
    ],
  });
  const [bank, fund] = listAccounts(s).map((a) => a.id);
  return { s, bank, fund };
}

/** Six months (Jul–Dec) of salary, rent, Netflix, an SIP transfer, weekly groceries and irregular shopping. */
function history(s: Store, bank: string, fund: string) {
  for (let i = 5; i >= 0; i--) {
    const m = (d: number) => addMonths(`2026-12-${String(d).padStart(2, '0')}`, -i);
    addTransaction(s, { date: m(1), amount: 1_20_000_00, kind: 'income', accountId: bank, categoryId: 'cat-salary' });
    addTransaction(s, { date: m(2), amount: 30 * K, kind: 'expense', accountId: bank, categoryId: 'cat-rent', merchant: 'Ramesh Kumar' });
    addTransaction(s, { date: m(5), amount: 649_00, kind: 'expense', accountId: bank, categoryId: 'cat-subscriptions', merchant: 'NETFLIX.COM' });
    addTransaction(s, { date: m(10), amount: 10 * K, kind: 'transfer', accountId: bank, toAccountId: fund, merchant: 'SIP' });
    // The same groceries every Sunday is a habit, not a bill.
    for (const d of [6, 13])
      addTransaction(s, { date: m(d), amount: 1_200_00, kind: 'expense', accountId: bank, categoryId: 'cat-groceries', merchant: 'DMart' });
  }
}

const rule = (over: Partial<RecurringInput>): RecurringInput => ({
  name: 'Rule',
  kind: 'expense',
  amount: 1_000_00,
  accountId: '',
  toAccountId: null,
  categoryId: null,
  memberId: null,
  merchant: null,
  note: null,
  frequency: 'monthly',
  interval: 1,
  dayOfMonth: 1,
  nextDate: '2027-01-01',
  endDate: null,
  autoPost: true,
  remindDaysBefore: 1,
  active: true,
  ...over,
});

describe('recurring payment detection', () => {
  it('finds salary, rent, an SIP and Netflix, and not weekly groceries', () => {
    const { s, bank, fund } = family();
    history(s, bank, fund);
    const out = recurringSuggestions(s, TODAY);
    expect(out.map((x) => [x.name, x.kind, x.amount, x.steady])).toEqual([
      ['Salary', 'income', 1_20_000_00, true],
      ['Ramesh Kumar', 'expense', 30 * K, true],
      ['Index fund', 'transfer', 10 * K, true],
      ['Netflix', 'expense', 649_00, true],
    ]);
    expect(out.every((x) => x.count === 6 && x.cadence === 'monthly' && !x.isPrivate)).toBe(true);
  });

  it('leaves out what existing rules cover: same payee, same category and amount, same transfer account', () => {
    const { s, bank, fund } = family();
    history(s, bank, fund);
    saveRecurring(s, rule({ name: 'Rent', accountId: bank, categoryId: 'cat-rent', amount: 28 * K }));
    saveRecurring(s, rule({ name: 'Netflix', accountId: bank, categoryId: 'cat-subscriptions', amount: 499_00, active: false }));
    saveRecurring(s, rule({ name: 'SIP', kind: 'transfer', accountId: bank, toAccountId: fund, amount: 5 * K }));
    expect(recurringSuggestions(s, TODAY).map((x) => x.name)).toEqual(['Salary']);
  });

  it('does not let one known service stand for another in the same category', () => {
    const { s, bank, fund } = family();
    history(s, bank, fund);
    saveRecurring(s, rule({ name: 'Spotify', accountId: bank, categoryId: 'cat-subscriptions', amount: 649_00 }));
    expect(recurringSuggestions(s, TODAY).map((x) => x.name)).toContain('Netflix');
  });

  it('"Track it" makes a rule, links the past payments and stops suggesting it', () => {
    const { s, bank, fund } = family();
    history(s, bank, fund);
    const before = cashFlow(s, TODAY)!.dailySpend;
    const netflix = recurringSuggestions(s, TODAY).find((x) => x.name === 'Netflix')!;
    const id = trackSuggestion(s, netflix, TODAY);

    expect(listRecurring(s).find((r) => r.id === id)).toMatchObject({
      name: 'Netflix',
      kind: 'expense',
      amount: 649_00,
      categoryId: 'cat-subscriptions',
      merchant: 'NETFLIX.COM',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 5,
      nextDate: '2027-01-05',
      autoPost: true,
      active: true,
    });
    const linked = s.read
      .select()
      .from(transactions)
      .all()
      .filter((t) => t.recurringId === id);
    expect(linked).toHaveLength(6);
    // Nothing was due, so nothing was posted.
    expect(linked.every((t) => t.source === 'manual')).toBe(true);
    expect(recurringSuggestions(s, TODAY).map((x) => x.name)).not.toContain('Netflix');
    // Past Netflix charges now come on the bill's dates, not in the day-to-day rate as well.
    expect(cashFlow(s, TODAY)!.dailySpend).toBeLessThan(before);
  });

  it('records a variable bill as a reminder, not automatically', () => {
    const { s, bank } = family();
    const amounts = [1_850_00, 2_400_00, 2_100_00, 1_990_00];
    amounts.forEach((amount, i) =>
      addTransaction(s, {
        date: addMonths('2026-12-08', i - 3),
        amount,
        kind: 'expense',
        accountId: bank,
        categoryId: 'cat-utilities',
        merchant: 'BESCOM',
      }),
    );
    const [bill] = recurringSuggestions(s, TODAY);
    const id = trackSuggestion(s, bill, TODAY);
    expect(listRecurring(s).find((r) => r.id === id)).toMatchObject({ amount: 2_045_00, autoPost: false });
  });

  it('"Not regular" is remembered for the family, and on this phone only for private accounts', () => {
    const { s, bank, fund } = family();
    history(s, bank, fund);
    const secret = saveAccount(s, { name: 'My card', type: 'credit_card', ownerId: null, openingBalance: 0, isPrivate: true });
    for (let i = 3; i >= 0; i--) {
      addTransaction(s, {
        date: addMonths('2026-12-12', -i),
        amount: 3 * K,
        kind: 'expense',
        accountId: secret,
        categoryId: 'cat-personal',
        merchant: 'Cult',
      });
    }
    const all = recurringSuggestions(s, TODAY);
    const rent = all.find((x) => x.name === 'Ramesh Kumar')!;
    const gym = all.find((x) => x.name === 'Cult')!;
    expect(gym.isPrivate).toBe(true);

    dismissSuggestion(s, rent, TODAY);
    dismissSuggestion(s, gym, TODAY);
    expect(recurringSuggestions(s, TODAY).map((x) => x.name)).toEqual(['Salary', 'Index fund', 'Netflix']);
    expect(s.getFamilySetting('recurringDismiss-expense:rameshkumar', null)).toEqual({ date: TODAY });
    expect(s.getFamilySetting('recurringDismiss-expense:cult', null)).toBeNull();

    undismissSuggestion(s, rent);
    undismissSuggestion(s, gym);
    expect(recurringSuggestions(s, TODAY)).toHaveLength(all.length);
  });
});
