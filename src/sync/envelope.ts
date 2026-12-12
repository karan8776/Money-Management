import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';

import { concatBytes, fromHex, randomBytes, toHex, utf8Decode, utf8Encode } from '@/lib/bytes';

/**
 * Encrypted file container used for both backups (.fmbackup) and family sync files (.fmsync).
 *
 *   "FMM1" | u16 header length | header JSON | 24-byte nonce | XChaCha20-Poly1305 ciphertext
 *
 * The header is not secret but is authenticated (used as associated data), so
 * it cannot be tampered with. The key comes from a passphrase via scrypt.
 */

const MAGIC = utf8Encode('FMM1');
const NONCE_LEN = 24;

export type EnvelopeKind = 'backup' | 'sync';

export interface KdfParams {
  alg: 'scrypt';
  N: number;
  r: number;
  p: number;
  /** Hex salt. */
  salt: string;
}

export interface EnvelopeHeader {
  v: 1;
  kind: EnvelopeKind;
  familyId: string;
  createdAt: string;
  /** Display name of the device that made the file. */
  from: string;
  kdf: KdfParams;
}

export class WrongPassphraseError extends Error {
  constructor() {
    super('Wrong passphrase, or the file is damaged.');
    this.name = 'WrongPassphraseError';
  }
}

export class NotAnEnvelopeError extends Error {
  constructor() {
    super('This is not a Family Money backup or sync file.');
    this.name = 'NotAnEnvelopeError';
  }
}

/** scrypt cost. 2^14 keeps derivation around a second on mid-range phones. */
export const DEFAULT_KDF = { alg: 'scrypt' as const, N: 2 ** 14, r: 8, p: 1 };

/**
 * The family key salt is derived from the family id, so every phone in the
 * family computes the same key once and can cache it.
 */
export function familySalt(familyId: string): string {
  return toHex(sha256(utf8Encode(`family-money:${familyId}`))).slice(0, 32);
}

export function familyKdf(familyId: string): KdfParams {
  return { ...DEFAULT_KDF, salt: familySalt(familyId) };
}

export async function deriveKey(passphrase: string, kdf: KdfParams): Promise<Uint8Array> {
  if (kdf.alg !== 'scrypt') throw new Error(`Unsupported KDF ${kdf.alg}`);
  return scryptAsync(utf8Encode(passphrase.normalize('NFKC')), fromHex(kdf.salt), {
    N: kdf.N,
    r: kdf.r,
    p: kdf.p,
    dkLen: 32,
    asyncTick: 20,
  });
}

export function sealEnvelope(header: EnvelopeHeader, payload: Uint8Array, key: Uint8Array): Uint8Array {
  const headerBytes = utf8Encode(JSON.stringify(header));
  if (headerBytes.length > 0xffff) throw new Error('Header too large');
  const len = new Uint8Array([headerBytes.length >> 8, headerBytes.length & 0xff]);
  const nonce = randomBytes(NONCE_LEN);
  const sealed = xchacha20poly1305(key, nonce, headerBytes).encrypt(payload);
  return concatBytes(MAGIC, len, headerBytes, nonce, sealed);
}

/** Reads the header without decrypting (to learn the family id and KDF salt). */
export function readEnvelopeHeader(file: Uint8Array): EnvelopeHeader {
  if (file.length < 6 || MAGIC.some((b, i) => file[i] !== b)) throw new NotAnEnvelopeError();
  const len = (file[4] << 8) | file[5];
  try {
    const header = JSON.parse(utf8Decode(file.subarray(6, 6 + len))) as EnvelopeHeader;
    if (header.v !== 1) throw new Error('Unsupported file version');
    return header;
  } catch {
    throw new NotAnEnvelopeError();
  }
}

export function openEnvelope(file: Uint8Array, key: Uint8Array): { header: EnvelopeHeader; payload: Uint8Array } {
  const header = readEnvelopeHeader(file);
  const len = (file[4] << 8) | file[5];
  const headerBytes = file.subarray(6, 6 + len);
  const nonce = file.subarray(6 + len, 6 + len + NONCE_LEN);
  const sealed = file.subarray(6 + len + NONCE_LEN);
  try {
    const payload = xchacha20poly1305(key, nonce, headerBytes).decrypt(sealed);
    return { header, payload };
  } catch {
    throw new WrongPassphraseError();
  }
}

/** Convenience: encrypt a JSON value with a passphrase-derived key. */
export async function sealJson(
  value: unknown,
  meta: Omit<EnvelopeHeader, 'v' | 'kdf' | 'createdAt'> & { createdAt?: string },
  key: Uint8Array,
  kdf: KdfParams,
): Promise<Uint8Array> {
  const header: EnvelopeHeader = { v: 1, createdAt: meta.createdAt ?? new Date().toISOString(), kind: meta.kind, familyId: meta.familyId, from: meta.from, kdf };
  return sealEnvelope(header, utf8Encode(JSON.stringify(value)), key);
}

export function openJson<T>(file: Uint8Array, key: Uint8Array): { header: EnvelopeHeader; value: T } {
  const { header, payload } = openEnvelope(file, key);
  return { header, value: JSON.parse(utf8Decode(payload)) as T };
}

/** A fresh random salt for one-off passwords (e.g. a backup with its own password). */
export function randomKdf(): KdfParams {
  return { ...DEFAULT_KDF, salt: toHex(randomBytes(16)) };
}
