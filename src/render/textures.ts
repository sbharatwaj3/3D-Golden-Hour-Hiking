import * as THREE from 'three';
import { GRID_N, type WorldData } from '../world/types';
import { makeRng } from '../world/rng';

/** Smooth tileable value-noise fractal: R low detail, G high detail, BA the slope of G. */
export function makeNoiseTexture(size = 256): THREE.DataTexture {
  const layer = (cells: number, seed: number): ((x: number, y: number) => number) => {
    const rng = makeRng(seed);
    const g = Float32Array.from({ length: cells * cells }, rng);
    return (x, y) => {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const i = Math.floor(fx);
      const j = Math.floor(fy);
      const s = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
      const u = s(fx - i);
      const v = s(fy - j);
      const at = (a: number, b: number): number => g[(((b % cells) + cells) % cells) * cells + (((a % cells) + cells) % cells)]!;
      return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
    };
  };
  const low = [4, 8, 16, 32, 64].map((c, i) => layer(c, 11 + i));
  const high = [16, 32, 64, 128].map((c, i) => layer(c, 51 + i));
  const sum = (ls: ((x: number, y: number) => number)[], x: number, y: number, gain: number): number => {
    let a = 1;
    let n = 0;
    let t = 0;
    for (const l of ls) {
      t += a * l(x, y);
      n += a;
      a *= gain;
    }
    return t / n;
  };
  const r = new Float32Array(size * size);
  const g = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      r[y * size + x] = sum(low, x, y, 0.55);
      g[y * size + x] = sum(high, x, y, 0.6);
    }
  }
  const data = new Uint8Array(size * size * 4);
  const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const gx = g[y * size + ((x + 1) % size)]! - g[y * size + ((x + size - 1) % size)]!;
      const gy = g[((y + 1) % size) * size + x]! - g[((y + size - 1) % size) * size + x]!;
      data[i * 4] = byte(r[i]!);
      data[i * 4 + 1] = byte(g[i]!);
      data[i * 4 + 2] = byte(0.5 + gx * 2);
      data[i * 4 + 3] = byte(0.5 + gy * 2);
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** R: terrain height, G: height of the nearby valley floor (where fog gathers). */
export function makeHeightTexture(data: WorldData): THREE.DataTexture {
  const n = GRID_N;
  // Valley floor: lowest ground within about 160 m, then blurred. Separable passes keep it quick.
  let a = Float32Array.from(data.heights, (h) => Math.max(0, h));
  const pass = (src: Float32Array, step: number, f: (s: Float32Array, c: number, lo: number, hi: number) => number): Float32Array => {
    const out = new Float32Array(src.length);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const c = j * n + i;
        const p = step === 1 ? i : j;
        out[c] = f(src, c, Math.max(-p, -20), Math.min(n - 1 - p, 20));
      }
    }
    return out;
  };
  const low = (step: number) => (s: Float32Array, c: number, lo: number, hi: number): number => {
    let m = Infinity;
    for (let k = lo; k <= hi; k += 2) m = Math.min(m, s[c + k * step]!);
    return m;
  };
  const blur = (step: number) => (s: Float32Array, c: number, lo: number, hi: number): number => {
    let t = 0;
    let w = 0;
    for (let k = lo; k <= hi; k += 2) {
      t += s[c + k * step]!;
      w++;
    }
    return t / w;
  };
  a = pass(pass(a, 1, low(1)), n, low(n)) as Float32Array<ArrayBuffer>;
  a = pass(pass(a, 1, blur(1)), n, blur(n)) as Float32Array<ArrayBuffer>;
  const rg = new Float32Array(n * n * 2);
  for (let i = 0; i < n * n; i++) {
    rg[i * 2] = data.heights[i]!;
    rg[i * 2 + 1] = a[i]!;
  }
  const t = new THREE.DataTexture(rg, n, n, THREE.RGFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
