import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';

import { calcStyles } from '@/ui/calc-kit';
import { Calculator, calculatorInfo } from '@/ui/calculators';
import { EmptyState } from '@/ui/components';
import { useTokens } from '@/ui/theme';

export default function CalculatorScreen() {
  const p = useTokens();
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const info = calculatorInfo(kind);
  if (!info) return <EmptyState icon="calculator-variant-outline" title="Calculator not found" />;
  return (
    <ScrollView contentContainerStyle={calcStyles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: `${info.title} calculator` }} />
      <Calculator key={info.key} kind={info.key} />
    </ScrollView>
  );
}
