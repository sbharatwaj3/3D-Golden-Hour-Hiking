import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BIOMES, biomeIndex, biomeWeights, classifyBiome, type Climate } from '../src/world/biomes';

const climate = fc.record({
  height: fc.double({ min: 0, max: 900, noNaN: true }),
  moisture: fc.double({ min: 0, max: 1, noNaN: true }),
  temperature: fc.double({ min: -15, max: 35, noNaN: true }),
  coast: fc.double({ min: 0, max: 1, noNaN: true }),
});
const name = (c: Climate): string => BIOMES[classifyBiome(c)]!.id;

describe('biome rules', () => {
  it('weights are a partition of one', () => fc.assert(fc.property(climate, (c) => {
    const w = Array.from(biomeWeights(c));
    for (const v of w) expect(v).toBeGreaterThanOrEqual(0);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  })));
  it('very high ground is always alpine', () => fc.assert(fc.property(climate, (c) => void expect(name({ ...c, height: 400 + c.height })).toBe('alpine'))));
  it('freezing ground is always alpine', () => fc.assert(fc.property(climate, (c) => void expect(name({ ...c, temperature: -Math.abs(c.temperature) })).toBe('alpine'))));
  it('wetland is only ever low and wet', () => fc.assert(fc.property(climate, (c) => {
    if (name(c) !== 'wetland') return;
    expect(c.height).toBeLessThan(40);
    expect(c.moisture).toBeGreaterThan(0.6);
  }), { numRuns: 1000 }));
  it('canyon is only ever dry and warm', () => fc.assert(fc.property(climate, (c) => {
    if (name(c) !== 'canyon') return;
    expect(c.moisture).toBeLessThan(0.36);
    expect(c.temperature).toBeGreaterThan(14);
  }), { numRuns: 1000 }));
  it.each([
    ['alpine', { height: 600, moisture: 0.5, temperature: -4, coast: 0 }],
    ['forest', { height: 120, moisture: 0.65, temperature: 11, coast: 0 }],
    ['meadow', { height: 90, moisture: 0.4, temperature: 13, coast: 0 }],
    ['canyon', { height: 120, moisture: 0.15, temperature: 24, coast: 0 }],
    ['coast', { height: 30, moisture: 0.5, temperature: 14, coast: 1 }],
    ['wetland', { height: 9, moisture: 0.85, temperature: 13, coast: 0 }],
  ] as const)('recognises %s', (id, c) => expect(name(c)).toBe(id));
  it('finds biomes by id', () => BIOMES.forEach((b, i) => expect(biomeIndex(b.id)).toBe(i)));
  it('has ground colours in range', () => {
    for (const b of BIOMES) for (const v of [...b.ground, ...b.accent, ...b.rock]) expect(v > 0 && v < 1).toBe(true);
  });
});
