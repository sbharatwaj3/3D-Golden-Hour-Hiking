import { Ambience } from './audio/ambience';
import { Game, type GameEvents } from './game/game';
import type { SaveGame } from './game/save';
import { defaultSettings, type Action, type Settings } from './game/settings';
import { storage } from './game/storage';
import { Engine } from './render/engine';
import { starsFor } from './scoring/score';
import { h } from './ui/dom';
import { Hud } from './ui/hud';
import { Input } from './ui/input';
import { drawLightDiagram } from './ui/lightDiagram';
import { Screens, stars, type ScreenName } from './ui/screens';
import { TitleScreen } from './ui/title';
import { Tutorial } from './ui/tutorial';
import { FramePacer } from './render/pacer';
import { WorldPool, type WorkerLike } from './workers/pool';
import { formatShutter } from './camera/exposure';
import { keyName } from './ui/dom';
import type { PhotoRecord } from './game/album';

const SCREEN_KEYS: Partial<Record<Action, ScreenName>> = { map: 'map', journal: 'journal', album: 'album', shop: 'shop', radio: 'radio', menu: 'menu' };

/** Ties the engine, the running game and the interface together. */
export class App {
  readonly engine: Engine;
  readonly input: Input;
  readonly sound = new Ambience();
  readonly pool: WorldPool;
  settings: Settings = defaultSettings();
  game: Game | null = null;
  private readonly hud: Hud;
  readonly screens: Screens;
  private readonly title: TitleScreen;
  private readonly tutorial = new Tutorial();
  private readonly toasts = h('div', { class: 'toasts' });
  private readonly developing = h('div', { class: 'developing' }, 'Developing', h('i'));
  private readonly count = h('div', { class: 'count' });
  private readonly loading = h('div', { class: 'loading' }, h('span'), h('i'));
  private readonly print = h('div');
  private readonly revisit = h('div');
  private readonly pacer = new FramePacer();
  private last = 0;
  private still = 0;
  private printTimer = 0;
  private opening = false;
  ready = false;

  constructor(canvas: HTMLCanvasElement, private readonly ui: HTMLElement) {
    this.engine = new Engine(canvas);
    this.input = new Input(canvas, this.settings.keys);
    const workers = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    this.pool = new WorldPool(() => new Worker(new URL('./workers/world.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike, workers);
    this.hud = new Hud(() => this.settings.keys);
    this.screens = new Screens(this.input, () => this.settings, {
      opened: () => this.menuState(true),
      closed: () => this.menuState(false),
      leave: () => void this.leave(),
      settingsChanged: () => this.applySettings(),
    });
    this.title = new TitleScreen((slot, save) => void this.play(slot, save), () => this.screens.settingsForm());
    this.input.onMenuKey = (a) => this.menuKey(a);
    for (const e of [this.hud.el, this.tutorial.el, this.developing, this.count, this.print, this.revisit, this.toasts, this.screens.el, this.loading]) ui.append(e);
    this.hud.el.style.display = this.tutorial.el.style.display = this.developing.style.display = this.count.style.display = this.loading.style.display = 'none';
    addEventListener('resize', () => this.engine.resize(innerWidth, innerHeight));
    addEventListener('pointerdown', () => this.sound.start());
    addEventListener('keydown', () => this.sound.start());
    addEventListener('visibilitychange', () => {
      if (document.hidden) void this.game?.store();
    });
    document.addEventListener('pointerlockchange', () => {
      // Esc frees the mouse; treat that as asking for the menu.
      if (!this.input.locked && this.game && !this.screens.current && !this.game.paused && !this.game.replay && !this.opening) this.screens.open('menu');
    });
  }

  async start(): Promise<void> {
    this.settings = await storage.settings();
    this.applySettings(false);
    this.engine.resize(innerWidth, innerHeight);
    this.ui.append(this.title.el);
    await this.title.show();
    this.ready = true;
    requestAnimationFrame(this.frame);
  }

  private quality: Settings['quality'] | null = null;
  private applySettings(store = true): void {
    this.input.keys = this.settings.keys;
    if (this.quality !== this.settings.quality || (!this.settings.smooth && this.pacer.scale < 1)) {
      this.quality = this.settings.quality;
      this.pacer.reset();
      this.engine.setPace(1);
      this.engine.setQuality(this.quality);
    }
    if (this.game) this.game.settings = this.settings;
    if (store) void storage.saveSettings(this.settings);
  }

  private menuState(open: boolean): void {
    this.input.menuOpen = open;
    this.input.releaseAll();
    if (this.game) this.game.paused = open;
    if (open) this.input.unlock();
    else if (this.game) this.input.lock();
  }

  private menuKey(a: Action): void {
    const s = SCREEN_KEYS[a];
    if (a === 'menu' || s === this.screens.current) this.screens.close();
    else if (s) this.screens.open(s);
  }

  private readonly events: GameEvents = {
    toast: (text, kind = 'plain') => {
      const t = h('div', { class: `toast ${kind}` }, text);
      this.toasts.append(t);
      while (this.toasts.children.length > 4) this.toasts.firstChild!.remove();
      setTimeout(() => t.remove(), kind === 'place' ? 4200 : 3400);
    },
    photoReady: (p, quests, daily) => {
      this.showPrint(p, [...quests.map((q) => `Assignment done: ${q.name}, ${q.reward} marks`), ...(daily ? [`Daily challenge done, ${daily.reward} marks`] : [])]);
    },
    contestJudged: (c, j, p) => this.screens.contestResult(c, j, p),
    developing: (f) => {
      this.developing.style.display = f === null ? 'none' : '';
      if (f !== null) (this.developing.lastChild as HTMLElement).style.transform = `scaleX(${f})`;
      if (f !== null && f < 0.2) this.hud.flash();
    },
    countdown: (n) => {
      this.count.style.display = n === null ? 'none' : '';
      this.count.textContent = String(n ?? '');
    },
    loading: (text, f = 0) => {
      this.loading.style.display = text === null ? 'none' : '';
      if (text !== null) this.loading.firstChild!.textContent = text;
      (this.loading.lastChild as HTMLElement).style.transform = `scaleX(${f})`;
    },
  };

  private showPrint(p: PhotoRecord, won: string[]): void {
    this.print.replaceChildren(h('div', { class: 'print' },
      h('img', { src: p.thumb, alt: p.title }),
      h('div', { class: 'row' }, h('b', null, p.title), h('span', { class: 'total' }, p.card.total.toFixed(0))),
      h('div', { class: 'stars' }, stars(starsFor(p.card.total))),
      h('p', null, `"${p.feedback}"`),
      won.map((w) => h('div', { class: 'won' }, w)),
      h('div', { class: 'hint' }, h('kbd', null, keyName(this.settings.keys.album)), ' opens the album')));
    clearTimeout(this.printTimer);
    this.printTimer = window.setTimeout(() => this.print.replaceChildren(), 9000);
  }

  async play(slot: number, save: SaveGame): Promise<void> {
    if (this.opening) return;
    this.opening = true;
    this.title.el.remove();
    this.events.loading('Raising mountains', 0);
    this.sound.start();
    const game = new Game(save, slot, this.engine, this.input, this.sound, this.settings, this.events);
    try {
      await game.open(this.pool);
      this.game = game;
      this.screens.game = game;
      await game.store();
      this.hud.el.style.display = '';
      this.tutorial.reset();
      this.input.releaseAll();
      this.input.lock();
    } catch (e) {
      console.error(e);
      this.events.loading(null);
      this.ui.append(this.title.el);
      this.events.toast('That world could not be opened.');
    } finally {
      this.opening = false;
    }
  }

  private async leave(): Promise<void> {
    const g = this.game;
    if (!g) return;
    this.game = null;
    this.screens.close();
    this.input.unlock();
    await g.close();
    this.screens.game = null;
    this.hud.el.style.display = this.tutorial.el.style.display = 'none';
    this.print.replaceChildren();
    this.revisit.replaceChildren();
    this.ui.append(this.title.el);
    await this.title.show();
  }

  private readonly frame = (t: number): void => {
    requestAnimationFrame(this.frame);
    const real = (t - this.last) / 1000 || 0;
    const dt = Math.min(0.1, real);
    this.last = t;
    const g = this.game;
    if (!g || this.opening) return;
    if (g.busy || g.settling) return;
    if (this.settings.smooth && !g.paused && this.pacer.update(real)) this.engine.setPace(this.pacer.scale);
    this.input.poll(dt);
    if (!g.paused && !g.replay) this.gameKeys(g);
    if (g.replay && (this.input.take('menu') || this.input.take('camera'))) void this.endRevisit();
    // A menu covers most of the picture, so the world behind it is redrawn only now and then.
    this.still = g.paused ? this.still - dt : 0;
    if (this.still <= 0) {
      if (g.paused) this.still = 0.8;
      g.update(dt);
    }
    this.hud.update(g, dt);
    this.tutorial.update(g, this.settings.keys);
    this.showRevisit(g);
    this.input.endFrame();
  };

  private gameKeys(g: Game): void {
    const i = this.input;
    if (i.take('dev')) this.hud.showDev = !this.hud.showDev;
    if (i.take('interact') && g.nearCamp) this.screens.open('camp');
    if (i.take('tent')) g.pitchTent();
    if (i.take('slower')) g.setPace(-1);
    if (i.take('faster')) g.setPace(1);
    for (const [a, s] of Object.entries(SCREEN_KEYS) as [Action, ScreenName][]) if (i.take(a)) this.screens.open(s);
  }

  // ---- replay card ----

  private revisitShown = false;
  private showRevisit(g: Game): void {
    if (!!g.replay === this.revisitShown) return;
    this.revisitShown = !!g.replay;
    this.revisit.replaceChildren();
    if (!g.replay) return;
    const p = g.photos.find((q) => q.pose === g.replay!.pose);
    if (!p) return;
    this.input.unlock();
    this.print.replaceChildren();
    const c = h('canvas');
    drawLightDiagram(c, p, g.save.latitude, g.save.startDay);
    const f = p.facts;
    this.revisit.append(h('div', { class: 'revisit' }, h('h3', { style: { font: '400 21px var(--display)', margin: '0 0 4px' } }, p.title),
      h('div', { class: 'spec' }, `${Math.round(f.focal)} mm  f/${f.aperture}  ${formatShutter(f.shutter)}  ISO ${f.iso}`, h('br'), `Focus ${f.focus > 900 ? 'infinity' : `${f.focus.toFixed(1)} m`}, mode ${f.mode}`), c,
      h('p', { style: { margin: '0 0 10px' }, class: 'soft' }, 'The sun\'s path that day. Gold is golden hour, blue is blue hour, the wedge is your view.'),
      h('button', { class: 'btn go', onclick: () => void this.endRevisit() }, 'Back to now')));
  }
  private async endRevisit(): Promise<void> {
    await this.game?.endReplay();
    this.input.lock();
  }
}
