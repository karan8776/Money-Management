import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { useTheme } from 'react-native-paper';

import { calcStyles } from '@/ui/calc-kit';
import { Calculator, calculatorInfo } from '@/ui/calculators';
import { EmptyState } from '@/ui/components';

export default function CalculatorScreen() {
  const theme = useTheme();
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const info = calculatorInfo(kind);
  if (!info) return <EmptyState icon="calculator-variant-outline" title="Calculator not found" />;
  return (
    <ScrollView contentContainerStyle={calcStyles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: `${info.title} calculator` }} />
      <Calculator key={info.key} kind={info.key} />
    </ScrollView>
  );
}
