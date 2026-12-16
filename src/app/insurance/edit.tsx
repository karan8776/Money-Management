import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { PolicyKind, PremiumFrequency } from '@/db/schema';
import { parseDateInput } from '@/domain/dates';
import { paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { rescheduleReminders } from '@/platform/reminders';
import { deletePolicy, getPolicy, savePolicy } from '@/repos/insurance';
import { listMembers } from '@/repos/setup';
import { POLICY_KINDS, policyKindInfo, PREMIUM_FREQUENCIES } from '@/seed/defaults';
import { useStore } from '@/ui/data';
import { Button, Chip, Choices, Field, Hint, Section, ToggleRow } from '@/ui/kit';
import { goBack } from '@/ui/nav';
import { useTokens } from '@/ui/theme';
import { layout, space } from '@/ui/tokens';

export default function EditPolicy() {
  const store = useStore();
  const t = useTokens();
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
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: t.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: existing ? 'Edit policy' : 'New policy' }} />
      <Section title="Policy">
        <Choices label="Type">
          {POLICY_KINDS.map((k) => (
            <Chip key={k.kind} icon={k.icon} selected={kind === k.kind} onPress={() => setKind(k.kind)}>
              {k.label}
            </Chip>
          ))}
        </Choices>
        {info.hint ? <Hint>{info.hint}</Hint> : null}
        <Field label="Name" placeholder={info.label} value={name} onChangeText={setName} />
        <Field label="Insurer (optional)" value={insurer} onChangeText={setInsurer} />
        <Choices label={kind === 'health' ? 'Who is covered' : 'Who is insured'}>
          <Chip icon="account-multiple-outline" selected={memberId === null} onPress={() => setMemberId(null)}>
            {kind === 'health' ? 'Whole family' : 'Someone else / family'}
          </Chip>
          {members.map((m) => (
            <Chip key={m.id} emoji={m.emoji} selected={memberId === m.id} onPress={() => setMemberId(m.id)}>
              {m.name}
            </Chip>
          ))}
        </Choices>
        {canBeEmployer ? (
          <ToggleRow title="From an employer" description="Group cover that ends when the job does." value={employer} onValueChange={setEmployer} />
        ) : null}
      </Section>

      <Section
        title="Cover & premium"
        footnote="You get a reminder a week before each premium is due. Leave “Cover ends” empty for a yearly renewal."
      >
        <Field label={`${info.coverLabel} (₹)`} keyboardType="decimal-pad" value={cover} onChangeText={setCover} />
        <Field label="Premium (₹)" keyboardType="decimal-pad" value={premium} onChangeText={setPremium} />
        <Choices label="Paid">
          {PREMIUM_FREQUENCIES.map((f) => (
            <Chip key={f.value} compact selected={frequency === f.value} onPress={() => setFrequency(f.value)}>
              {f.label}
            </Chip>
          ))}
        </Choices>
        <Field label={frequency === 'single' ? 'Paid on' : 'Next premium due'} placeholder="YYYY-MM-DD" value={dueDate} onChangeText={setDueDate} />
        <Field label="Cover ends" placeholder="YYYY-MM-DD" value={endDate} onChangeText={setEndDate} />
      </Section>

      <Section title="Note">
        <Field label="Policy number, agent…" value={note} onChangeText={setNote} multiline />
      </Section>

      <View style={{ gap: space.md }}>
        <Hint error>{error}</Hint>
        <Button mode="contained" icon="shield-check-outline" onPress={save} style={{ alignSelf: 'stretch' }}>
          Save policy
        </Button>
        {existing ? (
          <Button
            danger
            icon="delete-outline"
            style={{ alignSelf: 'center' }}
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
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: space.xxl, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
});
