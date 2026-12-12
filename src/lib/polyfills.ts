import * as ExpoCrypto from 'expo-crypto';

/**
 * Hermes has no Web Crypto. The sync/backup encryption and id generator need
 * crypto.getRandomValues, which expo-crypto provides from the OS's secure RNG.
 */
const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (!g.crypto) g.crypto = {};
if (typeof g.crypto.getRandomValues !== 'function') {
  g.crypto.getRandomValues = ExpoCrypto.getRandomValues;
}
