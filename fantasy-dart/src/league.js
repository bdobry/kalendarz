// The league as the API shows it: read from D1, derived once into a snapshot, rendered per viewer.
//
// Everything the page shows is derived from the tables (results, squads, champion tips, users, comments, settings,
// schedule, cards) and from the clock. Deriving it (points, ranks, day recaps, badges, wrap-up) is the expensive part,
// so it is done once into a snapshot that every viewer shares, and only a few cheap things are added per request:
// who is asking (their own squad, champion tip, the "me" block, comments for members), who is online, and the time.
//
// A snapshot holds while three things stay the same (see `snapshotKey` / `epoch`):
//   1. the data: `rev` in `settings`, which every write bumps (and which open pages poll anyway),
//   2. the code: the deployed version, so a fix in the scoring shows up right after a deploy,
//   3. the clock: between two moments at which the derived state can change on its own (a match starting, the
//      squad lock, a transfer window closing, a match day counting as over), capped at MAX_AGE.
// So the snapshot is never a source of truth: correcting a result, a squad or anything else in the tables (and
// bumping `rev`, which the API does on every write; POST /api/admin/refresh does it after a manual SQL fix)
// recomputes everything from scratch.
import data from './data.json';
import {
  CATS, ROUNDS, WINDOWS, POINTS, buildMatches, statsComplete, playerPoints, versionAt, backdateFirstRound, scoreUser, eliminatedSet,
  openWindow, squadStatus, rank, CHAMP_POINTS, championBonus, championEditable, matchOwners, latestDayIds,
  leagueTimeline, dayRecaps, dayOver, computeBadges, wrapUp, BADGES, specialCards, limitedMoments, userTransfers,
} from './scoring.js';

export const DEFAULT_LOCK = '2026-12-12T12:30:00Z'; // start of the second session; admin can move it
// One avatar per player, so there are more avatars than MAX_USERS.
export const AVATARS = [
  '🎯', '🦊', '🐻', '🐼', '🦁', '🐸', '🐙', '🦄', '🐲', '🦉', '🐺', '🦈', '🍺', '🍕', '🚀', '👑',
  '🗿', '💀', '🤡', '👽', '🤖', '👻', '💩', '🤠', '🥸', '😎', '🥶', '🤯', '🫡', '🫠', '🧌', '🧠',
  '🦍', '🐐', '🐒', '🦧', '🦆', '🦝', '🦥', '🐷', '🐔', '🦖', '🦀', '🐌', '🦞', '🐝', '🍆', '🌭',
  '🥒', '🧀', '🥔', '🌵', '🍌', '🥑', '🔥', '💎', '🧨', '🎲', '🎸', '🛸', '⚡', '🍳', '80', '🧻',
  ':180:', ':26:', ':polish-eagle:',
];
// Unicode reactions, then custom ones (":name:" keys that the page draws itself: 7TV emotes and our own).
export const REACTIONS = ['👍', '➕', '❤️', '🔥', '😂', '💀', '🤡', '🫡', '👏', '😭', '🐐', '🇵🇱',
  '🎯', '🍺', '🍻', '💯', '🎣', '🐟', '🐳', '🏆', '😱', '🤯', '😬', '🙈', '👀', '🥶', '🙏', '🍀', '😴', '🫠',
  ':180:', ':170:', ':26:', ':polish-eagle:', ':ratajhype:', ':ratajletsgo:', ':ratajsigma:',
  ':dirklol:', ':dirkrage:', ':asp:', ':lukegoat:', ':gianyou:', ':giansigma:', ':bullyhuh:', ':bullyyes:',
  ':bigfish:', ':littler:', ':tomattler:', ':mvg:', ':bunting:', ':bunting3:', ':price:', ':gezzy-huh:', ':price-cant-hear:', ':whistle:', ':cinema:', ':dartstime:', ':darts:'];
export const MAX_COMMENT = 280;
export const COMMENTS_SHOWN = 1500;  // comments under matches in the state: a safety cap, meant to hold the whole tournament (they have no pages)
export const CHAT_SHOWN = 150;       // latest messages of the league-wide thread in the state; older ones come in pages
/** Comments with the start of the one they answer; append WHERE / ORDER BY on `c`. */
export const COMMENT_SQL = 'SELECT c.id, c.match_id, c.user_id, c.text, c.created_at, c.reply_to, q.user_id AS q_user, substr(q.text, 1, 160) AS q_text FROM comments c LEFT JOIN comments q ON q.id = c.reply_to';
/** re = the comment it answers: { id, u, t }, only { id } once that one was deleted. */
export const outComment = c => ({
  id: c.id, m: c.match_id, u: c.user_id, text: c.text, at: c.created_at,
  ...(c.reply_to ? { re: c.q_user ? { id: c.reply_to, u: c.q_user, t: c.q_text } : { id: c.reply_to } } : {}),
});
export const playersById = Object.fromEntries(data.players.map(p => [p.id, p]));
/** A snapshot is recomputed at least this often, whatever else holds: only a safety net (every write through the API
 *  bumps rev, a manual fix in the database is followed by POST /api/admin/refresh), so it can be long. */
export const MAX_AGE = 6 * 3600e3;

// Planned start of every first-round match: a session plays its matches in schedule order, about an hour apart.
// Display only (scoring uses the session start); the `schedule` table overrides it with the published time.
export const PLANNED = {};
{
  const sessions = {};
  data.r1.forEach((m, k) => (sessions[m.start] ||= []).push({ id: 101 + k, no: m.no }));
  for (const [start, ms] of Object.entries(sessions)) {
    ms.sort((a, b) => a.no - b.no).forEach((m, i) => { PLANNED[m.id] = new Date(Date.parse(start) + (5 + 60 * i) * 60000).toISOString(); });
  }
}
// "on" = page open in the last couple of minutes, "day" = seen in the last 24 hours.
export const presence = (iso, now) => { const age = iso ? now - Date.parse(iso) : Infinity; return age < 150e3 ? 'on' : age < 864e5 ? 'day' : 'off'; };
/** What is read per request about everyone: last_seen and how far they have read the chat. */
export const LIVE_SQL = 'SELECT u.id, u.last_seen, r.last_id, r.at AS read_at FROM users u LEFT JOIN chat_reads r ON r.user_id = u.id';
export const readsOf = rows => Object.fromEntries(rows.filter(u => u.last_id).map(u => [u.id, { id: u.last_id, at: u.read_at }]));
// Open pages poll /api/rev and reload only when this counter has moved; a snapshot is keyed by it too.
export const bumpRev = env => env.DB.prepare("INSERT INTO settings (key, value) VALUES ('rev', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1");

/** Everything the league is derived from, in one consistent read (a D1 batch is one transaction). */
export async function loadLeague(env) {
  const [users, squads, results, settings, champs, comments, chat, reactions, schedule, counts] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, avatar, last_seen FROM users ORDER BY id'),
    env.DB.prepare('SELECT user_id, saved_at, picks, captain, vice FROM squads ORDER BY saved_at, id'),
    // entered_at = when the result was first entered: it decides the match day, so a later correction moves nothing.
    env.DB.prepare('SELECT match_id, s1, s2, stats, COALESCE(entered_at, updated_at) AS entered_at FROM results'),
    env.DB.prepare("SELECT key, value FROM settings WHERE key NOT LIKE 'push:%' AND key NOT LIKE 'sig:%'"),
    env.DB.prepare('SELECT user_id, player FROM champ_picks'),
    env.DB.prepare(`${COMMENT_SQL} WHERE c.match_id <> 0 ORDER BY c.id DESC LIMIT ?`).bind(COMMENTS_SHOWN),
    env.DB.prepare(`${COMMENT_SQL} WHERE c.match_id = 0 ORDER BY c.id DESC LIMIT ?`).bind(CHAT_SHOWN),
    env.DB.prepare('SELECT target, user_id, emoji FROM reactions'),
    env.DB.prepare('SELECT match_id, planned FROM schedule'),
    env.DB.prepare('SELECT user_id, COUNT(*) AS n FROM comments GROUP BY user_id'),
  ]);
  // Special cards that were earned (stored, so a later correction of a result does not take one away). Its own query:
  // a database without the table yet must not break the API.
  let cards = [];
  try { cards = (await env.DB.prepare('SELECT user_id, kind, ref, day, data, created_at FROM cards ORDER BY day, created_at').all()).results; } catch (err) { console.error('cards', err); }
  return deriveLeague({
    users: users.results, squads: squads.results, results: results.results, settings: settings.results, champs: champs.results,
    comments: [...comments.results, ...chat.results], reactions: reactions.results, schedule: schedule.results, counts: counts.results, cards,
  });
}

/** The rows of loadLeague, parsed and joined. Pure, so tests can build a league without a database. */
export function deriveLeague({ users, squads = [], results = [], settings = [], champs = [], comments = [], reactions = [], schedule = [], counts = [], cards = [] }) {
  const set = Object.fromEntries(settings.map(r => [r.key, r.value]));
  const resultMap = Object.fromEntries(results.map(r => [r.match_id, { s1: r.s1, s2: r.s2, stats: typeof r.stats === 'string' ? JSON.parse(r.stats) : r.stats }]));
  const versions = {};
  for (const s of squads) (versions[s.user_id] ||= []).push({ savedAt: s.saved_at, picks: typeof s.picks === 'string' ? JSON.parse(s.picks) : s.picks, captain: s.captain, vice: s.vice });
  const matches = buildMatches(data, resultMap);
  const openedAt = Object.fromEntries(WINDOWS.map(w => [w.id, set[`${w.id}_open`]]));
  const r1 = { lock: set.lock || DEFAULT_LOCK, start: data.roundStart[1], end: openedAt[WINDOWS[0].id] || data.roundStart[2] };
  for (const id in versions) versions[id] = backdateFirstRound(versions[id], r1);
  const enteredAt = Object.fromEntries(results.map(r => [r.match_id, r.entered_at]));
  const planned = Object.fromEntries(schedule.map(r => [r.match_id, r.planned]));
  // The match day of a result is the day its match was planned for (results are often entered the next morning).
  const dayAt = Object.fromEntries(results.map(r => [r.match_id, planned[r.match_id] || PLANNED[r.match_id] || r.entered_at]));
  // Standings as they were before the latest match day, for the rank-movement arrows.
  const latest = latestDayIds(enteredAt, dayAt);
  const prevMatches = latest && buildMatches(data, Object.fromEntries(Object.entries(resultMap).filter(([id]) => !latest.includes(Number(id)))));
  const champ = Object.fromEntries(champs.map(c => [c.user_id, c.player]));
  const social = {
    comments: [...comments].sort((a, b) => b.id - a.id).map(outComment),
    reactions: reactions.map(r => ({ t: r.target, u: r.user_id, e: r.emoji })),
  };
  const commentCounts = Object.fromEntries(counts.map(r => [r.user_id, r.n]));
  return {
    cards, users: users.map(u => ({ id: u.id, name: u.name, avatar: u.avatar, last_seen: u.last_seen ?? null })), versions, matches, prevMatches, champ,
    lock: set.lock || DEFAULT_LOCK, openedAt, social, planned, rev: Number(set.rev || 0), enteredAt, dayAt, commentCounts,
    editorial: editorialOf(settings), wrapText: wrapTextOf(settings),
  };
}

/** The night editor's words for the Kurier's front pages, kept in settings as "ed:<day key>" → JSON (see cleanEditorial). */
function editorialOf(settings) {
  const out = {};
  for (const r of settings) if (r.key.startsWith('ed:')) { try { out[r.key.slice(3)] = JSON.parse(r.value); } catch {} }
  return out;
}
/** The editors' words for one manager's wrap-up slides, kept in settings as "wr:<user id>" → JSON (see cleanWrapText). */
function wrapTextOf(settings) {
  const out = {};
  for (const r of settings) if (r.key.startsWith('wr:')) { try { out[r.key.slice(3)] = JSON.parse(r.value); } catch {} }
  return out;
}
/**
 * What the editors may write for one manager's wrap-up, checked and cut to what fits the slides:
 * { story: { title, chapters: [[day key, text] × 3] }, turn: { title, body, more, from, to (player ids) }, whatif, letter: [paragraphs] }.
 * Every part is optional; a slide without words writes its own from the numbers, only the letter is left out.
 * `days` = the keys of the match days. Returns { text } or { error }.
 */
export function cleanWrapText(e, days) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { error: 'Pole "text" musi być obiektem.' };
  const str = (v, max, name) => { if (typeof v !== 'string' || !v.trim()) throw new Error(`"${name}" musi być tekstem.`); const t = v.trim().replace(/\s+/g, ' '); if (t.length > max) throw new Error(`"${name}" ma ${t.length} znaków, najwyżej ${max}.`); return t; };
  const pid = (v, name) => { if (v == null) return undefined; if (!Object.hasOwn(playersById, String(v))) throw new Error(`"${name}": nie ma takiego zawodnika.`); return String(v); };
  try {
    const out = {};
    if (e.story != null) {
      const ch = e.story.chapters;
      if (!Array.isArray(ch) || ch.length !== 3) throw new Error('"story.chapters": dokładnie 3 rozdziały [dzień, treść].');
      out.story = { title: str(e.story.title, 34, 'story.title'), chapters: ch.map((c, k) => {
        if (!Array.isArray(c) || !days.includes(c[0])) throw new Error(`"story.chapters[${k}]": [dzień meczowy RRRR-MM-DD, treść].`);
        return [c[0], str(c[1], 110, `story.chapters[${k}]`)];
      }) };
      if (ch.some((c, k) => k && c[0] <= ch[k - 1][0])) throw new Error('"story.chapters": dni po kolei, każdy inny.');
    }
    if (e.turn != null) out.turn = { title: str(e.turn.title, 40, 'turn.title'), body: str(e.turn.body, 200, 'turn.body'), more: e.turn.more ? str(e.turn.more, 130, 'turn.more') : undefined, from: pid(e.turn.from, 'turn.from'), to: pid(e.turn.to, 'turn.to') };
    if (e.whatif != null) out.whatif = str(e.whatif, 170, 'whatif');
    if (e.letter != null) {
      if (!Array.isArray(e.letter) || !e.letter.length || e.letter.length > 4) throw new Error('"letter": od 1 do 4 akapitów.');
      out.letter = e.letter.map((p, k) => str(p, 210, `letter[${k}]`));
      if (out.letter.join('').length > 560) throw new Error('"letter": razem najwyżej 560 znaków.');
    }
    return Object.keys(out).length ? { text: JSON.parse(JSON.stringify(out)) } : { error: 'Pusty tekst.' };
  } catch (err) { return { error: err.message }; }
}
/** The automatic briefs of the Kurier's front page the editor may leave out (index.html, DAY_DRAW.news). */
/** The special front pages the night editor may ask for (the automatic ones fire by themselves, see index.html). */
export const SPECIALS = ['hanba', 'dziekujemy', 'final', 'kaput', 'tarcza'];
export const ED_SKIP = ['climber', 'lead', 'also', 'poles', 'gem', 'flop', 'mvp', 'co170', 't180', 'none'];
/**
 * What the night editor may put on a front page, checked and cut to what fits: { kick, head, hi, deck, pid (the face next to
 * the headline, a player id),
 * smak: { label, title, body, src, who (a user id) | pid (a player id) }, briefs: [[title, body], …], skip: [keys] }.
 * Every part is optional. Returns { ed } or { error }.
 */
export function cleanEditorial(e, users) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { error: 'Pole "ed" musi być obiektem.' };
  const str = (v, max, name) => { if (v == null || v === '') return undefined; if (typeof v !== 'string') throw new Error(`"${name}" musi być tekstem.`); const t = v.trim().replace(/\s+/g, ' '); if (t.length > max) throw new Error(`"${name}" ma ${t.length} znaków, najwyżej ${max}.`); return t; };
  try {
    const ed = { kick: str(e.kick, 28, 'kick'), head: str(e.head, 70, 'head'), hi: str(e.hi, 40, 'hi'), deck: str(e.deck, 170, 'deck') };
    if (e.pid != null) { if (!Object.hasOwn(playersById, String(e.pid))) throw new Error('"pid": nie ma takiego zawodnika.'); ed.pid = String(e.pid); }
    if (ed.hi && !(ed.head || '').toUpperCase().endsWith(ed.hi.toUpperCase())) throw new Error('"hi" musi być końcówką "head" (te słowa idą na żółto).');
    if (e.smak) {
      const s = e.smak, who = s.who == null ? undefined : Number(s.who), pid = s.pid == null ? undefined : String(s.pid);
      if (who !== undefined && !users.some(u => u.id === who)) throw new Error('"smak.who": nie ma takiego gracza.');
      if (pid !== undefined && !Object.hasOwn(playersById, pid)) throw new Error('"smak.pid": nie ma takiego zawodnika.');
      ed.smak = { label: str(s.label, 22, 'smak.label'), title: str(s.title, 75, 'smak.title'), body: str(s.body, 120, 'smak.body'), src: str(s.src, 24, 'smak.src'), who, pid };
      if (!ed.smak.label || !ed.smak.title) throw new Error('"smak" potrzebuje "label" i "title".');
    }
    if (e.briefs != null) {
      if (!Array.isArray(e.briefs) || e.briefs.length > 3) throw new Error('"briefs": najwyżej 3 notki [tytuł, treść].');
      ed.briefs = e.briefs.map((b, k) => { if (!Array.isArray(b) || b.length !== 2) throw new Error(`"briefs[${k}]" musi być parą [tytuł, treść].`); return [str(b[0], 34, `briefs[${k}][0]`), str(b[1], 130, `briefs[${k}][1]`)]; });
      if (ed.briefs.some(b => !b[0] || !b[1])) throw new Error('Notka potrzebuje tytułu i treści.');
    }
    if (e.special != null) {
      // a special front page (index.html, specialsAll): 'none' keeps the day plain; tarcza needs a darter
      const sp = e.special;
      if (sp === 'none') ed.special = 'none';
      else {
        if (!sp || typeof sp !== 'object' || !SPECIALS.includes(sp.kind)) throw new Error(`"special" to "none" albo { kind: ${SPECIALS.join(' | ')} }.`);
        ed.special = { kind: sp.kind, text: str(sp.text, 140, 'special.text') };
        if (sp.kind === 'tarcza') { if (!Object.hasOwn(playersById, String(sp.pid))) throw new Error('"special.pid": nie ma takiego zawodnika.'); ed.special.pid = String(sp.pid); }
      }
    }
    if (e.skip != null) {
      if (!Array.isArray(e.skip) || e.skip.some(k => !ED_SKIP.includes(k))) throw new Error(`"skip" może mieć tylko: ${ED_SKIP.join(', ')}.`);
      ed.skip = [...new Set(e.skip)];
    }
    const clean = JSON.parse(JSON.stringify(ed));
    return Object.keys(clean).length ? { ed: clean } : { error: 'Pusta redakcja.' };
  } catch (err) { return { error: err.message }; }
}

const plannedOf = league => m => league.planned[m.id] || PLANNED[m.id] || null;
/** Whether match day i of the timeline is finished (every match planned for it has a result). */
export const dayOverOf = (league, timeline, now) => i => dayOver(timeline.days[i].key, league.matches, plannedOf(league), now);
const storyOf = league => ({
  users: league.users, versionsByUser: league.versions, matches: league.matches, champ: league.champ, openedAt: league.openedAt,
  roundStart: data.roundStart, commentCounts: league.commentCounts,
});
export const timelineOf = league => leagueTimeline({ ...storyOf(league), updatedAtById: league.enteredAt, dayAtById: league.dayAt });

/**
 * The time span [from, until) around `now` in which nothing derived changes by the clock alone: the derived state
 * depends on the time only through these moments (a match starting: owners and visible squads; the lock: champion
 * tips; a round start: a transfer window closing; two days after a match day: the day counts as over anyway).
 * Capped at MAX_AGE. The tests check the snapshot against a fresh one at many moments, so a new time-dependent
 * feature that is missing here fails them.
 */
export function epoch(league, timeline, now, maxAge = MAX_AGE) {
  const moments = [
    ...league.matches.map(m => m.start), league.lock, ...Object.values(data.roundStart),
    ...timeline.days.map(d => Date.parse(d.key + 'T06:00:00Z') + 2 * 864e5), ...limitedMoments(),
  ].map(t => (typeof t === 'number' ? t : Date.parse(t))).filter(Number.isFinite);
  let from = 0, until = now + maxAge;
  for (const t of moments) {
    if (t <= now && t > from) from = t;
    if (t > now && t < until) until = t;
  }
  return { from, until };
}

/**
 * Special cards earned now that are not stored yet (`fresh`), and stored ones that lack the player's role (`roles`,
 * cards stored before the role was kept get it once; nothing else in a stored card changes).
 */
export function cardChanges(league, timeline, now, recaps = dayRecaps(timeline, league.matches)) {
  const have = new Set((league.cards || []).map(c => `${c.user_id}|${c.kind}|${c.ref}`));
  const earned = specialCards({ matches: league.matches, timeline, playersById, now, over: dayOverOf(league, timeline, now), recaps });
  const fresh = earned.filter(c => !have.has(`${c.user}|${c.kind}|${c.ref}`));
  const byKey = Object.fromEntries(earned.map(c => [`${c.user}|${c.kind}|${c.ref}`, c]));
  const roles = (league.cards || []).flatMap(c => {
    const cur = byKey[`${c.user_id}|${c.kind}|${c.ref}`], old = JSON.parse(c.data);
    return cur && 'role' in cur.data && !('role' in old) ? [{ c, data: { ...old, role: cur.data.role } }] : [];
  });
  const stale = (league.cards || []).filter(c => !byKey[`${c.user_id}|${c.kind}|${c.ref}`]);
  return { fresh, roles, stale };
}

/** The "me" block: one's own squad, what may be changed now, the champion tip. */
function meBlock(me, versions, champ, lock, window, now) {
  const vs = versions[me.id] || [];
  const st = squadStatus({ versions: vs, lock, window, now });
  const current = vs[vs.length - 1] || null;
  return {
    id: me.id, name: me.name, avatar: me.avatar, code: me.code,
    squad: current && { picks: current.picks, captain: current.captain, vice: current.vice },
    champ: champ[me.id] || null,
    champEditable: championEditable({ current: champ[me.id], lock, lateUntil: data.roundStart[2], now }),
    status: { mode: st.mode, until: st.until || null, transfers: st.transfers ?? null, baseline: st.baseline ? st.baseline.picks : null },
  };
}

/**
 * Derives everything the page shows that is the same for every viewer, plus what `renderState` needs to fill in the
 * rest per viewer. The result is plain JSON (it is stored in D1 as is): `head` and `matches` are ready JSON text,
 * so a request does not serialise the big parts again.
 */
/** Everyone's points per match day split by round, { [user]: { [round]: [pts on day 0, day 1, …] } }, without the
 *  champion tip (the days of the World Championship mix rounds, so the ranking chart of one round needs this split). */
function roundDays(timeline) {
  const out = {};
  for (const c of timeline.contribs) ((out[c.user] ||= {})[c.round] ||= Array(timeline.days.length).fill(0))[c.day] += c.pts;
  return out;
}

/**
 * The armband round by round: { r, c, v } for each round that has started, from the squad in force at its start (the
 * first squad of a user who came in during the round otherwise). Only started rounds, so a window's pending captain
 * stays hidden like its transfers.
 */
export function roundCaps(versions, lastStart) {
  const out = [];
  for (const r of Object.keys(ROUNDS).map(Number).sort((a, b) => a - b)) {
    const start = Date.parse(data.roundStart[r]);
    if (!(start <= lastStart)) continue;
    const next = data.roundStart[r + 1] ? Date.parse(data.roundStart[r + 1]) - 1 : Infinity;
    const v = versionAt(versions, start) || versionAt(versions, Math.min(lastStart, next));
    if (v) out.push({ r, c: v.captain, v: v.vice });
  }
  return out;
}

export function buildSnapshot(league, now, { ver = 'dev', timeline = timelineOf(league), recaps = dayRecaps(timeline, league.matches), maxAge = MAX_AGE } = {}) {
  const { users, versions, matches, prevMatches, champ, lock, openedAt } = league;
  const window = openWindow(matches, data, openedAt, now);
  const eliminated = eliminatedSet(matches);
  const started = m => Date.parse(m.start) <= now;

  // Other people's squads become visible only once they have been "used" by a started match.
  const lastStart = matches.filter(started).reduce((t, m) => Math.max(t, Date.parse(m.start)), 0);
  const shown = uid => versionAt(versions[uid] || [], lastStart);

  const playerPts = {};
  const outMatches = matches.map(m => {
    const o = { id: m.id, round: m.round, p1: m.p1, p2: m.p2, start: m.start, done: m.done, s1: m.s1, s2: m.s2 };
    if (m.p1 || m.p2) o.owners = matchOwners(m, users, versions, now, shown);
    // planned start of this very match; plannedExact = taken from the published schedule, not estimated
    o.planned = league.planned[m.id] || PLANNED[m.id] || null;
    o.plannedExact = !!league.planned[m.id];
    if (m.done) {
      o.stats = m.stats;
      o.partial = !statsComplete(m.stats.p1) || !statsComplete(m.stats.p2);
      o.pts = { p1: playerPoints(m, 1), p2: playerPoints(m, 2) };
      playerPts[m.p1] = (playerPts[m.p1] || 0) + o.pts.p1.total;
      playerPts[m.p2] = (playerPts[m.p2] || 0) + o.pts.p2.total;
    }
    return o;
  });

  const locked = now >= Date.parse(lock);
  const totalWith = (u, ms) => scoreUser(versions[u.id] || [], ms).total + championBonus(champ[u.id], ms);
  const prevRank = prevMatches && Object.fromEntries(rank(users.map(u => ({ id: u.id, name: u.name, total: totalWith(u, prevMatches) }))).map(r => [r.id, r]));
  // presence, seen and one's own champion tip are filled in per request
  const standings = rank(users.map(u => {
    const vs = versions[u.id] || [];
    const score = scoreUser(vs, matches);
    const sq = versionAt(vs, lastStart);
    const bonus = championBonus(champ[u.id], matches);
    return {
      id: u.id, name: u.name, avatar: u.avatar, total: score.total + bonus, byPlayer: score.byPlayer, byRound: score.byRound,
      hasSquad: vs.length > 0,
      squad: sq ? { picks: sq.picks, captain: sq.captain, vice: sq.vice } : null,
      // Transfers of the windows whose next round has started (a squad of that round is visible by then): r = the
      // first round the incoming player plays for the user. Pending changes of an open window stay hidden.
      moves: userTransfers(vs, openedAt, data.roundStart, playersById)
        .filter(t => Date.parse(data.roundStart[t.rounds[0]]) <= lastStart)
        .flatMap(t => t.pairs.map(p => ({ r: t.rounds[0], in: p.in, out: p.out }))),
      caps: roundCaps(vs, lastStart),
      // Champion tips stay hidden from the others until the squads lock.
      champ: champ[u.id] && locked ? champ[u.id] : null, hasChamp: !!champ[u.id], champBonus: bonus,
      gain: prevRank ? score.total + bonus - prevRank[u.id].total : null,
      prevRank: prevRank ? prevRank[u.id].rank : null,
    };
  }));

  // Season story: points per match day (chart, sparkline), day recaps, badges and the tournament wrap-up.
  const story = storyOf(league);
  const over = dayOverOf(league, timeline, now);
  const cardDays = (league.cards || []).reduce((by, c) => { (by[c.user_id] ||= []).push(c.day); return by; }, {});
  const badges = computeBadges({ ...story, timeline, playersById, over, cards: cardDays });
  const wrapAll = wrapUp({ ...story, timeline, standings, playersById, me: null });
  const wrapMe = Object.fromEntries(users.map(u => [u.id, { ...wrapUp({ ...story, timeline, standings, playersById, me: u.id, leagueWrap: wrapAll.league }).me, text: league.wrapText?.[u.id] }]));

  const fixed = {
    lock, cats: CATS, rounds: ROUNDS, points: POINTS, champPoints: CHAMP_POINTS, avatars: AVATARS,
    roundStart: data.roundStart,
    window: window && { id: window.id, after: window.after, closeAt: window.closeAt, transfers: window.transfers },
    players: data.players.map(p => ({ ...p, out: eliminated.has(p.id), pts: playerPts[p.id] || 0 })),
    cards: (league.cards || []).reduce((by, c) => { (by[c.user_id] ||= []).push({ k: c.kind, ref: c.ref, day: c.day, at: c.created_at, ...JSON.parse(c.data) }); return by; }, {}),
    rev: league.rev, reactionEmoji: REACTIONS, maxComment: MAX_COMMENT, chatShown: CHAT_SHOWN,
    timeline: {
      days: timeline.days.map(d => ({ key: d.key, at: d.at, ids: d.ids })), windows: timeline.windows,
      series: (rd => Object.fromEntries(Object.entries(timeline.series).map(([id, s]) => [id, { pts: s.pts, cum: s.cum, rank: s.rank, rd: rd[id] || {} }])))(roundDays(timeline)),
    },
    recaps: recaps.map((r, i) => ({ ...r, over: over(i) })), badgeDefs: BADGES, badges,
    editorial: league.editorial || {},
  };
  const { from, until } = epoch(league, timeline, now, maxAge);
  return {
    ver, rev: league.rev, from, until, at: now,
    head: JSON.stringify(fixed).slice(1, -1),
    matches: outMatches.map(o => JSON.stringify(o)),
    // the matches not started yet: their owners show one's own latest squad, filled in per viewer
    open: outMatches.flatMap((o, i) => (o.owners && !started(o) ? [{ i, m: o }] : [])),
    standings, wrap: { ...wrapAll, league: { ...wrapAll.league, per: undefined } }, wrapMe,
    // per-viewer inputs; never sent as they are
    // the newest match day, for the cron's daily summary (it parses the whole state only when there is one to send)
    lastDay: recaps.length ? { key: recaps[recaps.length - 1].key, over: over(recaps.length - 1) } : null,
    private: {
      champ, lock, window,
      versions,
      comments: JSON.stringify(league.social.comments), reactions: JSON.stringify(league.social.reactions),
    },
  };
}

/**
 * The state for one viewer as JSON text. me = { id, name, avatar, code } or null; live = { seen: { userId: iso } },
 * the last_seen of everyone (online dots) and, in `reads`, how far they have read the chat; both read per request.
 */
export function renderState(snap, me, live, now) {
  const p = snap.private;
  const seen = live.seen || {};
  let matches = snap.matches;
  if (me) {
    // One sees one's own latest squad in the matches not started yet (the others see the squad used so far).
    const vs = p.versions[me.id] || [];
    const v = vs[vs.length - 1] || null;
    matches = matches.slice();
    for (const { i, m } of snap.open) {
      const owners = {};
      for (const side of ['p1', 'p2']) {
        const list = m.owners[side].filter(o => o.id !== me.id);
        const pid = m[side];
        if (v && pid && v.picks.includes(pid)) {
          list.push({ id: me.id, role: v.captain === pid ? 'c' : v.vice === pid ? 'v' : null });
          list.sort((a, b) => a.id - b.id);   // users in id order, as matchOwners lists them
        }
        owners[side] = list;
      }
      matches[i] = JSON.stringify({ ...m, owners });
    }
  }
  const standings = snap.standings.map(s => ({
    ...s,
    presence: me && me.id === s.id ? 'on' : presence(seen[s.id] || null, now),
    seen: seen[s.id] || null,
    champ: me && me.id === s.id ? p.champ[s.id] || null : s.champ,
  }));
  const wrap = { ...snap.wrap, me: me ? snap.wrapMe[me.id] ?? null : null };
  const meOut = me ? meBlock(me, p.versions, p.champ, p.lock, p.window, now) : null;
  return `{"now":${JSON.stringify(new Date(now).toISOString())},${snap.head},"matches":[${matches.join(',')}],`
    + `"standings":${JSON.stringify(standings)},"me":${JSON.stringify(meOut)},"wrap":${JSON.stringify(wrap)},`
    + `"comments":${me ? p.comments : '[]'},"reactions":${me ? p.reactions : '[]'},"reads":${JSON.stringify(me ? live.reads || {} : {})}}`;
}

/** The last_seen of everyone, as renderState wants it, from a league (tests, cron). */
export const liveOf = league => ({ seen: Object.fromEntries(league.users.map(u => [u.id, u.last_seen || null])) });

/** The whole state for one viewer as an object, straight from a league (cron, tests). */
export const buildState = (league, me, now) => JSON.parse(renderState(buildSnapshot(league, now), me, liveOf(league), now));
