import { ANIMAL_BASE, MASK } from '../src/scoring/masks';
import { encodeDistance, type PhotoFrame } from '../src/scoring/frame';
import type { ShotFacts } from '../src/scoring/facts';
import { speciesIndex } from '../src/game/wildlife/species';

export const baseFacts = (o: Partial<ShotFacts> = {}): ShotFacts => ({
  roll: 0, pitch: 0, focal: 35, aperture: 8, shutter: 1 / 250, iso: 100, focus: 12, mode: 'A', medium: 'digital', stock: null, tripod: false, offset: 0, drone: false, steadiness: 1,
  sunElevation: 6, sunAngle: 60, phase: 'golden hour', hour: 18.5, day: 3, season: 'Summer', weather: 'clear', cloud: 0.2, fog: 0, rain: 0, snowing: false,
  rainbow: 0, aurora: 0, lightning: 0, godRays: 0, biome: 'meadow', altitude: 90, place: null, landmark: null, animals: [], ...o,
});

export interface SceneOptions {
  width?: number;
  height?: number;
  skyline?: number;
  /** Trail from the bottom edge narrowing to the skyline. */
  trail?: boolean;
  animal?: { species: string; x: number; y: number; size: number; distance?: number };
  waterfall?: boolean;
  /** Brightness of sky and land, 0 to 255. */
  sky?: number;
  land?: number;
}

/** Paints a simple landscape and the matching scoring buffer. */
export function scene(o: SceneOptions = {}): PhotoFrame {
  const w = o.width ?? 120;
  const h = o.height ?? 80;
  const skyline = o.skyline ?? 1 / 3;
  const rgba = new Uint8Array(w * h * 4);
  const mask = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const i = (y * w + x) * 4;
      let id: number = MASK.ground;
      let dist = 3 + 60 * Math.max(0, (skyline + 0.2 - v) / 0.2);
      let l = (o.land ?? 95) + ((x * 7 + y * 13) % 23);
      let trail = 0;
      if (v < skyline) {
        id = MASK.sky;
        dist = 16000;
        l = (o.sky ?? 190) - v * 60;
      } else if (v < skyline + 0.1) dist = 900;
      if (o.trail && v >= skyline) {
        const k = (v - skyline) / (1 - skyline);
        if (Math.abs(u - (0.66 - 0.16 * k)) < 0.01 + 0.1 * k) trail = 255;
      }
      if (o.waterfall && Math.abs(u - 0.33) < 0.05 && v > 0.2 && v < 0.7) {
        id = MASK.waterfall;
        dist = 20;
        l = 200;
      }
      const a = o.animal;
      if (a && Math.hypot((u - a.x) * 1.5, v - a.y) < a.size) {
        id = ANIMAL_BASE + speciesIndex(a.species);
        dist = a.distance ?? 12;
        l = 60;
      }
      const c = Math.max(0, Math.min(255, l));
      rgba.set([c, c * 0.95, c * 0.8, 255], i);
      mask.set([id, trail, ...encodeDistance(dist)], i);
    }
  }
  return { width: w, height: h, rgba, mask, maskWidth: w, maskHeight: h };
}
