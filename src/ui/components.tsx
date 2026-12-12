import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Surface, Text, useTheme, type MD3Theme } from 'react-native-paper';

import { formatINR, type FormatOptions } from '@/domain/money';

import { useHideAmounts } from './data';
import { tone } from './theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export function Icon({ name, size = 22, color }: { name: string; size?: number; color?: string }) {
  const theme = useTheme();
  return <MaterialCommunityIcons name={name as IconName} size={size} color={color ?? theme.colors.onSurface} />;
}

export function useTone() {
  return tone(useTheme().dark);
}

/** A formatted rupee amount that respects the "hide amounts" privacy setting. */
export function Money({
  value,
  kind,
  signed,
  variant = 'bodyLarge',
  style,
  ...opts
}: {
  value: number;
  /** Colors the amount; 'auto' picks by sign. */
  kind?: 'income' | 'expense' | 'transfer' | 'auto';
  /** Prefix expenses with "-" and income with "+". */
  signed?: boolean;
  variant?: ComponentProps<typeof Text>['variant'];
  style?: StyleProp<TextStyle>;
} & FormatOptions) {
  const hidden = useHideAmounts();
  const t = useTone();
  const k = kind === 'auto' ? (value < 0 ? 'expense' : 'income') : kind;
  const color = k ? t[k] : undefined;
  let text: string;
  if (hidden) text = '₹ ••••';
  else if (signed && kind === 'expense') text = `-${formatINR(Math.abs(value), opts)}`;
  else if (signed && kind === 'income') text = `+${formatINR(Math.abs(value), opts)}`;
  else text = formatINR(value, opts);
  return (
    <Text variant={variant} style={[{ fontVariant: ['tabular-nums'] }, color ? { color } : null, style]} numberOfLines={1}>
      {text}
    </Text>
  );
}

export function CategoryAvatar({ icon, color, size = 40 }: { icon: string; color: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: `${color}22`, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={size * 0.55} color={color} />
    </View>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const theme = useTheme();
  return (
    <Surface
      elevation={0}
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant },
        padded && { padding: 16 },
        style,
      ]}
    >
      {children}
    </Surface>
  );
}

export function SectionTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.sectionTitle}>
      <Text variant="titleMedium" style={{ fontWeight: '700' }}>
        {title}
      </Text>
      {action}
    </View>
  );
}

export function ProgressBar({ value, color, track }: { value: number; color: string; track?: string }) {
  const theme = useTheme();
  const pct = Math.max(0, Math.min(100, value));
  return (
    <View style={[styles.track, { backgroundColor: track ?? theme.colors.surfaceVariant }]}>
      <View style={[styles.fill, { width: `${pct}%`, backgroundColor: color }]} />
    </View>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: string; title: string; body?: string; action?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primaryContainer }]}>
        <Icon name={icon} size={32} color={theme.colors.primary} />
      </View>
      <Text variant="titleMedium" style={{ textAlign: 'center', fontWeight: '600' }}>
        {title}
      </Text>
      {body ? (
        <Text variant="bodyMedium" style={{ textAlign: 'center', color: theme.colors.onSurfaceVariant }}>
          {body}
        </Text>
      ) : null}
      {action}
    </View>
  );
}

export function muted(theme: MD3Theme) {
  return { color: theme.colors.onSurfaceVariant };
}

export const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, marginBottom: 8 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  empty: { alignItems: 'center', gap: 10, padding: 32 },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center' },
  screen: { padding: 16, gap: 12, paddingBottom: 120 },
});
