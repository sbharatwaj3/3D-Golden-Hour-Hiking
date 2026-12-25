import * as THREE from 'three';
import type { World } from '../world/world';
import type { WorldPool } from '../workers/pool';
import type { Develop } from '../camera/rig';
import type { Season } from '../sky/season';
import { AnimalRenderer } from './animals';
import { FoliageRenderer } from './foliage';
import { LightningBolt, Precipitation } from './particles';
import { Pipeline, type FocusSettings } from './pipeline';
import { PropRenderer } from './props';
import { SkyRenderer, type SkyInput } from './skyDome';
import { TerrainRenderer } from './terrain';
import { makeHeightTexture, makeNoiseTexture } from './textures';
import { shared } from './uniforms';
import { WaterRenderer } from './water';

export type Quality = 'low' | 'medium' | 'high';
interface QualityLevel {
  scale: number;
  samples: number;
  shadow: number;
  bigRange: number;
  smallRange: number;
  density: number;
  march: number;
  reflect: number;
  detail: number;
}
export const QUALITY: Record<Quality, QualityLevel> = {
  low: { scale: 0.7, samples: 0, shadow: 1024, bigRange: 520, smallRange: 46, density: 0.55, march: 7, reflect: 12, detail: 1.0 },
  medium: { scale: 1, samples: 0, shadow: 2048, bigRange: 850, smallRange: 68, density: 0.85, march: 12, reflect: 20, detail: 1.25 },
  high: { scale: 1, samples: 4, shadow: 2048, bigRange: 1150, smallRange: 92, density: 1, march: 18, reflect: 32, detail: 1.5 },
};

export interface FrameState extends SkyInput {
  season: Season;
  /** 0 rain to 1 snow at the camera. */
  snowing: number;
  rainbow: number;
  wetness: number;
  freshSnow: number;
}

export interface CaptureOptions {
  width: number;
  height: number;
  frames: number;
  develop: Develop;
  focus: FocusSettings;
  /** Moves the world to the given sub-frame. */
  step(i: number): void;
  /** Lets the page breathe between sub-frames. */
  pause(): Promise<void>;
  progress?(f: number): void;
}
/** RGBA picture, top row first. */
export interface Picture {
  width: number;
  height: number;
  data: Uint8Array<ArrayBuffer>;
}

/** WebGL reads from the bottom row up; pictures are stored from the top down. */
export function flipRows(src: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(src.length);
  const row = width * 4;
  for (let y = 0; y < height; y++) out.set(src.subarray((height - 1 - y) * row, (height - y) * row), y * row);
  return out;
}

/** Owns the three.js scenes for one world and draws them through the pipeline. */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(65, 1, 0.3, 12000);
  readonly pipeline: Pipeline;
  readonly sky = new SkyRenderer();
  readonly land = new THREE.Scene();
  private readonly waterScene = new THREE.Scene();
  private readonly overlay = new THREE.Scene();
  readonly bolt: LightningBolt;
  readonly animals = new AnimalRenderer();
  private readonly rain: Precipitation;
  terrain: TerrainRenderer | null = null;
  foliage: FoliageRenderer | null = null;
  water: WaterRenderer | null = null;
  props: PropRenderer | null = null;
  private quality: QualityLevel = QUALITY.medium;
  private readonly meter = new THREE.WebGLRenderTarget(24, 16, { type: THREE.FloatType, depthBuffer: false });
  private readonly small = new THREE.WebGLRenderTarget(96, 64, { depthBuffer: false });
  private readonly spot = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false });
  private shadowAzimuth = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  /** Distance the detailed shadow map is centred at; long lenses push it out. */
  shadowFocus = 45;
  shadowRadius = 95;
  width = 1;
  height = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    // The pipeline layers several scenes into one buffer, so it clears by hand.
    this.renderer.autoClear = false;
    this.pipeline = new Pipeline(this.renderer);
    this.bolt = new LightningBolt(this.pipeline.inputs);
    this.rain = new Precipitation(this.pipeline.inputs);
    shared.uNoiseTex.value = makeNoiseTexture();
    this.land.add(this.animals.group, this.sky.dome, this.sky.key, this.sky.key.target, this.sky.fill);
    this.overlay.add(this.bolt.mesh, this.rain.mesh);
    const s = this.sky.key.shadow;
    s.camera.near = 1;
    s.camera.far = 900;
    s.bias = -0.0006;
    s.normalBias = 0.06;
    s.radius = 1.6;
  }

  setQuality(q: Quality): void {
    this.quality = QUALITY[q];
    const s = this.sky.key.shadow;
    s.mapSize.set(this.quality.shadow, this.quality.shadow);
    s.map?.dispose();
    s.map = null;
    if (this.terrain) this.terrain.detail = this.quality.detail;
    if (this.foliage) {
      this.foliage.bigRange = this.quality.bigRange;
      this.foliage.smallRange = this.quality.smallRange;
      this.foliage.density = this.quality.density;
      this.foliage.refresh();
    }
    this.resize(this.width, this.height);
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false);
    this.fitPipeline();
  }

  /** Share of full resolution to draw at, set by the frame pacer. */
  private pace = 1;
  setPace(scale: number): void {
    this.pace = scale;
    this.fitPipeline();
  }
  private fitPipeline(): void {
    const k = this.quality.scale * this.pace;
    this.pipeline.setSize(this.width * k, this.height * k, this.quality.samples);
  }

  openWorld(world: World, pool: WorldPool): void {
    this.closeWorld();
    shared.uHeightTex.value = makeHeightTexture(world.data);
    this.terrain = new TerrainRenderer(pool);
    this.foliage = new FoliageRenderer(pool);
    this.props = new PropRenderer(world);
    this.water = new WaterRenderer(world.data, this.pipeline.inputs);
    this.land.add(this.terrain.group, this.foliage.group, this.props.group);
    this.waterScene.add(this.water.group);
    this.shadowAzimuth.set(9, 9, 9);
    this.terrain.detail = this.quality.detail;
    this.foliage.bigRange = this.quality.bigRange;
    this.foliage.smallRange = this.quality.smallRange;
    this.foliage.density = this.quality.density;
  }

  closeWorld(): void {
    for (const p of [this.terrain, this.foliage, this.water, this.props]) {
      if (!p) continue;
      p.group.removeFromParent();
      p.dispose();
    }
    shared.uHeightTex.value?.dispose();
    this.terrain = this.foliage = this.water = this.props = null;
  }

  get worldReady(): boolean {
    return !!this.terrain?.ready && !!this.foliage?.ready;
  }

  /** Moves streaming, light and weather to the current camera and moment. */
  prepare(state: FrameState): void {
    this.sky.update(state);
    shared.uSnowLine.value = state.season.snowLine;
    shared.uAutumn.value = state.season.autumn;
    shared.uBare.value = state.season.bare;
    shared.uBloom.value = state.season.bloom;
    shared.uWetness.value = state.wetness;
    shared.uFreshSnow.value = state.freshSnow;
    this.rain.set(state.weather.rain, state.snowing);
    const p = this.pipeline;
    p.fog.set(state.weather.fog ** 1.5 * 0.0125, 18 + 40 * state.weather.fog, state.weather.haze, state.weather.rain * 0.9);
    shared.uFogDensity.value = p.fog.x;
    p.rainbow = state.rainbow;
    p.reflectionSteps = this.quality.reflect;
    p.marchSteps = this.quality.march;
    if (this.shadowAzimuth.distanceTo(shared.uKeyDir.value) > 0.004) {
      this.shadowAzimuth.copy(shared.uKeyDir.value);
      p.updateShadowField();
    }
    this.aim();
  }

  /** Updates what follows the camera: streaming, culling and the shadow map frame. */
  aim(): void {
    const c = this.camera;
    c.updateMatrixWorld();
    this.terrain?.update(c.position.x, c.position.z);
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
    this.foliage?.update(c.position.x, c.position.z, this.frustum);
    this.water?.setCamera(c, this.pipeline.reflectionSteps);

    const s = this.sky.key.shadow;
    const r = this.shadowRadius;
    s.camera.left = s.camera.bottom = -r;
    s.camera.right = s.camera.top = r;
    s.camera.updateProjectionMatrix();
    const dir = shared.uKeyDir.value;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion);
    const centre = fwd.multiplyScalar(this.shadowFocus).add(c.position);
    // Move in whole texels so shadow edges do not crawl while walking.
    const texel = (2 * r) / s.mapSize.x;
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const up = dir.clone().cross(right);
    const a = Math.round(centre.dot(right) / texel) * texel;
    const b = Math.round(centre.dot(up) / texel) * texel;
    const d = centre.dot(dir);
    this.sky.key.target.position.copy(right).multiplyScalar(a).addScaledVector(up, b).addScaledVector(dir, d);
    this.sky.key.position.copy(this.sky.key.target.position).addScaledVector(dir, 450);
    this.sky.key.target.updateMatrixWorld();
  }

  draw(focus: FocusSettings): void {
    this.pipeline.renderScene(this.land, this.waterScene, this.overlay, this.camera, focus);
  }

  present(d: Develop, zebra = false): void {
    this.pipeline.finish(d, null, { zebra });
  }

  /** Average and centre-weighted scene luminance (cd/m2), read back without stalling the frame. */
  async readMeter(): Promise<number | null> {
    this.pipeline.shrinkLight(this.meter);
    const buf = new Float32Array(24 * 16 * 4);
    const pre = shared.uPre.value;
    await this.renderer.readRenderTargetPixelsAsync(this.meter, 0, 0, 24, 16, buf);
    let sum = 0;
    let weight = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 24; x++) {
        const o = (y * 24 + x) * 4;
        const l = 0.2126 * buf[o]! + 0.7152 * buf[o + 1]! + 0.0722 * buf[o + 2]!;
        const w = Math.exp(-(((x - 11.5) / 9) ** 2 + ((y - 7) / 6) ** 2));
        sum += Math.log(Math.max(l, 1e-6)) * w;
        weight += w;
      }
    }
    const v = Math.exp(sum / weight) / pre;
    return Number.isFinite(v) ? v : null;
  }

  /** Distance in metres at a point of the frame, 0 to 1 from the top left. */
  async readFocus(x: number, y: number): Promise<number> {
    this.pipeline.measureFocus(x, 1 - y, this.spot);
    const buf = new Float32Array(4);
    await this.renderer.readRenderTargetPixelsAsync(this.spot, 0, 0, 1, 1, buf);
    return Math.min(buf[0]!, 5000);
  }

  /**
   * Exposes and develops one photo at full size. The shutter really stays open: many moments are drawn
   * and averaged, so water turns to silk, stars trail and passing animals smear by themselves.
   */
  async capture(o: CaptureOptions): Promise<Picture> {
    const p = this.pipeline;
    const { width: w0, height: h0 } = p.size;
    const s0 = p.samples;
    p.setSize(o.width, o.height, 0);
    const base = this.camera.projectionMatrix.clone();
    try {
      for (let i = 0; i < o.frames; i++) {
        o.step(i);
        // Nudge each exposure by part of a pixel, which also smooths edges.
        const jx = ((i * 0.7548776662) % 1) - 0.5;
        const jy = ((i * 0.5698402909) % 1) - 0.5;
        this.camera.projectionMatrix.copy(base);
        this.camera.projectionMatrix.elements[8]! += (2 * jx) / o.width;
        this.camera.projectionMatrix.elements[9]! += (2 * jy) / o.height;
        this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
        this.aim();
        this.draw(o.focus);
        p.accumulate(1 / o.frames, i === 0);
        o.progress?.((i + 1) / o.frames);
        await o.pause();
      }
      const t = new THREE.WebGLRenderTarget(o.width, o.height, { depthBuffer: false });
      p.finish(o.develop, t, { accumulated: true, fxaa: o.frames < 4 });
      const raw = new Uint8Array(o.width * o.height * 4);
      this.renderer.readRenderTargetPixels(t, 0, 0, o.width, o.height, raw);
      t.dispose();
      this.renderer.setRenderTarget(null);
      return { width: o.width, height: o.height, data: flipRows(raw, o.width, o.height) };
    } finally {
      this.camera.projectionMatrix.copy(base);
      this.camera.projectionMatrixInverse.copy(base).invert();
      p.setSize(w0, h0, s0);
    }
  }

  /** Small copy of the finished picture for the live histogram. */
  async readPicture(): Promise<Uint8Array> {
    this.pipeline.shrinkPicture(this.small);
    const buf = new Uint8Array(96 * 64 * 4);
    await this.renderer.readRenderTargetPixelsAsync(this.small, 0, 0, 96, 64, buf);
    return buf;
  }

  /** Draws the scoring buffer: what every pixel shows and how far away it is. */
  renderMask(width: number, height: number): Uint8Array<ArrayBuffer> {
    const t = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
    const r = this.renderer;
    shared.uMask.value = 1;
    const shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    const res = this.pipeline.inputs.uResolution.value.clone();
    this.pipeline.inputs.uResolution.value.set(width, height);
    r.setRenderTarget(t);
    r.clear();
    r.render(this.land, this.camera);
    r.render(this.waterScene, this.camera);
    shared.uMask.value = 0;
    r.shadowMap.autoUpdate = shadows;
    this.pipeline.inputs.uResolution.value.copy(res);
    const buf = new Uint8Array(width * height * 4);
    r.readRenderTargetPixels(t, 0, 0, width, height, buf);
    r.setRenderTarget(null);
    t.dispose();
    return flipRows(buf, width, height);
  }
}
