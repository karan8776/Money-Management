/**
 * Hybrid Logical Clock: a timestamp that is close to wall-clock time but always
 * moves forward and orders events across devices, even if phone clocks differ.
 *
 * Encoded as "<15-digit ms>:<5-char base36 counter>:<node id>" so that plain
 * string comparison gives the correct order. The node id breaks ties.
 */
export interface HlcParts {
  wall: number;
  counter: number;
  node: string;
}

export function encodeHlc({ wall, counter, node }: HlcParts): string {
  return `${String(wall).padStart(15, '0')}:${counter.toString(36).padStart(5, '0')}:${node}`;
}

export function decodeHlc(s: string): HlcParts {
  const [w, c, node] = s.split(':');
  const wall = Number(w);
  const counter = parseInt(c, 36);
  if (!Number.isFinite(wall) || !Number.isFinite(counter) || !node) throw new Error(`Bad HLC: ${s}`);
  return { wall, counter, node };
}

export function nodeOf(hlc: string): string {
  return hlc.slice(hlc.lastIndexOf(':') + 1);
}

export class HybridClock {
  private wall = 0;
  private counter = 0;

  constructor(
    readonly node: string,
    last?: string | null,
    private readonly now: () => number = Date.now,
  ) {
    if (last) this.receive(last);
  }

  /** A new timestamp for a local change. */
  tick(): string {
    const pt = this.now();
    if (pt > this.wall) {
      this.wall = pt;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return encodeHlc({ wall: this.wall, counter: this.counter, node: this.node });
  }

  /** Advance past a timestamp seen from another device (or from our own history). */
  receive(remote: string): void {
    const r = decodeHlc(remote);
    const pt = this.now();
    if (pt > this.wall && pt > r.wall) {
      this.wall = pt;
      this.counter = 0;
    } else if (r.wall > this.wall) {
      this.wall = r.wall;
      this.counter = r.counter + 1;
    } else if (r.wall === this.wall) {
      this.counter = Math.max(this.counter, r.counter) + 1;
    } else {
      this.counter += 1;
    }
  }
}
