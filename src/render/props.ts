import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Bridge, Poi } from '../world/types';
import type { World } from '../world/world';
import { makeRng, hashInts, type Rng } from '../world/rng';
import { patchLambert } from './patch';
import { shared } from './uniforms';

type C = readonly [number, number, number];
const WOOD: C = [0.27, 0.18, 0.11];
const PALE: C = [0.42, 0.33, 0.22];
const STONE: C = [0.36, 0.35, 0.33];
const CANVAS: C = [0.55, 0.36, 0.13];

const FLAME_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); c.xy += position.xy; gl_Position = projectionMatrix * c; }`;
const FLAME_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv; uniform float uTime, uMask; uniform sampler2D uNoiseTex;
void main() {
  if (uMask > 0.5) discard;
  vec2 p = vec2(vUv.x * 2.0 - 1.0, vUv.y);
  float n = texture2D(uNoiseTex, vec2(p.x * 0.16, p.y * 0.2 - uTime * 0.42)).r * 0.65 + texture2D(uNoiseTex, vec2(p.x * 0.4 + 0.3, p.y * 0.42 - uTime * 0.8)).g * 0.35;
  p.x += (n - 0.5) * 1.5 * p.y;
  float body = 1.0 - smoothstep(0.0, 1.0, abs(p.x) / max(0.02, 0.62 * pow(1.0 - p.y, 0.75) * smoothstep(-0.08, 0.16, p.y)));
  float heat = body * smoothstep(0.18, 0.75, n + 0.45 - p.y * 0.55);
  gl_FragColor = vec4(mix(vec3(2.6, 0.5, 0.06), vec3(7.0, 3.6, 1.0), heat) * heat, heat);
}`;

/** Collects coloured pieces and merges them into one mesh. */
class Kit {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(g: THREE.BufferGeometry, c: C, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): this {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
    const n = flat.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const k = 0.88 + 0.24 * Math.abs(Math.sin((this.parts.length + 1) * 12.9 + Math.floor(i / 6)));
      for (let j = 0; j < 3; j++) col[i * 3 + j] = c[j]! * k;
    }
    flat.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    flat.deleteAttribute('uv');
    this.parts.push(flat);
    return this;
  }
  box(c: C, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d), c, x, y, z, rx, ry, rz);
  }
  pole(c: C, r: number, h: number, x: number, y: number, z: number, rx = 0, rz = 0, top = r): this {
    return this.add(new THREE.CylinderGeometry(top, r, h, 7), c, x, y, z, rx, 0, rz);
  }
  rock(rng: Rng, r: number, x: number, y: number, z: number, tall = 1): this {
    const g = new THREE.IcosahedronGeometry(r, 1);
    const p = g.getAttribute('position');
    const v = new THREE.Vector3();
    const seed = rng() * 50;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const k = 0.82 + 0.3 * Math.abs(Math.sin(v.x * 3.1 / r + seed) * Math.cos(v.z * 2.7 / r + seed * 2 + v.y / r));
      p.setXYZ(i, v.x * k, v.y * k * tall, v.z * k);
    }
    g.computeVertexNormals();
    return this.add(g, STONE, x, y, z, 0, rng() * 6, 0);
  }
  build(): THREE.BufferGeometry {
    return mergeGeometries(this.parts);
  }
}

function signpost(k: Kit, x: number, z: number): void {
  k.pole(WOOD, 0.05, 1.7, x, 0.75, z);
  k.box(PALE, 0.85, 0.2, 0.05, x + 0.18, 1.42, z, 0, 0.2, 0.03);
  k.box(PALE, 0.7, 0.17, 0.05, x - 0.12, 1.16, z, 0, -0.5, -0.02);
}

function poiKit(p: Poi, rng: Rng): Kit {
  const k = new Kit();
  signpost(k, 2.2, 1.8);
  if (p.kind === 'camp') {
    // Ridge tent: two sloping sheets, a back wall and poles.
    k.box(CANVAS, 1.75, 0.03, 2.6, -2.9, 0.72, -0.6, 0, 0, 0.93);
    k.box(CANVAS, 1.75, 0.03, 2.6, -1.86, 0.72, -0.6, 0, 0, -0.93);
    k.add(new THREE.CylinderGeometry(0.001, 1.18, 1.4, 3, 1), [0.42, 0.27, 0.1], -2.38, 0.6, -1.85, 0, Math.PI, 0);
    k.pole(WOOD, 0.025, 1.6, -2.38, 0.75, 0.75);
    for (let i = 0; i < 9; i++) k.rock(rng, 0.13 + rng() * 0.06, Math.cos((i / 9) * 6.283) * 0.55, 0.06, Math.sin((i / 9) * 6.283) * 0.55);
    for (let i = 0; i < 4; i++) k.pole([0.09, 0.06, 0.045], 0.05, 0.75, Math.cos(i * 1.57) * 0.12, 0.18, Math.sin(i * 1.57) * 0.12, Math.sin(i * 1.57) * 0.9, -Math.cos(i * 1.57) * 0.9);
    k.pole(WOOD, 0.17, 1.5, 0.2, 0.16, 1.55, 0, Math.PI / 2);
    k.pole(WOOD, 0.15, 1.3, 1.5, 0.14, -0.2, Math.PI / 2, 0);
  } else if (p.kind === 'vista' || p.landmark === 'cairn') {
    const n = p.landmark ? 9 : 5;
    let y = 0.1;
    for (let i = 0; i < n; i++) {
      const r = (p.landmark ? 0.62 : 0.32) * (1 - (i / n) * 0.72);
      k.rock(rng, r, (rng() - 0.5) * 0.12 - 1.2, y + r * 0.35, (rng() - 0.5) * 0.12, 0.62);
      y += r * 0.72;
    }
  } else if (p.landmark === 'standing-stones') {
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283;
      const h = 1.3 + rng() * 1.3;
      k.rock(rng, 0.62 + rng() * 0.2, Math.cos(a) * 6.5, h * 0.8, Math.sin(a) * 6.5, 1.5 + h);
    }
    k.box(STONE, 2.3, 0.45, 1.1, 0, 0.35, 0, 0, 0.4, 0.03);
  } else if (p.landmark === 'stone-arch') {
    const g = new THREE.TorusGeometry(6.2, 1.35, 11, 40, Math.PI * 1.12);
    const q = g.getAttribute('position');
    for (let i = 0; i < q.count; i++) {
      const x = q.getX(i);
      const y = q.getY(i);
      const z = q.getZ(i);
      // Swell the feet, thin the crown and break up the surface so it reads as weathered rock.
      const r = Math.hypot(x, y) || 1;
      const off = r - 6.2;
      const thick = 0.75 + 0.7 * (1 - Math.max(0, y) / 7.5) + 0.22 * Math.sin(y * 2.1 + x * 0.7) + 0.16 * Math.sin(x * 3.3 + z * 2.2);
      const ring = 6.2 + 0.7 * Math.sin(x * 0.55 + 1) + off * thick;
      q.setXYZ(i, (x / r) * ring * 1.12, (y / r) * ring, z * thick * 1.2);
    }
    g.computeVertexNormals();
    k.add(g, [0.52, 0.25, 0.14], 0, 0.4, -7, 0, 0.5, -0.19);
  } else if (p.landmark === 'beacon') {
    k.pole([0.62, 0.59, 0.54], 1.9, 9, -5, 4.2, -4, 0, 0, 1.25);
    k.pole([0.5, 0.17, 0.12], 1.62, 1.6, -5, 5.2, -4, 0, 0, 1.52);
    k.pole(WOOD, 1.75, 0.22, -5, 8.75, -4);
    k.pole([0.75, 0.72, 0.6], 0.9, 1.5, -5, 9.6, -4);
    k.add(new THREE.ConeGeometry(1.4, 1.2, 10), [0.3, 0.13, 0.1], -5, 10.9, -4);
  } else if (p.landmark === 'hide') {
    for (const [x, z] of [[-1.5, -1.2], [1.5, -1.2], [-1.5, 1.2], [1.5, 1.2]] as const) k.pole(WOOD, 0.09, 4.4, x - 4, 1.8, z - 3);
    k.box(PALE, 3.4, 0.12, 2.8, -4, 1.3, -3);
    for (const z of [-1.3, 1.3]) k.box(WOOD, 3.3, 1.1, 0.08, -4, 1.9, z - 3).box(WOOD, 3.3, 0.35, 0.08, -4, 3.05, z - 3);
    for (const x of [-1.6, 1.6]) k.box(WOOD, 0.08, 1.9, 2.6, x - 4, 2.3, -3);
    k.box([0.3, 0.26, 0.13], 4, 0.16, 1.95, -4, 3.6, -3.8, 0.42).box([0.3, 0.26, 0.13], 4, 0.16, 1.95, -4, 3.6, -2.2, -0.42);
    for (let i = 0; i < 5; i++) k.box(PALE, 0.8, 0.06, 0.22, -4, 0.2 + i * 0.25, -0.6 - i * 0.22);
  } else if (p.landmark === 'elder-tree') {
    // A giant: buttressed trunk with spreading boughs, dressed in crowns of needles.
    k.pole([0.2, 0.13, 0.085], 1.5, 5, -5, 2, -5, 0, 0, 0.95).pole([0.2, 0.13, 0.085], 0.95, 13, -5, 11, -5, 0.02, 0.02, 0.25);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * 6.283;
      k.pole([0.2, 0.13, 0.085], 0.42, 2.6, -5 + Math.cos(a) * 1.4, 0.4, -5 + Math.sin(a) * 1.4, Math.sin(a) * 0.95, -Math.cos(a) * 0.95, 0.1);
    }
    for (let i = 0; i < 64; i++) {
      const a = i * 2.4;
      const f = i / 63;
      const r = 4.6 * (1 - f * 0.82);
      const y = 6.5 + f * 12;
      k.add(new THREE.ConeGeometry(1.75 * (1 - f * 0.55), 0.95, 7, 1), i % 3 ? [0.035, 0.066, 0.032] : [0.05, 0.085, 0.036], -5 + Math.cos(a) * r * (0.45 + 0.4 * ((i * 0.37) % 1)), y, -5 + Math.sin(a) * r * (0.45 + 0.4 * ((i * 0.37) % 1)), Math.sin(a) * 0.35, a, -Math.cos(a) * 0.35);
      k.pole([0.2, 0.13, 0.085], 0.11, r * 0.8, -5 + Math.cos(a) * r * 0.32, y - 0.4, -5 + Math.sin(a) * r * 0.32, Math.sin(a) * 1.35, -Math.cos(a) * 1.35, 0.05);
    }
  } else {
    k.box(PALE, 1.7, 0.08, 0.42, -1.6, 0.46, 0.4, 0, 0.5).box(WOOD, 0.12, 0.45, 0.38, -2.2, 0.22, 0.72, 0, 0.5).box(WOOD, 0.12, 0.45, 0.38, -1.0, 0.22, 0.08, 0, 0.5);
  }
  return k;
}

function bridgeKit(b: Bridge): Kit {
  const k = new Kit();
  const n = Math.ceil(b.length / 0.36);
  for (let i = 0; i < n; i++) k.box(PALE, 0.32, 0.07, 2.0, (i + 0.5) * (b.length / n) - b.length / 2, -0.04, 0);
  for (const s of [-1, 1]) {
    k.box(WOOD, b.length, 0.2, 0.16, 0, -0.18, s * 0.82);
    k.box(WOOD, b.length, 0.08, 0.08, 0, 0.92, s * 0.98);
    const posts = Math.max(2, Math.round(b.length / 2));
    for (let i = 0; i <= posts; i++) k.pole(WOOD, 0.05, 1.5, (i / posts - 0.5) * (b.length - 0.2), 0.22, s * 0.98);
  }
  return k;
}

/** Camps, landmarks, benches, signposts and footbridges. */
export class PropRenderer {
  readonly group = new THREE.Group();
  private readonly material = patchLambert(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
    key: 'prop',
    vertexDecl: 'attribute vec3 aCol; varying vec3 vCol;',
    vertex: 'vCol = aCol;',
    fragmentDecl: 'varying vec3 vCol;',
    fragment: `vec4 np = texture2D(uNoiseTex, (vWPos.xz + vWPos.y * vec2(0.7, 1.3)) / 2.2);
      diffuseColor.rgb = vCol * (0.7 + 0.6 * np.g) * (1.0 - 0.3 * uWetness);
      vec3 fn = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.95), smoothstep(0.55, 0.8, abs(fn.y)) * clamp(smoothstep(-10.0, 40.0, vWPos.y - uSnowLine) + uFreshSnow, 0.0, 1.0));`,
    mask: '7.0',
  });
  readonly flame: THREE.Mesh;

  constructor(world: World) {
    for (const p of world.data.pois) {
      const mesh = new THREE.Mesh(poiKit(p, makeRng(hashInts(world.data.seed, p.x, p.z))).build(), this.material);
      mesh.position.set(p.x, world.height(p.x, p.z), p.z);
      this.settle(mesh, world);
      this.group.add(mesh);
    }
    for (const b of world.data.bridges) {
      const mesh = new THREE.Mesh(bridgeKit(b).build(), this.material);
      mesh.position.set(b.x, b.y, b.z);
      mesh.rotation.y = -Math.atan2(b.dz, b.dx);
      this.group.add(mesh);
    }
    for (const o of this.group.children) {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
      o.castShadow = true;
      o.receiveShadow = true;
    }
    this.flame = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.25), new THREE.ShaderMaterial({ vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG, uniforms: shared, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.flame.frustumCulled = false;
    this.flame.visible = false;
    this.group.add(this.flame);
  }

  /** Sinks a prop a little on slopes so nothing floats on the downhill side. */
  private settle(mesh: THREE.Mesh, world: World): void {
    const base = mesh.position;
    let low = 0;
    for (const [x, z] of [[-5, -5], [-3, 0], [3, 0], [0, 3], [0, -3], [-4, -3]] as const) low = Math.min(low, world.height(base.x + x, base.z + z) - base.y);
    base.y += Math.max(low * 0.35, -0.6);
  }

  setFlame(at: THREE.Vector3 | null): void {
    this.flame.visible = !!at;
    if (!at) return;
    this.flame.position.set(at.x, at.y + 0.6, at.z);
    this.flame.updateMatrix();
  }

  dispose(): void {
    for (const o of this.group.children) if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).dispose();
    this.material.dispose();
  }
}
