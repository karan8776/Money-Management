import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { importTransactionsCsv, transactionsToCsv } from '@/backup/csv';
import { utf8Decode } from '@/lib/bytes';
import { pickFile, shareFile, timestampForFile } from '@/platform/files';
import { daysSinceBackup } from '@/platform/startup';
import { DEVICE } from '@/repos/setup';
import { buildBackup, deviceName, importFile } from '@/sync/family-sync';
import { useQuery, useStore } from '@/ui/data';
import { Button, IconTile, ListGroup, ListRow } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { useToast } from '@/ui/toast';
import { layout, radius, space, type } from '@/ui/tokens';
import { useFamilyKey } from '@/ui/use-family-key';

export default function BackupScreen() {
  const store = useStore();
  const p = useTokens();
  const days = useQuery(daysSinceBackup);
  const { withKey, dialog } = useFamilyKey();
  const [busy, setBusy] = useState<string | null>(null);
  const { show, toast } = useToast({ duration: 6000 });

  const run = (name: string, fn: () => Promise<void>) => async () => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      show(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const backup = run('backup', () =>
    withKey(async (key) => {
      const bytes = await buildBackup(store, { deviceName: deviceName(store), key });
      await shareFile(`family-money-backup-${timestampForFile()}.fmbackup`, bytes, 'application/octet-stream', 'Save your backup');
      store.setDevice(DEVICE.lastBackupAt, String(Date.now()));
      show('Backup created. Keep it somewhere other than this phone.');
    }),
  );

  const restore = run('restore', async () => {
    const file = await pickFile();
    if (!file) return;
    await withKey((key) => {
      const r = importFile(store, file.bytes, key);
      show(`Restored ${r.rows} items from ${r.from}. Nothing on this phone was deleted.`);
    });
  });

  const exportCsv = run('csv', async () => {
    await shareFile(`family-money-transactions-${timestampForFile()}.csv`, transactionsToCsv(store), 'text/csv', 'Export transactions');
  });

  const importCsv = run('import', async () => {
    const file = await pickFile();
    if (!file) return;
    const r = importTransactionsCsv(store, utf8Decode(file.bytes));
    show(
      `Imported ${r.imported}, skipped ${r.skippedDuplicates} duplicates${r.errors.length ? `, ${r.errors.length} rows had errors (first: line ${r.errors[0].line}: ${r.errors[0].message})` : ''}.`,
    );
  });

  const stale = days === null || days > 30;
  const status = days === null ? 'Not backed up yet' : days === 0 ? 'Backed up today' : `Backed up ${days} ${days === 1 ? 'day' : 'days'} ago`;

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Backup & export' }} />
      <ScrollView contentContainerStyle={styles.screen}>
        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }]}>
          <View style={styles.head}>
            <IconTile icon={stale ? 'backup-restore' : 'cloud-check-outline'} size={48} tone={stale ? 'warning' : undefined} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.overline, { color: p.inkMuted }]}>ENCRYPTED BACKUP</Text>
              <Text style={[type.title, { color: stale ? p.warning : p.ink }]}>{status}</Text>
            </View>
          </View>
          <Text style={[type.body, { color: p.inkMuted }]}>
            One file with everything, including private accounts, locked with your family passphrase. Save it to Google Drive, email it to
            yourself, or copy it to a computer. Do this at least once a month.
          </Text>
          <View style={styles.actions}>
            <Button mode="contained" icon="cloud-upload-outline" onPress={backup} loading={busy === 'backup'} disabled={!!busy} style={styles.grow}>
              Save backup
            </Button>
            <Button mode="tonal" icon="backup-restore" onPress={restore} loading={busy === 'restore'} disabled={!!busy} style={styles.grow}>
              Restore
            </Button>
          </View>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>
            Restoring merges the backup into what is on this phone; it never deletes anything. The app also keeps a weekly automatic backup
            inside its own storage.
          </Text>
        </View>

        <ListGroup title="Spreadsheet (CSV)">
          <ListRow
            icon="file-export-outline"
            title="Export transactions"
            description="Every transaction, for Excel or Google Sheets"
            onPress={busy ? undefined : exportCsv}
          />
          <ListRow
            icon="file-import-outline"
            title="Import a CSV"
            description="Same columns, dates as YYYY-MM-DD; rows already here are skipped"
            onPress={busy ? undefined : importCsv}
          />
          <ListRow
            icon="bank-transfer-in"
            title="Import a bank statement"
            description="PDF, Excel or CSV straight from net banking"
            onPress={busy ? undefined : () => router.push('/import/statement')}
          />
        </ListGroup>
        <Text style={[type.bodySm, styles.note, { color: p.inkMuted }]}>
          CSV columns: Date, Type (expense / income / transfer), Amount, Category, Account, To account, Paid by, Merchant, Note, Shared.
        </Text>
      </ScrollView>
      {dialog}
      {toast}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 96, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: layout.cardPadding, gap: space.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  grow: { flexGrow: 1, alignSelf: 'auto' },
  note: { marginTop: -space.lg, marginHorizontal: space.xs },
});
