import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import Svg, { Line, Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { formatINR } from '@/domain/money';

import { useHideAmounts } from '../data';
import { haptic } from '../haptics';
import { useTokens } from '../theme';
import { alpha, type } from '../tokens';
import { Legend, useAxisFormat, useReveal, useWidth } from './parts';
import { linear, nearestIndex, niceTicks } from './scale';

export interface Series {
  name: string;
  color: string;
}

export interface Column {
  label: string;
  /** One value per series, in paise. */
  values: number[];
}

const AXIS_W = 46;
const X_LABEL_H = 22;
const MAX_BAR = 24;
const END_RADIUS = 4;

/** A bar with only its data end rounded. */
function barPath(x: number, w: number, yTop: number, yBase: number, rounded: boolean): string {
  const h = yBase - yTop;
  if (h <= 0) return '';
  const r = rounded ? Math.min(END_RADIUS, w / 2, h) : 0;
  return `M${x},${yBase}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${yBase}Z`;
}

/**
 * Columns over time: grouped (income vs spending) or stacked (invested + returns). Grows in from
 * the baseline; tap or drag across to read a column (with a haptic tick per column).
 */
export function ColumnChart({
  data,
  series,
  stacked,
  height = 168,
  hint = 'Tap or drag across the bars to see a month.',
  style,
  accessibilityLabel,
}: {
  data: Column[];
  series: Series[];
  stacked?: boolean;
  height?: number;
  /** Shown under the legend until a column is selected. */
  hint?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const axis = useAxisFormat();
  const [width, onLayout] = useWidth();
  const [selected, setSelected] = useState<number | null>(null);
  const reveal = useReveal(data.length);
  const last = useSharedValue(-1);

  const n = data.length;
  const k = series.length;
  const plotW = Math.max(0, width - AXIS_W);
  const plotH = height - X_LABEL_H;
  const totals = data.map((d) => (stacked ? d.values.reduce((s, v) => s + Math.max(0, v), 0) : Math.max(0, ...d.values)));
  const ticks = niceTicks(0, Math.max(1, ...totals), 3);
  const top = ticks[ticks.length - 1];
  const y = linear([0, top], [plotH, 6]);
  const groupW = n ? plotW / n : 0;
  const barW = stacked ? Math.min(MAX_BAR + 4, groupW * 0.56) : Math.min(MAX_BAR, Math.max(4, (groupW * 0.7 - 2 * (k - 1)) / k));

  const select = (i: number) => {
    haptic.tick();
    setSelected(i);
  };
  const pan = usePanGesture({
    activeOffsetX: [-8, 8],
    failOffsetY: [-14, 14],
    onUpdate: (e) => {
      const i = nearestIndex(e.x - AXIS_W, n, groupW / 2, groupW);
      if (i !== last.get()) {
        last.set(i);
        scheduleOnRN(select, i);
      }
    },
    onFinalize: () => {
      last.set(-1);
    },
  });

  const grow = useAnimatedStyle(() => ({ transform: [{ scaleY: reveal.get() }] }));
  const sel = selected !== null && selected < n ? data[selected] : null;
  const money = (v: number) => (hidden ? '••••' : formatINR(v, { compact: true }));
  const summary =
    accessibilityLabel ??
    data.map((d) => `${d.label}: ${series.map((s, j) => `${s.name} ${hidden ? 'hidden' : formatINR(d.values[j] ?? 0)}`).join(', ')}`).join('. ');

  return (
    <View style={[{ gap: 12 }, style]}>
      <View onLayout={onLayout} style={{ height }} accessible accessibilityRole="image" accessibilityLabel={summary}>
        {width > 0 ? (
          <GestureDetector gesture={pan}>
            <View style={StyleSheet.absoluteFill}>
              {/* Grid and axis labels. */}
              <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
                {ticks.map((t) => (
                  <Line key={t} x1={AXIS_W} x2={width} y1={y(t)} y2={y(t)} stroke={p.hairline} strokeWidth={1} />
                ))}
              </Svg>
              {ticks.map((t) => (
                <Text key={t} style={[styles.yLabel, { top: y(t) - 8, color: p.inkMuted }]} numberOfLines={1}>
                  {t === 0 ? '0' : axis(t)}
                </Text>
              ))}
              {/* Bars, grown from the baseline. */}
              <Animated.View style={[StyleSheet.absoluteFill, { transformOrigin: `50% ${plotH}px 0` }, grow]} pointerEvents="none">
                <Svg width={width} height={height}>
                  {data.map((d, i) => {
                    const dim = selected !== null && selected !== i;
                    const cx = AXIS_W + groupW * i + groupW / 2;
                    if (stacked) {
                      let base = plotH;
                      const lastIdx = d.values.reduce((li, v, j) => (v > 0 ? j : li), -1);
                      return d.values.map((v, j) => {
                        if (v <= 0) return null;
                        const segTop = base - (plotH - y(v));
                        const path = barPath(cx - barW / 2, barW, segTop, base, j === lastIdx);
                        base = segTop - 2; // 2pt surface gap between stacked parts
                        return <Path key={`${i}-${j}`} d={path} fill={dim ? alpha(series[j].color, 0.35) : series[j].color} />;
                      });
                    }
                    const start = cx - (barW * k + 2 * (k - 1)) / 2;
                    return d.values.map((v, j) => (
                      <Path
                        key={`${i}-${j}`}
                        d={barPath(start + j * (barW + 2), barW, y(Math.max(0, v)), plotH, true)}
                        fill={dim ? alpha(series[j].color, 0.35) : series[j].color}
                      />
                    ));
                  })}
                </Svg>
              </Animated.View>
              {/* Tap targets and x labels. */}
              {data.map((d, i) => (
                <Pressable
                  key={d.label + i}
                  onPress={() => (selected === i ? setSelected(null) : select(i))}
                  accessibilityLabel={`${d.label}: ${series.map((s, j) => `${s.name} ${money(d.values[j] ?? 0)}`).join(', ')}`}
                  style={[styles.col, { left: AXIS_W + groupW * i, width: groupW, height }]}
                >
                  <Text
                    style={[type.overline, styles.xLabel, { color: selected === i ? p.ink : p.inkMuted, top: plotH + 6, textTransform: 'none', letterSpacing: 0 }]}
                    numberOfLines={1}
                  >
                    {d.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </GestureDetector>
        ) : null}
      </View>
      <Legend items={series.map((s, j) => ({ label: s.name, color: s.color, value: sel ? money(sel.values[j] ?? 0) : undefined }))} />
      <Text style={[type.bodySm, { color: p.inkMuted }]}>{sel ? sel.label : hint}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  yLabel: { position: 'absolute', left: 0, width: AXIS_W - 8, fontSize: 10, lineHeight: 16, textAlign: 'right', fontVariant: ['tabular-nums'] },
  col: { position: 'absolute', top: 0 },
  xLabel: { position: 'absolute', left: 0, right: 0, textAlign: 'center', fontSize: 11 },
});
