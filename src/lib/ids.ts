import { toHex, randomBytes } from './bytes';

/**
 * Time-ordered unique ids (UUID v7 layout): 48-bit milliseconds + 74 random bits.
 * Sorting ids roughly sorts by creation time.
 */
export function newId(now: number = Date.now()): string {
  const rand = randomBytes(10);
  const ts = now.toString(16).padStart(12, '0');
  const r = toHex(rand);
  const variant = ((parseInt(r.slice(3, 4), 16) & 0x3) | 0x8).toString(16);
  return `${ts.slice(0, 8)}-${ts.slice(8, 12)}-7${r.slice(0, 3)}-${variant}${r.slice(4, 7)}-${r.slice(7, 19)}`;
}

/** Short random device/node id, 16 hex characters. */
export function newNodeId(): string {
  return toHex(randomBytes(8));
}
