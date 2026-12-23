import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Two kinds of tables:
 *  - Synced family data (members, accounts, ...). Every write goes through the
 *    Store so it is recorded field-by-field in `crdt_fields` and can be merged
 *    with the partner's phone. Rows are never hard-deleted; `deleted` is a tombstone.
 *  - Phone-only bookkeeping (crdt_fields, sync_peers, device_kv, sms_inbox).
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
/** What an investment account holds. */
export type InvestKind = 'mutual_fund' | 'stocks' | 'fd' | 'rd' | 'ppf' | 'epf' | 'nps' | 'gold' | 'real_estate' | 'other';
export type AssetClass = 'equity' | 'debt' | 'gold' | 'real_estate';
export type LoanKind = 'home' | 'car' | 'two_wheeler' | 'personal' | 'education' | 'gold' | 'business' | 'consumer' | 'other';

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
  /**
   * Off for a family member's account whose spending the app can't see (you only send money to it): it is left
   * out of balances, net worth and the forecast, and a bank message or statement is never taken to be about it.
   */
  tracked: integer('tracked', { mode: 'boolean' }).notNull().default(true),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  icon: text('icon'),
  sort: integer('sort').notNull().default(0),
  // Investment accounts only. The opening balance is the amount invested before tracking started.
  investKind: text('invest_kind').$type<InvestKind>(),
  assetClass: text('asset_class').$type<AssetClass>(),
  /** When the opening amount was invested (for returns). */
  startDate: text('start_date'),
  /** FD/RD/PPF/bond maturity. */
  maturityDate: text('maturity_date'),
  /** Counts towards 80C (ELSS fund, 5-year tax-saver FD, NSC, Sukanya Samriddhi...). PPF and EPF always do. */
  taxSaver: integer('tax_saver', { mode: 'boolean' }).notNull().default(false),
  /** Interest rate in basis points (7.1% = 710). Investments, loans and credit cards. */
  rateBp: integer('rate_bp'),
  // Loans and credit cards. The balance owed is the account balance (negative).
  /** Monthly EMI, or the usual monthly payment on a card, in paise. */
  emi: integer('emi'),
  /** The amount originally borrowed, for "paid off so far". */
  loanAmount: integer('loan_amount'),
  loanKind: text('loan_kind').$type<LoanKind>(),
  /** The goal this account's value counts towards. */
  goalId: text('goal_id'),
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
    /** Who an expense was for; null = the household. */
    forMemberId: text('for_member_id'),
    /** Counts in the balance between two members: to be paid back, or paying back (see `domain/between.ts`). */
    payBack: integer('pay_back', { mode: 'boolean' }).notNull().default(false),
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
  forMemberId: text('for_member_id'),
  payBack: integer('pay_back', { mode: 'boolean' }).notNull().default(false),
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

/**
 * Market value of an account on a date (mutual funds, stocks, gold, property...).
 * The value includes every transaction up to and including that date; later
 * transfers are added on top. id = `val-<account>-<date>`, so two phones
 * updating the same day converge to one row.
 */
export const valuations = sqliteTable(
  'valuations',
  {
    ...synced,
    accountId: text('account_id').notNull(),
    date: text('date').notNull(),
    value: integer('value').notNull(),
  },
  (t) => [index('valuation_account_idx').on(t.accountId, t.date)],
);

export type GoalKind = 'emergency' | 'house' | 'education' | 'car' | 'travel' | 'retirement' | 'wedding' | 'other';

export const goals = sqliteTable('goals', {
  ...synced,
  name: text('name').notNull(),
  kind: text('kind').$type<GoalKind>().notNull(),
  icon: text('icon').notNull().default('flag-outline'),
  color: text('color').notNull().default('#0F766E'),
  /** Cost in today's money, paise. */
  target: integer('target').notNull(),
  targetDate: text('target_date').notNull(),
  /** Yearly inflation for this cost, basis points. */
  inflationBp: integer('inflation_bp').notNull().default(600),
  /** Expected yearly return on money saved for it, basis points. */
  returnBp: integer('return_bp').notNull().default(1000),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  sort: integer('sort').notNull().default(0),
});

/**
 * Money set aside for a goal that is not in a linked account (earmarks).
 * Negative = taken out. Month-end surplus assignments carry the period start and
 * use the id `gc-<goal>-<period start>`.
 */
export const goalContributions = sqliteTable(
  'goal_contributions',
  {
    ...synced,
    goalId: text('goal_id').notNull(),
    date: text('date').notNull(),
    amount: integer('amount').notNull(),
    note: text('note'),
    periodStart: text('period_start'),
  },
  (t) => [index('goal_contribution_goal_idx').on(t.goalId)],
);

export type PolicyKind = 'term' | 'health' | 'life' | 'accident' | 'vehicle' | 'home' | 'other';
export type PremiumFrequency = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly' | 'single';

/** Insurance policies: what they cover, for whom, the premium and when it is next due. */
export const policies = sqliteTable('policies', {
  ...synced,
  name: text('name').notNull(),
  kind: text('kind').$type<PolicyKind>().notNull(),
  insurer: text('insurer'),
  /** The member insured; null = the whole family (a family floater) or someone not tracked as a member. */
  memberId: text('member_id'),
  /** Sum assured / sum insured, paise. */
  cover: integer('cover').notNull().default(0),
  /** Premium per payment, paise. */
  premium: integer('premium').notNull().default(0),
  frequency: text('frequency').$type<PremiumFrequency>().notNull().default('yearly'),
  /** A premium due date (renewal); the next one is found by stepping by `frequency`. */
  dueDate: text('due_date'),
  /** When the cover ends (term plans, endowment maturity). */
  endDate: text('end_date'),
  /** Group cover from an employer: it ends with the job. */
  employer: integer('employer', { mode: 'boolean' }).notNull().default(false),
  note: text('note'),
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
  /** JSON array of the synced tables the peer's app knows; null = an older app. */
  tables: text('tables'),
});

/** Device-local key/value settings (lock timeout, theme, last backup...). */
export const deviceKv = sqliteTable('device_kv', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export type SmsInboxStatus = 'pending' | 'auto' | 'added' | 'dismissed';

/**
 * Bank / card / UPI messages read from this phone's SMS inbox (Android). Never synced
 * or backed up: only the transactions made from them are. id = hash of the message
 * text, so the same SMS seen live and again in an inbox scan is kept once.
 */
export const smsInbox = sqliteTable(
  'sms_inbox',
  {
    id: text('id').primaryKey(),
    /** Sender id, e.g. "VM-HDFCBK". */
    sender: text('sender').notNull(),
    body: text('body').notNull(),
    /** When the phone received it (ms since epoch). */
    receivedAt: integer('received_at').notNull(),
    /** pending = to review; auto = added without review; added = added after review (or before); dismissed. */
    status: text('status').$type<SmsInboxStatus>().notNull().default('pending'),
    /** The transaction it became. */
    txId: text('tx_id'),
    /** When the status last changed (ms), for clearing out old messages. */
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('sms_inbox_status_idx').on(t.status, t.receivedAt)],
);

export const syncedTables = {
  members,
  accounts,
  categories,
  transactions,
  budgets,
  recurring_rules: recurringRules,
  family_settings: familySettings,
  valuations,
  goals,
  goal_contributions: goalContributions,
  policies,
} as const;

export type SyncedTableName = keyof typeof syncedTables;

export type Member = typeof members.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type Budget = typeof budgets.$inferSelect;
export type RecurringRule = typeof recurringRules.$inferSelect;
export type Valuation = typeof valuations.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type GoalContribution = typeof goalContributions.$inferSelect;
export type Policy = typeof policies.$inferSelect;
export type SmsInboxRow = typeof smsInbox.$inferSelect;
