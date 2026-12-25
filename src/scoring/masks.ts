/** What a pixel shows, as written to the scoring buffer by the shaders. */
export const MASK = { none: 0, sky: 1, ground: 2, water: 3, foliage: 4, rock: 5, waterfall: 6, prop: 7 } as const;
/** Animals use this plus their species index. */
export const ANIMAL_BASE = 20;
