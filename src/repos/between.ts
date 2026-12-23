import { and, desc, eq, isNotNull, or } from 'drizzle-orm';

import { accounts, transactions, type Account, type Member, type Transaction } from '@/db/schema';
import type { Store } from '@/db/store';
import { balanceBetween, partiesOf, type BetweenTx, type Parties } from '@/domain/between';
import type { Period } from '@/domain/period';

import { DEVICE, listAccounts, listMembers } from './setup';

/** Accounts money can be sent from and to. */
const PAY_TYPES: readonly Account['type'][] = ['bank', 'wallet', 'cash'];

export interface BetweenPayment {
  tx: Transaction;
  parties: Parties;
  amount: number;
  payBack: boolean;
}

/** Looks up an account's owner (deleted accounts too, so old payments keep their place in the balance). */
function owners(store: Store): (accountId: string) => string | null {
  const map = new Map(store.read.select({ id: accounts.id, ownerId: accounts.ownerId }).from(accounts).all().map((a) => [a.id, a.ownerId]));
  return (id) => map.get(id) ?? null;
}

/** Every payment between two members, newest first. */
export function betweenPayments(store: Store): BetweenPayment[] {
  const ownerOf = owners(store);
  const out: BetweenPayment[] = [];
  const rows = store.read
    .select()
    .from(transactions)
    .where(and(eq(transactions.deleted, false), or(eq(transactions.kind, 'transfer'), isNotNull(transactions.forMemberId))))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .all();
  for (const tx of rows) {
    const parties = partiesOf(tx, ownerOf);
    if (parties) out.push({ tx, parties, amount: tx.amount, payBack: tx.payBack });
  }
  return out;
}

/** Who gave and who received in a payment being entered. */
export function partiesFor(store: Store, tx: BetweenTx): Parties | null {
  return partiesOf(tx, owners(store));
}

/** What `other` owes `me` now; negative when `me` owes `other`. `except` leaves one payment out (the one being edited). */
export function owedBy(store: Store, me: string, other: string, except?: string): number {
  return balanceBetween(betweenPayments(store).filter((x) => x.tx.id !== except), me, other);
}

/**
 * Whether a transfer pays back money owed: true when its receiver is owed by its sender at the moment.
 * Used for new payments nobody was asked about (bank SMS, statements) and as the Add screen's first guess.
 */
export function defaultPayBack(store: Store, tx: BetweenTx): boolean {
  if (tx.kind !== 'transfer') return false;
  const parties = partiesFor(store, tx);
  return !!parties && owedBy(store, parties.to, parties.from) > 0;
}

/** The member this phone belongs to. */
export function meId(store: Store): string | null {
  return store.getDevice(DEVICE.meMemberId) ?? listMembers(store)[0]?.id ?? null;
}

export interface OpenBalance {
  member: Member;
  /** Positive: they owe you. Negative: you owe them. */
  balance: number;
}

/** Each other member with their balance with you, in the family's order. */
export function balancesWithMe(store: Store): OpenBalance[] {
  const me = meId(store);
  const others = listMembers(store).filter((m) => m.id !== me);
  if (!me || !others.length) return [];
  const payments = betweenPayments(store);
  return others.map((member) => ({ member, balance: balanceBetween(payments, me, member.id) }));
}

export interface BetweenView {
  balance: number;
  /** This period: expenses you paid for them, money you sent them, money they sent you. */
  paidFor: number;
  sent: number;
  received: number;
  payments: BetweenPayment[];
}

/** Everything between you and one member. */
export function betweenView(store: Store, other: string, period: Period): BetweenView {
  const me = meId(store);
  const payments = betweenPayments(store).filter(
    ({ parties: q }) => (q.from === me && q.to === other) || (q.from === other && q.to === me),
  );
  const view: BetweenView = { balance: me ? balanceBetween(payments, me, other) : 0, paidFor: 0, sent: 0, received: 0, payments };
  for (const { tx, parties, amount } of payments) {
    if (tx.date < period.start || tx.date >= period.end) continue;
    if (parties.from === other) {
      if (tx.kind === 'transfer') view.received += amount;
    } else if (tx.kind === 'transfer') view.sent += amount;
    else view.paidFor += amount;
  }
  return view;
}

/** The account money to or from a member goes through: the one kept for that, else another of theirs. */
export function memberAccount(store: Store, memberId: string): Account | undefined {
  const theirs = listAccounts(store).filter((a) => a.ownerId === memberId && PAY_TYPES.includes(a.type));
  return theirs.find((a) => !a.tracked) ?? theirs[0];
}

/** Your own account to pay from or be paid into: the last one used, else your first bank, wallet or cash account. */
export function myPayAccount(store: Store): Account | undefined {
  const me = meId(store);
  const mine = listAccounts(store).filter((a) => a.tracked && PAY_TYPES.includes(a.type) && (a.ownerId === me || a.ownerId === null));
  const last = store.getDevice(DEVICE.lastAccountId);
  return mine.find((a) => a.id === last) ?? mine.find((a) => a.type === 'bank') ?? mine[0];
}
