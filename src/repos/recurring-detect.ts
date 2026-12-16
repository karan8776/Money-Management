import { and, eq, gte, isNull, like, lte } from 'drizzle-orm';

import { familySettings, transactions, type Account, type Category, type RecurringRule } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, type ISODate } from '@/domain/dates';
import { looksLikeSubscription, subscriptionKey, subscriptionName } from '@/domain/patterns';
import { DETECT_DAYS, detectRecurring, payeeKey, type PastPayment, type RecurringSuggestion } from '@/domain/recurring-detect';

import { listRecurring, postDueRecurring, saveRecurring, type RecurringInput } from './recurring';
import { listAccounts, listCategories } from './setup';

/**
 * "You pay ₹649 to Netflix every month. Track it?": regular payments found in past transactions
 * that no recurring rule covers yet, and the family's answers.
 */

/** Synced "not regular" answers, one setting per payee. */
const DISMISS_PREFIX = 'recurringDismiss-';
/** The same answers for payees seen only in private accounts: kept on this phone, like the accounts. */
const DEVICE_DISMISSED = 'recurringDismissed';

/** Regular spending here is a habit (groceries every Sunday), not a bill. Known subscriptions still count. */
const HABIT_CATEGORIES = new Set([
  'cat-groceries',
  'cat-fuel',
  'cat-transport',
  'cat-delivery',
  'cat-dining',
  'cat-shopping',
  'cat-travel',
  'cat-gifts',
]);
/** Income that arrives regularly but isn't worth scheduling: interest, dividends, cashback and refunds. */
const SKIP_INCOME = new Set(['cat-interest', 'cat-dividends', 'cat-cashback', 'cat-refunds']);
/** Transfers worth tracking: money into an SIP, RD or other investment, and EMIs into a loan. */
const TRACKED_TRANSFER_TO: readonly Account['type'][] = ['investment', 'loan'];

/** A suggestion with a name to show, filled from the category or account when there is no merchant. */
export type Suggestion = RecurringSuggestion & { name: string; isPrivate: boolean };

function topLevelId(cats: Map<string, Category>, id: string | null): string | null {
  const c = id ? cats.get(id) : undefined;
  if (!c) return null;
  return c.parentId && cats.has(c.parentId) ? c.parentId : c.id;
}

/** Past payments the detector should look at: not already from a rule, and of a kind worth scheduling. */
function pastPayments(store: Store, todayISO: ISODate, accounts: Map<string, Account>, cats: Map<string, Category>): PastPayment[] {
  return store.read
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      kind: transactions.kind,
      accountId: transactions.accountId,
      toAccountId: transactions.toAccountId,
      categoryId: transactions.categoryId,
      memberId: transactions.memberId,
      merchant: transactions.merchant,
      source: transactions.source,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.deleted, false),
        isNull(transactions.recurringId),
        gte(transactions.date, addDays(todayISO, -DETECT_DAYS)),
        lte(transactions.date, todayISO),
      ),
    )
    .all()
    .filter((t) => {
      if (t.source === 'recurring' || !accounts.has(t.accountId)) return false;
      if (t.kind === 'transfer') {
        const to = t.toAccountId ? accounts.get(t.toAccountId) : undefined;
        return !!to && TRACKED_TRANSFER_TO.includes(to.type);
      }
      const top = topLevelId(cats, t.categoryId);
      if (t.kind === 'income') return !top || !SKIP_INCOME.has(top);
      return !top || !HABIT_CATEGORIES.has(top) || looksLikeSubscription(t.merchant);
    })
    .map(({ source: _source, ...t }) => t);
}

/** A known service's key from a payee key ("expense:netflix" → "netflix"), else null. */
function knownService(key: string): string | null {
  const tail = key.slice(key.indexOf(':') + 1);
  return subscriptionName(tail) ? tail : null;
}

/**
 * True when an existing rule (active or paused) already stands for this payment: the same account for
 * transfers; otherwise the same payee, or the same category at about the same amount (a "Rent" rule
 * covers UPI payments to the landlord). Two different known services never cover each other.
 */
export function ruleCovers(rule: RecurringRule, s: RecurringSuggestion, cats: Map<string, Category>): boolean {
  if (rule.kind !== s.kind) return false;
  if (s.kind === 'transfer') return rule.toAccountId === s.toAccountId;
  const ruleKey = payeeKey({ kind: rule.kind, merchant: rule.merchant || rule.name, categoryId: rule.categoryId, toAccountId: null });
  if (ruleKey === s.key) return true;
  const theirs = ruleKey ? knownService(ruleKey) : null;
  const ours = knownService(s.key);
  if ((theirs || ours) && theirs !== ours) return false;
  const top = topLevelId(cats, rule.categoryId);
  if (!top || top !== topLevelId(cats, s.categoryId)) return false;
  return Math.abs(rule.amount - s.amount) <= 0.3 * Math.max(rule.amount, s.amount);
}

/** Payees the family said aren't regular. */
export function dismissedPayees(store: Store): Set<string> {
  const out = new Set<string>();
  const rows = store.read
    .select({ id: familySettings.id })
    .from(familySettings)
    .where(and(eq(familySettings.deleted, false), like(familySettings.id, `${DISMISS_PREFIX}%`)))
    .all();
  for (const r of rows) out.add(r.id.slice(DISMISS_PREFIX.length));
  for (const k of deviceDismissed(store)) out.add(k);
  return out;
}

function deviceDismissed(store: Store): string[] {
  try {
    const v = JSON.parse(store.getDevice(DEVICE_DISMISSED) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Regular payments with no recurring rule yet, biggest monthly cost first. */
export function recurringSuggestions(store: Store, todayISO: ISODate): Suggestion[] {
  const accounts = new Map(listAccounts(store).map((a) => [a.id, a]));
  const cats = new Map(listCategories(store).map((c) => [c.id, c]));
  const rules = listRecurring(store);
  return detectRecurring({ payments: pastPayments(store, todayISO, accounts, cats), today: todayISO, dismissed: dismissedPayees(store) })
    .filter((s) => !rules.some((r) => ruleCovers(r, s, cats)))
    .map((s) => ({
      ...s,
      name:
        s.name ??
        (s.kind === 'transfer' && s.toAccountId ? accounts.get(s.toAccountId)?.name : undefined) ??
        (s.categoryId ? cats.get(s.categoryId)?.name : undefined) ??
        (s.kind === 'income' ? 'Income' : 'Payment'),
      isPrivate: !!accounts.get(s.accountId)?.isPrivate || !!(s.toAccountId && accounts.get(s.toAccountId)?.isPrivate),
    }));
}

/** "Not regular": stop suggesting this payee. Synced, unless the payments are in a private account. */
export function dismissSuggestion(store: Store, s: Pick<Suggestion, 'key' | 'isPrivate'>, todayISO: ISODate): void {
  if (s.isPrivate) store.setDevice(DEVICE_DISMISSED, JSON.stringify([...new Set([...deviceDismissed(store), s.key])]));
  else store.setFamilySetting(`${DISMISS_PREFIX}${s.key}`, { date: todayISO });
}

/** Undoes "not regular". */
export function undismissSuggestion(store: Store, s: Pick<Suggestion, 'key' | 'isPrivate'>): void {
  if (s.isPrivate) store.setDevice(DEVICE_DISMISSED, JSON.stringify(deviceDismissed(store).filter((k) => k !== s.key)));
  else store.remove('family_settings', `${DISMISS_PREFIX}${s.key}`);
}

/**
 * The recurring rule a suggestion becomes. A steady amount is recorded automatically on its date; one that
 * varies (electricity, a salary with allowances) only reminds, so the real amount gets entered.
 */
export function ruleFromSuggestion(s: Suggestion): RecurringInput {
  const known = s.merchant ? subscriptionName(subscriptionKey(s.merchant)) : null;
  return {
    name: s.name,
    kind: s.kind,
    amount: s.amount,
    accountId: s.accountId,
    toAccountId: s.kind === 'transfer' ? s.toAccountId : null,
    categoryId: s.kind === 'transfer' ? null : s.categoryId,
    memberId: s.memberId,
    // Recorded entries carry the bank's merchant name, so later statements and SMS match them.
    merchant: s.merchant ?? (known || null),
    note: null,
    frequency: s.frequency,
    interval: s.interval,
    dayOfMonth: s.dayOfMonth,
    nextDate: s.nextDate,
    endDate: null,
    autoPost: s.steady,
    remindDaysBefore: 1,
    active: true,
  };
}

/**
 * Links the payments a suggestion was found from to its new rule, so the forecast and insights count them
 * as that bill (and not again as day-to-day spending on top of the bill's future dates).
 */
export function linkPayments(store: Store, ruleId: string, paymentIds: string[]): void {
  store.batch(() => {
    for (const id of paymentIds) store.update('transactions', id, { recurringId: ruleId });
  });
}

/** "Track it": creates the recurring rule as suggested and links the past payments to it. */
export function trackSuggestion(store: Store, s: Suggestion, todayISO: ISODate): string {
  return store.batch(() => {
    const id = saveRecurring(store, ruleFromSuggestion(s));
    linkPayments(store, id, s.paymentIds);
    postDueRecurring(store, todayISO);
    return id;
  });
}
