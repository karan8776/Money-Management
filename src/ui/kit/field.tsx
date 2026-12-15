import type { ComponentProps, ReactNode } from 'react';
import { TextInput as RNTextInput, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { TextInput } from 'react-native-paper';

import { Icon } from '../components';
import { useTokens } from '../theme';
import { radius, space, type } from '../tokens';
import { IconButton } from './button';
import { Toggle } from './toggle';

type FieldProps = Omit<ComponentProps<typeof TextInput>, 'mode' | 'theme'>;

/**
 * A text field in the design system: Paper's outlined input with round corners, the visible
 * outline color and an ink (light) or lime (dark) focus ring. It sits on the card surface (pass a
 * backgroundColor in `style` when it sits elsewhere: the label's notch is cut in that color).
 */
function FieldBase({ style, ...props }: FieldProps) {
  const p = useTokens();
  return (
    <TextInput
      mode="outlined"
      theme={{ roundness: radius.md }}
      outlineColor={p.outline}
      activeOutlineColor={p.mode === 'dark' ? p.lime : p.ink}
      style={[{ backgroundColor: p.surface }, style]}
      {...props}
    />
  );
}

export const Field = Object.assign(FieldBase, { Icon: TextInput.Icon, Affix: TextInput.Affix });

/** A short line under a field or block: a hint, or an error with an icon (never color alone). */
export function Hint({ children, error, style }: { children: ReactNode; error?: boolean; style?: StyleProp<ViewStyle> }) {
  const p = useTokens();
  if (children == null || children === false || children === '') return null;
  return (
    <View style={[styles.hint, style]} accessibilityLiveRegion={error ? 'polite' : undefined}>
      {error ? <Icon name="alert-circle-outline" size={15} color={p.danger} /> : null}
      <Text style={[type.bodySm, { color: error ? p.danger : p.inkMuted, flex: 1 }]}>{children}</Text>
    </View>
  );
}

/** A titled block of a form or settings page: overline title, a card, an optional footnote. */
export function Section({
  title,
  footnote,
  children,
  padded = true,
  style,
}: {
  title?: string;
  footnote?: string;
  children: ReactNode;
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  return (
    <View style={style}>
      {title ? (
        <Text style={[type.overline, styles.title, { color: p.inkMuted }]} accessibilityRole="header">
          {title.toUpperCase()}
        </Text>
      ) : null}
      <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }, padded && styles.padded]}>{children}</View>
      {footnote ? <Text style={[type.bodySm, styles.footnote, { color: p.inkMuted }]}>{footnote}</Text> : null}
    </View>
  );
}

/** A labelled row of choice chips (or anything else that wraps). */
export function Choices({ label, children, style }: { label?: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const p = useTokens();
  return (
    <View style={[{ gap: space.sm }, style]}>
      {label ? <Text style={[type.label, { color: p.inkMuted }]}>{label}</Text> : null}
      <View style={styles.wrap}>{children}</View>
    </View>
  );
}

/** A setting inside a card: title, description and a toggle on the right. */
export function ToggleRow({
  title,
  description,
  value,
  onValueChange,
  disabled,
}: {
  title: string;
  description?: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const p = useTokens();
  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]}>{title}</Text>
        {description ? <Text style={[type.bodySm, { color: p.inkMuted }]}>{description}</Text> : null}
      </View>
      <Toggle value={value} onValueChange={onValueChange} disabled={disabled} accessibilityLabel={title} />
    </View>
  );
}

/** A pill search box with a clear button. */
export function SearchField({
  value,
  onChangeText,
  placeholder = 'Search',
  autoFocus,
  style,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTokens();
  return (
    <View style={[styles.search, { backgroundColor: p.mode === 'dark' ? p.surface : p.sunken, borderColor: p.hairline }, style]}>
      <Icon name="magnify" size={20} color={p.inkMuted} />
      <RNTextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={p.inkMuted}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        style={[type.body, styles.searchInput, { color: p.ink }]}
        returnKeyType="search"
        accessibilityLabel={placeholder}
      />
      {value ? <IconButton icon="close" size={18} onPress={() => onChangeText('')} accessibilityLabel="Clear search" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 48,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, height: '100%', paddingVertical: 0, outlineStyle: 'none' } as object,
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  hint: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: space.xs },
  title: { marginBottom: space.sm, marginLeft: space.xs },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  padded: { padding: space.lg, gap: space.md },
  footnote: { marginTop: space.sm, marginHorizontal: space.xs },
});
