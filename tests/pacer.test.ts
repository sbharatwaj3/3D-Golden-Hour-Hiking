import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FramePacer } from '../src/render/pacer';

const run = (p: FramePacer, seconds: number, dt: (scale: number) => number): number => {
  let changes = 0;
  for (let t = 0; t < seconds; ) {
    const d = dt(p.scale);
    t += d;
    if (p.update(d)) changes++;
  }
  return changes;
};

describe('frame pacer', () => {
  it('leaves a fast machine at full resolution', () => {
    const p = new FramePacer();
    expect(run(p, 60, () => 1 / 60)).toBe(0);
    expect(p.scale).toBe(1);
  });
  it('finds a smaller picture that runs smoothly', () => {
    const p = new FramePacer();
    // Drawing time follows the number of pixels; the screen never shows more than 60 frames a second.
    const cost = (s: number): number => Math.max(1 / 60, 0.028 * s * s);
    run(p, 40, cost);
    expect(cost(p.scale)).toBeLessThan((1 / 60) * 1.25);
    expect(p.scale).toBeGreaterThan(0.6);
  });
  it('recovers when the load goes away', () => {
    const p = new FramePacer();
    run(p, 20, () => 0.03);
    expect(p.scale).toBeLessThan(1);
    run(p, 400, () => 1 / 60);
    expect(p.scale).toBe(1);
  });
  it('does not bounce up and down for ever', () => {
    const p = new FramePacer();
    const cost = (s: number): number => (s > 0.9 ? 0.024 : 1 / 60);
    run(p, 300, cost);
    expect(run(p, 300, cost)).toBeLessThan(10);
  });
  it('ignores pauses', () => {
    const p = new FramePacer();
    for (let i = 0; i < 100; i++) expect(p.update(2)).toBe(false);
  });
  it('stays within its limits', () => fc.assert(fc.property(fc.array(fc.double({ min: 0, max: 0.3, noNaN: true }), { maxLength: 2000 }), (list) => {
    const p = new FramePacer();
    for (const d of list) p.update(d);
    expect(p.scale >= p.lowest && p.scale <= 1).toBe(true);
  })));
});
