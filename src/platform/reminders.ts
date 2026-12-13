import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import type { Store } from '@/db/store';
import { addDays, fromISODate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { upcomingPremiums } from '@/repos/insurance';
import { upcomingMaturities } from '@/repos/networth';
import { upcomingItems } from '@/repos/recurring';
import { taxNudge } from '@/repos/tax';
import { DEVICE } from '@/repos/setup';

/**
 * Local reminders for bills, SIPs and other recurring items. Everything is
 * scheduled on the phone; nothing is sent to any server.
 */

const CHANNEL = 'reminders';

export async function ensureReminderPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Bill & payment reminders',
      importance: AndroidImportance.DEFAULT,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const res = await Notifications.requestPermissionsAsync();
  return res.granted;
}

export function configureNotificationHandler(): void {
  if (Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

/** Replaces all scheduled reminders with the next 30 days of recurring items. */
export async function rescheduleReminders(store: Store): Promise<number> {
  if (Platform.OS === 'web') return 0;
  if (store.getDevice(DEVICE.remindersEnabled) === '0') {
    await Notifications.cancelAllScheduledNotificationsAsync();
    return 0;
  }
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return 0;
  await Notifications.cancelAllScheduledNotificationsAsync();
  const now = Date.now();
  let count = 0;
  for (const item of upcomingItems(store, today(), 30)) {
    if (item.overdue) continue;
    const remindOn = addDays(item.date, -Math.max(0, item.rule.remindDaysBefore));
    const when = fromISODate(remindOn);
    when.setHours(9, 0, 0, 0);
    if (when.getTime() <= now) continue;
    const verb = item.rule.kind === 'income' ? 'expected' : item.rule.autoPost ? 'will be recorded' : 'is due';
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${item.rule.name}: ${formatINR(item.rule.amount)}`,
        body: item.date === remindOn ? `${verb} today.` : `${verb} on ${item.date.slice(8)}/${item.date.slice(5, 7)}.`,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: CHANNEL },
    });
    count += 1;
    if (count >= 40) break;
  }
  // FDs, RDs, bonds... a week before they mature, so the money doesn't sit idle.
  for (const a of upcomingMaturities(store, today(), 30)) {
    const date = a.maturityDate!;
    const remindOn = addDays(date, -7) > today() ? addDays(date, -7) : date;
    const when = fromISODate(remindOn);
    when.setHours(9, 0, 0, 0);
    if (when.getTime() <= now) continue;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${a.name} matures ${remindOn === date ? 'today' : `on ${date.slice(8)}/${date.slice(5, 7)}`}`,
        body: 'Decide where the money goes next: renew, a goal, or your next SIP.',
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: CHANNEL },
    });
    count += 1;
  }
  // Insurance premiums and renewals, a week ahead: a missed health renewal can lose years of waiting periods.
  for (const { policy, date } of upcomingPremiums(store, today(), 30)) {
    const remindOn = addDays(date, -7) > today() ? addDays(date, -7) : date;
    const when = fromISODate(remindOn);
    when.setHours(9, 0, 0, 0);
    if (when.getTime() <= now) continue;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${policy.name}: premium due ${remindOn === date ? 'today' : `on ${date.slice(8)}/${date.slice(5, 7)}`}`,
        body: policy.premium ? `${formatINR(policy.premium)}. Pay on time so the cover doesn't lapse.` : "Renew on time so the cover doesn't lapse.",
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: CHANNEL },
    });
    count += 1;
  }
  // Tax: on 1 March, if investing or switching regime would still save something this year.
  const march = `${today().slice(0, 4)}-03-01`;
  if (march > today() && march <= addDays(today(), 30)) {
    const nudge = taxNudge(store, today());
    const when = fromISODate(march);
    when.setHours(9, 0, 0, 0);
    if (nudge && nudge.kind !== 'setup' && when.getTime() > now) {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: nudge.kind === 'invest' ? `Tax: invest ${formatINR(nudge.amount)} by 31 March` : 'Tax: check your regime before 31 March',
          body: `It saves ${nudge.name} about ${formatINR(nudge.saves)} this year. Open the Tax helper for details.`,
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: CHANNEL },
      });
      count += 1;
    }
  }
  return count;
}
