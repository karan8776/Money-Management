import fs from 'node:fs';
import path from 'node:path';

import { utf8Encode } from '@/lib/bytes';
import { createFamily, listAccounts, listCategories } from '@/repos/setup';
import { adjustOpeningBalance, commitImport, openStatement, parseStatement, prepareImport, savedLayouts } from '@/repos/statement-import';
import { accountBalances } from '@/repos/reports';
import { addTransaction, listTransactions } from '@/repos/transactions';
import { makeStore } from '@/test/make-store';

import {
  closingBalance,
  detectDateOrder,
  extractRows,
  findHeaderRow,
  guessLayout,
  merchantFromNarration,
  parseAmount,
  parseDate,
  referenceFromNarration,
} from './statement';
import { readTable, UnsupportedFileError } from './table';

const fixture = (n: string) => new Uint8Array(fs.readFileSync(path.join(__dirname, '__fixtures__', n)));

describe('dates and amounts', () => {
  it('parses Indian statement dates', () => {
    expect(parseDate('05/12/2026', 'DMY')).toBe('2026-12-05');
    expect(parseDate('05-12-26', 'DMY')).toBe('2026-12-05');
    expect(parseDate('05.12.2026 14:22:01', 'DMY')).toBe('2026-12-05');
    expect(parseDate('2026-12-05', 'DMY')).toBe('2026-12-05');
    expect(parseDate('05 Dec 2026', 'DMY')).toBe('2026-12-05');
    expect(parseDate('5-Dec-26', 'DMY')).toBe('2026-12-05');
    expect(parseDate("05 Sept '26", 'DMY')).toBe('2026-09-05');
    expect(parseDate('Dec 5, 2026', 'DMY')).toBe('2026-12-05');
    expect(parseDate('12/05/2026', 'MDY')).toBe('2026-12-05');
    expect(parseDate('46361', 'DMY')).toBe('2026-12-05'); // Excel serial
    expect(parseDate('31/02/2026', 'DMY')).toBeNull();
    expect(parseDate('Opening balance', 'DMY')).toBeNull();
    expect(parseDate('', 'DMY')).toBeNull();
  });

  it('detects day/month order', () => {
    expect(detectDateOrder(['01/12/2026', '25/12/2026'])).toBe('DMY');
    expect(detectDateOrder(['12/01/2026', '12/25/2026'])).toBe('MDY');
    expect(detectDateOrder(['2026/12/01'])).toBe('YMD');
    expect(detectDateOrder(['01/02/2026'])).toBe('DMY');
  });

  it('parses amounts with lakh commas, signs and Dr/Cr', () => {
    expect(parseAmount('1,23,456.78')).toEqual({ paise: 12345678, negative: false, direction: null });
    expect(parseAmount('₹ 450')).toEqual({ paise: 45000, negative: false, direction: null });
    expect(parseAmount('INR 99.5')?.paise).toBe(9950);
    expect(parseAmount('(1,200.00)')).toEqual({ paise: 120000, negative: true, direction: null });
    expect(parseAmount('-450')?.negative).toBe(true);
    expect(parseAmount('450.00 Dr')).toEqual({ paise: 45000, negative: false, direction: 'debit' });
    expect(parseAmount('1200 CR')?.direction).toBe('credit');
    expect(parseAmount('10.005')?.paise).toBe(1001);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('Dr')).toBeNull();
  });
});

describe('narrations', () => {
  it.each([
    ['UPI-SWIGGY-SWIGGY8@YBL-YESB0YBLUPI-634512345678-PAYMENT FROM PHONE', 'Swiggy'],
    ['UPI/DR/634512345678/ZOMATO LTD/YESB/zomato@ybl/Payment', 'Zomato'],
    ['TO TRANSFER-UPI/DR/634512345678/RAHUL KUMAR/SBIN/rahul@oksbi/Payment--', 'Rahul Kumar'],
    ['UPI/P2M/634512345678/BigBasket/Payment/YES BANK', 'Bigbasket'],
    ['NEFT CR-CITI0000001-ACME TECHNOLOGIES PVT LTD-SALARY DEC 2026-CITIN26120212345', 'Acme Technologies'],
    ['POS 512345XXXXXX1234 AMAZON PAY INDIA', 'Amazon Pay India'],
    ['NWD-512345XXXXXX1234-S1AW0123-MUMBAI', 'ATM withdrawal'],
    ['UPI/634512345678/ /netflix.upi@hdfcbank/HDFC', 'Netflix Upi'],
  ])('%s → %s', (narration, merchant) => {
    expect(merchantFromNarration(narration)).toBe(merchant);
  });

  it('finds UPI and NEFT references', () => {
    expect(referenceFromNarration('UPI/DR/634512345678/ZOMATO')).toBe('634512345678');
    expect(referenceFromNarration('NEFT CR-ACME-CITIN26120212345')).toBe('CITIN26120212345');
    expect(referenceFromNarration('Cash deposit')).toBeNull();
  });
});

describe('reading files', () => {
  it('reads an HDFC-style .xls with a preamble', () => {
    const t = readTable(fixture('hdfc.xls'));
    const h = findHeaderRow(t);
    expect(t[h]).toEqual(['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance']);
    const layout = guessLayout(t, h);
    expect(layout).toMatchObject({ date: 0, description: 1, debit: 4, credit: 5, balance: 6, reference: 2, dateOrder: 'DMY' });
    const { rows, errors } = extractRows(t, h, layout);
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.date, r.direction, r.amount])).toEqual([
      ['2026-12-01', 'debit', 452_00],
      ['2026-12-02', 'credit', 1_25_000_00],
      ['2026-12-03', 'debit', 1_299_50],
      ['2026-12-05', 'debit', 2_000_00],
    ]);
    expect(closingBalance(rows)).toEqual({ date: '2026-12-05', balance: 1_71_248_50 });
  });

  it('reads a large .xls with real date cells and continued shared strings', () => {
    const t = readTable(fixture('icici-big.xls'));
    const h = findHeaderRow(t);
    const { rows } = extractRows(t, h, guessLayout(t, h));
    expect(rows).toHaveLength(600);
    expect(rows[0].date).toBe('2026-06-01');
    expect(rows[599].description).toContain('merchant599@okaxis');
    expect(rows[599].description).toContain('₹');
  });

  it('reads .xlsx', () => {
    const t = readTable(fixture('sbi.xlsx'));
    const h = findHeaderRow(t);
    const { rows } = extractRows(t, h, guessLayout(t, h));
    expect(rows.map((r) => [r.date, r.direction, r.amount, merchantFromNarration(r.description)])).toEqual([
      ['2026-12-01', 'debit', 350_50, 'Zomato'],
      ['2026-12-02', 'credit', 15_000_00, 'Priya Sharma'],
    ]);
  });

  it('reads HTML saved as .xls, with a single amount column and Dr/Cr', () => {
    const html = `<html><body><table><tr><td colspan="3">Kotak Mahindra Bank</td></tr>
      <tr><th>Sl. No.</th><th>Transaction Date</th><th>Description</th><th>Amount</th><th>Dr / Cr</th><th>Balance</th></tr>
      <tr><td>1</td><td>01-12-2026</td><td>UPI/SWIGGY/634512345678/Order &amp; pay</td><td>1,250.00</td><td>DR</td><td>8,750.00</td></tr>
      <tr><td>2</td><td>02-12-2026</td><td>Int.Pd:01-09-2026 to 30-11-2026</td><td>312.00</td><td>CR</td><td>9,062.00</td></tr></table></body></html>`;
    const t = readTable(utf8Encode(html), 'statement.xls');
    const h = findHeaderRow(t);
    const layout = guessLayout(t, h);
    expect(layout).toMatchObject({ date: 1, description: 2, amount: 3, drCr: 4, balance: 5, debit: null, credit: null });
    const { rows } = extractRows(t, h, layout);
    expect(rows.map((r) => [r.direction, r.amount, r.description])).toEqual([
      ['debit', 1_250_00, 'UPI/SWIGGY/634512345678/Order & pay'],
      ['credit', 312_00, 'Int.Pd:01-09-2026 to 30-11-2026'],
    ]);
  });

  it('reads CSV with a signed amount, newest first, and wrapped narrations', () => {
    const csv = [
      'Account statement,,',
      'Date,Details,Amount,Balance',
      '03/12/2026,Amazon,-999.00,"9,001.00"',
      '02/12/2026,Refund from,250.00,"10,000.00"',
      ',Flipkart order 123,,',
      '01/12/2026,Opening balance,,"9,750.00"',
      'Total,,,',
    ].join('\n');
    const t = readTable(utf8Encode(csv));
    const h = findHeaderRow(t);
    const { rows, errors } = extractRows(t, h, guessLayout(t, h));
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.date, r.direction, r.amount, r.description])).toEqual([
      ['2026-12-03', 'debit', 999_00, 'Amazon'],
      ['2026-12-02', 'credit', 250_00, 'Refund from Flipkart order 123'],
    ]);
    expect(closingBalance(rows)).toEqual({ date: '2026-12-03', balance: 9_001_00 });
  });

  it('refuses spreadsheets it cannot read with a helpful message', () => {
    expect(() => readTable(utf8Encode('x'), 'budget.numbers')).toThrow(UnsupportedFileError);
  });
});

describe('importing into the app', () => {
  function family() {
    const s = makeStore('aaaa');
    createFamily(s, {
      familyName: 'Sharma family',
      members: [
        { name: 'Karan', emoji: '😀' },
        { name: 'Priya', emoji: '😊' },
      ],
      monthStartDay: 1,
      accounts: [
        { name: 'HDFC Savings', type: 'bank', openingBalance: 50_000_00, ownerIndex: 0 },
        { name: 'ICICI Card', type: 'credit_card', openingBalance: 0, ownerIndex: 0 },
        { name: 'Cash', type: 'cash', openingBalance: 0, ownerIndex: null },
      ],
    });
    const [bank, card, cash] = listAccounts(s).map((a) => a.id);
    return { s, bank, card, cash };
  }
  const catId = (s: ReturnType<typeof makeStore>, name: string) => listCategories(s).find((c) => c.name === name)!.id;

  const statement = [
    'HDFC BANK Ltd.',
    'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance',
    '01/12/26,UPI-SWIGGY-SWIGGY8@YBL-YESB0YBLUPI-634512345678-PAYMENT,0000634512345678,01/12/26,452.00,,"49,548.00"',
    '02/12/26,NEFT CR-CITI0000001-ACME TECHNOLOGIES PVT LTD-SALARY DEC 2026,CITIN26120212345,02/12/26,,"1,25,000.00","1,74,548.00"',
    '03/12/26,UPI-CHAI POINT-CHAI@PAYTM-PYTM0123456-634500000001-UPI,0000634500000001,03/12/26,20.00,,"1,74,528.00"',
    '03/12/26,UPI-CHAI POINT-CHAI@PAYTM-PYTM0123456-634500000002-UPI,0000634500000002,03/12/26,20.00,,"1,74,508.00"',
    '04/12/26,NWD-512345XXXXXX1234-S1AW0123-MUMBAI,0000000012,04/12/26,"2,000.00",,"1,72,508.00"',
    '05/12/26,CC 000512345XXXXXX1234 AUTOPAY SI-TAD,000000000000,05/12/26,"8,000.00",,"1,64,508.00"',
    '06/12/26,POS 512345XXXXXX1234 BIGBASKET,000000000000,06/12/26,"1,850.00",,"1,62,658.00"',
  ].join('\n');

  it('suggests kinds and categories, posts rows, and never imports the same row twice', () => {
    const { s, bank, card, cash } = family();
    // Entered by hand two days before the bank posted it.
    addTransaction(s, { date: '2026-12-04', amount: 1_850_00, kind: 'expense', accountId: bank, merchant: 'BigBasket' });

    const opened = openStatement(s, utf8Encode(statement), 'Acct_Statement.csv');
    expect(opened.name).toBe('HDFC Bank');
    expect(opened.accountId).toBe(bank);
    expect(opened.recognized).toBe(false);
    const parsed = parseStatement(opened, opened.layout);
    expect(parsed.rows).toHaveLength(7);

    const items = prepareImport(s, bank, parsed.rows);
    const by = (m: string) => items.filter((i) => i.merchant === m);
    expect(by('Swiggy')[0]).toMatchObject({ kind: 'expense', categoryId: catId(s, 'Food delivery'), status: 'new' });
    expect(by('Acme Technologies')[0]).toMatchObject({ kind: 'income', categoryId: catId(s, 'Salary') });
    expect(by('Chai Point')).toHaveLength(2);
    expect(new Set(by('Chai Point').map((i) => i.id)).size).toBe(2);
    expect(by('ATM withdrawal')[0]).toMatchObject({ kind: 'transfer', counterAccountId: cash });
    expect(items.find((i) => i.row.amount === 8_000_00)).toMatchObject({ kind: 'transfer', counterAccountId: card });
    expect(by('Bigbasket')[0]).toMatchObject({ status: 'duplicate', include: false, duplicateOf: { date: '2026-12-04', merchant: 'BigBasket' } });

    const out = commitImport(s, { accountId: bank, items, opened, layout: opened.layout, name: opened.name });
    expect(out.imported).toBe(6);
    const imported = listTransactions(s, { accountId: bank }).filter((t) => t.source === 'import');
    expect(imported).toHaveLength(6);
    expect(imported.find((t) => t.merchant === 'Swiggy')?.note).toContain('SWIGGY8@YBL');
    expect(listTransactions(s, { accountId: card })[0]).toMatchObject({ kind: 'transfer', accountId: bank, toAccountId: card, amount: 8_000_00 });

    // The statement started at ₹49,548 + 452 = ₹50,000, which is the opening balance: balances agree.
    expect(out.reconcile).toEqual({ date: '2026-12-06', statement: 1_62_658_00, app: 1_62_658_00, difference: 0 });

    // The layout is remembered, and importing the same file again adds nothing.
    expect(savedLayouts(s).map((l) => l.name)).toEqual(['HDFC Bank']);
    const again = openStatement(s, utf8Encode(statement), 'other-name.csv');
    expect(again.recognized).toBe(true);
    const items2 = prepareImport(s, bank, parseStatement(again, again.layout).rows);
    expect(items2.filter((i) => i.status === 'imported')).toHaveLength(6);
    expect(items2.filter((i) => i.include)).toHaveLength(0);
  });

  it('gives the same ids on the partner phone, so both importing converges', () => {
    const a = family();
    const opened = openStatement(a.s, utf8Encode(statement), 's.csv');
    const ids = prepareImport(a.s, a.bank, parseStatement(opened, opened.layout).rows).map((i) => i.id);
    const ids2 = prepareImport(a.s, a.bank, parseStatement(opened, opened.layout).rows).map((i) => i.id);
    expect(ids).toEqual(ids2);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('reports a balance difference and can fix the starting balance', () => {
    const { s, bank } = family();
    adjustOpeningBalance(s, bank, -10_000_00); // app now thinks the account started at ₹40,000
    const opened = openStatement(s, utf8Encode(statement), 's.csv');
    const items = prepareImport(s, bank, parseStatement(opened, opened.layout).rows);
    const out = commitImport(s, { accountId: bank, items, opened, layout: opened.layout, name: 'HDFC' });
    expect(out.reconcile?.difference).toBe(10_000_00);
    adjustOpeningBalance(s, bank, out.reconcile!.difference);
    expect(accountBalances(s, '2026-12-06').find((b) => b.account.id === bank)?.balance).toBe(1_62_658_00);
  });

  it('treats a payment on a card statement as a transfer from the bank', () => {
    const { s, bank, card } = family();
    const csv = ['Date,Transaction Details,Amount', '10/12/2026,PAYMENT RECEIVED - THANK YOU,8000.00 Cr', '11/12/2026,NETFLIX.COM MUMBAI,649.00'].join('\n');
    const opened = openStatement(s, utf8Encode(csv), 'card.csv');
    const layout = { ...opened.layout, outflowSign: 'positive' as const };
    const items = prepareImport(s, card, parseStatement(opened, layout).rows);
    expect(items[0]).toMatchObject({ kind: 'transfer', counterAccountId: bank });
    expect(items[1]).toMatchObject({ kind: 'expense', categoryId: catId(s, 'Subscriptions') });
  });
});
