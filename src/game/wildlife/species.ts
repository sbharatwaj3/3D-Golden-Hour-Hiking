import type { BiomeId } from '../../world/biomes';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'legendary';
export const RARITY_POINTS: Record<Rarity, number> = { common: 0.45, uncommon: 0.65, rare: 0.88, legendary: 1 };

export type Body = 'grazer' | 'fox' | 'bird' | 'moth' | 'goat' | 'wader' | 'hare';

export interface Species {
  id: string;
  name: string;
  body: Body;
  rarity: Rarity;
  biomes: readonly BiomeId[];
  /** Hours of the day when it shows itself, as [from, to] pairs; may wrap past midnight. */
  hours: readonly (readonly [number, number])[];
  group: readonly [number, number];
  /** 0 bold to 1 very shy. */
  shyness: number;
  /** Metres at which it can first notice a walking person. */
  senses: number;
  walk: number;
  run: number;
  /** Steepest ground it will cross. */
  maxSlope: number;
  /** Shoulder height in metres. */
  size: number;
  /** Relative chance of appearing where it fits. */
  weight: number;
  /** Only when fog is about. */
  needsFog?: boolean;
  note: string;
}

export const SPECIES: readonly Species[] = [
  { id: 'duskhorn', name: 'Duskhorn', body: 'grazer', rarity: 'common', biomes: ['meadow', 'forest', 'coast'], hours: [[0, 24]], group: [2, 5], shyness: 0.5, senses: 46, walk: 1.1, run: 9, maxSlope: 0.7, size: 1.15, weight: 5, note: 'Grazes in small herds. Lifts its head when it hears you; that is your warning.' },
  { id: 'reedwing', name: 'Reedwing', body: 'bird', rarity: 'common', biomes: ['wetland', 'coast', 'meadow'], hours: [[5, 21]], group: [9, 18], shyness: 0.6, senses: 38, walk: 0.4, run: 10, maxSlope: 0.8, size: 0.24, weight: 4, note: 'Feeds on the ground in flocks and wheels up as one.' },
  { id: 'embertail', name: 'Embertail', body: 'fox', rarity: 'uncommon', biomes: ['forest', 'meadow', 'alpine'], hours: [[17, 9]], group: [1, 1], shyness: 0.85, senses: 55, walk: 1.5, run: 10, maxSlope: 0.9, size: 0.42, weight: 2.6, note: 'A shy fox of the low light. Crouch and wait downwind.' },
  { id: 'sandskip', name: 'Sandskip', body: 'hare', rarity: 'uncommon', biomes: ['canyon', 'coast'], hours: [[4, 11], [15, 22]], group: [1, 3], shyness: 0.7, senses: 34, walk: 1.2, run: 11, maxSlope: 0.9, size: 0.3, weight: 3, note: 'Long-eared, long-legged, and rarely still for more than a breath.' },
  { id: 'bellhoof', name: 'Bellhoof', body: 'goat', rarity: 'rare', biomes: ['alpine', 'canyon'], hours: [[5, 21]], group: [1, 4], shyness: 0.35, senses: 60, walk: 0.9, run: 6, maxSlope: 1.6, size: 0.95, weight: 2, note: 'Walks cliffs as if they were stairs. Leaps between ledges.' },
  { id: 'mistwader', name: 'Mistwader', body: 'wader', rarity: 'rare', biomes: ['wetland'], hours: [[4, 10], [17, 21]], group: [1, 2], shyness: 0.75, senses: 50, walk: 0.35, run: 9, maxSlope: 0.6, size: 1.25, weight: 2, note: 'Stands like a reed in shallow water, then strikes.' },
  { id: 'lanternwing', name: 'Lanternwing', body: 'moth', rarity: 'rare', biomes: ['forest', 'wetland'], hours: [[21, 4]], group: [1, 4], shyness: 0.3, senses: 12, walk: 0.6, run: 2.5, maxSlope: 2, size: 0.16, weight: 2.4, note: 'A night moth that glows blue-green. Bring a tripod.' },
  { id: 'paleduskhorn', name: 'Pale Duskhorn', body: 'grazer', rarity: 'legendary', biomes: ['meadow', 'forest', 'wetland'], hours: [[4, 9]], group: [1, 1], shyness: 0.95, senses: 75, walk: 0.9, run: 10, maxSlope: 0.7, size: 1.3, weight: 0.8, needsFog: true, note: 'White as the fog it walks in. Few have proof.' },
];
export const speciesIndex = (id: string): number => SPECIES.findIndex((s) => s.id === id);
export const speciesById = (id: string): Species => SPECIES[speciesIndex(id)]!;

export function activeAt(s: Species, hour: number): boolean {
  return s.hours.some(([a, b]) => (a <= b ? hour >= a && hour < b : hour >= a || hour < b));
}
/** True when the species may appear in this place and moment. */
export const fits = (s: Species, biome: BiomeId, hour: number, fog: number): boolean => s.biomes.includes(biome) && activeAt(s, hour) && (!s.needsFog || fog > 0.4);
