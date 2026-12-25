import type { ShotFacts } from '../scoring/facts';
import type { ScoreCard } from '../scoring/score';
import { starsFor } from '../scoring/score';

/** Where the camera stood, so a shot can be visited again. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  hours: number;
}

export interface PhotoRecord {
  id: string;
  /** Save slot it belongs to. */
  slot: number;
  /** Title such as "Embertail at golden hour". */
  title: string;
  takenAt: number;
  width: number;
  height: number;
  facts: ShotFacts;
  card: ScoreCard;
  feedback: string;
  pose: Pose;
  /** Player's own rating, 0 to 5. */
  rating: number;
  /** Magazine it was sold to. */
  soldTo: string | null;
  soldFor: number;
  /** Small JPEG as a data URL. */
  thumb: string;
}

export interface AlbumFilter {
  minStars: number;
  subject: 'all' | 'animal' | 'waterfall' | 'landmark' | 'landscape';
  phase: 'all' | 'golden hour' | 'blue hour' | 'day' | 'night';
  biome: string;
  medium: 'all' | 'film' | 'digital';
  unsold: boolean;
  sort: 'newest' | 'score' | 'rating';
}
export const ALL_PHOTOS: AlbumFilter = { minStars: 0, subject: 'all', phase: 'all', biome: 'all', medium: 'all', unsold: false, sort: 'newest' };

export function filterAlbum(photos: readonly PhotoRecord[], f: AlbumFilter): PhotoRecord[] {
  const kept = photos.filter(
    (p) =>
      Math.max(p.rating, starsFor(p.card.total)) >= f.minStars &&
      (f.subject === 'all' || p.card.subject.kind === f.subject) &&
      (f.phase === 'all' || p.facts.phase === f.phase) &&
      (f.biome === 'all' || p.facts.biome === f.biome) &&
      (f.medium === 'all' || p.facts.medium === f.medium) &&
      (!f.unsold || !p.soldTo),
  );
  const newest = (a: PhotoRecord, b: PhotoRecord): number => b.takenAt - a.takenAt;
  return kept.sort(f.sort === 'score' ? (a, b) => b.card.total - a.card.total || newest(a, b) : f.sort === 'rating' ? (a, b) => b.rating - a.rating || newest(a, b) : newest);
}

const AIR: Record<ShotFacts['weather'], string> = { clear: '', haze: ' in the haze', cloudy: ' under cloud', fog: ' in fog', rain: ' in rain', storm: ' in a storm' };
export function titleFor(c: ScoreCard, f: ShotFacts, biomeName: string): string {
  const what = c.subject.kind === 'landscape' ? biomeName : c.subject.kind === 'waterfall' ? (f.place ?? 'Waterfall') : c.subject.name;
  const when = f.phase === 'day' ? AIR[f.weather] || ' by day' : ` at ${f.phase}`;
  return what.charAt(0).toUpperCase() + what.slice(1) + when;
}
