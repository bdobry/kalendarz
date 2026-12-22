// The chances of the league (public/fantasy-dart/odds.js), on the simulated tournament of the other tests.
import { describe, it, expect } from 'vitest';
import { buildSnapshot, renderState, liveOf } from './src/league.js';
import { tournament } from './test/fixture.js';
import { oddsInput, hashOf, runOdds, runForecast } from '../public/fantasy-dart/odds.js';

const T = s => Date.parse(s);
const f = tournament({ users: 6 });
const inputAt = (t, me = null) => {
  const league = f.leagueAt(t), u = league.users.find(x => x.id === me);
  const S = JSON.parse(renderState(buildSnapshot(league, t), u ? { id: u.id, name: u.name, avatar: u.avatar, code: 'X' } : null, liveOf(league), t));
  return { S, input: oddsInput(S, t) };
};

describe('chances of the league', () => {
  const half = T('2026-12-24T12:00:00Z'), end = T('2027-01-05T12:00:00Z');

  it('are the same for everybody, a pending transfer included', () => {
    const [a, b] = [1, 2].map(me => inputAt(half, me).input);
    expect(a).toEqual(b);
    expect(runOdds(a, 200)).toEqual(runOdds(b, 200));
  });

  it('give every manager a place in every run', () => {
    const { input } = inputAt(half), o = runOdds(input, 300);
    expect(input.users.length).toBeGreaterThan(2);
    for (const u of input.users) expect(o.users[u.id].place.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 9);
    expect(input.users.reduce((t, u) => t + o.users[u.id].place[0], 0)).toBeGreaterThanOrEqual(1 - 1e-9);   // a tie counts for both
    for (const s of o.swings) expect(s.win[0] + s.win[1]).toBe(300);
  });

  it('end as the final table once everything is played, champion bonuses included', () => {
    const { S, input } = inputAt(end), o = runOdds(input, 3);
    expect(S.matches.every(m => m.done)).toBe(true);
    for (const u of input.users) {
      const s = S.standings.find(x => x.id === u.id), better = S.standings.filter(x => x.hasSquad && x.total > s.total).length;
      expect(o.users[u.id].place[better]).toBe(1);
    }
  });

  it('change with a result, not with the talk', () => {
    const { S, input } = inputAt(half);
    expect(hashOf(oddsInput({ ...S, rev: 9999, comments: [], reactions: [] }, half))).toBe(hashOf(input));
    const m = S.matches.find(x => x.done);
    [m.s1, m.s2] = [m.s2, m.s1];
    expect(hashOf(oddsInput(S, half))).not.toBe(hashOf(input));
  });
});

describe('forecast for a transfer window', () => {
  it('has points for everybody still in, in the rounds asked for, and for nobody else', () => {
    const { S, input } = inputAt(T('2026-12-24T12:00:00Z'));
    const f3 = runForecast(input, [3], 200), f34 = runForecast(input, [3, 4], 200);
    expect(Object.keys(f3).sort()).toEqual(S.players.filter(p => !p.out).map(p => p.id).sort());
    const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(f34)).toBeGreaterThan(sum(f3));
  });
});
