import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { breach, carveFalls, carveHeight, computeFlow, findLakes, RiverIndex } from '../src/world/water';

const terrain = fc.record({ n: fc.integer({ min: 5, max: 24 }), seed: fc.integer({ min: 1, max: 1e6 }) }).map(({ n, seed }) => {
  let s = seed;
  const h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = ((s = (s * 48271) % 2147483647) / 2147483647) * 20 - 2;
  return { n, h };
});

describe('flow model', () => {
  it('drains every cell to an outlet without loops', () => fc.assert(fc.property(terrain, ({ n, h }) => {
    const f = computeFlow(h, new Float32Array(n * n).fill(1), n);
    for (let c = 0; c < n * n; c++) {
      let p = c;
      let steps = 0;
      while (f.parent[p]! >= 0 && steps++ <= n * n) p = f.parent[p]!;
      expect(steps).toBeLessThanOrEqual(n * n);
    }
  })));
  it('conserves rain', () => fc.assert(fc.property(terrain, ({ n, h }) => {
    const f = computeFlow(h, new Float32Array(n * n).fill(1), n);
    let out = 0;
    for (let c = 0; c < n * n; c++) if (f.parent[c]! < 0) out += f.acc[c]!;
    expect(out).toBeCloseTo(n * n, 1);
  })));
  it('filled ground is never lower than the ground and never dips along the way out', () => fc.assert(fc.property(terrain, ({ n, h }) => {
    const f = computeFlow(h, new Float32Array(n * n).fill(1), n);
    for (let c = 0; c < n * n; c++) {
      expect(f.filled[c]!).toBeGreaterThanOrEqual(h[c]!);
      if (f.parent[c]! >= 0) expect(f.filled[c]!).toBeGreaterThanOrEqual(f.filled[f.parent[c]!]!);
    }
  })));
  it('breaching removes every uphill step outside lakes', () => fc.assert(fc.property(terrain, ({ n, h }) => {
    const f = computeFlow(h, new Float32Array(n * n).fill(1), n);
    const s = breach(h, f, new Int16Array(n * n));
    for (let c = 0; c < n * n; c++) if (f.parent[c]! >= 0) expect(s[f.parent[c]!]!).toBeLessThanOrEqual(s[c]!);
  })));
  it('finds a bowl as one lake', () => {
    const n = 20;
    const h = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = 30 - Math.max(0, 6 - Math.hypot(i - 10, j - 10));
    const f = computeFlow(h, new Float32Array(n * n).fill(1), n);
    const { lakes, grid } = findLakes(h, f.filled, n);
    expect(lakes).toHaveLength(1);
    expect(lakes[0]!.level).toBeCloseTo(30, 1);
    expect(grid[10 * n + 10]).toBe(1);
  });
});

describe('river carving', () => {
  const river = { pts: Float32Array.from([0, 0, 10, 6, 0, 100, 0, 8, 6, 0]) };
  const idx = new RiverIndex([river]);
  it('knows distance, level and direction', () => {
    expect(idx.query(50, 10)).toBe(true);
    expect(idx.hit.dist).toBeCloseTo(10, 4);
    expect(idx.hit.level).toBeCloseTo(9, 4);
    expect(idx.hit.fx).toBeCloseTo(1, 5);
  });
  it('ignores far points', () => expect(idx.query(50, 900)).toBe(false));
  it('digs a bed under the surface', () => {
    idx.query(50, 0);
    expect(carveHeight(20, idx.hit)).toBeLessThan(8.6);
  });
  it('meets the natural ground at the edge of its banks', () => {
    idx.query(50, 61);
    expect(carveHeight(12, idx.hit)).toBeCloseTo(12, 3);
  });
  it('has no step at the water edge', () => {
    idx.query(50, 2.999);
    const a = carveHeight(12, idx.hit);
    idx.query(50, 3.001);
    expect(Math.abs(a - carveHeight(12, idx.hit))).toBeLessThan(0.02);
  });
  it('gathers a steep run into a waterfall', () => {
    const pts: number[] = [];
    for (let i = 0; i < 20; i++) pts.push(i * 4, 0, i < 8 ? 40 : i < 12 ? 40 - (i - 7) * 4 : 24, 4, 0);
    const { falls, river: r } = carveFalls({ pts: Float32Array.from(pts) });
    expect(falls).toHaveLength(1);
    expect(falls[0]!.top - falls[0]!.bottom).toBeGreaterThan(10);
    for (let i = 5; i < r.pts.length; i += 5) expect(r.pts[i + 2]!).toBeLessThanOrEqual(r.pts[i - 3]! + 1e-4);
  });
  it('leaves gentle rivers alone', () => expect(carveFalls(river).falls).toHaveLength(0));
});
