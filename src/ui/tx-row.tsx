import { useRef, type ReactNode } from 'react';
import { Pressable as RNPressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import ReanimatedSwipeable, { SwipeDirection, type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { interpolate, useAnimatedReaction, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Icon } from './components';
import { haptic } from './haptics';
import { useTokens } from './theme';
import { INK, type } from './tokens';

/** How far a row travels before letting go fires its action. */
const ACTION_WIDTH = 96;

function Action({
  side,
  translation,
  label,
  icon,
  color,
}: {
  side: 'left' | 'right';
  translation: SharedValue<number>;
  label: string;
  icon: string;
  color: string;
}) {
  // One haptic each time the swipe crosses the point where releasing commits.
  useAnimatedReaction(
    () => Math.abs(translation.get()) >= ACTION_WIDTH,
    (armed, was) => {
      if (armed && was === false) scheduleOnRN(haptic.threshold);
    },
  );
  // Hidden at rest so the action color never bleeds through the row's rounded corners.
  const panel = useAnimatedStyle(() => ({ opacity: translation.get() === 0 ? 0 : 1 }));
  const content = useAnimatedStyle(() => {
    const d = Math.abs(translation.get());
    return {
      opacity: interpolate(d, [0, ACTION_WIDTH * 0.6], [0, 1], 'clamp'),
      transform: [{ scale: interpolate(d, [ACTION_WIDTH * 0.4, ACTION_WIDTH], [0.7, 1], 'clamp') }],
    };
  });
  return (
    <Animated.View style={[styles.action, { backgroundColor: color, alignItems: side === 'left' ? 'flex-start' : 'flex-end' }, panel]}>
      <Animated.View style={[styles.actionInner, content]}>
        <Icon name={icon} size={22} color={INK} />
        <Text style={[type.label, { color: INK, fontSize: 12 }]}>{label}</Text>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * A list row you can swipe: right to duplicate for today, left to delete. Tapping opens it.
 * Releasing past the action width fires the action. Screen readers get both as custom actions.
 */
export function SwipeRow({
  children,
  onPress,
  onDuplicate,
  onDelete,
  style,
  rowStyle,
  accessibilityLabel,
}: {
  children: ReactNode;
  onPress: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  style?: StyleProp<ViewStyle>;
  rowStyle?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const p = useTokens();
  const ref = useRef<SwipeableMethods>(null);
  // A drag that ends over the row must not also count as a tap (web reports the release as a click).
  const dragging = useRef(false);
  return (
    <ReanimatedSwipeable
      ref={ref}
      friction={1.4}
      leftThreshold={ACTION_WIDTH}
      rightThreshold={ACTION_WIDTH}
      overshootFriction={6}
      dragOffsetFromLeft={12}
      dragOffsetFromRight={-12}
      containerStyle={style}
      renderLeftActions={(_, translation) => <Action side="left" translation={translation} label="Duplicate" icon="content-copy" color={p.lime} />}
      renderRightActions={(_, translation) => (
        <Action side="right" translation={translation} label="Delete" icon="trash-can-outline" color={p.chartExpense} />
      )}
      onSwipeableOpenStartDrag={() => {
        dragging.current = true;
      }}
      onSwipeableClose={() => {
        dragging.current = false;
      }}
      onSwipeableWillOpen={(dir) => {
        if (dir === SwipeDirection.RIGHT) {
          // Duplicate keeps the row, so it springs straight back.
          ref.current?.close();
          haptic.success();
          onDuplicate();
        }
      }}
      onSwipeableOpen={(dir) => {
        dragging.current = false;
        // Delete waits for the row to finish sliding out; removing it mid-animation strands the gesture.
        if (dir === SwipeDirection.LEFT) {
          onDelete();
          ref.current?.reset();
        }
      }}
    >
      <RNPressable
        onPress={() => {
          if (dragging.current) return;
          haptic.tap();
          onPress();
        }}
        style={({ pressed }) => [rowStyle, { backgroundColor: pressed ? (p.mode === 'dark' ? p.raised : p.sunken) : p.surface }]}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint="Opens to edit. Swipe right to duplicate, left to delete."
        accessibilityActions={[
          { name: 'duplicate', label: 'Duplicate for today' },
          { name: 'delete', label: 'Delete' },
        ]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'duplicate') onDuplicate();
          if (e.nativeEvent.actionName === 'delete') onDelete();
        }}
      >
        {children}
      </RNPressable>
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  action: { flex: 1, width: '100%', justifyContent: 'center', paddingHorizontal: 24 },
  actionInner: { alignItems: 'center', gap: 2, width: 64 },
});
