import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { auroraStrength, rainbowStrength, TRANSITIONS, transitionWeight, WEATHER_PARAMS, WEATHER_STATES, WeatherTimeline, type WeatherState } from '../src/sky/weather';
import { airTemperature, seasonAt } from '../src/sky/season';

const seed = fc.integer({ min: 0, max: 1e9 });
const hours = fc.double({ min: 0, max: 2000, noNaN: true });

describe('weather timeline', () => {
  it('starts clear so the first hike is kind', () => expect(new WeatherTimeline(3).stateAt(8)).toBe('clear'));
  it('is the same for the same seed, whatever the query order', () => fc.assert(fc.property(seed, hours, hours, (s, a, b) => {
    const t = new WeatherTimeline(s);
    t.stateAt(a);
    expect(t.stateAt(b)).toBe(new WeatherTimeline(s).stateAt(b));
  }), { numRuns: 60 }));
  it('only follows allowed transitions', () => fc.assert(fc.property(seed, (s) => {
    const f = new WeatherTimeline(s).forecast(0, 400);
    for (let i = 1; i < f.length; i++) expect(TRANSITIONS[f[i - 1]!.state][f[i]!.state]).toBeGreaterThan(0);
  })));
  it('leaves no gaps', () => fc.assert(fc.property(seed, (s) => {
    const f = new WeatherTimeline(s).forecast(0, 400);
    for (let i = 1; i < f.length; i++) expect(f[i]!.start).toBe(f[i - 1]!.end);
    expect(f[f.length - 1]!.end).toBe(400);
  })));
  it('visits every state in time', () => {
    const seen = new Set(new WeatherTimeline(12).forecast(0, 3000).map((s) => s.state));
    expect([...seen].sort()).toEqual([...WEATHER_STATES].sort());
  });
  it('forecasts what then happens', () => fc.assert(fc.property(seed, hours, fc.double({ min: 0, max: 11.99, noNaN: true }), (s, h, ahead) => {
    const t = new WeatherTimeline(s);
    const f = t.forecast(h, 12);
    expect(f[0]!.start).toBe(h);
    const spell = f.find((q) => h + ahead >= q.start && h + ahead < q.end);
    if (spell) expect(t.stateAt(h + ahead)).toBe(spell.state);
  }), { numRuns: 60 }));
  it('blends without jumps', () => fc.assert(fc.property(seed, hours, (s, h) => {
    const t = new WeatherTimeline(s);
    const a = t.paramsAt(h);
    const b = t.paramsAt(h + 0.002);
    expect(Math.abs(a.cloud - b.cloud)).toBeLessThan(0.05);
    expect(Math.abs(a.fog - b.fog)).toBeLessThan(0.05);
  }), { numRuns: 80 }));
  it('keeps every value in range', () => fc.assert(fc.property(seed, hours, (s, h) => {
    const p = new WeatherTimeline(s).paramsAt(h);
    for (const v of [p.cloud, p.rain, p.fog, p.wind]) expect(v >= 0 && v <= 1).toBe(true);
    expect(p.lightning).toBeGreaterThanOrEqual(0);
  }), { numRuns: 80 }));
  it('only storms have lightning', () => {
    for (const s of WEATHER_STATES) expect(WEATHER_PARAMS[s].lightning > 0).toBe(s === 'storm');
  });
  it('keeps the air damp just after rain', () => {
    const t = new WeatherTimeline(12);
    const rain = t.forecast(0, 3000).find((s) => s.state === 'rain' && t.stateAt(s.end + 0.01) !== 'storm')!;
    expect(t.dampAir(rain.end - 0.01)).toBeGreaterThan(0.4);
    expect(t.dampAir(rain.end + 0.3)).toBeGreaterThan(0.2);
  });
});

describe('weather rules', () => {
  it('fog prefers dawn', () => expect(transitionWeight('clear', 'fog', 5)).toBeGreaterThan(transitionWeight('clear', 'fog', 14) * 10));
  it('storms prefer the afternoon', () => expect(transitionWeight('rain', 'storm', 16)).toBeGreaterThan(transitionWeight('rain', 'storm', 9)));
  it.each(WEATHER_STATES.map((s) => [s]))('%s can always change into something else', (s: WeatherState) => {
    expect(Object.keys(TRANSITIONS[s]).length).toBeGreaterThan(0);
    expect(TRANSITIONS[s][s]).toBeUndefined();
  });
  it('storms cannot appear from a clear sky', () => expect(transitionWeight('clear', 'storm', 15)).toBe(0));
  it('rainbows need damp air, a gap in the clouds and a low sun', () => {
    expect(rainbowStrength(1, 0.4, 15)).toBeGreaterThan(0.9);
    expect(rainbowStrength(0, 0.4, 15)).toBe(0);
    expect(rainbowStrength(1, 1, 15)).toBe(0);
    expect(rainbowStrength(1, 0.4, 50)).toBe(0);
    expect(rainbowStrength(1, 0.4, -3)).toBe(0);
  });
  it('northern lights need a dark, clear, cold night far from the equator', () => {
    const best = Math.max(...Array.from({ length: 30 }, (_, d) => auroraStrength(1, d, -25, 0.1, -2, 60)));
    expect(best).toBeGreaterThan(0.7);
    for (let d = 0; d < 30; d++) {
      expect(auroraStrength(1, d, 10, 0.1, -2, 60)).toBe(0);
      expect(auroraStrength(1, d, -25, 1, -2, 60)).toBe(0);
      expect(auroraStrength(1, d, -25, 0.1, 18, 60)).toBe(0);
      expect(auroraStrength(1, d, -25, 0.1, -2, 20)).toBe(0);
    }
  });
});

describe('seasons', () => {
  it.each([[15, 'Winter'], [110, 'Spring'], [200, 'Summer'], [290, 'Autumn'], [350, 'Winter']] as const)('day %d is %s in the north', (d, n) => expect(seasonAt(d, 50).name).toBe(n));
  it('flips in the south', () => expect(seasonAt(15, -40).name).toBe('Summer'));
  it('snow comes lower in winter', () => expect(seasonAt(20, 50).snowLine).toBeLessThan(seasonAt(200, 50).snowLine - 200));
  it('leaves turn in autumn and are gone in winter', () => {
    expect(seasonAt(290, 50).autumn).toBeGreaterThan(0.9);
    expect(seasonAt(200, 50).autumn).toBe(0);
    expect(seasonAt(20, 50).bare).toBeGreaterThan(0.9);
    expect(seasonAt(200, 50).bare).toBe(0);
  });
  it('stays in range all year', () => fc.assert(fc.property(fc.double({ min: 1, max: 365, noNaN: true }), fc.double({ min: -65, max: 65, noNaN: true }), (d, la) => {
    const s = seasonAt(d, la);
    for (const v of [s.autumn, s.bare, s.bloom]) expect(v >= 0 && v <= 1).toBe(true);
    expect(s.snowLine).toBeGreaterThan(0);
  })));
  it('is warmer by day than by night', () => expect(airTemperature(12, seasonAt(180, 50), 50, 0)).toBeGreaterThan(airTemperature(12, seasonAt(180, 50), -30, 0) + 5));
});
