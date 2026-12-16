import type { Store } from '@/db/store';
import { makeStore } from '@/test/make-store';

import { saveAccount } from './manage';
import { accountBalances } from './reports';
import { createFamily, listAccounts } from './setup';
import { applyEdit, isSure, previewText, saveCaptured, withAccount } from './sms-capture';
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

  it('remembers the name and category given to a payee with no words in its name (a phone number)', () => {
    const { s } = family();
    const milk = (amt: string, ref: string) => `Sent Rs.${amt} from HDFC Bank A/C *1234 to 9876543210@ybl on 05-12-26. UPI Ref ${ref}`;
    const hdfc1234 = listAccounts(s).find((a) => a.name === 'HDFC Savings')!.id;
    const first = previewText(s, milk('40.00', '634512345671'), TODAY);
    expect(first.items[0]).toMatchObject({ merchant: '9876543210@ybl', categoryId: null });

    // Renamed and categorized in the review.
    const edited = applyEdit(s, first.items, first.items[0].id, hdfc1234, {
      kind: 'expense',
      categoryId: 'cat-groceries',
      counterAccountId: null,
      merchant: 'Ramesh Milk',
    }).items;
    saveCaptured(s, edited);

    const next = previewText(s, milk('45.00', '634512345681'), TODAY).items[0];
    expect(next).toMatchObject({ merchant: 'Ramesh Milk', categoryId: 'cat-groceries', categorySure: true, accountId: hdfc1234, accountSure: true });
    expect(isSure(next)).toBe(true);
    // Shared account: the partner's phone learns it too.
    expect(s.changesSince({}, { excludePrivate: true }).some((c) => c.t === 'family_settings' && c.r.startsWith('smsPayee:'))).toBe(true);
  });

  it('remembers a category for a payee kept under its raw UPI id', () => {
    const { s, hdfc } = family();
    const qr = (amt: string, ref: string) => `Rs.${amt} debited from HDFC Bank A/c XX1234 on 05-12-26 to VPA paytmqr2810050501abcd@paytm. UPI Ref ${ref}`;
    const first = previewText(s, qr('60.00', '634512345672'), TODAY);
    saveCaptured(s, applyEdit(s, first.items, first.items[0].id, hdfc, { ...first.items[0], categoryId: 'cat-dining' }).items);
    const next = previewText(s, qr('70.00', '634512345682'), TODAY).items[0];
    expect(next).toMatchObject({ categoryId: 'cat-dining', categorySure: true });
    expect(isSure(next)).toBe(true);
  });

  it('does not remember payee choices from messages added in the background with the app’s guesses', () => {
    const { s, hdfc } = family();
    const qr = (amt: string, ref: string) => `Rs.${amt} debited from HDFC Bank A/c XX1234 on 05-12-26 to VPA paytmqr2810050501abcd@paytm. UPI Ref ${ref}`;
    const first = previewText(s, qr('60.00', '634512345674'), TODAY);
    // A guessed category saved by the background capture must not come back as certain.
    saveCaptured(s, withAccount(s, first.items, first.items[0].id, hdfc).map((i) => ({ ...i, categoryId: 'cat-dining' })), { rememberGuesses: false });
    expect(previewText(s, qr('70.00', '634512345684'), TODAY).items[0].categorySure).toBe(false);
    expect(s.changesSince({}, { excludePrivate: false }).some((c) => c.t === 'family_settings' && c.r.startsWith('smsPayee:'))).toBe(false);
  });

  it('remembers that money to a payee is a transfer to one of your accounts', () => {
    const { s, hdfc } = family();
    const toSelf = (amt: string, ref: string) => `Sent Rs.${amt} from HDFC Bank A/C *1234 to PRIYA SHARMA on 05-12-26. UPI Ref ${ref}`;
    saveAccount(s, { name: 'Priya Wallet', type: 'wallet', openingBalance: 0, ownerId: null, isPrivate: false });
    const wallet = listAccounts(s).find((a) => a.name === 'Priya Wallet')!.id;
    const first = previewText(s, toSelf('500.00', '634512345673'), TODAY);
    expect(first.items[0].kind).toBe('expense');
    saveCaptured(s, applyEdit(s, first.items, first.items[0].id, hdfc, { kind: 'transfer', categoryId: null, counterAccountId: wallet, merchant: 'Priya Sharma' }).items);

    const next = previewText(s, toSelf('700.00', '634512345683'), TODAY).items[0];
    expect(next).toMatchObject({ kind: 'transfer', counterAccountId: wallet });
    expect(isSure(next)).toBe(true);

    // Changed back to a spend: forgotten.
    saveCaptured(s, applyEdit(s, [next], next.id, hdfc, { kind: 'expense', categoryId: 'cat-gifts', counterAccountId: null, merchant: 'Priya Sharma' }).items);
    expect(previewText(s, toSelf('900.00', '634512345693'), TODAY).items[0]).toMatchObject({ kind: 'expense', counterAccountId: null });
  });

  it('gives other messages from the same payee in the review the same choices', () => {
    const { s, hdfc } = family();
    const milk = (amt: string, ref: string) => `Sent Rs.${amt} from HDFC Bank A/C *1234 to 9876543210@ybl on 05-12-26. UPI Ref ${ref}`;
    const p = previewText(s, [milk('40.00', '634512345601'), milk('45.00', '634512345602'), milk('50.00', '634512345603'), SWIGGY].join('\n\n'), TODAY);
    // The third one was changed by hand first: it keeps its own choice.
    const third = applyEdit(s, p.items, p.items[2].id, hdfc, { ...p.items[2], categoryId: 'cat-dining', merchant: 'Tea stall' }).items;
    const r = applyEdit(s, third, third[0].id, hdfc, { kind: 'expense', categoryId: 'cat-groceries', counterAccountId: null, merchant: 'Ramesh Milk' });
    expect(r.samePayee).toBe(1);
    expect(r.items.map((i) => [i.merchant, i.categoryId])).toEqual([
      ['Ramesh Milk', 'cat-groceries'],
      ['Ramesh Milk', 'cat-groceries'],
      ['Tea stall', 'cat-dining'],
      ['Swiggy', 'cat-delivery'],
    ]);
  });

  it('remembers the account for a bank whose messages name no digits', () => {
    const { s } = family();
    saveAccount(s, { name: 'Kotak Joint', type: 'bank', openingBalance: 0, ownerId: null, isPrivate: false });
    saveAccount(s, { name: 'Kotak Salary', type: 'bank', openingBalance: 0, ownerId: null, isPrivate: false });
    const salary = listAccounts(s).find((a) => a.name === 'Kotak Salary')!.id;
    const msg = (amt: string, ref: string) => `Sent Rs.${amt} from Kotak Bank to Swiggy on 05-12-26. UPI Ref ${ref}`;
    const first = previewText(s, msg('300.00', '634512345674'), TODAY).items[0];
    expect(first).toMatchObject({ accountId: null, accountSure: false });
    saveCaptured(s, withAccount(s, [first], first.id, salary));
    const next = previewText(s, msg('310.00', '634512345684'), TODAY).items[0];
    expect(next).toMatchObject({ accountId: salary, accountSure: true, categoryId: 'cat-delivery' });
    expect(isSure(next)).toBe(true);
  });

  it('uses today for a message without a date or with a future date', () => {
    const { s } = family();
    const p = previewText(s, ['Rs 120 paid to Chai Point via Paytm UPI from HDFC Bank A/c XX1234.', 'Rs 99 paid to Uber from HDFC Bank A/c XX1234 on 25/12/2026.'].join('\n\n'), TODAY);
    expect(p.items.map((i) => i.date)).toEqual([TODAY, TODAY]);
  });
});
