import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { formatDate, today } from '@/domain/dates';
import { paiseToInput } from '@/domain/money';
import { periodFor } from '@/domain/period';
import { balancesWithMe, betweenView, meId, memberAccount, myPayAccount, type BetweenPayment } from '@/repos/between';
import { addMemberAccount } from '@/repos/manage';
import { monthStartDay } from '@/repos/setup';
import { EmptyState, Money } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { Button, Callout, Chip, HeroCard, ListGroup, ListRow, Overline, Section, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, space, type } from '@/ui/tokens';

/** Payments listed before "Show all". */
const FIRST = 30;

/** Money between you and another member: who owes whom, this month's totals and the payments behind them. */
export default function Between() {
  const store = useStore();
  const p = useTokens();
  const params = useLocalSearchParams<{ memberId?: string }>();
  const others = useQuery(balancesWithMe);
  const [picked, setPicked] = useState<string | null>(params.memberId ?? null);
  const [showAll, setShowAll] = useState(false);
  const current = others.find((o) => o.member.id === picked) ?? others[0];
  const otherId = current?.member.id ?? '';

  const period = useQuery((s) => periodFor(today(), monthStartDay(s)));
  const view = useQuery((s) => betweenView(s, otherId, period), [otherId, period]);
  const me = useQuery(meId);
  const theirs = useQuery((s) => memberAccount(s, otherId), [otherId]);
  const mine = useQuery(myPayAccount);

  if (!current) {
    return (
      <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
        <Stack.Screen options={{ title: 'Between you' }} />
        <Section>
          <EmptyState
            icon="account-switch-outline"
            title="Add the other person first"
            body="Then the app can keep track of what you pay for each other, send and pay back."
            action={
              <Button mode="tonal" icon="account-plus-outline" onPress={() => router.push('/settings/family')}>
                Add a member
              </Button>
            }
          />
        </Section>
      </ScrollView>
    );
  }

  const { name } = current.member;
  const { balance } = view;

  /** Opens the Add screen with a transfer filled in, to check and save. */
  function record(from: string, to: string, extra: { amount?: string; payBack?: string } = {}) {
    router.push({ pathname: '/add', params: { kind: 'transfer', accountId: from, toAccountId: to, ...extra } });
  }

  function settle() {
    if (!theirs || !mine) return;
    const extra = { amount: paiseToInput(Math.abs(balance)), payBack: '1' };
    if (balance > 0) record(theirs.id, mine.id, extra);
    else record(mine.id, theirs.id, extra);
  }

  const row = ({ tx, parties, amount, payBack }: BetweenPayment) => {
    const iGave = parties.from === me;
    const title =
      tx.kind === 'transfer' ? (iGave ? `You sent ${name}` : `${name} sent you`) : `${tx.merchant || tx.note || 'Expense'} · for ${iGave ? name : 'you'}`;
    const counted = tx.kind === 'transfer' ? 'in the balance' : 'to be paid back';
    return (
      <ListRow
        key={tx.id}
        icon={tx.kind === 'transfer' ? (iGave ? 'arrow-up-right' : 'arrow-down-left') : 'cart-outline'}
        title={title}
        description={`${formatDate(tx.date)} · ${payBack ? counted : 'not counted'}`}
        right={<Money value={amount} style={[type.amount, { color: payBack ? p.ink : p.inkMuted }]} />}
        onPress={() => router.push({ pathname: '/add', params: { id: tx.id } })}
      />
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Between you' }} />
      {others.length > 1 ? (
        <View style={styles.chips}>
          {others.map(({ member: m }) => (
            <Chip key={m.id} emoji={m.emoji} selected={m.id === otherId} onPress={() => setPicked(m.id)}>
              {m.name}
            </Chip>
          ))}
        </View>
      ) : null}

      <HeroCard>
        <View style={{ gap: 2 }}>
          <Overline color={dark.inkMuted}>{balance > 0 ? `${name} owes you` : balance < 0 ? `You owe ${name}` : `You and ${name}`}</Overline>
          {balance ? (
            <Money value={Math.abs(balance)} hero style={{ color: dark.ink, fontSize: 40 }} />
          ) : (
            <Text style={[type.display, { color: dark.ink }]}>All settled</Text>
          )}
        </View>
        {balance && theirs && mine ? (
          <Button mode="contained" icon="handshake-outline" onPress={settle}>
            Settle up
          </Button>
        ) : null}
        <View style={[styles.hairline, { backgroundColor: dark.hairline }]} />
        <Text style={[type.bodySm, { color: dark.inkMuted }]}>{period.label}</Text>
        <StatGroup>
          <StatTile label={`For ${name}`} amount={view.paidFor} compact />
          <StatTile label="You sent" amount={view.sent} compact />
          <StatTile label="Sent you" amount={view.received} compact />
        </StatGroup>
      </HeroCard>

      {!theirs ? (
        <Callout
          icon="bank-plus"
          title={`Add an account for ${name}`}
          body="It records money you send them and what they pay back, without counting it as spending or income."
          actions={
            <Button compact mode="contained" onPress={() => addMemberAccount(store, current.member)}>
              Add account
            </Button>
          }
        />
      ) : mine ? (
        <View style={styles.actions}>
          <Button mode="tonal" icon="arrow-up-right" onPress={() => record(mine.id, theirs.id)} style={{ flex: 1 }}>
            I sent money
          </Button>
          <Button mode="tonal" icon="arrow-down-left" onPress={() => record(theirs.id, mine.id)} style={{ flex: 1 }}>
            I got money
          </Button>
        </View>
      ) : null}

      {view.payments.length ? (
        <>
          <ListGroup title="Payments">{(showAll ? view.payments : view.payments.slice(0, FIRST)).map(row)}</ListGroup>
          {!showAll && view.payments.length > FIRST ? <Button onPress={() => setShowAll(true)}>{`Show all ${view.payments.length}`}</Button> : null}
        </>
      ) : null}
      <Text style={[type.bodySm, { color: p.inkMuted, marginHorizontal: space.xs }]}>
        {`To add something you paid for ${name}, record the expense and choose “${name}” under For. Only payments marked to be paid back change the balance.`}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  hairline: { height: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'row', gap: space.sm },
});
