import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';

import { formatDate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { CADENCE_LABEL, summarizeSubscriptions, type Subscription } from '@/domain/patterns';
import { clearSubscriptionReview, reviewSubscription, subscriptions } from '@/repos/insights';
import { EmptyState, Icon } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { Button, HeroCard, IconTile, ListGroup, ListRow, Overline, Section } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, radius, space, type } from '@/ui/tokens';

export default function Subscriptions() {
  const p = useTokens();
  const store = useStore();
  const hidden = useHideAmounts();
  const todayISO = today();
  const subs = useQuery((s) => subscriptions(s, todayISO), [todayISO]);
  const sum = summarizeSubscriptions(subs);
  const cancelled = subs.filter((s) => s.status === 'cancelled');
  const stopped = subs.filter((s) => s.status === 'stopped');
  const [cancelling, setCancelling] = useState<Subscription | null>(null);
  const money = (n: number) => (hidden ? '₹ ••••' : formatINR(n));

  function confirmCancel() {
    if (cancelling) reviewSubscription(store, cancelling, 'cancel', todayISO);
    setCancelling(null);
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Subscriptions' }} />

      {!subs.length ? (
        <Section>
          <EmptyState
            icon="television-play"
            title="No subscriptions found"
            body="Put streaming, music, cloud and membership payments in the Subscriptions category, or add them under Recurring & bills. Well-known services like Netflix, Prime, Hotstar and Spotify are picked up from bank statements too."
            action={
              <Button mode="tonal" icon="calendar-sync-outline" onPress={() => router.push('/recurring/edit')}>
                Add a subscription
              </Button>
            }
          />
        </Section>
      ) : (
        <HeroCard>
          <Overline color={dark.inkMuted}>{`${sum.active.length} active`}</Overline>
          <Text style={[type.hero, { color: dark.ink, fontSize: 40 }]}>
            {money(sum.monthly)}
            <Text style={[type.title, { color: dark.inkMuted }]}> a month</Text>
          </Text>
          <Text style={[type.bodySm, { color: dark.inkMuted }]}>
            {money(sum.yearly)} a year.{' '}
            {sum.unreviewed.length
              ? 'Still using each one? Cancel what nobody used last month.'
              : sum.active.length
                ? 'All checked in the last 6 months.'
                : ''}
          </Text>
        </HeroCard>
      )}

      {sum.active.length ? (
        <View style={{ gap: space.md }}>
          <Overline style={{ marginLeft: space.xs }}>Active</Overline>
          {sum.active.map((s) => (
            <SubscriptionCard key={s.key} sub={s} money={money} todayISO={todayISO} onCancel={() => setCancelling(s)} />
          ))}
        </View>
      ) : null}

      {cancelled.length ? (
        <ListGroup title="Cancelled" inset={space.lg}>
          {cancelled.map((s) => (
            <ListRow
              key={s.key}
              title={s.name}
              description={`${money(s.amount)} ${CADENCE_LABEL[s.cadence]} · last paid ${s.lastCharged ? formatDate(s.lastCharged) : 'never'}`}
              right={<Button onPress={() => clearSubscriptionReview(store, s)}>Undo</Button>}
            />
          ))}
        </ListGroup>
      ) : null}

      {stopped.length ? (
        <ListGroup title="No longer charged" inset={space.lg}>
          {stopped.map((s) => (
            <ListRow
              key={s.key}
              title={s.name}
              description={`Last paid ${s.lastCharged ? formatDate(s.lastCharged) : 'never'} · ${money(s.amount)}`}
            />
          ))}
        </ListGroup>
      ) : null}

      <Text style={[type.bodySm, { color: p.inkMuted, paddingHorizontal: space.xs }]}>
        Found from the Subscriptions category, recurring bills and well-known services in your transactions. “Cancelled” only records it here (and
        stops its recurring bill): cancel the plan itself in the app or website too. If it charges again, you’ll be told.
      </Text>

      <Portal>
        <Dialog visible={!!cancelling} onDismiss={() => setCancelling(null)} style={{ maxWidth: 480, alignSelf: 'center', width: '92%' }}>
          <Dialog.Title>Mark {cancelling?.name} as cancelled?</Dialog.Title>
          <Dialog.Content>
            <Text style={[type.body, { color: p.inkMuted }]}>
              {cancelling?.ruleId
                ? 'Its recurring bill stops too. Remember to cancel the plan in its app or website; if it charges again, it shows up here.'
                : 'Remember to cancel the plan in its app or website; if it charges again, it shows up here.'}
            </Text>
          </Dialog.Content>
          <Dialog.Actions style={{ gap: space.sm }}>
            <Button onPress={() => setCancelling(null)}>Not now</Button>
            <Button mode="contained" onPress={confirmCancel}>
              Mark cancelled
            </Button>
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
  const p = useTokens();
  const store = useStore();
  const notes: { icon: string; text: string; color: string }[] = [];
  if (sub.chargedAfterCancel)
    notes.push({ icon: 'credit-card-refund-outline', text: 'Charged after you cancelled: ask for a refund', color: p.negative });
  if (sub.previousAmount) notes.push({ icon: 'tag-arrow-up-outline', text: `Price went up from ${money(sub.previousAmount)}`, color: p.warning });
  if (sub.guessed)
    notes.push({
      icon: 'information-outline',
      text: `Only one payment so far: assumed ${sub.cadence === 'yearly' ? 'yearly' : 'monthly'}`,
      color: p.inkMuted,
    });
  if (sub.reviewedOn)
    notes.push({ icon: 'check-circle-outline', text: `Still in use (checked ${formatDate(sub.reviewedOn, false)})`, color: p.positive });

  return (
    <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }]}>
      <View style={[styles.row, { gap: space.md }]}>
        <IconTile icon="television-play" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[type.titleSm, { color: p.ink }]} numberOfLines={1}>
            {sub.name}
          </Text>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>
            {[
              sub.lastCharged ? `Paid ${dateLabel(sub.lastCharged, todayISO)}` : 'Not paid yet',
              sub.nextDue ? `${sub.nextDue < todayISO ? 'was due' : 'next'} ${dateLabel(sub.nextDue, todayISO)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[type.amount, { color: p.ink, fontSize: 17 }]}>{money(sub.amount)}</Text>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>{CADENCE_LABEL[sub.cadence]}</Text>
        </View>
      </View>
      {notes.map((n) => (
        <View key={n.text} style={[styles.row, { gap: space.sm }]}>
          <Icon name={n.icon} size={16} color={n.color} />
          <Text style={[type.bodySm, { flex: 1, color: n.color }]}>{n.text}</Text>
        </View>
      ))}
      <View style={[styles.row, { gap: space.sm, justifyContent: 'flex-end' }]}>
        {sub.reviewedOn ? (
          <Button onPress={() => clearSubscriptionReview(store, sub)}>Undo</Button>
        ) : (
          <Button mode="tonal" icon="check" onPress={() => reviewSubscription(store, sub, 'keep', todayISO)}>
            Still using
          </Button>
        )}
        <Button mode="outlined" icon="close" onPress={onCancel}>
          Cancelled it
        </Button>
      </View>
    </View>
  );
}

/** "5 Dec", or "1 Mar 2027" outside this year. */
function dateLabel(d: string, todayISO: string): string {
  return formatDate(d, d.slice(0, 4) !== todayISO.slice(0, 4));
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md },
});
