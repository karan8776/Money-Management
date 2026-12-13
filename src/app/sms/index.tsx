import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Dialog, HelperText, List, Portal, RadioButton, SegmentedButtons, Snackbar, Switch, Text, useTheme } from 'react-native-paper';

import { formatDate } from '@/domain/dates';
import {
  hasSmsPermission,
  requestSmsPermission,
  resyncSmsInbox,
  scanSmsInbox,
  type ScanResult,
  smsCaptureAvailable,
  syncNativeSettings,
  turnOffCapture,
  turnOnCapture,
} from '@/platform/sms';
import { listAccounts, listCategories } from '@/repos/setup';
import { applyAiPicks, withAccount, type CaptureItem } from '@/repos/sms-capture';
import { captureSettings, inboxPreview, recentAutoAdded, resolveReview, SMS_DEVICE, type Backfill } from '@/repos/sms-inbox';
import { AiFixCard } from '@/ui/ai-review';
import { CaptureEditDialog, CaptureItemRow } from '@/ui/capture-review';
import { Card, CategoryAvatar, Icon, Money, muted } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';

/**
 * Bank SMS auto-capture (Android): turn it on, review messages that weren't sure enough
 * to add by themselves, and see what was added automatically.
 */
export default function BankSmsScreen() {
  const theme = useTheme();
  const settings = useQuery(captureSettings);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Bank SMS' }} />
      {!smsCaptureAvailable() ? <Unavailable /> : settings.enabled ? <Inbox /> : <Setup />}
    </View>
  );
}

function Unavailable() {
  const theme = useTheme();
  const ios = Platform.OS === 'ios';
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Card style={{ gap: 8 }}>
        <Icon name="message-off-outline" size={32} color={theme.colors.primary} />
        <Text variant="titleMedium" style={{ fontWeight: '700' }}>
          {ios ? 'iPhones don’t let apps read SMS' : 'Not available in this version of the app'}
        </Text>
        <Text variant="bodyMedium" style={muted(theme)}>
          {ios
            ? 'Use a Shortcuts automation instead: when a message containing “debited” arrives, open familymoney://import/text?text= followed by the message. Or copy messages and paste them here.'
            : Platform.OS === 'android'
              ? 'Reading SMS needs the installed Family Money app (a development or release build), not Expo Go. Until then, copy messages and paste them.'
              : 'Reading SMS works in the Android app. Here you can paste messages instead.'}
        </Text>
        <Button mode="contained-tonal" icon="content-paste" onPress={() => router.replace('/import/text')} style={{ alignSelf: 'flex-start' }}>
          Paste messages
        </Button>
      </Card>
    </ScrollView>
  );
}

function Setup() {
  const store = useStore();
  const theme = useTheme();
  const [backfill, setBackfill] = useState<Backfill>('none');
  const [autoAdd, setAutoAdd] = useState(true);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'denied' | 'blocked' | null>(null);

  async function turnOn() {
    setBusy(true);
    try {
      const res = await turnOnCapture(store, { backfill, autoAdd, notify });
      setProblem(res === 'on' ? null : res);
    } finally {
      setBusy(false);
    }
  }

  const point = (icon: string, text: string) => (
    <View style={styles.point}>
      <Icon name={icon} size={20} color={theme.colors.primary} />
      <Text variant="bodyMedium" style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Card style={{ gap: 12 }}>
        <Text variant="titleMedium" style={{ fontWeight: '700' }}>
          Add spends from bank SMS automatically
        </Text>
        {point('bank-outline', 'Reads only messages from banks, cards and UPI apps (senders like VM-HDFCBK). Messages from people are never read.')}
        {point('check-decagram-outline', 'When the amount, account and category are all clear, the transaction is added by itself.')}
        {point('playlist-check', 'Anything unsure waits here for a quick check. OTPs, offers and failed payments are ignored.')}
        {point('cellphone-lock', 'Everything stays on this phone. Messages are never uploaded or shared, and never synced to your partner.')}
      </Card>

      <Card style={{ gap: 8 }}>
        <Text variant="labelLarge">Older messages</Text>
        <SegmentedButtons
          value={backfill}
          onValueChange={(v) => setBackfill(v as Backfill)}
          buttons={[
            { value: 'none', label: 'New only' },
            { value: '30d', label: '30 days' },
            { value: '180d', label: '6 months' },
          ]}
        />
        <HelperText type="info" style={styles.helper}>
          Older messages are never added by themselves: they wait for your review. If an account’s starting balance already includes them,
          untick them.
        </HelperText>
        <List.Item
          title="Add sure ones automatically"
          description={autoAddNote(autoAdd)}
          style={styles.listItem}
          right={() => <Switch value={autoAdd} onValueChange={setAutoAdd} />}
        />
        <List.Item
          title="Notify me"
          description="When a bank SMS arrives while the app is closed"
          style={styles.listItem}
          right={() => <Switch value={notify} onValueChange={setNotify} />}
        />
      </Card>

      <Button mode="contained" icon="message-text-lock-outline" onPress={turnOn} loading={busy} disabled={busy} contentStyle={styles.btn}>
        Allow SMS access and turn on
      </Button>
      {problem ? (
        <Card style={{ gap: 8, borderColor: theme.colors.error }}>
          <Text variant="bodyMedium">
            {problem === 'blocked'
              ? 'SMS access was turned down before, so Android won’t ask again. Allow “SMS” in the app’s permissions, then come back.'
              : 'Family Money needs SMS access to read bank messages. Nothing leaves your phone.'}
          </Text>
          {problem === 'blocked' ? (
            <Button mode="outlined" icon="cog-outline" onPress={() => Linking.openSettings()} style={{ alignSelf: 'flex-start' }}>
              Open app settings
            </Button>
          ) : null}
        </Card>
      ) : null}
    </ScrollView>
  );
}

function Inbox() {
  const store = useStore();
  const theme = useTheme();
  const settings = useQuery(captureSettings);
  const fresh = useQuery((s) => inboxPreview(s));
  const recent = useQuery((s) => recentAutoAdded(s));
  const accounts = useQuery((s) => new Map(listAccounts(s).map((a) => [a.id, a])));
  const categories = useQuery((s) => new Map(listCategories(s).map((c) => [c.id, c])));
  // Changes made in the review, kept over the list as new messages come in.
  const [edits, setEdits] = useState<Record<string, CaptureItem>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [permission, setPermission] = useState<boolean | null>(null);
  const [resyncOpen, setResyncOpen] = useState(false);
  const [resyncing, setResyncing] = useState(false);

  const items = useMemo(() => fresh.items.map((i) => edits[i.id] ?? i), [fresh, edits]);
  // The latest list and edits, for the AI's suggestions arriving after a long request.
  const latest = useRef({ items, edits });
  useEffect(() => {
    latest.current = { items, edits };
  }, [items, edits]);
  const [beforeAi, setBeforeAi] = useState<Record<string, CaptureItem> | null>(null);
  const selected = items.filter((i) => i.include);
  const needAccount = selected.filter((i) => !i.accountId).length;
  const current = editing ? items.find((i) => i.id === editing) : undefined;

  const check = useCallback(async () => {
    setPermission(await hasSmsPermission());
    await scanSmsInbox(store).catch(() => undefined);
  }, [store]);

  useFocusEffect(
    useCallback(() => {
      check();
    }, [check]),
  );

  async function refresh() {
    setRefreshing(true);
    try {
      const r = await scanSmsInbox(store);
      setMessage(r.kept ? `${r.kept} new bank message${r.kept === 1 ? '' : 's'}${r.autoAdded ? `, ${r.autoAdded} added` : ''}` : 'No new bank messages');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setRefreshing(false);
    }
  }

  async function resync(backfill: Exclude<Backfill, 'none'>) {
    setResyncOpen(false);
    setResyncing(true);
    try {
      const r = await resyncSmsInbox(store, backfill);
      if (r === 'denied' || r === 'blocked') {
        setPermission(false);
        if (r === 'blocked') Linking.openSettings();
        return;
      }
      setPermission(true);
      setMessage(resyncNote(r));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setResyncing(false);
    }
  }

  const setItems = (next: CaptureItem[]) => setEdits((prev) => ({ ...prev, ...Object.fromEntries(next.map((i) => [i.id, i])) }));

  function save() {
    const { added, dismissed } = resolveReview(store, items);
    setEdits({});
    setMessage([added ? `Added ${added} transaction${added === 1 ? '' : 's'}` : '', dismissed ? `${dismissed} dismissed` : ''].filter(Boolean).join(' · '));
  }

  function setSetting(key: string, on: boolean) {
    store.setDevice(key, on ? '1' : '0');
    syncNativeSettings(store);
  }

  return (
    <>
      <ScrollView
        contentContainerStyle={[styles.screen, { paddingBottom: items.length ? 140 : 48 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {permission === false ? (
          <Card style={{ gap: 8, borderColor: theme.colors.error }}>
            <Text variant="bodyMedium">SMS access is off, so new bank messages aren’t being read.</Text>
            <View style={styles.row}>
              <Button
                mode="contained-tonal"
                onPress={async () => {
                  const r = await requestSmsPermission();
                  if (r === 'blocked') Linking.openSettings();
                  check();
                }}
              >
                Allow SMS access
              </Button>
            </View>
          </Card>
        ) : null}

        <View style={styles.status}>
          <Icon name="message-badge-outline" size={20} color={theme.colors.primary} />
          <Text variant="bodySmall" style={[muted(theme), { flex: 1 }]}>
            {`Watching for bank messages${settings.lastScanAt ? ` · checked ${new Date(settings.lastScanAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}. Pull down to check now.`}
          </Text>
        </View>

        {items.length ? (
          <>
            <Text variant="titleSmall" style={styles.heading}>
              {`To review (${items.length})`}
            </Text>
            <Text variant="bodySmall" style={muted(theme)}>
              Tap one to change its account, category or payee; the account you pick is remembered, so next time it can be added by itself.
              Untick any you don’t want.
            </Text>
            <AiFixCard
              items={items}
              onPicks={(asked, picks) => {
                setBeforeAi(latest.current.edits);
                setItems(applyAiPicks(store, latest.current.items, asked, picks));
              }}
              onUndo={() => {
                if (beforeAi) setEdits(beforeAi);
                setBeforeAi(null);
              }}
            />
            {items.map((item) => (
              <CaptureItemRow
                key={item.id}
                item={item}
                accountName={item.accountId ? (accounts.get(item.accountId)?.name ?? '') : ''}
                counterName={item.counterAccountId ? (accounts.get(item.counterAccountId)?.name ?? '') : ''}
                onToggle={() => setItems([{ ...item, include: !item.include }])}
                onPress={() => item.status !== 'added' && setEditing(item.id)}
              />
            ))}
          </>
        ) : (
          <Card style={{ alignItems: 'center', gap: 6 }}>
            <Icon name="check-circle-outline" size={32} color={theme.colors.primary} />
            <Text variant="titleSmall">Nothing to review</Text>
            <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center' }]}>
              {settings.autoAdd
                ? 'Bank messages that are clear are added by themselves; anything unsure shows up here.'
                : 'New bank messages show up here for you to add.'}
            </Text>
          </Card>
        )}

        {recent.length ? (
          <>
            <Text variant="titleSmall" style={styles.heading}>
              Added automatically · last 7 days
            </Text>
            <Card padded={false}>
              {recent.map((t) => {
                const cat = t.categoryId ? categories.get(t.categoryId) : undefined;
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => router.push({ pathname: '/add', params: { id: t.id } })}
                    style={styles.txRow}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${t.merchant ?? 'transaction'}`}
                  >
                    {cat ? <CategoryAvatar icon={cat.icon} color={cat.color} size={36} /> : <Icon name="swap-horizontal" size={24} />}
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyLarge" numberOfLines={1} style={{ fontWeight: '600' }}>
                        {t.merchant || (t.kind === 'transfer' ? 'Transfer' : cat?.name) || 'Transaction'}
                      </Text>
                      <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
                        {`${formatDate(t.date, false)} · ${accounts.get(t.accountId)?.name ?? ''}${cat ? ` · ${cat.name}` : ''}`}
                      </Text>
                    </View>
                    <Money value={t.amount} kind={t.kind} signed={t.kind !== 'transfer'} variant="bodyLarge" />
                  </Pressable>
                );
              })}
            </Card>
            <Text variant="bodySmall" style={muted(theme)}>
              Tap one to fix or delete it.
            </Text>
          </>
        ) : null}

        <Text variant="titleSmall" style={styles.heading}>
          Settings
        </Text>
        <Card padded={false}>
          <List.Item
            title={resyncing ? 'Re-syncing…' : 'Re-sync messages'}
            description="Read the SMS inbox again to pick up bank messages that were missed"
            left={(p) => <List.Icon {...p} icon="sync" />}
            onPress={resyncing ? undefined : () => setResyncOpen(true)}
            disabled={resyncing}
          />
          <List.Item
            title="Add sure ones automatically"
            description={autoAddNote(settings.autoAdd)}
            right={() => <Switch value={settings.autoAdd} onValueChange={(v) => setSetting(SMS_DEVICE.autoAdd, v)} />}
          />
          <List.Item
            title="Notify me"
            description="When a bank SMS arrives while the app is closed"
            right={() => <Switch value={settings.notify} onValueChange={(v) => setSetting(SMS_DEVICE.notify, v)} />}
          />
          <List.Item
            title="Turn off auto-capture"
            description="Stops reading SMS. Transactions already added stay."
            titleStyle={{ color: theme.colors.error }}
            left={(p) => <List.Icon {...p} icon="message-off-outline" color={theme.colors.error} />}
            onPress={() => turnOffCapture(store)}
          />
        </Card>
      </ScrollView>

      {items.length ? (
        <View style={[styles.bottomBar, { backgroundColor: theme.colors.background, borderColor: theme.colors.outlineVariant }]}>
          {needAccount ? (
            <Text variant="bodySmall" style={{ color: theme.colors.error, textAlign: 'center' }}>
              {`Pick the account for ${needAccount} message${needAccount === 1 ? '' : 's'} (tap it)`}
            </Text>
          ) : selected.length < items.length ? (
            <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center' }]}>
              {`${items.length - selected.length} unticked will be dismissed`}
            </Text>
          ) : null}
          <Button mode="contained" onPress={save} disabled={needAccount > 0} contentStyle={styles.btn}>
            {selected.length ? `Add ${selected.length} transaction${selected.length === 1 ? '' : 's'}` : `Dismiss ${items.length}`}
          </Button>
        </View>
      ) : null}

      {current ? (
        <CaptureEditDialog
          item={current}
          onDismiss={() => setEditing(null)}
          onSave={(accountId, patch) => {
            // A new account, or a guessed one confirmed: other messages with the same card digits get it too.
            const reassign = accountId !== current.accountId || !current.accountSure;
            const base = reassign ? withAccount(store, items, current.id, accountId) : items;
            const filled = base.filter((i, n) => i.id !== current.id && i.accountId !== items[n].accountId).length;
            setItems(base.map((i) => (i.id === current.id ? { ...i, ...patch, include: true } : i)));
            setEditing(null);
            if (filled) {
              const digits = current.message.last4 ? ` from ··${current.message.last4}` : '';
              setMessage(`Also set for ${filled} other message${filled === 1 ? '' : 's'}${digits}`);
            }
          }}
        />
      ) : null}

      {resyncOpen ? <ResyncDialog onDismiss={() => setResyncOpen(false)} onConfirm={resync} /> : null}

      <Snackbar visible={!!message} onDismiss={() => setMessage(null)} duration={3000}>
        {message ?? ''}
      </Snackbar>
    </>
  );
}

/** What the auto-add switch does in its current position. */
function autoAddNote(on: boolean): string {
  return on ? 'On: clear messages are added by themselves; unsure ones wait here' : 'Off: every message waits for your review';
}

function resyncNote(r: ScanResult): string {
  if (!r.kept) return r.read ? `Checked ${r.read} bank messages · nothing new` : 'No bank messages found';
  return `${r.kept} new bank message${r.kept === 1 ? '' : 's'}${r.autoAdded ? `, ${r.autoAdded} added` : ''}${r.kept > r.autoAdded ? ' · review below' : ''}`;
}

/** Hard refresh: how far back to read the inbox again. */
function ResyncDialog({ onDismiss, onConfirm }: { onDismiss: () => void; onConfirm: (b: Exclude<Backfill, 'none'>) => void }) {
  const theme = useTheme();
  const [back, setBack] = useState<Exclude<Backfill, 'none'>>('30d');
  return (
    <Portal>
      <Dialog visible onDismiss={onDismiss}>
        <Dialog.Title>Re-sync bank SMS</Dialog.Title>
        <Dialog.Content style={{ gap: 8 }}>
          <Text variant="bodyMedium" style={muted(theme)}>
            Reads your SMS inbox again. Messages already added won’t be added twice, and ones you dismissed stay dismissed.
          </Text>
          <RadioButton.Group value={back} onValueChange={(v) => setBack(v as Exclude<Backfill, 'none'>)}>
            <RadioButton.Item label="Last 30 days" value="30d" />
            <RadioButton.Item label="Last 6 months" value="180d" />
            <RadioButton.Item label="Last 1 year" value="365d" />
          </RadioButton.Group>
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onDismiss}>Cancel</Button>
          <Button mode="contained" onPress={() => onConfirm(back)}>
            Re-sync
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 10, maxWidth: 720, width: '100%', alignSelf: 'center' },
  point: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heading: { fontWeight: '700', marginTop: 8 },
  helper: { paddingHorizontal: 0 },
  listItem: { paddingHorizontal: 0 },
  btn: { paddingVertical: 6 },
  txRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 14 },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 6, padding: 12, paddingBottom: 20, borderTopWidth: StyleSheet.hairlineWidth },
});
