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
  it('is a chance that behaves: symmetric, continuous between legs, better with less left, for every length of a match', () => {
    // a made-up match to `need` sets, seeded so that it is the same every time
    const play = (need, seed) => {
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), legs = [], S = [0, 0];
      for (let set = 1, start = 0; Math.max(...S) < need; set++, start = 1 - start) {
        const L = [0, 0], last = S[0] === need - 1 && S[1] === need - 1;
        for (let first = start; !(Math.max(...L) >= 3 && (!last || Math.abs(L[0] - L[1]) >= 2 || Math.max(...L) === 6)); first = 1 - first) {
          const left = [501, 501], v = [];
          let t = first;
          while (left[t] > 170 || rnd() < .6) { left[t] = Math.max(2, left[t] - Math.floor(rnd() * 181)); v.push([...left]); t = 1 - t; }
          L[t]++; legs.push({ set, w: t, first, co: left[t], v });
        }
        S[L[0] > L[1] ? 0 : 1]++;
      }
      return legs;
    };
    for (const need of [3, 4, 5, 6, 7]) for (let seed = 1; seed <= 20; seed++) {
      const legs = play(need, seed * 7919), line = chances(legs, need, [3, null]);
      const swap = chances(legs.map(g => ({ ...g, w: 1 - g.w, first: 1 - g.first, v: g.v.map(([a, b]) => [b, a]) })), need, [null, 3]);
      line.forEach((x, i) => {
        expect(x.p).toBeGreaterThanOrEqual(0); expect(x.p).toBeLessThanOrEqual(1);
        expect(swap[i].p).toBeCloseTo(1 - x.p, 9);
        if (x.start && i) expect(x.p).toBeCloseTo(line[i - 1].p, 9);
        if (i < line.length - 1) expect(x.p > 0 && x.p < 1).toBe(true);
      });
      const e = line[line.length - 1];
      expect(e.p).toBe(e.w === 0 ? 1 : 0);
      expect(Math.max(...e.sets)).toBe(need);
    }
    // one point of the line, for any score left to both: the same three visits before it, so the same form
    const p = (a, b, next) => { const v = [[501, 401], [401, 401], [401, 301], [a, 301], [a, b]]; return chances([{ set: 1, w: next, first: 1, co: 2, v: next ? [...v, [a, b]] : v }], 3)[next ? 6 : 5].p; };
    for (const next of [0, 1]) for (let b = 2; b <= 170; b += 7) for (let a = 3; a <= 170; a++) expect(p(a - 1, b, next)).toBeGreaterThanOrEqual(p(a, b, next) - 1e-12);
    expect(p(32, 100, 0)).toBeGreaterThan(p(32, 100, 1));
  });
  it('starts from the seeding, and knows the deciding set needs two clear legs in the 1st round too', () => {
    const { legs } = cleanTape({ left: 'joe-hunt', sets: SETS }, m), first = s => chances(legs, 3, s)[0].p;
    expect(first([1, null])).toBeGreaterThan(first([20, null]));
    expect(first([20, null])).toBeGreaterThan(first([]));
    expect(first([1, 2]) - first([])).toBeLessThan(.1);
    const long = [0, 0, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0].map((w, i) => ({ set: i < 3 ? 1 : i < 6 ? 2 : 3, w, first: i % 2, co: 40, v: [[40, 40]] }));
    const line = chances(long, 2), ends = line.filter(x => x.end);
    expect(ends[ends.length - 1]).toMatchObject({ p: 1, legs: [6, 5] });
    expect(ends.slice(0, -1).every(x => x.p > .05 && x.p < .95)).toBe(true);
  });
  it('calls it a comeback only when the winner was behind or nearly out in the decider, a surprise when he was only weaker on paper', () => {
    // [set, chance of p1, sets after it] …, p1 wins
    const line = (...x) => x.map(([set, p, sets]) => ({ set, p, ...(sets && { sets, end: true, w: 0 }) }));
    expect(storyOf(line([1, .5], [1, .3, [0, 1]], [2, .2], [2, .5, [1, 1]], [3, .7, [2, 1]], [4, 1, [3, 1]]))).toBe('Powrót z 20% szans');
    expect(storyOf(line([1, .6], [1, .7, [1, 0]], [2, .5, [1, 1]], [3, .7, [2, 1]], [4, .5, [2, 2]], [5, .1], [5, 1, [3, 2]]))).toBe('Powrót z 10% szans');
    expect(storyOf(line([1, .29], [1, .18], [1, .4, [1, 0]], [2, .6, [2, 0]], [3, .5, [2, 1]], [4, 1, [3, 1]]))).toBe('Niespodzianka z 29% szans');
    expect(storyOf(line([1, .5], [1, .22], [1, .6, [1, 0]], [2, .8, [2, 0]], [3, 1, [3, 0]]))).toBe('Bez straty seta');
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
