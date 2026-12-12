import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';

/** Fingerprint / face / device PIN unlock. Always succeeds on the web preview. */
export async function canUseDeviceLock(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  return level !== LocalAuthentication.SecurityLevel.NONE;
}

export async function unlock(): Promise<boolean> {
  if (Platform.OS === 'web') return true;
  const res = await LocalAuthentication.authenticateAsync({
    promptMessage: 'Unlock Family Money',
    cancelLabel: 'Cancel',
    disableDeviceFallback: false,
  });
  return res.success;
}
