import path from 'node:path';

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import * as schema from '@/db/schema';
import { Store, type Db } from '@/db/store';

/** An in-memory database with the real migrations, for tests. */
export function makeStore(node: string, now?: () => number): Store {
  const sqlite = new Database(':memory:');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
  return new Store(db as unknown as Db, node, now);
}

/** A controllable clock for deterministic tests. */
export function fakeClock(start = Date.UTC(2026, 11, 1)) {
  let t = start;
  const now = () => t;
  return { now, advance: (ms: number) => (t += ms), set: (ms: number) => (t = ms) };
}
