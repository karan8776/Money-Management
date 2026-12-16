import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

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
import { CategoryAvatar, EmptyState, Icon, Money } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { Button, Callout, IconTile, ListGroup, ListRow, RadioRow, Section, SegmentedControl, Sheet, Toggle, ToggleRow } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { useToast } from '@/ui/toast';
import { layout, radius, space, type } from '@/ui/tokens';

/**
 * Bank SMS auto-capture (Android): turn it on, see what was added automatically (and fix
 * any guess), and review the few messages that couldn't be added by themselves.
 */
export default function BankSmsScreen() {
  const p = useTokens();
  const settings = useQuery(captureSettings);

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Bank SMS' }} />
      {!smsCaptureAvailable() ? <Unavailable /> : settings.enabled ? <Inbox /> : <Setup />}
    </View>
  );
}

function Unavailable() {
  const ios = Platform.OS === 'ios';
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <EmptyState
        icon="message-off-outline"
        title={ios ? 'iPhones don’t let apps read SMS' : 'Not available in this version of the app'}
        body={
          ios
            ? 'Use a Shortcuts automation instead: when a message containing “debited” arrives, open familymoney://import/text?text= followed by the message. Or copy messages and paste them here.'
            : Platform.OS === 'android'
              ? 'Reading SMS needs the installed Family Money app (a development or release build), not Expo Go. Until then, copy messages and paste them.'
              : 'Reading SMS works in the Android app. Here you can paste messages instead.'
        }
        action={
          <Button mode="contained" icon="content-paste" onPress={() => router.replace('/import/text')} style={{ alignSelf: 'center' }}>
            Paste messages
          </Button>
        }
      />
    </ScrollView>
  );
}

function Setup() {
  const store = useStore();
  const p = useTokens();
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

  const POINTS: [string, string][] = [
    ['bank-outline', 'Reads only messages from banks, cards and UPI apps (senders like VM-HDFCBK). Messages from people are never read.'],
    ['check-decagram-outline', 'Each spend or credit is added by itself the moment the SMS arrives, even with the app closed. You get a notification.'],
    ['playlist-check', 'The account and category are picked for you; tap any entry later to fix it. OTPs, offers and failed payments are ignored.'],
    ['cellphone-lock', 'Everything stays on this phone. Messages are never uploaded or shared, and never synced to your partner.'],
  ];

  return (
    <ScrollView contentContainerStyle={[styles.screen, { gap: layout.sectionGap }]}>
      <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }]}>
        <View style={styles.row}>
          <IconTile icon="message-badge-outline" size={48} />
          <Text style={[type.title, { color: p.ink, flex: 1 }]}>Add spends from bank SMS automatically</Text>
        </View>
        {POINTS.map(([icon, text]) => (
          <View key={icon} style={styles.point}>
            <Icon name={icon} size={20} color={p.mode === 'dark' ? p.lime : p.link} />
            <Text style={[type.body, { color: p.ink, flex: 1 }]}>{text}</Text>
          </View>
        ))}
      </View>

      <Section
        title="Older messages"
        footnote="Older messages are never added by themselves: they wait for your review. If an account’s starting balance already includes them, untick them."
      >
        <SegmentedControl
          value={backfill}
          onValueChange={setBackfill}
          buttons={[
            { value: 'none', label: 'New only' },
            { value: '30d', label: '30 days' },
            { value: '180d', label: '6 months' },
          ]}
        />
      </Section>

      <Section title="How it works">
        <ToggleRow title="Add automatically" description={autoAddNote(autoAdd)} value={autoAdd} onValueChange={setAutoAdd} />
        <ToggleRow title="Notify me" description={notifyNote(autoAdd)} value={notify} onValueChange={setNotify} />
      </Section>

      <View style={{ gap: space.md }}>
        <Button mode="contained" icon="message-text-lock-outline" onPress={turnOn} loading={busy} disabled={busy} style={{ alignSelf: 'stretch' }}>
          Allow SMS access and turn on
        </Button>
        {problem ? (
          <Callout
            tone="danger"
            icon="message-lock-outline"
            title={problem === 'blocked' ? 'SMS access was turned down before' : 'SMS access is needed'}
            body={
              problem === 'blocked'
                ? 'Android won’t ask again. Allow “SMS” in the app’s permissions, then come back.'
                : 'Family Money needs SMS access to read bank messages. Nothing leaves your phone.'
            }
            actions={
              problem === 'blocked' ? (
                <Button mode="tonal" compact icon="cog-outline" onPress={() => Linking.openSettings()}>
                  Open app settings
                </Button>
              ) : undefined
            }
          />
        ) : null}
      </View>
    </ScrollView>
  );
}

function Inbox() {
  const store = useStore();
  const p = useTokens();
  const settings = useQuery(captureSettings);
  const fresh = useQuery((s) => inboxPreview(s));
  const recent = useQuery((s) => recentAutoAdded(s));
  const accounts = useQuery((s) => new Map(listAccounts(s).map((a) => [a.id, a])));
  const categories = useQuery((s) => new Map(listCategories(s).map((c) => [c.id, c])));
  // Changes made in the review, kept over the list as new messages come in.
  const [edits, setEdits] = useState<Record<string, CaptureItem>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const { show: setMessage, toast } = useToast({ duration: 3500 });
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
      setMessage(
        r.kept ? `${r.kept} new bank message${r.kept === 1 ? '' : 's'}${r.autoAdded ? `, ${r.autoAdded} added` : ''}` : 'No new bank messages',
      );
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
    setMessage(
      [added ? `Added ${added} transaction${added === 1 ? '' : 's'}` : '', dismissed ? `${dismissed} dismissed` : ''].filter(Boolean).join(' · '),
    );
  }

  function setSetting(key: string, on: boolean) {
    store.setDevice(key, on ? '1' : '0');
    syncNativeSettings(store);
  }

  const checked = settings.lastScanAt ? new Date(settings.lastScanAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;

  return (
    <>
      <ScrollView
        contentContainerStyle={[styles.screen, { gap: layout.sectionGap, paddingBottom: items.length ? 160 : 48 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {permission === false ? (
          <Callout
            tone="danger"
            icon="message-lock-outline"
            title="SMS access is off"
            body="New bank messages aren’t being read."
            actions={
              <Button
                mode="tonal"
                compact
                onPress={async () => {
                  const r = await requestSmsPermission();
                  if (r === 'blocked') Linking.openSettings();
                  check();
                }}
              >
                Allow SMS access
              </Button>
            }
          />
        ) : null}

        <View style={[styles.status, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
          <View style={[styles.dot, { backgroundColor: permission === false ? p.danger : p.positive }]} />
          <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>
            {`Watching for bank messages${checked ? ` · checked ${checked}` : ''}. Pull down to check now.`}
          </Text>
        </View>

        {items.length ? (
          <View style={{ gap: space.md }}>
            <View style={{ gap: 2, marginHorizontal: space.xs }}>
              <Text style={[type.overline, { color: p.inkMuted }]} accessibilityRole="header">
                {`TO REVIEW · ${items.length}`}
              </Text>
              <Text style={[type.bodySm, { color: p.inkMuted }]}>
                These look like a transaction you already have, so they weren’t added by themselves. Tap one to change it; untick any you don’t
                want.
              </Text>
            </View>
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
          </View>
        ) : (
          <EmptyState
            icon="check-all"
            title="Nothing to review"
            body={
              settings.autoAdd
                ? 'Bank messages are added by themselves as they arrive; only possible duplicates show up here.'
                : 'New bank messages show up here for you to add.'
            }
          />
        )}

        {recent.length ? (
          <View>
            <ListGroup title="Added automatically · last 7 days">
              {recent.map((t) => {
                const cat = t.categoryId ? categories.get(t.categoryId) : undefined;
                return (
                  <ListRow
                    key={t.id}
                    left={
                      cat ? (
                        <CategoryAvatar icon={cat.icon} color={cat.color} size={36} />
                      ) : (
                        <CategoryAvatar icon="swap-horizontal" color={p.transfer} size={36} />
                      )
                    }
                    title={t.merchant || (t.kind === 'transfer' ? 'Transfer' : cat?.name) || 'Transaction'}
                    description={`${formatDate(t.date, false)} · ${accounts.get(t.accountId)?.name ?? ''}${cat ? ` · ${cat.name}` : ''}`}
                    right={<Money value={t.amount} kind={t.kind} signed={t.kind !== 'transfer'} style={type.amount} />}
                    onPress={() => router.push({ pathname: '/add', params: { id: t.id } })}
                    accessibilityLabel={`Edit ${t.merchant ?? 'transaction'}`}
                  />
                );
              })}
            </ListGroup>
            <Text style={[type.bodySm, styles.footnote, { color: p.inkMuted }]}>
              The account and category were picked for you. Tap one to fix or delete it.
            </Text>
          </View>
        ) : null}

        <ListGroup title="Settings">
          <ListRow
            icon="sync"
            title={resyncing ? 'Re-syncing…' : 'Re-sync messages'}
            description="Read the SMS inbox again to pick up bank messages that were missed"
            onPress={resyncing ? undefined : () => setResyncOpen(true)}
            disabled={resyncing}
          />
          <ListRow
            icon="lightning-bolt-outline"
            title="Add automatically"
            description={autoAddNote(settings.autoAdd)}
            right={
              <Toggle value={settings.autoAdd} onValueChange={(v) => setSetting(SMS_DEVICE.autoAdd, v)} accessibilityLabel="Add automatically" />
            }
          />
          <ListRow
            icon="bell-outline"
            title="Notify me"
            description={notifyNote(settings.autoAdd)}
            right={<Toggle value={settings.notify} onValueChange={(v) => setSetting(SMS_DEVICE.notify, v)} accessibilityLabel="Notify me" />}
          />
          <ListRow
            icon="message-off-outline"
            danger
            title="Turn off auto-capture"
            description="Stops reading SMS. Transactions already added stay."
            onPress={() => turnOffCapture(store)}
          />
        </ListGroup>
      </ScrollView>

      {items.length ? (
        <View style={[styles.bottomBar, { backgroundColor: p.bg, borderColor: p.hairline }]}>
          {needAccount ? (
            <Text style={[type.bodySm, { color: p.danger, textAlign: 'center' }]}>
              {`Pick the account for ${needAccount} message${needAccount === 1 ? '' : 's'} (tap it)`}
            </Text>
          ) : selected.length < items.length ? (
            <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
              {`${items.length - selected.length} unticked will be dismissed`}
            </Text>
          ) : null}
          <Button mode="contained" icon="check" onPress={save} disabled={needAccount > 0} style={{ alignSelf: 'stretch' }}>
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

      <ResyncSheet visible={resyncOpen} onDismiss={() => setResyncOpen(false)} onConfirm={resync} />

      {toast}
    </>
  );
}

/** What the auto-add switch does in its current position. */
function autoAddNote(on: boolean): string {
  return on ? 'On: every bank transaction is added as soon as the SMS arrives, even with the app closed' : 'Off: every message waits for your review';
}

function notifyNote(autoAdd: boolean): string {
  return autoAdd ? 'When a transaction is added while the app is closed' : 'When a bank SMS arrives while the app is closed';
}

function resyncNote(r: ScanResult): string {
  if (!r.kept) return r.read ? `Checked ${r.read} bank messages · nothing new` : 'No bank messages found';
  return `${r.kept} new bank message${r.kept === 1 ? '' : 's'}${r.autoAdded ? `, ${r.autoAdded} added` : ''}${r.kept > r.autoAdded ? ' · review below' : ''}`;
}

/** Hard refresh: how far back to read the inbox again. */
function ResyncSheet({
  visible,
  onDismiss,
  onConfirm,
}: {
  visible: boolean;
  onDismiss: () => void;
  onConfirm: (b: Exclude<Backfill, 'none'>) => void;
}) {
  const [back, setBack] = useState<Exclude<Backfill, 'none'>>('30d');
  const options: { value: Exclude<Backfill, 'none'>; label: string }[] = [
    { value: '30d', label: 'Last 30 days' },
    { value: '180d', label: 'Last 6 months' },
    { value: '365d', label: 'Last 1 year' },
  ];
  return (
    <Sheet
      visible={visible}
      onDismiss={onDismiss}
      title="Re-sync bank SMS"
      subtitle="Reads your SMS inbox again. Messages already added won’t be added twice, and ones you dismissed stay dismissed."
      footer={
        <>
          <Button onPress={onDismiss}>Cancel</Button>
          <Button mode="contained" icon="sync" onPress={() => onConfirm(back)}>
            Re-sync
          </Button>
        </>
      }
    >
      <View accessibilityRole="radiogroup">
        {options.map((o) => (
          <RadioRow key={o.value} label={o.label} selected={back === o.value} onPress={() => setBack(o.value)} />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: space.lg, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: layout.cardPadding, gap: space.lg },
  point: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.pill,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  footnote: { marginTop: space.sm, marginHorizontal: space.xs },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: space.sm,
    paddingHorizontal: layout.screenMargin,
    paddingTop: space.md,
    paddingBottom: space.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
