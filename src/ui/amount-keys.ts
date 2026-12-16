/** Keys of the amount keypad. */
export type AmountKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back' | 'clear';

/** Largest whole-rupee part: 99,99,99,999 (just under ₹100 crore). */
export const MAX_INT_DIGITS = 9;

/**
 * Applies one keypad press to the raw amount string ("1234.5", no grouping).
 * Returns the same string when the key would make it invalid, so the caller can
 * tell "rejected" (shake + error haptic) from "accepted" by comparing.
 */
export function applyKey(raw: string, key: AmountKey): string {
  if (key === 'clear') return '';
  if (key === 'back') return raw.slice(0, -1);
  const dot = raw.indexOf('.');
  if (key === '.') {
    if (dot >= 0) return raw;
    return raw === '' ? '0.' : `${raw}.`;
  }
  if (dot >= 0) {
    // At most two decimals (paise).
    return raw.length - dot - 1 >= 2 ? raw : raw + key;
  }
  if (raw === '0') return key; // no leading zeros: "0" then "5" is "5"
  if (raw.length >= MAX_INT_DIGITS) return raw;
  if (raw === '' && key === '0') return '0';
  return raw + key;
}
