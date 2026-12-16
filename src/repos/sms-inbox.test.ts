import type { Store } from '@/db/store';
import { makeStore } from '@/test/make-store';

import { createFamily, listAccounts } from './setup';
import { previewText, saveCaptured, withAccount } from './sms-capture';
import {
  describeAdded,
  enableCapture,
  inboxPreview,
  ingestMessages,
  isBankSender,
  messageId,
  pendingCount,
  recentAutoAdded,
  resolveReview,
  rewindScan,
  scannedTo,
} from './sms-inbox';
import { listTransactions } from './transactions';

const DAY = 24 * 3600 * 1000;
/** 6 Dec 2026, midday IST. */
const NOW = Date.UTC(2026, 11, 6, 6, 30);

function family(): { s: Store; hdfc: string; card: string } {
  const s = makeStore('aaaa');
  createFamily(s, {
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
  return { s, hdfc: id('HDFC Savings'), card: id('ICICI Card') };
}

const SWIGGY = 'Sent Rs.450.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 05/12/26\nRef 634512345678\nNot You?\nCall 18002586161';
const ZOMATO = 'Sent Rs.320.00\nFrom HDFC Bank A/C *1234\nTo ZOMATO\nOn 06/12/26\nRef 634512349999\nNot You?\nCall 18002586161';
const CARD_SPEND = 'INR 2,499.00 spent using ICICI Bank Card XX5678 on 06-Dec-26 on AMAZON. Avl Limit: INR 47,501.00. If not you, call 1800 2662';
const OTP = '123456 is the OTP for txn of INR 99.00 at UBER. Do not share it with anyone.';

const sms = (body: string, receivedAt = NOW, sender = 'VM-HDFCBK') => ({ sender, body, receivedAt });

/** Teaches the app which account "HDFC ··1234" is: a pasted message reviewed and added to it. */
function rememberHdfc(s: Store, hdfc: string) {
  const item = previewText(s, SWIGGY, '2026-12-06').items[0];
  saveCaptured(s, withAccount(s, [item], item.id, hdfc));
}

describe('bank SMS auto-capture', () => {
  it('reads only bank senders', () => {
    expect(isBankSender('VM-HDFCBK')).toBe(true);
    expect(isBankSender('AX-ICICIT')).toBe(true);
    expect(isBankSender('SBIUPI')).toBe(true);
    expect(isBankSender('+919876543210')).toBe(false);
    expect(isBankSender('09876 543210')).toBe(false);
    expect(isBankSender('friend@example.com')).toBe(false);
    expect(isBankSender('')).toBe(false);
  });

  it('keeps bank transactions once and drops OTPs and messages from people', () => {
    const { s } = family();
    enableCapture(s, { backfill: 'none', autoAdd: true, notify: true }, NOW - DAY);
    const r = ingestMessages(
      s,
      [sms(SWIGGY), sms(SWIGGY.replace(/\n/g, ' '), NOW + 1000), sms(OTP), sms('Sent Rs.100 to you for dinner', NOW, '+919876543210')],
      NOW,
    );
    expect(r).toMatchObject({ kept: 1, autoAdded: 1 });
    // Seen again in a later scan: nothing new.
    expect(ingestMessages(s, [sms(SWIGGY)], NOW).kept).toBe(0);
    expect(listTransactions(s, {}).length).toBe(1);
    expect(messageId(SWIGGY)).toBe(messageId(`  ${SWIGGY.replace(/\n/g, '  ')} `));
  });

  it('adds every new message automatically with its best guess of account and category', () => {
    const { s, hdfc, card } = family();
    enableCapture(s, { backfill: 'none', autoAdd: true, notify: true }, NOW - DAY);
    // ··1234 was never chosen, but HDFC Savings is the only HDFC account: it is used.
    const r = ingestMessages(s, [sms(SWIGGY, NOW - 3600_000), sms(CARD_SPEND, NOW, 'AD-ICICIT')], NOW);
    expect(r.kept).toBe(2);
    expect(r.autoAdded).toBe(2);
    expect(r.added.map((a) => [a.accountId, a.amount, a.newAccount])).toEqual([
      [hdfc, 450_00, false],
      [card, 2_499_00, false],
    ]);
    expect(pendingCount(s)).toBe(0);
    const txs = listTransactions(s, {});
    expect(txs.find((t) => t.amount === 450_00)).toMatchObject({ accountId: hdfc, kind: 'expense', source: 'sms', date: '2026-12-05' });
    expect(recentAutoAdded(s, 7, NOW).map((t) => t.id).sort()).toEqual(txs.map((t) => t.id).sort());
    expect(describeAdded(s, r.added[0])).toMatch(/^₹450(\.00)? to .+ · HDFC Savings/);
  });

  it('creates an account for digits that match no account, and uses it again next time', () => {
    const { s } = family();
    enableCapture(s, { backfill: 'none', autoAdd: true, notify: true }, NOW - DAY);
    const axis = (amount: string, ref: string) => `Rs.${amount} debited from A/c XX9876 on 06-12-26 to VPA chai@okaxis (UPI Ref No ${ref}). -Axis Bank`;
    const r = ingestMessages(s, [sms(axis('20.00', '634500000001'), NOW, 'AX-AXISBK')], NOW);
    expect(r.autoAdded).toBe(1);
    expect(r.added[0].newAccount).toBe(true);
    const created = listAccounts(s).find((a) => a.id === r.added[0].accountId)!;
    expect(created).toMatchObject({ type: 'bank', openingBalance: 0 });
    expect(created.name).toContain('··9876');

    // A second chai of the same amount (another reference) is a new transaction, on the same account.
    const again = ingestMessages(s, [sms(axis('20.00', '634500000002'), NOW + 60_000, 'AX-AXISBK')], NOW);
    expect(again.autoAdded).toBe(1);
    expect(again.added[0]).toMatchObject({ accountId: created.id, newAccount: false });
    expect(listAccounts(s).filter((a) => a.name.includes('9876')).length).toBe(1);
    expect(pendingCount(s)).toBe(0);
  });

  it('keeps a message that looks like a transaction already entered for review', () => {
    const { s, hdfc } = family();
    enableCapture(s, { backfill: 'none', autoAdd: true, notify: true }, NOW - DAY);
    s.insert('transactions', {
      date: '2026-12-05',
      amount: 450_00,
      kind: 'expense',
      accountId: hdfc,
      toAccountId: null,
      categoryId: null,
      memberId: null,
      merchant: 'Swiggy order',
      note: null,
      isShared: true,
      source: 'manual',
      createdAt: new Date(NOW).toISOString(),
    });
    expect(ingestMessages(s, [sms(SWIGGY)], NOW)).toMatchObject({ kept: 1, autoAdded: 0 });
    expect(pendingCount(s)).toBe(1);
  });

  it('remembers digits only for accounts it was sure of', () => {
    const { s, hdfc } = family();
    enableCapture(s, { backfill: 'none', autoAdd: true, notify: true }, NOW - DAY);
    ingestMessages(s, [sms(SWIGGY)], NOW);
    // A second HDFC account: the guess for ··1234 was never remembered, so it isn't sure any more.
    s.insert('accounts', { name: 'HDFC Salary', type: 'bank', openingBalance: 0, ownerId: null, sort: 5 });
    const item = previewText(s, ZOMATO, '2026-12-06').items[0];
    expect(item.accountSure).toBe(false);
    expect(item.accountId).not.toBe(hdfc);
  });

  it('never adds older messages read when turning it on without a review', () => {
    const { s, hdfc } = family();
    rememberHdfc(s, hdfc);
    enableCapture(s, { backfill: '30d', autoAdd: true, notify: true }, NOW);
    expect(scannedTo(s)).toBe(NOW - 30 * DAY);
    const r = ingestMessages(s, [sms(ZOMATO, NOW - 2 * DAY)], NOW);
    expect(r).toMatchObject({ kept: 1, autoAdded: 0 });
    expect(pendingCount(s)).toBe(1);
  });

  it('with auto-add off, everything waits for a review; unticked ones are dismissed', () => {
    const { s, hdfc } = family();
    enableCapture(s, { backfill: 'none', autoAdd: false, notify: true }, NOW - DAY);
    ingestMessages(s, [sms(SWIGGY), sms(ZOMATO)], NOW);
    expect(listTransactions(s, {}).length).toBe(0);
    const items = inboxPreview(s, '2026-12-06').items.map((i) => withAccount(s, [i], i.id, hdfc)[0]);
    const zomato = items.find((i) => i.merchant.toLowerCase().includes('zomato'))!;
    const res = resolveReview(
      s,
      items.map((i) => (i.id === zomato.id ? { ...i, include: false } : i)),
      NOW,
    );
    expect(res).toEqual({ added: 1, dismissed: 1 });
    expect(pendingCount(s)).toBe(0);
    expect(listTransactions(s, {}).map((t) => t.amount)).toEqual([450_00]);
    // A dismissed message isn't brought back by a later scan.
    expect(ingestMessages(s, [sms(ZOMATO)], NOW).kept).toBe(0);
  });

  it('uses the day a message arrived when it has no date of its own', () => {
    const { s } = family();
    enableCapture(s, { backfill: '30d', autoAdd: false, notify: true }, NOW);
    const noDate = 'Rs 50.00 debited from A/c XX1234 for UPI txn to METRO RAIL. Ref 634500001111';
    ingestMessages(s, [sms(noDate, NOW - 3 * DAY)], NOW);
    expect(inboxPreview(s, '2026-12-06').items[0].date).toBe('2026-12-03');
  });

  it('re-sync reads again from further back without adding anything twice or bringing back dismissed ones', () => {
    const { s, hdfc } = family();
    rememberHdfc(s, hdfc);
    enableCapture(s, { backfill: 'none', autoAdd: true, notify: true }, NOW - 10 * DAY);
    ingestMessages(s, [sms(ZOMATO, NOW - DAY)], NOW);
    ingestMessages(s, [sms(CARD_SPEND, NOW - DAY, 'AX-ICICIT')], NOW);
    const before = listTransactions(s, {}).length;
    resolveReview(s, inboxPreview(s, '2026-12-06').items.map((i) => ({ ...i, include: false })), NOW);
    expect(pendingCount(s)).toBe(0);

    rewindScan(s, '180d', NOW);
    expect(scannedTo(s)).toBe(NOW - 180 * DAY);
    // The same messages read again.
    expect(ingestMessages(s, [sms(ZOMATO, NOW - DAY), sms(CARD_SPEND, NOW - DAY, 'AX-ICICIT')], NOW)).toEqual({ kept: 0, autoAdded: 0, added: [] });
    expect(listTransactions(s, {}).length).toBe(before);
    expect(pendingCount(s)).toBe(0);

    rewindScan(s, '365d', NOW);
    expect(scannedTo(s)).toBe(NOW - 365 * DAY);
  });
});
