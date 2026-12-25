import * as THREE from 'three';
import type { Develop } from '../camera/rig';
import { FULLSCREEN_VERT, SHARED_DECL, SKY_FN, WORLD_FN } from './glsl';
import { shared } from './uniforms';
import type { ScreenInputs } from './water';

export interface FocusSettings {
  /** 0 turns blur off. Otherwise aperture diameter in mm. */
  aperture: number;
  focalMm: number;
  distance: number;
  taps: number;
}

const DEPTH_FN = /* glsl */ `
uniform float uNear, uFar;
float linearZ(float raw) { float d = raw * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - d * (uFar - uNear)); }
`;

const COPY = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D tScene, tDepth;
void main() { gl_FragColor = texture2D(tScene, vUv); gl_FragDepth = texture2D(tDepth, vUv).x; }`;

const AIR = /* glsl */ `
precision highp float; varying vec2 vUv;
${SHARED_DECL}
${DEPTH_FN}
uniform sampler2D tScene, tDepth; uniform mat4 uInvViewProj; uniform vec3 uCam;
uniform vec4 uFog; // density per metre, height, haze, rain
uniform float uRainbow, uMarch, uSeed;
${SKY_FN}
${WORLD_FN}
float fogAt(vec3 p) {
  float floorY = texture2D(uHeightTex, worldUv(p.xz)).g;
  float above = max(p.y - floorY, 0.0);
  float bank = texture2D(uNoiseTex, p.xz / 1500.0 + uCloudShift * 1.5).r * 0.65 + texture2D(uNoiseTex, p.xz / 420.0 - uCloudShift * 2.0 + p.y * 0.002).r * 0.35;
  float top = uFog.y * (0.45 + 1.5 * bank);
  return uFog.x * exp(-pow(above / top, 1.6)) * smoothstep(0.24, 0.6, bank) + uFog.z * 0.000035 * exp(-max(p.y, 0.0) / 260.0);
}
vec3 bow(float a) {
  float x = (a - 40.6) / 2.0; // violet inside, red outside
  if (x < -0.6 || x > 1.6) return vec3(0.0);
  vec3 c = vec3(exp(-pow((x - 0.95) * 3.2, 2.0)), exp(-pow((x - 0.55) * 3.4, 2.0)), exp(-pow((x - 0.15) * 3.2, 2.0)));
  c.r += 0.35 * exp(-pow((x + 0.05) * 5.0, 2.0));
  return c;
}
void main() {
  vec3 col = texture2D(tScene, vUv).rgb;
  float raw = texture2D(tDepth, vUv).x;
  vec4 far = uInvViewProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(far.xyz / far.w - uCam);
  vec4 h = uInvViewProj * vec4(vUv * 2.0 - 1.0, raw * 2.0 - 1.0, 1.0);
  bool sky = raw > 0.99999;
  float dist = sky ? 7000.0 : length(h.xyz / h.w - uCam);
  // Clear air: blue is scattered out first, and the sky's own light is scattered in.
  if (!sky) {
    vec3 ext = (vec3(5.8, 13.6, 33.1) * 2.6 + 9.0 * uFog.z + 420.0 * uFog.w) * 1e-6;
    vec3 T = exp(-ext * dist * exp(-max(uCam.y + dir.y * dist * 0.5, 0.0) / 1400.0));
    vec3 inDir = normalize(vec3(dir.x, max(dir.y, 0.015), dir.z));
    col = col * T + skyRadiance(inDir) * (1.0 - T) * 0.92;
  }
  // Fog and haze, marched so that hills cut real shafts of light through them.
  if (uFog.x > 0.00002 || uFog.z > 0.5) {
    float reach = min(dist, 4200.0);
    float jitter = fract(sin(dot(gl_FragCoord.xy + uSeed, vec2(12.9898, 78.233))) * 43758.5453);
    float od = 0.0; vec3 inscatter = vec3(0.0);
    float c = dot(dir, uKeyDir);
    float phase = hgPhase(c, 0.68) * 0.75 + 0.02;
    vec3 amb = uAmbient * 0.3183 * 0.85;
    float prev = 0.0;
    for (int i = 0; i < 32; i++) {
      if (float(i) >= uMarch) break;
      float f = (float(i) + jitter) / uMarch;
      float t = reach * f * f;
      float ds = reach * pow((float(i) + 1.0) / uMarch, 2.0) - reach * pow(float(i) / uMarch, 2.0);
      vec3 p = uCam + dir * t;
      float k = fogAt(p) * ds;
      float light = smoothstep(-2.0, 10.0, p.y - texture2D(uShadowTex, worldUv(p.xz)).r);
      float seen = exp(-od);
      inscatter += seen * (1.0 - exp(-k)) * (amb + uKeyColor * light * phase);
      od += k;
      prev = t;
    }
    col = col * exp(-od) + inscatter;
  }
  if (uRainbow > 0.003) {
    float a = acos(clamp(dot(dir, -uSunDir), -1.0, 1.0)) * 57.29578;
    float room = clamp(dist / 900.0, 0.0, 1.0);
    vec3 b = bow(a) + bow(91.6 - a) * 0.28;
    float inner = smoothstep(42.0, 30.0, a) * 0.05;
    float shape = texture2D(uNoiseTex, dir.xz * 0.5 + uCloudShift).r;
    col += (b * vec3(1.0, 0.92, 1.25) + inner) * uKeyColor * uRainbow * room * 0.05 * smoothstep(0.25, 0.6, shape);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const RAYS = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D tScene, tDepth; uniform vec2 uSunUv; uniform float uAspect;
void main() {
  vec2 d = (uSunUv - vUv) / 28.0; vec2 p = vUv; vec3 s = vec3(0.0); float w = 1.0, n = 0.0;
  p += d * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  for (int i = 0; i < 28; i++) {
    float open = step(0.99999, texture2D(tDepth, p).x);
    vec2 q = (p - uSunUv) * vec2(uAspect, 1.0);
    s += open * min(texture2D(tScene, p).rgb, vec3(6.0)) * smoothstep(0.42, 0.0, length(q)) * w; n += w; w *= 0.965; p += d;
  }
  gl_FragColor = vec4(s / n, 1.0);
}`;

const DOF = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D tScene, tDepth; ${DEPTH_FN}
uniform vec2 uTexel; uniform float uCocScale, uFocus, uMaxPx, uTaps, uSeed;
float coc(vec2 uv) { float z = linearZ(texture2D(tDepth, uv).x); return clamp(uCocScale * (z - uFocus) / z, -uMaxPx, uMaxPx); }
void main() {
  float c0 = coc(vUv);
  vec3 sum = texture2D(tScene, vUv).rgb; float w = 1.0;
  float a0 = fract(sin(dot(gl_FragCoord.xy + uSeed, vec2(12.9898, 78.233))) * 43758.5453) * 6.283;
  for (int i = 1; i < 160; i++) {
    if (float(i) >= uTaps) break;
    float r = sqrt(float(i) / uTaps) * uMaxPx;
    float a = float(i) * 2.39996 + a0;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uTexel;
    float c = coc(uv);
    // Background blur may not spill over a sharper, nearer subject.
    float s = c > c0 ? min(abs(c), abs(c0) * 1.6) : abs(c);
    float k = smoothstep(r - 1.0, r + 1.0, s) / max(s * s, 1.0);
    sum += min(texture2D(tScene, uv).rgb, vec3(400.0)) * k * 3.0; w += k * 3.0;
  }
  gl_FragColor = vec4(sum / w, 1.0);
}`;

const DOWN = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uTexel; uniform float uClamp;
void main() {
  vec3 s = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += min(texture2D(tScene, vUv + vec2(x, y) * uTexel * 1.3).rgb, vec3(uClamp));
  gl_FragColor = vec4(s / 9.0, 1.0);
}`;

const DEVELOP = /* glsl */ `
precision highp float; varying vec2 vUv;
uniform sampler2D tScene, tB1, tB2, tB3, tRays;
uniform float uExposure, uGain, uWhite, uContrast, uSaturation, uMono, uCross, uHalation, uVignette, uRayGain, uAspect, uZebra;
uniform vec3 uWb, uShadowTint, uHighTint;
vec3 curve(vec3 x) {
  vec3 g = max(x, 0.0) * uGain;
  vec3 y = clamp(g * (1.0 + g / (uWhite * uWhite)) / (1.0 + g), 0.0, 1.0);
  vec3 lo = 0.18 * pow(y / 0.18, vec3(uContrast));
  vec3 hi = 1.0 - 0.82 * pow((1.0 - y) / 0.82, vec3(uContrast));
  return mix(lo, hi, step(0.18, y));
}
void main() {
  vec3 col = texture2D(tScene, vUv).rgb;
  vec3 b = texture2D(tB1, vUv).rgb * 0.45 + texture2D(tB2, vUv).rgb * 0.33 + texture2D(tB3, vUv).rgb * 0.22;
  col = mix(col, b, 0.035) + texture2D(tRays, vUv).rgb * uRayGain;
  col += vec3(1.0, 0.28, 0.08) * max(texture2D(tB2, vUv).rgb - texture2D(tScene, vUv).rgb * 0.6, 0.0) * uHalation;
  vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0) / length(vec2(uAspect, 1.0) * 0.5);
  col *= 1.0 - uVignette * smoothstep(0.1, 1.0, dot(q, q));
  col *= uExposure * uWb;
  float clip = max(col.r, max(col.g, col.b)) / uWhite * uGain;
  vec3 y = curve(col);
  float l = dot(y, vec3(0.2126, 0.7152, 0.0722));
  y = mix(y, vec3(y.g + y.b, y.r + y.b, y.r + y.g) * 0.5, uCross);
  y = mix(vec3(l), y, uSaturation);
  y = mix(y, vec3(l), uMono);
  y *= mix(uShadowTint, uHighTint, smoothstep(0.02, 0.75, l));
  y = clamp(y, 0.0, 1.0);
  y = mix(y * 12.92, 1.055 * pow(y, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, y));
  if (uZebra > 0.5 && clip > 1.0) y = mix(y, vec3(step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 11.0))), 0.75);
  gl_FragColor = vec4(y, 1.0);
}`;

const FINISH = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uTexel, uPixels;
uniform float uNoise, uGrain, uGrainSize, uSeed, uFxaa, uMono;
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  if (uFxaa > 0.5) {
    float nw = luma(texture2D(tScene, vUv + vec2(-1, -1) * uTexel).rgb), ne = luma(texture2D(tScene, vUv + vec2(1, -1) * uTexel).rgb);
    float sw = luma(texture2D(tScene, vUv + vec2(-1, 1) * uTexel).rgb), se = luma(texture2D(tScene, vUv + vec2(1, 1) * uTexel).rgb);
    float m = luma(c), lo = min(m, min(min(nw, ne), min(sw, se))), hi = max(m, max(max(nw, ne), max(sw, se)));
    if (hi - lo > 0.04) {
      vec2 d = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
      float r = 1.0 / (min(abs(d.x), abs(d.y)) + max((nw + ne + sw + se) * 0.03125, 0.0078));
      d = clamp(d * r, -6.0, 6.0) * uTexel;
      vec3 a = 0.5 * (texture2D(tScene, vUv + d * (1.0 / 3.0 - 0.5)).rgb + texture2D(tScene, vUv + d * (2.0 / 3.0 - 0.5)).rgb);
      vec3 b = a * 0.5 + 0.25 * (texture2D(tScene, vUv - d * 0.5).rgb + texture2D(tScene, vUv + d * 0.5).rgb);
      float lb = luma(b); c = (lb < lo || lb > hi) ? a : b;
    }
  }
  // Grain is sized against the frame, so a photo and its preview match.
  vec2 p = vUv * vec2(uPixels.x / uPixels.y, 1.0) * 1600.0;
  float l = luma(c);
  if (uNoise > 0.001) {
    vec2 k = p / 1.35;
    vec3 n = vec3(vnoise(k + uSeed), vnoise(k + uSeed + 91.0), vnoise(k + uSeed + 193.0)) - 0.5;
    n = mix(vec3(dot(n, vec3(0.333))) * 1.7, n, 0.55 * (1.0 - uMono));
    c += n * uNoise * (1.25 - l) ;
  }
  if (uGrain > 0.001) {
    float g = vnoise(p / uGrainSize + uSeed) + 0.6 * vnoise(p / (uGrainSize * 0.55) + uSeed * 1.7) - 0.8;
    c += g * uGrain * (0.35 + 1.5 * l * (1.0 - l));
  }
  c += (h(gl_FragCoord.xy + uSeed) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const FOCUS = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D tDepth; ${DEPTH_FN} uniform vec2 uAt, uSpread;
void main() {
  // The nearest thing among a few samples, so autofocus prefers a branch or an animal over the hill behind.
  float z = 1e6;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) z = min(z, linearZ(texture2D(tDepth, uAt + vec2(x, y) * uSpread).x));
  gl_FragColor = vec4(z, 0.0, 0.0, 1.0);
}`;

const ADD = /* glsl */ `precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform float uWeight; void main() { gl_FragColor = vec4(min(texture2D(tScene, vUv).rgb, vec3(20000.0)) * uWeight, 1.0); }`;

const SHADOW = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D uHeightTex; uniform vec3 uKeyDir;
void main() {
  vec2 dir = normalize(uKeyDir.xz + 1e-5) / 4104.0;
  float rise = max(uKeyDir.y, 0.0) / max(length(uKeyDir.xz), 1e-3);
  float best = -500.0; float t = 14.0;
  for (int i = 0; i < 64; i++) {
    vec2 p = vUv + dir * t;
    if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) break;
    best = max(best, texture2D(uHeightTex, p).r - t * rise - 2.0);
    t *= 1.095; 
  }
  gl_FragColor = vec4(best, 0.0, 0.0, 1.0);
}`;

const HALF: THREE.RenderTargetOptions = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };

/** The chain from raw scene to finished picture. One instance draws the live view, another draws photos. */
export class Pipeline {
  readonly inputs: ScreenInputs = {
    tScene: { value: null },
    tDepth: { value: null },
    uNear: { value: 0.3 },
    uFar: { value: 12000 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  };
  private width = 0;
  private height = 0;
  private opaque!: THREE.WebGLRenderTarget;
  private main!: THREE.WebGLRenderTarget;
  private air!: THREE.WebGLRenderTarget;
  private dof!: THREE.WebGLRenderTarget;
  private rays!: THREE.WebGLRenderTarget;
  private bloom: THREE.WebGLRenderTarget[] = [];
  private ldr!: THREE.WebGLRenderTarget;
  private sum: THREE.WebGLRenderTarget | null = null;
  readonly shadowField = new THREE.WebGLRenderTarget(513, 513, { type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  private readonly mats = new Map<string, THREE.ShaderMaterial>();
  private readonly scene = new THREE.Scene();
  private readonly quad: THREE.Mesh;
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private seed = 1;
  fog = new THREE.Vector4(0, 25, 1, 0);
  rainbow = 0;
  marchSteps = 14;
  reflectionSteps = 22;
  samples = 0;

  constructor(readonly renderer: THREE.WebGLRenderer) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private mat(name: string, fragmentShader: string, uniforms: Record<string, unknown>, extra: THREE.ShaderMaterialParameters = {}): THREE.ShaderMaterial {
    let m = this.mats.get(name);
    if (!m) {
      const u: Record<string, THREE.IUniform> = {};
      for (const k of Object.keys(uniforms)) u[k] = { value: null };
      m = new THREE.ShaderMaterial({ vertexShader: FULLSCREEN_VERT, fragmentShader, uniforms: { ...(fragmentShader.includes('uSkyAir') ? shared : {}), ...u }, depthTest: false, depthWrite: false, ...extra });
      this.mats.set(name, m);
    }
    for (const [k, v] of Object.entries(uniforms)) m.uniforms[k]!.value = v;
    return m;
  }

  private pass(m: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  }

  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  setSize(w: number, h: number, samples = this.samples): void {
    w = Math.max(16, Math.round(w));
    h = Math.max(16, Math.round(h));
    if (w === this.width && h === this.height && samples === this.samples) return;
    this.freeTargets();
    this.width = w;
    this.height = h;
    this.samples = samples;
    const depth = (): THREE.DepthTexture => {
      const d = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      d.minFilter = d.magFilter = THREE.NearestFilter;
      return d;
    };
    this.opaque = new THREE.WebGLRenderTarget(w, h, { ...HALF, depthBuffer: true, depthTexture: depth(), samples });
    this.main = new THREE.WebGLRenderTarget(w, h, { ...HALF, depthBuffer: true, depthTexture: depth() });
    this.air = new THREE.WebGLRenderTarget(w, h, HALF);
    this.dof = new THREE.WebGLRenderTarget(w, h, HALF);
    this.rays = new THREE.WebGLRenderTarget(w >> 2, h >> 2, HALF);
    this.bloom = [2, 3, 5].map((s) => new THREE.WebGLRenderTarget(Math.max(4, w >> s), Math.max(4, h >> s), HALF));
    this.ldr = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    this.inputs.uResolution.value.set(w, h);
  }

  /** Recomputes which parts of the land the current light cannot reach. */
  updateShadowField(): void {
    this.pass(this.mat('shadow', SHADOW, { uHeightTex: shared.uHeightTex.value, uKeyDir: shared.uKeyDir.value }), this.shadowField);
    shared.uShadowTex.value = this.shadowField.texture;
    this.renderer.setRenderTarget(null);
  }

  /** Draws land, water, air and rain. The result waits in an internal buffer for `finish` or `accumulate`. */
  renderScene(land: THREE.Scene, water: THREE.Scene, overlay: THREE.Scene, camera: THREE.PerspectiveCamera, focus: FocusSettings): void {
    const r = this.renderer;
    this.seed = (this.seed * 1.618 + 0.37) % 97;
    this.inputs.uNear.value = camera.near;
    this.inputs.uFar.value = camera.far;
    r.setRenderTarget(this.opaque);
    r.clear();
    r.render(land, camera);
    this.pass(this.mat('copy', COPY, { tScene: this.opaque.texture, tDepth: this.opaque.depthTexture }, { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth }), this.main);
    this.inputs.tScene.value = this.opaque.texture;
    this.inputs.tDepth.value = this.opaque.depthTexture;
    r.render(water, camera);
    const inv = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    this.pass(
      this.mat('air', AIR, { tScene: this.main.texture, tDepth: this.main.depthTexture, uInvViewProj: inv, uCam: camera.position, uFog: this.fog, uRainbow: this.rainbow, uMarch: this.marchSteps, uSeed: this.seed, uNear: camera.near, uFar: camera.far }),
      this.air,
    );
    this.inputs.tDepth.value = this.main.depthTexture;
    r.setRenderTarget(this.air);
    r.render(overlay, camera);

    const sun = new THREE.Vector3().copy(shared.uSunDir.value).multiplyScalar(1000).add(camera.position).project(camera);
    const facing = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).dot(shared.uSunDir.value);
    this.rayGain = facing > 0 && shared.uSunDir.value.y > -0.03 ? 0.5 * Math.min(1, 0.25 + 0.3 * this.fog.z) * Math.max(0, 1 - 0.55 * Math.max(Math.abs(sun.x), Math.abs(sun.y))) * (1 - shared.uOvercast.value.w) : 0;
    if (this.rayGain > 0.002) {
      this.pass(this.mat('rays', RAYS, { tScene: this.air.texture, tDepth: this.main.depthTexture, uSunUv: new THREE.Vector2(sun.x * 0.5 + 0.5, sun.y * 0.5 + 0.5), uAspect: this.width / this.height }), this.rays);
    }
    this.result = this.air;
    if (focus.aperture > 0) {
      // Thin lens: blur circle on a 36 mm wide sensor, as a radius in pixels.
      const s = focus.distance * 1000;
      const scale = ((focus.aperture * focus.focalMm) / Math.max(1, s - focus.focalMm) / 36 / 2) * this.width;
      const maxPx = Math.min(scale * 40, this.width * 0.016);
      if (scale > 0.15) {
        this.pass(
          this.mat('dof', DOF, { tScene: this.air.texture, tDepth: this.main.depthTexture, uTexel: new THREE.Vector2(1 / this.width, 1 / this.height), uCocScale: scale, uFocus: focus.distance, uMaxPx: Math.max(1, maxPx), uTaps: focus.taps, uSeed: this.seed, uNear: camera.near, uFar: camera.far }),
          this.dof,
        );
        this.result = this.dof;
      }
    }
  }
  private result!: THREE.WebGLRenderTarget;
  private rayGain = 0;

  /** Adds the current scene to a long exposure. */
  accumulate(weight: number, first: boolean): void {
    this.sum ??= new THREE.WebGLRenderTarget(this.width, this.height, { ...HALF, type: THREE.FloatType });
    if (first) {
      this.renderer.setRenderTarget(this.sum);
      this.renderer.clear();
    }
    this.pass(this.mat('add', ADD, { tScene: this.result.texture, uWeight: weight }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true }), this.sum);
  }

  /** Turns light into a picture: bloom, lens, exposure, film response, grain. */
  finish(d: Develop, target: THREE.WebGLRenderTarget | null, opts: { zebra?: boolean; fxaa?: boolean; accumulated?: boolean } = {}): void {
    const src = opts.accumulated && this.sum ? this.sum : this.result;
    let from: THREE.WebGLRenderTarget = src;
    for (const b of this.bloom) {
      this.pass(this.mat('down', DOWN, { tScene: from.texture, uTexel: new THREE.Vector2(1 / b.width, 1 / b.height), uClamp: 60 }), b);
      from = b;
    }
    this.pass(
      this.mat('develop', DEVELOP, {
        tScene: src.texture,
        tB1: this.bloom[0]!.texture,
        tB2: this.bloom[1]!.texture,
        tB3: this.bloom[2]!.texture,
        tRays: this.rays.texture,
        uRayGain: this.rayGain > 0.002 ? this.rayGain : 0,
        uExposure: d.exposure / shared.uPre.value,
        uGain: d.gain,
        uWhite: d.gain * 2 ** d.latitude,
        uContrast: d.contrast,
        uSaturation: d.saturation,
        uMono: d.mono,
        uCross: d.crosstalk,
        uHalation: d.halation,
        uVignette: d.vignette,
        uWb: new THREE.Vector3(...d.whiteBalance),
        uShadowTint: new THREE.Vector3(...d.shadowTint),
        uHighTint: new THREE.Vector3(...d.highlightTint),
        uAspect: this.width / this.height,
        uZebra: opts.zebra ? 1 : 0,
      }),
      this.ldr,
    );
    this.pass(
      this.mat('finish', FINISH, {
        tScene: this.ldr.texture,
        uTexel: new THREE.Vector2(1 / this.width, 1 / this.height),
        uPixels: new THREE.Vector2(this.width, this.height),
        uNoise: d.noise,
        uGrain: d.grain,
        uGrainSize: d.grainSize,
        uSeed: this.seed,
        uFxaa: opts.fxaa === false ? 0 : 1,
        uMono: d.mono,
      }),
      target,
    );
    this.renderer.setRenderTarget(null);
  }

  /** Writes the distance at a point of the frame (0 to 1 from the bottom left) into a 1 x 1 target. */
  measureFocus(x: number, y: number, target: THREE.WebGLRenderTarget): void {
    this.pass(this.mat('focus', FOCUS, { tDepth: this.main.depthTexture, uAt: new THREE.Vector2(x, y), uSpread: new THREE.Vector2(0.005 * (this.height / this.width), 0.005), uNear: this.inputs.uNear.value, uFar: this.inputs.uFar.value }), target);
    this.renderer.setRenderTarget(null);
  }

  /** Copies the light buffer into a small target, for metering. */
  shrinkLight(target: THREE.WebGLRenderTarget): void {
    this.pass(this.mat('down', DOWN, { tScene: this.bloom[2]!.texture, uTexel: new THREE.Vector2(1 / target.width, 1 / target.height), uClamp: 60 }), target);
    this.renderer.setRenderTarget(null);
  }

  /** Copies the finished picture into a small target, for the histogram. */
  shrinkPicture(target: THREE.WebGLRenderTarget): void {
    this.pass(this.mat('add2', ADD, { tScene: this.ldr.texture, uWeight: 1 }), target);
    this.renderer.setRenderTarget(null);
  }

  private freeTargets(): void {
    if (!this.width) return;
    for (const t of [this.opaque, this.main]) {
      t.depthTexture?.dispose();
      t.dispose();
    }
    for (const t of [this.air, this.dof, this.rays, this.ldr, ...this.bloom]) t.dispose();
    this.sum?.dispose();
    this.sum = null;
    this.width = 0;
  }

  dispose(): void {
    this.freeTargets();
    this.shadowField.dispose();
    for (const m of this.mats.values()) m.dispose();
  }
}
