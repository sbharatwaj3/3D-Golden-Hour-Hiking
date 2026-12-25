import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canStep, eyeHeight, EYE, newPlayer, updatePlayer, type Ground, type MoveInput } from '../src/game/player';

const ground = (o: Partial<Ground> = {}): Ground => ({ height: () => 0, water: () => null, solids: () => [], climb: 0.8, limit: 1000, load: 1, ...o });
const input = (o: Partial<MoveInput> = {}): MoveInput => ({ forward: 0, side: 0, sprint: false, crouch: false, jump: false, ...o });
const run = (p: ReturnType<typeof newPlayer>, i: MoveInput, g: Ground, s: number): void => { for (let t = 0; t < s; t += 1 / 60) updatePlayer(p, i, g, 1 / 60); };

describe('walking', () => {
  it('goes where it looks', () => {
    const p = newPlayer(0, 0, 0);
    run(p, input({ forward: 1 }), ground(), 2);
    expect(p.z).toBeLessThan(-4);
    expect(Math.abs(p.x)).toBeLessThan(1e-6);
    const q = newPlayer(0, 0, 0, -Math.PI / 2);
    run(q, input({ forward: 1 }), ground(), 2);
    expect(q.x).toBeGreaterThan(4);
  });
  it('diagonal steps are not faster', () => {
    const p = newPlayer(0, 0, 0);
    run(p, input({ forward: 1, side: 1 }), ground(), 1);
    expect(Math.hypot(p.x, p.z)).toBeLessThan(2.7);
  });
  it('sprinting is faster and tiring', () => {
    const a = newPlayer(0, 0, 0);
    const b = newPlayer(0, 0, 0);
    run(a, input({ forward: 1 }), ground(), 3);
    run(b, input({ forward: 1, sprint: true }), ground(), 3);
    expect(-b.z).toBeGreaterThan(-a.z * 1.7);
    expect(b.stamina).toBeLessThan(a.stamina);
  });
  it('boots decide which slopes can be climbed', () => {
    const slope = (g: number) => (_x: number, z: number): number => -z * g;
    const climb = (grade: number, boots: number): number => {
      const p = newPlayer(0, 0, 0);
      run(p, input({ forward: 1 }), ground({ height: slope(grade), climb: boots }), 3);
      return -p.z;
    };
    expect(climb(1, 0.8)).toBeLessThan(0.1);
    expect(climb(1, 1.08)).toBeGreaterThan(2);
    expect(climb(0.4, 0.8)).toBeGreaterThan(3);
  });
  it('never climbs above the boot limit', () => fc.assert(fc.property(fc.double({ min: 0.81, max: 5, noNaN: true }), (g) => void expect(canStep(ground({ height: (_x, z) => -z * g }), 0, 0, 0, 0, -0.05)).toBe(false))));
  it('stops at deep water but wades through shallows', () => {
    const lake = (d: number): Ground => ground({ height: (_x, z) => (z < -5 ? -d : 0), water: (_x, z) => (z < -5 ? 0 : null) });
    const p = newPlayer(0, 0, 0);
    run(p, input({ forward: 1 }), lake(3), 6);
    expect(p.z).toBeGreaterThan(-5.5);
    const q = newPlayer(0, 0, 0);
    run(q, input({ forward: 1 }), lake(0.4), 8);
    expect(q.z).toBeLessThan(-8);
  });
  it('stays on the map', () => {
    const p = newPlayer(0, 0, -995);
    run(p, input({ forward: 1, sprint: true }), ground(), 6);
    expect(p.z).toBeGreaterThanOrEqual(-1000);
  });
  it('walks around trees, not through them', () => {
    const p = newPlayer(0, 0, 0);
    run(p, input({ forward: 1 }), ground({ solids: () => [{ x: 0.05, z: -3, r: 0.3 }] }), 1.5);
    expect(Math.hypot(p.x - 0.05, p.z + 3)).toBeGreaterThanOrEqual(0.59);
  });
  it('jumps and lands', () => {
    const p = newPlayer(0, 0, 0);
    updatePlayer(p, input({ jump: true }), ground(), 1 / 60);
    let top = 0;
    for (let i = 0; i < 90; i++) {
      updatePlayer(p, input(), ground(), 1 / 60);
      top = Math.max(top, p.y);
    }
    expect(top).toBeGreaterThan(0.4);
    expect(p.y).toBe(0);
    expect(p.grounded).toBe(true);
  });
  it('follows the ground downhill without hopping', () => {
    const g = ground({ height: (_x, z) => z * 0.5 });
    const p = newPlayer(0, 0, 0);
    for (let i = 0; i < 120; i++) {
      updatePlayer(p, input({ forward: 1 }), g, 1 / 60);
      expect(p.grounded).toBe(true);
    }
    expect(p.y).toBeCloseTo(p.z * 0.5, 0);
  });
  it('crouching lowers the eyes and the pace', () => {
    const p = newPlayer(0, 0, 0);
    run(p, input({ forward: 1, crouch: true }), ground(), 2);
    expect(eyeHeight(p)).toBeLessThan(EYE - 0.7);
    expect(p.speed).toBeLessThan(1.3);
  });
});
