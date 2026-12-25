import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { combine, scorePhoto, starsFor, WEIGHTS, type PartName } from '../src/scoring/score';
import { decodeDistance, encodeDistance, summariseMask, summariseTones } from '../src/scoring/frame';
import { balanceScore, depthScore, leadingLineScore, levelScore, skylineScore, thirdsScore } from '../src/scoring/composition';
import { scoreLight } from '../src/scoring/light';
import { scoreCraft, scoreExposure, scoreSharpness } from '../src/scoring/technique';
import { findSubject } from '../src/scoring/subject';
import { EDITOR, feedback } from '../src/scoring/editor';
import { MASK } from '../src/scoring/masks';
import { baseFacts, scene } from './photoHelpers';

const roll = fc.double({ min: 0, max: 90, noNaN: true });
const unit = fc.double({ min: 0, max: 1, noNaN: true });
const factsArb = fc.record({
  roll: fc.double({ min: -90, max: 90, noNaN: true }),
  pitch: fc.double({ min: -90, max: 90, noNaN: true }),
  focal: fc.double({ min: 14, max: 600, noNaN: true }),
  aperture: fc.double({ min: 1.4, max: 22, noNaN: true }),
  shutter: fc.double({ min: 1 / 4000, max: 30, noNaN: true }),
  iso: fc.integer({ min: 50, max: 12800 }),
  focus: fc.double({ min: 0.3, max: 5000, noNaN: true }),
  tripod: fc.boolean(),
  drone: fc.boolean(),
  medium: fc.constantFrom('film' as const, 'digital' as const),
  sunElevation: fc.double({ min: -60, max: 80, noNaN: true }),
  sunAngle: fc.double({ min: 0, max: 180, noNaN: true }),
  cloud: unit, fog: unit, rainbow: unit, aurora: unit, lightning: unit, godRays: unit, steadiness: unit,
}).map((o) => baseFacts(o));
const noise = fc.uint8Array({ minLength: 24 * 16 * 4, maxLength: 24 * 16 * 4 });

describe('photo score', () => {
  it('always lies between 0 and 100, even for random noise', () => {
    fc.assert(fc.property(noise, noise, factsArb, (rgba, mask, f) => {
      const c = scorePhoto({ width: 24, height: 16, rgba, mask, maskWidth: 24, maskHeight: 16 }, f);
      expect(c.total).toBeGreaterThanOrEqual(0);
      expect(c.total).toBeLessThanOrEqual(100);
      for (const v of Object.values(c.parts)) expect(v >= 0 && v <= 1).toBe(true);
    }), { numRuns: 300 });
  });
  it('a more level horizon never scores lower', () => {
    const s = scene();
    fc.assert(fc.property(roll, roll, (a, b) => {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      expect(scorePhoto(s, baseFacts({ roll: lo })).total).toBeGreaterThanOrEqual(scorePhoto(s, baseFacts({ roll: hi })).total);
    }));
  });
  it('tilting left or right costs the same', () => fc.assert(fc.property(roll, (r) => void expect(levelScore(r)).toBe(levelScore(-r)))));
  it('a better part never lowers the total', () => {
    const partsArb = fc.record({ composition: unit, light: unit, exposure: unit, sharpness: unit, subject: unit, craft: unit });
    fc.assert(fc.property(partsArb, fc.constantFrom<PartName>('composition', 'light', 'exposure', 'sharpness', 'subject', 'craft'), unit, unit, (p, k, up, m) => {
      expect(combine({ ...p, [k]: Math.min(1, p[k] + up) }, m * 12)).toBeGreaterThanOrEqual(combine(p, m * 12));
    }));
  });
  it('a moment never lowers the total', () => {
    const s = scene();
    for (const k of ['rainbow', 'lightning', 'aurora', 'godRays'] as const) expect(scorePhoto(s, baseFacts({ [k]: 1 })).total).toBeGreaterThanOrEqual(scorePhoto(s, baseFacts()).total);
  });
  it('weights add up to 100', () => expect(Object.values(WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100));
  it('a fine golden hour photo beats a tilted noon snapshot by a lot', () => {
    const good = scorePhoto(scene({ trail: true, animal: { species: 'embertail', x: 0.66, y: 0.6, size: 0.1 } }), baseFacts({ medium: 'film', mode: 'M', animals: [{ species: 'embertail', name: 'Embertail', rarity: 'uncommon', state: 'alert', moving: false, speed: 0, distance: 12 }] }));
    const bad = scorePhoto(scene({ skyline: 0.5, land: 230, sky: 255 }), baseFacts({ roll: 9, sunElevation: 60, sunAngle: 120 }));
    expect(good.total).toBeGreaterThan(75);
    expect(bad.total).toBeLessThan(45);
  });
  it('gives the same card for the same photo', () => expect(scorePhoto(scene(), baseFacts())).toEqual(scorePhoto(scene(), baseFacts())));
  it.each([[95, 5], [88, 5], [80, 4], [61, 3], [50, 2], [10, 1], [0, 1]])('%d points are %d stars', (t, s) => expect(starsFor(t)).toBe(s));
});

describe('composition', () => {
  it('thirds beat the centre and the corners', () => {
    expect(thirdsScore(1 / 3, 2 / 3)).toBe(1);
    expect(thirdsScore(0.5, 0.5)).toBeLessThan(0.6);
    expect(thirdsScore(0, 0)).toBeLessThan(0.1);
  });
  it('moving closer to a power point never hurts', () => fc.assert(fc.property(fc.double({ min: 0, max: Math.PI / 2, noNaN: true }), unit, unit, (a, p, q) => {
    const lo = Math.min(p, q) * 0.3;
    const hi = Math.max(p, q) * 0.3;
    expect(thirdsScore(1 / 3 - Math.cos(a) * lo, 1 / 3 - Math.sin(a) * lo)).toBeGreaterThanOrEqual(thirdsScore(1 / 3 - Math.cos(a) * hi, 1 / 3 - Math.sin(a) * hi) - 1e-12);
  })));
  it('a centred skyline is forgiven when water mirrors it', () => expect(skylineScore(0.5, true)).toBeGreaterThan(skylineScore(0.5, false)));
  it('level score falls steadily', () => fc.assert(fc.property(roll, fc.double({ min: 0, max: 10, noNaN: true }), (r, d) => void expect(levelScore(r + d)).toBeLessThanOrEqual(levelScore(r)))));
  it('finds a trail that leads into the frame', () => {
    const m = (trail: boolean) => { const s = scene({ trail }); return summariseMask(s.mask, s.maskWidth, s.maskHeight); };
    expect(leadingLineScore(m(true).lines, { x: 0.66, y: 0.33 })).toBeGreaterThan(0.6);
    expect(leadingLineScore(m(false).lines, { x: 0.66, y: 0.33 })).toBe(0);
  });
  it('a trail makes the composition better', () => expect(scorePhoto(scene({ trail: true }), baseFacts()).parts.composition).toBeGreaterThan(scorePhoto(scene(), baseFacts()).parts.composition));
  it('balance prefers weight near the middle', () => expect(balanceScore({ weightX: 0.5, weightY: 0.5 })).toBeGreaterThan(balanceScore({ weightX: 0.9, weightY: 0.2 })));
  it('depth wants near, middle and far', () => {
    expect(depthScore([0.3, 0.3, 0.4])).toBe(1);
    expect(depthScore([1, 0, 0])).toBeCloseTo(1 / 3);
  });
  it('looking straight down from a drone ignores the horizon', () => expect(scorePhoto(scene(), baseFacts({ drone: true, pitch: -88, roll: 40 })).composition.level).toBe(1));
});

describe('scoring buffer', () => {
  it('stores distance within one percent', () => fc.assert(fc.property(fc.double({ min: 0.5, max: 12000, noNaN: true }), (d) => void expect(Math.abs(decodeDistance(...encodeDistance(d)) / d - 1)).toBeLessThan(0.01))));
  it('measures regions, skyline and distance', () => {
    const s = scene({ skyline: 0.4, animal: { species: 'bellhoof', x: 0.3, y: 0.7, size: 0.12, distance: 40 } });
    const m = summariseMask(s.mask, s.maskWidth, s.maskHeight);
    expect(m.skyline).toBeCloseTo(0.4, 1);
    const goat = findSubject(m, baseFacts()).region!;
    expect(goat.cx).toBeCloseTo(0.3, 1);
    expect(goat.cy).toBeCloseTo(0.7, 1);
    expect(goat.distance).toBeCloseTo(40, 0);
    expect(m.regions.get(MASK.sky)!.area).toBeCloseTo(0.4, 1);
  });
  it('region areas add up to one', () => {
    const s = scene({ waterfall: true });
    const m = summariseMask(s.mask, s.maskWidth, s.maskHeight);
    expect([...m.regions.values()].reduce((a, r) => a + r.area, 0)).toBeCloseTo(1, 6);
  });
  it('has no skyline under a closed canopy', () => expect(summariseMask(scene({ skyline: 0 }).mask, 120, 80).skyline).toBeNull());
  it('reads tones', () => {
    const t = summariseTones(Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1);
    expect(t.highlights).toBe(0.5);
    expect(t.shadows).toBe(0.5);
    expect(t.mean).toBeCloseTo(0.5, 1);
  });
});

describe('subject', () => {
  const kind = (o: Parameters<typeof scene>[0], f = baseFacts()): string => { const s = scene(o); return findSubject(summariseMask(s.mask, 120, 80), f).kind; };
  it('prefers an animal, then a waterfall, then the view', () => {
    expect(kind({ waterfall: true, animal: { species: 'duskhorn', x: 0.6, y: 0.7, size: 0.1 } })).toBe('animal');
    expect(kind({ waterfall: true })).toBe('waterfall');
    expect(kind({})).toBe('landscape');
  });
  it('rarer animals score higher', () => {
    const score = (species: string): number => scorePhoto(scene({ animal: { species, x: 0.66, y: 0.66, size: 0.12 } }), baseFacts()).parts.subject;
    expect(score('paleduskhorn')).toBeGreaterThan(score('bellhoof'));
    expect(score('bellhoof')).toBeGreaterThan(score('embertail'));
    expect(score('embertail')).toBeGreaterThan(score('duskhorn'));
  });
  it('bigger in the frame is better, up to a point', () => {
    const score = (size: number): number => scorePhoto(scene({ animal: { species: 'embertail', x: 0.66, y: 0.66, size } }), baseFacts()).parts.subject;
    expect(score(0.12)).toBeGreaterThan(score(0.03));
  });
});

describe('light', () => {
  const t = summariseTones(scene().rgba, 120, 80);
  const at = (o: Parameters<typeof baseFacts>[0]): number => scoreLight(baseFacts(o), t).score;
  it('golden hour beats noon', () => expect(at({ sunElevation: 4 })).toBeGreaterThan(at({ sunElevation: 60 }) + 0.2));
  it('blue hour beats noon', () => expect(at({ sunElevation: -5 })).toBeGreaterThan(at({ sunElevation: 60 })));
  it('cloud steals golden light', () => expect(at({ sunElevation: 4, cloud: 1 })).toBeLessThan(at({ sunElevation: 4, cloud: 0.1 })));
  it('god rays, backlight and lightning add to it', () => {
    expect(at({ sunElevation: 20, godRays: 1 })).toBeGreaterThan(at({ sunElevation: 20 }));
    expect(at({ sunElevation: 4, sunAngle: 15 })).toBeGreaterThan(at({ sunElevation: 4, sunAngle: 120 }));
    expect(at({ sunElevation: 40, lightning: 1, weather: 'storm', cloud: 1 })).toBeGreaterThan(at({ sunElevation: 40, weather: 'storm', cloud: 1 }));
  });
});

describe('exposure and technique', () => {
  const expo = (land: number, sky: number, sunElevation = 20): number => scoreExposure(summariseTones(scene({ land, sky }).rgba, 120, 80), { sunElevation, offset: 0 });
  it('a clean exposure beats dark and blown ones', () => {
    expect(expo(95, 190)).toBeGreaterThan(0.85);
    expect(expo(5, 20)).toBeLessThan(0.45);
    expect(expo(240, 255)).toBeLessThan(0.5);
  });
  it('night pictures may stay dark', () => expect(expo(18, 50, -20)).toBeGreaterThan(expo(18, 50, 30)));
  const landscape = findSubject(summariseMask(scene().mask, 120, 80), baseFacts());
  const layers = [0.3, 0.3, 0.4];
  it('stopping down brings a landscape into focus', () => expect(scoreSharpness(landscape, baseFacts({ aperture: 11, focal: 24, focus: 5 }), layers).score).toBeGreaterThan(scoreSharpness(landscape, baseFacts({ aperture: 1.4, focal: 50, focus: 3 }), layers).score));
  it('slow hand-held shots blur and a tripod fixes that', () => {
    const f = { shutter: 0.5, focal: 100, focus: 40, aperture: 11 };
    const hand = scoreSharpness(landscape, baseFacts(f), [0, 1, 0]);
    expect(hand.cause).toBe('shake');
    expect(scoreSharpness(landscape, baseFacts({ ...f, tripod: true }), [0, 1, 0]).score).toBeGreaterThan(hand.score);
  });
  it('a faster shutter never blurs more', () => fc.assert(fc.property(fc.double({ min: 0.0005, max: 4, noNaN: true }), fc.double({ min: 1, max: 20, noNaN: true }), (s, k) => void expect(scoreSharpness(landscape, baseFacts({ shutter: s / k }), layers).score).toBeGreaterThanOrEqual(scoreSharpness(landscape, baseFacts({ shutter: s }), layers).score - 1e-9))));
  it('notices silky water', () => {
    const fall = findSubject(summariseMask(scene({ waterfall: true }).mask, 120, 80), baseFacts());
    expect(scoreSharpness(fall, baseFacts({ shutter: 1, tripod: true, focus: 20 }), layers).silky).toBe(true);
    expect(scoreSharpness(fall, baseFacts({ shutter: 1 / 60, focus: 20 }), layers).silky).toBe(false);
  });
  it('film earns more craft than digital', () => expect(scoreCraft(baseFacts({ medium: 'film' }), false)).toBeGreaterThan(scoreCraft(baseFacts({ medium: 'digital' }), false) + 0.3));
});

describe('the editor', () => {
  it('names the tilt in degrees', () => {
    const f = baseFacts({ roll: 4.1 });
    expect(feedback(scorePhoto(scene(), f), f)).toMatch(/ 4 degrees/);
    expect(feedback(scorePhoto(scene(), f), f)).toMatch(/but /);
  });
  it('complains about hand shake', () => {
    const f = baseFacts({ shutter: 1, focal: 70, sunElevation: 40 });
    expect(feedback(scorePhoto(scene(), f), f)).toMatch(/shake/);
  });
  it('does not ask for a low sun at midnight', () => {
    const f = baseFacts({ sunElevation: -30, phase: 'night', cloud: 1 });
    expect(feedback(scorePhoto(scene({ land: 40, sky: 60 }), f), f)).not.toMatch(/sun is low|Midday/i);
  });
  it('praises fog for being fog, not for warm light', () => {
    const f = baseFacts({ fog: 1, weather: 'fog', sunElevation: 6 });
    const text = feedback(scorePhoto(scene(), f), f);
    expect(text).toMatch(/fog/i);
    expect(text).not.toMatch(/warm light|last hour/);
  });
  it('is delighted by lightning', () => {
    const f = baseFacts({ lightning: 1, weather: 'storm' });
    expect(feedback(scorePhoto(scene(), f), f)).toMatch(/lightning|bolt/);
  });
  it('always writes a complete sentence', () => fc.assert(fc.property(noise, noise, factsArb, fc.integer(), (rgba, mask, f, seed) => {
    const c = scorePhoto({ width: 24, height: 16, rgba, mask, maskWidth: 24, maskHeight: 16 }, f);
    const t = feedback(c, f, seed);
    expect(t).toMatch(/^[A-Z].*\.$/);
    expect(t).not.toMatch(/undefined|NaN/);
    expect(feedback(c, f, seed)).toBe(t);
  })));
  it('has a name', () => expect(EDITOR.name).toBe('Odile Marsh'));
});
