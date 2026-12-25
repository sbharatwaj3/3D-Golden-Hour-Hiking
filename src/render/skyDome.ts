import * as THREE from 'three';
import { computeSky, LUT_H, LUT_W, luminance, sunTransmittance, type RGB, type SkyTables } from '../sky/atmosphere';
import { cloudyAmbient, keyLight, sceneLuminance, SOLAR_LUX, type KeyLight } from '../sky/light';
import { moonIllumination, toVector, type SkyPosition } from '../sky/sun';
import type { WeatherParams } from '../sky/weather';
import { DEG, smoothstep } from '../world/math';
import { SHARED_DECL, SKY_FN, WORLD_FN } from './glsl';
import { MASK } from '../scoring/masks';
import { shared } from './uniforms';

const DOME_FRAG = /* glsl */ `
precision highp float;
${SHARED_DECL}
uniform vec3 uMoonDir, uCloudKey, uCloudKeyDir; uniform mat3 uStarTurn;
uniform float uMoonLit, uMoonPhase, uStars, uAurora, uFlash, uSunDisc;
varying vec3 vDir;
${SKY_FN}
${WORLD_FN}
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
/** One possible star per cell of a cube grid; brightness follows a steep power law like the real sky. */
vec3 starField(vec3 d) {
  vec3 a = abs(d);
  float m = max(a.x, max(a.y, a.z));
  vec3 face = step(m, a) * sign(d);
  vec2 uv = a.x == m ? d.yz / m : a.y == m ? d.xz / m : d.xy / m;
  vec3 sum = vec3(0.0);
  float px = max(length(fwidth(uv)), 1e-5);
  for (int k = 0; k < 2; k++) {
    float cells = k == 0 ? 30.0 : 85.0;
    vec2 g = uv * cells; vec2 id = floor(g);
    vec3 key = vec3(id, dot(face, vec3(1.0, 2.0, 3.0)) * 7.0 + float(k) * 31.0) + 200.0;
    vec2 at = 0.15 + 0.7 * vec2(hash3(key), hash3(key + 17.0));
    float mag = hash3(key + 41.0);
    float r = length(fract(g) - at) / cells;
    float size = max(px * 0.75, 0.00045);
    float power = pow(mag, k == 0 ? 26.0 : 30.0) * (k == 0 ? 1.0 : 0.35);
    float tw = hash3(key + 71.0);
    vec3 tint = mix(vec3(1.0, 0.72, 0.5), vec3(0.65, 0.78, 1.0), tw);
    // Energy is kept constant, so a star does not fade when the pixels get smaller.
    sum += tint * power * exp(-r * r / (size * size)) * (0.0009 * 0.0009) / (size * size);
  }
  return sum;
}
float cloudDensity(vec2 p) {
  float n = texture2D(uNoiseTex, p).r * 0.62 + texture2D(uNoiseTex, p * 3.1 + 0.21).r * 0.26 + texture2D(uNoiseTex, p * 9.7 + 0.53).g * 0.12;
  return smoothstep(mix(0.68, 0.27, uCloud), mix(0.86, 0.6, uCloud), n);
}
void main() {
  vec3 dir = normalize(vDir);
  if (uMask > 0.5) { gl_FragColor = maskOutput(${MASK.sky}.0, 0.0, 16000.0); return; }
  vec3 col = skyRadiance(dir);
  float up = smoothstep(-0.02, 0.12, dir.y);
  float clearSky = 1.0 - uOvercast.a;
  vec3 beyond = vec3(0.0);
  if (uStars > 0.001 && dir.y > -0.05) {
    vec3 s = uStarTurn * dir;
    beyond += starField(s) * uStars * up;
    // A pale river of far stars across the sky.
    float band = exp(-pow(dot(s, normalize(vec3(0.42, 0.55, 0.72))) / 0.2, 2.0));
    float dust = texture2D(uNoiseTex, s.xy * 1.3 + s.z * 0.7).r;
    float grains = texture2D(uNoiseTex, s.yz * 4.1 + s.x * 2.0).g;
    beyond += vec3(0.75, 0.8, 1.0) * band * smoothstep(0.35, 0.75, dust * 0.7 + grains * 0.35) * uStars * 0.0016 * up;
  }
  if (uAurora > 0.001 && dir.y > 0.02) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 18; i++) {
      float h = 1.0 + float(i) * 0.075;
      vec2 q = dir.xz / (dir.y + 0.12) * h;
      float fold = texture2D(uNoiseTex, q * vec2(0.03, 0.05) + vec2(uTime * 0.0016, 0.0)).r;
      float curtain = exp(-pow((fract(q.y * 0.22 + fold * 2.6 + 0.1) - 0.5) * 9.0, 2.0));
      float rays = 0.45 + 0.75 * texture2D(uNoiseTex, vec2(q.x * 0.21 + fold * 1.5, uTime * 0.004)).g;
      float f = float(i) / 18.0;
      vec3 c = mix(vec3(0.12, 1.0, 0.42), vec3(0.65, 0.16, 0.85), smoothstep(0.25, 1.0, f));
      sum += c * curtain * rays * exp(-f * 2.4);
    }
    float north = smoothstep(0.85, -0.6, normalize(dir.xz + 1e-4).y);
    beyond += sum * uAurora * 0.012 * uPre * smoothstep(0.02, 0.25, dir.y) * (0.25 + 0.75 * north);
  }
  float md = dot(dir, uMoonDir);
  float moonR = 0.0068;
  if (md > 0.9995) {
    vec3 mx = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.01))); vec3 my = cross(mx, uMoonDir);
    vec2 q = vec2(dot(dir, mx), dot(dir, my)) / moonR;
    float r2 = dot(q, q);
    if (r2 < 1.0) {
      vec3 n = vec3(q, sqrt(1.0 - r2));
      float a = uMoonPhase * 6.28318;
      float day = smoothstep(-0.03, 0.12, dot(n, vec3(sin(a), 0.0, -cos(a))));
      float seas = texture2D(uNoiseTex, q * 0.16 + 0.3).r;
      beyond = mix(beyond, vec3(1.0, 0.96, 0.88) * day * (0.55 + 0.6 * smoothstep(0.4, 0.62, seas)) * uMoonLit, smoothstep(1.0, 0.94, r2));
    }
  }
  col += beyond * clearSky;
  float sd = dot(dir, uSunDir);
  float disc = smoothstep(0.999975, 0.999986, sd);
  col += uKeyColor * uSunDisc * (disc * 9000.0 + 14.0 * pow(max(sd, 0.0), 9000.0)) * smoothstep(-0.012, 0.002, dir.y);

  if (dir.y > 0.012) {
    vec2 p = dir.xz / (dir.y + 0.06) * 0.075 + uCloudShift;
    float d = cloudDensity(p);
    if (d > 0.003) {
      vec2 toKey = uCloudKeyDir.xz / max(uCloudKeyDir.y + 0.25, 0.25);
      float d1 = cloudDensity(p + toKey * 0.010);
      float d2 = cloudDensity(p + toKey * 0.028);
      float shade = exp(-(d1 * 1.5 + d2 * 1.6));
      float c = dot(dir, uCloudKeyDir);
      float silver = hgPhase(c, 0.6) * 5.0 * (1.0 - d * 0.6);
      vec3 lit = uCloudKey * (0.75 * shade + silver * exp(-d * 1.6)) * 0.3183;
      vec3 base = uAmbient * 0.3183 * mix(1.35, 0.55, d * smoothstep(0.4, 1.0, uCloud)) * mix(1.0, 0.4, clamp(uStars / max(uPre, 1e-6), 0.0, 1.0));
      vec3 cloud = (lit + base) * 0.85 + vec3(0.75, 0.8, 1.0) * uFlash * (0.4 + d);
      float a = d * smoothstep(0.012, 0.16, dir.y);
      col = mix(col, cloud, clamp(a * 1.05, 0.0, 1.0));
    }
  }
  gl_FragColor = vec4(min(col, vec3(30000.0)), 1.0);
}`;

export interface SkyInput {
  sun: SkyPosition;
  moon: SkyPosition;
  phase: number;
  latitude: number;
  /** Total hours, for the turning of the stars and drifting clouds. */
  hours: number;
  weather: WeatherParams;
  aurora: number;
}

const halves = (n: number): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint16Array(n * 4), LUT_W, LUT_H, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  return t;
};

/** Owns the sky dome and every light value derived from the time and the weather. */
export class SkyRenderer {
  readonly dome: THREE.Mesh;
  readonly key = new THREE.DirectionalLight(0xffffff, 1);
  readonly fill = new THREE.HemisphereLight(0xffffff, 0x808080, 1);
  light: KeyLight = { source: 'sun', position: { elevation: 45, azimuth: 180 }, color: [1, 1, 1] };
  ambient: RGB = [1, 1, 1];
  /** Expected mid-tone luminance of the scene, cd/m2. */
  luminance = 1000;
  private tables: SkyTables | null = null;
  private readonly air = halves(LUT_W * LUT_H);
  private readonly mie = halves(LUT_W * LUT_H);
  private lastElevation = 999;
  private lastHaze = 0;
  private readonly material: THREE.ShaderMaterial;
  private flash = 0;

  constructor() {
    shared.uSkyAir.value = this.air;
    shared.uSkyMie.value = this.mie;
    this.material = new THREE.ShaderMaterial({
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: DOME_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        ...shared,
        uMoonDir: { value: new THREE.Vector3() },
        uCloudKey: { value: new THREE.Vector3() },
        uCloudKeyDir: { value: new THREE.Vector3(0, 1, 0) },
        uStarTurn: { value: new THREE.Matrix3() },
        uMoonLit: { value: 0 },
        uMoonPhase: { value: 0 },
        uStars: { value: 0 },
        uAurora: { value: 0 },
        uFlash: { value: 0 },
        uSunDisc: { value: 1 },
      },
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 32), this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 10;
    this.key.castShadow = true;
  }

  /** Brightens the world for a lightning strike, 0 to 1. */
  setFlash(v: number): void {
    this.flash = v;
  }

  update(i: SkyInput): void {
    const { sun, moon, weather } = i;
    this.light = keyLight(sun, moon, i.phase, weather.haze, weather.cloud);
    if (Math.abs(sun.elevation - this.lastElevation) > (Math.abs(sun.elevation) < 12 ? 0.06 : 0.25) || Math.abs(weather.haze - this.lastHaze) > 0.05 || !this.tables) {
      this.tables = computeSky(sun.elevation, weather.haze, this.tables ?? undefined);
      this.lastElevation = sun.elevation;
      this.lastHaze = weather.haze;
    }
    const t = this.tables;
    // Moonlit nights lift the whole dome a little, in moonlight's own soft blue.
    const moonUp = smoothstep(-2, 25, moon.elevation) * moonIllumination(i.phase) ** 1.6 * smoothstep(-4, -10, sun.elevation) * 0.045;
    const amb: RGB = [t.ambient[0] + moonUp * 0.5, t.ambient[1] + moonUp * 0.8, t.ambient[2] + moonUp * 1.7];
    this.ambient = cloudyAmbient(amb, sun.elevation, weather.cloud, weather.rain);
    const flash = this.flash;
    const flashLux = flash * Math.max(4, luminance(this.ambient) * 0.9);
    this.luminance = Math.max(sceneLuminance(this.light, this.ambient), 0.0004);
    const pre = 0.18 / this.luminance;
    shared.uPre.value = pre;

    const half = THREE.DataUtils.toHalfFloat;
    const a = this.air.image.data as unknown as Uint16Array;
    const m = this.mie.image.data as unknown as Uint16Array;
    const lift = moonUp / Math.PI;
    for (let k = 0; k < LUT_W * LUT_H; k++) {
      a[k * 4] = half(Math.min(60000, (t.air[k * 3]! + lift * 0.5) * pre));
      a[k * 4 + 1] = half(Math.min(60000, (t.air[k * 3 + 1]! + lift * 0.8) * pre));
      a[k * 4 + 2] = half(Math.min(60000, (t.air[k * 3 + 2]! + lift * 1.7) * pre));
      a[k * 4 + 3] = half(1);
      for (let c = 0; c < 3; c++) m[k * 4 + c] = half(Math.min(60000, t.mie[k * 3 + c]! * pre));
      m[k * 4 + 3] = half(1);
    }
    this.air.needsUpdate = true;
    this.mie.needsUpdate = true;

    const sv = toVector(sun);
    const mv = toVector(moon);
    shared.uSunDir.value.set(...sv);
    const kv = this.light.source === 'sun' ? sv : mv;
    shared.uKeyDir.value.set(...kv);
    const kc = this.light.color;
    shared.uKeyColor.value.setRGB(kc[0] * pre, kc[1] * pre, kc[2] * pre, THREE.LinearSRGBColorSpace);
    const am = this.ambient.map((v, k) => (v + flashLux * [0.8, 0.9, 1.1][k]!) * pre) as RGB;
    shared.uAmbient.value.setRGB(am[0], am[1], am[2], THREE.LinearSRGBColorSpace);
    const over = smoothstep(0.62, 0.97, weather.cloud);
    shared.uOvercast.value.set((am[0] / Math.PI) * 1.05, (am[1] / Math.PI) * 1.05, (am[2] / Math.PI) * 1.08, over * 0.93);
    shared.uCloud.value = weather.cloud;
    shared.uWind.value = weather.wind;
    shared.uCloudShift.value.set(i.hours * 0.055, i.hours * 0.021);

    this.key.color.setRGB(1, 1, 1, THREE.LinearSRGBColorSpace);
    this.key.color.copy(shared.uKeyColor.value);
    this.key.intensity = 1;
    this.fill.color.copy(shared.uAmbient.value).multiplyScalar(1.12);
    // Light bounced off sunlit ground warms the undersides of things.
    const bounce = Math.max(0, kv[1]) * 0.16;
    this.fill.groundColor.copy(shared.uAmbient.value).multiplyScalar(0.42);
    this.fill.groundColor.r += shared.uKeyColor.value.r * bounce * 1.1;
    this.fill.groundColor.g += shared.uKeyColor.value.g * bounce * 0.95;
    this.fill.groundColor.b += shared.uKeyColor.value.b * bounce * 0.6;

    const u = this.material.uniforms;
    (u.uMoonDir!.value as THREE.Vector3).set(...mv);
    u.uMoonPhase!.value = i.phase;
    // The moon's face is far brighter than the land it lights, as in real night photographs.
    u.uMoonLit!.value = 2600 * pre * smoothstep(-3, 4, moon.elevation) * (sun.elevation > -6 ? 0.8 : 1);
    u.uStars!.value = 2.4 * pre * smoothstep(-5, -13, sun.elevation);
    u.uAurora!.value = i.aurora;
    u.uFlash!.value = flash * 0.5 * (0.18 + pre * 2);
    u.uSunDisc!.value = this.light.source === 'sun' ? 1 - over : 0;
    // Clouds hang high enough to catch the sun for a while after it has set on the ground.
    const cloudSun = sunTransmittance(sun.elevation + 2.6, weather.haze * 0.6).map((v) => v * SOLAR_LUX * smoothstep(-4.2, -0.5, sun.elevation) * (1 - over * 0.85)) as RGB;
    const ck = this.light.source === 'sun' || sun.elevation > -4.2 ? cloudSun : kc;
    (u.uCloudKey!.value as THREE.Vector3).set(ck[0] * pre, ck[1] * pre, ck[2] * pre);
    (u.uCloudKeyDir!.value as THREE.Vector3).set(...(sun.elevation > -4.2 ? toVector({ elevation: Math.max(sun.elevation, 1.5), azimuth: sun.azimuth }) : mv));
    // The heavens turn once per day about the celestial pole.
    const spin = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(0, Math.sin(i.latitude * DEG), -Math.cos(i.latitude * DEG)), i.hours * 15.041 * DEG);
    (u.uStarTurn!.value as THREE.Matrix3).setFromMatrix4(spin);
  }
}
