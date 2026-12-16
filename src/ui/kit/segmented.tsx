import { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { Icon } from '../components';
import { haptic } from '../haptics';
import { spring } from '../motion';
import { useTokens } from '../theme';
import { radius, type } from '../tokens';
import { Pressable } from './pressable';

export interface Segment<T extends string> {
  value: T;
  label: string;
  icon?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
}

/**
 * Two to four mutually exclusive options with a pill that slides to the selection.
 * Same prop names as Paper's SegmentedButtons, so swapping is an import change.
 */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  buttons,
  activeColor,
  style,
}: {
  value: T;
  onValueChange: (v: T) => void;
  buttons: Segment<T>[];
  /** Pill color; defaults to the accent. */
  activeColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  const [width, setWidth] = useState(0);
  const n = buttons.length;
  const index = Math.max(
    0,
    buttons.findIndex((b) => b.value === value),
  );
  const seg = width > 0 ? (width - 8) / n : 0;
  const x = useSharedValue(0);
  useEffect(() => {
    x.set(withSpring(index * seg, spring.ui));
  }, [index, seg, x]);
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const pillColor = activeColor ?? (p.mode === 'dark' ? p.lime : p.ink);
  const onPill = activeColor ? p.onLime : p.mode === 'dark' ? p.onLime : '#FFFFFF';

  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.track, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }, style]}
    >
      {seg > 0 ? <Animated.View style={[styles.pill, { width: seg, backgroundColor: pillColor }, pill]} /> : null}
      {buttons.map((b) => {
        const on = b.value === value;
        const fg = on ? onPill : p.inkMuted;
        return (
          <Pressable
            key={b.value}
            feedback="none"
            scaleTo={0.96}
            disabled={b.disabled}
            accessibilityRole="tab"
            accessibilityState={{ selected: on, disabled: !!b.disabled }}
            accessibilityLabel={b.accessibilityLabel ?? b.label}
            onPress={() => {
              if (on) return;
              haptic.select();
              onValueChange(b.value);
            }}
            style={styles.segment}
          >
            {b.icon ? <Icon name={b.icon} size={16} color={fg} /> : null}
            <Text style={[type.label, { color: fg }]} numberOfLines={1}>
              {b.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: radius.pill, padding: 4, height: 48 },
  pill: { position: 'absolute', top: 4, bottom: 4, left: 4, borderRadius: radius.pill },
  segment: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
});
