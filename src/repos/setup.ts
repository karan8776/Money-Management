import { asc, eq } from 'drizzle-orm';

import { accounts, categories, members, type AccountType } from '@/db/schema';
import type { Store } from '@/db/store';
import { newId } from '@/lib/ids';
import { DEFAULT_CATEGORIES, MEMBER_COLORS } from '@/seed/defaults';

export interface FamilySetup {
  familyName: string;
  members: { name: string; emoji: string }[];
  monthStartDay: number;
  accounts: { name: string; type: AccountType; openingBalance: number; ownerIndex: number | null }[];
}

export const SETTINGS = {
  familyId: 'familyId',
  familyName: 'familyName',
  monthStartDay: 'monthStartDay',
  assumedReturn: 'assumedReturnPct',
  /** Cash-flow forecast: what should be left at month end, in paise; null = what the month started with. */
  forecastKeep: 'forecastKeep',
} as const;

/** Device-only keys. */
export const DEVICE = {
  node: 'node',
  deviceName: 'deviceName',
  meMemberId: 'meMemberId',
  onboarded: 'onboarded',
  lockEnabled: 'lockEnabled',
  hideAmounts: 'hideAmounts',
  lastBackupAt: 'lastBackupAt',
  lastAccountId: 'lastAccountId',
  remindersEnabled: 'remindersEnabled',
  /** Start of the month whose review was last opened on this phone. */
  reviewSeen: 'reviewSeen',
  /** Appearance: 'system' (default), 'light' or 'dark'. */
  themeMode: 'themeMode',
  /** Haptic feedback: on unless '0'. */
  haptics: 'haptics',
} as const;

/** Creates the family on the first phone: members, categories, accounts and settings. */
export function createFamily(store: Store, setup: FamilySetup): { familyId: string; memberIds: string[] } {
  const familyId = newId();
  const memberIds: string[] = [];
  store.batch(() => {
    store.setFamilySetting(SETTINGS.familyId, familyId);
    store.setFamilySetting(SETTINGS.familyName, setup.familyName.trim() || 'Our family');
    store.setFamilySetting(SETTINGS.monthStartDay, setup.monthStartDay);
    setup.members.forEach((m, i) => {
      memberIds.push(
        store.insert('members', {
          name: m.name.trim(),
          emoji: m.emoji,
          color: MEMBER_COLORS[i % MEMBER_COLORS.length],
          sort: i,
        }),
      );
    });
    seedCategories(store);
    setup.accounts.forEach((a, i) => {
      store.insert('accounts', {
        name: a.name.trim(),
        type: a.type,
        openingBalance: a.openingBalance,
        ownerId: a.ownerIndex === null ? null : memberIds[a.ownerIndex] ?? null,
        sort: i,
      });
    });
    store.setDevice(DEVICE.meMemberId, memberIds[0]);
    store.setDevice(DEVICE.onboarded, '1');
  });
  return { familyId, memberIds };
}

export function seedCategories(store: Store): void {
  const existing = store.read.select({ id: categories.id }).from(categories).limit(1).all();
  if (existing.length) return;
  DEFAULT_CATEGORIES.forEach((c, i) => {
    store.insert('categories', {
      // Stable ids so two phones that both seed never duplicate defaults.
      id: `cat-${c.key}`,
      name: c.name,
      kind: c.kind,
      icon: c.icon,
      color: c.color,
      group: c.group,
      sort: i,
    });
  });
}

export function isOnboarded(store: Store): boolean {
  return store.getDevice(DEVICE.onboarded) === '1';
}

export function listMembers(store: Store) {
  return store.read.select().from(members).where(eq(members.deleted, false)).orderBy(asc(members.sort)).all();
}

export function familyId(store: Store): string | null {
  return store.getFamilySetting<string | null>(SETTINGS.familyId, null);
}

export function monthStartDay(store: Store): number {
  return store.getFamilySetting<number>(SETTINGS.monthStartDay, 1);
}

export function listAccounts(store: Store, includeArchived = false) {
  const rows = store.read.select().from(accounts).where(eq(accounts.deleted, false)).orderBy(asc(accounts.sort), asc(accounts.name)).all();
  return includeArchived ? rows : rows.filter((a) => !a.archived);
}

export function listCategories(store: Store, kind?: 'expense' | 'income') {
  const rows = store.read
    .select()
    .from(categories)
    .where(eq(categories.deleted, false))
    .orderBy(asc(categories.sort), asc(categories.name))
    .all()
    .filter((c) => !c.archived);
  return kind ? rows.filter((c) => c.kind === kind) : rows;
}
