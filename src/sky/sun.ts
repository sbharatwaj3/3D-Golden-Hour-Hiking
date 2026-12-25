import { clamp, DEG, mod } from '../world/math';

/** Direction of a body in the sky, in degrees. Azimuth runs clockwise from north. */
export interface SkyPosition {
  elevation: number;
  azimuth: number;
}

/** Solar declination in degrees and the equation of time in minutes, from the day of year (1 to 365). */
export function solarTerms(dayOfYear: number, hour = 12): { declination: number; equationOfTime: number } {
  const g = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hour - 12) / 24);
  const declination =
    (0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g)) / DEG;
  const equationOfTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  return { declination, equationOfTime };
}

/** Converts declination and hour angle (degrees) to a position above the horizon. */
export function toHorizon(latitude: number, declination: number, hourAngle: number): SkyPosition {
  const la = latitude * DEG;
  const de = declination * DEG;
  const ha = hourAngle * DEG;
  const sinE = Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(ha);
  const east = -Math.cos(de) * Math.sin(ha);
  const north = Math.cos(la) * Math.sin(de) - Math.sin(la) * Math.cos(de) * Math.cos(ha);
  return { elevation: Math.asin(clamp(sinE, -1, 1)) / DEG, azimuth: mod(Math.atan2(east, north) / DEG, 360) };
}

/** Hour angle of the sun for a clock that sits on its time zone's meridian. */
export const solarHourAngle = (dayOfYear: number, hour: number): number => (hour - 12 + solarTerms(dayOfYear, hour).equationOfTime / 60) * 15;

/** Geometric sun position for a latitude, day of year and clock hour (0 to 24). */
export function sunPosition(latitude: number, dayOfYear: number, hour: number): SkyPosition {
  return toHorizon(latitude, solarTerms(dayOfYear, hour).declination, solarHourAngle(dayOfYear, hour));
}

/** Clock hours when the sun passes an elevation, or null on days when it never does. */
export function sunCrossing(latitude: number, dayOfYear: number, elevation: number): { rise: number; set: number } | null {
  const { declination, equationOfTime } = solarTerms(dayOfYear);
  const la = latitude * DEG;
  const de = declination * DEG;
  const c = (Math.sin(elevation * DEG) - Math.sin(la) * Math.sin(de)) / (Math.cos(la) * Math.cos(de));
  if (c < -1 || c > 1) return null;
  const h = Math.acos(c) / DEG / 15;
  const noon = 12 - equationOfTime / 60;
  return { rise: noon - h, set: noon + h };
}

export const sunriseSunset = (latitude: number, dayOfYear: number): { rise: number; set: number } | null => sunCrossing(latitude, dayOfYear, -0.833);

export type LightPhase = 'night' | 'blue hour' | 'golden hour' | 'day';
/** Names the light by sun elevation, the way photographers do. */
export function lightPhase(elevation: number): LightPhase {
  if (elevation < -9) return 'night';
  if (elevation < -2) return 'blue hour';
  if (elevation < 8) return 'golden hour';
  return 'day';
}

export const SYNODIC_MONTH = 29.530588;
/** Moon age as a fraction: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
export const moonPhase = (day: number): number => mod(day / SYNODIC_MONTH + 0.36, 1);
/** Lit fraction of the disc. */
export const moonIllumination = (phase: number): number => (1 - Math.cos(phase * 2 * Math.PI)) / 2;
export function moonPhaseName(phase: number): string {
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return names[Math.round(phase * 8) % 8]!;
}

/** Moon position from its angular lead over the sun along the ecliptic. */
export function moonPosition(latitude: number, dayOfYear: number, hour: number, day: number): SkyPosition {
  const phase = moonPhase(day + hour / 24);
  const tilt = 23.44 * DEG;
  const sunLon = mod((dayOfYear - 80 + (hour - 12) / 24) * (360 / 365.24), 360) * DEG;
  const lon = sunLon + phase * 2 * Math.PI;
  const beta = 5.1 * DEG * Math.sin(lon * 1.0 + day * 0.0009);
  const x = Math.cos(beta) * Math.cos(lon);
  const y = Math.cos(beta) * Math.sin(lon) * Math.cos(tilt) - Math.sin(beta) * Math.sin(tilt);
  const z = Math.cos(beta) * Math.sin(lon) * Math.sin(tilt) + Math.sin(beta) * Math.cos(tilt);
  const ra = Math.atan2(y, x);
  const dec = Math.asin(clamp(z, -1, 1)) / DEG;
  const sunRa = Math.atan2(Math.sin(sunLon) * Math.cos(tilt), Math.cos(sunLon));
  return toHorizon(latitude, dec, solarHourAngle(dayOfYear, hour) - (ra - sunRa) / DEG);
}

/** Unit vector towards a sky position. North is -Z, east is +X, up is +Y. */
export function toVector(p: SkyPosition): [number, number, number] {
  const c = Math.cos(p.elevation * DEG);
  return [c * Math.sin(p.azimuth * DEG), Math.sin(p.elevation * DEG), -c * Math.cos(p.azimuth * DEG)];
}
