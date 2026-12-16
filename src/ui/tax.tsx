import { StyleSheet, Text, View } from 'react-native';

import type { Regime, TaxComparison } from '@/domain/tax';
import { formatINR } from '@/domain/money';

import { Icon } from './components';
import { useHideAmounts } from './data';
import { useTokens } from './theme';
import { alpha, dark, radius, space, type } from './tokens';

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

/** Old vs new tax side by side, the cheaper one highlighted. `onContainer`: inside a hero card. */
export function RegimeCompare({ c, onContainer }: { c: TaxComparison; onContainer?: boolean }) {
  const outer = useTokens();
  const p = onContainer ? dark : outer;
  const inr = useInr();
  return (
    <View style={styles.row}>
      {(['new', 'old'] as const).map((r) => {
        const best = c.better === r && c.saving > 0;
        return (
          <View
            key={r}
            style={[
              styles.box,
              { borderColor: best ? p.positive : p.hairline, borderWidth: best ? 2 : StyleSheet.hairlineWidth },
              best ? { backgroundColor: alpha(p.positive, p.mode === 'dark' ? 0.12 : 0.08) } : null,
            ]}
          >
            <View style={[styles.row, { gap: space.xs }]}>
              <Text style={[type.label, { color: p.inkMuted, flex: 1 }]}>{REGIME_LABEL[r]}</Text>
              {best ? <Icon name="check-circle" size={16} color={p.positive} /> : null}
            </View>
            <Text style={[type.stat, { fontSize: 22, color: p.ink, fontVariant: ['tabular-nums'] }]} numberOfLines={1} adjustsFontSizeToFit>
              {inr(c[r].total)}
            </Text>
            <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={1}>
              {`on ${inr(c[r].taxable, true)} taxable`}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  box: { flex: 1, borderRadius: radius.md, padding: space.md, gap: 2 },
});
