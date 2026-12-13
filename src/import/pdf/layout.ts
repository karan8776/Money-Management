import { classify, parseAmount, parseDate } from '../statement';

import type { TextGlyph } from './text';

/**
 * Rebuilds the statement table from where the characters sit on the pages. Characters become lines and
 * words; the columns come from the transaction lines (a date and an amount) of all pages together, so
 * empty cells keep their place; a narration that wraps onto more lines is joined back into its row, and
 * headings split over two lines are joined into one heading row.
 */

interface Seg {
  x0: number;
  x1: number;
  text: string;
  size: number;
}

interface Line {
  y: number;
  size: number;
  segs: Seg[];
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Groups a page's characters into lines and each line into words / cells. */
export function pageLines(glyphs: TextGlyph[]): Line[] {
  const sorted = glyphs.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: TextGlyph[][] = [];
  let cur: TextGlyph[] = [];
  let refY = 0;
  let refSize = 0;
  for (const g of sorted) {
    if (cur.length && Math.abs(g.y - refY) <= 0.45 * Math.max(refSize, g.size)) {
      cur.push(g);
      continue;
    }
    if (cur.length) groups.push(cur);
    cur = [g];
    refY = g.y;
    refSize = g.size;
  }
  if (cur.length) groups.push(cur);

  return groups
    .map((gs) => {
    gs.sort((a, b) => a.x - b.x);
    const segs: Seg[] = [];
    let seg: Seg | null = null;
    let prev: TextGlyph | null = null;
    for (const g of gs) {
      if (prev && g.text === prev.text && Math.abs(g.x - prev.x) < 0.3 * Math.max(prev.w, 0.5)) continue; // drawn twice (fake bold)
      const gap = prev ? g.x - (prev.x + prev.w) : 0;
      if (seg && prev && gap <= Math.max(0.45 * prev.size, 1.6 * prev.space)) {
        seg.text += gap > Math.max(0.5 * prev.space, 0.12 * prev.size) ? ` ${g.text}` : g.text;
        seg.x1 = Math.max(seg.x1, g.x + g.w);
        seg.size = Math.max(seg.size, g.size);
      } else {
        seg = { x0: g.x, x1: g.x + g.w, text: g.text, size: g.size };
        segs.push(seg);
      }
      prev = g;
    }
    // Rules drawn with dashes or underscores are not text.
    return { y: median(gs.map((g) => g.y)), size: median(gs.map((g) => g.size)), segs: segs.filter((x) => /[^\s\-_=.*~|:;,'"`+()[\]{}<>/\\]/.test(x.text)) };
    })
    .filter((l) => l.segs.length > 0);
}

const memo = (test: (t: string) => boolean) => {
  const cache = new Map<string, boolean>();
  return (t: string) => {
    let v = cache.get(t);
    if (v === undefined) {
      v = test(t);
      if (cache.size > 50_000) cache.clear();
      cache.set(t, v);
    }
    return v;
  };
};

const isDate = memo((t) => t.length <= 40 && /\d/.test(t) && (parseDate(t, 'DMY') !== null || parseDate(t, 'MDY') !== null));
const MONEY = /^[-+(]?\s*(₹|rs\.?|inr)?\s*[-+]?\d[\d,.' ]*[.,]\d{1,2}\s*\)?\s*-?\s*((cr|dr)\.?)?$/i;
const isMoney = memo((t) => t.length <= 40 && MONEY.test(t.trim()) && (parseAmount(t, '.') !== null || parseAmount(t, ',') !== null));

/** A transaction line: a date and, in another word, an amount. */
function isDated(line: Line): boolean {
  const d = line.segs.findIndex((s) => isDate(s.text));
  return d >= 0 && line.segs.some((s, i) => i !== d && isMoney(s.text));
}

/** Column spans worked out from the lines of the transaction rows. */
function findColumns(lines: Line[]): [number, number][] {
  const segs = lines.flatMap((l) => l.segs);
  if (!segs.length) return [];
  const size = median(segs.map((s) => s.size)) || 8;
  const lo = segs.reduce((m, s) => Math.min(m, s.x0), Infinity);
  const hi = segs.reduce((m, s) => Math.max(m, s.x1), -Infinity);
  const step = 0.5;
  const bins = new Int32Array(Math.min(20_000, Math.ceil((hi - lo) / step) + 2));
  const bin = (x: number) => Math.max(0, Math.min(bins.length - 1, Math.floor((x - lo) / step)));
  // Words covering each bin, via a difference array.
  const diff = new Int32Array(bins.length + 1);
  for (const s of segs) {
    diff[bin(s.x0)]++;
    diff[bin(s.x1 - 0.01) + 1]--;
  }
  for (let b = 0, run = 0; b < bins.length; b++) bins[b] = run += diff[b];
  // A word in only one or two of many rows (a narration running into the next column) does not join two columns.
  const need = Math.max(1, Math.ceil(0.02 * lines.length));
  const spans: [number, number][] = [];
  const minGap = 0.15 * size;
  for (let b = 0; b < bins.length; b++) {
    if (bins[b] < need) continue;
    let e = b;
    while (e + 1 < bins.length && bins[e + 1] >= need) e++;
    const x0 = lo + b * step;
    const x1 = lo + (e + 1) * step;
    const last = spans[spans.length - 1];
    if (last && x0 - last[1] < minGap) last[1] = x1;
    else spans.push([x0, x1]);
    b = e;
  }
  // Rarely-filled columns (a cheque number once in a while) still get their own column.
  const rare = segs.filter((s) => !spans.some(([a, b]) => s.x0 < b && s.x1 > a)).sort((a, b) => a.x0 - b.x0);
  const extra: [number, number][] = [];
  for (const s of rare) {
    const last = extra[extra.length - 1];
    if (last && s.x0 <= last[1] + minGap) last[1] = Math.max(last[1], s.x1);
    else extra.push([s.x0, s.x1]);
  }
  return [...spans, ...extra].sort((a, b) => a[0] - b[0]);
}

function columnOf(cols: [number, number][], s: Seg): number {
  let best = -1;
  let bestOverlap = 0;
  cols.forEach(([a, b], i) => {
    const o = Math.min(b, s.x1) - Math.max(a, s.x0);
    if (o > bestOverlap) [best, bestOverlap] = [i, o];
  });
  if (best >= 0) return best;
  let bestDist = Infinity;
  cols.forEach(([a, b], i) => {
    const d = s.x1 <= a ? a - s.x1 : s.x0 - b;
    if (d < bestDist) [best, bestDist] = [i, d];
  });
  return Math.max(0, best);
}

const joinText = (a: string, b: string) => {
  if (!a) return b;
  if (!b) return a;
  return /[-/@:_]$/.test(a) ? a + b : `${a} ${b}`;
};

/** Turns the characters of every page into a table, one row per transaction where the layout allows. */
export function glyphsToTable(pages: TextGlyph[][]): string[][] {
  const pageLinesList = pages.map(pageLines);
  if (pageLinesList.flat().filter(isDated).length < 2) {
    // No clear transaction grid: one row per line, one cell per word group.
    return pageLinesList.flat().map((l) => l.segs.map((s) => s.text));
  }

  // 1. Group lines into rows: a transaction line with the lines its narration wrapped onto, a heading split
  //    over lines, or any other line on its own.
  type Group = { lines: Line[]; tx: boolean };
  const groups: Group[] = pageLinesList.flatMap(groupRows);

  // 2. Columns from the transaction rows of all pages, so empty cells keep their place.
  const cols = findColumns(groups.filter((g) => g.tx).flatMap((g) => g.lines));

  // 3. Cells. Lines outside the transactions (titles, totals, footers) go by where each piece starts, so a
  //    footer under the last row is not read as more of its narration.
  return groups.map(({ lines, tx }) => {
    const out = new Array<string>(cols.length).fill('');
    lines.forEach((line, k) => {
      const cells = new Array<string>(cols.length).fill('');
      for (const s of line.segs) {
        const starts = tx || lines.length > 1 ? -1 : cols.findIndex(([, b]) => s.x0 < b);
        const c = starts >= 0 ? starts : columnOf(cols, s);
        cells[c] = joinText(cells[c], s.text);
      }
      cells.forEach((t, i) => {
        // A date repeated on a wrapped line (value date under the transaction date) is not joined to it.
        if (k > 0 && isDate(out[i]) && isDate(t)) return;
        out[i] = joinText(out[i], t);
      });
    });
    return out;
  });
}

interface LineInfo {
  line: Line;
  dated: boolean;
  /** Text only: no amount, not a heading, not a transaction. */
  plain: boolean;
  headerLike: boolean;
}

/** A date that wrapped in a narrow column: "03-May-" on this line and "2026" under it. */
function hasWrappedDate(line: Line, next: Line | undefined): boolean {
  if (!line.segs.some((m) => isMoney(m.text))) return false;
  if (!next || line.y - next.y > 1.45 * Math.max(line.size, next.size)) return false;
  return line.segs.some(
    (s, i) =>
      !isDate(s.text) &&
      line.segs.some((m, j) => j !== i && isMoney(m.text)) &&
      next.segs.some((t) => t.x0 < s.x1 && t.x1 > s.x0 && isDate(joinText(s.text, t.text))),
  );
}

function groupRows(lines: Line[]): { lines: Line[]; tx: boolean }[] {
  const info: LineInfo[] = lines.map((l, i) => {
    const headerLike = l.segs.filter((s) => classify(s.text) !== null).length >= 2;
    const dated = isDated(l) || hasWrappedDate(l, lines[i + 1]);
    return { line: l, dated, headerLike, plain: !dated && !headerLike && !l.segs.some((s) => isMoney(s.text)) };
  });

  // Blocks: lines close together, as in one table row (or several rows printed without padding).
  const blocks: LineInfo[][] = [];
  for (let i = 0; i < info.length; i++) {
    const prev = info[i - 1];
    const gap = prev ? prev.line.y - info[i].line.y : Infinity;
    if (prev && gap <= 1.45 * Math.max(prev.line.size, info[i].line.size)) blocks[blocks.length - 1].push(info[i]);
    else blocks.push([info[i]]);
  }

  const out: { lines: Line[]; tx: boolean }[] = [];
  const loose = (group: LineInfo[]) => {
    if (!group.length) return;
    // Headings split over two or three lines ("Withdrawal" / "Amount") become one row.
    if (group.length <= 4 && group.some((g) => g.headerLike) && group.every((g) => g.plain || g.headerLike)) {
      out.push({ lines: group.map((g) => g.line), tx: false });
      return;
    }
    for (const g of group) out.push({ lines: [g.line], tx: false });
  };

  for (const block of blocks) {
    const firstDated = block.findIndex((g) => g.dated);
    if (firstDated < 0) {
      loose(block);
      continue;
    }
    const lead = block.slice(0, firstDated);
    // A narration centred on its row starts above the date line.
    const prefix = block.filter((g) => g.dated).length === 1 && lead.length <= 3 && lead.every((g) => g.plain) ? lead : [];
    if (!prefix.length) loose(lead);
    let current: LineInfo[] | null = null;
    let prefixUsed = false;
    const flush = () => {
      if (current) out.push({ lines: current.map((g) => g.line), tx: true });
      current = null;
    };
    for (const g of block.slice(firstDated)) {
      if (g.dated) {
        flush();
        current = prefixUsed ? [g] : [...prefix, g];
        prefixUsed = true;
      } else if (current && g.plain) {
        current.push(g);
      } else {
        flush();
        out.push({ lines: [g.line], tx: false });
      }
    }
    flush();
  }
  return out;
}
