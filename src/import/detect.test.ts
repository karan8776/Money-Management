import { utf8Encode } from '@/lib/bytes';

import { checkLayout, detectStatement } from './detect';
import { extractRows } from './statement';
import { readTable } from './table';

const read = (csv: string) => {
  const table = readTable(utf8Encode(csv), 'x.csv');
  const d = detectStatement(table);
  const rows = extractRows(table, d.headerRow, d.layout).rows.map((r) => [r.date, r.direction, r.amount, r.description]);
  return { table, d, rows };
};

describe('smart statement detection', () => {
  it('skips title and account lines and reads headings in Hinglish', () => {
    const { d, rows } = read(`Account Statement,,,,
Name: R Sharma,,,,
Period: 01-Nov-2026 to 30-Nov-2026,,,,
,,,,
Sr No,Tarikh,Vivaran,Nikasi,Jama,Shesh
1,02/11/2026,UPI/SWIGGY,450.00,,12000.00
2,03/11/2026,SALARY ACME,,50000.00,62000.00`);
    expect(d.headerRow).toBe(3);
    expect(rows).toEqual([
      ['2026-11-02', 'debit', 45000, 'UPI/SWIGGY'],
      ['2026-11-03', 'credit', 5000000, 'SALARY ACME'],
    ]);
    expect(d.check.confidence).toBe('high');
  });

  it('works out columns with meaningless names from the values and the running balance', () => {
    const { d, rows } = read(`My export
When,What,Col A,Col B,Col C
02/11/2026,UPI-ZOMATO,250.50,,9749.50
03/11/2026,NEFT SALARY,,40000.00,49749.50
04/11/2026,AMAZON,1200.00,,48549.50`);
    expect(d.layout).toMatchObject({ date: 0, description: 1, debit: 2, credit: 3, balance: 4 });
    expect(rows.map((r) => r[1])).toEqual(['debit', 'credit', 'debit']);
    expect(d.check.balanceAgreement).toBe(1);
    expect(d.check.confidence).toBe('high');
  });

  it('tells withdrawal from deposit by the balance even when the columns are swapped and named oddly', () => {
    const { rows } = read(`Generated on 2026-12-01
Posting Dt.,Transaction Remarks,Inflow,Outflow,Running Total
2026-11-02,UPI-ZOMATO,,250.5,749.5
2026-11-03,NEFT SALARY,40000,,40749.5`);
    expect(rows).toEqual([
      ['2026-11-02', 'debit', 25050, 'UPI-ZOMATO'],
      ['2026-11-03', 'credit', 4000000, 'NEFT SALARY'],
    ]);
  });

  it('reads a file with no headings at all', () => {
    const { d, rows } = read(`02/11/2026,UPI-SWIGGY-xyz,-450.00,12000.00
03/11/2026,SALARY ACME,50000.00,62000.00
05/11/2026,AMAZON,-1200,60800`);
    expect(d.headerRow).toBe(-1);
    expect(rows.map((r) => [r[1], r[2]])).toEqual([
      ['debit', 45000],
      ['credit', 5000000],
      ['debit', 120000],
    ]);
  });

  it('reads decimal commas (1.234,50) instead of making amounts 100 times bigger', () => {
    const { d, rows } = read(`Date;Description;Amount;Debit/Credit;Balance
01.11.2026;Rent;15.000,00;D;5.000,00
02.11.2026;Refund;500,00;C;5.500,00`);
    expect(d.layout.decimal).toBe(',');
    expect(rows).toEqual([
      ['2026-11-01', 'debit', 1500000, 'Rent'],
      ['2026-11-02', 'credit', 50000, 'Refund'],
    ]);
  });

  it('picks the narration over a Details column of DEBIT / CREDIT words, and uses that as Dr/Cr', () => {
    const { d, rows } = read(`"Details","Posting Date","Description","Amount","Type","Balance","Check or Slip #"
"DEBIT","11/25/2026","STARBUCKS","-5.40","DEBIT_CARD","1200.00",""
"CREDIT","11/28/2026","PAYROLL","2000.00","ACH_CREDIT","3200.00",""`);
    expect(d.layout).toMatchObject({ date: 1, description: 2, amount: 3, balance: 5, dateOrder: 'MDY' });
    expect(rows).toEqual([
      ['2026-11-25', 'debit', 540, 'STARBUCKS'],
      ['2026-11-28', 'credit', 200000, 'PAYROLL'],
    ]);
  });

  it('checks newest-first statements against the balance read bottom-up', () => {
    const { d } = read(`Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance
05/11/26,AMAZON,1200.00,,60800.00
03/11/26,SALARY,,50000.00,62000.00
02/11/26,SWIGGY,450.00,,12000.00`);
    expect(d.check.balanceAgreement).toBe(1);
  });

  it('is unsure about money direction for one unsigned amount column without a balance', () => {
    const { d } = read(`Statement for card XXXX1234
Date,Merchant Name,INR
05 Nov 2026,AMAZON,1200.00
06 Nov 2026,SWIGGY,450.00`);
    expect(d.layout.amount).toBe(2);
    expect(d.layout.outflowSign).toBe('positive'); // never negative: these are spends
    expect(d.check.directionProven).toBe(false);
    expect(d.check.confidence).not.toBe('high');
  });

  it('marks a wrong layout as low confidence', () => {
    const { table, d } = read(`Date,Narration,Withdrawal,Deposit,Balance
02/11/2026,SWIGGY,450.00,,11550.00
03/11/2026,SALARY,,50000.00,61550.00
05/11/2026,AMAZON,1200.00,,60350.00`);
    const swapped = { ...d.layout, debit: d.layout.credit, credit: d.layout.debit };
    expect(checkLayout(table, d.headerRow, swapped).confidence).toBe('low');
  });
});
