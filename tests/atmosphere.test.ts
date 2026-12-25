import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeSky, domeIlluminance, luminance, lutElevation, lutRow, LUT_H, LUT_W, sunTransmittance } from '../src/sky/atmosphere';
import { cloudyAmbient, keyLight, sceneLuminance } from '../src/sky/light';
import { evFromLuminance } from '../src/camera/exposure';

const elevation = fc.double({ min: -30, max: 89, noNaN: true });

describe('sunlight through air', () => {
  it('reddens as the sun sinks', () => {
    const ratio = (e: number): number => sunTransmittance(e, 1)[0] / sunTransmittance(e, 1)[2];
    expect(ratio(60)).toBeLessThan(1.5);
    expect(ratio(8)).toBeGreaterThan(2);
    expect(ratio(2)).toBeGreaterThan(ratio(8) * 3);
  });
  it('never exceeds full sunlight', () => fc.assert(fc.property(elevation, fc.double({ min: 1, max: 5, noNaN: true }), (e, h) => {
    for (const v of sunTransmittance(e, h)) expect(v >= 0 && v <= 1).toBe(true);
  })));
  it('is dimmer in haze', () => expect(luminance(sunTransmittance(10, 4))).toBeLessThan(luminance(sunTransmittance(10, 1))));
  it('stops after sunset', () => expect(sunTransmittance(-2, 1)).toEqual([0, 0, 0]));
});

describe('sky dome', () => {
  it('gets darker as the sun sinks', () => fc.assert(fc.property(elevation, fc.double({ min: 0.1, max: 20, noNaN: true }), (e, d) => void expect(domeIlluminance(e - d)).toBeLessThanOrEqual(domeIlluminance(e)))));
  it('matches known twilight levels', () => {
    expect(domeIlluminance(-6)).toBeCloseTo(3.6, 1);
    expect(domeIlluminance(-18)).toBeLessThan(0.003);
  });
  it.each([50, 8, 0, -5, -14])('table at %d degrees is finite, positive and has the right total', (e) => {
    const s = computeSky(e, 1.5);
    expect(s.air).toHaveLength(LUT_W * LUT_H * 3);
    for (const v of s.air) expect(Number.isFinite(v) && v >= 0).toBe(true);
    const total = luminance(s.ambient);
    expect(total).toBeGreaterThan(domeIlluminance(e) * 0.6);
    expect(total).toBeLessThan(domeIlluminance(e) * 1.4);
  });
  it('is blue overhead by day and in blue hour', () => {
    for (const e of [50, -5]) {
      const s = computeSky(e, 1);
      const o = (LUT_H - 1) * LUT_W * 3;
      expect(s.air[o + 2]!).toBeGreaterThan(s.air[o]! * 1.5);
    }
  });
  it('glows warm at the horizon at sunset', () => {
    const s = computeSky(1, 1);
    const o = Math.round(lutRow(2)) * LUT_W * 3;
    expect(s.air[o]!).toBeGreaterThan(s.air[o + 2]! * 2);
  });
  it('maps rows and elevations both ways', () => {
    for (let y = 0; y < LUT_H; y++) expect(lutRow(lutElevation(y / (LUT_H - 1)))).toBeCloseTo(y, 6);
  });
});

describe('scene light', () => {
  const high = { elevation: 50, azimuth: 180 };
  const down = { elevation: -20, azimuth: 0 };
  it('uses the sun by day and the moon by night', () => {
    expect(keyLight(high, down, 0.5, 1, 0).source).toBe('sun');
    expect(keyLight(down, high, 0.5, 1, 0).source).toBe('moon');
  });
  it('a new moon gives almost no light', () => expect(luminance(keyLight(down, high, 0, 1, 0).color)).toBeLessThan(1e-6));
  it('thick cloud hides the sun', () => expect(luminance(keyLight(high, down, 0, 1, 1).color)).toBeLessThan(luminance(keyLight(high, down, 0, 1, 0).color) * 0.05));
  it('sunny daylight meters near EV 15', () => {
    const k = keyLight(high, down, 0, 1, 0.1);
    const ev = evFromLuminance(sceneLuminance(k, computeSky(50, 1).ambient));
    expect(ev).toBeGreaterThan(14);
    expect(ev).toBeLessThan(15.7);
  });
  it('overcast light is grey', () => {
    const a = cloudyAmbient(computeSky(40, 1).ambient, 40, 1, 0);
    expect(a[2] / a[0]).toBeLessThan(1.25);
  });
});
