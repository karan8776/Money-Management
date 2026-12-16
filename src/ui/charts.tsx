import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue, withSpring } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { formatINR } from '@/domain/money';

import { useHideAmounts } from './data';
import { spring } from './motion';
import { useTokens } from './theme';
import { type } from './tokens';
import { AreaChart, ColumnChart, SegmentBar } from './viz';

export interface Slice {
  value: number;
  color: string;
  label: string;
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Category ring with the total in the middle; slices are separated by 2pt gaps and sweep in. */
export function Donut({ slices, total, size = 170 }: { slices: Slice[]; total: number; size?: number }) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const stroke = 16;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const sum = slices.reduce((s, x) => s + Math.max(0, x.value), 0);
  const sweep = useSharedValue(0);
  useEffect(() => {
    sweep.set(0);
    sweep.set(withSpring(1, spring.gentle));
  }, [sum, sweep]);
  let start = 0;
  return (
    <View style={{ width: size, height: size }} accessibilityRole="image" accessibilityLabel={slices.map((s) => `${s.label} ${Math.round((s.value / (sum || 1)) * 100)}%`).join(', ')}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={p.track} strokeWidth={stroke} fill="none" />
        {sum > 0
          ? slices.map((s, i) => {
              const len = (Math.max(0, s.value) / sum) * c;
              const at = start;
              start += len;
              return <Arc key={i} c={c} r={r} size={size} stroke={stroke} color={s.color} at={at} len={Math.max(0, len - (slices.length > 1 ? 2 : 0))} sweep={sweep} />;
            })
          : null}
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Text style={[type.overline, { color: p.inkMuted, textTransform: 'uppercase' }]}>Spent</Text>
        <Text style={[type.stat, { color: p.ink }]}>{hidden ? '₹ ••••' : formatINR(total, { compact: true })}</Text>
      </View>
    </View>
  );
}

function Arc({
  c,
  r,
  size,
  stroke,
  color,
  at,
  len,
  sweep,
}: {
  c: number;
  r: number;
  size: number;
  stroke: number;
  color: string;
  at: number;
  len: number;
  sweep: ReturnType<typeof useSharedValue<number>>;
}) {
  const props = useAnimatedProps(() => ({ strokeDasharray: [len * sweep.get(), c], strokeDashoffset: -at * sweep.get() }));
  return (
    <AnimatedCircle
      cx={size / 2}
      cy={size / 2}
      r={r}
      stroke={color}
      strokeWidth={stroke}
      fill="none"
      transform={`rotate(-90 ${size / 2} ${size / 2})`}
      animatedProps={props}
    />
  );
}

/** Income vs spending columns for the last few months (`width` is measured; kept for callers). */
export function TrendBars({ data }: { data: { label: string; income: number; expense: number }[]; width?: number }) {
  const p = useTokens();
  return (
    <ColumnChart
      data={data.map((d) => ({ label: d.label, values: [d.income, d.expense] }))}
      series={[
        { name: 'Money in', color: p.chartIncome },
        { name: 'Spent', color: p.chartExpense },
      ]}
    />
  );
}

/** At most `max` evenly spaced items, always keeping the first and the last (for line charts). */
export function thin<T>(xs: T[], max = 12): T[] {
  if (xs.length <= max) return xs;
  const step = (xs.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => xs[Math.round(i * step)]);
}

/** A value over time (net worth, a loan, the forecast balance), zoomed to its range so changes are visible. */
export function NetWorthLine({ data, points = true, name }: { data: { label: string; value: number }[]; width?: number; points?: boolean; name?: string }) {
  return <AreaChart data={data} points={points && data.length <= 12} name={name} />;
}

/** One stacked horizontal bar, e.g. equity / debt / gold. */
export function StackedBar({ parts, height = 14 }: { parts: { value: number; color: string }[]; height?: number }) {
  return <SegmentBar parts={parts} height={height} />;
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', gap: 2 },
});
