// Pure league logic: bracket, points, squad rules. No I/O — shared by the Worker and tests.

export const CATS = [
  { id: 'fav', name: 'Faworyci', hint: 'rozstawieni 1–8', picks: 3 },
  { id: 'con', name: 'Pretendenci', hint: 'rozstawieni 9–16', picks: 2 },
  { id: 'otw', name: 'Warci uwagi', hint: 'rozstawieni 17–32', picks: 2 },
  { id: 'out', name: 'Outsiderzy', hint: 'nierozstawieni z rankingów', picks: 1 },
  { id: 'long', name: 'Long shoty', hint: 'kwalifikanci międzynarodowi', picks: 1 },
  { id: 'deb', name: 'Debiutanci', hint: 'pierwszy raz na MŚ', picks: 1 },
];
export const SQUAD_SIZE = CATS.reduce((n, c) => n + c.picks, 0);

export const ROUNDS = {
  1: { name: '1. runda', bestOf: 5, n: 64 },
  2: { name: '2. runda', bestOf: 5, n: 32 },
  3: { name: '3. runda', bestOf: 7, n: 16 },
  4: { name: '4. runda', bestOf: 7, n: 8 },
  5: { name: 'Ćwierćfinały', bestOf: 9, n: 4 },
  6: { name: 'Półfinały', bestOf: 11, n: 2 },
  7: { name: 'Finał', bestOf: 13, n: 1 },
};

// Transfer windows open once every match of round `after` has a result and close when the next round starts.
export const WINDOWS = [
  { id: 'w1', after: 1, transfers: 2 },
  { id: 'w2', after: 2, transfers: 2 },
  { id: 'w3', after: 4, transfers: 2 },
];

export const POINTS = { win: 3, setWon: 1, setLost: -1, t180: 1, co100: 2, co170: 3, coPctHigh: 2, coPctLow: -1, avg: 3, nine: 15 };
// Champion tip: points for how far the tipped player gets (the highest reached level counts, not the sum).
export const CHAMP_POINTS = { semi: 8, final: 15, winner: 30 };
export const CAPTAIN_MULT = 2;
export const VICE_MULT = 1.5;

export const matchId = (round, slot) => round * 100 + slot + 1;
const pl = n => String(n).replace('.', ',');
const ts = v => (typeof v === 'number' ? v : Date.parse(v));

/** Resolves all 127 matches; later rounds take their players from earlier winners. */
export function buildMatches(data, results) {
  const byId = {};
  const list = [];
  for (let round = 1; round <= 7; round++) {
    for (let slot = 0; slot < ROUNDS[round].n; slot++) {
      const id = matchId(round, slot);
      let p1, p2, start;
      if (round === 1) ({ p1, p2, start } = data.r1[slot]);
      else {
        p1 = byId[matchId(round - 1, 2 * slot)].winner;
        p2 = byId[matchId(round - 1, 2 * slot + 1)].winner;
        start = data.roundStart[round];
      }
      const res = p1 && p2 ? results[id] : null;
      const m = { id, round, slot, p1: p1 || null, p2: p2 || null, start, s1: null, s2: null, stats: null, done: false, winner: null, loser: null };
      if (res) {
        m.s1 = res.s1; m.s2 = res.s2; m.stats = res.stats || { p1: {}, p2: {} };
        m.done = true;
        m.winner = res.s1 > res.s2 ? p1 : p2;
        m.loser = res.s1 > res.s2 ? p2 : p1;
      }
      byId[id] = m;
      list.push(m);
    }
  }
  return list;
}

/** A set score is valid when exactly one side reached the target and the other is below it. */
export function validSetScore(round, s1, s2) {
  const target = (ROUNDS[round].bestOf + 1) / 2;
  if (![s1, s2].every(v => Number.isInteger(v) && v >= 0)) return false;
  return (s1 === target && s2 < target) || (s2 === target && s1 < target);
}

const STAT_INTS = ['t180', 'co100', 'co170', 'nine'];
/** Normalises one player's stat line; returns null when a value is out of range. */
export function cleanStats(raw) {
  const st = {};
  for (const k of STAT_INTS) {
    const v = raw?.[k];
    if (v == null || v === '') { st[k] = null; continue; }
    if (!Number.isInteger(v) || v < 0 || v > 60) return null;
    st[k] = v;
  }
  for (const [k, max] of [['coPct', 100], ['avg', 180]]) {
    const v = raw?.[k];
    if (v == null || v === '') { st[k] = null; continue; }
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) return null;
    st[k] = v;
  }
  if (st.co170 != null && st.co100 != null && st.co170 > st.co100) return null; // every 170 is also a 100+ checkout
  return st;
}
export const statsComplete = st => !!st && [...STAT_INTS, 'coPct', 'avg'].every(k => st[k] != null);

/** Base fantasy points of one player in one finished match. side: 1 | 2 */
export function playerPoints(m, side) {
  if (!m.done) return { total: 0, items: [] };
  const won = side === 1 ? m.s1 : m.s2;
  const lost = side === 1 ? m.s2 : m.s1;
  const st = m.stats?.[side === 1 ? 'p1' : 'p2'] || {};
  const items = [];
  const add = (label, pts) => { if (pts) items.push({ label, pts }); };
  if (won > lost) add('Wygrany mecz', POINTS.win);
  add(`Wygrane sety ×${won}`, won * POINTS.setWon);
  add(`Przegrane sety ×${lost}`, lost * POINTS.setLost);
  add(`180 ×${st.t180}`, (st.t180 || 0) * POINTS.t180);
  add(`Checkout 100+ ×${st.co100}`, (st.co100 || 0) * POINTS.co100);
  add(`Checkout 170 ×${st.co170}`, (st.co170 || 0) * POINTS.co170);
  if (st.coPct != null) {
    if (st.coPct > 66) add(`Checkouty ${pl(st.coPct)}% (>66%)`, POINTS.coPctHigh);
    else if (st.coPct < 33) add(`Checkouty ${pl(st.coPct)}% (<33%)`, POINTS.coPctLow);
  }
  if (st.avg != null && st.avg > 99.9) add(`Średnia ${pl(st.avg)} (>99,9)`, POINTS.avg);
  add(`9-darter ×${st.nine}`, (st.nine || 0) * POINTS.nine);
  return { total: items.reduce((n, i) => n + i.pts, 0), items };
}

/** Latest squad version saved at or before `t` (versions sorted ascending by savedAt). */
export function versionAt(versions, t) {
  let found = null;
  for (const v of versions) if (ts(v.savedAt) <= ts(t)) found = v;
  return found;
}

/** A match counts for a user when the player was in the squad saved before the match's session started. */
export function scoreUser(versions, matches) {
  const byPlayer = {};
  const byRound = {};
  let total = 0;
  for (const m of matches) {
    if (!m.done) continue;
    const v = versionAt(versions, m.start);
    if (!v) continue;
    for (const side of [1, 2]) {
      const pid = side === 1 ? m.p1 : m.p2;
      if (!v.picks.includes(pid)) continue;
      const mult = v.captain === pid ? CAPTAIN_MULT : v.vice === pid ? VICE_MULT : 1;
      const pts = playerPoints(m, side).total * mult;
      byPlayer[pid] = (byPlayer[pid] || 0) + pts;
      byRound[m.round] = (byRound[m.round] || 0) + pts;
      total += pts;
    }
  }
  return { total, byPlayer, byRound };
}

export function eliminatedSet(matches) {
  return new Set(matches.filter(m => m.done).map(m => m.loser));
}

/** Open transfer window, if any. `openedAt` holds the moment each window first opened ({w1: iso, ...}). */
export function openWindow(matches, data, openedAt, now) {
  for (const w of WINDOWS) {
    const complete = matches.filter(m => m.round === w.after).every(m => m.done);
    const closeAt = data.roundStart[w.after + 1];
    if (complete && openedAt[w.id] && ts(now) < ts(closeAt)) {
      return { id: w.id, after: w.after, transfers: w.transfers, openedAt: openedAt[w.id], closeAt };
    }
  }
  return null;
}

/** Structural check: right number of players per category, captain and vice-captain in the squad. */
export function squadShapeError(squad, playersById) {
  const { picks, captain, vice } = squad || {};
  if (!Array.isArray(picks) || picks.length !== SQUAD_SIZE || new Set(picks).size !== SQUAD_SIZE) return 'Skład musi mieć 10 różnych zawodników.';
  if (picks.some(p => !playersById[p])) return 'Nieznany zawodnik w składzie.';
  for (const c of CATS) {
    const n = picks.filter(p => playersById[p].cat === c.id).length;
    if (n !== c.picks) return `Kategoria „${c.name}” wymaga ${c.picks} zawodników (jest ${n}).`;
  }
  if (!picks.includes(captain) || !picks.includes(vice)) return 'Kapitan i wicekapitan muszą być w składzie.';
  if (captain === vice) return 'Kapitan i wicekapitan to muszą być różni zawodnicy.';
  return null;
}

/**
 * What the user may do with the squad right now.
 * mode: 'first' (no squad yet), 'free' (before the lock), 'window' (transfer window), 'locked'.
 */
export function squadStatus({ versions, lock, window, now }) {
  if (!versions.length) return { mode: 'first', baseline: null };
  const current = versions[versions.length - 1];
  if (ts(now) < ts(lock)) return { mode: 'free', baseline: current, until: lock };
  if (window) {
    const baseline = versionAt(versions, window.openedAt) || versions[0];
    const used = current.picks.filter(p => !baseline.picks.includes(p)).length;
    return { mode: 'window', baseline, until: window.closeAt, transfers: window.transfers, used };
  }
  return { mode: 'locked', baseline: current };
}

/** Full validation of a squad save. Returns an error message or null. */
export function squadSaveError({ squad, versions, lock, window, now, playersById, eliminated }) {
  const shape = squadShapeError(squad, playersById);
  if (shape) return shape;
  const st = squadStatus({ versions, lock, window, now });
  if (st.mode === 'locked') return 'Skład jest zablokowany do następnego okna transferowego.';
  const added = st.baseline ? squad.picks.filter(p => !st.baseline.picks.includes(p)) : squad.picks;
  const out = added.find(p => eliminated.has(p));
  if (out) return `${playersById[out].name} już odpadł z turnieju.`;
  if (st.mode === 'window' && added.length > st.transfers) return `W tym oknie możesz zrobić maksymalnie ${st.transfers} transfery (próbujesz ${added.length}).`;
  return null;
}

/** Standings sorted by points; equal points share a rank. */
export function rank(rows) {
  const sorted = [...rows].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'pl'));
  let prev = null, prevRank = 0;
  sorted.forEach((r, i) => {
    r.rank = prev !== null && r.total === prev ? prevRank : i + 1;
    prev = r.total; prevRank = r.rank;
  });
  return sorted;
}

/** Bonus for the champion tip: reached the semi-finals, reached the final, or won the title. */
export function championBonus(player, matches) {
  if (!player) return 0;
  const wonIn = round => matches.some(m => m.round === round && m.done && m.winner === player);
  if (wonIn(7)) return CHAMP_POINTS.winner;
  if (wonIn(6)) return CHAMP_POINTS.final;
  if (wonIn(5)) return CHAMP_POINTS.semi;
  return 0;
}

/** The tip can be changed freely before the lock; someone joining later may set it once until round 2 starts. */
export function championEditable({ current, lock, lateUntil, now }) {
  if (ts(now) < ts(lock)) return true;
  return !current && ts(now) < ts(lateUntil);
}

export function championPickError({ player, current, lock, lateUntil, now, playersById, eliminated }) {
  if (!playersById[player]) return 'Nieznany zawodnik.';
  if (!championEditable({ current, lock, lateUntil, now })) return current ? 'Typ na mistrza jest już zablokowany.' : 'Termin typowania mistrza minął (start 2. rundy).';
  if (eliminated.has(player)) return `${playersById[player].name} już odpadł z turnieju.`;
  return null;
}

/** Who had each player of a match: the squad version used for scoring once the match has started, `fallback(userId)` before. */
export function matchOwners(m, users, versionsByUser, now, fallback) {
  const started = ts(m.start) <= ts(now);
  const out = { p1: [], p2: [] };
  for (const u of users) {
    const v = started ? versionAt(versionsByUser[u.id] || [], m.start) : fallback(u.id);
    if (!v) continue;
    for (const side of ['p1', 'p2']) {
      const pid = m[side];
      if (pid && v.picks.includes(pid)) out[side].push({ id: u.id, role: v.captain === pid ? 'c' : v.vice === pid ? 'v' : null });
    }
  }
  return out;
}

/**
 * Results grouped into "match days" by the time they were entered (a day runs 06:00–06:00 UTC, so a late
 * evening session entered after midnight stays with its day). Returns the ids entered on the latest day,
 * or null when there is no earlier day to compare with.
 */
export function latestDayIds(updatedAtById) {
  const day = iso => new Date(ts(iso) - 6 * 3600e3).toISOString().slice(0, 10);
  const days = {};
  for (const [id, iso] of Object.entries(updatedAtById)) (days[day(iso)] ||= []).push(Number(id));
  const keys = Object.keys(days).sort();
  return keys.length < 2 ? null : days[keys[keys.length - 1]];
}
