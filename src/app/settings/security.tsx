import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet } from 'react-native';
import { HelperText, List, Switch, Text, useTheme } from 'react-native-paper';

import { canUseDeviceLock, unlock } from '@/platform/lock';
import { ensureReminderPermission, rescheduleReminders } from '@/platform/reminders';
import { DEVICE } from '@/repos/setup';
import { Card, muted } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';

export default function SecurityScreen() {
  const store = useStore();
  const theme = useTheme();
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

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Security & privacy' }} />
      <Card padded={false}>
        <List.Item
          title="App lock"
          description="Fingerprint, face or phone PIN when opening the app"
          left={(p) => <List.Icon {...p} icon="fingerprint" />}
          right={() => <Switch value={lockOn} disabled={!lockAvailable} onValueChange={toggleLock} />}
        />
        {lockAvailable === false ? (
          <HelperText type="info" style={{ paddingHorizontal: 16 }}>
            {Platform.OS === 'web' ? 'Not available in the web preview.' : 'Set up a screen lock in Android settings first.'}
          </HelperText>
        ) : null}
        <List.Item
          title="Hide amounts"
          description="Show ₹ •••• instead of numbers (also the eye icon on Home)"
          left={(p) => <List.Icon {...p} icon="eye-off-outline" />}
          right={() => <Switch value={hide} onValueChange={(v) => store.setDevice(DEVICE.hideAmounts, v ? '1' : '0')} />}
        />
        <List.Item
          title="Bill & SIP reminders"
          description="Local notifications before recurring items are due"
          left={(p) => <List.Icon {...p} icon="calendar-sync-outline" />}
          right={() => <Switch value={reminders} onValueChange={toggleReminders} />}
        />
      </Card>

      <Card style={{ gap: 8 }}>
        <Text variant="titleSmall" style={{ fontWeight: '700' }}>
          How your data is protected
        </Text>
        <Text variant="bodyMedium" style={muted(theme)}>
          • The database on this phone is encrypted (SQLCipher, 256-bit key held in the Android Keystore).{'\n'}• Sync files and backups
          are encrypted with a key derived from your family passphrase (scrypt + XChaCha20-Poly1305).{'\n'}• The app has no servers,
          accounts, ads or analytics. It never uploads anything by itself.
        </Text>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
});
