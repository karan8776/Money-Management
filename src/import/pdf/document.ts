import { Decryptor } from './crypt';
import {
  applyFilters,
  isDict,
  isName,
  isNum,
  latin1,
  Lexer,
  Parser,
  PdfName,
  PdfRef,
  PdfStream,
  type PdfDict,
  type PdfValue,
} from './objects';

/**
 * A PDF file opened for reading: finds every object by scanning the file (which also copes with damaged
 * cross-reference tables and incremental updates), expands object streams, decrypts, and lists the pages.
 */

export interface PdfPage {
  resources: PdfDict;
  contents: Uint8Array;
  /** [x0, y0, x1, y1] of the page. */
  box: number[];
  /** Clockwise page rotation in degrees. */
  rotate: number;
}

interface Direct {
  at: number;
  gen: number;
  value: PdfValue;
}

interface Packed {
  at: number;
  stream: number;
  offset: number;
}

export class PdfDocument {
  private readonly direct = new Map<number, Direct>();
  private readonly packed = new Map<number, Packed>();
  private readonly cache = new Map<number, PdfValue>();
  private readonly decoded = new WeakMap<PdfStream, Uint8Array | null>();
  private readonly objStmData = new Map<number, { data: Uint8Array; first: number } | null>();
  private readonly trailer: PdfDict = new Map();
  private crypt: Decryptor | null = null;
  private encryptNum = -1;

  constructor(
    private readonly bytes: Uint8Array,
    password?: string,
  ) {
    const text = latin1(bytes);
    this.scanObjects(text);
    this.readTrailers(text);

    const encRef = this.trailer.get('Encrypt');
    if (encRef !== undefined && encRef !== null) {
      if (encRef instanceof PdfRef) this.encryptNum = encRef.num;
      const enc = encRef instanceof PdfRef ? this.direct.get(encRef.num)?.value : encRef;
      if (isDict(enc)) {
        const ids = this.trailer.get('ID');
        const id = Array.isArray(ids) && ids[0] instanceof Uint8Array ? ids[0] : new Uint8Array(0);
        this.crypt = Decryptor.open(enc, id, password);
      }
    }
    this.indexObjectStreams();
  }

  /** Records every "n g obj" in the file; a later copy of an object replaces an earlier one. */
  private scanObjects(text: string): void {
    const re = /(?<![\d])(\d{1,10})[ \t\r\n\f\0]+(\d{1,5})[ \t\r\n\f\0]+obj(?![A-Za-z])/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const num = Number(m[1]);
      const gen = Number(m[2]);
      const start = m.index + m[0].length;
      const parsed = this.parseAt(text, start);
      if (!parsed) continue;
      this.direct.set(num, { at: m.index, gen, value: parsed.value });
      if (parsed.end > start) re.lastIndex = parsed.end;
    }
  }

  /** Parses one object body; streams take their data up to "endstream". */
  private parseAt(text: string, start: number): { value: PdfValue; end: number } | null {
    const lex = new Lexer(this.bytes, start);
    const parser = new Parser(lex);
    let value: PdfValue | undefined;
    try {
      value = parser.value(true);
    } catch {
      return null;
    }
    if (value === undefined) return null;
    if (!isDict(value) || parser.buffered) return { value, end: parser.buffered ? start : lex.pos };
    lex.skipSpace();
    if (text.startsWith('stream', lex.pos)) {
      let s = lex.pos + 6;
      if (text[s] === '\r') s++;
      if (text[s] === '\n') s++;
      const len = value.get('Length');
      let end = -1;
      if (isNum(len) && len >= 0 && s + len <= this.bytes.length) {
        let k = s + len;
        while (k < text.length && /\s/.test(text[k])) k++;
        if (text.startsWith('endstream', k)) end = s + len;
      }
      if (end < 0) {
        end = text.indexOf('endstream', s);
        if (end < 0) end = this.bytes.length;
        let e = end;
        if (text[e - 1] === '\n') e--;
        if (text[e - 1] === '\r') e--;
        end = Math.max(s, e);
      }
      return { value: new PdfStream(value, this.bytes.subarray(s, end)), end };
    }
    return { value, end: lex.pos };
  }

  /** Trailer dictionaries and cross-reference streams, later ones overriding earlier ones. */
  private readTrailers(text: string): void {
    const found: { at: number; dict: PdfDict }[] = [];
    const re = /trailer[\s]*<</g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const lex = new Lexer(this.bytes, m.index + 7);
      const v = new Parser(lex).value(true);
      if (isDict(v)) found.push({ at: m.index, dict: v });
    }
    for (const d of this.direct.values()) {
      if (d.value instanceof PdfStream && isName(d.value.dict.get('Type'), 'XRef')) found.push({ at: d.at, dict: d.value.dict });
    }
    found.sort((a, b) => a.at - b.at);
    for (const { dict } of found) for (const [k, v] of dict) if (['Root', 'Encrypt', 'ID', 'Info'].includes(k)) this.trailer.set(k, v);
  }

  private indexObjectStreams(): void {
    for (const [num, d] of this.direct) {
      if (!(d.value instanceof PdfStream) || !isName(d.value.dict.get('Type'), 'ObjStm')) continue;
      const stm = this.get(num);
      if (!(stm instanceof PdfStream)) continue;
      const data = this.streamBytes(stm);
      const first = Number(this.resolve(stm.dict.get('First')) ?? 0);
      const n = Number(this.resolve(stm.dict.get('N')) ?? 0);
      this.objStmData.set(num, data ? { data, first } : null);
      if (!data) continue;
      const header = new Parser(new Lexer(data, 0, Math.min(first, data.length)));
      for (let i = 0; i < n; i++) {
        const objNum = header.value(false);
        const offset = header.value(false);
        if (!isNum(objNum) || !isNum(offset)) break;
        const existing = this.direct.get(objNum);
        const prev = this.packed.get(objNum);
        if ((existing && existing.at > d.at) || (prev && prev.at > d.at)) continue;
        this.packed.set(objNum, { at: d.at, stream: num, offset });
      }
    }
  }

  /** The object with this number, decrypted. */
  get(num: number): PdfValue | undefined {
    if (this.cache.has(num)) return this.cache.get(num);
    let value: PdfValue | undefined;
    const p = this.packed.get(num);
    const d = this.direct.get(num);
    if (p && (!d || p.at > d.at)) {
      const stm = this.objStmData.get(p.stream);
      if (stm) {
        const parser = new Parser(new Lexer(stm.data, stm.first + p.offset));
        try {
          value = parser.value(true);
        } catch {
          value = undefined;
        }
      }
    } else if (d) {
      value = this.crypt && num !== this.encryptNum ? this.decryptValue(d.value, num, d.gen) : d.value;
    }
    this.cache.set(num, value ?? null);
    return value;
  }

  private decryptValue(v: PdfValue, num: number, gen: number): PdfValue {
    const crypt = this.crypt!;
    if (v instanceof Uint8Array) return crypt.decryptString(v, num, gen);
    if (Array.isArray(v)) return v.map((x) => this.decryptValue(x, num, gen));
    if (v instanceof PdfStream) {
      const dict = this.decryptValue(v.dict, num, gen) as PdfDict;
      if (isName(v.dict.get('Type'), 'XRef')) return new PdfStream(dict, v.raw);
      return new PdfStream(dict, crypt.decryptStream(v.raw, num, gen));
    }
    if (isDict(v)) {
      const out: PdfDict = new Map();
      for (const [k, x] of v) out.set(k, this.decryptValue(x, num, gen));
      return out;
    }
    return v;
  }

  resolve = (v: PdfValue | undefined): PdfValue | undefined => {
    for (let i = 0; i < 20 && v instanceof PdfRef; i++) v = this.get(v.num);
    return v instanceof PdfRef ? undefined : v;
  };

  /** The decoded data of a stream; null for images and undecodable data. */
  streamBytes = (s: PdfStream): Uint8Array | null => {
    if (this.decoded.has(s)) return this.decoded.get(s)!;
    const f = this.resolve(s.dict.get('Filter'));
    const p = this.resolve(s.dict.get('DecodeParms') ?? s.dict.get('DP'));
    const filters = (Array.isArray(f) ? f : f ? [f] : []).map((x) => (this.resolve(x) as PdfName | undefined)?.name ?? '');
    const params = (Array.isArray(p) ? p : [p]).map((x) => {
      const r = this.resolve(x ?? undefined);
      return isDict(r) ? r : null;
    });
    let out: Uint8Array | null;
    try {
      out = applyFilters(s.raw, filters, params);
    } catch {
      out = null;
    }
    this.decoded.set(s, out);
    return out;
  };

  /** The pages in order, with inherited resources. */
  pages(): PdfPage[] {
    const out: PdfPage[] = [];
    const seen = new Set<PdfValue>();
    const root = this.resolve(this.trailer.get('Root')) ?? this.findCatalog();
    const walk = (node: PdfValue | undefined, inherited: { resources?: PdfDict; box?: number[]; rotate?: number }, depth: number) => {
      const n = this.resolve(node);
      if (!isDict(n) || seen.has(n) || depth > 50) return;
      seen.add(n);
      const res = this.resolve(n.get('Resources'));
      const box = this.resolve(n.get('MediaBox'));
      const rot = this.resolve(n.get('Rotate'));
      const here = {
        resources: isDict(res) ? res : inherited.resources,
        box: Array.isArray(box) && box.length === 4 ? box.map((x) => Number(this.resolve(x)) || 0) : inherited.box,
        rotate: isNum(rot) ? rot : inherited.rotate,
      };
      const kids = this.resolve(n.get('Kids'));
      if (Array.isArray(kids) && !isName(n.get('Type'), 'Page')) {
        for (const k of kids) walk(k, here, depth + 1);
        return;
      }
      out.push(this.makePage(n, here));
    };
    if (isDict(root)) walk(root.get('Pages'), {}, 0);
    if (!out.length) {
      // Broken page tree: every page object, in object order.
      const nums = [...new Set([...this.direct.keys(), ...this.packed.keys()])].sort((a, b) => a - b);
      for (const num of nums) {
        const v = this.get(num);
        if (isDict(v) && isName(v.get('Type'), 'Page')) out.push(this.makePage(v, {}));
      }
    }
    return out;
  }

  private findCatalog(): PdfValue | undefined {
    for (const num of this.direct.keys()) {
      const v = this.get(num);
      if (isDict(v) && isName(v.get('Type'), 'Catalog')) return v;
    }
    return undefined;
  }

  private makePage(page: PdfDict, inherited: { resources?: PdfDict; box?: number[]; rotate?: number }): PdfPage {
    const c = this.resolve(page.get('Contents'));
    const parts = (Array.isArray(c) ? c.map((x) => this.resolve(x)) : [c]).filter((x): x is PdfStream => x instanceof PdfStream);
    const chunks = parts.map((s) => this.streamBytes(s)).filter((x): x is Uint8Array => !!x);
    const total = chunks.reduce((n, x) => n + x.length + 1, 0);
    const contents = new Uint8Array(total);
    let off = 0;
    for (const x of chunks) {
      contents.set(x, off);
      contents[off + x.length] = 10;
      off += x.length + 1;
    }
    const rotate = (((inherited.rotate ?? 0) % 360) + 360) % 360;
    return { resources: inherited.resources ?? new Map(), contents, box: inherited.box ?? [0, 0, 612, 792], rotate };
  }
}
