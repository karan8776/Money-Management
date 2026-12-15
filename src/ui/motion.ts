import { Platform } from 'react-native';
import { Easing, FadeIn, FadeInDown, FadeOut, LinearTransition, ReduceMotion } from 'react-native-reanimated';

import { duration, spring } from './tokens';

export { duration, spring };

/** The standard easing for timed motion: fast out, soft landing. */
export const ease = Easing.bezier(0.2, 0, 0, 1);

export const timing = {
  fast: { duration: duration.fast, easing: ease, reduceMotion: ReduceMotion.System },
  base: { duration: duration.base, easing: ease, reduceMotion: ReduceMotion.System },
  slow: { duration: duration.slow, easing: ease, reduceMotion: ReduceMotion.System },
} as const;

const STAGGER_MS = 40;
const STAGGER_MAX = 8;

/**
 * Entrance for the `index`-th block of a screen: rises 12pt and fades in, 40ms after the one
 * before it. Only the first eight are staggered, so long lists don't trickle in.
 * Not on web: there the entering animation pins blocks absolutely and they overlap.
 */
export function enter(index = 0) {
  if (Platform.OS === 'web') return undefined;
  return FadeInDown.withInitialValues({ opacity: 0, transform: [{ translateY: 12 }] })
    .springify()
    .damping(spring.gentle.damping)
    .stiffness(spring.gentle.stiffness)
    .delay(Math.min(index, STAGGER_MAX) * STAGGER_MS)
    .reduceMotion(ReduceMotion.System);
}

export const fadeIn = FadeIn.duration(duration.base).easing(ease).reduceMotion(ReduceMotion.System);
export const fadeOut = FadeOut.duration(duration.fast).easing(ease).reduceMotion(ReduceMotion.System);

/** Items moving when a list changes around them. */
export const layout = LinearTransition.springify().damping(spring.ui.damping).stiffness(spring.ui.stiffness).reduceMotion(ReduceMotion.System);
