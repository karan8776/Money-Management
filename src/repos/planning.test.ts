import { periodFor } from '@/domain/period';
import { buildSyncFile, importFile, tablesToSendInFull } from '@/sync/family-sync';
import { deriveKey, familyKdf } from '@/sync/envelope';
import { syncPeers } from '@/db/schema';
import { makeStore } from '@/test/make-store';
import type { Store } from '@/db/store';

import {
  addContribution,
  assignSurplus,
  deleteGoal,
  goalViews,
  lastMonthSurplus,
  saveGoal,
  setGoalAccounts,
  suggestSurplusSplit,
} from './goals';
import { saveAccount } from './manage';
import { netWorthHistory, netWorthSummary, recordValuation, setTargetAllocation } from './networth';
import { accountBalances } from './reports';
import { createFamily, familyId, listAccounts } from './setup';
import { addTransaction } from './transactions';

function family(node = 'aaaa'): { s: Store; bank: string; card: string } {
  const s = makeStore(node);
  createFamily(s, {
    familyName: 'Test family',
    members: [{ name: 'A', emoji: '😀' }, { name: 'B', emoji: '😊' }],
    monthStartDay: 1,
    accounts: [
      { name: 'Savings', type: 'bank', openingBalance: 2_00_000_00, ownerIndex: null },
      { name: 'Card', type: 'credit_card', openingBalance: -10_000_00, ownerIndex: 0 },
    ],
  });
  const [bank, card] = listAccounts(s).map((a) => a.id);
  return { s, bank, card };
}

describe('net worth & investments', () => {
  it('values investments from the latest valuation plus later transfers', () => {
    const { s, bank } = family();
    const mf = saveAccount(s, { name: 'Index fund', type: 'investment', ownerId: null, openingBalance: 1_00_000_00, investKind: 'mutual_fund', assetClass: 'equity', startDate: '2025-12-01' });
    recordValuation(s, mf, '2026-11-30', 1_15_000_00);
    // A SIP after the valuation is added on top; one before it is already inside the value.
    addTransaction(s, { date: '2026-11-05', amount: 5_000_00, kind: 'transfer', accountId: bank, toAccountId: mf });
    addTransaction(s, { date: '2026-12-05', amount: 5_000_00, kind: 'transfer', accountId: bank, toAccountId: mf });

    const b = accountBalances(s).find((x) => x.account.id === mf)!;
    expect(b.invested).toBe(1_10_000_00);
    expect(b.value).toBe(1_20_000_00);
    expect(b.valuedOn).toBe('2026-11-30');

    const sum = netWorthSummary(s, '2026-12-13');
    expect(sum.investments).toBe(1_20_000_00);
    expect(sum.cash).toBe(2_00_000_00 - 10_000_00);
    expect(sum.owed).toBe(10_000_00);
    expect(sum.netWorth).toBe(1_20_000_00 + 1_90_000_00 - 10_000_00);
    const h = sum.holdings[0];
    expect(h.ret.gain).toBe(10_000_00);
    expect(h.ret.xirr).toBeGreaterThan(0.05);
    expect(sum.allocation.rows[0]).toMatchObject({ cls: 'equity', pct: 100 });
    expect(sum.allocation.hints.length).toBe(1);

    // Same-day valuations from two updates collapse into one row.
    recordValuation(s, mf, '2026-12-13', 1_30_000_00);
    recordValuation(s, mf, '2026-12-13', 1_25_000_00);
    expect(accountBalances(s).find((x) => x.account.id === mf)!.value).toBe(1_25_000_00);
  });

  it('lists maturities and validates target allocation', () => {
    const { s } = family();
    saveAccount(s, { name: 'SBI FD', type: 'investment', ownerId: null, openingBalance: 50_000_00, investKind: 'fd', maturityDate: '2027-01-10', rateBp: 710 });
    expect(netWorthSummary(s, '2026-12-13').maturing.map((m) => m.daysLeft)).toEqual([28]);
    expect(() => setTargetAllocation(s, { equity: 50, debt: 30, gold: 10 })).toThrow(/90%/);
    setTargetAllocation(s, { equity: 70, debt: 20, gold: 10 });
    expect(netWorthSummary(s, '2026-12-13').target.equity).toBe(70);
  });

  it('builds a monthly history from the first record', () => {
    const { s, bank } = family();
    addTransaction(s, { date: '2026-10-10', amount: 1_000_00, kind: 'expense', accountId: bank });
    addTransaction(s, { date: '2026-11-10', amount: 50_000_00, kind: 'income', accountId: bank });
    const h = netWorthHistory(s, '2026-12-13');
    expect(h.map((p) => p.date)).toEqual(['2026-10-31', '2026-11-30', '2026-12-13']);
    expect(h[0].value).toBe(2_00_000_00 - 10_000_00 - 1_000_00);
    expect(h[2].value - h[0].value).toBe(50_000_00);
  });
});

describe('goals', () => {
  it('counts linked accounts, money set aside and recent pace', () => {
    const { s, bank } = family();
    const goal = saveGoal(s, { name: 'Emergency fund', kind: 'emergency', icon: 'lifebuoy', color: '#f00', target: 3_00_000_00, targetDate: '2027-12-13', inflationBp: 0, returnBp: 600 });
    const rd = saveAccount(s, { name: 'RD', type: 'investment', ownerId: null, openingBalance: 0, investKind: 'rd' });
    setGoalAccounts(s, goal, [rd]);
    for (const m of ['09', '10', '11']) addTransaction(s, { date: `2026-${m}-05`, amount: 10_000_00, kind: 'transfer', accountId: bank, toAccountId: rd });
    addContribution(s, goal, 15_000_00, '2026-10-20');

    const [v] = goalViews(s, '2026-12-13');
    expect(v.linked.map((b) => b.account.id)).toEqual([rd]);
    expect(v.saved).toBe(45_000_00);
    expect(v.monthlyPace).toBe(15_000_00);
    expect(v.plan.futureTarget).toBe(3_00_000_00);
    expect(v.plan.status).toBe('behind');

    deleteGoal(s, goal);
    expect(goalViews(s, '2026-12-13')).toEqual([]);
    expect(listAccounts(s).find((a) => a.id === rd)!.goalId).toBeNull();
  });

  it('assigns last month’s surplus once per goal and month', () => {
    const { s, bank } = family();
    addTransaction(s, { date: '2026-11-01', amount: 1_00_000_00, kind: 'income', accountId: bank });
    addTransaction(s, { date: '2026-11-02', amount: 60_000_00, kind: 'expense', accountId: bank });
    const g1 = saveGoal(s, { name: 'Car', kind: 'car', icon: 'car', color: '#000', target: 8_00_000_00, targetDate: '2029-12-01', inflationBp: 500, returnBp: 800 });
    const g2 = saveGoal(s, { name: 'Trip', kind: 'travel', icon: 'airplane', color: '#000', target: 1_00_000_00, targetDate: '2027-12-01', inflationBp: 600, returnBp: 600 });

    const before = lastMonthSurplus(s, '2026-12-13');
    expect(before).toMatchObject({ saved: 40_000_00, assigned: 0, unassigned: 40_000_00 });
    const split = suggestSurplusSplit(goalViews(s, '2026-12-13'), before.unassigned);
    expect(split.reduce((t, p) => t + p.amount, 0)).toBe(40_000_00);

    assignSurplus(s, before.period, '2026-12-13', [{ id: g1, amount: 10_000_00 }]);
    assignSurplus(s, before.period, '2026-12-14', [{ id: g1, amount: 5_000_00 }, { id: g2, amount: 5_000_00 }]);
    expect(lastMonthSurplus(s, '2026-12-13')).toMatchObject({ assigned: 20_000_00, unassigned: 20_000_00 });
    const v1 = goalViews(s, '2026-12-13').find((v) => v.goal.id === g1)!;
    expect(v1.setAside).toBe(15_000_00);
    // Assigned in December, but it is November's saving: it counts towards the recent pace.
    expect(v1.monthlyPace).toBe(5_000_00);
    expect(before.period).toEqual(periodFor('2026-11-15', 1));
  });
});

describe('sync of the new tables', () => {
  it('sends goals and valuations, keeps private valuations home, and resends to older apps', async () => {
    const { s } = family('aaaa');
    const key = await deriveKey('pass phrase', familyKdf(familyId(s)!));
    const shared = saveAccount(s, { name: 'MF', type: 'investment', ownerId: null, openingBalance: 100_00, investKind: 'mutual_fund' });
    const priv = saveAccount(s, { name: 'Secret', type: 'investment', ownerId: null, openingBalance: 100_00, investKind: 'stocks', isPrivate: true });
    recordValuation(s, shared, '2026-12-01', 150_00);
    recordValuation(s, priv, '2026-12-01', 999_00);
    saveGoal(s, { name: 'House', kind: 'house', icon: 'home', color: '#000', target: 100_00, targetDate: '2030-01-01', inflationBp: 700, returnBp: 1000 });

    const partner = makeStore('bbbb');
    importFile(partner, (await buildSyncFile(s, { deviceName: 'A', key })).bytes, key);
    expect(goalViews(partner, '2026-12-13').map((v) => v.goal.name)).toEqual(['House']);
    const pb = accountBalances(partner);
    expect(pb.find((b) => b.account.id === shared)!.value).toBe(150_00);
    expect(pb.find((b) => b.account.id === priv)).toBeUndefined();

    // A partner file from an older app (no table list): new tables are sent in full every time.
    s.read.insert(syncPeers).values({ node: 'cccc', name: 'Old phone', seen: JSON.stringify(s.knowledge()) }).run();
    expect(tablesToSendInFull(s).sort()).toEqual(['goal_contributions', 'goals', 'policies', 'valuations']);
    // Once the partner's file lists the tables, sending is incremental again.
    s.read.delete(syncPeers).run();
    const reply = await buildSyncFile(partner, { deviceName: 'B', key });
    importFile(s, reply.bytes, key);
    expect(tablesToSendInFull(s)).toEqual([]);
  });

  it('keeps changes for tables from a newer app and shows them after an update', () => {
    const s = makeStore('aaaa');
    const h = s.clock.tick();
    const res = s.applyChanges([{ t: 'future_table' as never, r: 'x1', c: 'name', h, v: '"hi"' }]);
    expect(res.applied).toBe(1);
    expect(s.changesSince({}, { excludePrivate: true }).some((c) => (c.t as string) === 'future_table')).toBe(true);
    s.upgradeTo(99);
    expect(s.getDevice('schemaVersion')).toBe('99');
  });
});
