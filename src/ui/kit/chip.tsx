import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '../components';
import { layout as layoutTransition } from '../motion';
import { useTokens } from '../theme';
import { radius, type } from '../tokens';
import { Pressable } from './pressable';

/** A filter or choice chip. Selected chips fill with the accent; plain ones are hairline outlines. */
export function Chip({
  selected,
  icon,
  emoji,
  onPress,
  onClose,
  onLongPress,
  compact,
  disabled,
  children,
  style,
  accessibilityLabel,
}: {
  selected?: boolean;
  icon?: string;
  /** Shown instead of an icon, e.g. a member's emoji. */
  emoji?: string;
  onPress?: () => void;
  /** Shows a ✕ that calls this. */
  onClose?: () => void;
  onLongPress?: () => void;
  compact?: boolean;
  disabled?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const p = useTokens();
  const bg = selected ? (p.mode === 'dark' ? p.lime : p.ink) : 'transparent';
  const fg = selected ? (p.mode === 'dark' ? p.onLime : '#FFFFFF') : p.ink;
  return (
    <Animated.View layout={layoutTransition}>
      <Pressable
        onPress={onPress ?? onClose}
        onLongPress={onLongPress}
        disabled={disabled}
        feedback="select"
        scaleTo={0.95}
        accessibilityRole={onPress ? 'checkbox' : 'button'}
        accessibilityState={{ checked: !!selected, disabled: !!disabled }}
        accessibilityLabel={accessibilityLabel ?? (typeof children === 'string' ? children : undefined)}
        style={[
          styles.chip,
          { height: compact ? 32 : 38, paddingHorizontal: compact ? 12 : 14, backgroundColor: bg, borderColor: selected ? bg : p.hairline },
          style,
        ]}
      >
        <View style={styles.row}>
          {emoji ? <Text style={{ fontSize: compact ? 13 : 15 }}>{emoji}</Text> : null}
          {icon ? <Icon name={selected && !onClose ? 'check' : icon} size={compact ? 14 : 16} color={fg} /> : null}
          <Text style={[type.label, { color: fg, fontSize: compact ? 12 : 13 }]} numberOfLines={1}>
            {children}
          </Text>
          {onClose ? <Icon name="close" size={14} color={fg} /> : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  chip: { borderRadius: radius.pill, borderWidth: 1, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
