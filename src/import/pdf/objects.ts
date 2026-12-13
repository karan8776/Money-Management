import { Inflate } from 'fflate';

/**
 * The low-level part of the PDF reader: a tokenizer and parser for PDF objects (numbers, names,
 * strings, arrays, dictionaries, references, streams) and the stream filters that matter for text
 * (Flate, LZW, ASCII hex / 85, run length, with PNG / TIFF predictors). Image filters are not decoded.
 */

export class PdfName {
  constructor(readonly name: string) {}
}

export class PdfRef {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}

/** An operator keyword in a content stream (Tj, BT, cm...), or true / false / null outside one. */
export class PdfOp {
  constructor(readonly op: string) {}
}

export type PdfDict = Map<string, PdfValue>;

export class PdfStream {
  constructor(
    readonly dict: PdfDict,
    /** The stream's bytes as stored in the file (still encrypted and filtered). */
    public raw: Uint8Array,
  ) {}
}

/** Strings are kept as bytes: their meaning depends on the font or on PDFDocEncoding. */
export type PdfValue = null | boolean | number | Uint8Array | PdfName | PdfRef | PdfOp | PdfValue[] | PdfDict | PdfStream;

export const isName = (v: unknown, name?: string): v is PdfName => v instanceof PdfName && (name === undefined || v.name === name);
export const isDict = (v: unknown): v is PdfDict => v instanceof Map;
export const isNum = (v: unknown): v is number => typeof v === 'number';
export const isBytes = (v: unknown): v is Uint8Array => v instanceof Uint8Array;

// -- tokenizer -----------------------------------------------------------------

const WS = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1;

const isRegular = (c: number) => !WS[c] && !DELIM[c];

type Token =
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'str'; v: Uint8Array }
  | { t: 'kw'; v: string }
  | { t: '[' | ']' | '<<' | '>>' | '{' | '}' }
  | { t: 'eof' };

export class Lexer {
  pos: number;

  constructor(
    readonly b: Uint8Array,
    start = 0,
    readonly end = b.length,
  ) {
    this.pos = start;
  }

  skipSpace(): void {
    const { b } = this;
    while (this.pos < this.end) {
      const c = b[this.pos];
      if (WS[c]) this.pos++;
      else if (c === 0x25) {
        while (this.pos < this.end && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else break;
    }
  }

  next(): Token {
    this.skipSpace();
    const { b } = this;
    if (this.pos >= this.end) return { t: 'eof' };
    const c = b[this.pos];
    switch (c) {
      case 0x5b: // [
        this.pos++;
        return { t: '[' };
      case 0x5d:
        this.pos++;
        return { t: ']' };
      case 0x7b:
        this.pos++;
        return { t: '{' };
      case 0x7d:
        this.pos++;
        return { t: '}' };
      case 0x3c: // <
        if (b[this.pos + 1] === 0x3c) {
          this.pos += 2;
          return { t: '<<' };
        }
        return { t: 'str', v: this.hexString() };
      case 0x3e: // >
        if (b[this.pos + 1] === 0x3e) {
          this.pos += 2;
          return { t: '>>' };
        }
        this.pos++;
        return this.next();
      case 0x28: // (
        return { t: 'str', v: this.literalString() };
      case 0x2f: // /
        return { t: 'name', v: this.name() };
      case 0x29: // stray )
        this.pos++;
        return this.next();
    }
    const start = this.pos;
    while (this.pos < this.end && isRegular(b[this.pos])) this.pos++;
    let word = '';
    for (let i = start; i < this.pos; i++) word += String.fromCharCode(b[i]);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { t: 'num', v: Number(word) };
    if (/^[+-]?[\d.]+$/.test(word) || /^-+\d/.test(word)) return { t: 'num', v: Number(word.replace(/^-+/, '-').replace(/(\..*)\./g, '$1')) || 0 };
    return { t: 'kw', v: word };
  }

  private name(): string {
    const { b } = this;
    this.pos++;
    const bytes: number[] = [];
    while (this.pos < this.end && isRegular(b[this.pos])) {
      const c = b[this.pos++];
      if (c === 0x23 && this.pos + 1 < this.end) {
        const h = parseInt(String.fromCharCode(b[this.pos], b[this.pos + 1]), 16);
        if (!Number.isNaN(h)) {
          bytes.push(h);
          this.pos += 2;
          continue;
        }
      }
      bytes.push(c);
    }
    return latin1(bytes);
  }

  private hexString(): Uint8Array {
    const { b } = this;
    this.pos++;
    const out: number[] = [];
    let hi = -1;
    while (this.pos < this.end && b[this.pos] !== 0x3e) {
      const v = hexVal(b[this.pos++]);
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else {
        out.push((hi << 4) | v);
        hi = -1;
      }
    }
    if (hi >= 0) out.push(hi << 4);
    this.pos++;
    return Uint8Array.from(out);
  }

  private literalString(): Uint8Array {
    const { b } = this;
    this.pos++;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < this.end) {
      let c = b[this.pos++];
      if (c === 0x28) depth++;
      else if (c === 0x29) {
        if (--depth === 0) break;
      } else if (c === 0x5c) {
        c = b[this.pos++];
        switch (c) {
          case 0x6e: out.push(10); continue; // \n
          case 0x72: out.push(13); continue; // \r
          case 0x74: out.push(9); continue; // \t
          case 0x62: out.push(8); continue; // \b
          case 0x66: out.push(12); continue; // \f
          case 0x0d:
            if (b[this.pos] === 0x0a) this.pos++;
            continue;
          case 0x0a:
            continue;
        }
        if (c >= 0x30 && c <= 0x37) {
          let v = c - 0x30;
          for (let k = 0; k < 2 && b[this.pos] >= 0x30 && b[this.pos] <= 0x37; k++) v = v * 8 + (b[this.pos++] - 0x30);
          out.push(v & 0xff);
          continue;
        }
      } else if (c === 0x0d) {
        // End-of-line in a string is always a single \n.
        if (b[this.pos] === 0x0a) this.pos++;
        c = 0x0a;
      }
      out.push(c);
    }
    return Uint8Array.from(out);
  }
}

function hexVal(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

export function latin1(bytes: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...Array.prototype.slice.call(bytes, i, i + 8192));
  return s;
}

// -- parser --------------------------------------------------------------------

/** Parses PDF values from a lexer; in content streams, operators come back as PdfOp. */
export class Parser {
  private buf: Token[] = [];

  constructor(readonly lex: Lexer) {}

  private peek(i = 0): Token {
    while (this.buf.length <= i) this.buf.push(this.lex.next());
    return this.buf[i];
  }

  private take(): Token {
    return this.buf.length ? this.buf.shift()! : this.lex.next();
  }

  /** Position right after the last token taken (only valid when nothing is buffered). */
  get pos(): number {
    return this.lex.pos;
  }

  get buffered(): boolean {
    return this.buf.length > 0;
  }

  atEnd(): boolean {
    return this.peek().t === 'eof';
  }

  /** The next value, or undefined at the end. `refs` turns "1 0 R" into references (not in content streams). */
  value(refs = true, depth = 0): PdfValue | undefined {
    const tok = this.take();
    switch (tok.t) {
      case 'eof':
        return undefined;
      case 'num': {
        if (refs) {
          const a = this.peek();
          if (a.t === 'num' && Number.isInteger(tok.v) && Number.isInteger(a.v)) {
            const r = this.peek(1);
            if (r.t === 'kw' && r.v === 'R') {
              this.take();
              this.take();
              return new PdfRef(tok.v, a.v);
            }
          }
        }
        return tok.v;
      }
      case 'name':
        return new PdfName(tok.v);
      case 'str':
        return tok.v;
      case '[': {
        const arr: PdfValue[] = [];
        while (depth < 100) {
          const p = this.peek();
          if (p.t === ']') {
            this.take();
            break;
          }
          if (p.t === 'eof' || (p.t === 'kw' && !isConstant(p.v) && p.v !== 'R')) break;
          const v = this.value(refs, depth + 1);
          if (v === undefined) break;
          arr.push(v);
        }
        return arr;
      }
      case '<<': {
        const dict: PdfDict = new Map();
        while (depth < 100) {
          const p = this.peek();
          if (p.t === '>>') {
            this.take();
            break;
          }
          if (p.t === 'eof' || (p.t === 'kw' && !isConstant(p.v))) break;
          if (p.t !== 'name') {
            this.take();
            continue;
          }
          this.take();
          const v = this.value(refs, depth + 1);
          if (v === undefined) break;
          dict.set(p.v, v);
        }
        return dict;
      }
      case 'kw':
        if (tok.v === 'true') return true;
        if (tok.v === 'false') return false;
        if (tok.v === 'null') return null;
        return new PdfOp(tok.v);
      default:
        return this.value(refs, depth);
    }
  }
}

const isConstant = (k: string) => k === 'true' || k === 'false' || k === 'null';

// -- filters -------------------------------------------------------------------

/** Decodes a stream's data through its filters. Returns null for image-only filters and broken data. */
export function applyFilters(data: Uint8Array, filters: string[], params: (PdfDict | null)[]): Uint8Array | null {
  let out = data;
  for (let i = 0; i < filters.length; i++) {
    const p = params[i] ?? null;
    switch (filters[i]) {
      case 'FlateDecode':
      case 'Fl':
        out = predict(inflate(out), p);
        break;
      case 'LZWDecode':
      case 'LZW': {
        const early = p?.get('EarlyChange');
        out = predict(lzw(out, early === undefined ? 1 : Number(early)), p);
        break;
      }
      case 'ASCIIHexDecode':
      case 'AHx':
        out = asciiHex(out);
        break;
      case 'ASCII85Decode':
      case 'A85':
        out = ascii85(out);
        break;
      case 'RunLengthDecode':
      case 'RL':
        out = runLength(out);
        break;
      case 'Crypt':
        break;
      default:
        return null; // DCT, JPX, CCITT, JBIG2: images
    }
  }
  return out;
}

/** zlib inflate that keeps what it could read from truncated or slightly damaged streams. */
export function inflate(data: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  // Skip the zlib header when present; some writers emit raw deflate.
  const zlib = data.length > 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0;
  const inf = new Inflate((chunk) => chunks.push(chunk));
  try {
    inf.push(zlib ? data.subarray(2) : data, true);
  } catch {
    // keep the partial output
  }
  if (chunks.length === 1) return chunks[0];
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function predict(data: Uint8Array, p: PdfDict | null): Uint8Array {
  const predictor = Number(p?.get('Predictor') ?? 1);
  if (predictor <= 1) return data;
  const colors = Number(p?.get('Colors') ?? 1);
  const bpc = Number(p?.get('BitsPerComponent') ?? 8);
  const columns = Number(p?.get('Columns') ?? 1);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  if (predictor === 2) {
    if (bpc !== 8) return data;
    const out = data.slice();
    for (let r = 0; r < out.length; r += rowLen) {
      for (let i = r + bpp; i < Math.min(r + rowLen, out.length); i++) out[i] = (out[i] + out[i - bpp]) & 0xff;
    }
    return out;
  }
  // PNG predictors: every row starts with its filter type.
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  const prev = new Uint8Array(rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)];
    const src = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1));
    const cur = out.subarray(r * rowLen, (r + 1) * rowLen);
    for (let i = 0; i < rowLen; i++) {
      const left = i >= bpp ? cur[i - bpp] : 0;
      const up = prev[i];
      const upLeft = i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      if (type === 1) v += left;
      else if (type === 2) v += up;
      else if (type === 3) v += (left + up) >> 1;
      else if (type === 4) {
        const pa = Math.abs(up - upLeft);
        const pb = Math.abs(left - upLeft);
        const pc = Math.abs(left + up - 2 * upLeft);
        v += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      cur[i] = v & 0xff;
    }
    prev.set(cur);
  }
  return out;
}

function lzw(data: Uint8Array, early: number): Uint8Array {
  const out: number[] = [];
  let dict: number[][] = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < 256; i++) dict.push([i]);
    dict.push([], []);
  };
  reset();
  let bits = 9;
  let buf = 0;
  let nbits = 0;
  let prev: number[] | null = null;
  for (let i = 0; i < data.length; i++) {
    buf = (buf << 8) | data[i];
    nbits += 8;
    while (nbits >= bits) {
      const code = (buf >> (nbits - bits)) & ((1 << bits) - 1);
      nbits -= bits;
      buf &= (1 << nbits) - 1;
      if (code === 256) {
        reset();
        bits = 9;
        prev = null;
        continue;
      }
      if (code === 257) return Uint8Array.from(out);
      let entry: number[];
      if (code < dict.length) entry = dict[code];
      else if (prev) entry = [...prev, prev[0]];
      else return Uint8Array.from(out);
      for (const v of entry) out.push(v);
      if (prev) dict.push([...prev, entry[0]]);
      prev = entry;
      if (dict.length + early >= 1 << bits && bits < 12) bits++;
    }
  }
  return Uint8Array.from(out);
}

function asciiHex(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let hi = -1;
  for (const c of data) {
    if (c === 0x3e) break;
    const v = hexVal(c);
    if (v < 0) continue;
    if (hi < 0) hi = v;
    else {
      out.push((hi << 4) | v);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi << 4);
  return Uint8Array.from(out);
}

function ascii85(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  const group: number[] = [];
  let i = 0;
  if (data[0] === 0x3c && data[1] === 0x7e) i = 2;
  for (; i < data.length; i++) {
    const c = data[i];
    if (c === 0x7e) break;
    if (WS[c]) continue;
    if (c === 0x7a && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    if (c < 0x21 || c > 0x75) continue;
    group.push(c - 33);
    if (group.length === 5) {
      let v = 0;
      for (const g of group) v = v * 85 + g;
      out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
      group.length = 0;
    }
  }
  if (group.length > 1) {
    const n = group.length;
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    const bytes = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
    out.push(...bytes.slice(0, n - 1));
  }
  return Uint8Array.from(out);
}

function runLength(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length; ) {
    const n = data[i++];
    if (n === 128) break;
    if (n < 128) {
      for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++]);
    } else {
      const v = data[i++];
      for (let k = 0; k < 257 - n; k++) out.push(v);
    }
  }
  return Uint8Array.from(out);
}
