import type { Store } from '@/db/store';
import { makeStore } from '@/test/make-store';

import { saveAccount } from './manage';
import { accountBalances } from './reports';
import { createFamily, listAccounts } from './setup';
import { previewText, saveCaptured, withAccount } from './sms-capture';
import { addTransaction, listTransactions } from './transactions';

const TODAY = '2026-12-06';

function family(): { s: Store; hdfc: string; card: string; cash: string; me: string } {
  const s = makeStore('aaaa');
  const { memberIds } = createFamily(s, {
    familyName: 'Sharma family',
    members: [
      { name: 'Karan', emoji: '😀' },
      { name: 'Priya', emoji: '😊' },
    ],
    monthStartDay: 1,
    accounts: [
      { name: 'HDFC Savings', type: 'bank', openingBalance: 50_000_00, ownerIndex: null },
      { name: 'ICICI Card', type: 'credit_card', openingBalance: 0, ownerIndex: 0 },
      { name: 'Cash', type: 'cash', openingBalance: 2_000_00, ownerIndex: null },
    ],
  });
  const accs = listAccounts(s);
  const id = (name: string) => accs.find((a) => a.name === name)!.id;
  return { s, hdfc: id('HDFC Savings'), card: id('ICICI Card'), cash: id('Cash'), me: memberIds[0] };
}

const SWIGGY = 'Sent Rs.450.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 05/12/26\nRef 634512345678\nNot You?\nCall 18002586161';
const SALARY =
  'Update! INR 50,000.00 deposited in HDFC Bank A/c XX1234 on 01-DEC-26 for NEFT Cr-CITI0000001-ACME TECHNOLOGIES PVT LTD-SALARY.Avl bal INR 1,23,456.78.';
const CARD_SPEND = 'INR 2,499.00 spent using ICICI Bank Card XX5678 on 05-Dec-26 on AMAZON. Avl Limit: INR 47,501.00. If not you, call 1800 2662';

describe('add from text', () => {
  it('matches accounts, suggests categories, skips OTPs and saves as SMS transactions', () => {
    const { s, hdfc, card, me } = family();
    const p = previewText(s, [SWIGGY, SALARY, CARD_SPEND, '123456 is the OTP for txn of INR 99.00 at UBER.'].join('\n\n'), TODAY);
    expect(p.skipped.map((x) => x.reason)).toEqual(['otp']);
    expect(p.items.map((i) => [i.accountId, i.kind, i.categoryId, i.merchant, i.date])).toEqual([
      [hdfc, 'expense', 'cat-delivery', 'Swiggy', '2026-12-05'],
      [hdfc, 'income', 'cat-salary', 'Acme Technologies', '2026-12-01'],
      [card, 'expense', 'cat-shopping', 'Amazon', '2026-12-05'],
    ]);
    expect(p.items.every((i) => i.status === 'new' && i.include)).toBe(true);

    expect(saveCaptured(s, p.items)).toBe(3);
    const txs = listTransactions(s);
    expect(txs).toHaveLength(3);
    expect(txs.every((t) => t.source === 'sms' && t.memberId === me)).toBe(true);
    expect(accountBalances(s, TODAY).find((b) => b.account.id === hdfc)?.balance).toBe(50_000_00 - 450_00 + 50_000_00);

    // The same messages again: already added, nothing new.
    const again = previewText(s, [SWIGGY, SALARY].join('\n\n'), TODAY);
    expect(again.items.map((i) => [i.status, i.include])).toEqual([
      ['added', false],
      ['added', false],
    ]);
    expect(saveCaptured(s, again.items)).toBe(0);
  });

  it('flags a transaction already entered by hand', () => {
    const { s, hdfc } = family();
    addTransaction(s, { date: '2026-12-04', amount: 450_00, kind: 'expense', accountId: hdfc, merchant: 'Swiggy order' });
    const [item] = previewText(s, SWIGGY, TODAY).items;
    expect(item).toMatchObject({ status: 'duplicate', include: false, duplicateOf: { date: '2026-12-04', merchant: 'Swiggy order', source: 'manual' } });
  });

  it('asks for the account when it is unclear, then remembers it for those digits', () => {
    const { s, hdfc } = family();
    saveAccount(s, { name: 'HDFC Salary', type: 'bank', openingBalance: 0, ownerId: null, isPrivate: false });
    const salaryAcc = listAccounts(s).find((a) => a.name === 'HDFC Salary')!.id;

    const first = previewText(s, SWIGGY, TODAY);
    expect(first.items[0]).toMatchObject({ accountId: null, accountSure: false, categoryId: 'cat-delivery' });
    const picked = withAccount(s, first.items, first.items[0].id, salaryAcc);
    expect(picked[0]).toMatchObject({ accountId: salaryAcc, categoryId: 'cat-delivery', status: 'new', include: true });
    saveCaptured(s, picked);

    const next = previewText(s, SALARY, TODAY);
    expect(next.items[0]).toMatchObject({ accountId: salaryAcc, accountSure: true });
    expect(next.items[0].accountId).not.toBe(hdfc);
    // A shared account's digits sync to the partner.
    expect(s.changesSince({}, { excludePrivate: true }).some((c) => c.t === 'family_settings' && c.r.startsWith('smsAccount:'))).toBe(true);
  });

  it('fills in the account for other messages with the same card digits', () => {
    const { s } = family();
    saveAccount(s, { name: 'HDFC Salary', type: 'bank', openingBalance: 0, ownerId: null, isPrivate: false });
    const salaryAcc = listAccounts(s).find((a) => a.name === 'HDFC Salary')!.id;
    const other = 'Sent Rs.80.00\nFrom HDFC Bank A/C *9999\nTo CHAI POINT\nOn 04/12/26\nRef 634512345999\nNot You?\nCall 18002586161';
    const p = previewText(s, [SWIGGY, SWIGGY.replace('450.00', '120.00').replace('5678', '5679'), SALARY, other].join('\n\n'), TODAY);
    expect(p.items.map((i) => i.accountId)).toEqual([null, null, null, null]);

    // The second ··1234 message was unticked: it gets the account but stays unticked.
    const items = p.items.map((i, n) => (n === 1 ? { ...i, include: false } : i));
    const picked = withAccount(s, items, items[0].id, salaryAcc);
    expect(picked.map((i) => [i.accountId, i.accountSure, i.include])).toEqual([
      [salaryAcc, true, true],
      [salaryAcc, true, false],
      [salaryAcc, true, true],
      [null, false, true],
    ]);
    // The salary credit is worked out again for its new account.
    expect(picked[2]).toMatchObject({ kind: 'income', status: 'new' });

    // An account already picked in the review isn't changed by a later pick for the same digits.
    const again = withAccount(s, picked, picked[0].id, listAccounts(s).find((a) => a.name === 'HDFC Savings')!.id);
    expect(again.slice(1, 3).map((i) => i.accountId)).toEqual([salaryAcc, salaryAcc]);
  });

  it('turns ATM cash into a transfer and keeps one transfer for a card bill sent as two messages', () => {
    const { s, hdfc, card, cash } = family();
    const atm = 'Rs.2000 withdrawn at ATM S1AW000123 from HDFC Bank A/cX1234 on 05Dec26. Available Balance Rs.12345.67.';
    const billFromBank = 'Rs 15,000.00 debited from HDFC Bank A/c XX1234 on 05-12-26 towards ICICI Bank Credit Card XX5678 payment.';
    const billOnCard = 'Payment of Rs 15,000.00 received on your ICICI Bank Credit Card XX5678 on 05-12-2026. Thank you';
    const p = previewText(s, [atm, billFromBank, billOnCard].join('\n\n'), TODAY);
    expect(p.items.map((i) => [i.kind, i.accountId, i.counterAccountId, i.status])).toEqual([
      ['transfer', hdfc, cash, 'new'],
      ['transfer', hdfc, card, 'new'],
      ['transfer', card, hdfc, 'duplicate'],
    ]);
    expect(saveCaptured(s, p.items)).toBe(2);
    const card15k = listTransactions(s).find((t) => t.amount === 15_000_00)!;
    expect(card15k).toMatchObject({ kind: 'transfer', accountId: hdfc, toAccountId: card });

    // Later, the card-side message alone is recognized as the transfer already saved.
    expect(previewText(s, billOnCard, TODAY).items[0].status).toBe('duplicate');
  });

  it('keeps a private account’s digits on this phone', () => {
    const { s } = family();
    saveAccount(s, { name: 'My Kotak', type: 'bank', openingBalance: 0, ownerId: null, isPrivate: true });
    saveAccount(s, { name: 'Kotak Joint', type: 'bank', openingBalance: 0, ownerId: null, isPrivate: false });
    const priv = listAccounts(s).find((a) => a.name === 'My Kotak')!.id;
    const msg = 'Sent Rs.300.00 from Kotak Bank AC X9876 to ramesh.kumar@okicici on 05-12-26.UPI Ref 634512345670.';
    const p = previewText(s, msg, TODAY);
    saveCaptured(s, withAccount(s, p.items, p.items[0].id, priv));
    expect(previewText(s, msg.replace('300.00', '310.00'), TODAY).items[0].accountId).toBe(priv);
    expect(s.changesSince({}, { excludePrivate: true }).some((c) => c.t === 'family_settings' && c.r.startsWith('smsAccount:'))).toBe(false);
  });

  it('uses today for a message without a date or with a future date', () => {
    const { s } = family();
    const p = previewText(s, ['Rs 120 paid to Chai Point via Paytm UPI from HDFC Bank A/c XX1234.', 'Rs 99 paid to Uber from HDFC Bank A/c XX1234 on 25/12/2026.'].join('\n\n'), TODAY);
    expect(p.items.map((i) => i.date)).toEqual([TODAY, TODAY]);
  });
});
