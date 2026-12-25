export interface Lens {
  id: string;
  name: string;
  min: number;
  max: number;
  /** Widest aperture (smallest f-number). */
  fast: number;
  /** Corner darkening wide open, 0 to 1. */
  vignette: number;
  /** Closest focus in metres. */
  close: number;
  price: number;
  blurb: string;
}

export const LENSES: readonly Lens[] = [
  { id: 'trailhand', name: 'Trailhand 24-70 f/4', min: 24, max: 70, fast: 4, vignette: 0.32, close: 0.4, price: 0, blurb: 'Scuffed, trusty, already yours.' },
  { id: 'lantern', name: 'Lantern 50 f/1.4', min: 50, max: 50, fast: 1.4, vignette: 0.5, close: 0.45, price: 320, blurb: 'Drinks in the last of the dusk. Creamy blur.' },
  { id: 'openfield', name: 'Openfield 14-24 f/2.8', min: 14, max: 24, fast: 2.8, vignette: 0.55, close: 0.28, price: 680, blurb: 'Swallows whole skies. Made for stars.' },
  { id: 'farsight', name: 'Farsight 70-200 f/2.8', min: 70, max: 200, fast: 2.8, vignette: 0.35, close: 1.1, price: 950, blurb: 'Stacks ridges like paper. Good for wary deer.' },
  { id: 'longwatch', name: 'Longwatch 200-600 f/5.6', min: 200, max: 600, fast: 5.6, vignette: 0.28, close: 2.4, price: 2200, blurb: 'For goats on far cliffs. Bring a tripod.' },
];
export const lensById = (id: string): Lens => LENSES.find((l) => l.id === id) ?? LENSES[0]!;

export const SENSOR_W = 36;
export const SENSOR_H = 24;
const DEGREES = 180 / Math.PI;
/** Vertical field of view in degrees for a focal length on a 36 x 24 mm frame. */
export const verticalFov = (focal: number): number => 2 * Math.atan(SENSOR_H / (2 * focal)) * DEGREES;
export const horizontalFov = (focal: number): number => 2 * Math.atan(SENSOR_W / (2 * focal)) * DEGREES;

/** Largest blur (mm on the sensor) that still looks sharp. */
export const SHARP_COC = 0.03;

/** Diameter in mm of the blur disc for an object at `distance` m when focused at `focus` m. */
export function blurCircle(focal: number, aperture: number, focus: number, distance: number): number {
  const s = Math.max(focus * 1000, focal + 1);
  const d = Math.max(distance * 1000, 1);
  return Math.abs(((focal * focal) / (aperture * (s - focal))) * ((d - s) / d));
}

export const hyperfocal = (focal: number, aperture: number): number => ((focal * focal) / (aperture * SHARP_COC) + focal) / 1000;

/** Near and far limits of acceptable sharpness in metres. Far may be Infinity. */
export function depthOfField(focal: number, aperture: number, focus: number): { near: number; far: number } {
  const h = hyperfocal(focal, aperture) * 1000;
  const s = focus * 1000;
  const near = (s * (h - focal)) / (h + s - 2 * focal);
  const far = s >= h ? Infinity : (s * (h - focal)) / (h - s);
  return { near: near / 1000, far: far / 1000 };
}

/** Corner darkening left at an aperture: it clears about two stops down. */
export const vignetteAt = (lens: Lens, aperture: number): number => lens.vignette * Math.max(0.12, 1 - Math.log2(aperture / lens.fast) * 0.42);

/** Smear in sensor mm from hand shake. A tripod removes it; `steadiness` 1 is rested and still. */
export function shakeBlur(focal: number, shutter: number, tripod: boolean, steadiness = 1): number {
  if (tripod) return 0;
  // Rated so that 1 / focal seconds is right at the edge of sharp.
  return SHARP_COC * shutter * focal * (2 - steadiness);
}

/** Smear in sensor mm from a subject crossing the frame. */
export const motionBlur = (focal: number, shutter: number, speed: number, distance: number): number => (speed * shutter * focal) / Math.max(distance, 0.1);
