import { Asset } from 'expo-asset';

import { FONT } from './tokens';

const FACES: [family: string, weight: number, module: number][] = [
  [FONT.text, 400, require('@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf')],
  [FONT.text, 500, require('@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf')],
  [FONT.text, 600, require('@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf')],
  [FONT.text, 700, require('@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf')],
  [FONT.display, 600, require('@expo-google-fonts/bricolage-grotesque/600SemiBold/BricolageGrotesque_600SemiBold.ttf')],
  [FONT.display, 700, require('@expo-google-fonts/bricolage-grotesque/700Bold/BricolageGrotesque_700Bold.ttf')],
  [FONT.display, 800, require('@expo-google-fonts/bricolage-grotesque/800ExtraBold/BricolageGrotesque_800ExtraBold.ttf')],
];

let done = false;

/** The web preview: one @font-face per weight, so `fontWeight` picks the real face as on the phone. */
export function registerFonts(): void {
  if (done || typeof document === 'undefined') return;
  done = true;
  const css = FACES.map(
    ([family, weight, mod]) =>
      `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;font-display:swap;src:url("${Asset.fromModule(mod).uri}") format("truetype");}`,
  ).join('\n');
  const style = document.createElement('style');
  style.setAttribute('data-fonts', 'family-money');
  style.textContent = css;
  document.head.appendChild(style);
}
