import { alpha, categoryTint, contrast, dark, heroBackground, light, mix, palettes, type Palette } from './tokens';

const TEXT = ['ink', 'inkMuted', 'link', 'positive', 'negative', 'transfer', 'warning', 'danger'] as const;
const GROUNDS = ['bg', 'surface', 'raised'] as const;

describe.each([
  ['light', light],
  ['dark', dark],
] as [string, Palette][])('%s palette', (_name, p) => {
  it.each(TEXT.flatMap((fg) => GROUNDS.map((bg) => [fg, bg] as const)))('%s on %s is AA text (4.5:1)', (fg, bg) => {
    expect(contrast(p[fg], p[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it('buttons have readable labels', () => {
    expect(contrast(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.onLime, p.lime)).toBeGreaterThanOrEqual(4.5);
  });

  it('input borders and faint text reach 3:1', () => {
    for (const bg of GROUNDS) {
      expect(contrast(p.outline, p[bg])).toBeGreaterThanOrEqual(3);
      expect(contrast(p.inkFaint, p[bg])).toBeGreaterThanOrEqual(3);
    }
  });

  it('chart marks stand out from the card (3:1)', () => {
    for (const c of [p.chartIncome, p.chartExpense, p.chartTransfer]) expect(contrast(c, p.surface)).toBeGreaterThanOrEqual(3);
  });

  it('the accent stands out from the screen', () => {
    expect(contrast(p.accent, p.bg)).toBeGreaterThanOrEqual(3);
  });
});

describe('hero card', () => {
  it.each(['light', 'dark'] as const)('dark-palette text is readable on the %s-mode hero', (mode) => {
    const bg = heroBackground(mode);
    for (const fg of TEXT) expect(contrast(dark[fg], bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('color helpers', () => {
  it('computes WCAG contrast', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBeCloseTo(1, 5);
  });

  it('mixes and adds alpha', () => {
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(alpha('#c5f04a', 0.5)).toBe('#C5F04A80');
    expect(alpha('#123', 1)).toBe('#112233FF');
  });

  it('keeps user category colors legible in both modes', () => {
    for (const color of ['#1E293B', '#0F766E', '#FACC15', '#64748B', '#7C3AED']) {
      for (const mode of ['light', 'dark'] as const) {
        expect(contrast(categoryTint(color, mode).fg, palettes[mode].surface)).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
