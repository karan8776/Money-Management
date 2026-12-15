import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeOutDown, ReduceMotion, SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from './components';
import { Pressable } from './kit';
import { spring } from './motion';
import { TAB_BAR_HEIGHT } from './tab-bar';
import { useTokens } from './theme';
import { radius, type } from './tokens';

/**
 * A short note that rises above the tab bar, with an optional action (Open, Undo).
 * It always uses the ink/paper inverse of the screen so it reads over any content.
 */
export function Toast({
  visible,
  message,
  icon,
  action,
  onDismiss,
  duration = 4000,
  aboveTabBar = true,
  lines = 2,
}: {
  visible: boolean;
  message: string;
  icon?: string;
  action?: { label: string; onPress: () => void };
  onDismiss: () => void;
  duration?: number;
  aboveTabBar?: boolean;
  /** Most lines of text before it is cut. */
  lines?: number;
}) {
  const p = useTokens();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(onDismiss, duration);
    return () => clearTimeout(t);
  }, [visible, message, duration, onDismiss]);
  if (!visible) return null;
  const bottom = Math.max(insets.bottom, 12) + (aboveTabBar ? TAB_BAR_HEIGHT + 12 : 4);
  const bg = p.ink;
  const fg = p.mode === 'dark' ? p.bg : '#FFFFFF';
  const act = p.mode === 'dark' ? '#456E00' : p.lime;
  return (
    <Animated.View
      key={message}
      entering={SlideInDown.springify().damping(spring.ui.damping).stiffness(spring.ui.stiffness).reduceMotion(ReduceMotion.System)}
      exiting={FadeOutDown.duration(160)}
      style={[styles.wrap, { bottom }]}
      pointerEvents="box-none"
      accessibilityLiveRegion="polite"
      role="alert"
    >
      <View style={[styles.toast, { backgroundColor: bg }]}>
        {icon ? <Icon name={icon} size={20} color={fg} /> : null}
        <Text style={[type.body, { color: fg, flex: 1, fontSize: 14 }]} numberOfLines={lines}>
          {message}
        </Text>
        {action ? (
          <Pressable
            onPress={() => {
              // The action runs first so an Undo can cancel what dismissing would commit.
              action.onPress();
              onDismiss();
            }}
            hitSlop={8}
            style={styles.action}
          >
            <Text style={[type.label, { color: act, fontSize: 14 }]}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}

/**
 * A note for a pushed screen (no tab bar below it): `show(message)` raises it, `toast` is the
 * element to render last in the screen.
 */
export function useToast(opts: { duration?: number; icon?: string; lines?: number } = {}) {
  const [note, setNote] = useState<{ message: string; action?: { label: string; onPress: () => void } } | null>(null);
  const dismiss = useCallback(() => setNote(null), []);
  const show = useCallback((message: string, action?: { label: string; onPress: () => void }) => setNote({ message, action }), []);
  const toast = (
    <Toast
      visible={!!note}
      message={note?.message ?? ''}
      action={note?.action}
      icon={opts.icon}
      lines={opts.lines}
      duration={opts.duration ?? 5000}
      onDismiss={dismiss}
      aboveTabBar={false}
    />
  );
  return { show, toast };
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    width: '100%',
    maxWidth: 520,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 16,
    paddingRight: 8,
    borderRadius: radius.md,
    boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
  },
  action: { paddingHorizontal: 12, paddingVertical: 10 },
});
