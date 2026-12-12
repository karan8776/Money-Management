import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Two kinds of tables:
 *  - Synced family data (members, accounts, ...). Every write goes through the
 *    Store so it is recorded field-by-field in `crdt_fields` and can be merged
 *    with the partner's phone. Rows are never hard-deleted; `deleted` is a tombstone.
 *  - Phone-only bookkeeping (crdt_fields, sync_peers, device_kv).
 *
 * Money columns are integer paise. Dates are "YYYY-MM-DD" text.
 */

const synced = {
  id: text('id').primaryKey(),
  /** Latest HLC of any field in this row (derived). */
  hlc: text('hlc').notNull(),
  deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
};

export const members = sqliteTable('members', {
  ...synced,
  name: text('name').notNull(),
  color: text('color').notNull().default('#0F766E'),
  emoji: text('emoji').notNull().default('🙂'),
  sort: integer('sort').notNull().default(0),
});

export type AccountType = 'bank' | 'cash' | 'credit_card' | 'wallet' | 'loan' | 'investment';

export const accounts = sqliteTable('accounts', {
  ...synced,
  name: text('name').notNull(),
  type: text('type').$type<AccountType>().notNull(),
  /** null = joint account. */
  ownerId: text('owner_id'),
  openingBalance: integer('opening_balance').notNull().default(0),
  /** Credit limit for cards, in paise. */
  creditLimit: integer('credit_limit'),
  /** Private accounts (and their transactions) never leave this phone. */
  isPrivate: integer('is_private', { mode: 'boolean' }).notNull().default(false),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  icon: text('icon'),
  sort: integer('sort').notNull().default(0),
});

export type CategoryKind = 'expense' | 'income';
export type CategoryGroup = 'needs' | 'wants' | 'savings';

export const categories = sqliteTable('categories', {
  ...synced,
  name: text('name').notNull(),
  kind: text('kind').$type<CategoryKind>().notNull(),
  parentId: text('parent_id'),
  icon: text('icon').notNull().default('shape-outline'),
  color: text('color').notNull().default('#64748B'),
  group: text('spend_group').$type<CategoryGroup>(),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  sort: integer('sort').notNull().default(0),
});

export type TxKind = 'expense' | 'income' | 'transfer';
export type TxSource = 'manual' | 'recurring' | 'sms' | 'import';

export const transactions = sqliteTable(
  'transactions',
  {
    ...synced,
    date: text('date').notNull(),
    /** Always positive; `kind` gives the direction. */
    amount: integer('amount').notNull(),
    kind: text('kind').$type<TxKind>().notNull(),
    accountId: text('account_id').notNull(),
    /** Destination for transfers (e.g. bank → credit card bill payment). */
    toAccountId: text('to_account_id'),
    categoryId: text('category_id'),
    /** Who paid / received. */
    memberId: text('member_id'),
    merchant: text('merchant'),
    note: text('note'),
    /** JSON array of strings. */
    tags: text('tags'),
    source: text('source').$type<TxSource>().notNull().default('manual'),
    recurringId: text('recurring_id'),
    /** Shared household spend vs a personal one. */
    isShared: integer('is_shared', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('tx_date_idx').on(t.date),
    index('tx_category_idx').on(t.categoryId),
    index('tx_account_idx').on(t.accountId),
  ],
);

export const budgets = sqliteTable('budgets', {
  ...synced,
  /** null = overall monthly spending limit. */
  categoryId: text('category_id'),
  amount: integer('amount').notNull(),
  rollover: integer('rollover', { mode: 'boolean' }).notNull().default(false),
});

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export const recurringRules = sqliteTable('recurring_rules', {
  ...synced,
  name: text('name').notNull(),
  kind: text('kind').$type<TxKind>().notNull(),
  amount: integer('amount').notNull(),
  accountId: text('account_id').notNull(),
  toAccountId: text('to_account_id'),
  categoryId: text('category_id'),
  memberId: text('member_id'),
  merchant: text('merchant'),
  note: text('note'),
  frequency: text('frequency').$type<Frequency>().notNull(),
  interval: integer('interval').notNull().default(1),
  dayOfMonth: integer('day_of_month'),
  nextDate: text('next_date').notNull(),
  endDate: text('end_date'),
  /** Post automatically on the due date, or only remind. */
  autoPost: integer('auto_post', { mode: 'boolean' }).notNull().default(true),
  remindDaysBefore: integer('remind_days_before').notNull().default(1),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
});

/** Family-wide settings that sync (month start day, family name...). id = setting key. */
export const familySettings = sqliteTable('family_settings', {
  ...synced,
  /** JSON-encoded value. */
  value: text('value').notNull(),
});

// ---------------------------------------------------------------------------
// Phone-only tables

/**
 * Last-writer-wins register for every synced field: the newest change per
 * (table, row, column). Synced rows above are materialized from this table.
 */
export const crdtFields = sqliteTable(
  'crdt_fields',
  {
    tbl: text('tbl').notNull(),
    rowId: text('row_id').notNull(),
    col: text('col').notNull(),
    hlc: text('hlc').notNull(),
    /** Device that made the change (also the HLC suffix). */
    node: text('node').notNull(),
    /** JSON-encoded value. */
    val: text('val'),
  },
  (t) => [
    primaryKey({ columns: [t.tbl, t.rowId, t.col] }),
    index('crdt_node_hlc_idx').on(t.node, t.hlc),
  ],
);

/** What we know about each other phone in the family. */
export const syncPeers = sqliteTable('sync_peers', {
  node: text('node').primaryKey(),
  name: text('name').notNull(),
  /** JSON { [node]: maxHlcSeen } — the peer's knowledge, from its last file. */
  seen: text('seen').notNull().default('{}'),
  lastReceivedAt: text('last_received_at'),
  lastSentAt: text('last_sent_at'),
});

/** Device-local key/value settings (lock timeout, theme, last backup...). */
export const deviceKv = sqliteTable('device_kv', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const syncedTables = {
  members,
  accounts,
  categories,
  transactions,
  budgets,
  recurring_rules: recurringRules,
  family_settings: familySettings,
} as const;

export type SyncedTableName = keyof typeof syncedTables;

export type Member = typeof members.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type Budget = typeof budgets.$inferSelect;
export type RecurringRule = typeof recurringRules.$inferSelect;
