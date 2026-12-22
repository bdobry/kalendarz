// The tape of a match: the server's checks (src/tape.js) and the pictures made from it (public/fantasy-dart/tape.js),
// on a real match: Joe Hunt – Archie Self 2:3, 21 Dec 2026.
import { describe, it, expect } from 'vitest';
import { cleanTape } from './src/tape.js';
import { POINTS, playerPoints } from './src/scoring.js';
import { SETS, STATS } from './test/tape-sample.js';
import { chances, moments, pointSteps, chanceSvg, stepsSvg, storyOf, miniSvg } from '../public/fantasy-dart/tape.js';

const m = { id: 213, round: 2, p1: 'joe-hunt', p2: 'archie-self', done: true, s1: 2, s2: 3, stats: STATS };
const fmt = n => (n > 0 ? '+' : '') + n;

describe('the tape of a match', () => {
  it('is taken when it adds up to the result, whichever player is on the left', () => {
    const { legs, error } = cleanTape({ left: 'joe-hunt', sets: SETS }, m);
    expect(error).toBeUndefined();
    expect(legs.length).toBe(22);
    expect(legs[20]).toMatchObject({ set: 5, w: 1, first: 0, co: 130 });
    const flip = SETS.map(s => s.replace(/(\d+)([-:])(\d+)/g, '$3$2$1'));
    expect(cleanTape({ left: 'archie-self', sets: flip }, m).legs).toEqual(legs);
  });
  it('is refused when anything does not fit', () => {
    const no = (body, x = m) => cleanTape({ left: 'joe-hunt', sets: SETS, ...body }, x).error;
    expect(no({ left: 'archie-self' })).toMatch(/W setach/);
    expect(no({ left: 'nikt' })).toMatch(/left/);
    expect(no({ sets: SETS.slice(1) })).toMatch(/5 setów/);
    expect(no({ sets: [SETS[0].replace('361:401', '371:401'), ...SETS.slice(1)] })).toMatch(/set 1, leg 1/);
    expect(no({ sets: [SETS[0].replace(/ 3-2 .*/, ''), ...SETS.slice(1)] })).toMatch(/koniec seta/);
    expect(no({ sets: ['<b>', ...SETS.slice(1)] })).toMatch(/niezrozumiałe/);
    expect(no({}, { ...m, stats: { ...STATS, p2: { ...STATS.p2, t180: 5 } } })).toMatch(/t180/);
    expect(no({}, { ...m, done: false })).toMatch(/wyniku/);
  });
  it('gives the chance after every visit, from even to certain, and the finishes that mattered', () => {
    const { legs } = cleanTape({ left: 'joe-hunt', sets: SETS }, m), line = chances(legs, 3);
    expect(line[0].p).toBeCloseTo(.5, 1);
    expect(line[line.length - 1]).toMatchObject({ p: 0, sets: [2, 3] });
    expect(line.every(x => x.p >= 0 && x.p <= 1)).toBe(true);
    expect(moments(line).map(x => line[x.i].co)).toEqual([128, 90, 130]);
    expect(storyOf(line)).toMatch(/^Powrót z \d+% szans$/);
    expect(storyOf(chances(legs.filter(g => [2, 4, 5].includes(g.set)), 3))).toBeTruthy();
    expect(miniSvg(line, moments(line)[0].i)).not.toMatch(/NaN|undefined/);
    expect(chanceSvg(line, ['Hunt', 'Self'], moments(line), 'x')).not.toMatch(/NaN|undefined/);
  });
  it('splits the points of both sides into sets without losing any', () => {
    const { legs } = cleanTape({ left: 'joe-hunt', sets: SETS }, m);
    for (const side of [0, 1]) {
      const pts = playerPoints(m, side + 1), steps = pointSteps(legs, side, pts, POINTS, fmt);
      expect(steps.reduce((s, x) => s + x.d, 0)).toBe(pts.total);
      expect(stepsSvg(steps, pts.total, fmt)).not.toMatch(/NaN|undefined/);
    }
    expect(pointSteps(legs, 1, playerPoints(m, 2), POINTS, fmt).map(s => s.d)).toEqual([-1, 2, 1, 5, 4, 3]);
  });
});
