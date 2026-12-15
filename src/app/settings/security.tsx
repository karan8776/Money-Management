import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { canUseDeviceLock, unlock } from '@/platform/lock';
import { ensureReminderPermission, rescheduleReminders } from '@/platform/reminders';
import { DEVICE } from '@/repos/setup';
import { useQuery, useStore } from '@/ui/data';
import { IconTile, ListGroup, ListRow, Toggle } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { layout, radius, space, type } from '@/ui/tokens';

const PROTECTIONS: { icon: string; title: string; body: string }[] = [
  { icon: 'database-lock-outline', title: 'Encrypted on this phone', body: 'SQLCipher with a 256-bit key held in the Android Keystore.' },
  {
    icon: 'file-lock-outline',
    title: 'Encrypted files',
    body: 'Sync files and backups are locked with your family passphrase (scrypt + XChaCha20-Poly1305).',
  },
  { icon: 'cloud-off-outline', title: 'Nothing uploaded', body: 'No servers, accounts, ads or analytics. The app never uploads anything by itself.' },
];

export default function SecurityScreen() {
  const store = useStore();
  const p = useTokens();
  const lockOn = useQuery((s) => s.getDevice(DEVICE.lockEnabled) === '1');
  const hide = useQuery((s) => s.getDevice(DEVICE.hideAmounts) === '1');
  const reminders = useQuery((s) => s.getDevice(DEVICE.remindersEnabled) !== '0');
  const [lockAvailable, setLockAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    canUseDeviceLock().then(setLockAvailable);
  }, []);

  async function toggleLock(on: boolean) {
    // Confirm with the fingerprint/PIN before changing.
    if (await unlock()) store.setDevice(DEVICE.lockEnabled, on ? '1' : '0');
  }

  async function toggleReminders(on: boolean) {
    store.setDevice(DEVICE.remindersEnabled, on ? '1' : '0');
    if (on) await ensureReminderPermission();
    await rescheduleReminders(store);
  }

  const lockHint =
    lockAvailable === false
      ? Platform.OS === 'web'
        ? 'Not available in the web preview'
        : 'Set up a screen lock in Android settings first'
      : 'Fingerprint, face or phone PIN when opening the app';

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Security & privacy' }} />

      <ListGroup title="On this phone">
        <ListRow
          icon="fingerprint"
          title="App lock"
          description={lockHint}
          right={<Toggle value={lockOn} disabled={!lockAvailable} onValueChange={toggleLock} accessibilityLabel="App lock" />}
        />
        <ListRow
          icon="eye-off-outline"
          title="Hide amounts"
          description="Show ₹ •••• instead of numbers (also the eye on Home)"
          right={<Toggle value={hide} onValueChange={(v) => store.setDevice(DEVICE.hideAmounts, v ? '1' : '0')} accessibilityLabel="Hide amounts" />}
        />
        <ListRow
          icon="bell-ring-outline"
          title="Bill & SIP reminders"
          description="Notifications before bills, premiums and maturities"
          right={<Toggle value={reminders} onValueChange={toggleReminders} accessibilityLabel="Bill and SIP reminders" />}
        />
      </ListGroup>

      <View style={{ gap: space.md }}>
        <Text style={[type.overline, styles.groupTitle, { color: p.inkMuted }]} accessibilityRole="header">
          HOW YOUR DATA IS PROTECTED
        </Text>
        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }]}>
          {PROTECTIONS.map((x) => (
            <View key={x.icon} style={styles.protect}>
              <IconTile icon={x.icon} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]}>{x.title}</Text>
                <Text style={[type.bodySm, { color: p.inkMuted }]}>{x.body}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  groupTitle: { marginLeft: 4 },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: layout.cardPadding, gap: space.xl },
  protect: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
});
