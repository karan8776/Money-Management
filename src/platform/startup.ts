import type { Store } from '@/db/store';
import { today } from '@/domain/dates';
import { postDueRecurring } from '@/repos/recurring';
import { DEVICE, familyId } from '@/repos/setup';
import { buildBackup, deviceName } from '@/sync/family-sync';

import { getFamilyKey } from './family-key';
import { timestampForFile, writePrivateFile } from './files';
import { rescheduleReminders } from './reminders';
import { scanSmsInbox } from './sms';

const WEEK = 7 * 24 * 3600 * 1000;

/** Housekeeping on every app start: post due recurring items, read new bank SMS, reminders, weekly auto-backup. */
export async function runStartupTasks(store: Store): Promise<{ posted: number }> {
  const posted = postDueRecurring(store, today());
  // Not awaited: reading the SMS inbox shouldn't hold the splash screen.
  scanSmsInbox(store).catch(() => undefined);
  await rescheduleReminders(store).catch(() => 0);
  await autoBackup(store).catch(() => undefined);
  return { posted };
}

async function autoBackup(store: Store) {
  const fam = familyId(store);
  if (!fam) return;
  const last = Number(store.getDevice('autoBackupAt') ?? 0);
  if (Date.now() - last < WEEK) return;
  const key = await getFamilyKey(fam);
  if (!key) return;
  const bytes = await buildBackup(store, { deviceName: deviceName(store), key });
  writePrivateFile('backups', `family-money-${timestampForFile()}.fmbackup`, bytes);
  store.setDevice('autoBackupAt', String(Date.now()));
}

export function daysSinceBackup(store: Store): number | null {
  const last = store.getDevice(DEVICE.lastBackupAt);
  if (!last) return null;
  return Math.floor((Date.now() - Number(last)) / (24 * 3600 * 1000));
}
