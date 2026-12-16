import { Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { pickFile, shareFile, timestampForFile } from '@/platform/files';
import { rescheduleReminders } from '@/platform/reminders';
import { buildSyncFile, deviceName, importFile, listPeers } from '@/sync/family-sync';
import { getFamilyKey } from '@/platform/family-key';
import { familyId } from '@/repos/setup';
import { Icon } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { Button, IconTile, ListGroup, ListRow } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { useToast } from '@/ui/toast';
import { layout, radius, space, type } from '@/ui/tokens';
import { useFamilyKey } from '@/ui/use-family-key';

export default function SyncScreen() {
  const store = useStore();
  const p = useTokens();
  const peers = useQuery(listPeers);
  const { withKey, dialog } = useFamilyKey();
  const [busy, setBusy] = useState<'send' | 'receive' | null>(null);
  const { show: setMessage, toast } = useToast();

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
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Family sync' }} />
      <ScrollView contentContainerStyle={styles.screen}>
        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }]}>
          <View style={styles.head}>
            <IconTile icon="sync" size={48} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.overline, { color: p.inkMuted }]}>BY ENCRYPTED FILE</Text>
              <Text style={[type.title, { color: p.ink }]}>Keep both phones in step</Text>
            </View>
          </View>
          <View style={{ gap: space.md }}>
            <Step n={1} text="Tap “Send sync file” and share it to your partner (WhatsApp, Nearby Share, Bluetooth or email)." />
            <Step n={2} text="On their phone: More → Family sync → “Receive sync file”, then pick the file." />
            <Step n={3} text="They send one back the same way. Each file carries only what's new, and edits merge without duplicates." />
          </View>
          <View style={styles.actions}>
            <Button mode="contained" icon="share-variant" loading={busy === 'send'} disabled={!!busy} onPress={send} style={styles.grow}>
              Send sync file
            </Button>
            <Button mode="tonal" icon="file-download-outline" loading={busy === 'receive'} disabled={!!busy} onPress={receive} style={styles.grow}>
              Receive
            </Button>
          </View>
          <View style={styles.lockNote}>
            <Icon name="lock-outline" size={16} color={p.inkMuted} />
            <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>
              Files are encrypted with your family passphrase; anyone else who gets one sees nothing readable. Private accounts stay on this phone.
            </Text>
          </View>
        </View>

        <ListGroup title="Phones in this family">
          <ListRow icon="cellphone" title={deviceName(store)} description="This phone" />
          {peers.map((x) => (
            <ListRow
              key={x.node}
              icon="cellphone-arrow-down"
              title={x.name}
              description={
                [
                  x.lastReceivedAt ? `Received ${new Date(x.lastReceivedAt).toLocaleString()}` : null,
                  x.lastSentAt ? `Sent ${new Date(x.lastSentAt).toLocaleString()}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Joined'
              }
            />
          ))}
          {peers.length === 0 ? (
            <ListRow
              icon="account-plus-outline"
              title="No partner phone yet"
              description="Send them a sync file; after they join, they appear here"
            />
          ) : null}
        </ListGroup>
        <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center', marginTop: -space.md }]}>
          Coming next: one-tap sync over home Wi-Fi using the same encrypted format.
        </Text>
      </ScrollView>
      {dialog}
      {toast}
    </View>
  );
}

function Step({ n, text }: { n: number; text: string }) {
  const p = useTokens();
  return (
    <View style={styles.step}>
      <View style={[styles.badge, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
        <Text style={[type.label, { color: p.ink }]}>{n}</Text>
      </View>
      <Text style={[type.body, { color: p.ink, flex: 1 }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 96, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: layout.cardPadding, gap: space.xl },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  badge: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  grow: { flexGrow: 1, alignSelf: 'auto' },
  lockNote: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
});
