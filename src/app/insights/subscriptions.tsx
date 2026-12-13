import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Dialog, Portal, Text, useTheme } from 'react-native-paper';

import { formatDate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { CADENCE_LABEL, summarizeSubscriptions, type Subscription } from '@/domain/patterns';
import { clearSubscriptionReview, reviewSubscription, subscriptions } from '@/repos/insights';
import { Card, EmptyState, Icon, muted, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';

export default function Subscriptions() {
  const theme = useTheme();
  const store = useStore();
  const hidden = useHideAmounts();
  const todayISO = today();
  const subs = useQuery((s) => subscriptions(s, todayISO), [todayISO]);
  const sum = summarizeSubscriptions(subs);
  const cancelled = subs.filter((s) => s.status === 'cancelled');
  const stopped = subs.filter((s) => s.status === 'stopped');
  const [cancelling, setCancelling] = useState<Subscription | null>(null);
  const money = (p: number) => (hidden ? '₹ ••••' : formatINR(p));

  function confirmCancel() {
    if (cancelling) reviewSubscription(store, cancelling, 'cancel', todayISO);
    setCancelling(null);
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Subscriptions' }} />

      {!subs.length ? (
        <Card>
          <EmptyState
            icon="television-play"
            title="No subscriptions found"
            body="Put streaming, music, cloud and membership payments in the Subscriptions category, or add them under Recurring & bills. Well-known services like Netflix, Prime, Hotstar and Spotify are picked up from bank statements too."
            action={
              <Button mode="contained-tonal" icon="calendar-sync-outline" onPress={() => router.push('/recurring/edit')}>
                Add a subscription
              </Button>
            }
          />
        </Card>
      ) : (
        <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 4 }}>
          <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }}>
            {sum.active.length} active
          </Text>
          <Text variant="displaySmall" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }}>
            {money(sum.monthly)}
            <Text variant="titleMedium" style={{ color: theme.colors.onPrimaryContainer }}>
              {' '}
              a month
            </Text>
          </Text>
          <Text variant="bodyMedium" style={{ color: theme.colors.onPrimaryContainer }}>
            {money(sum.yearly)} a year.{' '}
            {sum.unreviewed.length
              ? 'Still using each one? Cancel what nobody used last month.'
              : sum.active.length
                ? 'All checked in the last 6 months.'
                : ''}
          </Text>
        </Card>
      )}

      {sum.active.length ? <SectionTitle title="Active" /> : null}
      {sum.active.map((s) => (
        <SubscriptionCard key={s.key} sub={s} money={money} todayISO={todayISO} onCancel={() => setCancelling(s)} />
      ))}

      {cancelled.length ? <SectionTitle title="Cancelled" /> : null}
      {cancelled.length ? (
        <Card padded={false}>
          {cancelled.map((s, i) => (
            <SimpleRow
              key={s.key}
              first={i === 0}
              title={s.name}
              detail={`${money(s.amount)} ${CADENCE_LABEL[s.cadence]} · last paid ${s.lastCharged ? formatDate(s.lastCharged) : 'never'}`}
              action={
                <Button compact onPress={() => clearSubscriptionReview(store, s)}>
                  Undo
                </Button>
              }
            />
          ))}
        </Card>
      ) : null}

      {stopped.length ? <SectionTitle title="No longer charged" /> : null}
      {stopped.length ? (
        <Card padded={false}>
          {stopped.map((s, i) => (
            <SimpleRow
              key={s.key}
              first={i === 0}
              title={s.name}
              detail={`Last paid ${s.lastCharged ? formatDate(s.lastCharged) : 'never'} · ${money(s.amount)}`}
            />
          ))}
        </Card>
      ) : null}

      <Text variant="bodySmall" style={[muted(theme), { paddingHorizontal: 4, marginTop: 8 }]}>
        Found from the Subscriptions category, recurring bills and well-known services in your transactions. “Cancelled” only records it
        here (and stops its recurring bill): cancel the plan itself in the app or website too. If it charges again, you’ll be told.
      </Text>

      <Portal>
        <Dialog visible={!!cancelling} onDismiss={() => setCancelling(null)} style={{ maxWidth: 520, alignSelf: 'center', width: '92%' }}>
          <Dialog.Title>Mark {cancelling?.name} as cancelled?</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">
              {cancelling?.ruleId
                ? 'Its recurring bill stops too. Remember to cancel the plan in its app or website; if it charges again, it shows up here.'
                : 'Remember to cancel the plan in its app or website; if it charges again, it shows up here.'}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setCancelling(null)}>Not now</Button>
            <Button onPress={confirmCancel}>Mark cancelled</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </ScrollView>
  );
}

function SubscriptionCard({
  sub,
  money,
  todayISO,
  onCancel,
}: {
  sub: Subscription;
  money: (p: number) => string;
  todayISO: string;
  onCancel: () => void;
}) {
  const theme = useTheme();
  const t = useTone();
  const store = useStore();
  const notes: { icon: string; text: string; color: string }[] = [];
  if (sub.chargedAfterCancel) notes.push({ icon: 'credit-card-refund-outline', text: 'Charged after you cancelled: ask for a refund', color: t.expense });
  if (sub.previousAmount) notes.push({ icon: 'tag-arrow-up-outline', text: `Price went up from ${money(sub.previousAmount)}`, color: t.warning });
  if (sub.guessed) notes.push({ icon: 'information-outline', text: `Only one payment so far: assumed ${sub.cadence === 'yearly' ? 'yearly' : 'monthly'}`, color: theme.colors.onSurfaceVariant });
  if (sub.reviewedOn) notes.push({ icon: 'check-circle-outline', text: `Still in use (checked ${formatDate(sub.reviewedOn, false)})`, color: t.income });

  return (
    <Card style={{ gap: 10 }}>
      <View style={[styles.row, { gap: 12 }]}>
        <View style={[styles.badge, { backgroundColor: theme.colors.primaryContainer }]}>
          <Icon name="television-play" color={theme.colors.primary} size={20} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="bodyLarge" style={{ fontWeight: '700' }}>
            {sub.name}
          </Text>
          <Text variant="bodySmall" style={muted(theme)}>
            {[
              sub.lastCharged ? `Paid ${dateLabel(sub.lastCharged, todayISO)}` : 'Not paid yet',
              sub.nextDue ? `${sub.nextDue < todayISO ? 'was due' : 'next'} ${dateLabel(sub.nextDue, todayISO)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text variant="titleMedium" style={{ fontWeight: '700' }}>
            {money(sub.amount)}
          </Text>
          <Text variant="labelSmall" style={muted(theme)}>
            {CADENCE_LABEL[sub.cadence]}
          </Text>
        </View>
      </View>
      {notes.map((n) => (
        <View key={n.text} style={[styles.row, { gap: 8 }]}>
          <Icon name={n.icon} size={16} color={n.color} />
          <Text variant="bodySmall" style={{ flex: 1, color: n.color }}>
            {n.text}
          </Text>
        </View>
      ))}
      <View style={[styles.row, { gap: 8, justifyContent: 'flex-end' }]}>
        {sub.reviewedOn ? (
          <Button compact onPress={() => clearSubscriptionReview(store, sub)}>
            Undo
          </Button>
        ) : (
          <Button compact mode="contained-tonal" icon="check" onPress={() => reviewSubscription(store, sub, 'keep', todayISO)}>
            Still using
          </Button>
        )}
        <Button compact mode="outlined" icon="close" onPress={onCancel}>
          Cancelled it
        </Button>
      </View>
    </Card>
  );
}

/** "5 Dec", or "1 Mar 2027" outside this year. */
function dateLabel(d: string, todayISO: string): string {
  return formatDate(d, d.slice(0, 4) !== todayISO.slice(0, 4));
}

function SimpleRow({ title, detail, first, action }: { title: string; detail: string; first: boolean; action?: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, styles.simple, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
      <View style={{ flex: 1 }}>
        <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
          {title}
        </Text>
        <Text variant="bodySmall" style={muted(theme)}>
          {detail}
        </Text>
      </View>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  badge: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  simple: { gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
});
