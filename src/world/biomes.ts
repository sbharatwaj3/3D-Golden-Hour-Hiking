import { clamp01, smoothstep } from './math';

export const BIOMES = [
  { id: 'alpine', name: 'Alpine ridge', ground: [0.36, 0.36, 0.32], accent: [0.3, 0.34, 0.2], rock: [0.4, 0.39, 0.39], grass: 0.25, map: '#a9adb5' },
  { id: 'forest', name: 'Pine forest', ground: [0.15, 0.2, 0.075], accent: [0.2, 0.16, 0.085], rock: [0.33, 0.32, 0.29], grass: 0.55, map: '#4c6b48' },
  { id: 'meadow', name: 'Wildflower meadow', ground: [0.25, 0.32, 0.09], accent: [0.34, 0.34, 0.13], rock: [0.4, 0.38, 0.33], grass: 1, map: '#9db35f' },
  { id: 'canyon', name: 'Desert canyon', ground: [0.56, 0.33, 0.18], accent: [0.62, 0.42, 0.25], rock: [0.52, 0.24, 0.13], grass: 0.06, map: '#cf8a5b' },
  { id: 'coast', name: 'Coastal cliffs', ground: [0.27, 0.32, 0.13], accent: [0.38, 0.35, 0.2], rock: [0.45, 0.43, 0.39], grass: 0.7, map: '#c9c096' },
  { id: 'wetland', name: 'Misty wetland', ground: [0.17, 0.2, 0.085], accent: [0.23, 0.2, 0.1], rock: [0.25, 0.25, 0.22], grass: 0.9, map: '#6f8f7c' },
] as const;

export type BiomeId = (typeof BIOMES)[number]['id'];
export const BIOME_COUNT = BIOMES.length;
export const biomeIndex = (id: BiomeId): number => BIOMES.findIndex((b) => b.id === id);

export interface Climate {
  /** Metres above sea level. */
  height: number;
  /** 0 (bone dry) to 1 (soaked). */
  moisture: number;
  /** Mean yearly temperature in C. */
  temperature: number;
  /** 0 inland to 1 at the shore. */
  coast: number;
}

/**
 * Soft membership of every biome, written into `out` and summing to 1.
 * The rules read like a field guide: cold or high is alpine, hot and dry is canyon,
 * salty is coast, low and soaked is wetland, and the rest is forest or meadow by moisture.
 */
export function biomeWeights(c: Climate, out: Float32Array | number[] = new Array<number>(BIOME_COUNT)): Float32Array | number[] {
  const alpine = Math.max(smoothstep(6.5, 3.5, c.temperature), smoothstep(290, 370, c.height));
  let rest = 1 - alpine;
  const coast = rest * smoothstep(0.35, 0.65, c.coast);
  rest -= coast;
  const canyon = rest * smoothstep(0.36, 0.26, c.moisture) * smoothstep(14, 17, c.temperature);
  rest -= canyon;
  const wetland = rest * smoothstep(0.64, 0.74, c.moisture) * smoothstep(40, 24, c.height);
  rest -= wetland;
  const forest = rest * smoothstep(0.47, 0.55, c.moisture);
  out[0] = alpine;
  out[1] = forest;
  out[2] = clamp01(rest - forest);
  out[3] = canyon;
  out[4] = coast;
  out[5] = wetland;
  return out;
}

const scratch = new Array<number>(BIOME_COUNT);
/** Index of the strongest biome. */
export function classifyBiome(c: Climate): number {
  biomeWeights(c, scratch);
  let best = 0;
  for (let i = 1; i < BIOME_COUNT; i++) if (scratch[i]! > scratch[best]!) best = i;
  return best;
}
