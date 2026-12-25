import { clamp, DEG, lerp, smoothstep } from '../world/math';

export type RGB = [number, number, number];

const RAYLEIGH: RGB = [5.8e-6, 13.6e-6, 33.1e-6];
const MIE = 5e-6;
const OZONE: RGB = [0.65e-6 * 1.6, 1.88e-6 * 1.6, 0.085e-6 * 1.6];
const HR = 8000;
const HM = 1200;
const EARTH = 6371000;
const TOP = 80000;
export const luminance = (c: ArrayLike<number>): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

/** Straight-line optical depth from a height towards a sun direction; null when the ground is in the way. */
function opticalDepth(h: number, mu: number): [number, number, number] | null {
  const r0 = EARTH + h;
  const b = r0 * mu;
  const ground = b * b - (r0 * r0 - EARTH * EARTH);
  if (mu < 0 && ground > 0) return null;
  const len = -b + Math.sqrt(b * b - r0 * r0 + (EARTH + TOP) ** 2);
  const steps = 18;
  let r = 0;
  let m = 0;
  let o = 0;
  for (let i = 0; i < steps; i++) {
    // Steps grow along the ray, since most of the air is near its start.
    const a = (i / steps) ** 1.7;
    const c = ((i + 1) / steps) ** 1.7;
    const t = (a + c) * 0.5 * len;
    const ds = (c - a) * len;
    const y = Math.sqrt(r0 * r0 + t * t + 2 * r0 * t * mu) - EARTH;
    r += Math.exp(-y / HR) * ds;
    m += Math.exp(-y / HM) * ds;
    o += Math.max(0, 1 - Math.abs(y - 25000) / 15000) * ds;
  }
  return [r, m, o];
}

const TH = 24;
const TM = 96;
const muOf = (i: number): number => {
  const x = (i / (TM - 1)) * 2 - 1;
  return Math.sign(x) * x * x;
};
let depthTable: Float32Array | null = null;
/** Optical depths by height and sun angle, computed once. Blocked rays hold a huge depth. */
function table(): Float32Array {
  if (depthTable) return depthTable;
  const t = new Float32Array(TH * TM * 3);
  for (let j = 0; j < TH; j++) {
    const h = (j / (TH - 1)) ** 2 * TOP * 0.8;
    for (let i = 0; i < TM; i++) {
      const d = opticalDepth(h, muOf(i));
      const o = (j * TM + i) * 3;
      t[o] = d ? d[0] : 5e6;
      t[o + 1] = d ? d[1] : 5e6;
      t[o + 2] = d ? d[2] : 5e6;
    }
  }
  return (depthTable = t);
}

const od: RGB = [0, 0, 0];
function lookup(h: number, mu: number): RGB {
  const t = table();
  const y = Math.sqrt(clamp(h / (TOP * 0.8), 0, 1)) * (TH - 1);
  const x = (Math.sign(mu) * Math.sqrt(Math.abs(mu)) * 0.5 + 0.5) * (TM - 1);
  const j = Math.min(TH - 2, Math.floor(y));
  const i = Math.min(TM - 2, Math.floor(x));
  const fy = y - j;
  const fx = x - i;
  for (let k = 0; k < 3; k++) {
    const a = t[(j * TM + i) * 3 + k]!;
    const b = t[(j * TM + i + 1) * 3 + k]!;
    const c = t[((j + 1) * TM + i) * 3 + k]!;
    const d = t[((j + 1) * TM + i + 1) * 3 + k]!;
    od[k] = lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
  }
  return od;
}

/** Share of sunlight that reaches the ground, per colour. Low suns turn amber, then red. */
export function sunTransmittance(elevation: number, haze: number): RGB {
  if (elevation < -1.2) return [0, 0, 0];
  const d = opticalDepth(0, Math.sin(Math.max(elevation, 0) * DEG))!;
  const fade = smoothstep(-1.2, 0.4, elevation);
  return [0, 1, 2].map((k) => fade * Math.exp(-(RAYLEIGH[k]! * d[0] + MIE * haze * d[1] + OZONE[k]! * d[2]))) as RGB;
}

/** Clear-sky light from the whole dome, in lux, by sun elevation. Known photometric values joined on a log scale. */
const DOME_LUX: readonly [number, number][] = [
  [-90, 0.0018], [-18, 0.002], [-15, 0.004], [-12, 0.012], [-9, 0.16], [-6, 3.6], [-4, 34], [-2, 180], [0, 620], [3, 2100], [6, 3700], [10, 5600], [20, 9000], [40, 13500], [90, 19000],
];
export function domeIlluminance(elevation: number): number {
  for (let i = 1; i < DOME_LUX.length; i++) {
    const [e1, v1] = DOME_LUX[i]!;
    if (elevation <= e1) {
      const [e0, v0] = DOME_LUX[i - 1]!;
      return Math.exp(lerp(Math.log(v0), Math.log(v1), clamp((elevation - e0) / (e1 - e0), 0, 1)));
    }
  }
  return DOME_LUX[DOME_LUX.length - 1]![1];
}

export const LUT_W = 32;
export const LUT_H = 48;
/** View elevation (degrees) of a sky table row; rows crowd around the horizon. */
export const lutElevation = (v: number): number => {
  const s = v * 2 - 1;
  return Math.sign(s) * s * s * 90;
};
export const lutRow = (elevation: number): number => (Math.sign(elevation) * Math.sqrt(Math.abs(elevation) / 90) * 0.5 + 0.5) * (LUT_H - 1);

/**
 * Sky brightness tables in cd/m2 for one sun position. Columns run from facing the sun (0) to facing
 * away (180 degrees). `air` is molecular scattering, `mie` is the haze glow before its phase function.
 */
export interface SkyTables {
  air: Float32Array;
  mie: Float32Array;
  /** Colour of light arriving from the whole dome, in lux. */
  ambient: RGB;
  /** Colour of the horizon away from the sun, cd/m2. */
  horizon: RGB;
}

export function computeSky(sunElevation: number, haze: number, out?: SkyTables): SkyTables {
  const air = out?.air ?? new Float32Array(LUT_W * LUT_H * 3);
  const mie = out?.mie ?? new Float32Array(LUT_W * LUT_H * 3);
  // Below this the scattering is too faint to compute well; the colour is held and only the level falls.
  const e = Math.max(sunElevation, -7.5);
  const se = Math.sin(e * DEG);
  const ce = Math.cos(e * DEG);
  const steps = 16;
  const sum: RGB = [0, 0, 0];
  const isMie = MIE * haze;
  for (let y = 0; y < LUT_H; y++) {
    const el = Math.max(lutElevation(y / (LUT_H - 1)), 0.15);
    const mu = Math.sin(el * DEG);
    const cv = Math.cos(el * DEG);
    const r0 = EARTH + 50;
    const len = Math.min(-r0 * mu + Math.sqrt((r0 * mu) ** 2 - r0 * r0 + (EARTH + TOP) ** 2), 900000);
    const weight = Math.max(0, Math.sin(lutElevation(y / (LUT_H - 1)) * DEG)) * cv * Math.abs(lutElevation(Math.min(1, (y + 0.5) / (LUT_H - 1))) - lutElevation((y - 0.5) / (LUT_H - 1)));
    for (let x = 0; x < LUT_W; x++) {
      const az = (x / (LUT_W - 1)) * Math.PI;
      const cosT = cv * Math.cos(az) * ce + mu * se;
      const phase = 0.0597 * (1 + cosT * cosT);
      let dr = 0;
      let dm = 0;
      let dz = 0;
      const a: RGB = [0, 0, 0];
      const m: RGB = [0, 0, 0];
      for (let i = 0; i < steps; i++) {
        const t0 = (i / steps) ** 2 * len;
        const t1 = ((i + 1) / steps) ** 2 * len;
        const t = (t0 + t1) / 2;
        const ds = t1 - t0;
        const px = t * cv * Math.cos(az);
        const pz = t * cv * Math.sin(az);
        const py = r0 + t * mu;
        const r = Math.sqrt(px * px + pz * pz + py * py);
        const h = r - EARTH;
        if (h > TOP) break;
        const rho = Math.exp(-h / HR) * ds;
        const rhoM = Math.exp(-h / HM) * ds;
        dr += rho;
        dm += rhoM;
        dz += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * ds;
        const sunMu = (px * ce + py * se) / r;
        const d = lookup(h, sunMu);
        for (let k = 0; k < 3; k++) {
          const T = Math.exp(-(RAYLEIGH[k]! * (dr + d[0]) + isMie * (dm + d[1]) + OZONE[k]! * (dz + d[2])));
          a[k]! += RAYLEIGH[k]! * rho * T;
          m[k]! += isMie * rhoM * T;
        }
      }
      const o = (y * LUT_W + x) * 3;
      for (let k = 0; k < 3; k++) {
        air[o + k] = a[k]! * (phase + 0.02) + m[k]! * 0.018;
        mie[o + k] = m[k]!;
        sum[k]! += (air[o + k]! + m[k]! * 0.05) * weight;
      }
    }
  }
  const norm = (DEG * 2 * Math.PI) / LUT_W;
  const raw = luminance(sum) * norm;
  const scale = domeIlluminance(sunElevation) / Math.max(raw, 1e-30);
  // Light that bounced many times reaches every part of the dome, even the side in the Earth's shadow.
  // Single scattering misses it, so a share of the energy is spread evenly, bluer as the sun sinks.
  const dusk = smoothstep(4, -5, sunElevation);
  const share = lerp(0.22, 0.66, dusk);
  const even: RGB = [lerp(0.8, 0.46, dusk), lerp(0.98, 0.84, dusk), lerp(1.6, 2.15, dusk)];
  const evenLum = luminance(even);
  const dome = (domeIlluminance(sunElevation) / Math.PI) * share;
  for (let y = 0; y < LUT_H; y++) {
    const el = Math.max(0, lutElevation(y / (LUT_H - 1)));
    const lift = 1.35 - 0.5 * Math.sin(el * DEG);
    for (let x = 0; x < LUT_W; x++) {
      for (let k = 0; k < 3; k++) {
        const i = (y * LUT_W + x) * 3 + k;
        air[i] = air[i]! * scale * (1 - share) + ((dome * even[k]!) / evenLum) * lift;
        mie[i]! *= scale * (1 - share);
      }
    }
  }
  const ambient = sum.map((v, k) => v * norm * scale * (1 - share) + (dome * Math.PI * even[k]!) / evenLum) as RGB;
  const row = Math.round(lutRow(1.5));
  const o = (row * LUT_W + LUT_W - 6) * 3;
  return { air, mie, ambient, horizon: [air[o]!, air[o + 1]!, air[o + 2]!] };
}
