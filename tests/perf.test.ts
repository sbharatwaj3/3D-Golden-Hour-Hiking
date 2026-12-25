import { describe, expect, it } from 'vitest';
import { computeSky } from '../src/sky/atmosphere';
import { Herd } from '../src/game/wildlife/herd';
import { speciesById } from '../src/game/wildlife/species';
import { scorePhoto } from '../src/scoring/score';
import { histogram } from '../src/camera/exposure';
import { buildChunk } from '../src/world/chunk';
import { plantBig, plantSmall } from '../src/world/foliage';
import { selectChunks } from '../src/world/lod';
import { generateWorld } from '../src/world/worldgen';
import { makeRng } from '../src/world/rng';
import { worldFor } from './helpers';
import { baseFacts, scene } from './photoHelpers';

/** Median of several runs after a warm-up, so one busy moment on the machine does not fail the test. */
function median(runs: number, f: (i: number) => void): number {
  for (let i = 0; i < 3; i++) f(i);
  const t = Array.from({ length: runs }, (_, i) => {
    const t0 = performance.now();
    f(i + 3);
    return performance.now() - t0;
  }).sort((a, b) => a - b);
  return t[Math.floor(runs / 2)]!;
}

describe('performance budgets', () => {
  const w = worldFor(5);
  it('builds a terrain chunk in under 60 ms', () => expect(median(9, (i) => buildChunk(w, i * 128 - 640, 128, 128))).toBeLessThan(60));
  it('plants a 128 m tree cell in under 40 ms', () => expect(median(9, (i) => plantBig(w, i - 5, 1))).toBeLessThan(40));
  it('plants a 32 m grass cell in under 80 ms', () => expect(median(9, (i) => plantSmall(w, i - 5, 1))).toBeLessThan(80));
  it('generates a whole world in under 15 s', () => {
    const t0 = performance.now();
    generateWorld(31337);
    expect(performance.now() - t0).toBeLessThan(15_000);
  });
  it('scores a 1080p photo in under 250 ms', () => {
    const s = scene({ width: 1920, height: 1080, trail: true, animal: { species: 'duskhorn', x: 0.66, y: 0.66, size: 0.1 } });
    const small = scene({ width: 480, height: 320, trail: true });
    const full = { ...s, mask: small.mask, maskWidth: 480, maskHeight: 320 };
    expect(median(7, () => scorePhoto(full, baseFacts()))).toBeLessThan(250);
  });
  it('scores a 1080p scoring buffer in under 250 ms', () => {
    const s = scene({ width: 1920, height: 1080, trail: true });
    expect(median(5, () => scorePhoto(s, baseFacts()))).toBeLessThan(250);
  });
  it('recomputes the sky in under 25 ms', () => expect(median(9, (i) => computeSky(i * 3, 1.2))).toBeLessThan(25));
  it('chooses chunks in under 1 ms', () => expect(median(21, (i) => selectChunks(i * 50, 200))).toBeLessThan(1));
  it('updates a full herd in under 4 ms', () => {
    const h = new Herd(1, { biome: () => 2, height: (x, z) => w.height(x, z), water: (x, z) => w.waterLevel(x, z), slope: (x, z) => w.slope(x, z), limit: 1800 });
    for (let i = 0; i < 12; i++) h.spawn(speciesById('duskhorn'), i * 9, 0);
    const env = { height: (x: number, z: number) => w.height(x, z), water: (x: number, z: number) => w.waterLevel(x, z), slope: (x: number, z: number) => w.slope(x, z), player: { x: 20, y: 0, z: 20 }, noise: 0.3, crouching: false, rain: 0, night: false, rng: makeRng(1) };
    expect(median(31, () => h.update(1 / 60, env, 12, 0))).toBeLessThan(4);
  });
  it('fills a preview histogram in under 3 ms', () => {
    const p = scene({ width: 96, height: 64 }).rgba;
    expect(median(21, () => histogram(p))).toBeLessThan(3);
  });
});
