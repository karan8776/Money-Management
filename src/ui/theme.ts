import { DarkTheme as NavDark, DefaultTheme as NavLight, type Theme as NavTheme } from 'expo-router';
import { MD3DarkTheme, MD3LightTheme, type MD3Theme } from 'react-native-paper';

/** Brand: deep teal for calm money, green for income, coral for spending. */
export const brand = {
  primary: '#0F766E',
  income: '#16A34A',
  expense: '#E5484D',
  transfer: '#6366F1',
  warning: '#D97706',
};

export const lightTheme: MD3Theme = {
  ...MD3LightTheme,
  roundness: 4,
  colors: {
    ...MD3LightTheme.colors,
    primary: brand.primary,
    onPrimary: '#FFFFFF',
    primaryContainer: '#CCF0EA',
    onPrimaryContainer: '#00201C',
    secondary: '#4A635F',
    secondaryContainer: '#CCE8E2',
    onSecondaryContainer: '#06201C',
    tertiary: '#456179',
    tertiaryContainer: '#CCE5FF',
    background: '#F6FAF8',
    surface: '#FFFFFF',
    surfaceVariant: '#E6EEEB',
    onSurfaceVariant: '#4D5B57',
    outline: '#C2CDC9',
    outlineVariant: '#DCE5E2',
    error: '#C62828',
    elevation: {
      level0: 'transparent',
      level1: '#FFFFFF',
      level2: '#F1F7F5',
      level3: '#EAF3F0',
      level4: '#E7F1EE',
      level5: '#E2EEEA',
    },
  },
};

export const darkTheme: MD3Theme = {
  ...MD3DarkTheme,
  roundness: 4,
  colors: {
    ...MD3DarkTheme.colors,
    primary: '#5ED4C3',
    onPrimary: '#003731',
    primaryContainer: '#005048',
    onPrimaryContainer: '#7BF8E5',
    secondaryContainer: '#334B47',
    background: '#0E1513',
    surface: '#161E1C',
    surfaceVariant: '#26302D',
    onSurfaceVariant: '#B9C8C4',
    outline: '#3C4A46',
    outlineVariant: '#2C3633',
    elevation: {
      level0: 'transparent',
      level1: '#182220',
      level2: '#1C2826',
      level3: '#202D2A',
      level4: '#222F2C',
      level5: '#253330',
    },
  },
};

export function navTheme(t: MD3Theme, dark: boolean): NavTheme {
  const base = dark ? NavDark : NavLight;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: t.colors.primary,
      background: t.colors.background,
      card: t.colors.surface,
      text: t.colors.onSurface,
      border: t.colors.outlineVariant,
    },
  };
}

export const tone = (dark: boolean) => ({
  income: dark ? '#4ADE80' : brand.income,
  expense: dark ? '#FF7A7E' : brand.expense,
  transfer: dark ? '#A5B4FC' : brand.transfer,
  warning: dark ? '#FBBF24' : brand.warning,
});
