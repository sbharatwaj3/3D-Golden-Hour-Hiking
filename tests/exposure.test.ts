import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { APERTURES, autoExpose, blackbody, evFromLuminance, evFromSettings, exposureScale, formatShutter, histogram, ISOS, luminanceFromEv, METERED_LEVEL, nearestStop, saturationLuminance, SHUTTERS, stepStop, whiteBalanceGains, type AutoLimits } from '../src/camera/exposure';

const aperture = fc.constantFrom(...APERTURES);
const shutter = fc.constantFrom(...SHUTTERS);
const iso = fc.constantFrom(...ISOS);

describe('exposure value', () => {
  // Textbook values.
  it.each([
    [1, 1, 100, 0],
    [16, 1 / 125, 100, 14.97],
    [8, 1 / 60, 100, 11.91],
    [2.8, 1 / 30, 1600, 3.88],
    [5.6, 1 / 250, 100, 12.94],
    [1.4, 30, 100, -3.94],
  ])('f/%d at %d s, ISO %d is EV %d', (n, t, i, ev) => expect(evFromSettings(n, t, i)).toBeCloseTo(ev, 1));
  it('sunny 16: f/16 at 1/ISO suits full sun', () => {
    for (const i of [100, 200, 400]) expect(evFromSettings(16, 1 / i, i)).toBeCloseTo(evFromSettings(16, 1 / 100, 100), 6);
  });
  it('doubling the time lowers EV by one', () => fc.assert(fc.property(aperture, shutter, iso, (n, t, i) => void expect(evFromSettings(n, t * 2, i)).toBeCloseTo(evFromSettings(n, t, i) - 1, 9))));
  it('doubling ISO lowers EV by one', () => fc.assert(fc.property(aperture, shutter, iso, (n, t, i) => void expect(evFromSettings(n, t, i * 2)).toBeCloseTo(evFromSettings(n, t, i) - 1, 9))));
  it('closing by a factor of root two raises EV by one', () => fc.assert(fc.property(aperture, shutter, iso, (n, t, i) => void expect(evFromSettings(n * Math.SQRT2, t, i)).toBeCloseTo(evFromSettings(n, t, i) + 1, 9))));
  it('equivalent exposures give equal EV', () => fc.assert(fc.property(aperture, shutter, iso, (n, t, i) => void expect(evFromSettings(n * Math.SQRT2, t * 2, i)).toBeCloseTo(evFromSettings(n, t, i), 9))));
  it('luminance and EV convert both ways', () => fc.assert(fc.property(fc.double({ min: -8, max: 20, noNaN: true }), (ev) => void expect(evFromLuminance(luminanceFromEv(ev))).toBeCloseTo(ev, 6))));
  it('a metered mid-tone always lands on the same level', () => fc.assert(fc.property(fc.double({ min: -6, max: 18, noNaN: true }), (ev) => void expect(luminanceFromEv(ev) * exposureScale(ev)).toBeCloseTo(METERED_LEVEL, 9))));
  it('saturation doubles per stop', () => expect(saturationLuminance(11) / saturationLuminance(10)).toBeCloseTo(2));
});

describe('dials', () => {
  it('steps stay on the dial', () => fc.assert(fc.property(shutter, fc.integer({ min: -80, max: 80 }), (t, d) => void expect((SHUTTERS as readonly number[]).includes(stepStop(SHUTTERS, t, d))).toBe(true))));
  it('finds the nearest stop', () => {
    expect(APERTURES[nearestStop(APERTURES, 5.7)]).toBe(5.6);
    expect(ISOS[nearestStop(ISOS, 1)]).toBe(50);
  });
  it.each([[1 / 125, '1/125'], [0.5, '0.5"'], [1, '1"'], [30, '30"']])('prints %d as %s', (t, s) => expect(formatShutter(t)).toBe(s));
  it('dials are sorted', () => {
    for (const list of [APERTURES, SHUTTERS, ISOS] as readonly (readonly number[])[]) for (let i = 1; i < list.length; i++) expect(list[i]!).toBeGreaterThan(list[i - 1]!);
  });
});

describe('automatic exposure', () => {
  const lim: AutoLimits = { minAperture: 2.8, maxAperture: 22, focal: 35, fixedIso: null, tripod: false };
  const start = { aperture: 5.6, shutter: 1 / 125, iso: 200 };
  it('program mode matches the meter in any daylight', () => fc.assert(fc.property(fc.double({ min: 5, max: 16, noNaN: true }), (ev) => {
    const r = autoExpose('P', start, ev, 0, lim);
    expect(Math.abs(evFromSettings(r.aperture, r.shutter, r.iso) - ev)).toBeLessThan(0.4);
  })));
  it('aperture priority keeps the aperture', () => fc.assert(fc.property(fc.constantFrom(...APERTURES.filter((a) => a >= 2.8)), fc.double({ min: 4, max: 15, noNaN: true }), (n, ev) => {
    const r = autoExpose('A', { ...start, aperture: n }, ev, 0, lim);
    expect(r.aperture).toBe(n);
    expect(Math.abs(evFromSettings(r.aperture, r.shutter, r.iso) - ev)).toBeLessThan(0.6);
  })));
  it('shutter priority keeps the shutter', () => fc.assert(fc.property(shutter, fc.double({ min: 0, max: 16, noNaN: true }), (t, ev) => void expect(autoExpose('S', { ...start, shutter: t }, ev, 0, lim).shutter).toBe(t))));
  it('manual mode touches nothing', () => expect(autoExpose('M', start, 3, 2, lim)).toEqual(start));
  it('compensation brightens', () => {
    const a = autoExpose('A', start, 12, 0, lim);
    const b = autoExpose('A', start, 12, 1, lim);
    expect(evFromSettings(b.aperture, b.shutter, b.iso)).toBeLessThan(evFromSettings(a.aperture, a.shutter, a.iso) - 0.6);
  });
  it('film keeps its speed', () => expect(autoExpose('P', start, 8, 0, { ...lim, fixedIso: 400 }).iso).toBe(400));
  it('never opens wider than the lens allows', () => fc.assert(fc.property(fc.constantFrom('P', 'A', 'S', 'M' as const), fc.double({ min: -6, max: 17, noNaN: true }), (m, ev) => void expect(autoExpose(m, { ...start, aperture: 1.4 }, ev, 0, lim).aperture).toBeGreaterThanOrEqual(2.8))));
  it('a tripod allows long exposures at low ISO', () => {
    const r = autoExpose('P', start, -2, 0, { ...lim, tripod: true });
    expect(r.shutter).toBeGreaterThan(1);
    expect(r.iso).toBeLessThanOrEqual(400);
  });
});

describe('histogram', () => {
  const picture = fc.uint8Array({ minLength: 4, maxLength: 400 }).map((a) => a.slice(0, a.length - (a.length % 4)));
  it('counts every pixel once', () => fc.assert(fc.property(picture, (p) => {
    const h = histogram(p);
    for (const c of [h.r, h.g, h.b, h.luma]) expect(c.reduce((a, b) => a + b, 0)).toBe(p.length / 4);
  })));
  it('warns about blown and crushed pixels', () => {
    const h = histogram(Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255, 128, 128, 128, 255, 255, 10, 10, 255]));
    expect(h.highlights).toBe(0.5);
    expect(h.shadows).toBe(0.25);
  });
  it('accepts an empty picture', () => expect(histogram(new Uint8Array()).highlights).toBe(0));
});

describe('white balance', () => {
  it('daylight is neutral', () => {
    for (const g of whiteBalanceGains(5500)) expect(g).toBeCloseTo(1, 6);
  });
  it('a low setting cools the picture and a high one warms it', () => {
    const cool = whiteBalanceGains(3200);
    const warm = whiteBalanceGains(8000);
    expect(cool[2]).toBeGreaterThan(cool[0]);
    expect(warm[0]).toBeGreaterThan(warm[2]);
  });
  it('gains are always positive and finite', () => fc.assert(fc.property(fc.double({ min: 1000, max: 20000, noNaN: true }), (k) => {
    for (const v of [...whiteBalanceGains(k), ...blackbody(k)]) expect(v > 0 && Number.isFinite(v)).toBe(true);
  })));
});
