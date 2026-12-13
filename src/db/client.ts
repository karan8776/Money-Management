import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { openDatabaseAsync } from 'expo-sqlite';
import { Platform } from 'react-native';

import { randomBytes, toHex } from '@/lib/bytes';
import { newNodeId } from '@/lib/ids';
import { getSecret, SECRET, setSecret } from '@/platform/secure';

import migrations from '../../drizzle/migrations';
import * as schema from './schema';
import { deviceKv } from './schema';
import { Store, type Db } from './store';

export const DB_NAME = 'family-money.db';

/**
 * Opens the on-device database. On phones it is encrypted with SQLCipher using a
 * random 256-bit key kept in the Android Keystore / iOS Keychain.
 */
export async function openStore(): Promise<Store> {
  // Async open first: on web it waits for the SQLite worker to load.
  const sqlite = await openDatabaseAsync(DB_NAME);
  if (Platform.OS !== 'web') {
    let key = await getSecret(SECRET.dbKey);
    if (!key) {
      key = toHex(randomBytes(32));
      await setSecret(SECRET.dbKey, key);
    }
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Corrupt database key');
    // Raw-key form; the key is validated hex so interpolation is safe.
    sqlite.execSync(`PRAGMA key = "x'${key}'";`);
  }
  sqlite.execSync('PRAGMA journal_mode = WAL;');
  const db = drizzle(sqlite, { schema });
  await migrate(db, migrations);

  let node = db.select().from(deviceKv).where(eq(deviceKv.key, 'node')).get()?.value;
  if (!node) {
    node = newNodeId();
    db.insert(deviceKv).values({ key: 'node', value: node }).run();
  }
  const store = new Store(db as unknown as Db, node);
  store.upgradeTo(migrations.journal.entries.length);
  return store;
}
