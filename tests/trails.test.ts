import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { edgeSlope, findBridges, findPath, linkPoints, MAX_TRAIL_SLOPE, navIndex, navPoint, smoothPath, TrailIndex, walkableRegions, type NavGrid } from '../src/world/trails';
import { buildNavGrid } from '../src/world/worldgen';
import { NAV_N } from '../src/world/types';
import { worldFor } from './helpers';

/** Random bumpy grids with walls of blocked cells. */
const grid = fc.record({ n: fc.integer({ min: 4, max: 16 }), bump: fc.double({ min: 0, max: 14, noNaN: true }), seed: fc.integer({ min: 1, max: 1e6 }) }).map(({ n, bump, seed }): NavGrid => {
  const height = new Float32Array(n * n);
  const blocked = new Uint8Array(n * n);
  let s = seed;
  const next = (): number => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < n * n; i++) {
    height[i] = next() * bump;
    blocked[i] = next() < 0.18 ? 1 : 0;
  }
  return { n, cell: 16, height, blocked, extra: new Float32Array(n * n) };
});

const adjacent = (n: number, a: number, b: number): boolean => Math.max(Math.abs((a % n) - (b % n)), Math.abs(Math.floor(a / n) - Math.floor(b / n))) === 1;

describe('trail pathfinding', () => {
  it('connects any two cells of one walkable region, step by step, under the slope limit', () => {
    fc.assert(fc.property(grid, fc.nat(), fc.nat(), (g, p, q) => {
      const { label, largest } = walkableRegions(g);
      const cells = [...label.keys()].filter((c) => label[c] === largest && largest > 0);
      if (!cells.length) return;
      const a = cells[p % cells.length]!;
      const b = cells[q % cells.length]!;
      const path = findPath(g, a, b);
      expect(path).not.toBeNull();
      expect(path![0]).toBe(a);
      expect(path![path!.length - 1]).toBe(b);
      for (let i = 1; i < path!.length; i++) {
        expect(adjacent(g.n, path![i - 1]!, path![i]!)).toBe(true);
        expect(edgeSlope(g, path![i - 1]!, path![i]!)).toBeLessThanOrEqual(MAX_TRAIL_SLOPE);
        expect(g.blocked[path![i]!]).toBe(0);
      }
    }), { numRuns: 300 });
  });
  it('returns null across regions', () => {
    fc.assert(fc.property(grid, fc.nat(), fc.nat(), (g, p, q) => {
      const { label } = walkableRegions(g);
      const a = p % label.length;
      const b = q % label.length;
      if (label[a] && label[b] && label[a] !== label[b]) expect(findPath(g, a, b)).toBeNull();
    }));
  });
  it('never revisits a cell', () => fc.assert(fc.property(grid, (g) => {
    const path = findPath(g, 0, g.n * g.n - 1);
    if (path) expect(new Set(path).size).toBe(path.length);
  })));
  it('walks straight over flat ground', () => {
    const g: NavGrid = { n: 10, cell: 16, height: new Float32Array(100), blocked: new Uint8Array(100), extra: new Float32Array(100) };
    expect(findPath(g, 0, 9)).toHaveLength(10);
    expect(findPath(g, 0, 99)).toHaveLength(10);
    expect(findPath(g, 5, 5)).toEqual([5]);
  });
  it('goes around a hill instead of over it', () => {
    const n = 21;
    const height = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) height[j * n + i] = Math.max(0, 48 - 8 * Math.hypot(i - 10, j - 10));
    const g: NavGrid = { n, cell: 16, height, blocked: new Uint8Array(n * n), extra: new Float32Array(n * n) };
    const path = findPath(g, 10 * n, 10 * n + 20)!;
    expect(Math.max(...path.map((c) => height[c]!))).toBeLessThan(30);
  });
  it('refuses blocked ends', () => {
    const g: NavGrid = { n: 4, cell: 16, height: new Float32Array(16), blocked: new Uint8Array(16).fill(1, 0, 1), extra: new Float32Array(16) };
    expect(findPath(g, 0, 5)).toBeNull();
  });
});

describe('trail network', () => {
  it('links every point into one network', () => {
    fc.assert(fc.property(fc.array(fc.record({ x: fc.double({ min: -1000, max: 1000, noNaN: true }), z: fc.double({ min: -1000, max: 1000, noNaN: true }) }), { minLength: 1, maxLength: 25 }), fc.integer({ min: 0, max: 6 }), (pts, extra) => {
      const links = linkPoints(pts, extra);
      const seen = new Set([0]);
      for (let k = 0; k < pts.length; k++) for (const [a, b] of links) if (seen.has(a) || seen.has(b)) seen.add(a).add(b);
      expect(seen.size).toBe(pts.length);
    }));
  });
  it.each([2024, 5, 91])('real world %i: all places connect and all steps are walkable', (seed) => {
    const w = worldFor(seed);
    const nav = buildNavGrid(w.data.heights, w.data.lakeGrid, w.rivers);
    const seen = new Set([w.data.startCamp]);
    for (let k = 0; k < w.data.pois.length; k++) for (const t of w.data.trails) if (seen.has(t.from) || seen.has(t.to)) seen.add(t.from).add(t.to);
    expect(seen.size).toBe(w.data.pois.length);
    for (const t of w.data.trails) {
      for (let i = 1; i < t.cells.length; i++) {
        expect(edgeSlope(nav, t.cells[i - 1]!, t.cells[i]!)).toBeLessThanOrEqual(MAX_TRAIL_SLOPE);
        expect(nav.blocked[t.cells[i]!]).toBe(0);
      }
    }
  });
  it('converts between cells and positions', () => fc.assert(fc.property(fc.integer({ min: 0, max: NAV_N * NAV_N - 1 }), (c) => void expect(navIndex(...navPoint(c))).toBe(c))));
  it('smoothing keeps the end points', () => {
    const s = smoothPath([0, 1, NAV_N + 2, 2 * NAV_N + 2]);
    expect([s[0], s[1]]).toEqual(navPoint(0));
    expect([s[s.length - 2], s[s.length - 1]]).toEqual(navPoint(2 * NAV_N + 2));
  });
  it('measures distance to the nearest trail', () => {
    const idx = new TrailIndex([Float32Array.from([0, 0, 100, 0])]);
    expect(idx.distance(50, 5)).toBeCloseTo(5, 5);
    expect(idx.distance(500, 500)).toBe(14);
  });
  it('bridges a river the trail crosses, once', () => {
    const river = { pts: Float32Array.from([0, -20, 5, 4, 0, 0, 20, 4, 4, 0]) };
    const trail = Float32Array.from([-20, 0, 20, 0]);
    const b = findBridges([trail, trail], [river]);
    expect(b).toHaveLength(1);
    expect(b[0]!.length).toBeGreaterThan(4);
    expect(b[0]!.y).toBeGreaterThan(5);
  });
});
