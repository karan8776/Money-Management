import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Text, useTheme, type MD3Theme } from 'react-native-paper';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { formatINR, type FormatOptions } from '@/domain/money';

import { useHideAmounts } from './data';
import { spring } from './motion';
import { tone, useTokens } from './theme';
import { alpha, categoryTint, layout, radius, space, type } from './tokens';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export function Icon({ name, size = 22, color }: { name: string; size?: number; color?: string }) {
  const theme = useTheme();
  return <MaterialCommunityIcons name={name as IconName} size={size} color={color ?? theme.colors.onSurface} />;
}

/** Text colors for amounts: income, expense, transfer and warning. */
export function useTone() {
  return tone(useTheme().dark);
}

/** The text of an amount, or the privacy mask. */
export function moneyText(value: number, hidden: boolean, opts: FormatOptions & { sign?: '+' | '-' } = {}): string {
  if (hidden) return '₹ ••••';
  const { sign, ...fmt } = opts;
  return sign ? `${sign}${formatINR(Math.abs(value), fmt)}` : formatINR(value, fmt);
}

/**
 * A formatted rupee amount that respects the "hide amounts" privacy setting. Figures are tabular
 * so columns of amounts line up; `hero` sets a big proportional figure with a smaller ₹.
 */
export function Money({
  value,
  kind,
  signed,
  variant = 'bodyLarge',
  hero,
  style,
  ...opts
}: {
  value: number;
  /** Colors the amount; 'auto' picks by sign. */
  kind?: 'income' | 'expense' | 'transfer' | 'auto';
  /** Prefix expenses with "-" and income with "+". */
  signed?: boolean;
  variant?: ComponentProps<typeof Text>['variant'];
  /** The one big figure of a view. */
  hero?: boolean;
  style?: StyleProp<TextStyle>;
} & FormatOptions) {
  const hidden = useHideAmounts();
  const t = useTone();
  const k = kind === 'auto' ? (value < 0 ? 'expense' : 'income') : kind;
  const color = k ? t[k] : undefined;
  const sign = signed && kind === 'expense' ? '-' : signed && kind === 'income' ? '+' : undefined;
  const text = moneyText(value, hidden, { ...opts, sign });

  if (hero) {
    const at = text.indexOf('₹');
    const flat = StyleSheet.flatten(style) ?? {};
    const size = flat.fontSize ?? type.hero.fontSize;
    return (
      <Text style={[type.hero, { fontSize: size, lineHeight: Math.round(size * 1.12) }, color ? { color } : null, style]} numberOfLines={1} adjustsFontSizeToFit>
        {text.slice(0, at)}
        <Text style={{ fontSize: Math.round(size * 0.58), fontFamily: type.hero.fontFamily, fontWeight: '700' }}>₹</Text>
        {text.slice(at + 1)}
      </Text>
    );
  }
  return (
    <Text variant={variant} style={[styles.amount, color ? { color } : null, style]} numberOfLines={1}>
      {text}
    </Text>
  );
}

/** A category or goal icon on a soft tile of its color (lightened in dark mode so it stays legible). */
export function CategoryAvatar({ icon, color, size = 40 }: { icon: string; color: string; size?: number }) {
  const { mode } = useTokens();
  const tint = categoryTint(color, mode);
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.32), backgroundColor: tint.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={Math.round(size * 0.52)} color={tint.fg} />
    </View>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const p = useTokens();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: p.surface, borderColor: p.hairline },
        p.mode === 'light' && styles.cardLift,
        padded && { padding: layout.cardPadding },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionTitle({ title, action }: { title: string; action?: ReactNode }) {
  const p = useTokens();
  return (
    <View style={styles.sectionTitle}>
      <Text style={[type.title, { color: p.ink, flexShrink: 1 }]} accessibilityRole="header">
        {title}
      </Text>
      {action}
    </View>
  );
}

/** A meter that fills with a spring. `value` is a percentage. */
export function ProgressBar({ value, color, track, height = 8 }: { value: number; color: string; track?: string; height?: number }) {
  const p = useTokens();
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const w = useSharedValue(0);
  useEffect(() => {
    w.value = withSpring(pct, spring.gentle);
  }, [pct, w]);
  const fill = useAnimatedStyle(() => ({ width: `${w.value}%` }));
  return (
    <View
      style={[styles.track, { height, borderRadius: height / 2, backgroundColor: track ?? p.track }]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
    >
      <Animated.View style={[{ height, borderRadius: height / 2, backgroundColor: color }, fill]} />
    </View>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: string; title: string; body?: string; action?: ReactNode }) {
  const p = useTokens();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyHalo, { borderColor: p.hairline }]}>
        <View style={[styles.emptyIcon, { backgroundColor: p.mode === 'dark' ? alpha(p.lime, 0.14) : p.lime }]}>
          <Icon name={icon} size={30} color={p.mode === 'dark' ? p.lime : p.onLime} />
        </View>
      </View>
      <Text style={[type.title, { color: p.ink, textAlign: 'center' }]}>{title}</Text>
      {body ? <Text style={[type.body, { textAlign: 'center', color: p.inkMuted, maxWidth: 320 }]}>{body}</Text> : null}
      {action}
    </View>
  );
}

export function muted(theme: MD3Theme) {
  return { color: theme.colors.onSurfaceVariant };
}

export const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cardLift: { boxShadow: '0 1px 2px rgba(11,12,11,0.05)' },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, marginTop: space.md, marginBottom: space.xs },
  amount: { fontVariant: ['tabular-nums'], fontWeight: '600' },
  track: { overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  empty: { alignItems: 'center', gap: space.md, paddingVertical: space.x4, paddingHorizontal: space.xxl },
  emptyHalo: { padding: 10, borderRadius: 32, borderWidth: 1, marginBottom: space.sm },
  emptyIcon: { width: 64, height: 64, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  screen: { padding: layout.screenMargin, gap: space.lg, paddingBottom: 128 },
});
