import { clamp, lerp, smoothstep } from './math';
import { MinHeap } from './heap';
import { GRID_CELL, GRID_N, HALF, RIVER_STRIDE, type Lake, type River, type Waterfall } from './types';

const N = GRID_N;
const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DZ = [0, 1, 1, 1, 0, -1, -1, -1];
/** Rain-weighted cells that must drain through a point before it becomes a river. */
const RIVER_THRESHOLD = 1500;
const MAX_LAKE_DEPTH = 13;
const MAX_LAKE_CELLS = 1500;

export interface Flow {
  filled: Float32Array;
  /** Cell each cell drains into, -1 at outlets. */
  parent: Int32Array;
  /** Cells ordered from outlets upstream. */
  order: Int32Array;
  acc: Float32Array;
}

/**
 * Priority-flood drainage. Water leaves through the sea and the map border; every other cell gets a
 * parent it drains to, so following parents always ends at an outlet.
 */
export function computeFlow(h: Float32Array, rain: Float32Array, n = N): Flow {
  const total = n * n;
  const filled = new Float32Array(total);
  const parent = new Int32Array(total).fill(-1);
  const order = new Int32Array(total);
  const seen = new Uint8Array(total);
  const heap = new MinHeap(total);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const c = j * n + i;
      if (h[c]! <= 0 || i === 0 || j === 0 || i === n - 1 || j === n - 1) {
        filled[c] = h[c]!;
        seen[c] = 1;
        heap.push(h[c]!, c);
      }
    }
  }
  let k = 0;
  while (heap.size > 0) {
    const c = heap.pop();
    order[k++] = c;
    const ci = c % n;
    const cj = (c - ci) / n;
    for (let d = 0; d < 8; d++) {
      const i = ci + DX[d]!;
      const j = cj + DZ[d]!;
      if (i < 0 || j < 0 || i >= n || j >= n) continue;
      const q = j * n + i;
      if (seen[q]) continue;
      seen[q] = 1;
      parent[q] = c;
      filled[q] = Math.max(h[q]!, filled[c]!);
      heap.push(filled[q]!, q);
    }
  }
  const acc = Float32Array.from(rain);
  for (let i = total - 1; i >= 0; i--) {
    const c = order[i]!;
    const p = parent[c]!;
    if (p >= 0) acc[p]! += acc[c]!;
  }
  return { filled, parent, order, acc };
}

/** Groups flooded cells into lakes, dropping puddles and basins too large to be believable. */
export function findLakes(h: Float32Array, filled: Float32Array, n = N): { lakes: Lake[]; grid: Int16Array } {
  const grid = new Int16Array(n * n);
  const seen = new Uint8Array(n * n);
  const lakes: Lake[] = [];
  for (let s = 0; s < n * n; s++) {
    if (seen[s] || h[s]! <= 0 || filled[s]! - h[s]! < 0.35) continue;
    const cells = [s];
    seen[s] = 1;
    let level = Infinity;
    let maxDepth = 0;
    let sx = 0;
    let sz = 0;
    for (let q = 0; q < cells.length; q++) {
      const c = cells[q]!;
      const ci = c % n;
      const cj = (c - ci) / n;
      level = Math.min(level, filled[c]!);
      maxDepth = Math.max(maxDepth, filled[c]! - h[c]!);
      sx += ci;
      sz += cj;
      for (let d = 0; d < 8; d += 2) {
        const i = ci + DX[d]!;
        const j = cj + DZ[d]!;
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const e = j * n + i;
        if (seen[e] || h[e]! <= 0 || filled[e]! - h[e]! < 0.35 || Math.abs(filled[e]! - filled[c]!) > 0.01) continue;
        seen[e] = 1;
        cells.push(e);
      }
    }
    // Low marshland keeps its small ponds; elsewhere only proper lakes survive.
    const minCells = level < 20 ? 6 : 16;
    if (cells.length < minCells || cells.length > MAX_LAKE_CELLS || maxDepth < (level < 20 ? 0.9 : 1.6) || maxDepth > MAX_LAKE_DEPTH) continue;
    lakes.push({
      level,
      cells: Int32Array.from(cells),
      x: -HALF + (sx / cells.length) * GRID_CELL,
      z: -HALF + (sz / cells.length) * GRID_CELL,
      maxDepth,
    });
    for (const c of cells) grid[c] = lakes.length;
  }
  return { lakes, grid };
}

/**
 * Lowers non-lake cells so each drains to its parent. This turns closed basins that did not become
 * lakes into through-cut gorges instead of leaving rivers to climb out of them.
 */
export function breach(h: Float32Array, flow: Flow, lakeGrid: Int16Array): Float32Array {
  const s = Float32Array.from(h);
  for (let c = 0; c < s.length; c++) if (lakeGrid[c]) s[c] = flow.filled[c]!;
  for (const c of flow.order) {
    const v = s[c]!;
    let p = flow.parent[c]!;
    while (p >= 0 && s[p]! > v && !lakeGrid[p]) {
      s[p] = v;
      p = flow.parent[p]!;
    }
  }
  return s;
}

function chaikin(p: number[][]): number[][] {
  const out: number[][] = [p[0]!];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i]!;
    const b = p[i + 1]!;
    out.push(a.map((v, k) => lerp(v, b[k]!, 0.25)), a.map((v, k) => lerp(v, b[k]!, 0.75)));
  }
  out.push(p[p.length - 1]!);
  return out;
}

/** Follows the drainage tree downhill and returns smoothed river centre lines with water levels. */
export function traceRivers(surface: Float32Array, flow: Flow, lakeGrid: Int16Array, lakes: Lake[], n = N): River[] {
  const { parent, acc, order } = flow;
  const total = n * n;
  const isRiver = (c: number): boolean => acc[c]! >= RIVER_THRESHOLD && surface[c]! > 0;
  const hasUpstream = new Uint8Array(total);
  const length = new Float32Array(total);
  for (const c of order) {
    const p = parent[c]!;
    if (p >= 0) length[c] = length[p]! + 1;
    if (isRiver(c) && p >= 0) hasUpstream[p] = 1;
  }
  const heads: number[] = [];
  for (let c = 0; c < total; c++) if (isRiver(c) && !hasUpstream[c]) heads.push(c);
  heads.sort((a, b) => length[b]! - length[a]! || a - b);

  const levelAt = new Float32Array(total).fill(NaN);
  const rivers: River[] = [];
  for (const head of heads) {
    const path: number[] = [];
    let c = head;
    let joined = -1;
    while (c >= 0) {
      path.push(c);
      if (surface[c]! <= 0) break;
      if (!Number.isNaN(levelAt[c]!)) {
        joined = c;
        break;
      }
      c = parent[c]!;
    }
    if (path.length < 14) continue;
    // Raw water levels, then a pass from the mouth upward so water never runs uphill.
    const level = path.map((q) => (lakeGrid[q] ? lakes[lakeGrid[q]! - 1]!.level : Math.max(0, surface[q]! - 0.5)));
    if (joined >= 0) level[level.length - 1] = levelAt[joined]!;
    for (let i = level.length - 2; i >= 0; i--) level[i] = Math.max(level[i]!, level[i + 1]!);
    path.forEach((q, i) => {
      if (Number.isNaN(levelAt[q]!)) levelAt[q] = level[i]!;
    });
    let pts = path.map((q, i) => {
      const width = clamp(1.05 * Math.sqrt(acc[q]! / RIVER_THRESHOLD) * 2.4, 2.4, 13);
      return [-HALF + (q % n) * GRID_CELL, -HALF + Math.floor(q / n) * GRID_CELL, level[i]!, width, lakeGrid[q] ? 1 : 0];
    });
    for (let i = 2; i < pts.length - 2; i++) {
      // Shift grid-aligned runs sideways a little so rivers meander.
      const p = pts[i]!;
      p[0]! += Math.sin(i * 0.55 + head) * 3;
      p[1]! += Math.cos(i * 0.43 + head) * 3;
    }
    pts = chaikin(chaikin(pts));
    const flat: number[] = [];
    pts.forEach((p) => flat.push(p[0]!, p[1]!, p[2]!, p[3]!, p[4]! > 0.99 ? 1 : 0));
    rivers.push({ pts: Float32Array.from(flat) });
  }
  return rivers;
}

/** Concentrates steep runs of a river into vertical drops and records them as waterfalls. */
export function carveFalls(river: River, minDrop = 6, minSlope = 0.36): { river: River; falls: Waterfall[] } {
  const S = RIVER_STRIDE;
  const src = river.pts;
  const count = src.length / S;
  const falls: Waterfall[] = [];
  const out: number[] = [];
  const at = (i: number, k: number): number => src[i * S + k]!;
  let i = 0;
  while (i < count) {
    let j = i;
    let run = 0;
    while (j + 1 < count && !at(j, 4) && !at(j + 1, 4)) {
      const d = Math.hypot(at(j + 1, 0) - at(j, 0), at(j + 1, 1) - at(j, 1)) || 1e-3;
      if ((at(j, 2) - at(j + 1, 2)) / d < minSlope) break;
      run += d;
      j++;
    }
    const drop = at(i, 2) - at(j, 2);
    if (j > i && drop >= minDrop && run > 6) {
      const steps = Math.max(1, Math.min(Math.floor((j - i) / 2), Math.round(drop / 17)));
      let level = at(i, 2);
      let next = 0;
      for (let k = i; k < j; k++) {
        out.push(at(k, 0), at(k, 1), level, at(k, 3), 0);
        const mid = Math.floor(((next + 0.5) / steps) * (j - i));
        if (next < steps && k - i >= mid) {
          const bottom = at(i, 2) - (drop * (next + 1)) / steps;
          const ex = at(k + 1, 0) - at(k, 0);
          const ez = at(k + 1, 1) - at(k, 1);
          const len = Math.hypot(ex, ez) || 1;
          const back = Math.min(len * 0.5, 1.2) / len;
          const lx = at(k, 0) + ex * back;
          const lz = at(k, 1) + ez * back;
          out.push(lx, lz, bottom, at(k, 3) * 1.3, 0);
          falls.push({ x: at(k, 0), z: at(k, 1), dx: ex / len, dz: ez / len, top: level, bottom, width: at(k, 3) });
          level = bottom;
          next++;
        }
      }
      i = j;
    } else {
      out.push(at(i, 0), at(i, 1), at(i, 2), at(i, 3), at(i, 4));
      i++;
    }
  }
  return { river: { pts: Float32Array.from(out) }, falls };
}

/** Result of asking what the nearest river does to a point. */
export interface RiverHit {
  dist: number;
  level: number;
  width: number;
  /** Unit flow direction. */
  fx: number;
  fz: number;
  /** Level drop per metre. */
  slope: number;
}

const HASH_CELL = 64;
const HASH_N = Math.ceil((HALF * 2) / HASH_CELL) + 2;
export const RIVER_REACH = 62;

/** Spatial index over river segments, answering "which river is nearest and how far". */
export class RiverIndex {
  private readonly buckets: (number[] | undefined)[] = new Array<number[] | undefined>(HASH_N * HASH_N);
  private readonly seg: Float32Array;
  readonly hit: RiverHit = { dist: Infinity, level: 0, width: 0, fx: 1, fz: 0, slope: 0 };

  constructor(rivers: River[]) {
    const segs: number[] = [];
    for (const r of rivers) {
      const p = r.pts;
      for (let i = 0; i + RIVER_STRIDE < p.length; i += RIVER_STRIDE) {
        if (p[i + 4] && p[i + RIVER_STRIDE + 4]) continue;
        const id = segs.length / 8;
        const x0 = p[i]!;
        const z0 = p[i + 1]!;
        const x1 = p[i + RIVER_STRIDE]!;
        const z1 = p[i + RIVER_STRIDE + 1]!;
        segs.push(x0, z0, x1, z1, p[i + 2]!, p[i + RIVER_STRIDE + 2]!, p[i + 3]!, p[i + RIVER_STRIDE + 3]!);
        const reach = RIVER_REACH + 8;
        const i0 = this.cell(Math.min(x0, x1) - reach);
        const i1 = this.cell(Math.max(x0, x1) + reach);
        const j0 = this.cell(Math.min(z0, z1) - reach);
        const j1 = this.cell(Math.max(z0, z1) + reach);
        for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) (this.buckets[j * HASH_N + k] ??= []).push(id);
      }
    }
    this.seg = Float32Array.from(segs);
  }

  private cell(v: number): number {
    return clamp(Math.floor((v + HALF) / HASH_CELL) + 1, 0, HASH_N - 1);
  }

  /** Fills `this.hit` with the nearest river; returns false when none is in reach. */
  query(x: number, z: number): boolean {
    const bucket = this.buckets[this.cell(z) * HASH_N + this.cell(x)];
    const hit = this.hit;
    hit.dist = Infinity;
    if (!bucket) return false;
    const s = this.seg;
    let best = Infinity;
    for (const id of bucket) {
      const o = id * 8;
      const x0 = s[o]!;
      const z0 = s[o + 1]!;
      const ex = s[o + 2]! - x0;
      const ez = s[o + 3]! - z0;
      const l2 = ex * ex + ez * ez + 1e-9;
      const t = clamp(((x - x0) * ex + (z - z0) * ez) / l2, 0, 1);
      const px = x - x0 - ex * t;
      const pz = z - z0 - ez * t;
      const d = Math.sqrt(px * px + pz * pz);
      const w = lerp(s[o + 6]!, s[o + 7]!, t);
      if (d - w / 2 < best) {
        best = d - w / 2;
        const len = Math.sqrt(l2);
        hit.dist = d;
        hit.level = lerp(s[o + 4]!, s[o + 5]!, t);
        hit.width = w;
        hit.fx = ex / len;
        hit.fz = ez / len;
        hit.slope = Math.max(0, s[o + 4]! - s[o + 5]!) / len;
      }
    }
    return best < RIVER_REACH;
  }
}

/** Cuts a river bed and graded banks into the raw ground height. */
export function carveHeight(base: number, hit: RiverHit): number {
  const half = hit.width / 2;
  const depth = 0.45 + 0.09 * hit.width;
  if (hit.dist < half) return hit.level + 0.25 - (depth + 0.25) * (1 - (hit.dist / half) ** 2);
  const bank = clamp(6 + Math.abs(base - hit.level) * 1.15, 6, 56);
  return lerp(hit.level + 0.25, base, smoothstep(0, 1, (hit.dist - half) / bank));
}
