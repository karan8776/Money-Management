import { sha256 } from '@noble/hashes/sha2.js';
import { and, eq, or } from 'drizzle-orm';

import { transactions, type Account, type AssetClass } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, type ISODate } from '@/domain/dates';
import type { Paise } from '@/domain/money';
import type { CasFund, CasStatement } from '@/import/cas';
import { toHex, utf8Encode } from '@/lib/bytes';

import { allCasLinks, getCasLink, setCasLink, type CasHistory, type CasLink } from './cas-links';
import { saveAccount } from './manage';
import { recordValuation } from './networth';
import { accountBalances } from './reports';
import { DEVICE, listAccounts, listMembers } from './setup';

/**
 * Mutual fund CAS import. Each fund and folio in the statement goes to an investment account: one linked
 * before, one whose name matches, or a new one. Importing records each account's market value on the
 * statement date. A detailed statement also brings the dated purchases and redemptions, which become the
 * account's invested amount and returns, unless the account has transfers of its own (SIPs recorded from
 * the bank), in which case only its value is updated so nothing is counted twice.
 */

export type CasTarget = { kind: 'new' } | { kind: 'account'; accountId: string } | { kind: 'skip' };

export interface CasItem {
  /** The fund's link key (`casFund:<hash>`). */
  key: string;
  fund: CasFund;
  target: CasTarget;
  /** Why the account was suggested: linked by an earlier import, or a matching name. */
  matchedBy: 'link' | 'name' | null;
}

export interface CasPrepared {
  items: CasItem[];
  /** Owner for new accounts: the member named on the statement, else this phone's member. */
  ownerId: string | null;
}

/** What importing does to one account. */
export interface CasPlanRow {
  /** null for a new account. */
  accountId: string | null;
  name: string;
  items: CasItem[];
  value: Paise;
  valueDate: ISODate;
  /** "history": invested and returns from the statement; "value": only the value is updated. */
  mode: 'history' | 'value';
  /** Invested now, for an existing account. */
  investedBefore: Paise | null;
  /** Invested after the import. */
  investedAfter: Paise;
  /** The account's history starts at the statement's start, not at the first purchase. */
  partial: boolean;
  /** Money moved in this statement for the funds going into this account (paid in minus paid out). */
  netInvested: Paise;
}

export interface CasOutcome {
  created: number;
  updated: number;
  skipped: number;
  /** Accounts that kept their own transfers, so only their value changed. */
  valueOnly: number;
}

export const casKey = (f: Pick<CasFund, 'isin' | 'name' | 'folio'>) =>
  `casFund:${toHex(sha256(utf8Encode(`${f.isin ?? f.name.toLowerCase()}|${f.folio.toUpperCase()}`))).slice(0, 16)}`;

// -- naming and matching --------------------------------------------------------------------------------

const STOP = new Set(['fund', 'plan', 'direct', 'regular', 'growth', 'option', 'the', 'of', 'mutual', 'mf', 'scheme', 'and', 'a', 'in', 'is', 'it', 'act', 'u', 's']);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0 && !STOP.has(w));

/** A shorter account name: "Parag Parikh Flexi Cap Fund - Direct Plan Growth" → "Parag Parikh Flexi Cap Fund Direct Growth". */
export function fundAccountName(name: string): string {
  const s = name
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s*[-–]\s*/g, ' ')
    .replace(/\b(plan|option)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > 60 ? `${s.slice(0, s.lastIndexOf(' ', 58))}…` : s;
}

export function fundAssetClass(name: string): AssetClass {
  if (/\b(gold|silver)\b/i.test(name)) return 'gold';
  if (
    /liquid|overnight|money\s*market|\bdebt\b|gilt|\bbond|\bincome\b|duration|credit\s*risk|banking\s*(and|&)\s*psu|corporate|floater|floating|treasury|savings\s*fund|arbitrage|fixed\s*maturity|\bfmp\b|conservative\s*hybrid|target\s*maturity|\bsdl\b/i.test(
      name,
    )
  )
    return 'debt';
  return 'equity';
}

export const isTaxSaverFund = (name: string) => /\belss\b|tax\s*saver|tax\s*relief|long\s*term\s*equity|tax\s*plan|80\s*c\b/i.test(name);

/** The investment account whose name fits this fund best, if one fits well. */
function matchByName(fund: CasFund, accounts: Account[]): Account | null {
  const fw = new Set(words(fund.name));
  let best: Account | null = null;
  let bestScore = 0;
  for (const a of accounts) {
    const aw = [...new Set(words(a.name))];
    if (!aw.length) continue;
    const hits = aw.filter((w) => fw.has(w)).length;
    const score = hits / aw.length;
    if (hits >= Math.min(2, aw.length) && score >= 0.75 && score > bestScore) [best, bestScore] = [a, score];
  }
  return best;
}

function guessOwner(store: Store, holder: string | null): string | null {
  const members = listMembers(store);
  const me = store.getDevice(DEVICE.meMemberId);
  if (holder) {
    const h = ` ${holder.toLowerCase()} `;
    const first = (name: string) => name.trim().split(/\s+/)[0]?.toLowerCase();
    const hit = members.find((m) => first(m.name) && first(m.name).length > 1 && h.includes(` ${first(m.name)} `));
    if (hit) return hit.id;
  }
  return members.find((m) => m.id === me)?.id ?? members[0]?.id ?? null;
}

const fundAccounts = (store: Store) =>
  listAccounts(store).filter((a) => a.type === 'investment' && (a.investKind === 'mutual_fund' || a.investKind === 'other' || a.investKind === null));

/** Suggests an account for each fund. Fully redeemed funds not seen before are skipped. */
export function prepareCasImport(store: Store, statement: CasStatement): CasPrepared {
  const accounts = fundAccounts(store);
  const all = listAccounts(store, true);
  const items = statement.funds.map((fund): CasItem => {
    const key = casKey(fund);
    const link = getCasLink(store, key);
    const linked = link ? all.find((a) => a.id === link.accountId && a.type === 'investment') : undefined;
    if (linked) return { key, fund, target: { kind: 'account', accountId: linked.id }, matchedBy: 'link' };
    const byName = matchByName(fund, accounts);
    if (byName) return { key, fund, target: { kind: 'account', accountId: byName.id }, matchedBy: 'name' };
    return { key, fund, target: fund.value > 0 || fund.closingUnits > 0 ? { kind: 'new' } : { kind: 'skip' }, matchedBy: null };
  });
  return { items, ownerId: guessOwner(store, statement.investor) };
}

// -- history ------------------------------------------------------------------------------------------

/** The fund's dated money in and out, merged with what earlier statements brought. */
export function fundHistory(statement: CasStatement, fund: CasFund, prev: CasHistory | null): CasHistory | null {
  if (statement.kind !== 'detailed' || !statement.from) return prev;
  const from = statement.from;
  const to = statement.to;
  const flows: [ISODate, Paise][] = fund.transactions.filter((t) => t.flow !== 0).map((t) => [t.date, t.flow]);
  const heldAtStart = (fund.openingUnits ?? 0) > 0.0005;
  const byDate = (a: [ISODate, Paise], b: [ISODate, Paise]) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  // An earlier statement that reaches this one's start, and knows how the units held then were bought.
  if (prev && prev.through >= addDays(from, -1) && (!heldAtStart || prev.flows.some(([d]) => d < from))) {
    // This statement's lines replace the earlier ones inside its period.
    const merged = [...prev.flows.filter(([d]) => d < from || d > to), ...flows].sort(byDate);
    return { flows: merged, through: prev.through > to ? prev.through : to, partial: heldAtStart ? prev.partial : false };
  }
  if (heldAtStart) {
    // Units bought before the statement starts: count them at their value then (the NAV nearest that day).
    const nav = fund.transactions.find((t) => t.nav !== null && t.nav > 0)?.nav ?? fund.nav;
    const atStart = nav ? Math.round(fund.openingUnits! * nav * 100) : 0;
    if (atStart > 0) flows.unshift([from, -atStart]);
  }
  const later = prev ? prev.flows.filter(([d]) => d > to) : [];
  return { flows: [...flows, ...later].sort(byDate), through: prev && prev.through > to ? prev.through : to, partial: heldAtStart };
}

function hasTransfers(store: Store, accountId: string): boolean {
  return !!store.read
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.deleted, false),
        eq(transactions.kind, 'transfer'),
        or(eq(transactions.accountId, accountId), eq(transactions.toAccountId, accountId)),
      ),
    )
    .limit(1)
    .get();
}

const netOf = (flows: [ISODate, Paise][]) => -flows.reduce((s, [, a]) => s + a, 0);

// -- plan & commit ------------------------------------------------------------------------------------

interface PlanGroup extends CasPlanRow {
  /** Links of funds going into this account, as they will be saved. */
  links: Map<string, CasLink>;
  /** Links to this account from funds not in this statement. */
  others: CasLink[];
}

function buildPlan(store: Store, statement: CasStatement, items: CasItem[]): PlanGroup[] {
  const accounts = listAccounts(store, true);
  const links = allCasLinks(store);
  const balances = new Map(accountBalances(store).map((b) => [b.account.id, b]));
  const groups: PlanGroup[] = [];
  const byAccount = new Map<string, PlanGroup>();
  const inStatement = new Set(items.map((i) => i.key));

  for (const item of items) {
    if (item.target.kind === 'skip') continue;
    const f = item.fund;
    const prev = links.get(item.key) ?? null;
    const history = fundHistory(statement, f, prev?.history ?? null);
    const link: CasLink = {
      accountId: item.target.kind === 'account' ? item.target.accountId : '',
      name: f.name,
      folio: f.folio,
      isin: f.isin,
      units: f.closingUnits,
      value: f.value,
      valueDate: f.valueDate,
      history,
      useHistory: false,
    };
    let g = item.target.kind === 'account' ? byAccount.get(item.target.accountId) : undefined;
    if (!g) {
      const accountId = item.target.kind === 'account' ? item.target.accountId : null;
      const account = accountId ? accounts.find((a) => a.id === accountId) : undefined;
      if (accountId && !account) continue;
      g = {
        accountId,
        name: account?.name ?? fundAccountName(f.name),
        items: [],
        value: 0,
        valueDate: f.valueDate,
        mode: 'value',
        investedBefore: accountId ? (balances.get(accountId)?.invested ?? account!.openingBalance) : null,
        investedAfter: 0,
        partial: false,
        netInvested: 0,
        links: new Map(),
        others: accountId ? [...links].filter(([k, l]) => l.accountId === accountId && !inStatement.has(k)).map(([, l]) => l) : [],
      };
      groups.push(g);
      if (accountId) byAccount.set(accountId, g);
    }
    g.items.push(item);
    g.links.set(item.key, link);
    g.value += f.value;
    if (f.valueDate > g.valueDate) g.valueDate = f.valueDate;
    g.netInvested += netOf(f.transactions.filter((t) => t.flow !== 0).map((t) => [t.date, t.flow]));
  }

  for (const g of groups) {
    const all = [...g.links.values(), ...g.others];
    g.value += g.others.reduce((s, l) => s + l.value, 0);
    const histories = all.map((l) => l.history);
    const canUseHistory = histories.every((h) => h !== null) && (!g.accountId || !hasTransfers(store, g.accountId));
    if (canUseHistory) {
      g.mode = 'history';
      g.investedAfter = Math.max(0, histories.reduce((s, h) => s + netOf(h!.flows), 0));
      g.partial = histories.some((h) => h!.partial);
    } else if (g.accountId) {
      g.mode = 'value';
      g.investedAfter = g.investedBefore ?? 0;
    } else {
      // A new account from a summary: the cost of the units held is the amount invested.
      g.mode = 'value';
      g.investedAfter = g.items.reduce((s, i) => s + (i.fund.cost ?? i.fund.value), 0);
    }
    for (const l of g.links.values()) l.useHistory = g.mode === 'history';
  }
  return groups;
}

/** What importing these choices will do, one row per account. */
export function planCasImport(store: Store, statement: CasStatement, items: CasItem[]): CasPlanRow[] {
  return buildPlan(store, statement, items).map(({ links: _l, others: _o, ...row }) => row);
}

export function commitCasImport(
  store: Store,
  statement: CasStatement,
  items: CasItem[],
  options: { ownerId: string | null; isPrivate?: boolean },
): CasOutcome {
  const plan = buildPlan(store, statement, items);
  const accounts = listAccounts(store, true);
  const outcome: CasOutcome = { created: 0, updated: 0, skipped: items.filter((i) => i.target.kind === 'skip').length, valueOnly: 0 };
  store.batch(() => {
    for (const g of plan) {
      const flows = g.mode === 'history' ? [...g.links.values(), ...g.others].flatMap((l) => l.history!.flows) : [];
      const start = flows.reduce<ISODate | null>((m, [d]) => (!m || d < m ? d : m), null);
      let accountId = g.accountId;
      let isPrivate = !!options.isPrivate;
      if (!accountId) {
        const f = g.items[0].fund;
        accountId = saveAccount(store, {
          name: g.name,
          type: 'investment',
          ownerId: options.ownerId,
          openingBalance: g.investedAfter,
          isPrivate,
          investKind: 'mutual_fund',
          assetClass: fundAssetClass(f.name),
          taxSaver: isTaxSaverFund(f.name),
          startDate: start,
        });
        outcome.created++;
      } else {
        const a = accounts.find((x) => x.id === accountId)!;
        isPrivate = a.isPrivate;
        if (g.mode === 'history') {
          // The statement knows what went in; the opening balance becomes that amount.
          store.update('accounts', accountId, { openingBalance: g.investedAfter, startDate: start ?? a.startDate, investKind: a.investKind ?? 'mutual_fund' });
        } else outcome.valueOnly++;
        outcome.updated++;
      }
      recordValuation(store, accountId, g.valueDate, g.value);
      for (const [key, link] of g.links) setCasLink(store, key, { ...link, accountId }, isPrivate);
    }
  });
  return outcome;
}
