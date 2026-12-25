import { BIOMES, type BiomeId } from '../../world/biomes';
import { makeRng, type Rng } from '../../world/rng';
import { makeAnimal, updateAnimal, type Animal, type Surroundings } from './animal';
import { fits, SPECIES, type Species } from './species';

export const MAX_ANIMALS = 46;
const DESPAWN = 330;

export interface HerdPlace {
  biome(x: number, z: number): number;
  height(x: number, z: number): number;
  water(x: number, z: number): number | null;
  slope(x: number, z: number): number;
  /** Half width of the playable square. */
  limit: number;
}

/** Fills the land around the player with animals that suit the place and the hour. */
export class Herd {
  readonly animals: Animal[] = [];
  private nextId = 1;
  private clock = 0;
  private readonly rng: Rng;

  constructor(seed: number, private readonly place: HerdPlace) {
    this.rng = makeRng(seed);
  }

  /** Picks a species for a spot, by weight, or null when nothing suits. */
  choose(biome: BiomeId, hour: number, fog: number): Species | null {
    const options = SPECIES.filter((s) => fits(s, biome, hour, fog));
    let roll = this.rng() * options.reduce((t, s) => t + s.weight, 0);
    for (const s of options) {
      roll -= s.weight;
      if (roll < 0) return s;
    }
    return null;
  }

  spawn(species: Species, x: number, z: number): Animal[] {
    const [lo, hi] = species.group;
    const n = lo + Math.floor(this.rng() * (hi - lo + 1));
    const made: Animal[] = [];
    for (let i = 0; i < n && this.animals.length < MAX_ANIMALS; i++) {
      const r = species.body === 'bird' ? 5 : 9;
      const ax = x + (this.rng() - 0.5) * r;
      const az = z + (this.rng() - 0.5) * r;
      const a = makeAnimal(this.nextId++, species, ax, az, this.place.height(ax, az), i, this.rng);
      a.homeX = x;
      a.homeZ = z;
      this.animals.push(a);
      made.push(a);
    }
    return made;
  }

  private trySpawn(s: Surroundings, hour: number, fog: number): void {
    const angle = this.rng() * Math.PI * 2;
    const far = 55 + this.rng() * 150;
    const x = s.player.x + Math.cos(angle) * far;
    const z = s.player.z + Math.sin(angle) * far;
    if (Math.max(Math.abs(x), Math.abs(z)) > this.place.limit) return;
    const h = this.place.height(x, z);
    if (h < 0.5) return;
    const biome = BIOMES[this.place.biome(x, z)]!.id;
    const species = this.choose(biome, hour, fog);
    if (!species) return;
    const w = this.place.water(x, z);
    const depth = w === null ? 0 : w - h;
    const slope = this.place.slope(x, z);
    if (species.body === 'wader' ? depth < 0.02 || depth > 0.6 : depth > 0) return;
    // Goats belong on cliffs, everyone else on gentler ground.
    if (species.body === 'goat' ? slope < 0.45 || slope > 1.3 : slope > species.maxSlope * 0.7) return;
    if (this.animals.some((a) => a.species === species && Math.hypot(a.homeX - x, a.homeZ - z) < 90)) return;
    this.spawn(species, x, z);
  }

  update(dt: number, s: Surroundings, hour: number, fog: number): void {
    this.clock -= dt;
    if (this.clock <= 0) {
      this.clock = 0.8;
      for (let i = this.animals.length - 1; i >= 0; i--) {
        const a = this.animals[i]!;
        if (Math.hypot(a.x - s.player.x, a.z - s.player.z) > DESPAWN) this.animals.splice(i, 1);
      }
      for (let k = 0; k < 4 && this.animals.length < MAX_ANIMALS - 12; k++) this.trySpawn(s, hour, fog);
    }
    const step = Math.min(dt, 0.1);
    for (const a of this.animals) updateAnimal(a, s, step);
  }

  clear(): void {
    this.animals.length = 0;
  }
}
