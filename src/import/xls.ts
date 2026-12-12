/**
 * Minimal reader for old Excel .xls files (BIFF8 inside an OLE2 compound file), which
 * several Indian banks still use for statement downloads. Returns the first worksheet
 * that has cells, as rows of cell text. Formatting is ignored; dates come back as
 * Excel serial numbers. BIFF5 (Excel 95) text cells are read too.
 */

const END_OF_CHAIN = 0xfffffffe;

export function readXls(bytes: Uint8Array): string[][] {
  const stream = openStream(bytes, ['Workbook', 'Book']);
  return parseBiff(stream);
}

// -- OLE2 compound file ----------------------------------------------------------

function openStream(b: Uint8Array, names: string[]): Uint8Array {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u32 = (o: number) => dv.getUint32(o, true);
  const sectorSize = 1 << dv.getUint16(0x1e, true);
  const miniSize = 1 << dv.getUint16(0x20, true);
  const miniCutoff = u32(0x38);
  // The header fills sector "-1" (512 bytes, padded to the sector size).
  const offset = (n: number) => (n + 1) * sectorSize;
  const perSector = sectorSize / 4;
  const corrupt = () => new Error('This Excel file looks damaged.');

  // FAT sector list: 109 in the header, the rest in DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) fatSectors.push(u32(0x4c + i * 4));
  let difat = u32(0x44);
  for (let guard = 0; difat < END_OF_CHAIN && guard < 10_000; guard++) {
    const base = offset(difat);
    if (base + sectorSize > b.length) throw corrupt();
    for (let i = 0; i < perSector - 1; i++) fatSectors.push(u32(base + i * 4));
    difat = u32(base + (perSector - 1) * 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors.slice(0, u32(0x2c))) {
    const base = offset(s);
    if (base + sectorSize > b.length) throw corrupt();
    for (let i = 0; i < perSector; i++) fat.push(u32(base + i * 4));
  }

  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s < END_OF_CHAIN; s = table[s]) {
      if (seen.has(s) || s >= table.length) throw corrupt();
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const readChain = (start: number, size?: number): Uint8Array => {
    const sectors = chain(start, fat);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((s, i) => {
      const base = offset(s);
      if (base + sectorSize > b.length) throw corrupt();
      out.set(b.subarray(base, base + sectorSize), i * sectorSize);
    });
    return size === undefined ? out : out.subarray(0, size);
  };

  const dir = readChain(u32(0x30));
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries: { name: string; type: number; start: number; size: number }[] = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const len = Math.min(64, ddv.getUint16(o + 0x40, true));
    let name = '';
    for (let i = 0; i + 2 < len; i += 2) name += String.fromCharCode(ddv.getUint16(o + i, true));
    entries.push({ name, type: dir[o + 0x42], start: ddv.getUint32(o + 0x74, true), size: ddv.getUint32(o + 0x78, true) });
  }
  const entry = names.map((n) => entries.find((e) => e.type === 2 && e.name === n)).find(Boolean);
  if (!entry) throw new Error('This .xls file has no spreadsheet inside. Save it as CSV or .xlsx and try again.');
  if (entry.size >= miniCutoff) return readChain(entry.start, entry.size);

  // Small streams live in the mini stream (64-byte sectors inside the root entry's stream).
  const root = entries.find((e) => e.type === 5);
  if (!root) throw corrupt();
  const miniStream = readChain(root.start, root.size);
  const miniFatBytes = u32(0x3c) < END_OF_CHAIN ? readChain(u32(0x3c)) : new Uint8Array(0);
  const mdv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
  const miniFat: number[] = [];
  for (let o = 0; o + 4 <= miniFatBytes.length; o += 4) miniFat.push(mdv.getUint32(o, true));
  const sectors = chain(entry.start, miniFat);
  const out = new Uint8Array(sectors.length * miniSize);
  sectors.forEach((s, i) => out.set(miniStream.subarray(s * miniSize, (s + 1) * miniSize), i * miniSize));
  return out.subarray(0, entry.size);
}

// -- BIFF records ----------------------------------------------------------------

const R = {
  BOF: 0x0809,
  EOF: 0x000a,
  FILEPASS: 0x002f,
  SST: 0x00fc,
  CONTINUE: 0x003c,
  LABELSST: 0x00fd,
  LABEL: 0x0204,
  RSTRING: 0x00d6,
  NUMBER: 0x0203,
  RK: 0x027e,
  MULRK: 0x00bd,
  FORMULA: 0x0006,
  STRING: 0x0207,
  BOOLERR: 0x0205,
} as const;

function parseBiff(s: Uint8Array): string[][] {
  const dv = new DataView(s.buffer, s.byteOffset, s.byteLength);
  const records: { type: number; data: Uint8Array }[] = [];
  for (let o = 0; o + 4 <= s.length; ) {
    const type = dv.getUint16(o, true);
    const len = dv.getUint16(o + 2, true);
    records.push({ type, data: s.subarray(o + 4, Math.min(s.length, o + 4 + len)) });
    o += 4 + len;
  }

  let biff8 = true;
  let sst: string[] = [];
  let sheet: string[][] | null = null;
  let inSheet = false;
  let pendingFormula: [number, number] | null = null;
  let best: string[][] | null = null;

  const put = (row: number, col: number, value: string) => {
    if (!sheet || row > 65_535 || col > 255) return;
    const r = (sheet[row] ??= []);
    r[col] = value;
  };

  for (let i = 0; i < records.length; i++) {
    const { type, data } = records[i];
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const row = data.length >= 4 ? v.getUint16(0, true) : 0;
    const col = data.length >= 4 ? v.getUint16(2, true) : 0;
    switch (type) {
      case R.BOF: {
        const version = v.getUint16(0, true);
        const kind = v.getUint16(2, true);
        biff8 = version === 0x0600;
        inSheet = kind === 0x0010;
        if (inSheet) sheet = [];
        break;
      }
      case R.EOF:
        if (inSheet && sheet && sheet.some(Boolean) && !best) best = sheet;
        inSheet = false;
        break;
      case R.FILEPASS:
        throw new Error('This Excel file is password-protected. Open it, save a copy without a password, and import that.');
      case R.SST: {
        const segs = [data.subarray(8)];
        while (records[i + 1]?.type === R.CONTINUE) segs.push(records[++i].data);
        sst = readSst(segs, v.getUint32(4, true));
        break;
      }
      case R.LABELSST:
        if (inSheet) put(row, col, sst[v.getUint32(6, true)] ?? '');
        break;
      case R.LABEL:
      case R.RSTRING:
        if (inSheet) put(row, col, biff8 ? readXLString(data, 6).text : latin1(data.subarray(8, 8 + v.getUint16(6, true))));
        break;
      case R.NUMBER:
        if (inSheet) put(row, col, num(v.getFloat64(6, true)));
        break;
      case R.RK:
        if (inSheet) put(row, col, num(rk(v, 6)));
        break;
      case R.MULRK: {
        if (!inSheet) break;
        const count = (data.length - 6) / 6;
        for (let k = 0; k < count; k++) put(row, col + k, num(rk(v, 4 + k * 6 + 2)));
        break;
      }
      case R.BOOLERR:
        if (inSheet && data[7] === 0) put(row, col, data[6] ? 'TRUE' : 'FALSE');
        break;
      case R.FORMULA: {
        if (!inSheet) break;
        if (v.getUint16(12, true) !== 0xffff) put(row, col, num(v.getFloat64(6, true)));
        else if (data[6] === 0) pendingFormula = [row, col];
        else if (data[6] === 1) put(row, col, data[8] ? 'TRUE' : 'FALSE');
        break;
      }
      case R.STRING:
        if (inSheet && pendingFormula) {
          put(pendingFormula[0], pendingFormula[1], biff8 ? readXLString(data, 0).text : latin1(data.subarray(2, 2 + v.getUint16(0, true))));
        }
        pendingFormula = null;
        break;
    }
  }
  const out = best ?? sheet ?? [];
  const rows: string[][] = [];
  for (let r = 0; r < out.length; r++) rows.push(Array.from(out[r] ?? [], (c) => c ?? ''));
  return rows;
}

function rk(v: DataView, o: number): number {
  const raw = v.getInt32(o, true);
  let n: number;
  if (raw & 2) n = raw >> 2;
  else {
    const tmp = new DataView(new ArrayBuffer(8));
    tmp.setInt32(4, raw & ~3, true);
    n = tmp.getFloat64(0, true);
  }
  return raw & 1 ? n / 100 : n;
}

/** Plain decimal text without float noise (1234.5600000001 → "1234.56"). */
function num(n: number): string {
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n * 1e6) / 1e6);
}

function latin1(b: Uint8Array): string {
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return s;
}

/** XLUnicodeString: u16 length, flags, characters (8-bit or UTF-16). */
function readXLString(b: Uint8Array, o: number): { text: string; end: number } {
  const cch = b[o] | (b[o + 1] << 8);
  const flags = b[o + 2];
  let p = o + 3;
  let runs = 0;
  let ext = 0;
  if (flags & 0x08) {
    runs = b[p] | (b[p + 1] << 8);
    p += 2;
  }
  if (flags & 0x04) {
    ext = (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16)) + b[p + 3] * 0x1000000;
    p += 4;
  }
  let text = '';
  const wide = flags & 1;
  for (let k = 0; k < cch && p < b.length; k++) {
    text += String.fromCharCode(wide ? b[p] | (b[p + 1] << 8) : b[p]);
    p += wide ? 2 : 1;
  }
  return { text, end: p + runs * 4 + ext };
}

/** Shared strings, which may continue across CONTINUE records (each continuation of characters starts with a new flags byte). */
function readSst(segs: Uint8Array[], unique: number): string[] {
  let si = 0;
  let pos = 0;
  const avail = () => {
    while (si < segs.length && pos >= segs[si].length) {
      si += 1;
      pos = 0;
    }
    return si < segs.length;
  };
  const u8 = () => (avail() ? segs[si][pos++] : 0);
  const u16 = () => u8() | (u8() << 8);
  const u32 = () => (u16() + u16() * 0x10000);
  const skip = (n: number) => {
    while (n > 0 && avail()) {
      const step = Math.min(n, segs[si].length - pos);
      pos += step;
      n -= step;
    }
  };

  const out: string[] = [];
  for (let k = 0; k < unique && avail(); k++) {
    const cch = u16();
    const flags = u8();
    const runs = flags & 0x08 ? u16() : 0;
    const ext = flags & 0x04 ? u32() : 0;
    let wide = flags & 1;
    const chars: number[] = [];
    while (chars.length < cch) {
      if (pos >= segs[si]?.length) {
        si += 1;
        pos = 0;
        if (si >= segs.length) break;
        wide = segs[si][pos++] & 1;
        continue;
      }
      const seg = segs[si];
      if (wide) {
        chars.push(seg[pos] | (seg[pos + 1] << 8));
        pos += 2;
      } else chars.push(seg[pos++]);
    }
    let text = '';
    for (let c = 0; c < chars.length; c += 8192) text += String.fromCharCode(...chars.slice(c, c + 8192));
    out.push(text);
    skip(runs * 4 + ext);
  }
  return out;
}
