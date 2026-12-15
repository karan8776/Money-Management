import { useEffect } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import Animated, { useAnimatedProps, useSharedValue, withSpring } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import type { HealthBand, HealthStatus } from '@/domain/health';

import { useTone } from './components';
import { spring } from './motion';
import { useTokens } from './theme';
import { type } from './tokens';

export const BAND_LABEL: Record<HealthBand, string> = {
  excellent: 'Excellent',
  good: 'Good',
  fair: 'Needs work',
  poor: 'At risk',
};

/** Color for a band or an area's status. */
export function useHealthColor() {
  const theme = useTheme();
  const t = useTone();
  return (k: HealthBand | HealthStatus | null): string => {
    switch (k) {
      case 'excellent':
      case 'good':
        return t.income;
      case 'ok':
      case 'fair':
        return t.warning;
      case 'poor':
        return t.expense;
      default:
        return theme.colors.onSurfaceVariant;
    }
  };
}

/** A circular gauge with the score in the middle; the arc sweeps in with a spring. */
export function ScoreRing({
  score,
  color,
  size = 120,
  stroke = 12,
  track,
  textColor,
  caption,
}: {
  score: number | null;
  color: string;
  size?: number;
  stroke?: number;
  track?: string;
  textColor?: string;
  caption?: string;
}) {
  const theme = useTheme();
  const p = useTokens();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = score === null ? 0 : Math.max(0, Math.min(100, score)) / 100;
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withSpring(pct, spring.gentle);
  }, [pct, progress]);
  const arc = useAnimatedProps(() => ({ strokeDashoffset: c * (1 - progress.value) }));
  const big = size >= 100;
  return (
    <View style={{ width: size, height: size }} accessibilityRole="image" accessibilityLabel={score === null ? 'No score yet' : `Score ${score} out of 100`}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track ?? p.track} strokeWidth={stroke} fill="none" />
        {pct > 0 ? (
          <AnimatedCircle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={color}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${c} ${c}`}
            animatedProps={arc}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </Svg>
      <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
        <Text
          style={[
            big ? type.display : type.stat,
            { color: textColor ?? theme.colors.onSurface, fontVariant: ['tabular-nums'], fontSize: big ? Math.round(size * 0.3) : Math.round(size * 0.32) },
          ]}
        >
          {score === null ? '—' : score}
        </Text>
        {caption ? (
          <Text variant="labelSmall" style={{ color: textColor ?? theme.colors.onSurfaceVariant, opacity: 0.8 }}>
            {caption}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
