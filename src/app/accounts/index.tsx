import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { accountBalances, netWorth } from '@/repos/reports';
import { listMembers } from '@/repos/setup';
import { ACCOUNT_TYPES, accountIcon } from '@/seed/defaults';
import { CategoryAvatar, Money } from '@/ui/components';
import { useQuery } from '@/ui/data';
import { Button, HeroCard, ListGroup, ListRow, Overline } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, space, type } from '@/ui/tokens';

export default function Accounts() {
  const p = useTokens();
  // Accounts you only send money to are listed, but not counted.
  const all = useQuery((s) => accountBalances(s, undefined, { untracked: true }));
  const balances = all.filter((b) => b.account.tracked);
  const members = useQuery(listMembers);
  const owner = (id: string | null) => (id ? (members.find((m) => m.id === id)?.name ?? '') : 'Joint');

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Accounts' }} />
      <HeroCard>
        <Overline color={dark.inkMuted}>Net worth · what you have − what you owe</Overline>
        <Money value={netWorth(balances)} hero style={{ color: dark.ink, fontSize: 40 }} />
        <Button mode="text" icon="chart-areaspline" onPress={() => router.push('/networth')} style={styles.heroLink}>
          Breakdown, trend & investments
        </Button>
      </HeroCard>
      {ACCOUNT_TYPES.map((t) => {
        const list = all.filter((b) => b.account.type === t.type);
        if (!list.length) return null;
        return (
          <ListGroup key={t.type} title={t.label}>
            {list.map((b) => (
              <ListRow
                key={b.account.id}
                left={<CategoryAvatar icon={accountIcon(b.account.type)} color={p.mode === 'dark' ? p.lime : p.link} size={36} />}
                title={`${b.account.name}${b.account.isPrivate ? '  🔒' : ''}`}
                description={`${owner(b.account.ownerId)}${b.account.isPrivate ? ' · private to this phone' : ''}${b.account.tracked ? '' : ' · balance not tracked'}`}
                right={
                  !b.account.tracked ? undefined : <Money value={b.value} kind={b.value < 0 ? 'expense' : undefined} style={[type.amount, b.value < 0 ? null : { color: p.ink }]} />
                }
                chevron
                onPress={() =>
                  b.account.type === 'investment'
                    ? router.push({ pathname: '/networth/investment', params: { id: b.account.id } })
                    : b.account.type === 'loan'
                      ? router.push({ pathname: '/debts/loan', params: { id: b.account.id } })
                      : router.push({ pathname: '/accounts/edit', params: { id: b.account.id } })
                }
              />
            ))}
          </ListGroup>
        );
      })}
      <Button mode="contained" icon="plus" style={styles.stretch} onPress={() => router.push('/accounts/edit')}>
        Add account
      </Button>
      <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center', marginTop: -space.md }]}>
        Bank, cash, cards, wallets, investments and loans
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  heroLink: { marginLeft: -12, marginTop: -space.sm },
  stretch: { alignSelf: 'stretch' },
});
