import { clamp, lerp } from '../world/math';

export type Tint = readonly [number, number, number];

/** How a film (or the digital sensor) turns light into a picture. All values feed the develop shader. */
export interface Response {
  /** Steepness of the first part of the curve. */
  gain: number;
  /** Stops of highlight room above saturation. */
  latitude: number;
  contrast: number;
  saturation: number;
  /** 1 for black and white. */
  mono: number;
  shadowTint: Tint;
  highlightTint: Tint;
  crosstalk: number;
  grain: number;
  grainSize: number;
  halation: number;
}

export interface FilmStock extends Response {
  id: string;
  name: string;
  iso: number;
  price: number;
  /** Colour temperature the film was balanced for. */
  balance: number;
  blurb: string;
  swatch: string;
}

export const DIGITAL: Response = {
  gain: 2.1, latitude: 0.5, contrast: 1.17, saturation: 1.12, mono: 0, shadowTint: [1, 1, 1], highlightTint: [1, 1, 1], crosstalk: 0, grain: 0, grainSize: 1, halation: 0,
};

export const FRAMES_PER_ROLL = 36;

export const FILM_STOCKS: readonly FilmStock[] = [
  { id: 'amberline', name: 'Amberline 200', iso: 200, price: 24, balance: 5500, blurb: 'Honey highlights and soft skin of light. Loves the last hour.', swatch: '#e2a24a',
    gain: 2.2, latitude: 2.6, contrast: 1.12, saturation: 1.14, mono: 0, shadowTint: [1.02, 0.98, 0.94], highlightTint: [1.05, 1.0, 0.88], crosstalk: 0.03, grain: 0.075, grainSize: 1.7, halation: 0.05 },
  { id: 'fernwood', name: 'Fernwood 100', iso: 100, price: 28, balance: 5600, blurb: 'Deep greens and clean blues. Fine grain, short temper with highlights.', swatch: '#4f8a56',
    gain: 2.0, latitude: 1.1, contrast: 1.34, saturation: 1.38, mono: 0, shadowTint: [0.94, 1.02, 1.0], highlightTint: [0.99, 1.02, 0.97], crosstalk: 0, grain: 0.04, grainSize: 1.35, halation: 0.02 },
  { id: 'tidewater', name: 'Tidewater 400', iso: 400, price: 26, balance: 5200, blurb: 'Pastel, forgiving, a little faded. Fog and sea air.', swatch: '#8fb8bd',
    gain: 2.35, latitude: 3.2, contrast: 1.0, saturation: 0.86, mono: 0, shadowTint: [0.94, 1.03, 1.08], highlightTint: [1.03, 1.0, 0.95], crosstalk: 0.08, grain: 0.1, grainSize: 1.9, halation: 0.03 },
  { id: 'nightjar', name: 'Nightjar 1600', iso: 1600, price: 34, balance: 3800, blurb: 'Fast film for lanterns and stars. Bright lights bleed red.', swatch: '#5a4f8c',
    gain: 2.3, latitude: 2.2, contrast: 1.16, saturation: 1.05, mono: 0, shadowTint: [0.9, 0.98, 1.16], highlightTint: [1.03, 0.99, 0.98], crosstalk: 0.04, grain: 0.17, grainSize: 2.4, halation: 0.22 },
  { id: 'slate', name: 'Slate Mono 400', iso: 400, price: 22, balance: 5500, blurb: 'Black, white, and every storm between.', swatch: '#8b8b88',
    gain: 2.15, latitude: 2.4, contrast: 1.38, saturation: 1, mono: 1, shadowTint: [1, 1, 1], highlightTint: [1.01, 1.0, 0.975], crosstalk: 0, grain: 0.13, grainSize: 2.1, halation: 0.03 },
  { id: 'quartz', name: 'Quartz Chrome 50', iso: 50, price: 38, balance: 5600, blurb: 'Slide film. Jewel colours, no mercy: expose it exactly.', swatch: '#c0503f',
    gain: 1.95, latitude: 0.45, contrast: 1.5, saturation: 1.52, mono: 0, shadowTint: [1.0, 0.97, 1.06], highlightTint: [1.03, 1.0, 0.98], crosstalk: 0, grain: 0.025, grainSize: 1.15, halation: 0 },
];
export const stockById = (id: string): FilmStock => FILM_STOCKS.find((s) => s.id === id) ?? FILM_STOCKS[0]!;

/** Tone curve shared with the develop shader. Takes exposure (1 = saturation), returns display light 0 to 1. */
export function toneCurve(x: number, r: Pick<Response, 'gain' | 'latitude' | 'contrast'>): number {
  const g = Math.max(x, 0) * r.gain;
  const white = r.gain * 2 ** r.latitude;
  const y = clamp((g * (1 + g / (white * white))) / (1 + g), 0, 1);
  return y < 0.18 ? 0.18 * (y / 0.18) ** r.contrast : 1 - 0.82 * ((1 - y) / 0.82) ** r.contrast;
}

/** Digital noise strength by ISO: barely there at 100, rough by 6400. */
export const sensorNoise = (iso: number): number => clamp(0.006 * Math.sqrt(iso / 100), 0.004, 0.2);

export interface FilmRoll {
  stock: string;
  used: number;
}
export const newRoll = (stock: string): FilmRoll => ({ stock, used: 0 });
export const framesLeft = (r: FilmRoll | null): number => (r ? FRAMES_PER_ROLL - r.used : 0);
/** Uses one frame. Returns null when the roll is finished, so the caller must stop the shot. */
export function advanceRoll(r: FilmRoll | null): FilmRoll | null {
  if (!r || r.used >= FRAMES_PER_ROLL) return null;
  return { ...r, used: r.used + 1 };
}

/** Colour temperature of the light by sun height, for the auto white balance. Keeps some warmth at dusk on purpose. */
export function autoWhiteBalance(sunElevation: number, cloud: number): number {
  const sun = sunElevation > 20 ? 5400 : sunElevation > 0 ? lerp(4900, 5400, sunElevation / 20) : sunElevation > -7 ? lerp(6300, 4900, (sunElevation + 7) / 7) : 5000;
  return Math.round(lerp(sun, 6000, clamp(cloud - 0.4, 0, 0.6)) / 50) * 50;
}
