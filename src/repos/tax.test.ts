import type { Store } from '@/db/store';
import { premiumDatesBetween } from '@/domain/insurance';
import { makeStore } from '@/test/make-store';

import { recordLoanPayment } from './debts';
import { savePolicy } from './insurance';
import { saveAccount } from './manage';
import { saveRecurring, type RecurringInput } from './recurring';
import { createFamily, listAccounts, listMembers } from './setup';
import {
  autoItems,
  EMPTY_PROFILE,
  financialYear,
  getTaxProfile,
  isTaxSeason,
  saveTaxProfile,
  setTaxPayer,
  taxHints,
  taxNudge,
  taxPayer,
  taxReport,
  type AutoKey,
} from './tax';
import { addTransaction } from './transactions';

const RS = 100;
const L = 1_00_000 * RS;
const TODAY = '2026-12-13';

function family(): { s: Store; bank: string; a: string; b: string } {
  const s = makeStore('aaaa');
  createFamily(s, {
    familyName: 'Test family',
    members: [{ name: 'A', emoji: '😀' }, { name: 'B', emoji: '😊' }],
    monthStartDay: 1,
    accounts: [{ name: 'Savings', type: 'bank', openingBalance: 10 * L, ownerIndex: null }],
  });
  const [a, b] = listMembers(s).map((m) => m.id);
  return { s, bank: listAccounts(s)[0].id, a, b };
}

function rule(over: Partial<RecurringInput> & Pick<RecurringInput, 'name' | 'kind' | 'amount' | 'accountId' | 'nextDate'>): RecurringInput {
  return {
    toAccountId: null,
    categoryId: null,
    memberId: null,
    merchant: null,
    note: null,
    frequency: 'monthly',
    interval: 1,
    dayOfMonth: Number(over.nextDate.slice(8, 10)),
    endDate: null,
    autoPost: true,
    remindDaysBefore: 1,
    active: true,
    ...over,
  };
}

const item = (items: ReturnType<typeof autoItems>, key: AutoKey) => items.find((i) => i.key === key)!;

describe('financial year and profiles', () => {
  it('runs April to March and counts the days left', () => {
    const fy = financialYear(TODAY);
    expect(fy).toMatchObject({ startYear: 2026, label: '2026-27', from: '2026-04-01', to: '2027-04-01', current: true, daysLeft: 109 });
    expect(financialYear('2027-02-01', 2025)).toMatchObject({ label: '2025-26', current: false, daysLeft: null });
    expect(isTaxSeason('2026-12-01')).toBe(true);
    expect(isTaxSeason('2027-03-31')).toBe(true);
    expect(isTaxSeason('2027-04-01')).toBe(false);
  });

  it('saves a profile per member per year and starts a new year from last year’s', () => {
    const { s, a, b } = family();
    expect(getTaxProfile(s, a, 2026)).toBeNull();
    saveTaxProfile(s, a, 2025, { ...EMPTY_PROFILE, salary: 18 * L, taxPaid: 1 * L, declared: 'old', overrides: { epf: 50_000 * RS } });
    const carried = getTaxProfile(s, a, 2026)!;
    expect(carried.from).toBe('last');
    expect(carried.profile).toMatchObject({ salary: 18 * L, taxPaid: 0, declared: null, overrides: {} });
    saveTaxProfile(s, a, 2026, { ...EMPTY_PROFILE, salary: 20 * L });
    expect(getTaxProfile(s, a, 2026)).toMatchObject({ from: 'this', profile: { salary: 20 * L } });
    expect(getTaxProfile(s, b, 2026)).toBeNull();
    expect(() => saveTaxProfile(s, a, 2026, { ...EMPTY_PROFILE, salary: 10 * L, basic: 12 * L })).toThrow();
    expect(() => saveTaxProfile(s, a, 2026, { ...EMPTY_PROFILE, salary: -1 })).toThrow();
  });

  it('the first member claims joint items until another is chosen', () => {
    const { s, a, b } = family();
    expect(taxPayer(s)).toBe(a);
    setTaxPayer(s, b);
    expect(taxPayer(s)).toBe(b);
  });
});

describe('premium dates', () => {
  it('steps both ways from the due date within the year', () => {
    const fy = { from: '2026-04-01', to: '2027-04-01' };
    expect(premiumDatesBetween({ dueDate: '2027-02-10', frequency: 'yearly', endDate: null }, fy.from, fy.to)).toEqual(['2027-02-10']);
    expect(premiumDatesBetween({ dueDate: '2027-06-10', frequency: 'yearly', endDate: null }, fy.from, fy.to)).toEqual(['2026-06-10']);
    expect(premiumDatesBetween({ dueDate: '2026-12-31', frequency: 'quarterly', endDate: null }, fy.from, fy.to)).toEqual([
      '2026-06-30',
      '2026-09-30',
      '2026-12-31',
      '2027-03-31',
    ]);
    expect(premiumDatesBetween({ dueDate: '2027-01-15', frequency: 'monthly', endDate: '2027-02-01' }, fy.from, fy.to)).toHaveLength(10);
    expect(premiumDatesBetween({ dueDate: '2025-05-01', frequency: 'single', endDate: null }, fy.from, fy.to)).toEqual([]);
  });
});

describe('what the records show', () => {
  it('counts PPF, tax-saver and NPS contributions, with SIPs still due by 31 March', () => {
    const { s, bank, a, b } = family();
    const ppf = saveAccount(s, { name: 'PPF', type: 'investment', ownerId: a, openingBalance: 2 * L, investKind: 'ppf', startDate: '2020-04-10' });
    const elss = saveAccount(s, { name: 'ELSS fund', type: 'investment', ownerId: a, openingBalance: 0, investKind: 'mutual_fund', taxSaver: true });
    const index = saveAccount(s, { name: 'Index fund', type: 'investment', ownerId: a, openingBalance: 0, investKind: 'mutual_fund' });
    saveAccount(s, { name: 'NPS', type: 'investment', ownerId: b, openingBalance: 30_000 * RS, investKind: 'nps', startDate: '2026-06-01' });

    addTransaction(s, { date: '2026-05-10', amount: 50_000 * RS, kind: 'transfer', accountId: bank, toAccountId: ppf });
    addTransaction(s, { date: '2026-03-10', amount: 40_000 * RS, kind: 'transfer', accountId: bank, toAccountId: ppf }); // last year
    addTransaction(s, { date: '2026-11-05', amount: 5_000 * RS, kind: 'transfer', accountId: bank, toAccountId: elss });
    addTransaction(s, { date: '2026-11-05', amount: 5_000 * RS, kind: 'transfer', accountId: bank, toAccountId: index });
    addTransaction(s, { date: '2026-11-20', amount: 2_000 * RS, kind: 'transfer', accountId: elss, toAccountId: bank }); // a redemption is not a contribution
    saveRecurring(s, rule({ name: 'ELSS SIP', kind: 'transfer', amount: 5_000 * RS, accountId: bank, toAccountId: elss, nextDate: '2027-01-05' }));

    const fy = financialYear(TODAY);
    const mine = autoItems(s, a, fy, TODAY);
    expect(item(mine, 'ppf')).toMatchObject({ paid: 50_000 * RS, due: 0, sources: ['PPF'], value: 50_000 * RS });
    expect(item(mine, 'taxSaver')).toMatchObject({ paid: 5_000 * RS, due: 15_000 * RS, value: 20_000 * RS, sources: ['ELSS fund'] });
    expect(item(mine, 'nps').value).toBe(0);
    // B's NPS was opened this year: the opening amount counts.
    expect(item(autoItems(s, b, fy, TODAY), 'nps')).toMatchObject({ paid: 30_000 * RS });
    // A typed amount replaces what the records show.
    expect(item(autoItems(s, a, fy, TODAY, { ppf: 1.5 * L }), 'ppf')).toMatchObject({ override: 1.5 * L, value: 1.5 * L });
  });

  it('counts premiums by who is insured; family policies go to the payer; employer cover is left out', () => {
    const { s, a, b } = family();
    savePolicy(s, { name: 'Term plan', kind: 'term', memberId: a, cover: 1_00 * L, premium: 2_000 * RS, frequency: 'monthly', dueDate: '2027-01-10' });
    savePolicy(s, { name: 'Family floater', kind: 'health', memberId: null, cover: 10 * L, premium: 22_000 * RS, frequency: 'yearly', dueDate: '2027-02-15' });
    savePolicy(s, { name: 'Office health', kind: 'health', memberId: b, cover: 5 * L, premium: 8_000 * RS, frequency: 'yearly', dueDate: '2027-01-01', employer: true });
    savePolicy(s, { name: 'Car', kind: 'vehicle', memberId: a, cover: 0, premium: 9_000 * RS, frequency: 'yearly', dueDate: '2027-01-01' });
    const fy = financialYear(TODAY);

    const mine = autoItems(s, a, fy, TODAY);
    // Apr–Dec paid (9 × 2,000), Jan–Mar due (3 × 2,000).
    expect(item(mine, 'lifePremiums')).toMatchObject({ paid: 18_000 * RS, due: 6_000 * RS, sources: ['Term plan'] });
    expect(item(mine, 'healthPremiums')).toMatchObject({ paid: 0, due: 22_000 * RS, sources: ['Family floater'] });
    expect(item(autoItems(s, b, fy, TODAY), 'healthPremiums').value).toBe(0);

    setTaxPayer(s, b);
    expect(item(autoItems(s, b, fy, TODAY), 'healthPremiums').value).toBe(22_000 * RS);
    expect(item(autoItems(s, a, fy, TODAY), 'healthPremiums').value).toBe(0);
  });

  it('splits a joint home loan’s interest and principal, paid and still due', () => {
    const { s, bank, a, b } = family();
    const loan = saveAccount(s, {
      name: 'Home loan',
      type: 'loan',
      ownerId: null,
      openingBalance: -40 * L,
      rateBp: 850,
      emi: 35_000 * RS,
      loanKind: 'home',
    });
    const p1 = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-11-05', amount: 35_000 * RS });
    const p2 = recordLoanPayment(s, { loanId: loan, fromAccountId: bank, date: '2026-12-05', amount: 35_000 * RS });
    const fy = financialYear(TODAY);

    // No recurring EMI: the EMI is assumed to continue monthly (Jan, Feb, Mar).
    const mine = autoItems(s, a, fy, TODAY);
    const interest = item(mine, 'homeInterest');
    const principal = item(mine, 'homePrincipal');
    expect(interest.paid).toBe(Math.round((p1.interest + p2.interest) / 2));
    expect(principal.paid).toBe(Math.round((p1.principal + p2.principal) / 2));
    expect(interest.due + principal.due * 1).toBeGreaterThan(0);
    expect(Math.abs(interest.due + principal.due - (3 * 35_000 * RS) / 2)).toBeLessThanOrEqual(2);
    expect(interest.sources).toEqual(['Home loan (your share)']);
    expect(item(autoItems(s, b, fy, TODAY), 'homeInterest').value).toBe(interest.value);
  });

  it('counts rent from the Rent category: the member’s own, and unassigned rent for the payer, plus rent still due', () => {
    const { s, bank, a, b } = family();
    addTransaction(s, { date: '2026-11-01', amount: 25_000 * RS, kind: 'expense', accountId: bank, categoryId: 'cat-rent', memberId: b });
    addTransaction(s, { date: '2026-12-01', amount: 25_000 * RS, kind: 'expense', accountId: bank, categoryId: 'cat-rent' });
    saveRecurring(s, rule({ name: 'Rent', kind: 'expense', amount: 25_000 * RS, accountId: bank, categoryId: 'cat-rent', nextDate: '2027-01-01' }));
    const fy = financialYear(TODAY);
    expect(item(autoItems(s, a, fy, TODAY), 'rent')).toMatchObject({ paid: 25_000 * RS, due: 75_000 * RS });
    expect(item(autoItems(s, b, fy, TODAY), 'rent')).toMatchObject({ paid: 25_000 * RS, due: 0 });
  });

  it('hints at take-home salary, interest and tax recorded', () => {
    const { s, bank, a } = family();
    for (const m of ['10', '11', '12']) {
      addTransaction(s, { date: `2026-${m}-01`, amount: 1 * L, kind: 'income', accountId: bank, categoryId: 'cat-salary', memberId: a });
    }
    addTransaction(s, { date: '2026-10-01', amount: 4_000 * RS, kind: 'income', accountId: bank, categoryId: 'cat-interest', memberId: a });
    addTransaction(s, { date: '2026-09-15', amount: 20_000 * RS, kind: 'expense', accountId: bank, categoryId: 'cat-taxes', memberId: a });
    const h = taxHints(s, a, financialYear(TODAY), TODAY);
    expect(h).toMatchObject({ takeHome: 3 * L, takeHomeMonths: 3, takeHomeYear: 12 * L, interest: 4_000 * RS, taxesRecorded: 20_000 * RS });
  });
});

describe('report and Home nudge', () => {
  it('compares the regimes from the profile and the records, and works out tax still to pay', () => {
    const { s, bank, a } = family();
    const ppf = saveAccount(s, { name: 'PPF', type: 'investment', ownerId: a, openingBalance: 0, investKind: 'ppf' });
    addTransaction(s, { date: '2026-06-01', amount: 1 * L, kind: 'transfer', accountId: bank, toAccountId: ppf });
    expect(taxReport(s, a, TODAY)!.comparison).toBeNull();

    saveTaxProfile(s, a, 2026, { ...EMPTY_PROFILE, salary: 15 * L, taxPaid: 90_000 * RS, declared: 'new' });
    const r = taxReport(s, a, TODAY)!;
    expect(r.profileFrom).toBe('this');
    expect(r.comparison!.new.total).toBe(97_500 * RS);
    expect(r.comparison!.old.lines.find((l) => l.key === 'c80')!.claimed).toBe(1 * L);
    expect(r.balance).toBe(7_500 * RS);
  });

  it('in tax season, points to the unused limit that saves the most when the old regime then wins', () => {
    const { s, a } = family();
    expect(taxNudge(s, TODAY)).toMatchObject({ kind: 'setup' });
    expect(taxNudge(s, '2026-07-01')).toBeNull();

    // Old regime nearly wins: big HRA and home loan, ₹1L of 80C so far.
    // Old: 20L − 50k − HRA 4L − interest 2L − 80C 1L = 12.5L → ₹1,95,000. New: 19.25L → ₹1,92,400.
    saveTaxProfile(s, a, 2026, {
      ...EMPTY_PROFILE,
      salary: 20 * L,
      basic: 10 * L,
      hra: 4 * L,
      metro: true,
      extra80C: 1 * L,
      overrides: { rent: 5 * L, homeInterest: 2 * L },
    });
    const c = taxReport(s, a, TODAY)!.comparison!;
    expect(c.old.total).toBe(1_95_000 * RS);
    expect(c.new.total).toBe(1_92_400 * RS);
    // Investing ₹50k more (80C or NPS) brings the old regime to ₹1,79,400: ₹13,000 less than the new one.
    const n = taxNudge(s, TODAY)!;
    expect(n).toMatchObject({ kind: 'invest', memberId: a, daysLeft: 109, amount: 50_000 * RS, saves: 13_000 * RS });
  });

  it('suggests switching when the regime the employer uses costs more', () => {
    const { s, a } = family();
    saveTaxProfile(s, a, 2026, {
      ...EMPTY_PROFILE,
      salary: 15 * L,
      extra80C: 1.5 * L,
      declared: 'old',
      overrides: { nps: 50_000 * RS, healthPremiums: 25_000 * RS },
    });
    // Old: 12.25L taxable → ₹1,87,200; new: ₹97,500.
    expect(taxNudge(s, TODAY)).toMatchObject({ kind: 'switch', saves: 89_700 * RS });
  });
});
