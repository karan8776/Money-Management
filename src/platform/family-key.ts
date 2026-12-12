import { fromHex, toHex } from '@/lib/bytes';
import { deriveKey, familyKdf } from '@/sync/envelope';

import { getSecret, SECRET, setSecret } from './secure';

/**
 * The family key encrypts sync files and backups. It is derived from the family
 * passphrase once and cached in secure storage, so the passphrase itself is never stored.
 */
export async function getFamilyKey(familyId: string): Promise<Uint8Array | null> {
  const stored = await getSecret(SECRET.familyKey);
  if (!stored) return null;
  const [fam, hex] = stored.split(':');
  return fam === familyId && hex ? fromHex(hex) : null;
}

export async function rememberFamilyKey(familyId: string, passphrase: string): Promise<Uint8Array> {
  const key = await deriveKey(passphrase, familyKdf(familyId));
  await setSecret(SECRET.familyKey, `${familyId}:${toHex(key)}`);
  return key;
}

export async function deriveFamilyKey(familyId: string, passphrase: string): Promise<Uint8Array> {
  return deriveKey(passphrase, familyKdf(familyId));
}

export async function storeFamilyKey(familyId: string, key: Uint8Array): Promise<void> {
  await setSecret(SECRET.familyKey, `${familyId}:${toHex(key)}`);
}
