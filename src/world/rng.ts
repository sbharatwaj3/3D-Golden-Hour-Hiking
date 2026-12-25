/** Small deterministic random helpers. Never use Math.random for anything that shapes the world. */

/** Turns any text (a shared seed such as "misty-otter-12") into a 32 bit integer. */
export function seedFromString(text: string): number {
  let h = 2166136261;
  const s = text.trim().toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return h >>> 0;
}

const mix = (h: number, v: number): number => {
  h = Math.imul(h ^ (v | 0), 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca77);
  return h ^ (h >>> 13);
};

/** Hash of integers to a uint32. */
export function hashInts(a: number, b: number, c = 0, d = 0): number {
  return mix(mix(mix(mix(0x2545f491, a), b), c), d) >>> 0;
}

export type Rng = () => number;

/** mulberry32: returns floats in [0, 1). */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
