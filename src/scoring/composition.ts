import { clamp01 } from '../world/math';
import type { MaskSummary, Region, ToneSummary } from './frame';

const THIRDS = [1 / 3, 2 / 3] as const;

/** 1 on a rule-of-thirds crossing, falling to 0 in the far corners and dead centre scoring in between. */
export function thirdsScore(cx: number, cy: number): number {
  let d = Infinity;
  for (const x of THIRDS) for (const y of THIRDS) d = Math.min(d, Math.hypot(cx - x, cy - y));
  return clamp01(1 - Math.max(0, d - 0.04) / 0.34);
}

/** How well the skyline sits on a third (or, for reflections, exactly in the middle). */
export function skylineScore(y: number, mirror: boolean): number {
  const third = Math.min(Math.abs(y - 1 / 3), Math.abs(y - 2 / 3));
  const d = mirror ? Math.min(third, Math.abs(y - 0.5)) : third;
  return clamp01(1 - Math.max(0, d - 0.03) / 0.24);
}

/** Level horizon: 1 when straight, always falling as the tilt grows. */
export const levelScore = (roll: number): number => Math.exp(-((Math.abs(roll) / 4) ** 1.5));

/** Trail or river that enters low in the frame, travels up it and narrows towards the distance. */
export function leadingLineScore(lines: MaskSummary['lines'], target: { x: number; y: number }): number {
  const h = lines.length;
  let best = 0;
  let from = -1;
  for (let y = h; y >= 0; y--) {
    const has = y > 0 && !!lines[y - 1];
    if (has && from < 0) from = y - 1;
    if (!has && from >= 0) {
      const to = y;
      const bottom = lines[from]!;
      const top = lines[Math.min(h - 1, to)] ?? bottom;
      const span = (from - to) / h;
      const enters = clamp01((from / h - 0.55) / 0.35);
      const narrows = clamp01((bottom.w - top.w) / Math.max(0.02, bottom.w) / 0.6);
      const aims = clamp01(1 - Math.abs(top.x - target.x) / 0.45);
      best = Math.max(best, clamp01(span / 0.38) * (0.35 + 0.3 * narrows + 0.35 * aims) * (0.4 + 0.6 * enters));
      from = -1;
    }
  }
  return best;
}

/** Visual weight near the middle feels calm; a subject off to one side wants something opposite. */
export function balanceScore(t: Pick<ToneSummary, 'weightX' | 'weightY'>): number {
  return clamp01(1 - Math.max(0, Math.hypot((t.weightX - 0.5) * 1.2, t.weightY - 0.5) - 0.05) / 0.3);
}

/** Foreground, middle and background all present. */
export const depthScore = (layers: readonly number[]): number => clamp01(layers.reduce((s, v) => s + Math.min(v, 0.12) / 0.12, 0) / 3);

export interface Composition {
  score: number;
  thirds: number;
  level: number;
  lines: number;
  balance: number;
  depth: number;
}

export function scoreComposition(mask: MaskSummary, tones: ToneSummary, subject: Region | null, roll: number, topDown: boolean): Composition {
  const water = mask.regions.get(3)?.area ?? 0;
  const skyline = mask.skyline === null ? null : skylineScore(mask.skyline, water > 0.18);
  const place = subject ? thirdsScore(subject.cx, subject.cy) : null;
  // A small subject is judged by where it stands; an open landscape by where its skyline runs.
  const thirds = place === null ? (skyline ?? 0.45) : skyline === null ? place : place * 0.7 + skyline * 0.3;
  const aim = subject ? { x: subject.cx, y: subject.cy } : { x: 0.5, y: mask.skyline ?? 0.4 };
  const lines = leadingLineScore(mask.lines, aim);
  const balance = balanceScore(tones);
  const depth = topDown ? 0.75 : depthScore(mask.depthLayers);
  // Seen from straight above there is no horizon to tilt.
  const level = topDown ? 1 : levelScore(roll);
  // Lines are a gift, not a duty: they lift the score but their absence only costs a little.
  const score = clamp01(level * 0.34 + thirds * 0.3 + balance * 0.13 + depth * 0.13 + 0.1 * lines + 0.12 * lines);
  return { score, thirds, level, lines, balance, depth };
}
