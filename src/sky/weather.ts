import { lerp, smoothstep } from '../world/math';
import { hashInts, makeRng } from '../world/rng';

export const WEATHER_STATES = ['clear', 'haze', 'cloudy', 'fog', 'rain', 'storm'] as const;
export type WeatherState = (typeof WEATHER_STATES)[number];

export interface WeatherParams {
  /** Cloud cover, 0 to 1. */
  cloud: number;
  /** Rain or snowfall strength, 0 to 1. */
  rain: number;
  /** Fog density in the valleys, 0 to 1. */
  fog: number;
  /** Air turbidity; 1 is crisp mountain air. */
  haze: number;
  wind: number;
  /** Lightning strikes per real minute. */
  lightning: number;
}

export const WEATHER_PARAMS: Record<WeatherState, WeatherParams> = {
  clear: { cloud: 0.18, rain: 0, fog: 0.03, haze: 1, wind: 0.25, lightning: 0 },
  haze: { cloud: 0.28, rain: 0, fog: 0.14, haze: 3.4, wind: 0.15, lightning: 0 },
  cloudy: { cloud: 0.66, rain: 0, fog: 0.06, haze: 1.5, wind: 0.45, lightning: 0 },
  fog: { cloud: 0.4, rain: 0, fog: 1, haze: 1.8, wind: 0.05, lightning: 0 },
  rain: { cloud: 0.88, rain: 0.6, fog: 0.22, haze: 1.8, wind: 0.6, lightning: 0 },
  storm: { cloud: 1, rain: 1, fog: 0.16, haze: 2, wind: 1, lightning: 7 },
};

/** Weather may only move along these edges. Weights are relative odds. */
export const TRANSITIONS: Record<WeatherState, Partial<Record<WeatherState, number>>> = {
  clear: { haze: 3, cloudy: 4, fog: 1.5 },
  haze: { clear: 4, cloudy: 2.5, fog: 1 },
  cloudy: { clear: 3, rain: 3.5, haze: 1.2 },
  fog: { clear: 4, haze: 2 },
  rain: { clear: 2.4, storm: 2, cloudy: 2.2, fog: 0.8 },
  storm: { rain: 3, clear: 1.6 },
};

const HOURS: Record<WeatherState, [number, number]> = {
  clear: [3, 8],
  haze: [2, 5],
  cloudy: [1.5, 4],
  fog: [1.5, 4],
  rain: [0.8, 2.5],
  storm: [0.6, 1.6],
};

export interface WeatherSpell {
  state: WeatherState;
  start: number;
  end: number;
}

/** Fog likes the hours around dawn and burns off by day. */
export function transitionWeight(from: WeatherState, to: WeatherState, hour: number): number {
  const base = TRANSITIONS[from][to] ?? 0;
  if (to === 'fog') return base * (hour >= 2 && hour <= 8 ? 4 : hour > 10 && hour < 20 ? 0.15 : 1);
  if (to === 'storm') return base * (hour > 13 && hour < 21 ? 1.8 : 0.7);
  return base;
}

/**
 * The weather of a world, written in advance by its seed. Because later spells are already decided,
 * the weather radio can tell the truth.
 */
export class WeatherTimeline {
  private readonly spells: WeatherSpell[];

  constructor(private readonly seed: number, first: WeatherState = 'clear') {
    this.spells = [{ state: first, start: 0, end: 11 }];
  }

  private extend(to: number): void {
    let last = this.spells[this.spells.length - 1]!;
    while (last.end <= to) {
      const rng = makeRng(hashInts(this.seed, this.spells.length, 33));
      const hour = last.end % 24;
      const options = WEATHER_STATES.map((s) => [s, transitionWeight(last.state, s, hour)] as const).filter(([, w]) => w > 0);
      let roll = rng() * options.reduce((sum, [, w]) => sum + w, 0);
      let state = options[0]![0];
      for (const [s, w] of options) {
        state = s;
        roll -= w;
        if (roll < 0) break;
      }
      const [lo, hi] = HOURS[state];
      last = { state, start: last.end, end: last.end + lerp(lo, hi, rng()) };
      this.spells.push(last);
    }
  }

  private indexAt(hours: number): number {
    const h = Math.max(0, hours);
    this.extend(h);
    let lo = 0;
    let hi = this.spells.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.spells[mid]!.start <= h) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  spellAt(hours: number): WeatherSpell {
    return this.spells[this.indexAt(hours)]!;
  }

  stateAt(hours: number): WeatherState {
    return this.spellAt(hours).state;
  }

  /** Weather numbers blended over the first part of each spell so changes roll in. */
  paramsAt(hours: number): WeatherParams {
    const i = this.indexAt(hours);
    const s = this.spells[i]!;
    const now = WEATHER_PARAMS[s.state];
    if (i === 0) return { ...now };
    const before = WEATHER_PARAMS[this.spells[i - 1]!.state];
    const t = smoothstep(0, Math.min(0.7, (s.end - s.start) * 0.5), Math.max(0, hours) - s.start);
    return {
      cloud: lerp(before.cloud, now.cloud, t),
      rain: lerp(before.rain, now.rain, smoothstep(0, 0.6, t)),
      fog: lerp(before.fog, now.fog, t),
      haze: lerp(before.haze, now.haze, t),
      wind: lerp(before.wind, now.wind, t),
      lightning: t > 0.5 ? now.lightning : before.lightning * (1 - t * 2),
    };
  }

  /** 0 to 1 amount of rain still hanging in the air, now or within the last 40 minutes. */
  dampAir(hours: number): number {
    let damp = 0;
    for (let k = 0; k <= 8; k++) damp = Math.max(damp, this.paramsAt(Math.max(0, hours - k * 0.09)).rain * (1 - k / 9));
    return damp;
  }

  /** Spells for the coming hours, clipped to the window. */
  forecast(hours: number, span = 12): WeatherSpell[] {
    const out: WeatherSpell[] = [];
    this.extend(hours + span);
    for (let i = this.indexAt(hours); i < this.spells.length && this.spells[i]!.start < hours + span; i++) {
      const s = this.spells[i]!;
      out.push({ state: s.state, start: Math.max(hours, s.start), end: Math.min(hours + span, s.end) });
    }
    return out;
  }
}

/** Rainbow strength: needs damp air and a low, unhidden sun. The bow itself appears opposite the sun. */
export function rainbowStrength(damp: number, cloud: number, sunElevation: number): number {
  if (sunElevation <= 0 || sunElevation >= 42) return 0;
  return damp * smoothstep(0.95, 0.55, cloud) * smoothstep(0, 4, sunElevation) * smoothstep(42, 32, sunElevation);
}

/** Northern lights: cold, clear, dark and only on some nights. */
export function auroraStrength(seed: number, day: number, sunElevation: number, cloud: number, seaTemperature: number, latitude: number): number {
  const night = smoothstep(-9, -14, sunElevation);
  const cold = smoothstep(9, 3, seaTemperature);
  const far = smoothstep(38, 52, Math.abs(latitude));
  const active = makeRng(hashInts(seed, day, 808))();
  return night * cold * far * smoothstep(0.6, 0.3, cloud) * (active > 0.45 ? 0.4 + active * 0.6 : 0);
}
