import type { TxKind } from '@/db/schema';

/**
 * Money between two family members. A payment has a giver (`from`) and a receiver (`to`) when one member pays an
 * expense for another, or moves money from their own account to the other's. Payments marked `payBack` make up the
 * balance: the receiver owes the giver, and a payment the other way brings it back down.
 */

export interface BetweenTx {
  kind: TxKind;
  accountId: string;
  toAccountId?: string | null;
  memberId?: string | null;
  forMemberId?: string | null;
}

export interface Parties {
  from: string;
  to: string;
}

/** Who gave and who received, or null when the payment isn't between two members. */
export function partiesOf(tx: BetweenTx, ownerOf: (accountId: string) => string | null | undefined): Parties | null {
  let from: string | null | undefined;
  let to: string | null | undefined;
  if (tx.kind === 'expense') {
    from = tx.memberId;
    to = tx.forMemberId;
  } else if (tx.kind === 'transfer' && tx.toAccountId) {
    // A joint account stands for the member who made the payment.
    from = ownerOf(tx.accountId) ?? tx.memberId;
    to = ownerOf(tx.toAccountId) ?? tx.memberId;
  }
  return from && to && from !== to ? { from, to } : null;
}

/** What `other` owes `me`, in paise; negative when `me` owes `other`. */
export function balanceBetween(payments: { parties: Parties; amount: number; payBack: boolean }[], me: string, other: string): number {
  let sum = 0;
  for (const { parties, amount, payBack } of payments) {
    if (!payBack) continue;
    if (parties.from === me && parties.to === other) sum += amount;
    else if (parties.from === other && parties.to === me) sum -= amount;
  }
  return sum;
}
