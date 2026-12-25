/** Quadtree level of detail: small dense chunks near the camera, big coarse ones far away. */

export const LEAF_SIZE = 128;
export const ROOT_SIZE = 8192;
/** Quads along each side of every chunk, whatever its size. */
export const CHUNK_QUADS = 64;

export interface ChunkNode {
  x: number;
  z: number;
  size: number;
  key: string;
}

export const chunkKey = (x: number, z: number, size: number): string => `${size}:${x}:${z}`;

/** Picks the chunks to show. They tile the root square exactly, with no gaps and no overlap. */
export function selectChunks(cx: number, cz: number, detail = 1.35): ChunkNode[] {
  const out: ChunkNode[] = [];
  const visit = (x: number, z: number, size: number): void => {
    const dx = Math.max(x - cx, 0, cx - (x + size));
    const dz = Math.max(z - cz, 0, cz - (z + size));
    if (size > LEAF_SIZE && Math.hypot(dx, dz) < size * detail * 0.75) {
      const h = size / 2;
      visit(x, z, h);
      visit(x + h, z, h);
      visit(x, z + h, h);
      visit(x + h, z + h, h);
    } else out.push({ x, z, size, key: chunkKey(x, z, size) });
  };
  visit(-ROOT_SIZE / 2, -ROOT_SIZE / 2, ROOT_SIZE);
  return out;
}

const overlaps = (a: ChunkNode, b: ChunkNode): boolean => a.x < b.x + b.size && b.x < a.x + a.size && a.z < b.z + b.size && b.z < a.z + a.size;

/**
 * Decides what to draw while new chunks are still loading. An old chunk stays until everything that
 * replaces it is ready, so there is never a hole and never two surfaces in one place.
 */
export function planSwap(shown: readonly ChunkNode[], wanted: readonly ChunkNode[], ready: (key: string) => boolean): ChunkNode[] {
  const want = new Set(wanted.map((n) => n.key));
  const keep = shown.filter((old) => !want.has(old.key) && wanted.some((n) => !ready(n.key) && overlaps(n, old)));
  return [...keep, ...wanted.filter((n) => ready(n.key) && !keep.some((k) => overlaps(k, n)))];
}
