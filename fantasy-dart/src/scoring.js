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
// The same few hundred ISO strings (squad saves, match starts) are compared over and over: parse each once.
const parsed = new Map();
const ts = v => {
  if (typeof v === 'number') return v;
  let t = parsed.get(v);
  if (t === undefined) { if (parsed.size > 20000) parsed.clear(); t = Date.parse(v); parsed.set(v, t); }
  return t;
};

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
  const at = ts(t);
  for (const v of versions) if (ts(v.savedAt) <= at) found = v;
  return found;
}

/**
 * Round 1 counts in full for everyone: the league started during its first session, so each user's round-1 squad (the
 * last one saved before the lock, or the first one of a user who came later but before round 1 was over) is dated back
 * to the start of the round, and the drafts saved before it are dropped. Versions are sorted ascending by savedAt.
 */
export function backdateFirstRound(versions, { lock, start, end }) {
  if (!versions?.length) return versions;
  const r1 = versionAt(versions, lock) || versions[0];
  if (end && ts(r1.savedAt) >= ts(end)) return versions;
  return [{ ...r1, savedAt: start }, ...versions.slice(versions.indexOf(r1) + 1)];
}

/** What one user got from one finished match: an entry per own player in it (squad version at the match start). */
export function matchContribs(versions, m) {
  if (!m.done) return [];
  const v = versionAt(versions, m.start);
  if (!v) return [];
  const out = [];
  for (const side of [1, 2]) {
    const pid = side === 1 ? m.p1 : m.p2;
    if (!v.picks.includes(pid)) continue;
    const role = v.captain === pid ? 'c' : v.vice === pid ? 'v' : null;
    const base = playerPoints(m, side).total;
    out.push({ pid, side, role, base, pts: base * (role === 'c' ? CAPTAIN_MULT : role === 'v' ? VICE_MULT : 1) });
  }
  return out;
}

/** A match counts for a user when the player was in the squad saved before the match's session started. */
export function scoreUser(versions, matches) {
  const byPlayer = {};
  const byRound = {};
  let total = 0;
  for (const m of matches) {
    for (const c of matchContribs(versions, m)) {
      byPlayer[c.pid] = (byPlayer[c.pid] || 0) + c.pts;
      byRound[m.round] = (byRound[m.round] || 0) + c.pts;
      total += c.pts;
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

/** The match day of a result entry: a day runs 06:00–06:00 UTC, so a late session entered after midnight stays with its evening. */
export const dayKey = iso => new Date(ts(iso) - 6 * 3600e3).toISOString().slice(0, 10);

/** A match day is over once no match planned inside its window (06:00–06:00 UTC) is still unplayed. Results are often
 *  entered the next morning, so the window passing is not enough; only a whole day later (a match that never got a
 *  result) it is over anyway. plannedOf(m) = the planned start (ISO) or null. An unplayed match without a planned start
 *  (later rounds have only the round's start) may be on any day of its round, so once its round has started it keeps
 *  the day open too (until that day-later limit): a day card comes late rather than too early. */
export function dayOver(key, matches, plannedOf, now) {
  const end = Date.parse(key + 'T06:00:00Z') + 864e5;
  return ts(now) >= end + 864e5 || !matches.some(m => {
    if (m.done) return false;
    const p = plannedOf(m);
    return p ? ts(p) < end : !!m.start && ts(m.start) < end;
  });
}

/** Results grouped into match days, oldest first: [{ key, ids, at }] (`at` = the day's latest entry). A result belongs to
 *  the day its match was planned for (`dayAtById`, ISO), or else to the day it was entered, so a result entered the next
 *  morning stays with its evening. */
export function matchDays(updatedAtById, dayAtById = {}) {
  const days = {};
  for (const [id, iso] of Object.entries(updatedAtById)) {
    const key = dayKey(dayAtById[id] || iso);
    const d = (days[key] ||= { key, ids: [], at: iso });
    d.ids.push(Number(id));
    if (ts(iso) > ts(d.at)) d.at = iso;
  }
  return Object.values(days).sort((a, b) => a.key.localeCompare(b.key)).map(d => ({ ...d, ids: d.ids.sort((a, b) => a - b) }));
}

/** The ids entered on the latest match day, or null when there is no earlier day to compare with. */
export function latestDayIds(updatedAtById, dayAtById) {
  const days = matchDays(updatedAtById, dayAtById);
  return days.length < 2 ? null : days[days.length - 1].ids;
}

// ---------- season story: per-day series, day recaps, badges, wrap-up ----------
// Everything below is derived from results, squads and comment counts; nothing extra is stored.

/**
 * Points of every user per match day (same rules as scoreUser, plus the champion bonus on the day it was earned),
 * cumulative totals and ranks after each day. Also returns every counted contribution tagged with its day.
 * league: { users, versionsByUser, matches, updatedAtById, champ, openedAt }
 */
export function leagueTimeline({ users, versionsByUser, matches, updatedAtById, dayAtById = {}, champ = {}, openedAt = {} }) {
  const byId = Object.fromEntries(matches.map(m => [m.id, m]));
  const days = matchDays(Object.fromEntries(Object.entries(updatedAtById).filter(([id]) => byId[id]?.done)), dayAtById);
  const series = Object.fromEntries(users.map(u => [u.id, { pts: [], cum: [], rank: [], bonus: [], active: [] }]));
  const contribs = [];
  const doneSoFar = [];
  const lastBonus = {};
  days.forEach((d, i) => {
    for (const id of d.ids) doneSoFar.push(byId[id]);
    const rows = users.map(u => {
      const vs = versionsByUser[u.id] || [];
      let p = 0;
      for (const id of d.ids) {
        for (const c of matchContribs(vs, byId[id])) {
          contribs.push({ ...c, user: u.id, mid: id, round: byId[id].round, day: i });
          p += c.pts;
        }
      }
      const bonus = championBonus(champ[u.id], doneSoFar);
      const gained = bonus - (lastBonus[u.id] || 0);
      lastBonus[u.id] = bonus;
      const s = series[u.id];
      s.pts.push(p + gained);
      s.bonus.push(gained);
      s.cum.push((s.cum[i - 1] || 0) + p + gained);
      s.active.push(vs.some(v => ts(v.savedAt) <= ts(d.at)));
      return { id: u.id, name: u.name || '', total: s.cum[i] };
    });
    for (const r of rank(rows)) series[r.id].rank.push(r.rank);
  });
  // a window marker sits after the last match day on or before its opening
  const windows = WINDOWS.filter(w => openedAt[w.id]).map(w => ({ id: w.id, after: w.after, at: openedAt[w.id], day: days.filter(d => d.key <= dayKey(openedAt[w.id])).length - 1 }));
  return { days, series, contribs, windows };
}

const maxBy = (list, f) => {
  let best = null, bestV = -Infinity;
  for (const x of list) { const v = f(x); if (v > bestV) { best = x; bestV = v; } }
  return best;
};
// The timeline's contributions looked up by user, by day and by match player. Built once per contributions array
// (they are never changed after leagueTimeline), each list in the array's order, so lookups give what a filter gave.
const contribIndex = new WeakMap();
function indexOf(contribs) {
  let ix = contribIndex.get(contribs);
  if (!ix) {
    ix = { user: new Map(), day: new Map(), player: new Map() };
    const add = (map, k, c) => { const l = map.get(k); if (l) l.push(c); else map.set(k, [c]); };
    for (const c of contribs) { add(ix.user, c.user, c); add(ix.day, c.day, c); add(ix.player, `${c.mid}|${c.pid}`, c); }
    contribIndex.set(contribs, ix);
  }
  return ix;
}
const NONE = Object.freeze([]);
/** Users who counted a player in a match (from the timeline's contributions). */
const ownersOf = (contribs, mid, pid) => indexOf(contribs).player.get(`${mid}|${pid}`) || NONE;
const contribsOfUser = (contribs, user) => indexOf(contribs).user.get(user) || NONE;
const contribsOfDay = (contribs, day) => indexOf(contribs).day.get(day) || NONE;

/**
 * Highlights of every match day: manager (most points), MVP (most base points + who had him), wtopa (biggest
 * negative contribution), perełka (most points from a player only one user had), most 180s and the 170s.
 */
export function dayRecaps(timeline, matches) {
  const byId = Object.fromEntries(matches.map(m => [m.id, m]));
  return timeline.days.map((d, i) => {
    const contribs = contribsOfDay(timeline.contribs, i);
    const active = Object.entries(timeline.series).filter(([, s]) => s.active[i]).map(([id, s]) => ({ id: Number(id), pts: s.pts[i] }));
    const top = active.length ? Math.max(...active.map(a => a.pts)) : null;
    const manager = active.length ? { users: active.filter(a => a.pts === top).map(a => a.id), pts: top } : null;
    // every player who played that day with base points and stats
    const lines = d.ids.flatMap(id => {
      const m = byId[id];
      return [1, 2].map(side => ({ pid: side === 1 ? m.p1 : m.p2, mid: id, base: playerPoints(m, side).total, st: m.stats?.[side === 1 ? 'p1' : 'p2'] || {}, won: m.winner === (side === 1 ? m.p1 : m.p2) }));
    });
    const best = maxBy(lines, l => l.base);
    const mvp = best && { pid: best.pid, mid: best.mid, pts: best.base, users: ownersOf(contribs, best.mid, best.pid).map(c => c.user) };
    const worst = maxBy(contribs.filter(c => c.pts < 0), c => -c.pts);
    const flop = worst && { user: worst.user, pid: worst.pid, mid: worst.mid, pts: worst.pts, base: worst.base, role: worst.role };
    const solo = maxBy(contribs.filter(c => c.pts > 0 && ownersOf(contribs, c.mid, c.pid).length === 1), c => c.pts);
    const gem = solo && { user: solo.user, pid: solo.pid, mid: solo.mid, pts: solo.pts, role: solo.role };
    const most180 = maxBy(lines.filter(l => l.st.t180 > 0), l => l.st.t180);
    const who = l => ownersOf(contribs, l.mid, l.pid).map(c => c.user);
    const t180 = most180 && { pid: most180.pid, n: most180.st.t180, users: who(most180) };
    const co170 = lines.filter(l => l.st.co170 > 0).map(l => ({ pid: l.pid, n: l.st.co170, users: who(l) }));
    const nine = lines.filter(l => l.st.nine > 0).map(l => ({ pid: l.pid, n: l.st.nine, users: who(l) }));
    return { key: d.key, at: d.at, matches: d.ids.length, manager, mvp, flop, gem, t180, co170, nine };
  });
}

// One list of all badges; `goal` = a progress bar towards it. Tiers: gold, silver, bronze, joke (red anti-badge).
export const CARD_KINDS = ['season', 'nine', 'xmas', 'nye', 'ny', 'cinder', 'killer', 'cap', 'dom', 'leader', 'battle', 'vice', 'round', 'fish', 'day', 'ton', 'mvp'];
export const CAP_DREAM = 50;   // points from the captain in one match (already doubled) for the "Kapitan marzeń" card
export const VICE_DREAM = 30;  // points from the vice-captain in one match (already ×1.5, so 20 base) for the "Szara eminencja" card
export const TON_AVG = 100;    // a player's average in one match for the "Klub 100" card
export const BATTLE_MIN = 3;   // managers in one match (both sides together) for the "Zwycięzca bitwy" card
export const DOM_LEAD = 25;    // the day's manager this far ahead of the next user gets the "Dominator" card
const DOGS = ['out', 'long', 'deb'];
// The limited cards: the manager of one match day. `last`: the last match day on or before this date (known once `now`
// reaches `after`, 06:00 UTC like a match day); `key`: exactly that day.
export const LIMITED = [
  { kind: 'xmas', last: '2026-12-23', after: '2026-12-24' },
  { kind: 'nye', last: '2026-12-31', after: '2027-01-01' },
  { kind: 'ny', key: '2027-01-01' },
];
/** The moments (ms) at which a limited card can become known by the clock alone (for the snapshot's epoch). */
export const limitedMoments = () => LIMITED.filter(l => l.after).map(l => Date.parse(l.after + 'T06:00:00Z'));
/**
 * Special cards earned so far: [{ user, kind, ref, day, data }]. A match gives one to every user who counted the player:
 * a nine-darter, a 170 checkout, an outsider / long shot / debutant knocking out a top-8 seed; the captain bringing
 * CAP_DREAM points or more gives one to the user who had him as the captain. A finished match day
 * (`over(i)`, by default: its key is before the day of `now`) gives one to its manager (and the dominator's card when he was DOM_LEAD points ahead),
 * one to every user who counted the day's MVP (the player with the most base points that day), and the first one a user ends in the first place gives
 * him the leader's card (once). Once the final is over, everyone with a squad gets the season card (place among the users
 * with a squad, points, wins, 180s, best player). A finished round (every match of it has a result) gives the round champion's card
 * to whoever got the most points in it (everyone tied at the top; `ref` 'r<round>'). `ref` names the match side, the day, 'leader' or 'season', so a card is stored once; `data` is
 * a snapshot the page draws the card from (`role`: the player was the user's captain 'c', vice 'v' or neither '').
 * Also per match side: the player's average of TON_AVG or more ('ton'), the vice-captain bringing VICE_DREAM points or
 * more ('vice'), the winning camp of a battle of BATTLE_MIN+ managers ('battle': every user who counted the winner), an
 * outsider / long shot / debutant winning in round 3, 4 or 5, i.e. reaching the last 16, the quarter- or the semi-finals
 * ('cinder', `ref` '<player>:<stage>', one per stage). And the limited cards of three match days (LIMITED) for their managers.
 */
/**
 * The table of every finished round: [{ round, day (index of its last match day), rows: [{ user, pts, n, won }] }],
 * rows sorted by points. Only users who counted a match in the round are listed; n = matches counted, won = of them won.
 */
export function roundTables(matches, timeline) {
  const byId = Object.fromEntries(matches.map(m => [m.id, m]));
  const dayOf = Object.fromEntries(timeline.days.flatMap((d, i) => d.ids.map(id => [id, i])));
  const out = [];
  for (const r of Object.keys(ROUNDS).map(Number)) {
    const ms = matches.filter(m => m.round === r);
    if (!ms.length || !ms.every(m => m.done)) continue;
    const by = {};
    for (const c of timeline.contribs) {
      if (c.round !== r) continue;
      const x = (by[c.user] ||= { user: c.user, pts: 0, n: 0, won: 0 });
      x.pts += c.pts; x.n++; if (byId[c.mid].winner === c.pid) x.won++;
    }
    out.push({ round: r, day: Math.max(0, ...ms.map(m => dayOf[m.id] ?? 0)), rows: Object.values(by).sort((a, b) => b.pts - a.pts || a.user - b.user) });
  }
  return out;
}

export function specialCards({ matches, timeline, playersById, now, over = i => timeline.days[i].key < dayKey(now), recaps = dayRecaps(timeline, matches) }) {
  const byId = Object.fromEntries(matches.map(m => [m.id, m]));
  const out = [];
  /** What the card of a match day's manager shows: the day's points, his matches and wins on it, their 180s. */
  const managerData = (i, user, pts) => {
    const mine = contribsOfDay(timeline.contribs, i).filter(c => c.user === user);
    const t180 = mine.reduce((n, c) => n + (byId[c.mid].stats?.[byId[c.mid].p1 === c.pid ? 'p1' : 'p2']?.t180 || 0), 0);
    return { pts, played: mine.length, won: mine.filter(c => byId[c.mid].winner === c.pid).length, t180 };
  };
  for (const c of timeline.contribs) {
    const m = byId[c.mid], side = m.p1 === c.pid ? 1 : 2, opp = side === 1 ? m.p2 : m.p1;
    const st = m.stats?.[`p${side}`] || {}, seed = playersById[opp]?.seed || null;
    const kinds = [];
    if (st.nine > 0) kinds.push('nine');
    if (st.co170 > 0) kinds.push('fish');
    if (m.winner === c.pid && ['out', 'long', 'deb'].includes(playersById[c.pid]?.cat) && seed && seed <= 8) kinds.push('killer');
    if (c.role === 'c' && c.pts >= CAP_DREAM) kinds.push('cap');
    if (c.role === 'v' && c.pts >= VICE_DREAM) kinds.push('vice');
    if (st.avg >= TON_AVG) kinds.push('ton');
    const data = { mid: m.id, pid: c.pid, opp, round: m.round, own: side === 1 ? m.s1 : m.s2, their: side === 1 ? m.s2 : m.s1, pts: c.pts, seed, role: c.role || '' };
    const key = timeline.days[c.day].key;
    for (const kind of kinds) out.push({ user: c.user, kind, ref: `${m.id}:p${side}`, day: key, data: kind === 'ton' ? { ...data, avg: st.avg, t180: st.t180 || 0 } : data });
    if (m.winner !== c.pid) continue;
    // a battle: managers on both sides of the match; the winner's camp gets the card
    const win = ownersOf(timeline.contribs, m.id, c.pid).map(o => o.user), lose = ownersOf(timeline.contribs, m.id, opp).map(o => o.user);
    const n = new Set([...win, ...lose]).size;
    if (lose.length && n >= BATTLE_MIN) {
      const league = Object.values(timeline.series).filter(s => s.active[c.day]).length;
      const tier = n >= league ? 4 : n >= 5 ? 3 : 2;
      out.push({ user: c.user, kind: 'battle', ref: `${m.id}:p${side}`, day: key, data: { ...data, n, tier, win, lose } });
    }
    // Cinderella: an underdog of the squad reached the last 16 (stage 1), the quarter-finals (2) or the semi-finals (3)
    if (DOGS.includes(playersById[c.pid]?.cat) && m.round >= 3 && m.round <= 5) {
      const pts = contribsOfUser(timeline.contribs, c.user).filter(o => o.pid === c.pid && byId[o.mid].round <= m.round).reduce((t, o) => t + o.pts, 0);
      out.push({ user: c.user, kind: 'cinder', ref: `${c.pid}:${m.round - 2}`, day: key, data: { ...data, pts, stage: m.round - 2, wins: m.round } });
    }
  }
  timeline.days.forEach((d, i) => {
    if (!over(i)) return;
    const mvp = recaps[i].mvp;
    if (mvp && mvp.pts > 0) {
      for (const c of ownersOf(timeline.contribs, mvp.mid, mvp.pid).filter(c => c.day === i)) {
        const m = byId[c.mid], opp = c.side === 1 ? m.p2 : m.p1;
        out.push({ user: c.user, kind: 'mvp', ref: d.key, day: d.key, data: { mid: m.id, pid: c.pid, opp, round: m.round,
          own: c.side === 1 ? m.s1 : m.s2, their: c.side === 1 ? m.s2 : m.s1, pts: c.pts, base: mvp.pts, seed: playersById[opp]?.seed || null, role: c.role || '' } });
      }
    }
    const mg = recaps[i].manager;
    if (!mg || !(mg.pts > 0)) return;
    for (const user of mg.users) {
      const data = managerData(i, user, mg.pts);
      out.push({ user, kind: 'day', ref: d.key, day: d.key, data });
      const rest = Object.entries(timeline.series).filter(([o, t]) => Number(o) !== user && t.active[i]).map(([, t]) => t.pts[i]);
      if (mg.users.length === 1 && rest.length && mg.pts - Math.max(...rest) >= DOM_LEAD) out.push({ user, kind: 'dom', ref: d.key, day: d.key, data: { ...data, lead: mg.pts - Math.max(...rest) } });
    }
  });
  const today = dayKey(now);
  for (const l of LIMITED) {
    let i = -1;
    if (l.key) i = timeline.days.findIndex(d => d.key === l.key);
    else if (today >= l.after) timeline.days.forEach((d, k) => { if (d.key <= l.last) i = k; });
    const mg = i >= 0 && over(i) ? recaps[i].manager : null;
    if (!mg || !(mg.pts > 0)) continue;
    for (const user of mg.users) out.push({ user, kind: l.kind, ref: timeline.days[i].key, day: timeline.days[i].key, data: { ...managerData(i, user, mg.pts), n: mg.users.length } });
  }
  for (const [id, s] of Object.entries(timeline.series)) {
    // the first finished day in the first place alone: a tie for the first place (or a league of one) is no lead yet
    const restAt = k => Object.entries(timeline.series).filter(([o, t]) => o !== id && t.active[k]).map(([, t]) => t.cum[k]);
    const i = timeline.days.findIndex((d, k) => over(k) && s.active[k] && s.rank[k] === 1 && s.cum[k] > 0 && restAt(k).length && s.cum[k] > Math.max(...restAt(k)));
    if (i < 0) continue;
    const rest = restAt(i);
    out.push({ user: Number(id), kind: 'leader', ref: 'leader', day: timeline.days[i].key, data: { pts: s.cum[i], lead: rest.length ? s.cum[i] - Math.max(...rest) : 0, n: i + 1 } });
  }
  for (const row of roundTables(matches, timeline)) {
    const top = row.rows[0];
    if (!top || !(top.pts > 0)) continue;
    const second = row.rows.find(x => x.pts < top.pts);
    for (const x of row.rows.filter(x => x.pts === top.pts)) {
      out.push({ user: x.user, kind: 'round', ref: `r${row.round}`, day: timeline.days[row.day].key,
        data: { round: row.round, pts: x.pts, played: x.n, won: x.won, lead: second ? x.pts - second.pts : 0 } });
    }
  }
  const last = timeline.days.length - 1;
  if (byId[701]?.done && last >= 0 && over(last)) {
    const rows = rank(Object.entries(timeline.series).filter(([, s]) => s.active[last]).map(([id, s]) => ({ id: Number(id), name: '', total: s.cum[last] })));
    for (const r of rows) {
      const mine = contribsOfUser(timeline.contribs, r.id), per = {};
      for (const c of mine) per[c.pid] = (per[c.pid] || 0) + c.pts;
      const top = maxBy(Object.entries(per), ([, v]) => v);
      const t180 = mine.reduce((n, c) => n + (byId[c.mid].stats?.[c.side === 1 ? 'p1' : 'p2']?.t180 || 0), 0);
      out.push({ user: r.id, kind: 'season', ref: 'season', day: timeline.days[last].key, data: { rank: r.rank, of: rows.length, pts: r.total,
        played: mine.length, won: mine.filter(c => byId[c.mid].winner === c.pid).length, t180, top: top ? top[0] : null, topPts: top ? top[1] : 0 } });
    }
  }
  return out;
}

export const BADGES = [
  { id: 'goldcap', name: 'Złoty kapitan', tier: 'gold', glyph: 'C', desc: 'Najwięcej punktów z kapitana w całej rundzie.' },
  { id: 'throne', name: 'Dni na tronie', tier: 'gold', glyph: '👑', desc: '5 dni meczowych zakończonych na 1. miejscu.', goal: 5 },
  { id: 'perfect', name: 'Perfekcyjny start', tier: 'gold', glyph: '10', desc: 'Cały wyjściowy skład (10 z 10) wygrał swoje mecze 1. rundy.' },
  { id: 'visionary', name: 'Wizjoner', tier: 'gold', glyph: '👁', desc: 'Twój typ na mistrza doszedł do półfinału.' },
  { id: 'serial', name: 'Seryjny manager', tier: 'silver', glyph: '★', desc: 'Trzy razy najlepszy wynik dnia meczowego.', goal: 3 },
  { id: 'rocket', name: 'Rakieta', tier: 'silver', glyph: '🚀', desc: 'Awans o 3 lub więcej miejsc w jeden dzień meczowy.', multi: true },
  { id: 'contra', name: 'Kontrarianin', tier: 'silver', glyph: '🦄', desc: 'Twój zawodnik zagrał w 4. rundzie, a nikt inny go wtedy nie miał.', multi: true },
  { id: 'sniper', name: 'Snajper', tier: 'silver', glyph: '◎', desc: 'Zawodnik wzięty w oknie zdobył dla Ciebie 20+ pkt przed kolejnym oknem.' },
  { id: 'gem', name: 'Perełka', tier: 'silver', glyph: '◆', desc: '10+ pkt z zawodnika, którego nikt inny nie miał w tym meczu.' },
  { id: 'polska', name: 'Polska gurom!', tier: 'silver', glyph: 'PL', desc: 'Polak z Twojego składu wygrał mecz.', multi: true },
  { id: 'vicepres', name: 'Wiceprezes', tier: 'bronze', glyph: 'V', desc: 'Wicekapitan zdobył więcej punktów niż kapitan w tej samej rundzie (po mnożnikach).', multi: true },
  { id: 'less', name: 'Mniej znaczy więcej', tier: 'bronze', glyph: '⚖', desc: 'Najwyższa średnia punktów na mecz w zakończonej rundzie (od 2. rundy), gdy rundę na punkty wygrał ktoś inny.', multi: true },
  { id: 'machine', name: 'Maszyna', tier: 'bronze', glyph: '180', desc: '100 × 180 rzuconych przez Twoich zawodników.', goal: 100 },
  { id: 'collector', name: 'Kolekcjoner', tier: 'bronze', glyph: '🃏', desc: '5 kart specjalnych w kolekcji.', goal: 5 },
  { id: 'finish', name: 'Do mety', tier: 'bronze', glyph: '🏁', desc: 'Skład w grze każdego dnia meczowego, od pierwszego do finału.' },
  { id: 'chatty', name: 'Gaduła', tier: 'bronze', glyph: '💬', desc: '50 wiadomości na czacie i pod meczami.', goal: 50 },
  { id: 'lantern', name: 'Czerwona latarnia', tier: 'joke', glyph: '🏮', desc: 'Ostatnie miejsce po dniu meczowym.' },
  { id: 'loyal', name: 'Wierny skład', tier: 'joke', glyph: '⚓', desc: 'Ani jednego transferu we wszystkich trzech oknach.' },
];
export const THRONE_DAYS = 5;
export const SERIAL_DAYS = 3;
export const ROCKET_PLACES = 3;
export const COLLECT_CARDS = 5;
export const SNIPER_PTS = 20;
export const GEM_PTS = 10;
export const LESS_FROM = 2;     // "Mniej znaczy więcej" starts with this round: in the first one everybody has ten matches
export const LESS_MIN = 2;      // and needs this many counted matches in the round (one in the final)

/** Rounds of play that follow a transfer window, up to the next window. */
const windowRounds = w => {
  const next = WINDOWS[WINDOWS.indexOf(w) + 1];
  const out = [];
  for (let r = w.after + 1; r <= (next ? next.after : 7); r++) out.push(r);
  return out;
};

/** Transfers of one user per opened window: ins/outs (paired by category) and the rounds they played for. */
export function userTransfers(versions, openedAt, roundStart, playersById = {}) {
  const out = [];
  for (const w of WINDOWS) {
    if (!openedAt[w.id]) continue;
    const before = versionAt(versions, openedAt[w.id]);
    const after = versionAt(versions, roundStart[w.after + 1]);
    if (!before || !after) continue;
    const ins = after.picks.filter(p => !before.picks.includes(p));
    const outs = before.picks.filter(p => !after.picks.includes(p));
    const cat = p => playersById[p]?.cat;
    const left = [...outs];
    const pairs = ins.map(p => {
      const k = left.findIndex(o => cat(o) === cat(p));
      return { in: p, out: k >= 0 ? left.splice(k, 1)[0] : left.shift() || null };
    });
    out.push({ window: w.id, rounds: windowRounds(w), pairs });
  }
  return out;
}

/** A player's base points in the given rounds. */
const playerRoundPts = (matches, pid, rounds) => matches.filter(m => m.done && rounds.includes(m.round) && (m.p1 === pid || m.p2 === pid))
  .reduce((t, m) => t + playerPoints(m, m.p1 === pid ? 1 : 2).total, 0);

/**
 * Badges of every user: { [userId]: [{ id, n, day, prog }] } — n = times earned (0 = locked), day = index of the
 * latest match day it was earned on (for "most recent"), prog = progress towards `goal`.
 */
// `over(i)`: whether match day i is finished; the ranking badges of a day still being played wait for its end.
export function computeBadges({ users, versionsByUser, matches, champ = {}, openedAt = {}, roundStart = {}, commentCounts = {}, timeline, playersById = {}, over = () => true, cards = {} }) {
  const tl = timeline;
  const out = {};
  const byId = Object.fromEntries(matches.map(m => [m.id, m]));
  const dayOf = Object.fromEntries(tl.days.flatMap((d, i) => d.ids.map(id => [id, i])));
  const last = Math.max(0, tl.days.length - 1);
  const earn = (uid, id, day, prog) => {
    const b = out[uid].find(x => x.id === id);
    if (day != null) { b.n++; b.day = Math.max(b.day ?? -1, day); }
    if (prog != null) b.prog = prog;
  };
  for (const u of users) out[u.id] = BADGES.map(b => ({ id: b.id, n: 0, day: null, prog: b.goal ? 0 : null }));

  // ranking after each day: days in the first place, last place (only once the points differ), manager of the day, a jump up
  const throne = {}, serial = {};
  const count = (tally, uid, id, goal, i) => { tally[uid] = (tally[uid] || 0) + 1; earn(uid, id, tally[uid] === goal ? i : null, tally[uid]); };
  tl.days.forEach((d, i) => {
    const act = users.filter(u => tl.series[u.id].active[i]);
    if (act.length < 2 || !over(i)) return;
    const cum = u => tl.series[u.id].cum[i];
    const hi = Math.max(...act.map(cum)), lo = Math.min(...act.map(cum));
    if (hi !== lo) {
      for (const u of act) if (cum(u) === hi) count(throne, u.id, 'throne', THRONE_DAYS, i);
      if (act.length >= 3) for (const u of act) if (cum(u) === lo) earn(u.id, 'lantern', i);
    }
    const dp = u => tl.series[u.id].pts[i];
    const top = Math.max(...act.map(dp));
    if (top > 0) for (const u of act) if (dp(u) === top) count(serial, u.id, 'serial', SERIAL_DAYS, i);
    if (i > 0) for (const u of act) {
      const s = tl.series[u.id];
      if (s.active[i - 1] && s.rank[i - 1] - s.rank[i] >= ROCKET_PLACES) earn(u.id, 'rocket', i);
    }
  });
  const finalDone = !!byId[701]?.done;
  const r5 = matches.filter(m => m.round === 5 && m.done).map(m => dayOf[m.id] ?? last);

  for (const u of users) {
    const mine = contribsOfUser(tl.contribs, u.id);
    // the 180s of own counted players
    let n180 = 0, machineDay = null;
    for (const c of mine) {
      const st = byId[c.mid].stats?.[c.side === 1 ? 'p1' : 'p2'] || {};
      n180 += st.t180 || 0;
      if (machineDay == null && n180 >= 100) machineDay = c.day;
      if (c.pts >= GEM_PTS && ownersOf(tl.contribs, c.mid, c.pid).length === 1) earn(u.id, 'gem', c.day);
      if (playersById[c.pid]?.country === 'POL' && byId[c.mid].winner === c.pid) earn(u.id, 'polska', c.day);
      if (c.round === 4 && ownersOf(tl.contribs, c.mid, c.pid).length === 1) earn(u.id, 'contra', c.day);
    }
    // vice-president: in a round both played, the vice-captain brought more than the captain (points after the multipliers)
    const byRound = {};
    for (const c of mine) if (c.role) {
      const r = (byRound[c.round] ||= { c: null, v: null, day: 0 });
      r[c.role] = (r[c.role] || 0) + c.pts; r.day = Math.max(r.day, c.day);
    }
    for (const r of Object.values(byRound)) if (r.c != null && r.v != null && r.v > r.c) earn(u.id, 'vicepres', r.day);
    earn(u.id, 'machine', machineDay, n180);
    // perfect start: all ten players of the starting squad won their first-round matches
    const r1 = mine.filter(c => c.round === 1);
    if (new Set(r1.map(c => c.pid)).size === SQUAD_SIZE && r1.every(c => byId[c.mid].winner === c.pid)) earn(u.id, 'perfect', Math.max(...r1.map(c => c.day)));
    // sniper: a player taken in a window brought 20+ points before the next window
    const vs = versionsByUser[u.id] || [];
    const transfers = userTransfers(vs, openedAt, roundStart);
    for (const t of transfers) {
      for (const p of t.pairs) {
        const got = mine.filter(c => c.pid === p.in && t.rounds.includes(c.round));
        if (got.reduce((s, c) => s + c.pts, 0) >= SNIPER_PTS) earn(u.id, 'sniper', Math.max(...got.map(c => c.day)));
      }
    }
    // champion tip reached the semi-final (won a quarter-final)
    const qf = matches.find(m => m.round === 5 && m.done && m.winner === champ[u.id]);
    if (qf) earn(u.id, 'visionary', dayOf[qf.id] ?? last);
    // loyal: had a squad before the first window and made no transfer in any of the three (known once the last one closed)
    if (r5.length && openedAt[WINDOWS[0].id] && versionAt(vs, openedAt[WINDOWS[0].id]) && transfers.length === WINDOWS.length && transfers.every(t => !t.pairs.length)) earn(u.id, 'loyal', Math.min(...r5));
    // to the finish line: a squad on every match day, the final included
    const s = tl.series[u.id];
    if (finalDone && s.active.length && s.active.every(Boolean)) earn(u.id, 'finish', dayOf[701] ?? last);
    // collector: special cards (their day keys) in the collection
    const keys = [...(cards[u.id] || [])].sort();
    const at = key => tl.days.reduce((k, d, j) => (d.key <= key ? j : k), 0);
    earn(u.id, 'collector', keys.length >= COLLECT_CARDS ? at(keys[COLLECT_CARDS - 1]) : null, keys.length);
    const msgs = commentCounts[u.id] || 0;
    earn(u.id, 'chatty', msgs >= 50 ? 0 : null, msgs);
  }

  // golden captain: most captain points of a finished round
  for (const r of Object.keys(ROUNDS).map(Number)) {
    const ms = matches.filter(m => m.round === r);
    if (!ms.every(m => m.done)) continue;
    const cap = {};
    for (const c of tl.contribs) if (c.round === r && c.role === 'c') cap[c.user] = (cap[c.user] || 0) + c.pts;
    const top = Math.max(0, ...Object.values(cap));
    if (top <= 0) continue;
    const day = Math.max(...ms.map(m => dayOf[m.id] ?? -1));
    for (const [uid, v] of Object.entries(cap)) if (v === top) earn(uid, 'goldcap', day);
  }
  // less is more: the best points-per-match of a finished round, unless he is also the round's champion on points
  for (const t of roundTables(matches, tl)) {
    if (t.round < LESS_FROM || !t.rows.length) continue;
    const ok = t.rows.filter(x => x.n >= (t.round === 7 ? 1 : LESS_MIN));
    const best = Math.max(-Infinity, ...ok.map(x => x.pts / x.n));
    if (!(best > 0)) continue;
    for (const x of ok) if (x.pts / x.n === best && x.pts < t.rows[0].pts && out[x.user]) earn(x.user, 'less', t.day);
  }
  return out;
}

/**
 * Tournament wrap-up of one user plus the league awards. `standings` = ranked rows with total and champBonus.
 */
export function wrapUp({ me, users, versionsByUser, matches, champ = {}, openedAt = {}, roundStart = {}, commentCounts = {}, timeline, standings, playersById = {}, leagueWrap = null }) {
  const tl = timeline;
  const byId = Object.fromEntries(matches.map(m => [m.id, m]));
  const ready = !!byId[701]?.done;
  const delta = t => t.inPts - t.outPts;
  // One user's decisions: transfers, the captain round by round, picks nobody else had, where the points came from.
  const profile = id => {
    const vs = versionsByUser[id] || [];
    const mine = contribsOfUser(tl.contribs, id);
    // transfers: base points of the incoming vs the outgoing player until the next window (or the end)
    const transfers = userTransfers(vs, openedAt, roundStart, playersById).flatMap(t => t.pairs.map(p => ({
      window: t.window, in: p.in, out: p.out,
      inPts: playerRoundPts(matches, p.in, t.rounds), outPts: p.out ? playerRoundPts(matches, p.out, t.rounds) : 0,
    })));
    // captain: rounds where the captain was the best scorer of the squad, and what an always-perfect pick would add
    let capHits = 0, capRounds = 0, capMissed = 0;
    const capList = [];
    for (const r of Object.keys(ROUNDS).map(Number)) {
      const rc = mine.filter(c => c.round === r);
      if (!rc.length) continue;
      capRounds++;
      const base = {};
      for (const c of rc) base[c.pid] = (base[c.pid] || 0) + c.base;
      const best = Math.max(...Object.values(base));
      const caps = [...new Set(rc.filter(c => c.role === 'c').map(c => c.pid))];
      const hit = caps.some(p => base[p] === best);
      if (hit) capHits++;
      capList.push({ round: r, pid: caps[0] || null, hit });
      const extra = rc.filter(c => c.role === 'c').reduce((t, c) => t + c.base * (CAPTAIN_MULT - 1), 0);
      capMissed += Math.max(0, best) * (CAPTAIN_MULT - 1) - extra;
    }
    const uniq = mine.filter(c => ownersOf(tl.contribs, c.mid, c.pid).length === 1).length;
    const gain = { all: 0, fav: 0, dog: 0 };
    for (const c of mine) {
      if (c.pts <= 0) continue;
      const cat = playersById[c.pid]?.cat;
      gain.all += c.pts;
      if (cat === 'fav') gain.fav += c.pts;
      if (['out', 'long', 'deb'].includes(cat)) gain.dog += c.pts;
    }
    const pct = v => (gain.all ? Math.round((v / gain.all) * 100) : 0);
    return { squad: vs.length > 0, mine, transfers, trNet: transfers.reduce((t, x) => t + delta(x), 0), capHits, capRounds, capMissed: Math.max(0, capMissed), capList,
      uniq, played: mine.length, fav: pct(gain.fav), dog: pct(gain.dog) };
  };
  // the part about the whole league is the same for everyone: pass `leagueWrap` (from a call with me = null) to reuse it
  const league = leagueWrap || (() => {
    const rows = standings.filter(s => s.hasSquad !== false);
    const champion = rows.filter(s => s.rank === 1).map(s => s.id);
    const topBonus = Math.max(0, ...standings.map(s => s.champBonus || 0));
    const visionary = topBonus > 0 ? { users: standings.filter(s => s.champBonus === topBonus).map(s => s.id), pts: topBonus } : null;
    let bestDay = null;
    for (const u of users) tl.series[u.id].pts.forEach((p, i) => { if (!bestDay || p > bestDay.pts) bestDay = { user: u.id, pts: p, day: i }; });
    const msgTop = Math.max(0, ...Object.values(commentCounts));
    const chatty = msgTop > 0 ? { users: Object.keys(commentCounts).filter(id => commentCounts[id] === msgTop).map(Number), n: msgTop } : null;
    const per = Object.fromEntries(users.map(u => [u.id, profile(u.id)]));
    // bad luck: the most captain losses, then the most negative captain points
    const pech = users.map(u => {
      const caps = per[u.id].mine.filter(c => c.role === 'c');
      return { user: u.id, losses: caps.filter(c => byId[c.mid].loser === c.pid).length, neg: caps.filter(c => c.pts < 0).reduce((t, c) => t + c.pts, 0) };
    }).filter(p => p.losses || p.neg).sort((a, b) => b.losses - a.losses || a.neg - b.neg)[0] || null;
    const messages = Object.values(commentCounts).reduce((t, n) => t + n, 0);
    // `per` (everybody's decisions) stays on the server: it only feeds the comparisons of the "me" part
    return { champion, visionary, bestDay, chatty, unlucky: pech, messages, per };
  })();
  if (!me) return { ready, league, me: null };

  const vs = versionsByUser[me] || [];
  const my = league.per?.[me] || profile(me);
  const { mine, transfers } = my;
  const total = standings.find(s => s.id === me)?.total || 0;
  const used = new Set();
  for (const m of matches) if (m.done) { const v = versionAt(vs, m.start); if (v) v.picks.forEach(p => used.add(p)); }
  const n180 = mine.reduce((t, c) => t + (byId[c.mid].stats?.[c.side === 1 ? 'p1' : 'p2']?.t180 || 0), 0);
  // MVP: the most points incl. multipliers
  const perPlayer = {};
  for (const c of mine) {
    const p = (perPlayer[c.pid] ||= { pid: c.pid, pts: 0, cap: 0, played: 0, won: 0 });
    p.pts += c.pts; p.played++; if (c.role === 'c') p.cap++; if (byId[c.mid].winner === c.pid) p.won++;
  }
  const mvpRow = maxBy(Object.values(perPlayer), p => p.pts);
  const mvp = mvpRow && { ...mvpRow, share: total ? Math.round((mvpRow.pts / total) * 100) : 0 };
  const bestTransfer = transfers.length ? maxBy(transfers, delta) : null;
  const worstTransfer = transfers.length > 1 ? maxBy(transfers.filter(t => t !== bestTransfer), t => -delta(t)) : null;
  // the others with a squad: how many had a better captain's nose, and the kind of manager one was next to them
  const others = Object.values(league.per || { [me]: my }).filter(p => p.squad);
  const capBetter = others.filter(p => p.capHits > my.capHits).length;
  return {
    ready, league,
    me: { players: used.size, transfers: transfers.length, n180, mvp, bestTransfer, worstTransfer, trNet: my.trNet,
      capHits: my.capHits, capRounds: my.capRounds, capMissed: my.capMissed, capList: my.capList, capBetter,
      style: managerStyle(my, others, Object.keys(openedAt).length > 0) },
  };
}

// The kind of manager, the first that fits best: the score of each is one's number against the best in the league.
export const STYLES = ['loyal', 'sniper', 'captain', 'contra', 'gambler', 'fav'];
/** `{ id, top, ...numbers }`: the style of `my` profile among `all` profiles (with one's own); `top` = nobody had more of it. */
export function managerStyle(my, all, windows) {
  const ratio = p => (p.capRounds >= 2 ? p.capHits / p.capRounds : 0), share = p => (p.played ? p.uniq / p.played : 0);
  const rel = f => { const top = Math.max(0, ...all.map(f)); return top > 0 ? Math.max(0, f(my)) / top : 0; };
  const score = {
    loyal: windows && my.squad && !my.transfers.length ? 1 : 0,
    sniper: my.trNet > 0 ? rel(p => p.trNet) : 0,
    captain: ratio(my) >= 0.5 ? rel(ratio) : 0,
    contra: all.length > 1 ? rel(share) : 0,
    gambler: rel(p => p.dog),
    fav: rel(p => p.fav),
  };
  const id = STYLES.reduce((best, k) => (score[k] > score[best] ? k : best), STYLES[0]);
  const none = !score[id];
  return { id: none ? 'fav' : id, top: !none && score[id] === 1, transfers: my.transfers.length, trNet: my.trNet, capHits: my.capHits, capRounds: my.capRounds,
    uniq: my.uniq, played: my.played, fav: my.fav, dog: my.dog };
}
