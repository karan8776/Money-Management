import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { Category, CategoryGroup, CategoryKind } from '@/db/schema';
import { archiveCategory, saveCategory } from '@/repos/manage';
import { listCategories } from '@/repos/setup';
import { CategoryAvatar } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { Button, Choices, Field, Hint, ListGroup, ListRow, Pressable, SegmentedControl, Sheet } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { layout, radius, space } from '@/ui/tokens';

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
  const p = useTokens();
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

  const save = () => {
    try {
      if (draft) saveCategory(store, { name: draft.name, kind: draft.kind, icon: draft.icon, color: draft.color, group: draft.group }, draft.id);
      setDraft(null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Categories' }} />
      <ScrollView contentContainerStyle={styles.screen}>
        <SegmentedControl
          value={kind}
          onValueChange={setKind}
          buttons={[
            { value: 'expense', label: 'Spending', icon: 'arrow-up' },
            { value: 'income', label: 'Income', icon: 'arrow-down' },
          ]}
        />
        <ListGroup title={`${cats.length} ${kind === 'expense' ? 'spending' : 'income'} categories`}>
          {cats.map((c) => (
            <ListRow
              key={c.id}
              icon={c.icon}
              iconColor={c.color}
              title={c.name}
              value={c.group ? GROUP_LABEL[c.group] : undefined}
              chevron
              onPress={() => open(c)}
            />
          ))}
        </ListGroup>
        <View style={{ gap: space.sm }}>
          <Button mode="contained" icon="plus" onPress={() => open()} style={styles.stretch}>
            New category
          </Button>
          <Button mode="text" icon="auto-fix" onPress={() => router.push('/categories/rules')} style={styles.center}>
            Category rules & missing categories
          </Button>
        </View>
      </ScrollView>

      <Sheet
        visible={!!draft}
        onDismiss={() => setDraft(null)}
        title={draft?.id ? 'Edit category' : 'New category'}
        footer={
          <>
            {draft?.id ? (
              <Button
                danger
                icon="eye-off-outline"
                onPress={() => {
                  archiveCategory(store, draft.id!);
                  setDraft(null);
                }}
                style={{ marginRight: 'auto' }}
              >
                Hide
              </Button>
            ) : null}
            <Button onPress={() => setDraft(null)}>Cancel</Button>
            <Button mode="contained" icon="check" onPress={save}>
              Save
            </Button>
          </>
        }
      >
        <View style={styles.preview}>
          <CategoryAvatar icon={draft?.icon ?? ICONS[0]} color={draft?.color ?? COLORS[0]} size={52} />
          <Field
            label="Name"
            value={draft?.name ?? ''}
            onChangeText={(name) => setDraft((d) => d && { ...d, name })}
            style={{ flex: 1, backgroundColor: p.raised }}
          />
        </View>
        {draft?.kind === 'expense' ? (
          <Choices label="In the 50·30·20 plan it is a">
            <SegmentedControl
              value={draft.group ?? 'wants'}
              onValueChange={(g) => setDraft((d) => d && { ...d, group: g })}
              buttons={[
                { value: 'needs', label: 'Need' },
                { value: 'wants', label: 'Want' },
                { value: 'savings', label: 'Saving' },
              ]}
              style={{ flex: 1 }}
            />
          </Choices>
        ) : null}
        <Choices label="Color">
          {COLORS.map((c) => {
            const on = draft?.color === c;
            return (
              <Pressable
                key={c}
                feedback="select"
                scaleTo={0.88}
                onPress={() => setDraft((d) => d && { ...d, color: c })}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`Color ${c}`}
                style={[styles.swatchRing, { borderColor: on ? p.ink : 'transparent' }]}
              >
                <View style={[styles.swatch, { backgroundColor: c }]} />
              </Pressable>
            );
          })}
        </Choices>
        <Choices label="Icon">
          {[...new Set([...(draft?.icon ? [draft.icon] : []), ...ICONS])].map((ic) => {
            const on = draft?.icon === ic;
            return (
              <Pressable
                key={ic}
                feedback="select"
                scaleTo={0.9}
                onPress={() => setDraft((d) => d && { ...d, icon: ic })}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={ic.replace(/-outline$/, '').replace(/-/g, ' ')}
                style={[styles.iconRing, { borderColor: on ? p.ink : 'transparent', opacity: on ? 1 : 0.55 }]}
              >
                <CategoryAvatar icon={ic} color={draft?.color ?? COLORS[0]} size={40} />
              </Pressable>
            );
          })}
        </Choices>
        <Hint error>{error}</Hint>
      </Sheet>
    </View>
  );
}

const GROUP_LABEL: Record<CategoryGroup, string> = { needs: 'Need', wants: 'Want', savings: 'Saving' };

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  stretch: { alignSelf: 'stretch' },
  center: { alignSelf: 'center' },
  preview: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  swatchRing: { width: 42, height: 42, borderRadius: 21, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 30, height: 30, borderRadius: 15 },
  iconRing: { padding: 2, borderRadius: radius.sm + 4, borderWidth: 2 },
});
