import { isDict, isName, isNum, Lexer, PdfStream, type PdfDict, type PdfValue } from './objects';

/**
 * Turns the bytes of a PDF text string into characters and glyph widths, using the font's ToUnicode map,
 * its encoding (WinAnsi, MacRoman, Standard, with Differences) or, for composite fonts, its CMap.
 */

export interface Glyph {
  text: string;
  /** Advance in text space (1 = the font size). */
  width: number;
  /** Single-byte code 32: word spacing applies to it. */
  wordSpace: boolean;
}

export interface Font {
  decode(bytes: Uint8Array): Glyph[];
  /** Width of a space in text space, for telling word gaps from column gaps. */
  spaceWidth: number;
}

/** Looks objects up through references. */
export type Resolve = (v: PdfValue | undefined) => PdfValue | undefined;
export type StreamBytes = (s: PdfStream) => Uint8Array | null;

const STD_WIDTHS: Record<string, string> = {
  Helvetica:
    '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584',
  'Helvetica-Bold':
    '278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584',
  'Times-Roman':
    '250,333,408,500,500,833,778,180,333,333,500,564,250,333,250,278,500,500,500,500,500,500,500,500,500,500,278,278,564,564,564,444,921,722,667,667,722,611,556,722,722,333,389,722,611,889,722,722,556,722,667,556,611,722,722,944,722,722,611,333,278,333,469,500,333,444,500,444,500,444,333,500,500,278,278,500,278,778,500,500,500,500,333,389,278,500,500,722,500,500,444,480,200,480,541',
  'Times-Bold':
    '250,333,555,500,500,1000,833,278,333,333,500,570,250,333,250,278,500,500,500,500,500,500,500,500,500,500,333,333,570,570,570,500,930,722,667,722,722,667,611,778,778,389,500,778,667,944,722,778,611,778,722,556,667,722,722,1000,722,722,667,333,278,333,581,500,333,500,556,444,556,444,333,500,556,278,333,556,278,833,556,500,556,556,444,389,333,556,500,722,500,500,444,394,220,394,520',
};
const stdWidthCache = new Map<string, number[]>();

/** Widths (per 1000) of codes 32..126 for the standard fonts that PDFs may use without listing widths. */
function standardWidths(baseFont: string): number[] | null {
  const name = baseFont.replace(/^[A-Z]{6}\+/, '');
  if (/courier|mono/i.test(name)) return new Array(95).fill(600);
  const bold = /bold|black|heavy/i.test(name);
  const key = /times|serif|roman|georgia|cambria/i.test(name) && !/sans/i.test(name) ? (bold ? 'Times-Bold' : 'Times-Roman') : bold ? 'Helvetica-Bold' : 'Helvetica';
  let w = stdWidthCache.get(key);
  if (!w) {
    w = STD_WIDTHS[key].split(',').map(Number);
    stdWidthCache.set(key, w);
  }
  return w;
}

// -- encodings -----------------------------------------------------------------

/** Windows-1252 characters for 0x80..0x9F; the rest of WinAnsi is Latin-1. */
const CP1252_HIGH = '€�‚ƒ„…†‡ˆ‰Š‹Œ�Ž��‘’“”•–—˜™š›œ�žŸ';
const MAC_ROMAN_HIGH =
  'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';

function baseEncoding(name: string): (code: number) => string {
  if (name === 'MacRomanEncoding') return (c) => (c >= 128 ? MAC_ROMAN_HIGH[c - 128] ?? '' : String.fromCharCode(c));
  if (name === 'StandardEncoding') return (c) => (c === 0x27 ? '’' : c === 0x60 ? '‘' : c < 128 ? String.fromCharCode(c) : '');
  return (c) => (c >= 0x80 && c <= 0x9f ? CP1252_HIGH[c - 0x80] : String.fromCharCode(c));
}

const GLYPH_NAMES: Record<string, string> = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'",
  quoteright: '’', quoteleft: '‘', parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-',
  period: '.', slash: '/', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?', at: '@',
  bracketleft: '[', backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_', grave: '`', braceleft: '{',
  bar: '|', braceright: '}', asciitilde: '~', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
  seven: '7', eight: '8', nine: '9', quotedblleft: '“', quotedblright: '”', endash: '–', emdash: '—', bullet: '•',
  minus: '-', ellipsis: '…', rupee: '₹', rupeeindian: '₹', Euro: '€', sterling: '£', yen: '¥', cent: '¢', section: '§',
  degree: '°', copyright: '©', registered: '®', trademark: '™', nbspace: ' ', nonbreakingspace: ' ', periodcentered: '·',
  fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', dagger: '†', multiply: '×', divide: '÷', plusminus: '±',
};

function glyphToUnicode(name: string): string | null {
  if (name in GLYPH_NAMES) return GLYPH_NAMES[name];
  if (/^[A-Za-z]$/.test(name)) return name;
  let m = /^uni([0-9A-F]{4})+$/i.exec(name);
  if (m) {
    const units = name.slice(3).match(/.{4}/g)!.map((h) => parseInt(h, 16));
    return String.fromCharCode(...units);
  }
  m = /^u([0-9A-F]{4,6})$/i.exec(name);
  if (m) return String.fromCodePoint(parseInt(m[1], 16));
  const base = name.split(/[._]/)[0];
  if (base !== name && base) return glyphToUnicode(base);
  return null;
}

// -- CMaps ---------------------------------------------------------------------

interface CMap {
  /** [low, high, byte length] code ranges. */
  ranges: [number, number, number][];
  map: Map<number, string>;
}

function utf16be(bytes: Uint8Array): string {
  const units: number[] = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) units.push((bytes[i] << 8) | bytes[i + 1]);
  if (bytes.length === 1) units.push(bytes[0]);
  return String.fromCharCode(...units);
}

const codeOf = (b: Uint8Array) => b.reduce((n, x) => n * 256 + x, 0);

/** Parses codespace ranges and bfchar / bfrange (ToUnicode) or cidchar / cidrange entries. */
export function parseCMap(data: Uint8Array): CMap {
  const lex = new Lexer(data);
  const ranges: CMap['ranges'] = [];
  const map = new Map<number, string>();
  type T = ReturnType<Lexer['next']>;
  const tokens: T[] = [];
  for (let t = lex.next(); t.t !== 'eof' && tokens.length < 2_000_000; t = lex.next()) tokens.push(t);
  let mode = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.t === 'kw') {
      if (/^begin(codespacerange|bfchar|bfrange)$/.test(t.v)) mode = t.v.slice(5);
      else if (t.v.startsWith('end')) mode = '';
      continue;
    }
    if (!mode || t.t !== 'str') continue;
    if (mode === 'codespacerange') {
      const hi = tokens[i + 1];
      if (hi?.t === 'str') {
        ranges.push([codeOf(t.v), codeOf(hi.v), t.v.length]);
        i++;
      }
    } else if (mode === 'bfchar') {
      const dst = tokens[i + 1];
      if (dst?.t === 'str') map.set(codeOf(t.v), utf16be(dst.v));
      i++;
    } else if (mode === 'bfrange') {
      const hi = tokens[i + 1];
      const dst = tokens[i + 2];
      if (hi?.t !== 'str') continue;
      const lo = codeOf(t.v);
      const top = Math.min(codeOf(hi.v), lo + 65535);
      if (dst?.t === 'str') {
        const base = dst.v;
        for (let c = lo; c <= top; c++) {
          const b = base.slice();
          let add = c - lo;
          for (let k = b.length - 1; k >= 0 && add; k--) {
            const v = b[k] + add;
            b[k] = v & 0xff;
            add = v >> 8;
          }
          map.set(c, utf16be(b));
        }
        i += 2;
      } else if (dst?.t === '[') {
        let j = i + 3;
        for (let c = lo; j < tokens.length && tokens[j].t === 'str'; c++, j++) {
          const s = tokens[j] as { t: 'str'; v: Uint8Array };
          if (c <= top) map.set(c, utf16be(s.v));
        }
        i = j;
      } else i += 2;
    }
  }
  return { ranges, map };
}

// -- fonts ---------------------------------------------------------------------

export function loadFont(dict: PdfDict, resolve: Resolve, bytes: StreamBytes): Font {
  const subtype = (resolve(dict.get('Subtype')) as { name?: string } | undefined)?.name ?? '';
  const baseFont = (resolve(dict.get('BaseFont')) as { name?: string } | undefined)?.name ?? '';
  const toUnicodeStream = resolve(dict.get('ToUnicode'));
  const toUnicode = toUnicodeStream instanceof PdfStream ? parseCMap(bytes(toUnicodeStream) ?? new Uint8Array(0)) : null;
  const fontMatrix = resolve(dict.get('FontMatrix'));
  const scale = Array.isArray(fontMatrix) && isNum(fontMatrix[0]) ? fontMatrix[0] : 0.001;

  if (subtype === 'Type0') return compositeFont(dict, resolve, bytes, toUnicode);

  // Simple font: one byte per code.
  const enc = resolve(dict.get('Encoding'));
  let base = baseEncoding(isName(enc) ? enc.name : '');
  const differences = new Map<number, string>();
  if (isDict(enc)) {
    const be = resolve(enc.get('BaseEncoding'));
    if (isName(be)) base = baseEncoding(be.name);
    const diffs = resolve(enc.get('Differences'));
    if (Array.isArray(diffs)) {
      let code = 0;
      for (const d of diffs) {
        const v = resolve(d);
        if (isNum(v)) code = v;
        else if (isName(v)) {
          const u = glyphToUnicode(v.name);
          if (u !== null) differences.set(code, u);
          code++;
        }
      }
    }
  }
  const symbolic = /symbol|dingbats/i.test(baseFont);
  const unicode = (c: number) => toUnicode?.map.get(c) ?? differences.get(c) ?? (symbolic ? '' : base(c));

  const first = Number(resolve(dict.get('FirstChar')) ?? 0);
  const widthsArr = resolve(dict.get('Widths'));
  const desc = resolve(dict.get('FontDescriptor'));
  const missing = isDict(desc) ? Number(resolve(desc.get('MissingWidth')) ?? 0) : 0;
  const widths = Array.isArray(widthsArr) ? widthsArr.map((w) => Number(resolve(w)) || 0) : null;
  const std = widths ? null : standardWidths(baseFont);
  const widthOf = (c: number) => {
    if (widths) {
      const w = widths[c - first];
      return (w !== undefined && w > 0 ? w : missing || 500) * scale;
    }
    if (std && c >= 32 && c <= 126) return std[c - 32] / 1000;
    return 0.5;
  };
  const glyphs: Glyph[] = [];
  for (let c = 0; c < 256; c++) glyphs.push({ text: clean(unicode(c)), width: widthOf(c), wordSpace: c === 32 });
  const spaceCode = glyphs.findIndex((g) => g.text === ' ');
  return {
    spaceWidth: spaceCode >= 0 && glyphs[spaceCode].width > 0 ? glyphs[spaceCode].width : 0.25,
    decode: (b) => Array.from(b, (c) => glyphs[c]),
  };
}

function compositeFont(dict: PdfDict, resolve: Resolve, bytes: StreamBytes, toUnicode: CMap | null): Font {
  const enc = resolve(dict.get('Encoding'));
  const encName = isName(enc) ? enc.name : '';
  const encCMap = enc instanceof PdfStream ? parseCMap(bytes(enc) ?? new Uint8Array(0)) : null;
  const ranges = encCMap?.ranges.length ? encCMap.ranges : toUnicode?.ranges.length && !/^Identity/.test(encName) ? toUnicode.ranges : null;
  /** Unicode CMaps (UniJIS-UCS2-H...) give the character itself; Identity-H with no ToUnicode cannot be read. */
  const codeIsUnicode = /UCS2|UTF16/i.test(encName);

  const descendants = resolve(dict.get('DescendantFonts'));
  const cid = isDict(Array.isArray(descendants) ? resolve(descendants[0]) : undefined) ? (resolve((descendants as PdfValue[])[0]) as PdfDict) : null;
  const dw = cid ? Number(resolve(cid.get('DW')) ?? 1000) : 1000;
  const widths = new Map<number, number>();
  const w = cid ? resolve(cid.get('W')) : undefined;
  if (Array.isArray(w)) {
    for (let i = 0; i < w.length; ) {
      const start = Number(resolve(w[i]));
      const next = resolve(w[i + 1]);
      if (Array.isArray(next)) {
        next.forEach((v, k) => widths.set(start + k, Number(resolve(v)) || 0));
        i += 2;
      } else {
        const end = Number(next);
        const width = Number(resolve(w[i + 2])) || 0;
        for (let c = start; c <= end && c - start < 65536; c++) widths.set(c, width);
        i += 3;
      }
    }
  }

  const readCode = (b: Uint8Array, i: number): [number, number] => {
    if (ranges) {
      for (let len = 1; len <= 4 && i + len <= b.length; len++) {
        const code = codeOf(b.subarray(i, i + len));
        if (ranges.some(([lo, hi, n]) => n === len && code >= lo && code <= hi)) return [code, len];
      }
      return [b[i], 1];
    }
    return i + 1 < b.length ? [(b[i] << 8) | b[i + 1], 2] : [b[i], 1];
  };

  let spaceWidth = 0;
  if (toUnicode) for (const [code, s] of toUnicode.map) if (s === ' ') spaceWidth = (widths.get(code) ?? dw) / 1000;

  return {
    spaceWidth: spaceWidth || 0.25,
    decode: (b) => {
      const out: Glyph[] = [];
      for (let i = 0; i < b.length; ) {
        const [code, len] = readCode(b, i);
        i += len;
        const text = toUnicode?.map.get(code) ?? (codeIsUnicode ? String.fromCharCode(code) : '');
        out.push({ text: clean(text), width: (widths.get(code) ?? dw) / 1000, wordSpace: len === 1 && code === 32 });
      }
      return out;
    },
  };
}

/** Drops control characters; turns other spaces into a plain space. */
function clean(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f�]/g, '').replace(/[  -​ 　]/g, ' ');
}

