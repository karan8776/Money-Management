import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { GrowthYear } from '@/domain/calculators';
import { formatINR, parseRupeesToPaise } from '@/domain/money';

import { Card, Icon } from './components';
import { Chip, Choices, Hint, HeroCard, IconTile, Field as KitField, Overline, Pressable, StatGroup, StatTile } from './kit';
import { useTokens } from './theme';
import { dark, layout, space, type } from './tokens';
import { ColumnChart } from './viz';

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
    <View style={{ gap: space.sm }}>
      <KitField
        label={label}
        value={value}
        onChangeText={onChange}
        keyboardType={integer ? 'number-pad' : 'decimal-pad'}
        left={prefix ? <KitField.Affix text={prefix} /> : undefined}
        right={suffix ? <KitField.Affix text={suffix} /> : undefined}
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
      {error ? <Hint error>{error}</Hint> : hint ? <Hint>{hint}</Hint> : null}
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
    <Choices label={label}>
      {options.map((o) => (
        <Chip key={String(o.value)} selected={value === o.value} onPress={() => onChange(o.value)}>
          {o.label}
        </Chip>
      ))}
    </Choices>
  );
}

/** The headline result with supporting figures, on the ink hero. */
export function ResultCard({
  label,
  value,
  sub,
  rows,
  children,
}: {
  label: string;
  value: string;
  sub?: string;
  rows?: [string, string][];
  children?: ReactNode;
}) {
  return (
    <HeroCard>
      <View style={{ gap: space.xs }}>
        <Overline color={dark.inkMuted}>{label}</Overline>
        <Text style={[type.display, { color: dark.ink, fontVariant: ['tabular-nums'] }]} adjustsFontSizeToFit numberOfLines={1}>
          {value}
        </Text>
        {sub ? <Text style={[type.bodySm, { color: dark.inkMuted }]}>{sub}</Text> : null}
      </View>
      {rows?.length && rows.length <= 2 ? (
        <StatGroup>
          {rows.map(([k, v]) => (
            <StatTile key={k} label={k} value={v} compact />
          ))}
        </StatGroup>
      ) : rows?.length ? (
        <View style={styles.grid}>
          {rows.map(([k, v]) => (
            <View key={k} style={styles.cell}>
              <StatTile label={k} value={v} compact />
            </View>
          ))}
        </View>
      ) : null}
      {children}
    </HeroCard>
  );
}

export function Note({ children, icon = 'information-outline' }: { children: ReactNode; icon?: string }) {
  const p = useTokens();
  return (
    <View style={[styles.row, { gap: 10, alignItems: 'flex-start' }]}>
      <Icon name={icon} size={18} color={p.inkMuted} />
      <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>{children}</Text>
    </View>
  );
}

/** Stacked yearly bars: what was put in and what it grew by. */
export function GrowthBars({
  years,
  investedLabel = 'Invested',
  gainLabel = 'Returns',
}: {
  years: GrowthYear[];
  width?: number;
  investedLabel?: string;
  gainLabel?: string;
}) {
  const p = useTokens();
  if (!years.length) return null;
  // At most ~12 bars: every k-th year, always the last.
  const step = Math.ceil(years.length / 12);
  const shown = years.filter((y, i) => (years.length - 1 - i) % step === 0);
  return (
    <ColumnChart
      stacked
      data={shown.map((y) => ({ label: String(y.year), values: [Math.max(0, y.invested), Math.max(0, y.value - y.invested)] }))}
      series={[
        { name: investedLabel, color: p.chartTransfer },
        { name: gainLabel, color: p.chartIncome },
      ]}
      hint="Tap or drag across the bars to see a year."
    />
  );
}

/** A color key next to a chart. */
export function Legend({ color, label }: { color: string; label: string }) {
  const p = useTokens();
  return (
    <View style={[styles.row, { gap: 6 }]}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text style={[type.label, { color: p.inkMuted, fontSize: 12 }]}>{label}</Text>
    </View>
  );
}

/** A collapsible year-by-year table. */
export function YearTable({ title = 'Year by year', columns, rows }: { title?: string; columns: string[]; rows: (string | number)[][] }) {
  const p = useTokens();
  const [open, setOpen] = useState(false);
  return (
    <Card padded={false}>
      <Pressable
        onPress={() => setOpen(!open)}
        feedback="select"
        scaleTo={0.99}
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}, ${open ? 'hide' : 'show'}`}
        style={[styles.row, styles.tableHead]}
      >
        <IconTile icon="table" size={36} />
        <Text style={[type.titleSm, { color: p.ink, flex: 1 }]}>{title}</Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} color={p.inkMuted} />
      </Pressable>
      {open ? (
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
          <View style={[styles.tr, { borderColor: p.hairline }]}>
            {columns.map((c, i) => (
              <Text key={c} style={[type.overline, { color: p.inkMuted }, styles.td, i === 0 && styles.first]}>
                {c.toUpperCase()}
              </Text>
            ))}
          </View>
          {rows.map((r, ri) => (
            <View key={ri} style={[styles.tr, { borderColor: p.hairline }]}>
              {r.map((cell, i) => (
                <Text key={i} style={[type.bodySm, { color: p.ink }, styles.td, i === 0 && styles.first, { fontVariant: ['tabular-nums'] }]}>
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
  screen: { padding: layout.screenMargin, gap: space.lg, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  pair: { flexDirection: 'row', gap: space.sm },
});

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center' },
  tableHead: { gap: space.md, padding: space.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.lg, columnGap: space.lg },
  cell: { flexBasis: '40%', flexGrow: 1, flexDirection: 'row' },
  tr: { flexDirection: 'row', paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  td: { flex: 1, textAlign: 'right' },
  first: { flex: 0.6, textAlign: 'left' },
});
