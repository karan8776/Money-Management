import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, TouchableRipple, useTheme } from 'react-native-paper';

import { accountBalances, netWorth } from '@/repos/reports';
import { listMembers } from '@/repos/setup';
import { ACCOUNT_TYPES, accountIcon } from '@/seed/defaults';
import { Card, CategoryAvatar, Money, muted } from '@/ui/components';
import { useQuery } from '@/ui/data';

export default function Accounts() {
  const theme = useTheme();
  const balances = useQuery((s) => accountBalances(s));
  const members = useQuery(listMembers);
  const owner = (id: string | null) => (id ? members.find((m) => m.id === id)?.name ?? '' : 'Joint');

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Accounts' }} />
      <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent' }}>
        <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer }}>
          Net worth (what you have − what you owe)
        </Text>
        <Money value={netWorth(balances)} variant="headlineMedium" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }} />
        <Text variant="labelLarge" style={{ color: theme.colors.primary, marginTop: 4 }} onPress={() => router.push('/networth')}>
          See breakdown, trend & investments ›
        </Text>
      </Card>
      {ACCOUNT_TYPES.map((type) => {
        const list = balances.filter((b) => b.account.type === type.type);
        if (!list.length) return null;
        return (
          <View key={type.type} style={{ gap: 8 }}>
            <Text variant="labelLarge" style={[muted(theme), { marginTop: 8 }]}>
              {type.label}
            </Text>
            <Card padded={false}>
              {list.map((b, i) => (
                <TouchableRipple
                  key={b.account.id}
                  onPress={() =>
                    b.account.type === 'investment'
                      ? router.push({ pathname: '/networth/investment', params: { id: b.account.id } })
                      : b.account.type === 'loan'
                        ? router.push({ pathname: '/debts/loan', params: { id: b.account.id } })
                        : router.push({ pathname: '/accounts/edit', params: { id: b.account.id } })
                  }
                  style={i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant } : undefined}
                >
                  <View style={styles.row}>
                    <CategoryAvatar icon={accountIcon(b.account.type)} color={theme.colors.primary} size={36} />
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyLarge" style={{ fontWeight: '600' }}>
                        {b.account.name}
                        {b.account.isPrivate ? '  🔒' : ''}
                      </Text>
                      <Text variant="bodySmall" style={muted(theme)}>
                        {owner(b.account.ownerId)}
                        {b.account.isPrivate ? ' · private to this phone' : ''}
                      </Text>
                    </View>
                    <Money value={b.value} kind={b.value < 0 ? 'expense' : undefined} variant="bodyLarge" style={{ fontWeight: '600' }} />
                  </View>
                </TouchableRipple>
              ))}
            </Card>
          </View>
        );
      })}
      <Button mode="contained" icon="plus" style={{ marginTop: 12 }} onPress={() => router.push('/accounts/edit')}>
        Add account
      </Button>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 8, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
});
