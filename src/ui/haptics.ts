import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * The app's haptic vocabulary. Every touch that changes something answers with one of these,
 * so the same gesture always feels the same. Android uses the system's own haptic constants
 * (no permission, honors the phone's touch-feedback setting); iOS uses the Taptic Engine.
 */
type Kind = 'tap' | 'select' | 'key' | 'toggleOn' | 'toggleOff' | 'tick' | 'longPress' | 'threshold' | 'success' | 'warning' | 'error';

const A = Haptics.AndroidHaptics;
const ANDROID: Record<Kind, Haptics.AndroidHaptics> = {
  tap: A.Virtual_Key,
  select: A.Segment_Tick,
  key: A.Keyboard_Tap,
  toggleOn: A.Toggle_On,
  toggleOff: A.Toggle_Off,
  tick: A.Segment_Frequent_Tick,
  longPress: A.Long_Press,
  threshold: A.Context_Click,
  success: A.Confirm,
  warning: A.Reject,
  error: A.Reject,
};

function ios(kind: Kind): Promise<void> {
  switch (kind) {
    case 'tap':
    case 'toggleOn':
    case 'toggleOff':
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    case 'key':
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    case 'select':
    case 'tick':
      return Haptics.selectionAsync();
    case 'longPress':
    case 'threshold':
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    case 'success':
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    case 'warning':
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    case 'error':
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  }
}

let enabled = true;

/** The Appearance setting: haptics on or off for this phone. */
export function setHapticsEnabled(on: boolean) {
  enabled = on;
}

export function hapticsEnabled() {
  return enabled;
}

function play(kind: Kind) {
  if (!enabled || Platform.OS === 'web') return;
  const p = Platform.OS === 'android' ? Haptics.performAndroidHapticsAsync(ANDROID[kind]) : ios(kind);
  p.catch(() => undefined);
}

export const haptic = {
  /** Buttons, rows, the ＋ button. */
  tap: () => play('tap'),
  /** Tabs, chips, segments, month changes. */
  select: () => play('select'),
  /** Keypad keys. */
  key: () => play('key'),
  toggle: (on: boolean) => play(on ? 'toggleOn' : 'toggleOff'),
  /** Each point while scrubbing a chart. */
  tick: () => play('tick'),
  longPress: () => play('longPress'),
  /** A swipe action is armed. */
  threshold: () => play('threshold'),
  success: () => play('success'),
  warning: () => play('warning'),
  error: () => play('error'),
};
