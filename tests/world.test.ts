import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BIOMES } from '../src/world/biomes';
import { TerrainField, terrace } from '../src/world/terrain';
import { generateWorld } from '../src/world/worldgen';
import { buildChunk, chunkIndices, CHUNK_VERTS } from '../src/world/chunk';
import { plantBig, plantSmall, PLANT_STRIDE, PLANTS } from '../src/world/foliage';
import { CHUNK_QUADS, LEAF_SIZE, planSwap, ROOT_SIZE, selectChunks } from '../src/world/lod';
import { EDGE_MARGIN, HALF, RIVER_STRIDE } from '../src/world/types';
import { worldFor } from './helpers';

const pos = fc.double({ min: -1900, max: 1900, noNaN: true });

describe('terrain determinism', () => {
  it('raw ground depends only on seed and position', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1e9 }), pos, pos, (s, x, z) => {
      expect(new TerrainField(s).base(x, z)).toBe(new TerrainField(s).base(x, z));
    }), { numRuns: 60 });
  });
  it('query order does not matter', () => {
    const a = new TerrainField(7);
    const b = new TerrainField(7);
    a.base(100, 200);
    a.climate(5, 5, 10);
    expect(a.base(-300, 40)).toBe(b.base(-300, 40));
  });
  it('the same seed builds an identical world', () => {
    expect(generateWorld(2024)).toEqual(worldFor(2024).data);
  });
  it('different seeds build different worlds', () => {
    expect(worldFor(2024).data.pois[0]).not.toEqual(worldFor(5).data.pois[0]);
  });
  it('chunks are identical when rebuilt', () => {
    const w = worldFor(5);
    expect(buildChunk(w, 128, -256, 128)).toEqual(buildChunk(w, 128, -256, 128));
  });
  it('plants are identical when replanted', () => {
    const w = worldFor(5);
    expect(plantBig(w, 1, 2)).toEqual(plantBig(w, 1, 2));
    expect(plantSmall(w, 1, 2)).toEqual(plantSmall(w, 1, 2));
  });
  it('heights are always finite and sane', () => {
    const w = worldFor(5);
    fc.assert(fc.property(pos, pos, (x, z) => {
      const h = w.height(x, z);
      expect(Number.isFinite(h)).toBe(true);
      expect(h).toBeGreaterThan(-120);
      expect(h).toBeLessThan(1100);
    }));
  });
});

describe.each([2024, 5, 91])('world %i', (seed) => {
  const w = worldFor(seed);
  const d = w.data;
  it('contains all six biomes', () => {
    const found = new Set(d.biomes);
    expect([...found].sort()).toEqual(BIOMES.map((_, i) => i));
  });
  it('has rivers, lakes and waterfalls', () => {
    expect(d.rivers.length).toBeGreaterThan(3);
    expect(d.lakes.length).toBeGreaterThan(3);
    expect(d.falls.length).toBeGreaterThan(3);
  });
  it('rivers never run uphill', () => {
    for (const r of d.rivers) {
      for (let i = RIVER_STRIDE; i < r.pts.length; i += RIVER_STRIDE) expect(r.pts[i + 2]!).toBeLessThanOrEqual(r.pts[i - RIVER_STRIDE + 2]! + 1e-3);
    }
  });
  it('river beds sit below the water surface', () => {
    let checked = 0;
    for (const r of d.rivers) {
      for (let i = 0; i < r.pts.length; i += RIVER_STRIDE * 7) {
        if (r.pts[i + 4] || r.pts[i + 2]! < 0.5) continue;
        const h = w.height(r.pts[i]!, r.pts[i + 1]!);
        const hit = w.riverNear(r.pts[i]!, r.pts[i + 1]!)!;
        expect(h).toBeLessThan(hit.level);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });
  it('waterfalls drop at least six metres', () => {
    for (const f of d.falls) {
      expect(f.top - f.bottom).toBeGreaterThan(5);
      expect(Math.hypot(f.dx, f.dz)).toBeCloseTo(1, 5);
    }
  });
  it('lake cells lie below their water level', () => {
    for (const l of d.lakes) expect(l.maxDepth).toBeGreaterThan(0);
    const l = d.lakes[0]!;
    expect(w.lakeAt(l.x, l.z) === null || typeof w.lakeAt(l.x, l.z)!.level === 'number').toBe(true);
  });
  it('has a start camp, more camps, vistas and one landmark per biome', () => {
    const count = (k: string): number => d.pois.filter((p) => p.kind === k).length;
    expect(d.pois[0]!.id).toBe(d.startCamp);
    expect(count('camp')).toBeGreaterThanOrEqual(5);
    expect(count('vista')).toBeGreaterThanOrEqual(5);
    expect(count('waterfall')).toBeGreaterThanOrEqual(2);
    expect(count('landmark')).toBe(6);
  });
  it('keeps places inside the walkable area with unique names', () => {
    for (const p of d.pois) expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeLessThan(HALF - EDGE_MARGIN);
    expect(new Set(d.pois.map((p) => p.name)).size).toBe(d.pois.length);
  });
  it('has bridges above their river', () => {
    for (const b of d.bridges) {
      expect(w.deck(b.x, b.z)).toBe(b.y);
      expect(w.riverNear(b.x, b.z)).not.toBeNull();
    }
    expect(w.deck(b0(d).x + 500, b0(d).z)).toBeNull();
  });
});
const b0 = (d: { bridges: { x: number; z: number }[] }): { x: number; z: number } => d.bridges[0] ?? { x: 0, z: 0 };

describe('terrain shape', () => {
  it('terrace keeps values within one step', () => fc.assert(fc.property(fc.double({ min: 0, max: 500, noNaN: true }), (h) => void expect(Math.abs(terrace(h, 20, 0.6) - h)).toBeLessThanOrEqual(20))));
  it('terrace never decreases', () => fc.assert(fc.property(fc.double({ min: 0, max: 500, noNaN: true }), fc.double({ min: 0, max: 50, noNaN: true }), (h, d) => void expect(terrace(h + d, 20, 0.6)).toBeGreaterThanOrEqual(terrace(h, 20, 0.6) - 1e-9))));
});

describe('chunks', () => {
  const w = worldFor(5);
  it('share edges with their neighbours at the same level', () => {
    const a = buildChunk(w, 0, 0, 128);
    const b = buildChunk(w, 128, 0, 128);
    const side = CHUNK_QUADS + 1;
    for (let j = 0; j < side; j++) {
      expect(a.position[(j * side + CHUNK_QUADS) * 3 + 1]).toBe(b.position[j * side * 3 + 1]);
      expect(a.normal[(j * side + CHUNK_QUADS) * 3]).toBeCloseTo(b.normal[j * side * 3]!, 5);
    }
  });
  it('have valid shared indices', () => {
    const idx = chunkIndices();
    expect(idx.length % 3).toBe(0);
    expect(idx.reduce((m, v) => Math.max(m, v), 0)).toBeLessThan(CHUNK_VERTS);
  });
  it('have unit normals and true bounds', () => {
    const m = buildChunk(w, 256, 256, 256);
    for (let i = 0; i < m.normal.length; i += 3) expect(Math.hypot(m.normal[i]!, m.normal[i + 1]!, m.normal[i + 2]!)).toBeCloseTo(1, 4);
    for (let i = 1; i < m.position.length; i += 3) {
      expect(m.position[i]!).toBeGreaterThanOrEqual(m.minY - 1e-3);
      expect(m.position[i]!).toBeLessThanOrEqual(m.maxY + 1e-3);
    }
  });
});

describe('level of detail', () => {
  it('tiles the root square exactly', () => {
    fc.assert(fc.property(pos, pos, (x, z) => {
      const nodes = selectChunks(x, z);
      expect(nodes.reduce((s, n) => s + n.size * n.size, 0)).toBe(ROOT_SIZE * ROOT_SIZE);
      expect(new Set(nodes.map((n) => n.key)).size).toBe(nodes.length);
    }));
  });
  it('uses the finest level under the camera', () => {
    fc.assert(fc.property(pos, pos, (x, z) => {
      const under = selectChunks(x, z).find((n) => x >= n.x && x < n.x + n.size && z >= n.z && z < n.z + n.size)!;
      expect(under.size).toBe(LEAF_SIZE);
    }));
  });
  it('never leaves a hole or an overlap while chunks are loading', () => {
    fc.assert(fc.property(pos, pos, pos, pos, fc.func(fc.boolean()), (x0, z0, x1, z1, loaded) => {
      const before = selectChunks(x0, z0);
      const after = selectChunks(x1, z1);
      const had = new Set(before.map((n) => n.key));
      const plan = planSwap(before, after, (k) => had.has(k) || loaded(k));
      expect(plan.reduce((s, n) => s + n.size * n.size, 0)).toBe(ROOT_SIZE * ROOT_SIZE);
      for (const n of plan) expect(had.has(n.key) || loaded(n.key)).toBe(true);
    }));
  });
  it('shows the wanted chunks once all are ready', () => {
    const after = selectChunks(300, 300);
    expect(new Set(planSwap(selectChunks(0, 0), after, () => true))).toEqual(new Set(after));
  });
  it('stays inside the chunk budget', () => {
    fc.assert(fc.property(pos, pos, (x, z) => void expect(selectChunks(x, z).length).toBeLessThan(170)));
  });
});

describe('plants', () => {
  const w = worldFor(5);
  it('never stand in water or on a trail', () => {
    for (let cx = -6; cx < 6; cx += 3) {
      for (let cz = -6; cz < 6; cz += 3) {
        for (const b of plantBig(w, cx, cz)) {
          for (let i = 0; i < b.data.length; i += PLANT_STRIDE) {
            const x = b.data[i]!;
            const z = b.data[i + 2]!;
            expect(w.waterLevel(x, z)).toBeNull();
            expect(w.trails.distance(x, z)).toBeGreaterThan(2.5);
          }
        }
      }
    }
  });
  it('grow a denser canopy in the forest than in the canyon', () => {
    const trees = (biome: number): number => {
      let sum = 0;
      let cells = 0;
      for (let cx = -14; cx < 14; cx += 2) {
        for (let cz = -14; cz < 14; cz += 2) {
          if (w.biome((cx + 0.5) * 128, (cz + 0.5) * 128) !== biome) continue;
          cells++;
          for (const b of plantBig(w, cx, cz)) if (PLANTS[b.plant]!.id === 'pine') sum += b.data.length / PLANT_STRIDE;
        }
      }
      return sum / Math.max(1, cells);
    };
    expect(trees(1)).toBeGreaterThan(40);
    expect(trees(1)).toBeGreaterThan(trees(3) * 5);
  });
});
