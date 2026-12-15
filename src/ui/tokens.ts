/**
 * Design tokens for the "Ink & Lime" design system. Pure TypeScript (no React Native imports) so the
 * contrast tests in tokens.test.ts can run in Node.
 *
 * Every text/surface pair is checked to WCAG AA (4.5:1) and every UI boundary to 3:1 by the tests.
 * Chart colors were checked for colorblind separation (teal vs coral, never green vs red).
 */

export type Mode = 'light' | 'dark';

export interface Palette {
  mode: Mode;
  /** Screen background. */
  bg: string;
  /** Cards. */
  surface: string;
  /** Sheets, tab bar, inputs, pressed rows. */
  raised: string;
  /** Wells and tracks inside cards. */
  sunken: string;
  hairline: string;
  /** Input borders and other boundaries that must be seen (≥3:1). */
  outline: string;
  ink: string;
  inkMuted: string;
  /** Placeholder and disabled text; large text only. */
  inkFaint: string;
  /** Primary call-to-action fill and selected states. */
  accent: string;
  onAccent: string;
  /** The brand lime. Always paired with ink text. */
  lime: string;
  onLime: string;
  /** Text actions such as "Manage" or "See all". */
  link: string;
  /** Amount text, always with a sign or label next to it. */
  positive: string;
  negative: string;
  transfer: string;
  warning: string;
  danger: string;
  /** Chart marks (never text). */
  chartIncome: string;
  chartExpense: string;
  chartTransfer: string;
  /** Meter tracks and empty chart wells. */
  track: string;
  scrim: string;
}

export const LIME = '#C5F04A';
export const INK = '#0B0C0B';

export const dark: Palette = {
  mode: 'dark',
  bg: INK,
  surface: '#151715',
  raised: '#1D201D',
  sunken: '#101210',
  hairline: '#262A26',
  outline: '#6B7268',
  ink: '#F2F4EF',
  inkMuted: '#A3A99F',
  inkFaint: '#7D8479',
  accent: LIME,
  onAccent: INK,
  lime: LIME,
  onLime: INK,
  link: LIME,
  positive: '#4FD1BA',
  negative: '#FF8A73',
  transfer: '#A99CFF',
  warning: '#F5B83D',
  danger: '#FF8A73',
  chartIncome: '#1F9C89',
  chartExpense: '#E8604B',
  chartTransfer: '#8574EE',
  track: '#262A26',
  scrim: 'rgba(0,0,0,0.6)',
};

export const light: Palette = {
  mode: 'light',
  bg: '#F3F4EE',
  surface: '#FFFFFF',
  raised: '#FFFFFF',
  sunken: '#ECEEE7',
  hairline: '#E3E5DD',
  outline: '#858B81',
  ink: INK,
  inkMuted: '#5D6359',
  inkFaint: '#7A8076',
  accent: INK,
  onAccent: '#FFFFFF',
  lime: LIME,
  onLime: INK,
  link: '#456E00',
  positive: '#0B7A6A',
  negative: '#C2412D',
  transfer: '#5243D6',
  warning: '#9A6200',
  danger: '#C2412D',
  chartIncome: '#0E9F8A',
  chartExpense: '#E2553F',
  chartTransfer: '#6E5BEA',
  track: '#E8EAE2',
  scrim: 'rgba(11,12,11,0.45)',
};

export const palettes: Record<Mode, Palette> = { light, dark };

/**
 * The hero card is ink in both modes: on the light paper background it is the ink card itself,
 * on the dark background it is a lifted surface. Its content always uses the dark palette.
 */
export function heroBackground(mode: Mode): string {
  return mode === 'dark' ? dark.surface : INK;
}

/** 4pt grid. */
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, x3: 32, x4: 40, x5: 56 } as const;

export const radius = { sm: 10, md: 16, lg: 24, xl: 28, pill: 999 } as const;

export const layout = {
  screenMargin: 20,
  sectionGap: 28,
  cardPadding: 20,
  gutter: 12,
  maxWidth: 720,
  touch: 48,
} as const;

export const FONT = {
  display: 'Bricolage Grotesque',
  text: 'Inter',
} as const;

export interface TypeStyle {
  fontFamily: string;
  fontWeight: '400' | '500' | '600' | '700' | '800';
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
}

const t = (fontFamily: string, fontWeight: TypeStyle['fontWeight'], fontSize: number, lineHeight: number, letterSpacing = 0): TypeStyle => ({
  fontFamily,
  fontWeight,
  fontSize,
  lineHeight,
  letterSpacing,
});

/** The type scale. Bricolage carries the voice (titles, hero and stat figures); Inter carries the UI. */
export const type = {
  hero: t(FONT.display, '800', 52, 58, -1.5),
  display: t(FONT.display, '800', 34, 40, -1),
  headline: t(FONT.display, '700', 26, 32, -0.5),
  title: t(FONT.display, '700', 20, 26, -0.2),
  stat: t(FONT.display, '700', 22, 28, -0.4),
  titleSm: t(FONT.text, '600', 16, 22),
  body: t(FONT.text, '400', 15, 22),
  bodySm: t(FONT.text, '400', 13, 18),
  label: t(FONT.text, '600', 13, 16, 0.1),
  overline: t(FONT.text, '600', 11, 14, 0.8),
  amount: t(FONT.text, '600', 15, 20),
} as const;

export type TypeName = keyof typeof type;

/** Springs (Reanimated `withSpring` configs). */
export const spring = {
  press: { damping: 22, stiffness: 420, mass: 0.6 },
  ui: { damping: 20, stiffness: 240 },
  gentle: { damping: 26, stiffness: 160 },
  bouncy: { damping: 13, stiffness: 200 },
} as const;

export const duration = { fast: 160, base: 240, slow: 360 } as const;

// ---------------------------------------------------------------------------------------------
// Color helpers

function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

function toHex(rgb: number[]): string {
  return `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** Mixes `a` towards `b` by `amount` (0 = a, 1 = b). */
export function mix(a: string, b: string, amount: number): string {
  const x = parseHex(a);
  const y = parseHex(b);
  return toHex(x.map((v, i) => v + (y[i] - v) * amount));
}

/** `#RRGGBB` plus an alpha (0–1) as `#RRGGBBAA`. */
export function alpha(hex: string, a: number): string {
  const base = toHex(parseHex(hex));
  return `${base}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0').toUpperCase()}`;
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two opaque colors. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * A user-chosen category or goal color, adjusted so its icon stays legible on the surface:
 * lightened on dark surfaces until it clears 3:1. Stored colors are never changed.
 */
export function categoryTint(color: string, mode: Mode): { fg: string; bg: string } {
  const surface = palettes[mode].surface;
  let fg = color;
  if (mode === 'dark') {
    for (let i = 1; i <= 6 && contrast(fg, surface) < 3; i++) fg = mix(color, '#FFFFFF', i * 0.12);
  } else {
    for (let i = 1; i <= 6 && contrast(fg, surface) < 3; i++) fg = mix(color, INK, i * 0.12);
  }
  return { fg, bg: alpha(color, mode === 'dark' ? 0.18 : 0.12) };
}
