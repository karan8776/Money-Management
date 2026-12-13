import type { AssetClass, InvestKind } from '@/db/schema';

import { formatINR, type Paise } from './money';

/** Asset allocation of investments versus a target, with rebalancing hints. */

export type AllocClass = Exclude<AssetClass, 'real_estate'>;
export type TargetAllocation = Record<AllocClass, number>;

export const ALLOC_CLASSES: { cls: AllocClass; label: string; color: string }[] = [
  { cls: 'equity', label: 'Equity', color: '#2563EB' },
  { cls: 'debt', label: 'Debt', color: '#0F766E' },
  { cls: 'gold', label: 'Gold', color: '#CA8A04' },
];

export const DEFAULT_TARGET: TargetAllocation = { equity: 60, debt: 30, gold: 10 };

export function defaultAssetClass(kind: InvestKind | null | undefined): AssetClass {
  switch (kind) {
    case 'fd':
    case 'rd':
    case 'ppf':
    case 'epf':
      return 'debt';
    case 'gold':
      return 'gold';
    case 'real_estate':
      return 'real_estate';
    default:
      return 'equity';
  }
}

export interface AllocationRow {
  cls: AllocClass;
  label: string;
  color: string;
  value: Paise;
  /** Whole percent of the total. */
  pct: number;
  targetPct: number;
  /** Amount above (+) or below (−) the target share. */
  diff: Paise;
}

export interface Allocation {
  total: Paise;
  rows: AllocationRow[];
  hints: string[];
}

/** Classes more than `tolerancePct` points off target produce a hint. */
export function allocation(values: Partial<Record<AllocClass, Paise>>, target: TargetAllocation, tolerancePct = 5): Allocation {
  const total = ALLOC_CLASSES.reduce((s, c) => s + Math.max(0, values[c.cls] ?? 0), 0);
  const targetSum = ALLOC_CLASSES.reduce((s, c) => s + Math.max(0, target[c.cls] ?? 0), 0) || 100;
  const rows = ALLOC_CLASSES.map((c) => {
    const value = Math.max(0, values[c.cls] ?? 0);
    const targetPct = Math.round((Math.max(0, target[c.cls] ?? 0) / targetSum) * 100);
    return {
      ...c,
      value,
      pct: total ? Math.round((value / total) * 100) : 0,
      targetPct,
      diff: Math.round(value - (total * Math.max(0, target[c.cls] ?? 0)) / targetSum),
    };
  });
  const hints: string[] = [];
  if (total > 0) {
    const off = rows.filter((r) => Math.abs((r.value / total) * 100 - r.targetPct) > tolerancePct);
    const over = off.filter((r) => r.diff > 0).sort((a, b) => b.diff - a.diff);
    const under = off.filter((r) => r.diff < 0).sort((a, b) => a.diff - b.diff);
    if (over.length && under.length) {
      const amount = Math.min(over[0].diff, -under[0].diff);
      hints.push(
        `${over[0].label} is ${over[0].pct}% against a ${over[0].targetPct}% target. Move about ${formatINR(amount, { compact: true })} to ${under[0].label.toLowerCase()}, or send new investments to ${under[0].label.toLowerCase()} until it catches up.`,
      );
    } else if (under.length) {
      hints.push(`${under[0].label} is ${under[0].pct}% against a ${under[0].targetPct}% target. Put new investments there first.`);
    } else if (over.length) {
      hints.push(`${over[0].label} is ${over[0].pct}% against a ${over[0].targetPct}% target. Put new investments elsewhere.`);
    }
  }
  return { total, rows, hints };
}
