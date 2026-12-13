import { cbc } from '@noble/ciphers/aes.js';
import { md5 } from '@noble/hashes/legacy.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';

import { utf8Encode } from '@/lib/bytes';

import { isBytes, isDict, isName, type PdfDict } from './objects';

/**
 * The PDF standard security handler: RC4 (40 to 128 bit) and AES (128 and 256 bit), for files opened
 * with the user password or the owner password. Banks lock e-statements this way (often with the
 * customer ID or date of birth), and many unlocked PDFs are still encrypted with an empty password.
 */

const PAD = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e,
  0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

type Method = 'rc4' | 'aes' | 'none';

export class PasswordError extends Error {
  constructor(readonly wrongPassword: boolean) {
    super(wrongPassword ? 'That password did not open the PDF.' : 'This PDF is locked with a password.');
  }
}

export class UnsupportedEncryptionError extends Error {}

export class Decryptor {
  private constructor(
    private readonly key: Uint8Array,
    private readonly revision: number,
    private readonly stmMethod: Method,
    private readonly strMethod: Method,
  ) {}

  /**
   * Opens the encryption dictionary with a password (tried as the user password, then as the owner password).
   * Throws PasswordError when it does not open.
   */
  static open(enc: PdfDict, fileId: Uint8Array, password: string | undefined): Decryptor {
    const filter = enc.get('Filter');
    if (filter !== undefined && !isName(filter, 'Standard')) throw new UnsupportedEncryptionError('This PDF uses a kind of protection that can’t be opened here.');
    const v = Number(enc.get('V') ?? 0);
    const r = Number(enc.get('R') ?? 2);
    const o = bytesOf(enc.get('O'));
    const u = bytesOf(enc.get('U'));
    const p = Number(enc.get('P') ?? 0) | 0;
    const encryptMetadata = enc.get('EncryptMetadata') !== false;

    let stm: Method = 'rc4';
    let str: Method = 'rc4';
    let length = Number(enc.get('Length') ?? 40);
    if (v >= 4) {
      const cf = enc.get('CF');
      const method = (name: unknown): Method => {
        if (!isName(name) || name.name === 'Identity') return 'none';
        const f = isDict(cf) ? cf.get(name.name) : undefined;
        const cfm = isDict(f) ? f.get('CFM') : undefined;
        if (isDict(f) && f.get('Length') !== undefined && v === 4) length = Number(f.get('Length')) * (Number(f.get('Length')) <= 32 ? 8 : 1);
        return isName(cfm, 'AESV2') || isName(cfm, 'AESV3') ? 'aes' : isName(cfm, 'None') ? 'none' : 'rc4';
      };
      stm = method(enc.get('StmF'));
      str = method(enc.get('StrF'));
      if (v === 4 && (stm === 'aes' || str === 'aes')) length = 128;
    }
    if (length < 40 || length > 128 || length % 8) length = 128;

    const candidates = password ? [password] : [''];
    if (r >= 5) {
      const oe = bytesOf(enc.get('OE'));
      const ue = bytesOf(enc.get('UE'));
      for (const pw of candidates) {
        const key = r6Key(pw, r, o, u, oe, ue);
        if (key) return new Decryptor(key, r, stm, str);
      }
    } else {
      const n = r === 2 ? 5 : length / 8;
      for (const pw of candidates) {
        const asUser = latin1Bytes(pw);
        let key = userKey(asUser, r, n, o, p, fileId, encryptMetadata);
        if (checkUser(key, r, u, fileId)) return new Decryptor(key, r, stm, str);
        // Owner password: it decrypts O back to the user password.
        const user = ownerToUser(asUser, r, n, o);
        key = userKey(user, r, n, o, p, fileId, encryptMetadata);
        if (checkUser(key, r, u, fileId)) return new Decryptor(key, r, stm, str);
      }
    }
    throw new PasswordError(!!password);
  }

  decryptString(data: Uint8Array, num: number, gen: number): Uint8Array {
    return this.decrypt(data, num, gen, this.strMethod);
  }

  decryptStream(data: Uint8Array, num: number, gen: number): Uint8Array {
    return this.decrypt(data, num, gen, this.stmMethod);
  }

  private decrypt(data: Uint8Array, num: number, gen: number, method: Method): Uint8Array {
    if (method === 'none' || !data.length) return data;
    let key = this.key;
    if (this.revision < 5) {
      const extra = method === 'aes' ? [0x73, 0x41, 0x6c, 0x54] : [];
      const seed = Uint8Array.from([...this.key, num & 0xff, (num >> 8) & 0xff, (num >> 16) & 0xff, gen & 0xff, (gen >> 8) & 0xff, ...extra]);
      key = md5(seed).subarray(0, Math.min(this.key.length + 5, 16));
    }
    return method === 'aes' ? aesDecrypt(key, data) : rc4(key, data);
  }
}

function bytesOf(v: unknown): Uint8Array {
  return isBytes(v) ? v : new Uint8Array(0);
}

function latin1Bytes(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    out.push(c < 256 ? c : 0x3f);
  }
  return Uint8Array.from(out.slice(0, 32));
}

function padded(pw: Uint8Array): Uint8Array {
  const out = new Uint8Array(32);
  out.set(pw.subarray(0, 32));
  out.set(PAD.subarray(0, 32 - Math.min(32, pw.length)), Math.min(32, pw.length));
  return out;
}

function concat(...parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Algorithm 2: the file key from a user password. */
function userKey(pw: Uint8Array, r: number, n: number, o: Uint8Array, p: number, id: Uint8Array, encryptMetadata: boolean): Uint8Array {
  const pBytes = [p & 0xff, (p >> 8) & 0xff, (p >> 16) & 0xff, (p >>> 24) & 0xff];
  let h = md5(concat(padded(pw), o.subarray(0, 32), pBytes, id, r >= 4 && !encryptMetadata ? [0xff, 0xff, 0xff, 0xff] : []));
  if (r >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, n));
  return h.subarray(0, n);
}

/** Algorithms 4 and 5: does this key produce the U entry? */
function checkUser(key: Uint8Array, r: number, u: Uint8Array, id: Uint8Array): boolean {
  if (r === 2) return equal(rc4(key, PAD), u.subarray(0, 32));
  let x = rc4(key, md5(concat(PAD, id)));
  for (let i = 1; i <= 19; i++) x = rc4(key.map((b) => b ^ i), x);
  return equal(x.subarray(0, 16), u.subarray(0, 16));
}

/** Algorithm 7 in reverse: the user password hidden in O, using the owner password. */
function ownerToUser(ownerPw: Uint8Array, r: number, n: number, o: Uint8Array): Uint8Array {
  let h = md5(padded(ownerPw));
  if (r >= 3) for (let i = 0; i < 50; i++) h = md5(h);
  const key = h.subarray(0, n);
  let x = o.subarray(0, 32);
  if (r === 2) return rc4(key, x);
  for (let i = 19; i >= 0; i--) x = rc4(key.map((b) => b ^ i), x);
  return x;
}

/** AES-256 (revisions 5 and 6): the file key, or null when the password is wrong. */
function r6Key(password: string, r: number, o: Uint8Array, u: Uint8Array, oe: Uint8Array, ue: Uint8Array): Uint8Array | null {
  let normalized = password;
  try {
    normalized = password.normalize('NFKC');
  } catch {
    // engines without Unicode normalization: passwords are nearly always plain ASCII anyway
  }
  const pw = utf8Encode(normalized).subarray(0, 127);
  const hash = (salt: Uint8Array, extra: Uint8Array) => (r === 5 ? sha256(concat(pw, salt, extra)) : hardenedHash(pw, salt, extra));
  const u48 = u.subarray(0, 48);
  if (equal(hash(o.subarray(32, 40), u48), o.subarray(0, 32))) {
    return aes256NoIv(hash(o.subarray(40, 48), u48), oe);
  }
  const none = new Uint8Array(0);
  if (equal(hash(u.subarray(32, 40), none), u.subarray(0, 32))) {
    return aes256NoIv(hash(u.subarray(40, 48), none), ue);
  }
  return null;
}

/** Algorithm 2.B (revision 6). */
function hardenedHash(pw: Uint8Array, salt: Uint8Array, udata: Uint8Array): Uint8Array {
  let k: Uint8Array = sha256(concat(pw, salt, udata));
  for (let i = 0; ; i++) {
    const unit = concat(pw, k, udata);
    const k1 = new Uint8Array(unit.length * 64);
    for (let j = 0; j < 64; j++) k1.set(unit, j * unit.length);
    const e = cbc(k.subarray(0, 16), k.subarray(16, 32), { disablePadding: true }).encrypt(k1);
    let sum = 0;
    for (let j = 0; j < 16; j++) sum += e[j];
    const mod = sum % 3;
    k = mod === 0 ? sha256(e) : mod === 1 ? sha384(e) : sha512(e);
    if (i >= 63 && e[e.length - 1] <= i - 31) break;
  }
  return k.subarray(0, 32);
}

function aes256NoIv(key: Uint8Array, data: Uint8Array): Uint8Array | null {
  if (data.length < 32) return null;
  return cbc(key, new Uint8Array(16), { disablePadding: true }).decrypt(data.subarray(0, 32));
}

/** AES-CBC with the IV in the first 16 bytes; tolerant of bad padding. */
function aesDecrypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  if (data.length < 32) return new Uint8Array(0);
  const body = data.subarray(16, 16 + Math.floor((data.length - 16) / 16) * 16);
  const out = cbc(key, data.subarray(0, 16), { disablePadding: true }).decrypt(body);
  const pad = out[out.length - 1];
  if (pad >= 1 && pad <= 16 && out.length >= pad && out.subarray(out.length - pad).every((b) => b === pad)) return out.subarray(0, out.length - pad);
  return out;
}

export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length || !a.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
