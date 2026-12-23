import { Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Dialog, Portal } from 'react-native-paper';

import type { Member } from '@/db/schema';
import { addMemberAccount, saveMember } from '@/repos/manage';
import { DEVICE, listMembers, monthStartDay, SETTINGS } from '@/repos/setup';
import { MEMBER_COLORS } from '@/seed/defaults';
import { useQuery, useStore } from '@/ui/data';
import { Button, Chip, Field, Hint, IconButton, ListGroup, ListRow, Pressable, Section, SegmentedControl, ToggleRow } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { layout, radius, space, type } from '@/ui/tokens';

const EMOJIS = ['😀', '😊', '🧔', '👩', '👨', '👧', '👦', '👵', '👴', '🙂'];

export default function FamilySettings() {
  const store = useStore();
  const p = useTokens();
  const members = useQuery(listMembers);
  const meId = useQuery((s) => s.getDevice(DEVICE.meMemberId));
  const familyName = useQuery((s) => s.getFamilySetting(SETTINGS.familyName, ''));
  const startDay = useQuery(monthStartDay);
  const deviceName = useQuery((s) => s.getDevice(DEVICE.deviceName) ?? '');
  const assumedReturn = useQuery((s) => s.getFamilySetting(SETTINGS.assumedReturn, 12));

  const [edit, setEdit] = useState<{ id?: string; name: string; emoji: string; color: string; account: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [famDraft, setFamDraft] = useState<string | null>(null);
  const [devDraft, setDevDraft] = useState<string | null>(null);

  const openEdit = (m?: Member) =>
    setEdit(
      m
        ? { id: m.id, name: m.name, emoji: m.emoji, color: m.color, account: false }
        : { name: '', emoji: '🙂', color: MEMBER_COLORS[members.length % MEMBER_COLORS.length], account: true },
    );

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Family & members' }} />
      <Section title="Names">
        <Field
          label="Family name"
          value={famDraft ?? familyName}
          onChangeText={setFamDraft}
          onBlur={() => famDraft !== null && store.setFamilySetting(SETTINGS.familyName, famDraft.trim() || 'Our family')}
        />
        <Field
          label="This phone's name (shown to your partner)"
          value={devDraft ?? deviceName}
          onChangeText={setDevDraft}
          onBlur={() => devDraft !== null && store.setDevice(DEVICE.deviceName, devDraft.trim() || 'My phone')}
        />
      </Section>

      <View style={{ gap: space.sm }}>
        <View style={styles.titleRow}>
          <Text style={[type.overline, { color: p.inkMuted }]} accessibilityRole="header">
            MEMBERS
          </Text>
          <Button compact icon="plus" onPress={() => openEdit()}>
            Add
          </Button>
        </View>
        <ListGroup>
          {members.map((m) => (
            <ListRow
              key={m.id}
              left={
                <View style={[styles.face, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
                  <Text style={{ fontSize: 20 }}>{m.emoji}</Text>
                </View>
              }
              title={m.name}
              description={m.id === meId ? 'This is you on this phone' : undefined}
              right={
                <View style={styles.memberActions}>
                  {m.id !== meId ? (
                    <Button compact mode="tonal" onPress={() => store.setDevice(DEVICE.meMemberId, m.id)}>
                      This is me
                    </Button>
                  ) : null}
                  <IconButton icon="pencil-outline" size={20} onPress={() => openEdit(m)} accessibilityLabel={`Edit ${m.name}`} />
                </View>
              }
            />
          ))}
        </ListGroup>
      </View>

      <Section
        title="Month starts on"
        footnote="Budgets and reports run from this day to the day before it next month. Many families use their salary day."
      >
        <View style={styles.chips}>
          {[1, 5, 7, 10, 15, 20, 25, 26, 28].map((d) => (
            <Chip key={d} selected={startDay === d} onPress={() => store.setFamilySetting(SETTINGS.monthStartDay, d)} style={styles.dayChip}>
              {String(d)}
            </Chip>
          ))}
        </View>
      </Section>

      <Section
        title="Planning assumption"
        footnote="Expected yearly return used in “if you invested this” examples. Equity mutual funds have historically returned roughly 10–12% over long periods; nothing is guaranteed."
      >
        <SegmentedControl
          value={String(assumedReturn)}
          onValueChange={(r) => store.setFamilySetting(SETTINGS.assumedReturn, Number(r))}
          buttons={[7, 8, 10, 12].map((r) => ({ value: String(r), label: `${r}%` }))}
        />
      </Section>

      <Portal>
        <Dialog visible={!!edit} onDismiss={() => setEdit(null)} style={{ maxWidth: 480, alignSelf: 'center', width: '92%' }}>
          <Dialog.Title>{edit?.id ? 'Edit member' : 'Add member'}</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <Field label="Name" value={edit?.name ?? ''} onChangeText={(name) => setEdit((e) => e && { ...e, name })} />
            <View style={styles.chips}>
              {EMOJIS.map((e) => (
                <Pressable
                  key={e}
                  feedback="select"
                  scaleTo={0.9}
                  onPress={() => setEdit((x) => x && { ...x, emoji: e })}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: edit?.emoji === e }}
                  accessibilityLabel={e}
                  style={[
                    styles.emoji,
                    { borderColor: edit?.emoji === e ? (p.mode === 'dark' ? p.lime : p.ink) : p.hairline, borderWidth: edit?.emoji === e ? 2 : 1 },
                  ]}
                >
                  <Text style={{ fontSize: 22 }}>{e}</Text>
                </Pressable>
              ))}
            </View>
            {edit && !edit.id ? (
              <ToggleRow
                title="Add an account for sending money to them"
                description="Records what you send and what they pay back, without counting it as spending or income."
                value={edit.account}
                onValueChange={(account) => setEdit((x) => x && { ...x, account })}
              />
            ) : null}
            <Hint error>{error}</Hint>
          </Dialog.Content>
          <Dialog.Actions style={{ gap: 8 }}>
            <Button onPress={() => setEdit(null)}>Cancel</Button>
            <Button
              mode="contained"
              onPress={() => {
                try {
                  if (edit)
                    store.batch(() => {
                      const id = saveMember(store, { name: edit.name, emoji: edit.emoji, color: edit.color }, edit.id);
                      if (!edit.id && edit.account) addMemberAccount(store, { id, name: edit.name });
                    });
                  setEdit(null);
                  setError(null);
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              Save
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginLeft: space.xs, marginBottom: -space.xs },
  memberActions: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginRight: -space.sm },
  face: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  dayChip: { minWidth: 48, alignItems: 'center' },
  emoji: { width: 46, height: 46, borderRadius: radius.sm + 4, alignItems: 'center', justifyContent: 'center' },
});
