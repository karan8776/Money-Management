import { formatAmountInput, parseRupeesToPaise } from '@/domain/money';

import { applyKey, MAX_INT_DIGITS, type AmountKey } from './amount-keys';
import { linear, nearestIndex, niceTicks, topN } from './viz/scale';

const type = (keys: AmountKey[], start = '') => keys.reduce(applyKey, start);

describe('amount keypad', () => {
  it('builds an amount digit by digit', () => {
    expect(type(['1', '2', '3', '.', '5'])).toBe('123.5');
  });

  it('allows at most two decimals and one dot', () => {
    expect(type(['9', '.', '9', '9', '9'])).toBe('9.99');
    expect(type(['9', '.', '.', '5'])).toBe('9.5');
  });

  it('starts a leading dot as "0."', () => {
    expect(type(['.', '5'])).toBe('0.5');
  });

  it('drops leading zeros', () => {
    expect(type(['0', '0', '7'])).toBe('7');
    expect(type(['0', '.', '0', '5'])).toBe('0.05');
  });

  it('caps the rupee part', () => {
    const nines = Array<AmountKey>(MAX_INT_DIGITS + 3).fill('9');
    expect(type(nines)).toHaveLength(MAX_INT_DIGITS);
    expect(type([...nines, '.', '5'])).toBe(`${'9'.repeat(MAX_INT_DIGITS)}.5`);
  });

  it('deletes and clears', () => {
    expect(type(['1', '2', 'back'])).toBe('1');
    expect(type(['back'])).toBe('');
    expect(type(['1', '2', 'clear'])).toBe('');
  });

  it('always yields something parseable', () => {
    for (const raw of ['', '0.', '12.', '12.3', '999999999.99']) {
      if (raw) expect(parseRupeesToPaise(raw)).not.toBeNull();
    }
  });
});

describe('formatAmountInput', () => {
  it('groups Indian style while typing', () => {
    expect(formatAmountInput('123456.5')).toBe('1,23,456.5');
    expect(formatAmountInput('12345678')).toBe('1,23,45,678');
    expect(formatAmountInput('999')).toBe('999');
  });

  it('keeps a trailing dot and typed decimals', () => {
    expect(formatAmountInput('1000.')).toBe('1,000.');
    expect(formatAmountInput('0.50')).toBe('0.50');
    expect(formatAmountInput('')).toBe('');
  });
});

describe('chart scale', () => {
  it('picks round ticks that include zero and cover the data', () => {
    expect(niceTicks(0, 87, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(0, 1_234_567, 4)).toEqual([0, 500_000, 1_000_000, 1_500_000]);
    const t = niceTicks(-30, 70, 4);
    expect(t[0]).toBeLessThanOrEqual(-30);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(70);
    expect(t).toContain(0);
  });

  it('can zoom to the data instead of starting at zero', () => {
    const t = niceTicks(1_020_000, 1_180_000, 4, false);
    expect(t[0]).toBeGreaterThan(0);
    expect(t[0]).toBeLessThanOrEqual(1_020_000);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(1_180_000);
    expect(niceTicks(500, 500, 4, false).length).toBeGreaterThan(1);
  });

  it('handles flat and empty data', () => {
    expect(niceTicks(0, 0).length).toBeGreaterThan(1);
    expect(niceTicks(NaN, 5)).toEqual([0]);
  });

  it('maps values linearly (inverted for SVG y)', () => {
    const y = linear([0, 100], [200, 0]);
    expect(y(0)).toBe(200);
    expect(y(50)).toBe(100);
    expect(linear([5, 5], [0, 10])(5)).toBe(0);
  });

  it('snaps to the nearest point', () => {
    expect(nearestIndex(0, 6, 10, 20)).toBe(0);
    expect(nearestIndex(41, 6, 10, 20)).toBe(2);
    expect(nearestIndex(999, 6, 10, 20)).toBe(5);
    expect(nearestIndex(5, 0, 10, 20)).toBe(-1);
  });

  it('keeps the top parts and folds the rest into Other', () => {
    const parts = [5, 1, 9, 3, 7, 2, 0].map((value, i) => ({ id: String(i), value }));
    const out = topN(parts, 3, (value) => ({ id: 'other', value }));
    expect(out.map((p) => p.value)).toEqual([9, 7, 5, 6]);
    expect(topN(parts.slice(0, 4), 3, (value) => ({ id: 'other', value }))).toHaveLength(4);
  });
});
