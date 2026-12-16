import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '../components';
import { useTokens } from '../theme';
import { alpha, radius, type } from '../tokens';
import { Pressable, type Feedback } from './pressable';

export type ButtonMode = 'contained' | 'lime' | 'tonal' | 'outlined' | 'text';

/**
 * Pill buttons. `contained` is the primary action (lime on dark, ink on light); `lime` is the brand
 * highlight in both modes; `tonal` for secondary actions; `outlined` and `text` for the rest.
 */
export function Button({
  mode = 'text',
  icon,
  onPress,
  onLongPress,
  loading,
  disabled,
  compact,
  danger,
  feedback,
  children,
  style,
  accessibilityLabel,
}: {
  mode?: ButtonMode;
  icon?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
  /** Destructive: colors the label with the danger tone. */
  danger?: boolean;
  feedback?: Feedback;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const p = useTokens();
  const c = colors(mode, p, danger);
  const height = compact ? 36 : 48;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled || loading}
      feedback={feedback}
      accessibilityLabel={accessibilityLabel ?? (typeof children === 'string' ? children : undefined)}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      hitSlop={compact ? 6 : 0}
      style={[
        styles.base,
        { height, paddingHorizontal: mode === 'text' ? (compact ? 8 : 12) : compact ? 14 : 22, backgroundColor: c.bg },
        mode === 'outlined' && { borderWidth: 1, borderColor: p.outline },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={c.fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Icon name={icon} size={compact ? 16 : 18} color={c.fg} /> : null}
          {children != null ? (
            <Text style={[type.label, { color: c.fg, fontSize: compact ? 13 : 15 }]} numberOfLines={1}>
              {children}
            </Text>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}

function colors(mode: ButtonMode, p: ReturnType<typeof useTokens>, danger?: boolean) {
  switch (mode) {
    case 'contained':
      return danger ? { bg: p.danger, fg: p.mode === 'dark' ? p.bg : '#FFFFFF' } : { bg: p.accent, fg: p.onAccent };
    case 'lime':
      return { bg: p.lime, fg: p.onLime };
    case 'tonal':
      return { bg: p.mode === 'dark' ? p.raised : p.sunken, fg: danger ? p.danger : p.ink };
    case 'outlined':
      return { bg: 'transparent', fg: danger ? p.danger : p.ink };
    case 'text':
      return { bg: 'transparent', fg: danger ? p.danger : p.link };
  }
}

/** A round icon-only button. Always give it an accessibility label. */
export function IconButton({
  icon,
  onPress,
  onLongPress,
  size = 22,
  mode = 'plain',
  color,
  disabled,
  selected,
  feedback,
  accessibilityLabel,
  style,
}: {
  icon: string;
  onPress?: () => void;
  onLongPress?: () => void;
  size?: number;
  mode?: 'plain' | 'tonal' | 'lime';
  color?: string;
  disabled?: boolean;
  selected?: boolean;
  feedback?: Feedback;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  const box = Math.max(40, size + 18);
  const bg = mode === 'lime' || selected ? p.lime : mode === 'tonal' ? (p.mode === 'dark' ? p.raised : p.sunken) : 'transparent';
  const fg = color ?? (mode === 'lime' || selected ? p.onLime : p.ink);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      feedback={feedback}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled, selected: !!selected }}
      hitSlop={Math.max(0, (48 - box) / 2)}
      scaleTo={0.9}
      style={[{ width: box, height: box, borderRadius: box / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }, style]}
    >
      <Icon name={icon} size={size} color={fg} />
    </Pressable>
  );
}

/** A small count or dot on a tab or row. */
export function Badge({ value, tone = 'lime', style }: { value?: number | string; tone?: 'lime' | 'danger'; style?: StyleProp<ViewStyle> }) {
  const p = useTokens();
  const bg = tone === 'lime' ? p.lime : p.danger;
  const fg = tone === 'lime' ? p.onLime : p.mode === 'dark' ? p.bg : '#FFFFFF';
  if (value === undefined) return <View style={[styles.dot, { backgroundColor: bg, borderColor: p.bg }, style]} />;
  return (
    <View style={[styles.badge, { backgroundColor: bg }, style]}>
      <Text style={[type.overline, { color: fg, letterSpacing: 0, fontSize: 11 }]}>{typeof value === 'number' && value > 99 ? '99+' : value}</Text>
    </View>
  );
}

/** Translucent wash of a color, for tinted tiles. */
export const wash = (color: string, mode: 'light' | 'dark') => alpha(color, mode === 'dark' ? 0.16 : 0.1);

const styles = StyleSheet.create({
  base: { borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  badge: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
