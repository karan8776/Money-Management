import { router } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useState } from 'react';
import { Keyboard, Modal, Platform, Pressable as RNPressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withSpring, withTiming, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { pendingCount } from '@/repos/sms-inbox';

import { Icon } from './components';
import { useQuery } from './data';
import { haptic } from './haptics';
import { Badge, Pressable } from './kit';
import { spring, timing } from './motion';
import { useTokens } from './theme';
import { alpha, radius, type } from './tokens';

export const TAB_BAR_HEIGHT = 68;
const GAP = 12;
const PLUS = 56;
const PILL_W = 56;

/** Bottom padding a tab screen needs so its last item clears the floating bar. */
export function useTabBarInset(): number {
  const insets = useSafeAreaInsets();
  return Math.max(insets.bottom, GAP) + TAB_BAR_HEIGHT + 24;
}

/** [active, inactive] icons per tab. */
const ICONS: Record<string, [string, string]> = {
  index: ['home-variant', 'home-variant-outline'],
  transactions: ['receipt-text', 'receipt-text-outline'],
  budgets: ['chart-pie', 'chart-pie-outline'],
  more: ['view-grid', 'view-grid-outline'],
};

const QUICK: { label: string; icon: string; go: () => void }[] = [
  { label: 'Expense', icon: 'arrow-up-right', go: () => router.push({ pathname: '/add', params: { kind: 'expense' } }) },
  { label: 'Income', icon: 'arrow-down-left', go: () => router.push({ pathname: '/add', params: { kind: 'income' } }) },
  { label: 'Transfer', icon: 'swap-horizontal', go: () => router.push({ pathname: '/add', params: { kind: 'transfer' } }) },
  { label: 'Paste a bank message', icon: 'message-text-outline', go: () => router.push('/import/text') },
];

/**
 * The floating tab bar: a raised pill with a sliding indicator and a lime ＋ in the middle.
 * Tap ＋ to add a transaction; hold it for a quick menu. Hides while the keyboard is up.
 */
export function FloatingTabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const p = useTokens();
  const pending = useQuery(pendingCount);
  const [width, setWidth] = useState(0);
  const [menu, setMenu] = useState(false);
  const slots = state.routes.length + 1; // the ＋ sits in the middle
  const mid = Math.floor(state.routes.length / 2);
  const slotOf = (i: number) => (i >= mid ? i + 1 : i);
  const slotW = width / slots;

  const x = useSharedValue(-1);
  useEffect(() => {
    if (!slotW) return;
    const target = slotOf(state.index) * slotW + (slotW - PILL_W) / 2;
    x.set(x.get() < 0 ? target : withSpring(target, spring.ui));
  }, [state.index, slotW, x]); // eslint-disable-line react-hooks/exhaustive-deps
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }], opacity: x.get() < 0 ? 0 : 1 }));

  const hide = useSharedValue(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => hide.set(withTiming(1, timing.fast)));
    const gone = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => hide.set(withTiming(0, timing.base)));
    return () => {
      show.remove();
      gone.remove();
    };
  }, [hide]);
  const bottom = Math.max(insets.bottom, GAP);
  const bar = useAnimatedStyle(() => ({ transform: [{ translateY: hide.get() * (TAB_BAR_HEIGHT + bottom + 20) }] }));

  const activeBg = p.mode === 'dark' ? alpha(p.lime, 0.16) : p.ink;
  const activeFg = p.mode === 'dark' ? p.lime : '#FFFFFF';

  const tab = (route: (typeof state.routes)[number], i: number) => {
    const focused = i === state.index;
    const { options } = descriptors[route.key];
    const label = typeof options.title === 'string' ? options.title : route.name;
    const badge = route.name === 'more' && pending > 0 ? pending : undefined;
    return (
      <Pressable
        key={route.key}
        feedback="none"
        scaleTo={0.9}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={badge ? `${label}, ${badge} to review` : label}
        onPress={() => {
          const e = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused) haptic.select();
          if (!focused && !e.defaultPrevented) navigateToTab(route.key);
        }}
        onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
        style={styles.slot}
      >
        <View style={styles.iconBox}>
          <Icon name={(ICONS[route.name] ?? ['circle', 'circle-outline'])[focused ? 0 : 1]} size={22} color={focused ? activeFg : p.inkMuted} />
          {badge ? <Badge value={badge} style={styles.badge} /> : null}
        </View>
        <Text style={[type.overline, styles.label, { color: focused ? p.ink : p.inkMuted }]} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <>
      <Animated.View pointerEvents="box-none" style={[styles.wrap, { bottom }, bar]}>
        <View
          role="tablist"
          onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
          style={[
            styles.bar,
            {
              backgroundColor: p.raised,
              borderColor: p.hairline,
              boxShadow: p.mode === 'dark' ? '0 12px 32px rgba(0,0,0,0.55)' : '0 10px 30px rgba(11,12,11,0.14), 0 1px 3px rgba(11,12,11,0.08)',
            },
          ]}
        >
          <Animated.View style={[styles.pill, { backgroundColor: activeBg, top: 10 }, pill]} pointerEvents="none" />
          {state.routes.slice(0, mid).map((r, i) => tab(r, i))}
          <View style={styles.slot}>
            <Pressable
              feedback="tap"
              scaleTo={0.88}
              accessibilityLabel="Add transaction. Hold for more options"
              onPress={() => router.push('/add')}
              onLongPress={() => setMenu(true)}
              delayLongPress={320}
              style={[styles.plus, { backgroundColor: p.lime, boxShadow: `0 6px 18px ${alpha(p.lime, p.mode === 'dark' ? 0.35 : 0.55)}` }]}
            >
              <Icon name="plus" size={30} color={p.onLime} />
            </Pressable>
          </View>
          {state.routes.slice(mid).map((r, i) => tab(r, i + mid))}
        </View>
      </Animated.View>
      <QuickMenu visible={menu} onClose={() => setMenu(false)} bottom={bottom + TAB_BAR_HEIGHT + 12} />
    </>
  );
}

function QuickMenu({ visible, onClose, bottom }: { visible: boolean; onClose: () => void; bottom: number }) {
  const p = useTokens();
  if (!visible) return null;
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={[StyleSheet.absoluteFill, { backgroundColor: p.scrim }]}>
        <RNPressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
      </Animated.View>
      <Animated.View
        entering={ZoomIn.springify().damping(spring.bouncy.damping).stiffness(spring.bouncy.stiffness)}
        style={[styles.menu, { bottom, backgroundColor: p.raised, borderColor: p.hairline }]}
        accessibilityViewIsModal
      >
        {QUICK.map((q) => (
          <Pressable
            key={q.label}
            scaleTo={0.97}
            onPress={() => {
              onClose();
              q.go();
            }}
            style={styles.menuRow}
          >
            <View style={[styles.menuIcon, { backgroundColor: p.mode === 'dark' ? p.surface : p.sunken }]}>
              <Icon name={q.icon} size={20} color={p.ink} />
            </View>
            <Text style={[type.titleSm, { color: p.ink }]}>{q.label}</Text>
          </Pressable>
        ))}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: TAB_BAR_HEIGHT,
    width: '100%',
    maxWidth: 520,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pill: { position: 'absolute', left: 0, width: PILL_W, height: 30, borderRadius: radius.pill },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center', height: '100%', gap: 4 },
  iconBox: { height: 30, justifyContent: 'center' },
  badge: { position: 'absolute', top: -4, right: -14 },
  label: { fontSize: 10, letterSpacing: 0.2, lineHeight: 12 },
  plus: { width: PLUS, height: PLUS, borderRadius: PLUS / 2, alignItems: 'center', justifyContent: 'center', marginTop: -26 },
  menu: { position: 'absolute', alignSelf: 'center', minWidth: 260, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: 8 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 10, paddingVertical: 10, borderRadius: radius.md },
  menuIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
