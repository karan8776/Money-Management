import type { Store } from '@/db/store';
import { makeStore } from '@/test/make-store';

import {
  acceptCorrection,
  applyFillSuggestions,
  correctionOffer,
  deleteRule,
  listRules,
  saveRule,
  suggestCategoryDetail,
  transactionsForRule,
  uncategorizedSuggestions,
} from './categorize';
import { saveAccount } from './manage';
import { createFamily, listAccounts } from './setup';
import { isSure, previewText, saveCaptured, withAccount } from './sms-capture';
import { addTransaction, getTransaction, listTransactions, suggestCategory, updateTransaction } from './transactions';

const TODAY = '2026-12-06';

function family(): { s: Store; hdfc: string } {
  const s = makeStore('aaaa');
  createFamily(s, {
    familyName: 'Sharma family',
    members: [{ name: 'Karan', emoji: '😀' }],
    monthStartDay: 1,
    accounts: [{ name: 'HDFC Savings', type: 'bank', openingBalance: 50_000_00, ownerIndex: null }],
  });
  return { s, hdfc: listAccounts(s)[0].id };
}

const spend = (s: Store, accountId: string, merchant: string, categoryId: string | null, date = '2026-11-01', amount = 100_00) =>
  addTransaction(s, { date, amount, kind: 'expense', accountId, merchant, categoryId });

const SWIGGY = 'Sent Rs.450.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 05/12/26\nRef 634512345678';

describe('suggestions', () => {
  it('uses your history first, then common merchants, for the right kind', () => {
    const { s, hdfc } = family();
    expect(suggestCategory(s, 'Netflix')).toBe('cat-subscriptions');
    spend(s, hdfc, 'Netflix', 'cat-entertainment');
    expect(suggestCategoryDetail(s, 'NETFLIX.COM', 'expense')).toMatchObject({ categoryId: 'cat-entertainment', source: 'history' });
    expect(suggestCategory(s, 'Acme Technologies Salary', 'income')).toBe('cat-salary');
  });

  it('guesses from similar payees, but not surely enough to add an SMS by itself', () => {
    const { s, hdfc } = family();
    for (const n of ['Fruit', 'Vegetable']) spend(s, hdfc, `${n} Stall`, 'cat-groceries');
    spend(s, hdfc, 'Big Bazaar', 'cat-groceries');
    spend(s, hdfc, 'Ganesh Sweets', 'cat-dining');
    spend(s, hdfc, 'Ramesh', 'cat-parents');
    spend(s, hdfc, 'Uber', 'cat-transport');
    const item = previewText(s, SWIGGY.replace('SWIGGY', 'SABZI STALL'), TODAY).items[0];
    expect(item).toMatchObject({ categoryId: 'cat-groceries', categorySure: false });
    expect(isSure({ ...item, accountSure: true })).toBe(false);
  });
});

describe('learning from corrections', () => {
  it('a category changed in the SMS review becomes a rule for that payee', () => {
    const { s, hdfc } = family();
    const p = previewText(s, SWIGGY, TODAY);
    expect(p.items[0].categoryId).toBe('cat-delivery');
    saveCaptured(s, withAccount(s, p.items, p.items[0].id, hdfc).map((i) => ({ ...i, categoryId: 'cat-dining' })));
    expect(listRules(s)).toMatchObject([{ type: 'merchant', match: 'swiggy', categoryId: 'cat-dining', learned: true, private: false }]);
    expect(suggestCategoryDetail(s, 'Swiggy BLR', 'expense')).toMatchObject({ categoryId: 'cat-dining', source: 'rule', sure: true });

    // Accepting a suggestion makes no rule.
    const again = previewText(s, SWIGGY.replace('450.00', '460.00').replace('Ref 634512345678', 'Ref 634512345699'), TODAY);
    expect(again.items[0].categoryId).toBe('cat-dining');
    saveCaptured(s, withAccount(s, again.items, again.items[0].id, hdfc));
    expect(listRules(s)).toHaveLength(1);
  });

  it('keeps a rule from a private account on this phone', () => {
    const { s } = family();
    saveAccount(s, { name: 'My HDFC', type: 'bank', openingBalance: 0, ownerId: null, isPrivate: true });
    const priv = listAccounts(s).find((a) => a.name === 'My HDFC')!.id;
    const p = previewText(s, SWIGGY, TODAY);
    saveCaptured(s, withAccount(s, p.items, p.items[0].id, priv).map((i) => ({ ...i, categoryId: 'cat-dining' })));
    expect(listRules(s)).toMatchObject([{ match: 'swiggy', private: true }]);
    expect(s.changesSince({}, { excludePrivate: true }).some((c) => c.t === 'family_settings' && c.r.startsWith('catRule:'))).toBe(false);
    deleteRule(s, listRules(s)[0].id);
    expect(listRules(s)).toEqual([]);
  });

  it('after an edit, offers a rule and to change the other transactions', () => {
    const { s, hdfc } = family();
    spend(s, hdfc, 'Swiggy', 'cat-dining', '2026-10-01');
    spend(s, hdfc, 'Swiggy', 'cat-dining', '2026-10-08');
    const id = spend(s, hdfc, 'SWIGGY', 'cat-dining', '2026-10-15');
    spend(s, hdfc, 'Swiggy Instamart', 'cat-groceries', '2026-10-20');

    const t = getTransaction(s, id)!;
    updateTransaction(s, id, { ...t, categoryId: 'cat-delivery' });
    const offer = correctionOffer(s, getTransaction(s, id)!)!;
    expect(offer).toMatchObject({ offerRule: true, categoryId: 'cat-delivery', othersCategoryId: 'cat-dining' });
    expect(offer.others).toHaveLength(2);

    acceptCorrection(s, offer, { rule: true, others: true, accountId: hdfc });
    expect(listTransactions(s).map((x) => [x.merchant, x.categoryId])).toEqual(
      expect.arrayContaining([
        ['Swiggy', 'cat-delivery'],
        ['SWIGGY', 'cat-delivery'],
        ['Swiggy Instamart', 'cat-groceries'],
      ]),
    );
    expect(suggestCategory(s, 'swiggy')).toBe('cat-delivery');
    // Nothing more to offer now.
    expect(correctionOffer(s, getTransaction(s, id)!)).toBeNull();
  });

  it('offers nothing for a payee seen only once', () => {
    const { s, hdfc } = family();
    const id = spend(s, hdfc, 'Corner Bakery', 'cat-dining');
    updateTransaction(s, id, { ...getTransaction(s, id)!, categoryId: 'cat-groceries' });
    expect(correctionOffer(s, getTransaction(s, id)!)).toBeNull();
  });
});

describe('rules and filling in', () => {
  it('keyword rules find past transactions and new ones', () => {
    const { s, hdfc } = family();
    spend(s, hdfc, 'Sai Petrol Pump', null);
    spend(s, hdfc, 'Om Petrol Pump', 'cat-other');
    spend(s, hdfc, 'Pumpkin Cafe', 'cat-dining');
    const id = saveRule(s, { type: 'keyword', text: 'Petrol Pump', kind: 'expense', categoryId: 'cat-fuel' })!;
    const rule = listRules(s).find((r) => r.id === id)!;
    expect(rule).toMatchObject({ match: 'petrol pump', label: 'Petrol Pump', learned: false });
    expect(transactionsForRule(s, rule).map((t) => t.merchant).sort()).toEqual(['Om Petrol Pump', 'Sai Petrol Pump']);
    expect(suggestCategory(s, 'Laxmi Petrol Pump')).toBe('cat-fuel');
    expect(saveRule(s, { type: 'keyword', text: ' ! ', kind: 'expense', categoryId: 'cat-fuel' })).toBeNull();
  });

  it('suggests categories for uncategorized transactions, grouped by payee', () => {
    const { s, hdfc } = family();
    spend(s, hdfc, 'Zomato', 'cat-dining', '2026-10-01');
    spend(s, hdfc, 'ZOMATO', null, '2026-11-01');
    spend(s, hdfc, 'zomato ltd', null, '2026-11-02');
    spend(s, hdfc, 'Netflix', null);
    spend(s, hdfc, 'Ramesh', null);
    const { total, suggestions } = uncategorizedSuggestions(s);
    expect(total).toBe(4);
    expect(suggestions.map((x) => [x.merchant, x.ids.length, x.categoryId, x.source])).toEqual([
      ['ZOMATO', 2, 'cat-dining', 'history'],
      ['Netflix', 1, 'cat-subscriptions', 'common'],
    ]);
    expect(applyFillSuggestions(s, suggestions)).toBe(3);
    expect(uncategorizedSuggestions(s)).toEqual({ total: 1, suggestions: [] });
  });
});
