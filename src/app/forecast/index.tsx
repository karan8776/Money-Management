import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Button, HelperText, SegmentedButtons, Text, TextInput, useTheme } from 'react-native-paper';

import { addDays, formatDate, today } from '@/domain/dates';
import type { Forecast, ForecastEvent } from '@/domain/forecast';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { ONE_OFF_LIMIT } from '@/domain/patterns';
import { cashFlow, forecastKeepSetting, RATE_DAYS, setForecastKeep, type CashFlow } from '@/repos/forecast';
import { NetWorthLine } from '@/ui/charts';
import { Card, EmptyState, Icon, Money, muted, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';

export default function CashFlowForecast() {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const hidden = useHideAmounts();
  const todayISO = today();
  const cf = useQuery((s) => cashFlow(s, todayISO), [todayISO]);
  const money = (p: number, opts: { compact?: boolean; showPlus?: boolean } = {}) => (hidden ? '₹ ••••' : formatINR(p, opts));

  if (!cf) {
    return (
      <View style={[styles.screen, { flex: 1, backgroundColor: theme.colors.background }]}>
        <Stack.Screen options={{ title: 'Cash-flow forecast' }} />
        <Card>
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
        </Card>
      </View>
    );
  }

  const f = cf.forecast;
  const last = formatDate(cf.lastDay, false);
  const nextIn = cf.events.find((e) => e.amount > 0 && f.pinchDate !== null && e.date > f.pinchDate);

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Cash-flow forecast' }} />

      <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 4 }}>
        <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.85 }}>
          {f.safeToday !== null ? 'Safe to spend today' : `Expected on ${last}`}
        </Text>
        <Money
          value={f.safeToday ?? f.endBalance}
          variant="displaySmall"
          style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }}
        />
        <Text variant="bodyMedium" style={{ color: theme.colors.onPrimaryContainer }}>
          {heroLine(cf, money, nextIn)}
        </Text>
        <View style={styles.stats}>
          <Stat label="Now" value={cf.balance} />
          {f.safeToday !== null ? <Stat label={`On ${last}`} value={f.endBalance} /> : null}
          <Stat label={`Lowest · ${formatDate(f.lowest.date, false)}`} value={f.lowest.balance} />
        </View>
      </Card>

      <StatusCard cf={cf} money={money} />

      {f.days.length > 1 ? (
        <>
          <SectionTitle title="Balance day by day" />
          <Card>
            <NetWorthLine
              data={f.days.map((d) => ({ label: formatDate(d.date, false), value: d.balance }))}
              width={Math.min(width, 720) - 64}
              points={f.days.length <= 12}
            />
            <Text variant="bodySmall" style={[muted(theme), { marginTop: 8 }]}>
              Cash after card dues at the end of each day, at your usual spending.
            </Text>
          </Card>
        </>
      ) : null}

      <SectionTitle title="How it adds up" />
      <Card padded={false}>
        <Line label="Cash after card dues today" value={cf.balance} first />
        <Line label="Money coming in" value={f.moneyIn} sign="+" />
        <Line label="Bills, EMIs & SIPs" value={f.billsOut} sign="-" />
        <Line
          label="Usual spending"
          detail={`${money(cf.dailySpend)} a day × ${f.daysLeft} ${f.daysLeft === 1 ? 'day' : 'days'}${cf.spentToday ? `, less ${money(cf.spentToday)} spent today` : ''}`}
          value={f.expectedSpend}
          sign="-"
        />
        <Line label={`Expected on ${last}`} value={f.endBalance} total />
      </Card>

      <SectionTitle
        title={`Coming up until ${last}`}
        action={
          <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => router.push('/recurring')}>
            Manage
          </Text>
        }
      />
      <Card padded={false}>
        {cf.events.length ? (
          cf.events.map((e, i) => <EventRow key={e.key} event={e} first={i === 0} />)
        ) : (
          <EmptyState
            icon="calendar-blank-outline"
            title="Nothing scheduled"
            body="Add salary, rent, EMIs and SIPs under Recurring & bills, and the forecast counts each on its date."
            action={
              <Button mode="contained-tonal" icon="plus" onPress={() => router.push('/recurring/edit')}>
                Add a recurring item
              </Button>
            }
          />
        )}
      </Card>

      <KeepCard cf={cf} />

      {cf.untracked.length || cf.rough || cf.oneOffs.count ? <SectionTitle title="Make it sharper" /> : null}
      {cf.untracked.map((u) => (
        <Card key={u.categoryId} style={{ gap: 8 }}>
          <View style={[styles.row, { gap: 10, alignItems: 'flex-start' }]}>
            <Icon name="calendar-plus" color={theme.colors.primary} size={20} />
            <Text variant="bodyMedium" style={{ flex: 1 }}>
              {u.name} (about {money(u.perMonth)} a month) is paid by hand, so the forecast spreads it over the month. Add it as a recurring bill
              and it is counted on its date instead.
            </Text>
          </View>
          <Button
            mode="contained-tonal"
            style={{ alignSelf: 'flex-start' }}
            onPress={() => router.push({ pathname: '/recurring/edit', params: { name: u.name, categoryId: u.categoryId } })}
          >
            {`Add ${u.name.toLowerCase()} as a bill`}
          </Button>
        </Card>
      ))}
      {cf.rough || cf.oneOffs.count ? (
        <Card style={{ gap: 8 }}>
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
        </Card>
      ) : null}

      <Text variant="bodySmall" style={[muted(theme), { paddingHorizontal: 4 }]}>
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
  const theme = useTheme();
  const t = useTone();
  const f: Forecast = cf.forecast;
  if (f.status === 'ok') return null;
  const short = f.status === 'short';
  const color = short ? t.expense : t.warning;
  const income = cf.events.find((e) => e.amount > 0 && e.date > f.lowest.date);
  const title = short ? `Money may run short around ${formatDate(f.lowest.date, false)}` : `On course to end ${money((f.keep ?? 0) - f.endBalance)} below target`;
  const body = short
    ? `At your usual spending, cash after card dues falls to ${money(f.lowest.balance)}${income ? ` before ${income.name} on ${formatDate(income.date, false)}` : ''}. Spend less until then, or move money in from savings.`
    : `You expect ${money(f.endBalance)} on ${formatDate(cf.lastDay, false)} against ${keepPhrase(cf, money)}. Keep day-to-day spending near ${money(
        f.perDay ?? 0,
      )} a day to get there.`;
  return (
    <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', borderColor: color }}>
      <View style={[styles.icon, { backgroundColor: `${color}1F` }]}>
        <Icon name={short ? 'alert-circle-outline' : 'trending-down'} color={color} size={22} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="titleSmall" style={{ fontWeight: '700' }}>
          {title}
        </Text>
        <Text variant="bodyMedium" style={muted(theme)}>
          {body}
        </Text>
      </View>
    </Card>
  );
}

function KeepCard({ cf }: { cf: CashFlow }) {
  const theme = useTheme();
  const store = useStore();
  const hidden = useHideAmounts();
  const setting = useQuery(forecastKeepSetting);
  const [mode, setMode] = useState<'start' | 'amount'>(setting !== null || !cf.coversMonth ? 'amount' : 'start');
  const [amount, setAmount] = useState(setting !== null ? paiseToInput(setting) : '');
  const [error, setError] = useState<string | null>(null);
  const last = formatDate(cf.lastDay, false);

  function choose(m: string) {
    setError(null);
    setMode(m as 'start' | 'amount');
    if (m === 'start') setForecastKeep(store, null);
  }

  function save() {
    const p = parseRupeesToPaise(amount);
    if (p === null) return setError('Enter an amount, like 25000.');
    setError(null);
    setForecastKeep(store, p);
  }

  return (
    <>
      <SectionTitle title={`Keep at least, on ${last}`} />
      <Card style={{ gap: 12 }}>
        <SegmentedButtons
          value={mode}
          onValueChange={choose}
          buttons={[
            { value: 'start', label: 'Month’s start', disabled: !cf.coversMonth },
            { value: 'amount', label: 'Fixed amount' },
          ]}
        />
        {mode === 'start' ? (
          <Text variant="bodyMedium" style={muted(theme)}>
            {`End the month with the ${hidden ? '₹ ••••' : formatINR(cf.startBalance)} you had when it began, so spending comes out of this month’s income, not your savings.`}
          </Text>
        ) : (
          <>
            <View style={[styles.row, { gap: 8 }]}>
              <TextInput
                mode="outlined"
                dense
                label="₹"
                keyboardType="decimal-pad"
                value={amount}
                onChangeText={setAmount}
                onSubmitEditing={save}
                style={{ flex: 1 }}
              />
              <Button mode="contained" onPress={save}>
                Save
              </Button>
            </View>
            <Text variant="bodySmall" style={muted(theme)}>
              {cf.coversMonth
                ? 'For example your emergency money, or what you started with plus what you want to save this month.'
                : 'Your records start this month, so the opening amount isn’t known. Enter what should be left in the bank, for example your emergency money.'}
            </Text>
          </>
        )}
        {error ? <HelperText type="error">{error}</HelperText> : null}
      </Card>
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelMedium" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }} numberOfLines={1}>
        {label}
      </Text>
      <Money value={value} compact variant="titleMedium" style={{ fontWeight: '700', color: theme.colors.onPrimaryContainer }} />
    </View>
  );
}

function Line({
  label,
  detail,
  value,
  sign,
  first,
  total,
}: {
  label: string;
  detail?: string;
  value: number;
  sign?: '+' | '-';
  first?: boolean;
  total?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.listRow, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
      <View style={{ flex: 1 }}>
        <Text variant="bodyMedium" style={{ fontWeight: total ? '700' : '500' }}>
          {label}
        </Text>
        {detail ? (
          <Text variant="bodySmall" style={muted(theme)}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Money
        value={sign === '-' ? -value : value}
        kind={sign === '+' ? 'income' : sign === '-' ? 'expense' : total ? 'auto' : undefined}
        showPlus={sign === '+'}
        variant={total ? 'titleMedium' : 'bodyMedium'}
        style={{ fontWeight: total ? '800' : '600' }}
      />
    </View>
  );
}

function EventRow({ event, first }: { event: ForecastEvent; first: boolean }) {
  const theme = useTheme();
  const t = useTone();
  const icon = event.overdue ? 'alert-circle-outline' : event.amount > 0 ? 'arrow-down-circle-outline' : 'calendar';
  const color = event.overdue ? t.expense : event.amount > 0 ? t.income : theme.colors.onSurfaceVariant;
  return (
    <View style={[styles.listRow, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
      <Icon name={icon} color={color} />
      <View style={{ flex: 1 }}>
        <Text variant="bodyMedium" style={{ fontWeight: '600' }} numberOfLines={1}>
          {event.name}
        </Text>
        <Text variant="bodySmall" style={muted(theme)}>
          {event.overdue ? 'Overdue: not marked paid' : formatDate(event.date, false)}
          {event.kind === 'transfer' ? ' · transfer' : ''}
          {event.ruleId === null ? ' · entered ahead' : ''}
        </Text>
      </View>
      <Money value={event.amount} kind={event.amount > 0 ? 'income' : 'expense'} showPlus variant="bodyMedium" style={{ fontWeight: '600' }} />
    </View>
  );
}

/** A short explanation; amounts in it are already masked by the caller when hidden. */
function Note({ icon, children }: { icon: string; children: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { gap: 10, alignItems: 'flex-start' }]}>
      <Icon name={icon} color={theme.colors.onSurfaceVariant} size={20} />
      <Text variant="bodyMedium" style={[muted(theme), { flex: 1 }]}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  stats: { flexDirection: 'row', marginTop: 12, gap: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
