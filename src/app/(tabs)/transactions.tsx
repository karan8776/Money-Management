import { FlashList } from '@shopify/flash-list';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Transaction, TxKind } from '@/db/schema';
import { formatDayHeading, today } from '@/domain/dates';
import { periodFor, shiftPeriod } from '@/domain/period';
import { listAccounts, listCategories, listMembers, monthStartDay } from '@/repos/setup';
import { deleteTransaction, duplicateTransaction, listTransactions } from '@/repos/transactions';
import { CategoryAvatar, EmptyState, Icon, Money, useTone } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { useDeferredDelete } from '@/ui/deferred-delete';
import { haptic } from '@/ui/haptics';
import { Chip, IconButton, StatGroup, StatTile } from '@/ui/kit';
import { useTabBarInset } from '@/ui/tab-bar';
import { useTokens } from '@/ui/theme';
import { Toast } from '@/ui/toast';
import { layout, radius, space, type } from '@/ui/tokens';
import { SwipeRow } from '@/ui/tx-row';

type Row =
  | { type: 'day'; key: string; date: string; spent: number; income: number }
  | { type: 'tx'; key: string; tx: Transaction; first: boolean; last: boolean };

type Note = { kind: 'deleted'; id: string } | { kind: 'duplicated'; id: string };

export default function Activity() {
  const bottomInset = useTabBarInset();
  const store = useStore();
  const p = useTokens();
  const t = useTone();
  const params = useLocalSearchParams<{ categoryId?: string; accountId?: string; from?: string; to?: string }>();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<TxKind | undefined>();
  const [memberId, setMemberId] = useState<string | undefined>();
  const [offset, setOffset] = useState(0);
  const [allTime, setAllTime] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  const removal = useDeferredDelete((id) => deleteTransaction(store, id));

  const startDay = useQuery(monthStartDay);
  const basePeriod = useMemo(() => {
    const per = params.from ? periodFor(params.from, startDay) : periodFor(today(), startDay);
    return shiftPeriod(per, -offset, startDay);
  }, [params.from, offset, startDay]);

  const categories = useQuery((s) => new Map(listCategories(s).map((c) => [c.id, c])));
  const accounts = useQuery((s) => new Map(listAccounts(s, true).map((a) => [a.id, a])));
  const members = useQuery(listMembers);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const all = useQuery(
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
  const txs = useMemo(() => (removal.pendingId ? all.filter((x) => x.id !== removal.pendingId) : all), [all, removal.pendingId]);

  const { rows, sticky } = useMemo(() => {
    const byDay = new Map<string, Transaction[]>();
    for (const tx of txs) {
      const list = byDay.get(tx.date) ?? [];
      list.push(tx);
      byDay.set(tx.date, list);
    }
    const out: Row[] = [];
    const idx: number[] = [];
    for (const [date, list] of byDay) {
      idx.push(out.length);
      out.push({
        type: 'day',
        key: `d-${date}`,
        date,
        spent: list.filter((x) => x.kind === 'expense').reduce((s, x) => s + x.amount, 0),
        income: list.filter((x) => x.kind === 'income').reduce((s, x) => s + x.amount, 0),
      });
      list.forEach((tx, i) => out.push({ type: 'tx', key: tx.id, tx, first: i === 0, last: i === list.length - 1 }));
    }
    return { rows: out, sticky: idx };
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
  const filtered = !!(search || kind || memberId || filterTitle);

  const askDelete = (id: string) => {
    haptic.warning();
    removal.request(id);
    setNote({ kind: 'deleted', id });
  };
  const duplicate = (id: string) => {
    removal.flush();
    const newId = duplicateTransaction(store, id);
    if (newId) setNote({ kind: 'duplicated', id: newId });
  };

  const header = (
    <View style={styles.head}>
      <View style={[styles.search, { backgroundColor: p.mode === 'dark' ? p.surface : p.raised, borderColor: p.hairline }]}>
        <Icon name="magnify" size={20} color={p.inkMuted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search shop, app or note"
          placeholderTextColor={p.inkMuted}
          style={[type.body, styles.searchInput, { color: p.ink }]}
          returnKeyType="search"
          accessibilityLabel="Search transactions"
        />
        {search ? <IconButton icon="close" size={18} onPress={() => setSearch('')} accessibilityLabel="Clear search" /> : null}
      </View>

      <View style={styles.periodRow}>
        <IconButton
          icon="chevron-left"
          disabled={allTime}
          onPress={() => setOffset((o) => o + 1)}
          accessibilityLabel="Previous month"
          feedback="select"
        />
        <Text style={[type.titleSm, { color: p.ink, flex: 1, textAlign: 'center' }]} accessibilityLiveRegion="polite">
          {allTime ? 'All time' : basePeriod.rangeLabel}
        </Text>
        <IconButton
          icon="chevron-right"
          disabled={allTime || offset === 0}
          onPress={() => setOffset((o) => Math.max(0, o - 1))}
          accessibilityLabel="Next month"
          feedback="select"
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.chipScroll}>
        <Chip compact selected={allTime} onPress={() => setAllTime((v) => !v)} icon="infinity">
          All time
        </Chip>
        {(['expense', 'income', 'transfer'] as const).map((k) => (
          <Chip key={k} compact selected={kind === k} onPress={() => setKind(kind === k ? undefined : k)}>
            {k === 'expense' ? 'Spent' : k === 'income' ? 'Money in' : 'Transfers'}
          </Chip>
        ))}
        {members.length > 1
          ? members.map((m) => (
              <Chip key={m.id} compact emoji={m.emoji} selected={memberId === m.id} onPress={() => setMemberId(memberId === m.id ? undefined : m.id)}>
                {m.name}
              </Chip>
            ))
          : null}
        {filterTitle ? (
          <Chip compact selected onClose={() => router.setParams({ categoryId: undefined, accountId: undefined, from: undefined, to: undefined })}>
            {filterTitle}
          </Chip>
        ) : null}
      </ScrollView>

      <View style={[styles.summary, { backgroundColor: p.surface, borderColor: p.hairline }]}>
        <StatGroup>
          <StatTile label="Entries" value={String(txs.length)} compact />
          <StatTile label="Money in" amount={totals.income} kind="income" compact />
          <StatTile label="Spent" amount={totals.expense} kind="expense" compact />
        </StatGroup>
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: filterTitle ?? 'Activity' }} />
      <FlashList
        data={rows}
        keyExtractor={(r) => r.key}
        getItemType={(r) => r.type}
        stickyHeaderIndices={sticky}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: bottomInset }}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <EmptyState
            icon={filtered ? 'text-search' : 'format-list-bulleted'}
            title={filtered ? 'Nothing matches' : 'No transactions here yet'}
            body={filtered ? 'Try another word or clear a filter.' : 'Tap + to add one. It takes a few seconds.'}
          />
        }
        renderItem={({ item }) => {
          if (item.type === 'day') {
            return (
              <View style={[styles.dayHeader, { backgroundColor: p.bg }]} accessibilityRole="header">
                <Text style={[type.overline, { color: p.inkMuted, textTransform: 'uppercase' }]}>{formatDayHeading(item.date)}</Text>
                <View style={styles.dayTotals}>
                  {item.income ? <Money value={item.income} kind="income" signed style={[type.label, styles.tnum]} /> : null}
                  {item.spent ? <Money value={item.spent} style={[type.label, styles.tnum, { color: p.inkMuted }]} /> : null}
                </View>
              </View>
            );
          }
          const { tx, first, last } = item;
          const c = tx.categoryId ? categories.get(tx.categoryId) : undefined;
          const acc = accounts.get(tx.accountId);
          const to = tx.toAccountId ? accounts.get(tx.toAccountId) : undefined;
          const m = tx.memberId ? memberMap.get(tx.memberId) : undefined;
          const title = tx.kind === 'transfer' ? `${acc?.name ?? '?'} → ${to?.name ?? '?'}` : tx.merchant || c?.name || 'Uncategorized';
          // Who it was for comes first, so a narrow row doesn't cut it off.
          const forOther = tx.forMemberId && tx.forMemberId !== tx.memberId ? `For ${memberMap.get(tx.forMemberId)?.name ?? '?'}` : null;
          const sub = [
            forOther,
            tx.payBack ? (tx.kind === 'transfer' ? 'In your balance' : 'to be paid back') : null,
            tx.kind === 'transfer' ? 'Transfer' : tx.merchant ? c?.name : null,
            tx.kind !== 'transfer' ? acc?.name : null,
            m ? `${m.emoji} ${m.name}` : null,
            tx.note,
            tx.source === 'recurring' ? '🔁' : null,
            !forOther && !tx.isShared ? 'personal' : null,
          ]
            .filter(Boolean)
            .join(' · ');
          const corners = {
            borderTopLeftRadius: first ? radius.lg : 0,
            borderTopRightRadius: first ? radius.lg : 0,
            borderBottomLeftRadius: last ? radius.lg : 0,
            borderBottomRightRadius: last ? radius.lg : 0,
          };
          return (
            <SwipeRow
              onPress={() => router.push({ pathname: '/add', params: { id: tx.id } })}
              onDuplicate={() => duplicate(tx.id)}
              onDelete={() => askDelete(tx.id)}
              style={[styles.swipe, corners, { marginBottom: last ? space.sm : 0 }]}
              rowStyle={styles.item}
            >
              {!first ? <View style={[styles.sep, { backgroundColor: p.hairline }]} /> : null}
              <CategoryAvatar
                icon={tx.kind === 'transfer' ? 'swap-horizontal' : (c?.icon ?? 'help-circle-outline')}
                color={tx.kind === 'transfer' ? t.transfer : (c?.color ?? '#94A3B8')}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[type.titleSm, { color: p.ink }]} numberOfLines={1}>
                  {title}
                </Text>
                {sub ? (
                  <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={1}>
                    {sub}
                  </Text>
                ) : null}
              </View>
              <Money
                value={tx.amount}
                kind={tx.kind === 'expense' ? 'expense' : tx.kind === 'income' ? 'income' : 'transfer'}
                signed={tx.kind !== 'transfer'}
                style={[type.amount, styles.tnum]}
              />
            </SwipeRow>
          );
        }}
      />
      <Toast
        visible={!!note}
        icon={note?.kind === 'deleted' ? 'trash-can-outline' : 'content-copy'}
        message={note?.kind === 'deleted' ? 'Transaction deleted' : 'Duplicated for today'}
        duration={5000}
        action={{
          label: 'Undo',
          onPress: () => {
            if (note?.kind === 'deleted') removal.undo();
            else if (note) deleteTransaction(store, note.id);
            haptic.tap();
          },
        }}
        onDismiss={() => {
          if (note?.kind === 'deleted') removal.flush();
          setNote(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  head: {
    paddingHorizontal: layout.screenMargin,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.md,
    maxWidth: layout.maxWidth,
    width: '100%',
    alignSelf: 'center',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 48,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, height: '100%', paddingVertical: 0, outlineStyle: 'none' } as object,
  periodRow: { flexDirection: 'row', alignItems: 'center' },
  chipScroll: { marginHorizontal: -layout.screenMargin },
  chips: { flexDirection: 'row', gap: space.sm, paddingHorizontal: layout.screenMargin },
  summary: { padding: space.lg, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  dayHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: layout.screenMargin + 4,
    paddingTop: space.lg,
    paddingBottom: space.sm,
  },
  dayTotals: { flexDirection: 'row', gap: space.md },
  tnum: { fontVariant: ['tabular-nums'] },
  swipe: { marginHorizontal: layout.screenMargin, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 64 },
  sep: { position: 'absolute', top: 0, left: 68, right: 0, height: StyleSheet.hairlineWidth },
});
