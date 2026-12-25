import * as THREE from 'three';
import type { PlantId } from '../world/foliage';
import { makeRng, type Rng } from '../world/rng';

/**
 * Builds plant meshes from code. Each vertex carries a colour and `aFx`:
 * x = how much it sways, y = cut-out coordinate (0 solid, above 0 ragged edge),
 * z = season group (0 fixed, 1 broadleaf leaf, 2 grass, 3 petal), w = random per part.
 */
class Builder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  fx: number[] = [];
  uv: number[] = [];
  idx: number[] = [];

  vert(p: number[], n: number[], c: number[], fx: number[], uv: number[] = [0, 0]): number {
    this.pos.push(p[0]!, p[1]!, p[2]!);
    const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    this.nor.push(n[0]! / l, n[1]! / l, n[2]! / l);
    this.col.push(c[0]!, c[1]!, c[2]!);
    this.fx.push(fx[0]!, fx[1]!, fx[2]!, fx[3]!);
    this.uv.push(uv[0]!, uv[1]!);
    return this.pos.length / 3 - 1;
  }

  /** Tapered tube between two points. */
  limb(a: number[], b: number[], ra: number, rb: number, sides: number, c: number[], sway = 0): void {
    const d = new THREE.Vector3(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!).normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(d);
    if (u.lengthSq() < 1e-4) u.set(1, 0, 0);
    u.normalize();
    const v = d.clone().cross(u);
    const base = this.pos.length / 3;
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * Math.PI * 2;
      const n = u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v, Math.sin(t));
      const shade = 0.85 + 0.3 * ((i * 7) % 3) * 0.3;
      const cc = c.map((k) => k * shade);
      this.vert([a[0]! + n.x * ra, a[1]! + n.y * ra, a[2]! + n.z * ra], n.toArray(), cc, [sway * 0.5, 0, 0, 0]);
      this.vert([b[0]! + n.x * rb, b[1]! + n.y * rb, b[2]! + n.z * rb], n.toArray(), cc, [sway, 0, 0, 0]);
    }
    for (let i = 0; i < sides; i++) {
      const o = base + i * 2;
      this.idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
    }
  }

  /** A quad whose corners are given in order; normals are supplied to fake soft volumes. */
  quad(p: number[][], n: number[], c: number[], fx: number[], shadeLow = 1): void {
    const o = this.pos.length / 3;
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    p.forEach((q, i) => this.vert(q, n, i < 2 ? c.map((v) => v * shadeLow) : c, fx, uv[i]));
    this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }

  build(): THREE.InstancedBufferGeometry {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aFx', new THREE.Float32BufferAttribute(this.fx, 4));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return g;
  }
}

const BARK = [0.16, 0.115, 0.08];

function pine(rng: Rng, near: boolean): Builder {
  const b = new Builder();
  const H = 9.5;
  b.limb([0, -0.4, 0], [0, H * 0.96, 0], 0.2, 0.03, near ? 7 : 4, BARK, 0.02);
  const tiers = near ? 13 : 6;
  const seg = near ? 16 : 7;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = 1.3 + f * (H - 2.0);
    const r = (1.75 * (1 - f) ** 0.8 + 0.2) * (0.86 + rng() * 0.28);
    const drop = 0.42 * r + 0.18;
    const thick = near ? 1.25 : 2.1;
    const ox = (rng() - 0.5) * 0.18;
    const oz = (rng() - 0.5) * 0.18;
    const top = b.pos.length / 3;
    const c = [0.035, 0.058, 0.03];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2 + t * 1.3;
      b.vert([0, y + thick * (1 - f * 0.4), 0], [Math.cos(a) * 0.5, 0.9, Math.sin(a) * 0.5], c.map((v) => v * 0.55), [0.05 + f * 0.12, 0.001, 0, t], [i / seg, 0]);
    }
    const jag = Array.from({ length: seg }, () => rng());
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2 + t * 1.3;
      const j = jag[i % seg]!;
      const rr = r * (i % 2 ? 0.74 : 1.06) * (0.85 + j * 0.3);
      b.vert([Math.cos(a) * rr + ox, y - drop * (0.6 + j * 0.5), Math.sin(a) * rr + oz], [Math.cos(a), 0.55, Math.sin(a)], [0.048 + j * 0.018, 0.082 + j * 0.026, 0.034], [0.12 + f * 0.2, 1, 0, t], [i / seg, 1]);
    }
    for (let i = 0; i < seg; i++) {
      const p = top + i;
      const q = top + seg + 1 + i;
      b.idx.push(p, q + 1, q);
    }
  }
  return b;
}

/** Leafy crown: cards scattered over blobs, lit as if they were the blob's surface. */
function crown(b: Builder, rng: Rng, blobs: number[][], cards: number, size: number, color: number[], group: number, droop = 0): void {
  const total = blobs.reduce((s, q) => s + q[3]! ** 2, 0);
  for (const [x, y, z, r] of blobs as [number, number, number, number][]) {
    const count = Math.round((cards * r * r) / total);
    for (let i = 0; i < count; i++) {
      const u = rng() * 2 - 1;
      const a = rng() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const n = new THREE.Vector3(s * Math.cos(a), u, s * Math.sin(a));
      const d = r * (0.72 + 0.32 * rng());
      const c = new THREE.Vector3(x, y, z).addScaledVector(n, d);
      const side = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(n).normalize();
      const up = n.clone().cross(side).normalize();
      if (droop) up.lerp(new THREE.Vector3(0, -1, 0), droop).normalize();
      const h = size * (0.7 + rng() * 0.6);
      const tall = h * (1 + droop * 1.6);
      const at = (i1: number, j1: number): number[] => [c.x + side.x * i1 * h + up.x * j1 * tall, c.y + side.y * i1 * h + up.y * j1 * tall, c.z + side.z * i1 * h + up.z * j1 * tall];
      const shade = (0.62 + 0.38 * (u * 0.5 + 0.5)) * (0.8 + rng() * 0.4);
      b.quad([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], [n.x, n.y + 0.35, n.z], color.map((v) => v * shade), [0.22 + (rng() * 0.12), 2, group, rng()]);
    }
  }
}

function broadleaf(rng: Rng, near: boolean): Builder {
  const b = new Builder();
  b.limb([0, -0.4, 0], [0.1, 2.6, 0], 0.24, 0.16, near ? 8 : 4, [0.2, 0.17, 0.14], 0);
  const blobs: number[][] = [[0, 5.0, 0, 1.75]];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng();
    const p = [Math.cos(a) * 1.35, 3.7 + rng() * 1.3, Math.sin(a) * 1.35, 1.15 + rng() * 0.4];
    blobs.push(p);
    if (near) b.limb([0.08, 2.1 + rng() * 0.5, 0], [p[0]! * 0.9, p[1]!, p[2]! * 0.9], 0.1, 0.03, 5, [0.2, 0.17, 0.14], 0.08);
  }
  if (near) b.limb([0.1, 2.5, 0], [0, 5.4, 0], 0.15, 0.03, 5, [0.2, 0.17, 0.14], 0.08);
  crown(b, rng, blobs, near ? 330 : 46, near ? 0.34 : 0.95, [0.1, 0.145, 0.04], 1);
  return b;
}

function willow(rng: Rng, near: boolean): Builder {
  const b = new Builder();
  b.limb([0, -0.4, 0], [0.35, 2.4, 0.1], 0.3, 0.18, near ? 7 : 4, [0.19, 0.16, 0.12], 0);
  const blobs: number[][] = [[0.3, 4.0, 0, 1.6]];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    blobs.push([0.3 + Math.cos(a) * 1.6, 3.1 + rng() * 0.5, Math.sin(a) * 1.6, 1.0]);
    if (near) b.limb([0.35, 2.2, 0.1], [0.3 + Math.cos(a) * 1.5, 3.6, Math.sin(a) * 1.5], 0.1, 0.03, 5, [0.19, 0.16, 0.12], 0.1);
  }
  crown(b, rng, blobs, near ? 300 : 44, near ? 0.3 : 0.8, [0.13, 0.16, 0.065], 1, 0.75);
  return b;
}

function cactus(near: boolean): Builder {
  const b = new Builder();
  const c = [0.13, 0.2, 0.09];
  const s = near ? 10 : 5;
  b.limb([0, -0.3, 0], [0, 3.1, 0], 0.27, 0.24, s, c);
  b.limb([0, 3.1, 0], [0, 3.35, 0], 0.24, 0.06, s, c);
  for (const [a, y, up] of [[0.4, 1.3, 1.1], [3.4, 1.8, 0.8]] as const) {
    const x = Math.cos(a) * 0.72;
    const z = Math.sin(a) * 0.72;
    b.limb([0, y, 0], [x, y + 0.18, z], 0.15, 0.16, s, c);
    b.limb([x, y + 0.1, z], [x, y + up, z], 0.17, 0.15, s, c);
    b.limb([x, y + up, z], [x, y + up + 0.16, z], 0.15, 0.04, s, c);
  }
  return b;
}

function snag(rng: Rng): Builder {
  const b = new Builder();
  const c = [0.3, 0.27, 0.24];
  b.limb([0, -0.4, 0], [0.2, 3.2, 0.1], 0.2, 0.12, 6, c);
  b.limb([0.2, 3.2, 0.1], [0.05, 5.6, 0.35], 0.12, 0.02, 5, c);
  for (let i = 0; i < 6; i++) {
    const a = rng() * 6.28;
    const y = 1.8 + i * 0.55;
    const l = 1.3 - i * 0.12;
    b.limb([0.15, y, 0.1], [0.15 + Math.cos(a) * l, y + 0.5 * l, 0.1 + Math.sin(a) * l], 0.06, 0.012, 4, c, 0.03);
  }
  return b;
}

function boulder(rng: Rng, near: boolean): Builder {
  const b = new Builder();
  const g = new THREE.IcosahedronGeometry(0.62, near ? 3 : 1);
  const p = g.getAttribute('position');
  const cuts = Array.from({ length: 11 }, () => new THREE.Vector4(rng() - 0.5, rng() - 0.35, rng() - 0.5, 0.36 + rng() * 0.17));
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    n.copy(v).normalize();
    // Slice the ball with random planes: flat faces and crisp edges, like split rock.
    for (const c of cuts) {
      const d = n.set(c.x, c.y, c.z).normalize().dot(v);
      if (d > c.w) v.addScaledVector(n, c.w - d);
    }
    v.y = v.y * 0.85 + 0.2;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  const m = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const k = 0.75 + 0.4 * p.getY(i);
    b.idx.push(b.vert([p.getX(i), p.getY(i), p.getZ(i)], [m.getX(i), m.getY(i), m.getZ(i)], [0.4 * k, 0.385 * k, 0.36 * k], [0, 0, 0, 0]));
  }
  return b;
}

function shrub(rng: Rng, near: boolean): Builder {
  const b = new Builder();
  crown(b, rng, [[0, 0.45, 0, 0.5], [0.4, 0.35, 0.2, 0.38], [-0.3, 0.35, 0.3, 0.4], [0.05, 0.3, -0.42, 0.36]], near ? 90 : 14, near ? 0.15 : 0.36, [0.115, 0.135, 0.055], 1);
  return b;
}

/** Curved, tapered grass blades. */
function blades(rng: Rng, count: number, height: number, spread: number, width: number, low: number[], high: number[], bend: number, segs: number): Builder {
  const b = new Builder();
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * spread;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const dir = rng() * Math.PI * 2;
    const h = height * (0.55 + rng() * 0.6);
    const lean = bend * (0.4 + rng());
    const face = [Math.sin(dir), 0, -Math.cos(dir)];
    const w = width * (0.7 + rng() * 0.6);
    const tone = 0.8 + rng() * 0.4;
    const base = b.pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const cx = x + Math.cos(dir) * lean * t * t * h;
      const cz = z + Math.sin(dir) * lean * t * t * h;
      const y = h * t * (1 - lean * 0.25 * t);
      const ww = w * (1 - t ** 1.6);
      const c = low.map((v, k) => (v + (high[k]! - v) * t) * tone);
      for (const e of s === segs ? [0] : [-1, 1]) b.vert([cx + face[0]! * ww * e, y, cz + face[2]! * ww * e], [Math.cos(dir) * 0.35, 1, Math.sin(dir) * 0.35], c, [t * t * 0.55, 0, 2, rng()]);
    }
    for (let s = 0; s < segs - 1; s++) {
      const o = base + s * 2;
      b.idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const o = base + (segs - 1) * 2;
    b.idx.push(o, o + 1, o + 2);
  }
  return b;
}

function reeds(rng: Rng): Builder {
  const b = blades(rng, 11, 1.5, 0.32, 0.016, [0.1, 0.12, 0.05], [0.26, 0.25, 0.12], 0.16, 3);
  for (let i = 0; i < 3; i++) {
    const x = (rng() - 0.5) * 0.4;
    const z = (rng() - 0.5) * 0.4;
    const h = 1.35 + rng() * 0.4;
    b.limb([x, 0, z], [x + 0.04, h, z], 0.007, 0.005, 3, [0.25, 0.25, 0.12], 0.4);
    b.limb([x + 0.036, h - 0.26, z], [x + 0.04, h - 0.06, z], 0.024, 0.02, 5, [0.2, 0.1, 0.05], 0.4);
  }
  return b;
}

function flower(rng: Rng): Builder {
  const b = blades(rng, 7, 0.24, 0.16, 0.009, [0.1, 0.15, 0.05], [0.2, 0.28, 0.09], 0.5, 2);
  for (let k = 0; k < 4; k++) {
    const x = (rng() - 0.5) * 0.36;
    const z = (rng() - 0.5) * 0.36;
    const h = 0.26 + rng() * 0.2;
    b.limb([x, 0, z], [x, h, z], 0.004, 0.004, 3, [0.14, 0.22, 0.07], 0.35);
    const petals = 6;
    const r = 0.04 + rng() * 0.018;
    const c = b.vert([x, h - 0.004, z], [0, 1, 0], [0.75, 0.55, 0.1], [0.35, 0, 0, 0]);
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * 6.283;
      const p = (t: number, q: number, y: number): number[] => [x + Math.cos(a + t) * r * q, h + y, z + Math.sin(a + t) * r * q];
      const n = [Math.cos(a) * 0.3, 1, Math.sin(a) * 0.3];
      const v1 = b.vert(p(-0.45, 0.75, 0.008), n, [0.9, 0.9, 0.9], [0.35, 0, 3, 0]);
      const v2 = b.vert(p(0, 1.15, 0.016), n, [1, 1, 1], [0.35, 0, 3, 0]);
      const v3 = b.vert(p(0.45, 0.75, 0.008), n, [0.9, 0.9, 0.9], [0.35, 0, 3, 0]);
      b.idx.push(c, v2, v1, c, v3, v2);
    }
  }
  return b;
}

function fern(rng: Rng): Builder {
  const b = new Builder();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 6.283 + rng() * 0.5;
    const l = 0.55 + rng() * 0.25;
    const segs = 4;
    let prev = -1;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = l * t;
      const y = 0.42 * Math.sin(t * 2.4) * l * 1.6;
      const w = 0.13 * Math.sin((t * 0.9 + 0.08) * Math.PI);
      const c = [0.05 + 0.04 * t, 0.095 + 0.05 * t, 0.03];
      const n = [Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4];
      const px = Math.cos(a) * r;
      const pz = Math.sin(a) * r;
      const v0 = b.vert([px - Math.sin(a) * w, y - 0.03, pz + Math.cos(a) * w], n, c, [t * 0.2, 3, 2, 0], [0, t]);
      b.vert([px + Math.sin(a) * w, y - 0.03, pz - Math.cos(a) * w], n, c, [t * 0.2, 3, 2, 0], [1, t]);
      if (prev >= 0) b.idx.push(prev, v0, prev + 1, prev + 1, v0, v0 + 1);
      prev = v0;
    }
  }
  return b;
}

/** Near and far shapes for one plant. Small plants have no far shape: they are gone by then. */
export function plantGeometry(id: PlantId, near: boolean): THREE.InstancedBufferGeometry {
  const rng = makeRng(1000 + id.length * 31 + id.charCodeAt(0));
  switch (id) {
    case 'pine': return pine(rng, near).build();
    case 'broadleaf': return broadleaf(rng, near).build();
    case 'willow': return willow(rng, near).build();
    case 'spirecactus': return cactus(near).build();
    case 'snag': return snag(rng).build();
    case 'boulder': return boulder(rng, near).build();
    case 'shrub': return shrub(rng, near).build();
    case 'reeds': return reeds(rng).build();
    case 'grass': return blades(rng, near ? 20 : 8, near ? 0.34 : 0.36, 0.5, near ? 0.009 : 0.021, [0.09, 0.11, 0.035], [0.24, 0.275, 0.1], 0.65, near ? 3 : 2).build();
    case 'flower': return flower(rng).build();
    case 'fern': return fern(rng).build();
    case 'pebble': {
      const g = boulder(rng, false).build();
      g.scale(0.22, 0.16, 0.22);
      return g;
    }
  }
}
