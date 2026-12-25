import { formatShutter } from '../camera/exposure';
import { stockById } from '../camera/film';
import type { Game } from '../game/game';
import type { KeyMap } from '../game/settings';
import { droneBattery } from '../game/shop';
import { lightPhase, moonPhaseName, sunCrossing } from '../sky/sun';
import { dayOfYear, formatHour } from '../sky/clock';
import { mod } from '../world/math';
import { clear, h, keyName } from './dom';

export const WEATHER_WORDS = { clear: 'Clear', haze: 'Hazy', cloudy: 'Cloudy', fog: 'Fog in the valleys', rain: 'Rain', storm: 'Thunderstorm' } as const;
const PHASE_WORDS = { night: 'Night', 'blue hour': 'Blue hour', 'golden hour': 'Golden hour', day: 'Daylight' } as const;

/** Everything drawn over the world while walking or framing. */
export class Hud {
  readonly el = h('div');
  private readonly time = h('div', { class: 'time' });
  private readonly air = h('div', { class: 'air' });
  private readonly compass = h('div', { class: 'compass' });
  private readonly stamina = h('div', { class: 'stamina' }, h('i'));
  private readonly quiet = h('div', { class: 'quiet' });
  private readonly purse = h('div', { class: 'purse' });
  private readonly prompt = h('div', { class: 'prompt' });
  private readonly walk = h('div', { class: 'hud' }, h('div', { class: 'sky' }, this.time, this.air), this.compass, this.stamina, this.quiet, this.purse, this.prompt, h('div', { class: 'dot' }));
  private readonly finder = h('div', { class: 'finder' });
  private readonly blackout = h('div', { class: 'blackout' });
  private readonly dev = h('div', { class: 'dev' });
  private readonly histCanvas = h('canvas', { class: 'hist', width: 264, height: 124 });
  private readonly parts = {
    masks: [0, 1, 2, 3].map(() => h('div', { class: 'mask' })),
    frame: h('div', { class: 'frame' }),
    af: h('div', { class: 'af' }),
    bubble: h('div', { class: 'bubble' }, h('i'), h('b'), h('span')),
    dials: h('div', { class: 'dials' }),
    info: h('div', { class: 'rollinfo' }),
    warn: h('div', { class: 'warn' }, 'Highlights clipping'),
    thirds: h('div'),
  };
  private slow = 0;
  private frames: number[] = [];
  showDev = false;

  constructor(private readonly keys: () => KeyMap) {
    const p = this.parts;
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      p.frame.append(h('div', { class: 'corner', style: { [x ? 'right' : 'left']: '-2px', [y ? 'bottom' : 'top']: '-2px', [x ? 'borderLeft' : 'borderRight']: '0', [y ? 'borderTop' : 'borderBottom']: '0' } }));
    }
    for (const k of ['33.333%', '66.667%']) {
      p.thirds.append(h('div', { class: 'third', style: { left: k, top: '0', bottom: '0', width: '1px' } }), h('div', { class: 'third', style: { top: k, left: '0', right: '0', height: '1px' } }));
    }
    p.frame.append(p.thirds, p.af, p.bubble, p.info, this.histCanvas, p.warn);
    this.finder.append(...p.masks, p.frame, p.dials);
    this.el.append(this.walk, this.finder, this.blackout, this.dev);
  }

  flash(): void {
    this.blackout.classList.add('on');
    setTimeout(() => this.blackout.classList.remove('on'), 90);
  }

  update(g: Game, dt: number): void {
    const viewing = g.cameraUp || !!g.drone;
    this.walk.style.display = viewing || g.replay ? 'none' : '';
    this.finder.style.display = viewing ? '' : 'none';
    if (viewing) this.drawFinder(g);
    this.frames.push(dt);
    if (this.frames.length > 60) this.frames.shift();
    this.slow -= dt;
    if (this.slow > 0) {
      if (!viewing) this.drawCompass(g);
      return;
    }
    this.slow = 0.2;
    if (!viewing) this.drawWalk(g);
    this.dev.style.display = this.showDev ? '' : 'none';
    if (this.showDev) this.drawDev(g);
  }

  private drawWalk(g: Game): void {
    const n = g.now;
    this.time.textContent = g.clock;
    const phase = lightPhase(n.sun.elevation);
    this.air.textContent = [PHASE_WORDS[phase], WEATHER_WORDS[g.timeline.stateAt(g.save.hours)], `${Math.round(n.temperature)}°`].join(', ');
    this.purse.textContent = `${g.save.purse.money} marks`;
    this.stamina.classList.toggle('on', g.player.stamina < 99);
    this.stamina.classList.toggle('low', g.player.stamina < 25);
    (this.stamina.firstChild as HTMLElement).style.width = `${g.player.stamina}%`;
    this.quiet.textContent = g.noise > 0.6 ? 'Animals can hear you' : g.player.crouch > 0.5 ? 'Moving quietly' : '';
    const k = this.keys();
    const p = this.prompt;
    clear(p);
    if (!g.input.locked && !g.input.padSeen) p.append('Click to look around');
    else if (g.nearCamp) p.append(h('kbd', null, keyName(k.interact)), ` Rest at ${g.nearCamp.name}`);
    else if (g.nearPoi) p.append(g.nearPoi.name);
    p.style.display = p.childNodes.length ? '' : 'none';
    this.drawCompass(g);
  }

  private drawCompass(g: Game): void {
    const c = this.compass;
    clear(c);
    const facing = mod((-g.player.yaw * 180) / Math.PI, 360);
    const put = (deg: number, text: string, cls = ''): void => {
      const d = mod(deg - facing + 180, 360) - 180;
      if (Math.abs(d) < 62) c.append(h('span', { class: cls, style: { left: `${170 + d * 2.7}px` } }, text));
    };
    ['N', '·', 'NE', '·', 'E', '·', 'SE', '·', 'S', '·', 'SW', '·', 'W', '·', 'NW', '·'].forEach((t, i) => put(i * 22.5, t));
    // The nearest places, known by name or still a question.
    const near = g.world.data.pois
      .map((q) => ({ q, d: Math.hypot(q.x - g.player.x, q.z - g.player.z) }))
      .filter((o) => o.d > 18 && o.d < 700)
      .sort((a, b) => a.d - b.d)
      .slice(0, 3);
    for (const { q, d } of near) put((Math.atan2(q.x - g.player.x, -(q.z - g.player.z)) * 180) / Math.PI, `${g.save.discovered.includes(q.id) ? q.name : '?'} ${Math.round(d / 10) * 10} m`, 'place');
  }

  private drawFinder(g: Game): void {
    const p = this.parts;
    const f = g.frame;
    const px = (e: HTMLElement, x: number, y: number, w: number, hh: number): void => void Object.assign(e.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });
    const W = g.engine.width;
    const H = g.engine.height;
    px(p.masks[0]!, 0, 0, W, f.y);
    px(p.masks[1]!, 0, f.y + f.height, W, H - f.y - f.height);
    px(p.masks[2]!, 0, f.y, f.x, f.height);
    px(p.masks[3]!, f.x + f.width, f.y, W - f.x - f.width, f.height);
    px(p.frame, f.x, f.y, f.width, f.height);
    const s = g.rig.state;
    p.thirds.style.display = s.thirds ? '' : 'none';
    p.af.style.left = `${s.point[0] * 100}%`;
    p.af.style.top = `${s.point[1] * 100}%`;
    p.af.classList.toggle('manual', !s.autofocus);
    p.bubble.style.display = s.level && !g.drone ? '' : 'none';
    const [, ball, text] = [...p.bubble.children] as HTMLElement[];
    ball!.style.transform = `translateX(${Math.max(-66, Math.min(66, -g.roll * 11))}px)`;
    text!.textContent = `${Math.abs(g.roll).toFixed(1)}°`;
    p.bubble.classList.toggle('true', Math.abs(g.roll) < 0.35);

    const film = s.medium === 'film' && s.roll;
    p.info.textContent = [
      g.rig.lens.name,
      film ? `${stockById(s.roll!.stock).name}  ${String(g.rig.framesLeft).padStart(2, '0')} left` : 'Digital',
      s.tripod ? 'Tripod' : '',
      s.timer ? `Timer ${s.timer} s` : '',
      g.drone ? `Drone ${Math.floor(g.drone.battery / 60)}:${String(Math.floor(g.drone.battery % 60)).padStart(2, '0')} of ${Math.floor(droneBattery(g.save.purse.gear) / 60)} min` : '',
    ].filter(Boolean).join('\n');

    const mode = s.mode;
    const cell = (label: string, value: string, set: boolean): HTMLElement => h('div', { class: set ? 'set' : '' }, value, h('small', null, label));
    const scale = h('div', { class: 'scale' });
    for (let i = -3; i <= 3; i++) scale.append(h('u', { style: { left: `${74 + i * 22}px`, height: i === 0 ? '11px' : '7px' } }));
    scale.append(h('i', { style: { left: `${74 + Math.max(-3.2, Math.min(3.2, g.rig.offset)) * 22}px` } }));
    clear(p.dials);
    Object.assign(p.dials.style, { left: `${f.x}px`, width: `${f.width}px`, top: `${f.y + f.height + 14}px` });
    p.dials.append(
      cell('mode', mode, true),
      cell('shutter', formatShutter(s.shutter), mode === 'S' || mode === 'M'),
      cell('aperture', `f/${s.aperture}`, mode === 'A' || mode === 'M'),
      cell('ISO', String(s.iso), mode === 'M' || g.rig.isoLocked || !!film),
      h('div', null, scale, h('small', null, s.compensation ? `${s.compensation > 0 ? '+' : ''}${s.compensation.toFixed(1)} EV asked` : 'exposure')),
      cell('lens', `${Math.round(s.focal)} mm`, true),
      cell(s.autofocus ? 'autofocus' : 'manual focus', s.focus > 900 ? '∞' : `${s.focus < 10 ? s.focus.toFixed(1) : Math.round(s.focus)} m`, !s.autofocus),
      cell(s.whiteBalance || film ? 'white balance' : 'auto white', `${g.rig.kelvin} K`, !!s.whiteBalance),
    );
    this.histCanvas.style.display = s.histogram && g.hist ? '' : 'none';
    p.warn.style.display = g.hist && s.histogram && g.hist.highlights > 0.02 ? '' : 'none';
    if (s.histogram && g.hist) this.drawHistogram(g);
  }

  private drawHistogram(g: Game): void {
    const c = this.histCanvas.getContext('2d')!;
    const { width: w, height: hh } = this.histCanvas;
    c.clearRect(0, 0, w, hh);
    const max = Math.max(...g.hist!.luma.slice(1, -1), 1) * 1.15;
    c.globalCompositeOperation = 'lighter';
    for (const [bins, color] of [[g.hist!.r, '#b0402f'], [g.hist!.g, '#3f8f45'], [g.hist!.b, '#3d62b8']] as const) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(0, hh);
      bins.forEach((v, i) => c.lineTo((i / (bins.length - 1)) * w, hh - Math.min(1, v / max) * (hh - 6)));
      c.lineTo(w, hh);
      c.fill();
    }
    c.globalCompositeOperation = 'source-over';
  }

  private drawDev(g: Game): void {
    const e = g.engine;
    const avg = this.frames.reduce((a, b) => a + b, 0) / this.frames.length;
    const worst = Math.max(...this.frames);
    const r = e.renderer.info.render;
    const t = e.terrain!.counts;
    const m = g.now;
    this.dev.textContent = [
      `${(1 / avg).toFixed(0)} fps   ${(avg * 1000).toFixed(1)} ms, worst ${(worst * 1000).toFixed(0)}`,
      `draw calls ${r.calls}   triangles ${(r.triangles / 1e6).toFixed(2)} M`,
      `chunks ${t.shown} shown, ${t.cached} kept, ${t.waiting} loading`,
      `plants ${e.foliage!.instances}   animals ${g.herd.animals.length}`,
      `picture ${e.pipeline.size.width} x ${e.pipeline.size.height}   geometries ${e.renderer.info.memory.geometries}`,
      `x ${g.player.x.toFixed(0)}  z ${g.player.z.toFixed(0)}  h ${g.player.y.toFixed(0)}`,
      `sun ${m.sun.elevation.toFixed(1)}°   meter EV ${g.rig.meterEv.toFixed(1)}`,
      `seed ${g.save.seedText}`,
    ].join('\n');
  }
}

/** One line about the sun and moon for today, used by the radio and the camp. */
export function almanac(g: Game): string {
  const { latitude, startDay, hours } = g.save;
  const doy = dayOfYear(hours, startDay);
  const sun = sunCrossing(latitude, doy, -0.833);
  const gold = sunCrossing(latitude, doy, 8);
  const blue = sunCrossing(latitude, doy, -7);
  const parts: string[] = [];
  if (sun) parts.push(`Sunrise ${formatHour(sun.rise)}, sunset ${formatHour(sun.set)}.`);
  if (gold && sun) parts.push(`Golden hour until ${formatHour(gold.rise)} and from ${formatHour(gold.set)}.`);
  if (blue && sun) parts.push(`Blue hour from ${formatHour(blue.rise)} and until ${formatHour(blue.set)}.`);
  parts.push(`${moonPhaseName(g.now.moonPhase)}.`);
  return parts.join(' ');
}
