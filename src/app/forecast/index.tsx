import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { addDays, formatDate, today } from '@/domain/dates';
import type { Forecast, ForecastEvent } from '@/domain/forecast';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { ONE_OFF_LIMIT } from '@/domain/patterns';
import { cashFlow, forecastKeepSetting, RATE_DAYS, setForecastKeep, type CashFlow } from '@/repos/forecast';
import { NetWorthLine } from '@/ui/charts';
import { EmptyState, Icon, Money } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { Button, Callout, Field, HeroCard, Hint, ListGroup, ListRow, Overline, Section, SegmentedControl, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, space, type } from '@/ui/tokens';

export default function CashFlowForecast() {
  const p = useTokens();
  const hidden = useHideAmounts();
  const todayISO = today();
  const cf = useQuery((s) => cashFlow(s, todayISO), [todayISO]);
  const money = (n: number, opts: { compact?: boolean; showPlus?: boolean } = {}) => (hidden ? '₹ ••••' : formatINR(n, opts));

  if (!cf) {
    return (
      <View style={[styles.screen, { flex: 1, backgroundColor: p.bg }]}>
        <Stack.Screen options={{ title: 'Cash-flow forecast' }} />
        <Section>
          <EmptyState
            icon="bank-outline"
            title="Add a bank account first"
            body="The forecast follows the money in your bank accounts, cash and wallets, less what you owe on cards."
            action={
              <Button mode="contained" icon="plus" onPress={() => router.push('/accounts/edit')}>
                Add an account
              </Button>
            }
          />
        </Section>
      </View>
    );
  }

  const f = cf.forecast;
  const last = formatDate(cf.lastDay, false);
  const nextIn = cf.events.find((e) => e.amount > 0 && f.pinchDate !== null && e.date > f.pinchDate);

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Cash-flow forecast' }} />

      <HeroCard>
        <Overline color={dark.inkMuted}>{f.safeToday !== null ? 'Safe to spend today' : `Expected on ${last}`}</Overline>
        <Money value={f.safeToday ?? f.endBalance} hero style={{ color: dark.ink, fontSize: 40 }} />
        <Text style={[type.bodySm, { color: dark.inkMuted }]}>{heroLine(cf, money, nextIn)}</Text>
        <StatGroup style={{ marginTop: space.lg }}>
          <StatTile label="Now" amount={cf.balance} compact />
          {f.safeToday !== null ? <StatTile label={`On ${last}`} amount={f.endBalance} compact /> : null}
          <StatTile label={`Low · ${formatDate(f.lowest.date, false)}`} amount={f.lowest.balance} compact />
        </StatGroup>
      </HeroCard>

      <StatusCard cf={cf} money={money} />

      {f.days.length > 1 ? (
        <Section title="Balance day by day" footnote="Cash after card dues at the end of each day, at your usual spending.">
          <NetWorthLine data={f.days.map((d) => ({ label: formatDate(d.date, false), value: d.balance }))} points={f.days.length <= 12} />
        </Section>
      ) : null}

      <ListGroup title="How it adds up" inset={space.lg}>
        <Line label="Cash after card dues today" value={cf.balance} />
        <Line label="Money coming in" value={f.moneyIn} sign="+" />
        <Line label="Bills, EMIs & SIPs" value={f.billsOut} sign="-" />
        <Line
          label="Usual spending"
          detail={`${money(cf.dailySpend)} a day × ${f.daysLeft} ${f.daysLeft === 1 ? 'day' : 'days'}${cf.spentToday ? `, less ${money(cf.spentToday)} spent today` : ''}`}
          value={f.expectedSpend}
          sign="-"
        />
        <Line label={`Expected on ${last}`} value={f.endBalance} total />
      </ListGroup>

      {cf.events.length ? (
        <ListGroup title={`Coming up until ${last}`}>
          {cf.events.map((e) => (
            <EventRow key={e.key} event={e} />
          ))}
          <ListRow icon="calendar-sync-outline" title="Manage recurring & bills" onPress={() => router.push('/recurring')} />
        </ListGroup>
      ) : (
        <Section title={`Coming up until ${last}`}>
          <EmptyState
            icon="calendar-blank-outline"
            title="Nothing scheduled"
            body="Add salary, rent, EMIs and SIPs under Recurring & bills, and the forecast counts each on its date."
            action={
              <Button mode="tonal" icon="plus" onPress={() => router.push('/recurring/edit')}>
                Add a recurring item
              </Button>
            }
          />
        </Section>
      )}

      <KeepCard cf={cf} />

      {cf.untracked.length || cf.rough || cf.oneOffs.count ? (
        <View style={{ gap: space.md }}>
          <Overline style={{ marginLeft: space.xs }}>Make it sharper</Overline>
          {cf.untracked.map((u) => (
            <Callout
              key={u.categoryId}
              tone="brand"
              icon="calendar-plus"
              title={`Add ${u.name.toLowerCase()} as a bill`}
              body={`${u.name} (about ${money(u.perMonth)} a month) is paid by hand, so the forecast spreads it over the month. As a recurring bill it is counted on its date instead.`}
              actions={
                <Button
                  mode="tonal"
                  icon="plus"
                  onPress={() => router.push({ pathname: '/recurring/edit', params: { name: u.name, categoryId: u.categoryId } })}
                >
                  Add bill
                </Button>
              }
            />
          ))}
          {cf.rough || cf.oneOffs.count ? (
            <Section>
              {cf.rough ? (
                <Note icon="timer-sand">
                  {cf.historyDays
                    ? `Usual spending is based on only ${cf.historyDays} ${cf.historyDays === 1 ? 'day' : 'days'} so far; it settles after two weeks.`
                    : 'No spending recorded yet, so only recurring items are counted. Record what you spend, or import a bank statement.'}
                </Note>
              ) : null}
              {cf.oneOffs.count ? (
                <Note icon="filter-remove-outline">
                  {`${cf.oneOffs.count === 1 ? 'One large spend' : `${cf.oneOffs.count} large spends`} of ${formatINR(ONE_OFF_LIMIT)} or more (${money(
                    cf.oneOffs.total,
                  )} in all) ${cf.oneOffs.count === 1 ? 'is' : 'are'} treated as one-off and left out of usual spending.`}
                </Note>
              ) : null}
            </Section>
          ) : null}
        </View>
      ) : null}

      <Text style={[type.bodySm, { color: p.inkMuted, paddingHorizontal: space.xs }]}>
        {`Counts ${cf.accounts.map((a) => a.account.name).join(', ')}. Moving money between them (a card bill, a cash withdrawal) changes nothing. Recurring items and future-dated entries are counted on their dates; usual spending is your day-to-day average over the last ${Math.round(
          RATE_DAYS / 30,
        )} months, leaving out recurring items and one-off spends. Income that isn’t set up as recurring is not expected. This is an estimate, not financial advice.`}
      </Text>
    </ScrollView>
  );
}

function heroLine(cf: CashFlow, money: (p: number) => string, nextIn: ForecastEvent | undefined): string {
  const f = cf.forecast;
  const last = formatDate(cf.lastDay, false);
  if (f.perDay === null) return 'Set how much to keep at month end (below) to see what is safe to spend each day.';
  if (f.perDay <= 0) {
    return f.limitedBy === 'budget'
      ? 'The monthly budget is used up, counting the bills still to come.'
      : `Nothing to spare: bills and usual spending already take the month below ${cf.keepBasis === 'start' ? 'where it started' : 'the amount to keep'}.`;
  }
  const base = `About ${money(f.perDay)} a day`;
  if (f.limitedBy === 'budget') return `${base} keeps you within the monthly budget, after the bills still to come.`;
  if (f.pinchDate && f.pinchDate < cf.lastDay) {
    const until = formatDate(addDays(f.pinchDate, 1), false);
    return `${base} until ${until}${nextIn ? `, when ${nextIn.name} comes in` : ''}, so the money lasts.`;
  }
  return `${base} until ${last}, ending with ${keepPhrase(cf, money)}.`;
}

function keepPhrase(cf: CashFlow, money: (p: number) => string): string {
  return cf.keepBasis === 'start' ? 'what you started the month with' : `${money(cf.forecast.keep ?? 0)} left`;
}

function StatusCard({ cf, money }: { cf: CashFlow; money: (p: number) => string }) {
  const f: Forecast = cf.forecast;
  if (f.status === 'ok') return null;
  const short = f.status === 'short';
  const income = cf.events.find((e) => e.amount > 0 && e.date > f.lowest.date);
  const title = short
    ? `Money may run short around ${formatDate(f.lowest.date, false)}`
    : `On course to end ${money((f.keep ?? 0) - f.endBalance)} below target`;
  const body = short
    ? `At your usual spending, cash after card dues falls to ${money(f.lowest.balance)}${income ? ` before ${income.name} on ${formatDate(income.date, false)}` : ''}. Spend less until then, or move money in from savings.`
    : `You expect ${money(f.endBalance)} on ${formatDate(cf.lastDay, false)} against ${keepPhrase(cf, money)}. Keep day-to-day spending near ${money(
        f.perDay ?? 0,
      )} a day to get there.`;
  return <Callout tone={short ? 'danger' : 'warning'} icon={short ? 'alert-circle-outline' : 'trending-down'} title={title} body={body} />;
}

function KeepCard({ cf }: { cf: CashFlow }) {
  const p = useTokens();
  const store = useStore();
  const hidden = useHideAmounts();
  const setting = useQuery(forecastKeepSetting);
  const [mode, setMode] = useState<'start' | 'amount'>(setting !== null || !cf.coversMonth ? 'amount' : 'start');
  const [amount, setAmount] = useState(setting !== null ? paiseToInput(setting) : '');
  const [error, setError] = useState<string | null>(null);
  const last = formatDate(cf.lastDay, false);

  function choose(m: 'start' | 'amount') {
    setError(null);
    setMode(m);
    if (m === 'start') setForecastKeep(store, null);
  }

  function save() {
    const paise = parseRupeesToPaise(amount);
    if (paise === null) return setError('Enter an amount, like 25000.');
    setError(null);
    setForecastKeep(store, paise);
  }

  return (
    <Section title={`Keep at least, on ${last}`}>
      <SegmentedControl
        value={mode}
        onValueChange={choose}
        buttons={[
          { value: 'start', label: 'Month’s start', disabled: !cf.coversMonth },
          { value: 'amount', label: 'Fixed amount' },
        ]}
      />
      {mode === 'start' ? (
        <Text style={[type.bodySm, { color: p.inkMuted }]}>
          {`End the month with the ${hidden ? '₹ ••••' : formatINR(cf.startBalance)} you had when it began, so spending comes out of this month’s income, not your savings.`}
        </Text>
      ) : (
        <>
          <View style={[styles.row, { gap: space.sm }]}>
            <Field dense label="₹" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} onSubmitEditing={save} style={{ flex: 1 }} />
            <Button mode="contained" onPress={save}>
              Save
            </Button>
          </View>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>
            {cf.coversMonth
              ? 'For example your emergency money, or what you started with plus what you want to save this month.'
              : 'Your records start this month, so the opening amount isn’t known. Enter what should be left in the bank, for example your emergency money.'}
          </Text>
        </>
      )}
      <Hint error>{error}</Hint>
    </Section>
  );
}

function Line({ label, detail, value, sign, total }: { label: string; detail?: string; value: number; sign?: '+' | '-'; total?: boolean }) {
  const p = useTokens();
  return (
    <View style={styles.listRow}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[total ? type.titleSm : type.body, { color: p.ink }]}>{label}</Text>
        {detail ? <Text style={[type.bodySm, { color: p.inkMuted }]}>{detail}</Text> : null}
      </View>
      <Money
        value={sign === '-' ? -value : value}
        kind={sign === '+' ? 'income' : sign === '-' ? 'expense' : total ? 'auto' : undefined}
        showPlus={sign === '+'}
        style={[type.amount, total ? { fontSize: 18 } : null, sign || total ? null : { color: p.ink }]}
      />
    </View>
  );
}

function EventRow({ event }: { event: ForecastEvent }) {
  const p = useTokens();
  const icon = event.overdue ? 'alert-circle-outline' : event.amount > 0 ? 'arrow-down-circle-outline' : 'calendar';
  const color = event.overdue ? p.danger : event.amount > 0 ? p.positive : p.inkMuted;
  return (
    <ListRow
      icon={icon}
      iconColor={color}
      title={event.name}
      description={`${event.overdue ? 'Overdue: not marked paid' : formatDate(event.date, false)}${event.kind === 'transfer' ? ' · transfer' : ''}${event.ruleId === null ? ' · entered ahead' : ''}`}
      right={<Money value={event.amount} kind={event.amount > 0 ? 'income' : 'expense'} showPlus style={type.amount} />}
    />
  );
}

/** A short explanation; amounts in it are already masked by the caller when hidden. */
function Note({ icon, children }: { icon: string; children: string }) {
  const p = useTokens();
  return (
    <View style={[styles.row, { gap: space.md, alignItems: 'flex-start' }]}>
      <Icon name={icon} color={p.inkMuted} size={20} />
      <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 56 },
});
