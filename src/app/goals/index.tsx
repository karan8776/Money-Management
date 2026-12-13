import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Text, useTheme } from 'react-native-paper';

import { today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { goalViews, lastMonthSurplus } from '@/repos/goals';
import { GOAL_TEMPLATES } from '@/seed/defaults';
import { Card, EmptyState, Icon, Money, muted, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery } from '@/ui/data';
import { GoalRow } from '@/ui/goal-card';

export default function Goals() {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const todayISO = today();
  const [showArchived, setShowArchived] = useState(false);
  const views = useQuery((s) => goalViews(s, todayISO, true), [todayISO]);
  const surplus = useQuery((s) => lastMonthSurplus(s, todayISO), [todayISO]);

  const active = views.filter((v) => !v.goal.archived);
  const archived = views.filter((v) => v.goal.archived);
  const open = active.filter((v) => v.plan.status !== 'achieved');
  const needed = open.reduce((s, v) => s + v.plan.monthlyNeeded, 0);
  const pace = open.reduce((s, v) => s + v.monthlyPace, 0);

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Goals' }} />
      {active.length === 0 ? (
        <Card>
          <EmptyState
            icon="flag-checkered"
            title="What are you saving for?"
            body="Pick a goal. The app works out what it will cost then (with inflation) and how much to put away each month."
          />
          <View style={styles.chips}>
            {GOAL_TEMPLATES.map((g) => (
              <Chip key={g.kind} icon={g.icon} onPress={() => router.push({ pathname: '/goals/edit', params: { kind: g.kind } })}>
                {g.name}
              </Chip>
            ))}
          </View>
        </Card>
      ) : (
        <>
          <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent' }}>
            <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer }}>
              To stay on track, put away each month
            </Text>
            <Money value={needed} variant="headlineMedium" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }} />
            <Text variant="bodyMedium" style={{ color: theme.colors.onPrimaryContainer }}>
              {pace > 0
                ? `Recently you added about ${hidden ? '••••' : formatINR(pace, { compact: true })} a month to these goals.`
                : 'Link SIP or savings accounts to goals, or set money aside, to track your pace.'}
            </Text>
          </Card>

          {surplus.unassigned > 0 && open.length > 0 ? (
            <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
              <View style={[styles.icon, { backgroundColor: `${t.income}1F` }]}>
                <Icon name="piggy-bank-outline" color={t.income} />
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="titleSmall" style={{ fontWeight: '700' }}>
                  {surplus.period.label} left {hidden ? '₹ ••••' : formatINR(surplus.unassigned, { compact: true })} over
                </Text>
                <Text variant="bodySmall" style={muted(theme)}>
                  Put it towards your goals before it gets spent.
                </Text>
              </View>
              <Button mode="contained-tonal" onPress={() => router.push('/goals/assign')}>
                Assign
              </Button>
            </Card>
          ) : null}

          <SectionTitle title="Your goals" />
          <Card>
            <View style={{ gap: 4 }}>
              {active.map((v) => (
                <GoalRow key={v.goal.id} view={v} />
              ))}
            </View>
          </Card>
        </>
      )}

      <Button mode="contained" icon="plus" style={{ marginTop: 8 }} onPress={() => router.push('/goals/edit')}>
        New goal
      </Button>

      {archived.length ? (
        <>
          <Button onPress={() => setShowArchived((v) => !v)}>{showArchived ? 'Hide archived' : `Archived (${archived.length})`}</Button>
          {showArchived ? (
            <Card>
              {archived.map((v) => (
                <GoalRow key={v.goal.id} view={v} />
              ))}
            </Card>
          ) : null}
        </>
      ) : null}

      <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center', marginTop: 8 }]}>
        Projections assume steady returns and inflation; real markets move around. General guidance, not investment advice.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 8, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
