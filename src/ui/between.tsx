import type { Member } from '@/db/schema';
import type { BetweenTx } from '@/domain/between';
import { formatINR } from '@/domain/money';
import { meId, owedBy, partiesFor } from '@/repos/between';

import { useHideAmounts, useQuery } from './data';

/** "Wife owes you ₹2,000", "You owe Wife ₹500" or "You and Wife are settled". */
export function balanceText(name: string, balance: number, hidden: boolean): string {
  if (!balance) return `You and ${name} are settled`;
  const amount = hidden ? '₹ ••••' : formatINR(Math.abs(balance));
  return balance > 0 ? `${name} owes you ${amount}` : `You owe ${name} ${amount}`;
}

/**
 * The "will be paid back" switch for a payment being entered: null unless it is between two members.
 * `choice` is what the person set, or null to follow the first guess (on when it pays back money owed).
 */
export function usePayBack(tx: BetweenTx, members: Member[], choice: boolean | null, editingId?: string) {
  const hidden = useHideAmounts();
  const q = useQuery(
    (s) => {
      const parties = partiesFor(s, tx);
      if (!parties) return null;
      return {
        parties,
        me: meId(s),
        balance: owedBy(s, parties.from, parties.to),
        settling: tx.kind === 'transfer' && owedBy(s, parties.to, parties.from, editingId) > 0,
      };
    },
    [tx.kind, tx.accountId, tx.toAccountId, tx.memberId, tx.forMemberId, editingId],
  );
  if (!q) return null;
  const { from, to } = q.parties;
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? 'Someone';
  const now = q.me === from ? balanceText(name(to), q.balance, hidden) : q.me === to ? balanceText(name(from), -q.balance, hidden) : null;
  return {
    value: choice ?? q.settling,
    title: q.settling
      ? `This pays ${to === q.me ? 'you' : name(to)} back`
      : `${to === q.me ? 'You' : name(to)} will pay this back`,
    description: now ? `Now: ${now.charAt(0).toLowerCase() === 'y' ? now.charAt(0).toLowerCase() + now.slice(1) : now}` : 'Counts in the balance between them',
  };
}
