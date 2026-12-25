import { clamp } from '../world/math';
import { scoreComposition, type Composition } from './composition';
import type { ShotFacts } from './facts';
import { summariseMask, summariseTones, type PhotoFrame, type Region, type ToneSummary } from './frame';
import { scoreLight, type LightScore } from './light';
import { findSubject, type Subject } from './subject';
import { scoreCraft, scoreExposure, scoreSharpness, type Sharpness } from './technique';

export type PartName = 'composition' | 'light' | 'exposure' | 'sharpness' | 'subject' | 'craft';
export type Weights = Record<PartName, number>;
/** Points each part can earn. They add up to 100; moments come on top. */
export const WEIGHTS: Weights = { composition: 26, light: 22, exposure: 18, sharpness: 16, subject: 12, craft: 6 };
export const MAX_MOMENT = 12;

export interface Moment {
  id: 'lightning' | 'rainbow' | 'aurora' | 'motion' | 'rays' | 'silk';
  name: string;
  points: number;
}

export interface ScoreCard {
  /** 0 to 100. */
  total: number;
  /** Each part from 0 to 1. */
  parts: Record<PartName, number>;
  moments: Moment[];
  moment: number;
  composition: Composition;
  light: LightScore;
  sharpness: Sharpness;
  tones: ToneSummary;
  subject: { kind: Subject['kind']; name: string; region: Region | null; species: string | null };
  skyline: number | null;
}

export function findMoments(f: ShotFacts, s: Subject, silky: boolean): Moment[] {
  const m: Moment[] = [];
  if (f.lightning > 0.1) m.push({ id: 'lightning', name: 'Lightning strike', points: 12 });
  if (f.rainbow > 0.12) m.push({ id: 'rainbow', name: 'Rainbow', points: 4 + 5 * f.rainbow });
  if (f.aurora > 0.15) m.push({ id: 'aurora', name: 'Northern lights', points: 5 + 5 * f.aurora });
  if (s.animal?.moving) m.push({ id: 'motion', name: `${s.name} mid motion`, points: 6 });
  if (f.godRays > 0.45) m.push({ id: 'rays', name: 'Shafts of light', points: 5 * f.godRays });
  if (silky) m.push({ id: 'silk', name: 'Silken water', points: 4 });
  return m;
}

/** Judges a photo. `weights` lets magazines and contest judges care about different things. */
export function scorePhoto(frame: PhotoFrame, facts: ShotFacts, weights: Weights = WEIGHTS): ScoreCard {
  const mask = summariseMask(frame.mask, frame.maskWidth, frame.maskHeight);
  const tones = summariseTones(frame.rgba, frame.width, frame.height);
  const subject = findSubject(mask, facts);
  const composition = scoreComposition(mask, tones, subject.region, facts.roll, facts.drone && facts.pitch < -60);
  const light = scoreLight(facts, tones);
  const sharpness = scoreSharpness(subject, facts, mask.depthLayers);
  const parts: Record<PartName, number> = {
    composition: composition.score,
    light: light.score,
    exposure: scoreExposure(tones, facts),
    sharpness: sharpness.score,
    subject: subject.score,
    craft: scoreCraft(facts, sharpness.silky),
  };
  const moments = findMoments(facts, subject, sharpness.silky);
  const moment = Math.min(MAX_MOMENT, moments.reduce((s, m) => s + m.points, 0));
  return {
    total: combine(parts, moment, weights),
    parts,
    moments,
    moment,
    composition,
    light,
    sharpness,
    tones,
    subject: { kind: subject.kind, name: subject.name, region: subject.region, species: subject.animal?.species ?? null },
    skyline: mask.skyline,
  };
}

/** Weighted total. A picture that is far too dark, bright or blurred cannot be rescued by the rest. */
export function combine(parts: Record<PartName, number>, moment: number, weights: Weights = WEIGHTS): number {
  let sum = 0;
  let max = 0;
  for (const k of Object.keys(weights) as PartName[]) {
    sum += parts[k] * weights[k];
    max += weights[k];
  }
  const base = max > 0 ? (sum / max) * 100 : 0;
  const ruin = Math.min(1, 0.45 + parts.exposure * 1.1) * Math.min(1, 0.55 + parts.sharpness * 1.1);
  return clamp(Math.round((base + moment) * ruin * 10) / 10, 0, 100);
}

export function starsFor(total: number): number {
  return total >= 88 ? 5 : total >= 75 ? 4 : total >= 60 ? 3 : total >= 42 ? 2 : 1;
}
