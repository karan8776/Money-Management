import { Children, Fragment, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { CategoryAvatar, Icon } from '../components';
import { useTokens } from '../theme';
import { alpha, radius, space, type } from '../tokens';
import { Badge } from './button';
import { Pressable } from './pressable';

/**
 * A card of rows separated by inset hairlines, with an optional title above it. `inset` is where
 * the hairlines start: past the icon tile by default, 16 for rows without one.
 */
export function ListGroup({
  title,
  children,
  inset = 68,
  style,
}: {
  title?: string;
  children: ReactNode;
  inset?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View style={style}>
      {title ? (
        <Text style={[type.overline, styles.title, { color: p.inkMuted }]} accessibilityRole="header">
          {title.toUpperCase()}
        </Text>
      ) : null}
      <View style={[styles.group, { backgroundColor: p.surface, borderColor: p.hairline }]}>
        {rows.map((r, i) => (
          <Fragment key={i}>
            {i > 0 ? <View style={[styles.sep, { marginLeft: inset, backgroundColor: p.hairline }]} /> : null}
            {r}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/** A tappable row: icon tile · title + description · value or chevron. */
export function ListRow({
  title,
  description,
  icon,
  iconColor,
  left,
  right,
  value,
  badge,
  onPress,
  onLongPress,
  danger,
  disabled,
  chevron,
  accessibilityLabel,
}: {
  title: string;
  description?: string;
  icon?: string;
  /** Tints the icon tile like a category. */
  iconColor?: string;
  left?: ReactNode;
  right?: ReactNode;
  /** Short text on the right, e.g. "On" or "₹1,200". */
  value?: string;
  badge?: number;
  onPress?: () => void;
  onLongPress?: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Defaults to on when the row is pressable and has no `right`. */
  chevron?: boolean;
  accessibilityLabel?: string;
}) {
  const p = useTokens();
  const fg = danger ? p.danger : p.ink;
  const lead =
    left ??
    (icon ? (
      iconColor ? (
        <CategoryAvatar icon={icon} color={iconColor} size={36} />
      ) : (
        <View style={[styles.iconTile, { backgroundColor: danger ? alpha(p.danger, 0.12) : p.mode === 'dark' ? p.raised : p.sunken }]}>
          <Icon name={icon} size={19} color={fg} />
        </View>
      )
    ) : null);
  const body = (
    <>
      {lead}
      <View style={styles.text}>
        <Text style={[type.titleSm, { color: fg, fontSize: 15 }]} numberOfLines={1}>
          {title}
        </Text>
        {description ? (
          <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={2}>
            {description}
          </Text>
        ) : null}
      </View>
      {badge ? <Badge value={badge} /> : null}
      {value ? (
        <Text style={[type.body, { color: p.inkMuted }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {right}
      {(chevron ?? (!!onPress && !right)) ? <Icon name="chevron-right" size={20} color={p.inkFaint} /> : null}
    </>
  );
  if (!onPress && !onLongPress) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      scaleTo={0.985}
      accessibilityLabel={accessibilityLabel ?? [title, description, value].filter(Boolean).join(', ')}
      style={styles.row}
    >
      {body}
    </Pressable>
  );
}

/** The brand icon tile: lime in light mode, a lime wash in dark. `tone` swaps in a status color. */
export function IconTile({ icon, size = 40, tone }: { icon: string; size?: number; tone?: 'warning' | 'danger' | 'positive' }) {
  const p = useTokens();
  const color = tone ? p[tone] : undefined;
  const bg = color ? alpha(color, p.mode === 'dark' ? 0.16 : 0.14) : p.mode === 'dark' ? alpha(p.lime, 0.14) : p.lime;
  const fg = color ?? (p.mode === 'dark' ? p.lime : p.onLime);
  return (
    <View
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={icon} size={Math.round(size * 0.5)} color={fg} />
    </View>
  );
}

const styles = StyleSheet.create({
  title: { marginBottom: space.sm, marginLeft: space.xs },
  group: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  sep: { height: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 12, minHeight: 60 },
  iconTile: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2, minWidth: 0 },
});
