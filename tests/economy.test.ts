import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buy, canBuy, climbLimit, droneBattery, earn, SHOP, type Purse } from '../src/game/shop';
import { allOffers, MAGAZINES, magazineById, offerFor } from '../src/game/magazines';
import { paceFactor, rankFor, renownFor, updateStamina, MAX_STAMINA } from '../src/game/progression';
import { scorePhoto } from '../src/scoring/score';
import { baseFacts, scene } from './photoHelpers';

const purse = (money: number, o: Partial<Purse> = {}): Purse => ({ money, lenses: ['trailhand'], gear: [], film: {}, ...o });
const item = fc.constantFrom(...SHOP.map((s) => s.id), 'nonsense');

describe('shop', () => {
  it('money never goes negative, whatever is bought or earned', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 5000 }), fc.array(fc.oneof(item, fc.double({ min: -500, max: 500, noNaN: true })), { maxLength: 60 }), (start, steps) => {
      let p = purse(start);
      for (const s of steps) {
        p = typeof s === 'string' ? buy(p, s) : earn(p, s);
        expect(p.money).toBeGreaterThanOrEqual(0);
        expect(Number.isInteger(p.money)).toBe(true);
      }
    }), { numRuns: 300 });
  });
  it('a purchase costs exactly its price', () => fc.assert(fc.property(fc.integer({ min: 0, max: 5000 }), item, (m, id) => {
    const before = purse(m);
    const after = buy(before, id);
    if (canBuy(before, id)) expect(after).toBe(before);
    else expect(before.money - after.money).toBe(SHOP.find((s) => s.id === id)!.price);
  })));
  it('gear and lenses are bought once, film as often as you like', () => {
    let p = buy(purse(5000), 'lantern');
    expect(canBuy(p, 'lantern')).toBe('owned');
    p = buy(buy(p, 'slate'), 'slate');
    expect(p.film.slate).toBe(2);
  });
  it('some gear needs other gear first', () => {
    expect(canBuy(purse(5000), 'boots2')).toBe('needs');
    expect(canBuy(purse(5000, { gear: ['boots1'] }), 'boots2')).toBeNull();
  });
  it('says why it refuses', () => {
    expect(canBuy(purse(1), 'tent')).toBe('money');
    expect(canBuy(purse(1), 'moon')).toBe('unknown');
  });
  it('better boots climb steeper', () => {
    expect(climbLimit(['boots1'])).toBeGreaterThan(climbLimit([]));
    expect(climbLimit(['boots1', 'boots2'])).toBeGreaterThan(climbLimit(['boots1']));
  });
  it('spare cells double the drone battery', () => expect(droneBattery(['batteries'])).toBe(droneBattery([]) * 2));
  it('has unique ids and fair prices', () => {
    expect(new Set(SHOP.map((s) => s.id)).size).toBe(SHOP.length);
    for (const s of SHOP) expect(s.price).toBeGreaterThan(0);
  });
});

describe('magazines', () => {
  const fox = (): ReturnType<typeof scorePhoto> => scorePhoto(scene({ animal: { species: 'embertail', x: 0.66, y: 0.6, size: 0.12 } }), baseFacts({ animals: [{ species: 'embertail', name: 'Embertail', rarity: 'uncommon', state: 'alert', moving: false, speed: 0, distance: 12 }] }));
  it('offers are never negative', () => fc.assert(fc.property(fc.double({ min: -30, max: 60, noNaN: true }), fc.double({ min: 0, max: 40, noNaN: true }), fc.integer({ min: 0, max: 30 }), (e, roll, sold) => {
    const f = baseFacts({ sunElevation: e, roll });
    const c = scorePhoto(scene(), f);
    for (const m of MAGAZINES) expect(offerFor(m, c, f, sold).price).toBeGreaterThanOrEqual(0);
  })));
  it('a better picture never earns less', () => fc.assert(fc.property(fc.double({ min: 0, max: 20, noNaN: true }), fc.double({ min: 0, max: 20, noNaN: true }), (a, b) => {
    const price = (roll: number): number => offerFor(MAGAZINES[0]!, scorePhoto(scene(), baseFacts({ roll })), baseFacts({ roll })).price;
    expect(price(Math.min(a, b))).toBeGreaterThanOrEqual(price(Math.max(a, b)));
  })));
  it('grow bored of the same photographer', () => {
    const c = fox();
    const m = magazineById('furrow')!;
    expect(offerFor(m, c, baseFacts(), 5).price).toBeLessThan(offerFor(m, c, baseFacts(), 0).price);
  });
  it('the animal magazine pays best for animals', () => {
    const c = fox();
    expect(allOffers(c, baseFacts())[0]!.magazine.id).toBe('furrow');
  });
  it('the film magazine refuses digital', () => {
    const c = scorePhoto(scene({ trail: true }), baseFacts());
    expect(offerFor(magazineById('emulsion')!, c, baseFacts()).price).toBe(0);
    expect(offerFor(magazineById('emulsion')!, c, baseFacts({ medium: 'film' })).price).toBeGreaterThan(0);
  });
  it('sorts offers from best to worst', () => {
    const o = allOffers(fox(), baseFacts());
    for (let i = 1; i < o.length; i++) expect(o[i]!.price).toBeLessThanOrEqual(o[i - 1]!.price);
  });
});

describe('stamina and renown', () => {
  const effort = fc.record({ moving: fc.boolean(), sprinting: fc.boolean(), grade: fc.double({ min: -2, max: 2, noNaN: true }), load: fc.double({ min: 0.5, max: 1, noNaN: true }) });
  it('stamina stays in range', () => fc.assert(fc.property(fc.double({ min: 0, max: 100, noNaN: true }), effort, fc.double({ min: 0, max: 30, noNaN: true }), (s, e, dt) => {
    const v = updateStamina(s, e, dt);
    expect(v >= 0 && v <= MAX_STAMINA).toBe(true);
  })));
  it('resting restores and sprinting uphill drains', () => {
    expect(updateStamina(50, { moving: false, sprinting: false, grade: 0, load: 1 }, 1)).toBeGreaterThan(50);
    expect(updateStamina(50, { moving: true, sprinting: true, grade: 0.5, load: 1 }, 1)).toBeLessThan(45);
  });
  it('a lighter pack tires you less', () => expect(updateStamina(50, { moving: true, sprinting: false, grade: 0.6, load: 0.5 }, 1)).toBeGreaterThan(updateStamina(50, { moving: true, sprinting: false, grade: 0.6, load: 1 }, 1)));
  it('steeper is slower', () => fc.assert(fc.property(fc.double({ min: 0, max: 1.4, noNaN: true }), (g) => void expect(paceFactor(100, g + 0.1)).toBeLessThanOrEqual(paceFactor(100, g)))));
  it('ranks climb with renown', () => {
    expect(rankFor(0).name).toBe('Weekend walker');
    expect(rankFor(1e6)).toEqual({ name: 'Legend with muddy boots', next: null });
  });
  it('repeating a subject earns less renown', () => expect(renownFor(80, 4)).toBeLessThan(renownFor(80, 0)));
});
