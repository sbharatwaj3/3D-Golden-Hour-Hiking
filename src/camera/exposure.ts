import { clamp } from '../world/math';

/** Exposure value at ISO 100 for an aperture (f-number) and shutter time (seconds). */
export const evFromSettings = (aperture: number, shutter: number, iso = 100): number => Math.log2((aperture * aperture) / shutter) - Math.log2(iso / 100);

/** EV100 that a reflected light meter reads from a luminance in cd/m2 (K = 12.5). */
export const evFromLuminance = (l: number): number => Math.log2((Math.max(l, 1e-7) * 100) / 12.5);
export const luminanceFromEv = (ev: number): number => (2 ** ev * 12.5) / 100;

/** Luminance that just saturates the sensor at an EV100. */
export const saturationLuminance = (ev100: number): number => 1.2 * 2 ** ev100;

/** Multiplier from luminance to a value where 1 is saturation. */
export const exposureScale = (ev100: number): number => 1 / saturationLuminance(ev100);

/** A mid-tone lands here on the 0 to 1 sensor scale when exposure matches the meter. */
export const METERED_LEVEL = 0.125 / 1.2;

export const FULL_STOPS = [1, 1.4, 2, 2.8, 4, 5.6, 8, 11, 16, 22, 32] as const;
export const APERTURES = [1.4, 1.6, 1.8, 2, 2.2, 2.5, 2.8, 3.2, 3.5, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 9, 10, 11, 13, 14, 16, 18, 20, 22] as const;
export const SHUTTERS = [
  1 / 4000, 1 / 3200, 1 / 2500, 1 / 2000, 1 / 1600, 1 / 1250, 1 / 1000, 1 / 800, 1 / 640, 1 / 500, 1 / 400, 1 / 320, 1 / 250, 1 / 200, 1 / 160, 1 / 125, 1 / 100, 1 / 80, 1 / 60, 1 / 50, 1 / 40, 1 / 30, 1 / 25, 1 / 20, 1 / 15, 1 / 13, 1 / 10,
  1 / 8, 1 / 6, 1 / 5, 1 / 4, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.3, 1.6, 2, 2.5, 3.2, 4, 5, 6, 8, 10, 13, 15, 20, 25, 30,
] as const;
export const ISOS = [50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800] as const;

/** Index of the closest entry on a log scale, the way dials are spaced. */
export function nearestStop(list: readonly number[], value: number): number {
  let best = 0;
  for (let i = 1; i < list.length; i++) if (Math.abs(Math.log(list[i]! / value)) < Math.abs(Math.log(list[best]! / value))) best = i;
  return best;
}
export const stepStop = (list: readonly number[], value: number, step: number): number => list[clamp(nearestStop(list, value) + step, 0, list.length - 1)]!;

export function formatShutter(t: number): string {
  if (t >= 0.3) return `${Number(t.toFixed(1))}"`;
  return `1/${Math.round(1 / t)}`;
}

export type ExposureMode = 'P' | 'A' | 'S' | 'M';
export interface ExposureSettings {
  aperture: number;
  shutter: number;
  iso: number;
}
export interface AutoLimits {
  minAperture: number;
  maxAperture: number;
  focal: number;
  /** Film has a fixed speed; null lets the camera choose. */
  fixedIso: number | null;
  tripod: boolean;
}

/**
 * Fills in whatever the mode leaves to the camera, so that the exposure matches the meter plus
 * compensation. Values are snapped to real dial positions.
 */
export function autoExpose(mode: ExposureMode, s: ExposureSettings, meterEv: number, compensation: number, lim: AutoLimits): ExposureSettings {
  const target = meterEv - compensation;
  const out = { ...s, iso: lim.fixedIso ?? s.iso, aperture: clamp(s.aperture, lim.minAperture, lim.maxAperture) };
  if (mode === 'M') return out;
  const slowest = lim.tripod ? 30 : clamp(1 / Math.max(lim.focal, 20), 1 / 1000, 1 / 20);
  const shutterFor = (n: number, iso: number): number => (n * n) / 2 ** (target + Math.log2(iso / 100));
  const apertureFor = (t: number, iso: number): number => Math.sqrt(t * 2 ** (target + Math.log2(iso / 100)));
  const snap = (list: readonly number[], v: number): number => list[nearestStop(list, v)]!;
  const isoFor = (n: number, t: number): number => 100 * 2 ** (Math.log2((n * n) / t) - target);
  if (mode === 'S') {
    out.aperture = clamp(snap(APERTURES, apertureFor(out.shutter, out.iso)), lim.minAperture, lim.maxAperture);
    if (lim.fixedIso === null) out.iso = snap(ISOS, clamp(isoFor(out.aperture, out.shutter), 100, 12800));
    return out;
  }
  if (mode === 'P') {
    // Program: open up in dim light, stop down in bright light.
    out.aperture = clamp(snap(APERTURES, 2 ** clamp((target - 3) / 3, 0.5, 3.5)), lim.minAperture, lim.maxAperture);
  }
  if (lim.fixedIso === null) out.iso = snap(ISOS, clamp(isoFor(out.aperture, slowest), 100, lim.tripod ? 400 : 12800));
  out.shutter = snap(SHUTTERS, clamp(shutterFor(out.aperture, out.iso), 1 / 4000, 30));
  return out;
}

export interface Histogram {
  r: number[];
  g: number[];
  b: number[];
  luma: number[];
  /** Share of pixels with any channel at full white. */
  highlights: number;
  /** Share of pixels crushed to black. */
  shadows: number;
}

/** Histogram of an 8-bit RGBA picture. */
export function histogram(rgba: Uint8Array | Uint8ClampedArray, bins = 64): Histogram {
  const zero = (): number[] => new Array<number>(bins).fill(0);
  const h: Histogram = { r: zero(), g: zero(), b: zero(), luma: zero(), highlights: 0, shadows: 0 };
  const n = rgba.length / 4;
  if (n === 0) return h;
  const k = bins / 256;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    h.r[Math.floor(r * k)]!++;
    h.g[Math.floor(g * k)]!++;
    h.b[Math.floor(b * k)]!++;
    h.luma[Math.floor((0.2126 * r + 0.7152 * g + 0.0722 * b) * k)]!++;
    if (r >= 253 || g >= 253 || b >= 253) h.highlights++;
    if (r <= 3 && g <= 3 && b <= 3) h.shadows++;
  }
  h.highlights /= n;
  h.shadows /= n;
  return h;
}

/** White balance gains for a colour temperature in kelvin; 5500 K daylight is neutral. */
export function whiteBalanceGains(kelvin: number): [number, number, number] {
  const a = blackbody(5500);
  const b = blackbody(kelvin);
  const g = [a[0] / b[0], a[1] / b[1], a[2] / b[2]];
  return [g[0]! / g[1]!, 1, g[2]! / g[1]!];
}

/** Linear RGB tint of a glowing body, a smooth fit good from 2000 K to 12000 K. */
export function blackbody(kelvin: number): [number, number, number] {
  const k = clamp(kelvin, 1800, 12000) / 100;
  const r = k <= 66 ? 255 : 329.7 * (k - 60) ** -0.1332;
  const g = k <= 66 ? 99.47 * Math.log(k) - 161.12 : 288.12 * (k - 60) ** -0.0755;
  const b = k >= 66 ? 255 : k <= 19 ? 1 : 138.52 * Math.log(k - 10) - 305.04;
  return [r, g, b].map((v) => (clamp(v, 1, 255) / 255) ** 2.2) as [number, number, number];
}
