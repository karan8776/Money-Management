import { addDays, addMonths, daysBetween, monthName, type ISODate } from './dates';

/**
 * A budgeting "month". Many families track from salary day to salary day
 * (e.g. 25th → 24th), so the start day is configurable (1–28).
 */
export interface Period {
  /** First day, inclusive. */
  start: ISODate;
  /** Day after the last day (exclusive), so queries use `date >= start AND date < end`. */
  end: ISODate;
  /** Short label such as "Dec 2026". */
  label: string;
  /** Full range such as "25 Nov – 24 Dec". */
  rangeLabel: string;
}

export function clampStartDay(day: number): number {
  if (!Number.isFinite(day)) return 1;
  return Math.min(28, Math.max(1, Math.round(day)));
}

/** The period that contains `date`. */
export function periodFor(date: ISODate, startDay = 1): Period {
  const sd = clampStartDay(startDay);
  const [y, m, d] = date.split('-').map(Number);
  let startY = y;
  let startM = m;
  if (d < sd) {
    startM -= 1;
    if (startM === 0) {
      startM = 12;
      startY -= 1;
    }
  }
  const start = `${startY}-${String(startM).padStart(2, '0')}-${String(sd).padStart(2, '0')}`;
  return buildPeriod(start, sd);
}

function buildPeriod(start: ISODate, startDay: number): Period {
  const end = addMonths(start, 1, startDay);
  const [sy, sm] = start.split('-').map(Number);
  const last = addDays(end, -1);
  const [ly, lm, ld] = last.split('-').map(Number);
  // Name the period after the month holding most of its days.
  const useEndMonth = startDay > 15;
  const label = useEndMonth ? `${monthName(lm)} ${ly}` : `${monthName(sm)} ${sy}`;
  const rangeLabel =
    startDay === 1
      ? label
      : `${Number(start.slice(8))} ${monthName(sm)} – ${ld} ${monthName(lm)}`;
  return { start, end, label, rangeLabel };
}

/** Shift a period by n months (negative for earlier periods). */
export function shiftPeriod(p: Period, n: number, startDay = 1): Period {
  return buildPeriod(addMonths(p.start, n, clampStartDay(startDay)), clampStartDay(startDay));
}

/** The `count` periods ending with the one containing `date`, oldest first. */
export function recentPeriods(date: ISODate, count: number, startDay = 1): Period[] {
  const current = periodFor(date, startDay);
  const out: Period[] = [];
  for (let i = count - 1; i >= 0; i--) out.push(shiftPeriod(current, -i, startDay));
  return out;
}

export function periodLengthDays(p: Period): number {
  return daysBetween(p.start, p.end);
}

/** Days elapsed including `date` (1 on the first day), capped to the period length. */
export function daysElapsed(p: Period, date: ISODate): number {
  const len = periodLengthDays(p);
  if (date < p.start) return 0;
  if (date >= p.end) return len;
  return daysBetween(p.start, date) + 1;
}
