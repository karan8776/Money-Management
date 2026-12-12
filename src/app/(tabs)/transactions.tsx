import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';
import { Chip, FAB, IconButton, Searchbar, Text, useTheme } from 'react-native-paper';

import type { Transaction, TxKind } from '@/db/schema';
import { formatDayHeading, today } from '@/domain/dates';
import { periodFor, shiftPeriod } from '@/domain/period';
import { listAccounts, listCategories, listMembers, monthStartDay } from '@/repos/setup';
import { listTransactions } from '@/repos/transactions';
import { CategoryAvatar, EmptyState, Money, muted, useTone } from '@/ui/components';
import { useQuery } from '@/ui/data';

export default function Activity() {
  const theme = useTheme();
  const t = useTone();
  const params = useLocalSearchParams<{ categoryId?: string; accountId?: string; from?: string; to?: string }>();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<TxKind | undefined>();
  const [memberId, setMemberId] = useState<string | undefined>();
  const [offset, setOffset] = useState(0);
  const [allTime, setAllTime] = useState(false);

  const startDay = useQuery(monthStartDay);
  const basePeriod = useMemo(() => {
    const p = params.from ? periodFor(params.from, startDay) : periodFor(today(), startDay);
    return shiftPeriod(p, -offset, startDay);
  }, [params.from, offset, startDay]);

  const categories = useQuery((s) => new Map(listCategories(s).map((c) => [c.id, c])));
  const accounts = useQuery((s) => new Map(listAccounts(s, true).map((a) => [a.id, a])));
  const members = useQuery(listMembers);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const txs = useQuery(
    (s) =>
      listTransactions(s, {
        from: allTime ? undefined : basePeriod.start,
        to: allTime ? undefined : basePeriod.end,
        kind,
        memberId,
        categoryId: params.categoryId,
        accountId: params.accountId,
        search,
        limit: 2000,
      }),
    [allTime, basePeriod, kind, memberId, params.categoryId, params.accountId, search],
  );

  const sections = useMemo(() => {
    const byDay = new Map<string, Transaction[]>();
    for (const tx of txs) {
      const list = byDay.get(tx.date) ?? [];
      list.push(tx);
      byDay.set(tx.date, list);
    }
    return [...byDay.entries()].map(([date, data]) => ({
      date,
      data,
      spent: data.filter((x) => x.kind === 'expense').reduce((s, x) => s + x.amount, 0),
    }));
  }, [txs]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const x of txs) {
      if (x.kind === 'income') income += x.amount;
      if (x.kind === 'expense') expense += x.amount;
    }
    return { income, expense };
  }, [txs]);

  const filterTitle = params.categoryId
    ? params.categoryId === 'none'
      ? 'Uncategorized'
      : categories.get(params.categoryId)?.name
    : params.accountId
      ? accounts.get(params.accountId)?.name
      : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: filterTitle ?? 'Activity' }} />
      <SectionList
        sections={sections}
        keyExtractor={(x) => x.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingBottom: 120, maxWidth: 720, width: '100%', alignSelf: 'center' }}
        ListHeaderComponent={
          <View style={{ padding: 16, gap: 10 }}>
            <Searchbar placeholder="Search shop, app or note" value={search} onChangeText={setSearch} style={{ borderRadius: 16 }} />
            <View style={styles.periodRow}>
              <IconButton icon="chevron-left" size={20} disabled={allTime} onPress={() => setOffset((o) => o + 1)} accessibilityLabel="Previous month" />
              <Text variant="titleSmall" style={{ fontWeight: '700' }}>
                {allTime ? 'All time' : basePeriod.rangeLabel}
              </Text>
              <IconButton
                icon="chevron-right"
                size={20}
                disabled={allTime || offset === 0}
                onPress={() => setOffset((o) => Math.max(0, o - 1))}
                accessibilityLabel="Next month"
              />
              <Chip compact selected={allTime} onPress={() => setAllTime((v) => !v)}>
                All time
              </Chip>
            </View>
            <View style={styles.chips}>
              {(['expense', 'income', 'transfer'] as const).map((k) => (
                <Chip key={k} compact selected={kind === k} onPress={() => setKind(kind === k ? undefined : k)}>
                  {k[0].toUpperCase() + k.slice(1)}
                </Chip>
              ))}
              {members.length > 1
                ? members.map((m) => (
                    <Chip key={m.id} compact selected={memberId === m.id} onPress={() => setMemberId(memberId === m.id ? undefined : m.id)}>
                      {`${m.emoji} ${m.name}`}
                    </Chip>
                  ))
                : null}
              {filterTitle ? (
                <Chip compact icon="close" onPress={() => router.setParams({ categoryId: undefined, accountId: undefined, from: undefined, to: undefined })}>
                  {filterTitle}
                </Chip>
              ) : null}
            </View>
            <View style={styles.totals}>
              <Text variant="bodyMedium" style={muted(theme)}>
                {txs.length} transactions
              </Text>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <Money value={totals.income} kind="income" variant="bodyMedium" signed />
                <Money value={totals.expense} kind="expense" variant="bodyMedium" signed />
              </View>
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            icon="format-list-bulleted"
            title={search || kind || memberId ? 'Nothing matches' : 'No transactions here yet'}
            body="Tap + to add one. It takes a few seconds."
          />
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.dayHeader}>
            <Text variant="labelLarge" style={muted(theme)}>
              {formatDayHeading(section.date)}
            </Text>
            {section.spent ? <Money value={section.spent} variant="labelLarge" style={muted(theme)} /> : null}
          </View>
        )}
        renderItem={({ item }) => {
          const c = item.categoryId ? categories.get(item.categoryId) : undefined;
          const acc = accounts.get(item.accountId);
          const to = item.toAccountId ? accounts.get(item.toAccountId) : undefined;
          const m = item.memberId ? memberMap.get(item.memberId) : undefined;
          const title = item.kind === 'transfer' ? `${acc?.name ?? '?'} → ${to?.name ?? '?'}` : item.merchant || c?.name || 'Uncategorized';
          const sub = [item.kind === 'transfer' ? 'Transfer' : item.merchant ? c?.name : null, item.kind !== 'transfer' ? acc?.name : null, m ? `${m.emoji} ${m.name}` : null, item.note]
            .filter(Boolean)
            .join(' · ');
          return (
            <Pressable
              onPress={() => router.push({ pathname: '/add', params: { id: item.id } })}
              style={({ pressed }) => [styles.item, { backgroundColor: pressed ? theme.colors.surfaceVariant : theme.colors.surface }]}
              accessibilityRole="button"
            >
              <CategoryAvatar
                icon={item.kind === 'transfer' ? 'swap-horizontal' : c?.icon ?? 'help-circle-outline'}
                color={item.kind === 'transfer' ? t.transfer : c?.color ?? '#94A3B8'}
              />
              <View style={{ flex: 1 }}>
                <Text variant="bodyLarge" style={{ fontWeight: '600' }} numberOfLines={1}>
                  {title}
                </Text>
                <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
                  {sub}
                  {item.source === 'recurring' ? ' · 🔁' : ''}
                  {!item.isShared ? ' · personal' : ''}
                </Text>
              </View>
              <Money
                value={item.amount}
                kind={item.kind === 'expense' ? 'expense' : item.kind === 'income' ? 'income' : 'transfer'}
                signed={item.kind !== 'transfer'}
                variant="bodyLarge"
                style={{ fontWeight: '600' }}
              />
            </Pressable>
          );
        }}
      />
      <FAB icon="plus" style={styles.fab} onPress={() => router.push('/add')} accessibilityLabel="Add transaction" />
    </View>
  );
}

const styles = StyleSheet.create({
  periodRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  totals: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  dayHeader: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  fab: { position: 'absolute', right: 16, bottom: 16 },
});
