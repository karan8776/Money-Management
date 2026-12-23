import type { Store } from '@/db/store';
import { partiesOf } from '@/domain/between';
import { periodFor } from '@/domain/period';
import { fakeClock, makeStore } from '@/test/make-store';

import { balancesWithMe, betweenView, defaultPayBack, memberAccount, myPayAccount, owedBy } from './between';
import { cashFlow } from './forecast';
import { addMemberAccount, saveAccount, saveMember } from './manage';
import { markPaid, listRecurring, postDueRecurring, saveRecurring } from './recurring';
import { accountBalances, netWorth, periodTotals } from './reports';
import { createFamily, DEVICE, listAccounts } from './setup';
import { applyEdit, isSure, previewText, saveCaptured } from './sms-capture';
import { addTransaction, deleteTransaction, duplicateTransaction, getTransaction, listTransactions, updateTransaction } from './transactions';

const TODAY = '2026-12-10';
const MONTH = periodFor(TODAY, 1);

/** One person with a bank account who then adds their wife and an account to send her money. */
function family() {
  const clock = fakeClock();
  const s = makeStore('aaaa', clock.now);
  const { memberIds } = createFamily(s, {
    familyName: 'Test family',
    members: [{ name: 'Me', emoji: '😀' }],
    monthStartDay: 1,
    accounts: [
      { name: 'HDFC Savings', type: 'bank', openingBalance: 50_000_00, ownerIndex: 0 },
      { name: 'Joint SBI', type: 'wallet', openingBalance: 10_000_00, ownerIndex: null },
    ],
  });
  const me = memberIds[0];
  const wife = saveMember(s, { name: 'Wife', emoji: '😊', color: '#123456' });
  const hers = addMemberAccount(s, { id: wife, name: 'Wife' });
  const id = (name: string) => listAccounts(s).find((a) => a.name === name)!.id;
  return { s, clock, me, wife, hers, bank: id('HDFC Savings'), joint: id('Joint SBI') };
}

function send(s: Store, from: string, to: string, rupees: number, payBack: boolean, memberId?: string) {
  return addTransaction(s, { date: TODAY, amount: rupees * 100, kind: 'transfer', accountId: from, toAccountId: to, memberId, payBack });
}

describe('money between two members', () => {
  it('an expense for her counts only when it is to be paid back', () => {
    const { s, me, wife, bank } = family();
    const base = { date: TODAY, amount: 2_000_00, kind: 'expense' as const, accountId: bank, memberId: me, forMemberId: wife };
    addTransaction(s, base);
    expect(owedBy(s, me, wife)).toBe(0);
    addTransaction(s, { ...base, payBack: true });
    expect(owedBy(s, me, wife)).toBe(2_000_00);
    expect(owedBy(s, wife, me)).toBe(-2_000_00);
  });

  it('expense, gift and payback: settled, with only the expense as spending and no income', () => {
    const { s, me, wife, hers, bank } = family();
    addTransaction(s, { date: TODAY, amount: 2_000_00, kind: 'expense', accountId: bank, memberId: me, forMemberId: wife, payBack: true });
    send(s, bank, hers, 5_000, false);
    expect(balancesWithMe(s)).toMatchObject([{ member: { id: wife }, balance: 2_000_00 }]);
    const back = { kind: 'transfer' as const, accountId: hers, toAccountId: bank, memberId: me };
    expect(defaultPayBack(s, back)).toBe(true);
    send(s, hers, bank, 2_000, true);
    expect(betweenView(s, wife, MONTH)).toMatchObject({ balance: 0, paidFor: 2_000_00, sent: 5_000_00, received: 2_000_00 });
    expect(betweenView(s, wife, MONTH).payments).toHaveLength(3);
    expect(defaultPayBack(s, back)).toBe(false);
    expect(periodTotals(s, MONTH)).toMatchObject({ expense: 2_000_00, income: 0 });
  });

  it('handles part payments and overpayments', () => {
    const { s, me, wife, hers, bank } = family();
    send(s, bank, hers, 3_000, true);
    send(s, hers, bank, 1_000, true);
    expect(owedBy(s, me, wife)).toBe(2_000_00);
    send(s, hers, bank, 2_500, true);
    expect(owedBy(s, me, wife)).toBe(-500_00);
    // Now you owe her, so the next transfer to her pays that back.
    expect(defaultPayBack(s, { kind: 'transfer', accountId: bank, toAccountId: hers })).toBe(true);
  });

  it('follows edits, deletes and duplicates', () => {
    const { s, me, wife, bank } = family();
    const input = { date: TODAY, amount: 800_00, kind: 'expense' as const, accountId: bank, memberId: me, forMemberId: wife, payBack: true };
    const id = addTransaction(s, input);
    duplicateTransaction(s, id);
    expect(owedBy(s, me, wife)).toBe(1_600_00);
    updateTransaction(s, id, { ...input, amount: 500_00 });
    expect(owedBy(s, me, wife)).toBe(1_300_00);
    // Turned into income: neither for someone nor to be paid back.
    updateTransaction(s, id, { ...input, kind: 'income' });
    expect(getTransaction(s, id)).toMatchObject({ forMemberId: null, payBack: false });
    expect(owedBy(s, me, wife)).toBe(800_00);
    for (const t of listTransactions(s)) deleteTransaction(s, t.id);
    expect(owedBy(s, me, wife)).toBe(0);
  });

  it('a joint account stands for whoever made the payment', () => {
    const { s, me, wife, hers, joint, bank } = family();
    send(s, joint, hers, 1_000, true, me);
    expect(owedBy(s, me, wife)).toBe(1_000_00);
    send(s, bank, joint, 400, true, me);
    expect(owedBy(s, me, wife)).toBe(1_000_00);
    expect(partiesOf({ kind: 'expense', accountId: joint, memberId: me, forMemberId: me }, () => null)).toBeNull();
    expect(partiesOf({ kind: 'income', accountId: hers, memberId: me, forMemberId: wife }, () => wife)).toBeNull();
  });

  it('records a monthly payment once and keeps its choices', () => {
    const { s, me, wife, hers, bank } = family();
    const rule = {
      merchant: null, note: null, frequency: 'monthly' as const, interval: 1, dayOfMonth: 5, nextDate: '2026-12-05',
      endDate: null, remindDaysBefore: 1, active: true, memberId: me, accountId: bank,
    };
    saveRecurring(s, { ...rule, name: 'For home', kind: 'transfer', amount: 5_000_00, toAccountId: hers, categoryId: null, autoPost: true });
    saveRecurring(s, { ...rule, name: 'Her phone', kind: 'expense', amount: 300_00, toAccountId: null, categoryId: null, autoPost: true, forMemberId: wife, payBack: true });
    postDueRecurring(s, TODAY);
    postDueRecurring(s, TODAY);
    expect(betweenView(s, wife, MONTH)).toMatchObject({ balance: 300_00, sent: 5_000_00, paidFor: 300_00 });

    const id = saveRecurring(s, { ...rule, name: 'Gym', kind: 'expense', amount: 1_000_00, toAccountId: null, categoryId: null, autoPost: false, forMemberId: wife, payBack: true });
    markPaid(s, listRecurring(s).find((r) => r.id === id)!, '2026-12-05');
    expect(owedBy(s, me, wife)).toBe(1_300_00);
  });

  it('both phones reach the same balance', () => {
    const { s, clock, me, wife, hers, bank } = family();
    addTransaction(s, { date: TODAY, amount: 2_000_00, kind: 'expense', accountId: bank, memberId: me, forMemberId: wife, payBack: true });
    const b = makeStore('bbbb', clock.now);
    b.applyChanges(s.changesSince({}, { excludePrivate: true }));
    b.setDevice(DEVICE.meMemberId, wife);
    clock.advance(1000);
    send(b, hers, bank, 500, true);
    s.applyChanges(b.changesSince(s.knowledge(), { excludePrivate: true }));
    expect(owedBy(s, me, wife)).toBe(1_500_00);
    expect(balancesWithMe(b)).toMatchObject([{ member: { id: me }, balance: -1_500_00 }]);
  });
});

describe('an account that is not tracked', () => {
  it('stays out of balances, net worth and the forecast', () => {
    const { s, hers, bank } = family();
    const before = netWorth(accountBalances(s, TODAY));
    send(s, bank, hers, 5_000, false);
    expect(accountBalances(s, TODAY).map((b) => b.account.id)).not.toContain(hers);
    expect(accountBalances(s, TODAY, { untracked: true }).map((b) => b.account.id)).toContain(hers);
    expect(netWorth(accountBalances(s, TODAY))).toBe(before - 5_000_00);
    expect(cashFlow(s, TODAY)!.balance).toBe(55_000_00);
  });

  it('is what money to her goes through, and never the account to pay from', () => {
    const { s, wife, hers, bank } = family();
    addTransaction(s, { date: TODAY, amount: 100, kind: 'expense', accountId: bank });
    send(s, hers, bank, 100, false);
    expect(s.getDevice(DEVICE.lastAccountId)).toBe(bank);
    expect(memberAccount(s, wife)?.id).toBe(hers);
    expect(myPayAccount(s)?.id).toBe(bank);
  });

  it('can only be a bank, cash or wallet account', () => {
    const { s, wife } = family();
    const id = saveAccount(s, { name: 'Loan', type: 'loan', ownerId: wife, openingBalance: -100, tracked: false });
    expect(listAccounts(s).find((a) => a.id === id)?.tracked).toBe(true);
  });
});

describe('payments from bank SMS', () => {
  const sent = (rs: string, day: string, ref: string) =>
    `Sent Rs.${rs}\nFrom HDFC Bank A/C *1234\nTo SUNITA DEVI\nOn ${day}/12/26\nRef ${ref}\nNot You?\nCall 18002586161`;
  const got = (rs: string, day: string, ref: string) =>
    `Dear Customer, your HDFC Bank A/c XX1234 is credited with Rs.${rs} on ${day}-Dec-26 from SUNITA DEVI. UPI Ref No ${ref}`;

  it('her account does not change which account a message is matched to', () => {
    const { s, bank } = family();
    // Named for no bank, so it is only found as the one bank account there is.
    saveAccount(s, { name: 'Salary', type: 'bank', ownerId: null, openingBalance: 0 }, bank);
    expect(previewText(s, sent('10.00', '06', '634512345601'), TODAY).items[0].accountId).toBe(bank);
  });

  it('remembers her as a transfer both ways, and counts what she sends as paying back', () => {
    const { s, me, wife, hers, bank } = family();
    addTransaction(s, { date: '2026-12-01', amount: 3_000_00, kind: 'expense', accountId: bank, memberId: me, forMemberId: wife, payBack: true });
    const teach = (text: string) => {
      const { items } = previewText(s, text, TODAY);
      expect(items).toHaveLength(1);
      expect(items[0].kind).not.toBe('transfer');
      const edited = applyEdit(s, items, items[0].id, bank, { kind: 'transfer', categoryId: null, counterAccountId: hers, merchant: items[0].merchant });
      saveCaptured(s, edited.items);
    };
    teach(sent('5,000.00', '02', '634512345602'));
    expect(owedBy(s, me, wife)).toBe(3_000_00);
    teach(got('1,000.00', '03', '634512345603'));
    expect(owedBy(s, me, wife)).toBe(2_000_00);

    const later = previewText(s, [sent('700.00', '08', '634512345604'), got('2,000.00', '09', '634512345605')].join('\n\n'), TODAY).items;
    expect(later.map((i) => [i.kind, i.counterAccountId, isSure(i)])).toEqual([
      ['transfer', hers, true],
      ['transfer', hers, true],
    ]);
    saveCaptured(s, later, { rememberGuesses: false });
    expect(owedBy(s, me, wife)).toBe(0);
    expect(periodTotals(s, MONTH)).toMatchObject({ expense: 3_000_00, income: 0 });
  });
});
