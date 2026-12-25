import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { advanceRoll, autoWhiteBalance, DIGITAL, FILM_STOCKS, FRAMES_PER_ROLL, framesLeft, newRoll, sensorNoise, stockById, toneCurve } from '../src/camera/film';
import { blurCircle, depthOfField, horizontalFov, hyperfocal, LENSES, lensById, motionBlur, shakeBlur, SHARP_COC, verticalFov, vignetteAt } from '../src/camera/lenses';
import { CameraRig, defaultCamera } from '../src/camera/rig';
import { cropRect, PORTRAIT, portraitCrop } from '../src/camera/crop';
import { METERED_LEVEL } from '../src/camera/exposure';

describe('lenses', () => {
  it('cover 14 to 600 mm without a gap', () => {
    const all = [...LENSES].sort((a, b) => a.min - b.min);
    expect(all[0]!.min).toBe(14);
    expect(Math.max(...all.map((l) => l.max))).toBe(600);
    let reach = 14;
    for (const l of all) {
      expect(l.min).toBeLessThanOrEqual(reach);
      reach = Math.max(reach, l.max);
    }
  });
  it.each([[14, 104.3], [24, 73.7], [50, 39.6], [200, 10.3], [600, 3.44]])('%d mm sees %d degrees across', (f, deg) => expect(horizontalFov(f)).toBeCloseTo(deg, 0));
  it('longer lenses see less', () => fc.assert(fc.property(fc.double({ min: 14, max: 590, noNaN: true }), (f) => void expect(verticalFov(f + 1)).toBeLessThan(verticalFov(f)))));
  it('the focus plane is perfectly sharp', () => fc.assert(fc.property(fc.double({ min: 14, max: 600, noNaN: true }), fc.double({ min: 1.4, max: 22, noNaN: true }), fc.double({ min: 1, max: 500, noNaN: true }), (f, n, d) => void expect(blurCircle(f, n, d, d)).toBeCloseTo(0, 9))));
  it('blur grows with a wider aperture', () => fc.assert(fc.property(fc.double({ min: 24, max: 300, noNaN: true }), fc.double({ min: 1.5, max: 30, noNaN: true }), (f, focus) => void expect(blurCircle(f, 2, focus, focus * 3)).toBeGreaterThan(blurCircle(f, 4, focus, focus * 3)))));
  it('depth of field brackets the focus distance', () => fc.assert(fc.property(fc.double({ min: 14, max: 600, noNaN: true }), fc.double({ min: 1.4, max: 22, noNaN: true }), fc.double({ min: 1.5, max: 300, noNaN: true }), (f, n, d) => {
    const { near, far } = depthOfField(f, n, d);
    expect(near).toBeLessThanOrEqual(d + 1e-9);
    expect(far).toBeGreaterThanOrEqual(d - 1e-9);
    if (Number.isFinite(far) && far < 1e5) expect(blurCircle(f, n, d, far)).toBeCloseTo(SHARP_COC, 3);
  })));
  it('knows the textbook hyperfocal distance', () => expect(hyperfocal(35, 8)).toBeCloseTo(5.14, 1));
  it('focusing at the hyperfocal distance reaches infinity', () => expect(depthOfField(35, 8, hyperfocal(35, 8) + 0.01).far).toBe(Infinity));
  it('vignetting clears when stopped down', () => {
    for (const l of LENSES) expect(vignetteAt(l, l.fast * 2)).toBeLessThan(vignetteAt(l, l.fast));
  });
  it('hand shake follows the 1 / focal rule', () => {
    expect(shakeBlur(100, 1 / 100, false)).toBeCloseTo(SHARP_COC);
    expect(shakeBlur(100, 1 / 400, false)).toBeLessThan(SHARP_COC / 3);
    expect(shakeBlur(600, 30, true)).toBe(0);
  });
  it('fast subjects smear more', () => expect(motionBlur(200, 1 / 30, 8, 20)).toBeGreaterThan(motionBlur(200, 1 / 1000, 8, 20) * 20));
  it('falls back to the first lens for unknown ids', () => expect(lensById('nope').id).toBe('trailhand'));
});

describe('film', () => {
  it('has six stocks with unique names', () => {
    expect(FILM_STOCKS).toHaveLength(6);
    expect(new Set(FILM_STOCKS.map((s) => s.name)).size).toBe(6);
  });
  it.each([...FILM_STOCKS.map((s) => [s.name, s] as const), ['digital', DIGITAL] as const])('%s has a rising curve from black to white', (_n, s) => {
    expect(toneCurve(0, s)).toBe(0);
    let last = 0;
    for (let x = 0; x < 20; x += 0.01) {
      const y = toneCurve(x, s);
      expect(y).toBeGreaterThanOrEqual(last - 1e-9);
      expect(y).toBeLessThanOrEqual(1);
      last = y;
    }
    expect(last).toBeCloseTo(1, 5);
  });
  it.each(FILM_STOCKS.map((s) => [s.name, s] as const))('%s puts a metered mid-tone near middle grey', (_n, s) => {
    const y = toneCurve(METERED_LEVEL, s);
    expect(y).toBeGreaterThan(0.13);
    expect(y).toBeLessThan(0.24);
  });
  it('wide latitude keeps highlights longer', () => expect(toneCurve(2, stockById('tidewater'))).toBeLessThan(toneCurve(2, stockById('quartz'))));
  it('a roll gives exactly 36 frames', () => {
    let r = newRoll('slate');
    for (let i = 0; i < FRAMES_PER_ROLL; i++) {
      expect(framesLeft(r)).toBe(36 - i);
      r = advanceRoll(r)!;
    }
    expect(framesLeft(r)).toBe(0);
    expect(advanceRoll(r)).toBeNull();
    expect(advanceRoll(null)).toBeNull();
  });
  it('never counts past the roll', () => fc.assert(fc.property(fc.integer({ min: 0, max: 100 }), (n) => {
    let r = newRoll('slate');
    for (let i = 0; i < n; i++) r = advanceRoll(r) ?? r;
    expect(r.used).toBe(Math.min(n, 36));
  })));
  it('noise rises with ISO', () => expect(sensorNoise(6400)).toBeGreaterThan(sensorNoise(100) * 5));
  it('auto white balance leaves some warmth at sunset', () => {
    expect(autoWhiteBalance(3, 0)).toBeGreaterThan(4000);
    expect(autoWhiteBalance(3, 0)).toBeLessThan(5000);
    expect(autoWhiteBalance(50, 0)).toBe(5400);
    expect(autoWhiteBalance(-5, 0)).toBeGreaterThan(5500);
  });
});

describe('camera rig', () => {
  it('respects the lens when changing it', () => {
    const c = new CameraRig(defaultCamera());
    c.setLens('longwatch');
    expect(c.state.focal).toBe(200);
    expect(c.state.aperture).toBeGreaterThanOrEqual(5.6);
    c.zoom(10);
    expect(c.state.focal).toBe(600);
  });
  it('switches mode when a dial is turned by hand', () => {
    const c = new CameraRig(defaultCamera());
    c.stepAperture(1);
    expect(c.state.mode).toBe('A');
    c.stepShutter(1);
    expect(c.state.mode).toBe('M');
  });
  it('counts film frames and refuses an empty roll', () => {
    const c = new CameraRig(defaultCamera());
    expect(c.spendFrame()).toBe(true);
    expect(c.framesLeft).toBe(Infinity);
    c.loadFilm('quartz');
    expect(c.state.iso).toBe(50);
    for (let i = 0; i < 36; i++) expect(c.spendFrame()).toBe(true);
    expect(c.spendFrame()).toBe(false);
    expect(c.framesLeft).toBe(0);
  });
  it('film ignores the ISO and white balance dials', () => {
    const c = new CameraRig(defaultCamera());
    c.loadFilm('nightjar');
    c.stepIso(-5);
    c.state.whiteBalance = 9000;
    expect(c.state.iso).toBe(1600);
    expect(c.kelvin).toBe(3800);
  });
  it('meters to the scene', () => {
    const c = new CameraRig(defaultCamera());
    c.meter(13);
    expect(Math.abs(c.offset)).toBeLessThan(0.4);
    c.state.mode = 'M';
    c.meter(10);
    expect(c.offset).toBeLessThan(-2);
  });
  it('keeps night pictures darker than day pictures', () => {
    const c = new CameraRig(defaultCamera());
    c.state.tripod = true;
    c.meter(12);
    expect(c.meterEv).toBe(12);
    c.meter(-4);
    expect(c.meterEv).toBeGreaterThan(-3);
    expect(Math.abs(c.offset)).toBeLessThan(0.6);
  });
  it('keeps a hand-picked ISO until the mode is cycled', () => {
    const c = new CameraRig(defaultCamera());
    c.state.iso = 800;
    c.stepIso(0);
    c.meter(14);
    expect(c.state.iso).toBe(800);
    c.cycleMode();
    c.meter(14);
    expect(c.state.iso).toBe(100);
  });
  it('cycles white balance back to auto', () => {
    const c = new CameraRig(defaultCamera());
    for (let i = 0; i < 40 && (i === 0 || c.state.whiteBalance); i++) c.stepWhiteBalance(1);
    expect(c.state.whiteBalance).toBe(0);
  });
  it('compensation is limited to four stops', () => {
    const c = new CameraRig(defaultCamera());
    for (let i = 0; i < 50; i++) c.stepCompensation(1);
    expect(c.state.compensation).toBe(4);
  });
  it('cycles the self timer', () => {
    const c = new CameraRig(defaultCamera());
    const seen = [0, 1, 2].map(() => {
      c.cycleTimer();
      return c.state.timer;
    });
    expect(seen).toEqual([2, 10, 0]);
  });
});

describe('crops', () => {
  const size = fc.integer({ min: 10, max: 8000 });
  const unit = fc.double({ min: -0.5, max: 1.5, noNaN: true });
  it('stay inside the picture with the right shape', () => fc.assert(fc.property(size, size, unit, unit, (w, h, cx, cy) => {
    const r = portraitCrop(w, h, cx, cy);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(w + 1e-6);
    expect(r.y + r.height).toBeLessThanOrEqual(h + 1e-6);
    expect(r.width / r.height).toBeCloseTo(PORTRAIT.width / PORTRAIT.height, 6);
  })));
  it('use the full height of a landscape photo', () => {
    const r = portraitCrop(2400, 1600);
    expect(r).toEqual({ x: 560, y: 0, width: 1280, height: 1600 });
  });
  it('follow the subject until an edge stops them', () => {
    expect(portraitCrop(2400, 1600, 0.6).x).toBeCloseTo(800);
    expect(portraitCrop(2400, 1600, 1).x).toBe(1120);
  });
  it('fill the picture when shapes match', () => expect(cropRect(1080, 1350, 0.8)).toEqual({ x: 0, y: 0, width: 1080, height: 1350 }));
});
