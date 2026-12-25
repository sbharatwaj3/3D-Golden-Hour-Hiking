import * as THREE from 'three';
import { BIG_CELL, PLANT_COUNT, PLANT_STRIDE, PLANTS, SMALL_CELL, type PlantBatch } from '../world/foliage';
import type { WorldPool } from '../workers/pool';
import { patchLambert, shadowMaterial } from './patch';
import { plantGeometry } from './plantShapes';

const DECL = /* glsl */ `
attribute vec3 aCol; attribute vec4 aFx; attribute vec2 aUv;
attribute vec4 iPos; attribute vec2 iRot;
varying vec3 vCol; varying vec4 vFx; varying vec2 vUvP; varying float vTint;`;
const NORMAL = /* glsl */ `
float cR = cos(iRot.x), sR = sin(iRot.x);
objectNormal = vec3(cR * objectNormal.x + sR * objectNormal.z, objectNormal.y, -sR * objectNormal.x + cR * objectNormal.z);`;
const MOVE = /* glsl */ `
{
  float cT = cos(iRot.x), sT = sin(iRot.x);
  vec3 p = transformed * iPos.w;
  p = vec3(cT * p.x + sT * p.z, p.y, -sT * p.x + cT * p.z);
  float gust = sin(uTime * 1.3 + iPos.x * 0.11 + iPos.z * 0.07) * 0.6 + sin(uTime * 2.9 + iPos.x * 0.31 - iPos.z * 0.23) * 0.3 + sin(uTime * 7.1 + aFx.w * 40.0 + p.y * 3.0) * 0.12;
  float push = aFx.x * uWind * (0.35 + gust * 0.8) * min(1.0, 0.35 + p.y * 0.25);
  p.xz += vec2(0.8, 0.6) * push;
  transformed = p + iPos.xyz;
}`;
const VARY = 'vCol = aCol; vFx = aFx; vUvP = aUv; vTint = iRot.y;';
const CUT_DECL = 'varying vec3 vCol; varying vec4 vFx; varying vec2 vUvP; varying float vTint;';
/** Trims cards and needle skirts to organic outlines without any image files. */
const CUT = /* glsl */ `
if (vFx.y > 2.5) { // fern frond
  float leaf = abs(fract(vUvP.y * 11.0) - 0.5) * 2.0;
  if (abs(vUvP.x - 0.5) * 2.0 > 1.0 - leaf * 0.65) discard;
} else if (vFx.y > 1.5) { // leaf card: a handful of small leaves
  vec2 q = vUvP * 2.0 - 1.0;
  vec2 g = q * 2.3 + vFx.w * 7.0;
  vec2 f = fract(g) - 0.5; vec2 id = floor(g);
  float h = fract(sin(dot(id, vec2(12.9898, 78.233)) + vFx.w * 9.0) * 43758.5453);
  float a = h * 6.283; f = mat2(cos(a), -sin(a), sin(a), cos(a)) * f;
  if (length(f * vec2(1.0, 1.9)) > 0.56 || dot(q, q) > 1.0 || (vFx.z > 0.5 && vFx.z < 1.5 && fract(h * 7.0 + vFx.w) < uBare * 0.92)) discard;
} else if (vFx.y > 0.0) { // needle skirt: ragged towards the rim
  float comb = abs(fract(vUvP.x * 34.0 + vFx.w * 0.37) - 0.5) * 2.0;
  float tuft = abs(fract(vUvP.x * 8.0 + vFx.w * 0.61) - 0.5) * 2.0;
  if (vFx.y > 1.02 - comb * 0.26 - tuft * 0.2) discard;
}`;
const COLOR = /* glsl */ `
vec3 c = vCol * (0.78 + 0.44 * vTint);
if (vFx.y > 0.0 && vFx.y < 1.5) c *= 0.62 + 0.75 * abs(fract(vUvP.x * 34.0 + vFx.w * 0.37) - 0.5) * 2.0 * (0.4 + 0.6 * vFx.y);
if (vFx.z > 2.5) {
  vec3 p1 = vec3(0.78, 0.55, 0.06), p2 = vec3(0.5, 0.17, 0.62), p3 = vec3(0.84, 0.8, 0.74), p4 = vec3(0.75, 0.16, 0.12), p5 = vec3(0.2, 0.28, 0.75);
  c = vCol * (vTint < 0.28 ? p1 : vTint < 0.52 ? p2 : vTint < 0.72 ? p3 : vTint < 0.86 ? p4 : p5);
  c = mix(c, vec3(0.3, 0.24, 0.13), max(uAutumn, uBare) * 0.8);
} else if (vFx.z > 1.5) {
  float l = dot(c, vec3(0.4, 0.55, 0.05));
  c = mix(c, vec3(1.55, 1.15, 0.45) * l, max(uAutumn * 0.8, uBare * 0.7));
  c *= mix(vec3(1.0), vec3(0.85, 1.15, 0.8), uBloom * 0.6);
} else if (vFx.z > 0.5) {
  float l = dot(c, vec3(0.4, 0.55, 0.05));
  vec3 fall = mix(vec3(3.3, 1.75, 0.22), vec3(3.4, 0.85, 0.2), vTint);
  c = mix(c, fall * l, uAutumn);
  c *= mix(vec3(1.0), vec3(1.0, 1.18, 0.8), uBloom * 0.6);
}
float snowy = smoothstep(-20.0, 45.0, vWPos.y - uSnowLine) * 0.85 + uFreshSnow * 0.6;
SNOWMIX
diffuseColor.rgb = c * (1.0 - uWetness * 0.25);`;

const isRock = (i: number): boolean => PLANTS[i]!.id === 'boulder' || PLANTS[i]!.id === 'pebble';

function materials(i: number): { lit: THREE.MeshLambertMaterial; shadow: THREE.MeshDepthMaterial } {
  const rock = isRock(i);
  const lit = patchLambert(new THREE.MeshLambertMaterial({ side: rock ? THREE.FrontSide : THREE.DoubleSide }), {
    key: rock ? 'rock' : 'plant',
    vertexDecl: DECL,
    vertexNormal: NORMAL,
    vertex: MOVE + VARY,
    fragmentDecl: CUT_DECL,
    fragment:
      (rock ? '' : CUT) +
      COLOR.replace(
        'SNOWMIX',
        rock
          ? `vec4 nr = texture2D(uNoiseTex, (vWPos.xz + vWPos.y * 0.7) / 2.6); c *= 0.6 + 0.8 * nr.g;
             float lichen = smoothstep(0.56, 0.66, nr.r) * 0.5; c = mix(c, vec3(0.3, 0.31, 0.16), lichen);
             c = mix(c, vec3(0.86, 0.89, 0.95), snowy * smoothstep(0.45, 0.75, normalize(cross(dFdx(vWPos), dFdy(vWPos))).y));`
          : 'c = mix(c, vec3(0.8, 0.84, 0.9), clamp(snowy, 0.0, 1.0) * smoothstep(0.3, 0.7, texture2D(uNoiseTex, vWPos.xz * 0.9 + vWPos.y * 0.3).g + 0.12));',
      ),
    // Leaves show the same light on both faces, so undo three's back-face flip.
    fragmentNormal: rock ? '' : 'normal = normalize(vNormal);',
    mask: rock ? '5.0' : '4.0',
    translucency: rock ? 0 : 0.6,
  });
  const shadow = shadowMaterial({ key: rock ? 'rock' : 'plant', vertexDecl: DECL, vertex: MOVE + VARY, fragmentDecl: CUT_DECL, fragment: rock ? '' : CUT });
  return { lit, shadow };
}

interface Cell {
  cx: number;
  cz: number;
  batches: PlantBatch[] | null;
  sphere: THREE.Sphere;
}

/** One plant type at one detail level: a growing instance buffer that is refilled when the view changes. */
class Layer {
  readonly mesh: THREE.Mesh;
  private pos = new THREE.InstancedBufferAttribute(new Float32Array(4 * 64), 4);
  private rot = new THREE.InstancedBufferAttribute(new Float32Array(2 * 64), 2);
  private count = 0;
  readonly triangles: number;

  constructor(private readonly geometry: THREE.InstancedBufferGeometry, m: { lit: THREE.Material; shadow: THREE.Material }, casts: boolean) {
    this.triangles = geometry.getIndex()!.count / 3;
    this.mesh = new THREE.Mesh(geometry, m.lit);
    this.mesh.customDepthMaterial = m.shadow;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = casts;
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.attach();
  }

  private attach(): void {
    this.pos.setUsage(THREE.DynamicDrawUsage);
    this.rot.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('iPos', this.pos);
    this.geometry.setAttribute('iRot', this.rot);
  }

  begin(total: number): void {
    this.count = 0;
    if (total * 4 > this.pos.array.length) {
      const cap = Math.ceil(total * 1.4);
      this.geometry.dispose();
      this.pos = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      this.rot = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2);
      this.attach();
    }
  }

  add(data: Float32Array, n: number): void {
    const p = this.pos.array as Float32Array;
    const r = this.rot.array as Float32Array;
    let k = this.count;
    for (let i = 0; i < n; i++, k++) {
      const o = i * PLANT_STRIDE;
      p[k * 4] = data[o]!;
      p[k * 4 + 1] = data[o + 1]!;
      p[k * 4 + 2] = data[o + 2]!;
      p[k * 4 + 3] = data[o + 3]!;
      r[k * 2] = data[o + 4]!;
      r[k * 2 + 1] = data[o + 5]!;
    }
    this.count = k;
  }

  end(): number {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count) {
      this.pos.clearUpdateRanges();
      this.rot.clearUpdateRanges();
      this.pos.addUpdateRange(0, this.count * 4);
      this.rot.addUpdateRange(0, this.count * 2);
      this.pos.needsUpdate = true;
      this.rot.needsUpdate = true;
    }
    return this.count;
  }
}

const NEAR_BIG = 150;

/** Streams plant cells from the workers and draws them with one instanced mesh per type and detail level. */
export class FoliageRenderer {
  readonly group = new THREE.Group();
  private readonly near: Layer[] = [];
  private readonly far: (Layer | null)[] = [];
  private readonly big = new Map<string, Cell>();
  private readonly small = new Map<string, Cell>();
  private lastX = Infinity;
  private lastZ = Infinity;
  private signature = '';
  /** Metres to draw trees and grass, and share of plants kept. */
  bigRange = 950;
  smallRange = 76;
  density = 1;
  instances = 0;

  constructor(private readonly pool: WorldPool) {
    for (let i = 0; i < PLANT_COUNT; i++) {
      const p = PLANTS[i]!;
      const m = materials(i);
      this.near.push(new Layer(plantGeometry(p.id, true), m, p.big || p.id === 'reeds'));
      this.far.push(p.big || p.id === 'grass' ? new Layer(plantGeometry(p.id, false), m, false) : null);
    }
    for (const l of [...this.near, ...this.far]) if (l) this.group.add(l.mesh);
  }

  get ready(): boolean {
    for (const c of this.big.values()) if (!c.batches) return false;
    for (const c of this.small.values()) if (!c.batches) return false;
    return this.big.size > 0;
  }

  /** Tree trunks and boulders close to a point, for collisions. */
  *solids(x: number, z: number): Generator<{ x: number; z: number; r: number }> {
    const cell = this.big.get(`${Math.floor(x / BIG_CELL)},${Math.floor(z / BIG_CELL)}`);
    for (const b of cell?.batches ?? []) {
      const id = PLANTS[b.plant]!.id;
      const r = id === 'boulder' ? 0.5 : id === 'shrub' ? 0 : 0.28;
      if (!r) continue;
      for (let i = 0; i < b.data.length; i += PLANT_STRIDE) {
        const dx = b.data[i]! - x;
        const dz = b.data[i + 2]! - z;
        if (dx * dx + dz * dz < 16) yield { x: b.data[i]!, z: b.data[i + 2]!, r: r * b.data[i + 3]! };
      }
    }
  }

  private stream(kind: 'big' | 'small', x: number, z: number): void {
    const size = kind === 'big' ? BIG_CELL : SMALL_CELL;
    const range = kind === 'big' ? this.bigRange : this.smallRange;
    const cells = kind === 'big' ? this.big : this.small;
    const r = Math.ceil(range / size);
    const ci = Math.floor(x / size);
    const cj = Math.floor(z / size);
    const keep = new Set<string>();
    for (let j = cj - r; j <= cj + r; j++) {
      for (let i = ci - r; i <= ci + r; i++) {
        const d = Math.hypot((i + 0.5) * size - x, (j + 0.5) * size - z);
        if (d > range + size * 0.7) continue;
        const key = `${i},${j}`;
        keep.add(key);
        if (cells.has(key)) continue;
        const cell: Cell = { cx: i, cz: j, batches: null, sphere: new THREE.Sphere(new THREE.Vector3((i + 0.5) * size, 0, (j + 0.5) * size), size * 0.75 + 8) };
        cells.set(key, cell);
        void this.pool.plants(kind, i, j, d + (kind === 'big' ? 40 : 0), `${kind}${key}`).then((b) => {
          if (!b) {
            cells.delete(key);
            this.lastX = Infinity;
            return;
          }
          cell.batches = b;
          let lo = Infinity;
          let hi = -Infinity;
          for (const q of b) {
            for (let k = 1; k < q.data.length; k += PLANT_STRIDE) {
              lo = Math.min(lo, q.data[k]!);
              hi = Math.max(hi, q.data[k]!);
            }
          }
          if (hi >= lo) {
            cell.sphere.center.y = (lo + hi) / 2;
            cell.sphere.radius += (hi - lo) / 2;
          }
          this.signature = '';
        });
      }
    }
    this.pool.cancel((k) => k.startsWith(kind) && !keep.has(k.slice(kind.length)));
    for (const key of cells.keys()) if (!keep.has(key)) cells.delete(key);
  }

  update(x: number, z: number, frustum: THREE.Frustum): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) > 7) {
      this.lastX = x;
      this.lastZ = z;
      this.stream('big', x, z);
      this.stream('small', x, z);
    }
    // Only cells in view (or close enough to throw shadows into it) go to the GPU, and only when that set changes.
    const shown: [Cell, number][] = [];
    let sig = '';
    for (const [k, c] of this.big) {
      if (!c.batches) continue;
      const d = Math.hypot(c.sphere.center.x - x, c.sphere.center.z - z);
      const near = d < NEAR_BIG;
      if (!near && !frustum.intersectsSphere(c.sphere)) continue;
      const level = near ? 1 : d < 420 ? 2 : 3;
      shown.push([c, level]);
      sig += `${k}${level};`;
    }
    for (const [k, c] of this.small) {
      if (!c.batches || !frustum.intersectsSphere(c.sphere)) continue;
      const level = Math.hypot(c.sphere.center.x - x, c.sphere.center.z - z) < 30 ? 4 : 5;
      shown.push([c, level]);
      sig += `${k}${level};`;
    }
    if (sig === this.signature) return;
    this.signature = sig;
    const share = [0, 1, 0.9, 0.62, 1, 0.7];
    const amount = (b: PlantBatch, level: number): number => {
      const k = share[level]! * (PLANTS[b.plant]!.big ? Math.max(0.5, this.density) : this.density);
      return Math.min(b.data.length / PLANT_STRIDE, Math.ceil((b.data.length / PLANT_STRIDE) * k));
    };
    const totals = [new Array<number>(PLANT_COUNT).fill(0), new Array<number>(PLANT_COUNT).fill(0)];
    const skip = (b: PlantBatch, level: number): boolean => level === 3 && (PLANTS[b.plant]!.id === 'shrub' || PLANTS[b.plant]!.id === 'boulder');
    const slot = (b: PlantBatch, level: number): 0 | 1 => ((level === 2 || level === 3 || level === 5) && this.far[b.plant] ? 1 : 0);
    for (const [c, level] of shown) for (const b of c.batches!) if (!skip(b, level)) totals[slot(b, level)]![b.plant]! += amount(b, level);
    this.near.forEach((l, i) => l.begin(totals[0]![i]!));
    this.far.forEach((l, i) => l?.begin(totals[1]![i]!));
    for (const [c, level] of shown) for (const b of c.batches!) if (!skip(b, level)) (slot(b, level) ? this.far : this.near)[b.plant]!.add(b.data, amount(b, level));
    this.instances = 0;
    for (const l of [...this.near, ...this.far]) if (l) this.instances += l.end();
  }

  refresh(): void {
    this.signature = '';
    this.lastX = Infinity;
  }

  dispose(): void {
    for (const l of [...this.near, ...this.far]) l?.mesh.geometry.dispose();
    this.big.clear();
    this.small.clear();
  }
}
