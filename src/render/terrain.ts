import * as THREE from 'three';
import { chunkIndices, type ChunkMesh } from '../world/chunk';
import { planSwap, selectChunks, type ChunkNode } from '../world/lod';
import type { WorldPool } from '../workers/pool';
import { patchLambert } from './patch';

/** Finished chunks kept around after they leave the view, newest first. */
const CACHE = 260;

function terrainMaterial(): THREE.MeshLambertMaterial {
  return patchLambert(new THREE.MeshLambertMaterial({ color: 0xffffff }), {
    key: 'terrain',
    vertexDecl: 'attribute vec3 aCol; attribute vec4 aAux; varying vec3 vCol; varying vec4 vAux; varying vec3 vWNor;',
    vertex: 'vCol = aCol; vAux = aAux; vWNor = objectNormal;',
    fragmentDecl: 'varying vec3 vCol; varying vec4 vAux; varying vec3 vWNor; float gTrail, gSnow, gRock;',
    fragment: /* glsl */ `
      vec4 nA = texture2D(uNoiseTex, vWPos.xz / 9.0);
      vec4 nB = texture2D(uNoiseTex, vWPos.xz / 77.0 + 0.37);
      vec4 nW = texture2D(uNoiseTex, vec2(vWPos.x + vWPos.z, vWPos.y * 1.7) / 14.0);
      float eye = distance(cameraPosition, vWPos);
      vec4 nC = mix(vec4(0.5), texture2D(uNoiseTex, vWPos.xz / 1.9 + 0.11), smoothstep(70.0, 12.0, eye));
      vec4 nD = mix(vec4(0.5), texture2D(uNoiseTex, vWPos.xz / 0.47 + 0.63), smoothstep(16.0, 3.0, eye));
      vec4 nV = texture2D(uNoiseTex, vec2(vWPos.x - vWPos.z, vWPos.y * 2.2) / 3.3);
      float fine = nA.g * 0.3 + nB.r * 0.3 + nC.g * 0.25 + nD.g * 0.15;
      fine = (fine - 0.5) * 1.6 + 0.5;
      gRock = smoothstep(0.3, 0.7, vAux.w + (nA.r - 0.5) * 0.5);
      vec3 base = vCol * (0.68 + 0.64 * fine);
      base = mix(base, vCol * (0.35 + 0.65 * nW.g + 0.65 * nV.g), gRock * 0.85);
      // Turf is a mix of green blades and brown thatch, not one flat colour.
      base = mix(base, base * vec3(1.25, 0.95, 0.7), smoothstep(0.52, 0.66, nC.r) * vAux.z * 0.6);
      // Seasons dry the turf in autumn and freshen it in spring.
      vec3 dry = vec3(dot(base, vec3(0.5, 0.45, 0.05))) * vec3(1.5, 1.12, 0.5);
      base = mix(base, dry, vAux.z * max(uAutumn * 0.75, uBare * 0.6));
      base *= mix(vec3(1.0), vec3(0.88, 1.12, 0.86), uBloom * vAux.z * 0.7);
      float edge = vAux.x + (nA.g - 0.5) * 1.5 + (nB.r - 0.5) * 0.9;
      gTrail = smoothstep(1.35, 0.6, edge);
      vec3 dirt = mix(vec3(0.33, 0.25, 0.17), vCol * 0.85 + vec3(0.1, 0.07, 0.04), 0.5) * (0.7 + 0.6 * nA.r);
      base = mix(base, dirt, gTrail * 0.9);
      float shore = smoothstep(0.15, 0.75, vAux.y + (nA.r - 0.5) * 0.35);
      vec3 sand = mix(vec3(0.36, 0.31, 0.24), vCol, 0.35) * (0.72 + 0.6 * nA.g);
      base = mix(base, sand, shore * (1.0 - gRock * 0.7));
      base *= mix(1.0, 0.6, max(smoothstep(0.7, 1.0, vAux.y) * 0.7, uWetness * 0.6));
      float line = uSnowLine + (nB.r - 0.5) * 150.0 + (nA.r - 0.5) * 24.0;
      gSnow = smoothstep(-18.0, 30.0, vWPos.y - line) * smoothstep(0.62, 0.82, vWNor.y + (nA.g - 0.5) * 0.2);
      gSnow = max(gSnow, uFreshSnow * smoothstep(0.7, 0.9, vWNor.y) * smoothstep(0.3, 0.6, nB.g + uFreshSnow * 0.4));
      base = mix(base, vec3(0.86, 0.89, 0.95), gSnow * (1.0 - gTrail * 0.45));
      diffuseColor.rgb = base * (0.86 + 0.28 * nD.r);`,
    fragmentNormal: /* glsl */ `
      float near = smoothstep(90.0, 8.0, distance(cameraPosition, vWPos));
      vec2 slope = (nA.ba - 0.5) * (0.5 + 0.9 * gRock) * near + (nB.ba - 0.5) * 0.8 * gRock + (nC.ba - 0.5) * 1.1 + (nD.ba - 0.5) * 0.9 + (nV.ba - 0.5) * 1.2 * gRock;
      normal = normalize(normal + (viewMatrix * vec4(-slope.x, 0.0, -slope.y, 0.0)).xyz * (1.0 - gSnow * 0.6));`,
    mask: 'mix(2.0, 5.0, step(0.6, gRock))',
    maskExtra: 'gTrail',
  });
}

/** Streams terrain chunks around the camera and swaps detail levels patch by patch as they arrive. */
export class TerrainRenderer {
  readonly group = new THREE.Group();
  private readonly material = terrainMaterial();
  private readonly index = new THREE.BufferAttribute(chunkIndices(), 1);
  private readonly cache = new Map<string, THREE.Mesh>();
  private readonly waiting = new Set<string>();
  private active: ChunkNode[] = [];
  private wanted: ChunkNode[] = [];
  private lastX = Infinity;
  private lastZ = Infinity;
  detail = 1.35;

  constructor(private readonly pool: WorldPool) {}

  get ready(): boolean {
    return this.wanted.length > 0 && this.wanted.every((n) => this.cache.has(n.key));
  }
  get counts(): { shown: number; cached: number; waiting: number } {
    return { shown: this.active.length, cached: this.cache.size, waiting: this.waiting.size };
  }

  update(x: number, z: number): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) > 14) {
      this.lastX = x;
      this.lastZ = z;
      this.wanted = selectChunks(x, z, this.detail);
      const keys = new Set(this.wanted.map((n) => n.key));
      this.pool.cancel((k) => k.startsWith('t') && !keys.has(k.slice(1)));
      for (const n of this.wanted) {
        if (this.cache.has(n.key) || this.waiting.has(n.key)) continue;
        this.waiting.add(n.key);
        const d = Math.hypot(n.x + n.size / 2 - x, n.z + n.size / 2 - z);
        void this.pool.chunk(n.x, n.z, n.size, d < 400 ? d - 500 : d, `t${n.key}`).then((m) => {
          this.waiting.delete(n.key);
          if (m) this.cache.set(n.key, this.makeMesh(n, m));
          else this.lastX = Infinity;
          this.swap();
        });
      }
      this.swap();
    }
  }

  private swap(): void {
    const next = planSwap(this.active, this.wanted, (k) => this.cache.has(k));
    const set = new Set(next.map((n) => n.key));
    for (const n of this.active) if (!set.has(n.key)) this.group.remove(this.cache.get(n.key)!);
    for (const n of next) {
      const mesh = this.cache.get(n.key)!;
      if (!mesh.parent) this.group.add(mesh);
      // Most recently used goes last, so the oldest unused chunks are dropped first.
      this.cache.delete(n.key);
      this.cache.set(n.key, mesh);
    }
    this.active = next;
    for (const [k, mesh] of this.cache) {
      if (this.cache.size <= CACHE) break;
      if (set.has(k) || this.wanted.some((n) => n.key === k)) continue;
      mesh.geometry.dispose();
      this.cache.delete(k);
    }
  }

  private makeMesh(n: ChunkNode, m: ChunkMesh): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setIndex(this.index);
    g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
    g.setAttribute('aCol', new THREE.BufferAttribute(m.color, 3));
    g.setAttribute('aAux', new THREE.BufferAttribute(m.aux, 4));
    g.boundingBox = new THREE.Box3(new THREE.Vector3(0, m.minY, 0), new THREE.Vector3(n.size, m.maxY, n.size));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(g, this.material);
    mesh.position.set(n.x, 0, n.z);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.receiveShadow = true;
    mesh.castShadow = n.size <= 256;
    return mesh;
  }

  dispose(): void {
    for (const m of this.cache.values()) m.geometry.dispose();
    this.cache.clear();
    this.group.clear();
    this.active = [];
    this.wanted = [];
    this.material.dispose();
  }
}
