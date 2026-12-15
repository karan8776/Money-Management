import { DarkTheme as NavDark, DefaultTheme as NavLight, type Theme as NavTheme } from 'expo-router';
import { MD3DarkTheme, MD3LightTheme, useTheme, type MD3Theme } from 'react-native-paper';

import { alpha, FONT, palettes, type Mode, type Palette } from './tokens';

/** What the person picked in Appearance: follow the phone, or force one look. */
export type ThemeMode = 'system' | 'light' | 'dark';

export type AppTheme = MD3Theme & { tokens: Palette };

type Weight = '400' | '500' | '600' | '700' | '800';
const f = (fontFamily: string, fontWeight: Weight, fontSize: number, lineHeight: number, letterSpacing = 0) => ({
  fontFamily,
  fontWeight,
  fontSize,
  lineHeight,
  letterSpacing,
});

/**
 * Paper's type scale mapped onto the design system: Bricolage Grotesque for display, headline and
 * large titles, Inter for everything else. Every existing `variant=` picks this up.
 */
export const fonts: MD3Theme['fonts'] = {
  default: { fontFamily: FONT.text, fontWeight: '400', letterSpacing: 0 },
  displayLarge: f(FONT.display, '800', 52, 58, -1.5),
  displayMedium: f(FONT.display, '800', 44, 50, -1.2),
  displaySmall: f(FONT.display, '800', 36, 42, -1),
  headlineLarge: f(FONT.display, '800', 32, 38, -0.8),
  headlineMedium: f(FONT.display, '700', 28, 34, -0.6),
  headlineSmall: f(FONT.display, '700', 24, 30, -0.4),
  titleLarge: f(FONT.display, '700', 20, 26, -0.2),
  titleMedium: f(FONT.text, '600', 16, 22),
  titleSmall: f(FONT.text, '600', 14, 20),
  labelLarge: f(FONT.text, '600', 14, 20, 0.1),
  labelMedium: f(FONT.text, '600', 12, 16, 0.2),
  labelSmall: f(FONT.text, '500', 11, 16, 0.3),
  bodyLarge: f(FONT.text, '400', 16, 24),
  bodyMedium: f(FONT.text, '400', 14, 20),
  bodySmall: f(FONT.text, '400', 12, 16),
};

export function buildPaperTheme(mode: Mode): AppTheme {
  const p = palettes[mode];
  const isDark = mode === 'dark';
  const base = isDark ? MD3DarkTheme : MD3LightTheme;
  return {
    ...base,
    dark: isDark,
    roundness: 4,
    fonts,
    tokens: p,
    colors: {
      ...base.colors,
      primary: p.accent,
      onPrimary: p.onAccent,
      primaryContainer: isDark ? '#243014' : '#E4F5B0',
      onPrimaryContainer: isDark ? '#E4F8A6' : '#1C2A00',
      secondary: isDark ? '#BFC8B5' : '#4A5245',
      onSecondary: isDark ? p.ink : '#FFFFFF',
      // Paper fills every flat chip with this, selected or not: keep it neutral.
      secondaryContainer: isDark ? '#2A2E29' : '#E3E6DB',
      onSecondaryContainer: p.ink,
      tertiary: p.transfer,
      onTertiary: isDark ? p.bg : '#FFFFFF',
      tertiaryContainer: isDark ? '#2A2560' : '#E6E1FF',
      onTertiaryContainer: isDark ? '#E2DDFF' : '#1D1170',
      error: p.danger,
      onError: isDark ? p.bg : '#FFFFFF',
      errorContainer: isDark ? '#4A1C14' : '#FBE2DC',
      onErrorContainer: isDark ? '#FFD9D1' : '#5C1408',
      background: p.bg,
      onBackground: p.ink,
      surface: p.surface,
      onSurface: p.ink,
      surfaceVariant: isDark ? p.raised : p.sunken,
      onSurfaceVariant: p.inkMuted,
      outline: p.outline,
      outlineVariant: p.hairline,
      inverseSurface: p.ink,
      inverseOnSurface: p.bg,
      inversePrimary: isDark ? '#456E00' : p.lime,
      shadow: '#000000',
      scrim: '#000000',
      backdrop: p.scrim,
      surfaceDisabled: alpha(p.ink, 0.12),
      onSurfaceDisabled: alpha(p.ink, 0.38),
      elevation: isDark
        ? { level0: 'transparent', level1: p.surface, level2: '#181A18', level3: p.raised, level4: '#202320', level5: '#232623' }
        : { level0: 'transparent', level1: '#FFFFFF', level2: '#FAFAF7', level3: '#F6F7F2', level4: '#F2F3EE', level5: '#ECEEE7' },
    },
  };
}

export const lightTheme = buildPaperTheme('light');
export const darkTheme = buildPaperTheme('dark');

export function navTheme(t: MD3Theme, dark: boolean): NavTheme {
  const base = dark ? NavDark : NavLight;
  return {
    ...base,
    dark,
    colors: {
      ...base.colors,
      primary: t.colors.primary,
      background: t.colors.background,
      card: t.colors.background,
      text: t.colors.onSurface,
      border: t.colors.outlineVariant,
      notification: dark ? palettes.dark.lime : palettes.light.negative,
    },
    fonts: {
      regular: { fontFamily: FONT.text, fontWeight: '400' },
      medium: { fontFamily: FONT.text, fontWeight: '500' },
      bold: { fontFamily: FONT.display, fontWeight: '700' },
      heavy: { fontFamily: FONT.display, fontWeight: '800' },
    },
  };
}

/** The design tokens of the nearest Paper theme (so they follow a nested dark hero theme too). */
export function useTokens(): Palette {
  const theme = useTheme<AppTheme>();
  return theme.tokens ?? palettes[theme.dark ? 'dark' : 'light'];
}

/** Text colors for amounts. Pair with a sign or label: never rely on color alone. */
export const tone = (dark: boolean) => {
  const p = palettes[dark ? 'dark' : 'light'];
  return { income: p.positive, expense: p.negative, transfer: p.transfer, warning: p.warning };
};
