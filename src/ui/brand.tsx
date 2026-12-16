import { useEffect } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { ease } from './motion';
import { FONT, INK, LIME } from './tokens';

/** The mark: a lime coin with an ink ₹. */
export function BrandMark({ size = 72, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.coin, { width: size, height: size, borderRadius: size / 2 }, style]} accessibilityRole="image" accessibilityLabel="Family Money">
      <View style={[styles.ring, { inset: size * 0.08, borderRadius: size, borderWidth: Math.max(1.5, size * 0.035) }]} />
      <Text style={[styles.glyph, { fontSize: size * 0.56, lineHeight: size * 0.7, marginTop: size * 0.02 }]}>₹</Text>
    </View>
  );
}

/** The mark breathing slowly: for the first load. Still when motion is reduced. */
export function PulsingMark({ size = 72 }: { size?: number }) {
  const reduced = useReducedMotion();
  const s = useSharedValue(1);
  useEffect(() => {
    if (reduced) return;
    s.set(withRepeat(withSequence(withTiming(1.06, { duration: 700, easing: ease }), withTiming(1, { duration: 700, easing: ease })), -1));
  }, [reduced, s]);
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  return (
    <Animated.View style={anim}>
      <BrandMark size={size} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  coin: { backgroundColor: LIME, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', borderColor: 'rgba(11,12,11,0.14)' },
  glyph: { color: INK, fontFamily: FONT.display, fontWeight: '800', textAlign: 'center' },
});
