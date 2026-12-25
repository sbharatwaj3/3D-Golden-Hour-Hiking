import { clamp } from '../world/math';

export const MAX_STAMINA = 100;

export interface Effort {
  moving: boolean;
  sprinting: boolean;
  /** Rise over run in the walking direction; negative downhill. */
  grade: number;
  /** 1 normal, lower with a better pack. */
  load: number;
}

/** Stamina after `dt` seconds. Standing still restores it; steep climbs and sprints spend it. */
export function updateStamina(stamina: number, e: Effort, dt: number): number {
  const uphill = Math.max(0, e.grade);
  const rate = !e.moving ? 9 : e.sprinting ? -7.5 * e.load - uphill * 9 * e.load : uphill > 0.18 ? -(uphill - 0.18) * 11 * e.load : 3.5;
  return clamp(stamina + rate * dt, 0, MAX_STAMINA);
}

/** Speed multiplier for tired legs and slopes. */
export function paceFactor(stamina: number, grade: number): number {
  const tired = stamina > 20 ? 1 : 0.62 + 0.38 * (stamina / 20);
  return tired * clamp(1 - Math.max(0, grade) * 0.5 - Math.max(0, -grade - 0.5) * 0.25, 0.42, 1);
}

const RANKS = [
  [0, 'Weekend walker'],
  [400, 'Trail regular'],
  [1200, 'Light chaser'],
  [2800, 'Field photographer'],
  [5500, 'Name in the credits'],
  [9000, 'Legend with muddy boots'],
] as const;
/** Renown grows with every good photo; ranks are only for pride. */
export function rankFor(renown: number): { name: string; next: number | null } {
  let i = 0;
  while (i + 1 < RANKS.length && renown >= RANKS[i + 1]![0]) i++;
  return { name: RANKS[i]![1], next: RANKS[i + 1]?.[0] ?? null };
}
/** A best photo of a kind earns full renown; repeats of the same subject earn less. */
export const renownFor = (total: number, repeats: number): number => Math.round((total ** 1.6 / 14) * 0.75 ** Math.min(repeats, 8));
