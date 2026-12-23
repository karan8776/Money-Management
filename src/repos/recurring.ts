import { asc, eq, or } from 'drizzle-orm';

import { recurringRules, transactions, type RecurringRule } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, type ISODate } from '@/domain/dates';
import { dueOccurrences, upcoming } from '@/domain/recurring';

import { recordLoanPayment, splitsPayments } from './debts';
import { accountById } from './reports';
import { addTransaction } from './transactions';

type BetweenFields = 'forMemberId' | 'payBack';
export type RecurringInput = Omit<RecurringRule, 'id' | 'hlc' | 'deleted' | BetweenFields> & Partial<Pick<RecurringRule, BetweenFields>>;

export function listRecurring(store: Store): RecurringRule[] {
  return store.read
    .select()
    .from(recurringRules)
    .where(eq(recurringRules.deleted, false))
    .orderBy(asc(recurringRules.nextDate))
    .all();
}

export function saveRecurring(store: Store, input: RecurringInput, id?: string): string {
  if (!input.name.trim()) throw new Error('Give it a name, like "Rent" or "Netflix".');
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('Enter an amount greater than zero.');
  if (input.kind === 'transfer' && !input.toAccountId) throw new Error('Pick the account the money goes to.');
  const values = { ...input, name: input.name.trim() };
  if (id) {
    store.update('recurring_rules', id, values);
    return id;
  }
  return store.insert('recurring_rules', values);
}

export function deleteRecurring(store: Store, id: string): void {
  store.remove('recurring_rules', id);
}

/**
 * Posts every auto-post rule that has fallen due (rent, SIP, salary...), then moves
 * each rule's next date forward. Safe to call on every app start.
 *
 * Both phones may run this; to avoid double posting, generated transactions use a
 * deterministic id (rule + date), so the two copies merge into one.
 */
export function postDueRecurring(store: Store, todayISO: ISODate): number {
  let posted = 0;
  store.batch(() => {
    for (const r of listRecurring(store)) {
      if (!r.active || !r.autoPost) continue;
      const { dates, nextDate } = dueOccurrences(r, todayISO);
      if (!dates.length) continue;
      for (const date of dates) {
        const id = `rec-${r.id}-${date}`;
        // Never overwrite an occurrence that already exists (possibly edited by the user).
        const exists = store.read
          .select({ id: transactions.id })
          .from(transactions)
          .where(or(eq(transactions.id, id), eq(transactions.id, `${id}-i`)))
          .get();
        if (exists) continue;
        const loan = r.kind === 'transfer' && r.toAccountId ? accountById(store, r.toAccountId) : undefined;
        if (loan && splitsPayments(loan)) {
          // An EMI into a loan: the interest is an expense, only the principal reduces what is owed.
          recordLoanPayment(store, {
            id,
            loanId: loan.id,
            fromAccountId: r.accountId,
            date,
            amount: r.amount,
            memberId: r.memberId,
            source: 'recurring',
            recurringId: r.id,
          });
          posted += 1;
          continue;
        }
        store.insert('transactions', {
          id,
          date,
          amount: r.amount,
          kind: r.kind,
          accountId: r.accountId,
          toAccountId: r.kind === 'transfer' ? r.toAccountId : null,
          categoryId: r.kind === 'transfer' ? null : r.categoryId,
          memberId: r.memberId,
          forMemberId: r.kind === 'expense' ? r.forMemberId : null,
          payBack: r.payBack,
          merchant: r.merchant ?? r.name,
          note: r.note,
          isShared: r.kind !== 'expense' || !r.forMemberId,
          source: 'recurring',
          recurringId: r.id,
          createdAt: new Date().toISOString(),
        });
        posted += 1;
      }
      store.update('recurring_rules', r.id, { nextDate });
    }
  });
  return posted;
}

/** Marks one manual (remind-only) occurrence as paid: records it and advances the rule. */
export function markPaid(store: Store, rule: RecurringRule, date: ISODate): void {
  store.batch(() => {
    const loan = rule.kind === 'transfer' && rule.toAccountId ? accountById(store, rule.toAccountId) : undefined;
    if (loan && splitsPayments(loan)) {
      recordLoanPayment(store, {
        loanId: loan.id,
        fromAccountId: rule.accountId,
        date,
        amount: rule.amount,
        memberId: rule.memberId,
        source: 'recurring',
        recurringId: rule.id,
      });
    } else addTransaction(store, {
      date,
      amount: rule.amount,
      kind: rule.kind,
      accountId: rule.accountId,
      toAccountId: rule.toAccountId,
      categoryId: rule.categoryId,
      memberId: rule.memberId,
      forMemberId: rule.forMemberId,
      payBack: rule.payBack,
      merchant: rule.merchant ?? rule.name,
      note: rule.note,
      isShared: rule.kind !== 'expense' || !rule.forMemberId,
      source: 'recurring',
      recurringId: rule.id,
    });
    const { nextDate } = dueOccurrences({ ...rule, nextDate: rule.nextDate }, rule.nextDate, 1);
    store.update('recurring_rules', rule.id, { nextDate });
  });
}

export interface UpcomingItem {
  rule: RecurringRule;
  date: ISODate;
  overdue: boolean;
}

/** Bills and income due in the next `days` days, plus overdue remind-only items. */
export function upcomingItems(store: Store, todayISO: ISODate, days = 14): UpcomingItem[] {
  const until = addDays(todayISO, days);
  const items: UpcomingItem[] = [];
  for (const rule of listRecurring(store)) {
    if (!rule.active) continue;
    if (!rule.autoPost && rule.nextDate < todayISO) items.push({ rule, date: rule.nextDate, overdue: true });
    for (const date of upcoming(rule, todayISO, until, 3)) items.push({ rule, date, overdue: false });
  }
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
