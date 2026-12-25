import { clamp, smoothstep } from '../world/math';
import { APERTURES, autoExpose, evFromSettings, exposureScale, ISOS, nearestStop, SHUTTERS, stepStop, whiteBalanceGains, type ExposureMode } from './exposure';
import { advanceRoll, DIGITAL, framesLeft, newRoll, sensorNoise, stockById, type FilmRoll, type Response } from './film';
import { lensById, vignetteAt, type Lens } from './lenses';

export type Medium = 'digital' | 'film';
export const TIMERS = [0, 2, 10] as const;

/** Everything about the camera that is saved with the game. */
export interface CameraState {
  lens: string;
  focal: number;
  aperture: number;
  shutter: number;
  iso: number;
  mode: ExposureMode;
  /** Exposure compensation in stops. */
  compensation: number;
  /** Kelvin, or 0 for automatic. */
  whiteBalance: number;
  autofocus: boolean;
  /** Focus distance in metres. */
  focus: number;
  /** Focus point in the frame, 0 to 1 from the top left. */
  point: [number, number];
  tripod: boolean;
  timer: number;
  medium: Medium;
  roll: FilmRoll | null;
  thirds: boolean;
  level: boolean;
  histogram: boolean;
  zebra: boolean;
}

export const defaultCamera = (): CameraState => ({
  lens: 'trailhand', focal: 35, aperture: 5.6, shutter: 1 / 125, iso: 200, mode: 'P', compensation: 0, whiteBalance: 0, autofocus: true, focus: 10, point: [0.5, 0.5], tripod: false, timer: 0,
  medium: 'digital', roll: null, thirds: true, level: true, histogram: true, zebra: false,
});

/** Settings for the develop shader. Mirrors `DevelopSettings` in the renderer. */
export interface Develop extends Response {
  exposure: number;
  whiteBalance: [number, number, number];
  noise: number;
  vignette: number;
}

const MODES: readonly ExposureMode[] = ['P', 'A', 'S', 'M'];

/** The camera in the player's hands: dials, lens, film and the picture they produce. */
export class CameraRig {
  /** Last meter reading, EV100. */
  meterEv = 12;
  /** Kelvin chosen by auto white balance. */
  autoKelvin = 5500;

  constructor(readonly state: CameraState = defaultCamera()) {}

  get lens(): Lens {
    return lensById(this.state.lens);
  }
  get response(): Response {
    const { medium, roll } = this.state;
    return medium === 'film' && roll ? stockById(roll.stock) : DIGITAL;
  }
  get kelvin(): number {
    const s = this.state;
    // Film cannot change its balance; its character comes from being shot in the "wrong" light.
    if (s.medium === 'film' && s.roll) return stockById(s.roll.stock).balance;
    return s.whiteBalance || this.autoKelvin;
  }
  get framesLeft(): number {
    return this.state.medium === 'film' ? framesLeft(this.state.roll) : Infinity;
  }
  /** EV100 of the current settings. */
  get ev(): number {
    return evFromSettings(this.state.aperture, this.state.shutter, this.state.iso);
  }
  /** Stops over (+) or under (-) what the meter asks for. */
  get offset(): number {
    return this.meterEv - this.ev;
  }

  setLens(id: string): void {
    const l = lensById(id);
    this.state.lens = l.id;
    this.state.focal = clamp(this.state.focal, l.min, l.max);
    this.state.aperture = Math.max(this.state.aperture, l.fast);
  }
  zoom(factor: number): void {
    this.state.focal = clamp(this.state.focal * factor, this.lens.min, this.lens.max);
  }
  stepAperture(d: number): void {
    this.state.aperture = Math.max(this.lens.fast, stepStop(APERTURES, this.state.aperture, d));
    if (this.state.mode === 'P') this.state.mode = 'A';
    else if (this.state.mode === 'S') this.state.mode = 'M';
  }
  stepShutter(d: number): void {
    this.state.shutter = stepStop(SHUTTERS, this.state.shutter, d);
    if (this.state.mode === 'P') this.state.mode = 'S';
    else if (this.state.mode === 'A') this.state.mode = 'M';
  }
  stepIso(d: number): void {
    if (this.state.medium === 'film') return;
    this.state.iso = stepStop(ISOS, this.state.iso, d);
    this.isoLocked = true;
  }
  /** Set once the player picks an ISO by hand; cleared by cycling the mode. */
  isoLocked = false;
  stepCompensation(d: number): void {
    this.state.compensation = clamp(Math.round((this.state.compensation + d / 3) * 3) / 3, -4, 4);
  }
  stepWhiteBalance(d: number): void {
    const next = (this.state.whiteBalance || this.kelvin) + d * 250;
    this.state.whiteBalance = next < 2500 || next > 10000 ? 0 : next;
  }
  cycleMode(): void {
    this.state.mode = MODES[(MODES.indexOf(this.state.mode) + 1) % MODES.length]!;
    this.isoLocked = false;
  }
  cycleTimer(): void {
    this.state.timer = TIMERS[(TIMERS.indexOf(this.state.timer as 0) + 1) % TIMERS.length]!;
  }

  loadFilm(stock: string): void {
    this.state.roll = newRoll(stock);
    this.state.medium = 'film';
    this.state.iso = stockById(stock).iso;
  }

  /** Lets the camera choose the settings the current mode leaves open. */
  meter(reading: number): void {
    // A plain meter turns night into grey day; good ones hold back in the dark.
    const ev = reading + 1.7 * smoothstep(3.5, -3, reading);
    this.meterEv = ev;
    const s = this.state;
    const film = s.medium === 'film' && s.roll ? stockById(s.roll.stock).iso : null;
    const fixedIso = film ?? (this.isoLocked && s.mode !== 'M' ? s.iso : null);
    const r = autoExpose(s.mode, s, ev, s.compensation, { minAperture: this.lens.fast, maxAperture: 22, focal: s.focal, fixedIso, tripod: s.tripod });
    s.aperture = r.aperture;
    s.shutter = r.shutter;
    s.iso = r.iso;
  }

  /** Takes a frame from the roll. False means there is no film left and no photo may be taken. */
  spendFrame(): boolean {
    if (this.state.medium === 'digital') return true;
    const next = advanceRoll(this.state.roll);
    if (!next) return false;
    this.state.roll = next;
    return true;
  }

  develop(): Develop {
    const s = this.state;
    const film = s.medium === 'film' && !!s.roll;
    return { ...this.response, exposure: exposureScale(this.ev), whiteBalance: whiteBalanceGains(this.kelvin), noise: film ? 0 : sensorNoise(s.iso), vignette: vignetteAt(this.lens, s.aperture) };
  }

  /** Dial positions, for the viewfinder. */
  dialIndex(): { aperture: number; shutter: number; iso: number } {
    return { aperture: nearestStop(APERTURES, this.state.aperture), shutter: nearestStop(SHUTTERS, this.state.shutter), iso: nearestStop(ISOS, this.state.iso) };
  }
}
