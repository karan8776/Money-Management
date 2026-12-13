import { and, asc, eq } from 'drizzle-orm';

import { policies, type Policy, type PolicyKind, type PremiumFrequency } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, type ISODate } from '@/domain/dates';
import { isActivePolicy, isLifeCover, nextPremiumDue, yearlyPremium } from '@/domain/insurance';

/** Insurance policies: term, health, life (endowment / ULIP / LIC), accident, vehicle, home. */

/** Family setting: the family has told the app about all its insurance (possibly none). */
export const INSURANCE_CHECKED_SETTING = 'insuranceChecked';

export interface PolicyInput {
  name: string;
  kind: PolicyKind;
  insurer?: string | null;
  memberId?: string | null;
  cover: number;
  premium: number;
  frequency: PremiumFrequency;
  dueDate?: ISODate | null;
  endDate?: ISODate | null;
  employer?: boolean;
  note?: string | null;
}

export function listPolicies(store: Store): Policy[] {
  return store.read.select().from(policies).where(eq(policies.deleted, false)).orderBy(asc(policies.kind), asc(policies.name)).all();
}

export function getPolicy(store: Store, id: string): Policy | undefined {
  return store.read.select().from(policies).where(and(eq(policies.id, id), eq(policies.deleted, false))).get();
}

export function savePolicy(store: Store, input: PolicyInput, id?: string): string {
  if (!input.name.trim()) throw new Error('Give the policy a name.');
  for (const v of [input.cover, input.premium]) {
    if (!Number.isSafeInteger(v) || v < 0) throw new Error('Enter a valid amount.');
  }
  if (input.kind !== 'vehicle' && input.kind !== 'home' && input.cover <= 0) throw new Error('Enter the cover (sum assured or sum insured).');
  if (input.dueDate && input.endDate && input.endDate < input.dueDate) throw new Error('The policy ends before the premium is due.');
  const values = {
    ...input,
    name: input.name.trim(),
    insurer: input.insurer?.trim() || null,
    note: input.note?.trim() || null,
    memberId: input.memberId ?? null,
    dueDate: input.dueDate ?? null,
    endDate: input.endDate ?? null,
    employer: input.kind === 'health' || input.kind === 'term' ? !!input.employer : false,
  };
  return store.batch(() => {
    store.setFamilySetting(INSURANCE_CHECKED_SETTING, true);
    if (id) {
      store.update('policies', id, values);
      return id;
    }
    return store.insert('policies', values);
  });
}

export function deletePolicy(store: Store, id: string): void {
  store.remove('policies', id);
}

/** Records that the family has entered all its insurance (or has none). */
export function markInsuranceChecked(store: Store, checked = true): void {
  store.setFamilySetting(INSURANCE_CHECKED_SETTING, checked);
}

export function insuranceChecked(store: Store): boolean {
  return store.getFamilySetting<boolean>(INSURANCE_CHECKED_SETTING, false);
}

export interface CoverSummary {
  /** Term + life cover in force. */
  lifeCover: number;
  healthCover: number;
  employerHealthCover: number;
  /** Life cover per member id ('' = not assigned to a member). */
  lifeByMember: Map<string, number>;
  /** Premiums paid in a year across all policies in force. */
  yearlyPremiums: number;
  /** Endowment / money-back / ULIP policies whose cover is under 10× their yearly premium. */
  lowCoverLife: Policy[];
  active: Policy[];
  /** Policies whose cover has ended. */
  lapsed: Policy[];
}

export function coverSummary(store: Store, todayISO: ISODate): CoverSummary {
  const all = listPolicies(store);
  const active = all.filter((p) => isActivePolicy(p, todayISO));
  const lifeByMember = new Map<string, number>();
  let lifeCover = 0;
  let healthCover = 0;
  let employerHealthCover = 0;
  for (const p of active) {
    if (isLifeCover(p.kind)) {
      lifeCover += p.cover;
      const k = p.memberId ?? '';
      lifeByMember.set(k, (lifeByMember.get(k) ?? 0) + p.cover);
    }
    if (p.kind === 'health') {
      healthCover += p.cover;
      if (p.employer) employerHealthCover += p.cover;
    }
  }
  return {
    lifeCover,
    healthCover,
    employerHealthCover,
    lifeByMember,
    yearlyPremiums: active.reduce((s, p) => s + yearlyPremium(p.premium, p.frequency), 0),
    lowCoverLife: active.filter((p) => p.kind === 'life' && p.premium > 0 && p.cover < yearlyPremium(p.premium, p.frequency) * 10),
    active,
    lapsed: all.filter((p) => !isActivePolicy(p, todayISO)),
  };
}

export interface PremiumDue {
  policy: Policy;
  date: ISODate;
}

/** Premiums and renewals due in the next `days` days, soonest first. */
export function upcomingPremiums(store: Store, todayISO: ISODate, days: number): PremiumDue[] {
  const until = addDays(todayISO, days);
  return listPolicies(store)
    .map((policy) => ({ policy, date: nextPremiumDue(policy, todayISO) }))
    .filter((x): x is PremiumDue => x.date !== null && x.date <= until)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
