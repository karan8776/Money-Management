import { emiFor } from '@/domain/loans';
import { deriveKey, familyKdf } from '@/sync/envelope';
import { buildSyncFile, importFile } from '@/sync/family-sync';
import { makeStore } from '@/test/make-store';
import type { Store } from '@/db/store';

import {
  debtSummary,
  EMI_CATEGORY_ID,
  findDuplicateLoanPayment,
  financialYearStart,
  lastLoanPayment,
  loanPayments,
  paidThisFinancialYear,
  recordLoanPayment,
  setOutstanding,
} from './debts';
import { saveAccount } from './manage';
import { listRecurring, markPaid, postDueRecurring, saveRecurring } from './recurring';
import { accountBalances, periodTotals } from './reports';
import { createFamily, familyId, listAccounts } from './setup';
import { addTransaction, deleteTransaction, listTransactions } from './transactions';

function family(node = 'aaaa'): { s: Store; bank: string; card: string } {
  const s = makeStore(node);
  createFamily(s, {
    familyName: 'Test family',
    members: [{ name: 'A', emoji: '😀' }, { name: 'B', emoji: '😊' }],
    monthStartDay: 1,
    accounts: [
      { name: 'Savings', type: 'bank', openingBalance: 5_00_000_00, ownerIndex: null },
      { name: 'Card', type: 'credit_card', openingBalance: -20_000_00, ownerIndex: 0 },
    ],
  });
  const [bank, card] = listAccounts(s).map((a) => a.id);
  return { s, bank, card };
}

const owed = (s: Store, id: string) => -accountBalances(s).find((b) => b.account.id === id)!.balance;

function homeLoan(s: Store): string {
  return saveAccount(s, {
    name: 'SBI home loan',
    type: 'loan',
    ownerId: null,
    openingBalance: -30_00_000_00,
    rateBp: 850,
    emi: emiFor(30_00_000_00, 8.5, 240),
    loanAmount: 40_00_000_00,
    loanKind: 'home',
  });
}

describe('loan payments', () => {
  it('splits an EMI into interest (an expense) and principal (reduces what is owed)', () => {
    const { s, bank } = family();
    const loan = homeLoan(s);
    const emi = emiFor(30_00_000_00, 8.5, 240);
    const r = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-12-05', amount: emi });
    // A month's interest on ₹30 lakh at 8.5% = ₹21,250.
    expect(r.interest).toBe(21_250_00);
    expect(r.principal).toBe(emi - 21_250_00);
    expect(owed(s, loan)).toBe(30_00_000_00 - r.principal);
    expect(accountBalances(s).find((b) => b.account.id === bank)!.balance).toBe(5_00_000_00 - emi);

    const txs = listTransactions(s, {});
    const interestTx = txs.find((t) => t.id === `${r.id}-i`)!;
    expect(interestTx).toMatchObject({ kind: 'expense', amount: 21_250_00, categoryId: EMI_CATEGORY_ID, merchant: 'SBI home loan' });
    expect(periodTotals(s, { start: '2026-12-01', end: '2027-01-01', label: '', rangeLabel: '' }).expense).toBe(21_250_00);

    // The next month's interest is on the lower balance.
    const r2 = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2027-01-05', amount: emi });
    expect(r2.interest).toBeLessThan(r.interest);
    expect(loanPayments(s, loan).map((p) => [p.date, p.interest])).toEqual([
      ['2027-01-05', r2.interest],
      ['2026-12-05', r.interest],
    ]);
    expect(lastLoanPayment(s, loan)).toBe('2027-01-05');
  });

  it('totals the financial year for tax', () => {
    const { s, bank } = family();
    const loan = homeLoan(s);
    expect(financialYearStart('2027-03-31')).toBe('2026-04-01');
    expect(financialYearStart('2027-04-01')).toBe('2027-04-01');
    recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-03-05', amount: 30_000_00 });
    const a = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-12-05', amount: 30_000_00 });
    const b = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2027-01-05', amount: 30_000_00 });
    const fy = paidThisFinancialYear(s, loan, '2027-01-10');
    expect(fy.from).toBe('2026-04-01');
    expect(fy.interest).toBe(a.interest + b.interest);
    expect(fy.principal).toBe(a.principal + b.principal);
  });

  it('sets what is owed from the lender’s statement', () => {
    const { s, bank } = family();
    const loan = homeLoan(s);
    recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-12-05', amount: 30_000_00 });
    setOutstanding(s, loan, 29_50_000_00, '2026-12-13');
    expect(owed(s, loan)).toBe(29_50_000_00);
    expect(() => setOutstanding(s, loan, -1, '2026-12-13')).toThrow();
  });

  it('splits recurring EMIs into a loan, once per date, on either phone', () => {
    const { s, bank } = family();
    const loan = homeLoan(s);
    const rule = saveRecurring(s, {
      name: 'Home loan EMI',
      kind: 'transfer',
      amount: 26_035_00,
      accountId: bank,
      toAccountId: loan,
      categoryId: null,
      memberId: null,
      merchant: null,
      note: null,
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 5,
      nextDate: '2026-11-05',
      endDate: null,
      autoPost: true,
      remindDaysBefore: 1,
      active: true,
    });
    expect(postDueRecurring(s, '2026-12-13')).toBe(2);
    expect(postDueRecurring(s, '2026-12-13')).toBe(0);
    const pays = loanPayments(s, loan);
    expect(pays.map((p) => p.date)).toEqual(['2026-12-05', '2026-11-05']);
    expect(pays.every((p) => p.interest > 0 && p.principal + p.interest === 26_035_00)).toBe(true);
    expect(listTransactions(s, {}).find((t) => t.id === `rec-${rule}-2026-11-05-i`)?.kind).toBe('expense');

    // A transfer to a card is a bill payment and is never split.
    const { s: s2, bank: b2, card } = family();
    saveRecurring(s2, {
      name: 'Card bill',
      kind: 'transfer',
      amount: 5_000_00,
      accountId: b2,
      toAccountId: card,
      categoryId: null,
      memberId: null,
      merchant: null,
      note: null,
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 5,
      nextDate: '2026-12-05',
      endDate: null,
      autoPost: true,
      remindDaysBefore: 1,
      active: true,
    });
    postDueRecurring(s2, '2026-12-13');
    expect(listTransactions(s2, {}).map((t) => [t.kind, t.amount])).toEqual([['transfer', 5_000_00]]);
  });

  it('splits a remind-only EMI when marked paid', () => {
    const { s, bank } = family();
    const loan = homeLoan(s);
    const id = saveRecurring(s, {
      name: 'EMI',
      kind: 'transfer',
      amount: 26_035_00,
      accountId: bank,
      toAccountId: loan,
      categoryId: null,
      memberId: null,
      merchant: null,
      note: null,
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 5,
      nextDate: '2026-12-05',
      endDate: null,
      autoPost: false,
      remindDaysBefore: 1,
      active: true,
    });
    const rule = listRecurring(s).find((r) => r.id === id)!;
    markPaid(s, rule, '2026-12-05');
    const [p] = loanPayments(s, loan);
    expect(p.interest).toBe(21_250_00);
    expect(p.principal).toBe(26_035_00 - 21_250_00);
  });
});

describe('debt summary', () => {
  it('plans loans and cards that carry a balance; card dues paid in full cost nothing', () => {
    const { s, bank, card } = family();
    const loan = homeLoan(s);
    for (const m of ['09', '10', '11']) addTransaction(s, { date: `2026-${m}-01`, amount: 1_00_000_00, kind: 'income', accountId: bank });

    let sum = debtSummary(s, '2026-12-13');
    expect(sum.loans.map((d) => d.account.id)).toEqual([loan]);
    expect(sum.cards).toEqual([]);
    expect(sum.cardDues).toBe(20_000_00);
    expect(sum.owed).toBe(30_20_000_00);
    expect(sum.avgIncome).toBe(1_00_000_00);
    expect(sum.emiToIncomePct).toBe(26);
    expect(sum.debtFreeMonths).toBe(240);
    expect(sum.loans[0].paidPct).toBe(25);
    expect(sum.loans[0].payoffDate).toBe('2046-12-13');

    // A card with a rate carries a balance: planned with the assumed 5% minimum.
    saveAccount(s, { name: 'Card', type: 'credit_card', ownerId: null, openingBalance: -20_000_00, rateBp: 4200 }, card);
    sum = debtSummary(s, '2026-12-13');
    expect(sum.cards[0]).toMatchObject({ payment: 1_000_00, paymentAssumed: true, ratePct: 42 });
    expect(sum.cardDues).toBe(0);
    expect(sum.plannable).toHaveLength(2);

    // A loan without an EMI can't be planned.
    saveAccount(s, { name: 'Gold loan', type: 'loan', ownerId: null, openingBalance: -1_00_000_00, rateBp: 1000 });
    sum = debtSummary(s, '2026-12-13');
    expect(sum.loans.find((d) => d.account.name === 'Gold loan')!.needsDetails).toBe(true);
    expect(sum.debtFreeMonths).toBeNull();
  });

  it('syncs loan details to the partner', async () => {
    const { s } = family('aaaa');
    const key = await deriveKey('pass phrase', familyKdf(familyId(s)!));
    const loan = homeLoan(s);
    const partner = makeStore('bbbb');
    importFile(partner, (await buildSyncFile(s, { deviceName: 'A', key })).bytes, key);
    expect(listAccounts(partner).find((a) => a.id === loan)).toMatchObject({ rateBp: 850, loanAmount: 40_00_000_00, loanKind: 'home' });
  });
});

describe('deleting and duplicate loan payments', () => {
  it('deletes both halves of an EMI when either half is deleted', () => {
    const { s, bank } = family();
    const loan = homeLoan(s);
    const before = owed(s, loan);
    const emi = emiFor(30_00_000_00, 8.5, 240);
    const a = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-12-03', amount: emi });
    const b = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-12-03', amount: emi });
    expect(loanPayments(s, loan)).toHaveLength(2);

    // From the loan screen: the principal half.
    deleteTransaction(s, a.id);
    // From Activity: the interest half.
    deleteTransaction(s, `${b.id}-i`);

    expect(loanPayments(s, loan)).toHaveLength(0);
    expect(listTransactions(s).filter((t) => t.id.startsWith(a.id) || t.id.startsWith(b.id))).toHaveLength(0);
    expect(owed(s, loan)).toBe(before);
  });

  it('leaves unrelated transactions alone', () => {
    const { s, bank } = family();
    const id = addTransaction(s, { date: '2026-12-03', amount: 500_00, kind: 'expense', accountId: bank, categoryId: null });
    const other = addTransaction(s, { date: '2026-12-03', amount: 700_00, kind: 'expense', accountId: bank, categoryId: null });
    deleteTransaction(s, id);
    expect(listTransactions(s).map((t) => t.id)).toContain(other);
  });

  it('flags a second EMI into a loan within ~20 days', () => {
    const { s, bank } = family();
    const loan = homeLoan(s);
    const acc = listAccounts(s).find((x) => x.id === loan)!;
    const emi = emiFor(30_00_000_00, 8.5, 240);
    expect(findDuplicateLoanPayment(s, acc, '2026-12-03', emi)).toBeNull();
    const r = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-12-03', amount: emi });
    expect(findDuplicateLoanPayment(s, acc, '2026-12-03', emi)?.id).toBe(r.id);
    expect(findDuplicateLoanPayment(s, acc, '2026-12-10', 5_000_00)?.id).toBe(r.id);
    // Next month's EMI is not a duplicate.
    expect(findDuplicateLoanPayment(s, acc, '2027-01-03', emi)).toBeNull();
    // Once deleted, it no longer counts.
    deleteTransaction(s, r.id);
    expect(findDuplicateLoanPayment(s, acc, '2026-12-03', emi)).toBeNull();
  });

  it('flags a card payment only when the same amount is paid the same day', () => {
    const { s, bank, card } = family();
    const acc = listAccounts(s).find((x) => x.id === card)!;
    addTransaction(s, { date: '2026-12-03', amount: 5_000_00, kind: 'transfer', accountId: bank, toAccountId: card });
    expect(findDuplicateLoanPayment(s, acc, '2026-12-03', 5_000_00)).not.toBeNull();
    expect(findDuplicateLoanPayment(s, acc, '2026-12-03', 3_000_00)).toBeNull();
    expect(findDuplicateLoanPayment(s, acc, '2026-12-04', 5_000_00)).toBeNull();
  });
});
