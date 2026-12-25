import { generateWorld } from '../src/world/worldgen';
import { World } from '../src/world/world';

const cache = new Map<number, World>();
/** Worlds take a few seconds to build, so tests in one file share them. */
export function worldFor(seed: number): World {
  let w = cache.get(seed);
  if (!w) {
    w = new World(generateWorld(seed));
    cache.set(seed, w);
  }
  return w;
}
