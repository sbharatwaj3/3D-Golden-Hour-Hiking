import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkQuests, isOpen, openChapter, questById, QUESTS, type QuestLog, type Shot } from '../src/game/quests';
import { contestFor, judgeEntry, JUDGES } from '../src/game/contest';
import { dailyFor, isoDate } from '../src/game/daily';
import { scorePhoto } from '../src/scoring/score';
import type { ShotFacts } from '../src/scoring/facts';
import { baseFacts, scene, type SceneOptions } from './photoHelpers';

const shot = (f: Partial<ShotFacts> = {}, s: SceneOptions = {}): Shot => {
  const facts = baseFacts(f);
  return { facts, card: scorePhoto(scene(s), facts) };
};
const chapter = (n: number): QuestLog => Object.fromEntries(QUESTS.filter((q) => q.chapter < n).map((q) => [q.id, { keys: ['x'], day: 0, done: true }]));
const animalShot = (species: string, day = 1): Shot => shot({ day }, { animal: { species, x: 0.66, y: 0.66, size: 0.12 } });
const done = (log: QuestLog, id: string): boolean => log[id]?.done === true;

describe('quest list', () => {
  it('has unique ids, rewards and text', () => {
    expect(new Set(QUESTS.map((q) => q.id)).size).toBe(QUESTS.length);
    for (const q of QUESTS) {
      expect(q.reward).toBeGreaterThan(0);
      expect(q.text.length).toBeGreaterThan(10);
      expect(q.count).toBeGreaterThan(0);
    }
  });
  it('has enough to do in every chapter', () => {
    for (const c of [0, 1, 2, 3]) expect(QUESTS.filter((q) => q.chapter === c).length).toBeGreaterThanOrEqual(5);
  });
  it('opens chapters one at a time', () => {
    expect(openChapter({})).toBe(0);
    expect(openChapter(chapter(1))).toBe(1);
    expect(openChapter(chapter(3))).toBe(3);
    expect(isOpen(questById('pale')!, {})).toBe(false);
  });
});

describe('quest checks', () => {
  it('the first photo completes the first quest', () => {
    const r = checkQuests({}, shot());
    expect(r.completed.map((q) => q.id)).toContain('first');
    expect(done(r.log, 'first')).toBe(true);
  });
  it('a quest is only completed once', () => {
    const r = checkQuests({}, shot());
    expect(checkQuests(r.log, shot()).completed.map((q) => q.id)).not.toContain('first');
  });
  it('closed chapters do not count', () => expect(checkQuests({}, animalShot('paleduskhorn')).log.pale).toBeUndefined());
  it.each([
    [{ sunElevation: -5, phase: 'blue hour', shutter: 1, tripod: true }, true],
    [{ sunElevation: -5, phase: 'blue hour', shutter: 0.5, tripod: true }, false],
    [{ sunElevation: 5, phase: 'golden hour', shutter: 2, tripod: true }, false],
  ] as [Partial<ShotFacts>, boolean][])('waterfall at blue hour with a long shutter: %o', (f, ok) => {
    expect(done(checkQuests(chapter(1), shot(f, { waterfall: true })).log, 'silk')).toBe(ok);
  });
  it('three rare animals must be different and on one day', () => {
    let log = chapter(2);
    for (const s of ['bellhoof', 'bellhoof', 'mistwader']) log = checkQuests(log, animalShot(s, 4)).log;
    expect(done(log, 'raretrio')).toBe(false);
    log = checkQuests(log, animalShot('lanternwing', 4)).log;
    expect(done(log, 'raretrio')).toBe(true);
  });
  it('a new day starts the rare trio again', () => {
    let log = chapter(2);
    log = checkQuests(log, animalShot('bellhoof', 4)).log;
    log = checkQuests(log, animalShot('mistwader', 4)).log;
    log = checkQuests(log, animalShot('lanternwing', 5)).log;
    expect(done(log, 'raretrio')).toBe(false);
    expect(log.raretrio!.keys).toEqual(['lanternwing']);
  });
  it('common animals do not count as rare', () => expect(checkQuests(chapter(2), animalShot('duskhorn')).log.raretrio).toBeUndefined());
  it('counts each landscape once', () => {
    let log = chapter(1);
    for (const b of ['meadow', 'meadow', 'forest'] as const) log = checkQuests(log, shot({ biome: b })).log;
    expect(log.biomes!.keys).toHaveLength(2);
  });
  it('lightning, rainbow, film and drone quests notice their shots', () => {
    expect(done(checkQuests(chapter(2), shot({ lightning: 1 })).log, 'bolt')).toBe(true);
    expect(checkQuests(chapter(1), shot({ medium: 'film' })).log.filmroll!.keys).toHaveLength(1);
    expect(checkQuests(chapter(3), shot({ drone: true, pitch: -88 })).log.above!.keys).toHaveLength(1);
  });
  it('does not change the log it was given', () => {
    const log = Object.freeze({}) as QuestLog;
    checkQuests(log, shot());
    expect(log).toEqual({});
  });
  it('progress never goes backwards on the same day', () => fc.assert(fc.property(fc.array(fc.constantFrom('duskhorn', 'bellhoof', 'mistwader', 'embertail', 'lanternwing'), { maxLength: 8 }), (list) => {
    let log = chapter(3);
    let before = 0;
    for (const s of list) {
      log = checkQuests(log, animalShot(s)).log;
      const now = Object.values(log).reduce((t, q) => t + q.keys.length, 0);
      expect(now).toBeGreaterThanOrEqual(before);
      before = now;
    }
  }), { numRuns: 25 }));
});

describe('weekly contest', () => {
  it('is fixed by world and week', () => {
    const strip = (c: ReturnType<typeof contestFor>) => ({ t: c.theme.id, j: c.judges.map((j) => j.id), r: c.rivals });
    expect(strip(contestFor(5, 2))).toEqual(strip(contestFor(5, 2)));
    expect(Array.from({ length: 10 }, (_, w) => contestFor(5, w).theme.id).filter((t, i, a) => a.indexOf(t) === i).length).toBeGreaterThan(3);
  });
  it('seats three different judges and five rivals', () => fc.assert(fc.property(fc.integer(), fc.nat(500), (s, w) => {
    const c = contestFor(s, w);
    expect(new Set(c.judges.map((j) => j.id)).size).toBe(3);
    expect(new Set(c.rivals.map((r) => r.name)).size).toBe(5);
  })));
  it('scores and ranks stay in range', () => fc.assert(fc.property(fc.integer(), fc.nat(50), fc.double({ min: -20, max: 60, noNaN: true }), (seed, w, e) => {
    const r = judgeEntry(contestFor(seed, w), shot({ sunElevation: e }));
    expect(r.score >= 0 && r.score <= 100).toBe(true);
    expect(r.rank >= 1 && r.rank <= 6).toBe(true);
    expect(r.prize).toBeGreaterThanOrEqual(0);
  }), { numRuns: 40 }));
  it('judges have their own taste', () => {
    const c = { ...contestFor(1, 1), judges: JUDGES, theme: { id: 'any', name: 'Any', fits: () => true } };
    const by = (s: Shot, id: string): number => judgeEntry(c, s).verdicts.find((v) => v.judge.id === id)!.score;
    expect(by(shot({ roll: 6 }), 'tobiah')).toBeLessThan(by(shot(), 'tobiah') - 15);
    expect(by(animalShot('embertail'), 'brack')).toBeGreaterThan(by(shot(), 'brack'));
    expect(by(shot({ medium: 'film' }), 'sunniva')).toBeGreaterThan(by(shot(), 'sunniva'));
  });
  it('off-theme pictures lose points', () => {
    const c = contestFor(1, 1);
    const on = judgeEntry({ ...c, theme: { id: 'x', name: 'X', fits: () => true } }, shot());
    const off = judgeEntry({ ...c, theme: { id: 'x', name: 'X', fits: () => false } }, shot());
    expect(off.score).toBeLessThan(on.score);
  });
});

describe('daily challenge', () => {
  it('is the same for everyone on one date', () => {
    expect(dailyFor('2030-05-14').text).toBe(dailyFor('2030-05-14').text);
    expect(dailyFor('2030-05-14').seedText).toBe('daily-2030-05-14');
  });
  it('changes from day to day', () => {
    const texts = new Set(Array.from({ length: 28 }, (_, i) => dailyFor(`2030-02-${String(i + 1).padStart(2, '0')}`).text));
    expect(texts.size).toBeGreaterThan(15);
  });
  it('formats dates', () => expect(isoDate(new Date(2030, 0, 5))).toBe('2030-01-05'));
  it('asks for a fair score', () => fc.assert(fc.property(fc.string(), (d) => {
    const c = dailyFor(d);
    expect(c.target >= 50 && c.target <= 70).toBe(true);
    expect(c.reward).toBeGreaterThan(0);
  })));
});
