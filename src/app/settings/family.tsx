import { Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Dialog, HelperText, List, Portal, Text, TextInput, useTheme } from 'react-native-paper';

import type { Member } from '@/db/schema';
import { saveMember } from '@/repos/manage';
import { DEVICE, listMembers, monthStartDay, SETTINGS } from '@/repos/setup';
import { MEMBER_COLORS } from '@/seed/defaults';
import { Card, muted, SectionTitle } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';

const EMOJIS = ['😀', '😊', '🧔', '👩', '👨', '👧', '👦', '👵', '👴', '🙂'];

export default function FamilySettings() {
  const store = useStore();
  const theme = useTheme();
  const members = useQuery(listMembers);
  const meId = useQuery((s) => s.getDevice(DEVICE.meMemberId));
  const familyName = useQuery((s) => s.getFamilySetting(SETTINGS.familyName, ''));
  const startDay = useQuery(monthStartDay);
  const deviceName = useQuery((s) => s.getDevice(DEVICE.deviceName) ?? '');
  const assumedReturn = useQuery((s) => s.getFamilySetting(SETTINGS.assumedReturn, 12));

  const [edit, setEdit] = useState<{ id?: string; name: string; emoji: string; color: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [famDraft, setFamDraft] = useState<string | null>(null);
  const [devDraft, setDevDraft] = useState<string | null>(null);

  const openEdit = (m?: Member) =>
    setEdit(m ? { id: m.id, name: m.name, emoji: m.emoji, color: m.color } : { name: '', emoji: '🙂', color: MEMBER_COLORS[members.length % MEMBER_COLORS.length] });

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Family & members' }} />
      <Card style={{ gap: 12 }}>
        <TextInput
          mode="outlined"
          label="Family name"
          value={famDraft ?? familyName}
          onChangeText={setFamDraft}
          onBlur={() => famDraft !== null && store.setFamilySetting(SETTINGS.familyName, famDraft.trim() || 'Our family')}
        />
        <TextInput
          mode="outlined"
          label="This phone's name (shown to your partner)"
          value={devDraft ?? deviceName}
          onChangeText={setDevDraft}
          onBlur={() => devDraft !== null && store.setDevice(DEVICE.deviceName, devDraft.trim() || 'My phone')}
        />
      </Card>

      <SectionTitle title="Members" action={<Button onPress={() => openEdit()}>Add</Button>} />
      <Card padded={false}>
        {members.map((m) => (
          <List.Item
            key={m.id}
            title={`${m.emoji}  ${m.name}`}
            description={m.id === meId ? 'This is you on this phone' : undefined}
            onPress={() => openEdit(m)}
            right={() =>
              m.id !== meId ? (
                <Button compact onPress={() => store.setDevice(DEVICE.meMemberId, m.id)}>
                  This is me
                </Button>
              ) : null
            }
          />
        ))}
      </Card>

      <SectionTitle title="Month starts on" />
      <Card style={{ gap: 8 }}>
        <Text variant="bodyMedium" style={muted(theme)}>
          Budgets and reports run from this day to the day before it next month. Many families use their salary day.
        </Text>
        <View style={styles.chips}>
          {[1, 5, 7, 10, 15, 20, 25, 26, 28].map((d) => (
            <Chip key={d} selected={startDay === d} onPress={() => store.setFamilySetting(SETTINGS.monthStartDay, d)}>
              {String(d)}
            </Chip>
          ))}
        </View>
      </Card>

      <SectionTitle title="Planning assumption" />
      <Card style={{ gap: 8 }}>
        <Text variant="bodyMedium" style={muted(theme)}>
          Expected yearly return used in “if you invested this” examples. Equity mutual funds have historically returned roughly
          10–12% over long periods; nothing is guaranteed.
        </Text>
        <View style={styles.chips}>
          {[7, 8, 10, 12].map((r) => (
            <Chip key={r} selected={assumedReturn === r} onPress={() => store.setFamilySetting(SETTINGS.assumedReturn, r)}>
              {`${r}%`}
            </Chip>
          ))}
        </View>
      </Card>

      <Portal>
        <Dialog visible={!!edit} onDismiss={() => setEdit(null)} style={{ maxWidth: 480, alignSelf: 'center', width: '92%' }}>
          <Dialog.Title>{edit?.id ? 'Edit member' : 'Add member'}</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <TextInput mode="outlined" label="Name" value={edit?.name ?? ''} onChangeText={(name) => setEdit((e) => e && { ...e, name })} />
            <View style={styles.chips}>
              {EMOJIS.map((e) => (
                <Chip key={e} compact selected={edit?.emoji === e} onPress={() => setEdit((x) => x && { ...x, emoji: e })}>
                  {e}
                </Chip>
              ))}
            </View>
            {error ? <HelperText type="error">{error}</HelperText> : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setEdit(null)}>Cancel</Button>
            <Button
              mode="contained"
              onPress={() => {
                try {
                  if (edit) saveMember(store, { name: edit.name, emoji: edit.emoji, color: edit.color }, edit.id);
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
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
