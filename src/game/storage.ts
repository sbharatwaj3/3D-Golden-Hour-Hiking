import { createStore, del, delMany, entries, get, set } from 'idb-keyval';
import type { PhotoRecord } from './album';
import { loadSave, serialise, type SaveGame } from './save';
import { mergeSettings, type Settings } from './settings';

export const SLOTS = 4;

const saves = createStore('golden-hour-trails', 'saves');
const photos = createStore('golden-hour-trails-photos', 'records');
const images = createStore('golden-hour-trails-images', 'images');

/** Everything the game keeps between visits. All of it stays in this browser. */
export const storage = {
  async readSlot(slot: number): Promise<SaveGame | null> {
    const text = await get<string>(`slot-${slot}`, saves);
    if (!text) return null;
    try {
      return loadSave(JSON.parse(text));
    } catch {
      console.warn(`Save slot ${slot} could not be read`);
      return null;
    }
  },
  /** Keeps the previous version as a backup, in case the page closes mid-write. */
  async writeSlot(slot: number, s: SaveGame): Promise<void> {
    const old = await get<string>(`slot-${slot}`, saves);
    if (old) await set(`slot-${slot}-backup`, old, saves);
    await set(`slot-${slot}`, serialise(s), saves);
  },
  async deleteSlot(slot: number): Promise<void> {
    await delMany([`slot-${slot}`, `slot-${slot}-backup`], saves);
    const mine = (await entries<string, PhotoRecord>(photos)).filter(([, p]) => p.slot === slot).map(([k]) => k);
    await delMany(mine, photos);
    await delMany(mine, images);
  },
  async photos(slot: number): Promise<PhotoRecord[]> {
    return (await entries<string, PhotoRecord>(photos)).map(([, p]) => p).filter((p) => p.slot === slot);
  },
  async addPhoto(p: PhotoRecord, image: Blob): Promise<void> {
    await set(p.id, image, images);
    await set(p.id, p, photos);
  },
  updatePhoto: (p: PhotoRecord): Promise<void> => set(p.id, p, photos),
  image: (id: string): Promise<Blob | undefined> => get<Blob>(id, images),
  async deletePhoto(id: string): Promise<void> {
    await del(id, photos);
    await del(id, images);
  },
  async settings(): Promise<Settings> {
    return mergeSettings(await get<unknown>('settings', saves));
  },
  saveSettings: (s: Settings): Promise<void> => set('settings', s, saves),
};
