import * as THREE from 'three';
import { SHARED_DECL } from './glsl';
import { shared } from './uniforms';
import type { ScreenInputs } from './water';

const VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uWind, uAmount, uSnow; uniform vec3 uBox;
varying float vFade; varying vec2 vQ; varying float vZ;
void main() {
  float fall = mix(9.5, 1.3, uSnow);
  vec3 p = aSeed.xyz * uBox;
  p.y -= uTime * fall * (0.85 + 0.3 * aSeed.w);
  p.xz += vec2(0.8, 0.6) * uTime * uWind * mix(2.6, 1.6, uSnow);
  p.xz += uSnow * vec2(sin(uTime * 1.1 + aSeed.w * 40.0), cos(uTime * 0.9 + aSeed.w * 60.0)) * 0.35;
  p = mod(p - cameraPosition, uBox) - uBox * 0.5 + cameraPosition;
  vec3 c = p - cameraPosition;
  vFade = smoothstep(uBox.x * 0.5, uBox.x * 0.25, length(c)) * smoothstep(0.35, 1.2, length(c)) * step(aSeed.w, uAmount);
  vec3 v = normalize(vec3(0.8 * uWind * 2.6, -9.5, 0.6 * uWind * 2.6));
  vec3 side = normalize(cross(v, c));
  vec3 rain = p + side * (uv.x - 0.5) * 0.007 + v * (uv.y - 0.5) * 0.36;
  vec4 mv = viewMatrix * vec4(mix(rain, p, uSnow), 1.0);
  mv.xy += uSnow * (uv - 0.5) * 0.028;
  vQ = uv; vZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
precision highp float;
${SHARED_DECL}
uniform sampler2D tDepth; uniform float uNear, uFar, uSnow; uniform vec2 uResolution;
varying float vFade; varying vec2 vQ; varying float vZ;
void main() {
  if (vFade < 0.01) discard;
  float d = texture2D(tDepth, gl_FragCoord.xy / uResolution).x * 2.0 - 1.0;
  if (vZ > 2.0 * uNear * uFar / (uFar + uNear - d * (uFar - uNear))) discard;
  vec3 light = (uAmbient * 1.1 + uKeyColor * 0.4) * 0.3183;
  float a = mix(0.32 * smoothstep(0.0, 0.3, vQ.y) * smoothstep(1.0, 0.7, vQ.y), 0.85 * smoothstep(0.5, 0.2, length(vQ - 0.5)), uSnow);
  gl_FragColor = vec4(light * mix(1.0, 1.25, uSnow), a * vFade);
}`;

/** Rain and snow in a box that follows the camera. */
export class Precipitation {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;

  constructor(screen: ScreenInputs, count = 9000) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = (Math.sin(i * 127.1 + 3.7) * 43758.5453) % 1 + 0;
    for (let i = 0; i < seed.length; i++) seed[i] = Math.abs(seed[i]!);
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    this.uniforms = { ...shared, ...screen, uAmount: { value: 0 }, uSnow: { value: 0 }, uBox: { value: new THREE.Vector3(34, 26, 34) } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
  }

  set(amount: number, snow: number): void {
    this.uniforms.uAmount!.value = amount;
    this.uniforms.uSnow!.value = snow;
    this.mesh.visible = amount > 0.01;
  }
}

const BOLT_VERT = 'varying float vZ; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vZ = -mv.z; gl_Position = projectionMatrix * mv; }';
const BOLT_FRAG = /* glsl */ `
precision highp float; varying float vZ; uniform float uGlow, uNear, uFar; uniform sampler2D tDepth; uniform vec2 uResolution;
void main() {
  // This layer has no depth buffer of its own, so hills and trees are checked by hand.
  float d = texture2D(tDepth, gl_FragCoord.xy / uResolution).x * 2.0 - 1.0;
  if (vZ > 2.0 * uNear * uFar / (uFar + uNear - d * (uFar - uNear))) discard;
  gl_FragColor = vec4(vec3(60.0, 66.0, 90.0) * uGlow, 1.0);
}`;

/** A jagged bolt with branches, rebuilt for every strike. */
export class LightningBolt {
  readonly mesh: THREE.Mesh;
  private readonly glow = { value: 0 };

  constructor(screen: ScreenInputs) {
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({ vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG, uniforms: { ...screen, uGlow: this.glow }, side: THREE.DoubleSide, depthTest: false, depthWrite: false }),
    );
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  strike(x: number, z: number, ground: number, camera: THREE.Vector3, rng: () => number): void {
    const pos: number[] = [];
    const view = new THREE.Vector3(x - camera.x, 0, z - camera.z).normalize();
    const side = new THREE.Vector3(-view.z, 0, view.x);
    const far = Math.hypot(x - camera.x, z - camera.z);
    const width = far * 0.0011;
    const path = (sx: number, sy: number, len: number, w: number, depth: number): void => {
      let px = sx;
      let py = sy;
      const steps = Math.max(4, Math.floor(len / 26));
      for (let i = 0; i < steps; i++) {
        const nx = px + (rng() - 0.5) * 34;
        const ny = py - len / steps;
        for (const [a, b, s] of [[px, py, -1], [px, py, 1], [nx, ny, 1], [px, py, -1], [nx, ny, 1], [nx, ny, -1]] as const) {
          pos.push(x + side.x * (a + s * w), b, z + side.z * (a + s * w));
        }
        px = nx;
        py = ny;
        if (depth < 2 && rng() < 0.18) path(px, py, len * (0.2 + rng() * 0.25), w * 0.5, depth + 1);
      }
    };
    path(0, ground + 620, 620, width, 0);
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.BufferGeometry();
    this.mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  }

  setBrightness(v: number): void {
    this.mesh.visible = v > 0.02;
    this.glow.value = v;
  }
}
