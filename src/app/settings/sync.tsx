import { Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, List, Snackbar, Text, useTheme } from 'react-native-paper';

import { pickFile, shareFile, timestampForFile } from '@/platform/files';
import { rescheduleReminders } from '@/platform/reminders';
import { buildSyncFile, deviceName, importFile, listPeers } from '@/sync/family-sync';
import { getFamilyKey } from '@/platform/family-key';
import { familyId } from '@/repos/setup';
import { Card, Icon, muted, SectionTitle } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { useFamilyKey } from '@/ui/use-family-key';

export default function SyncScreen() {
  const store = useStore();
  const theme = useTheme();
  const peers = useQuery(listPeers);
  const { withKey, dialog } = useFamilyKey();
  const [busy, setBusy] = useState<'send' | 'receive' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function send() {
    setBusy('send');
    try {
      await withKey(async (key) => {
        const { bytes, changeCount } = await buildSyncFile(store, { deviceName: deviceName(store), key });
        await shareFile(`family-money-${timestampForFile()}.fmsync`, bytes, 'application/octet-stream', 'Send to your partner');
        setMessage(changeCount ? `Sync file ready with ${changeCount} changes.` : 'Nothing new since the last file, but sent anyway.');
      });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function receive() {
    setBusy('receive');
    try {
      const file = await pickFile();
      if (!file) return;
      const fam = familyId(store);
      const key = fam ? await getFamilyKey(fam) : null;
      const run = (k: Uint8Array) => {
        const r = importFile(store, file.bytes, k);
        rescheduleReminders(store).catch(() => undefined);
        setMessage(r.applied ? `Merged ${r.applied} changes (${r.rows} items) from ${r.from}.` : `Already up to date with ${r.from}.`);
      };
      if (key) run(key);
      else await withKey(run);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Family sync' }} />
      <ScrollView contentContainerStyle={styles.screen}>
        <Card style={{ gap: 12 }}>
          <View style={styles.row}>
            <Icon name="sync" color={theme.colors.primary} size={28} />
            <Text variant="titleMedium" style={{ fontWeight: '700', flex: 1 }}>
              Keep both phones in step
            </Text>
          </View>
          <Step n={1} text="Tap “Send sync file” and share it to your partner (WhatsApp, Nearby Share, Bluetooth or email)." />
          <Step n={2} text="On their phone: More → Family sync → “Receive sync file”, then pick the file." />
          <Step n={3} text="They send one back the same way. Each file carries only what's new, and edits merge without duplicates." />
          <Text variant="bodySmall" style={muted(theme)}>
            Files are encrypted with your family passphrase; anyone else who gets the file sees nothing readable. Private accounts
            stay on this phone.
          </Text>
          <Button mode="contained" icon="share-variant" loading={busy === 'send'} disabled={!!busy} onPress={send} contentStyle={styles.btn}>
            Send sync file
          </Button>
          <Button mode="outlined" icon="file-download-outline" loading={busy === 'receive'} disabled={!!busy} onPress={receive} contentStyle={styles.btn}>
            Receive sync file
          </Button>
        </Card>

        <SectionTitle title="Phones in this family" />
        <Card padded={false}>
          <List.Item title={`${deviceName(store)} (this phone)`} left={(p) => <List.Icon {...p} icon="cellphone" />} />
          {peers.map((p) => (
            <List.Item
              key={p.node}
              title={p.name}
              description={[
                p.lastReceivedAt ? `Received ${new Date(p.lastReceivedAt).toLocaleString()}` : null,
                p.lastSentAt ? `Sent ${new Date(p.lastSentAt).toLocaleString()}` : null,
              ]
                .filter(Boolean)
                .join('\n')}
              left={(pp) => <List.Icon {...pp} icon="cellphone-arrow-down" />}
            />
          ))}
          {peers.length === 0 ? (
            <Text variant="bodySmall" style={[muted(theme), { padding: 16 }]}>
              No partner phone yet. Send a sync file to your partner; after they join, they appear here.
            </Text>
          ) : null}
        </Card>

        <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center' }]}>
          Coming next: one-tap sync over home Wi-Fi using the same encrypted format.
        </Text>
      </ScrollView>
      {dialog}
      <Snackbar visible={!!message} onDismiss={() => setMessage(null)} duration={5000}>
        {message}
      </Snackbar>
    </View>
  );
}

function Step({ n, text }: { n: number; text: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { alignItems: 'flex-start' }]}>
      <View style={[styles.badge, { backgroundColor: theme.colors.primaryContainer }]}>
        <Text variant="labelLarge" style={{ color: theme.colors.primary }}>
          {n}
        </Text>
      </View>
      <Text variant="bodyMedium" style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  badge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  btn: { paddingVertical: 6 },
});
