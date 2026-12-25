import { makeRng } from './rng';

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const GX = new Float64Array([1, -1, 1, -1, 1, -1, 0, 0, 0.7071, -0.7071, 0.7071, -0.7071, 1, -1, 0, 0]);
const GY = new Float64Array([0.5, 0.5, -0.5, -0.5, 0, 0, 1, -1, 0.7071, 0.7071, -0.7071, -0.7071, 0, 0, 1, -1]);

/** Seeded 2D simplex noise with fractal helpers. Output of `noise` stays inside [-1, 1]. */
export class Simplex {
  private readonly perm = new Uint8Array(512);

  constructor(seed: number) {
    const rng = makeRng(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = p[i]!;
      p[i] = p[j]!;
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255]!;
  }

  noise(x: number, y: number): number {
    const perm = this.perm;
    const s = (x + y) * F2;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const t = (i + j) * G2;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = 1 - i1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let q = 0.5 - x0 * x0 - y0 * y0;
    if (q > 0) {
      const g = perm[ii + perm[jj]!]! & 15;
      q *= q;
      n += q * q * (GX[g]! * x0 + GY[g]! * y0);
    }
    q = 0.5 - x1 * x1 - y1 * y1;
    if (q > 0) {
      const g = perm[ii + i1 + perm[jj + j1]!]! & 15;
      q *= q;
      n += q * q * (GX[g]! * x1 + GY[g]! * y1);
    }
    q = 0.5 - x2 * x2 - y2 * y2;
    if (q > 0) {
      const g = perm[ii + 1 + perm[jj + 1]!]! & 15;
      q *= q;
      n += q * q * (GX[g]! * x2 + GY[g]! * y2);
    }
    const v = 70 * n;
    return v < -1 ? -1 : v > 1 ? 1 : v;
  }

  /** Fractal Brownian motion, normalised to [-1, 1]. */
  fbm(x: number, y: number, octaves: number, gain = 0.5, lacunarity = 2.03): number {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.noise(x, y);
      norm += amp;
      amp *= gain;
      x = x * lacunarity + 17.3;
      y = y * lacunarity - 9.1;
    }
    return sum / norm;
  }

  /** Ridged multifractal in [0, 1]; sharp crests near 1. */
  ridged(x: number, y: number, octaves: number, gain = 0.5, lacunarity = 2.07): number {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    let weight = 1;
    for (let o = 0; o < octaves; o++) {
      let r = 1 - Math.abs(this.noise(x, y));
      r *= r;
      sum += amp * r * weight;
      norm += amp;
      weight = r < 0.15 ? 0.15 : r;
      amp *= gain;
      x = x * lacunarity - 31.7;
      y = y * lacunarity + 11.9;
    }
    return sum / norm;
  }
}
