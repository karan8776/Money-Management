import { and, eq } from 'drizzle-orm';

import { budgets, type Budget } from '@/db/schema';
import type { Store } from '@/db/store';
import { budgetStatus, type BudgetStatus } from '@/domain/budget';
import type { ISODate } from '@/domain/dates';
import type { Period } from '@/domain/period';

import { categoryTotals, periodTotals } from './reports';
import { listCategories } from './setup';

export interface BudgetView {
  budget: Budget;
  name: string;
  icon: string;
  color: string;
  status: BudgetStatus;
}

export function listBudgets(store: Store): Budget[] {
  return store.read.select().from(budgets).where(eq(budgets.deleted, false)).all();
}

/** Budgets with spending so far; the overall budget (no category) first. */
export function budgetViews(store: Store, p: Period, todayISO: ISODate): BudgetView[] {
  const cats = new Map(listCategories(store).map((c) => [c.id, c]));
  const spent = new Map(categoryTotals(store, p).map((c) => [c.categoryId, c.total]));
  const totalSpent = periodTotals(store, p).expense;
  return listBudgets(store)
    .map((b) => {
      const c = b.categoryId ? cats.get(b.categoryId) : undefined;
      if (b.categoryId && !c) return null;
      const s = b.categoryId ? spent.get(b.categoryId) ?? 0 : totalSpent;
      return {
        budget: b,
        name: c?.name ?? 'Total spending',
        icon: c?.icon ?? 'wallet-outline',
        color: c?.color ?? '#0F766E',
        status: budgetStatus(b.amount, s, p, todayISO),
      };
    })
    .filter((v): v is BudgetView => v !== null)
    .sort((a, b) => (a.budget.categoryId === null ? -1 : b.budget.categoryId === null ? 1 : b.status.usedPct - a.status.usedPct));
}

/** Creates or updates the budget for a category (null = overall). */
export function setBudget(store: Store, categoryId: string | null, amount: number): string {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Budget must be greater than zero.');
  const existing = store.read
    .select()
    .from(budgets)
    .where(and(eq(budgets.deleted, false), categoryId ? eq(budgets.categoryId, categoryId) : undefined))
    .all()
    .find((b) => b.categoryId === categoryId);
  if (existing) {
    store.update('budgets', existing.id, { amount });
    return existing.id;
  }
  // Stable id per category, so both phones setting the same budget merge into one.
  const id = `budget-${categoryId ?? 'total'}`;
  store.insert('budgets', { id, categoryId, amount, rollover: false });
  return id;
}

export function removeBudget(store: Store, id: string): void {
  store.remove('budgets', id);
}
