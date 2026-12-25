import { combine, type PartName, type ScoreCard, type Weights } from '../scoring/score';
import type { ShotFacts } from '../scoring/facts';

export interface Magazine {
  id: string;
  name: string;
  motto: string;
  weights: Weights;
  /** Lowest score it will print. */
  bar: number;
  /** Payment for a perfect picture. */
  rate: number;
  /** Extra taste on top of the weights: a multiplier around 1. */
  taste(c: ScoreCard, f: ShotFacts): number;
  wants: string;
}

const w = (composition: number, light: number, exposure: number, sharpness: number, subject: number, craft: number): Weights => ({ composition, light, exposure, sharpness, subject, craft });

export const MAGAZINES: readonly Magazine[] = [
  { id: 'trailpost', name: 'The Trail Post', motto: 'News from the switchbacks', weights: w(26, 18, 22, 20, 10, 4), bar: 40, rate: 90, wants: 'Honest landscapes. Pays little, prints a lot.', taste: (c) => (c.subject.kind === 'landscape' ? 1.1 : 1) },
  { id: 'furrow', name: 'Fur & Feather Quarterly', motto: 'Patience, published', weights: w(18, 14, 14, 24, 28, 2), bar: 55, rate: 210, wants: 'Wild animals, sharp and close. The rarer the better.', taste: (c) => (c.subject.kind === 'animal' ? 1.3 : 0.35) },
  { id: 'longlight', name: 'The Long Light', motto: 'Edited by Odile Marsh', weights: w(26, 36, 14, 10, 8, 6), bar: 65, rate: 260, wants: 'Golden hour, blue hour, weather with a temper.', taste: (c, f) => (f.phase === 'golden hour' || f.phase === 'blue hour' ? 1.15 : 0.75) + (c.moment > 4 ? 0.15 : 0) },
  { id: 'emulsion', name: 'Slow Emulsion', motto: 'Film only. We can tell.', weights: w(26, 22, 14, 10, 8, 20), bar: 60, rate: 240, wants: 'Pictures made on film, by hand.', taste: (_c, f) => (f.medium === 'film' ? 1.2 : 0) },
  { id: 'skyline', name: 'Weather & Wonder', motto: 'Look up', weights: w(22, 30, 14, 12, 16, 6), bar: 58, rate: 280, wants: 'Storms, rainbows, stars and northern lights.', taste: (_c, f) => 0.55 + Math.min(0.8, Math.max(f.lightning, f.rainbow, f.aurora, f.weather === 'storm' ? 0.5 : 0, f.sunElevation < -12 ? 0.55 : 0)) },
];
export const magazineById = (id: string): Magazine | undefined => MAGAZINES.find((m) => m.id === id);

export interface Offer {
  magazine: Magazine;
  /** The magazine's own score, 0 to 100. */
  score: number;
  /** 0 when it turns the picture down. */
  price: number;
}

/** What a magazine would pay. `sold` is how many similar pictures it already took; it grows bored. */
export function offerFor(m: Magazine, c: ScoreCard, f: ShotFacts, sold = 0): Offer {
  const score = combine(c.parts as Record<PartName, number>, c.moment, m.weights);
  const taste = m.taste(c, f);
  const quality = Math.max(0, (score - m.bar) / (100 - m.bar));
  const price = score >= m.bar && taste > 0.4 ? Math.max(5, Math.round((m.rate * (0.22 + 0.78 * quality ** 1.3) * taste * 0.82 ** Math.max(0, sold)) / 5) * 5) : 0;
  return { magazine: m, score, price };
}

export const allOffers = (c: ScoreCard, f: ShotFacts, soldTo: Readonly<Record<string, number>> = {}): Offer[] => MAGAZINES.map((m) => offerFor(m, c, f, soldTo[m.id] ?? 0)).sort((a, b) => b.price - a.price);
