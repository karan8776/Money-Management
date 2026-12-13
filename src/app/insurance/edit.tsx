import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, Switch, Text, TextInput, useTheme } from 'react-native-paper';

import type { PolicyKind, PremiumFrequency } from '@/db/schema';
import { parseDateInput } from '@/domain/dates';
import { paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { rescheduleReminders } from '@/platform/reminders';
import { deletePolicy, getPolicy, savePolicy } from '@/repos/insurance';
import { listMembers } from '@/repos/setup';
import { POLICY_KINDS, policyKindInfo, PREMIUM_FREQUENCIES } from '@/seed/defaults';
import { muted } from '@/ui/components';
import { useStore } from '@/ui/data';
import { goBack } from '@/ui/nav';

export default function EditPolicy() {
  const store = useStore();
  const theme = useTheme();
  const params = useLocalSearchParams<{ id?: string; kind?: PolicyKind }>();
  const existing = params.id ? getPolicy(store, params.id) : undefined;
  const members = listMembers(store);

  const [kind, setKind] = useState<PolicyKind>(existing?.kind ?? params.kind ?? 'term');
  const [name, setName] = useState(existing?.name ?? '');
  const [insurer, setInsurer] = useState(existing?.insurer ?? '');
  const [memberId, setMemberId] = useState<string | null>(existing?.memberId ?? null);
  const [cover, setCover] = useState(existing?.cover ? paiseToInput(existing.cover) : '');
  const [premium, setPremium] = useState(existing?.premium ? paiseToInput(existing.premium) : '');
  const [frequency, setFrequency] = useState<PremiumFrequency>(existing?.frequency ?? 'yearly');
  const [dueDate, setDueDate] = useState(existing?.dueDate ?? '');
  const [endDate, setEndDate] = useState(existing?.endDate ?? '');
  const [employer, setEmployer] = useState(existing?.employer ?? false);
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const info = policyKindInfo(kind);
  const canBeEmployer = kind === 'health' || kind === 'term';

  function save() {
    const coverPaise = cover.trim() ? parseRupeesToPaise(cover) : 0;
    const premiumPaise = premium.trim() ? parseRupeesToPaise(premium) : 0;
    if (coverPaise === null || premiumPaise === null) return setError('Enter amounts like 50,00,000 or 12500.');
    const due = dueDate.trim() ? parseDateInput(dueDate) : null;
    const end = endDate.trim() ? parseDateInput(endDate) : null;
    if (dueDate.trim() && !due) return setError('Enter the premium due date as YYYY-MM-DD.');
    if (endDate.trim() && !end) return setError('Enter the end date as YYYY-MM-DD.');
    try {
      savePolicy(
        store,
        {
          name: name.trim() || info.label,
          kind,
          insurer,
          memberId,
          cover: coverPaise,
          premium: premiumPaise,
          frequency,
          dueDate: due,
          endDate: end,
          employer,
          note,
        },
        existing?.id,
      );
      rescheduleReminders(store).catch(() => undefined);
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: existing ? 'Edit policy' : 'New policy' }} />
      <Text variant="labelLarge">Type</Text>
      <View style={styles.chips}>
        {POLICY_KINDS.map((k) => (
          <Chip key={k.kind} icon={k.icon} selected={kind === k.kind} onPress={() => setKind(k.kind)}>
            {k.label}
          </Chip>
        ))}
      </View>
      {info.hint ? (
        <Text variant="bodySmall" style={muted(theme)}>
          {info.hint}
        </Text>
      ) : null}

      <TextInput mode="outlined" label="Name" placeholder={info.label} value={name} onChangeText={setName} />
      <TextInput mode="outlined" label="Insurer (optional)" value={insurer} onChangeText={setInsurer} />

      <Text variant="labelLarge">{kind === 'health' ? 'Who is covered' : 'Who is insured'}</Text>
      <View style={styles.chips}>
        <Chip selected={memberId === null} onPress={() => setMemberId(null)}>
          {kind === 'health' ? 'Whole family' : 'Someone else / family'}
        </Chip>
        {members.map((m) => (
          <Chip key={m.id} selected={memberId === m.id} onPress={() => setMemberId(m.id)}>
            {`${m.emoji} ${m.name}`}
          </Chip>
        ))}
      </View>

      <TextInput mode="outlined" label={`${info.coverLabel} (₹)`} keyboardType="decimal-pad" value={cover} onChangeText={setCover} />
      <TextInput mode="outlined" label="Premium (₹)" keyboardType="decimal-pad" value={premium} onChangeText={setPremium} />
      <View style={styles.chips}>
        {PREMIUM_FREQUENCIES.map((f) => (
          <Chip key={f.value} compact selected={frequency === f.value} onPress={() => setFrequency(f.value)}>
            {f.label}
          </Chip>
        ))}
      </View>
      <View style={[styles.row, { gap: 8 }]}>
        <TextInput
          mode="outlined"
          label={frequency === 'single' ? 'Paid on' : 'Next premium due'}
          placeholder="YYYY-MM-DD"
          value={dueDate}
          onChangeText={setDueDate}
          style={{ flex: 1 }}
        />
        <TextInput mode="outlined" label="Cover ends" placeholder="YYYY-MM-DD" value={endDate} onChangeText={setEndDate} style={{ flex: 1 }} />
      </View>
      <HelperText type="info" style={{ paddingHorizontal: 0 }}>
        You get a reminder a week before each premium is due. Leave “Cover ends” empty for a yearly renewal.
      </HelperText>

      {canBeEmployer ? (
        <View style={[styles.row, { gap: 12 }]}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyLarge">From an employer</Text>
            <Text variant="bodySmall" style={muted(theme)}>
              Group cover that ends when the job does.
            </Text>
          </View>
          <Switch value={employer} onValueChange={setEmployer} />
        </View>
      ) : null}

      <TextInput mode="outlined" label="Note (policy number, agent...)" value={note} onChangeText={setNote} multiline />

      {error ? <HelperText type="error">{error}</HelperText> : null}
      <Button mode="contained" onPress={save} contentStyle={{ paddingVertical: 6 }} style={{ marginTop: 8 }}>
        Save policy
      </Button>
      {existing ? (
        <Button
          textColor={theme.colors.error}
          onPress={() => {
            if (!confirmDelete) return setConfirmDelete(true);
            deletePolicy(store, existing.id);
            rescheduleReminders(store).catch(() => undefined);
            goBack();
          }}
        >
          {confirmDelete ? 'Tap again to delete the policy' : 'Delete policy'}
        </Button>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
