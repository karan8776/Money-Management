import { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { formatINR } from '@/domain/money';

import { useHideAmounts } from '../data';
import { spring } from '../motion';
import { useTokens } from '../theme';
import { type } from '../tokens';

/** Width of a view, measured on layout (charts draw to it). */
export function useWidth(initial = 0) {
  const [width, setWidth] = useState(initial);
  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w !== width) setWidth(w);
  };
  return [width, onLayout] as const;
}

/** Compact rupee labels for axes, blank while amounts are hidden. */
export function useAxisFormat() {
  const hidden = useHideAmounts();
  return (paise: number) => (hidden ? '' : formatINR(paise, { compact: true }));
}

/** A 0→1 spring on mount, for grow-in and draw-in. Restarts when `key` changes. */
export function useReveal(key: unknown) {
  const v = useSharedValue(0);
  useEffect(() => {
    v.set(0);
    v.set(withSpring(1, spring.gentle));
  }, [key, v]);
  return v;
}

export interface LegendItem {
  label: string;
  color: string;
  /** Shown after the label, e.g. the scrubbed value. */
  value?: string;
  /** Dashed swatch for reference lines. */
  dashed?: boolean;
}

/** Series key. Labels use text colors; only the swatch carries the series color. */
export function Legend({ items, style }: { items: LegendItem[]; style?: StyleProp<ViewStyle> }) {
  const p = useTokens();
  return (
    <View style={[styles.legend, style]}>
      {items.map((it) => (
        <View key={it.label} style={styles.item}>
          {it.dashed ? (
            <View style={[styles.dash, { borderColor: it.color }]} />
          ) : (
            <View style={[styles.swatch, { backgroundColor: it.color }]} />
          )}
          <Text style={[type.bodySm, { color: p.inkMuted }]}>{it.label}</Text>
          {it.value ? <Text style={[type.label, { color: p.ink, fontVariant: ['tabular-nums'] }]}>{it.value}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/**
 * A thin bar split into parts with 2pt gaps: part-to-whole at a glance (top categories,
 * equity/debt/gold, who spent). It grows in from the left.
 */
export function SegmentBar({
  parts,
  height = 10,
  style,
  accessibilityLabel,
}: {
  parts: { value: number; color: string; label?: string }[];
  height?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const p = useTokens();
  const shown = parts.filter((x) => x.value > 0);
  const total = shown.reduce((s, x) => s + x.value, 0);
  const reveal = useReveal(total);
  const grow = useAnimatedStyle(() => ({ transform: [{ scaleX: reveal.get() }] }));
  const label =
    accessibilityLabel ??
    (shown.some((x) => x.label) ? shown.map((x) => `${x.label ?? ''} ${Math.round((x.value / total) * 100)}%`).join(', ') : undefined);
  return (
    <View
      style={[{ height, borderRadius: height / 2, overflow: 'hidden', backgroundColor: p.track }, style]}
      accessible={!!label}
      accessibilityRole="image"
      accessibilityLabel={label}
    >
      {total > 0 ? (
        <Animated.View style={[styles.segs, { transformOrigin: 'left' }, grow]}>
          {shown.map((x, i) => (
            <View key={i} style={{ flex: x.value / total, backgroundColor: x.color, marginLeft: i ? 2 : 0 }} />
          ))}
        </Animated.View>
      ) : null}
    </View>
  );
}

/**
 * A budget-style meter: fill colored by severity, an optional dashed marker (e.g. how much of
 * the month has gone), and overflow shown as a full bar.
 */
export function Meter({
  value,
  color,
  marker,
  height = 10,
  track,
  style,
}: {
  /** Percent used (may exceed 100). */
  value: number;
  color: string;
  /** Percent position of the dashed marker. */
  marker?: number;
  height?: number;
  track?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const w = useSharedValue(0);
  useEffect(() => {
    w.set(withSpring(pct, spring.gentle));
  }, [pct, w]);
  const fill = useAnimatedStyle(() => ({ width: `${w.get()}%` }));
  return (
    <View
      style={[{ height: height + 6, justifyContent: 'center' }, style]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(Math.min(999, value)) }}
    >
      <View style={{ height, borderRadius: height / 2, backgroundColor: track ?? p.track, overflow: 'hidden' }}>
        <Animated.View style={[{ height, borderRadius: height / 2, backgroundColor: color }, fill]} />
      </View>
      {marker !== undefined && marker > 0 && marker < 100 ? (
        <View style={[styles.marker, { left: `${marker}%`, borderColor: p.ink }]} pointerEvents="none" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  dash: { width: 14, height: 0, borderTopWidth: 1.5, borderStyle: 'dashed' },
  segs: { flex: 1, flexDirection: 'row' },
  marker: { position: 'absolute', top: 0, bottom: 0, width: 0, borderLeftWidth: 1.5, borderStyle: 'dashed', marginLeft: -0.75 },
});
