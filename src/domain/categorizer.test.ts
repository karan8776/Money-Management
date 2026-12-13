import { CategoryModel, merchantKey, merchantTokens, ruleMatches, suggestFromModel, type CategoryRule, type Example } from './categorizer';

const ex = (merchant: string, categoryId: string, date = '2026-11-01'): Example => ({ merchant, categoryId, date });

const rule = (r: Partial<CategoryRule> & Pick<CategoryRule, 'type' | 'match' | 'categoryId'>): CategoryRule => ({
  id: `r-${r.match}`,
  kind: 'expense',
  label: r.match,
  learned: false,
  private: false,
  updatedAt: '2026-12-01T00:00:00Z',
  ...r,
});

describe('payee keys', () => {
  it('keeps the meaningful words of a payee', () => {
    expect(merchantKey('SWIGGY8@YBL')).toBe('swiggy');
    expect(merchantKey('Swiggy BLR')).toBe('swiggy');
    expect(merchantKey('Apollo Pharmacy Pvt Ltd')).toBe('apollo pharmacy');
    expect(merchantKey('UPI-ZOMATO LIMITED')).toBe('zomato');
    expect(merchantTokens('Tata 1mg Technologies')).toEqual(['tata', 'mg']);
    expect(merchantKey('Payment 123456')).toBe('');
  });

  it('matches payee rules exactly and keyword rules at word starts', () => {
    expect(ruleMatches({ type: 'merchant', match: 'swiggy' }, 'SWIGGY BLR')).toBe(true);
    expect(ruleMatches({ type: 'merchant', match: 'swiggy' }, 'Swiggy Instamart')).toBe(false);
    expect(ruleMatches({ type: 'keyword', match: 'petrol pump' }, 'Sai Petrol Pump Ltd')).toBe(true);
    expect(ruleMatches({ type: 'keyword', match: 'pump' }, 'Sai', 'UPI/P2M/SAI PUMPS/123')).toBe(true);
    expect(ruleMatches({ type: 'keyword', match: 'ola' }, 'Coca Cola')).toBe(false);
  });
});

describe('history', () => {
  it('follows recent corrections, but not a one-off', () => {
    const older = ['2026-10-01', '2026-10-05', '2026-10-09', '2026-10-13', '2026-10-17'].map((d) => ex('Swiggy', 'dining', d));
    const oneOff = new CategoryModel([...older, ex('SWIGGY', 'delivery', '2026-11-01')]);
    expect(oneOff.history('swiggy blr')).toMatchObject({ categoryId: 'dining', sure: false });

    const twice = new CategoryModel([...older, ex('Swiggy', 'delivery', '2026-11-01'), ex('Swiggy', 'delivery', '2026-11-03')]);
    expect(twice.history('Swiggy')?.categoryId).toBe('delivery');
  });

  it('is sure when the payee always had the same category', () => {
    const m = new CategoryModel([ex('Zomato', 'delivery'), ex('zomato', 'delivery', '2026-11-02')]);
    expect(m.history('ZOMATO')).toMatchObject({ categoryId: 'delivery', source: 'history', confidence: 1, sure: true });
    expect(m.history('Unknown')).toBeNull();
  });

  it('ignores categories that no longer exist', () => {
    const m = new CategoryModel([ex('Zomato', 'gone')], new Set(['delivery']));
    expect(m.history('Zomato')).toBeNull();
  });
});

describe('similar payees', () => {
  const training = [
    ex('Apollo Pharmacy', 'medical'),
    ex('MedPlus Pharmacy', 'medical'),
    ex('Wellness Forever Pharmacy', 'medical'),
    ex('Dominos Pizza', 'dining'),
    ex('Pizza Hut', 'dining'),
    ex('Big Bazaar', 'groceries'),
    ex('Reliance Fresh', 'groceries'),
    ex('Uber', 'transport'),
  ];

  it('guesses from shared words, without being sure', () => {
    const m = new CategoryModel(training);
    const s = m.similar('Sai Pharmacy');
    expect(s).toMatchObject({ categoryId: 'medical', source: 'similar', sure: false });
    expect(s!.confidence).toBeGreaterThan(0.7);
    expect(m.similar('Something New')).toBeNull();
  });

  it('becomes sure with enough payees behind the word', () => {
    const more = ['Noble', 'Guardian', 'Frank Ross', 'City'].map((n) => ex(`${n} Pharmacy`, 'medical'));
    const s = new CategoryModel([...training, ...more]).similar('Sai Pharmacy');
    expect(s).toMatchObject({ categoryId: 'medical', sure: true });
  });

  it('does not guess with too little history', () => {
    expect(new CategoryModel(training.slice(0, 3)).similar('Sai Pharmacy')).toBeNull();
  });

  it('a payee used many times does not outweigh many payees', () => {
    const chai = Array.from({ length: 200 }, (_, i) => ex('Ramu Tea Stall', 'dining', `2026-0${1 + (i % 9)}-01`));
    const stalls = ['Fruit', 'Vegetable', 'Flower', 'Milk'].map((n) => ex(`${n} Stall`, 'groceries'));
    expect(new CategoryModel([...chai, ...stalls, ...training]).similar('Sabzi Stall')?.categoryId).toBe('groceries');
  });
});

describe('suggestFromModel', () => {
  const model = new CategoryModel([ex('Swiggy', 'dining'), ex('Swiggy', 'dining')]);

  it('puts payee rules before history, and the longest keyword first', () => {
    const rules = [
      rule({ type: 'merchant', match: 'swiggy', categoryId: 'delivery' }),
      rule({ type: 'keyword', match: 'pump', categoryId: 'other' }),
      rule({ type: 'keyword', match: 'petrol pump', categoryId: 'fuel' }),
    ];
    expect(suggestFromModel(model, rules, 'Swiggy')).toMatchObject({ categoryId: 'delivery', source: 'rule', sure: true });
    expect(suggestFromModel(model, rules, 'Sai Petrol Pump')).toMatchObject({ categoryId: 'fuel', source: 'keyword' });
    expect(suggestFromModel(model, [], 'Swiggy')).toMatchObject({ categoryId: 'dining', source: 'history' });
  });

  it('skips rules pointing at a category that no longer exists', () => {
    const rules = [rule({ type: 'merchant', match: 'swiggy', categoryId: 'gone' })];
    expect(suggestFromModel(model, rules, 'Swiggy', '', new Set(['dining']))?.categoryId).toBe('dining');
  });
});
