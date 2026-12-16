import { and, eq, like } from 'drizzle-orm';

import { deviceKv, familySettings } from '@/db/schema';
import type { Store } from '@/db/store';
import type { ISODate } from '@/domain/dates';
import type { Paise } from '@/domain/money';
import type { CashFlow } from '@/domain/xirr';

/**
 * Which investment account each mutual fund folio from a CAS belongs to, with the money it has moved.
 * One family setting per fund and folio (`casFund:<hash of ISIN and folio>`), so the partner's phone
 * recognizes the same funds; a link to a private account is kept in `device_kv` under the same key instead.
 */

export const CAS_LINK_PREFIX = 'casFund:';

export interface CasHistory {
  /** [date, paise] from the investor's side: negative = paid in, positive = paid out. */
  flows: [ISODate, Paise][];
  /** The last day the statements cover. */
  through: ISODate;
  /** The first statement started after the first purchase: units held then count at their value on that day. */
  partial: boolean;
}

export interface CasLink {
  accountId: string;
  name: string;
  folio: string;
  isin: string | null;
  units: number;
  value: Paise;
  valueDate: ISODate;
  history: CasHistory | null;
  /** The account's invested amount and returns come from `history` (it has no transfers of its own). */
  useHistory: boolean;
}

function parse(value: string | null | undefined): CasLink | null {
  if (!value) return null;
  try {
    const v = JSON.parse(value) as CasLink;
    return v && typeof v.accountId === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function getCasLink(store: Store, key: string): CasLink | null {
  return parse(store.getDevice(key)) ?? store.getFamilySetting<CasLink | null>(key, null);
}

export function setCasLink(store: Store, key: string, link: CasLink, isPrivate: boolean): void {
  if (isPrivate) {
    store.setDevice(key, JSON.stringify(link));
    if (store.getFamilySetting<CasLink | null>(key, null)) store.remove('family_settings', key);
  } else {
    store.setFamilySetting(key, link);
    if (store.getDevice(key)) store.setDevice(key, null);
  }
}

/** Every link, keyed by its setting key (a phone-only link wins over a synced one). */
export function allCasLinks(store: Store): Map<string, CasLink> {
  const out = new Map<string, CasLink>();
  const shared = store.read
    .select()
    .from(familySettings)
    .where(and(like(familySettings.id, `${CAS_LINK_PREFIX}%`), eq(familySettings.deleted, false)))
    .all();
  for (const r of shared) {
    const l = parse(r.value);
    if (l) out.set(r.id, l);
  }
  const local = store.read.select().from(deviceKv).where(like(deviceKv.key, `${CAS_LINK_PREFIX}%`)).all();
  for (const r of local) {
    const l = parse(r.value);
    if (l) out.set(r.key, l);
  }
  return out;
}

const cache = new WeakMap<Store, { version: number; flows: Map<string, CashFlow[]> }>();

/**
 * Dated money in and out of an investment account taken from its CAS statements, used for its returns in
 * place of the opening balance. Null when the account doesn't take its history from a CAS.
 */
export function casFlowsFor(store: Store, accountId: string): CashFlow[] | null {
  let hit = cache.get(store);
  if (!hit || hit.version !== store.version) {
    const byAccount = new Map<string, CasLink[]>();
    for (const l of allCasLinks(store).values()) byAccount.set(l.accountId, [...(byAccount.get(l.accountId) ?? []), l]);
    const flows = new Map<string, CashFlow[]>();
    for (const [id, links] of byAccount) {
      if (!links.every((l) => l.useHistory && l.history)) continue;
      flows.set(
        id,
        links.flatMap((l) => l.history!.flows.map(([date, amount]) => ({ date, amount }))),
      );
    }
    hit = { version: store.version, flows };
    cache.set(store, hit);
  }
  return hit.flows.get(accountId) ?? null;
}
