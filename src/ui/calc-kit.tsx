import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { BarChart } from 'react-native-gifted-charts';
import { Chip, HelperText, Text, TextInput, TouchableRipple, useTheme } from 'react-native-paper';

import type { GrowthYear } from '@/domain/calculators';
import { formatINR, parseRupeesToPaise } from '@/domain/money';

import { Card, Icon, muted, useTone } from './components';

/** Building blocks for calculator screens: inputs that keep their text, a result card, a growth chart and a year table. */

/** "12", "7.5", "1,50,000" → number; empty or invalid → null. */
export function parseNumber(s: string): number | null {
  const t = s.replace(/[,\s%₹]/g, '');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Rupee text → paise, or null. */
export function parseAmount(s: string): number | null {
  const p = parseRupeesToPaise(s);
  return p === null ? null : p;
}

/** 4500000 → "45,000" for prefilling an amount field. */
export function amountText(paise: number): string {
  return formatINR(Math.round(paise / 100) * 100, { noSymbol: true });
}

export function Field({
  label,
  value,
  onChange,
  suffix,
  prefix,
  hint,
  error,
  chips,
  integer,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  prefix?: string;
  hint?: string;
  error?: string | null;
  /** Quick picks shown under the field. */
  chips?: { label: string; value: string }[];
  integer?: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      <TextInput
        mode="outlined"
        label={label}
        value={value}
        onChangeText={onChange}
        keyboardType={integer ? 'number-pad' : 'decimal-pad'}
        left={prefix ? <TextInput.Affix text={prefix} /> : undefined}
        right={suffix ? <TextInput.Affix text={suffix} /> : undefined}
        error={!!error}
      />
      {chips ? (
        <View style={styles.chips}>
          {chips.map((c) => (
            <Chip key={c.label} compact selected={value === c.value} onPress={() => onChange(c.value)}>
              {c.label}
            </Chip>
          ))}
        </View>
      ) : null}
      {error ? (
        <HelperText type="error" style={styles.helper}>
          {error}
        </HelperText>
      ) : hint ? (
        <HelperText type="info" style={styles.helper}>
          {hint}
        </HelperText>
      ) : null}
    </View>
  );
}

export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { label: string; value: T }[];
  onChange: (v: T) => void;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text variant="labelLarge">{label}</Text>
      <View style={styles.chips}>
        {options.map((o) => (
          <Chip key={String(o.value)} selected={value === o.value} onPress={() => onChange(o.value)}>
            {o.label}
          </Chip>
        ))}
      </View>
    </View>
  );
}

/** The headline result with supporting rows. */
export function ResultCard({ label, value, sub, rows, children }: { label: string; value: string; sub?: string; rows?: [string, string][]; children?: ReactNode }) {
  const theme = useTheme();
  return (
    <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 10 }}>
      <View>
        <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer }}>
          {label}
        </Text>
        <Text variant="displaySmall" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer, fontVariant: ['tabular-nums'] }} adjustsFontSizeToFit numberOfLines={1}>
          {value}
        </Text>
        {sub ? (
          <Text variant="bodyMedium" style={{ color: theme.colors.onPrimaryContainer }}>
            {sub}
          </Text>
        ) : null}
      </View>
      {rows?.length ? (
        <View style={styles.rows}>
          {rows.map(([k, v]) => (
            <View key={k} style={{ minWidth: '30%', flexGrow: 1 }}>
              <Text variant="labelSmall" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }}>
                {k}
              </Text>
              <Text variant="titleMedium" style={{ fontWeight: '700', color: theme.colors.onPrimaryContainer, fontVariant: ['tabular-nums'] }}>
                {v}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {children}
    </Card>
  );
}

export function Note({ children, icon = 'information-outline' }: { children: ReactNode; icon?: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { gap: 10, alignItems: 'flex-start' }]}>
      <Icon name={icon} size={18} color={theme.colors.onSurfaceVariant} />
      <Text variant="bodySmall" style={[muted(theme), { flex: 1 }]}>
        {children}
      </Text>
    </View>
  );
}

/** Stacked yearly bars: what was put in and what it grew by. */
export function GrowthBars({ years, width, investedLabel = 'Invested', gainLabel = 'Returns' }: { years: GrowthYear[]; width: number; investedLabel?: string; gainLabel?: string }) {
  const theme = useTheme();
  const t = useTone();
  const [selected, setSelected] = useState<number | null>(null);
  if (!years.length) return null;
  // At most ~12 bars: every k-th year, always the last.
  const step = Math.ceil(years.length / 12);
  const shown = years.filter((y, i) => (years.length - 1 - i) % step === 0);
  const investedColor = theme.colors.primary;
  const gainColor = t.income;
  const barWidth = Math.max(10, Math.min(28, (width - 80) / shown.length - 8));
  const data = shown.map((y, i) => ({
    stacks: [
      { value: Math.max(0, y.invested) / 100, color: selected === null || selected === i ? investedColor : `${investedColor}66` },
      { value: Math.max(0, y.value - y.invested) / 100, color: selected === null || selected === i ? gainColor : `${gainColor}66` },
    ],
    label: String(y.year),
    onPress: () => setSelected(selected === i ? null : i),
  }));
  const max = Math.max(...shown.map((y) => Math.max(y.value, y.invested))) / 100;
  const sel = selected !== null ? shown[selected] : null;
  return (
    <View style={{ gap: 6 }}>
      <BarChart
        stackData={data}
        barWidth={barWidth}
        spacing={8}
        initialSpacing={8}
        hideRules
        noOfSections={3}
        maxValue={max * 1.08}
        yAxisThickness={0}
        xAxisThickness={0}
        yAxisLabelWidth={48}
        yAxisTextStyle={{ color: theme.colors.onSurfaceVariant, fontSize: 10 }}
        xAxisLabelTextStyle={{ color: theme.colors.onSurfaceVariant, fontSize: 10 }}
        formatYLabel={(v) => formatINR(Number(v) * 100, { compact: true })}
        height={150}
        width={width - 64}
        disableScroll
        isAnimated
      />
      <View style={[styles.row, { gap: 16 }]}>
        <Legend color={investedColor} label={investedLabel} />
        <Legend color={gainColor} label={gainLabel} />
      </View>
      <Text variant="bodySmall" style={muted(theme)}>
        {sel
          ? `Year ${sel.year}: ${investedLabel.toLowerCase()} ${formatINR(sel.invested, { compact: true })}, worth ${formatINR(sel.value, { compact: true })}`
          : 'Tap a bar for that year. Years along the bottom.'}
      </Text>
    </View>
  );
}

export function Legend({ color, label }: { color: string; label: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { gap: 6 }]}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
      <Text variant="labelSmall" style={muted(theme)}>
        {label}
      </Text>
    </View>
  );
}

/** A collapsible year-by-year table. */
export function YearTable({ title = 'Year by year', columns, rows }: { title?: string; columns: string[]; rows: (string | number)[][] }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <Card padded={false}>
      <TouchableRipple onPress={() => setOpen(!open)}>
        <View style={[styles.row, { padding: 16, justifyContent: 'space-between' }]}>
          <Text variant="titleSmall" style={{ fontWeight: '700' }}>
            {title}
          </Text>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} />
        </View>
      </TouchableRipple>
      {open ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
          <View style={[styles.tr, { borderColor: theme.colors.outlineVariant }]}>
            {columns.map((c, i) => (
              <Text key={c} variant="labelSmall" style={[muted(theme), styles.td, i === 0 && styles.first]}>
                {c}
              </Text>
            ))}
          </View>
          {rows.map((r, ri) => (
            <View key={ri} style={[styles.tr, { borderColor: theme.colors.outlineVariant }]}>
              {r.map((cell, i) => (
                <Text key={i} variant="bodySmall" style={[styles.td, i === 0 && styles.first, { fontVariant: ['tabular-nums'] }]}>
                  {cell}
                </Text>
              ))}
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

export const calcStyles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  pair: { flexDirection: 'row', gap: 8 },
});

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  helper: { paddingHorizontal: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rows: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tr: { flexDirection: 'row', paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  td: { flex: 1, textAlign: 'right' },
  first: { flex: 0.6, textAlign: 'left' },
});
