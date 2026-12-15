import { StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

import type { Regime, TaxComparison } from '@/domain/tax';
import { formatINR } from '@/domain/money';

import { Icon, useTone } from './components';
import { dark } from './tokens';
import { useHideAmounts } from './data';

export const REGIME_LABEL: Record<Regime, string> = { old: 'Old regime', new: 'New regime' };

export function useInr() {
  const hidden = useHideAmounts();
  return (paise: number, compact = false) => (hidden ? '₹ ••••' : formatINR(paise, { compact }));
}

/** One line on which regime costs less and by how much. */
export function verdict(c: TaxComparison, inr: (p: number) => string): string {
  if (c.saving === 0) return 'Both regimes cost the same.';
  return `The ${c.better} regime saves ${inr(c.saving)}.`;
}

/** Old vs new tax side by side, the cheaper one highlighted. */
export function RegimeCompare({ c, onContainer }: { c: TaxComparison; onContainer?: boolean }) {
  const theme = useTheme();
  const t = useTone();
  const inr = useInr();
  const fg = onContainer ? dark.ink : theme.colors.onSurface;
  return (
    <View style={styles.row}>
      {(['new', 'old'] as const).map((r) => {
        const best = c.better === r && c.saving > 0;
        return (
          <View
            key={r}
            style={[
              styles.box,
              { borderColor: best ? t.income : onContainer ? `${fg}33` : theme.colors.outlineVariant },
              best && { backgroundColor: `${t.income}14` },
            ]}
          >
            <View style={[styles.row, { gap: 4 }]}>
              <Text variant="labelLarge" style={{ color: fg, flex: 1 }}>
                {REGIME_LABEL[r]}
              </Text>
              {best ? <Icon name="check-circle" size={16} color={t.income} /> : null}
            </View>
            <Text variant="titleLarge" style={{ fontWeight: '800', color: fg, fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>
              {inr(c[r].total)}
            </Text>
            <Text variant="bodySmall" style={{ color: fg, opacity: 0.75 }} numberOfLines={1}>
              {`on ${inr(c[r].taxable, true)} taxable`}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  box: { flex: 1, borderWidth: 1, borderRadius: 14, padding: 12, gap: 2 },
});
