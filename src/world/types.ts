export const WORLD_SIZE = 4096;
export const HALF = WORLD_SIZE / 2;
/** Hydrology grid: 513 x 513 points, 8 m apart. */
export const GRID_N = 513;
export const GRID_CELL = 8;
/** Trail grid: 257 x 257 points, 16 m apart. */
export const NAV_N = 257;
export const NAV_CELL = 16;
/** The player is turned back this far before the world edge. */
export const EDGE_MARGIN = 160;

export type PoiKind = 'camp' | 'vista' | 'waterfall' | 'lake' | 'landmark';
export type LandmarkKind = 'cairn' | 'elder-tree' | 'standing-stones' | 'stone-arch' | 'beacon' | 'hide';

export interface Poi {
  id: string;
  kind: PoiKind;
  landmark?: LandmarkKind;
  name: string;
  x: number;
  z: number;
  y: number;
  biome: number;
}

export interface Waterfall {
  x: number;
  z: number;
  /** Unit flow direction. */
  dx: number;
  dz: number;
  top: number;
  bottom: number;
  width: number;
}

/** Points are packed as x, z, level, width, inLake (0 or 1). */
export const RIVER_STRIDE = 5;
export interface River {
  pts: Float32Array;
}

export interface Lake {
  level: number;
  /** Hydrology grid indices covered by the lake. */
  cells: Int32Array;
  x: number;
  z: number;
  maxDepth: number;
}

export interface Bridge {
  x: number;
  z: number;
  /** Heading of the deck as a unit vector. */
  dx: number;
  dz: number;
  length: number;
  y: number;
}

export interface Trail {
  from: string;
  to: string;
  /** Raw A* cells on the nav grid. */
  cells: Int32Array;
  /** Smoothed polyline packed x, z. */
  pts: Float32Array;
}

export interface WorldData {
  seed: number;
  rivers: River[];
  lakes: Lake[];
  falls: Waterfall[];
  pois: Poi[];
  trails: Trail[];
  bridges: Bridge[];
  /** Final heights on the hydrology grid, used for the map and terrain shadows. */
  heights: Float32Array;
  /** Lake id + 1 per hydrology grid point, 0 for none. */
  lakeGrid: Int16Array;
  /** Biome index on the nav grid. */
  biomes: Uint8Array;
  startCamp: string;
}
