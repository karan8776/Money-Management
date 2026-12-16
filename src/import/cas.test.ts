import fs from 'node:fs';
import path from 'node:path';

import { casDate, NotCasError, parseCasLines, readCas, schemeHeading } from './cas';
import { PasswordError } from './pdf';

/** Made-up statements in the CAMS / KFintech consolidated layout, made with reportlab and pikepdf. */
const fixture = (n: string) => new Uint8Array(fs.readFileSync(path.join(__dirname, '__fixtures__', 'pdf', n)));
const PASSWORD = 'Anil@1234';

describe('CAS: detailed statement', () => {
  const cas = readCas(fixture('cas-detailed.pdf'), PASSWORD);
  const byIsin = (isin: string) => cas.funds.find((f) => f.isin === isin)!;

  it('needs the password chosen when asking for it', () => {
    expect(() => readCas(fixture('cas-detailed.pdf'))).toThrow(PasswordError);
    expect(() => readCas(fixture('cas-detailed.pdf'), 'wrong')).toThrow(PasswordError);
  });

  it('reads the period, the investor and every fund', () => {
    expect(cas).toMatchObject({ kind: 'detailed', from: '2021-04-01', to: '2026-11-30', investor: 'ANIL KUMAR' });
    expect(cas.funds.map((f) => f.name)).toEqual([
      'Axis ELSS Tax Saver Fund - Direct Growth',
      'Parag Parikh Flexi Cap Fund - Direct Plan Growth',
      'HDFC Liquid Fund - Direct Plan - Growth Option',
      'Aditya Birla Sun Life ELSS Tax Saver Fund-(ELSS U/S 80C of IT ACT) - Growth-Direct Plan',
      'SBI Equity Hybrid Fund - Direct Plan - IDCW',
    ]);
    // The market values add up to the portfolio summary's total.
    expect(cas.funds.reduce((s, f) => s + f.value, 0)).toBe(6_35_852_99);
    expect(cas.funds.every((f) => f.unitsAgree)).toBe(true);
  });

  it('reads a monthly SIP with its stamp duty', () => {
    const axis = byIsin('INF846K01EW2');
    expect(axis).toMatchObject({
      amc: 'Axis Mutual Fund',
      folio: '91012345678/0',
      holder: 'ANIL KUMAR',
      rta: 'KFINTECH',
      openingUnits: 0,
      closingUnits: 1645.431,
      nav: 95.4567,
      valueDate: '2026-11-30',
      cost: 1_11_994_40,
      value: 1_57_067_41,
    });
    expect(axis.transactions).toHaveLength(113);
    expect(axis.transactions[0]).toEqual({
      date: '2022-04-10',
      description: 'Systematic Investment (1)',
      amount: 1_999_90,
      units: 38.386,
      nav: 52.1,
      balance: 38.386,
      flow: -1_999_90,
    });
    expect(axis.transactions[1]).toMatchObject({ description: '*** Stamp Duty ***', amount: 10, units: null, flow: -10 });
    // A line that moves no money.
    expect(axis.transactions.find((t) => /address/i.test(t.description))).toMatchObject({ amount: null, flow: 0 });
    // 56 instalments of ₹2,000 (₹1,999.90 into units and ₹0.10 stamp duty).
    expect(axis.transactions.reduce((s, t) => s + t.flow, 0)).toBe(-1_12_000_00);
  });

  it('reads redemptions in brackets as money paid out', () => {
    const ppfas = byIsin('INF879O01027');
    const redemption = ppfas.transactions.find((t) => /redemption/i.test(t.description))!;
    expect(redemption).toMatchObject({ date: '2025-08-12', amount: -30_000_00, units: -411.546, flow: 30_000_00 });
    expect(ppfas.transactions.find((t) => /stt/i.test(t.description))?.flow).toBe(-30);
    const liquid = byIsin('INF179KB1HP9');
    expect(liquid).toMatchObject({ closingUnits: 0, value: 0, cost: 0 });
  });

  it('keeps a scheme name that wraps onto a second line, and units held before the period', () => {
    const absl = byIsin('INF209K01UN8');
    expect(absl).toMatchObject({ folio: '1039876543/21', rta: 'CAMS', openingUnits: 250, closingUnits: 1258.956 });
  });

  it('counts IDCW paid as money out and reinvested IDCW as none', () => {
    const sbi = byIsin('INF200K01SK2');
    expect(sbi.holder).toBe('SUNITA KUMAR');
    const paid = sbi.transactions.filter((t) => /paid/i.test(t.description));
    expect(paid.map((t) => t.flow)).toEqual([2_399_88, 2_697_81]);
    expect(sbi.transactions.find((t) => /reinvest/i.test(t.description))).toMatchObject({ units: 75.342, flow: 0 });
  });
});

describe('CAS: summary', () => {
  it('reads holdings on a date, with names that wrap in their cell', () => {
    const cas = readCas(fixture('cas-summary.pdf'));
    expect(cas).toMatchObject({ kind: 'summary', from: null, to: '2026-11-30', investor: 'ANIL KUMAR' });
    expect(cas.funds).toHaveLength(4);
    expect(cas.funds[1]).toMatchObject({
      folio: '12345678',
      isin: 'INF879O01027',
      name: 'Parag Parikh Flexi Cap Fund - Direct Plan Growth',
      cost: 1_34_250_86,
      closingUnits: 3211.819,
      nav: 88.5033,
      value: 2_84_256_58,
      rta: 'CAMS',
      transactions: [],
    });
    expect(cas.funds[2].name).toBe('Aditya Birla Sun Life ELSS Tax Saver Fund-(ELSS U/S 80C of IT ACT) - Growth-Direct Plan');
  });
});

describe('CAS: lines', () => {
  it('turns down other PDFs', () => {
    expect(() => readCas(fixture('columns.pdf'))).toThrow(NotCasError);
    expect(() => readCas(new Uint8Array([1, 2, 3]))).toThrow(NotCasError);
  });

  it('reads closing figures that wrap, lines without an amount and Indian digit grouping', () => {
    const cas = parseCasLines([
      ['Consolidated Account Statement'],
      ['01-Jan-2026 To 31-Mar-2026'],
      ['Mirae Asset Mutual Fund'],
      ['Folio No: 7990001111', 'PAN: ABCDE1234F'],
      ['RAVI'],
      ['MA049-Mirae Asset Large Cap Fund - Direct Plan - Growth (Non-Demat) - ISIN: INF769K01BI1', 'Registrar : KFINTECH'],
      ['Opening Unit Balance: 0.000'],
      ['05-Jan-2026', 'Purchase', '1,00,000.00', '1,000.000', '100.0000', '1,000.000'],
      ['10-Feb-2026', 'Bonus', '100.000', '1,100.000'],
      ['Closing Unit Balance: 1,100.000'],
      ['NAV on 31-Mar-2026: INR 95.0000', 'Total Cost Value: 1,00,000.00'],
      ['Market Value on 31-Mar-2026: INR 1,04,500.00'],
    ]);
    expect(cas.funds).toHaveLength(1);
    expect(cas.funds[0]).toMatchObject({
      amc: 'Mirae Asset Mutual Fund',
      folio: '7990001111',
      holder: 'RAVI',
      name: 'Mirae Asset Large Cap Fund - Direct Plan - Growth',
      isin: 'INF769K01BI1',
      rta: 'KFINTECH',
      closingUnits: 1100,
      cost: 1_00_000_00,
      value: 1_04_500_00,
      unitsAgree: true,
    });
    expect(cas.funds[0].transactions[1]).toMatchObject({ description: 'Bonus', amount: null, units: 100, balance: 1100, flow: 0 });
  });

  it('splits a scheme heading into name, ISIN and registrar', () => {
    expect(schemeHeading('128TSDGG-Axis ELSS Tax Saver Fund - Direct Growth - ISIN: INF846K01EW2(Advisor: INA000006651) Registrar : KFINTECH')).toEqual({
      name: 'Axis ELSS Tax Saver Fund - Direct Growth',
      isin: 'INF846K01EW2',
      rta: 'KFINTECH',
    });
    expect(schemeHeading('HDFC Flexi Cap Fund - Growth Option (Advisor: ARN-0155) Registrar : CAMS').name).toBe('HDFC Flexi Cap Fund - Growth Option');
    expect(casDate('05-Jan-2026')).toBe('2026-01-05');
    expect(casDate('32-Jan-2026')).toBeNull();
  });
});
