import { RARITY_POINTS, SPECIES } from '../game/wildlife/species';
import { clamp01, smoothstep } from '../world/math';
import type { AnimalInShot, ShotFacts } from './facts';
import type { MaskSummary, Region } from './frame';
import { ANIMAL_BASE, MASK } from './masks';

export interface Subject {
  kind: 'animal' | 'waterfall' | 'landmark' | 'landscape';
  name: string;
  region: Region | null;
  /** Species id read from the pixels, or null. */
  species: string | null;
  animal: AnimalInShot | null;
  /** 0 to 1. */
  score: number;
}

/** Works out what the photo is of, from what fills the pixels, and how special that is. */
export function findSubject(mask: MaskSummary, f: ShotFacts): Subject {
  let best: Subject | null = null;
  SPECIES.forEach((s, i) => {
    const region = mask.regions.get(ANIMAL_BASE + i);
    if (!region || region.area < 0.0004) return;
    const animal = f.animals.find((a) => a.species === s.id) ?? null;
    // Tiny specks count for little; about 4 % of the frame is a proper portrait.
    const size = smoothstep(0.0003, 0.02, region.area) * (region.area > 0.5 ? 0.8 : 1);
    const score = RARITY_POINTS[s.rarity] * (0.35 + 0.65 * size);
    if (!best || score > best.score) best = { kind: 'animal', name: s.name, region, species: s.id, animal, score };
  });
  if (best) return best;
  const fall = mask.regions.get(MASK.waterfall);
  if (fall && fall.area > 0.006) return { kind: 'waterfall', name: 'waterfall', region: fall, species: null, animal: null, score: 0.5 + 0.25 * smoothstep(0.005, 0.08, fall.area) };
  const prop = mask.regions.get(MASK.prop);
  if (prop && prop.area > 0.004 && f.landmark) return { kind: 'landmark', name: f.landmark, region: prop, species: null, animal: null, score: 0.42 + 0.23 * smoothstep(0.004, 0.06, prop.area) };
  const sight = Math.max(f.rainbow, f.lightning, f.aurora);
  const vista = mask.depthLayers[2];
  const water = mask.regions.get(MASK.water)?.area ?? 0;
  return { kind: 'landscape', name: 'landscape', region: null, species: null, animal: null, score: clamp01(0.24 + 0.2 * vista + 0.12 * smoothstep(0.02, 0.2, water) + 0.4 * sight) };
}
