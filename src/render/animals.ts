import * as THREE from 'three';
import type { Animal } from '../game/wildlife/animal';
import { MAX_ANIMALS } from '../game/wildlife/herd';
import { SPECIES, type Species } from '../game/wildlife/species';
import { ANIMAL_BASE } from '../scoring/masks';
import { patchLambert, shadowMaterial } from './patch';

type V = readonly [number, number, number];
/** Moving parts, read by the vertex shader. */
const BONE = { body: 0, leg: 1, head: 2, wing: 3, tail: 4 } as const;

/** Models face +Z. Units are shoulder heights, scaled per species. */
class Sculpt {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private bone: number[] = [];
  private idx: number[] = [];

  private put(g: THREE.BufferGeometry, m: THREE.Matrix4, color: (p: THREE.Vector3, n: THREE.Vector3) => V, bone: readonly number[]): void {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const base = this.pos.length / 3;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const v = new THREE.Vector3();
    const w = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      w.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.pos.push(v.x, v.y, v.z);
      this.nor.push(w.x, w.y, w.z);
      this.col.push(...color(v, w));
      this.bone.push(bone[0]!, bone[1]!, bone[2]!, bone[3]!);
    }
    const index = g.index;
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
  }

  /** Stretched ball. */
  ball(c: V, r: V, color: V | ((p: THREE.Vector3, n: THREE.Vector3) => V), bone: readonly number[] = [0, 0, 0, 0], rx = 0, detail = 14): this {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...c), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), new THREE.Vector3(...r));
    this.put(new THREE.SphereGeometry(1, detail, Math.ceil(detail * 0.7)), m, typeof color === 'function' ? color : () => color, bone);
    return this;
  }

  /** Tapered limb between two points. */
  limb(a: V, b: V, ra: number, rb: number, color: V, bone: readonly number[] = [0, 0, 0, 0], sides = 7): this {
    const A = new THREE.Vector3(...a);
    const B = new THREE.Vector3(...b);
    const d = B.clone().sub(A);
    const m = new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), new THREE.Vector3(1, 1, 1));
    this.put(new THREE.CylinderGeometry(rb, ra, d.length(), sides, 1), m, () => color, bone);
    return this;
  }

  /** Flat, double-sided shape from triangles. */
  sheet(tri: readonly V[], color: V | ((p: THREE.Vector3) => V), bone: readonly number[]): this {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(tri.flat(), 3));
    g.computeVertexNormals();
    this.put(g, new THREE.Matrix4(), typeof color === 'function' ? (p) => color(p) : () => color, bone);
    return this;
  }

  build(scale: number): THREE.InstancedBufferGeometry {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos.map((v) => v * scale), 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aBone', new THREE.Float32BufferAttribute(this.bone.map((v, i) => (i % 4 === 1 || i % 4 === 2 ? v * scale : v)), 4));
    g.setIndex(this.idx);
    return g;
  }
}

const mix = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Darker back, paler belly. */
const coat = (back: V, belly: V, mid: number, soft: number) => (p: THREE.Vector3): V => mix(belly, back, Math.max(0, Math.min(1, (p.y - mid) / soft + 0.5)));

interface Quad {
  back: V;
  belly: V;
  legs: V;
  length: number;
  chest: number;
  neck: V;
  head: number;
  snout: number;
  ears: number;
  tail: 'short' | 'bushy' | 'scut';
  horns: 'none' | 'branch' | 'curl';
  legR: number;
  legTop: number;
}

function quadruped(q: Quad): Sculpt {
  const s = new Sculpt();
  const L = q.length;
  const c = coat(q.back, q.belly, q.legTop + q.chest * 0.1, q.chest * 1.3);
  s.ball([0, q.legTop + q.chest * 0.26, -L * 0.02], [q.chest * 0.6, q.chest * 0.76, L * 0.6], c, [0, 0, 0, 0], 0, 20);
  s.ball([0, q.legTop + q.chest * 0.3, L * 0.3], [q.chest * 0.55, q.chest * 0.78, L * 0.32], c);
  s.ball([0, q.legTop + q.chest * 0.34, -L * 0.33], [q.chest * 0.55, q.chest * 0.74, L * 0.3], c);
  const hip = q.legTop + q.chest * 0.1;
  // Diagonal pairs swing together, as in a real walk or trot.
  for (const [x, z, off] of [[1, 0.33, 0], [-1, 0.33, Math.PI], [1, -0.34, Math.PI], [-1, -0.34, 0]] as const) {
    const bone = [BONE.leg, hip, z * L, off];
    const px = x * q.chest * 0.36;
    s.ball([px, hip - 0.04, z * L], [q.legR * 1.9, q.chest * 0.46, q.legR * 2.6], c, bone, 0, 8);
    s.limb([px, hip, z * L], [px * 0.95, q.legTop * 0.46, z * L + (z < 0 ? -0.05 : 0.01) * 1.4], q.legR * 1.35, q.legR * 0.72, q.legs, bone);
    s.limb([px * 0.95, q.legTop * 0.48, z * L + (z < 0 ? -0.05 : 0.01) * 1.4], [px * 0.95, 0.03, z * L + 0.02], q.legR * 0.72, q.legR * 0.6, q.legs, bone);
    s.ball([px * 0.95, 0.025, z * L + 0.035], [q.legR * 0.95, 0.035, q.legR * 1.4], [0.05, 0.04, 0.035], bone, 0, 6);
  }
  const root: V = [0, q.legTop + q.chest * 0.55, L * 0.42];
  const head: V = [0, root[1] + q.neck[1], root[2] + q.neck[2]];
  const hb = [BONE.head, root[1], root[2], 0];
  s.limb([0, root[1] - 0.05, root[2] - 0.08], head, q.chest * 0.42, q.head * 0.62, q.back, hb, 10);
  s.ball(head, [q.head * 0.68, q.head * 0.78, q.head * 0.95], q.back, hb);
  s.limb([0, head[1] - q.head * 0.1, head[2] + q.head * 0.3], [0, head[1] - q.head * 0.42, head[2] + q.head * 0.8 + q.snout], q.head * 0.52, q.head * 0.24, mix(q.back, q.belly, 0.45), hb, 9);
  s.ball([0, head[1] - q.head * 0.4, head[2] + q.head * 0.82 + q.snout], [q.head * 0.22, q.head * 0.19, q.head * 0.16], [0.03, 0.025, 0.025], hb, 0, 7);
  for (const x of [-1, 1]) {
    s.ball([x * q.head * 0.56, head[1] + q.head * 0.18, head[2] + q.head * 0.42], [q.head * 0.13, q.head * 0.15, q.head * 0.15], [0.012, 0.01, 0.01], hb, 0, 7);
    const ex = x * q.head * 0.5;
    const ey = head[1] + q.head * 0.55;
    const ez = head[2] - q.head * 0.15;
    const tip: V = [ex + x * q.ears * 0.42, ey + q.ears, ez - q.ears * 0.12];
    s.sheet([[ex - q.head * 0.2, ey, ez], [ex + q.head * 0.22, ey - 0.02, ez + 0.03], tip, [ex + q.head * 0.22, ey - 0.02, ez + 0.03], [ex - q.head * 0.2, ey, ez], [tip[0], tip[1], tip[2] + 0.004]], q.back, hb);
    if (q.horns === 'branch') {
      const h: V = [0.3, 0.235, 0.16];
      const a: V = [x * q.head * 0.3, head[1] + q.head * 0.62, head[2] - q.head * 0.1];
      const b: V = [x * 0.2, a[1] + 0.2, a[2] - 0.11];
      const d: V = [x * 0.27, a[1] + 0.44, a[2] - 0.04];
      s.limb(a, b, 0.021, 0.017, h, hb, 6).limb(b, d, 0.017, 0.007, h, hb, 6);
      s.limb(b, [x * 0.12, b[1] + 0.17, b[2] + 0.1], 0.013, 0.005, h, hb, 5);
      s.limb(a, [x * 0.09, a[1] + 0.08, a[2] + 0.13], 0.013, 0.005, h, hb, 5);
      s.limb([x * 0.235, a[1] + 0.32, a[2] - 0.075], [x * 0.34, a[1] + 0.42, a[2] - 0.15], 0.011, 0.004, h, hb, 5);
    }
    if (q.horns === 'curl') {
      const h: V = [0.17, 0.14, 0.11];
      let p: V = [x * q.head * 0.3, head[1] + q.head * 0.6, head[2] - q.head * 0.05];
      for (let i = 1; i <= 6; i++) {
        const t = i * 0.42;
        const n: V = [x * (q.head * 0.3 + i * 0.012), head[1] + q.head * 0.6 + Math.sin(t) * 0.2, head[2] - q.head * 0.05 - (1 - Math.cos(t)) * 0.2];
        s.limb(p, n, 0.036 - i * 0.0045, 0.036 - (i + 1) * 0.0045, h, hb, 6);
        p = n;
      }
    }
  }
  if (q.horns === 'curl') s.limb([0, head[1] - q.head * 0.5, head[2] + q.head * 0.5], [0, head[1] - q.head * 1.25, head[2] + q.head * 0.42], q.head * 0.18, 0.004, q.belly, hb, 6);
  const t0: V = [0, q.legTop + q.chest * 0.62, -L * 0.54];
  const tb = [BONE.tail, t0[1], t0[2], 0];
  if (q.tail === 'bushy') {
    s.ball([0, t0[1] - 0.12, t0[2] - 0.32], [0.1, 0.11, 0.36], (p) => (p.z < t0[2] - 0.52 ? [0.78, 0.74, 0.68] : q.back), tb, 0.35);
  } else if (q.tail === 'scut') s.ball([0, t0[1] - 0.02, t0[2] - 0.05], [0.09, 0.1, 0.09], [0.75, 0.72, 0.66], tb, 0, 8);
  else s.limb(t0, [0, t0[1] - 0.17, t0[2] - 0.08], 0.032, 0.02, q.back, tb).ball([0, q.legTop + q.chest * 0.32, -L * 0.52], [0.15, 0.17, 0.06], q.belly, [0, 0, 0, 0], 0, 8);
  return s;
}

function bird(back: V, belly: V, neck: number, legs: number, wing: number, bill: number, accent: V): Sculpt {
  const s = new Sculpt();
  const y = legs + 0.24;
  const c = coat(back, belly, y, 0.3);
  s.ball([0, y, 0], [0.2, 0.21, 0.44], c, [0, 0, 0, 0], -0.12);
  const hb = [BONE.head, y + 0.08, 0.3, 0];
  const top: V = [0, y + 0.1 + neck, 0.36 + neck * 0.32];
  s.limb([0, y + 0.05, 0.28], [0, y + 0.08 + neck * 0.5, 0.42 + neck * 0.05], 0.12, 0.065, mix(back, belly, 0.4), hb).limb([0, y + 0.08 + neck * 0.5, 0.42 + neck * 0.05], top, 0.065, 0.06, mix(back, belly, 0.4), hb);
  s.ball(top, [0.09, 0.095, 0.13], accent, hb, 0, 10);
  s.limb([0, top[1] - 0.01, top[2] + 0.1], [0, top[1] - 0.05, top[2] + 0.12 + bill], 0.032, 0.006, [0.42, 0.28, 0.08], hb, 6);
  for (const x of [-1, 1]) s.ball([x * 0.075, top[1] + 0.03, top[2] + 0.06], [0.018, 0.02, 0.02], [0.01, 0.01, 0.01], hb, 0, 6);
  for (const x of [-1, 1]) {
    const w = [BONE.wing, y + 0.1, 0, x];
    const tip = (p: THREE.Vector3): V => (Math.abs(p.x) > wing * 0.6 ? mix(back, [0.03, 0.03, 0.04], 0.75) : back);
    const A: V = [x * 0.12, y + 0.12, 0.26];
    const B: V = [x * 0.12, y + 0.1, -0.3];
    const C: V = [x * wing * 0.52, y + 0.15, 0.3];
    const D: V = [x * wing * 0.5, y + 0.12, -0.26];
    const E: V = [x * wing, y + 0.12, -0.04];
    s.sheet(x > 0 ? [A, C, B, B, C, D, C, E, D] : [A, B, C, B, D, C, C, D, E], tip, w);
    s.limb([x * 0.08, y - 0.14, -0.02], [x * 0.08, 0.02, 0.02], 0.02, 0.014, [0.3, 0.2, 0.1], [BONE.leg, y - 0.1, 0, x > 0 ? 0 : Math.PI], 5);
    s.limb([x * 0.08, 0.02, 0.0], [x * 0.09, 0.012, 0.12], 0.014, 0.006, [0.3, 0.2, 0.1], [BONE.leg, y - 0.1, 0, x > 0 ? 0 : Math.PI], 4);
  }
  s.sheet([[-0.06, y + 0.05, -0.36], [0.06, y + 0.05, -0.36], [0.13, y + 0.02, -0.68], [-0.06, y + 0.05, -0.36], [0.13, y + 0.02, -0.68], [-0.13, y + 0.02, -0.68]], back, [BONE.tail, y, -0.36, 0]);
  return s;
}

function moth(): Sculpt {
  const s = new Sculpt();
  s.ball([0, 0, 0], [0.1, 0.1, 0.36], [0.3, 0.55, 0.5]);
  s.ball([0, 0.02, 0.36], [0.09, 0.09, 0.09], [0.35, 0.5, 0.45], undefined, 0, 8);
  for (const x of [-1, 1]) {
    s.limb([x * 0.03, 0.06, 0.42], [x * 0.2, 0.2, 0.66], 0.012, 0.006, [0.4, 0.55, 0.5], undefined, 4);
    const w = [BONE.wing, 0.03, 0, x];
    const glow = (p: THREE.Vector3): V => (Math.abs(p.x) > 0.75 ? [0.55, 1.0, 0.9] : [0.12, 0.42, 0.46]);
    const A: V = [x * 0.05, 0.04, 0.28];
    const B: V = [x * 0.95, 0.05, 0.55];
    const C: V = [x * 1.0, 0.04, 0.08];
    const D: V = [x * 0.05, 0.03, -0.05];
    const F: V = [x * 0.72, 0.03, -0.55];
    const G: V = [x * 0.25, 0.02, -0.68];
    s.sheet(x > 0 ? [A, B, C, A, C, D, D, C, F, D, F, G] : [A, C, B, A, D, C, D, F, C, D, G, F], glow, w);
  }
  return s;
}

function sculpt(s: Species): Sculpt {
  switch (s.id) {
    case 'duskhorn':
      return quadruped({ back: [0.24, 0.135, 0.07], belly: [0.5, 0.4, 0.28], legs: [0.17, 0.105, 0.065], length: 1.05, chest: 0.36, neck: [0, 0.4, 0.27], head: 0.13, snout: 0.09, ears: 0.17, tail: 'short', horns: 'branch', legR: 0.045, legTop: 0.64 });
    case 'paleduskhorn':
      return quadruped({ back: [0.8, 0.79, 0.76], belly: [0.9, 0.89, 0.87], legs: [0.72, 0.7, 0.68], length: 1.05, chest: 0.36, neck: [0, 0.42, 0.27], head: 0.13, snout: 0.09, ears: 0.17, tail: 'short', horns: 'branch', legR: 0.043, legTop: 0.65 });
    case 'embertail':
      return quadruped({ back: [0.52, 0.17, 0.045], belly: [0.72, 0.62, 0.52], legs: [0.09, 0.05, 0.04], length: 1.25, chest: 0.4, neck: [0, 0.22, 0.3], head: 0.21, snout: 0.16, ears: 0.27, tail: 'bushy', horns: 'none', legR: 0.05, legTop: 0.55 });
    case 'sandskip':
      return quadruped({ back: [0.45, 0.32, 0.2], belly: [0.75, 0.66, 0.54], legs: [0.45, 0.32, 0.2], length: 1.1, chest: 0.5, neck: [0, 0.24, 0.24], head: 0.24, snout: 0.05, ears: 0.72, tail: 'scut', horns: 'none', legR: 0.06, legTop: 0.42 });
    case 'bellhoof':
      return quadruped({ back: [0.62, 0.58, 0.52], belly: [0.78, 0.75, 0.7], legs: [0.36, 0.32, 0.28], length: 1.12, chest: 0.42, neck: [0, 0.3, 0.26], head: 0.15, snout: 0.07, ears: 0.13, tail: 'short', horns: 'curl', legR: 0.06, legTop: 0.52 });
    case 'mistwader':
      return bird([0.36, 0.42, 0.48], [0.75, 0.76, 0.76], 0.55, 0.62, 1.15, 0.28, [0.8, 0.8, 0.78]);
    case 'lanternwing':
      return moth();
    default:
      return bird([0.16, 0.13, 0.12], [0.6, 0.5, 0.36], 0.16, 0.22, 1.05, 0.12, [0.5, 0.2, 0.08]);
  }
}

const DECL = /* glsl */ `
attribute vec3 aCol; attribute vec4 aBone;
attribute vec4 iA; attribute vec4 iB; attribute vec2 iC; // xyz + scale | heading, phase, gait, head | flap, rest
varying vec3 vCol;
vec3 bend(vec3 p, bool dir) {
  float k = aBone.x; float g = iB.z;
  if (k > 0.5 && k < 1.5) {
    float a = sin(iB.y + aBone.w) * g * 0.75;
    float fold = max(0.0, cos(iB.y + aBone.w)) * g;
    if (!dir) p.y += fold * 0.12 * max(0.0, aBone.y - p.y) + iC.y * (aBone.y - p.y) * 0.72;
    vec2 q = dir ? p.yz : p.yz - aBone.yz;
    p.yz = vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)) + (dir ? vec2(0.0) : aBone.yz);
  } else if (k > 1.5 && k < 2.5) {
    float a = iB.w + sin(iB.y * 2.0) * g * 0.05;
    vec2 q = dir ? p.yz : p.yz - aBone.yz;
    p.yz = vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)) + (dir ? vec2(0.0) : aBone.yz);
  } else if (k > 2.5 && k < 3.5) {
    float side = sign(aBone.w);
    float beat = iC.x > 0.5 ? sin(iB.y) * 0.85 + 0.12 : 1.42;
    float outer = smoothstep(0.35, 1.0, abs(p.x) / max(abs(p.x) + 0.2, 0.6));
    float a = side * (iC.x > 0.5 ? beat + outer * cos(iB.y) * 0.35 : -beat);
    vec2 q = dir ? p.xy : p.xy - vec2(0.0, aBone.y);
    if (iC.x < 0.5 && !dir) q.x *= 0.55;
    p.xy = vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)) + (dir ? vec2(0.0) : vec2(0.0, aBone.y));
    if (iC.x < 0.5 && !dir) p.x = p.x * 0.4 + side * 0.17 * iA.w;
  } else if (k > 3.5) {
    float a = sin(iB.y * 0.5) * 0.16;
    vec2 q = dir ? p.xz : p.xz - vec2(0.0, aBone.z);
    p.xz = vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)) + (dir ? vec2(0.0) : vec2(0.0, aBone.z));
  }
  return p;
}
vec3 face(vec3 p) { float c = cos(iB.x), s = sin(iB.x); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }`;
const MOVE = /* glsl */ `
{ vec3 p = bend(transformed, false); p.y += abs(sin(iB.y)) * iB.z * 0.035 * iA.w - (aBone.x > 0.5 && aBone.x < 1.5 ? 0.0 : iC.y * iA.w * 0.36);
  transformed = face(p) + iA.xyz; }
`;

interface Layer {
  mesh: THREE.Mesh;
  a: THREE.InstancedBufferAttribute;
  b: THREE.InstancedBufferAttribute;
  c: THREE.InstancedBufferAttribute;
}

/** Draws every animal with one instanced mesh per species; the vertex shader moves legs, heads and wings. */
export class AnimalRenderer {
  readonly group = new THREE.Group();
  private readonly layers: Layer[];

  constructor() {
    const shadow = shadowMaterial({ key: 'animal', vertexDecl: DECL, vertex: MOVE });
    this.layers = SPECIES.map((s, i) => {
      const g = sculpt(s).build(s.size);
      const attr = (n: number, name: string): THREE.InstancedBufferAttribute => {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ANIMALS * n), n);
        a.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute(name, a);
        return a;
      };
      const layer = { a: attr(4, 'iA'), b: attr(4, 'iB'), c: attr(2, 'iC') };
      g.instanceCount = 0;
      const glow = s.body === 'moth';
      const material = patchLambert(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
        key: `animal-${i}`,
        vertexDecl: DECL,
        vertexNormal: 'objectNormal = face(bend(objectNormal, true));',
        vertex: `${MOVE} vCol = aCol;`,
        fragmentDecl: 'varying vec3 vCol;',
        fragment: 'diffuseColor.rgb = vCol;',
        fragmentLight: glow ? 'outgoingLight += vCol * (0.05 + 1.1 * smoothstep(0.3, 0.9, vCol.g)) * uPre * 0.05;' : '',
        mask: `${ANIMAL_BASE + i}.0`,
        translucency: glow ? 0.5 : 0,
      });
      const mesh = new THREE.Mesh(g, material);
      mesh.customDepthMaterial = shadow;
      mesh.castShadow = !glow;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return { mesh, ...layer };
    });
  }

  update(animals: readonly Animal[]): void {
    const counts = new Array<number>(SPECIES.length).fill(0);
    for (const n of animals) {
      const i = SPECIES.indexOf(n.species);
      const l = this.layers[i]!;
      const k = counts[i]!++;
      l.a.setXYZW(k, n.x, n.y, n.z, n.species.size);
      const airborne = n.state === 'fly' || n.state === 'hover';
      const gait = airborne ? 0 : n.state === 'leap' ? 0.9 : Math.min(1, n.speed / Math.max(1, n.species.run * 0.45));
      l.b.setXYZW(k, n.heading, n.phase, gait, airborne ? 0 : n.headPitch);
      l.c.setXY(k, airborne ? 1 : 0, n.state === 'rest' ? 1 : 0);
    }
    this.layers.forEach((l, i) => {
      (l.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = counts[i]!;
      l.mesh.visible = counts[i]! > 0;
      if (counts[i]) l.a.needsUpdate = l.b.needsUpdate = l.c.needsUpdate = true;
    });
  }
}
