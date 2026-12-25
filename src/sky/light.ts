import { clamp01, lerp, smoothstep } from '../world/math';
import { luminance, sunTransmittance, type RGB } from './atmosphere';
import { moonIllumination, type SkyPosition } from './sun';

/** Sunlight above the air, in lux. */
export const SOLAR_LUX = 128000;
/** Full moonlight at the zenith, in lux. */
export const MOON_LUX = 0.27;

export interface KeyLight {
  /** Which body lights the ground. */
  source: 'sun' | 'moon';
  position: SkyPosition;
  /** Lux on a surface facing the light, per colour channel. */
  color: RGB;
}

/** The main directional light: the sun until it sinks, then the moon. */
export function keyLight(sun: SkyPosition, moon: SkyPosition, phase: number, haze: number, cloud: number): KeyLight {
  const shade = 1 - 0.97 * smoothstep(0.55, 0.95, cloud);
  if (sun.elevation > -1.2) {
    const t = sunTransmittance(sun.elevation, haze);
    return { source: 'sun', position: sun, color: t.map((v) => v * SOLAR_LUX * shade) as RGB };
  }
  const t = sunTransmittance(moon.elevation, haze);
  const lit = moonIllumination(phase) ** 1.6;
  // Fades in after dusk so the change of light source is never a jump.
  const k = MOON_LUX * lit * shade * smoothstep(-5, -9, sun.elevation);
  return { source: 'moon', position: moon, color: [t[0] * k * 0.88, t[1] * k * 0.95, t[2] * k * 1.1] };
}

/** Light from the clouded dome: overcast flattens colour and lets through part of the hidden sun. */
export function cloudyAmbient(ambient: RGB, sunElevation: number, cloud: number, rain: number): RGB {
  const l = luminance(ambient);
  const grey = smoothstep(0.3, 0.95, cloud);
  const through = sunElevation > 0 ? 0.16 * SOLAR_LUX * Math.sin((sunElevation * Math.PI) / 180) * grey : 0;
  const dim = lerp(1, 0.55, clamp01(rain) * grey);
  return ambient.map((v) => (lerp(v, l * 0.85, grey * 0.8) + through) * dim) as RGB;
}

/** Typical luminance (cd/m2) of a mid-toned landscape in this light; drives metering before a frame exists. */
export function sceneLuminance(key: KeyLight, ambient: RGB): number {
  const direct = luminance(key.color) * Math.max(0.12, Math.sin((Math.max(0, key.position.elevation) * Math.PI) / 180) * 0.8);
  return ((direct * 0.6 + luminance(ambient)) * 0.2) / Math.PI;
}
