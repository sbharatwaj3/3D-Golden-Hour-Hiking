import type { ShotFacts } from '../scoring/facts';
import type { ScoreCard } from '../scoring/score';
import { speciesById } from './wildlife/species';

export interface Shot {
  facts: ShotFacts;
  card: ScoreCard;
}

export interface Quest {
  id: string;
  name: string;
  text: string;
  reward: number;
  /** Quests open in chapters; a chapter opens once enough of the one before is done. */
  chapter: number;
  /** How many matching shots are needed. */
  count: number;
  /** Only shots that match are counted. */
  match(s: Shot): boolean;
  /** Shots with the same key count once, e.g. one per species. */
  distinct?(s: Shot): string;
  /** All matching shots must fall on one game day. */
  sameDay?: boolean;
}

const isRare = (s: Shot): boolean => {
  const id = s.card.subject.species;
  if (!id) return false;
  const r = speciesById(id).rarity;
  return r === 'rare' || r === 'legendary';
};
const ofSpecies = (id: string, min = 0) => (s: Shot): boolean => s.card.subject.species === id && s.card.total >= min;

export const QUESTS: readonly Quest[] = [
  { id: 'first', name: 'First frame', chapter: 0, reward: 40, count: 1, text: 'Take a photo and score at least 30.', match: (s) => s.card.total >= 30 },
  { id: 'gold', name: 'The last hour', chapter: 0, reward: 60, count: 1, text: 'Take a golden hour photo that scores 55 or more.', match: (s) => s.facts.phase === 'golden hour' && s.card.total >= 55 },
  { id: 'level', name: 'Mind the horizon', chapter: 0, reward: 50, count: 3, text: 'Take three photos with a horizon within half a degree of level.', match: (s) => Math.abs(s.facts.roll) <= 0.5 && s.card.skyline !== null },
  { id: 'grazer', name: 'Someone is looking back', chapter: 0, reward: 60, count: 1, text: 'Photograph a Duskhorn.', match: ofSpecies('duskhorn') },
  { id: 'lead', name: 'Follow the line', chapter: 0, reward: 70, count: 1, text: 'Let a trail or river lead into the frame.', match: (s) => s.card.composition.lines > 0.45 },

  { id: 'silk', name: 'Silk at blue hour', chapter: 1, reward: 160, count: 1, text: 'Shoot a waterfall at blue hour with a shutter of 1 second or longer.', match: (s) => s.card.subject.kind === 'waterfall' && s.facts.phase === 'blue hour' && s.facts.shutter >= 1 },
  { id: 'biomes', name: 'Six kinds of quiet', chapter: 1, reward: 200, count: 6, text: 'Take a photo scoring 50 or more in all six landscapes.', match: (s) => s.card.total >= 50, distinct: (s) => s.facts.biome },
  { id: 'fogbank', name: 'Lost and found', chapter: 1, reward: 120, count: 1, text: 'Score 60 or more in thick fog.', match: (s) => s.facts.fog > 0.55 && s.card.total >= 60 },
  { id: 'fox', name: 'Ember in the grass', chapter: 1, reward: 150, count: 1, text: 'Photograph an Embertail, close enough to fill 1 % of the frame.', match: (s) => ofSpecies('embertail')(s) && (s.card.subject.region?.area ?? 0) >= 0.01 },
  { id: 'wide', name: 'Small person, big sky', chapter: 1, reward: 130, count: 1, text: 'Score 65 or more at 20 mm or wider.', match: (s) => s.facts.focal <= 20 && s.card.total >= 65 },
  { id: 'filmroll', name: 'Thirty-six chances', chapter: 1, reward: 140, count: 5, text: 'Take five film photos that score 60 or more.', match: (s) => s.facts.medium === 'film' && s.card.total >= 60 },
  { id: 'backlit', name: 'Into the sun', chapter: 1, reward: 130, count: 1, text: 'Shoot within 25 degrees of a low sun and score 65 or more.', match: (s) => s.facts.sunElevation > 0 && s.facts.sunElevation < 14 && s.facts.sunAngle < 25 && s.card.total >= 65 },
  { id: 'landmarks', name: 'Old markers', chapter: 1, reward: 180, count: 4, text: 'Photograph four different landmarks.', match: (s) => s.card.subject.kind === 'landmark' && !!s.facts.landmark, distinct: (s) => s.facts.landmark ?? '' },

  { id: 'raretrio', name: 'Three in a day', chapter: 2, reward: 420, count: 3, text: 'Photograph three different rare animals in one day.', match: isRare, distinct: (s) => s.card.subject.species ?? '', sameDay: true },
  { id: 'bolt', name: 'One in a thousand', chapter: 2, reward: 350, count: 1, text: 'Catch lightning in the frame.', match: (s) => s.facts.lightning > 0.1 },
  { id: 'bow', name: 'Seven colours', chapter: 2, reward: 260, count: 1, text: 'Photograph a rainbow and score 65 or more.', match: (s) => s.facts.rainbow > 0.12 && s.card.total >= 65 },
  { id: 'motion', name: 'Held breath', chapter: 2, reward: 240, count: 3, text: 'Catch three animals mid motion.', match: (s) => s.card.moments.some((m) => m.id === 'motion') },
  { id: 'stars', name: 'Old light', chapter: 2, reward: 240, count: 1, text: 'Expose for 8 seconds or longer on a tripod under a night sky and score 60.', match: (s) => s.facts.phase === 'night' && s.facts.shutter >= 8 && s.facts.tripod && s.card.total >= 60 },
  { id: 'moth', name: 'Lantern keeper', chapter: 2, reward: 260, count: 1, text: 'Photograph a Lanternwing by its own light.', match: (s) => ofSpecies('lanternwing')(s) && s.facts.phase === 'night' },
  { id: 'portrait', name: 'Eye to eye', chapter: 2, reward: 280, count: 1, text: 'Portrait of a wild animal at f/2.8 or wider, sharp, scoring 75.', match: (s) => s.card.subject.kind === 'animal' && s.facts.aperture <= 2.8 && s.card.sharpness.score > 0.8 && s.card.total >= 75 },

  { id: 'pale', name: 'The one in the fog', chapter: 3, reward: 800, count: 1, text: 'Bring back proof of the Pale Duskhorn.', match: ofSpecies('paleduskhorn') },
  { id: 'aurora', name: 'Curtain call', chapter: 3, reward: 500, count: 1, text: 'Photograph the northern lights.', match: (s) => s.facts.aurora > 0.15 },
  { id: 'above', name: 'Map maker', chapter: 3, reward: 260, count: 3, text: 'Take three drone photos looking straight down that score 55.', match: (s) => s.facts.drone && s.facts.pitch < -60 && s.card.total >= 55 },
  { id: 'seasons', name: 'A year on foot', chapter: 3, reward: 600, count: 4, text: 'Score 65 or more in every season.', match: (s) => s.card.total >= 65, distinct: (s) => s.facts.season },
  { id: 'wall', name: 'On her wall', chapter: 3, reward: 700, count: 3, text: 'Take three photos that score 88 or more.', match: (s) => s.card.total >= 88 },
  { id: 'everyone', name: 'Everyone who lives here', chapter: 3, reward: 900, count: 8, text: 'Photograph every kind of animal.', match: (s) => s.card.subject.kind === 'animal', distinct: (s) => s.card.subject.species ?? '' },
];
export const questById = (id: string): Quest | undefined => QUESTS.find((q) => q.id === id);

export interface QuestProgress {
  /** Keys of counted shots, or plain counters. */
  keys: string[];
  day: number;
  done: boolean;
}
export type QuestLog = Record<string, QuestProgress>;

/** Quests of a chapter open once at least three of the chapter before are done. */
export function openChapter(log: QuestLog): number {
  let c = 0;
  while (c < 3 && QUESTS.filter((q) => q.chapter === c && log[q.id]?.done).length >= 3) c++;
  return c;
}
export const isOpen = (q: Quest, log: QuestLog): boolean => q.chapter <= openChapter(log);

/** Shows a photo to every open quest. Returns the new log and the quests it completed. */
export function checkQuests(log: QuestLog, s: Shot): { log: QuestLog; completed: Quest[] } {
  const next: QuestLog = { ...log };
  const completed: Quest[] = [];
  for (const q of QUESTS) {
    if (!isOpen(q, log)) continue;
    const p = next[q.id] ?? { keys: [], day: s.facts.day, done: false };
    if (p.done || !q.match(s)) continue;
    let keys = q.sameDay && p.day !== s.facts.day ? [] : p.keys;
    const key = q.distinct ? q.distinct(s) : `#${keys.length}`;
    if (!keys.includes(key)) keys = [...keys, key];
    const done = keys.length >= q.count;
    next[q.id] = { keys, day: s.facts.day, done };
    if (done) completed.push(q);
  }
  return { log: next, completed };
}
