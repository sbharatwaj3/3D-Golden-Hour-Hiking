import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { act, invert, selector, sequence, when } from '../src/game/wildlife/tree';
import { ALERT_AT, awareness, FLEE_AT, inMotion, makeAnimal, playerNoise, updateAnimal, type Animal, type Surroundings } from '../src/game/wildlife/animal';
import { activeAt, fits, SPECIES, speciesById } from '../src/game/wildlife/species';
import { Herd, MAX_ANIMALS } from '../src/game/wildlife/herd';
import { makeRng } from '../src/world/rng';
import { biomeIndex } from '../src/world/biomes';

const world = (o: Partial<Surroundings> = {}): Surroundings => ({ height: () => 0, water: () => null, slope: () => 0, player: { x: 500, y: 0, z: 500 }, noise: 0, crouching: false, rain: 0, night: false, rng: makeRng(4), ...o });
const live = (a: Animal, s: Surroundings, seconds: number, each?: (a: Animal) => void): void => {
  for (let t = 0; t < seconds; t += 0.05) {
    updateAnimal(a, s, 0.05);
    each?.(a);
  }
};
const animal = (id: string, x = 0, z = 0): Animal => makeAnimal(1, speciesById(id), x, z, 0, 1, makeRng(9));

describe('behaviour tree', () => {
  const log: string[] = [];
  const say = (s: string) => act<null>(() => void log.push(s));
  it('selector takes the first branch that does not fail', () => {
    log.length = 0;
    expect(selector(sequence(when<null>(() => false), say('a')), say('b'), say('c'))(null, 0)).toBe('running');
    expect(log).toEqual(['b']);
  });
  it('sequence stops at the first failure', () => expect(sequence(when<null>(() => true), when<null>(() => false), say('x'))(null, 0)).toBe('failure'));
  it('an empty selector fails and an empty sequence succeeds', () => {
    expect(selector<null>()(null, 0)).toBe('failure');
    expect(sequence<null>()(null, 0)).toBe('success');
  });
  it('invert flips results but not running', () => {
    expect(invert(when<null>(() => true))(null, 0)).toBe('failure');
    expect(invert(say('x'))(null, 0)).toBe('running');
  });
});

describe('noise', () => {
  it('orders still, crouched, walking and sprinting', () => {
    const still = playerNoise(0, false, false, false);
    const crouch = playerNoise(1, true, false, false);
    const walk = playerNoise(2, false, false, false);
    const sprint = playerNoise(5, false, true, false);
    expect(still).toBeLessThan(crouch);
    expect(crouch).toBeLessThan(walk);
    expect(walk).toBeLessThan(sprint);
  });
  it('is quieter on a trail', () => expect(playerNoise(2, false, false, true)).toBeLessThan(playerNoise(2, false, false, false)));
  it('stays between 0 and 1', () => fc.assert(fc.property(fc.double({ min: 0, max: 20, noNaN: true }), fc.boolean(), fc.boolean(), fc.boolean(), (v, c, s, t) => {
    const n = playerNoise(v, c, s, t);
    expect(n >= 0 && n <= 1).toBe(true);
  })));
  it('awareness falls with distance', () => fc.assert(fc.property(fc.double({ min: 1, max: 100, noNaN: true }), fc.double({ min: 0, max: 50, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (d, more, noise) => {
    const a = animal('duskhorn');
    expect(awareness(a, world({ player: { x: d + more, y: 0, z: 0 }, noise }))).toBeLessThanOrEqual(awareness(a, world({ player: { x: d, y: 0, z: 0 }, noise })) + 1e-12);
  })));
  it('rain hides footsteps', () => {
    const a = animal('duskhorn');
    const p = { player: { x: 25, y: 0, z: 0 }, noise: 0.5 };
    expect(awareness(a, world({ ...p, rain: 1 }))).toBeLessThan(awareness(a, world(p)));
  });
});

describe('animal behaviour', () => {
  it('a calm grazer grazes and wanders near home', () => {
    const a = animal('duskhorn');
    const states = new Set<string>();
    live(a, world(), 120, () => states.add(a.state));
    expect(states.has('graze')).toBe(true);
    expect(states.has('walk')).toBe(true);
    expect(states.has('flee')).toBe(false);
    expect(Math.hypot(a.x, a.z)).toBeLessThan(45);
  });
  it('lifts its head before it runs', () => {
    const a = animal('duskhorn');
    const seen: string[] = [];
    live(a, world({ player: { x: 14, y: 0, z: 0 }, noise: 0.45 }), 6, () => { if (seen[seen.length - 1] !== a.state) seen.push(a.state); });
    expect(seen.indexOf('alert')).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf('flee')).toBeGreaterThan(seen.indexOf('alert'));
  });
  it.each(SPECIES.filter((s) => s.body !== 'moth').map((s) => [s.id]))('%s flees from a sprinting person', (id) => {
    const a = animal(id);
    live(a, world({ player: { x: 8, y: 0, z: 0 }, noise: 1 }), 4);
    expect(['flee', 'fly']).toContain(a.state);
    expect(Math.hypot(a.x - 8, a.z)).toBeGreaterThan(12);
  });
  it('a quiet, crouching person can get close to a bold animal', () => {
    const a = animal('bellhoof');
    live(a, world({ player: { x: 16, y: 0, z: 0 }, noise: 0, crouching: true }), 12);
    expect(a.state).not.toBe('flee');
  });
  it('calms down once the danger is gone', () => {
    const a = animal('duskhorn');
    live(a, world({ player: { x: 8, y: 0, z: 0 }, noise: 1 }), 3);
    expect(a.fear).toBeGreaterThan(FLEE_AT);
    live(a, world(), 30);
    expect(a.fear).toBeLessThan(ALERT_AT);
    expect(['graze', 'walk', 'rest']).toContain(a.state);
  });
  it('birds take off together and land again', () => {
    const a = animal('reedwing');
    live(a, world({ player: { x: 5, y: 0, z: 0 }, noise: 1 }), 5);
    expect(a.state).toBe('fly');
    expect(a.lift).toBeGreaterThan(5);
    expect(inMotion(a)).toBe(true);
    const states = new Set<string>();
    live(a, world(), 90, () => states.add(a.state));
    expect(states.has('graze')).toBe(true);
  });
  it('moths hover in the air and never land', () => {
    const a = animal('lanternwing');
    live(a, world({ night: true }), 60, () => {
      expect(a.state).toBe('hover');
      expect(a.lift).toBeGreaterThan(0.3);
    });
  });
  it('goats leap', () => {
    const a = animal('bellhoof');
    let leaps = 0;
    let highest = 0;
    live(a, world(), 400, () => {
      if (a.state === 'leap') leaps++;
      highest = Math.max(highest, a.lift);
    });
    expect(leaps).toBeGreaterThan(5);
    expect(highest).toBeGreaterThan(0.4);
    expect(highest).toBeLessThan(2);
  });
  it('land animals stay out of deep water', () => {
    const lake = world({ water: (x) => (x > 6 ? 0 : null), height: (x) => (x > 6 ? -2 : 0) });
    const a = animal('duskhorn');
    live(a, lake, 200, () => expect(a.x).toBeLessThan(7));
  });
  it('waders strike at fish', () => {
    const a = animal('mistwader');
    let fished = false;
    live(a, world(), 120, () => (fished ||= a.state === 'fish'));
    expect(fished).toBe(true);
  });
  it('numbers never break', () => fc.assert(fc.property(fc.constantFrom(...SPECIES), fc.double({ min: -30, max: 30, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (s, x, noise) => {
    const a = makeAnimal(1, s, 0, 0, 0, 2, makeRng(3));
    live(a, world({ player: { x, y: 0, z: 3 }, noise }), 5);
    for (const v of [a.x, a.y, a.z, a.heading, a.speed, a.fear, a.phase]) expect(Number.isFinite(v)).toBe(true);
    expect(a.fear >= 0 && a.fear <= 1).toBe(true);
  }), { numRuns: 60 }));
});

describe('species and herds', () => {
  it('knows active hours across midnight', () => {
    const fox = speciesById('embertail');
    expect(activeAt(fox, 23)).toBe(true);
    expect(activeAt(fox, 3)).toBe(true);
    expect(activeAt(fox, 12)).toBe(false);
  });
  it('the pale duskhorn needs fog', () => {
    const p = speciesById('paleduskhorn');
    expect(fits(p, 'meadow', 6, 0.9)).toBe(true);
    expect(fits(p, 'meadow', 6, 0)).toBe(false);
  });
  it('offers at least three rare animals to find', () => expect(SPECIES.filter((s) => s.rarity === 'rare' || s.rarity === 'legendary').length).toBeGreaterThanOrEqual(3));
  it('every biome has someone living in it at dawn', () => {
    for (const b of ['alpine', 'forest', 'meadow', 'canyon', 'coast', 'wetland'] as const) expect(SPECIES.some((s) => fits(s, b, 6, 0))).toBe(true);
  });
  it('spawns only what suits the place, inside the budget', () => {
    const place = { biome: () => biomeIndex('meadow'), height: () => 5, water: () => null, slope: () => 0.1, limit: 1800 };
    const h = new Herd(7, place);
    const s = world({ player: { x: 0, y: 5, z: 0 }, height: () => 5 });
    for (let t = 0; t < 600; t++) h.update(0.1, s, 8, 0);
    expect(h.animals.length).toBeGreaterThan(3);
    expect(h.animals.length).toBeLessThanOrEqual(MAX_ANIMALS);
    for (const a of h.animals) expect(a.species.biomes).toContain('meadow');
  });
  it('forgets animals left far behind', () => {
    const place = { biome: () => biomeIndex('meadow'), height: () => 5, water: () => null, slope: () => 0.1, limit: 1800 };
    const h = new Herd(7, place);
    h.spawn(speciesById('duskhorn'), 0, 0);
    h.update(1, world({ player: { x: 1500, y: 0, z: 1500 } }), 3, 0);
    expect(h.animals.every((a) => Math.hypot(a.x, a.z) > 300)).toBe(true);
  });
});
