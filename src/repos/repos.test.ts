import { importTransactionsCsv, transactionsToCsv } from '@/backup/csv';
import { periodFor } from '@/domain/period';
import { deriveKey, familyKdf, WrongPassphraseError } from '@/sync/envelope';
import { buildBackup, buildSyncFile, importFile, WrongFamilyError } from '@/sync/family-sync';
import { makeStore } from '@/test/make-store';
import type { Store } from '@/db/store';

import { budgetViews, setBudget } from './budgets';
import { buildDashboard } from './dashboard';
import { saveAccount } from './manage';
import { listRecurring, postDueRecurring, saveRecurring, upcomingItems } from './recurring';
import { accountBalances, categoryTotals, periodTotals } from './reports';
import { createFamily, familyId, listAccounts, listCategories, listMembers } from './setup';
import { addTransaction, listTransactions, merchantSuggestions, suggestCategory, ValidationError } from './transactions';

function family(node = 'aaaa'): { s: Store; bank: string; card: string; me: string; wife: string } {
  const s = makeStore(node);
  const { memberIds } = createFamily(s, {
    familyName: 'Sharma family',
    members: [
      { name: 'Karan', emoji: '😀' },
      { name: 'Priya', emoji: '😊' },
    ],
    monthStartDay: 1,
    accounts: [
      { name: 'HDFC Savings', type: 'bank', openingBalance: 50_000_00, ownerIndex: null },
      { name: 'ICICI Card', type: 'credit_card', openingBalance: 0, ownerIndex: 0 },
    ],
  });
  const accs = listAccounts(s);
  return { s, bank: accs[0].id, card: accs[1].id, me: memberIds[0], wife: memberIds[1] };
}

const cat = (s: Store, name: string) => listCategories(s).find((c) => c.name === name)!.id;

describe('setup', () => {
  it('creates members, categories, accounts and settings', () => {
    const { s } = family();
    expect(listMembers(s).map((m) => m.name)).toEqual(['Karan', 'Priya']);
    expect(listCategories(s, 'expense').length).toBeGreaterThan(20);
    expect(listCategories(s, 'income').map((c) => c.name)).toContain('Salary');
    expect(familyId(s)).toBeTruthy();
  });
});

describe('transactions & reports', () => {
  it('validates input', () => {
    const { s, bank } = family();
    expect(() => addTransaction(s, { date: '2026-12-01', amount: 0, kind: 'expense', accountId: bank })).toThrow(ValidationError);
    expect(() => addTransaction(s, { date: '2026-12-01', amount: 100, kind: 'transfer', accountId: bank, toAccountId: bank })).toThrow(
      ValidationError,
    );
  });

  it('computes totals, categories and balances (with a card bill payment)', () => {
    const { s, bank, card, me, wife } = family();
    addTransaction(s, { date: '2026-12-01', amount: 1_00_000_00, kind: 'income', accountId: bank, categoryId: cat(s, 'Salary'), memberId: me });
    addTransaction(s, { date: '2026-12-02', amount: 2_400_00, kind: 'expense', accountId: card, categoryId: cat(s, 'Groceries'), memberId: wife, merchant: 'BigBasket' });
    addTransaction(s, { date: '2026-12-03', amount: 600_00, kind: 'expense', accountId: bank, categoryId: cat(s, 'Food delivery'), memberId: me, merchant: 'Swiggy' });
    addTransaction(s, { date: '2026-12-05', amount: 2_400_00, kind: 'transfer', accountId: bank, toAccountId: card });
    addTransaction(s, { date: '2026-11-30', amount: 999_00, kind: 'expense', accountId: bank, categoryId: cat(s, 'Shopping') });

    const p = periodFor('2026-12-10');
    expect(periodTotals(s, p)).toEqual({ income: 1_00_000_00, expense: 3_000_00, net: 97_000_00, savingsRate: 97 });
    expect(categoryTotals(s, p).map((c) => [c.name, c.total])).toEqual([
      ['Groceries', 2_400_00],
      ['Food delivery', 600_00],
    ]);
    const bal = new Map(accountBalances(s).map((b) => [b.account.name, b.balance]));
    expect(bal.get('HDFC Savings')).toBe(50_000_00 + 1_00_000_00 - 600_00 - 2_400_00 - 999_00);
    expect(bal.get('ICICI Card')).toBe(0); // spent 2,400 then paid 2,400

    expect(listTransactions(s, { search: 'swig' })).toHaveLength(1);
    expect(listTransactions(s, { memberId: wife })).toHaveLength(1);
  });

  it('learns categories and merchants from history', () => {
    const { s, bank } = family();
    const food = cat(s, 'Food delivery');
    addTransaction(s, { date: '2026-12-01', amount: 300_00, kind: 'expense', accountId: bank, categoryId: food, merchant: 'Zomato' });
    addTransaction(s, { date: '2026-12-02', amount: 350_00, kind: 'expense', accountId: bank, categoryId: food, merchant: 'zomato' });
    expect(suggestCategory(s, 'ZOMATO')).toBe(food);
    expect(suggestCategory(s, 'Unknown')).toBeNull();
    expect(merchantSuggestions(s, 'zo')).toEqual(['Zomato']);
  });
});

describe('budgets', () => {
  it('tracks spend against limits', () => {
    const { s, bank } = family();
    const food = cat(s, 'Food delivery');
    setBudget(s, food, 3_000_00);
    setBudget(s, null, 40_000_00);
    setBudget(s, food, 4_000_00); // update, not duplicate
    addTransaction(s, { date: '2026-12-02', amount: 3_500_00, kind: 'expense', accountId: bank, categoryId: food });
    const views = budgetViews(s, periodFor('2026-12-05'), '2026-12-05');
    expect(views.map((v) => v.name)).toEqual(['Total spending', 'Food delivery']);
    expect(views[1].status.limit).toBe(4_000_00);
    expect(views[1].status.pace).toBe('too_fast');
  });
});

describe('recurring', () => {
  it('auto-posts due items once, even if run twice or on two phones', () => {
    const { s, bank } = family();
    saveRecurring(s, {
      name: 'Rent',
      kind: 'expense',
      amount: 25_000_00,
      accountId: bank,
      toAccountId: null,
      categoryId: cat(s, 'Rent'),
      memberId: null,
      merchant: null,
      note: null,
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 5,
      nextDate: '2026-10-05',
      endDate: null,
      autoPost: true,
      remindDaysBefore: 2,
      active: true,
    });
    expect(postDueRecurring(s, '2026-12-12')).toBe(3);
    expect(postDueRecurring(s, '2026-12-12')).toBe(0);
    expect(listRecurring(s)[0].nextDate).toBe('2027-01-05');
    expect(listTransactions(s, { kind: 'expense' })).toHaveLength(3);
    expect(upcomingItems(s, '2026-12-25', 14).map((u) => u.date)).toEqual(['2027-01-05']);
  });
});

describe('dashboard', () => {
  it('builds without data and with data', () => {
    const { s, bank } = family();
    expect(buildDashboard(s, '2026-12-12').totals.expense).toBe(0);
    addTransaction(s, { date: '2026-12-02', amount: 500_00, kind: 'expense', accountId: bank, categoryId: cat(s, 'Dining out') });
    const d = buildDashboard(s, '2026-12-12');
    expect(d.totals.expense).toBe(500_00);
    expect(d.trend).toHaveLength(6);
    expect(d.netWorth).toBe(50_000_00 - 500_00);
  });
});

describe('family sync files & backup', () => {
  it('joins a new phone, syncs both ways and keeps private accounts', async () => {
    const a = family('aaaa');
    const fam = familyId(a.s)!;
    const key = await deriveKey('our secret phrase', familyKdf(fam));
    saveAccount(a.s, { name: 'Personal', type: 'bank', ownerId: a.me, openingBalance: 1_000_00, isPrivate: true });
    addTransaction(a.s, { date: '2026-12-02', amount: 700_00, kind: 'expense', accountId: a.bank, merchant: 'DMart' });

    // Wife's phone starts empty and imports the file.
    const b = makeStore('bbbb');
    const f1 = await buildSyncFile(a.s, { deviceName: 'Karan phone', key });
    const r1 = importFile(b, f1.bytes, key);
    expect(r1.kind).toBe('sync');
    expect(familyId(b)).toBe(fam);
    expect(listMembers(b)).toHaveLength(2);
    expect(listAccounts(b).map((x) => x.name).sort()).toEqual(['HDFC Savings', 'ICICI Card']);
    expect(listTransactions(b)).toHaveLength(1);

    // Wife adds an expense and sends a file back; it only contains her new changes.
    addTransaction(b, { date: '2026-12-03', amount: 250_00, kind: 'expense', accountId: a.bank, merchant: 'Chai' });
    const f2 = await buildSyncFile(b, { deviceName: 'Priya phone', key });
    expect(f2.changeCount).toBeLessThan(20);
    importFile(a.s, f2.bytes, key);
    expect(listTransactions(a.s)).toHaveLength(2);

    // Next file from A only carries what B lacks.
    const f3 = await buildSyncFile(a.s, { deviceName: 'Karan phone', key });
    expect(f3.changeCount).toBe(0);
  });

  it('rejects other families and wrong passphrases', async () => {
    const a = family('aaaa');
    const other = family('cccc');
    const keyA = await deriveKey('pass', familyKdf(familyId(a.s)!));
    const f = await buildSyncFile(a.s, { deviceName: 'A', key: keyA });
    expect(() => importFile(other.s, f.bytes, keyA)).toThrow(WrongFamilyError);
    const wrong = await deriveKey('nope', familyKdf(familyId(a.s)!));
    expect(() => importFile(makeStore('dddd'), f.bytes, wrong)).toThrow(WrongPassphraseError);
  });

  it('restores a full backup including private accounts', async () => {
    const a = family('aaaa');
    saveAccount(a.s, { name: 'Secret', type: 'bank', ownerId: null, openingBalance: 0, isPrivate: true });
    const key = await deriveKey('pass', familyKdf(familyId(a.s)!));
    const backup = await buildBackup(a.s, { deviceName: 'A', key });
    const restored = makeStore('aaaa');
    const r = importFile(restored, backup, key);
    expect(r.kind).toBe('backup');
    expect(listAccounts(restored).map((x) => x.name)).toContain('Secret');
  });
});

describe('csv', () => {
  it('round-trips and skips duplicates', () => {
    const { s, bank } = family();
    addTransaction(s, { date: '2026-12-01', amount: 1_234_50, kind: 'expense', accountId: bank, categoryId: cat(s, 'Groceries'), merchant: 'Big, "Basket"' });
    const csv = transactionsToCsv(s);
    expect(csv.split('\n')[0]).toContain('Date,Type,Amount');
    expect(csv).toContain('1234.5');

    const other = family('bbbb').s;
    const r = importTransactionsCsv(other, csv);
    expect(r).toMatchObject({ imported: 1, skippedDuplicates: 0, errors: [] });
    const t = listTransactions(other)[0];
    expect(t).toMatchObject({ amount: 1_234_50, merchant: 'Big, "Basket"', source: 'import' });
    expect(importTransactionsCsv(other, csv)).toMatchObject({ imported: 0, skippedDuplicates: 1 });
    expect(importTransactionsCsv(other, 'Date,Type,Amount\nbad,expense,1\n').errors).toHaveLength(1);
  });

  it('keeps who a payment was for and whether it is paid back; older files without those columns still import', () => {
    const { s, bank } = family();
    const [me, partner] = listMembers(s);
    addTransaction(s, { date: '2026-12-01', amount: 2_000_00, kind: 'expense', accountId: bank, memberId: me.id, forMemberId: partner.id, payBack: true, merchant: 'Myntra' });
    const other = family('bbbb').s;
    importTransactionsCsv(other, transactionsToCsv(s));
    expect(listTransactions(other)[0]).toMatchObject({ forMemberId: listMembers(other)[1].id, payBack: true });

    const old = family('cccc').s;
    const r = importTransactionsCsv(old, 'Date,Type,Amount,Account,Merchant\n2026-12-01,expense,500,HDFC,Myntra\n');
    expect(r).toMatchObject({ imported: 1, errors: [] });
    expect(listTransactions(old)[0]).toMatchObject({ forMemberId: null, payBack: false });
  });
});
