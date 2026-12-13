import type { PolicyKind, PremiumFrequency } from '@/db/schema';

import { addMonths, type ISODate } from './dates';

/** Months between premiums; null for a single premium. */
export function frequencyMonths(f: PremiumFrequency): number | null {
  switch (f) {
    case 'monthly':
      return 1;
    case 'quarterly':
      return 3;
    case 'half_yearly':
      return 6;
    case 'yearly':
      return 12;
    case 'single':
      return null;
  }
}

/** Premium paid in a year (0 for a single premium). */
export function yearlyPremium(premium: number, f: PremiumFrequency): number {
  const m = frequencyMonths(f);
  return m ? Math.round((premium * 12) / m) : 0;
}

/**
 * The next premium due on or after `today`, stepping from a known due date by the premium
 * frequency (keeping the original day of the month). Null when there is none: a single
 * premium already paid, or the policy ends first.
 */
export function nextPremiumDue(
  p: { dueDate: ISODate | null; frequency: PremiumFrequency; endDate: ISODate | null },
  today: ISODate,
): ISODate | null {
  if (!p.dueDate) return null;
  const step = frequencyMonths(p.frequency);
  let due = p.dueDate;
  if (due < today) {
    if (!step) return null;
    const day = Number(p.dueDate.slice(8, 10));
    const [y0, m0] = p.dueDate.split('-').map(Number);
    const [y1, m1] = today.split('-').map(Number);
    // Jump close to today, then step.
    let n = Math.max(0, Math.floor(((y1 - y0) * 12 + (m1 - m0)) / step) - 1);
    due = addMonths(p.dueDate, n * step, day);
    while (due < today) {
      n += 1;
      due = addMonths(p.dueDate, n * step, day);
    }
  }
  if (p.endDate && due >= p.endDate) return null;
  return due;
}

/** True while the policy is in force. */
export function isActivePolicy(p: { endDate: ISODate | null }, today: ISODate): boolean {
  return !p.endDate || p.endDate >= today;
}

/** Policies whose cover protects the family's income if the insured person dies. */
export function isLifeCover(kind: PolicyKind): boolean {
  return kind === 'term' || kind === 'life';
}

/**
 * Premium dates in [from, to), stepping from the known due date in both directions by the frequency.
 * A single premium counts on its date. Nothing on or after the end date.
 */
export function premiumDatesBetween(
  p: { dueDate: ISODate | null; frequency: PremiumFrequency; endDate: ISODate | null },
  from: ISODate,
  to: ISODate,
): ISODate[] {
  if (!p.dueDate) return [];
  const inForce = (d: ISODate) => !p.endDate || d < p.endDate;
  const step = frequencyMonths(p.frequency);
  if (!step) return p.dueDate >= from && p.dueDate < to && inForce(p.dueDate) ? [p.dueDate] : [];
  const day = Number(p.dueDate.slice(8, 10));
  const [y0, m0] = p.dueDate.split('-').map(Number);
  const [y1, m1] = from.split('-').map(Number);
  // Start a step or two before `from`, then walk forward.
  let n = Math.floor(((y1 - y0) * 12 + (m1 - m0)) / step) - 1;
  const out: ISODate[] = [];
  for (let guard = 0; guard < 40; guard++, n++) {
    const d = addMonths(p.dueDate, n * step, day);
    if (d >= to) break;
    if (d >= from && inForce(d)) out.push(d);
  }
  return out;
}
