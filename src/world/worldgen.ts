import { BIOMES, biomeIndex, classifyBiome } from './biomes';
import { makeName } from './names';
import { hashInts, makeRng } from './rng';
import { TerrainField } from './terrain';
import { edgeSlope, findBridges, findPath, linkPoints, navIndex, navPoint, smoothPath, walkableRegions, type NavGrid } from './trails';
import { breach, carveFalls, carveHeight, computeFlow, findLakes, RiverIndex, traceRivers } from './water';
import { EDGE_MARGIN, GRID_CELL, GRID_N, HALF, NAV_CELL, NAV_N, type LandmarkKind, type Lake, type Poi, type PoiKind, type River, type Trail, type Waterfall, type WorldData } from './types';

const LANDMARKS: Record<string, LandmarkKind> = {
  alpine: 'cairn',
  forest: 'elder-tree',
  meadow: 'standing-stones',
  canyon: 'stone-arch',
  coast: 'beacon',
  wetland: 'hide',
};

/** Ground, water and walkability sampled for the trail planner. */
export function buildNavGrid(heights: Float32Array, lakeGrid: Int16Array, rivers: RiverIndex): NavGrid {
  const n = NAV_N;
  const height = new Float32Array(n * n);
  const blocked = new Uint8Array(n * n);
  const extra = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const c = j * n + i;
      const g = j * 2 * GRID_N + i * 2;
      height[c] = heights[g]!;
      if (heights[g]! < 1 || lakeGrid[g]) blocked[c] = 1;
      const x = -HALF + i * NAV_CELL;
      const z = -HALF + j * NAV_CELL;
      if (rivers.query(x, z)) {
        const hit = rivers.hit;
        if (hit.dist < hit.width / 2 + 2) {
          height[c] = Math.max(height[c]!, hit.level + 1);
          extra[c] = 45;
        }
      }
    }
  }
  return { n, cell: NAV_CELL, height, blocked, extra };
}

interface Candidate {
  cell: number;
  x: number;
  z: number;
  y: number;
  biome: number;
  flat: number;
}

function choosePois(seed: number, nav: NavGrid, biomes: Uint8Array, falls: Waterfall[], lakes: Lake[], lakeGrid: Int16Array, rivers: RiverIndex): Poi[] {
  const rng = makeRng(hashInts(seed, 501));
  const { label, largest } = walkableRegions(nav);
  const limit = HALF - EDGE_MARGIN - 60;
  const all: Candidate[] = [];
  for (let c = 0; c < nav.n * nav.n; c++) {
    if (label[c] !== largest || nav.extra[c]) continue;
    const [x, z] = navPoint(c);
    if (Math.abs(x) > limit || Math.abs(z) > limit) continue;
    // Keep camps and signposts out of puddles: no water within two fine grid steps.
    const gi = (c % nav.n) * 2;
    const gj = Math.floor(c / nav.n) * 2;
    let damp = rivers.query(x, z) && rivers.hit.dist < rivers.hit.width / 2 + 11;
    for (let dj = -2; dj <= 2 && !damp; dj++) for (let di = -2; di <= 2; di++) if (lakeGrid[(gj + dj) * GRID_N + gi + di]) damp = true;
    if (damp) continue;
    const flat = Math.max(edgeSlope(nav, c, c + 1), edgeSlope(nav, c, c - 1), edgeSlope(nav, c, c + nav.n), edgeSlope(nav, c, c - nav.n));
    all.push({ cell: c, x, z, y: nav.height[c]!, biome: biomes[c]!, flat });
  }
  const pois: Poi[] = [];
  const used = new Set<string>();
  const clear = (x: number, z: number, r: number, kind?: PoiKind): boolean => pois.every((p) => (kind && p.kind !== kind) || Math.hypot(p.x - x, p.z - z) >= r);
  const add = (kind: PoiKind, c: Candidate, landmark?: LandmarkKind): void => {
    pois.push({ id: `${kind}-${pois.length}`, kind, name: makeName(rng, kind, used, landmark), x: c.x, z: c.z, y: c.y, biome: c.biome, ...(landmark ? { landmark } : {}) });
  };
  const nearest = (x: number, z: number, max: number, ok: (c: Candidate) => boolean = () => true): Candidate | null => {
    let best: Candidate | null = null;
    let bd = max;
    for (const c of all) {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bd && ok(c)) {
        bd = d;
        best = c;
      }
    }
    return best;
  };
  const tryRandom = (kind: PoiKind, tries: number, gap: number, ok: (c: Candidate) => boolean, landmark?: LandmarkKind): boolean => {
    for (let t = 0; t < tries && all.length; t++) {
      const c = all[Math.floor(rng() * all.length)]!;
      if (ok(c) && clear(c.x, c.z, gap) && clear(c.x, c.z, gap * 2.4, kind)) {
        add(kind, c, landmark);
        return true;
      }
    }
    return false;
  };

  // The first camp is where every journey starts: gentle ground near the middle of the map.
  const meadow = biomeIndex('meadow');
  const start = nearest(0, 0, HALF, (c) => c.biome === meadow && c.flat < 0.14) ?? nearest(0, 0, HALF, (c) => c.flat < 0.2) ?? all[0]!;
  add('camp', start);

  for (const f of [...falls].sort((a, b) => b.top - b.bottom - (a.top - a.bottom)).slice(0, 14)) {
    if (pois.filter((p) => p.kind === 'waterfall').length >= 5) break;
    if (!clear(f.x, f.z, 260, 'waterfall')) continue;
    const c = nearest(f.x + f.dx * 30, f.z + f.dz * 30, 130, (q) => q.y < f.top + 12);
    if (c) add('waterfall', c);
  }
  for (const l of [...lakes].sort((a, b) => b.cells.length - a.cells.length).slice(0, 6)) {
    if (pois.filter((p) => p.kind === 'lake').length >= 4) break;
    const c = nearest(l.x, l.z, 330);
    if (c && clear(c.x, c.z, 120)) add('lake', c);
  }
  BIOMES.forEach((b, i) => {
    const spots = all.filter((c) => c.biome === i);
    for (const [flat, gap] of [[0.25, 170], [0.4, 90], [0.55, 40]] as const) {
      const ok = spots.filter((c) => c.flat < flat && clear(c.x, c.z, gap));
      if (!ok.length) continue;
      add('landmark', ok[Math.floor(rng() * ok.length)]!, LANDMARKS[b.id]);
      break;
    }
  });
  BIOMES.forEach((_, i) => tryRandom('camp', 700, 190, (c) => c.biome === i && c.flat < 0.16));
  tryRandom('camp', 700, 260, (c) => c.flat < 0.14);

  // Vistas: high points that look down on what surrounds them.
  const scored = all
    .filter((c, i) => i % 2 === 0 && c.flat < 0.32)
    .map((c) => {
      let low = 0;
      for (let k = 0; k < 8; k++) {
        const q = navIndex(c.x + Math.cos((k * Math.PI) / 4) * 190, c.z + Math.sin((k * Math.PI) / 4) * 190);
        low += c.y - nav.height[q]!;
      }
      return { c, s: low / 8 };
    })
    .sort((a, b) => b.s - a.s || a.c.cell - b.c.cell);
  let vistas = 0;
  for (const { c } of scored) {
    if (vistas >= 8) break;
    if (clear(c.x, c.z, 150) && clear(c.x, c.z, 520, 'vista')) {
      add('vista', c);
      vistas++;
    }
  }
  return pois;
}

/** Builds a complete world from its seed. Pure: the same seed always returns the same data. */
export function generateWorld(seed: number, progress?: (stage: string, f: number) => void): WorldData {
  const n = GRID_N;
  const field = new TerrainField(seed);
  progress?.('Raising mountains', 0.05);
  const raw = new Float32Array(n * n);
  const rain = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = -HALF + i * GRID_CELL;
      const z = -HALF + j * GRID_CELL;
      const h = field.base(x, z);
      raw[j * n + i] = h;
      rain[j * n + i] = 0.25 + field.climate(x, z, h).moisture;
    }
  }
  progress?.('Letting it rain', 0.45);
  const flow = computeFlow(raw, rain);
  const { lakes, grid: lakeGrid } = findLakes(raw, flow.filled);
  const surface = breach(raw, flow, lakeGrid);
  const smooth = traceRivers(surface, flow, lakeGrid, lakes);
  const rivers: River[] = [];
  const falls: Waterfall[] = [];
  for (const r of smooth) {
    const made = carveFalls(r);
    rivers.push(made.river);
    falls.push(...made.falls);
  }
  const index = new RiverIndex(rivers);
  const heights = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const c = j * n + i;
      heights[c] = index.query(-HALF + i * GRID_CELL, -HALF + j * GRID_CELL) ? carveHeight(raw[c]!, index.hit) : raw[c]!;
    }
  }
  progress?.('Finding places', 0.65);
  const biomes = new Uint8Array(NAV_N * NAV_N);
  for (let j = 0; j < NAV_N; j++) {
    for (let i = 0; i < NAV_N; i++) {
      biomes[j * NAV_N + i] = classifyBiome(field.climate(-HALF + i * NAV_CELL, -HALF + j * NAV_CELL, heights[j * 2 * n + i * 2]!));
    }
  }
  const nav = buildNavGrid(heights, lakeGrid, index);
  const pois = choosePois(seed, nav, biomes, falls, lakes, lakeGrid, index);
  progress?.('Walking the trails', 0.75);
  const worn = new Uint8Array(NAV_N * NAV_N);
  const trails: Trail[] = [];
  for (const [a, b] of linkPoints(pois, 5)) {
    const path = findPath(nav, navIndex(pois[a]!.x, pois[a]!.z), navIndex(pois[b]!.x, pois[b]!.z), undefined, worn);
    if (!path) continue;
    for (const c of path) worn[c] = 1;
    trails.push({ from: pois[a]!.id, to: pois[b]!.id, cells: Int32Array.from(path), pts: smoothPath(path) });
  }
  progress?.('Building bridges', 0.98);
  const bridges = findBridges(trails.map((t) => t.pts), rivers);
  return { seed, rivers, lakes, falls, pois, trails, bridges, heights, lakeGrid, biomes, startCamp: pois[0]!.id };
}
