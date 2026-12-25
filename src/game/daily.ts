import { BIOMES } from '../world/biomes';
import { hashInts, makeRng, seedFromString } from '../world/rng';
import type { Shot } from './quests';

interface Clause {
  text: string;
  test(s: Shot): boolean;
}
const SUBJECT: readonly Clause[] = [
  { text: 'a wild animal', test: (s) => s.card.subject.kind === 'animal' },
  { text: 'a waterfall', test: (s) => s.card.subject.kind === 'waterfall' },
  { text: 'a landmark', test: (s) => s.card.subject.kind === 'landmark' },
  { text: 'an open landscape', test: (s) => s.card.subject.kind === 'landscape' },
  ...BIOMES.map((b): Clause => ({ text: `anything in the ${b.name.toLowerCase()}`, test: (s) => s.facts.biome === b.id })),
];
const TWIST: readonly Clause[] = [
  { text: 'at golden hour', test: (s) => s.facts.phase === 'golden hour' },
  { text: 'at blue hour', test: (s) => s.facts.phase === 'blue hour' },
  { text: 'at 24 mm or wider', test: (s) => s.facts.focal <= 24 },
  { text: 'at 70 mm or longer', test: (s) => s.facts.focal >= 70 },
  { text: 'on film', test: (s) => s.facts.medium === 'film' },
  { text: 'in full manual', test: (s) => s.facts.mode === 'M' },
  { text: 'with a dead level horizon', test: (s) => Math.abs(s.facts.roll) <= 0.3 },
  { text: 'at f/11 or smaller', test: (s) => s.facts.aperture >= 11 },
];

export interface Daily {
  /** ISO date, e.g. 2030-05-14. */
  date: string;
  /** World to hike today. */
  seedText: string;
  text: string;
  target: number;
  reward: number;
  met(s: Shot): boolean;
}

export const isoDate = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The challenge of a calendar day. Everyone who plays on that date gets the same one. */
export function dailyFor(date: string): Daily {
  const rng = makeRng(hashInts(seedFromString(date), 31));
  const a = SUBJECT[Math.floor(rng() * SUBJECT.length)]!;
  const b = TWIST[Math.floor(rng() * TWIST.length)]!;
  const target = 50 + Math.floor(rng() * 5) * 5;
  return { date, seedText: `daily-${date}`, text: `Photograph ${a.text} ${b.text}. Score ${target} or more.`, target, reward: 100 + (target - 50) * 6, met: (s) => a.test(s) && b.test(s) && s.card.total >= target };
}
