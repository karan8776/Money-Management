import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { goalViews, lastMonthSurplus } from '@/repos/goals';
import { GOAL_TEMPLATES } from '@/seed/defaults';
import { EmptyState, Money } from '@/ui/components';
import { useHideAmounts, useQuery } from '@/ui/data';
import { GoalRow } from '@/ui/goal-card';
import { Button, Callout, Chip, HeroCard, Overline, Section } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, space, type } from '@/ui/tokens';

export default function Goals() {
  const p = useTokens();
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
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Goals' }} />
      {active.length === 0 ? (
        <Section>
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
        </Section>
      ) : (
        <>
          <HeroCard>
            <Overline color={dark.inkMuted}>To stay on track, put away each month</Overline>
            <Money value={needed} hero style={{ color: dark.ink, fontSize: 40 }} />
            <Text style={[type.bodySm, { color: dark.inkMuted }]}>
              {pace > 0
                ? `Recently you added about ${hidden ? '••••' : formatINR(pace, { compact: true })} a month to these goals.`
                : 'Link SIP or savings accounts to goals, or set money aside, to track your pace.'}
            </Text>
          </HeroCard>

          {surplus.unassigned > 0 && open.length > 0 ? (
            <Callout
              tone="success"
              icon="piggy-bank-outline"
              title={`${surplus.period.label} left ${hidden ? '₹ ••••' : formatINR(surplus.unassigned, { compact: true })} over`}
              body="Put it towards your goals before it gets spent."
              actions={
                <Button mode="tonal" icon="arrow-right" onPress={() => router.push('/goals/assign')}>
                  Assign
                </Button>
              }
            />
          ) : null}

          <Section title="Your goals">
            {active.map((v) => (
              <GoalRow key={v.goal.id} view={v} />
            ))}
          </Section>
        </>
      )}

      <Button mode="contained" icon="plus" style={styles.stretch} onPress={() => router.push('/goals/edit')}>
        New goal
      </Button>

      {archived.length ? (
        <>
          <Button icon={showArchived ? 'chevron-up' : 'archive-outline'} onPress={() => setShowArchived((v) => !v)} style={styles.center}>
            {showArchived ? 'Hide archived' : `Archived (${archived.length})`}
          </Button>
          {showArchived ? (
            <Section title="Archived">
              {archived.map((v) => (
                <GoalRow key={v.goal.id} view={v} />
              ))}
            </Section>
          ) : null}
        </>
      ) : null}

      <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
        Projections assume steady returns and inflation; real markets move around. General guidance, not investment advice.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center' },
  stretch: { alignSelf: 'stretch' },
  center: { alignSelf: 'center', marginTop: -space.md },
});
