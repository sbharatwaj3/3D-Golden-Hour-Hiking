import { hashInts, makeRng } from '../world/rng';
import { BIOMES } from '../world/biomes';
import { combine, type Weights } from '../scoring/score';
import type { Shot } from './quests';

/** A contest judge: own taste, own words. */
export interface Judge {
  id: string;
  name: string;
  about: string;
  weights: Weights;
  /** Points added or taken for personal reasons. */
  whim(s: Shot): number;
  praise: string;
  shrug: string;
}

export const JUDGES: readonly Judge[] = [
  { id: 'tobiah', name: 'Tobiah Quill', about: 'Retired surveyor. Owns eleven spirit levels.', weights: { composition: 48, light: 10, exposure: 18, sharpness: 18, subject: 4, craft: 2 }, whim: (s) => (Math.abs(s.facts.roll) < 0.3 ? 4 : Math.abs(s.facts.roll) > 2 ? -10 : 0), praise: 'Straight, true and measured. I checked.', shrug: 'I put a ruler on it. The ruler was sad.' },
  { id: 'wilhelmina', name: 'Wilhelmina Fogg', about: 'Weather diarist. Cries at sunsets, also at drizzle.', weights: { composition: 14, light: 54, exposure: 10, sharpness: 4, subject: 12, craft: 6 }, whim: (s) => (s.card.moment > 0 ? 6 : 0) + (s.facts.sunElevation > 25 ? -6 : 0), praise: 'Oh, the light. I had to sit down.', shrug: 'Where was the weather? I felt nothing on my cheeks.' },
  { id: 'brack', name: 'Brack Oduya', about: 'Tracks animals for a living. Speaks in short sentences.', weights: { composition: 14, light: 10, exposure: 14, sharpness: 30, subject: 30, craft: 2 }, whim: (s) => (s.card.subject.kind === 'animal' ? 10 : -8), praise: 'Good animal. Sharp eye. Yours too.', shrug: 'Nice hill. Hills do not run.' },
  { id: 'sunniva', name: 'Sunniva Pell', about: 'Darkroom printer with purple fingers.', weights: { composition: 22, light: 20, exposure: 24, sharpness: 6, subject: 4, craft: 24 }, whim: (s) => (s.facts.medium === 'film' ? 8 : -5), praise: 'I can smell the fixer. Wonderful.', shrug: 'Technically a photograph.' },
  { id: 'pip', name: 'Pip Larkin-Moss', about: 'Nine years old. Won the seat in a raffle.', weights: { composition: 10, light: 20, exposure: 12, sharpness: 10, subject: 46, craft: 2 }, whim: (s) => (s.facts.rainbow > 0.1 || s.facts.lightning > 0 || s.facts.aurora > 0.1 ? 14 : 0) + (s.card.subject.species ? 6 : 0), praise: 'This is the BEST one. Can I keep it?', shrug: 'It needs a fox in it.' },
];

export interface Theme {
  id: string;
  name: string;
  fits(s: Shot): boolean;
}
const THEMES: readonly Theme[] = [
  { id: 'golden', name: 'The last light', fits: (s) => s.facts.phase === 'golden hour' },
  { id: 'blue', name: 'After the sun', fits: (s) => s.facts.phase === 'blue hour' || s.facts.phase === 'night' },
  { id: 'wild', name: 'Neighbours', fits: (s) => s.card.subject.kind === 'animal' },
  { id: 'water', name: 'Moving water', fits: (s) => s.card.subject.kind === 'waterfall' || s.card.composition.lines > 0.4 },
  { id: 'weather', name: 'Bad weather, good picture', fits: (s) => s.facts.rain > 0.2 || s.facts.fog > 0.4 || s.facts.weather === 'storm' },
  { id: 'slow', name: 'Taking your time', fits: (s) => s.facts.shutter >= 0.5 },
  ...BIOMES.map((b): Theme => ({ id: `in-${b.id}`, name: `Postcards: ${b.name.toLowerCase()}`, fits: (s) => s.facts.biome === b.id })),
];

const RIVALS = ['Alder Birdwhistle', 'Marguerite Oake', 'The Hollis Twins', 'Juno Thackeray', 'Dov Sandlin', 'Petra Nightingale-Wu', 'Cormac Vane', 'Ilse Brandywine'] as const;

export interface Contest {
  week: number;
  theme: Theme;
  judges: readonly Judge[];
  rivals: { name: string; score: number }[];
  prizes: readonly [number, number, number];
}

/** The contest of a game week: always the same for the same world and week. */
export function contestFor(seed: number, week: number): Contest {
  const rng = makeRng(hashInts(seed, week, 6161));
  const judges = [...JUDGES];
  while (judges.length > 3) judges.splice(Math.floor(rng() * judges.length), 1);
  const names = [...RIVALS];
  const strength = Math.min(1, week / 10);
  const rivals = Array.from({ length: 5 }, () => ({ name: names.splice(Math.floor(rng() * names.length), 1)[0]!, score: Math.round((42 + strength * 16 + rng() * 34) * 10) / 10 })).sort((a, b) => b.score - a.score);
  return { week, theme: THEMES[Math.floor(rng() * THEMES.length)]!, judges, rivals, prizes: [420 + Math.round(strength * 8) * 20, 200, 90] };
}

export interface Verdict {
  judge: Judge;
  score: number;
  comment: string;
}
export interface Judging {
  verdicts: Verdict[];
  score: number;
  /** 1 is the winner. */
  rank: number;
  prize: number;
  onTheme: boolean;
}

export function judgeEntry(c: Contest, s: Shot): Judging {
  const onTheme = c.theme.fits(s);
  const verdicts = c.judges.map((judge) => {
    const raw = combine(s.card.parts, s.card.moment, judge.weights) + judge.whim(s) - (onTheme ? 0 : 18);
    const score = Math.round(Math.max(0, Math.min(100, raw)) * 10) / 10;
    return { judge, score, comment: !onTheme ? `Lovely, perhaps, but the theme was "${c.theme.name}".` : score >= 66 ? judge.praise : judge.shrug };
  });
  const score = Math.round((verdicts.reduce((t, v) => t + v.score, 0) / verdicts.length) * 10) / 10;
  const rank = 1 + c.rivals.filter((r) => r.score > score).length;
  return { verdicts, score, rank, prize: c.prizes[rank - 1] ?? 0, onTheme };
}
