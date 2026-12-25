import { formatShutter } from '../camera/exposure';
import { FILM_STOCKS, framesLeft, stockById } from '../camera/film';
import { ALL_PHOTOS, filterAlbum, type AlbumFilter, type PhotoRecord } from '../game/album';
import type { Contest, Judging } from '../game/contest';
import { dailyFor, isoDate } from '../game/daily';
import { download, exportPng, exportPortrait } from '../game/encode';
import type { Camp, Game } from '../game/game';
import { allOffers, MAGAZINES } from '../game/magazines';
import { rankFor } from '../game/progression';
import { isOpen, openChapter, QUESTS } from '../game/quests';
import { ACTIONS, ACTION_LIST, remap, type Action, type Settings } from '../game/settings';
import { canBuy, SHOP } from '../game/shop';
import { storage } from '../game/storage';
import { SPECIES } from '../game/wildlife/species';
import { EDITOR } from '../scoring/editor';
import { starsFor, WEIGHTS, type PartName } from '../scoring/score';
import { formatHour, hoursUntil } from '../sky/clock';
import { sunCrossing } from '../sky/sun';
import { dayOfYear } from '../sky/clock';
import { BIOMES } from '../world/biomes';
import { clear, h, keyName } from './dom';
import { almanac, WEATHER_WORDS } from './hud';
import type { Input } from './input';
import { mapView } from './map';

export type ScreenName = 'map' | 'journal' | 'album' | 'shop' | 'radio' | 'camp' | 'menu' | 'settings' | 'help';

const TABS: [ScreenName, string][] = [['map', 'Map'], ['journal', 'Journal'], ['album', 'Album'], ['shop', 'Shop'], ['radio', 'Weather radio'], ['settings', 'Settings'], ['help', 'How to play'], ['menu', 'Save and leave']];
export const stars = (n: number): string => '★'.repeat(n) + '☆'.repeat(5 - n);
const PART_NAMES: Record<PartName, string> = { composition: 'Composition', light: 'Light', exposure: 'Exposure', sharpness: 'Sharpness', subject: 'Subject', craft: 'Craft' };
const WEATHER_COLORS = { clear: '#f3cf86', haze: '#e5d3ab', cloudy: '#c6c8c0', fog: '#d9dedb', rain: '#8fa9b5', storm: '#8b83a8' } as const;

/** All full-screen pages. One is open at a time. */
export class Screens {
  readonly el = h('div');
  current: ScreenName | null = null;
  private tab = 'quests';
  private filter: AlbumFilter = { ...ALL_PHOTOS };
  private urls: string[] = [];
  game: Game | null = null;

  constructor(private readonly input: Input, private readonly settings: () => Settings, private readonly hooks: { closed(): void; opened(): void; leave(): void; settingsChanged(): void }) {}

  open(name: ScreenName): void {
    if (!this.current) this.hooks.opened();
    this.current = name;
    this.game?.did.add(name);
    this.render();
  }
  close(): void {
    if (!this.current) return;
    this.current = null;
    this.release();
    clear(this.el);
    this.hooks.closed();
  }
  private release(): void {
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
  }

  private frame(title: string, end: (Node | string)[], ...body: (Node | string | null)[]): void {
    this.release();
    clear(this.el);
    const nav = h('nav', null, TABS.map(([id, label]) => h('button', { class: this.current === id ? 'on' : '', onclick: () => this.open(id) }, label)));
    const main = h('main', null, body);
    this.el.append(h('div', { class: 'screen' }, h('div', { class: 'book', role: 'dialog', 'aria-label': title }, h('header', null, h('h2', null, title), h('div', { class: 'end' }, ...end, h('button', { class: 'btn line', onclick: () => this.close() }, 'Close'))), nav, main)));
  }

  render(): void {
    const g = this.game;
    if (!g || !this.current) return;
    switch (this.current) {
      case 'map': return this.map(g);
      case 'journal': return this.journal(g);
      case 'album': return this.album(g);
      case 'shop': return this.shop(g);
      case 'radio': return this.radio(g);
      case 'camp': return this.camp(g);
      case 'settings': return this.settingsPage();
      case 'help': return this.help();
      case 'menu': return this.menu(g);
    }
  }

  private map(g: Game): void {
    const can = !!g.nearCamp;
    const go = (c: Camp): void => {
      this.close();
      void g.travel(c);
    };
    this.frame('Map', [h('span', { class: 'soft' }, `${g.save.discovered.length} of ${g.world.data.pois.length} places found`)],
      h('p', { class: 'soft' }, can ? 'You are at a camp. Pick another camp to walk there; the walk takes time.' : 'Rest at a camp to travel to other camps from here.'), mapView(g, can ? go : null));
  }

  private journal(g: Game): void {
    const tabs: [string, string][] = [['quests', 'Assignments'], ['contest', 'Weekly contest'], ['daily', 'Today'], ['wild', 'Animals'], ['bag', 'Camera bag']];
    const rank = rankFor(g.save.renown);
    const bar = h('div', { class: 'filters' }, tabs.map(([id, t]) => h('button', { class: `btn ${this.tab === id ? '' : 'line'}`, onclick: () => { this.tab = id; this.render(); } }, t)));
    const body = this.tab === 'quests' ? this.quests(g) : this.tab === 'contest' ? this.contest(g) : this.tab === 'daily' ? this.daily(g) : this.tab === 'wild' ? this.wild(g) : this.bag(g);
    this.frame('Journal', [h('span', { class: 'soft' }, `${rank.name}, renown ${g.save.renown}${rank.next ? ` of ${rank.next}` : ''}`)], bar, body);
  }

  private quests(g: Game): HTMLElement {
    const log = g.save.quests;
    const open = QUESTS.filter((q) => isOpen(q, log)).sort((a, b) => Number(log[a.id]?.done ?? false) - Number(log[b.id]?.done ?? false) || b.chapter - a.chapter);
    const more = openChapter(log) < 3;
    return h('div', { class: 'list' },
      open.map((q) => {
        const p = log[q.id];
        const n = p?.done ? q.count : (p?.keys.length ?? 0);
        return h('div', { class: `item ${p?.done ? 'done' : ''}` }, h('div', null, h('h3', null, q.name), h('p', null, q.text)), h('div', { class: 'money' }, p?.done ? 'Done' : `${q.reward} marks`, q.count > 1 && !p?.done ? h('div', { class: 'pips' }, `${n} / ${q.count}`) : null));
      }),
      more ? h('p', { class: 'soft', style: { marginTop: '16px' } }, 'Finish any three from the newest page to open more.') : null);
  }

  private contest(g: Game): HTMLElement {
    const c = g.contest;
    const e = g.save.contest;
    const mine = e.week === c.week && e.photo ? g.photos.find((p) => p.id === e.photo) : null;
    const left = 7 - (Math.floor(g.save.hours / 24) % 7);
    return h('div', null,
      h('h3', null, `Week ${c.week + 1}: "${c.theme.name}"`),
      h('p', null, `Enter one photo that fits the theme. Judging in ${left} ${left === 1 ? 'day' : 'days'}. Prizes: ${c.prizes.join(', ')} marks.`),
      mine ? h('p', null, h('b', null, 'Your entry: '), mine.title, ` (${mine.card.total.toFixed(0)})`) : h('p', { class: 'soft' }, 'No entry yet. Open a photo in the album and choose "Enter contest".'),
      h('h3', { style: { marginTop: '18px' } }, 'On the bench this week'),
      h('div', { class: 'list' }, c.judges.map((j) => h('div', { class: 'item' }, h('div', null, h('b', null, j.name), h('p', null, j.about))))),
      h('h3', { style: { marginTop: '18px' } }, 'Also entering'),
      h('p', null, `${c.rivals.map((r) => r.name).join(', ')}.`));
  }

  private daily(g: Game): HTMLElement {
    const d = dailyFor(isoDate(new Date()));
    const done = g.save.daily.date === d.date && g.save.daily.done;
    return h('div', null,
      h('h3', null, `Challenge for ${d.date}`),
      h('p', null, d.text),
      h('p', null, done ? 'Done. A new one arrives tomorrow.' : `Reward: ${d.reward} marks. You can do it in any world.`),
      h('p', { class: 'soft' }, `Everyone gets the same challenge today. To hike the same land too, start a new game with the seed "${d.seedText}".`),
      h('h3', { style: { marginTop: '18px' } }, 'This world'),
      h('p', null, 'Seed: ', h('b', null, g.save.seedText), '. Give it to a friend and they can walk the same hills.'));
  }

  private wild(g: Game): HTMLElement {
    return h('div', { class: 'list' }, SPECIES.map((s) => {
      const n = g.save.subjects[s.id] ?? 0;
      return h('div', { class: 'item' }, h('div', null, h('h3', null, n ? s.name : 'Not photographed yet'), h('p', null, n ? s.note : `Seen in: ${s.biomes.map((b) => BIOMES.find((k) => k.id === b)!.name.toLowerCase()).join(', ')}.`)), h('div', { class: 'soft' }, `${s.rarity}${n ? `, ${n} ${n === 1 ? 'photo' : 'photos'}` : ''}`));
    }));
  }

  private bag(g: Game): HTMLElement {
    const roll = g.rig.state.roll;
    const film = Object.entries(g.save.purse.film).filter(([, n]) => n > 0);
    return h('div', null,
      h('h3', null, 'In the camera'),
      h('p', null, roll ? `${stockById(roll.stock).name}, ${framesLeft(roll)} of 36 frames left.` : 'No film. The camera shoots digital.'),
      h('p', { class: 'soft' }, 'Digital is free and endless, but editors give more credit for craft on film.'),
      h('h3', null, 'Spare rolls'),
      film.length ? h('div', { class: 'list' }, film.map(([id, n]) => h('div', { class: 'item' }, h('div', null, h('b', null, `${stockById(id).name} x ${n}`), h('p', null, stockById(id).blurb)), h('button', { class: 'btn', onclick: () => { g.loadFilm(id); this.render(); } }, roll && framesLeft(roll) > 0 ? 'Load, and lose the open roll' : 'Load')))) : h('p', { class: 'soft' }, 'None. The shop sells six kinds.'),
      h('h3', { style: { marginTop: '18px' } }, 'Lenses'),
      h('div', { class: 'list' }, SHOP.length ? g.save.purse.lenses.map((l) => { const lens = SHOP.find((s) => s.id === l); const on = g.rig.state.lens === l; return h('div', { class: 'item' }, h('b', null, lens?.name ?? 'Trailhand 24-70 f/4'), h('button', { class: 'btn line', disabled: on, onclick: () => { g.rig.setLens(l); this.render(); } }, on ? 'Mounted' : 'Mount')); }) : []));
  }

  private shop(g: Game): void {
    const p = g.save.purse;
    const row = (kind: 'lens' | 'film' | 'gear') => SHOP.filter((s) => s.kind === kind).map((s) => {
      const no = canBuy(p, s.id);
      const label = no === 'owned' ? 'Owned' : no === 'needs' ? `Needs ${SHOP.find((q) => q.id === s.needs)!.name}` : `${s.price} marks`;
      const swatch = FILM_STOCKS.find((f) => f.id === s.id)?.swatch;
      return h('div', { class: 'item' }, h('div', null, h('b', null, swatch ? h('span', { style: { display: 'inline-block', width: '12px', height: '12px', borderRadius: '2px', background: swatch, marginRight: '8px' } }) : null, s.name, p.film[s.id] ? ` (${p.film[s.id]} in your bag)` : ''), h('p', null, s.blurb)),
        h('button', { class: `btn ${no ? 'line' : 'go'}`, disabled: !!no, onclick: () => { g.purchase(s.id); this.render(); } }, label));
    });
    this.frame('Mail-order shop', [h('span', { class: 'money' }, `${p.money} marks`)], h('h3', null, 'Lenses'), h('div', { class: 'list' }, row('lens')), h('h3', { style: { marginTop: '22px' } }, 'Gear'), h('div', { class: 'list' }, row('gear')), h('h3', { style: { marginTop: '22px' } }, 'Film'), h('div', { class: 'list' }, row('film')));
  }

  private radio(g: Game): void {
    const now = g.save.hours;
    const spells = g.timeline.forecast(now, 12);
    const strip = h('div', { class: 'hours' }, spells.map((s) => h('div', { style: { flex: String(s.end - s.start), background: WEATHER_COLORS[s.state] } }, s.end - s.start > 1 ? WEATHER_WORDS[s.state] : '', h('b', null, s.end - s.start > 0.7 ? formatHour(s.start) : ''))));
    const next = spells[1];
    this.frame('Weather radio', [h('span', { class: 'soft' }, `${g.clock}, ${g.now.season.name.toLowerCase()}`)],
      h('p', null, `Now: ${WEATHER_WORDS[spells[0]!.state].toLowerCase()}, ${Math.round(g.now.temperature)}°.`, next ? ` ${WEATHER_WORDS[next.state]} from ${formatHour(next.start)}.` : ' No change for twelve hours.'),
      strip, h('p', { class: 'soft' }, 'The next twelve hours. This station is never wrong.'),
      h('h3', { style: { marginTop: '18px' } }, 'Light'), h('p', null, almanac(g)),
      h('p', null, `Snow lies above ${Math.round(g.now.season.snowLine / 10) * 10} m.`),
      spells.some((s) => s.state === 'rain' || s.state === 'storm') ? h('p', null, 'Rain on the way. If the sun is low when it clears, turn your back to it and look for a rainbow.') : null);
  }

  private camp(g: Game): void {
    const c = g.nearCamp;
    if (!c) return this.close();
    const { latitude, startDay, hours } = g.save;
    const doy = dayOfYear(hours, startDay);
    const low = sunCrossing(latitude, doy, -7);
    const rise = sunCrossing(latitude, doy, -0.833);
    const gold = sunCrossing(latitude, doy, 7);
    const until = (label: string, hour: number, text: string): HTMLElement => {
      const wait = hoursUntil(hours, ((hour % 24) + 24) % 24);
      return h('div', { class: 'item' }, h('div', null, h('b', null, `${label}, ${formatHour(hour)}`), h('p', null, text)), h('button', { class: 'btn go', onclick: () => { this.close(); void g.sleep(wait); } }, `Sleep ${wait < 1 ? `${Math.round(wait * 60)} min` : `${wait.toFixed(1)} h`}`));
    };
    this.frame(c.name, [h('span', { class: 'soft' }, g.clock)],
      h('div', { class: 'list' },
        low ? until('Before dawn', low.rise, 'Up in the cold, in time for the blue hour.') : null,
        rise ? until('Sunrise', rise.rise - 0.1, 'First light on the peaks.') : null,
        until('Noon', 12, 'Good for walking, plain for pictures.'),
        gold ? until('Golden hour', gold.set, 'The last hour of sun.') : null,
        low ? until('Evening blue hour', rise ? rise.set + 0.4 : low.set, 'After the sun, before the stars.') : null,
        until('Midnight', 24, 'Stars, moths, and sometimes northern lights.')),
      h('p', { class: 'soft', style: { marginTop: '14px' } }, almanac(g)),
      h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: () => this.open('map') }, 'Travel to another camp')));
  }

  // ---- album ----

  private album(g: Game): void {
    const f = this.filter;
    const set = (k: keyof AlbumFilter, v: string): void => {
      this.filter = { ...f, [k]: k === 'minStars' ? Number(v) : k === 'unsold' ? v === 'true' : v };
      this.render();
    };
    const pickList = (k: keyof AlbumFilter, label: string, options: [string, string][]): HTMLElement => h('select', { 'aria-label': label, onchange: (e: Event) => set(k, (e.target as HTMLSelectElement).value) }, options.map(([v, t]) => h('option', { value: v, selected: String(f[k]) === v }, t)));
    const list = filterAlbum(g.photos, f);
    this.frame('Album', [h('span', { class: 'soft' }, `${list.length} of ${g.photos.length} photos`)],
      h('div', { class: 'filters' },
        pickList('sort', 'Order', [['newest', 'Newest first'], ['score', 'Best score'], ['rating', 'My rating']]),
        pickList('minStars', 'Stars', [['0', 'Any stars'], ['3', '3 stars and up'], ['4', '4 stars and up'], ['5', '5 stars']]),
        pickList('subject', 'Subject', [['all', 'Any subject'], ['animal', 'Animals'], ['waterfall', 'Waterfalls'], ['landmark', 'Landmarks'], ['landscape', 'Landscapes']]),
        pickList('phase', 'Light', [['all', 'Any light'], ['golden hour', 'Golden hour'], ['blue hour', 'Blue hour'], ['day', 'Day'], ['night', 'Night']]),
        pickList('biome', 'Place', [['all', 'Any place'], ...BIOMES.map((b): [string, string] => [b.id, b.name])]),
        pickList('medium', 'Medium', [['all', 'Film and digital'], ['film', 'Film'], ['digital', 'Digital']]),
        pickList('unsold', 'Sold', [['false', 'Sold and unsold'], ['true', 'Unsold only']])),
      list.length ? h('div', { class: 'album' }, list.map((p) => h('button', { onclick: () => this.photo(p) }, h('img', { src: p.thumb, alt: p.title, loading: 'lazy' }), h('b', null, p.title), h('span', null, h('i', { class: 'stars' }, stars(p.rating || starsFor(p.card.total))), p.soldTo ? `Sold ${p.soldFor}` : p.card.total.toFixed(0)))))
        : h('p', { class: 'soft' }, g.photos.length ? 'Nothing matches these filters.' : `No photos yet. Raise the camera with ${keyName(this.settings().keys.camera)} and take one.`));
  }

  photo(p: PhotoRecord): void {
    const g = this.game!;
    if (!this.current) this.hooks.opened();
    this.current = 'album';
    const f = p.facts;
    const c = p.card;
    const img = h('img', { class: 'pic', src: p.thumb, alt: p.title });
    let blob: Blob | undefined;
    void storage.image(p.id).then((b) => {
      if (!b) return;
      blob = b;
      const u = URL.createObjectURL(b);
      this.urls.push(u);
      img.src = u;
    });
    const name = p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const save = async (portrait: boolean): Promise<void> => {
      if (!blob) return;
      const r = c.subject.region;
      download(portrait ? await exportPortrait(blob, r?.cx ?? 0.5, r?.cy ?? 0.5) : await exportPng(blob), `${name}${portrait ? '-1080x1350' : ''}.png`);
    };
    const rate = h('div', null, [1, 2, 3, 4, 5].map((n) => h('button', { class: 'rate', 'aria-label': `${n} stars`, onclick: () => { p.rating = p.rating === n ? 0 : n; void storage.updatePhoto(p); this.photo(p); } }, n <= p.rating ? '★' : '☆')), h('span', { class: 'soft' }, ' your rating'));
    const offers = p.soldTo ? h('p', null, `Printed by ${MAGAZINES.find((m) => m.id === p.soldTo)?.name}. They paid ${p.soldFor} marks.`)
      : h('div', { class: 'list' }, allOffers(c, f, g.soldThisWeek()).map((o) => h('div', { class: 'item' }, h('div', null, h('b', null, o.magazine.name), h('p', null, o.magazine.wants)), o.price ? h('button', { class: 'btn go', onclick: () => void g.sell(p, o.magazine.id).then(() => this.photo(p)) }, `Sell for ${o.price}`) : h('span', { class: 'soft' }, 'Not for them'))));
    const entry = g.save.contest;
    const entered = entry.photo === p.id && entry.week === g.contest.week;
    this.frame(p.title, [h('button', { class: 'btn line', onclick: () => this.open('album') }, 'Back to album')],
      h('div', { class: 'detail' },
        h('div', null, img, h('p', { class: 'quote' }, `"${p.feedback}"`), h('p', { class: 'soft' }, `${EDITOR.name}, ${EDITOR.title}`), rate,
          h('div', { class: 'acts' },
            h('button', { class: 'btn', onclick: () => void save(false) }, `Save PNG, ${p.width} x ${p.height}`),
            h('button', { class: 'btn', onclick: () => void save(true) }, 'Save 1080 x 1350 crop'),
            h('button', { class: 'btn line', onclick: () => { this.close(); void g.revisit(p); } }, 'Stand there again'),
            h('button', { class: 'btn line', disabled: entered, onclick: () => { g.enterContest(p); this.photo(p); } }, entered ? 'In the contest' : 'Enter contest'),
            this.deleteButton(g, p))),
        h('div', null, h('div', { style: { display: 'flex', alignItems: 'end', gap: '14px' } }, h('span', { class: 'big' }, c.total.toFixed(0)), h('span', { class: 'stars', style: { fontSize: '20px' } }, stars(starsFor(c.total)))),
          h('div', { class: 'bars' }, (Object.keys(WEIGHTS) as PartName[]).flatMap((k) => { const bar = h('i'); bar.style.setProperty('--v', String(c.parts[k])); return [h('span', null, PART_NAMES[k]), bar, h('b', null, `${(c.parts[k] * WEIGHTS[k]).toFixed(0)}/${WEIGHTS[k]}`)]; })),
          c.moments.length ? h('p', null, h('b', null, 'Moments: '), c.moments.map((m) => `${m.name} +${m.points.toFixed(0)}`).join(', ')) : null,
          h('div', { class: 'spec' }, `${Math.round(f.focal)} mm  f/${f.aperture}  ${formatShutter(f.shutter)}  ISO ${f.iso}`, h('br'), `${f.stock ? stockById(f.stock).name : 'Digital'}, mode ${f.mode}${f.tripod ? ', tripod' : ''}${f.drone ? ', drone' : ''}`, h('br'), `Day ${f.day + 1}, ${formatHour(f.hour)}, ${f.season.toLowerCase()}, ${WEATHER_WORDS[f.weather].toLowerCase()}`),
          h('h3', { style: { marginTop: '18px' } }, 'Offers'), offers)));
  }

  private deleteButton(g: Game, p: PhotoRecord): HTMLElement {
    const b = h('button', { class: 'btn bad' }, 'Delete');
    let sure = false;
    b.onclick = () => {
      if (sure) void g.deletePhoto(p).then(() => this.open('album'));
      sure = true;
      b.textContent = 'Delete for good?';
    };
    return b;
  }

  contestResult(c: Contest, j: Judging, p: PhotoRecord): void {
    if (!this.current) this.hooks.opened();
    this.current = 'journal';
    this.tab = 'contest';
    const place = ['First place', 'Second place', 'Third place'][j.rank - 1] ?? `Number ${j.rank} of 6`;
    this.frame(place, [], h('div', { class: 'detail' }, h('div', null, h('img', { class: 'pic', src: p.thumb, alt: p.title }), h('p', { style: { marginTop: '12px' } }, `"${p.title}", theme "${c.theme.name}". Average ${j.score}.${j.prize ? ` You win ${j.prize} marks.` : ''}`)),
      h('div', { class: 'list' }, j.verdicts.map((v) => h('div', { class: 'item' }, h('div', null, h('b', null, v.judge.name), h('p', null, `"${v.comment}"`)), h('b', { class: 'money' }, v.score.toFixed(0)))))),
      h('h3', { style: { marginTop: '18px' } }, 'The table'), h('p', null, [...c.rivals.map((r) => ({ n: r.name, s: r.score })), { n: 'You', s: j.score }].sort((a, b) => b.s - a.s).map((r, i) => `${i + 1}. ${r.n} ${r.s}`).join('   ')));
  }

  // ---- settings and help ----

  settingsForm(): HTMLElement {
    const s = this.settings();
    const changed = (): void => this.hooks.settingsChanged();
    const slider = (label: string, k: 'look' | 'fov' | 'volume' | 'ambience' | 'effects', lo: number, hi: number, step: number, show: (v: number) => string): HTMLElement => {
      const out = h('small', null, show(s[k]));
      return h('label', { class: 'field' }, h('span', null, `${label} `, out), h('input', { type: 'range', min: String(lo), max: String(hi), step: String(step), value: String(s[k]), oninput: (e: Event) => { s[k] = Number((e.target as HTMLInputElement).value); out.textContent = show(s[k]); changed(); } }));
    };
    const pct = (v: number): string => `${Math.round(v * 100)} %`;
    const choice = (label: string, value: string, options: [string, string][], on: (v: string) => void, note?: string): HTMLElement => h('label', { class: 'field' }, label, h('select', { onchange: (e: Event) => { on((e.target as HTMLSelectElement).value); changed(); } }, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t))), note ? h('small', null, note) : null);
    const check = (label: string, k: 'invertY' | 'headBob' | 'smooth'): HTMLElement => h('label', { class: 'field check' }, h('input', { type: 'checkbox', checked: s[k], onchange: (e: Event) => { s[k] = (e.target as HTMLInputElement).checked; changed(); } }), label);
    const keys = h('div', { class: 'keys' });
    const drawKeys = (): void => {
      clear(keys);
      for (const a of ACTION_LIST) {
        const b: HTMLButtonElement = h('button', { 'aria-label': `Change key for ${ACTIONS[a][0]}`, onclick: () => {
          b.classList.add('wait');
          b.replaceChildren(h('kbd', null, 'press a key'));
          this.input.capture = (code) => {
            if (code !== 'Escape' || a === 'menu') s.keys = remap(s.keys, a as Action, code);
            changed();
            drawKeys();
          };
        } }, h('kbd', null, keyName(s.keys[a])));
        keys.append(h('div', null, ACTIONS[a][0], b));
      }
    };
    drawKeys();
    return h('div', null, h('div', { class: 'two' },
      h('div', null,
        choice('Picture quality', s.quality, [['low', 'Low, for older laptops'], ['medium', 'Medium'], ['high', 'High']], (v) => (s.quality = v as Settings['quality'])),
        check('Draw a little softer when the computer struggles', 'smooth'),
        choice('Photo size', String(s.photoSize), [['1800', '1800 x 1200'], ['2400', '2400 x 1600'], ['3600', '3600 x 2400']], (v) => (s.photoSize = Number(v) as Settings['photoSize']), 'Bigger photos take longer to develop.'),
        slider('Field of view', 'fov', 50, 90, 1, (v) => `${v}°`), slider('Mouse speed', 'look', 0.1, 4, 0.05, (v) => v.toFixed(2)), check('Look up by moving the mouse down', 'invertY'), check('Head bob while walking', 'headBob')),
      h('div', null, slider('Volume', 'volume', 0, 1, 0.01, pct), slider('Wind, water and birds', 'ambience', 0, 1, 0.01, pct), slider('Camera and footsteps', 'effects', 0, 1, 0.01, pct))),
      h('h3', { style: { margin: '10px 0' } }, 'Keys'), h('p', { class: 'soft' }, 'Click a key, then press the new one. If it is taken, the two swap.'), keys);
  }
  private settingsPage(): void {
    this.frame('Settings', [], this.settingsForm());
  }

  private help(): void {
    const k = this.settings().keys;
    const key = (a: Action): HTMLElement => h('kbd', null, keyName(k[a]));
    this.frame('How to play', [],
      h('h3', null, 'Walk'), h('p', null, key('forward'), ' ', key('left'), ' ', key('back'), ' ', key('right'), ' to walk, mouse to look, ', key('sprint'), ' to hurry, ', key('crouch'), ' to move quietly. Animals hear you coming. Rest at camps with ', key('interact'), '.'),
      h('h3', null, 'Frame'), h('p', null, key('camera'), ' or right click raises the camera. The wheel zooms. ', key('rollLeft'), ' ', key('rollRight'), ' levels the horizon. Click to shoot.'),
      h('h3', null, 'Expose'), h('p', null, 'In mode P the camera decides. Turn a dial and it becomes yours: ', key('apertureClose'), ' ', key('apertureOpen'), ' aperture, ', key('shutterFast'), ' ', key('shutterSlow'), ' shutter, ', key('isoDown'), ' ', key('isoUp'), ' ISO, ', key('darker'), ' ', key('brighter'), ' brightness. ', key('mode'), ' changes mode.'),
      h('p', null, 'Low f-numbers blur the background. Slow shutters turn water to silk, but need a tripod (', key('tripod'), '). High ISO sees in the dark and adds noise.'),
      h('h3', null, 'What earns a high score'), h('p', null, 'Light first: be out when the sun is low. Then a level horizon, a subject on a third, a trail or river leading in, clean exposure, and focus where it matters. Rare animals and rare weather add more.'),
      h('h3', null, 'Time'), h('p', null, key('slower'), ' ', key('faster'), ' change how fast time passes. ', key('radio'), ' is the weather radio.'));
  }

  private menu(g: Game): void {
    this.frame('Save and leave', [],
      h('p', null, `${g.save.name}, day ${g.now.day + 1}. ${(g.save.walked / 1000).toFixed(1)} km walked, ${g.photos.length} photos, ${Math.floor(g.save.playSeconds / 60)} minutes played.`),
      h('p', { class: 'soft' }, 'The game also saves by itself every 45 seconds and after every photo.'),
      h('div', { class: 'acts' }, h('button', { class: 'btn go', onclick: () => this.close() }, 'Keep hiking'), h('button', { class: 'btn', onclick: () => void g.store().then(() => { this.close(); }) }, 'Save'), h('button', { class: 'btn line', onclick: () => this.hooks.leave() }, 'Save and go to title')));
  }
}
