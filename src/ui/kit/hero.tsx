import { LinearGradient } from 'expo-linear-gradient';
import { Children, Fragment, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ThemeProvider } from 'react-native-paper';

import { Money } from '../components';
import { darkTheme, useTokens } from '../theme';
import { alpha, dark, heroBackground, LIME, radius, space, type } from '../tokens';

/**
 * The one ink card at the top of a screen. Its content is always set in the dark palette
 * (a nested dark theme), so Money, Text and meters inside pick the right colors by themselves.
 */
export function HeroCard({ children, style, glow = true, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; glow?: boolean; padded?: boolean }) {
  const outer = useTokens();
  return (
    <ThemeProvider theme={darkTheme}>
      <View style={[styles.hero, { backgroundColor: heroBackground(outer.mode), borderColor: outer.mode === 'dark' ? dark.hairline : 'transparent' }, style]}>
        {glow ? (
          <LinearGradient
            colors={[alpha(LIME, outer.mode === 'dark' ? 0.16 : 0.22), alpha(LIME, 0)]}
            start={{ x: 1, y: 0 }}
            end={{ x: 0.3, y: 0.75 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
        ) : null}
        <View style={padded ? styles.pad : undefined}>{children}</View>
      </View>
    </ThemeProvider>
  );
}

/** Small uppercase kicker above a figure or section. */
export function Overline({ children, color, style }: { children: ReactNode; color?: string; style?: StyleProp<ViewStyle> }) {
  const p = useTokens();
  return (
    <View style={style}>
      <Text style={[type.overline, { color: color ?? p.inkMuted, textTransform: 'uppercase' }]} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

/** One figure in a StatGroup: label · value · optional caption. Pass `amount` (paise) or `value`. */
export function StatTile({
  label,
  amount,
  value,
  kind,
  caption,
  captionColor,
  compact,
}: {
  label: string;
  amount?: number;
  value?: ReactNode;
  kind?: 'income' | 'expense' | 'transfer' | 'auto';
  caption?: string;
  captionColor?: string;
  compact?: boolean;
}) {
  const p = useTokens();
  const figure = compact ? { ...type.stat, fontSize: 18, lineHeight: 24 } : type.stat;
  return (
    <View style={styles.tile}>
      <Text style={[type.overline, { color: p.inkMuted, textTransform: 'uppercase' }]} numberOfLines={1}>
        {label}
      </Text>
      {amount !== undefined ? (
        <Money value={amount} kind={kind} compact style={[figure, { color: kind ? undefined : p.ink }]} />
      ) : (
        <Text style={[figure, { color: p.ink }]} numberOfLines={1} adjustsFontSizeToFit>
          {value}
        </Text>
      )}
      {caption ? (
        <Text style={[type.bodySm, { color: captionColor ?? p.inkMuted }]} numberOfLines={1}>
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

/** A row of StatTiles split by hairlines. */
export function StatGroup({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const p = useTokens();
  const items = Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.group, style]}>
      {items.map((c, i) => (
        <Fragment key={i}>
          {i > 0 ? <View style={[styles.divider, { backgroundColor: p.hairline }]} /> : null}
          {c}
        </Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.xl, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  pad: { padding: space.xxl, gap: space.lg },
  tile: { flex: 1, gap: 4, minWidth: 0 },
  group: { flexDirection: 'row', alignItems: 'stretch', gap: space.lg },
  divider: { width: StyleSheet.hairlineWidth },
});
