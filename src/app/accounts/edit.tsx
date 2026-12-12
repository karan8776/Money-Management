import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, Switch, Text, TextInput, useTheme } from 'react-native-paper';

import type { AccountType } from '@/db/schema';
import { paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { archiveAccount, saveAccount } from '@/repos/manage';
import { accountById } from '@/repos/reports';
import { listMembers } from '@/repos/setup';
import { ACCOUNT_TYPES } from '@/seed/defaults';
import { muted } from '@/ui/components';
import { useStore } from '@/ui/data';
import { goBack } from '@/ui/nav';

export default function EditAccount() {
  const store = useStore();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = id ? accountById(store, id) : undefined;
  const members = listMembers(store);

  const [name, setName] = useState(existing?.name ?? '');
  const [type, setType] = useState<AccountType>(existing?.type ?? 'bank');
  const [ownerId, setOwnerId] = useState<string | null>(existing?.ownerId ?? null);
  const owes = type === 'credit_card' || type === 'loan';
  const [balance, setBalance] = useState(existing ? paiseToInput(Math.abs(existing.openingBalance)) : '');
  const [isPrivate, setIsPrivate] = useState(existing?.isPrivate ?? false);
  const [error, setError] = useState<string | null>(null);

  function save() {
    try {
      const amount = balance.trim() ? parseRupeesToPaise(balance) : 0;
      if (amount === null) return setError('Enter a valid amount.');
      saveAccount(store, { name, type, ownerId, openingBalance: owes ? -amount : amount, isPrivate }, existing?.id);
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: existing ? 'Edit account' : 'New account' }} />
      <TextInput mode="outlined" label="Name" placeholder="e.g. HDFC Savings, SBI Card" value={name} onChangeText={setName} />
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
      <TextInput
        mode="outlined"
        label={owes ? 'Amount owed at start (₹)' : 'Starting balance (₹)'}
        keyboardType="decimal-pad"
        value={balance}
        onChangeText={setBalance}
      />
      <HelperText type="info" style={{ paddingHorizontal: 0 }}>
        The balance on the day you started tracking. Transactions are added on top.
      </HelperText>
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
