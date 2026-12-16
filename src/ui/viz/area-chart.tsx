import { useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, useLongPressGesture, usePanGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { useAnimatedProps, useSharedValue } from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { formatINR } from '@/domain/money';

import { useHideAmounts } from '../data';
import { haptic } from '../haptics';
import { useTokens } from '../theme';
import { alpha, type } from '../tokens';
import { Legend, useAxisFormat, useReveal, useWidth } from './parts';
import { linear, nearestIndex, niceTicks } from './scale';

const AXIS_W = 50;
const X_LABEL_H = 20;
const PAD_X = 8;

const AnimatedPath = Animated.createAnimatedComponent(Path);

export interface Point {
  label: string;
  /** Paise. */
  value: number;
}

/**
 * A value over time (net worth, a loan balance, the forecast): a 2pt line over a 10% wash,
 * zoomed to its range, drawn in on mount. Drag across it to read any point.
 */
export function AreaChart({
  data,
  color,
  height = 168,
  points = false,
  reference,
  name = 'Value',
  style,
  accessibilityLabel,
}: {
  data: Point[];
  /** Defaults to the accent-family chart color. */
  color?: string;
  height?: number;
  /** Dots on every point (for short series). */
  points?: boolean;
  /** A dashed horizontal line, e.g. "Keep at month end". */
  reference?: { value: number; label: string };
  /** Series name for the legend and screen readers. */
  name?: string;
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
  const stroke = color ?? p.chartIncome;

  const n = data.length;
  const values = data.map((d) => d.value);
  if (reference) values.push(reference.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const ticks = niceTicks(lo, hi, 3, lo < 0 || (hi > 0 && lo / hi < 0.35));
  const plotW = Math.max(0, width - AXIS_W - PAD_X * 2);
  const plotH = height - X_LABEL_H;
  const y = linear([ticks[0], ticks[ticks.length - 1]], [plotH - 4, 8]);
  const step = n > 1 ? plotW / (n - 1) : 0;
  const x = (i: number) => AXIS_W + PAD_X + (n > 1 ? i * step : plotW / 2);

  const pts = data.map((d, i) => [x(i), y(d.value)] as const);
  const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
  const area = n > 1 ? `${line}L${pts[n - 1][0].toFixed(1)},${plotH}L${pts[0][0].toFixed(1)},${plotH}Z` : '';
  const length = pts.reduce((s, [px, py], i) => (i ? s + Math.hypot(px - pts[i - 1][0], py - pts[i - 1][1]) : 0), 0);

  const draw = useAnimatedProps(() => ({ strokeDashoffset: length * (1 - reveal.get()) }));
  const wash = useAnimatedProps(() => ({ opacity: reveal.get() }));

  const select = (i: number) => {
    if (i >= 0) haptic.tick();
    setSelected(i >= 0 ? i : null);
  };
  const scrub = (px: number) => {
    'worklet';
    const i = nearestIndex(px - AXIS_W - PAD_X, n, 0, step);
    if (i !== last.get()) {
      last.set(i);
      scheduleOnRN(select, i);
    }
  };
  const pan = usePanGesture({
    activeOffsetX: [-8, 8],
    failOffsetY: [-14, 14],
    onUpdate: (e) => scrub(e.x),
    onFinalize: () => {
      last.set(-1);
    },
  });
  const hold = useLongPressGesture({
    minDuration: 250,
    onActivate: (e) => scrub(e.x),
  });
  const gesture = useSimultaneousGestures(pan, hold);

  const money = (v: number) => (hidden ? '••••' : formatINR(v, { compact: true }));
  const sel = selected !== null && selected < n ? selected : null;
  const end = pts[n - 1];
  const summary =
    accessibilityLabel ??
    (n
      ? `${name}: ${data[0].label} ${hidden ? 'hidden' : formatINR(data[0].value)}, ${data[n - 1].label} ${hidden ? 'hidden' : formatINR(data[n - 1].value)}`
      : 'No data yet');

  return (
    <View style={[{ gap: 12 }, style]}>
      <View onLayout={onLayout} style={{ height }} accessible accessibilityRole="image" accessibilityLabel={summary}>
        {width > 0 && n > 0 ? (
          <GestureDetector gesture={gesture}>
            <View style={StyleSheet.absoluteFill}>
              <Svg width={width} height={height}>
                {ticks.map((t) => (
                  <Line key={t} x1={AXIS_W} x2={width} y1={y(t)} y2={y(t)} stroke={p.hairline} strokeWidth={1} />
                ))}
                {reference ? (
                  <Line x1={AXIS_W} x2={width} y1={y(reference.value)} y2={y(reference.value)} stroke={p.inkMuted} strokeWidth={1.5} strokeDasharray="5 4" />
                ) : null}
                {area ? <AnimatedPath d={area} fill={alpha(stroke, 0.1)} animatedProps={wash} /> : null}
                <AnimatedPath
                  d={line}
                  stroke={stroke}
                  strokeWidth={2}
                  fill="none"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray={`${length} ${length}`}
                  animatedProps={draw}
                />
                {points ? pts.map(([px, py], i) => <Circle key={i} cx={px} cy={py} r={3} fill={stroke} />) : null}
                {sel !== null ? (
                  <>
                    <Line x1={pts[sel][0]} x2={pts[sel][0]} y1={4} y2={plotH} stroke={p.inkMuted} strokeWidth={1} />
                    <Circle cx={pts[sel][0]} cy={pts[sel][1]} r={5} fill={stroke} stroke={p.surface} strokeWidth={2} />
                  </>
                ) : end ? (
                  <Circle cx={end[0]} cy={end[1]} r={5} fill={stroke} stroke={p.surface} strokeWidth={2} />
                ) : null}
              </Svg>
              {ticks.map((t) => (
                <Text key={t} style={[styles.yLabel, { top: y(t) - 8, color: p.inkMuted }]} numberOfLines={1}>
                  {t === 0 ? '0' : axis(t)}
                </Text>
              ))}
              <View style={[styles.xRow, { top: plotH + 4, left: AXIS_W }]} pointerEvents="none">
                <Text style={[styles.xLabel, { color: p.inkMuted }]}>{data[0].label}</Text>
                {n > 1 ? <Text style={[styles.xLabel, { color: p.inkMuted }]}>{data[n - 1].label}</Text> : null}
              </View>
            </View>
          </GestureDetector>
        ) : null}
      </View>
      {sel !== null ? (
        <Text style={[type.label, { color: p.ink }]}>
          {data[sel].label} · <Text style={{ fontVariant: ['tabular-nums'] }}>{money(data[sel].value)}</Text>
        </Text>
      ) : reference ? (
        <Legend
          items={[
            { label: name, color: stroke },
            { label: reference.label, color: p.inkMuted, dashed: true, value: money(reference.value) },
          ]}
        />
      ) : (
        <Text style={[type.bodySm, { color: p.inkMuted }]}>Drag across the chart to read any point.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  yLabel: { position: 'absolute', left: 0, width: AXIS_W - 8, fontSize: 10, lineHeight: 16, textAlign: 'right', fontVariant: ['tabular-nums'] },
  xRow: { position: 'absolute', right: 0, flexDirection: 'row', justifyContent: 'space-between' },
  xLabel: { fontSize: 11, lineHeight: 16, fontFamily: type.label.fontFamily, fontWeight: '600' },
});
