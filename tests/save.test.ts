import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { loadSave, MIGRATIONS, newSave, SAVE_VERSION, serialise, type SaveGame } from '../src/game/save';
import { ALL_PHOTOS, filterAlbum, titleFor, type PhotoRecord } from '../src/game/album';
import { ACTION_LIST, clash, defaultKeys, defaultSettings, mergeSettings, PACES, remap } from '../src/game/settings';
import { scorePhoto } from '../src/scoring/score';
import { baseFacts, scene } from './photoHelpers';

const roundTrip = (s: SaveGame): SaveGame | null => loadSave(JSON.parse(serialise(s)));
const id = fc.stringMatching(/^[a-z][a-z0-9-]{0,11}$/);
const saveArb = fc.record({ name: id, seedText: id, hours: fc.double({ min: 0, max: 1e5, noNaN: true }), money: fc.nat(1e6), x: fc.double({ min: -2000, max: 2000, noNaN: true }), z: fc.double({ min: -2000, max: 2000, noNaN: true }), album: fc.uniqueArray(id), stamina: fc.double({ min: 0, max: 100, noNaN: true }), renown: fc.nat(1e5), film: fc.dictionary(id, fc.integer({ min: 1, max: 20 })), quests: fc.dictionary(id, fc.record({ keys: fc.uniqueArray(id), day: fc.nat(500), done: fc.boolean() })) }).map((r): SaveGame => {
  const s = newSave(r.name, r.seedText);
  return { ...s, hours: r.hours, purse: { ...s.purse, money: r.money, film: r.film }, player: { x: r.x, z: r.z, yaw: 1, pitch: 0.2 }, album: r.album, stamina: r.stamina, renown: r.renown, quests: r.quests };
});

describe('save format', () => {
  it('survives a round trip unchanged', () => fc.assert(fc.property(saveArb, (s) => void expect(roundTrip(s)).toEqual(JSON.parse(JSON.stringify(s))))));
  it('loading twice changes nothing more', () => fc.assert(fc.property(saveArb, (s) => {
    const once = roundTrip(s)!;
    expect(roundTrip(once)).toEqual(once);
  })));
  it('a fresh game keeps its unset position so the start camp is used', () => expect(roundTrip(newSave('A', 'b'))!.player.x).toBeNaN());
  it('has a migration for every old version', () => {
    for (let v = 1; v < SAVE_VERSION; v++) {
      expect(MIGRATIONS[v]).toBeTypeOf('function');
      expect(MIGRATIONS[v]!({ version: v }).version).toBe(v + 1);
    }
  });
  it('upgrades version 1 without losing money, time or place', () => fc.assert(fc.property(fc.nat(1e6), fc.double({ min: 0, max: 5000, noNaN: true }), fc.double({ min: -1500, max: 1500, noNaN: true }), id, (cash, time, rawX, seed) => {
    const x = rawX + 0; // JSON has no negative zero
    const s = loadSave({ version: 1, name: 'Old friend', seed, cash, time, x, z: 5, lenses: ['trailhand', 'lantern'], album: ['p1'] })!;
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.purse.money).toBe(cash);
    expect(s.hours).toBe(time);
    expect(s.player.x).toBe(x);
    expect(s.seedText).toBe(seed);
    expect(s.purse.lenses).toEqual(['trailhand', 'lantern']);
    expect(s.album).toEqual(['p1']);
    expect(roundTrip(s)).toEqual(s);
  })));
  it('upgrades version 2', () => {
    const s = loadSave({ version: 2, name: 'B', seedText: 'old-wood', hours: 30, player: { x: 1, z: 2 }, purse: { money: 50, lenses: ['trailhand'], gear: ['tent'] } })!;
    expect(s.purse.gear).toEqual(['tent']);
    expect(s.camera.lens).toBe('trailhand');
  });
  it('upgrades version 3 quests from a list to a log', () => {
    const s = loadSave({ version: 3, name: 'C', seedText: 'q', hours: 30, player: {}, purse: { money: 500, lenses: [], gear: [], film: { slate: 2 } }, camera: {}, done: ['first', 'gold'] })!;
    expect(s.quests.first!.done).toBe(true);
    expect(s.quests.gold!.done).toBe(true);
    expect(s.purse.film.slate).toBe(2);
    expect(s.renown).toBe(250);
  });
  it('rejects things that are not saves', () => {
    for (const bad of [null, 5, 'x', [], {}, { version: 99 }, { version: 0 }, { version: 1.5 }]) expect(loadSave(bad)).toBeNull();
  });
  it('repairs damaged fields instead of crashing', () => fc.assert(fc.property(fc.dictionary(fc.constantFrom('hours', 'purse', 'player', 'camera', 'quests', 'album', 'tents', 'stamina', 'name', 'seedText', 'sold', 'contest', 'daily', 'subjects', 'latitude'), fc.jsonValue()), (junk) => {
    const s = loadSave({ ...junk, version: 4 })!;
    expect(s.purse.money).toBeGreaterThanOrEqual(0);
    expect(s.stamina >= 0 && s.stamina <= 100).toBe(true);
    expect(s.purse.lenses).toContain('trailhand');
    expect(Array.isArray(s.album)).toBe(true);
    expect(s.hours).toBeGreaterThanOrEqual(0);
  }), { numRuns: 300 }));
  it('takes away a lens the player does not own', () => {
    const s = newSave('D', 'e');
    s.camera.lens = 'longwatch';
    expect(roundTrip(s)!.camera.lens).toBe('trailhand');
  });
});

describe('album', () => {
  const photo = (n: number, o: Partial<PhotoRecord> = {}, f = {}): PhotoRecord => {
    const facts = baseFacts(f);
    return { id: `p${n}`, slot: 0, title: '', takenAt: n, width: 3, height: 2, facts, card: scorePhoto(scene(), facts), feedback: '', pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, hours: 0 }, rating: 0, soldTo: null, soldFor: 0, thumb: '', ...o };
  };
  const all = [photo(1), photo(2, { rating: 5 }), photo(3, { soldTo: 'trailpost' }, { medium: 'film', phase: 'night', biome: 'coast', sunElevation: -20 }), photo(4, {}, { roll: 25 })];
  it('shows everything, newest first', () => expect(filterAlbum(all, ALL_PHOTOS).map((p) => p.id)).toEqual(['p4', 'p3', 'p2', 'p1']));
  it('filters by medium, light, place, sale and stars', () => {
    const ids = (f: Partial<typeof ALL_PHOTOS>): string[] => filterAlbum(all, { ...ALL_PHOTOS, ...f }).map((p) => p.id);
    expect(ids({ medium: 'film' })).toEqual(['p3']);
    expect(ids({ phase: 'night' })).toEqual(['p3']);
    expect(ids({ biome: 'coast' })).toEqual(['p3']);
    expect(ids({ unsold: true })).not.toContain('p3');
    expect(ids({ minStars: 5 })).toEqual(['p2']);
    expect(ids({ subject: 'animal' })).toEqual([]);
  });
  it('sorts by score and rating', () => {
    const byScore = filterAlbum(all, { ...ALL_PHOTOS, sort: 'score' });
    for (let i = 1; i < byScore.length; i++) expect(byScore[i]!.card.total).toBeLessThanOrEqual(byScore[i - 1]!.card.total);
    expect(filterAlbum(all, { ...ALL_PHOTOS, sort: 'rating' })[0]!.id).toBe('p2');
  });
  it('does not reorder the original list', () => {
    filterAlbum(all, { ...ALL_PHOTOS, sort: 'score' });
    expect(all.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
  });
  it('names photos plainly', () => {
    const f = baseFacts();
    expect(titleFor(scorePhoto(scene(), f), f, 'Wildflower meadow')).toBe('Wildflower meadow at golden hour');
    const g = baseFacts({ phase: 'day', weather: 'fog', sunElevation: 30 });
    expect(titleFor(scorePhoto(scene(), g), g, 'Pine forest')).toBe('Pine forest in fog');
  });
});

describe('settings', () => {
  it('fill in anything missing or broken', () => fc.assert(fc.property(fc.jsonValue(), (junk) => {
    const s = mergeSettings(junk);
    expect(s.fov >= 50 && s.fov <= 90).toBe(true);
    expect((PACES as readonly number[]).includes(s.pace)).toBe(true);
    expect(Object.keys(s.keys)).toHaveLength(ACTION_LIST.length);
  })));
  it('survive a round trip', () => {
    const s = { ...defaultSettings(), quality: 'high' as const, look: 2, pace: 5 };
    expect(mergeSettings(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  const conflicts = (k: ReturnType<typeof defaultKeys>): string[] => ACTION_LIST.flatMap((a, i) => ACTION_LIST.slice(i + 1).filter((b) => k[a] === k[b] && clash(a, b)).map((b) => `${a}+${b}`));
  it('default keys have no conflicts', () => expect(conflicts(defaultKeys())).toEqual([]));
  it('remapping never creates a conflict or an unbound action', () => fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom(...ACTION_LIST), fc.constantFrom('KeyW', 'KeyE', 'KeyK', 'KeyQ', 'Space', 'F7', 'KeyM', 'Enter')), { maxLength: 40 }), (steps) => {
    let k = defaultKeys();
    for (const [a, code] of steps) {
      k = remap(k, a, code);
      expect(k[a]).toBe(code);
      for (const x of ACTION_LIST) expect(k[x]).toBeTruthy();
      expect(conflicts(k)).toEqual([]);
    }
  }), { numRuns: 500 }));
  it('swaps the two keys when one is taken', () => {
    const k = remap(defaultKeys(), 'map', 'KeyJ');
    expect(k.map).toBe('KeyJ');
    expect(k.journal).toBe('KeyM');
  });
});
