import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Simplex } from '../src/world/noise';
import { hashInts, makeRng, seedFromString } from '../src/world/rng';
import { clamp, clamp01, lerp, mod, smoothstep } from '../src/world/math';
import { MinHeap } from '../src/world/heap';
import { randomSeedText } from '../src/world/names';

const coord = fc.double({ min: -1e4, max: 1e4, noNaN: true });
const seed = fc.integer({ min: 0, max: 0xffffffff });

describe('seeded randomness', () => {
  it('gives the same stream for the same seed', () => {
    fc.assert(fc.property(seed, (s) => {
      const a = makeRng(s);
      const b = makeRng(s);
      for (let i = 0; i < 20; i++) expect(a()).toBe(b());
    }));
  });
  it('stays in [0, 1)', () => {
    fc.assert(fc.property(seed, (s) => {
      const v = makeRng(s)();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }));
  });
  it('is roughly uniform', () => {
    const r = makeRng(5);
    let sum = 0;
    for (let i = 0; i < 20000; i++) sum += r();
    expect(sum / 20000).toBeCloseTo(0.5, 1);
  });
  it('reads seed text without caring about case or outer spaces', () => {
    fc.assert(fc.property(fc.string(), (s) => void expect(seedFromString(`  ${s.trim().toUpperCase()} `)).toBe(seedFromString(s.trim().toUpperCase().toLowerCase()))));
  });
  it('turns different seed texts into different numbers', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) seen.add(seedFromString(`seed-${i}`));
    expect(seen.size).toBe(5000);
  });
  it('hashes neighbouring cells to different values', () => {
    const seen = new Set<number>();
    for (let i = -40; i < 40; i++) for (let j = -40; j < 40; j++) seen.add(hashInts(9, i, j));
    expect(seen.size).toBeGreaterThan(6390);
  });
  it('makes friendly seed names', () => {
    expect(randomSeedText(makeRng(3))).toMatch(/^[a-z]+-[a-z]+-\d\d$/);
  });
});

describe('simplex noise', () => {
  const n = new Simplex(42);
  it('stays in [-1, 1]', () => fc.assert(fc.property(coord, coord, (x, y) => void expect(Math.abs(n.noise(x, y))).toBeLessThanOrEqual(1))));
  it('fbm stays in [-1, 1]', () => fc.assert(fc.property(coord, coord, fc.integer({ min: 1, max: 8 }), (x, y, o) => void expect(Math.abs(n.fbm(x, y, o))).toBeLessThanOrEqual(1))));
  it('ridged noise stays in [0, 1]', () => fc.assert(fc.property(coord, coord, fc.integer({ min: 1, max: 8 }), (x, y, o) => {
    const v = n.ridged(x, y, o);
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThanOrEqual(1);
  })));
  it('is deterministic per seed', () => fc.assert(fc.property(seed, coord, coord, (s, x, y) => void expect(new Simplex(s).noise(x, y)).toBe(new Simplex(s).noise(x, y)))));
  it('is continuous', () => fc.assert(fc.property(coord, coord, (x, y) => void expect(Math.abs(n.noise(x, y) - n.noise(x + 1e-4, y))).toBeLessThan(0.01))));
  it('differs between seeds', () => {
    const a = new Simplex(1);
    const b = new Simplex(2);
    let same = 0;
    for (let i = 0; i < 200; i++) if (a.noise(i * 0.37, i * 0.21) === b.noise(i * 0.37, i * 0.21)) same++;
    expect(same).toBeLessThan(10);
  });
  it('is not flat', () => {
    let lo = 1;
    let hi = -1;
    for (let i = 0; i < 5000; i++) {
      const v = n.noise(i * 0.173, i * 0.091);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    expect(hi).toBeGreaterThan(0.7);
    expect(lo).toBeLessThan(-0.7);
  });
});

describe('math helpers', () => {
  it('clamps', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp01(-2)).toBe(0);
  });
  it('lerps between ends', () => expect(lerp(2, 4, 0.5)).toBe(3));
  it('smoothstep works in both directions', () => {
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(10, 0, 12)).toBe(0);
    expect(smoothstep(10, 0, -1)).toBe(1);
  });
  it('mod is never negative', () => fc.assert(fc.property(fc.integer(), fc.integer({ min: 1, max: 1000 }), (a, m) => {
    expect(mod(a, m)).toBeGreaterThanOrEqual(0);
    expect(mod(a, m)).toBeLessThan(m);
  })));
  it('heap pops in sorted order', () => fc.assert(fc.property(fc.array(fc.double({ noNaN: true, min: -1e6, max: 1e6 }), { maxLength: 300 }), (keys) => {
    const h = new MinHeap(4);
    keys.forEach((k, i) => h.push(k, i));
    const out: number[] = [];
    while (h.size) out.push(keys[h.pop()]!);
    expect(out).toEqual([...keys].sort((a, b) => a - b));
    expect(h.pop()).toBe(-1);
  })));
});
