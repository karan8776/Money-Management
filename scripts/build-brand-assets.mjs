// Renders the app icon, Android adaptive icon layers, splash mark and favicon from the SVG sources in
// assets/brand. The ₹ in the sources is an outline (from Bricolage Grotesque ExtraBold), so no font is needed.
// Run after changing a source: npm run brand
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (name) => readFileSync(join(root, 'assets/brand', name), 'utf8');

const outputs = [
  { from: 'icon.svg', to: 'assets/images/icon.png', size: 1024 },
  { from: 'adaptive-foreground.svg', to: 'assets/images/android-icon-foreground.png', size: 512 },
  { from: 'adaptive-background.svg', to: 'assets/images/android-icon-background.png', size: 512 },
  { from: 'adaptive-monochrome.svg', to: 'assets/images/android-icon-monochrome.png', size: 432 },
  { from: 'mark.svg', to: 'assets/images/splash-icon.png', size: 512 },
  { from: 'mark-small.svg', to: 'assets/images/favicon.png', size: 48 },
  // The iOS Icon Composer layer.
  { from: 'mark.svg', to: 'assets/expo.icon/Assets/mark.png', size: 1024 },
];

for (const o of outputs) {
  const png = new Resvg(src(o.from), { fitTo: { mode: 'width', value: o.size } }).render().asPng();
  writeFileSync(join(root, o.to), png);
  console.log(`${o.to}  ${o.size}px  ${(png.length / 1024).toFixed(1)} KB`);
}
