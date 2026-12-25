import { clamp, clamp01, mod, smoothstep } from '../world/math';

export type SeasonName = 'Spring' | 'Summer' | 'Autumn' | 'Winter';

export interface Season {
  name: SeasonName;
  /** 0 to 1 strength of autumn colour in broadleaf trees and grass. */
  autumn: number;
  /** 0 to 1 bareness of broadleaf trees. */
  bare: number;
  /** 0 to 1 fresh spring green and flowers. */
  bloom: number;
  /** Height in metres above which snow lies. */
  snowLine: number;
  /** Degrees C added to the yearly mean temperature. */
  warmth: number;
}

/** Season for a day of year. Southern latitudes are shifted by half a year. */
export function seasonAt(day: number, latitude: number): Season {
  const d = latitude < 0 ? mod(day + 182.5, 365) : day;
  const warmth = -Math.cos(((d - 20) / 365) * 2 * Math.PI);
  const strength = clamp01(Math.abs(latitude) / 45);
  const name: SeasonName = d < 60 || d >= 335 ? 'Winter' : d < 152 ? 'Spring' : d < 244 ? 'Summer' : 'Autumn';
  const autumn = smoothstep(238, 275, d) * smoothstep(352, 325, d);
  const bare = Math.max(smoothstep(300, 335, d), smoothstep(100, 70, d));
  const bloom = smoothstep(85, 125, d) * smoothstep(235, 175, d);
  const snowLine = clamp(320 + warmth * 295 * Math.max(0.35, strength), 25, 900);
  return { name, autumn, bare, bloom, snowLine, warmth: warmth * 10 * strength };
}

/** Air temperature in C at a place and time. */
export function airTemperature(meanClimate: number, season: Season, sunElevation: number, cloud: number): number {
  const daily = clamp(sunElevation / 45, -0.6, 1) * 6 * (1 - 0.6 * cloud);
  return meanClimate + season.warmth + daily - 1.5;
}
