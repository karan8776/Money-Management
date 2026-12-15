import { Stack } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { useAppearance } from '@/ui/appearance';
import { BrandMark } from '@/ui/brand';
import { Icon } from '@/ui/components';
import { haptic } from '@/ui/haptics';
import { ListGroup, ListRow, Pressable, Toggle } from '@/ui/kit';
import type { ThemeMode } from '@/ui/theme';
import { useTokens } from '@/ui/theme';
import { dark as darkP, layout, light as lightP, radius, space, type, type Palette } from '@/ui/tokens';

const MODES: { value: ThemeMode; label: string; hint: string }[] = [
  { value: 'system', label: 'Automatic', hint: 'Like the phone' },
  { value: 'dark', label: 'Dark', hint: 'Easy at night' },
  { value: 'light', label: 'Light', hint: 'Bright rooms' },
];

/** A thumbnail of the app in a palette: header, hero and two rows. */
function Preview({ pal, half }: { pal: Palette; half?: 'left' | 'right' }) {
  return (
    <View
      style={[
        styles.preview,
        { backgroundColor: pal.bg },
        half === 'left' && { borderTopRightRadius: 0, borderBottomRightRadius: 0 },
        half === 'right' && { borderTopLeftRadius: 0, borderBottomLeftRadius: 0 },
      ]}
    >
      <View style={[styles.bar, { width: '55%', backgroundColor: pal.ink }]} />
      <View style={[styles.mockHero, { backgroundColor: darkP.surface }]}>
        <View style={[styles.bar, { width: '60%', height: 8, backgroundColor: darkP.ink }]} />
        <View style={[styles.bar, { width: '80%', height: 4, backgroundColor: darkP.lime }]} />
      </View>
      {[0, 1].map((i) => (
        <View key={i} style={[styles.mockRow, { backgroundColor: pal.surface }]}>
          <View style={[styles.dot, { backgroundColor: i ? pal.chartIncome : pal.chartExpense }]} />
          <View style={[styles.bar, { flex: 1, backgroundColor: pal.inkMuted }]} />
        </View>
      ))}
    </View>
  );
}

export default function AppearanceSettings() {
  const p = useTokens();
  const { mode, setMode, haptics, setHaptics } = useAppearance();
  const reduced = useReducedMotion();

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.screen}>
      <Stack.Screen options={{ title: 'Appearance & feel' }} />

      <View style={{ gap: space.md }}>
        <Text style={[type.overline, styles.groupTitle, { color: p.inkMuted }]} accessibilityRole="header">
          THEME
        </Text>
        <View style={styles.modes} accessibilityRole="radiogroup">
          {MODES.map((m) => {
            const on = mode === m.value;
            return (
              <Pressable
                key={m.value}
                feedback="select"
                scaleTo={0.96}
                onPress={() => setMode(m.value)}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${m.label}. ${m.hint}`}
                style={[
                  styles.mode,
                  {
                    backgroundColor: p.surface,
                    borderColor: on ? (p.mode === 'dark' ? p.lime : p.ink) : p.hairline,
                    borderWidth: on ? 2 : StyleSheet.hairlineWidth,
                  },
                ]}
              >
                {m.value === 'system' ? (
                  <View style={{ flexDirection: 'row' }}>
                    <View style={{ flex: 1 }}>
                      <Preview pal={lightP} half="left" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Preview pal={darkP} half="right" />
                    </View>
                  </View>
                ) : (
                  <Preview pal={m.value === 'dark' ? darkP : lightP} />
                )}
                <View style={styles.modeLabel}>
                  <View style={[styles.radio, { borderColor: on ? (p.mode === 'dark' ? p.lime : p.ink) : p.outline }]}>
                    {on ? <View style={[styles.radioDot, { backgroundColor: p.mode === 'dark' ? p.lime : p.ink }]} /> : null}
                  </View>
                  <Text style={[type.label, { color: p.ink }]}>{m.label}</Text>
                </View>
                <Text style={[type.bodySm, { color: p.inkMuted, fontSize: 12 }]} numberOfLines={1}>
                  {m.hint}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ListGroup title="Feel">
        <ListRow
          icon="vibrate"
          title="Haptics"
          description="A light tap on keys, tabs, swipes and saves"
          right={
            <Toggle
              value={haptics}
              onValueChange={(on) => {
                setHaptics(on);
                if (on) haptic.success();
              }}
              accessibilityLabel="Haptics"
            />
          }
        />
        <ListRow
          icon="motion-outline"
          title="Motion"
          description={reduced ? 'Calmed by the phone’s “Remove animations” setting' : 'Follows the phone’s “Remove animations” setting'}
          right={<Text style={[type.label, { color: p.inkMuted }]}>{reduced ? 'Reduced' : 'Full'}</Text>}
        />
      </ListGroup>

      <View style={[styles.note, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
        <BrandMark size={32} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[type.titleSm, { color: p.ink }]}>Saved on this phone</Text>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>Each phone in the family keeps its own look, so your partner can pick theirs.</Text>
        </View>
        <Icon name="cellphone" size={20} color={p.inkMuted} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  groupTitle: { marginLeft: 4 },
  modes: { flexDirection: 'row', gap: space.sm },
  mode: { flex: 1, borderRadius: radius.lg, padding: space.sm, gap: space.sm, minWidth: 0 },
  modeLabel: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 2 },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 8, height: 8, borderRadius: 4 },
  preview: { height: 120, borderRadius: radius.md, padding: 8, gap: 6, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3 },
  mockHero: { borderRadius: 8, padding: 7, gap: 6 },
  mockRow: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 6, padding: 6 },
  dot: { width: 10, height: 10, borderRadius: 3 },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.lg },
});
