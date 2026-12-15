// Fantasy Dart — private one-off league API (Cloudflare Worker + D1).
import data from './data.json';
import {
  CATS, ROUNDS, WINDOWS, POINTS, buildMatches, validSetScore, cleanStats, statsComplete, playerPoints,
  versionAt, scoreUser, eliminatedSet, openWindow, squadStatus, squadSaveError, rank,
  CHAMP_POINTS, championBonus, championEditable, championPickError, matchOwners, latestDayIds,
  leagueTimeline, dayRecaps, dayOver, computeBadges, wrapUp, BADGES, specialCards,
} from './scoring.js';
import { pushRoute, pushWindowOpened, pushResult, pushChat, pushCron, pushLeaderCard, pushSeasonCard } from './push.js';

const DEFAULT_LOCK = '2026-12-12T12:30:00Z'; // start of the second session; admin can move it
const MAX_USERS = 60;
// One avatar per player, so there are more avatars than MAX_USERS.
const AVATARS = [
  '🎯', '🦊', '🐻', '🐼', '🦁', '🐸', '🐙', '🦄', '🐲', '🦉', '🐺', '🦈', '🍺', '🍕', '🚀', '👑',
  '🗿', '💀', '🤡', '👽', '🤖', '👻', '💩', '🤠', '🥸', '😎', '🥶', '🤯', '🫡', '🫠', '🧌', '🧠',
  '🦍', '🐐', '🐒', '🦧', '🦆', '🦝', '🦥', '🐷', '🐔', '🦖', '🦀', '🐌', '🦞', '🐝', '🍆', '🌭',
  '🥒', '🧀', '🥔', '🌵', '🍌', '🥑', '🔥', '💎', '🧨', '🎲', '🎸', '🛸', '⚡', '🍳', '80', '🧻',
  ':180:', ':26:', ':polish-eagle:',
];
// Unicode reactions, then custom ones (":name:" keys that the page draws itself: 7TV emotes and our own).
const REACTIONS = ['👍', '❤️', '🔥', '😂', '💀', '🤡', '🫡', '👏', '😭', '🐐', '🇵🇱',
  ':180:', ':170:', ':26:', ':polish-eagle:', ':bigfish:', ':littler:', ':mvg:', ':bunting:', ':bunting3:', ':price:', ':gezzy-huh:', ':price-cant-hear:', ':whistle:', ':cinema:', ':dartstime:', ':darts:'];
const MAX_COMMENT = 280;
const COMMENTS_SHOWN = 200;   // latest comments under matches in the state
const CHAT_SHOWN = 150;       // latest messages of the league-wide thread in the state; older ones come in pages of CHAT_PAGE
const CHAT_PAGE = 150;
const outComment = c => ({ id: c.id, m: c.match_id, u: c.user_id, text: c.text, at: c.created_at });
const MATCH_IDS = new Set(buildMatches(data, {}).map(m => m.id));
const cleanComment = v => (typeof v === 'string'
  ? [...v.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n').trim()].slice(0, MAX_COMMENT).join('')
  : '');
// Planned start of every first-round match: a session plays its matches in schedule order, about an hour apart.
// Display only (scoring uses the session start); the `schedule` table overrides it with the published time.
const PLANNED = {};
{
  const sessions = {};
  data.r1.forEach((m, k) => (sessions[m.start] ||= []).push({ id: 101 + k, no: m.no }));
  for (const [start, ms] of Object.entries(sessions)) {
    ms.sort((a, b) => a.no - b.no).forEach((m, i) => { PLANNED[m.id] = new Date(Date.parse(start) + (5 + 60 * i) * 60000).toISOString(); });
  }
}
// "on" = page open in the last couple of minutes, "day" = seen in the last 24 hours.
const presence = (iso, now) => { const age = iso ? now - Date.parse(iso) : Infinity; return age < 150e3 ? 'on' : age < 864e5 ? 'day' : 'off'; };
const touch = (env, token, now) => env.DB.prepare('UPDATE users SET last_seen = ? WHERE token = ? AND (last_seen IS NULL OR last_seen < ?)')
  .bind(new Date(now).toISOString(), token, new Date(now - 45e3).toISOString());
const bearer = req => (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
// Open pages poll /api/rev and reload only when this counter has moved.
const bumpRev = env => env.DB.prepare("INSERT INTO settings (key, value) VALUES ('rev', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1");
const AVATAR_TAKEN = 'Ten avatar jest już zajęty — wybierz inny.';
const playersById = Object.fromEntries(data.players.map(p => [p.id, p]));

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,authorization,x-admin-key',
  'access-control-max-age': '86400',
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS } });
const fail = (error, status = 400) => json({ error }, status);

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map(b => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
const cleanName = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 20) : '');

async function loadLeague(env) {
  const [users, squads, results, settings, champs, comments, chat, reactions, schedule, counts] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, avatar, code, token, last_seen FROM users ORDER BY id'),
    env.DB.prepare('SELECT user_id, saved_at, picks, captain, vice FROM squads ORDER BY saved_at, id'),
    env.DB.prepare('SELECT match_id, s1, s2, stats, updated_at FROM results'),
    env.DB.prepare('SELECT key, value FROM settings'),
    env.DB.prepare('SELECT user_id, player FROM champ_picks'),
    env.DB.prepare('SELECT id, match_id, user_id, text, created_at FROM comments WHERE match_id <> 0 ORDER BY id DESC LIMIT ?').bind(COMMENTS_SHOWN),
    env.DB.prepare('SELECT id, match_id, user_id, text, created_at FROM comments WHERE match_id = 0 ORDER BY id DESC LIMIT ?').bind(CHAT_SHOWN),
    env.DB.prepare('SELECT target, user_id, emoji FROM reactions'),
    env.DB.prepare('SELECT match_id, planned FROM schedule'),
    env.DB.prepare('SELECT user_id, COUNT(*) AS n FROM comments GROUP BY user_id'),
  ]);
  const set = Object.fromEntries(settings.results.map(r => [r.key, r.value]));
  const resultMap = Object.fromEntries(results.results.map(r => [r.match_id, { s1: r.s1, s2: r.s2, stats: JSON.parse(r.stats) }]));
  const versions = {};
  for (const s of squads.results) (versions[s.user_id] ||= []).push({ savedAt: s.saved_at, picks: JSON.parse(s.picks), captain: s.captain, vice: s.vice });
  const matches = buildMatches(data, resultMap);
  const openedAt = Object.fromEntries(WINDOWS.map(w => [w.id, set[`${w.id}_open`]]));
  // Standings as they were before the latest match day, for the rank-movement arrows.
  const updatedAt = Object.fromEntries(results.results.map(r => [r.match_id, r.updated_at]));
  const planned = Object.fromEntries(schedule.results.map(r => [r.match_id, r.planned]));
  // The match day of a result is the day its match was planned for (results are often entered the next morning).
  const dayAt = Object.fromEntries(results.results.map(r => [r.match_id, planned[r.match_id] || PLANNED[r.match_id] || r.updated_at]));
  const latest = latestDayIds(updatedAt, dayAt);
  const prevMatches = latest && buildMatches(data, Object.fromEntries(Object.entries(resultMap).filter(([id]) => !latest.includes(Number(id)))));
  const champ = Object.fromEntries(champs.results.map(c => [c.user_id, c.player]));
  const social = {
    comments: [...comments.results, ...chat.results].sort((a, b) => b.id - a.id).map(outComment),
    reactions: reactions.results.map(r => ({ t: r.target, u: r.user_id, e: r.emoji })),
  };
  const commentCounts = Object.fromEntries(counts.results.map(r => [r.user_id, r.n]));
  // Special cards that were earned (stored, so a later correction of a result does not take one away). Its own query:
  // a database without the table yet must not break the API.
  let cards = [];
  try { cards = (await env.DB.prepare('SELECT user_id, kind, ref, day, data, created_at FROM cards ORDER BY day, created_at').all()).results; } catch (err) { console.error('cards', err); }
  return { cards, users: users.results, versions, matches, prevMatches, champ, lock: set.lock || DEFAULT_LOCK, openedAt, social, planned, rev: Number(set.rev || 0), updatedAt, dayAt, commentCounts };
}

/** Whether match day i of the timeline is finished (every match planned for it has a result). */
const dayOverOf = (league, timeline, now) => i => dayOver(timeline.days[i].key, league.matches, m => league.planned[m.id] || PLANNED[m.id] || null, now);

/** Stores the special cards earned so far; the ones already stored stay as they are. Returns how many were new. */
async function syncCards(env, league, now) {
  try {
    const story = { users: league.users, versionsByUser: league.versions, matches: league.matches, champ: league.champ, openedAt: league.openedAt };
    const timeline = leagueTimeline({ ...story, updatedAtById: league.updatedAt, dayAtById: league.dayAt });
    const have = new Set((league.cards || []).map(c => `${c.user_id}|${c.kind}|${c.ref}`));
    const earned = specialCards({ matches: league.matches, timeline, playersById, now, over: dayOverOf(league, timeline, now) });
    const fresh = earned.filter(c => !have.has(`${c.user}|${c.kind}|${c.ref}`));
    // Cards stored before the player's role was kept get it once (nothing else in them changes).
    const byKey = Object.fromEntries(earned.map(c => [`${c.user}|${c.kind}|${c.ref}`, c]));
    const roles = (league.cards || []).flatMap(c => {
      const cur = byKey[`${c.user_id}|${c.kind}|${c.ref}`], old = JSON.parse(c.data);
      return cur && 'role' in cur.data && !('role' in old) ? [{ c, data: { ...old, role: cur.data.role } }] : [];
    });
    if (!fresh.length && !roles.length) return 0;
    const iso = new Date(now).toISOString();
    await env.DB.batch([
      ...roles.map(r => env.DB.prepare('UPDATE cards SET data = ? WHERE user_id = ? AND kind = ? AND ref = ?').bind(JSON.stringify(r.data), r.c.user_id, r.c.kind, r.c.ref)),
      ...fresh.map(c => env.DB.prepare('INSERT OR IGNORE INTO cards (user_id, kind, ref, day, data, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(c.user, c.kind, c.ref, c.day, JSON.stringify(c.data), iso)),
      bumpRev(env),
    ]);
    const leaders = fresh.filter(c => c.kind === 'leader').map(c => c.user);
    if (leaders.length) await pushLeaderCard(env, leaders);
    const season = fresh.filter(c => c.kind === 'season');
    if (season.length) await pushSeasonCard(env, season);
    return fresh.length;
  } catch (err) { console.error('cards', err); return 0; }
}

function buildState(league, me, now) {
  const { users, versions, matches, prevMatches, champ, lock, openedAt } = league;
  const window = openWindow(matches, data, openedAt, now);
  const eliminated = eliminatedSet(matches);

  // Other people's squads become visible only once they have been "used" by a started match.
  const lastStart = matches.filter(m => Date.parse(m.start) <= now).reduce((t, m) => Math.max(t, Date.parse(m.start)), 0);
  const visibleSquad = userId => {
    const vs = versions[userId] || [];
    return me && userId === me.id ? vs[vs.length - 1] || null : versionAt(vs, lastStart);
  };

  const playerPts = {};
  const outMatches = matches.map(m => {
    const o = { id: m.id, round: m.round, p1: m.p1, p2: m.p2, start: m.start, done: m.done, s1: m.s1, s2: m.s2 };
    if (m.p1 || m.p2) o.owners = matchOwners(m, users, versions, now, visibleSquad);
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
  const standings = rank(users.map(u => {
    const vs = versions[u.id] || [];
    const score = scoreUser(vs, matches);
    const shown = versionAt(vs, lastStart);
    const bonus = championBonus(champ[u.id], matches);
    // Champion tips stay hidden from the others until the squads lock.
    const showChamp = champ[u.id] && (locked || (me && me.id === u.id));
    return {
      id: u.id, name: u.name, avatar: u.avatar, total: score.total + bonus, byPlayer: score.byPlayer, byRound: score.byRound,
      hasSquad: vs.length > 0,
      presence: me && me.id === u.id ? 'on' : presence(u.last_seen, now),
      seen: u.last_seen || null,
      squad: shown ? { picks: shown.picks, captain: shown.captain, vice: shown.vice } : null,
      champ: showChamp ? champ[u.id] : null, hasChamp: !!champ[u.id], champBonus: bonus,
      gain: prevRank ? score.total + bonus - prevRank[u.id].total : null,
      prevRank: prevRank ? prevRank[u.id].rank : null,
    };
  }));

  // Season story: points per match day (chart, sparkline), day recaps, badges and the tournament wrap-up.
  const story = { users, versionsByUser: versions, matches, champ, openedAt, roundStart: data.roundStart, commentCounts: league.commentCounts };
  const timeline = leagueTimeline({ ...story, updatedAtById: league.updatedAt, dayAtById: league.dayAt });
  const over = dayOverOf(league, timeline, now);
  const cardDays = (league.cards || []).reduce((by, c) => { (by[c.user_id] ||= []).push(c.day); return by; }, {});
  const badges = computeBadges({ ...story, timeline, playersById, over, cards: cardDays });
  const wrap = wrapUp({ ...story, timeline, standings, playersById, me: me ? me.id : null });

  let meOut = null;
  if (me) {
    const vs = versions[me.id] || [];
    const st = squadStatus({ versions: vs, lock, window, now });
    const current = vs[vs.length - 1] || null;
    meOut = {
      id: me.id, name: me.name, avatar: me.avatar, code: me.code,
      squad: current && { picks: current.picks, captain: current.captain, vice: current.vice },
      champ: champ[me.id] || null,
      champEditable: championEditable({ current: champ[me.id], lock, lateUntil: data.roundStart[2], now }),
      status: {
        mode: st.mode, until: st.until || null, transfers: st.transfers ?? null,
        baseline: st.baseline ? st.baseline.picks : null,
      },
    };
  }

  return {
    now: new Date(now).toISOString(), lock, cats: CATS, rounds: ROUNDS, points: POINTS, champPoints: CHAMP_POINTS, avatars: AVATARS,
    roundStart: data.roundStart,
    window: window && { id: window.id, after: window.after, closeAt: window.closeAt, transfers: window.transfers },
    players: data.players.map(p => ({ ...p, out: eliminated.has(p.id), pts: playerPts[p.id] || 0 })),
    matches: outMatches, standings, me: meOut,
    cards: (league.cards || []).reduce((by, c) => { (by[c.user_id] ||= []).push({ k: c.kind, ref: c.ref, day: c.day, at: c.created_at, ...JSON.parse(c.data) }); return by; }, {}),
    rev: league.rev, reactionEmoji: REACTIONS, maxComment: MAX_COMMENT, chatShown: CHAT_SHOWN,
    // Comments and reactions are for league members only.
    comments: me ? league.social.comments : [], reactions: me ? league.social.reactions : [],
    timeline: {
      days: timeline.days.map(d => ({ key: d.key, at: d.at, ids: d.ids })), windows: timeline.windows,
      series: Object.fromEntries(Object.entries(timeline.series).map(([id, s]) => [id, { pts: s.pts, cum: s.cum, rank: s.rank }])),
    },
    recaps: dayRecaps(timeline, matches).map((r, i) => ({ ...r, over: over(i) })), badgeDefs: BADGES, badges, wrap,
  };
}

const deleteComment = (env, id) => env.DB.batch([
  env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(id),
  env.DB.prepare('DELETE FROM reactions WHERE target = ?').bind(`c${id}`),
  bumpRev(env),
]);

async function auth(req, env) {
  const token = bearer(req);
  if (!token) return null;
  return env.DB.prepare('SELECT id, name, avatar, code FROM users WHERE token = ?').bind(token).first();
}

const isAdmin = (req, env) => !!env.ADMIN_KEY && req.headers.get('x-admin-key') === env.ADMIN_KEY;

async function handle(req, env, ctx) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  const now = Date.now();
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  const route = `${req.method} ${path}`;

  if (path.startsWith('/api/push/')) return pushRoute(route, body, await auth(req, env), env, json, fail);

  if (route === 'GET /api/state') {
    const [league, me] = await Promise.all([loadLeague(env), auth(req, env)]);
    if (me) await touch(env, bearer(req), now).run();
    return json(buildState(league, me, now));
  }

  if (route === 'GET /api/rev') {
    // The poll doubles as the "I am here" signal for the online dots.
    const token = bearer(req);
    if (token) await touch(env, token, now).run();
    const [rev, seen] = await env.DB.batch([
      env.DB.prepare("SELECT value FROM settings WHERE key = 'rev'"),
      env.DB.prepare('SELECT id, last_seen FROM users'),
    ]);
    return json({ rev: Number(rev.results[0]?.value || 0), presence: Object.fromEntries(seen.results.map(u => [u.id, presence(u.last_seen, now)])), seen: Object.fromEntries(seen.results.map(u => [u.id, u.last_seen || null])) });
  }

  // Older messages of the league-wide thread, newest first: GET /api/comments?before=<id>
  if (route === 'GET /api/comments') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
    const { results } = await env.DB.prepare('SELECT id, match_id, user_id, text, created_at FROM comments WHERE match_id = 0 AND id < ? ORDER BY id DESC LIMIT ?').bind(before, CHAT_PAGE).all();
    return json({ comments: results.map(outComment), more: results.length === CHAT_PAGE });
  }

  if (route === 'POST /api/comment') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    const match = Number(body.match);
    if (match !== 0 && !MATCH_IDS.has(match)) return fail('Nie ma takiego meczu.');
    const text = cleanComment(body.text);
    if (!text) return fail('Napisz coś najpierw.');
    await env.DB.batch([
      env.DB.prepare('INSERT INTO comments (match_id, user_id, text, created_at) VALUES (?, ?, ?, ?)').bind(match, me.id, text, new Date(now).toISOString()),
      bumpRev(env),
    ]);
    if (match === 0) ctx.waitUntil(pushChat(env, me, text, now));
    return json({ ok: true });
  }

  if (route === 'POST /api/comment/delete') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    const c = await env.DB.prepare('SELECT user_id FROM comments WHERE id = ?').bind(Number(body.id)).first();
    if (c && c.user_id !== me.id) return fail('To nie Twój komentarz.', 403);
    if (c) await deleteComment(env, Number(body.id));
    return json({ ok: true });
  }

  // Toggles one emoji of one player on a match ("m101") or on a comment ("c5").
  if (route === 'POST /api/react') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    if (!REACTIONS.includes(body.emoji)) return fail('Nieznana reakcja.');
    const t = /^([mc])(\d+)$/.exec(String(body.target || ''));
    if (!t) return fail('Nie ma czego skomentować.');
    const known = t[1] === 'm' ? MATCH_IDS.has(Number(t[2])) : !!(await env.DB.prepare('SELECT 1 FROM comments WHERE id = ?').bind(Number(t[2])).first());
    if (!known) return fail(t[1] === 'm' ? 'Nie ma takiego meczu.' : 'Ten komentarz został usunięty.');
    const has = await env.DB.prepare('SELECT 1 FROM reactions WHERE target = ? AND user_id = ? AND emoji = ?').bind(t[0], me.id, body.emoji).first();
    await env.DB.batch([
      has
        ? env.DB.prepare('DELETE FROM reactions WHERE target = ? AND user_id = ? AND emoji = ?').bind(t[0], me.id, body.emoji)
        : env.DB.prepare('INSERT INTO reactions (target, user_id, emoji) VALUES (?, ?, ?)').bind(t[0], me.id, body.emoji),
      bumpRev(env),
    ]);
    return json({ ok: true, on: !has });
  }

  if (route === 'POST /api/register') {
    const name = cleanName(body.name);
    if (name.length < 2) return fail('Podaj imię (min. 2 znaki).');
    if (!AVATARS.includes(body.avatar)) return fail('Wybierz avatar.');
    const { results: taken } = await env.DB.prepare('SELECT avatar FROM users').all();
    if (taken.length >= MAX_USERS) return fail('Liga jest pełna.', 403);
    if (taken.some(u => u.avatar === body.avatar)) return fail(AVATAR_TAKEN);
    const code = randomCode();
    const token = randomToken();
    await env.DB.prepare('INSERT INTO users (name, avatar, code, token, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(name, body.avatar, code, token, new Date(now).toISOString()).run();
    await bumpRev(env).run();
    return json({ token, code });
  }

  if (route === 'POST /api/login') {
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 8) return fail('Kod ma 8 znaków, np. ABCD-2345.');
    const row = await env.DB.prepare('SELECT token FROM users WHERE code = ?').bind(`${code.slice(0, 4)}-${code.slice(4)}`).first();
    if (!row) return fail('Nie ma gracza z takim kodem.', 404);
    return json({ token: row.token });
  }

  if (route === 'POST /api/profile') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    const name = cleanName(body.name);
    if (name.length < 2) return fail('Podaj imię (min. 2 znaki).');
    if (!AVATARS.includes(body.avatar)) return fail('Wybierz avatar.');
    if (await env.DB.prepare('SELECT 1 FROM users WHERE avatar = ? AND id <> ?').bind(body.avatar, me.id).first()) return fail(AVATAR_TAKEN);
    await env.DB.batch([env.DB.prepare('UPDATE users SET name = ?, avatar = ? WHERE id = ?').bind(name, body.avatar, me.id), bumpRev(env)]);
    return json({ ok: true });
  }

  if (route === 'POST /api/squad') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    const league = await loadLeague(env);
    const squad = { picks: body.picks, captain: body.captain, vice: body.vice };
    const error = squadSaveError({
      squad, versions: league.versions[me.id] || [], lock: league.lock,
      window: openWindow(league.matches, data, league.openedAt, now), now, playersById,
      eliminated: eliminatedSet(league.matches),
    });
    if (error) return fail(error);
    await env.DB.prepare('INSERT INTO squads (user_id, saved_at, picks, captain, vice) VALUES (?, ?, ?, ?, ?)')
      .bind(me.id, new Date(now).toISOString(), JSON.stringify(squad.picks), squad.captain, squad.vice).run();
    await bumpRev(env).run();
    return json({ ok: true });
  }

  if (route === 'POST /api/champion') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    const league = await loadLeague(env);
    const error = championPickError({
      player: body.player, current: league.champ[me.id], lock: league.lock, lateUntil: data.roundStart[2], now,
      playersById, eliminated: eliminatedSet(league.matches),
    });
    if (error) return fail(error);
    await env.DB.prepare('INSERT INTO champ_picks (user_id, player, saved_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET player = excluded.player, saved_at = excluded.saved_at')
      .bind(me.id, body.player, new Date(now).toISOString()).run();
    await bumpRev(env).run();
    return json({ ok: true });
  }

  if (path.startsWith('/api/admin/')) {
    if (!isAdmin(req, env)) return fail('Zły klucz admina.', 401);

    if (route === 'GET /api/admin/check') return json({ ok: true });

    // Body: { id, sets: { "<playerId>": n, "<playerId>": n }, stats: { "<playerId>": {t180, co100, co170, coPct, avg, nine} } }
    // Keyed by player id so a swapped player order can never be stored silently.
    if (route === 'POST /api/admin/result') {
      const league = await loadLeague(env);
      const m = league.matches.find(x => x.id === body.id);
      if (!m) return fail('Nie ma meczu o takim id.');
      if (!m.p1 || !m.p2) return fail('Zawodnicy tego meczu nie są jeszcze znani (brakuje wyników poprzedniej rundy).');
      const sets = body.sets || {};
      const keys = Object.keys(sets);
      if (keys.length !== 2 || !(m.p1 in sets) || !(m.p2 in sets)) return fail(`Pole "sets" musi mieć dokładnie klucze "${m.p1}" i "${m.p2}".`);
      const s1 = sets[m.p1], s2 = sets[m.p2];
      const target = (ROUNDS[m.round].bestOf + 1) / 2;
      if (!validSetScore(m.round, s1, s2)) return fail(`Zły wynik w setach: w tej rundzie gra się do ${target} wygranych setów.`);
      const rawStats = body.stats || {};
      if (Object.keys(rawStats).some(k => k !== m.p1 && k !== m.p2)) return fail(`Pole "stats" może mieć tylko klucze "${m.p1}" i "${m.p2}".`);
      const st1 = cleanStats(rawStats[m.p1]), st2 = cleanStats(rawStats[m.p2]);
      if (!st1 || !st2) return fail('Statystyki poza zakresem (liczby całkowite ≥ 0, coPct 0–100, avg 0–180, co170 ≤ co100).');
      const iso = new Date(now).toISOString();
      await env.DB.prepare('INSERT INTO results (match_id, s1, s2, stats, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(match_id) DO UPDATE SET s1 = excluded.s1, s2 = excluded.s2, stats = excluded.stats, updated_at = excluded.updated_at')
        .bind(m.id, s1, s2, JSON.stringify({ p1: st1, p2: st2 }), iso).run();
      // Remember the first moment a round became complete — that is when its transfer window opened.
      const after = await loadLeague(env);
      for (const w of WINDOWS) {
        if (!after.openedAt[w.id] && after.matches.filter(x => x.round === w.after).every(x => x.done)) {
          await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(`${w.id}_open`, iso).run();
          ctx.waitUntil(pushWindowOpened(env, w));
        }
      }
      await bumpRev(env).run();
      await syncCards(env, after, now);
      const saved = after.matches.find(x => x.id === m.id);
      ctx.waitUntil(pushResult(env, after, saved));
      return json({ ok: true, match: m.id, winner: saved.winner, points: { [m.p1]: playerPoints(saved, 1), [m.p2]: playerPoints(saved, 2) }, complete: statsComplete(st1) && statsComplete(st2) });
    }

    if (route === 'POST /api/admin/result/delete') {
      await env.DB.batch([env.DB.prepare('DELETE FROM results WHERE match_id = ?').bind(body.id), bumpRev(env)]);
      return json({ ok: true });
    }

    if (route === 'POST /api/admin/settings') {
      if (!body.lock || Number.isNaN(Date.parse(body.lock))) return fail('Podaj poprawną datę blokady składów.');
      await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .bind('lock', new Date(body.lock).toISOString()).run();
      await bumpRev(env).run();
      return json({ ok: true });
    }

    if (route === 'POST /api/admin/user/delete') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM squads WHERE user_id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM champ_picks WHERE user_id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM cards WHERE user_id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM reactions WHERE user_id = ? OR target IN (SELECT \'c\' || id FROM comments WHERE user_id = ?)').bind(body.id, body.id),
        env.DB.prepare('DELETE FROM comments WHERE user_id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(body.id),
        bumpRev(env),
      ]);
      return json({ ok: true });
    }

    // Body: { times: { "<matchId>": "<ISO time>", ... } } — the published start of single matches (display only).
    if (route === 'POST /api/admin/schedule') {
      const entries = Object.entries(body.times || {});
      if (!entries.length) return fail('Podaj pole "times".');
      for (const [id, iso] of entries) {
        if (!MATCH_IDS.has(Number(id))) return fail(`Nie ma meczu o id ${id}.`);
        if (typeof iso !== 'string' || Number.isNaN(Date.parse(iso))) return fail(`Zła data dla meczu ${id}.`);
      }
      await env.DB.batch([
        ...entries.map(([id, iso]) => env.DB.prepare('INSERT INTO schedule (match_id, planned) VALUES (?, ?) ON CONFLICT(match_id) DO UPDATE SET planned = excluded.planned').bind(Number(id), new Date(iso).toISOString())),
        bumpRev(env),
      ]);
      return json({ ok: true, saved: entries.length });
    }

    if (route === 'POST /api/admin/comment/delete') {
      await deleteComment(env, Number(body.id));
      return json({ ok: true });
    }
  }

  return fail('Not found', 404);
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      return await handle(req, env, ctx);
    } catch (err) {
      console.error(err);
      return fail('Błąd serwera: ' + (err?.message || err), 500);
    }
  },
  // Push reminders and the daily summary (wrangler.toml [triggers]).
  async scheduled(event, env, ctx) {
    const now = event.scheduledTime || Date.now();
    // The card of a day's manager is given once the day is over; this also stores anything a failed save left out.
    ctx.waitUntil(loadLeague(env).then(league => syncCards(env, league, now)).catch(err => console.error('cards', err)));
    ctx.waitUntil(pushCron(env, now, { loadLeague, buildState }));
  },
};
