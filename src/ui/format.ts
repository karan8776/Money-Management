import type { GoalStatus } from '@/domain/goals';

/** "12.4% a year" for an XIRR fraction, or "—" when there is too little history. */
export function formatReturn(x: number | null, suffix = ' a yr'): string {
  if (x === null || !Number.isFinite(x)) return '—';
  return `${(x * 100).toFixed(1)}%${suffix}`;
}

/** Basis points → "7.1". */
export function bpToInput(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return '';
  return String(Math.round(bp) / 100);
}

/** "7.1" → 710; empty → null; invalid → undefined. */
export function inputToBp(s: string): number | null | undefined {
  const t = s.trim().replace('%', '');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

export const GOAL_STATUS: Record<GoalStatus, { label: string; tone: 'income' | 'expense' | 'warning' | 'muted'; icon: string }> = {
  achieved: { label: 'Reached', tone: 'income', icon: 'check-circle' },
  on_track: { label: 'On track', tone: 'income', icon: 'trending-up' },
  behind: { label: 'Behind', tone: 'warning', icon: 'alert-outline' },
  not_started: { label: 'Not started', tone: 'muted', icon: 'clock-outline' },
  overdue: { label: 'Date passed', tone: 'expense', icon: 'calendar-alert' },
};

/** "3 yrs 4 mo", "8 mo", "Now". */
export function formatMonths(months: number): string {
  if (months <= 0) return 'Now';
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (!y) return `${m} mo`;
  return m ? `${y} yr${y > 1 ? 's' : ''} ${m} mo` : `${y} yr${y > 1 ? 's' : ''}`;
}

/** "Dec 2031" */
export function monthYear(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Replaces rupee amounts inside a sentence ("₹1.2L", "₹45,000") for "hide amounts". */
export function maskAmounts(text: string, hidden: boolean): string {
  return hidden ? text.replace(/₹\s?[\d,]+(\.\d+)?\s?(Cr|L|K)?/g, '₹ ••••') : text;
}
