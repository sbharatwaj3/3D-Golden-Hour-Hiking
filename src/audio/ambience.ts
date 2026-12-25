import type { WeatherParams } from '../sky/weather';
import { clamp01, smoothstep } from '../world/math';

export interface SoundScene {
  weather: WeatherParams;
  hour: number;
  /** 0 to 1 loudness of running water nearby. */
  river: number;
  /** 0 to 1 loudness of a waterfall nearby. */
  waterfall: number;
  /** 0 to 1 closeness of the sea. */
  sea: number;
  /** 0 to 1 how wooded or grassy the place is, for birds and crickets. */
  life: number;
  altitude: number;
  snow: boolean;
}

interface Bed {
  gain: GainNode;
  filter: BiquadFilterNode;
}

/** All sound is made here from noise and simple tones; there are no audio files. */
export class Ambience {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private air!: GainNode;
  private fx!: GainNode;
  private noise!: AudioBuffer;
  private wind!: Bed;
  private rain!: Bed;
  private river!: Bed;
  private roar!: Bed;
  private sea!: Bed;
  private drone!: { gain: GainNode; osc: OscillatorNode };
  private nextBird = 2;
  private nextCricket = 1;
  private time = 0;
  private song = 0;
  volume = 0.8;
  ambience = 0.8;
  effects = 0.8;

  /** Browsers only allow sound after a click or key press, so this is called from one. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    const limit = ctx.createDynamicsCompressor();
    this.master.connect(limit).connect(ctx.destination);
    this.air = ctx.createGain();
    this.fx = ctx.createGain();
    this.air.connect(this.master);
    this.fx.connect(this.master);
    const n = ctx.sampleRate * 6;
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let brown = 0;
    let s = 12345;
    for (let i = 0; i < n; i++) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const white = (s / 0x7fffffff) * 2 - 1;
      brown = (brown + 0.03 * white) / 1.03;
      d[i] = white * 0.35 + brown * 2.2;
    }
    // Cross-fade the ends so the loop has no click.
    const f = 4000;
    for (let i = 0; i < f; i++) d[i] = d[i]! * (i / f) + d[n - f + i]! * (1 - i / f);
    this.wind = this.bed('bandpass', 320, 0.7, 0.71);
    this.rain = this.bed('highpass', 1500, 0.4, 1.27);
    this.river = this.bed('bandpass', 780, 0.5, 1);
    this.roar = this.bed('lowpass', 520, 0.3, 0.83);
    this.sea = this.bed('lowpass', 430, 0.3, 0.61);
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 170;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.value = 0;
    osc.connect(lp).connect(g).connect(this.fx);
    osc.start();
    this.drone = { gain: g, osc };
  }

  private bed(type: BiquadFilterType, freq: number, q: number, rate: number): Bed {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopEnd = this.noise.duration - 4000 / ctx.sampleRate;
    src.playbackRate.value = rate;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.air);
    src.start(0, rate);
    return { gain, filter };
  }

  update(dt: number, s: SoundScene, muted: boolean): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.time += dt;
    const t = ctx.currentTime;
    const to = (p: AudioParam, v: number, k = 0.4): void => void p.setTargetAtTime(v, t, k);
    to(this.master.gain, muted ? this.volume * 0.25 : this.volume, 0.2);
    to(this.air.gain, this.ambience);
    to(this.fx.gain, this.effects);
    const gust = 0.6 + 0.4 * Math.sin(this.time * 0.37) * Math.sin(this.time * 0.23 + 1);
    const windy = clamp01(0.12 + s.weather.wind * 0.8 + smoothstep(200, 600, s.altitude) * 0.35);
    to(this.wind.gain.gain, windy * gust * 0.4, 0.9);
    to(this.wind.filter.frequency, 220 + 420 * windy * gust, 0.9);
    to(this.rain.gain.gain, s.snow ? 0 : s.weather.rain * 0.16);
    to(this.river.gain.gain, s.river * 0.3);
    to(this.roar.gain.gain, s.waterfall * 0.75);
    to(this.sea.gain.gain, s.sea * 0.5 * (0.45 + 0.55 * Math.sin(this.time * 0.55) ** 2), 0.7);

    const day = smoothstep(4.2, 5.4, s.hour) * smoothstep(21, 19.5, s.hour);
    const dawn = 1 + 2.2 * smoothstep(4.5, 5.5, s.hour) * smoothstep(9, 7, s.hour);
    this.nextBird -= dt * s.life * day * dawn * (1 - s.weather.rain * 0.9);
    if (this.nextBird <= 0) {
      this.nextBird = 1.2 + Math.random() * 5;
      this.bird();
    }
    this.nextCricket -= dt * s.life * (1 - day) * (1 - s.weather.rain);
    if (this.nextCricket <= 0) {
      this.nextCricket = 0.5 + Math.random() * 1.4;
      this.cricket();
    }
  }

  private pan(): StereoPannerNode {
    const p = this.ctx!.createStereoPanner();
    p.pan.value = Math.random() * 1.8 - 0.9;
    return p;
  }

  /** A short phrase of whistled notes; each bird has its own tune. */
  private bird(): void {
    const ctx = this.ctx!;
    const pan = this.pan();
    const far = 0.015 + Math.random() * 0.045;
    pan.connect(this.air);
    const kind = (this.song = (this.song + 1 + Math.floor(Math.random() * 3)) % 5);
    const base = [2600, 3400, 1900, 4200, 2200][kind]! * (0.94 + Math.random() * 0.12);
    const notes = [5, 9, 3, 6, 2][kind]!;
    const gap = [0.13, 0.07, 0.24, 0.1, 0.4][kind]!;
    for (let i = 0; i < notes; i++) {
      const at = ctx.currentTime + 0.05 + i * gap;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const step = [1, 1.12, 0.89, 1.26][(i * (kind + 1)) % 4]!;
      o.frequency.setValueAtTime(base * step, at);
      o.frequency.exponentialRampToValueAtTime(base * step * (kind % 2 ? 1.22 : 0.8), at + gap * 0.75);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(far, at + gap * 0.15);
      g.gain.exponentialRampToValueAtTime(0.0004, at + gap * 0.85);
      o.connect(g).connect(pan);
      o.start(at);
      o.stop(at + gap);
      if (i === notes - 1) o.onended = () => pan.disconnect();
    }
  }

  private cricket(): void {
    const ctx = this.ctx!;
    const pan = this.pan();
    pan.connect(this.air);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 4300 + Math.random() * 500;
    g.gain.value = 0;
    const t = ctx.currentTime + 0.02;
    const loud = 0.006 + Math.random() * 0.01;
    for (let i = 0; i < 4; i++) {
      g.gain.setValueAtTime(0, t + i * 0.055);
      g.gain.linearRampToValueAtTime(loud, t + i * 0.055 + 0.012);
      g.gain.linearRampToValueAtTime(0, t + i * 0.055 + 0.04);
    }
    o.connect(g).connect(pan);
    o.start(t);
    o.stop(t + 0.3);
    o.onended = () => pan.disconnect();
  }

  private burst(freq: number, q: number, loud: number, length: number, delay = 0, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const t = ctx.currentTime + delay;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(loud, t + Math.min(0.004, length * 0.1));
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    src.connect(f).connect(g).connect(this.fx);
    src.start(t, Math.random() * 4, length + 0.05);
  }

  /** Mirror up, curtain, mirror down. Long exposures hold the gap open. */
  shutter(seconds: number, film: boolean): void {
    this.burst(2400, 1.2, 0.55, 0.035);
    this.burst(900, 1, 0.4, 0.05, 0.012);
    const close = Math.min(seconds, 1.2) + 0.06;
    this.burst(2000, 1.2, 0.5, 0.04, close);
    this.burst(700, 1, 0.35, 0.06, close + 0.02);
    if (film) for (let i = 0; i < 9; i++) this.burst(1500 + i * 60, 3, 0.09, 0.03, close + 0.18 + i * 0.042);
  }
  footstep(kind: 'grass' | 'stone' | 'wood' | 'water' | 'snow', loud: number): void {
    const [f, l] = { grass: [900, 0.09], stone: [2100, 0.07], wood: [340, 0.16], water: [1250, 0.16], snow: [3000, 0.08] }[kind] as [number, number];
    this.burst(f * (0.85 + Math.random() * 0.3), 0.8, 0.16 * loud, l);
  }
  thunder(distance: number): void {
    const wait = Math.min(distance / 340, 6);
    const loud = 1.1 / (1 + distance / 500);
    if (distance < 700) this.burst(1500, 0.4, loud * 0.6, 0.35, wait);
    this.burst(130, 0.4, loud, 3.8, wait + 0.05, 'lowpass');
    this.burst(75, 0.5, loud * 0.8, 5, wait + 0.6, 'lowpass');
  }
  tick(): void {
    this.burst(3200, 6, 0.12, 0.015);
  }
  chime(good = true): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    (good ? [523.25, 659.25, 783.99] : [392, 349.23]).forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + i * 0.11;
      o.type = 'triangle';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.9);
      o.connect(g).connect(this.fx);
      o.start(t);
      o.stop(t + 1);
    });
  }
  setDrone(on: boolean, effort = 0): void {
    if (!this.ctx) return;
    this.drone.gain.gain.setTargetAtTime(on ? 0.05 : 0, this.ctx.currentTime, 0.15);
    this.drone.osc.frequency.setTargetAtTime(165 + effort * 60, this.ctx.currentTime, 0.1);
  }
}
