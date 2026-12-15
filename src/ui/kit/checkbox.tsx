import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { Icon } from '../components';
import { useTokens } from '../theme';
import { radius, type } from '../tokens';
import { Pressable } from './pressable';

const BOX = 22;

function useCheckColors(on: boolean) {
  const p = useTokens();
  const fill = p.mode === 'dark' ? p.lime : p.ink;
  return { box: on ? fill : 'transparent', border: on ? fill : p.outline, tick: p.mode === 'dark' ? p.onLime : '#FFFFFF' };
}

/**
 * A square tick box. `status` follows Paper's Checkbox so swapping is easy. Without `onPress` it is
 * only the mark, for a row that handles the press itself (so buttons don't nest).
 */
export function Checkbox({
  status,
  onPress,
  disabled,
  accessibilityLabel,
}: {
  status: 'checked' | 'unchecked' | 'indeterminate';
  onPress?: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const on = status !== 'unchecked';
  const c = useCheckColors(on);
  const mark = on ? (
    <Animated.View entering={ZoomIn.duration(140)}>
      <Icon name={status === 'indeterminate' ? 'minus' : 'check-bold'} size={15} color={c.tick} />
    </Animated.View>
  ) : null;
  if (!onPress) return <View style={[styles.box, { backgroundColor: c.box, borderColor: c.border }]}>{mark}</View>;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      feedback="select"
      scaleTo={0.88}
      hitSlop={13}
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: status === 'indeterminate' ? 'mixed' : on, disabled: !!disabled }}
      style={[styles.box, { backgroundColor: c.box, borderColor: c.border }]}
    >
      {mark}
    </Pressable>
  );
}

/** A whole row that ticks: box, label, optional description and trailing content. */
export function CheckRow({
  label,
  description,
  checked,
  onPress,
  disabled,
  right,
  style,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onPress: () => void;
  disabled?: boolean;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      feedback="select"
      scaleTo={0.985}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: !!disabled }}
      accessibilityLabel={[label, description].filter(Boolean).join('. ')}
      style={[styles.row, style]}
    >
      <Checkbox status={checked ? 'checked' : 'unchecked'} />
      <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
        <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]} numberOfLines={2}>
          {label}
        </Text>
        {description ? <Text style={[type.bodySm, { color: p.inkMuted }]}>{description}</Text> : null}
      </View>
      {right}
    </Pressable>
  );
}

/** A round radio mark (the row around it handles the press). */
export function RadioMark({ selected }: { selected: boolean }) {
  const p = useTokens();
  const fill = p.mode === 'dark' ? p.lime : p.ink;
  return (
    <View style={[styles.radio, { borderColor: selected ? fill : p.outline }]}>
      {selected ? <Animated.View entering={ZoomIn.duration(140)} style={[styles.radioDot, { backgroundColor: fill }]} /> : null}
    </View>
  );
}

/** One choice of a radio group: mark, label and an optional description. */
export function RadioRow({
  label,
  description,
  selected,
  onPress,
  disabled,
  right,
  style,
}: {
  label: string;
  description?: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      feedback="select"
      scaleTo={0.985}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: !!disabled }}
      accessibilityLabel={[label, description].filter(Boolean).join('. ')}
      style={[styles.row, style]}
    >
      <RadioMark selected={selected} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]}>{label}</Text>
        {description ? <Text style={[type.bodySm, { color: p.inkMuted }]}>{description}</Text> : null}
      </View>
      {right}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { width: BOX, height: BOX, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radio: { width: BOX, height: BOX, borderRadius: radius.pill, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10, minHeight: 48 },
});
