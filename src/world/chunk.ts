import { BIOME_COUNT, BIOMES } from './biomes';
import { CHUNK_QUADS } from './lod';
import { smoothstep } from './math';
import type { World } from './world';

/** Vertex data for one terrain chunk; positions are relative to the chunk corner. */
export interface ChunkMesh {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  /** trail distance, shore wetness, grassiness, rockiness */
  aux: Float32Array;
  minY: number;
  maxY: number;
}

const Q = CHUNK_QUADS;
const SIDE = Q + 1;
const GRID_VERTS = SIDE * SIDE;
export const CHUNK_VERTS = GRID_VERTS + SIDE * 4;

/** Triangle indices shared by every chunk, including the skirts that hide seams between levels. */
export function chunkIndices(): Uint16Array {
  const idx: number[] = [];
  for (let j = 0; j < Q; j++) {
    for (let i = 0; i < Q; i++) {
      const a = j * SIDE + i;
      const b = a + 1;
      const c = a + SIDE;
      const d = c + 1;
      if ((i + j) & 1) idx.push(a, c, b, b, c, d);
      else idx.push(a, c, d, a, d, b);
    }
  }
  for (let e = 0; e < 4; e++) {
    const base = GRID_VERTS + e * SIDE;
    for (let i = 0; i < Q; i++) {
      const t0 = edgeVertex(e, i);
      const t1 = edgeVertex(e, i + 1);
      const s0 = base + i;
      const s1 = s0 + 1;
      if (e === 0 || e === 3) idx.push(t0, t1, s0, t1, s1, s0);
      else idx.push(t0, s0, t1, t1, s0, s1);
    }
  }
  return Uint16Array.from(idx);
}

function edgeVertex(edge: number, i: number): number {
  if (edge === 0) return i;
  if (edge === 1) return Q * SIDE + i;
  if (edge === 2) return i * SIDE;
  return i * SIDE + Q;
}

export function buildChunk(world: World, x0: number, z0: number, size: number): ChunkMesh {
  const step = size / Q;
  const W = SIDE + 2;
  const hs = new Float32Array(W * W);
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) hs[j * W + i] = world.height(x0 + (i - 1) * step, z0 + (j - 1) * step);

  const position = new Float32Array(CHUNK_VERTS * 3);
  const normal = new Float32Array(CHUNK_VERTS * 3);
  const color = new Float32Array(CHUNK_VERTS * 3);
  const aux = new Float32Array(CHUNK_VERTS * 4);
  const w = new Float32Array(BIOME_COUNT);
  let minY = Infinity;
  let maxY = -Infinity;
  const far = smoothstep(200, 1000, size);

  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const v = j * SIDE + i;
      const q = (j + 1) * W + i + 1;
      const h = hs[q]!;
      const x = x0 + i * step;
      const z = z0 + j * step;
      minY = Math.min(minY, h);
      maxY = Math.max(maxY, h);
      position[v * 3] = i * step;
      position[v * 3 + 1] = h;
      position[v * 3 + 2] = j * step;
      const nx = (hs[q - 1]! - hs[q + 1]!) / (2 * step);
      const nz = (hs[q - W]! - hs[q + W]!) / (2 * step);
      const len = Math.hypot(nx, 1, nz);
      normal[v * 3] = nx / len;
      normal[v * 3 + 1] = 1 / len;
      normal[v * 3 + 2] = nz / len;

      world.weights(x, z, h, w);
      const slope = Math.hypot(nx, nz);
      const patch = 0.5 + 0.5 * Math.sin(x * 0.031 + Math.sin(z * 0.023) * 2.1) * Math.sin(z * 0.027 + Math.sin(x * 0.019) * 1.7);
      // Canyon rock shows on gentle slopes too; meadow turf holds on longer.
      const rockAt = 0.62 - 0.22 * w[3]! - 0.12 * w[0]! + 0.12 * w[2]!;
      let rock = smoothstep(rockAt, rockAt + 0.35, slope);
      let r = 0;
      let g = 0;
      let b = 0;
      let grass = 0;
      for (let k = 0; k < BIOME_COUNT; k++) {
        const wk = w[k]!;
        if (wk < 0.002) continue;
        const B = BIOMES[k]!;
        const mr = B.ground[0] + (B.accent[0] - B.ground[0]) * patch;
        const mg = B.ground[1] + (B.accent[1] - B.ground[1]) * patch;
        const mb = B.ground[2] + (B.accent[2] - B.ground[2]) * patch;
        r += wk * (mr + (B.rock[0] - mr) * rock);
        g += wk * (mg + (B.rock[1] - mg) * rock);
        b += wk * (mb + (B.rock[2] - mb) * rock);
        grass += wk * B.grass;
      }
      if (w[3]! > 0.05) {
        // Sediment bands across canyon walls.
        const band = 0.5 + 0.5 * Math.sin(h * 0.55 + Math.sin(h * 0.17) * 3);
        const k = 1 + w[3]! * rock * (band - 0.5) * 0.55;
        r *= k;
        g *= k * (1 + 0.1 * band * w[3]!);
        b *= k;
      }
      // Distant forest reads as canopy, since single trees are no longer drawn there.
      const canopy = far * w[1]! * (1 - rock) * 0.55;
      r += (0.05 - r) * canopy;
      g += (0.085 - g) * canopy;
      b += (0.035 - b) * canopy;

      const trail = world.trails.distance(x, z);
      let wet = 0;
      const hit = world.riverNear(x, z);
      if (hit) wet = smoothstep(5, 0.5, hit.dist - hit.width / 2);
      const lake = world.lakeAt(x, z);
      if (lake) wet = Math.max(wet, smoothstep(1.1, 0.1, h - lake.level));
      wet = Math.max(wet, smoothstep(3.2, 0.6, h));
      rock = Math.min(1, rock);
      color[v * 3] = r;
      color[v * 3 + 1] = g;
      color[v * 3 + 2] = b;
      aux[v * 4] = trail;
      aux[v * 4 + 1] = wet;
      aux[v * 4 + 2] = grass * (1 - rock);
      aux[v * 4 + 3] = rock;
    }
  }
  const drop = Math.max(2, step * 2.5);
  for (let e = 0; e < 4; e++) {
    for (let i = 0; i < SIDE; i++) {
      const s = edgeVertex(e, i);
      const d = GRID_VERTS + e * SIDE + i;
      position.copyWithin(d * 3, s * 3, s * 3 + 3);
      position[d * 3 + 1]! -= drop;
      normal.copyWithin(d * 3, s * 3, s * 3 + 3);
      color.copyWithin(d * 3, s * 3, s * 3 + 3);
      aux.copyWithin(d * 4, s * 4, s * 4 + 4);
    }
  }
  return { position, normal, color, aux, minY: minY - drop, maxY };
}
