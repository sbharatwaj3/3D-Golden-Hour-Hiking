import { clamp, clamp01, lerp, smoothstep } from './math';
import type { Climate } from './biomes';
import { Simplex } from './noise';
import { hashInts, makeRng } from './rng';
import { HALF } from './types';

interface Bowl {
  x: number;
  z: number;
  r: number;
  depth: number;
  level: number;
}

/** Terrace a height into flat steps with steep risers, the look of layered canyon rock. */
export function terrace(h: number, step: number, sharp: number): number {
  const k = h / step;
  const f = Math.floor(k);
  return (f + smoothstep(sharp, 1, k - f)) * step;
}

/**
 * The land before water touches it: a pure function of seed and position, defined everywhere.
 *
 * The layout uses a rotated frame. `u` runs from the sea (-1) to the mountains (+1) and `v` from
 * wetland (-1) to desert (+1), both bent by noise, so every seed holds all six biomes.
 */
export class TerrainField {
  private readonly cos: number;
  private readonly sin: number;
  private readonly a: Simplex;
  private readonly b: Simplex;
  private readonly bowls: Bowl[] = [];
  private uu = 0;
  private vv = 0;

  constructor(readonly seed: number) {
    const rng = makeRng(hashInts(seed, 77));
    const angle = rng() * Math.PI * 2;
    this.cos = Math.cos(angle);
    this.sin = Math.sin(angle);
    this.a = new Simplex(hashInts(seed, 1));
    this.b = new Simplex(hashInts(seed, 2));
    const spots: [number, number, number, number][] = [
      [-0.08, 0.0, 120, 7],
      [0.28, -0.3, 95, 8],
      [0.58, 0.08, 70, 9],
    ];
    const bowls: Bowl[] = [];
    for (const [u0, v0, r0, depth] of spots) {
      const u = u0 + (rng() - 0.5) * 0.16;
      const v = v0 + (rng() - 0.5) * 0.2;
      const x = (u * this.cos - v * this.sin) * HALF;
      const z = (u * this.sin + v * this.cos) * HALF;
      bowls.push({ x, z, r: r0 * (0.8 + rng() * 0.5), depth, level: 0 });
    }
    for (const w of bowls) w.level = this.base(w.x, w.z);
    this.bowls = bowls;
  }

  /** Computes the warped layout coordinates for a point. */
  private frame(x: number, z: number): void {
    const n = this.a;
    const wu = n.fbm(x / 1500, z / 1500, 3) * 0.13;
    const wv = n.fbm(x / 1700 + 40, z / 1700 - 40, 3) * 0.17;
    this.uu = (x * this.cos + z * this.sin) / HALF + wu;
    this.vv = (-x * this.sin + z * this.cos) / HALF + wv;
  }

  private canyonFactor(): number {
    return smoothstep(0.26, 0.46, this.vv) * smoothstep(0.5, 0.25, this.uu) * smoothstep(-0.6, -0.48, this.uu);
  }

  private wetFactor(): number {
    return smoothstep(0.28, 0.48, -this.vv) * smoothstep(0.12, -0.12, this.uu) * smoothstep(-0.7, -0.6, this.uu);
  }

  /** Height in metres above sea level, before rivers and lakes are carved. */
  base(x: number, z: number): number {
    this.frame(x, z);
    const u = this.uu;
    const v = this.vv;
    const a = this.a;
    const b = this.b;
    const canyon = this.canyonFactor();
    const wet = this.wetFactor();

    const shore = smoothstep(-0.612, -0.585, u);
    const hills = b.fbm(x / 430, z / 430, 4);
    let h: number;
    if (u < -0.66) {
      h = -3 - 55 * smoothstep(-0.66, -0.98, u) + hills * 3 * smoothstep(-0.66, -0.75, u);
    } else {
      const cliff = lerp(lerp(4, 46, smoothstep(-0.45, 0.35, a.noise(x / 620 + 9, z / 620))), 5, wet);
      const mount = smoothstep(0.12, 0.9, u);
      h = cliff + 62 * smoothstep(-0.56, 0.3, u) + hills * (15 + 30 * mount);
      if (mount > 0) {
        // Rounding off the highest crests turns needle peaks into broad summits.
        const crest = b.ridged(x / 980 + 3, z / 980, 6, 0.54);
        const ridge = crest * (1.32 - 0.5 * crest);
        h += mount * (110 + 560 * ridge * (0.55 + 0.45 * mount));
      }
      if (canyon > 0) {
        const plateau = 105 + 60 * b.fbm(x / 700 - 8, z / 700, 3) + 60 * smoothstep(-0.3, 0.4, u);
        const gorge = Math.abs(a.fbm(x / 620, z / 620 + 70, 3, 0.45));
        const cut = smoothstep(0.02, 0.3, gorge);
        const mesa = 30 + (plateau - 30) * (0.12 + 0.88 * cut);
        const stepped = terrace(mesa + b.noise(x / 90, z / 90) * 3, 21, 0.62);
        h = lerp(h, stepped, canyon);
      }
      if (wet > 0) h = lerp(h, 9.5 + 2.9 * b.fbm(x / 105, z / 105 + 5, 3), wet);
      const rim = smoothstep(0.86, 1.2, Math.abs(v));
      if (rim > 0) h += rim * (90 + 90 * b.ridged(x / 500, z / 500 + 13, 3));
      if (shore < 1) h = lerp(-3, h, shore);
    }

    for (const w of this.bowls) {
      const dx = x - w.x;
      const dz = z - w.z;
      const reach = w.r * 2.6;
      const d2 = dx * dx + dz * dz;
      if (d2 > reach * reach) continue;
      const r = w.r * (1 + 0.28 * a.noise(x / 85, z / 85));
      const d = Math.sqrt(d2);
      const floor = d < r ? w.level - w.depth * (1 - (d / r) ** 2) : w.level + Math.min(3, (d - r) * 0.06);
      h = lerp(floor, h, smoothstep(r * 1.05, reach, d));
    }

    // Small bumps, rougher in the mountains and calmer in the wetland and on the seabed.
    const rough = (0.7 + 3.4 * smoothstep(0.3, 0.9, u)) * (1 - 0.8 * wet) * (0.35 + 0.65 * shore);
    h += rough * (1.5 * b.fbm(x / 58, z / 58, 2) + 0.35 * a.noise(x / 13, z / 13));
    return h;
  }

  /** Climate at a point whose final height is already known. */
  climate(x: number, z: number, height: number): Climate {
    this.frame(x, z);
    const patch = this.a.fbm(x / 640 - 20, z / 640 + 31, 3);
    const v = this.vv;
    const temperature = 14.5 + 11 * smoothstep(0.05, 0.5, v) - 2 * smoothstep(0, 0.6, -v) + patch * 1.5 - Math.max(0, height) * 0.026;
    const moisture = clamp01(0.5 - 0.62 * clamp(v, -0.8, 0.8) + 0.2 * patch);
    const coast = smoothstep(-0.44, -0.54, this.uu) * smoothstep(120, 60, height);
    return { height, moisture, temperature, coast };
  }
}
