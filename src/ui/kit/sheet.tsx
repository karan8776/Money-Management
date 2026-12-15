import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable as RNPressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic } from '../haptics';
import { spring, timing } from '../motion';
import { useTokens } from '../theme';
import { radius, space, type } from '../tokens';

const DISMISS_DISTANCE = 110;
const DISMISS_VELOCITY = 900;

/**
 * A bottom sheet: slides up over a dimmed backdrop, drags down to close, closes on the back
 * button and on a backdrop tap. Content scrolls; `footer` stays pinned above the keyboard.
 */
export function Sheet({
  visible,
  onDismiss,
  title,
  subtitle,
  children,
  footer,
  dismissable = true,
}: {
  visible: boolean;
  onDismiss: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** When false, only the footer's actions close it. */
  dismissable?: boolean;
}) {
  const p = useTokens();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const offset = useSharedValue(height);
  const drag = useSharedValue(0);

  if (visible && !mounted) setMounted(true);

  useEffect(() => {
    if (visible) {
      drag.set(0);
      offset.set(withSpring(0, spring.gentle));
    } else if (mounted) {
      offset.set(withTiming(height, timing.base, (done) => {
        if (done) scheduleOnRN(setMounted, false);
      }));
    }
  }, [visible, mounted, height, offset, drag]);

  const pan = usePanGesture({
    enabled: dismissable,
    activeOffsetY: 8,
    failOffsetX: [-24, 24],
    onUpdate: (e) => {
      drag.set(Math.max(0, e.translationY));
    },
    onDeactivate: (e) => {
      if (e.translationY > DISMISS_DISTANCE || e.velocityY > DISMISS_VELOCITY) {
        scheduleOnRN(haptic.tap);
        scheduleOnRN(onDismiss);
      } else {
        drag.set(withSpring(0, spring.ui));
      }
    },
  });

  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: offset.get() + drag.get() }] }));
  const backdrop = useAnimatedStyle(() => ({ opacity: interpolate(offset.get() + drag.get(), [0, height], [1, 0]) }));

  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => {
        if (dismissable) onDismiss();
      }}>
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: p.scrim }, backdrop]}>
          <RNPressable
            style={styles.fill}
            onPress={dismissable ? onDismiss : undefined}
            accessibilityLabel="Close"
            accessibilityRole="button"
            importantForAccessibility="no"
          />
        </Animated.View>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.bottom} pointerEvents="box-none">
          <Animated.View
            accessibilityViewIsModal
            style={[styles.sheet, { backgroundColor: p.raised, maxHeight: height * 0.92 - insets.top, paddingBottom: Math.max(insets.bottom, space.lg) }, sheet]}
          >
            <GestureDetector gesture={pan}>
              <View style={styles.head}>
                <View style={[styles.handle, { backgroundColor: p.outline }]} />
                {title ? (
                  <View style={styles.titles}>
                    <Text style={[type.headline, { color: p.ink, fontSize: 22, lineHeight: 28 }]} accessibilityRole="header">
                      {title}
                    </Text>
                    {subtitle ? <Text style={[type.bodySm, { color: p.inkMuted }]}>{subtitle}</Text> : null}
                  </View>
                ) : null}
              </View>
            </GestureDetector>
            <ScrollView style={styles.body} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" bounces={false}>
              {children}
            </ScrollView>
            {footer ? <View style={[styles.footer, { borderTopColor: p.hairline }]}>{footer}</View> : null}
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bottom: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, overflow: 'hidden', width: '100%', maxWidth: 720, alignSelf: 'center' },
  head: { paddingTop: 10, paddingHorizontal: space.xxl, paddingBottom: space.sm },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, opacity: 0.6, marginBottom: space.md },
  titles: { gap: 2 },
  body: { flexGrow: 0 },
  content: { paddingHorizontal: space.xxl, paddingBottom: space.lg, gap: space.lg },
  footer: { flexDirection: 'row', gap: space.md, justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: space.xxl, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
