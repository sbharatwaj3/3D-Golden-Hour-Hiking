import { dailyFor, isoDate } from '../game/daily';
import { newSave, type SaveGame } from '../game/save';
import { SLOTS, storage } from '../game/storage';
import { dayIndex } from '../sky/clock';
import { randomSeedText } from '../world/names';
import { paintBackdrop } from './backdrop';
import { clear, h } from './dom';

/** Opening page: save slots, a new hike, and settings. */
export class TitleScreen {
  readonly el = h('div', { class: 'title' });
  private readonly canvas = h('canvas');
  private readonly inner = h('div', { class: 'inner' });

  constructor(private readonly start: (slot: number, save: SaveGame) => void, private readonly settingsForm: () => HTMLElement) {
    this.el.append(this.canvas, this.inner);
    addEventListener('resize', () => {
      if (this.el.isConnected) paintBackdrop(this.canvas);
    });
  }

  async show(): Promise<void> {
    paintBackdrop(this.canvas);
    const saves = await Promise.all(Array.from({ length: SLOTS }, (_, i) => storage.readSlot(i)));
    const free = saves.findIndex((s) => !s);
    const today = dailyFor(isoDate(new Date()));
    clear(this.inner);
    this.inner.append(
      h('h1', null, 'Golden Hour Trails'),
      h('div', null,
        matchMedia('(any-pointer: fine)').matches ? null : h('p', { class: 'needs' }, 'This game needs a computer with a mouse and keyboard, or a gamepad.'),
        h('div', { class: 'slots' }, saves.map((s, i) => s
          ? h('button', { class: 'slot', onclick: () => this.start(i, s) }, h('b', null, s.name), h('span', null, `Day ${dayIndex(s.hours) + 1}, ${s.album.length} photos`), h('small', null, `Seed ${s.seedText}`))
          : h('button', { class: 'slot', onclick: () => this.create(i) }, h('b', null, 'New hike'), h('small', null, 'Empty notebook')))),
        h('div', { class: 'foot', style: { marginTop: '14px' } },
          h('button', { class: 'btn go', disabled: free < 0, title: today.text, onclick: () => this.create(free, today.seedText) }, "Hike today's world"),
          h('button', { class: 'btn line', onclick: () => this.panel('Settings', this.settingsForm()) }, 'Settings'),
          saves.some(Boolean) ? h('button', { class: 'btn line', onclick: () => this.manage(saves) }, 'Delete a hike') : null)));
  }

  private panel(title: string, ...body: Node[]): void {
    const box = h('div', { class: 'screen' }, h('div', { class: 'book plain', role: 'dialog', 'aria-label': title }, h('header', null, h('h2', null, title), h('div', { class: 'end' }, h('button', { class: 'btn line', onclick: () => box.remove() }, 'Close'))), h('main', null, body)));
    this.el.append(box);
  }

  private manage(saves: (SaveGame | null)[]): void {
    this.panel('Delete a hike', h('p', null, 'This removes the hike and all its photos from this browser. It cannot be undone.'), h('div', { class: 'list' }, saves.map((s, i) => {
      if (!s) return null;
      let sure = false;
      const b = h('button', { class: 'btn bad', onclick: () => {
        if (sure) void storage.deleteSlot(i).then(() => { this.el.querySelector('.screen')?.remove(); void this.show(); });
        sure = true;
        b.textContent = 'Really delete?';
      } }, 'Delete');
      return h('div', { class: 'item' }, h('div', null, h('b', null, s.name), h('p', null, `${s.album.length} photos, seed ${s.seedText}`)), b);
    })));
  }

  private create(slot: number, seedText = randomSeedText(Math.random)): void {
    const name = h('input', { type: 'text', value: 'Morning walker', maxLength: 28 });
    const seed = h('input', { type: 'text', value: seedText, maxLength: 40 });
    const lat = h('select', null, [[35, 'Warm south, short dusk'], [50, 'Mild middle'], [62, 'Far north, long golden hours'], [-42, 'Southern hemisphere']].map(([v, t]) => h('option', { value: String(v), selected: v === 50 }, String(t))));
    const season = h('select', null, [[125, 'Spring'], [195, 'Summer'], [280, 'Autumn'], [15, 'Winter']].map(([v, t]) => h('option', { value: String(v) }, String(t))));
    const go = (): void => {
      const latitude = Number(lat.value);
      const day = Number(season.value);
      this.start(slot, newSave(name.value.trim() || 'Hiker', seed.value.trim() || seedText, latitude, latitude < 0 ? ((day + 182) % 365) + 1 : day));
    };
    this.panel('New hike',
      h('label', { class: 'field' }, 'Your name', name),
      h('label', { class: 'field' }, 'World seed', seed, h('small', null, 'The same words always make the same world. Share them, or type a friend\'s.')),
      h('div', { class: 'two' }, h('label', { class: 'field' }, 'Where in the world', lat, h('small', null, 'Sets the path of the sun.')), h('label', { class: 'field' }, 'Season', season, h('small', null, 'Seasons turn as days pass.'))),
      h('button', { class: 'btn go', onclick: go }, 'Start walking'));
    name.focus();
    name.select();
  }
}
