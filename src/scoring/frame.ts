import { ANIMAL_BASE, MASK } from './masks';

/** A finished photo plus the scoring buffer drawn from the same spot. Rows run top to bottom. */
export interface PhotoFrame {
  width: number;
  height: number;
  rgba: Uint8Array | Uint8ClampedArray;
  /** Per pixel: what it is, how much trail, and distance in two bytes. */
  mask: Uint8Array | Uint8ClampedArray;
  maskWidth: number;
  maskHeight: number;
}

/** Decodes the distance (metres) stored in the last two channels of the scoring buffer. */
export const decodeDistance = (hi: number, lo: number): number => 2 ** (((hi + lo / 255) / 255) * 14) - 1;
export function encodeDistance(m: number): [number, number] {
  const d = Math.min(0.99998, Math.log2(1 + Math.max(0, m)) / 14) * 255;
  return [Math.floor(d), Math.round((d % 1) * 255)];
}

export interface Region {
  /** Share of the frame, 0 to 1. */
  area: number;
  /** Centre, 0 to 1 from the top left. */
  cx: number;
  cy: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Median-like distance in metres (mean of log distance). */
  distance: number;
}

export interface MaskSummary {
  /** Regions by id: sky, ground, water, animals and so on. */
  regions: Map<number, Region>;
  /** Mean height of the skyline, 0 top to 1 bottom; null when there is no skyline. */
  skyline: number | null;
  /** For each row, centre and width (0 to 1) of trail or river, or null. */
  lines: ({ x: number; w: number } | null)[];
  /** Share of the land in each distance band: under 8 m, to 80 m, beyond. */
  depthLayers: [number, number, number];
}

const LOG_STEP = (14 * Math.LN2) / 255;
const LOG_NEAR = Math.log(1 + 8);
const LOG_MID = Math.log(1 + 80);

export function summariseMask(mask: Uint8Array | Uint8ClampedArray, w: number, h: number): MaskSummary {
  interface Sum { n: number; x: number; y: number; l: number; r: number; t: number; b: number; d: number }
  const sums = new Array<Sum | undefined>(256);
  const lines: ({ x: number; w: number } | null)[] = [];
  const layers: [number, number, number] = [0, 0, 0];
  let land = 0;
  const skyBottom = new Int32Array(w).fill(-1);
  const open = new Uint8Array(w).fill(1);
  for (let y = 0; y < h; y++) {
    let ln = 0;
    let lx = 0;
    let lo = w;
    let hi = -1;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const id = mask[o]!;
      if (id === MASK.none) continue;
      const s = (sums[id] ??= { n: 0, x: 0, y: 0, l: x, r: x, t: y, b: y, d: 0 });
      // The buffer stores distance on a log scale, so logs and comparisons need no conversion.
      const log = (mask[o + 2]! + mask[o + 3]! / 255) * LOG_STEP;
      s.n++;
      s.x += x;
      s.y += y;
      s.d += log;
      if (x < s.l) s.l = x;
      if (x > s.r) s.r = x;
      if (y > s.b) s.b = y;
      if (id === MASK.sky) {
        if (open[x]) skyBottom[x] = y;
      } else {
        open[x] = 0;
        land++;
        layers[log < LOG_NEAR ? 0 : log < LOG_MID ? 1 : 2]++;
      }
      if (mask[o + 1]! > 100 || id === MASK.water) {
        ln++;
        lx += x;
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
    }
    const span = (hi - lo + 1) / w;
    // A line is a band that stays in one piece; a lake that fills the row leads nowhere.
    lines.push(ln >= Math.max(1, w * 0.004) && span < 0.5 && ln / w > span * 0.45 ? { x: lx / ln / w, w: span } : null);
  }
  const regions = new Map<number, Region>();
  const total = w * h;
  sums.forEach((s, id) => {
    if (s) regions.set(id, { area: s.n / total, cx: (s.x / s.n + 0.5) / w, cy: (s.y / s.n + 0.5) / h, left: s.l / w, right: (s.r + 1) / w, top: s.t / h, bottom: (s.b + 1) / h, distance: Math.exp(s.d / s.n) - 1 });
  });
  let sky = 0;
  let cols = 0;
  for (let x = 0; x < w; x++) {
    if (skyBottom[x]! >= 0 && skyBottom[x]! < h - 1) {
      sky += (skyBottom[x]! + 1) / h;
      cols++;
    }
  }
  return { regions, skyline: cols > w * 0.35 ? sky / cols : null, lines, depthLayers: land ? (layers.map((v) => v / land) as [number, number, number]) : [0, 0, 0] };
}

export interface ToneSummary {
  mean: number;
  /** Luma values below which 5, 50 and 95 percent of the pixels lie, 0 to 1. */
  p5: number;
  p50: number;
  p95: number;
  highlights: number;
  shadows: number;
  /** Mean colour strength, 0 to 1. */
  colour: number;
  /** Mean of red minus blue, -1 cool to 1 warm. */
  warmth: number;
  /** Centre of visual weight, 0 to 1 from the top left. */
  weightX: number;
  weightY: number;
}

export function summariseTones(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): ToneSummary {
  const hist = new Uint32Array(256);
  let hi = 0;
  let lo = 0;
  let colour = 0;
  let warmth = 0;
  let mean = 0;
  const n = w * h;
  const GX = 24;
  const GY = 16;
  const grid = new Float64Array(GX * GY);
  const cells = new Uint32Array(GX * GY);
  for (let y = 0; y < h; y++) {
    const gy = Math.floor((y * GY) / h) * GX;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const r = rgba[o]!;
      const g = rgba[o + 1]!;
      const b = rgba[o + 2]!;
      const l = (r * 54 + g * 183 + b * 19) >> 8;
      hist[l]!++;
      mean += l;
      const max = r > g ? (r > b ? r : b) : g > b ? g : b;
      const min = r < g ? (r < b ? r : b) : g < b ? g : b;
      if (max >= 253) hi++;
      if (max <= 5) lo++;
      colour += max ? (max - min) / max : 0;
      warmth += r - b;
      const c = gy + Math.floor((x * GX) / w);
      grid[c]! += l;
      cells[c]!++;
    }
  }
  mean /= n;
  const at = (q: number): number => {
    let c = 0;
    for (let i = 0; i < 256; i++) {
      c += hist[i]!;
      if (c >= n * q) return i / 255;
    }
    return 1;
  };
  // Visual weight: whatever differs from the average pulls the eye.
  let sum = 0;
  let sx = 0;
  let sy = 0;
  for (let j = 0; j < GY; j++) {
    for (let i = 0; i < GX; i++) {
      const c = j * GX + i;
      const v = Math.abs(grid[c]! / Math.max(1, cells[c]!) - mean);
      sum += v;
      sx += v * (i + 0.5);
      sy += v * (j + 0.5);
    }
  }
  return { mean: mean / 255, p5: at(0.05), p50: at(0.5), p95: at(0.95), highlights: hi / n, shadows: lo / n, colour: colour / n, warmth: warmth / n / 255, weightX: sum > 1e-9 ? sx / sum / GX : 0.5, weightY: sum > 1e-9 ? sy / sum / GY : 0.5 };
}

export const isAnimal = (id: number): boolean => id >= ANIMAL_BASE;
