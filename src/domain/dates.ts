/**
 * Calendar dates are stored as local "YYYY-MM-DD" strings (no time zone),
 * which sort correctly as text and compare with < and >.
 */
export type ISODate = string;

const pad = (n: number) => String(n).padStart(2, '0');

export function toISODate(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromISODate(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function today(): ISODate {
  return toISODate(new Date());
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(year, month1, 0).getDate();
}

/** Adds days to an ISO date. */
export function addDays(s: ISODate, days: number): ISODate {
  const d = fromISODate(s);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

/**
 * Adds months, clamping the day to the target month's length
 * (Jan 31 + 1 month → Feb 28/29). `preferredDay` keeps a "31st" schedule
 * on the 31st whenever the month allows it.
 */
export function addMonths(s: ISODate, months: number, preferredDay?: number): ISODate {
  const [y, m, d] = s.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const day = Math.min(preferredDay ?? d, daysInMonth(ny, nm));
  return `${ny}-${pad(nm)}-${pad(day)}`;
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: ISODate, b: ISODate): number {
  const ms = fromISODate(b).getTime() - fromISODate(a).getTime();
  return Math.round(ms / 86_400_000);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function monthName(month1: number): string {
  return MONTHS[month1 - 1];
}

/** "12 Dec 2026", or "12 Dec" when `withYear` is false. */
export function formatDate(s: ISODate, withYear = true): string {
  const [y, m, d] = s.split('-').map(Number);
  return withYear ? `${d} ${monthName(m)} ${y}` : `${d} ${monthName(m)}`;
}

/** "Today", "Yesterday", or "Mon, 7 Dec". */
export function formatDayHeading(s: ISODate, todayISO: ISODate = today()): string {
  if (s === todayISO) return 'Today';
  if (s === addDays(todayISO, -1)) return 'Yesterday';
  const d = fromISODate(s);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  const sameYear = s.slice(0, 4) === todayISO.slice(0, 4);
  return `${wd}, ${formatDate(s, !sameYear)}`;
}

/** Accepts "YYYY-MM-DD" (or "DD/MM/YYYY") typed by a person; returns null when it isn't a real date. */
export function parseDateInput(input: string): ISODate | null {
  const t = input.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else {
    match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
    if (!match) return null;
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m) || y < 1900 || y > 2200) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
