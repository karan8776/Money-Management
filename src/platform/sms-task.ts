import '@/lib/polyfills';

import { AppRegistry, Platform } from 'react-native';

import { openStore } from '@/db/client';
import type { RawSms } from '@/repos/sms-inbox';

import { captureInBackground, notifyCaptureFailed } from './sms';

/**
 * The background task that saves a bank SMS arriving while the app is closed (Android).
 * The native receiver (modules/sms-inbox, SmsTaskService) starts it with the message;
 * React Native runs it without any screen. It has to be registered before the app's
 * screens load, so the app's entry point (index.ts) imports this file first.
 */
export const SMS_TASK = 'FamilyMoneySmsCapture';

if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask(SMS_TASK, () => async (data: RawSms) => {
    const sms: RawSms = { sender: String(data?.sender ?? ''), body: String(data?.body ?? ''), receivedAt: Number(data?.receivedAt) };
    try {
      const store = await openStore();
      await captureInBackground(store, sms);
    } catch {
      notifyCaptureFailed(sms);
    }
  });
}
