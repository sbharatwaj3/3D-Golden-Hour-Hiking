import * as THREE from 'three';
import { GRID_CELL, GRID_N, HALF, RIVER_STRIDE, type WorldData } from '../world/types';
import { SHARED_DECL, SKY_FN, WORLD_FN } from './glsl';
import { MASK } from '../scoring/masks';
import { shared } from './uniforms';

export interface ScreenInputs {
  tScene: THREE.IUniform<THREE.Texture | null>;
  tDepth: THREE.IUniform<THREE.Texture | null>;
  uNear: THREE.IUniform<number>;
  uFar: THREE.IUniform<number>;
  uResolution: THREE.IUniform<THREE.Vector2>;
}

const VERT = /* glsl */ `
attribute vec4 aFlow; // flow x, flow z, foam, side
varying vec3 vWPos; varying vec4 vFlow; varying vec3 vNorm;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWPos = w.xyz; vFlow = aFlow; vNorm = normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SCREEN = /* glsl */ `
uniform sampler2D tScene, tDepth; uniform float uNear, uFar; uniform vec2 uResolution;
float viewZ(vec2 uv) { float d = texture2D(tDepth, uv).x * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - d * (uFar - uNear)); }
`;

const WATER_FRAG = /* glsl */ `
precision highp float;
${SHARED_DECL}
${SCREEN}
uniform mat4 uViewProj; uniform float uSteps;
varying vec3 vWPos; varying vec4 vFlow; varying vec3 vNorm;
${SKY_FN}
${WORLD_FN}
vec2 ripple(vec2 p) {
  vec2 a = texture2D(uNoiseTex, p).ba - 0.5;
  return a;
}
void main() {
  vec3 toEye = cameraPosition - vWPos;
  float dist = length(toEye);
  vec3 V = toEye / dist;
  if (uMask > 0.5) { gl_FragColor = maskOutput(${MASK.water}.0, 0.0, dist); return; }
  vec2 uv = gl_FragCoord.xy / uResolution;
  float myZ = 1.0 / gl_FragCoord.w;
  float speed = length(vFlow.xy);
  vec2 p = vWPos.xz;
  vec2 slope;
  float wind = 0.35 + uWind;
  if (speed > 0.01) {
    // Two copies of the ripples slide with the current and cross-fade, so the pattern never stretches.
    float t0 = fract(uTime * 0.55), t1 = fract(uTime * 0.55 + 0.5);
    vec2 f = vFlow.xy * 1.9;
    vec2 a = ripple((p - f * t0) / 5.0) + ripple((p - f * t0) / 1.9);
    vec2 b = ripple((p - f * t1) / 5.0 + 0.43) + ripple((p - f * t1) / 1.9 + 0.43);
    slope = mix(a, b, abs(t0 * 2.0 - 1.0)) * (0.35 + 0.8 * min(speed, 1.6));
  } else {
    vec2 w = vec2(0.8, 0.6) * uTime;
    slope = (ripple(p / 11.0 + w * 0.018) + ripple(p / 5.3 - w.yx * 0.021) + 0.7 * ripple(p / 2.1 + w * 0.05)) * 0.34 * wind;
    slope += (texture2D(uNoiseTex, p / 83.0 + w * 0.004).ba - 0.5) * 0.35 * wind * vFlow.w;
  }
  slope *= mix(1.0, 0.18, smoothstep(60.0, 900.0, dist));
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  if (vNorm.y < 0.95) N = normalize(vNorm + vec3(-slope.x, 0.0, -slope.y));

  float ground = viewZ(uv);
  float thick = max(0.0, ground - myZ) * dist / myZ;
  vec2 bent = uv + N.xz * 0.035 * clamp(thick, 0.0, 1.0) / (1.0 + dist * 0.05);
  if (viewZ(bent) < myZ) bent = uv;
  thick = max(0.0, viewZ(bent) - myZ) * dist / myZ;
  float vis = keyVisibility(vWPos);
  vec3 absorb = exp(-vec3(0.62, 0.17, 0.13) * thick);
  vec3 lit = (uAmbient + uKeyColor * vis * max(uKeyDir.y, 0.0)) * 0.3183;
  vec3 deep = lit * vec3(0.012, 0.045, 0.05);
  vec3 body = texture2D(tScene, bent).rgb * absorb + deep * (1.0 - absorb);

  // Reflection: march the depth buffer, and fall back to the sky model where the ray leaves the picture.
  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.004;
  vec3 refl = skyRadiance(normalize(R));
  float stepLen = 0.6 + dist * 0.035;
  float t = stepLen * (0.6 + 0.4 * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453));
  float prev = 0.0;
  for (int i = 0; i < 40; i++) {
    if (float(i) >= uSteps) break;
    vec4 c = uViewProj * vec4(vWPos + R * t, 1.0);
    if (c.w <= 0.0) break;
    vec2 s = c.xy / c.w * 0.5 + 0.5;
    if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) break;
    float z = viewZ(s);
    float edge = smoothstep(0.0, 0.08, min(min(s.x, 1.0 - s.x), 1.0 - s.y));
    if (z > uFar * 0.9) { if (float(i) > uSteps * 0.55) { refl = mix(refl, texture2D(tScene, s).rgb, edge); break; } }
    else if (c.w > z && c.w - z < (t - prev) * 2.2 + 1.5) {
      float lo = prev, hi = t;
      for (int k = 0; k < 5; k++) {
        float m = (lo + hi) * 0.5;
        vec4 q = uViewProj * vec4(vWPos + R * m, 1.0);
        if (q.w > viewZ(q.xy / q.w * 0.5 + 0.5)) hi = m; else lo = m;
      }
      vec4 q = uViewProj * vec4(vWPos + R * hi, 1.0);
      refl = mix(refl, texture2D(tScene, q.xy / q.w * 0.5 + 0.5).rgb, edge);
      break;
    }
    prev = t;
    t *= 1.27; t += stepLen * 0.4;
  }
  refl = mix(refl, (uAmbient + uKeyColor * 0.04) * 0.27, 1.0 - exp(-uFogDensity * 260.0));
  float F = 0.02 + 0.98 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  vec3 col = mix(body, refl, F);
  // Glitter path under a low sun.
  vec3 H = normalize(V + uKeyDir);
  float gloss = mix(900.0, 160.0, clamp(wind * 0.5 + speed * 0.3, 0.0, 1.0));
  vec3 Ng = normalize(vec3(-slope.x * 1.8, 1.0, -slope.y * 1.8));
  col += uKeyColor * vis * pow(max(dot(Ng, H), 0.0), gloss) * gloss * 0.04 * (0.05 + F);
  // Foam where water is fast, and a lace of it along the edges.
  float n = texture2D(uNoiseTex, (speed > 0.01 ? p - vFlow.xy * uTime * 1.1 : p + uTime * 0.05) / 3.4).g;
  float n2 = texture2D(uNoiseTex, (speed > 0.01 ? p - vFlow.xy * uTime * 1.6 : p - uTime * 0.03) / 1.3 + 0.3).g;
  float shoreFoam = smoothstep(0.32 + 0.2 * vFlow.w, 0.0, thick) * (0.25 + 0.5 * vFlow.w + speed * 0.25);
  float foam = clamp(smoothstep(0.62, 0.82, (n * 0.55 + n2 * 0.45) + vFlow.z * 0.6 + shoreFoam * 0.35 - 0.12), 0.0, 1.0);
  col = mix(col, lit * 0.8, foam * 0.85);
  gl_FragColor = vec4(col, 1.0);
}`;

const FALL_FRAG = /* glsl */ `
precision highp float;
${SHARED_DECL}
varying vec3 vWPos; varying vec4 vFlow; varying vec3 vNorm;
${SKY_FN}
${WORLD_FN}
void main() {
  float u = vFlow.x, v = vFlow.y, drop = vFlow.z, seed = vFlow.w;
  // Water speeds up as it falls, so streaks stretch towards the bottom.
  float fallen = sqrt(max(v * drop, 0.0) + 0.3) * 1.5;
  float t = uTime * 1.9;
  float a = texture2D(uNoiseTex, vec2(u * 0.9 + seed, fallen * 0.22 - t * 0.21)).g;
  float b = texture2D(uNoiseTex, vec2(u * 2.3 + seed * 3.0, fallen * 0.13 - t * 0.17)).g;
  float c = texture2D(uNoiseTex, vec2(u * 0.35 - seed, fallen * 0.05 - t * 0.05)).r;
  float side = smoothstep(0.0, 0.16, u) * smoothstep(1.0, 0.84, u);
  float strand = texture2D(uNoiseTex, vec2(u * 0.55 + seed * 5.0, fallen * 0.02 - t * 0.012)).g;
  float d = smoothstep(0.42, 0.78, a * 0.42 + b * 0.3 + strand * 0.45 + 0.05 * v);
  float ragged = smoothstep(0.0, 0.16, min(u, 1.0 - u) - c * 0.13);
  float alpha = clamp(ragged * (0.18 + 1.05 * d) * smoothstep(0.0, 0.05, v), 0.0, 1.0);
  if (alpha < 0.02) discard;
  if (uMask > 0.5) { if (alpha < 0.3) discard; gl_FragColor = maskOutput(${MASK.waterfall}.0, 0.0, distance(cameraPosition, vWPos)); return; }
  float vis = keyVisibility(vWPos);
  vec3 toEye = normalize(cameraPosition - vWPos);
  float back = pow(max(dot(-toEye, uKeyDir), 0.0), 4.0);
  vec3 lit = (uAmbient * 0.85 + uKeyColor * vis * (0.45 + 0.9 * back)) * 0.3183;
  gl_FragColor = vec4(lit * mix(vec3(0.24, 0.33, 0.36), vec3(0.93, 0.96, 1.0), d), alpha);
}`;

const MIST_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uWind;
varying float vAlpha; varying vec3 vWPos; varying vec2 vQ;
void main() {
  float life = fract(aSeed.x + uTime * (0.07 + 0.05 * aSeed.y));
  vec3 c = position;
  c.xz += (aSeed.zw - 0.5) * (2.5 + life * 7.0);
  c.y += life * (2.0 + 3.0 * aSeed.y);
  c.xz += vec2(0.8, 0.6) * uWind * life * 5.0;
  vWPos = c; vAlpha = sin(life * 3.14159) * 0.13;
  vQ = uv;
  vec4 mv = viewMatrix * vec4(c, 1.0);
  mv.xy += (uv - 0.5) * (1.6 + life * 5.0);
  gl_Position = projectionMatrix * mv;
}`;
const MIST_FRAG = /* glsl */ `
precision highp float;
${SHARED_DECL}
varying float vAlpha; varying vec3 vWPos; varying vec2 vQ;
${WORLD_FN}
void main() {
  if (uMask > 0.5) discard;
  float a = smoothstep(0.5, 0.05, length(vQ - 0.5)) * vAlpha;
  vec3 V = normalize(cameraPosition - vWPos);
  float back = pow(max(dot(-V, uKeyDir), 0.0), 3.0);
  gl_FragColor = vec4((uAmbient + uKeyColor * keyVisibility(vWPos) * (0.35 + 2.0 * back)) * 0.3183, a);
}`;

/** Lakes, rivers, the sea and waterfalls. Drawn after the land so it can refract and mirror it. */
export class WaterRenderer {
  readonly group = new THREE.Group();
  private readonly uniforms: Record<string, THREE.IUniform>;

  constructor(data: WorldData, screen: ScreenInputs) {
    this.uniforms = { ...shared, ...screen, uViewProj: { value: new THREE.Matrix4() }, uSteps: { value: 24 } };
    const water = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: WATER_FRAG, uniforms: this.uniforms, side: THREE.DoubleSide });
    this.group.add(new THREE.Mesh(this.seaGeometry(), water));
    const lakes = this.lakeGeometry(data);
    if (lakes) this.group.add(new THREE.Mesh(lakes, water));
    for (const r of data.rivers) {
      const g = this.riverGeometry(r.pts);
      if (g) this.group.add(new THREE.Mesh(g, water));
    }
    const fall = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FALL_FRAG, uniforms: shared, side: THREE.DoubleSide, transparent: true, depthWrite: true });
    const mist = new THREE.ShaderMaterial({ vertexShader: MIST_VERT, fragmentShader: MIST_FRAG, uniforms: shared, transparent: true, depthWrite: false });
    for (const f of data.falls) {
      const drop = f.top - f.bottom;
      const g = new THREE.PlaneGeometry(1, 1, 10, 16);
      const p = g.getAttribute('position');
      const flow = new Float32Array(p.count * 4);
      const w = f.width * 1.3;
      const wx = -f.dz;
      const wz = f.dx;
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i) + 0.5;
        const v = 0.5 - p.getY(i);
        const out = -0.7 + Math.sqrt(v) * (1.0 + drop * 0.085) + 0.18 * Math.sin(u * 9 + f.x) * v;
        const side = (u - 0.5) * w * (1 + 0.18 * v);
        p.setXYZ(i, f.x + f.dx * (out + 1.0) + wx * side, f.top + 0.03 - v * (drop + 0.35), f.z + f.dz * (out + 1.0) + wz * side);
        flow.set([u, v, drop, (Math.abs(f.x * 0.37 + f.z) % 7) / 7], i * 4);
      }
      g.setAttribute('aFlow', new THREE.BufferAttribute(flow, 4));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, fall);
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.group.add(this.mistMesh(f.x + f.dx * 2.5, f.bottom, f.z + f.dz * 2.5, Math.round(10 + drop), mist));
    }
    for (const o of this.group.children) {
      o.matrixAutoUpdate = false;
      if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).computeBoundingSphere();
    }
  }

  setCamera(camera: THREE.PerspectiveCamera, steps: number): void {
    (this.uniforms.uViewProj!.value as THREE.Matrix4).multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.uniforms.uSteps!.value = steps;
  }

  private mistMesh(x: number, y: number, z: number, n: number, m: THREE.Material): THREE.Mesh {
    const pos: number[] = [];
    const uv: number[] = [];
    const seed: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const s = [((i * 0.618) % 1), ((i * 0.417) % 1), ((i * 0.753) % 1), ((i * 0.329) % 1)];
      for (const q of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        pos.push(x, y, z);
        uv.push(...q);
        seed.push(...s);
      }
      const o = i * 4;
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 4));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    return mesh;
  }

  private seaGeometry(): THREE.BufferGeometry {
    const g = new THREE.PlaneGeometry(26000, 26000, 8, 8);
    g.rotateX(-Math.PI / 2);
    const n = g.getAttribute('position').count;
    const flow = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) flow[i * 4 + 3] = 1;
    g.setAttribute('aFlow', new THREE.BufferAttribute(flow, 4));
    return g;
  }

  private lakeGeometry(data: WorldData): THREE.BufferGeometry | null {
    const pos: number[] = [];
    const idx: number[] = [];
    data.lakes.forEach((l, id) => {
      const quads = new Set<number>();
      for (const c of l.cells) for (const d of [0, -1, -GRID_N, -GRID_N - 1]) quads.add(c + d);
      const verts = new Map<number, number>();
      const vert = (c: number): number => {
        let v = verts.get(c);
        if (v === undefined) {
          v = pos.length / 3;
          verts.set(c, v);
          pos.push(-HALF + (c % GRID_N) * GRID_CELL, l.level, -HALF + Math.floor(c / GRID_N) * GRID_CELL);
        }
        return v;
      };
      for (const q of quads) {
        const corners = [q, q + 1, q + GRID_N, q + GRID_N + 1];
        // Skip the quad at the outlet, where the ground beyond falls away below the lake.
        if (corners.some((c) => data.lakeGrid[c] !== id + 1 && data.heights[c]! < l.level - 1.5)) continue;
        const [a, b, c, d] = corners.map(vert) as [number, number, number, number];
        idx.push(a, c, b, b, c, d);
      }
    });
    if (!idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('aFlow', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 4), 4));
    g.setIndex(idx);
    return g;
  }

  private riverGeometry(p: Float32Array): THREE.BufferGeometry | null {
    const S = RIVER_STRIDE;
    const count = p.length / S;
    const pos: number[] = [];
    const nor: number[] = [];
    const flow: number[] = [];
    const idx: number[] = [];
    const across = [-0.62, -0.25, 0.25, 0.62];
    let prev = -1;
    for (let i = 0; i < count; i++) {
      const at = (k: number, o: number): number => p[Math.max(0, Math.min(count - 1, k)) * S + o]!;
      // Vertical drops are drawn by the waterfall sheets instead.
      if (at(i - 1, 2) - at(i, 2) > 2) prev = -1;
      if (at(i, 4) && at(i + 1, 4) && at(i - 1, 4)) {
        prev = -1;
        continue;
      }
      let dx = at(i + 1, 0) - at(i - 1, 0);
      let dz = at(i + 1, 1) - at(i - 1, 1);
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      // Slope of the river itself, leaving out the sheer drop of a waterfall right before or after.
      const here = at(i, 2);
      const above = at(i - 1, 2) - here > 2 ? here : at(i - 1, 2);
      const below = here - at(i + 1, 2) > 2 ? here : at(i + 1, 2);
      const drop = Math.max(0, above - below);
      const steep = drop / len;
      const speed = 0.45 + Math.min(1.4, steep * 5);
      const foam = Math.min(1, steep * 2.4);
      const row = pos.length / 3;
      for (const a of across) {
        pos.push(at(i, 0) - dz * a * at(i, 3), at(i, 2), at(i, 1) + dx * a * at(i, 3));
        nor.push(dx * steep, 1, dz * steep);
        flow.push(dx * speed, dz * speed, foam, 0);
      }
      if (prev >= 0) {
        for (let k = 0; k < across.length - 1; k++) {
          const a = prev + k;
          const b = row + k;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
      prev = row;
    }
    if (!idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 4));
    g.setIndex(idx);
    return g;
  }

  dispose(): void {
    for (const o of this.group.children) if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).dispose();
  }
}
