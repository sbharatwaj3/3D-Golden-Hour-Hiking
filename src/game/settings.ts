import { clamp } from '../world/math';

/** Actions the player can remap, with their default keys (KeyboardEvent.code). */
export const ACTIONS = {
  forward: ['Walk forward', 'KeyW'],
  back: ['Walk back', 'KeyS'],
  left: ['Step left', 'KeyA'],
  right: ['Step right', 'KeyD'],
  sprint: ['Hurry', 'ShiftLeft'],
  crouch: ['Crouch', 'KeyC'],
  jump: ['Jump', 'Space'],
  interact: ['Use', 'KeyE'],
  camera: ['Raise or lower camera', 'KeyF'],
  shoot: ['Shutter', 'Enter'],
  apertureOpen: ['Aperture wider', 'ArrowDown'],
  apertureClose: ['Aperture narrower', 'ArrowUp'],
  shutterSlow: ['Shutter slower', 'ArrowLeft'],
  shutterFast: ['Shutter faster', 'ArrowRight'],
  isoDown: ['ISO lower', 'Comma'],
  isoUp: ['ISO higher', 'Period'],
  darker: ['Exposure darker', 'Minus'],
  brighter: ['Exposure brighter', 'Equal'],
  cooler: ['White balance cooler', 'BracketLeft'],
  warmer: ['White balance warmer', 'BracketRight'],
  rollLeft: ['Tilt camera left', 'KeyQ'],
  rollRight: ['Tilt camera right', 'KeyE'],
  mode: ['Exposure mode', 'KeyX'],
  autofocus: ['Auto or manual focus', 'KeyV'],
  focusNear: ['Focus nearer', 'KeyZ'],
  focusFar: ['Focus further', 'KeyU'],
  point: ['Move focus point (hold)', 'AltLeft'],
  tripod: ['Tripod', 'KeyT'],
  lens: ['Change lens', 'KeyL'],
  film: ['Film or digital', 'KeyG'],
  timer: ['Self timer', 'KeyY'],
  overlays: ['Overlays', 'KeyH'],
  map: ['Map', 'KeyM'],
  journal: ['Journal', 'KeyJ'],
  album: ['Album', 'KeyP'],
  shop: ['Mail-order shop', 'KeyB'],
  radio: ['Weather radio', 'KeyR'],
  tent: ['Pitch tent', 'KeyN'],
  drone: ['Drone', 'KeyO'],
  slower: ['Time slower', 'Digit1'],
  faster: ['Time faster', 'Digit2'],
  dev: ['Performance overlay', 'F3'],
  menu: ['Menu', 'Escape'],
} as const;
export type Action = keyof typeof ACTIONS;
export const ACTION_LIST = Object.keys(ACTIONS) as Action[];
export type KeyMap = Record<Action, string>;
export const defaultKeys = (): KeyMap => Object.fromEntries(ACTION_LIST.map((a) => [a, ACTIONS[a][1]])) as KeyMap;

/** Actions only live while the camera is up, so they may share keys with walking actions. */
export const CAMERA_ACTIONS: ReadonlySet<Action> = new Set<Action>(['apertureOpen', 'apertureClose', 'shutterSlow', 'shutterFast', 'isoDown', 'isoUp', 'darker', 'brighter', 'cooler', 'warmer', 'rollLeft', 'rollRight', 'mode', 'autofocus', 'focusNear', 'focusFar', 'point', 'timer', 'overlays', 'shoot']);
const WALK_ACTIONS: ReadonlySet<Action> = new Set<Action>(['interact', 'slower', 'faster']);
/** True when two actions are live at the same time and so may not share a key. */
export const clash = (a: Action, b: Action): boolean => !((CAMERA_ACTIONS.has(a) && WALK_ACTIONS.has(b)) || (CAMERA_ACTIONS.has(b) && WALK_ACTIONS.has(a)));

/**
 * Assigns a key. When another action needs that key at the same time, the two keys trade places for
 * every action that uses them. A straight trade can never create a new conflict or an unbound action.
 */
export function remap(keys: KeyMap, action: Action, code: string): KeyMap {
  const old = keys[action];
  if (old === code) return keys;
  const next = { ...keys };
  if (ACTION_LIST.some((a) => a !== action && keys[a] === code && clash(a, action))) {
    for (const a of ACTION_LIST) next[a] = keys[a] === code ? old : keys[a] === old ? code : keys[a];
  }
  next[action] = code;
  return next;
}

export interface Settings {
  quality: 'low' | 'medium' | 'high';
  /** Mouse look speed. */
  look: number;
  invertY: boolean;
  fov: number;
  /** Game minutes per real second. */
  pace: number;
  volume: number;
  ambience: number;
  effects: number;
  /** Photo long edge in pixels. */
  photoSize: 1800 | 2400 | 3600;
  headBob: boolean;
  /** Lower the drawing resolution when frames come late. */
  smooth: boolean;
  keys: KeyMap;
}

export const PACES = [0, 0.25, 0.5, 1, 2, 5, 15] as const;
export const defaultSettings = (): Settings => ({ quality: 'medium', look: 1, invertY: false, fov: 65, pace: 0.5, volume: 0.8, ambience: 0.8, effects: 0.8, photoSize: 2400, headBob: true, smooth: true, keys: defaultKeys() });

/** Reads stored settings, keeping defaults for anything missing or out of range. */
export function mergeSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Settings>;
  const n = (v: unknown, fallback: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
  const keys = { ...d.keys };
  if (r.keys && typeof r.keys === 'object') for (const a of ACTION_LIST) if (typeof r.keys[a] === 'string' && r.keys[a]) keys[a] = r.keys[a];
  return {
    quality: r.quality === 'low' || r.quality === 'high' ? r.quality : 'medium',
    look: n(r.look, d.look, 0.1, 4),
    invertY: r.invertY === true,
    fov: n(r.fov, d.fov, 50, 90),
    pace: (PACES as readonly number[]).includes(r.pace as number) ? r.pace! : d.pace,
    volume: n(r.volume, d.volume, 0, 1),
    ambience: n(r.ambience, d.ambience, 0, 1),
    effects: n(r.effects, d.effects, 0, 1),
    photoSize: r.photoSize === 1800 || r.photoSize === 3600 ? r.photoSize : 2400,
    headBob: r.headBob !== false,
    smooth: r.smooth !== false,
    keys,
  };
}
