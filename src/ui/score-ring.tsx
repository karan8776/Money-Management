import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import Svg, { Circle } from 'react-native-svg';

import type { HealthBand, HealthStatus } from '@/domain/health';

import { useTone } from './components';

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

/** A circular gauge with the score in the middle. */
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
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = score === null ? 0 : Math.max(0, Math.min(100, score)) / 100;
  return (
    <View style={{ width: size, height: size }} accessibilityRole="image" accessibilityLabel={score === null ? 'No score yet' : `Score ${score} out of 100`}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track ?? theme.colors.surfaceVariant} strokeWidth={stroke} fill="none" />
        {pct > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={color}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${c * pct} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </Svg>
      <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
        <Text
          variant={size >= 100 ? 'displaySmall' : 'titleLarge'}
          style={{ fontWeight: '800', color: textColor ?? theme.colors.onSurface, fontVariant: ['tabular-nums'] }}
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
