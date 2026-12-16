import { requireOptionalNativeModule, type EventSubscription, type NativeModule } from 'expo';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import { AppState, PermissionsAndroid, Platform } from 'react-native';

import type { Store } from '@/db/store';
import { DEVICE, isOnboarded } from '@/repos/setup';
import {
  captureSettings,
  describeAdded,
  disableCapture,
  enableCapture,
  ingestMessages,
  isCaptureOn,
  rewindScan,
  scannedTo,
  SMS_DEVICE,
  type Backfill,
  type IngestResult,
  type RawSms,
} from '@/repos/sms-inbox';

/**
 * Bank SMS auto-capture on Android, through the local `sms-inbox` module
 * (modules/sms-inbox). Messages are read and parsed on the phone; nothing is sent anywhere.
 * Not available on iPhone (iOS doesn't let apps read SMS), on the web, or in Expo Go.
 */

interface ReadResult {
  messages: RawSms[];
  /** Where the next read starts (ms). */
  readTo: number;
  done: boolean;
  permission: boolean;
}

declare class SmsInboxModule extends NativeModule<{ onMessage: (sms: RawSms) => void }> {
  readInbox(after: number, limit: number): Promise<ReadResult>;
  configure(enabled: boolean, notify: boolean, hideText: boolean, link: string): void;
  /** Not in builds before background saving. */
  setAutoAdd?(autoAdd: boolean): void;
  notifyCaptured?(added: number, review: number, text: string): void;
  clearNotifications(): void;
}

const native = Platform.OS === 'android' ? requireOptionalNativeModule<SmsInboxModule>('SmsInbox') : null;

const PAGE = 500;

export function smsCaptureAvailable(): boolean {
  return !!native;
}

export async function hasSmsPermission(): Promise<boolean> {
  if (!native) return false;
  const [read, receive] = await Promise.all([
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS),
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS),
  ]);
  return read && receive;
}

/** 'blocked' = the user chose "Don't allow" before: only Android settings can change it now. */
export async function requestSmsPermission(): Promise<'granted' | 'denied' | 'blocked'> {
  if (!native) return 'denied';
  const res = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.READ_SMS, PermissionsAndroid.PERMISSIONS.RECEIVE_SMS]);
  const values = Object.values(res);
  if (values.every((v) => v === PermissionsAndroid.RESULTS.GRANTED)) return 'granted';
  return values.some((v) => v === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? 'blocked' : 'denied';
}

/** Tells the native receiver what to do while the app is closed. */
export function syncNativeSettings(store: Store): void {
  if (!native) return;
  const s = captureSettings(store);
  try {
    native.configure(s.enabled, s.notify, store.getDevice(DEVICE.hideAmounts) === '1', Linking.createURL('/sms'));
    native.setAutoAdd?.(s.autoAdd);
  } catch {
    // An older build without the module's latest functions: the app still reads the inbox when opened.
  }
}

/** Turns auto-capture on after asking for SMS access (and notifications, when wanted). */
export async function turnOnCapture(
  store: Store,
  opts: { backfill: Backfill; autoAdd: boolean; notify: boolean },
): Promise<'on' | 'denied' | 'blocked'> {
  const perm = await requestSmsPermission();
  if (perm !== 'granted') return perm;
  enableCapture(store, opts);
  if (opts.notify) await Notifications.requestPermissionsAsync().catch(() => undefined);
  syncNativeSettings(store);
  await scanSmsInbox(store);
  return 'on';
}

export function turnOffCapture(store: Store): void {
  disableCapture(store);
  syncNativeSettings(store);
}

/** How many bank messages were kept and added (without the details of each). */
export type CaptureCounts = Pick<IngestResult, 'kept' | 'autoAdded'>;

export interface ScanResult extends CaptureCounts {
  /** Bank messages looked at. */
  read: number;
}

let running: Promise<ScanResult> | null = null;

/** Reads bank messages that arrived since the last read. One read at a time. */
export function scanSmsInbox(store: Store): Promise<ScanResult> {
  running ??= scan(store).finally(() => {
    running = null;
  });
  return running;
}

async function scan(store: Store): Promise<ScanResult> {
  const total: ScanResult = { read: 0, kept: 0, autoAdded: 0 };
  if (!native || !isCaptureOn(store) || !isOnboarded(store)) return total;
  if (!(await hasSmsPermission())) return total;
  syncNativeSettings(store);
  let after = scannedTo(store);
  // At most 50 pages (25,000 bank messages) per read.
  for (let page = 0; page < 50; page++) {
    const r = await native.readInbox(after, PAGE);
    if (!r.permission) break;
    const res = ingestMessages(store, r.messages);
    total.read += r.messages.length;
    total.kept += res.kept;
    total.autoAdded += res.autoAdded;
    if (r.readTo <= after) break;
    after = r.readTo;
    store.setDevice(SMS_DEVICE.scannedTo, String(after));
    if (r.done) break;
  }
  store.setDevice(SMS_DEVICE.lastScanAt, String(Date.now()));
  native.clearNotifications();
  return total;
}

/**
 * Hard refresh: reads the inbox again from `backfill` ago (asking for SMS access again if
 * it was taken away). Waits for a read already running, so it can't move the start back on.
 */
export async function resyncSmsInbox(store: Store, backfill: Exclude<Backfill, 'none'>): Promise<ScanResult | 'denied' | 'blocked'> {
  if (!native) return 'denied';
  if (!(await hasSmsPermission())) {
    const perm = await requestSmsPermission();
    if (perm !== 'granted') return perm;
  }
  while (running) await running.catch(() => undefined);
  rewindScan(store, backfill);
  return scanSmsInbox(store);
}

/**
 * A bank SMS that arrived while the app was closed, handed over by the native receiver
 * (src/platform/sms-task.ts): saved, then an "added" (or "to review") notification.
 */
export async function captureInBackground(store: Store, sms: RawSms): Promise<IngestResult> {
  if (!native || !isCaptureOn(store) || !isOnboarded(store)) return { kept: 0, autoAdded: 0, added: [] };
  const r = ingestMessages(store, [sms]);
  const review = r.kept - r.autoAdded;
  if (r.kept) {
    const last = r.added[r.added.length - 1];
    const text = last ? describeAdded(store, last) : sms.body;
    try {
      native.notifyCaptured?.(r.autoAdded, review, text);
    } catch {
      // Saved all the same; the app shows it when opened.
    }
  }
  return r;
}

/** The background task couldn't save the message: the "tap to review" notification instead, and the app reads it when opened. */
export function notifyCaptureFailed(sms: RawSms): void {
  try {
    native?.notifyCaptured?.(0, 1, sms.body);
  } catch {
    // Nothing more to do: the next inbox read picks the message up.
  }
}

/**
 * While the app runs: bank messages as they arrive, and a read of the inbox each time
 * the app comes back to the front. `onCaptured` hears about new ones.
 */
export function startSmsWatcher(store: Store, onCaptured: (r: CaptureCounts) => void): () => void {
  if (!native) return () => undefined;
  const report = (r: CaptureCounts) => {
    if (r.kept) onCaptured(r);
  };
  const subs: (EventSubscription | { remove: () => void })[] = [
    native.addListener('onMessage', (sms) => {
      if (!isCaptureOn(store) || !isOnboarded(store)) return;
      try {
        report(ingestMessages(store, [sms]));
      } catch {
        // Picked up again by the next inbox read.
      }
    }),
    AppState.addEventListener('change', (state) => {
      if (state === 'active') scanSmsInbox(store).then(report, () => undefined);
      // "Hide amounts" may have changed: the notification follows it while the app is closed.
      else if (state === 'background') syncNativeSettings(store);
    }),
  ];
  return () => subs.forEach((s) => s.remove());
}
