import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Dialog, HelperText, Portal, SegmentedButtons, Text, TextInput, useTheme } from 'react-native-paper';

import type { Category, CategoryGroup, CategoryKind } from '@/db/schema';
import { archiveCategory, saveCategory } from '@/repos/manage';
import { listCategories } from '@/repos/setup';
import { Card, CategoryAvatar } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';

const COLORS = ['#16A34A', '#0EA5E9', '#6366F1', '#DC2626', '#CA8A04', '#7C3AED', '#E11D48', '#0F766E', '#F97316', '#C026D3', '#64748B', '#059669'];
const ICONS = [
  'cart-outline',
  'silverware-fork-knife',
  'moped',
  'home-city-outline',
  'gas-station-outline',
  'bus',
  'medical-bag',
  'school-outline',
  'shopping-outline',
  'movie-open-outline',
  'airplane',
  'gift-outline',
  'paw',
  'dumbbell',
  'cellphone',
  'tshirt-crew-outline',
  'hammer-wrench',
  'flower-outline',
  'chart-line',
  'cash',
];

interface Draft {
  id?: string;
  name: string;
  kind: CategoryKind;
  icon: string;
  color: string;
  group: CategoryGroup | null;
}

export default function Categories() {
  const store = useStore();
  const theme = useTheme();
  const [kind, setKind] = useState<CategoryKind>('expense');
  const cats = useQuery((s) => listCategories(s, kind), [kind]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = (c?: Category) =>
    setDraft(
      c
        ? { id: c.id, name: c.name, kind: c.kind, icon: c.icon, color: c.color, group: c.group }
        : { name: '', kind, icon: ICONS[0], color: COLORS[0], group: kind === 'expense' ? 'wants' : null },
    );

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Categories' }} />
      <ScrollView contentContainerStyle={styles.screen}>
        <SegmentedButtons
          value={kind}
          onValueChange={(v) => setKind(v as CategoryKind)}
          buttons={[
            { value: 'expense', label: 'Spending' },
            { value: 'income', label: 'Income' },
          ]}
        />
        <Card padded={false}>
          {cats.map((c, i) => (
            <Pressable
              key={c.id}
              onPress={() => open(c)}
              style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
            >
              <CategoryAvatar icon={c.icon} color={c.color} size={36} />
              <Text variant="bodyLarge" style={{ flex: 1 }}>
                {c.name}
              </Text>
              {c.group ? (
                <Chip compact textStyle={{ fontSize: 11 }}>
                  {c.group}
                </Chip>
              ) : null}
            </Pressable>
          ))}
        </Card>
        <Button mode="contained" icon="plus" onPress={() => open()}>
          New category
        </Button>
        <Button icon="auto-fix" onPress={() => router.push('/categories/rules')}>
          Category rules & missing categories
        </Button>
      </ScrollView>
      <Portal>
        <Dialog visible={!!draft} onDismiss={() => setDraft(null)} style={{ maxWidth: 520, alignSelf: 'center', width: '92%' }}>
          <Dialog.Title>{draft?.id ? 'Edit category' : 'New category'}</Dialog.Title>
          <Dialog.ScrollArea style={{ maxHeight: 460, paddingHorizontal: 16 }}>
            <ScrollView contentContainerStyle={{ gap: 12, paddingVertical: 8 }} keyboardShouldPersistTaps="handled">
              <TextInput mode="outlined" label="Name" value={draft?.name ?? ''} onChangeText={(name) => setDraft((d) => d && { ...d, name })} />
              {draft?.kind === 'expense' ? (
                <SegmentedButtons
                  value={draft.group ?? 'wants'}
                  onValueChange={(g) => setDraft((d) => d && { ...d, group: g as CategoryGroup })}
                  density="small"
                  buttons={[
                    { value: 'needs', label: 'Need' },
                    { value: 'wants', label: 'Want' },
                    { value: 'savings', label: 'Saving' },
                  ]}
                />
              ) : null}
              <View style={styles.wrap}>
                {COLORS.map((c) => (
                  <Pressable
                    key={c}
                    onPress={() => setDraft((d) => d && { ...d, color: c })}
                    style={[styles.swatch, { backgroundColor: c, borderColor: draft?.color === c ? theme.colors.onSurface : 'transparent' }]}
                    accessibilityLabel={`Color ${c}`}
                  />
                ))}
              </View>
              <View style={styles.wrap}>
                {[...new Set([...(draft?.icon ? [draft.icon] : []), ...ICONS])].map((ic) => (
                  <Pressable key={ic} onPress={() => setDraft((d) => d && { ...d, icon: ic })} style={{ opacity: draft?.icon === ic ? 1 : 0.45 }}>
                    <CategoryAvatar icon={ic} color={draft?.color ?? COLORS[0]} size={40} />
                  </Pressable>
                ))}
              </View>
              {error ? <HelperText type="error">{error}</HelperText> : null}
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            {draft?.id ? (
              <Button
                textColor={theme.colors.error}
                onPress={() => {
                  archiveCategory(store, draft.id!);
                  setDraft(null);
                }}
              >
                Hide
              </Button>
            ) : null}
            <Button onPress={() => setDraft(null)}>Cancel</Button>
            <Button
              mode="contained"
              onPress={() => {
                try {
                  if (draft) saveCategory(store, { name: draft.name, kind: draft.kind, icon: draft.icon, color: draft.color, group: draft.group }, draft.id);
                  setDraft(null);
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
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 3 },
});
