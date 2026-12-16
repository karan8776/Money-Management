import fs from 'node:fs';
import path from 'node:path';

import { xirr } from '@/domain/xirr';
import { readCas, type CasStatement } from '@/import/cas';
import { makeStore } from '@/test/make-store';
import type { Store } from '@/db/store';

import { commitCasImport, fundAccountName, fundAssetClass, fundHistory, isTaxSaverFund, planCasImport, prepareCasImport } from './cas-import';
import { allCasLinks } from './cas-links';
import { saveAccount } from './manage';
import { listValuations, netWorthSummary } from './networth';
import { accountBalances } from './reports';
import { autoItems, financialYear } from './tax';
import { createFamily, listAccounts, listMembers } from './setup';
import { addTransaction } from './transactions';

const fixture = (n: string) => new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'import', '__fixtures__', 'pdf', n)));
const detailed = () => readCas(fixture('cas-detailed.pdf'), 'Anil@1234');
const summary = () => readCas(fixture('cas-summary.pdf'));
const TODAY = '2026-12-16';

function family(): { s: Store; bank: string } {
  const s = makeStore('aaaa');
  createFamily(s, {
    familyName: 'Kumar',
    members: [{ name: 'Sunita', emoji: '😀' }, { name: 'Anil Kumar', emoji: '😊' }],
    monthStartDay: 1,
    accounts: [{ name: 'Savings', type: 'bank', openingBalance: 2_00_000_00, ownerIndex: null }],
  });
  return { s, bank: listAccounts(s)[0].id };
}

const investments = (s: Store) => listAccounts(s).filter((a) => a.type === 'investment');
const balanceOf = (s: Store, id: string) => accountBalances(s).find((b) => b.account.id === id)!;

function importAll(s: Store, cas: CasStatement, isPrivate = false) {
  const { items, ownerId } = prepareCasImport(s, cas);
  return { items, ownerId, outcome: commitCasImport(s, cas, items, { ownerId, isPrivate }) };
}

describe('CAS import', () => {
  it('creates an investment per fund with its value, invested amount and returns from the real purchases', () => {
    const { s } = family();
    const cas = detailed();
    const { items, ownerId } = prepareCasImport(s, cas);
    // The statement's name picks the owner; a fund redeemed in full isn't added.
    expect(ownerId).toBe(listMembers(s).find((m) => m.name === 'Anil Kumar')!.id);
    expect(items.map((i) => i.target.kind)).toEqual(['new', 'new', 'skip', 'new', 'new']);

    const plan = planCasImport(s, cas, items);
    expect(plan.map((r) => [r.name, r.mode, r.partial])).toEqual([
      ['Axis ELSS Tax Saver Fund Direct Growth', 'history', false],
      ['Parag Parikh Flexi Cap Fund Direct Growth', 'history', false],
      ['Aditya Birla Sun Life ELSS Tax Saver Fund Growth Direct', 'history', true],
      ['SBI Equity Hybrid Fund Direct IDCW', 'history', false],
    ]);

    const outcome = commitCasImport(s, cas, items, { ownerId });
    expect(outcome).toEqual({ created: 4, updated: 0, skipped: 1, valueOnly: 0 });

    const axis = investments(s).find((a) => a.name.startsWith('Axis'))!;
    expect(axis).toMatchObject({ investKind: 'mutual_fund', assetClass: 'equity', taxSaver: true, ownerId, startDate: '2022-04-10', openingBalance: 1_12_000_00 });
    expect(balanceOf(s, axis.id)).toMatchObject({ value: 1_57_067_41, invested: 1_12_000_00, valuedOn: '2026-11-30' });

    // Returns use every dated instalment, not one lump sum on the first day.
    const fund = cas.funds[0];
    const expected = xirr([...fund.transactions.filter((t) => t.flow).map((t) => ({ date: t.date, amount: t.flow })), { date: TODAY, amount: fund.value }])!;
    const h = netWorthSummary(s, TODAY).holdings.find((x) => x.account.id === axis.id)!;
    expect(h.ret.xirr).toBeCloseTo(expected, 6);
    expect(h.ret.xirr!).toBeGreaterThan(0.1);

    // Money taken out (a redemption, IDCW paid) lowers what's invested.
    const ppfas = investments(s).find((a) => a.name.startsWith('Parag'))!;
    expect(ppfas.openingBalance).toBe(1_00_000_00 + 50_000_00 - 30_000_00 + 30);
    const sbi = investments(s).find((a) => a.name.startsWith('SBI'))!;
    expect(sbi.openingBalance).toBe(60_000_00 - 2_399_88 - 2_697_81);
    expect(sbi.taxSaver).toBe(false);
    // Units held before the statement starts count at their value then.
    const absl = investments(s).find((a) => a.name.startsWith('Aditya'))!;
    expect(absl.startDate).toBe('2021-04-01');
    expect(absl.openingBalance).toBeGreaterThan(50_000_00);
  });

  it('recognizes the same funds next time and changes nothing on a repeat import', () => {
    const { s } = family();
    importAll(s, detailed());
    const before = investments(s).map((a) => [a.id, a.openingBalance]);
    const again = importAll(s, detailed());
    expect(again.items.filter((i) => i.target.kind === 'account').every((i) => i.matchedBy === 'link')).toBe(true);
    expect(again.outcome).toMatchObject({ created: 0, updated: 4 });
    expect(investments(s).map((a) => [a.id, a.openingBalance])).toEqual(before);
    for (const a of investments(s)) expect(listValuations(s, a.id)).toHaveLength(1);
  });

  it('only updates the value of a fund whose SIPs are recorded as transfers', () => {
    const { s, bank } = family();
    const mine = saveAccount(s, { name: 'Parag Parikh Flexi Cap', type: 'investment', ownerId: null, openingBalance: 1_00_000_00, investKind: 'mutual_fund', startDate: '2021-06-15' });
    addTransaction(s, { date: '2023-01-03', amount: 50_000_00, kind: 'transfer', accountId: bank, toAccountId: mine });
    const cas = detailed();
    const { items, ownerId } = prepareCasImport(s, cas);
    expect(items[1]).toMatchObject({ target: { kind: 'account', accountId: mine }, matchedBy: 'name' });
    const row = planCasImport(s, cas, items).find((r) => r.accountId === mine)!;
    expect(row).toMatchObject({ mode: 'value', investedBefore: 1_50_000_00, investedAfter: 1_50_000_00, value: 2_84_256_58 });

    const outcome = commitCasImport(s, cas, items, { ownerId });
    expect(outcome.valueOnly).toBe(1);
    expect(balanceOf(s, mine)).toMatchObject({ invested: 1_50_000_00, value: 2_84_256_58, valuedOn: '2026-11-30' });
    // A SIP after the statement date still adds on top.
    addTransaction(s, { date: '2026-12-05', amount: 10_000_00, kind: 'transfer', accountId: bank, toAccountId: mine });
    expect(balanceOf(s, mine).value).toBe(2_94_256_58);
  });

  it('puts several funds into one account and values it at their total', () => {
    const { s } = family();
    const all = saveAccount(s, { name: 'Mutual funds', type: 'investment', ownerId: null, openingBalance: 0, investKind: 'mutual_fund' });
    const cas = detailed();
    const { items, ownerId } = prepareCasImport(s, cas);
    const chosen = items.map((i) => (i.fund.value > 0 ? { ...i, target: { kind: 'account' as const, accountId: all } } : i));
    expect(commitCasImport(s, cas, chosen, { ownerId })).toMatchObject({ created: 0, updated: 1 });
    expect(balanceOf(s, all).value).toBe(6_35_852_99);
    expect(allCasLinks(s).size).toBe(4);
  });

  it('starts from a summary and takes the history from a detailed statement later', () => {
    const { s } = family();
    importAll(s, summary());
    const axis = investments(s).find((a) => a.name.startsWith('Axis'))!;
    // Without transactions, the cost of the units held is what was invested.
    expect(axis).toMatchObject({ openingBalance: 1_11_994_40, startDate: null });
    expect(balanceOf(s, axis.id).value).toBe(1_57_067_41);

    const { items, outcome } = importAll(s, detailed());
    expect(items[0]).toMatchObject({ target: { kind: 'account', accountId: axis.id }, matchedBy: 'link' });
    expect(outcome).toMatchObject({ created: 0, updated: 4, valueOnly: 0 });
    expect(investments(s).find((a) => a.id === axis.id)).toMatchObject({ openingBalance: 1_12_000_00, startDate: '2022-04-10' });
  });

  it('joins a later statement onto the history of an earlier one', () => {
    const cas = detailed();
    const fund = cas.funds[0];
    const first = fundHistory(cas, fund, null)!;
    const next: CasStatement = { ...cas, from: '2026-12-01', to: '2026-12-31' };
    const later = {
      ...fund,
      openingUnits: fund.closingUnits,
      transactions: [
        { date: '2026-12-10', description: 'Systematic Investment', amount: 1_999_90, units: 20.5, nav: 97.5, balance: 1665.931, flow: -1_999_90 },
        { date: '2026-12-10', description: '*** Stamp Duty ***', amount: 10, units: null, nav: null, balance: null, flow: -10 },
      ],
    };
    const joined = fundHistory(next, later, first)!;
    expect(joined).toMatchObject({ through: '2026-12-31', partial: false });
    expect(joined.flows).toHaveLength(first.flows.length + 2);
    // On its own, the later statement only knows the units held on 1 December, at their value then.
    const alone = fundHistory(next, later, null)!;
    expect(alone.partial).toBe(true);
    expect(alone.flows[0]).toEqual(['2026-12-01', -Math.round(fund.closingUnits * 97.5 * 100)]);
    // A summary adds no history.
    expect(fundHistory({ ...cas, kind: 'summary', from: null }, fund, first)).toBe(first);
  });

  it('counts the year’s ELSS purchases from the statement towards 80C', () => {
    const { s } = family();
    const { ownerId } = importAll(s, detailed());
    // Axis ELSS: SIPs of ₹2,000 in April–November 2026 (8 instalments); the other ELSS fund bought nothing this year.
    const item = autoItems(s, ownerId!, financialYear(TODAY), TODAY).find((i) => i.key === 'taxSaver')!;
    expect(item.paid).toBe(8 * 2_000_00);
  });

  it('keeps the links of private funds on this phone', () => {
    const { s } = family();
    importAll(s, detailed(), true);
    expect(investments(s).every((a) => a.isPrivate)).toBe(true);
    const links = allCasLinks(s);
    expect(links.size).toBe(4);
    expect(s.getFamilySetting(links.keys().next().value!, null)).toBeNull();
    expect(s.getDevice(links.keys().next().value!)).not.toBeNull();
  });

  it('names funds, guesses their asset class and spots tax savers', () => {
    expect(fundAccountName('HDFC Liquid Fund - Direct Plan - Growth Option')).toBe('HDFC Liquid Fund Direct Growth');
    expect(fundAssetClass('HDFC Liquid Fund - Direct Plan')).toBe('debt');
    expect(fundAssetClass('ICICI Prudential Corporate Bond Fund')).toBe('debt');
    expect(fundAssetClass('Nippon India Gold Savings Fund')).toBe('gold');
    expect(fundAssetClass('Nifty 50 Index Fund')).toBe('equity');
    expect(isTaxSaverFund('Mirae Asset ELSS Tax Saver Fund')).toBe(true);
    expect(isTaxSaverFund('Mirae Asset Large Cap Fund')).toBe(false);
  });
});
