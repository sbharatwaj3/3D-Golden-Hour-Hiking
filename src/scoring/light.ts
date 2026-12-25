import { clamp01, smoothstep } from '../world/math';
import type { ShotFacts } from './facts';
import type { ToneSummary } from './frame';

export interface LightScore {
  score: number;
  golden: number;
  blue: number;
  backlight: number;
  rays: number;
  drama: number;
}

/** Photographers' light: low suns, glowing edges, weather with a story. Noon is honest but plain. */
export function scoreLight(f: ShotFacts, tones: ToneSummary): LightScore {
  const e = f.sunElevation;
  const clear = smoothstep(0.95, 0.55, f.cloud);
  const golden = smoothstep(-2.5, 0.5, e) * smoothstep(16, 6, e) * (0.25 + 0.75 * clear) * (1 - 0.5 * f.fog);
  const blue = smoothstep(-9.5, -7, e) * smoothstep(-1, -3.5, e);
  const backlight = f.sunElevation > -1 ? smoothstep(75, 25, f.sunAngle) * smoothstep(30, 12, e) * clear : 0;
  const rays = clamp01(f.godRays);
  const night = smoothstep(-11, -14, e);
  const drama = clamp01(Math.max(f.lightning, f.aurora, f.rainbow, f.fog * 0.85 * smoothstep(40, 15, e), night * clear * 0.55, f.weather === 'storm' ? 0.6 : 0));
  const softDay = e > 12 ? 0.36 + 0.12 * smoothstep(60, 20, e) : 0.3;
  // Real contrast in the picture matters too: good light that never reached the frame earns less.
  const range = smoothstep(0.12, 0.55, tones.p95 - tones.p5);
  const best = Math.max(softDay, golden * 0.88, blue * 0.82, drama * 0.85, rays * 0.8);
  const extra = 0.14 * backlight * Math.max(golden, rays) + 0.1 * Math.min(1, rays + drama * 0.5);
  return { score: clamp01((best + extra) * (0.72 + 0.28 * range)), golden, blue, backlight, rays, drama };
}
