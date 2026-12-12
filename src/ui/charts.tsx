import { useState } from 'react';
import { View } from 'react-native';
import { BarChart, PieChart } from 'react-native-gifted-charts';
import { Text, useTheme } from 'react-native-paper';

import { formatINR } from '@/domain/money';

import { useHideAmounts } from './data';
import { useTone } from './components';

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
