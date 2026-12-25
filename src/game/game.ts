import * as THREE from 'three';
import { Ambience } from '../audio/ambience';
import { autoWhiteBalance, stockById } from '../camera/film';
import { evFromLuminance, histogram, whiteBalanceGains, METERED_LEVEL, type Histogram } from '../camera/exposure';
import { LENSES, verticalFov } from '../camera/lenses';
import { CameraRig, type Develop } from '../camera/rig';
import { DIGITAL } from '../camera/film';
import { Engine, type FrameState, type Picture } from '../render/engine';
import type { FocusSettings } from '../render/pipeline';
import { shared } from '../render/uniforms';
import type { AnimalInShot, ShotFacts } from '../scoring/facts';
import { feedback } from '../scoring/editor';
import { scorePhoto } from '../scoring/score';
import { dayOfYear, dayIndex, formatHour, hourOfDay, weekIndex } from '../sky/clock';
import { airTemperature, seasonAt, type Season } from '../sky/season';
import { lightPhase, moonPhase, moonPosition, sunPosition, toVector, type SkyPosition } from '../sky/sun';
import { auroraStrength, rainbowStrength, WeatherTimeline, type WeatherParams } from '../sky/weather';
import type { Input } from '../ui/input';
import { BIOMES } from '../world/biomes';
import { clamp, clamp01, DEG, lerp, mod, smoothstep } from '../world/math';
import { hashInts, makeRng, type Rng } from '../world/rng';
import { EDGE_MARGIN, HALF, type Poi } from '../world/types';
import { World } from '../world/world';
import type { WorldPool } from '../workers/pool';
import { titleFor, type PhotoRecord, type Pose } from './album';
import { contestFor, judgeEntry, type Contest, type Judging } from './contest';
import { dailyFor, isoDate, type Daily } from './daily';
import { encodePhoto } from './encode';
import { magazineById, offerFor } from './magazines';
import { eyeHeight, newPlayer, updatePlayer, type Ground, type PlayerState } from './player';
import { renownFor } from './progression';
import { checkQuests, type Quest } from './quests';
import type { SaveGame, TentCamp } from './save';
import { PACES, type Settings } from './settings';
import { buy, climbLimit, droneBattery, earn } from './shop';
import { storage } from './storage';
import { inMotion, playerNoise, type Surroundings } from './wildlife/animal';
import { Herd } from './wildlife/herd';

/** Photo frame shape: 36 x 24 mm. */
export const FRAME_ASPECT = 1.5;

export interface Camp {
  id: string;
  name: string;
  x: number;
  z: number;
  tent: boolean;
}

/** What the screens need to hear about. The UI implements this. */
export interface GameEvents {
  toast(text: string, kind?: 'plain' | 'good' | 'place'): void;
  photoReady(p: PhotoRecord, quests: Quest[], daily: Daily | null): void;
  contestJudged(c: Contest, j: Judging, p: PhotoRecord): void;
  developing(f: number | null): void;
  countdown(seconds: number | null): void;
  loading(text: string | null, f?: number): void;
}

/** Numbers about the light and air, worked out once per frame. */
export interface Conditions {
  hour: number;
  day: number;
  sun: SkyPosition;
  moon: SkyPosition;
  moonPhase: number;
  weather: WeatherParams;
  season: Season;
  rainbow: number;
  aurora: number;
  temperature: number;
  snowing: number;
}

export interface DroneState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  battery: number;
}

const lowPass = (dt: number, seconds: number): number => 1 - Math.exp(-dt / seconds);

/** One running save: the player in a world, the camera in their hands and everything that reacts to them. */
export class Game {
  world!: World;
  player: PlayerState = newPlayer(0, 0, 0);
  rig: CameraRig;
  herd!: Herd;
  readonly timeline: WeatherTimeline;
  photos: PhotoRecord[] = [];
  now!: Conditions;
  /** Camera at the eye, with viewfinder overlays. */
  cameraUp = false;
  raise = 0;
  /** Extra camera tilt in degrees. */
  roll = 0;
  drone: DroneState | null = null;
  droneCharge: number;
  busy = false;
  /** Paused while a menu is open. */
  paused = false;
  hist: Histogram | null = null;
  /** Frame rectangle on the screen, in CSS pixels. */
  frame = { x: 0, y: 0, width: 1, height: 1 };
  replay: { pose: Pose; focal: number; back: { hours: number; x: number; z: number; yaw: number; pitch: number } } | null = null;
  /** Camp fire the player is near enough to use. */
  nearCamp: Camp | null = null;
  nearPoi: Poi | null = null;
  noise = 0;
  steadiness = 1;
  /** Set by the tutorial, read by it alone. */
  readonly did = new Set<string>();
  private eyeLuminance = 1000;
  private meterLuminance = 1000;
  private tick = 0;
  private reading = false;
  private shake = 0;
  private flash = 0;
  private flashShown = 0;
  private boltSeen = 0;
  private readonly boltAt = new THREE.Vector3();
  private autosaveIn = 45;
  private lastStride = 0;
  private wet = 0;
  private freshSnow = 0;
  private exhausted = false;
  private readonly rng: Rng;

  constructor(readonly save: SaveGame, readonly slot: number, readonly engine: Engine, readonly input: Input, readonly sound: Ambience, public settings: Settings, private readonly events: GameEvents) {
    this.rig = new CameraRig(save.camera);
    this.timeline = new WeatherTimeline(hashInts(save.seed, 5150));
    this.rng = makeRng(hashInts(save.seed, Math.floor(save.hours * 100)));
    this.droneCharge = droneBattery(save.purse.gear);
    this.now = this.conditions(save.hours);
  }

  /** Generates the world and waits until the land around the player is drawn. */
  async open(pool: WorldPool): Promise<void> {
    const data = await pool.openWorld(this.save.seed, (stage, f) => this.events.loading(stage, f * 0.8));
    this.world = new World(data);
    this.engine.openWorld(this.world, pool);
    this.photos = (await storage.photos(this.slot)).sort((a, b) => a.takenAt - b.takenAt);
    const start = data.pois.find((p) => p.id === data.startCamp)!;
    const s = this.save;
    if (!Number.isFinite(s.player.x) || !Number.isFinite(s.player.z)) {
      s.player.x = start.x + 3.5;
      s.player.z = start.z + 4.5;
      s.player.yaw = this.openView(s.player.x, s.player.z);
    }
    this.player = newPlayer(s.player.x, this.world.height(s.player.x, s.player.z), s.player.z, s.player.yaw);
    this.player.pitch = s.player.pitch;
    this.player.stamina = s.stamina;
    const w = this.world;
    this.herd = new Herd(hashInts(s.seed, 99, Math.floor(s.hours)), { biome: (x, z) => w.biome(x, z), height: (x, z) => w.height(x, z), water: (x, z) => w.waterLevel(x, z), slope: (x, z) => w.slope(x, z), limit: HALF - EDGE_MARGIN });
    await this.settle();
    this.events.loading(null);
  }

  /** The heading with the longest view, so a hike starts with something to look at. */
  private openView(x: number, z: number): number {
    let best = 0;
    let far = -1;
    for (let i = 0; i < 16; i++) {
      const yaw = (i / 16) * Math.PI * 2;
      let score = 0;
      const y0 = this.world.height(x, z) + 1.7;
      for (let d = 20; d < 1200; d *= 1.35) {
        const h = this.world.height(x - Math.sin(yaw) * d, z - Math.cos(yaw) * d);
        score += h > y0 + d * 0.02 ? 0.35 : 1;
        if (h > 250) score += 0.7;
      }
      if (score > far) {
        far = score;
        best = yaw;
      }
    }
    return best;
  }

  /** Streams the surroundings behind a loading screen. */
  private async settle(): Promise<void> {
    this.settling = true;
    this.aimCamera();
    const until = performance.now() + 25_000;
    for (;;) {
      this.engine.prepare(this.frameState(this.save.hours));
      if (this.engine.worldReady || performance.now() > until) break;
      this.events.loading('Drawing the land', 0.85 + 0.15 * (1 - (until - performance.now()) / 25_000));
      await new Promise((r) => setTimeout(r, 40));
    }
    // Draw once unseen, so eyes and light meter are right from the first visible frame.
    this.engine.draw({ aperture: 0, focalMm: 35, distance: 10, taps: 0 });
    this.engine.present(this.eye());
    this.eyeLuminance = this.meterLuminance = (await this.engine.readMeter()) ?? this.engine.sky.luminance;
    this.settling = false;
  }
  /** True behind a loading screen, when nothing needs drawing. */
  settling = false;

  // ---- time, light and weather ----

  conditions(hours: number): Conditions {
    const s = this.save;
    const hour = hourOfDay(hours);
    const day = dayIndex(hours);
    const doy = dayOfYear(hours, s.startDay);
    const sun = sunPosition(s.latitude, doy, hour);
    const weather = this.timeline.paramsAt(hours);
    const season = seasonAt(doy, s.latitude);
    const climate = this.world ? this.world.climate(this.player.x, this.player.z) : { temperature: 12, height: 0 };
    const temperature = airTemperature(climate.temperature, season, sun.elevation, weather.cloud);
    return {
      hour, day, sun, weather, season, temperature,
      moon: moonPosition(s.latitude, doy, hour, day),
      moonPhase: moonPhase(hours / 24),
      rainbow: rainbowStrength(this.timeline.dampAir(hours), weather.cloud, sun.elevation),
      aurora: auroraStrength(s.seed, day - (hour < 12 ? 1 : 0), sun.elevation, weather.cloud, 13 + season.warmth, s.latitude),
      snowing: smoothstep(1.5, -1, temperature),
    };
  }

  private frameState(hours: number): FrameState {
    this.now = this.conditions(hours);
    const n = this.now;
    return { sun: n.sun, moon: n.moon, phase: n.moonPhase, latitude: this.save.latitude, hours, weather: n.weather, aurora: n.aurora, season: n.season, snowing: n.snowing, rainbow: n.rainbow, wetness: this.wet, freshSnow: this.freshSnow };
  }

  get clock(): string {
    return formatHour(this.now.hour);
  }

  private lightning(dt: number): void {
    const rate = this.now.weather.lightning / 60;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 3.2);
    if (rate > 0 && this.rng() < rate * dt) {
      // Most strikes fall roughly where the player is looking; that is where the story is.
      const angle = this.viewYaw + (this.rng() - 0.5) * (this.rng() < 0.6 ? 1.3 : 6);
      const d = 420 + this.rng() * 1500;
      const e = this.engine;
      const c = e.camera.position;
      this.boltAt.set(c.x - Math.sin(angle) * d, 0, c.z - Math.cos(angle) * d);
      this.boltAt.y = Math.max(0, this.world.height(this.boltAt.x, this.boltAt.z));
      e.bolt.strike(this.boltAt.x, this.boltAt.z, this.boltAt.y, c, this.rng);
      this.flash = 1;
      this.sound.thunder(d);
    }
    // Real strikes flicker.
    this.flashShown = this.flash * (0.65 + 0.35 * Math.sin(this.flash * 40));
    this.engine.bolt.setBrightness(this.flash > 0.35 ? this.flashShown : 0);
    this.engine.sky.setFlash(this.flashShown);
  }

  // ---- the frame loop ----

  private get viewYaw(): number {
    return this.drone ? this.drone.yaw : this.player.yaw;
  }

  update(dt: number): void {
    if (this.busy) return;
    const { input, save } = this;
    input.cameraUp = this.cameraUp || !!this.drone;
    if (!this.paused) {
      save.playSeconds += dt;
      if (!this.replay) {
        save.hours += (dt * this.settings.pace) / 60;
        this.look(dt);
        if (this.drone) this.flyDrone(dt);
        else this.walk(dt);
        this.cameraControls(dt);
        this.places();
        this.autosaveIn -= dt;
        if (this.autosaveIn < 0) void this.store();
      } else this.look(dt);
      shared.uTime.value += dt;
      this.updateHerd(dt);
      this.lightning(dt);
      const w = this.now.weather;
      this.wet = lerp(this.wet, w.rain * (1 - this.now.snowing), lowPass(dt, w.rain > this.wet ? 12 : 60));
      this.freshSnow = lerp(this.freshSnow, w.rain * this.now.snowing, lowPass(dt, w.rain * this.now.snowing > this.freshSnow ? 40 : 90));
    }
    this.raise = lerp(this.raise, this.cameraUp || this.drone ? 1 : 0, lowPass(dt, 0.09));
    this.aimCamera(dt);
    const e = this.engine;
    const camp = this.fire();
    shared.uCampLight.value.set(camp?.x ?? 0, (camp?.y ?? -999) + 0.7, camp?.z ?? 0, camp ? Math.min(40, 0.004 + 150 * e.sky.luminance) * (1 + 0.16 * Math.sin(shared.uTime.value * 9) * Math.sin(shared.uTime.value * 5.3)) : 0);
    e.props?.setFlame(camp);
    e.animals.update(this.herd.animals);
    e.prepare(this.frameState(save.hours));
    e.renderer.info.reset();
    e.draw(this.focusSettings(26));
    const viewing = this.cameraUp || !!this.drone;
    e.present(viewing ? this.rig.develop() : this.eye(), viewing && this.rig.state.zebra);
    this.soundscape(dt);
    void this.readBack(dt);
  }

  /** The unaided eye: adapts slowly, and lets night be dark without hiding the path. */
  private eye(): Develop {
    const l = Math.max(this.eyeLuminance, 0.00025);
    const night = l < 3 ? (l / 3) ** 0.09 : 1;
    return { ...DIGITAL, exposure: (METERED_LEVEL * 0.94 * night * (1 - 0.26 * smoothstep(0.7, 1, this.now.weather.cloud))) / l, whiteBalance: whiteBalanceGains(lerp(5500, this.rig.autoKelvin, 0.6)), noise: 0, vignette: 0.12, latitude: 1.1, saturation: DIGITAL.saturation * (l < 1 ? lerp(0.72, 1, clamp01(Math.log10(l * 1000) / 3)) : 1) };
  }

  private focusSettings(taps: number): FocusSettings {
    const s = this.rig.state;
    const on = this.cameraUp || !!this.drone;
    return { aperture: on ? s.focal / s.aperture : 0, focalMm: s.focal, distance: Math.max(0.3, s.focus), taps };
  }

  /** Light meter, histogram and autofocus read small copies of the last frame, a few times a second. */
  private async readBack(dt: number): Promise<void> {
    this.eyeLuminance *= (this.meterLuminance / this.eyeLuminance) ** lowPass(dt, this.meterLuminance > this.eyeLuminance ? 0.35 : 0.8);
    this.rig.autoKelvin = autoWhiteBalance(this.now.sun.elevation, this.now.weather.cloud);
    if (this.cameraUp || this.drone) {
      this.rig.meter(evFromLuminance(this.meterLuminance));
    }
    if (this.reading || this.tick++ % 5) return;
    this.reading = true;
    try {
      const e = this.engine;
      const l = await e.readMeter();
      if (l) this.meterLuminance = l;
      if (this.busy) return;
      if (this.cameraUp || this.drone) {
        const s = this.rig.state;
        if (s.autofocus) {
          const target = await e.readFocus(...this.frameToScreen(s.point[0], s.point[1]));
          s.focus = Math.max(this.rig.lens.close, lerp(s.focus, target, Math.abs(target - s.focus) < 0.3 ? 1 : 0.55));
        }
        if (this.busy) return;
        if (s.histogram) this.hist = histogram(await e.readPicture(), 64);
      }
    } finally {
      this.reading = false;
    }
  }

  frameToScreen(x: number, y: number): [number, number] {
    const f = this.frame;
    return [(f.x + x * f.width) / this.engine.width, (f.y + y * f.height) / this.engine.height];
  }

  private look(dt: number): void {
    const { input, settings, rig } = this;
    if (!input.lookX && !input.lookY) return;
    this.did.add('look');
    if (this.cameraUp && input.down('point')) {
      const p = rig.state.point;
      p[0] = clamp(p[0] + input.lookX / this.frame.width, 0.05, 0.95);
      p[1] = clamp(p[1] + input.lookY / this.frame.height, 0.05, 0.95);
      return;
    }
    // Longer lenses turn more slowly, so framing stays precise.
    const zoom = this.cameraUp || this.drone ? Math.min(1, verticalFov(rig.state.focal) / 50) : 1;
    const k = 0.0021 * settings.look * zoom;
    const up = settings.invertY ? -1 : 1;
    const t = this.drone ?? this.player;
    t.yaw = mod(t.yaw - input.lookX * k, Math.PI * 2);
    t.pitch = clamp(t.pitch - input.lookY * k * up, -1.55, 1.5);
    if (this.cameraUp && !rig.state.tripod) this.shake = Math.min(1, this.shake + dt * 0.6);
  }

  private ground(): Ground {
    const w = this.world;
    const gear = this.save.purse.gear;
    return {
      height: (x, z, from) => {
        const g = w.height(x, z);
        const deck = w.deck(x, z);
        return deck !== null && from > deck - 0.9 ? Math.max(g, deck) : g;
      },
      water: (x, z) => {
        const deck = w.deck(x, z);
        return deck !== null && this.player.y > deck - 0.9 ? null : w.waterLevel(x, z);
      },
      solids: (x, z) => this.engine.foliage?.solids(x, z) ?? [],
      climb: climbLimit(gear),
      limit: HALF - EDGE_MARGIN,
      load: gear.includes('pack') ? 0.5 : 1,
    };
  }

  private walk(dt: number): void {
    const { input, player } = this;
    const planted = this.cameraUp && this.rig.state.tripod;
    const x = planted ? 0 : (input.down('right') ? 1 : 0) - (input.down('left') ? 1 : 0) + input.stickX;
    const y = planted ? 0 : (input.down('forward') ? 1 : 0) - (input.down('back') ? 1 : 0) - input.stickY;
    const calm = this.cameraUp;
    const crouch = input.down('crouch');
    const x0 = player.x;
    const z0 = player.z;
    updatePlayer(player, { forward: clamp(y, -1, 1), side: clamp(x, -1, 1), sprint: input.down('sprint') && !calm, crouch: crouch || calm, jump: input.take('jump') && !calm }, this.ground(), dt);
    if (calm && !crouch) player.crouch = Math.min(player.crouch, 0.02);
    const moved = Math.hypot(player.x - x0, player.z - z0);
    this.save.walked += moved;
    if (moved > 0) this.did.add('walk');
    if (crouch) this.did.add('crouch');
    if (player.stamina < 3 && !this.exhausted) {
      this.exhausted = true;
      this.events.toast('Out of breath. Stand still for a moment.');
    } else if (player.stamina > 35) this.exhausted = false;
    const trail = this.world.trails.distance(player.x, player.z) < 1.4;
    this.noise = playerNoise(player.speed, crouch || calm, input.down('sprint') && player.speed > 3, trail);
    // Hands steady themselves when standing still, more so when crouched.
    const calmness = clamp01((player.stamina / 60) * (player.speed < 0.2 ? 1 : 0.45)) * (crouch ? 1 : 0.86);
    this.steadiness = lerp(this.steadiness, calmness, lowPass(dt, 0.6));
    this.shake = Math.max(0, this.shake - dt * 0.8);
    if (player.stride - this.lastStride > (player.speed > 3.4 ? 1.5 : 0.95) && player.grounded) {
      this.lastStride = player.stride;
      const water = this.world.waterLevel(player.x, player.z);
      const deck = this.world.deck(player.x, player.z);
      const kind = deck !== null && player.y >= deck - 0.2 ? 'wood' : water !== null && water > player.y + 0.05 ? 'water' : player.y > this.now.season.snowLine || this.freshSnow > 0.3 ? 'snow' : trail || this.world.slope(player.x, player.z) > 0.6 ? 'stone' : 'grass';
      this.sound.footstep(kind, (crouch ? 0.35 : player.speed > 3.4 ? 1.1 : 0.7) * (0.85 + this.rng() * 0.3));
    }
  }

  // ---- drone ----

  toggleDrone(): void {
    if (this.drone) {
      this.droneCharge = this.drone.battery;
      this.drone = null;
      this.sound.setDrone(false);
      this.events.toast('Drone landed.');
      return;
    }
    if (!this.save.purse.gear.includes('drone')) {
      this.events.toast('You do not own a drone. The shop has one.');
      return;
    }
    if (this.droneCharge < 5) {
      this.events.toast('The drone battery is flat. Sleep at a camp to charge it.');
      return;
    }
    if (this.now.weather.rain > 0.3 || this.now.weather.wind > 0.85) {
      this.events.toast('Too much weather for the drone.');
      return;
    }
    const p = this.player;
    this.cameraUp = false;
    this.drone = { x: p.x, y: p.y + 14, z: p.z, yaw: p.yaw, pitch: -Math.PI / 2 + 0.02, battery: this.droneCharge };
  }

  private flyDrone(dt: number): void {
    const d = this.drone!;
    const { input } = this;
    const f = (input.down('forward') ? 1 : 0) - (input.down('back') ? 1 : 0) - input.stickY;
    const s = (input.down('right') ? 1 : 0) - (input.down('left') ? 1 : 0) + input.stickX;
    const v = (input.down('jump') ? 1 : 0) - (input.down('crouch') ? 1 : 0);
    const speed = input.down('sprint') ? 13 : 7;
    d.x += (-Math.sin(d.yaw) * f + Math.cos(d.yaw) * s) * speed * dt;
    d.z += (-Math.cos(d.yaw) * f - Math.sin(d.yaw) * s) * speed * dt;
    d.y += v * 5 * dt;
    const range = Math.hypot(d.x - this.player.x, d.z - this.player.z);
    if (range > 230) {
      d.x = this.player.x + ((d.x - this.player.x) / range) * 230;
      d.z = this.player.z + ((d.z - this.player.z) / range) * 230;
    }
    const floor = Math.max(0, this.world.height(d.x, d.z));
    d.y = clamp(d.y, floor + 4, Math.max(floor + 4, this.player.y + 110));
    d.battery -= dt;
    this.noise = 0.9;
    this.steadiness = 1;
    this.sound.setDrone(true, Math.abs(f) + Math.abs(s) + Math.abs(v));
    if (d.battery <= 0) {
      d.battery = 0;
      this.toggleDrone();
      this.events.toast('Battery empty. The drone came home by itself.');
    }
  }

  // ---- camera handling ----

  toggleCamera(): void {
    if (this.drone) return;
    this.cameraUp = !this.cameraUp;
    this.did.add(this.cameraUp ? 'camera' : 'lower');
    this.sound.tick();
    // Nobody lifts a camera perfectly straight.
    if (this.cameraUp) this.rig.meter(evFromLuminance(this.meterLuminance));
    if (this.cameraUp) this.roll = this.rig.state.tripod ? 0 : (this.rng() - 0.5) * 7;
  }

  private cameraControls(dt: number): void {
    const { input, rig } = this;
    if (input.take('camera')) this.toggleCamera();
    if (input.take('drone')) this.toggleDrone();
    if (!this.cameraUp && !this.drone) return;
    const s = rig.state;
    if (input.wheel) {
      rig.zoom(0.94 ** input.wheel);
      this.did.add('zoom');
    }
    const dial = (a: 'apertureClose' | 'apertureOpen' | 'shutterFast' | 'shutterSlow' | 'isoUp' | 'isoDown' | 'brighter' | 'darker' | 'warmer' | 'cooler' | 'focusFar' | 'focusNear', f: () => void): void => {
      if (!input.take(a)) return;
      f();
      this.did.add('dial');
      this.sound.tick();
    };
    dial('apertureClose', () => rig.stepAperture(1));
    dial('apertureOpen', () => rig.stepAperture(-1));
    dial('shutterFast', () => rig.stepShutter(-1));
    dial('shutterSlow', () => rig.stepShutter(1));
    dial('isoUp', () => rig.stepIso(1));
    dial('isoDown', () => rig.stepIso(-1));
    dial('brighter', () => rig.stepCompensation(1));
    dial('darker', () => rig.stepCompensation(-1));
    dial('warmer', () => rig.stepWhiteBalance(1));
    dial('cooler', () => rig.stepWhiteBalance(-1));
    const focus = (k: number): void => {
      s.autofocus = false;
      s.focus = clamp(s.focus * k, rig.lens.close, 5000);
    };
    dial('focusFar', () => focus(1.12));
    dial('focusNear', () => focus(1 / 1.12));
    if (input.take('autofocus')) s.autofocus = !s.autofocus;
    if (input.take('mode')) rig.cycleMode();
    if (input.take('timer')) rig.cycleTimer();
    if (input.take('overlays')) this.cycleOverlays();
    if (input.take('lens')) this.nextLens();
    if (input.take('film')) this.nextFilm();
    if (input.take('tripod')) this.toggleTripod();
    if (!this.drone) {
      const turn = (input.down('rollRight') ? 1 : 0) - (input.down('rollLeft') ? 1 : 0);
      if (turn) {
        this.roll = clamp(this.roll + turn * dt * 5, -90, 90);
        this.did.add('level');
      }
    } else this.roll = 0;
    if (input.click || input.take('shoot')) void this.shoot();
  }

  private cycleOverlays(): void {
    const s = this.rig.state;
    // Thirds, level, histogram, clipping stripes: all, then fewer, then none.
    const n = (s.thirds ? 1 : 0) + (s.level ? 1 : 0) + (s.histogram ? 1 : 0) + (s.zebra ? 1 : 0);
    const next = n === 4 ? 0 : n === 0 ? 1 : n + 1;
    s.level = next >= 1;
    s.thirds = next >= 2;
    s.histogram = next >= 3;
    s.zebra = next >= 4;
  }

  nextLens(): void {
    const own = LENSES.filter((l) => this.save.purse.lenses.includes(l.id));
    const i = own.findIndex((l) => l.id === this.rig.state.lens);
    this.rig.setLens(own[(i + 1) % own.length]!.id);
    this.events.toast(this.rig.lens.name);
  }

  /** Digital, then each film the player carries. A started roll stays in the camera until it is swapped. */
  nextFilm(): void {
    const s = this.rig.state;
    const film = this.save.purse.film;
    if (s.medium === 'digital' && s.roll && this.framesIn(s.roll.used) > 0) {
      s.medium = 'film';
      s.iso = stockById(s.roll.stock).iso;
      this.events.toast(`${stockById(s.roll.stock).name}, ${this.framesIn(s.roll.used)} frames left`);
      return;
    }
    if (s.medium === 'film' && s.roll && this.framesIn(s.roll.used) > 0) {
      s.medium = 'digital';
      this.events.toast('Digital');
      return;
    }
    const id = Object.keys(film).find((k) => (film[k] ?? 0) > 0);
    if (id) this.loadFilm(id);
    else {
      s.medium = 'digital';
      this.events.toast('No film in your bag. The shop sells rolls of 36.');
    }
  }
  private readonly framesIn = (used: number): number => 36 - used;

  /** Puts a fresh roll in the camera. An unfinished roll is lost, so the journal asks first. */
  loadFilm(id: string): boolean {
    const film = this.save.purse.film;
    if (!film[id]) return false;
    this.save.purse = { ...this.save.purse, film: { ...film, [id]: film[id] - 1 } };
    this.rig.loadFilm(id);
    this.events.toast(`Loaded ${stockById(id).name}, ISO ${stockById(id).iso}`);
    return true;
  }

  private toggleTripod(): void {
    const s = this.rig.state;
    if (!this.save.purse.gear.includes('tripod')) {
      this.events.toast('You do not own a tripod yet. The shop has one.');
      return;
    }
    if (!s.tripod && this.player.speed > 0.4) return;
    s.tripod = !s.tripod;
    if (s.tripod) this.roll = Math.round(this.roll);
    this.events.toast(s.tripod ? 'Tripod out' : 'Tripod folded');
  }

  /** Puts the three.js camera where the eyes, the camera or the drone are. */
  private aimCamera(dt = 0): void {
    const e = this.engine;
    const c = e.camera;
    const p = this.player;
    const d = this.drone;
    const t = shared.uTime.value;
    if (this.replay) {
      const q = this.replay.pose;
      c.position.set(q.x, q.y, q.z);
      c.rotation.set(p.pitch, p.yaw, -q.roll * DEG, 'YXZ');
    } else if (d) {
      c.position.set(d.x, d.y, d.z);
      c.rotation.set(d.pitch, d.yaw, 0, 'YXZ');
    } else {
      const bob = this.settings.headBob ? Math.sin(p.stride * 3.4) * 0.035 * Math.min(1, p.speed / 3) * (1 - this.raise) : 0;
      c.position.set(p.x, p.y + eyeHeight(p) + bob, p.z);
      const s = this.rig.state;
      // Breathing and small hand movements, gone on a tripod.
      const sway = this.raise * (s.tripod ? 0 : 0.0011 * (2.1 - this.steadiness) * (1 + this.shake));
      c.rotation.set(p.pitch + sway * (Math.sin(t * 1.1) + 0.5 * Math.sin(t * 2.7 + 1)), p.yaw + sway * (Math.sin(t * 0.83 + 2) + 0.5 * Math.sin(t * 2.1)), -this.roll * DEG * this.raise, 'YXZ');
    }
    const w = e.width;
    const h = e.height;
    const fh = Math.min(h * 0.84, (w * 0.94) / FRAME_ASPECT);
    this.frame = { x: (w - fh * FRAME_ASPECT) / 2, y: (h - fh) * 0.42, width: fh * FRAME_ASPECT, height: fh };
    // The window shows a little more than the frame lines, like a bright viewfinder.
    const wide = (focal: number): number => (2 * Math.atan(Math.tan((verticalFov(focal) * DEG) / 2) * (h / fh))) / DEG;
    c.fov = this.replay ? wide(this.replay.focal) : lerp(this.settings.fov, wide(this.rig.state.focal), this.raise);
    c.aspect = w / h;
    c.near = 0.3;
    c.updateProjectionMatrix();
    // The frame sits a touch above the middle of the window; shift the view so its centre is the lens axis.
    const shift = (1 - (2 * (this.frame.y + fh / 2)) / h) * this.raise;
    c.projectionMatrix.elements[9]! -= shift;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    const zoomed = (this.cameraUp || !!d) && this.rig.state.focal > 60;
    const want = zoomed ? clamp(this.rig.state.focus, 30, 500) : 45;
    e.shadowFocus = dt ? lerp(e.shadowFocus, want, lowPass(dt, 0.4)) : want;
    e.shadowRadius = d ? 120 : 95;
  }

  // ---- taking a photo ----

  async shoot(): Promise<void> {
    if (this.busy || this.paused) return;
    const { rig, engine: e, save } = this;
    const s = rig.state;
    if (rig.framesLeft <= 0) {
      this.events.toast('The roll is finished. Load another, or switch to digital.');
      this.sound.chime(false);
      return;
    }
    if (s.timer > 0 && !this.timing) {
      this.timing = true;
      for (let k = s.timer; k > 0 && this.cameraUp; k--) {
        this.events.countdown(k);
        this.sound.tick();
        await new Promise((r) => setTimeout(r, 1000));
      }
      this.events.countdown(null);
      this.timing = false;
      if (!this.cameraUp || this.paused || this.busy) return;
    } else if (this.timing) return;
    if (!rig.spendFrame()) return;
    this.busy = true;
    this.did.add('shoot');
    try {
      const facts = this.facts();
      // Pressing the shutter on a timer moves the camera less.
      if (s.timer) facts.steadiness = Math.min(1, facts.steadiness + 0.25);
      this.sound.shutter(s.shutter, s.medium === 'film');
      this.boltSeen = this.boltInFrame();
      const width = this.settings.photoSize;
      const height = Math.round(width / FRAME_ASPECT);
      const c = e.camera;
      c.aspect = FRAME_ASPECT;
      c.fov = verticalFov(s.focal);
      c.updateProjectionMatrix();
      const rest = c.quaternion.clone();
      const steps = s.shutter < 1 / 200 ? 5 : s.shutter < 1 / 30 ? 8 : s.shutter < 0.4 ? 14 : 28;
      const part = s.shutter / steps;
      const hours0 = save.hours;
      const jitter = makeRng(hashInts(save.seed, save.album.length, 7));
      const smear = this.drone || s.tripod ? 0 : 0.00083 * s.shutter * (2 - facts.steadiness);
      const drift = [(jitter() - 0.5) * 2, (jitter() - 0.5) * 2];
      const picture = await e.capture({
        width, height, frames: steps, develop: rig.develop(), focus: this.focusSettings(90),
        step: (i) => {
          if (i > 0) {
            shared.uTime.value += part;
            this.updateHerd(part);
            this.lightning(part);
            this.boltSeen = Math.max(this.boltSeen, this.boltInFrame());
            e.animals.update(this.herd.animals);
            save.hours = hours0 + (part * i * Math.max(this.settings.pace, 1 / 60)) / 60;
          }
          if (s.shutter > 0.05 || i === 0) e.prepare(this.frameState(save.hours));
          if (smear) {
            // Shake wanders rather than vibrates: a drifting path with a little wobble on top.
            const u = i / steps;
            c.quaternion.copy(rest).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(smear * (drift[0]! * u + 0.3 * Math.sin(u * 21)), smear * (drift[1]! * u + 0.3 * Math.cos(u * 17)), 0)));
          }
        },
        pause: () => new Promise((r) => setTimeout(r, 0)),
        progress: (f) => this.events.developing(f),
      });
      facts.lightning = this.boltSeen;
      c.quaternion.copy(rest);
      e.aim();
      const mask = e.renderMask(480, 320);
      await this.keep(picture, mask, facts);
    } catch (err) {
      console.error(err);
      this.events.toast('Something went wrong with that photo.');
    } finally {
      this.events.developing(null);
      this.busy = false;
    }
  }
  private timing = false;

  private boltInFrame(): number {
    if (this.flash < 0.35) return 0;
    const v = this.boltAt.clone();
    v.y += 200;
    v.project(this.engine.camera);
    return v.z < 1 && Math.abs(v.x) < 0.95 && Math.abs(v.y) < 1.8 ? 1 : 0;
  }

  /** Everything about the moment that the pixels alone cannot tell. */
  facts(): ShotFacts {
    const s = this.rig.state;
    const n = this.now;
    const c = this.engine.camera;
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion);
    const sun = new THREE.Vector3(...toVector(n.sun));
    const sunAngle = Math.acos(clamp(dir.dot(sun), -1, 1)) / DEG;
    const x = c.position.x;
    const z = c.position.z;
    const seen = new Map<string, AnimalInShot>();
    const p = new THREE.Vector3();
    const half = Math.tan((verticalFov(s.focal) * DEG) / 2);
    const inverse = c.quaternion.clone().invert();
    for (const a of this.herd.animals) {
      p.set(a.x, a.y + a.species.size * 0.6, a.z).sub(c.position);
      const distance = p.length();
      p.applyQuaternion(inverse);
      if (p.z > -0.2 || Math.abs(p.y / p.z) > half * 1.05 || Math.abs(p.x / p.z) > half * FRAME_ASPECT * 1.05) continue;
      const old = seen.get(a.species.id);
      if (!old || distance < old.distance) seen.set(a.species.id, { species: a.species.id, name: a.species.name, rarity: a.species.rarity, state: a.state, moving: inMotion(a), speed: a.speed, distance });
    }
    const poi = this.world.data.pois.map((q) => ({ q, d: Math.hypot(q.x - x, q.z - z) })).sort((a, b) => a.d - b.d);
    const mark = poi.find((o) => o.q.landmark && o.d < 130);
    const shaded = this.hillShade(c.position, sun);
    const rays = smoothstep(55, 18, sunAngle) * smoothstep(-0.5, 2, n.sun.elevation) * smoothstep(34, 14, n.sun.elevation) * smoothstep(0.92, 0.6, n.weather.cloud) * clamp01(0.12 * n.weather.haze + n.weather.fog * 0.9) * (shaded ? 0.35 : 1);
    return {
      roll: this.drone ? 0 : this.roll, pitch: Math.asin(clamp(dir.y, -1, 1)) / DEG, focal: Math.round(s.focal), aperture: s.aperture, shutter: s.shutter, iso: s.iso, focus: s.focus, mode: s.mode,
      medium: s.medium === 'film' && s.roll ? 'film' : 'digital', stock: s.medium === 'film' && s.roll ? s.roll.stock : null, tripod: s.tripod || !!this.drone, offset: this.rig.offset, drone: !!this.drone, steadiness: this.steadiness,
      sunElevation: n.sun.elevation, sunAngle, phase: lightPhase(n.sun.elevation), hour: n.hour, day: n.day, season: n.season.name, weather: this.timeline.stateAt(this.save.hours),
      cloud: n.weather.cloud, fog: n.weather.fog * smoothstep(60, 10, c.position.y - this.valley(x, z)), rain: n.weather.rain, snowing: n.weather.rain > 0.2 && n.snowing > 0.5,
      rainbow: this.arcInFrame(sun) * n.rainbow, aurora: n.aurora * smoothstep(-5, 12, Math.asin(clamp(dir.y, -1, 1)) / DEG + (verticalFov(s.focal) / 2) * 0.8), lightning: 0, godRays: rays,
      biome: BIOMES[this.world.biome(x, z)]!.id, altitude: this.world.height(x, z), place: poi[0] && poi[0].d < 120 ? poi[0].q.name : null, landmark: mark?.q.name ?? null, animals: [...seen.values()],
    };
  }

  private valley(x: number, z: number): number {
    let low = Infinity;
    for (let i = 0; i < 8; i++) low = Math.min(low, this.world.height(x + Math.cos(i * 0.785) * 110, z + Math.sin(i * 0.785) * 110));
    return Math.max(0, low);
  }

  /** True when a hill stands between a point and the sun. */
  private hillShade(p: THREE.Vector3, sun: THREE.Vector3): boolean {
    for (let t = 15; t < 1800; t *= 1.25) if (this.world.height(p.x + sun.x * t, p.z + sun.z * t) > p.y + sun.y * t) return true;
    return false;
  }

  /** Share of the visible rainbow that falls inside the frame. */
  private arcInFrame(sun: THREE.Vector3): number {
    const c = this.engine.camera;
    const anti = sun.clone().negate();
    const side = new THREE.Vector3(0, 1, 0).cross(anti).normalize();
    const up = anti.clone().cross(side);
    const half = Math.tan((verticalFov(this.rig.state.focal) * DEG) / 2);
    const inverse = c.quaternion.clone().invert();
    let hits = 0;
    let total = 0;
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const d = anti.clone().multiplyScalar(Math.cos(42 * DEG)).addScaledVector(side, Math.cos(a) * Math.sin(42 * DEG)).addScaledVector(up, Math.sin(a) * Math.sin(42 * DEG));
      if (d.y < 0.01) continue;
      total++;
      d.applyQuaternion(inverse);
      if (d.z < 0 && Math.abs(d.y / d.z) < half && Math.abs(d.x / d.z) < half * FRAME_ASPECT) hits++;
    }
    return total ? clamp01((hits / total) * 2.2) : 0;
  }

  /** Scores, stores and rewards a finished picture. */
  private async keep(picture: Picture, mask: Uint8Array, facts: ShotFacts): Promise<void> {
    const { save } = this;
    const card = scorePhoto({ width: picture.width, height: picture.height, rgba: picture.data, mask, maskWidth: 480, maskHeight: 320 }, facts);
    const id = `${save.seed.toString(36)}-${Date.now().toString(36)}-${save.album.length}`;
    const { image, thumb } = await encodePhoto(picture);
    const c = this.engine.camera;
    const view = this.drone ?? this.player;
    const record: PhotoRecord = {
      id, slot: this.slot, title: titleFor(card, facts, BIOMES.find((b) => b.id === facts.biome)!.name), takenAt: Date.now(), width: picture.width, height: picture.height, facts, card,
      feedback: feedback(card, facts, save.album.length), pose: { x: c.position.x, y: c.position.y, z: c.position.z, yaw: view.yaw, pitch: view.pitch, roll: facts.roll, hours: save.hours }, rating: 0, soldTo: null, soldFor: 0, thumb,
    };
    try {
      await storage.addPhoto(record, image);
    } catch {
      this.events.toast('The browser is out of space. Delete some photos to keep new ones.');
      return;
    }
    save.album.push(id);
    this.photos.push(record);
    const subject = card.subject.species ?? card.subject.kind;
    save.renown += renownFor(card.total, save.subjects[subject] ?? 0);
    save.subjects[subject] = (save.subjects[subject] ?? 0) + 1;
    const shot = { facts, card };
    const q = checkQuests(save.quests, shot);
    save.quests = q.log;
    for (const done of q.completed) save.purse = earn(save.purse, done.reward);
    let daily: Daily | null = null;
    const today = dailyFor(isoDate(new Date()));
    if (save.daily.date !== today.date) save.daily = { date: today.date, done: false };
    if (!save.daily.done && today.met(shot)) {
      save.daily.done = true;
      save.purse = earn(save.purse, today.reward);
      daily = today;
    }
    this.sound.chime(card.total >= 42);
    void this.store();
    this.events.photoReady(record, q.completed, daily);
  }

  // ---- wildlife and sound ----

  private updateHerd(dt: number): void {
    const p = this.drone ?? this.player;
    const w = this.world;
    const env: Surroundings = {
      height: (x, z) => w.height(x, z), water: (x, z) => w.waterLevel(x, z), slope: (x, z) => w.slope(x, z),
      player: { x: p.x, y: p.y, z: p.z }, noise: this.replay ? 0 : this.noise, crouching: this.player.crouch > 0.5, rain: this.now.weather.rain, night: this.now.sun.elevation < -8, rng: this.rng,
    };
    this.herd.update(dt, env, this.now.hour, this.now.weather.fog);
  }

  private soundscape(dt: number): void {
    const p = this.engine.camera.position;
    const w = this.world;
    let river = 0;
    const hit = w.riverNear(p.x, p.z);
    if (hit) river = clamp01(1 - (hit.dist - hit.width / 2) / 45) ** 2 * clamp01(0.3 + hit.width / 9 + hit.slope * 2);
    let fall = 0;
    for (const f of w.data.falls) {
      const d = Math.hypot(f.x - p.x, f.z - p.z, (f.bottom - p.y) * 0.7);
      fall = Math.max(fall, clamp01(1 - d / (60 + (f.top - f.bottom) * 5)) ** 2);
    }
    const climate = w.climate(p.x, p.z);
    this.sound.volume = this.settings.volume;
    this.sound.ambience = this.settings.ambience;
    this.sound.effects = this.settings.effects;
    this.sound.update(dt, { weather: this.now.weather, hour: this.now.hour, river, waterfall: fall, sea: climate.coast * smoothstep(70, 10, p.y), life: clamp01(climate.moisture * 1.6) * smoothstep(420, 250, climate.height), altitude: climate.height, snow: this.now.snowing > 0.5 }, this.paused);
  }

  // ---- places, camps and travel ----

  camps(): Camp[] {
    const known = new Set(this.save.discovered);
    return [
      ...this.world.data.pois.filter((p) => p.kind === 'camp' && known.has(p.id)).map((p): Camp => ({ id: p.id, name: p.name, x: p.x, z: p.z, tent: false })),
      ...this.save.tents.map((t): Camp => ({ id: t.id, name: t.name, x: t.x, z: t.z, tent: true })),
    ];
  }

  private fire(): THREE.Vector3 | null {
    const c = this.nearCamp;
    if (!c || (this.now.sun.elevation > 4 && this.now.weather.fog < 0.6)) return null;
    return new THREE.Vector3(c.x, this.world.height(c.x, c.z), c.z);
  }

  private places(): void {
    if (this.tick % 12) return;
    const p = this.player;
    this.nearPoi = null;
    for (const q of this.world.data.pois) {
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < 32 && !this.save.discovered.includes(q.id)) {
        this.save.discovered.push(q.id);
        this.save.renown += 15;
        this.events.toast(q.name, 'place');
        this.sound.chime();
        this.did.add('discover');
      }
      if (d < 14) this.nearPoi = q;
    }
    this.nearCamp = this.camps().find((c) => Math.hypot(c.x - p.x, c.z - p.z) < 15) ?? null;
    this.checkContest();
  }

  /** Why a tent cannot be pitched here, or null when it can. */
  tentProblem(): string | null {
    const s = this.save;
    if (!s.purse.gear.includes('tent')) return 'You do not own a tent yet. The shop has one.';
    if (s.tents.some((t) => t.day === this.now.day)) return 'You already pitched the tent today.';
    if (this.world.slope(this.player.x, this.player.z, 2) > 0.22) return 'Too steep for a tent.';
    if (this.world.waterLevel(this.player.x, this.player.z) !== null) return 'Too wet for a tent.';
    if (this.nearCamp) return 'There is a camp here already.';
    return null;
  }
  pitchTent(): void {
    const problem = this.tentProblem();
    if (problem) {
      this.events.toast(problem);
      return;
    }
    const s = this.save;
    const biome = BIOMES[this.world.biome(this.player.x, this.player.z)]!.name.toLowerCase();
    const t: TentCamp = { id: `tent-${Math.round(s.hours * 1000)}`, name: `Tent in the ${biome}`, x: this.player.x, z: this.player.z, day: this.now.day };
    // Three pitches are kept; the oldest is packed up.
    s.tents = [...s.tents, t].slice(-3);
    this.events.toast('Tent pitched. You can sleep here and travel back.', 'good');
    void this.store();
  }

  /** Skips time at a camp. */
  async sleep(hours: number): Promise<void> {
    this.events.loading('Sleeping under the stars', 0.5);
    this.save.hours += hours;
    this.player.stamina = 100;
    this.droneCharge = droneBattery(this.save.purse.gear);
    this.herd.clear();
    this.wet = this.timeline.paramsAt(this.save.hours).rain;
    await this.settle();
    this.events.loading(null);
    this.did.add('sleep');
    void this.store();
  }

  /** Walks to another camp off screen; the trip takes real walking time. */
  async travel(to: Camp): Promise<void> {
    const p = this.player;
    this.events.loading(`Walking to ${to.name}`, 0.3);
    this.save.hours += (Math.hypot(to.x - p.x, to.z - p.z) * 1.35) / 4000;
    p.x = to.x + 3.5;
    p.z = to.z + 4.5;
    p.y = this.world.height(p.x, p.z);
    p.vy = 0;
    p.yaw = this.openView(p.x, p.z);
    p.pitch = 0;
    this.cameraUp = false;
    this.herd.clear();
    await this.settle();
    this.events.loading(null);
    void this.store();
  }

  // ---- replaying a shot ----

  /** Returns to the exact place, hour and weather of a photo. */
  async revisit(r: PhotoRecord): Promise<void> {
    if (this.drone) this.toggleDrone();
    const p = this.player;
    this.replay = { pose: r.pose, focal: r.facts.focal, back: { hours: this.save.hours, x: p.x, z: p.z, yaw: p.yaw, pitch: p.pitch } };
    this.events.loading('Going back to that moment', 0.4);
    this.save.hours = r.pose.hours;
    p.x = r.pose.x;
    p.z = r.pose.z;
    p.y = this.world.height(p.x, p.z);
    p.yaw = r.pose.yaw;
    p.pitch = r.pose.pitch;
    this.cameraUp = false;
    this.herd.clear();
    await this.settle();
    this.events.loading(null);
  }
  async endReplay(): Promise<void> {
    const b = this.replay?.back;
    if (!b) return;
    this.replay = null;
    this.events.loading('Back to now', 0.5);
    Object.assign(this.player, { x: b.x, z: b.z, yaw: b.yaw, pitch: b.pitch, y: this.world.height(b.x, b.z) });
    this.save.hours = b.hours;
    this.herd.clear();
    await this.settle();
    this.events.loading(null);
  }

  // ---- money, contest and saving ----

  purchase(id: string): boolean {
    const before = this.save.purse;
    this.save.purse = buy(before, id);
    if (this.save.purse === before) return false;
    this.sound.chime();
    if (id === 'drone' || id === 'batteries') this.droneCharge = droneBattery(this.save.purse.gear);
    void this.store();
    return true;
  }

  soldThisWeek(): Record<string, number> {
    const week = weekIndex(this.save.hours);
    if (this.save.sold.week !== week) this.save.sold = { week, counts: {} };
    return this.save.sold.counts;
  }

  async sell(p: PhotoRecord, magazine: string): Promise<number> {
    const m = magazineById(magazine);
    if (!m || p.soldTo) return 0;
    const counts = this.soldThisWeek();
    const { price } = offerFor(m, p.card, p.facts, counts[m.id] ?? 0);
    if (price <= 0) return 0;
    p.soldTo = m.id;
    p.soldFor = price;
    counts[m.id] = (counts[m.id] ?? 0) + 1;
    this.save.purse = earn(this.save.purse, price);
    this.sound.chime();
    await storage.updatePhoto(p);
    void this.store();
    return price;
  }

  get contest(): Contest {
    return contestFor(this.save.seed, weekIndex(this.save.hours));
  }
  enterContest(p: PhotoRecord): void {
    this.save.contest = { week: weekIndex(this.save.hours), photo: p.id, judged: false };
    this.events.toast(`Entered "${p.title}". Results at the end of the week.`, 'good');
    void this.store();
  }
  private checkContest(): void {
    const c = this.save.contest;
    if (!c.photo || c.judged || weekIndex(this.save.hours) <= c.week) return;
    const photo = this.photos.find((p) => p.id === c.photo);
    c.judged = true;
    if (!photo) return;
    const contest = contestFor(this.save.seed, c.week);
    const result = judgeEntry(contest, photo);
    this.save.purse = earn(this.save.purse, result.prize);
    this.save.renown += Math.max(0, 7 - result.rank) * 20;
    this.events.contestJudged(contest, result, photo);
    void this.store();
  }

  async deletePhoto(p: PhotoRecord): Promise<void> {
    await storage.deletePhoto(p.id);
    this.photos = this.photos.filter((q) => q !== p);
    this.save.album = this.save.album.filter((id) => id !== p.id);
    void this.store();
  }

  setPace(step: number): void {
    const i = clamp(PACES.indexOf(this.settings.pace as 0.5) + step, 0, PACES.length - 1);
    this.settings.pace = PACES[i]!;
    this.events.toast(this.settings.pace === 0 ? 'Time stands still' : `One second is ${this.settings.pace === 1 ? '1 minute' : `${this.settings.pace} minutes`}`);
    void storage.saveSettings(this.settings);
  }

  async store(): Promise<void> {
    this.autosaveIn = 45;
    if (this.replay) return;
    const s = this.save;
    const p = this.player;
    s.player = { x: p.x, z: p.z, yaw: p.yaw, pitch: p.pitch };
    s.stamina = p.stamina;
    s.savedAt = Date.now();
    try {
      await storage.writeSlot(this.slot, s);
    } catch (e) {
      console.error(e);
      this.events.toast('Could not save. The browser may be out of space.');
    }
  }

  async close(): Promise<void> {
    if (this.replay) await this.endReplay();
    if (this.drone) this.toggleDrone();
    await this.store();
    this.engine.animals.update([]);
    this.engine.closeWorld();
  }

}
