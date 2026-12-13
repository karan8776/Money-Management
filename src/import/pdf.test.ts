import fs from 'node:fs';
import path from 'node:path';

import { utf8Encode } from '@/lib/bytes';
import { createFamily, listAccounts } from '@/repos/setup';
import { openStatement, parseStatement } from '@/repos/statement-import';
import { makeStore } from '@/test/make-store';

import { PasswordError, PdfReadError, readPdf } from './pdf';
import { rc4 } from './pdf/crypt';
import { detectStatement } from './detect';
import { closingBalance, extractRows, merchantFromNarration } from './statement';
import { readTable } from './table';

/** Sample statements with made-up data, made with reportlab, pikepdf and Chromium's "Save as PDF". */
const fixture = (n: string) => new Uint8Array(fs.readFileSync(path.join(__dirname, '__fixtures__', 'pdf', n)));

function read(name: string, password?: string) {
  const table = readTable(fixture(name), name, { password });
  const d = detectStatement(table);
  const { rows, errors } = extractRows(table, d.headerRow, d.layout);
  const sum = (dir: string) => rows.filter((r) => r.direction === dir).reduce((s, r) => s + r.amount, 0);
  return { table, d, rows, errors, debits: sum('debit'), credits: sum('credit') };
}

describe('PDF statements', () => {
  it('reads withdrawal / deposit columns over several pages, with wrapped narrations', () => {
    const { table, d, rows, debits, credits } = read('columns.pdf');
    expect(table[d.headerRow]).toEqual(['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance']);
    expect(d.layout).toMatchObject({ date: 0, description: 1, reference: 2, debit: 4, credit: 5, balance: 6, dateOrder: 'DMY' });
    expect(d.check).toMatchObject({ balanceAgreement: 1, confidence: 'high' });
    expect(rows).toHaveLength(70);
    expect(rows[0]).toMatchObject({
      date: '2026-04-02',
      amount: 3_213_53,
      direction: 'debit',
      description: 'UPI-BESCOM BILL-bescom84@ybl-YESB0YBLUPI-177516799952-PAYMENT',
      reference: '5826799443740708',
      balance: 49_126_97,
    });
    expect(rows.find((r) => r.direction === 'credit')?.description).toBe('NEFT CR-CITI0000001-ACME TECHNOLOGIES PVT LTD-SALARY Apr 2026');
    expect([debits, credits]).toEqual([3_81_363_46, 9_20_000_00]);
    expect(closingBalance(rows)).toEqual({ date: '2026-05-26', balance: 5_90_977_04 });
    // The summary under the table is not taken as more of the last narration.
    expect(rows[69].description).toBe('UPI-NETFLIX-netflix38@ybl-YESB0YBLUPI-220535211159-PAYMENT');
  });

  it('reads embedded fonts, headings over two lines and narrations centred on their row', () => {
    const { table, d, rows, debits, credits } = read('truetype-landscape.pdf');
    expect(table[d.headerRow]).toEqual(['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Debit', 'Credit', 'Balance']);
    expect(d.check.balanceAgreement).toBe(1);
    expect(rows).toHaveLength(40);
    expect(rows[0]).toMatchObject({ date: '2026-04-02', amount: 11_789_27, direction: 'debit', balance: 40_551_23 });
    expect(rows[0].description).toBe('UPI HP PETROL PUMP-hp60@ybl-YESB0YBLUPI-660286353526-PAYMENT');
    expect([debits, credits]).toEqual([1_89_049_68, 4_20_000_00]);
  });

  it('reads monospaced statements printed as plain lines', () => {
    const { d, rows, debits, credits } = read('monospace.pdf');
    expect(d.layout).toMatchObject({ date: 0, description: 1, debit: 2, credit: 3, balance: 4 });
    expect(rows).toHaveLength(25);
    expect([debits, credits]).toEqual([1_39_225_56, 3_75_000_00]);
    expect(closingBalance(rows)?.balance).toBe(2_88_114_94);
  });

  it('reads a web page saved as PDF: one amount column with Dr / Cr and dates that wrap', () => {
    const { d, rows, errors, debits, credits } = read('html-print.pdf');
    expect(d.layout).toMatchObject({ date: 1, description: 2, amount: 3, balance: 4 });
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(60);
    expect(rows[59]).toMatchObject({ date: '2026-05-03', amount: 6_680_73, direction: 'debit', balance: 1_77_328_75 });
    expect(rows[59].description).toBe('UPI/DR/410245598484/Amazon Pay India Private Limited/YESB/amazon@ybl/Payment');
    expect(merchantFromNarration(rows[59].description)).toBe('Amazon Pay India Private Limited');
    expect([debits, credits]).toEqual([3_87_671_25, 5_40_000_00]);
  });

  it('opens password-protected statements', () => {
    expect(() => readTable(fixture('columns-aes256.pdf'))).toThrow(PasswordError);
    try {
      readTable(fixture('columns-aes256.pdf'), '', { password: 'wrong' });
    } catch (e) {
      expect(e).toBeInstanceOf(PasswordError);
      expect((e as PasswordError).wrongPassword).toBe(true);
    }
    const expected = read('columns.pdf').rows;
    expect(read('columns-aes256.pdf', 'RAHU0101').rows).toEqual(expected); // AES-256, user password
    expect(read('columns-aes256.pdf', 'bank-owner').rows).toEqual(expected); // owner password
    expect(read('columns-rc4.pdf', '1234').rows).toEqual(expected); // RC4 128-bit
    expect(read('columns-rc4-40.pdf', 'pw').rows).toEqual(expected); // RC4 40-bit
    expect(read('columns-aes128-nopass.pdf').rows).toEqual(expected); // AES-128 with an empty password
  });

  it('opens through the statement import flow, asking for the password', () => {
    const s = makeStore('aaaa');
    createFamily(s, {
      familyName: 'Verma family',
      members: [{ name: 'Rahul', emoji: '😀' }],
      monthStartDay: 1,
      accounts: [{ name: 'Savings', type: 'bank', openingBalance: 0, ownerIndex: 0 }],
    });
    expect(() => openStatement(s, fixture('columns-aes256.pdf'), 'statement.pdf')).toThrow(PasswordError);
    const opened = openStatement(s, fixture('columns-aes256.pdf'), 'statement.pdf', 'RAHU0101');
    expect(opened.check.confidence).toBe('high');
    expect(opened.accountId).toBe(listAccounts(s)[0].id);
    expect(parseStatement(opened, opened.layout).rows).toHaveLength(70);
  });

  it('explains PDFs it cannot read', () => {
    expect(() => readTable(utf8Encode('%PDF-1.7 ...'))).toThrow(PdfReadError);
    const blank =
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R>>endobj\n4 0 obj<</Length 30>>stream\n' +
      'q 595 0 0 842 0 0 cm /Im1 Do Q\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
    expect(() => readPdf(utf8Encode(blank))).toThrow(/scanned image/);
  });

  it('reads what it can from a cut-off file', () => {
    const whole = fixture('monospace.pdf');
    const cut = whole.subarray(0, Math.floor(whole.length * 0.6));
    let rows = 0;
    try {
      const t = readTable(cut);
      const d = detectStatement(t);
      rows = extractRows(t, d.headerRow, d.layout).rows.length;
    } catch (e) {
      expect(e).toBeInstanceOf(PdfReadError);
    }
    expect(rows).toBeLessThanOrEqual(25);
  });

  it('reads simple fonts with Differences, TJ spacing and text matrices', () => {
    const content =
      'BT /F1 10 Tf 1 0 0 1 40 700 Tm (Date) Tj 100 0 Td (Details) Tj 200 0 Td (Amount) Tj 80 0 Td (Balance) Tj ET\n' +
      'BT /F1 10 Tf 40 680 Td (01/12/2026) Tj 100 0 Td [(Sw) 20 (iggy) -250 (order)] TJ 200 0 Td (450.00) Tj 80 0 Td (9,550.00) Tj ET\n' +
      'BT /F1 10 Tf 40 665 Td (02/12/2026) Tj 100 0 Td (Salary \\001 credit) Tj 200 0 Td (-1,000.00) Tj 80 0 Td (8,550.00) Tj ET\n';
    const pdf =
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>endobj\n' +
      `4 0 obj<</Length ${content.length}>>stream\n${content}endstream endobj\n` +
      '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding<</Type/Encoding/Differences[1/rupee]>>>>endobj\n' +
      'trailer<</Root 1 0 R>>\n%%EOF';
    expect(readPdf(utf8Encode(pdf))).toEqual([
      ['Date', 'Details', 'Amount', 'Balance'],
      ['01/12/2026', 'Swiggy order', '450.00', '9,550.00'],
      ['02/12/2026', 'Salary ₹ credit', '-1,000.00', '8,550.00'],
    ]);
  });

  it('has a correct RC4', () => {
    // Test vector: RC4("Key", "Plaintext") = BBF316E8D940AF0AD3
    expect(Buffer.from(rc4(utf8Encode('Key'), utf8Encode('Plaintext'))).toString('hex')).toBe('bbf316e8d940af0ad3');
  });
});
