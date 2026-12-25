import { MinHeap } from './heap';
import { HALF, NAV_CELL, NAV_N, type Bridge, type River, RIVER_STRIDE } from './types';

/** Steepest grade (rise over run) a trail may take. */
export const MAX_TRAIL_SLOPE = 0.55;
const DI = [1, 1, 0, -1, -1, -1, 0, 1];
const DJ = [0, 1, 1, 1, 0, -1, -1, -1];

/** Everything the path search needs to know about the ground. */
export interface NavGrid {
  n: number;
  cell: number;
  height: Float32Array;
  /** 1 where trails may not go (deep water, sea). */
  blocked: Uint8Array;
  /** Extra cost for awkward cells such as river crossings. */
  extra: Float32Array;
}

export function edgeSlope(g: NavGrid, a: number, b: number): number {
  const ai = a % g.n;
  const bi = b % g.n;
  const dx = ai - bi;
  const dz = (a - ai - (b - bi)) / g.n;
  return Math.abs(g.height[a]! - g.height[b]!) / (Math.hypot(dx, dz) * g.cell);
}

/** Labels connected walkable regions. Returns labels (0 = blocked) and the id of the largest. */
export function walkableRegions(g: NavGrid, maxSlope = MAX_TRAIL_SLOPE): { label: Int32Array; largest: number } {
  const total = g.n * g.n;
  const label = new Int32Array(total);
  const stack: number[] = [];
  let id = 0;
  let largest = 0;
  let largestCount = 0;
  for (let s = 0; s < total; s++) {
    if (label[s] || g.blocked[s]) continue;
    id++;
    label[s] = id;
    stack.push(s);
    let count = 0;
    while (stack.length) {
      const c = stack.pop()!;
      count++;
      const ci = c % g.n;
      const cj = (c - ci) / g.n;
      for (let d = 0; d < 8; d++) {
        const i = ci + DI[d]!;
        const j = cj + DJ[d]!;
        if (i < 0 || j < 0 || i >= g.n || j >= g.n) continue;
        const q = j * g.n + i;
        if (label[q] || g.blocked[q] || edgeSlope(g, c, q) > maxSlope) continue;
        label[q] = id;
        stack.push(q);
      }
    }
    if (count > largestCount) {
      largestCount = count;
      largest = id;
    }
  }
  return { label, largest };
}

/**
 * A* over slope cost. Returns the cells from start to goal, or null when no route keeps every step
 * under `maxSlope`. Cells flagged in `worn` are cheaper, so later trails join earlier ones.
 */
export function findPath(g: NavGrid, start: number, goal: number, maxSlope = MAX_TRAIL_SLOPE, worn?: Uint8Array): number[] | null {
  if (g.blocked[start] || g.blocked[goal]) return null;
  if (start === goal) return [start];
  const n = g.n;
  const total = n * n;
  const cost = new Float64Array(total).fill(Infinity);
  const from = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const heap = new MinHeap(4096);
  const gi = goal % n;
  const gj = (goal - gi) / n;
  const WORN = 0.6;
  const scale = worn ? WORN : 1;
  const guess = (i: number, j: number): number => Math.hypot(i - gi, j - gj) * g.cell * scale;
  cost[start] = 0;
  heap.push(guess(start % n, Math.floor(start / n)), start);
  while (heap.size > 0) {
    const c = heap.pop();
    if (c === goal) break;
    if (closed[c]) continue;
    closed[c] = 1;
    const ci = c % n;
    const cj = (c - ci) / n;
    for (let d = 0; d < 8; d++) {
      const i = ci + DI[d]!;
      const j = cj + DJ[d]!;
      if (i < 0 || j < 0 || i >= n || j >= n) continue;
      const q = j * n + i;
      if (closed[q] || g.blocked[q]) continue;
      const slope = edgeSlope(g, c, q);
      if (slope > maxSlope) continue;
      const dist = (d & 1 ? Math.SQRT2 : 1) * g.cell;
      const wear = worn?.[q] && worn[c] ? WORN : 1;
      const next = cost[c]! + dist * (1 + 14 * slope * slope) * wear + g.extra[q]!;
      if (next < cost[q]!) {
        cost[q] = next;
        from[q] = c;
        heap.push(next + guess(i, j), q);
      }
    }
  }
  if (from[goal] === -1) return null;
  const path = [goal];
  while (path[path.length - 1] !== start) path.push(from[path[path.length - 1]!]!);
  return path.reverse();
}

/** Minimum spanning tree over the points, plus a few short extra links so hikes can loop. */
export function linkPoints(points: { x: number; z: number }[], extras: number): [number, number][] {
  const n = points.length;
  if (n < 2) return [];
  const dist = (a: number, b: number): number => Math.hypot(points[a]!.x - points[b]!.x, points[a]!.z - points[b]!.z);
  const links: [number, number][] = [];
  const inTree = new Set([0]);
  while (inTree.size < n) {
    let best: [number, number] = [0, 0];
    let bd = Infinity;
    for (const a of inTree) {
      for (let b = 0; b < n; b++) {
        if (inTree.has(b)) continue;
        const d = dist(a, b);
        if (d < bd) {
          bd = d;
          best = [a, b];
        }
      }
    }
    inTree.add(best[1]);
    links.push(best);
  }
  const have = new Set(links.map(([a, b]) => `${Math.min(a, b)}-${Math.max(a, b)}`));
  const rest: [number, number, number][] = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (!have.has(`${a}-${b}`)) rest.push([a, b, dist(a, b)]);
  rest.sort((p, q) => p[2] - q[2]);
  for (const [a, b] of rest.slice(0, extras)) links.push([a, b]);
  return links;
}

export const navIndex = (x: number, z: number): number => {
  const i = Math.max(0, Math.min(NAV_N - 1, Math.round((x + HALF) / NAV_CELL)));
  const j = Math.max(0, Math.min(NAV_N - 1, Math.round((z + HALF) / NAV_CELL)));
  return j * NAV_N + i;
};
export const navPoint = (c: number): [number, number] => [-HALF + (c % NAV_N) * NAV_CELL, -HALF + Math.floor(c / NAV_N) * NAV_CELL];

/** Rounds the corners of a cell path into a natural footpath. */
export function smoothPath(cells: ArrayLike<number>): Float32Array {
  let p: [number, number][] = Array.from(cells, navPoint);
  for (let pass = 0; pass < 2 && p.length > 2; pass++) {
    const out: [number, number][] = [p[0]!];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i]!;
      const [bx, bz] = p[i + 1]!;
      out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    out.push(p[p.length - 1]!);
    p = out;
  }
  return Float32Array.from(p.flat());
}

/** Places a footbridge wherever a trail crosses a river outside a lake. */
export function findBridges(trails: Float32Array[], rivers: River[]): Bridge[] {
  const bridges: Bridge[] = [];
  for (const t of trails) {
    for (let i = 0; i + 3 < t.length; i += 2) {
      const ax = t[i]!;
      const az = t[i + 1]!;
      const bx = t[i + 2]!;
      const bz = t[i + 3]!;
      for (const r of rivers) {
        const p = r.pts;
        for (let k = 0; k + RIVER_STRIDE < p.length; k += RIVER_STRIDE) {
          const cx = p[k]!;
          const cz = p[k + 1]!;
          if (Math.abs(cx - ax) > 24 || Math.abs(cz - az) > 24 || p[k + 4]) continue;
          const ex = p[k + RIVER_STRIDE]! - cx;
          const ez = p[k + RIVER_STRIDE + 1]! - cz;
          const tx = bx - ax;
          const tz = bz - az;
          const det = tx * ez - tz * ex;
          if (Math.abs(det) < 1e-6) continue;
          const s = ((cx - ax) * ez - (cz - az) * ex) / det;
          const u = ((cx - ax) * tz - (cz - az) * tx) / det;
          if (s < 0 || s > 1 || u < 0 || u > 1) continue;
          const x = ax + tx * s;
          const z = az + tz * s;
          if (bridges.some((b) => Math.hypot(b.x - x, b.z - z) < 14)) continue;
          const tl = Math.hypot(tx, tz);
          // A trail meeting the river at a shallow angle needs a longer deck.
          const cross = Math.max(0.45, Math.abs(det) / (tl * Math.hypot(ex, ez)));
          bridges.push({ x, z, dx: tx / tl, dz: tz / tl, length: p[k + 3]! / cross + 7, y: p[k + 2]! + 1.15 });
        }
      }
    }
  }
  return bridges;
}

const PCELL = 32;
/** Spatial index answering "how far is the nearest trail". */
export class TrailIndex {
  private readonly buckets = new Map<number, number[]>();
  private readonly seg: Float32Array;

  constructor(trails: Float32Array[], private readonly reach = 14) {
    const segs: number[] = [];
    for (const t of trails) {
      for (let i = 0; i + 3 < t.length; i += 2) {
        const id = segs.length / 4;
        segs.push(t[i]!, t[i + 1]!, t[i + 2]!, t[i + 3]!);
        const i0 = Math.floor((Math.min(t[i]!, t[i + 2]!) - reach) / PCELL);
        const i1 = Math.floor((Math.max(t[i]!, t[i + 2]!) + reach) / PCELL);
        const j0 = Math.floor((Math.min(t[i + 1]!, t[i + 3]!) - reach) / PCELL);
        const j1 = Math.floor((Math.max(t[i + 1]!, t[i + 3]!) + reach) / PCELL);
        for (let j = j0; j <= j1; j++) {
          for (let k = i0; k <= i1; k++) {
            const key = (j + 512) * 1024 + k + 512;
            const b = this.buckets.get(key);
            if (b) b.push(id);
            else this.buckets.set(key, [id]);
          }
        }
      }
    }
    this.seg = Float32Array.from(segs);
  }

  /** Distance in metres to the nearest trail, capped at the index reach. */
  distance(x: number, z: number): number {
    const bucket = this.buckets.get((Math.floor(z / PCELL) + 512) * 1024 + Math.floor(x / PCELL) + 512);
    let best = this.reach;
    if (!bucket) return best;
    const s = this.seg;
    for (const id of bucket) {
      const o = id * 4;
      const ex = s[o + 2]! - s[o]!;
      const ez = s[o + 3]! - s[o + 1]!;
      const t = Math.max(0, Math.min(1, ((x - s[o]!) * ex + (z - s[o + 1]!) * ez) / (ex * ex + ez * ez + 1e-9)));
      const d = Math.hypot(x - s[o]! - ex * t, z - s[o + 1]! - ez * t);
      if (d < best) best = d;
    }
    return best;
  }
}
