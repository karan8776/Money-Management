import type { Store } from '@/db/store';
import { addDays } from '@/domain/dates';
import { deriveKey, familyKdf } from '@/sync/envelope';
import { buildSyncFile, importFile } from '@/sync/family-sync';
import { makeStore } from '@/test/make-store';

import { buildDashboard } from './dashboard';
import { saveGoal } from './goals';
import { clearSubscriptionReview, everydaySpending, insightsFeed, patterns, reviewSubscription, subscriptions } from './insights';
import { listRecurring, saveRecurring } from './recurring';
import { trackSuggestion } from './recurring-detect';
import { createFamily, familyId, listAccounts } from './setup';
import { addTransaction } from './transactions';

const TODAY = '2026-12-13';
const K = 1_000_00;

function family(): { s: Store; bank: string } {
  const s = makeStore('aaaa');
  createFamily(s, {
    familyName: 'Test family',
    members: [{ name: 'A', emoji: '😀' }],
    monthStartDay: 1,
    accounts: [{ name: 'Savings', type: 'bank', openingBalance: 2_00_000_00, ownerIndex: null }],
  });
  return { s, bank: listAccounts(s)[0].id };
}

/**
 * Jun–Nov: salary (₹1L, then ₹1.2L from Sep), rent, an SIP, Netflix every month,
 * groceries every weekday and dining out every weekend day.
 */
function sixMonths(s: Store, bank: string) {
  const add = (date: string, amount: number, categoryId: string, merchant: string | null = null, extra = {}) =>
    addTransaction(s, { date, amount, kind: 'expense', accountId: bank, categoryId, merchant, ...extra });
  for (const m of ['06', '07', '08', '09', '10', '11']) {
    const raise = m >= '09';
    addTransaction(s, { date: `2026-${m}-01`, amount: raise ? 120 * K : 100 * K, kind: 'income', accountId: bank, categoryId: 'cat-salary' });
    add(`2026-${m}-02`, 30 * K, 'cat-rent', 'Landlord');
    add(`2026-${m}-03`, 10 * K, 'cat-investments', 'SIP');
    add(`2026-${m}-05`, m >= '11' ? 649_00 : 499_00, 'cat-subscriptions', 'NETFLIX.COM');
    // Shopping grows after the raise.
    add(`2026-${m}-15`, raise ? 25 * K : 5 * K, 'cat-shopping', 'Myntra');
  }
  for (let d = '2026-06-01'; d < TODAY; d = addDays(d, 1)) {
    const dow = new Date(`${d}T00:00:00`).getDay();
    if (dow === 0 || dow === 6) add(d, 1_500_00, 'cat-dining', 'Barbeque Nation');
    else add(d, 300_00, 'cat-groceries', 'DMart');
  }
}

describe('insights feed', () => {
  it('leaves fixed bills, investments and auto-posted items out of everyday spending', () => {
    const { s, bank } = family();
    sixMonths(s, bank);
    addTransaction(s, { date: '2026-11-20', amount: 700_00, kind: 'expense', accountId: bank, categoryId: 'cat-delivery', source: 'recurring' });
    const rows = everydaySpending(s, '2026-11-01', '2026-12-01');
    const cats = new Set(rows.map((r) => r.categoryId));
    expect(cats).toEqual(new Set(['cat-dining', 'cat-groceries', 'cat-subscriptions', 'cat-shopping']));
    expect(rows.find((r) => r.categoryId === 'cat-dining')?.categoryName).toBe('Dining out');
  });

  it('finds weekend spending, lifestyle creep and subscriptions', () => {
    const { s, bank } = family();
    sixMonths(s, bank);
    const p = patterns(s, TODAY);
    expect(p.weekday?.weekendPerDay).toBe(1_500_00);
    expect(p.weekday?.weekdayPerDay).toBeGreaterThan(300_00);
    expect(p.creep).toMatchObject({ status: 'creep', recentLabel: 'Sep–Nov', earlierLabel: 'Jun–Aug', incomeChange: 20 * K });
    expect(p.creep?.rises[0]).toEqual({ name: 'Shopping', change: 20 * K });
    expect(p.subscriptions).toMatchObject([{ key: 'netflix', name: 'Netflix', amount: 649_00, previousAmount: 499_00, status: 'active' }]);
    const ids = p.insights.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['creep', 'weekend', 'sub-price-netflix', 'subscriptions']));

    // Home shows the same insights alongside this month's.
    const home = buildDashboard(s, TODAY).insights.map((i) => i.id);
    expect(home).toEqual(expect.arrayContaining(['creep', 'weekend']));
    expect(buildDashboard(s, TODAY, 1).insights.map((i) => i.id)).not.toContain('weekend');
  });

  it('reviews last month with three actions', () => {
    const { s, bank } = family();
    sixMonths(s, bank);
    saveGoal(s, { name: 'Emergency', kind: 'emergency', icon: 'lifebuoy', color: '#f00', target: 6_00_000_00, targetDate: '2027-12-01', inflationBp: 600, returnBp: 600 });
    const f = insightsFeed(s, TODAY);
    expect(f.reviewPeriod.label).toBe('Nov 2026');
    expect(f.review?.income).toBe(120 * K);
    expect(f.review?.actions).toHaveLength(3);
    expect(f.review?.actions[0]).toMatchObject({ id: 'surplus', target: 'assign-surplus' });
    expect(f.review?.highlights.some((h) => h.text === 'Biggest spend: Rent (₹30,000).')).toBe(true);
  });

  it('records subscription decisions, stops the rule and syncs them', async () => {
    const { s, bank } = family();
    const rule = saveRecurring(s, {
      name: 'Hotstar',
      kind: 'expense',
      amount: 299_00,
      accountId: bank,
      toAccountId: null,
      categoryId: 'cat-subscriptions',
      memberId: null,
      merchant: null,
      note: null,
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 10,
      nextDate: '2026-12-10',
      endDate: null,
      autoPost: false,
      remindDaysBefore: 1,
      active: true,
    });
    addTransaction(s, { date: '2026-12-01', amount: 649_00, kind: 'expense', accountId: bank, merchant: 'Netflix' });
    // Sorted by monthly cost.
    const [netflix, hotstar] = subscriptions(s, TODAY);
    expect(hotstar).toMatchObject({ key: 'hotstar', ruleId: rule, status: 'active' });
    expect(netflix).toMatchObject({ key: 'netflix', guessed: true, cadence: 'monthly' });

    reviewSubscription(s, netflix, 'keep', TODAY);
    reviewSubscription(s, hotstar, 'cancel', TODAY);
    expect(listRecurring(s)[0].active).toBe(false);
    const after = Object.fromEntries(subscriptions(s, TODAY).map((x) => [x.key, x]));
    expect(after.hotstar.status).toBe('cancelled');
    expect(after.netflix.reviewedOn).toBe(TODAY);

    const key = await deriveKey('pass phrase', familyKdf(familyId(s)!));
    const partner = makeStore('bbbb');
    importFile(partner, (await buildSyncFile(s, { deviceName: 'A', key })).bytes, key);
    expect(Object.fromEntries(subscriptions(partner, TODAY).map((x) => [x.key, x.status]))).toEqual({ hotstar: 'cancelled', netflix: 'active' });

    clearSubscriptionReview(s, after.netflix);
    expect(subscriptions(s, TODAY).find((x) => x.key === 'netflix')?.reviewedOn).toBeNull();
    // Undoing the cancel restarts the recurring bill.
    clearSubscriptionReview(s, after.hotstar);
    expect(listRecurring(s)[0].active).toBe(true);
    expect(subscriptions(s, TODAY).find((x) => x.key === 'hotstar')?.status).toBe('active');
  });

  it('points out regular payments with no recurring bill, until they are tracked', () => {
    const { s, bank } = family();
    sixMonths(s, bank);
    const p = patterns(s, TODAY);
    // Groceries, dining and shopping are habits, not bills.
    expect(p.untrackedRecurring.map((x) => x.name).sort()).toEqual(['Landlord', 'Netflix', 'SIP', 'Salary']);
    expect(p.insights.find((i) => i.id === 'recurring-found')?.title).toBe('4 regular payments aren’t set up as bills');
    expect(buildDashboard(s, TODAY).insights.some((i) => i.id === 'recurring-found')).toBe(true);

    for (const x of p.untrackedRecurring) trackSuggestion(s, x, TODAY);
    expect(patterns(s, TODAY).insights.some((i) => i.id === 'recurring-found')).toBe(false);
  });
});
