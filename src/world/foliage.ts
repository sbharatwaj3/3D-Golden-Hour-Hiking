import { BIOME_COUNT } from './biomes';
import { smoothstep } from './math';
import { hashInts, makeRng } from './rng';
import type { World } from './world';

/** Everything that is instanced onto the ground. `big` things are planted in wide cells and seen from afar. */
export const PLANTS = [
  { id: 'pine', big: true },
  { id: 'broadleaf', big: true },
  { id: 'willow', big: true },
  { id: 'spirecactus', big: true },
  { id: 'snag', big: true },
  { id: 'boulder', big: true },
  { id: 'shrub', big: true },
  { id: 'reeds', big: false },
  { id: 'grass', big: false },
  { id: 'flower', big: false },
  { id: 'fern', big: false },
  { id: 'pebble', big: false },
] as const;
export type PlantId = (typeof PLANTS)[number]['id'];
export const PLANT_COUNT = PLANTS.length;
const P = Object.fromEntries(PLANTS.map((p, i) => [p.id, i])) as Record<PlantId, number>;

/** x, y, z, scale, rotation, tint */
export const PLANT_STRIDE = 6;
export const BIG_CELL = 128;
export const SMALL_CELL = 32;

/** Chance that a planting spot (about 30 square metres) holds a plant, per biome: alpine, forest, meadow, canyon, coast, wetland. */
export const BIG_DENSITY: Partial<Record<PlantId, readonly number[]>> = {
  pine: [0.05, 0.62, 0.008, 0, 0.02, 0.01],
  broadleaf: [0, 0.07, 0.022, 0, 0.012, 0.01],
  willow: [0, 0.004, 0.002, 0, 0, 0.055],
  spirecactus: [0, 0, 0, 0.035, 0, 0],
  snag: [0.01, 0.018, 0.001, 0.012, 0.004, 0.035],
  boulder: [0.11, 0.02, 0.008, 0.05, 0.035, 0.004],
  shrub: [0.05, 0.07, 0.05, 0.07, 0.09, 0.06],
};

export interface PlantBatch {
  plant: number;
  /** Ordered at random, so drawing a prefix thins the batch evenly. */
  data: Float32Array;
}

const w = new Float32Array(BIOME_COUNT);

function pack(lists: number[][]): PlantBatch[] {
  const out: PlantBatch[] = [];
  lists.forEach((l, plant) => {
    if (l.length) out.push({ plant, data: Float32Array.from(l) });
  });
  return out;
}

/** Trees, boulders and shrubs for one 128 m cell. */
export function plantBig(world: World, cx: number, cz: number): PlantBatch[] {
  const lists: number[][] = Array.from({ length: PLANT_COUNT }, () => []);
  const n = 23;
  const step = BIG_CELL / n;
  const rng = makeRng(hashInts(world.data.seed, cx, cz, 9001));
  const order = Array.from({ length: n * n }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = order[i]!;
    order[i] = order[j]!;
    order[j] = t;
  }
  for (const s of order) {
    const x = cx * BIG_CELL + ((s % n) + rng()) * step;
    const z = cz * BIG_CELL + (Math.floor(s / n) + rng()) * step;
    const roll = rng();
    const size = rng();
    const rot = rng() * Math.PI * 2;
    const tint = rng();
    const h = world.height(x, z);
    if (h < 1.2) continue;
    if (world.trails.distance(x, z) < 2.6) continue;
    const hit = world.riverNear(x, z);
    if (hit && hit.dist < hit.width / 2 + 1.2) continue;
    const lake = world.lakeAt(x, z);
    if (lake && h < lake.level + 0.25) continue;
    if (world.data.pois.some((p) => Math.abs(p.x - x) < 11 && Math.abs(p.z - z) < 11)) continue;
    const slope = world.slope(x, z, 2);
    world.weights(x, z, h, w);
    const clump = 0.45 + 0.75 * smoothstep(-0.35, 0.3, Math.sin(x * 0.021 + Math.sin(z * 0.013) * 2) * Math.cos(z * 0.019 + Math.sin(x * 0.011) * 2));
    let acc = 0;
    for (const [id, density] of Object.entries(BIG_DENSITY) as [PlantId, readonly number[]][]) {
      const rock = id === 'boulder';
      const steep = rock ? smoothstep(1.3, 0.8, slope) : smoothstep(0.95, 0.55, slope);
      if (steep <= 0) continue;
      let d = 0;
      for (let k = 0; k < BIOME_COUNT; k++) d += w[k]! * density[k]!;
      // Trees thin out towards the tree line.
      if (!rock) d *= clump * smoothstep(430, 300, h);
      acc += d * steep;
      if (roll < acc) {
        const scale = rock ? 0.4 + size * size * 2.6 : id === 'pine' ? (0.65 + size * 0.75) * (1 - 0.45 * w[0]!) : 0.7 + size * 0.65;
        lists[P[id]]!.push(x, h - (rock ? 0.25 * scale : 0.12), z, scale, rot, tint);
        break;
      }
    }
  }
  return pack(lists);
}

/** Grass, flowers, ferns, reeds and pebbles for one 32 m cell. */
export function plantSmall(world: World, cx: number, cz: number): PlantBatch[] {
  const lists: number[][] = Array.from({ length: PLANT_COUNT }, () => []);
  const rng = makeRng(hashInts(world.data.seed, cx, cz, 4242));
  const count = 3400;
  for (let s = 0; s < count; s++) {
    const x = (cx + rng()) * SMALL_CELL;
    const z = (cz + rng()) * SMALL_CELL;
    const roll = rng();
    const size = rng();
    const rot = rng() * Math.PI * 2;
    const tint = rng();
    const h = world.height(x, z);
    if (h < 0.4) continue;
    const lake = world.lakeAt(x, z);
    const above = lake ? h - lake.level : 9;
    const hit = world.riverNear(x, z);
    const bank = hit ? hit.dist - hit.width / 2 : 99;
    world.weights(x, z, h, w);
    const wetland = w[5]!;
    if ((above > -0.55 && above < 0.35) || (wetland > 0.5 && bank > -0.6 && bank < 1.6)) {
      if (roll < 0.07 + 0.2 * wetland) lists[P.reeds]!.push(x, h - 0.05, z, 0.7 + size * 0.7, rot, tint);
      continue;
    }
    if (above < 0.1 || bank < 0.3) continue;
    const slope = world.slope(x, z, 1.5);
    const trail = world.trails.distance(x, z);
    if (trail < 1.1) continue;
    const turf = (0.12 * w[0]! + 0.42 * w[1]! + 1 * w[2]! + 0.05 * w[3]! + 0.75 * w[4]! + 0.9 * w[5]!) * smoothstep(0.85, 0.45, slope) * smoothstep(1, 2.6, trail);
    const bloom = 0.5 + 0.5 * Math.sin(x * 0.07 + Math.sin(z * 0.05) * 2) * Math.sin(z * 0.06);
    const flowers = (0.16 * w[2]! + 0.03 * w[4]! + 0.02 * w[1]! + 0.03 * w[0]!) * smoothstep(0.35, 0.75, bloom);
    const fern = 0.05 * w[1]! + 0.02 * w[5]!;
    const pebble = 0.03 * w[0]! + 0.02 * w[3]! + 0.005;
    if (roll < flowers * turf * 1.4) lists[P.flower]!.push(x, h, z, 0.7 + size * 0.6, rot, tint);
    else if (roll > 1 - fern) lists[P.fern]!.push(x, h, z, 0.6 + size * 0.7, rot, tint);
    else if (roll > 1 - fern - pebble) lists[P.pebble]!.push(x, h, z, 0.5 + size, rot, tint);
    else if (roll < flowers + turf * 0.92) lists[P.grass]!.push(x, h - 0.02, z, 0.6 + size * 0.7, rot, tint);
  }
  return pack(lists);
}
