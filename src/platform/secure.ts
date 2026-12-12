import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Secrets (database key, family key) live in the Android Keystore / iOS Keychain.
 * The web build is a development preview only and falls back to localStorage.
 */
const web = Platform.OS === 'web';

export async function getSecret(key: string): Promise<string | null> {
  if (web) return globalThis.localStorage?.getItem(`secret:${key}`) ?? null;
  return SecureStore.getItemAsync(key);
}

export async function setSecret(key: string, value: string): Promise<void> {
  if (web) {
    globalThis.localStorage?.setItem(`secret:${key}`, value);
    return;
  }
  await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

export async function deleteSecret(key: string): Promise<void> {
  if (web) {
    globalThis.localStorage?.removeItem(`secret:${key}`);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

export const SECRET = {
  dbKey: 'fmm.db-key',
  familyKey: 'fmm.family-key',
} as const;
