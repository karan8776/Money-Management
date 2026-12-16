import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { haptic } from '../haptics';
import { spring } from '../motion';
import { useTokens } from '../theme';
import { Pressable } from './pressable';

const W = 52;
const H = 32;
const KNOB = 24;

/** An on/off switch: the knob springs across and the track fills with the accent. */
export function Toggle({
  value,
  onValueChange,
  disabled,
  accessibilityLabel,
}: {
  value: boolean;
  onValueChange?: (v: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const p = useTokens();
  const on = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    on.set(withSpring(value ? 1 : 0, spring.ui));
  }, [value, on]);
  const offTrack = p.mode === 'dark' ? p.hairline : p.sunken;
  const onTrack = p.mode === 'dark' ? p.lime : p.ink;
  const offKnob = p.outline;
  const onKnob = p.mode === 'dark' ? p.onLime : '#FFFFFF';
  const track = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(on.get(), [0, 1], [offTrack, onTrack]),
    borderColor: interpolateColor(on.get(), [0, 1], [p.outline, onTrack]),
  }));
  const knob = useAnimatedStyle(() => ({
    transform: [{ translateX: on.get() * (W - KNOB - 8) }],
    backgroundColor: interpolateColor(on.get(), [0, 1], [offKnob, onKnob]),
  }));
  return (
    <Pressable
      feedback="none"
      disabled={disabled}
      scaleTo={0.94}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      hitSlop={8}
      onPress={() => {
        haptic.toggle(!value);
        onValueChange?.(!value);
      }}
    >
      <Animated.View style={[styles.track, track]}>
        <Animated.View style={[styles.knob, knob]} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { width: W, height: H, borderRadius: H / 2, borderWidth: 2, justifyContent: 'center', paddingHorizontal: 2 },
  knob: { width: KNOB, height: KNOB, borderRadius: KNOB / 2 },
});
