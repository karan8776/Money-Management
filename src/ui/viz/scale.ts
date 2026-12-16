/** Pure chart math: axis ticks, scales and hit-testing. No React Native imports. */

/**
 * "Nice" round tick values (1, 2, 2.5, 5 × 10ⁿ) covering [min, max], about `count` steps.
 * Columns start at zero (`includeZero`); lines may zoom to their range.
 */
export function niceTicks(min: number, max: number, count = 4, includeZero = true): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  let lo = includeZero ? Math.min(min, max, 0) : Math.min(min, max);
  let hi = includeZero ? Math.max(min, max, 0) : Math.max(min, max);
  if (lo === hi) {
    lo -= Math.abs(lo) * 0.1 || 1;
    hi += Math.abs(hi) * 0.1 || 1;
    if (includeZero) lo = Math.min(lo, 0);
  }
  const raw = (hi - lo) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return ticks.map((v) => (Object.is(v, -0) ? 0 : v));
}

/** Maps a domain value to a pixel range. */
export function linear(domain: [number, number], range: [number, number]) {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (v: number) => r0 + (v - d0) * k;
}

/**
 * Index of the point nearest to `x`, given `n` points spread evenly from `start` with `step` between them.
 * Worklet-safe (plain math), so a scrub gesture can call it on the UI thread.
 */
export function nearestIndex(x: number, n: number, start: number, step: number): number {
  'worklet';
  if (n <= 0) return -1;
  if (step <= 0) return 0;
  const i = Math.round((x - start) / step);
  return Math.max(0, Math.min(n - 1, i));
}

/** Keeps the largest `keep` parts and folds the rest into one "Other" part. */
export function topN<T extends { value: number }>(parts: T[], keep: number, other: (value: number) => T): T[] {
  const sorted = [...parts].filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= keep + 1) return sorted;
  const rest = sorted.slice(keep).reduce((s, p) => s + p.value, 0);
  return [...sorted.slice(0, keep), other(rest)];
}
