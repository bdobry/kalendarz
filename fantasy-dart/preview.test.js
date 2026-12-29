// The preview of a battle (public/fantasy-dart/preview.js): on the simulated tournament of the other tests, and on a small
// league made by hand, where every sentence can be checked.
import { describe, it, expect } from 'vitest';
import { buildSnapshot, renderState, liveOf } from './src/league.js';
import { tournament } from './test/fixture.js';
import { oddsInput, runOdds } from '../public/fantasy-dart/odds.js';
import { storyOf } from '../public/fantasy-dart/tape.js';
import { versus, traits, paper, road, why, scores, evidence, played, stakes, spark, note } from '../public/fantasy-dart/preview.js';

const T = s => Date.parse(s), WOMEN = new Set(['beau-greaves', 'fallon-sherrock', 'gemma-hayter', 'lisa-ashton']);
const ctx = (S, me = 1, tapes = {}) => ({ S, tapes, me, story: storyOf, woman: p => WOMEN.has(p), gen: n => n + 'a', short: id => S.players.find(p => p.id === id).name.split(' ').slice(1).join(' ') });

describe('previews of a simulated tournament', () => {
  const f = tournament({ users: 6 });
  const at = t => { const l = f.leagueAt(t), u = l.users[0]; return JSON.parse(renderState(buildSnapshot(l, t), { id: u.id, name: u.name, avatar: u.avatar, code: 'X' }, liveOf(l), t)); };
  const moments = ['2026-12-13T12:00:00Z', '2026-12-22T12:00:00Z', '2026-12-29T12:00:00Z', '2027-01-02T12:00:00Z'].map(s => at(T(s)));
  const open = S => S.matches.filter(m => !m.done && m.p1 && m.p2 && m.owners?.p1.length && m.owners?.p2.length);

  it('have a sentence for everybody and no holes in them, whatever the round', () => {
    let n = 0;
    for (const S of moments) for (const m of open(S)) {
      const X = ctx(S), v = versus(X, m), E = evidence(X, m);
      const said = [...v.flatMap(x => [x.name, x.line]), ...paper(X, m).rows.flatMap(r => [r.label, ...r.s]), ...E.flatMap(e => [e.big, e.text]),
        ...[0, 1].flatMap(s => m.owners[s ? 'p2' : 'p1'].map(o => why(X, m, s, o).text))];
      for (const s of said) { expect(s).toBeTruthy(); expect(s).not.toMatch(/undefined|null|NaN|\[object|  /); }
      expect(E.length).toBeLessThanOrEqual(3);
      expect(new Set(E.map(e => e.k)).size).toBe(E.length);
      for (const r of paper(X, m).rows) for (const b of r.bar) { expect(b).toBeGreaterThan(0); expect(b).toBeLessThanOrEqual(1); }
      n++;
    }
    expect(n).toBeGreaterThan(5);
  });

  it('take the simulation apart: the scores add up, and so do the places', () => {
    const S = moments[2], odds = runOdds(oddsInput(S, T(S.now)), 400);
    for (const sw of odds.swings) {
      const m = S.matches.find(x => x.id === sw.id), need = (S.rounds[m.round].bestOf + 1) / 2, R = played(ctx(S), m, sw, need);
      expect(R.bars.length).toBe(2 * need);
      expect(R.bars.reduce((a, b) => a + b.p, 0)).toBeCloseTo(1, 9);
      expect(R.bars.filter(b => b.side === 0).reduce((a, b) => a + b.p, 0)).toBeCloseTo(R.p, 9);
      for (const [id, l] of Object.entries(sw.place)) l.forEach((p, i) => { if (sw.win[i]) expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9); expect(p[0]).toBeCloseTo(sw.title[id][i], 9); });
      for (const s of stakes(ctx(S), m, odds)) for (const p of [s.now, ...s.p]) { expect(p).toBeGreaterThanOrEqual(0); expect(p).toBeLessThanOrEqual(1 + 1e-9); }
    }
  });
});

describe('a preview made by hand', () => {
  const pl = (id, name, country = 'ENG', seed = null, out = false) => ({ id, name, country, seed, cat: 'out', out });
  const own = (...ids) => ids.map(id => ({ id, role: null }));
  const m = (id, p1, p2, s1, s2, o1, o2, avg = [95, 95], pts = [10, 2]) => ({ id, round: Math.floor(id / 100), p1, p2, s1, s2, done: s1 != null, start: `2026-12-${10 + Math.floor(id / 100) * 5}T12:00:00Z`, planned: null,
    owners: { p1: own(...o1), p2: own(...o2) }, stats: { p1: { avg: avg[0], t180: 3, coPct: 40, co100: 1 }, p2: { avg: avg[1], t180: 3, coPct: 30, co100: 1 } }, pts: { p1: { total: pts[0] }, p2: { total: pts[1] } } });
  const S = {
    rounds: { 3: { bestOf: 7 } },
    players: [pl('beau-greaves', 'Beau Greaves'), pl('rob-cross', 'Rob Cross', 'ENG', 24), pl('james-wade', 'James Wade', 'ENG', 8, true), pl('jan-kos', 'Jan Kos', 'POL', 21, true), pl('al-low', 'Al Low', 'ENG', null, true), pl('bo-mid', 'Bo Mid', 'ENG', null, true)],
    matches: [
      m(101, 'james-wade', 'beau-greaves', 0, 3, [3], []), m(102, 'rob-cross', 'al-low', 3, 0, [1], [2, 3]), m(103, 'jan-kos', 'bo-mid', 3, 1, [2], []),
      m(201, 'beau-greaves', 'bo-mid', 3, 2, [3], []), m(202, 'rob-cross', 'al-low', 3, 0, [1], [3]),
      m(301, 'beau-greaves', 'rob-cross', null, null, [3, 4], [1, 2]), m(302, 'jan-kos', 'bo-mid', 0, 4, [], []),
    ],
    standings: [
      { id: 3, name: 'C', rank: 1, total: 100, byPlayer: { 'beau-greaves': 20 }, moves: [{ r: 2, in: 'beau-greaves', out: 'james-wade' }], squad: { picks: ['beau-greaves'] } },
      { id: 4, name: 'D', rank: 2, total: 90, byPlayer: { 'beau-greaves': 5 }, moves: [], squad: { picks: ['bo-mid'] } },
      { id: 1, name: 'A', rank: 3, total: 40, byPlayer: { 'rob-cross': 20 }, moves: [], squad: { picks: ['rob-cross'] } },
      { id: 2, name: 'B', rank: 4, total: 30, byPlayer: { 'rob-cross': 10 }, moves: [{ r: 2, in: 'rob-cross', out: 'jan-kos' }], squad: { picks: ['rob-cross', 'al-low'] } },
    ],
  };
  const X = ctx(S), M = S.matches[5];

  it('names each darter by what he has done here', () => {
    expect(versus(X, M).map(v => [v.name, v.line])).toEqual([['Pogromczyni gigantów', '#8 Wade do domu, 3:0'], ['Czołg', '6:0 w setach, bez straty']]);
    expect(traits(X, 'jan-kos').map(t => t.k)).not.toContain('clean');
    expect(note('beau-greaves', 4)).toBe('pierwsza kobieta w 1/8 finału MŚ');
    expect(note('beau-greaves', 3)).toBe('');
  });
  it('compares the numbers, a lost set being a minus', () => {
    const lost = paper(X, M).rows.find(r => r.label === 'stracone sety');
    expect(lost).toMatchObject({ s: ['2', '0'], w: 1 });
  });
  it('says how a manager got his darter', () => {
    expect(why(X, M, 0, { id: 3, role: null }).text).toBe('Wade → Greaves przed 2. rundą. Przewaga nad resztą: 10 pkt.');
    expect(why(X, M, 0, { id: 4, role: 'c' }).text).toBe('Kapitan, punkty ×2. Świeży transfer z tego okna.');
    expect(why(X, M, 1, { id: 1, role: null }).text).toBe('W składzie od 1. rundy, wtedy bez konkurencji. To 50% całego dorobku.');
    expect(why(X, M, 1, { id: 2, role: null }).text).toBe('Kos → Cross przed 2. rundą. Polak oddany bez żalu.');
  });
  it('puts the strongest facts in the file, and none about a Pole who was already out', () => {
    expect(evidence(X, M).map(e => e.k)).toEqual(['pole', 'left', 'band']);
    expect(evidence(X, M)[0]).toMatchObject({ who: [2], big: 'Polak za Crossa', text: 'Jan Kos sprzedany przed 2. rundą, choć był jeszcze w grze. W zamian +10 pkt.' });
    const gone = structuredClone(S); gone.standings[3].moves[0].r = 4;
    expect(evidence(ctx(gone), M).map(e => e.k)).not.toContain('pole');
    expect(why(ctx(gone), M, 1, { id: 2, role: null }).text).toMatch(/Żałoba po Kosu zakończona/);
  });
  it('remembers who beat whom, from the matches with the two on opposite sides', () => {
    expect(scores(X, M)[0]).toMatchObject({ a: 3, b: 1, wa: 0, wb: 2, last: { id: 202 } });
    expect(scores(X, M).some(x => x.a === 4)).toBe(false);
  });
  it('sees the road from the darter’s own side', () => {
    expect(road(X, 'beau-greaves').map(r => [r.opp, r.won, r.lost])).toEqual([['james-wade', 3, 0], ['bo-mid', 3, 2]]);
    expect(spark([.5, .2, .9], 'red')).toMatch(/^<svg[^]*<circle[^]*<\/svg>$/);
  });
});
