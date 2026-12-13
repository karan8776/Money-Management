import { and, eq, getTableColumns, gt, inArray, max, or } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

import { newId } from '@/lib/ids';
import { HybridClock } from '@/sync/hlc';

import * as schema from './schema';
import { crdtFields, deviceKv, syncedTables, type SyncedTableName } from './schema';

/** Any synchronous Drizzle SQLite database (expo-sqlite on phones, better-sqlite3 in tests). */
export type Db = BaseSQLiteDatabase<'sync', any, typeof schema>;

/** One field-level change, as exchanged between phones. */
export interface Change {
  /** Table */
  t: SyncedTableName;
  /** Row id */
  r: string;
  /** Column (TypeScript key) */
  c: string;
  /** HLC timestamp */
  h: string;
  /** JSON-encoded value */
  v: string | null;
}

/** For each device: the newest change timestamp we hold from it. */
export type Knowledge = Record<string, string>;

type Row<T extends SyncedTableName> = (typeof syncedTables)[T]['$inferSelect'];
type Patch<T extends SyncedTableName> = Partial<Omit<Row<T>, 'id' | 'hlc'>>;

const RESERVED = new Set(['id', 'hlc']);

/**
 * The single write path for family data. Every change is stamped with a
 * hybrid logical clock and stored per field, which makes merging two phones'
 * edits deterministic: for each field the newest timestamp wins.
 */
export class Store {
  readonly clock: HybridClock;
  private q: Db;
  private depth = 0;
  private pendingNotify = false;
  private listeners = new Set<() => void>();
  /** Increments after every committed write; used by React hooks. */
  version = 0;

  constructor(
    readonly db: Db,
    readonly node: string,
    now: () => number = Date.now,
  ) {
    this.q = db;
    const last = db.select({ h: max(crdtFields.hlc) }).from(crdtFields).get()?.h ?? null;
    this.clock = new HybridClock(node, last, now);
  }

  // -- change notifications ---------------------------------------------------

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  private notify() {
    if (this.depth > 0) {
      this.pendingNotify = true;
      return;
    }
    this.version += 1;
    for (const fn of this.listeners) fn();
  }

  /** Runs several writes atomically with a single change notification. */
  batch<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.depth += 1;
    let result: T;
    try {
      result = this.db.transaction((tx) => {
        const prev = this.q;
        this.q = tx as unknown as Db;
        try {
          return fn();
        } finally {
          this.q = prev;
        }
      });
    } finally {
      this.depth -= 1;
    }
    if (this.pendingNotify) {
      this.pendingNotify = false;
      this.notify();
    }
    return result;
  }

  /** Read access for queries (uses the open transaction inside `batch`). */
  get read(): Db {
    return this.q;
  }

  // -- local writes -----------------------------------------------------------

  insert<T extends SyncedTableName>(table: T, values: Patch<T> & { id?: string }): string {
    const { id: givenId, ...rest } = values as Patch<T> & { id?: string };
    const id = givenId ?? newId();
    this.writeLocal(table, id, { deleted: false, ...rest } as Record<string, unknown>);
    return id;
  }

  update<T extends SyncedTableName>(table: T, id: string, patch: Patch<T>): void {
    this.writeLocal(table, id, patch as Record<string, unknown>);
  }

  /** Soft delete (tombstone) so the deletion also syncs. */
  remove(table: SyncedTableName, id: string): void {
    this.writeLocal(table, id, { deleted: true });
  }

  private writeLocal(table: SyncedTableName, id: string, patch: Record<string, unknown>) {
    const cols = getTableColumns(syncedTables[table]);
    const entries = Object.entries(patch).filter(([k, v]) => !RESERVED.has(k) && k in cols && v !== undefined);
    if (entries.length === 0) return;
    this.batch(() => {
      const hlc = this.clock.tick();
      for (const [col, v] of entries) {
        this.putField({ t: table, r: id, c: col, h: hlc, v: JSON.stringify(v ?? null) });
      }
      this.materialize(table, id);
    });
    this.notify();
  }

  /** Re-stamps every field of a row with a new timestamp so it is sent again (e.g. private → shared). */
  restamp(table: SyncedTableName, id: string): void {
    this.batch(() => {
      const fields = this.q
        .select()
        .from(crdtFields)
        .where(and(eq(crdtFields.tbl, table), eq(crdtFields.rowId, id)))
        .all();
      if (!fields.length) return;
      const hlc = this.clock.tick();
      for (const f of fields) this.putField({ t: table, r: id, c: f.col, h: hlc, v: f.val });
      this.materialize(table, id);
    });
  }

  // -- merge --------------------------------------------------------------------

  /** Stores a change if it is newer than what we have. Returns true when applied. */
  private putField(c: Change): boolean {
    const existing = this.q
      .select({ hlc: crdtFields.hlc })
      .from(crdtFields)
      .where(and(eq(crdtFields.tbl, c.t), eq(crdtFields.rowId, c.r), eq(crdtFields.col, c.c)))
      .get();
    if (existing && existing.hlc >= c.h) return false;
    const node = c.h.slice(c.h.lastIndexOf(':') + 1);
    this.q
      .insert(crdtFields)
      .values({ tbl: c.t, rowId: c.r, col: c.c, hlc: c.h, node, val: c.v })
      .onConflictDoUpdate({
        target: [crdtFields.tbl, crdtFields.rowId, crdtFields.col],
        set: { hlc: c.h, node, val: c.v },
      })
      .run();
    return true;
  }

  /** Rebuilds the visible row from its stored fields. Skips rows that are still incomplete. */
  private materialize(table: SyncedTableName, id: string): void {
    const tbl = syncedTables[table];
    const cols = getTableColumns(tbl);
    const fields = this.q
      .select()
      .from(crdtFields)
      .where(and(eq(crdtFields.tbl, table), eq(crdtFields.rowId, id)))
      .all();
    if (!fields.length) return;
    const row: Record<string, unknown> = { id };
    let hlc = '';
    for (const f of fields) {
      if (f.hlc > hlc) hlc = f.hlc;
      if (!(f.col in cols) || RESERVED.has(f.col)) continue; // unknown column from a newer app version
      const value = f.val === null ? null : JSON.parse(f.val);
      const col = cols[f.col as keyof typeof cols] as { notNull: boolean; hasDefault: boolean };
      if (value === null && col.notNull) continue;
      row[f.col] = value;
    }
    row.hlc = hlc;
    for (const [key, col] of Object.entries(cols) as [string, { notNull: boolean; hasDefault: boolean }][]) {
      if (RESERVED.has(key)) continue;
      if (col.notNull && !col.hasDefault && row[key] === undefined) return;
    }
    const { id: _id, ...set } = row;
    (this.q.insert(tbl) as any).values(row).onConflictDoUpdate({ target: tbl.id, set }).run();
  }

  /**
   * Merges changes from another phone or a backup. Idempotent and order-independent:
   * applying the same changes twice, or in a different order, gives the same result.
   */
  applyChanges(changes: Change[]): { applied: number; rows: number } {
    let applied = 0;
    const dirty = new Map<string, { t: SyncedTableName; r: string }>();
    this.batch(() => {
      for (const c of changes) {
        if (!isValidChange(c)) continue;
        this.clock.receive(c.h);
        if (this.putField(c)) {
          applied += 1;
          dirty.set(`${c.t}\u0000${c.r}`, { t: c.t, r: c.r });
        }
      }
      // Tables from a newer app version stay in crdt_fields until this app learns them.
      for (const { t, r } of dirty.values()) if (isKnownTable(t)) this.materialize(t, r);
    });
    if (applied) this.notify();
    return { applied, rows: dirty.size };
  }

  /**
   * After an app update, rebuilds every row from its stored fields, so columns and
   * tables received from a newer partner app before this update now appear.
   * Runs once per schema version.
   */
  upgradeTo(schemaVersion: number): void {
    const key = 'schemaVersion';
    if (this.getDevice(key) === String(schemaVersion)) return;
    this.batch(() => {
      for (const table of Object.keys(syncedTables) as SyncedTableName[]) {
        const ids = this.q.selectDistinct({ r: crdtFields.rowId }).from(crdtFields).where(eq(crdtFields.tbl, table)).all();
        for (const { r } of ids) this.materialize(table, r);
      }
      this.setDevice(key, String(schemaVersion));
    });
  }

  /** Newest timestamp held per device. */
  knowledge(): Knowledge {
    const rows = this.q
      .select({ node: crdtFields.node, h: max(crdtFields.hlc) })
      .from(crdtFields)
      .groupBy(crdtFields.node)
      .all();
    const out: Knowledge = {};
    for (const r of rows) if (r.h) out[r.node] = r.h;
    return out;
  }

  /**
   * Changes the other side has not seen, given its knowledge.
   * With `excludePrivate`, private accounts and everything recorded in them stay on this phone.
   */
  changesSince(seen: Knowledge, opts: { excludePrivate: boolean; fullTables?: string[] }): Change[] {
    const nodes = this.q.selectDistinct({ node: crdtFields.node }).from(crdtFields).all();
    const rows: (typeof crdtFields.$inferSelect)[] = [];
    // Tables the partner's app did not know yet: send all of them, whatever its knowledge says.
    const full = opts.fullTables ?? [];
    if (full.length) rows.push(...this.q.select().from(crdtFields).where(inArray(crdtFields.tbl, full)).all());
    const fullSet = new Set(full);
    for (const { node } of nodes) {
      const after = seen[node];
      rows.push(
        ...this.q
          .select()
          .from(crdtFields)
          .where(after ? and(eq(crdtFields.node, node), gt(crdtFields.hlc, after)) : eq(crdtFields.node, node))
          .all()
          .filter((f) => !fullSet.has(f.tbl)),
      );
    }
    let filtered = rows;
    if (opts.excludePrivate) {
      const hidden = this.privateRowKeys();
      if (hidden.size) filtered = rows.filter((f) => !hidden.has(`${f.tbl}\u0000${f.rowId}`));
    }
    return filtered
      .sort((a, b) => (a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : 0))
      .map((f) => ({ t: f.tbl as SyncedTableName, r: f.rowId, c: f.col, h: f.hlc, v: f.val }));
  }

  private privateRowKeys(): Set<string> {
    const { accounts, transactions, recurringRules, valuations } = schema;
    const priv = this.q.select({ id: accounts.id }).from(accounts).where(eq(accounts.isPrivate, true)).all();
    const keys = new Set<string>();
    if (!priv.length) return keys;
    const ids = priv.map((a) => a.id);
    for (const id of ids) keys.add(`accounts\u0000${id}`);
    const txs = this.q
      .select({ id: transactions.id })
      .from(transactions)
      .where(or(inArray(transactions.accountId, ids), inArray(transactions.toAccountId, ids)))
      .all();
    for (const t of txs) keys.add(`transactions\u0000${t.id}`);
    const rules = this.q
      .select({ id: recurringRules.id })
      .from(recurringRules)
      .where(or(inArray(recurringRules.accountId, ids), inArray(recurringRules.toAccountId, ids)))
      .all();
    for (const r of rules) keys.add(`recurring_rules\u0000${r.id}`);
    const vals = this.q.select({ id: valuations.id }).from(valuations).where(inArray(valuations.accountId, ids)).all();
    for (const v of vals) keys.add(`valuations\u0000${v.id}`);
    return keys;
  }

  // -- settings -----------------------------------------------------------------

  getFamilySetting<T>(key: string, fallback: T): T {
    const row = this.q
      .select({ value: schema.familySettings.value, deleted: schema.familySettings.deleted })
      .from(schema.familySettings)
      .where(eq(schema.familySettings.id, key))
      .get();
    if (!row || row.deleted) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }

  setFamilySetting(key: string, value: unknown): void {
    this.writeLocal('family_settings', key, { value: JSON.stringify(value), deleted: false });
  }

  /** Writes to phone-only tables (never synced), with a change notification. */
  writePhoneOnly<T>(fn: (db: Db) => T): T {
    const result = fn(this.q);
    this.notify();
    return result;
  }

  getDevice(key: string): string | null {
    return this.q.select({ value: deviceKv.value }).from(deviceKv).where(eq(deviceKv.key, key)).get()?.value ?? null;
  }

  setDevice(key: string, value: string | null): void {
    if (value === null) this.q.delete(deviceKv).where(eq(deviceKv.key, key)).run();
    else
      this.q
        .insert(deviceKv)
        .values({ key, value })
        .onConflictDoUpdate({ target: deviceKv.key, set: { value } })
        .run();
    this.notify();
  }
}

const PHONE_ONLY_TABLES = new Set(['crdt_fields', 'sync_peers', 'device_kv', 'sms_inbox']);

function isKnownTable(t: string): t is SyncedTableName {
  return Object.prototype.hasOwnProperty.call(syncedTables, t);
}

function isValidChange(c: Change): boolean {
  return (
    !!c &&
    typeof c.t === 'string' &&
    // Unknown tables (from a newer app) are kept too, so nothing is lost before this phone updates.
    (isKnownTable(c.t) || (/^[a-z][a-z0-9_]{0,39}$/.test(c.t) && !PHONE_ONLY_TABLES.has(c.t))) &&
    typeof c.r === 'string' &&
    c.r.length > 0 &&
    typeof c.c === 'string' &&
    !RESERVED.has(c.c) &&
    typeof c.h === 'string' &&
    /^\d{15}:[0-9a-z]{5,}:[0-9a-f]+$/.test(c.h) &&
    (c.v === null || typeof c.v === 'string')
  );
}
