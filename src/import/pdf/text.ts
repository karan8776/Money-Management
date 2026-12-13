import type { PdfDocument, PdfPage } from './document';
import { loadFont, type Font } from './fonts';
import { isBytes, isDict, isName, isNum, Lexer, Parser, PdfOp, PdfStream, type PdfDict, type PdfValue } from './objects';

/**
 * Runs a page's content stream and collects every visible character with its position on the page
 * (as a reader sees it, y going up). Text that is not horizontal, such as diagonal watermarks, is left out.
 */

export interface TextGlyph {
  /** Left edge and baseline, in points. */
  x: number;
  y: number;
  /** Advance width and font size, in points. */
  w: number;
  size: number;
  text: string;
  /** Width of a space in this font at this size. */
  space: number;
}

type Matrix = [number, number, number, number, number, number];

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

interface GState {
  ctm: Matrix;
  font: Font | null;
  size: number;
  charSpace: number;
  wordSpace: number;
  hScale: number;
  leading: number;
  rise: number;
  render: number;
}

const FALLBACK_FONT: Font = {
  spaceWidth: 0.25,
  decode: (b) => Array.from(b, (c) => ({ text: c >= 32 && c < 127 ? String.fromCharCode(c) : '', width: 0.5, wordSpace: c === 32 })),
};

export function pageGlyphs(doc: PdfDocument, page: PdfPage, fontCache: Map<PdfValue, Font>, budget: { left: number }): TextGlyph[] {
  const out: TextGlyph[] = [];
  const [x0, y0, x1, y1] = page.box;
  const w = Math.abs(x1 - x0);
  const h = Math.abs(y1 - y0);
  // Turn the page the way a reader sees it, so rotated pages read left to right.
  const base: Matrix =
    page.rotate === 90 ? [0, -1, 1, 0, -y0, w + x0] : page.rotate === 180 ? [-1, 0, 0, -1, w + x0, h + y0] : page.rotate === 270 ? [0, 1, -1, 0, h + y0, -x0] : [1, 0, 0, 1, -x0, -y0];

  const fontFor = (resources: PdfDict, name: string): Font => {
    const fonts = doc.resolve(resources.get('Font'));
    const ref = isDict(fonts) ? fonts.get(name) : undefined;
    const key = ref ?? `missing:${name}`;
    let f = fontCache.get(key as PdfValue);
    if (!f) {
      const dict = doc.resolve(ref);
      try {
        f = isDict(dict) ? loadFont(dict, doc.resolve, doc.streamBytes) : FALLBACK_FONT;
      } catch {
        f = FALLBACK_FONT;
      }
      fontCache.set(key as PdfValue, f);
    }
    return f;
  };

  const run = (content: Uint8Array, resources: PdfDict, start: GState, depth: number, forms: Set<PdfStream>) => {
    let gs: GState = { ...start };
    const stack: GState[] = [];
    let tm: Matrix = [1, 0, 0, 1, 0, 0];
    let tlm: Matrix = [1, 0, 0, 1, 0, 0];
    const parser = new Parser(new Lexer(content));
    const operands: PdfValue[] = [];

    const show = (bytes: Uint8Array) => {
      const font = gs.font ?? FALLBACK_FONT;
      for (const g of font.decode(bytes)) {
        // Text rendering matrix = [size*h 0 0 size 0 rise] x Tm x CTM, written out.
        const c = gs.ctm;
        const m0 = tm[0] * c[0] + tm[1] * c[2];
        const m1 = tm[0] * c[1] + tm[1] * c[3];
        const m2 = tm[2] * c[0] + tm[3] * c[2];
        const m3 = tm[2] * c[1] + tm[3] * c[3];
        const m4 = tm[4] * c[0] + tm[5] * c[2] + c[4];
        const m5 = tm[4] * c[1] + tm[5] * c[3] + c[5];
        const sx = gs.size * gs.hScale;
        const a = sx * m0;
        const b = sx * m1;
        const size = Math.abs(gs.size) * Math.hypot(m2, m3);
        const advance = (g.width * gs.size + gs.charSpace + (g.wordSpace ? gs.wordSpace : 0)) * gs.hScale;
        // Keep horizontal, upright, visible text only.
        if (gs.render !== 3 && a > 0 && Math.abs(b) < 0.05 * a && size > 0.5 && g.text.trim() && budget.left-- > 0) {
          const scaleX = Math.hypot(a, b);
          out.push({ x: gs.rise * m2 + m4, y: gs.rise * m3 + m5, w: g.width * scaleX, size, text: g.text, space: font.spaceWidth * scaleX });
        }
        tm[4] += advance * tm[0];
        tm[5] += advance * tm[1];
      }
    };
    const nextLine = (tx: number, ty: number) => {
      tlm = mul([1, 0, 0, 1, tx, ty], tlm);
      tm = [...tlm];
    };
    const nums = (n: number) => operands.slice(-n).map((v) => (isNum(v) ? v : 0));

    for (;;) {
      let v: PdfValue | undefined;
      try {
        v = parser.value(false);
      } catch {
        break;
      }
      if (v === undefined) break;
      if (!(v instanceof PdfOp)) {
        operands.push(v);
        if (operands.length > 64) operands.shift();
        continue;
      }
      switch (v.op) {
        case 'q':
          if (stack.length < 64) stack.push({ ...gs });
          break;
        case 'Q':
          if (stack.length) gs = stack.pop()!;
          break;
        case 'cm':
          gs.ctm = mul(nums(6) as Matrix, gs.ctm);
          break;
        case 'BT':
          tm = [1, 0, 0, 1, 0, 0];
          tlm = [1, 0, 0, 1, 0, 0];
          break;
        case 'Tf': {
          const name = operands[operands.length - 2];
          gs.font = isName(name) ? fontFor(resources, name.name) : gs.font;
          gs.size = nums(1)[0];
          break;
        }
        case 'Tc':
          gs.charSpace = nums(1)[0];
          break;
        case 'Tw':
          gs.wordSpace = nums(1)[0];
          break;
        case 'Tz':
          gs.hScale = nums(1)[0] / 100;
          break;
        case 'TL':
          gs.leading = nums(1)[0];
          break;
        case 'Ts':
          gs.rise = nums(1)[0];
          break;
        case 'Tr':
          gs.render = nums(1)[0];
          break;
        case 'Td': {
          const [tx, ty] = nums(2);
          nextLine(tx, ty);
          break;
        }
        case 'TD': {
          const [tx, ty] = nums(2);
          gs.leading = -ty;
          nextLine(tx, ty);
          break;
        }
        case 'Tm':
          tlm = nums(6) as Matrix;
          tm = [...tlm];
          break;
        case 'T*':
          nextLine(0, -gs.leading);
          break;
        case 'Tj': {
          const s = operands[operands.length - 1];
          if (isBytes(s)) show(s);
          break;
        }
        case "'": {
          nextLine(0, -gs.leading);
          const s = operands[operands.length - 1];
          if (isBytes(s)) show(s);
          break;
        }
        case '"': {
          const [aw, ac] = operands.slice(-3, -1).map((x) => (isNum(x) ? x : 0));
          gs.wordSpace = aw;
          gs.charSpace = ac;
          nextLine(0, -gs.leading);
          const s = operands[operands.length - 1];
          if (isBytes(s)) show(s);
          break;
        }
        case 'TJ': {
          const arr = operands[operands.length - 1];
          if (Array.isArray(arr)) {
            for (const item of arr) {
              if (isBytes(item)) show(item);
              else if (isNum(item)) {
                const adv = (-item / 1000) * gs.size * gs.hScale;
                tm[4] += adv * tm[0];
                tm[5] += adv * tm[1];
              }
            }
          }
          break;
        }
        case 'Do': {
          const name = operands[operands.length - 1];
          const xobjects = doc.resolve(resources.get('XObject'));
          const xo = isName(name) && isDict(xobjects) ? doc.resolve(xobjects.get(name.name)) : undefined;
          if (xo instanceof PdfStream && isName(xo.dict.get('Subtype'), 'Form') && depth < 12 && !forms.has(xo)) {
            const data = doc.streamBytes(xo);
            const m = doc.resolve(xo.dict.get('Matrix'));
            const matrix = Array.isArray(m) && m.length === 6 ? (m.map((x) => Number(doc.resolve(x)) || 0) as Matrix) : ([1, 0, 0, 1, 0, 0] as Matrix);
            const res = doc.resolve(xo.dict.get('Resources'));
            if (data) {
              forms.add(xo);
              run(data, isDict(res) ? res : resources, { ...gs, ctm: mul(matrix, gs.ctm) }, depth + 1, forms);
              forms.delete(xo);
            }
          }
          break;
        }
        case 'BI':
          skipInlineImage(parser);
          break;
      }
      operands.length = 0;
    }
  };

  run(page.contents, page.resources, { ctm: base, font: null, size: 0, charSpace: 0, wordSpace: 0, hScale: 1, leading: 0, rise: 0, render: 0 }, 0, new Set());
  return out;
}

/** Skips an inline image (BI ... ID <binary> EI). */
function skipInlineImage(parser: Parser): void {
  // Read the image dictionary up to ID.
  for (let i = 0; i < 200; i++) {
    const v = parser.value(false);
    if (v === undefined) return;
    if (v instanceof PdfOp && v.op === 'ID') break;
  }
  const lex = parser.lex;
  const b = lex.b;
  let i = lex.pos + 1;
  for (; i < lex.end - 2; i++) {
    if (b[i] === 0x45 && b[i + 1] === 0x49 && (i + 2 >= lex.end || b[i + 2] <= 0x20) && b[i - 1] <= 0x20) break;
  }
  lex.pos = Math.min(lex.end, i + 2);
}
