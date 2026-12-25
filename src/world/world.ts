import { biomeWeights, classifyBiome, type Climate } from './biomes';
import { TerrainField } from './terrain';
import { TrailIndex } from './trails';
import { carveHeight, RiverIndex, type RiverHit } from './water';
import { GRID_CELL, GRID_N, HALF, type WorldData } from './types';

/** Queries over a finished world. Built from the same data on the main thread and in every worker. */
export class World {
  readonly field: TerrainField;
  readonly rivers: RiverIndex;
  readonly trails: TrailIndex;

  constructor(readonly data: WorldData) {
    this.field = new TerrainField(data.seed);
    this.rivers = new RiverIndex(data.rivers);
    this.trails = new TrailIndex(data.trails.map((t) => t.pts));
  }

  /** Ground height including carved rivers. */
  height(x: number, z: number): number {
    const base = this.field.base(x, z);
    return this.rivers.query(x, z) ? carveHeight(base, this.rivers.hit) : base;
  }

  /** Height of a footbridge deck at a point, or null when there is none. */
  deck(x: number, z: number): number | null {
    for (const b of this.data.bridges) {
      const px = x - b.x;
      const pz = z - b.z;
      const along = px * b.dx + pz * b.dz;
      const side = -px * b.dz + pz * b.dx;
      if (Math.abs(along) <= b.length / 2 + 0.5 && Math.abs(side) <= 1.1) return b.y;
    }
    return null;
  }

  /** Lake covering a point, or null. */
  lakeAt(x: number, z: number): { level: number } | null {
    const i = Math.round((x + HALF) / GRID_CELL);
    const j = Math.round((z + HALF) / GRID_CELL);
    if (i < 1 || j < 1 || i >= GRID_N - 1 || j >= GRID_N - 1) return null;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const id = this.data.lakeGrid[(j + dj) * GRID_N + i + di]!;
        if (id) return this.data.lakes[id - 1]!;
      }
    }
    return null;
  }

  /** Water surface height above a point, or null on dry land. */
  waterLevel(x: number, z: number, ground = this.height(x, z)): number | null {
    if (ground < 0) return 0;
    const lake = this.lakeAt(x, z);
    if (lake && ground < lake.level) return lake.level;
    if (this.rivers.query(x, z)) {
      const h = this.rivers.hit;
      if (h.dist < h.width / 2 && ground < h.level) return h.level;
    }
    return null;
  }

  riverNear(x: number, z: number): RiverHit | null {
    return this.rivers.query(x, z) ? this.rivers.hit : null;
  }

  climate(x: number, z: number, height = this.height(x, z)): Climate {
    return this.field.climate(x, z, height);
  }

  biome(x: number, z: number): number {
    return classifyBiome(this.climate(x, z));
  }

  weights(x: number, z: number, height: number, out: Float32Array): void {
    biomeWeights(this.climate(x, z, height), out);
  }

  /** Slope as rise over run, from central differences. */
  slope(x: number, z: number, e = 1): number {
    const dx = this.height(x + e, z) - this.height(x - e, z);
    const dz = this.height(x, z + e) - this.height(x, z - e);
    return Math.hypot(dx, dz) / (2 * e);
  }
}
