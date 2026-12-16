import type { ReactNode } from 'react';
import { Pressable as RNPressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { haptic } from '../haptics';
import { spring } from '../motion';

const AnimatedPressable = Animated.createAnimatedComponent(RNPressable);

export type Feedback = 'tap' | 'select' | 'key' | 'none';

export type PressProps = Omit<PressableProps, 'style' | 'children'> & {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Haptic on press. Default 'tap'. */
  feedback?: Feedback;
  /** How far it sinks while held. */
  scaleTo?: number;
};

/**
 * The one pressable of the app: sinks with a spring while held and answers with a haptic.
 * Long-press plays its own haptic.
 */
export function Pressable({ children, style, feedback = 'tap', scaleTo = 0.97, onPress, onLongPress, onPressIn, onPressOut, disabled, ...rest }: PressProps) {
  const s = useSharedValue(1);
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPressIn={(e) => {
        s.set(withSpring(scaleTo, spring.press));
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        s.set(withSpring(1, spring.press));
        onPressOut?.(e);
      }}
      onPress={
        onPress
          ? (e) => {
              if (feedback !== 'none') haptic[feedback]();
              onPress(e);
            }
          : undefined
      }
      onLongPress={
        onLongPress
          ? (e) => {
              haptic.longPress();
              onLongPress(e);
            }
          : undefined
      }
      style={[style, anim, disabled && { opacity: 0.4 }]}
      {...rest}
    >
      {children}
    </AnimatedPressable>
  );
}
