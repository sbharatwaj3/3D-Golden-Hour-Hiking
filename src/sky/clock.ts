import { mod } from '../world/math';

/** Days of the year that pass per game day, so a full year of seasons fits into about three game months. */
export const DAYS_PER_DAY = 4;

/** Game time is one number: hours since midnight of day zero. */
export const dayIndex = (hours: number): number => Math.floor(hours / 24);
export const hourOfDay = (hours: number): number => mod(hours, 24);
export const dayOfYear = (hours: number, startDay: number): number => 1 + mod(startDay - 1 + dayIndex(hours) * DAYS_PER_DAY, 365);
export const weekIndex = (hours: number): number => Math.floor(dayIndex(hours) / 7);

export function formatHour(hour: number): string {
  const total = Math.floor(mod(hour, 24) * 60 + 1e-6);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Hours to skip so the clock next reads `target`. Always more than zero and at most 24. */
export function hoursUntil(hours: number, target: number): number {
  const d = mod(target - hourOfDay(hours), 24);
  return d < 1e-6 ? 24 : d;
}

/** Shutter time in seconds as game hours at a given pace (game minutes per real second). */
export const advance = (hours: number, realSeconds: number, minutesPerSecond: number): number => hours + (realSeconds * minutesPerSecond) / 60;
