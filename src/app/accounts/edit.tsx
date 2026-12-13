import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, Switch, Text, TextInput, useTheme } from 'react-native-paper';

import type { AccountType, AssetClass, InvestKind } from '@/db/schema';
import { defaultAssetClass } from '@/domain/allocation';
import { parseDateInput, today } from '@/domain/dates';
import { paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { listGoals } from '@/repos/goals';
import { archiveAccount, saveAccount } from '@/repos/manage';
import { recordValuation } from '@/repos/networth';
import { accountById } from '@/repos/reports';
import { listMembers } from '@/repos/setup';
import { ACCOUNT_TYPES, ASSET_CLASSES, INVEST_KINDS, investKindInfo } from '@/seed/defaults';
import { bpToInput, inputToBp } from '@/ui/format';
import { muted } from '@/ui/components';
import { useStore } from '@/ui/data';
import { goBack } from '@/ui/nav';

export default function EditAccount() {
  const store = useStore();
  const theme = useTheme();
  const params = useLocalSearchParams<{ id?: string; type?: AccountType }>();
  const existing = params.id ? accountById(store, params.id) : undefined;
  const members = listMembers(store);
  const goals = listGoals(store);

  const [name, setName] = useState(existing?.name ?? '');
  const [type, setType] = useState<AccountType>(existing?.type ?? params.type ?? 'bank');
  const [investKind, setInvestKind] = useState<InvestKind>(existing?.investKind ?? 'mutual_fund');
  const [assetClass, setAssetClass] = useState<AssetClass>(existing?.assetClass ?? defaultAssetClass(existing?.investKind ?? 'mutual_fund'));
  const [currentValue, setCurrentValue] = useState('');
  const [startDate, setStartDate] = useState(existing?.startDate ?? '');
  const [maturityDate, setMaturityDate] = useState(existing?.maturityDate ?? '');
  const [rate, setRate] = useState(bpToInput(existing?.rateBp));
  const [goalId, setGoalId] = useState<string | null>(existing?.goalId ?? null);
  const invest = type === 'investment';
  const kindInfo = investKindInfo(investKind);
  const [ownerId, setOwnerId] = useState<string | null>(existing?.ownerId ?? null);
  const owes = type === 'credit_card' || type === 'loan';
  const [balance, setBalance] = useState(existing ? paiseToInput(Math.abs(existing.openingBalance)) : '');
  const [isPrivate, setIsPrivate] = useState(existing?.isPrivate ?? false);
  const [error, setError] = useState<string | null>(null);

  function save() {
    try {
      const amount = balance.trim() ? parseRupeesToPaise(balance) : 0;
      if (amount === null) return setError('Enter a valid amount.');
      const value = currentValue.trim() ? parseRupeesToPaise(currentValue) : null;
      if (value === null && currentValue.trim()) return setError('Enter a valid current value.');
      const start = startDate.trim() ? parseDateInput(startDate) : null;
      const maturity = maturityDate.trim() && kindInfo.hasMaturity ? parseDateInput(maturityDate) : null;
      if (invest && startDate.trim() && !start) return setError('Enter “invested since” as YYYY-MM-DD.');
      if (invest && kindInfo.hasMaturity && maturityDate.trim() && !maturity) return setError('Enter the maturity date as YYYY-MM-DD.');
      const rateBp = invest && kindInfo.hasRate ? inputToBp(rate) : null;
      if (rateBp === undefined) return setError('Enter the interest rate like 7.1');
      const id = saveAccount(
        store,
        {
          name,
          type,
          ownerId,
          openingBalance: owes ? -amount : amount,
          isPrivate,
          investKind: invest ? investKind : null,
          assetClass: invest ? assetClass : null,
          startDate: invest ? start : null,
          maturityDate: invest ? maturity : null,
          rateBp,
          goalId: owes ? null : goalId,
        },
        existing?.id,
      );
      if (invest && value !== null) recordValuation(store, id, today(), value);
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: existing ? (invest ? 'Edit investment' : 'Edit account') : invest ? 'New investment' : 'New account' }} />
      <TextInput mode="outlined" label="Name" placeholder={invest ? 'e.g. Nifty 50 index fund, SBI FD' : 'e.g. HDFC Savings, SBI Card'} value={name} onChangeText={setName} />
      <Text variant="labelLarge">Type</Text>
      <View style={styles.chips}>
        {ACCOUNT_TYPES.map((t) => (
          <Chip key={t.type} icon={t.icon} selected={type === t.type} onPress={() => setType(t.type)}>
            {t.label}
          </Chip>
        ))}
      </View>
      <Text variant="labelLarge">Belongs to</Text>
      <View style={styles.chips}>
        <Chip selected={ownerId === null} onPress={() => setOwnerId(null)}>
          Joint
        </Chip>
        {members.map((m) => (
          <Chip key={m.id} selected={ownerId === m.id} onPress={() => setOwnerId(m.id)}>
            {`${m.emoji} ${m.name}`}
          </Chip>
        ))}
      </View>
      {invest ? (
        <>
          <Text variant="labelLarge">What is it?</Text>
          <View style={styles.chips}>
            {INVEST_KINDS.map((k) => (
              <Chip
                key={k.kind}
                icon={k.icon}
                selected={investKind === k.kind}
                onPress={() => {
                  setInvestKind(k.kind);
                  setAssetClass(defaultAssetClass(k.kind));
                }}
              >
                {k.label}
              </Chip>
            ))}
          </View>
          <Text variant="labelLarge">Asset class</Text>
          <View style={styles.chips}>
            {ASSET_CLASSES.map((c) => (
              <Chip key={c.cls} selected={assetClass === c.cls} onPress={() => setAssetClass(c.cls)}>
                {c.label}
              </Chip>
            ))}
          </View>
        </>
      ) : null}
      <TextInput
        mode="outlined"
        label={owes ? 'Amount owed at start (₹)' : invest ? 'Amount invested so far (₹)' : 'Starting balance (₹)'}
        keyboardType="decimal-pad"
        value={balance}
        onChangeText={setBalance}
      />
      <HelperText type="info" style={{ paddingHorizontal: 0 }}>
        {invest
          ? 'What you put in before tracking here. Record new SIPs and top-ups as transfers into this account.'
          : 'The balance on the day you started tracking. Transactions are added on top.'}
      </HelperText>
      {invest ? (
        <>
          <TextInput
            mode="outlined"
            label={existing ? 'Value today (₹, optional)' : 'Current value (₹, optional)'}
            keyboardType="decimal-pad"
            value={currentValue}
            onChangeText={setCurrentValue}
          />
          <View style={[styles.row, { gap: 8 }]}>
            <TextInput
              mode="outlined"
              label="Invested since"
              placeholder="YYYY-MM-DD"
              value={startDate}
              onChangeText={setStartDate}
              style={{ flex: 1 }}
            />
            {kindInfo.hasMaturity ? (
              <TextInput
                mode="outlined"
                label="Matures on"
                placeholder="YYYY-MM-DD"
                value={maturityDate}
                onChangeText={setMaturityDate}
                style={{ flex: 1 }}
              />
            ) : null}
          </View>
          {kindInfo.hasRate ? (
            <TextInput mode="outlined" label="Interest rate (% a year)" keyboardType="decimal-pad" value={rate} onChangeText={setRate} />
          ) : null}
        </>
      ) : null}
      {!owes && goals.length ? (
        <>
          <Text variant="labelLarge">Counts towards a goal</Text>
          <View style={styles.chips}>
            <Chip selected={goalId === null} onPress={() => setGoalId(null)}>
              None
            </Chip>
            {goals.map((g) => (
              <Chip key={g.id} icon={g.icon} selected={goalId === g.id} onPress={() => setGoalId(g.id)}>
                {g.name}
              </Chip>
            ))}
          </View>
        </>
      ) : null}
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyLarge">Private to this phone</Text>
          <Text variant="bodySmall" style={muted(theme)}>
            {existing && !existing.isPrivate
              ? 'Already shared with your partner, so it cannot be made private.'
              : 'Not sent to your partner. You can share it later.'}
          </Text>
        </View>
        <Switch value={isPrivate} onValueChange={setIsPrivate} disabled={!!existing && !existing.isPrivate} />
      </View>
      {error ? <HelperText type="error">{error}</HelperText> : null}
      <Button mode="contained" onPress={save} contentStyle={{ paddingVertical: 6 }} style={{ marginTop: 8 }}>
        Save
      </Button>
      {existing ? (
        <Button
          textColor={theme.colors.error}
          onPress={() => {
            archiveAccount(store, existing.id, !existing.archived);
            goBack();
          }}
        >
          {existing.archived ? 'Unarchive' : 'Archive (hide, keep history)'}
        </Button>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
