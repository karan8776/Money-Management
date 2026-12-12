import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Snackbar, Text, useTheme } from 'react-native-paper';

import { importTransactionsCsv, transactionsToCsv } from '@/backup/csv';
import { utf8Decode } from '@/lib/bytes';
import { pickFile, shareFile, timestampForFile } from '@/platform/files';
import { daysSinceBackup } from '@/platform/startup';
import { DEVICE } from '@/repos/setup';
import { buildBackup, deviceName, importFile } from '@/sync/family-sync';
import { Card, Icon, muted } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { useFamilyKey } from '@/ui/use-family-key';

export default function BackupScreen() {
  const store = useStore();
  const theme = useTheme();
  const days = useQuery(daysSinceBackup);
  const { withKey, dialog } = useFamilyKey();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const run = (name: string, fn: () => Promise<void>) => async () => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const backup = run('backup', () =>
    withKey(async (key) => {
      const bytes = await buildBackup(store, { deviceName: deviceName(store), key });
      await shareFile(`family-money-backup-${timestampForFile()}.fmbackup`, bytes, 'application/octet-stream', 'Save your backup');
      store.setDevice(DEVICE.lastBackupAt, String(Date.now()));
      setMessage('Backup created. Keep it somewhere other than this phone.');
    }),
  );

  const restore = run('restore', async () => {
    const file = await pickFile();
    if (!file) return;
    await withKey((key) => {
      const r = importFile(store, file.bytes, key);
      setMessage(`Restored ${r.rows} items from ${r.from}. Nothing on this phone was deleted.`);
    });
  });

  const exportCsv = run('csv', async () => {
    await shareFile(`family-money-transactions-${timestampForFile()}.csv`, transactionsToCsv(store), 'text/csv', 'Export transactions');
  });

  const importCsv = run('import', async () => {
    const file = await pickFile();
    if (!file) return;
    const r = importTransactionsCsv(store, utf8Decode(file.bytes));
    setMessage(
      `Imported ${r.imported}, skipped ${r.skippedDuplicates} duplicates${r.errors.length ? `, ${r.errors.length} rows had errors (first: line ${r.errors[0].line}: ${r.errors[0].message})` : ''}.`,
    );
  });

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Backup & export' }} />
      <ScrollView contentContainerStyle={styles.screen}>
        <Card style={{ gap: 12 }}>
          <View style={styles.row}>
            <Icon name="shield-check-outline" color={theme.colors.primary} size={28} />
            <View style={{ flex: 1 }}>
              <Text variant="titleMedium" style={{ fontWeight: '700' }}>
                Encrypted backup
              </Text>
              <Text variant="bodySmall" style={muted(theme)}>
                {days === null ? 'Never backed up' : `Last backup ${days === 0 ? 'today' : `${days} days ago`}`}
              </Text>
            </View>
          </View>
          <Text variant="bodyMedium" style={muted(theme)}>
            One file with everything, including private accounts, locked with your family passphrase. Save it to Google Drive, email
            it to yourself, or copy it to a computer. Do this at least once a month.
          </Text>
          <Button mode="contained" icon="cloud-upload-outline" onPress={backup} loading={busy === 'backup'} disabled={!!busy} contentStyle={styles.btn}>
            Save backup
          </Button>
          <Button mode="outlined" icon="backup-restore" onPress={restore} loading={busy === 'restore'} disabled={!!busy} contentStyle={styles.btn}>
            Restore from backup
          </Button>
          <Text variant="bodySmall" style={muted(theme)}>
            Restoring merges the backup into what is on this phone; it never deletes anything. The app also keeps a weekly automatic
            backup inside its own storage.
          </Text>
        </Card>

        <Card style={{ gap: 12 }}>
          <View style={styles.row}>
            <Icon name="file-delimited-outline" color={theme.colors.primary} size={28} />
            <Text variant="titleMedium" style={{ fontWeight: '700', flex: 1 }}>
              Spreadsheet (CSV)
            </Text>
          </View>
          <Text variant="bodyMedium" style={muted(theme)}>
            Export every transaction to open in Excel or Google Sheets. You can also import a CSV in the same format: same columns,
            dates as YYYY-MM-DD. Rows already in the app are skipped.
          </Text>
          <Button mode="outlined" icon="file-export-outline" onPress={exportCsv} loading={busy === 'csv'} disabled={!!busy} contentStyle={styles.btn}>
            Export CSV
          </Button>
          <Button mode="outlined" icon="file-import-outline" onPress={importCsv} loading={busy === 'import'} disabled={!!busy} contentStyle={styles.btn}>
            Import CSV
          </Button>
          <Button mode="text" icon="bank-transfer-in" onPress={() => router.push('/import/statement')} disabled={!!busy}>
            Import a bank statement instead
          </Button>
          <Text variant="bodySmall" style={muted(theme)}>
            Columns: Date, Type (expense / income / transfer), Amount, Category, Account, To account, Paid by, Merchant, Note, Shared.
          </Text>
        </Card>
      </ScrollView>
      {dialog}
      <Snackbar visible={!!message} onDismiss={() => setMessage(null)} duration={6000}>
        {message}
      </Snackbar>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  btn: { paddingVertical: 6 },
});
