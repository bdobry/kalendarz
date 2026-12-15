// A whole simulated tournament for the tests: managers, squads with transfers, champion tips, every result with
// stats, the published schedule, opened transfer windows, comments and reactions. `rowsAt(t)` gives the table rows
// as they were at time t (what loadLeague would read then); `seed(db, t)` writes them into a FakeD1.
import data from '../src/data.json';
import { CATS, ROUNDS, WINDOWS, buildMatches, matchId } from '../src/scoring.js';
import { PLANNED, deriveLeague, timelineOf, cardChanges } from '../src/league.js';

const H = 3600e3;
const iso = t => new Date(t).toISOString();
const T = s => Date.parse(s);

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** Planned start of every match: round 1 from the real schedule, later rounds spread over the days of the round. */
export function plannedTimes() {
  const perDay = { 2: 8, 3: 8, 4: 4, 5: 4, 6: 2, 7: 1 };
  const out = { ...PLANNED };
  for (let r = 2; r <= 7; r++) {
    for (let s = 0; s < ROUNDS[r].n; s++) {
      out[matchId(r, s)] = iso(T(data.roundStart[r]) + Math.floor(s / perDay[r]) * 24 * H + (s % perDay[r]) * H);
    }
  }
  return out;
}

/**
 * opts: users (number of managers), seed. Manager 1 transfers in every window; manager 2 changes the squad before the
 * lock; manager 3 never makes a squad; the last one joins late (after the first session). Results are entered about
 * two hours after the planned start, some the next morning.
 */
export function tournament({ users: n = 8, seed = 7 } = {}) {
  const rand = rng(seed);
  const pick = list => list[Math.floor(rand() * list.length)];
  const planned = plannedTimes();
  const byCat = Object.fromEntries(CATS.map(c => [c.id, data.players.filter(p => p.cat === c.id).map(p => p.id)]));
  const seedOf = Object.fromEntries(data.players.map(p => [p.id, p.seed || 99]));

  // every result, round by round (later rounds take their players from the winners)
  const results = {};
  const entered = {};
  for (let r = 1; r <= 7; r++) {
    const ms = buildMatches(data, results).filter(m => m.round === r);
    for (const m of ms) {
      const target = (ROUNDS[r].bestOf + 1) / 2;
      const p1wins = rand() < (seedOf[m.p1] <= seedOf[m.p2] ? 0.7 : 0.3);
      const lose = Math.floor(rand() * target);
      const st = () => ({
        t180: Math.floor(rand() * 9), co100: Math.floor(rand() * 4), co170: rand() < 0.08 ? 1 : 0,
        coPct: Math.round(20 + rand() * 40), avg: Math.round((85 + rand() * 20) * 100) / 100, nine: rand() < 0.02 ? 1 : 0,
      });
      const s1 = st(), s2 = st();
      for (const x of [s1, s2]) if (x.co170 > x.co100) x.co100 = x.co170;
      results[m.id] = { s1: p1wins ? target : lose, s2: p1wins ? lose : target, stats: { p1: s1, p2: s2 } };
      entered[m.id] = T(planned[m.id]) + (rand() < 0.25 ? 14 * H : 2 * H);
    }
  }
  const all = buildMatches(data, results);
  // a window opens when the last result of its round is entered
  const opened = Object.fromEntries(WINDOWS.map(w => [w.id, Math.max(...all.filter(m => m.round === w.after).map(m => entered[m.id]))]));
  const eliminatedBy = t => new Set(all.filter(m => entered[m.id] <= t).map(m => m.loser));

  const squad = () => {
    const picks = CATS.flatMap(c => { const pool = [...byCat[c.id]], out = []; for (let i = 0; i < c.picks; i++) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]); return out; });
    return { picks, captain: picks[0], vice: picks[1] };
  };
  const users = [], squads = [], champs = [];
  for (let id = 1; id <= n; id++) {
    const late = id === n && n > 3;
    users.push({ id, name: `Gracz ${id}`, avatar: data.players[id].id.slice(0, 2), code: `CODE-${String(id).padStart(4, '0')}`, token: `tok${id}`, created_at: late ? '2026-12-13T10:00:00Z' : '2026-12-09T10:00:00Z', last_seen: iso(T('2026-12-15T08:00:00Z') - id * 7 * H) });
    if (id === 3) continue;
    const first = squad();
    squads.push({ user_id: id, saved_at: late ? '2026-12-13T10:05:00Z' : iso(T('2026-12-10T10:00:00Z') + id * 60e3), ...first });
    if (id === 2) { const again = { ...first, captain: first.picks[2], vice: first.picks[0] }; squads.push({ user_id: id, saved_at: '2026-12-11T12:00:00Z', ...again }); }
    if (id === 1) {
      let cur = first;
      for (const w of WINDOWS) {
        const out = eliminatedBy(opened[w.id]);
        const gone = cur.picks.filter(p => out.has(p)).slice(0, w.transfers);
        if (!gone.length) continue;
        const picks = cur.picks.map(p => {
          if (!gone.includes(p)) return p;
          const cat = data.players.find(x => x.id === p).cat;
          return byCat[cat].find(x => !out.has(x) && !cur.picks.includes(x)) || p;
        });
        cur = { picks, captain: picks.includes(cur.captain) ? cur.captain : picks[0], vice: picks.includes(cur.vice) && cur.vice !== cur.captain ? cur.vice : picks.find(p => p !== (picks.includes(cur.captain) ? cur.captain : picks[0])) };
        squads.push({ user_id: id, saved_at: iso(opened[w.id] + H), ...cur });
      }
    }
    if (id !== 4) champs.push({ user_id: id, player: pick(byCat.fav), saved_at: id === 2 ? '2026-12-12T09:00:00Z' : '2026-12-10T11:00:00Z' });
  }
  // comments under matches and in the chat, a few reactions
  const comments = [];
  let cid = 0;
  for (const m of all) if (rand() < 0.3) comments.push({ id: ++cid, match_id: m.id, user_id: 1 + Math.floor(rand() * n), text: `mecz ${m.id}`, created_at: iso(entered[m.id] - H) });
  for (let k = 0; k < 40; k++) comments.push({ id: ++cid, match_id: 0, user_id: 1 + Math.floor(rand() * n), text: `czat ${k}`, created_at: iso(T('2026-12-11T18:00:00Z') + k * 13 * H) });
  comments.sort((a, b) => a.created_at.localeCompare(b.created_at)).forEach((c, i) => { c.id = i + 1; });
  const reactions = comments.filter((c, i) => i % 3 === 0).map(c => ({ target: `c${c.id}`, user_id: 1 + (c.id % n), emoji: '👍', at: c.created_at }));

  const T0 = { results, entered, opened, planned, users, squads, champs, comments, reactions };

  /** The rows as loadLeague reads them at time t (results entered by then, etc.). */
  function rowsAt(t, { cards = [] } = {}) {
    const usersAt = users.filter(u => T(u.created_at) <= t);
    const ids = new Set(usersAt.map(u => u.id));
    const res = Object.entries(results).filter(([id]) => entered[id] <= t)
      .map(([id, r]) => ({ match_id: Number(id), s1: r.s1, s2: r.s2, stats: JSON.stringify(r.stats), entered_at: iso(entered[id]), updated_at: iso(entered[id]) }));
    const done = new Set(res.map(r => r.match_id));
    const settings = [{ key: 'rev', value: String(res.length) }, { key: 'lock', value: LOCK }, ...WINDOWS.filter(w => opened[w.id] <= t && all.filter(m => m.round === w.after).every(m => done.has(m.id))).map(w => ({ key: `${w.id}_open`, value: iso(opened[w.id]) }))];
    const commentsAt = comments.filter(c => T(c.created_at) <= t && ids.has(c.user_id));
    const counts = Object.entries(commentsAt.reduce((by, c) => { by[c.user_id] = (by[c.user_id] || 0) + 1; return by; }, {})).map(([user_id, n]) => ({ user_id: Number(user_id), n }));
    return {
      users: usersAt.map(u => ({ id: u.id, name: u.name, avatar: u.avatar, last_seen: u.last_seen })),
      squads: squads.filter(s => T(s.saved_at) <= t && ids.has(s.user_id)).map(s => ({ ...s, picks: JSON.stringify(s.picks) })),
      results: res, settings,
      champs: champs.filter(c => T(c.saved_at) <= t && ids.has(c.user_id)),
      comments: commentsAt, reactions: reactions.filter(r => T(r.at) <= t).map(({ target, user_id, emoji }) => ({ target, user_id, emoji })),
      schedule: Object.entries(planned).filter(([id]) => Number(id) > 164).map(([match_id, p]) => ({ match_id: Number(match_id), planned: p })),
      counts, cards,
    };
  }

  /** The league at time t, with the special cards a running league would have stored by then. */
  function leagueAt(t) {
    const bare = deriveLeague(rowsAt(t));
    const { fresh } = cardChanges(bare, timelineOf(bare), t);
    const cards = fresh.map(c => ({ user_id: c.user, kind: c.kind, ref: c.ref, day: c.day, data: JSON.stringify(c.data), created_at: iso(t) }));
    return deriveLeague(rowsAt(t, { cards }));
  }

  /** Writes the tables as they were at time t into a FakeD1. */
  function seed(db, t) {
    const r = rowsAt(t);
    const s = db.sqlite;
    const ins = (sql, rows, f) => { const st = s.prepare(sql); for (const x of rows) st.run(...f(x)); };
    ins('INSERT INTO users (id, name, avatar, code, token, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)', users.filter(u => T(u.created_at) <= t), u => [u.id, u.name, u.avatar, u.code, u.token, u.created_at, u.last_seen]);
    ins('INSERT INTO squads (user_id, saved_at, picks, captain, vice) VALUES (?, ?, ?, ?, ?)', r.squads, x => [x.user_id, x.saved_at, x.picks, x.captain, x.vice]);
    ins('INSERT INTO results (match_id, s1, s2, stats, updated_at, entered_at) VALUES (?, ?, ?, ?, ?, ?)', r.results, x => [x.match_id, x.s1, x.s2, x.stats, x.updated_at, x.entered_at]);
    ins('INSERT INTO settings (key, value) VALUES (?, ?)', r.settings, x => [x.key, x.value]);
    ins('INSERT INTO champ_picks (user_id, player, saved_at) VALUES (?, ?, ?)', r.champs, x => [x.user_id, x.player, x.saved_at]);
    ins('INSERT INTO comments (id, match_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)', r.comments, x => [x.id, x.match_id, x.user_id, x.text, x.created_at]);
    ins('INSERT INTO reactions (target, user_id, emoji) VALUES (?, ?, ?)', r.reactions, x => [x.target, x.user_id, x.emoji]);
    ins('INSERT INTO schedule (match_id, planned) VALUES (?, ?)', r.schedule, x => [x.match_id, x.planned]);
    return r;
  }

  return { ...T0, all, rowsAt, leagueAt, seed };
}

// The admin moved the lock off the session start (the default), so the lock is a moment of its own in the tests.
export const LOCK = '2026-12-12T10:00:00Z';
export const TOURNAMENT_START = T('2026-12-10T00:00:00Z');
export const TOURNAMENT_END = T('2027-01-05T00:00:00Z');
