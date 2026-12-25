import { blurCircle, depthOfField, motionBlur, shakeBlur, SHARP_COC } from '../camera/lenses';
import { clamp01, smoothstep } from '../world/math';
import type { ShotFacts } from './facts';
import type { ToneSummary } from './frame';
import type { Subject } from './subject';

/** 1 for a clean exposure. Blown skies, crushed shadows and a wrong overall level all cost. */
export function scoreExposure(t: ToneSummary, f: Pick<ShotFacts, 'sunElevation' | 'offset'>): number {
  const night = smoothstep(-2, -10, f.sunElevation);
  // Night pictures are allowed to stay dark.
  const low = 0.26 - 0.19 * night;
  const high = 0.62 - 0.12 * night;
  const level = t.mean < low ? clamp01(1 - (low - t.mean) / Math.max(0.05, low)) : t.mean > high ? clamp01(1 - (t.mean - high) / 0.32) : 1;
  const blown = clamp01(1 - Math.max(0, t.highlights - 0.012) / 0.22);
  const crushed = clamp01(1 - Math.max(0, t.shadows - (0.03 + 0.45 * night)) / 0.35);
  const range = smoothstep(0.05, 0.4 - 0.2 * night, t.p95 - t.p5);
  return clamp01(level * 0.45 + blown * 0.27 + crushed * 0.13 + range * 0.15) * (0.4 + 0.6 * level);
}

export interface Sharpness {
  score: number;
  /** Largest cause of softness. */
  cause: 'none' | 'focus' | 'shake' | 'motion';
  silky: boolean;
}

/** Sharpness on the subject, from the lens equations: focus error, hand shake and movement. */
export function scoreSharpness(s: Subject, f: ShotFacts, depthLayers: readonly number[]): Sharpness {
  const shake = shakeBlur(f.focal, f.shutter, f.tripod, f.steadiness);
  let focus: number;
  let motion = 0;
  if (s.region) {
    focus = blurCircle(f.focal, f.aperture, f.focus, Math.max(0.3, s.region.distance));
    if (s.animal) motion = motionBlur(f.focal, f.shutter, Math.max(s.animal.speed, s.animal.moving ? 2 : 0.05), Math.max(1, s.region.distance)) * 0.6;
  } else {
    // A landscape should be sharp wherever there is land.
    const { near, far } = depthOfField(f.focal, f.aperture, f.focus);
    const mids = [4, 30, 400];
    let soft = 0;
    mids.forEach((d, i) => {
      if (d < near * 0.9 || d > far * 1.1) soft += depthLayers[i]! * Math.min(4, blurCircle(f.focal, f.aperture, f.focus, d) / SHARP_COC);
    });
    focus = SHARP_COC * soft * 0.9;
  }
  const silky = s.kind === 'waterfall' && f.shutter >= 0.4;
  const total = Math.hypot(focus, shake, motion);
  const score = clamp01(1 - Math.max(0, Math.log2(Math.max(total, 1e-6) / SHARP_COC)) / 3.2);
  const worst = Math.max(focus, shake, motion);
  return { score, silky, cause: score > 0.8 ? 'none' : worst === focus ? 'focus' : worst === shake ? 'shake' : 'motion' };
}

/** Care taken: film and hand-set exposures count for more than a digital program shot. */
export function scoreCraft(f: ShotFacts, silky: boolean): number {
  let c = f.medium === 'film' ? 0.62 : 0.2;
  c += f.mode === 'M' ? 0.2 : f.mode === 'P' ? 0 : 0.12;
  if (f.tripod && f.shutter > 1 / 30) c += 0.14;
  if (silky) c += 0.12;
  if (f.iso <= 200) c += 0.06;
  return clamp01(c);
}
