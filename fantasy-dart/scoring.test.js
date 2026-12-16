import { describe, it, expect } from 'vitest';
import data from './src/data.json';
import {
  CATS, ROUNDS, buildMatches, matchId, validSetScore, cleanStats, playerPoints, scoreUser, versionAt,
  eliminatedSet, openWindow, squadShapeError, squadStatus, squadSaveError, rank,
  championBonus, championEditable, championPickError, matchOwners, latestDayIds,
  matchDays, dayOver, matchContribs, leagueTimeline, dayRecaps, computeBadges, userTransfers, wrapUp, STYLES, managerStyle, BADGES,
  specialCards, leagueTimeline as cardsTimeline, backdateFirstRound,
} from './src/scoring.js';

const playersById = Object.fromEntries(data.players.map(p => [p.id, p]));
const ofCat = cat => data.players.filter(p => p.cat === cat).map(p => p.id);
const full = { t180: 0, co100: 0, co170: 0, coPct: 50, avg: 90, nine: 0 };
const res = (s1, s2, p1 = {}, p2 = {}) => ({ s1, s2, stats: { p1: { ...full, ...p1 }, p2: { ...full, ...p2 } } });

/** Results where player 1 wins every match of the given rounds 3–0 / to target. */
function sweep(rounds) {
  const r = {};
  for (const round of rounds) for (let s = 0; s < ROUNDS[round].n; s++) r[matchId(round, s)] = res((ROUNDS[round].bestOf + 1) / 2, 0);
  return r;
}
const squadOf = (over = {}) => {
  const picks = CATS.flatMap(c => ofCat(c.id).slice(0, c.picks));
  return { picks, captain: picks[0], vice: picks[1], ...over };
};

describe('tournament data', () => {
  it('has 128 unique players in the expected categories', () => {
    expect(data.players).toHaveLength(128);
    expect(new Set(data.players.map(p => p.id)).size).toBe(128);
    const count = cat => ofCat(cat).length;
    expect([count('fav'), count('con'), count('otw'), count('out'), count('long'), count('deb')]).toEqual([8, 8, 16, 40, 26, 30]);
  });
  it('has a 64-match first round using every player once', () => {
    expect(data.r1).toHaveLength(64);
    expect(new Set(data.r1.flatMap(m => [m.p1, m.p2])).size).toBe(128);
  });
  it('keeps seeds 1 and 2 in opposite halves', () => {
    const slot = id => data.r1.findIndex(m => m.p1 === id || m.p2 === id);
    expect(slot('luke-littler')).toBeLessThan(32);
    expect(slot('gian-van-veen')).toBeGreaterThanOrEqual(32);
  });
});

describe('bracket', () => {
  it('builds 127 matches and feeds winners into the next round', () => {
    const matches = buildMatches(data, { 101: res(3, 1), 102: res(0, 3) });
    expect(matches).toHaveLength(127);
    const r2 = matches.find(m => m.id === 201);
    expect(r2.p1).toBe(data.r1[0].p1);
    expect(r2.p2).toBe(data.r1[1].p2);
    expect(matches.find(m => m.id === 202).p1).toBeNull();
  });
  it('ignores a result for a match whose players are not known yet', () => {
    const matches = buildMatches(data, { 201: res(3, 0) });
    expect(matches.find(m => m.id === 201).done).toBe(false);
  });
  it('plays through to a single champion', () => {
    const matches = buildMatches(data, sweep([1, 2, 3, 4, 5, 6, 7]));
    expect(matches.every(m => m.done)).toBe(true);
    expect(matches.find(m => m.id === 701).winner).toBe(data.r1[0].p1);
    expect(eliminatedSet(matches).size).toBe(127);
  });
});

describe('set scores', () => {
  it('accepts only finished matches of the right length', () => {
    expect(validSetScore(1, 3, 0)).toBe(true);
    expect(validSetScore(1, 2, 3)).toBe(true);
    expect(validSetScore(1, 3, 3)).toBe(false);
    expect(validSetScore(1, 2, 1)).toBe(false);
    expect(validSetScore(1, 4, 2)).toBe(false);
    expect(validSetScore(3, 4, 3)).toBe(true);
    expect(validSetScore(3, 3, 0)).toBe(false);
    expect(validSetScore(7, 7, 6)).toBe(true);
    expect(validSetScore(1, 3, -1)).toBe(false);
    expect(validSetScore(1, 3, 1.5)).toBe(false);
  });
});

describe('stats validation', () => {
  it('keeps missing values as null', () => {
    expect(cleanStats({ t180: 3 })).toEqual({ t180: 3, co100: null, co170: null, nine: null, coPct: null, avg: null });
    expect(cleanStats(undefined)).toEqual({ t180: null, co100: null, co170: null, nine: null, coPct: null, avg: null });
  });
  it('rejects impossible values', () => {
    expect(cleanStats({ t180: -1 })).toBeNull();
    expect(cleanStats({ t180: 2.5 })).toBeNull();
    expect(cleanStats({ coPct: 101 })).toBeNull();
    expect(cleanStats({ avg: 181 })).toBeNull();
    expect(cleanStats({ co100: 0, co170: 1 })).toBeNull();
    expect(cleanStats({ t180: '3' })).toBeNull();
  });
});

describe('points', () => {
  const m = (r, round = 1) => buildMatches(data, { [matchId(round, 0)]: r })[0];
  it('scores a plain 3–1 win and loss', () => {
    const match = m(res(3, 1));
    expect(playerPoints(match, 1).total).toBe(3 + 3 - 1);
    expect(playerPoints(match, 2).total).toBe(1 - 3);
  });
  it('adds every bonus of the PDC table', () => {
    const match = m(res(3, 0, { t180: 5, co100: 2, co170: 1, coPct: 66.7, avg: 104.2, nine: 1 }));
    // win 3 + sets 3 + 180s 5 + two 100+ checkouts 4 + one 170 3 + checkout% 2 + average 3 + nine-darter 15
    expect(playerPoints(match, 1).total).toBe(38);
  });
  it('uses strict thresholds', () => {
    expect(playerPoints(m(res(3, 0, { coPct: 66, avg: 99.9 })), 1).total).toBe(6);
    expect(playerPoints(m(res(3, 0, { coPct: 66.01, avg: 99.91 })), 1).total).toBe(11);
    expect(playerPoints(m(res(3, 0, {}, { coPct: 33 })), 2).total).toBe(-3);
    expect(playerPoints(m(res(3, 0, {}, { coPct: 32.9 })), 2).total).toBe(-4);
    expect(playerPoints(m(res(3, 0, {}, { coPct: 0 })), 2).total).toBe(-4);
  });
  it('gives no stat points while stats are missing', () => {
    const match = m({ s1: 3, s2: 2, stats: { p1: cleanStats({}), p2: cleanStats({}) } });
    expect(playerPoints(match, 1).total).toBe(3 + 3 - 2);
    expect(playerPoints(match, 2).total).toBe(2 - 3);
  });
  it('scores nothing for an unplayed match', () => {
    expect(playerPoints(buildMatches(data, {})[0], 1).total).toBe(0);
  });
});

describe('user scoring', () => {
  const first = data.r1[0]; // starts 2026-12-11T19:00Z
  const matches = buildMatches(data, { 101: res(3, 0, { t180: 2 }) }); // p1: 3 + 3 + 2 = 8, p2: -3
  const squadWith = (pid, role) => ({ picks: [pid], captain: role === 'c' ? pid : 'x', vice: role === 'v' ? pid : 'y' });

  it('counts a match only for squads saved before it started', () => {
    const before = [{ savedAt: '2026-12-11T18:59:59.000Z', ...squadWith(first.p1) }];
    const exact = [{ savedAt: '2026-12-11T19:00:00.000Z', ...squadWith(first.p1) }];
    const after = [{ savedAt: '2026-12-11T19:00:01.000Z', ...squadWith(first.p1) }];
    expect(scoreUser(before, matches).total).toBe(8);
    expect(scoreUser(exact, matches).total).toBe(8);
    expect(scoreUser(after, matches).total).toBe(0);
  });
  it('applies captain ×2 and vice-captain ×1.5, also to negative scores', () => {
    const at = '2026-12-11T10:00:00.000Z';
    expect(scoreUser([{ savedAt: at, ...squadWith(first.p1, 'c') }], matches).total).toBe(16);
    expect(scoreUser([{ savedAt: at, ...squadWith(first.p1, 'v') }], matches).total).toBe(12);
    expect(scoreUser([{ savedAt: at, ...squadWith(first.p2, 'c') }], matches).total).toBe(-6);
    expect(scoreUser([{ savedAt: at, ...squadWith(first.p2, 'v') }], matches).total).toBe(-4.5);
  });
  it('uses the squad version that was current for each match', () => {
    const r = { ...sweep([1]), 201: res(3, 0) };
    const all = buildMatches(data, r);
    const versions = [
      { savedAt: '2026-12-11T10:00:00.000Z', picks: [first.p1], captain: 'x', vice: 'y' },
      // transferred out before round 2, replaced by the winner of match 103
      { savedAt: '2026-12-19T23:30:00.000Z', picks: [data.r1[2].p1], captain: 'x', vice: 'y' },
    ];
    const s = scoreUser(versions, all);
    expect(s.byPlayer[first.p1]).toBe(6); // round 1 only
    expect(s.byPlayer[data.r1[2].p1]).toBeUndefined(); // his round-1 win came before the transfer; 202 has no result
    expect(s.byRound).toEqual({ 1: 6 });
  });
  it('versionAt picks the latest version not after the timestamp', () => {
    const vs = [{ savedAt: '2026-12-11T10:00:00.000Z', n: 1 }, { savedAt: '2026-12-12T10:00:00.000Z', n: 2 }];
    expect(versionAt(vs, '2026-12-11T09:00:00Z')).toBeNull();
    expect(versionAt(vs, '2026-12-11T19:00:00Z').n).toBe(1);
    expect(versionAt(vs, '2026-12-12T12:30:00Z').n).toBe(2);
  });
});

describe('squad rules', () => {
  const lock = '2026-12-12T12:30:00Z';
  const base = { lock, window: null, playersById, eliminated: new Set() };
  const at = iso => Date.parse(iso);

  it('validates the squad shape', () => {
    expect(squadShapeError(squadOf(), playersById)).toBeNull();
    const s = squadOf();
    expect(squadShapeError({ ...s, picks: s.picks.slice(1) }, playersById)).toMatch(/10/);
    const wrongCat = [...s.picks.slice(0, 9), ofCat('fav')[5]];
    expect(squadShapeError({ ...s, picks: wrongCat }, playersById)).toMatch(/Faworyci/);
    expect(squadShapeError({ ...s, vice: s.captain }, playersById)).toMatch(/różni/);
    expect(squadShapeError({ ...s, captain: 'nobody' }, playersById)).toMatch(/Kapitan/);
    expect(squadShapeError({ ...s, picks: [...s.picks.slice(0, 9), s.picks[0]] }, playersById)).toMatch(/10/);
  });

  it('lets a new player save a first squad at any time, without eliminated players', () => {
    const args = { ...base, squad: squadOf(), versions: [], now: at('2026-12-15T10:00:00Z') };
    expect(squadSaveError(args)).toBeNull();
    expect(squadSaveError({ ...args, eliminated: new Set([args.squad.picks[4]]) })).toMatch(/odpadł/);
  });

  it('allows free edits before the lock and none after it', () => {
    const versions = [{ savedAt: '2026-12-11T21:00:00.000Z', ...squadOf() }];
    const changed = squadOf();
    changed.picks = CATS.flatMap(c => ofCat(c.id).slice(-c.picks));
    changed.captain = changed.picks[0]; changed.vice = changed.picks[1];
    expect(squadSaveError({ ...base, squad: changed, versions, now: at('2026-12-12T12:00:00Z') })).toBeNull();
    expect(squadSaveError({ ...base, squad: changed, versions, now: at('2026-12-12T12:30:00Z') })).toMatch(/zablokowany/);
  });

  it('keeps an already-eliminated pick but refuses to add one before the lock', () => {
    const versions = [{ savedAt: '2026-12-11T18:00:00.000Z', ...squadOf() }];
    const kept = versions[0].picks[9];
    const now = at('2026-12-12T10:00:00Z');
    expect(squadSaveError({ ...base, squad: squadOf({ vice: versions[0].picks[2] }), versions, now, eliminated: new Set([kept]) })).toBeNull();
    const swapped = squadOf();
    swapped.picks = [...swapped.picks.slice(0, 9), ofCat('deb')[1]];
    expect(squadSaveError({ ...base, squad: swapped, versions, now, eliminated: new Set([ofCat('deb')[1]]) })).toMatch(/odpadł/);
  });

  describe('transfer window', () => {
    const window = { id: 'w1', after: 1, transfers: 2, openedAt: '2026-12-19T23:00:00.000Z', closeAt: '2026-12-20T12:30:00Z' };
    const versions = [{ savedAt: '2026-12-11T18:00:00.000Z', ...squadOf() }];
    const now = at('2026-12-20T08:00:00Z');
    const swap = n => {
      const s = squadOf();
      const repl = [ofCat('fav')[7], ofCat('con')[7], ofCat('otw')[15]];
      const idx = [0, 3, 5]; // one fav, one con, one otw
      for (let i = 0; i < n; i++) s.picks[idx[i]] = repl[i];
      s.captain = s.picks[1]; s.vice = s.picks[2];
      return s;
    };

    it('allows up to two same-category transfers and free captain changes', () => {
      expect(squadSaveError({ ...base, window, squad: swap(0), versions, now })).toBeNull();
      expect(squadSaveError({ ...base, window, squad: swap(2), versions, now })).toBeNull();
      expect(squadSaveError({ ...base, window, squad: swap(3), versions, now })).toMatch(/maksymalnie 2/);
    });
    it('counts transfers against the squad from before the window, so they can be redone', () => {
      const afterTwo = [...versions, { savedAt: '2026-12-20T07:00:00.000Z', ...swap(2) }];
      expect(squadStatus({ versions: afterTwo, lock, window, now }).used).toBe(2);
      // undo one and make a different one — still two versus the baseline
      const redo = swap(1);
      redo.picks[5] = ofCat('otw')[14];
      expect(squadSaveError({ ...base, window, squad: redo, versions: afterTwo, now })).toBeNull();
      const third = swap(2);
      third.picks[7] = ofCat('out')[9];
      expect(squadSaveError({ ...base, window, squad: third, versions: afterTwo, now })).toMatch(/maksymalnie 2/);
    });
    it('refuses to bring in an eliminated player', () => {
      expect(squadSaveError({ ...base, window, squad: swap(1), versions, now, eliminated: new Set([ofCat('fav')[7]]) })).toMatch(/odpadł/);
    });
  });
});

describe('transfer windows', () => {
  const opened = { w1: '2026-12-19T23:00:00.000Z', w2: '2026-12-23T23:00:00.000Z', w3: '2026-12-30T23:00:00.000Z' };
  it('opens after round 1 is complete and closes when round 2 starts', () => {
    const done = buildMatches(data, sweep([1]));
    expect(openWindow(done, data, opened, Date.parse('2026-12-20T00:00:00Z')).id).toBe('w1');
    expect(openWindow(done, data, opened, Date.parse('2026-12-20T12:30:00Z'))).toBeNull();
    const missingOne = sweep([1]); delete missingOne[164];
    expect(openWindow(buildMatches(data, missingOne), data, opened, Date.parse('2026-12-20T00:00:00Z'))).toBeNull();
    expect(openWindow(done, data, {}, Date.parse('2026-12-20T00:00:00Z'))).toBeNull();
  });
  it('has no window between rounds 3 and 4, then one after round 4', () => {
    const r3 = buildMatches(data, sweep([1, 2, 3]));
    expect(openWindow(r3, data, opened, Date.parse('2026-12-24T10:00:00Z')).id).toBe('w2');
    expect(openWindow(r3, data, opened, Date.parse('2026-12-29T18:00:00Z'))).toBeNull();
    const r4 = buildMatches(data, sweep([1, 2, 3, 4]));
    expect(openWindow(r4, data, opened, Date.parse('2026-12-31T10:00:00Z')).id).toBe('w3');
    expect(openWindow(r4, data, opened, Date.parse('2027-01-01T12:30:00Z'))).toBeNull();
  });
});

describe('ranking', () => {
  it('sorts by points and shares ranks on ties', () => {
    const r = rank([{ name: 'B', total: 10 }, { name: 'A', total: 10 }, { name: 'C', total: 12.5 }, { name: 'D', total: -2 }]);
    expect(r.map(x => [x.name, x.rank])).toEqual([['C', 1], ['A', 2], ['B', 2], ['D', 4]]);
  });
});

describe('champion tip', () => {
  const champ = data.r1[0].p1; // wins everything in a sweep
  const lock = '2026-12-12T12:30:00Z', lateUntil = data.roundStart[2];
  it('pays for the furthest stage reached, not the sum', () => {
    expect(championBonus(champ, buildMatches(data, sweep([1, 2, 3, 4])))).toBe(0);
    expect(championBonus(champ, buildMatches(data, sweep([1, 2, 3, 4, 5])))).toBe(8);
    expect(championBonus(champ, buildMatches(data, sweep([1, 2, 3, 4, 5, 6])))).toBe(15);
    expect(championBonus(champ, buildMatches(data, sweep([1, 2, 3, 4, 5, 6, 7])))).toBe(30);
    expect(championBonus(null, buildMatches(data, sweep([1, 2, 3, 4, 5, 6, 7])))).toBe(0);
  });
  it('pays the losing finalist and semi-finalists their level', () => {
    const all = buildMatches(data, sweep([1, 2, 3, 4, 5, 6, 7]));
    const final = all.find(m => m.id === 701);
    expect(championBonus(final.loser, all)).toBe(15);
    expect(championBonus(all.find(m => m.id === 601).loser, all)).toBe(8);
    expect(championBonus(all.find(m => m.id === 501).loser, all)).toBe(0);
  });
  it('is free before the lock, one late pick until round 2, then closed', () => {
    const base = { lock, lateUntil, playersById, eliminated: new Set() };
    const before = Date.parse('2026-12-12T10:00:00Z'), mid = Date.parse('2026-12-15T10:00:00Z'), late = Date.parse('2026-12-20T12:30:00Z');
    expect(championPickError({ ...base, player: champ, current: 'gian-van-veen', now: before })).toBeNull();
    expect(championPickError({ ...base, player: champ, current: null, now: mid })).toBeNull();
    expect(championPickError({ ...base, player: champ, current: 'gian-van-veen', now: mid })).toMatch(/zablokowany/);
    expect(championPickError({ ...base, player: champ, current: null, now: late })).toMatch(/minął/);
    expect(championPickError({ ...base, player: 'nobody', current: null, now: before })).toMatch(/Nieznany/);
    expect(championPickError({ ...base, player: champ, current: null, now: before, eliminated: new Set([champ]) })).toMatch(/odpadł/);
    expect(championEditable({ current: null, lock, lateUntil, now: mid })).toBe(true);
    expect(championEditable({ current: champ, lock, lateUntil, now: mid })).toBe(false);
  });
});

describe('match owners', () => {
  const first = data.r1[0]; // 11 Dec 19:00Z
  const users = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const versions = {
    1: [{ savedAt: '2026-12-11T10:00:00.000Z', picks: [first.p1], captain: first.p1, vice: 'x' }],
    2: [{ savedAt: '2026-12-11T20:00:00.000Z', picks: [first.p1, first.p2], captain: 'x', vice: first.p2 }],
  };
  const m = buildMatches(data, {})[0];
  it('uses the scoring squad once the match has started', () => {
    const o = matchOwners(m, users, versions, Date.parse('2026-12-11T21:00:00Z'), () => { throw new Error('unused'); });
    expect(o).toEqual({ p1: [{ id: 1, role: 'c' }], p2: [] }); // user 2 saved after the start
  });
  it('uses the fallback squads before the match starts', () => {
    const o = matchOwners(m, users, versions, Date.parse('2026-12-11T12:00:00Z'), id => (id === 2 ? versions[2][0] : null));
    expect(o).toEqual({ p1: [{ id: 2, role: null }], p2: [{ id: 2, role: 'v' }] });
  });
});

describe('match days', () => {
  it('needs two days and keeps a post-midnight entry with its evening', () => {
    expect(latestDayIds({})).toBeNull();
    expect(latestDayIds({ 101: '2026-12-11T20:02:00.000Z', 103: '2026-12-12T00:20:00.000Z' })).toBeNull();
    expect(latestDayIds({ 101: '2026-12-11T20:02:00.000Z', 103: '2026-12-12T00:20:00.000Z', 105: '2026-12-12T14:20:00.000Z', 106: '2026-12-12T23:20:00.000Z' })).toEqual([105, 106]);
  });
});

describe('season story', () => {
  const [m101, , m103] = data.r1; // both start 11 Dec 19:00Z
  const at = '2026-12-11T10:00:00.000Z';
  const users = [{ id: 1, name: 'Ala' }, { id: 2, name: 'Bob' }, { id: 3, name: 'Cyd' }];
  const versionsByUser = {
    1: [{ savedAt: at, picks: [m101.p1, m103.p2], captain: m101.p1, vice: m103.p2 }],
    2: [{ savedAt: at, picks: [m101.p1, m103.p1], captain: m103.p1, vice: m101.p1 }],
    3: [{ savedAt: at, picks: [m101.p2], captain: m101.p2, vice: 'x' }],
  };
  // day 1: 101 (Littler 3:0, 2×180 -> 8, Kist -3); day 2: 103 (Cullen 3:1 with a 170 and a nine-darter -> 3+3-1+2+3+15 = 25, Morris 1-3 = -2)
  const results = { 101: res(3, 0, { t180: 2 }), 103: res(3, 1, { co100: 1, co170: 1, nine: 1 }) };
  const updatedAtById = { 101: '2026-12-11T21:00:00.000Z', 103: '2026-12-13T01:00:00.000Z' };
  const matches = buildMatches(data, results);
  const tl = leagueTimeline({ users, versionsByUser, matches, updatedAtById });

  it('groups results into match days', () => {
    expect(matchDays(updatedAtById).map(d => [d.key, d.ids])).toEqual([['2026-12-11', [101]], ['2026-12-12', [103]]]);
  });
  it('keeps a result entered the next morning with the evening its match was planned for', () => {
    const late = { 101: '2026-12-14T20:55:00.000Z', 103: '2026-12-15T06:25:00.000Z' };
    expect(matchDays(late).map(d => [d.key, d.ids])).toEqual([['2026-12-14', [101]], ['2026-12-15', [103]]]);
    expect(matchDays(late, { 103: '2026-12-14T22:05:00.000Z' }).map(d => [d.key, d.ids, d.at])).toEqual([['2026-12-14', [101, 103], '2026-12-15T06:25:00.000Z']]);
  });
  it('ends a match day only when every match planned for it has a result', () => {
    const ms = [{ id: 1, done: true }, { id: 2, done: false }];
    const plan = { 1: '2026-12-14T19:00:00Z', 2: '2026-12-14T22:05:00Z' };
    const over = (now, list = ms) => dayOver('2026-12-14', list, m => plan[m.id], now);
    expect(over('2026-12-14T21:30:00Z')).toBe(false);
    expect(over('2026-12-15T06:20:00Z')).toBe(false);                      // past the window, a result still missing
    expect(over('2026-12-15T06:30:00Z', [ms[0], { id: 2, done: true }])).toBe(true);
    expect(over('2026-12-16T06:00:00Z')).toBe(true);                       // a day later it is over anyway
  });
  it('an unplayed match without a planned start keeps the days of its started round open, until the day-later limit', () => {
    const ms = [{ id: 1, done: true, start: '2026-12-20T12:30:00Z' }, { id: 2, done: false, start: '2026-12-20T12:30:00Z' }];
    const plan = { 1: '2026-12-20T12:35:00Z' };
    const over = (key, now, list = ms) => dayOver(key, list, m => plan[m.id] || null, now);
    expect(over('2026-12-20', '2026-12-21T08:00:00Z')).toBe(false);
    expect(over('2026-12-20', '2026-12-22T06:00:00Z')).toBe(true);
    expect(over('2026-12-19', '2026-12-20T08:00:00Z')).toBe(true);           // the round starts after that day
    expect(over('2026-12-20', '2026-12-21T08:00:00Z', [ms[0], { ...ms[1], done: true }])).toBe(true);
    expect(dayOver('2026-12-20', ms, m => (m.id === 2 ? '2026-12-23T12:35:00Z' : plan[m.id]), '2026-12-21T08:00:00Z')).toBe(true);   // a known time wins
  });
  it('gives per-match contributions with multipliers', () => {
    expect(matchContribs(versionsByUser[2], matches[0])).toEqual([{ pid: m101.p1, side: 1, role: 'v', base: 8, pts: 12 }]);
  });
  it('builds per-day and cumulative points that add up to the totals', () => {
    expect(tl.series[1].pts).toEqual([16, -3]);   // C Littler 8×2, then V Morris -2×1.5
    expect(tl.series[2].pts).toEqual([12, 50]);   // V Littler 8×1.5, then C Cullen 25×2
    expect(tl.series[3].pts).toEqual([-6, 0]);    // C Kist -3×2
    for (const u of users) expect(tl.series[u.id].cum[1]).toBe(scoreUser(versionsByUser[u.id], matches).total);
    expect(tl.series[1].rank).toEqual([1, 2]);
    expect(tl.series[2].rank).toEqual([2, 1]);
  });
  it('adds the champion bonus on the day it was earned', () => {
    const all = sweep([1, 2, 3, 4, 5]);
    const ms = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, Number(id) >= 500 ? '2027-01-01T20:00:00.000Z' : '2026-12-30T20:00:00.000Z']));
    const t = leagueTimeline({ users: [{ id: 1, name: 'A' }], versionsByUser: {}, matches: ms, updatedAtById: upd, champ: { 1: m101.p1 } });
    expect(t.series[1].pts).toEqual([0, 8]);
    expect(t.series[1].bonus).toEqual([0, 8]);
  });
  it('recaps a match day', () => {
    const [d1, d2] = dayRecaps(tl, matches);
    expect(d1.manager).toEqual({ users: [1], pts: 16 });
    expect(d1.mvp).toMatchObject({ pid: m101.p1, pts: 8, users: [1, 2] });
    expect(d1.flop).toMatchObject({ user: 3, pid: m101.p2, pts: -6, role: 'c' });
    expect(d1.gem).toBeNull(); // Littler was owned by two users, Kist scored negative
    expect(d1.t180).toEqual({ pid: m101.p1, n: 2, users: [1, 2] });
    expect(d2.gem).toMatchObject({ user: 2, pid: m103.p1, pts: 50 });
    expect(d2.flop).toMatchObject({ user: 1, pid: m103.p2, pts: -3 });
    expect(d2.co170).toEqual([{ pid: m103.p1, n: 1, users: [2] }]);
    expect(d2.nine).toEqual([{ pid: m103.p1, n: 1, users: [2] }]);
  });
  it('awards badges', () => {
    const b = computeBadges({ users, versionsByUser, matches, timeline: tl, commentCounts: { 1: 50, 2: 7 } });
    const get = (uid, id) => b[uid].find(x => x.id === id);
    expect(b[1]).toHaveLength(BADGES.length);
    expect(get(2, 'gem')).toMatchObject({ n: 1, day: 1 });
    expect(get(1, 'serial')).toMatchObject({ n: 0, prog: 1 });
    expect(get(2, 'serial')).toMatchObject({ n: 0, prog: 1 });
    expect(get(1, 'throne')).toMatchObject({ n: 0, prog: 1 });
    expect(get(2, 'throne')).toMatchObject({ n: 0, prog: 1 });
    expect(get(3, 'throne').prog).toBe(0);
    expect(get(1, 'collector')).toMatchObject({ n: 0, prog: 0 });
    expect(get(3, 'lantern').n).toBe(2);
    expect(get(1, 'chatty')).toMatchObject({ n: 1, prog: 50 });
    expect(get(2, 'chatty')).toMatchObject({ n: 0, prog: 7 });
    expect(get(1, 'machine')).toMatchObject({ n: 0, prog: 2 });
    expect(get(2, 'goldcap').n).toBe(0); // round 1 not finished yet
  });
  it('awards Polska gurom! and Wiceprezes', () => {
    const ratajski = data.r1[30]; // match 131
    const all = { 101: res(3, 0), 103: res(3, 1), 131: res(3, 0) };
    const ms = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, '2026-12-11T21:00:00.000Z']));
    const vs = { 1: [{ savedAt: at, picks: [m101.p2, m103.p1, ratajski.p1], captain: m101.p2, vice: m103.p1 }],
      2: [{ savedAt: at, picks: [m101.p1, m103.p1, ratajski.p2], captain: m101.p1, vice: m103.p1 }] };
    const u = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
    const t = leagueTimeline({ users: u, versionsByUser: vs, matches: ms, updatedAtById: upd });
    const b = computeBadges({ users: u, versionsByUser: vs, matches: ms, timeline: t, playersById });
    const get = (uid, id) => b[uid].find(x => x.id === id);
    expect(playersById[ratajski.p1].country).toBe('POL');
    expect(get(1, 'polska')).toMatchObject({ n: 1, day: 0 });
    expect(get(2, 'polska').n).toBe(0); // had the loser
    // user 1: C Kist -3×2 = -6 < V Cullen 5×1.5; user 2: C Littler 6×2 = 12 > V Cullen 7,5
    expect(get(1, 'vicepres')).toMatchObject({ n: 1, day: 0 });
    expect(get(2, 'vicepres').n).toBe(0);
    // the same round on different days still counts: the captain plays on day 1, the vice on day 2
    const upd2 = { ...upd, 103: '2026-12-13T21:00:00.000Z' };
    const t2 = leagueTimeline({ users: u, versionsByUser: vs, matches: ms, updatedAtById: upd2 });
    const b2 = computeBadges({ users: u, versionsByUser: vs, matches: ms, timeline: t2, playersById });
    expect(b2[1].find(x => x.id === 'vicepres')).toMatchObject({ n: 1, day: 1 });
    expect(b2[2].find(x => x.id === 'vicepres').n).toBe(0);
  });
  it('awards the golden captain once a round is finished', () => {
    const all = sweep([1]);
    const ms = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, '2026-12-19T20:00:00.000Z']));
    const t = leagueTimeline({ users, versionsByUser, matches: ms, updatedAtById: upd });
    const b = computeBadges({ users, versionsByUser, matches: ms, timeline: t });
    // user 1: C Littler 6×2 = 12, user 2: C Cullen 6×2 = 12, user 3: C Kist -3×2
    expect(b[1].find(x => x.id === 'goldcap').n).toBe(1);
    expect(b[2].find(x => x.id === 'goldcap').n).toBe(1);
    expect(b[3].find(x => x.id === 'goldcap').n).toBe(0);
  });
  it('awards the perfect start when the whole starting squad won in round 1', () => {
    const won = data.r1.map(m => m.p1), lost = data.r1.map(m => m.p2);
    const all = sweep([1]);
    const ms = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, '2026-12-14T20:00:00.000Z']));
    const vs = { 1: [{ savedAt: at, picks: won.slice(0, 10), captain: won[0], vice: won[1] }],
      2: [{ savedAt: at, picks: [...won.slice(0, 9), lost[9]], captain: won[0], vice: won[1] }],
      3: [{ savedAt: at, picks: won.slice(0, 9), captain: won[0], vice: won[1] }] }; // only 9 counted
    const t = leagueTimeline({ users, versionsByUser: vs, matches: ms, updatedAtById: upd });
    const b = computeBadges({ users, versionsByUser: vs, matches: ms, timeline: t });
    const get = (uid, id) => b[uid].find(x => x.id === id);
    expect(get(1, 'perfect')).toMatchObject({ n: 1, day: 0 });
    expect(get(2, 'perfect').n).toBe(0);
    expect(get(3, 'perfect').n).toBe(0);
  });
  it('counts days on the throne and as the manager up to the goal', () => {
    // user 1 wins every day alone: Littler's matches on five days in a row
    const path = [101, 201, 301, 401, 501];
    const all = sweep([1, 2, 3, 4, 5]);
    const ms = buildMatches(data, all);
    const day = id => `2026-12-${String(11 + Math.max(0, path.indexOf(Number(id)))).padStart(2, '0')}T20:00:00.000Z`;
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, day(id)]));
    const u = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
    const vs = { 1: [{ savedAt: at, picks: [m101.p1], captain: m101.p1, vice: 'x' }], 2: [{ savedAt: at, picks: [m101.p2], captain: m101.p2, vice: 'x' }] };
    const t = leagueTimeline({ users: u, versionsByUser: vs, matches: ms, updatedAtById: upd });
    const b = computeBadges({ users: u, versionsByUser: vs, matches: ms, timeline: t });
    const get = (uid, id) => b[uid].find(x => x.id === id);
    expect(get(1, 'throne')).toMatchObject({ n: 1, day: 4, prog: 5 });
    expect(get(1, 'serial')).toMatchObject({ n: 1, day: 2, prog: 5 });
    expect(get(2, 'throne').n).toBe(0);
  });
  it('awards the rocket for a jump of 3+ places in one day', () => {
    const all = { 101: res(3, 0), 103: res(3, 0, { t180: 10 }) };
    const ms = buildMatches(data, all);
    const upd = { 101: '2026-12-11T20:00:00.000Z', 103: '2026-12-12T20:00:00.000Z' };
    const u = [1, 2, 3, 4].map(id => ({ id, name: 'U' + id }));
    const vs = { 1: [{ savedAt: at, picks: [m101.p1], captain: 'x', vice: 'y' }], 2: [{ savedAt: at, picks: [m101.p1], captain: 'x', vice: 'y' }],
      3: [{ savedAt: at, picks: [m101.p1], captain: 'x', vice: 'y' }], 4: [{ savedAt: at, picks: [m103.p1], captain: 'x', vice: 'y' }] };
    const t = leagueTimeline({ users: u, versionsByUser: vs, matches: ms, updatedAtById: upd });
    expect(t.series[4].rank).toEqual([4, 1]);
    const b = computeBadges({ users: u, versionsByUser: vs, matches: ms, timeline: t });
    expect(b[4].find(x => x.id === 'rocket')).toMatchObject({ n: 1, day: 1 });
    expect(b[1].find(x => x.id === 'rocket').n).toBe(0);
  });
  it('awards the contrarian, the finish line and the collector', () => {
    const all = sweep([1, 2, 3, 4, 5, 6, 7]);
    const ms = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, '2026-12-11T20:00:00.000Z']));
    const r4 = ms.find(m => m.id === 401);
    const u = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
    const vs = { 1: [{ savedAt: at, picks: [r4.p1], captain: 'x', vice: 'y' }], 2: [{ savedAt: at, picks: [r4.p2], captain: 'x', vice: 'y' }] };
    const t = leagueTimeline({ users: u, versionsByUser: vs, matches: ms, updatedAtById: upd });
    const cards = { 1: ['2026-12-11', '2026-12-11', '2026-12-11', '2026-12-11', '2026-12-11'], 2: ['2026-12-11'] };
    const b = computeBadges({ users: u, versionsByUser: vs, matches: ms, timeline: t, cards });
    const get = (uid, id) => b[uid].find(x => x.id === id);
    expect(get(1, 'contra').n).toBe(1);
    expect(get(2, 'contra').n).toBe(1);
    expect(get(1, 'finish').n).toBe(1);
    expect(get(1, 'collector')).toMatchObject({ n: 1, prog: 5 });
    expect(get(2, 'collector')).toMatchObject({ n: 0, prog: 1 });
    // before the final there is no finish line yet
    const ms2 = buildMatches(data, sweep([1]));
    const t2 = leagueTimeline({ users: u, versionsByUser: vs, matches: ms2, updatedAtById: upd });
    expect(computeBadges({ users: u, versionsByUser: vs, matches: ms2, timeline: t2 })[1].find(x => x.id === 'finish').n).toBe(0);
  });
  it('awards the loyal squad only once the last window closed without a transfer', () => {
    const all = sweep([1, 2, 3, 4, 5]);
    const ms = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, '2026-12-11T20:00:00.000Z']));
    const openedAt = { w1: '2026-12-19T20:00:00.000Z', w2: '2026-12-21T20:00:00.000Z', w3: '2026-12-29T20:00:00.000Z' };
    const u = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
    const vs = { 1: [{ savedAt: at, picks: [m101.p1, 'a'], captain: 'a', vice: 'b' }],
      2: [{ savedAt: at, picks: [m101.p1, 'a'], captain: 'a', vice: 'b' }, { savedAt: '2026-12-20T10:00:00.000Z', picks: [m103.p1, 'a'], captain: 'a', vice: 'b' }] };
    const t = leagueTimeline({ users: u, versionsByUser: vs, matches: ms, updatedAtById: upd, openedAt });
    const b = computeBadges({ users: u, versionsByUser: vs, matches: ms, openedAt, roundStart: data.roundStart, timeline: t });
    expect(b[1].find(x => x.id === 'loyal').n).toBe(1);
    expect(b[2].find(x => x.id === 'loyal').n).toBe(0);
    const ms4 = buildMatches(data, sweep([1, 2, 3, 4]));
    const t4 = leagueTimeline({ users: u, versionsByUser: vs, matches: ms4, updatedAtById: upd, openedAt });
    expect(computeBadges({ users: u, versionsByUser: vs, matches: ms4, openedAt, roundStart: data.roundStart, timeline: t4 })[1].find(x => x.id === 'loyal').n).toBe(0);
  });
  it('finds transfers of a window and awards the sniper', () => {
    const all = { ...sweep([1]), 201: res(3, 0, { t180: 20 }) }; // 201: winner of 101 (Littler) vs winner of 102
    const ms = buildMatches(data, all);
    const r2 = ms.find(m => m.id === 201);
    const vs = [
      { savedAt: at, picks: [m103.p1, 'a'], captain: 'a', vice: 'b' },
      { savedAt: '2026-12-19T22:00:00.000Z', picks: [r2.p1, 'a'], captain: r2.p1, vice: 'b' },
    ];
    const openedAt = { w1: '2026-12-19T20:00:00.000Z' };
    const tr = userTransfers(vs, openedAt, data.roundStart, playersById);
    expect(tr).toEqual([{ window: 'w1', rounds: [2], pairs: [{ in: r2.p1, out: m103.p1 }] }]);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, id === '201' ? '2026-12-20T20:00:00.000Z' : '2026-12-19T20:00:00.000Z']));
    const u = [{ id: 1, name: 'A' }];
    const t = leagueTimeline({ users: u, versionsByUser: { 1: vs }, matches: ms, updatedAtById: upd, openedAt });
    expect(t.windows).toEqual([{ id: 'w1', after: 1, at: openedAt.w1, day: 0 }]);
    const b = computeBadges({ users: u, versionsByUser: { 1: vs }, matches: ms, openedAt, roundStart: data.roundStart, timeline: t });
    expect(b[1].find(x => x.id === 'sniper')).toMatchObject({ n: 1, day: 1 }); // (3 + 3 + 20) × 2 captain
    const w = wrapUp({ me: 1, users: u, versionsByUser: { 1: vs }, matches: ms, openedAt, roundStart: data.roundStart, timeline: t,
      standings: [{ id: 1, rank: 1, total: t.series[1].cum[1], champBonus: 0, hasSquad: true }], playersById });
    expect(w.ready).toBe(false);
    expect(w.me.transfers).toBe(1);
    expect(w.me.bestTransfer).toMatchObject({ in: r2.p1, out: m103.p1, inPts: 26, outPts: 0 });
    expect(w.me.n180).toBe(20);
    expect(w.me.players).toBe(3);
  });
  it('names the kind of manager from the numbers next to the league', () => {
    const p = o => ({ squad: true, transfers: [], trNet: 0, capHits: 0, capRounds: 4, uniq: 0, played: 10, fav: 50, dog: 10, ...o });
    const sniper = p({ transfers: [{}, {}], trNet: 30 }), cap = p({ transfers: [{}], trNet: -5, capHits: 3 }), dog = p({ transfers: [{}], dog: 40, uniq: 1 }), loyal = p({ fav: 90 });
    const all = [sniper, cap, dog, loyal];
    expect(managerStyle(sniper, all, true)).toMatchObject({ id: 'sniper', top: true, trNet: 30, transfers: 2 });
    expect(managerStyle(cap, all, true)).toMatchObject({ id: 'captain', top: true });
    expect(managerStyle(dog, all, true).id).toBe('contra');     // the only one with a pick nobody else had: before the gambler in the order
    expect(managerStyle(loyal, all, true).id).toBe('loyal');
    expect(managerStyle(loyal, all, false).id).toBe('fav');     // no window was ever opened: nobody is "loyal"
  });
  it('wraps up a user and the league', () => {
    const w = wrapUp({ me: 2, users, versionsByUser, matches, timeline: tl, commentCounts: { 1: 50, 2: 7 },
      standings: [{ id: 2, rank: 1, total: 62, champBonus: 0 }, { id: 1, rank: 2, total: 13, champBonus: 0 }, { id: 3, rank: 3, total: -6, champBonus: 0 }] });
    expect(w.me.mvp).toMatchObject({ pid: m103.p1, pts: 50, cap: 1, share: 81 });
    // round 1: best base is Cullen 25 = the captain -> hit; nothing missed
    expect(w.me.capHits).toBe(1);
    expect(w.me.capRounds).toBe(1);
    expect(w.me.capMissed).toBe(0);
    const w1 = wrapUp({ me: 1, users, versionsByUser, matches, timeline: tl, standings: [] });
    // user 1: C Littler (8) was better than Morris (-2) -> hit
    expect(w1.me.capHits).toBe(1);
    expect(w.league.champion).toEqual([2]);
    expect(w.league.bestDay).toEqual({ user: 2, pts: 50, day: 1 });
    expect(w.league.chatty).toEqual({ users: [1], n: 50 });
    // the captain round by round, how many had a better nose, the balance of the transfers and the kind of manager
    expect(w.me.capList).toEqual([{ round: 1, pid: m103.p1, hit: true }]);
    expect(w.me.capBetter).toBe(0);
    expect(w.me.trNet).toBe(0);
    expect(STYLES).toContain(w.me.style.id);
    expect(w.me.style).toMatchObject({ transfers: 0, capHits: 1, capRounds: 1 });
    expect(w.me.mvp).toMatchObject({ played: expect.any(Number), won: expect.any(Number) });
    expect(w.league.unlucky).toMatchObject({ user: 3, losses: 1, neg: -6 });
    expect(w.league.messages).toBe(57);
  });
});

describe('special cards', () => {
  it('a nine-darter and a 170 for the owner, the manager of a finished day only', () => {
    const first = data.r1[0];
    const matches = buildMatches(data, { [matchId(1, 0)]: res(3, 0, { nine: 1, co170: 1, co100: 1, t180: 4 }) });
    const users = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
    const versionsByUser = { 1: [{ savedAt: '2026-01-01T00:00:00Z', picks: [first.p1], captain: first.p1, vice: 'x' }], 2: [{ savedAt: '2026-01-01T00:00:00Z', picks: [first.p2], captain: 'x', vice: 'y' }] };
    const timeline = cardsTimeline({ users, versionsByUser, matches, updatedAtById: { [matchId(1, 0)]: '2026-12-11T21:00:00Z' } });
    const sameDay = specialCards({ matches, timeline, playersById, now: Date.parse('2026-12-11T23:00:00Z') });
    expect(sameDay.map(c => `${c.user}:${c.kind}:${c.ref}`).sort()).toEqual(['1:cap:101:p1', '1:fish:101:p1', '1:nine:101:p1']);
    expect(sameDay[0].data).toMatchObject({ mid: 101, pid: first.p1, own: 3, their: 0, round: 1, role: 'c' });
    expect(sameDay[0].day).toBe('2026-12-11');
    const nextDay = specialCards({ matches, timeline, playersById, now: Date.parse('2026-12-12T12:00:00Z') });
    const day = nextDay.find(c => c.kind === 'day');
    expect(day).toMatchObject({ user: 1, ref: '2026-12-11', data: { played: 1, won: 1, t180: 4 } });
    expect(day.data.pts).toBeGreaterThan(0);
    expect(nextDay.filter(c => c.kind === 'day').length).toBe(1);
    // the leader's card: once, for the first finished day ended in the first place
    expect(sameDay.some(c => c.kind === 'leader')).toBe(false);
    const leaders = nextDay.filter(c => c.kind === 'leader');
    expect(leaders.map(c => `${c.user}:${c.ref}:${c.day}`)).toEqual(['1:leader:2026-12-11']);
    expect(leaders[0].data).toMatchObject({ pts: day.data.pts, n: 1 });
    expect(leaders[0].data.lead).toBeGreaterThan(0);
    // 3:0 with a nine-darter by the captain: 2 x (3 + 3 + 4 + 2 + 3 + 15 + ...) is over the bar of the captain's card
    expect(sameDay[0].data.pts).toBeGreaterThanOrEqual(50);
    const withCap = specialCards({ matches, timeline, playersById, now: Date.parse('2026-12-11T23:00:00Z') }).filter(c => c.kind === 'cap');
    expect(withCap.map(c => `${c.user}:${c.ref}`)).toEqual(['1:101:p1']);
    // the day's MVP (the most base points that day) gives a card to whoever counted him, once the day is over
    expect(sameDay.some(c => c.kind === 'mvp')).toBe(false);
    const mvp = nextDay.filter(c => c.kind === 'mvp');
    expect(mvp.map(c => `${c.user}:${c.ref}`)).toEqual(['1:2026-12-11']);
    expect(mvp[0].data).toMatchObject({ mid: 101, pid: first.p1, opp: first.p2, own: 3, their: 0, role: 'c' });
    expect(mvp[0].data.pts).toBe(mvp[0].data.base * 2);
    // the day's manager far ahead of the other user is also its dominator
    const dom = nextDay.find(c => c.kind === 'dom');
    expect(dom).toMatchObject({ user: 1, ref: '2026-12-11' });
    expect(dom.data.lead).toBeGreaterThanOrEqual(25);
    expect(nextDay.some(c => c.kind === 'season')).toBe(false);
  });
  it('gives everyone with a squad the season card once the final is over', () => {
    const all = sweep([1, 2, 3, 4, 5, 6, 7]);
    const matches = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, '2026-12-11T20:00:00.000Z']));
    const fin = matches.find(m => m.id === 701);
    const users = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }];
    const versionsByUser = { 1: [{ savedAt: '2026-01-01T00:00:00Z', picks: [fin.p1], captain: fin.p1, vice: 'x' }], 2: [{ savedAt: '2026-01-01T00:00:00Z', picks: [fin.p2], captain: 'x', vice: 'y' }] };
    const timeline = cardsTimeline({ users, versionsByUser, matches, updatedAtById: upd });
    const season = specialCards({ matches, timeline, playersById, now: Date.parse('2027-01-05T12:00:00Z') }).filter(c => c.kind === 'season');
    expect(season.map(c => `${c.user}:${c.ref}:${c.data.rank}/${c.data.of}`)).toEqual(['1:season:1/2', '2:season:2/2']);
    expect(season[0].data).toMatchObject({ played: 7, won: 7, top: fin.p1 });
    expect(season[0].data.pts).toBe(timeline.series[1].cum[0]);
    const before = buildMatches(data, sweep([1, 2, 3, 4, 5, 6]));
    expect(specialCards({ matches: before, timeline: cardsTimeline({ users, versionsByUser, matches: before, updatedAtById: upd }), playersById, now: Date.parse('2027-01-05T12:00:00Z') }).some(c => c.kind === 'season')).toBe(false);
  });
  it('gives the round champion card and the less-is-more badge for a finished round', () => {
    const all = sweep([1, 2]);
    const matches = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, id < 200 ? '2026-12-11T20:00:00.000Z' : '2026-12-20T20:00:00.000Z']));
    const r2 = matches.filter(m => m.round === 2);
    const users = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }];
    const v = picks => [{ savedAt: '2026-01-01T00:00:00Z', picks, captain: 'x', vice: 'y' }];
    // A: three winners and a loser of round 2 (the most points), B: two winners (the best average), C: nobody
    const versionsByUser = { 1: v([r2[0].winner, r2[1].winner, r2[2].winner, r2[3].loser]), 2: v([r2[4].winner, r2[5].winner]) };
    const timeline = cardsTimeline({ users, versionsByUser, matches, updatedAtById: upd });
    const now = Date.parse('2026-12-22T12:00:00Z');
    const round = specialCards({ matches, timeline, playersById, now }).filter(c => c.kind === 'round');
    expect(round.map(c => `${c.user}:${c.ref}`)).toEqual(['1:r1', '1:r2']);
    const a2 = timeline.contribs.filter(c => c.user === 1 && c.round === 2).reduce((n, c) => n + c.pts, 0);
    const b2 = timeline.contribs.filter(c => c.user === 2 && c.round === 2).reduce((n, c) => n + c.pts, 0);
    expect(a2).toBeGreaterThan(b2);
    expect(round[1]).toMatchObject({ day: '2026-12-20', data: { round: 2, pts: a2, played: 4, won: 3, lead: a2 - b2 } });
    const b = computeBadges({ users, versionsByUser, matches, timeline, playersById });
    expect(b[2].find(x => x.id === 'less')).toMatchObject({ n: 1, day: 1 });   // round 2 only: the first round does not count
    expect(b[1].find(x => x.id === 'less').n).toBe(0);
    expect(b[3].find(x => x.id === 'less').n).toBe(0);
    // an unfinished round gives neither
    const part = { ...all }; delete part[216];
    const pm = buildMatches(data, part), pt = cardsTimeline({ users, versionsByUser, matches: pm, updatedAtById: upd });
    expect(specialCards({ matches: pm, timeline: pt, playersById, now }).filter(c => c.kind === 'round').map(c => c.ref)).toEqual(['r1']);
    expect(computeBadges({ users, versionsByUser, matches: pm, timeline: pt, playersById })[2].find(x => x.id === 'less').n).toBe(0);
  });  it('Klub 100, Szara eminencja and the battle winners for a match side', () => {
    const first = data.r1[0];
    const matches = buildMatches(data, { [matchId(1, 0)]: res(3, 0, { avg: 104, t180: 7, co100: 2 }, { avg: 99 }) });
    const users = [1, 2, 3, 4].map(id => ({ id, name: String(id) }));
    const v = (pick, role) => [{ savedAt: '2026-01-01T00:00:00Z', picks: [pick], captain: role === 'c' ? pick : 'x', vice: role === 'v' ? pick : 'y' }];
    const versionsByUser = { 1: v(first.p1, 'v'), 2: v(first.p1), 3: v(first.p2), 4: v(first.p2) };
    const timeline = cardsTimeline({ users, versionsByUser, matches, updatedAtById: { [matchId(1, 0)]: '2026-12-11T21:00:00Z' } });
    const cards = specialCards({ matches, timeline, playersById, now: Date.parse('2026-12-11T23:00:00Z') });
    const of = kind => cards.filter(c => c.kind === kind);
    expect(of('ton').map(c => `${c.user}:${c.ref}`)).toEqual(['1:101:p1', '2:101:p1']);   // 99 is not in the club
    expect(of('ton')[0].data).toMatchObject({ avg: 104, t180: 7, role: 'v' });
    expect(of('vice').map(c => `${c.user}:${c.data.pts}`)).toEqual(['1:30']);           // (3 + 3 + 7 + 4 + 3) x 1.5, just at VICE_DREAM
    // the whole league in one match: a total war, the winners' camp gets the card
    expect(of('battle').map(c => `${c.user}:${c.ref}`)).toEqual(['1:101:p1', '2:101:p1']);
    expect(of('battle')[0].data).toMatchObject({ n: 4, tier: 4, win: [1, 2], lose: [3, 4] });
    // one manager per side is not a battle
    const two = cardsTimeline({ users, versionsByUser: { 1: versionsByUser[1], 3: versionsByUser[3] }, matches, updatedAtById: { [matchId(1, 0)]: '2026-12-11T21:00:00Z' } });
    expect(specialCards({ matches, timeline: two, playersById, now: Date.parse('2026-12-11T23:00:00Z') }).some(c => c.kind === 'battle')).toBe(false);
  });
  it('Kopciuszek: an underdog reaching the last 16, the quarter- and the semi-finals, one card per stage', () => {
    const all = { ...sweep([1, 2, 3, 4, 5]), [matchId(2, 0)]: res(0, 3) };   // Kuivenhoven (outsider) knocks out Littler, then wins on
    const matches = buildMatches(data, all);
    const upd = Object.fromEntries(Object.keys(all).map(id => [id, '2026-12-11T20:00:00.000Z']));
    const users = [{ id: 1, name: 'A' }];
    const versionsByUser = { 1: [{ savedAt: '2026-01-01T00:00:00Z', picks: ['maik-kuivenhoven'], captain: 'x', vice: 'y' }] };
    const timeline = cardsTimeline({ users, versionsByUser, matches, updatedAtById: upd });
    const cin = specialCards({ matches, timeline, playersById, now: Date.parse('2027-01-05T12:00:00Z') }).filter(c => c.kind === 'cinder');
    expect(cin.map(c => `${c.ref}:${c.data.round}:${c.data.wins}`)).toEqual(['maik-kuivenhoven:1:3:3', 'maik-kuivenhoven:2:4:4', 'maik-kuivenhoven:3:5:5']);
    const pts = timeline.contribs.filter(c => c.round <= 5).reduce((t, c) => t + c.pts, 0);
    expect(cin[2].data.pts).toBe(pts);
  });
  it('the limited cards go to the managers of the last day before Christmas, of 2026 and of New Year\'s Day', () => {
    const first = data.r1[0];
    const all = { [matchId(1, 0)]: res(3, 0), [matchId(1, 1)]: res(3, 0) };
    const matches = buildMatches(data, all);
    const users = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
    const versionsByUser = { 1: [{ savedAt: '2026-01-01T00:00:00Z', picks: [first.p1], captain: 'x', vice: 'y' }], 2: [{ savedAt: '2026-01-01T00:00:00Z', picks: [data.r1[1].p1], captain: 'x', vice: 'y' }] };
    const upd = { [matchId(1, 0)]: '2026-12-23T20:00:00Z', [matchId(1, 1)]: '2027-01-01T20:00:00Z' };
    const timeline = cardsTimeline({ users, versionsByUser, matches, updatedAtById: upd });
    const lim = now => specialCards({ matches, timeline, playersById, now: Date.parse(now) }).filter(c => ['xmas', 'nye', 'ny'].includes(c.kind)).map(c => `${c.user}:${c.kind}:${c.ref}`).sort();
    expect(lim('2026-12-24T05:00:00Z')).toEqual([]);                       // before the break is sure
    expect(lim('2026-12-24T12:00:00Z')).toEqual(['1:xmas:2026-12-23']);
    expect(lim('2027-01-01T12:00:00Z')).toEqual(['1:nye:2026-12-23', '1:xmas:2026-12-23']);
    expect(lim('2027-01-02T12:00:00Z')).toEqual(['1:nye:2026-12-23', '1:xmas:2026-12-23', '2:ny:2027-01-01']);
    const ny = specialCards({ matches, timeline, playersById, now: Date.parse('2027-01-02T12:00:00Z') }).find(c => c.kind === 'ny');
    expect(ny.data).toMatchObject({ played: 1, won: 1, n: 1 });
  });
});

describe('scoring edge cases', () => {
  it('validSetScore rejects draws, overshoots and non-integers', () => {
    expect(validSetScore(1, 3, 2)).toBe(true);
    expect(validSetScore(7, 6, 7)).toBe(true);
    expect(validSetScore(1, 3, 3)).toBe(false);
    expect(validSetScore(1, 4, 0)).toBe(false);
    expect(validSetScore(1, 3, -1)).toBe(false);
    expect(validSetScore(1, 3, 1.5)).toBe(false);
  });

  it('cleanStats rejects out-of-range values and more 170s than 100+ checkouts', () => {
    expect(cleanStats({ co100: 1, co170: 2 })).toBeNull();
    expect(cleanStats({ t180: 61 })).toBeNull();
    expect(cleanStats({ coPct: '50' })).toBeNull();
    expect(cleanStats({ avg: 180.1 })).toBeNull();
    expect(cleanStats({ avg: '' }).avg).toBeNull();
  });

  it('checkout % and average thresholds are strict', () => {
    const m = st => ({ done: true, s1: 3, s2: 0, stats: { p1: st, p2: {} } });
    expect(playerPoints(m({ coPct: 66, avg: 99.9 }), 1).total).toBe(6);
    expect(playerPoints(m({ coPct: 33 }), 1).total).toBe(6);
    expect(playerPoints(m({ coPct: 32.9 }), 1).total).toBe(5);
    expect(playerPoints(m({ coPct: 66.1, avg: 100 }), 1).total).toBe(11);
    expect(playerPoints(m({}), 2).total).toBe(-3);
  });

  it('rank skips places after a tie', () => {
    const r = rank([{ name: 'A', total: 10 }, { name: 'B', total: 10 }, { name: 'C', total: 5 }]);
    expect(r.map(x => x.rank)).toEqual([1, 1, 3]);
  });
});

describe('backdateFirstRound', () => {
  const r1 = { lock: '2026-12-12T12:30:00Z', start: '2026-12-11T19:00:00Z', end: '2026-12-20T12:30:00Z' };
  const v = (savedAt, picks) => ({ savedAt, picks, captain: picks[0], vice: picks[1] });
  it('the last squad before the lock counts from the start of round 1; earlier drafts are dropped', () => {
    const out = backdateFirstRound([v('2026-12-11T20:00:00Z', ['a', 'b']), v('2026-12-12T10:00:00Z', ['c', 'd']), v('2026-12-19T22:00:00Z', ['e', 'f'])], r1);
    expect(out.map(x => [x.savedAt, x.picks[0]])).toEqual([['2026-12-11T19:00:00Z', 'c'], ['2026-12-19T22:00:00Z', 'e']]);
    expect(versionAt(out, '2026-12-11T19:00:00Z').picks).toEqual(['c', 'd']);
  });
  it('a user who first saved after the lock but within round 1 gets round 1 too; after it, nothing changes', () => {
    expect(backdateFirstRound([v('2026-12-14T10:00:00Z', ['a', 'b'])], r1)[0].savedAt).toBe(r1.start);
    const late = [v('2026-12-20T10:00:00Z', ['a', 'b'])];
    expect(backdateFirstRound(late, { ...r1, end: '2026-12-19T23:00:00Z' })).toBe(late);
    expect(backdateFirstRound([], r1)).toEqual([]);
  });
});
