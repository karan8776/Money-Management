import type { Store } from '@/db/store';
import { deriveKey, familyKdf } from '@/sync/envelope';
import { buildSyncFile, importFile } from '@/sync/family-sync';
import { makeStore } from '@/test/make-store';

import { buildDashboard } from './dashboard';
import { saveGoal, setGoalAccounts } from './goals';
import { healthInputs, healthReport } from './health';
import {
  coverSummary,
  deletePolicy,
  insuranceChecked,
  listPolicies,
  markInsuranceChecked,
  savePolicy,
  upcomingPremiums,
} from './insurance';
import { saveAccount } from './manage';
import { createFamily, familyId, listAccounts, listMembers } from './setup';
import { addTransaction } from './transactions';

const L = 1_00_000_00;
const TODAY = '2026-12-13';

function family(node = 'aaaa'): { s: Store; bank: string; card: string } {
  const s = makeStore(node);
  createFamily(s, {
    familyName: 'Test family',
    members: [{ name: 'A', emoji: '😀' }, { name: 'B', emoji: '😊' }],
    monthStartDay: 1,
    accounts: [
      { name: 'Savings', type: 'bank', openingBalance: 3 * L, ownerIndex: null },
      { name: 'Card', type: 'credit_card', openingBalance: 0, ownerIndex: 0 },
    ],
  });
  const [bank, card] = listAccounts(s).map((a) => a.id);
  return { s, bank, card };
}

/** Sep–Nov: ₹1L salary, ₹60k groceries, ₹10k into "Investments" and ₹10k into a mutual fund. */
function threeMonths(s: Store, bank: string, fund: string) {
  for (const m of ['09', '10', '11']) {
    addTransaction(s, { date: `2026-${m}-01`, amount: L, kind: 'income', accountId: bank, categoryId: 'cat-salary' });
    addTransaction(s, { date: `2026-${m}-05`, amount: 60_000_00, kind: 'expense', accountId: bank, categoryId: 'cat-groceries' });
    addTransaction(s, { date: `2026-${m}-06`, amount: 10_000_00, kind: 'expense', accountId: bank, categoryId: 'cat-investments' });
    addTransaction(s, { date: `2026-${m}-07`, amount: 10_000_00, kind: 'transfer', accountId: bank, toAccountId: fund });
  }
}

describe('health inputs', () => {
  it('counts money put into investments as kept, not spent', () => {
    const { s, bank } = family();
    const fund = saveAccount(s, { name: 'Index fund', type: 'investment', ownerId: null, openingBalance: 0, investKind: 'mutual_fund' });
    threeMonths(s, bank, fund);
    // Redeeming ₹5k from the fund back to the bank lowers what was invested.
    addTransaction(s, { date: '2026-11-20', amount: 5_000_00, kind: 'transfer', accountId: fund, toAccountId: bank });

    const { input, basis } = healthInputs(s, TODAY);
    expect(basis).toBe('months');
    expect(input.months).toBe(3);
    expect(input.income).toBe(3 * L);
    expect(input.spending).toBe(1_80_000_00);
    expect(input.invested).toBe(30_000_00 + 30_000_00 - 5_000_00);
    // ₹3L opening + ₹3L salary − 3×80k out + 5k redeemed.
    expect(input.emergencyCash).toBe(3 * L + 3 * L - 2_40_000_00 + 5_000_00);
    expect(input.insurance).toBeNull();
    expect(input.monthlyEmi).toBe(0);
  });

  it('adds investments saved for an emergency goal to emergency cash', () => {
    const { s, bank } = family();
    const liquid = saveAccount(s, { name: 'Liquid fund', type: 'investment', ownerId: null, openingBalance: 2 * L, investKind: 'mutual_fund' });
    const goal = saveGoal(s, { name: 'Emergency', kind: 'emergency', icon: 'lifebuoy', color: '#f00', target: 6 * L, targetDate: '2027-12-01', inflationBp: 600, returnBp: 600 });
    setGoalAccounts(s, goal, [liquid]);
    addTransaction(s, { date: '2026-11-05', amount: 50_000_00, kind: 'expense', accountId: bank, categoryId: 'cat-groceries' });
    expect(healthInputs(s, TODAY).input.emergencyCash).toBe(3 * L - 50_000_00 + 2 * L);
  });

  it('falls back to this month for a new family', () => {
    const { s, bank } = family();
    addTransaction(s, { date: '2026-12-01', amount: L, kind: 'income', accountId: bank });
    const { input, basis } = healthInputs(s, TODAY);
    expect(basis).toBe('current');
    expect(input.income).toBe(L);
    expect(input.months).toBe(1);
  });

  it('takes loans and card balances from the debt planner', () => {
    const { s, bank, card } = family();
    saveAccount(s, { name: 'Car loan', type: 'loan', ownerId: null, openingBalance: -5 * L, rateBp: 950, emi: 15_000_00, loanKind: 'car' });
    saveAccount(s, { name: 'Card', type: 'credit_card', ownerId: null, openingBalance: -40_000_00, rateBp: 4200 }, card);
    addTransaction(s, { date: '2026-11-01', amount: L, kind: 'income', accountId: bank });
    const { input } = healthInputs(s, TODAY);
    expect(input.monthlyEmi).toBe(15_000_00);
    expect(input.cardDebt).toBe(40_000_00);
    expect(input.loansOwed).toBe(5 * L + 40_000_00);
  });
});

describe('insurance', () => {
  it('sums cover in force and marks insurance as known', () => {
    const { s } = family();
    const [a] = listMembers(s);
    expect(insuranceChecked(s)).toBe(false);
    savePolicy(s, { name: 'Term plan', kind: 'term', memberId: a.id, cover: 100 * L, premium: 12_000_00, frequency: 'yearly', dueDate: '2026-03-10' });
    savePolicy(s, { name: 'Family floater', kind: 'health', cover: 10 * L, premium: 25_000_00, frequency: 'yearly', dueDate: '2027-01-02' });
    savePolicy(s, { name: 'Office cover', kind: 'health', cover: 5 * L, premium: 0, frequency: 'yearly', employer: true });
    savePolicy(s, { name: 'LIC endowment', kind: 'life', cover: 2 * L, premium: 50_000_00, frequency: 'yearly', dueDate: '2026-12-20' });
    savePolicy(s, { name: 'Old term', kind: 'term', cover: 50 * L, premium: 5_000_00, frequency: 'yearly', endDate: '2026-01-01' });
    expect(insuranceChecked(s)).toBe(true);

    const c = coverSummary(s, TODAY);
    expect(c.lifeCover).toBe(102 * L);
    expect(c.healthCover).toBe(15 * L);
    expect(c.employerHealthCover).toBe(5 * L);
    expect(c.lifeByMember.get(a.id)).toBe(100 * L);
    expect(c.yearlyPremiums).toBe(87_000_00);
    expect(c.lowCoverLife.map((p) => p.name)).toEqual(['LIC endowment']);
    expect(c.lapsed.map((p) => p.name)).toEqual(['Old term']);

    expect(upcomingPremiums(s, TODAY, 30).map((d) => [d.policy.name, d.date])).toEqual([
      ['LIC endowment', '2026-12-20'],
      ['Family floater', '2027-01-02'],
    ]);
  });

  it('validates policies', () => {
    const { s } = family();
    expect(() => savePolicy(s, { name: ' ', kind: 'term', cover: L, premium: 0, frequency: 'yearly' })).toThrow(/name/);
    expect(() => savePolicy(s, { name: 'Term', kind: 'term', cover: 0, premium: 0, frequency: 'yearly' })).toThrow(/cover/);
    expect(() =>
      savePolicy(s, { name: 'Term', kind: 'term', cover: L, premium: 0, frequency: 'yearly', dueDate: '2027-01-01', endDate: '2026-01-01' }),
    ).toThrow(/ends before/);
    // Vehicle insurance has no sum to protect the family's income.
    expect(savePolicy(s, { name: 'Car', kind: 'vehicle', cover: 0, premium: 9_000_00, frequency: 'yearly' })).toBeTruthy();
  });

  it('counts "no insurance" as zero cover once the family says so', () => {
    const { s, bank } = family();
    addTransaction(s, { date: '2026-11-01', amount: L, kind: 'income', accountId: bank });
    expect(healthReport(s, TODAY).areas.find((a) => a.key === 'insurance')!.status).toBe('unknown');
    markInsuranceChecked(s);
    const ins = healthReport(s, TODAY).areas.find((a) => a.key === 'insurance')!;
    expect(ins.score).toBe(0);
    expect(ins.action).toMatch(/term cover/);
  });

  it('syncs policies to the partner and deletes them there too', async () => {
    const { s } = family('aaaa');
    const key = await deriveKey('pass phrase', familyKdf(familyId(s)!));
    const id = savePolicy(s, { name: 'Term plan', kind: 'term', cover: 100 * L, premium: 12_000_00, frequency: 'yearly' });
    const partner = makeStore('bbbb');
    importFile(partner, (await buildSyncFile(s, { deviceName: 'A', key })).bytes, key);
    expect(listPolicies(partner)).toMatchObject([{ id, name: 'Term plan', cover: 100 * L }]);
    expect(insuranceChecked(partner)).toBe(true);

    deletePolicy(s, id);
    importFile(partner, (await buildSyncFile(s, { deviceName: 'A', key })).bytes, key);
    expect(listPolicies(partner)).toEqual([]);
  });
});

describe('health report', () => {
  it('gives Home the same emergency months as the score', () => {
    const { s, bank } = family();
    const fund = saveAccount(s, { name: 'Index fund', type: 'investment', ownerId: null, openingBalance: 0, investKind: 'mutual_fund' });
    threeMonths(s, bank, fund);
    addTransaction(s, { date: '2026-08-15', amount: 3 * L, kind: 'expense', accountId: bank, categoryId: 'cat-other' });
    // ₹60k in the bank against ₹60k a month of spending (SIPs not counted): 1 month, not 0.9.
    const insight = buildDashboard(s, TODAY).insights.find((i) => i.id === 'emergency-low')!;
    expect(insight.title).toBe('Emergency cash covers 1.0 months');
  });

  it('scores a real family end to end', () => {
    const { s, bank } = family();
    const fund = saveAccount(s, { name: 'Index fund', type: 'investment', ownerId: null, openingBalance: 0, investKind: 'mutual_fund' });
    threeMonths(s, bank, fund);
    // A big spend before the months looked at leaves ₹60k in the bank.
    addTransaction(s, { date: '2026-08-15', amount: 3 * L, kind: 'expense', accountId: bank, categoryId: 'cat-other' });
    savePolicy(s, { name: 'Term plan', kind: 'term', cover: 120 * L, premium: 12_000_00, frequency: 'yearly' });
    savePolicy(s, { name: 'Family floater', kind: 'health', cover: 10 * L, premium: 25_000_00, frequency: 'yearly' });
    const r = healthReport(s, TODAY);
    const by = Object.fromEntries(r.areas.map((a) => [a.key, a.score]));
    // Keeps 40% (investing counts as kept), 1 month of cash (₹60k left vs ₹60k/month), no EMIs,
    // full cover (₹1.2Cr = 10 × ₹12L), invests 20%.
    expect(by).toEqual({ savings: 100, emergency: 20, debt: 100, insurance: 100, investing: 100 });
    expect(r.focus).toBe('emergency');
    expect(r.score).toBe(84);
  });
});
