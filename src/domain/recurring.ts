import { addDays, addMonths, type ISODate } from './dates';

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Schedule {
  frequency: Frequency;
  /** Every N units (every 2 weeks, every 3 months...). */
  interval: number;
  /** For monthly/yearly: preferred day of month (1–31), clamped in short months. */
  dayOfMonth?: number | null;
  /** Next date this rule is due. */
  nextDate: ISODate;
  endDate?: ISODate | null;
}

/** The occurrence after `date` for this schedule. */
export function advance(date: ISODate, s: Pick<Schedule, 'frequency' | 'interval' | 'dayOfMonth'>): ISODate {
  const n = Math.max(1, Math.floor(s.interval || 1));
  switch (s.frequency) {
    case 'daily':
      return addDays(date, n);
    case 'weekly':
      return addDays(date, 7 * n);
    case 'monthly':
      return addMonths(date, n, s.dayOfMonth ?? undefined);
    case 'yearly':
      return addMonths(date, 12 * n, s.dayOfMonth ?? undefined);
  }
}

/**
 * All occurrences due on or before `upTo`, plus the following next date.
 * Capped at `max` occurrences so a long-unused app can't create thousands of rows.
 */
export function dueOccurrences(s: Schedule, upTo: ISODate, max = 120): { dates: ISODate[]; nextDate: ISODate } {
  const dates: ISODate[] = [];
  let cursor = s.nextDate;
  while (cursor <= upTo && dates.length < max) {
    if (s.endDate && cursor > s.endDate) break;
    dates.push(cursor);
    cursor = advance(cursor, s);
  }
  return { dates, nextDate: cursor };
}

/** Upcoming occurrences from `from` (inclusive) up to `until` (inclusive). */
export function upcoming(s: Schedule, from: ISODate, until: ISODate, max = 31): ISODate[] {
  const out: ISODate[] = [];
  let cursor = s.nextDate;
  let guard = 0;
  while (cursor < from && guard++ < 1000) cursor = advance(cursor, s);
  while (cursor <= until && out.length < max) {
    if (s.endDate && cursor > s.endDate) break;
    out.push(cursor);
    cursor = advance(cursor, s);
  }
  return out;
}

/** How many times per month a schedule fires on average (for budgeting). */
export function monthlyMultiplier(s: Pick<Schedule, 'frequency' | 'interval'>): number {
  const n = Math.max(1, s.interval || 1);
  switch (s.frequency) {
    case 'daily':
      return 30.44 / n;
    case 'weekly':
      return 4.345 / n;
    case 'monthly':
      return 1 / n;
    case 'yearly':
      return 1 / (12 * n);
  }
}

export function describeSchedule(s: Pick<Schedule, 'frequency' | 'interval' | 'dayOfMonth'>): string {
  const n = Math.max(1, s.interval || 1);
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[s.frequency];
  const every = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if ((s.frequency === 'monthly' || s.frequency === 'yearly') && s.dayOfMonth) {
    return `${every} on day ${s.dayOfMonth}`;
  }
  return every;
}
