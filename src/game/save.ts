import { defaultCamera, type CameraState } from '../camera/rig';
import { LENSES } from '../camera/lenses';
import { FILM_STOCKS } from '../camera/film';
import { seedFromString } from '../world/rng';
import type { Purse } from './shop';
import { MAX_STAMINA } from './progression';
import type { QuestLog } from './quests';

export const SAVE_VERSION = 4;

export interface TentCamp {
  id: string;
  name: string;
  x: number;
  z: number;
  day: number;
}

export interface SaveGame {
  version: typeof SAVE_VERSION;
  name: string;
  seedText: string;
  seed: number;
  latitude: number;
  startDay: number;
  /** Hours since midnight of the first day. */
  hours: number;
  /** Real milliseconds, for the slot list. */
  savedAt: number;
  playSeconds: number;
  player: { x: number; z: number; yaw: number; pitch: number };
  stamina: number;
  purse: Purse;
  camera: CameraState;
  quests: QuestLog;
  discovered: string[];
  tents: TentCamp[];
  /** Photo ids, oldest first. */
  album: string[];
  /** Photos sold per magazine this week. */
  sold: { week: number; counts: Record<string, number> };
  contest: { week: number; photo: string | null; judged: boolean };
  daily: { date: string; done: boolean };
  renown: number;
  /** How often each subject has been photographed. */
  subjects: Record<string, number>;
  walked: number;
  tutorial: number;
}

export function newSave(name: string, seedText: string, latitude = 50, startDay = 125): SaveGame {
  return {
    version: SAVE_VERSION,
    name,
    seedText,
    seed: seedFromString(seedText),
    latitude,
    startDay,
    hours: 7.25,
    savedAt: 0,
    playSeconds: 0,
    player: { x: NaN, z: NaN, yaw: 0, pitch: 0 },
    stamina: MAX_STAMINA,
    purse: { money: 80, lenses: ['trailhand'], gear: [], film: { amberline: 1 } },
    camera: defaultCamera(),
    quests: {},
    discovered: [],
    tents: [],
    album: [],
    sold: { week: 0, counts: {} },
    contest: { week: 0, photo: null, judged: false },
    daily: { date: '', done: false },
    renown: 0,
    subjects: {},
    walked: 0,
    tutorial: 0,
  };
}

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});

/**
 * One step per version. Each takes the shape written by version n and returns version n + 1.
 * 1: flat record with `time` in hours, `cash` and plain lens names
 * 2: purse, player position as an object
 * 3: film rolls, camera settings, quests as a list of finished ids
 * 4: quest log with progress, tents, contest, daily challenge and renown
 */
export const MIGRATIONS: Record<number, (s: Loose) => Loose> = {
  1: (s) => {
    const { time, cash, lenses, x, z, seed, ...rest } = s;
    return { ...rest, version: 2, seedText: String(seed ?? 'first-light'), hours: time ?? 7.25, player: { x, z, yaw: 0, pitch: 0 }, purse: { money: cash ?? 0, lenses: lenses ?? ['trailhand'], gear: [] } };
  },
  2: (s) => ({ ...s, version: 3, purse: { ...obj(s.purse), film: {} }, camera: defaultCamera(), done: s.done ?? [] }),
  3: (s) => {
    const { done, ...rest } = s;
    const quests: QuestLog = {};
    for (const id of Array.isArray(done) ? done : []) quests[String(id)] = { keys: ['#0'], day: 0, done: true };
    return { ...rest, version: 4, quests, tents: [], contest: { week: 0, photo: null, judged: false }, daily: { date: '', done: false }, renown: Math.round(Number(obj(s.purse).money ?? 0) / 2) || 0, sold: { week: 0, counts: {} }, subjects: {}, walked: 0, tutorial: 99 };
  },
};

const num = (v: unknown, fallback: number, lo = -Infinity, hi = Infinity): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const str = (v: unknown, fallback: string): string => (typeof v === 'string' && v ? v : fallback);
const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
const counts = (v: unknown): Record<string, number> => Object.fromEntries(Object.entries(obj(v)).filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0).map(([k, n]) => [k, Math.floor(n)]));

/** Upgrades any older save and repairs damaged fields. Returns null when the data is not a save at all. */
export function loadSave(raw: unknown): SaveGame | null {
  let s = obj(raw);
  let v = num(s.version, NaN);
  if (!Number.isInteger(v) || v < 1 || v > SAVE_VERSION) return null;
  while (v < SAVE_VERSION) {
    s = MIGRATIONS[v]!(s);
    v = num(s.version, NaN);
  }
  const seedText = str(s.seedText, 'first-light');
  const d = newSave(str(s.name, 'Hiker'), seedText);
  const purse = obj(s.purse);
  const player = obj(s.player);
  const cam = { ...d.camera, ...(obj(s.camera) as Partial<CameraState>) };
  const lenses = strings(purse.lenses).filter((l) => LENSES.some((k) => k.id === l));
  if (!lenses.includes('trailhand')) lenses.unshift('trailhand');
  if (!lenses.includes(cam.lens)) cam.lens = 'trailhand';
  if (cam.roll && !FILM_STOCKS.some((f) => f.id === cam.roll!.stock)) cam.roll = null;
  if (!cam.roll) cam.medium = 'digital';
  const quests: QuestLog = {};
  for (const [k, q] of Object.entries(obj(s.quests))) {
    const o = obj(q);
    quests[k] = { keys: strings(o.keys), day: num(o.day, 0), done: o.done === true };
  }
  const sold = obj(s.sold);
  const contest = obj(s.contest);
  const daily = obj(s.daily);
  return {
    version: SAVE_VERSION,
    name: d.name,
    seedText,
    seed: seedFromString(seedText),
    latitude: num(s.latitude, d.latitude, -65, 65),
    startDay: num(s.startDay, d.startDay, 1, 365),
    hours: num(s.hours, d.hours, 0),
    savedAt: num(s.savedAt, 0, 0),
    playSeconds: num(s.playSeconds, 0, 0),
    player: { x: num(player.x, NaN), z: num(player.z, NaN), yaw: num(player.yaw, 0), pitch: num(player.pitch, 0, -1.55, 1.55) },
    stamina: num(s.stamina, MAX_STAMINA, 0, MAX_STAMINA),
    purse: { money: Math.floor(num(purse.money, 0, 0)), lenses, gear: strings(purse.gear), film: counts(purse.film) },
    camera: cam,
    quests,
    discovered: strings(s.discovered),
    tents: (Array.isArray(s.tents) ? s.tents : []).map(obj).filter((t) => Number.isFinite(t.x) && Number.isFinite(t.z)).map((t, i) => ({ id: str(t.id, `tent-${i}`), name: str(t.name, 'Tent'), x: t.x as number, z: t.z as number, day: num(t.day, 0) })),
    album: strings(s.album),
    sold: { week: num(sold.week, 0, 0), counts: counts(sold.counts) },
    contest: { week: num(contest.week, 0, 0), photo: typeof contest.photo === 'string' ? contest.photo : null, judged: contest.judged === true },
    daily: { date: typeof daily.date === 'string' ? daily.date : '', done: daily.done === true },
    renown: num(s.renown, 0, 0),
    subjects: counts(s.subjects),
    walked: num(s.walked, 0, 0),
    tutorial: num(s.tutorial, 0, 0),
  };
}

export const serialise = (s: SaveGame): string => JSON.stringify(s);
