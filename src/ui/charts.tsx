import { useState } from 'react';
import { View } from 'react-native';
import { BarChart, LineChart, PieChart } from 'react-native-gifted-charts';
import { Text, useTheme } from 'react-native-paper';

import { formatINR } from '@/domain/money';

import { useHideAmounts } from './data';
import { styles as ui, useTone } from './components';

export interface Slice {
  value: number;
  color: string;
  label: string;
}

/** Category donut with the total in the middle. */
export function Donut({ slices, total, size = 170 }: { slices: Slice[]; total: number; size?: number }) {
  const theme = useTheme();
  const hidden = useHideAmounts();
  const data = slices.length ? slices.map((s) => ({ value: s.value, color: s.color })) : [{ value: 1, color: theme.colors.surfaceVariant }];
  return (
    <PieChart
      data={data}
      donut
      radius={size / 2}
      innerRadius={size / 2 - 22}
      innerCircleColor={theme.colors.surface}
      centerLabelComponent={() => (
        <View style={{ alignItems: 'center' }}>
          <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>
            Spent
          </Text>
          <Text variant="titleMedium" style={{ fontWeight: '700' }}>
            {hidden ? '₹ ••••' : formatINR(total, { compact: true })}
          </Text>
        </View>
      )}
    />
  );
}

/** Income vs expense bars for the last few months. */
export function TrendBars({ data, width }: { data: { label: string; income: number; expense: number }[]; width: number }) {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const [selected, setSelected] = useState<number | null>(null);
  const bars = data.flatMap((d, i) => [
    {
      value: d.income / 100,
      label: d.label,
      frontColor: selected === i || selected === null ? t.income : `${t.income}66`,
      spacing: 4,
      labelWidth: 40,
      labelTextStyle: { color: theme.colors.onSurfaceVariant, fontSize: 11 },
      onPress: () => setSelected(i === selected ? null : i),
    },
    {
      value: d.expense / 100,
      frontColor: selected === i || selected === null ? t.expense : `${t.expense}66`,
      onPress: () => setSelected(i === selected ? null : i),
    },
  ]);
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.expense])) / 100;
  const barWidth = Math.max(8, Math.min(18, (width - 70) / (data.length * 2) - 12));
  const sel = selected !== null ? data[selected] : null;
  return (
    <View>
      <BarChart
        data={bars}
        barWidth={barWidth}
        spacing={barWidth + 4}
        initialSpacing={10}
        roundedTop
        hideRules
        noOfSections={3}
        maxValue={max * 1.1}
        yAxisThickness={0}
        xAxisThickness={0}
        yAxisLabelWidth={44}
        yAxisTextStyle={{ color: theme.colors.onSurfaceVariant, fontSize: 10 }}
        formatYLabel={(v) => (hidden ? '' : formatINR(Number(v) * 100, { compact: true }))}
        height={150}
        width={width - 60}
        disableScroll
        isAnimated
      />
      <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 6 }}>
        {sel
          ? `${sel.label}: earned ${hidden ? '••••' : formatINR(sel.income)} · spent ${hidden ? '••••' : formatINR(sel.expense)}`
          : 'Tap a month for details. Green = income, red = spending.'}
      </Text>
    </View>
  );
}

/** At most `max` evenly spaced items, always keeping the first and the last (for line charts). */
export function thin<T>(xs: T[], max = 12): T[] {
  if (xs.length <= max) return xs;
  const step = (xs.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => xs[Math.round(i * step)]);
}

/** A value over time (net worth, a loan, the forecast balance), zoomed to its range so changes are visible. */
export function NetWorthLine({ data, width, points = true }: { data: { label: string; value: number }[]; width: number; points?: boolean }) {
  const theme = useTheme();
  const hidden = useHideAmounts();
  const values = data.map((d) => d.value / 100);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.15, Math.abs(max) * 0.02, 1);
  const offset = min - pad > 0 ? Math.floor(min - pad) : 0;
  const top = max + pad;
  const negative = min < 0 ? min - pad : undefined;
  const spacing = data.length > 1 ? Math.max(24, (width - 60 - 40) / (data.length - 1)) : 40;
  return (
    <View>
      <LineChart
        data={data.map((d) => ({ value: d.value / 100 }))}
        areaChart
        curved
        color={theme.colors.primary}
        thickness={2.5}
        startFillColor={theme.colors.primary}
        endFillColor={theme.colors.primary}
        startOpacity={0.25}
        endOpacity={0.02}
        dataPointsColor={theme.colors.primary}
        dataPointsRadius={3}
        hideDataPoints={!points}
        hideRules
        noOfSections={3}
        yAxisOffset={offset}
        maxValue={top - offset}
        mostNegativeValue={negative}
        yAxisThickness={0}
        xAxisThickness={0}
        yAxisLabelWidth={50}
        yAxisTextStyle={{ color: theme.colors.onSurfaceVariant, fontSize: 10 }}
        formatYLabel={(v) => (hidden ? '' : formatINR(Number(v) * 100, { compact: true }))}
        height={150}
        width={width - 60}
        spacing={spacing}
        initialSpacing={18}
        endSpacing={18}
        disableScroll
        isAnimated
      />
      {/* The library's x-axis labels drift from their points, so label the ends here. */}
      <View style={[ui.row, { justifyContent: 'space-between', marginLeft: 50, marginTop: -16 }]}>
        <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>
          {data[0]?.label}
        </Text>
        <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>
          {data[data.length - 1]?.label}
        </Text>
      </View>
    </View>
  );
}

/** One stacked horizontal bar, e.g. equity / debt / gold. */
export function StackedBar({ parts, height = 14 }: { parts: { value: number; color: string }[]; height?: number }) {
  const theme = useTheme();
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  return (
    <View style={[ui.row, { height, borderRadius: height / 2, overflow: 'hidden', backgroundColor: theme.colors.surfaceVariant }]}>
      {total > 0 ? parts.map((p, i) => <View key={i} style={{ flex: Math.max(0, p.value) / total, backgroundColor: p.color, height }} />) : null}
    </View>
  );
}
