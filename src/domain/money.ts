/**
 * Money is always stored as an integer number of paise (1 rupee = 100 paise).
 * Never do arithmetic on floating-point rupees.
 */
export type Paise = number;

/** Groups an integer string the Indian way: 12,34,56,789. */
function groupIndian(intDigits: string): string {
  if (intDigits.length <= 3) return intDigits;
  const last3 = intDigits.slice(-3);
  let rest = intDigits.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) parts.unshift(rest);
  return `${parts.join(',')},${last3}`;
}

export interface FormatOptions {
  /** Show ₹1.2L / ₹3.4Cr / ₹12.5K instead of the full number. */
  compact?: boolean;
  /** Always show paise (".00"). Default: only when non-zero. */
  showPaise?: boolean;
  /** Prefix positive numbers with "+". */
  showPlus?: boolean;
  /** Omit the ₹ symbol. */
  noSymbol?: boolean;
}

function trimDecimal(n: number, digits: number): string {
  const s = n.toFixed(digits);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** Formats paise as Indian rupees, e.g. 12345650 → "₹1,23,456.50". */
export function formatINR(paise: Paise, opts: FormatOptions = {}): string {
  const negative = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const symbol = opts.noSymbol ? '' : '₹';
  const sign = negative ? '-' : opts.showPlus && abs > 0 ? '+' : '';

  if (opts.compact) {
    const rupees = abs / 100;
    let body: string;
    if (rupees >= 1_00_00_000) body = `${trimDecimal(rupees / 1_00_00_000, 2)}Cr`;
    else if (rupees >= 1_00_000) body = `${trimDecimal(rupees / 1_00_000, 2)}L`;
    else if (rupees >= 1_000) body = `${trimDecimal(rupees / 1_000, 1)}K`;
    else body = trimDecimal(rupees, 0);
    return `${sign}${symbol}${body}`;
  }

  const rupees = Math.floor(abs / 100);
  const fraction = abs % 100;
  const intPart = groupIndian(String(rupees));
  const showFraction = opts.showPaise || fraction !== 0;
  const frac = showFraction ? `.${String(fraction).padStart(2, '0')}` : '';
  return `${sign}${symbol}${intPart}${frac}`;
}

/**
 * Parses user input like "1,234.5", "₹ 99" or "Rs.250" into paise.
 * Returns null for anything that is not a valid non-negative amount.
 */
export function parseRupeesToPaise(input: string): Paise | null {
  const cleaned = input.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '').replace(/^inr/i, '');
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned) && !/^\.\d{1,2}$/.test(cleaned)) return null;
  const [intPart, fracPart = ''] = cleaned.split('.');
  const paise = Number(intPart || '0') * 100 + Number(fracPart.padEnd(2, '0') || '0');
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Converts paise to a plain rupee string for editing, e.g. 12350 → "123.5". */
export function paiseToInput(paise: Paise): string {
  const rupees = Math.floor(Math.abs(paise) / 100);
  const fraction = Math.abs(paise) % 100;
  if (fraction === 0) return String(rupees);
  return `${rupees}.${String(fraction).padStart(2, '0')}`.replace(/0$/, '');
}

/**
 * Groups a raw amount the way it is being typed, Indian style: "123456.5" → "1,23,456.5".
 * Keeps a trailing "." and the decimals exactly as typed.
 */
export function formatAmountInput(raw: string): string {
  if (!raw) return '';
  const [int, frac] = raw.split('.');
  const grouped = groupIndian(int.replace(/^0+(?=\d)/, '') || '0');
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

/** Rounds a ratio to a whole percent; returns 0 when the denominator is 0. */
export function percent(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((part / whole) * 100);
}

/**
 * Future value of a monthly SIP (investment at the start of each month).
 * @param monthly amount invested each month, in paise
 * @param annualReturnPct expected yearly return, e.g. 12
 */
export function sipFutureValue(monthly: Paise, annualReturnPct: number, years: number): Paise {
  const n = Math.round(years * 12);
  const i = annualReturnPct / 100 / 12;
  if (i === 0) return monthly * n;
  return Math.round(monthly * ((Math.pow(1 + i, n) - 1) / i) * (1 + i));
}

/** Monthly SIP needed to reach `target` in `years` at `annualReturnPct`. */
export function sipRequiredForTarget(target: Paise, annualReturnPct: number, years: number): Paise {
  const n = Math.round(years * 12);
  if (n <= 0) return target;
  const i = annualReturnPct / 100 / 12;
  if (i === 0) return Math.ceil(target / n);
  return Math.ceil(target / (((Math.pow(1 + i, n) - 1) / i) * (1 + i)));
}
