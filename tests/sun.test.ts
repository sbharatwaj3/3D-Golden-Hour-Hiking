import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lightPhase, moonIllumination, moonPhase, moonPhaseName, moonPosition, solarTerms, sunCrossing, sunPosition, sunriseSunset, toVector, SYNODIC_MONTH } from '../src/sky/sun';
import { advance, dayOfYear, dayIndex, formatHour, hourOfDay, hoursUntil, weekIndex } from '../src/sky/clock';

const lat = fc.double({ min: -65, max: 65, noNaN: true });
const day = fc.integer({ min: 1, max: 365 });
const hour = fc.double({ min: 0, max: 23.999, noNaN: true });

describe('sun position', () => {
  // Declination from published almanac tables.
  it.each([
    ['1 January', 1, -23.0],
    ['21 January', 21, -20.0],
    ['11 February', 42, -14.2],
    ['20 March equinox', 79, 0],
    ['15 April', 105, 9.7],
    ['21 May', 141, 20.1],
    ['21 June solstice', 172, 23.44],
    ['1 August', 213, 18.0],
    ['22 September equinox', 265, 0.3],
    ['21 October', 294, -10.6],
    ['21 December solstice', 355, -23.44],
  ])('declination on %s is right within 1 degree', (_n, d, expected) => {
    expect(Math.abs(solarTerms(d).declination - expected)).toBeLessThan(1);
  });
  // Highest sun of the day: 90 - |latitude - declination|.
  it.each([
    ['equator at equinox', 0, 79, 90],
    ['40 N at June solstice', 40, 172, 73.44],
    ['40 N at December solstice', 40, 355, 26.56],
    ['51.5 N at June solstice', 51.5, 172, 61.94],
    ['51.5 N at December solstice', 51.5, 355, 15.06],
    ['65 N at June solstice', 65, 172, 48.44],
    ['34 S at December solstice', -34, 355, 79.44],
    ['23.44 N at June solstice', 23.44, 172, 90],
  ])('noon height at %s', (_n, la, d, expected) => {
    const noon = 12 - solarTerms(d).equationOfTime / 60;
    expect(Math.abs(sunPosition(la, d, noon).elevation - expected)).toBeLessThan(1);
  });
  // Almanac day lengths in hours.
  it.each([
    [0, 79, 12.1],
    [40, 172, 15.0],
    [40, 355, 9.33],
    [51.5, 172, 16.63],
    [51.5, 355, 7.83],
    [60, 172, 18.87],
  ])('day length at %d degrees on day %d', (la, d, hours) => {
    const r = sunriseSunset(la, d)!;
    expect(Math.abs(r.set - r.rise - hours)).toBeLessThan(0.15);
  });
  it.each([
    ['11 February', 42, -14.2],
    ['14 May', 134, 3.7],
    ['26 July', 207, -6.5],
    ['3 November', 307, 16.4],
  ])('equation of time on %s is right within a minute', (_n, d, expected) => {
    expect(Math.abs(solarTerms(d).equationOfTime - expected)).toBeLessThan(1);
  });
  it('rises due east and sets due west at the equinox', () => {
    const r = sunCrossing(45, 79, 0)!;
    expect(Math.abs(sunPosition(45, 79, r.rise).azimuth - 90)).toBeLessThan(1);
    expect(Math.abs(sunPosition(45, 79, r.set).azimuth - 270)).toBeLessThan(1);
  });
  it('stands due south at noon in the north and due north in the south', () => {
    const noon = 12 - solarTerms(100).equationOfTime / 60;
    expect(Math.abs(sunPosition(50, 100, noon).azimuth - 180)).toBeLessThan(1);
    const s = sunPosition(-40, 100, noon).azimuth;
    expect(Math.min(s, 360 - s)).toBeLessThan(1);
  });
  it('never climbs above the noon limit', () => fc.assert(fc.property(lat, day, hour, (la, d, h) => {
    const p = sunPosition(la, d, h);
    expect(p.elevation).toBeLessThanOrEqual(90 - Math.abs(la - solarTerms(d, h).declination) + 1e-6);
    expect(p.azimuth).toBeGreaterThanOrEqual(0);
    expect(p.azimuth).toBeLessThan(360);
  })));
  it('is at the horizon at the computed crossing', () => fc.assert(fc.property(lat, day, (la, d) => {
    const r = sunCrossing(la, d, 0);
    if (r) expect(Math.abs(sunPosition(la, d, r.set).elevation)).toBeLessThan(0.5);
  })));
  it('has midnight sun and polar night', () => {
    expect(sunriseSunset(75, 172)).toBeNull();
    expect(sunPosition(75, 172, 0).elevation).toBeGreaterThan(0);
    expect(sunPosition(75, 355, 12).elevation).toBeLessThan(0);
  });
  it('gives unit direction vectors', () => fc.assert(fc.property(lat, day, hour, (la, d, h) => void expect(Math.hypot(...toVector(sunPosition(la, d, h)))).toBeCloseTo(1, 9))));
  it.each([[-20, 'night'], [-5, 'blue hour'], [0, 'golden hour'], [5, 'golden hour'], [40, 'day']] as const)('calls %d degrees %s', (e, n) => expect(lightPhase(e)).toBe(n));
});

describe('moon', () => {
  it('repeats every synodic month', () => fc.assert(fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), (d) => {
    const a = moonPhase(d);
    const b = moonPhase(d + SYNODIC_MONTH);
    expect(Math.min(Math.abs(a - b), 1 - Math.abs(a - b))).toBeLessThan(1e-9);
  })));
  it('is dark when new and bright when full', () => {
    expect(moonIllumination(0)).toBeCloseTo(0);
    expect(moonIllumination(0.5)).toBeCloseTo(1);
    expect(moonIllumination(0.25)).toBeCloseTo(0.5);
  });
  it('names its phases', () => {
    expect(moonPhaseName(0.01)).toBe('New moon');
    expect(moonPhaseName(0.5)).toBe('Full moon');
    expect(moonPhaseName(0.99)).toBe('New moon');
  });
  it('a full moon stands opposite the sun', () => {
    let d = 0;
    while (Math.abs(moonPhase(d) - 0.5) > 0.01) d += 0.1;
    const h = hourOfDay(d * 24);
    const s = toVector(sunPosition(50, 80, h));
    const m = toVector(moonPosition(50, 80, h, Math.floor(d)));
    expect(s[0] * m[0] + s[1] * m[1] + s[2] * m[2]).toBeLessThan(-0.95);
  });
});

describe('clock', () => {
  it('splits hours into days and time', () => {
    expect(dayIndex(49.5)).toBe(2);
    expect(hourOfDay(49.5)).toBe(1.5);
    expect(weekIndex(24 * 15)).toBe(2);
  });
  it('keeps the day of year in range', () => fc.assert(fc.property(fc.double({ min: 0, max: 1e6, noNaN: true }), day, (h, s) => {
    const d = dayOfYear(h, s);
    expect(d >= 1 && d <= 365).toBe(true);
  })));
  it('formats times', () => {
    expect(formatHour(6.5)).toBe('06:30');
    expect(formatHour(24)).toBe('00:00');
  });
  it('waits until the next target hour, never backwards', () => fc.assert(fc.property(fc.double({ min: 0, max: 1e4, noNaN: true }), hour, (h, t) => {
    const w = hoursUntil(h, t);
    expect(w).toBeGreaterThan(0);
    expect(w).toBeLessThanOrEqual(24);
  })));
  it('advances with real time', () => expect(advance(10, 60, 1)).toBeCloseTo(11));
});
