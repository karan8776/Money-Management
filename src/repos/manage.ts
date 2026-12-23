import { eq, or } from 'drizzle-orm';

import { accounts, recurringRules, transactions, valuations, type AccountType, type AssetClass, type InvestKind, type LoanKind, type CategoryGroup, type CategoryKind } from '@/db/schema';
import type { Store } from '@/db/store';

export interface AccountInput {
  name: string;
  type: AccountType;
  ownerId: string | null;
  openingBalance: number;
  creditLimit?: number | null;
  isPrivate?: boolean;
  /** Only a bank, cash or wallet account can be untracked. */
  tracked?: boolean;
  investKind?: InvestKind | null;
  assetClass?: AssetClass | null;
  startDate?: string | null;
  maturityDate?: string | null;
  taxSaver?: boolean;
  rateBp?: number | null;
  goalId?: string | null;
  emi?: number | null;
  loanAmount?: number | null;
  loanKind?: LoanKind | null;
}

const CAN_BE_UNTRACKED: readonly AccountType[] = ['bank', 'cash', 'wallet'];

export function saveAccount(store: Store, input: AccountInput, id?: string): string {
  if (!input.name.trim()) throw new Error('Give the account a name.');
  for (const v of [input.emi, input.loanAmount]) {
    if (v !== null && v !== undefined && (!Number.isSafeInteger(v) || v < 0)) throw new Error('Enter a valid amount.');
  }
  const values = { ...input, name: input.name.trim(), tracked: CAN_BE_UNTRACKED.includes(input.type) ? input.tracked : true };
  if (!id) return store.insert('accounts', { ...values, isPrivate: input.isPrivate ?? false });
  store.batch(() => {
    const before = store.read.select().from(accounts).where(eq(accounts.id, id)).get();
    // Private → shared: re-send the account and its history so the partner receives it.
    // Shared → private is not allowed: the partner already has the data.
    const makeShared = before?.isPrivate && input.isPrivate === false;
    store.update('accounts', id, { ...values, isPrivate: before?.isPrivate && !makeShared ? true : false });
    if (makeShared) {
      store.restamp('accounts', id);
      const txs = store.read
        .select({ id: transactions.id })
        .from(transactions)
        .where(or(eq(transactions.accountId, id), eq(transactions.toAccountId, id)))
        .all();
      for (const t of txs) store.restamp('transactions', t.id);
      const rules = store.read
        .select({ id: recurringRules.id })
        .from(recurringRules)
        .where(or(eq(recurringRules.accountId, id), eq(recurringRules.toAccountId, id)))
        .all();
      for (const r of rules) store.restamp('recurring_rules', r.id);
      const vals = store.read.select({ id: valuations.id }).from(valuations).where(eq(valuations.accountId, id)).all();
      for (const v of vals) store.restamp('valuations', v.id);
    }
  });
  return id;
}

export function archiveAccount(store: Store, id: string, archived = true): void {
  store.update('accounts', id, { archived });
}

export interface CategoryInput {
  name: string;
  kind: CategoryKind;
  icon: string;
  color: string;
  group: CategoryGroup | null;
}

export function saveCategory(store: Store, input: CategoryInput, id?: string): string {
  if (!input.name.trim()) throw new Error('Give the category a name.');
  const values = { ...input, name: input.name.trim() };
  if (id) {
    store.update('categories', id, values);
    return id;
  }
  return store.insert('categories', { ...values, sort: 1000 });
}

export function archiveCategory(store: Store, id: string): void {
  store.update('categories', id, { archived: true });
}

export function saveMember(store: Store, input: { name: string; emoji: string; color: string }, id?: string): string {
  if (!input.name.trim()) throw new Error('Enter a name.');
  if (id) {
    store.update('members', id, { ...input, name: input.name.trim() });
    return id;
  }
  return store.insert('members', { ...input, name: input.name.trim(), sort: 100 });
}

/** An account for money sent to and paid back by a member whose own spending isn't tracked here. */
export function addMemberAccount(store: Store, member: { id: string; name: string }): string {
  // Listed after your own accounts.
  return store.insert('accounts', { name: `${member.name.trim()}’s account`, type: 'bank', ownerId: member.id, openingBalance: 0, tracked: false, sort: 1000 });
}
