import { hashInts } from '../world/rng';
import type { ShotFacts } from './facts';
import type { ScoreCard } from './score';

export const EDITOR = { name: 'Odile Marsh', title: 'photo editor, retired twice' } as const;

interface Remark {
  /** How much it matters. */
  weight: number;
  good: boolean;
  text: string[];
}

function remarks(c: ScoreCard, f: ShotFacts): Remark[] {
  const r: Remark[] = [];
  const good = (weight: number, ...text: string[]): void => void r.push({ weight, good: true, text });
  const bad = (weight: number, ...text: string[]): void => void r.push({ weight, good: false, text });
  const tilt = Math.round(Math.abs(f.roll) * 10) / 10;
  const degrees = tilt === 1 ? '1 degree' : `${tilt >= 2 ? Math.round(tilt) : tilt} degrees`;
  const name = c.subject.name;

  for (const m of c.moments) {
    if (m.id === 'lightning') good(1.6, 'you caught lightning. People wait years for that', 'that bolt is right where the eye wants it');
    if (m.id === 'rainbow') good(1.2, 'the rainbow is real and you were ready for it');
    if (m.id === 'aurora') good(1.4, 'the northern lights danced and you held still');
    if (m.id === 'motion') good(1.15, `the ${name} caught mid motion gives it life`, `that split second of the ${name} moving is the whole picture`);
    if (m.id === 'rays') good(1.0, 'those shafts of light do half the work for you');
    if (m.id === 'silk') good(0.95, 'the water runs like silk, a fine use of a slow shutter');
  }
  if (f.fog > 0.5 && f.sunElevation > -8) good(0.92, 'the fog clears away everything that does not matter', 'quiet, grey and just right. Fog suits you');
  if (c.light.golden > 0.6) good(0.9 + 0.2 * c.light.backlight, 'great light', 'that last hour of sun is doing you favours', 'lovely warm light');
  else if (c.light.blue > 0.6) good(0.9, 'the blue hour suits you', 'cool, quiet light. I like it');
  else if (c.parts.light < 0.42 && f.phase === 'night') bad(0.75, 'the night swallowed it; wait for stars, a moon or a clear cold sky');
  else if (c.parts.light < 0.42) bad(0.75, 'the light is flat; come back when the sun is low', 'midday light is hard on everything. Try the edges of the day');
  if (c.light.backlight > 0.6 && c.light.golden > 0.4) good(0.7, 'shooting into the sun was brave and it paid off');

  if (c.composition.level < 0.86) bad(0.75 + (1 - c.composition.level), `the horizon tilts ${degrees}`, `your horizon leans ${degrees}, and I felt it in my neck`);
  if (c.composition.lines > 0.5) good(0.85, 'the path leads me right into the frame', 'that line walks my eye exactly where it should go');
  if (c.composition.thirds > 0.85 && c.subject.kind !== 'landscape') good(0.7, `the ${name} sits just where it should`);
  if (c.composition.thirds < 0.35) bad(0.7, c.subject.kind === 'landscape' ? 'the skyline cuts the frame in half; give the sky or the land the bigger share' : `the ${name} feels lost where it is; try it on a third`);
  if (c.composition.balance < 0.4) bad(0.45, 'all the weight sits on one side');
  if (c.composition.depth > 0.9) good(0.45, 'near, middle and far all have something to say');

  if (c.tones.highlights > 0.06) bad(0.6 + Math.min(0.5, c.tones.highlights * 2), 'the highlights are gone; pull the exposure down a stop', 'the bright parts burned out');
  else if (c.parts.exposure < 0.55) bad(0.95, c.tones.mean < 0.3 ? 'it is too dark to read; open up or slow down' : 'it is washed out; close down a little');
  else if (c.parts.exposure > 0.93) good(0.35, 'exposure is spot on');

  if (c.sharpness.cause === 'shake') bad(1.0, `it is soft from hand shake; ${f.focal >= 100 ? 'long lenses need fast shutters or a tripod' : 'use the tripod or a faster shutter'}`);
  if (c.sharpness.cause === 'focus') bad(1.0, c.subject.kind === 'landscape' ? 'part of the view is out of focus; stop down or focus further in' : `the focus missed the ${name}`);
  if (c.sharpness.cause === 'motion') bad(0.8, `the ${name} moved faster than your shutter`);
  if (c.sharpness.score > 0.95 && c.subject.kind === 'animal') good(0.6, `the ${name} is tack sharp`);

  if (c.subject.kind === 'animal' && (c.subject.region?.area ?? 0) < 0.004) bad(0.65, `the ${name} is a speck; get closer or reach for a longer lens`);
  if (c.subject.kind === 'animal' && c.parts.subject > 0.8) good(1.1, `a ${name}! I have three on file and yours is better`, `a ${name}, and it stayed for you`);
  if (f.medium === 'film' && c.total > 60) good(0.3, 'and you did it on film');
  return r.sort((a, b) => b.weight - a.weight);
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A short written note about a photo. The same photo always gets the same words. */
export function feedback(c: ScoreCard, f: ShotFacts, seed = 0): string {
  const all = remarks(c, f);
  const pickText = (r: Remark, k: number): string => r.text[hashInts(seed, k, Math.round(c.total * 10)) % r.text.length]!;
  const good = all.filter((r) => r.good);
  const bad = all.filter((r) => !r.good);
  const verdict = c.total >= 88 ? 'This one goes on my wall.' : c.total >= 75 ? 'I would run this.' : c.total >= 60 ? 'Solid work.' : c.total >= 42 ? 'Close. Go back and try again.' : 'Keep walking, keep looking.';
  if (good.length && bad.length) return `${capital(pickText(good[0]!, 1))}, but ${pickText(bad[0]!, 2)}. ${verdict}`;
  if (good.length > 1) return `${capital(pickText(good[0]!, 1))}. ${capital(pickText(good[1]!, 3))}. ${verdict}`;
  if (good.length) return `${capital(pickText(good[0]!, 1))}. ${verdict}`;
  if (bad.length > 1) return `${capital(pickText(bad[0]!, 2))}. Also, ${pickText(bad[1]!, 4)}. ${verdict}`;
  if (bad.length) return `${capital(pickText(bad[0]!, 2))}. ${verdict}`;
  return `Clean and honest, but nothing in it surprised me. ${verdict}`;
}
