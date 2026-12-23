import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { FadeInDown, FadeInUp, FadeOutDown, FadeOutUp, ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { formatAmountInput } from '@/domain/money';

import { Icon } from '../components';
import { useHideAmounts } from '../data';
import { haptic } from '../haptics';
import { layout, spring } from '../motion';
import { useTokens } from '../theme';
import { radius, type } from '../tokens';
import { applyKey, type AmountKey } from '../amount-keys';
import { Pressable } from './pressable';

const rise = FadeInDown.springify().damping(spring.ui.damping).stiffness(spring.ui.stiffness).reduceMotion(ReduceMotion.System);
const fall = FadeInUp.springify().damping(spring.ui.damping).stiffness(spring.ui.stiffness).reduceMotion(ReduceMotion.System);
const outUp = FadeOutUp.duration(140).reduceMotion(ReduceMotion.System);
const outDown = FadeOutDown.duration(140).reduceMotion(ReduceMotion.System);

/**
 * A big figure whose characters roll as it changes: only the characters that changed move.
 * `text` is the display string (e.g. "₹1,23,456"); the ₹ is set smaller.
 * `anchor` keeps characters stable from the right (values that change) or from the left (typing).
 */
export function AnimatedAmount({
  text,
  color,
  size = type.hero.fontSize,
  anchor = 'right',
  direction = 'up',
  style,
  accessibilityLabel,
}: {
  text: string;
  color?: string;
  size?: number;
  anchor?: 'left' | 'right';
  /** Which way new characters roll in. */
  direction?: 'up' | 'down';
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const p = useTokens();
  const chars = [...text];
  const glyph: TextStyle = { ...type.hero, fontSize: size, lineHeight: Math.round(size * 1.15), color: color ?? p.ink };
  return (
    <View style={[styles.row, style]} accessible accessibilityRole="text" accessibilityLabel={accessibilityLabel ?? text}>
      {chars.map((ch, i) => {
        const pos = anchor === 'right' ? chars.length - i : i;
        const small = ch === '₹';
        return (
          <Animated.Text
            key={`${pos}:${ch}`}
            entering={direction === 'up' ? rise : fall}
            exiting={direction === 'up' ? outUp : outDown}
            layout={layout}
            importantForAccessibility="no"
            style={[glyph, small && { fontSize: Math.round(size * 0.58), marginRight: 2 }]}
          >
            {ch}
          </Animated.Text>
        );
      })}
    </View>
  );
}

/** A horizontal shake for rejected input. Returns the style and the trigger. */
export function useShake() {
  const x = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const shake = () => {
    haptic.error();
    x.set(withSequence(
      withTiming(-10, { duration: 50 }),
      withTiming(9, { duration: 60 }),
      withTiming(-6, { duration: 60 }),
      withTiming(3, { duration: 50 }),
      withTiming(0, { duration: 40 }),
    ));
  };
  return [style, shake] as const;
}

/** The text of a raw keypad amount for AnimatedAmount: "₹1,23,456.5" (or ₹0). */
export function keypadText(raw: string): string {
  return `₹${formatAmountInput(raw) || '0'}`;
}

/** An amount that respects "hide amounts": dots crossfade in place of the digits. */
export function HiddenAware({ text, ...rest }: Parameters<typeof AnimatedAmount>[0]) {
  const hidden = useHideAmounts();
  return <AnimatedAmount {...rest} text={hidden ? '₹••••' : text} accessibilityLabel={hidden ? 'Amount hidden' : rest.accessibilityLabel} />;
}

const KEYS: AmountKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];

/**
 * The amount keypad: 3×4 keys with a key haptic each, 60pt high unless `keyHeight` says otherwise
 * (keep it at 48 or more). Long-press ⌫ to clear.
 * Calls `onReject` when a key would make the amount invalid (so the caller can shake).
 */
export function AmountPad({
  value,
  onChange,
  onReject,
  keyHeight = 60,
  style,
}: {
  value: string;
  onChange: (raw: string) => void;
  onReject?: () => void;
  keyHeight?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  const press = (k: AmountKey) => {
    const next = applyKey(value, k);
    if (next === value && k !== 'back' && k !== 'clear') {
      onReject?.();
      return;
    }
    onChange(next);
  };
  return (
    <View style={[styles.pad, style]}>
      {KEYS.map((k) => (
        <Pressable
          key={k}
          feedback="key"
          scaleTo={0.92}
          onPress={() => press(k)}
          onLongPress={k === 'back' ? () => onChange('') : undefined}
          delayLongPress={350}
          accessibilityLabel={k === 'back' ? 'Delete. Hold to clear' : k === '.' ? 'Decimal point' : k}
          style={[styles.key, { height: keyHeight, backgroundColor: k === 'back' ? 'transparent' : p.mode === 'dark' ? p.surface : p.surface }]}
        >
          {k === 'back' ? (
            <Icon name="backspace-outline" size={26} color={p.ink} />
          ) : (
            <Text style={[type.display, { fontSize: 28, lineHeight: 34, color: p.ink, letterSpacing: 0 }]}>{k}</Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}

export { applyKey };

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', overflow: 'hidden' },
  pad: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, columnGap: 8 },
  key: { flexBasis: '31%', flexGrow: 1, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
