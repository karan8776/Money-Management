import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '../components';
import { useTokens } from '../theme';
import { alpha, radius, space, type } from '../tokens';
import { IconButton } from './button';

export type CalloutTone = 'info' | 'success' | 'warning' | 'danger' | 'brand';

/** An inline notice: tinted tile, icon, title, body and actions. Replaces Paper's Banner. */
export function Callout({
  tone = 'info',
  icon,
  title,
  body,
  actions,
  onDismiss,
  style,
}: {
  tone?: CalloutTone;
  icon?: string;
  title: string;
  body?: string;
  actions?: ReactNode;
  onDismiss?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  const color = {
    info: p.ink,
    success: p.positive,
    warning: p.warning,
    danger: p.danger,
    brand: p.mode === 'dark' ? p.lime : p.link,
  }[tone];
  const bg = tone === 'info' ? (p.mode === 'dark' ? p.raised : p.sunken) : alpha(tone === 'brand' ? p.lime : color, p.mode === 'dark' ? 0.12 : 0.14);
  return (
    <View style={[styles.box, { backgroundColor: bg }, style]} accessibilityRole="summary">
      <View style={styles.row}>
        {icon ? (
          <View style={styles.icon}>
            <Icon name={icon} size={20} color={color} />
          </View>
        ) : null}
        <View style={styles.text}>
          <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]}>{title}</Text>
          {body ? <Text style={[type.bodySm, { color: p.inkMuted }]}>{body}</Text> : null}
        </View>
        {onDismiss ? <IconButton icon="close" size={18} onPress={onDismiss} accessibilityLabel="Dismiss" color={p.inkMuted} /> : null}
      </View>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, padding: space.lg, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  icon: { paddingTop: 1 },
  text: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'flex-end', marginRight: -space.sm, marginBottom: -space.xs },
});
