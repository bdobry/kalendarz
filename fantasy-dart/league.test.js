// The derived league (src/league.js): a snapshot shared by every viewer must give exactly what computing afresh gives,
// for every viewer and at every moment it is used for. These tests run a whole simulated tournament (test/fixture.js).
import { describe, it, expect } from 'vitest';
import data from './src/data.json';
import { buildSnapshot, renderState, liveOf, buildState, deriveLeague, timelineOf, cardChanges, epoch, MAX_AGE } from './src/league.js';
import { tournament, TOURNAMENT_START, TOURNAMENT_END, LOCK } from './test/fixture.js';

const H = 3600e3;
const T = s => Date.parse(s);
const f = tournament({ users: 6 });
const view = (snap, league, me, t) => JSON.parse(renderState(snap, me, liveOf(league), t));
const meOf = (league, id) => { const u = league.users.find(x => x.id === id); return u && { id: u.id, name: u.name, avatar: u.avatar, code: `CODE-${id}` }; };

describe('snapshot and the clock', () => {
  // Moments around which the derived state changes by the clock: every match start, the lock, the round starts, the
  // day a match day counts as over anyway; plus a sample every few hours. A snapshot made at t0 is used for any t in
  // [from, until): the state rendered from it must equal one derived at t. A time-dependent piece missing in
  // `epoch` makes this fail (checked by removing each kind of moment from it).
  const starts = [...new Set(f.all.map(m => T(m.start)))];
  const dayEnds = [...new Set(Object.values(f.entered).map(t => T(new Date(t - 6 * H).toISOString().slice(0, 10) + 'T06:00:00Z') + 2 * 864e5))];
  const marks = [...starts, T(LOCK), ...Object.values(data.roundStart).map(T), ...dayEnds, ...Object.values(f.opened)];
  const times = [...marks.flatMap(t => [t - 60e3, t, t + 60e3])];
  for (let t = TOURNAMENT_START; t < TOURNAMENT_END; t += 5 * H) times.push(t);

  it('gives the state of the moment it is used at, for every viewer', () => {
    let checked = 0;
    for (const t0 of times.sort((a, b) => a - b)) {
      const league = f.leagueAt(t0);
      const snap = buildSnapshot(league, t0, { maxAge: Infinity });
      expect(snap.from).toBeLessThanOrEqual(t0);
      expect(snap.until).toBeGreaterThan(t0);
      const lo = Math.max(snap.from, t0 - 3 * 864e5), hi = Math.min(snap.until - 1, TOURNAMENT_END);
      for (const t of [...new Set([lo, t0, Math.round((t0 + hi) / 2), hi])]) {
        if (t < lo || t > hi) continue;
        const fresh = buildSnapshot(league, t, { maxAge: Infinity });
        for (const id of [null, 1, 2, 3, 6]) {
          const me = id && meOf(league, id);
          if (id && !me) continue;
          expect(view(snap, league, me, t), `snapshot of ${new Date(t0).toISOString()} at ${new Date(t).toISOString()}, viewer ${id}`).toEqual(view(fresh, league, me, t));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(2000);
  }, 120000);

  // Round starts are match starts too (and the moments a window closes), so `epoch` lists them only to be safe.
  it('lives at most MAX_AGE, and from the last moment that mattered', () => {
    const t = T('2026-12-24T12:00:00Z');   // Christmas break: no moment for days
    const league = f.leagueAt(t);
    const snap = buildSnapshot(league, t);
    expect(snap.until).toBe(t + MAX_AGE);
    const wide = epoch(league, timelineOf(league), t, Infinity);
    expect(wide.until).toBe(T('2026-12-25T06:00:00Z'));              // the match day of 23 Dec is over in any case
    expect(wide.from).toBeLessThan(t);
  });

  it('is plain JSON: stored and read back it renders the same', () => {
    for (const t of [T('2026-12-12T10:00:00Z'), T('2026-12-20T09:00:00Z'), T('2027-01-04T10:00:00Z')]) {
      const league = f.leagueAt(t);
      const snap = buildSnapshot(league, t);
      const back = JSON.parse(JSON.stringify(snap));
      for (const id of [null, 1, 2]) expect(renderState(back, meOf(league, id), liveOf(league), t)).toBe(renderState(snap, meOf(league, id), liveOf(league), t));
    }
  });
});

describe('the ranking chart of one round', () => {
  it('the day points split by round add up to the round column of the table and to the day points less the champion tip', () => {
    const t = T('2027-01-04T10:00:00Z');
    const league = f.leagueAt(t);
    const st = view(buildSnapshot(league, t), league, null, t);
    const days = st.timeline.days.length;
    const roundOf = new Map(st.matches.map(m => [m.id, m.round]));
    for (const s of st.standings) {
      const ser = st.timeline.series[s.id];
      for (const [r, pts] of Object.entries(ser.rd)) {
        expect(pts).toHaveLength(days);
        expect(pts.reduce((a, b) => a + b, 0)).toBeCloseTo(s.byRound[r] || 0, 6);
        pts.forEach((p, i) => { if (p) expect(st.timeline.days[i].ids.some(id => roundOf.get(id) == r)).toBe(true); });
      }
      const all = ser.pts.map((_, i) => Object.values(ser.rd).reduce((a, pts) => a + pts[i], 0));
      expect(all.reduce((a, b) => a + b, 0)).toBeCloseTo(s.total - (s.champBonus || 0), 6);
    }
    expect(Object.keys(st.timeline.series[st.standings[0].id].rd).length).toBeGreaterThan(3);
  });
});

describe('what each viewer sees', () => {
  it('champion tips: one\'s own always, the others\' only after the lock', () => {
    const before = T(LOCK) - 30 * 60e3, after = T(LOCK) + 30 * 60e3;
    const lb = f.leagueAt(before);
    const s1 = buildState(lb, meOf(lb, 1), before);
    expect(s1.standings.find(s => s.id === 1).champ).toBe(lb.champ[1]);
    expect(s1.standings.find(s => s.id === 2).champ).toBeNull();
    expect(s1.standings.find(s => s.id === 2).hasChamp).toBe(true);
    expect(buildState(lb, null, before).standings.every(s => s.champ === null)).toBe(true);
    const la = f.leagueAt(after);
    expect(buildState(la, null, after).standings.find(s => s.id === 2).champ).toBe(la.champ[2]);
  });

  it('owners of matches not started yet: one\'s own latest squad, the others\' squad used so far', () => {
    // manager 1 makes transfers in the first window: before round 2 starts, only he sees them in the owners
    const t = f.opened.w1 + 2 * H;
    const league = f.leagueAt(t);
    const vs = league.versions[1];
    const latest = vs[vs.length - 1], used = vs[vs.length - 2];
    const added = latest.picks.find(p => !used.picks.includes(p));
    expect(added).toBeTruthy();
    const m = buildState(league, null, t).matches.find(x => x.round === 2 && (x.p1 === added || x.p2 === added));
    if (!m) return;   // the new player was not in round 2 of this draw (the fixture is seeded, so this is stable)
    const side = m.p1 === added ? 'p1' : 'p2';
    const has = (state, uid) => state.matches.find(x => x.id === m.id).owners[side].some(o => o.id === uid);
    expect(has(buildState(league, meOf(league, 1), t), 1)).toBe(true);
    expect(has(buildState(league, meOf(league, 2), t), 1)).toBe(false);
    expect(has(buildState(league, null, t), 1)).toBe(false);
    // once round 2 has started the squad used is the one for everybody
    const later = T(data.roundStart[2]) + H, l2 = f.leagueAt(later);
    expect(has(buildState(l2, null, later), 1)).toBe(true);
  });

  it('comments, reactions and the "me" block only for a manager; presence; the wrap-up per manager', () => {
    const t = T('2027-01-04T10:00:00Z');
    const league = f.leagueAt(t);
    const anon = buildState(league, null, t), me = buildState(league, meOf(league, 2), t);
    expect(anon.comments).toEqual([]);
    expect(anon.reactions).toEqual([]);
    expect(anon.me).toBeNull();
    expect(me.comments.length).toBeGreaterThan(0);
    expect(me.reactions.length).toBeGreaterThan(0);
    expect(me.me).toMatchObject({ id: 2, squad: { picks: expect.any(Array) }, status: { mode: 'locked' } });
    expect(me.standings.find(s => s.id === 2).presence).toBe('on');
    expect(anon.standings.find(s => s.id === 2).presence).not.toBe('on');
    expect(anon.wrap.me).toBeNull();
    expect(me.wrap.me).toMatchObject({ players: expect.any(Number) });
    expect(me.wrap.league).toEqual(anon.wrap.league);
    expect(me.wrap.league.per).toBeUndefined();   // everybody's decisions stay on the server
    expect(me.wrap.me.style.id).toEqual(expect.any(String));
  });

  it('the "me" block follows the clock (squad mode, transfer window)', () => {
    const inWindow = f.opened.w1 + H / 2;
    const league = f.leagueAt(inWindow);
    const snap = buildSnapshot(league, inWindow);
    const st = view(snap, league, meOf(league, 2), inWindow);
    expect(st.window?.id).toBe('w1');
    expect(st.me.status.mode).toBe('window');
  });
});

describe('corrections and the past', () => {
  const t = T('2026-12-29T12:00:00Z');
  const rows = f.rowsAt(t);

  it('a corrected result stays in its match day (entered_at decides, not the last change)', () => {
    // a round-3 match without a published time: its day comes from when it was first entered
    const noSchedule = { ...rows, schedule: rows.schedule.filter(s => Math.floor(s.match_id / 100) !== 3) };
    const r = noSchedule.results.find(x => Math.floor(x.match_id / 100) === 3);
    const before = timelineOf(deriveLeague(noSchedule));
    const corrected = { ...noSchedule, results: noSchedule.results.map(x => (x === r ? { ...x, s1: x.s2, s2: x.s1, updated_at: '2026-12-29T11:00:00Z' } : x)) };
    const after = timelineOf(deriveLeague(corrected));
    expect(after.days.map(d => [d.key, d.ids])).toEqual(before.days.map(d => [d.key, d.ids]));
  });

  it('a correction recomputes everything derived from it', () => {
    const base = deriveLeague(rows);
    const r = rows.results.find(x => x.match_id === 101);
    const flipped = deriveLeague({ ...rows, results: rows.results.map(x => (x === r ? { ...x, s1: x.s2, s2: x.s1 } : x)) });
    const a = buildState(base, null, t), b = buildState(flipped, null, t);
    expect(b.matches.find(m => m.id === 101).s1).toBe(a.matches.find(m => m.id === 101).s2);
    expect(b.standings).not.toEqual(a.standings);
    expect(b.matches.find(m => m.id === 201).p1).not.toBe(a.matches.find(m => m.id === 201).p1);   // the other player went through
  });

  it('cards: stored ones stay after a correction; cardChanges lists them as stale', () => {
    const base = f.leagueAt(t);
    const withFish = base.cards.find(c => c.kind === 'fish');
    expect(withFish).toBeTruthy();
    const mid = Number(withFish.ref.split(':')[0]), side = withFish.ref.split(':')[1];
    const fixedRows = f.rowsAt(t, { cards: base.cards });
    fixedRows.results = fixedRows.results.map(x => {
      if (x.match_id !== mid) return x;
      const st = JSON.parse(x.stats); st[side].co170 = 0;
      return { ...x, stats: JSON.stringify(st) };
    });
    const fixed = deriveLeague(fixedRows);
    const { fresh, stale } = cardChanges(fixed, timelineOf(fixed), t);
    expect(stale.some(c => c.kind === 'fish' && c.ref === withFish.ref)).toBe(true);
    expect(fresh.some(c => c.kind === 'fish' && c.ref === withFish.ref)).toBe(false);
    expect(buildState(fixed, null, t).cards[withFish.user_id].some(c => c.k === 'fish' && c.ref === withFish.ref)).toBe(true);
  });

  it('day cards wait while a match of the started round has no planned start, and come at the day-later limit', () => {
    // no published times for round 2: every unplayed round-2 match may still be played on its first day
    const dayCards = at => {
      const r = f.rowsAt(at);
      const league = deriveLeague({ ...r, schedule: r.schedule.filter(s => Math.floor(s.match_id / 100) !== 2) });
      return cardChanges(league, timelineOf(league), at).fresh.filter(c => c.day === '2026-12-20' && c.kind === 'day');
    };
    expect(dayCards(T('2026-12-21T08:00:00Z'))).toEqual([]);
    expect(dayCards(T('2026-12-22T06:00:00Z')).length).toBeGreaterThan(0);
  });
});

describe('transfers in the standings', () => {
  it('show only once the round after the window has started; an open window stays hidden, from everyone', () => {
    const inWindow = f.opened.w1 + 2 * H, after = T(data.roundStart[2]) + 60e3;
    expect(inWindow).toBeLessThan(T(data.roundStart[2]));
    const st = t => { const league = f.leagueAt(t); return view(buildSnapshot(league, t), league, meOf(league, 1), t); };
    expect(st(inWindow).standings.every(s => s.moves.length === 0)).toBe(true);
    const later = st(after);
    const m1 = later.standings.find(s => s.id === 1);
    expect(m1.moves.length).toBeGreaterThan(0);
    for (const mv of m1.moves) {
      expect(mv.r).toBe(2);
      expect(m1.squad.picks).toContain(mv.in);
      expect(m1.squad.picks).not.toContain(mv.out);
    }
  });
  it('the armband round by round: only started rounds, the current one as the shown squad', () => {
    const inWindow = f.opened.w1 + 2 * H, after = T(data.roundStart[2]) + 60e3;
    const st = t => { const league = f.leagueAt(t); return view(buildSnapshot(league, t), league, meOf(league, 1), t); };
    for (const s of st(inWindow).standings.filter(x => x.squad)) expect(s.caps.map(c => c.r)).toEqual([1]);
    for (const s of st(after).standings.filter(x => x.squad)) {
      expect(s.caps.map(c => c.r)).toEqual([1, 2]);
      expect(s.caps[1]).toEqual({ r: 2, c: s.squad.captain, v: s.squad.vice });
      for (const c of s.caps) expect(c.c).not.toBe(c.v);
    }
  });
});
