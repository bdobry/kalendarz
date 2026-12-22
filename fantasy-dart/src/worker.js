// Fantasy Dart — private one-off league API (Cloudflare Worker + D1).
import data from './data.json';
import {
  ROUNDS, WINDOWS, buildMatches, validSetScore, cleanStats, statsComplete, playerPoints, eliminatedSet, openWindow,
  squadSaveError, championPickError,
} from './scoring.js';
import { pushRoute, pushWindowOpened, pushResult, pushChat, pushCron, adminMessage, pushAdmin } from './push.js';
import { AVATARS, REACTIONS, MAX_COMMENT, COMMENT_SQL, LIVE_SQL, readsOf, outComment, playersById, presence, bumpRev, loadLeague, renderState, timelineOf, cardChanges, cleanEditorial, cleanWrapText } from './league.js';
import { readLive, getSnapshot, refreshSnapshot, storeCards } from './snapshot.js';
import { signalCron, probe } from './signal.js';
import { cleanTape } from './tape.js';

const MAX_USERS = 60;
const SIGNAL_CRON = '* * * * *';
const CHAT_PAGE = 150;
const MATCH_IDS = new Set(buildMatches(data, {}).map(m => m.id));
const cleanComment = v => (typeof v === 'string'
  ? [...v.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n').trim()].slice(0, MAX_COMMENT).join('')
  : '');
const touch = (env, token, now) => env.DB.prepare('UPDATE users SET last_seen = ? WHERE token = ? AND (last_seen IS NULL OR last_seen < ?)')
  .bind(new Date(now).toISOString(), token, new Date(now - 45e3).toISOString());
const bearer = req => (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
const AVATAR_TAKEN = 'Ten avatar jest już zajęty — wybierz inny.';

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

/** The user has read the league-wide thread up to message `upTo` (never moves back). No rev bump: the poll carries it. */
const markRead = (env, userId, upTo, now) => env.DB.prepare(`INSERT INTO chat_reads (user_id, last_id, at)
  SELECT ?, id, ? FROM comments WHERE match_id = 0 AND id <= ? ORDER BY id DESC LIMIT 1
  ON CONFLICT(user_id) DO UPDATE SET last_id = excluded.last_id, at = excluded.at WHERE excluded.last_id > chat_reads.last_id`)
  .bind(userId, new Date(now).toISOString(), upTo);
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
  const sent = req.method === 'POST' ? await req.json().catch(() => null) : null;
  const body = sent && typeof sent === 'object' && !Array.isArray(sent) ? sent : {};   // "null" or a bare value is no body
  const route = `${req.method} ${path}`;

  if (path.startsWith('/api/push/')) return pushRoute(route, body, await auth(req, env), env, json, fail);

  // The league for whoever asks: the shared snapshot (see league.js) plus what is theirs (see renderState).
  if (route === 'GET /api/state') {
    const live = await readLive(env, bearer(req) || null);
    if (live.me) ctx.waitUntil(touch(env, bearer(req), now).run());
    const snap = await getSnapshot(env, now, live.rev, ctx);
    return new Response(renderState(snap, live.me, live, now), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS } });
  }

  // How one match went, leg by leg (null when nobody has read it): GET /api/tape?m=<match id>
  if (route === 'GET /api/tape') {
    const row = await env.DB.prepare('SELECT legs FROM tapes WHERE match_id = ?').bind(Number(url.searchParams.get('m')) || 0).first();
    return json({ legs: row && row.legs !== '[]' ? JSON.parse(row.legs) : null });
  }

  // Which deploy of the Worker answers (wrangler.toml [version_metadata]): shown at the bottom of the start screen.
  if (route === 'GET /api/version') {
    const m = env.CF_VERSION_METADATA || {};
    return json({ id: m.id || 'dev', tag: m.tag || null, at: m.timestamp || null });
  }

  if (route === 'GET /api/rev') {
    // The poll doubles as the "I am here" signal for the online dots.
    const token = bearer(req);
    // One round trip to D1: the touch goes first in the same batch, so the answer already has it.
    const [rev, seen] = (await env.DB.batch([
      ...(token ? [touch(env, token, now)] : []),
      env.DB.prepare("SELECT value FROM settings WHERE key = 'rev'"),
      env.DB.prepare(LIVE_SQL),
    ])).slice(-2);
    return json({ rev: Number(rev.results[0]?.value || 0), presence: Object.fromEntries(seen.results.map(u => [u.id, presence(u.last_seen, now)])), seen: Object.fromEntries(seen.results.map(u => [u.id, u.last_seen || null])), ...(token ? { reads: readsOf(seen.results) } : {}) });
  }

  // Older messages of the league-wide thread, newest first: GET /api/comments?before=<id>
  if (route === 'GET /api/comments') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
    const { results } = await env.DB.prepare(`${COMMENT_SQL} WHERE c.match_id = 0 AND c.id < ? ORDER BY c.id DESC LIMIT ?`).bind(before, CHAT_PAGE).all();
    return json({ comments: results.map(outComment), more: results.length === CHAT_PAGE });
  }

  if (route === 'POST /api/comment') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    const match = Number(body.match);
    if (match !== 0 && !MATCH_IDS.has(match)) return fail('Nie ma takiego meczu.');
    const text = cleanComment(body.text);
    if (!text) return fail('Napisz coś najpierw.');
    const at = new Date(now).toISOString();
    // an answer points only at a comment that exists in the same thread
    const [added] = await env.DB.batch([
      env.DB.prepare('INSERT INTO comments (match_id, user_id, text, created_at, reply_to) VALUES (?, ?, ?, ?, (SELECT id FROM comments WHERE id = ? AND match_id = ?))')
        .bind(match, me.id, text, at, Number(body.reply) || 0, match),
      ...(match === 0 ? [markRead(env, me.id, Number.MAX_SAFE_INTEGER, now)] : []),
      bumpRev(env),
    ]);
    if (match === 0) ctx.waitUntil(pushChat(env, me, text, now));
    return json({ ok: true, id: added.meta.last_row_id, at });
  }

  // How far I have read the league-wide thread: { id: the newest message on my screen }
  if (route === 'POST /api/chat/read') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    if (!(Number(body.id) > 0)) return fail('Brak wiadomości.');
    await markRead(env, me.id, Number(body.id), now).run();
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
    // The write and the rev bump go in one batch (one transaction, one round trip) — here and below.
    await env.DB.batch([env.DB.prepare('INSERT INTO users (name, avatar, code, token, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(name, body.avatar, code, token, new Date(now).toISOString()), bumpRev(env)]);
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
    await env.DB.batch([env.DB.prepare('INSERT INTO squads (user_id, saved_at, picks, captain, vice) VALUES (?, ?, ?, ?, ?)')
      .bind(me.id, new Date(now).toISOString(), JSON.stringify(squad.picks), squad.captain, squad.vice), bumpRev(env)]);
    return json({ ok: true });
  }

  if (route === 'POST /api/champion') {
    const me = await auth(req, env);
    if (!me) return fail('Zaloguj się ponownie.', 401);
    // Only a player's own id: "constructor" or "toString" would pass a plain lookup in playersById and get stored.
    if (typeof body.player !== 'string' || !Object.hasOwn(playersById, body.player)) return fail('Nieznany zawodnik.');
    const league = await loadLeague(env);
    const error = championPickError({
      player: body.player, current: league.champ[me.id], lock: league.lock, lateUntil: data.roundStart[2], now,
      playersById, eliminated: eliminatedSet(league.matches),
    });
    if (error) return fail(error);
    await env.DB.batch([env.DB.prepare('INSERT INTO champ_picks (user_id, player, saved_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET player = excluded.player, saved_at = excluded.saved_at')
      .bind(me.id, body.player, new Date(now).toISOString()), bumpRev(env)]);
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
      // A string or number here would make the `in` checks below throw (a 500 instead of a message).
      if (typeof sets !== 'object' || Array.isArray(sets)) return fail(`Pole "sets" musi mieć dokładnie klucze "${m.p1}" i "${m.p2}".`);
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
      // A correction keeps entered_at (the match day stays where it was), only updated_at moves.
      await env.DB.prepare('INSERT INTO results (match_id, s1, s2, stats, updated_at, entered_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(match_id) DO UPDATE SET s1 = excluded.s1, s2 = excluded.s2, stats = excluded.stats, updated_at = excluded.updated_at')
        .bind(m.id, s1, s2, JSON.stringify({ p1: st1, p2: st2 }), iso, iso).run();
      // Remember the first moment a round became complete — that is when its transfer window opened.
      const after = await loadLeague(env);
      for (const w of WINDOWS) {
        if (!after.openedAt[w.id] && after.matches.filter(x => x.round === w.after).every(x => x.done)) {
          await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(`${w.id}_open`, iso).run();
          ctx.waitUntil(pushWindowOpened(env, w));
        }
      }
      await bumpRev(env).run();
      await refreshSnapshot(env, now, ctx);   // stores the cards it gave, and has the new state ready for everyone
      const saved = after.matches.find(x => x.id === m.id);
      // Saving a result again: the owners hear about it only when the score or the points changed (as a correction).
      const pts = x => [playerPoints(x, 1).total, playerPoints(x, 2).total].join('/');
      const again = m.done ? (m.s1 === saved.s1 && m.s2 === saved.s2 && pts(m) === pts(saved) ? 'same' : 'fix') : null;
      if (again === 'fix') await env.DB.prepare('DELETE FROM tapes WHERE match_id = ?').bind(m.id).run();   // it was checked against the old numbers
      ctx.waitUntil(pushResult(env, after, saved, again));
      return json({ ok: true, match: m.id, winner: saved.winner, points: { [m.p1]: playerPoints(saved, 1), [m.p2]: playerPoints(saved, 2) }, complete: statsComplete(st1) && statsComplete(st2) });
    }

    if (route === 'POST /api/admin/result/delete') {
      await env.DB.batch([env.DB.prepare('DELETE FROM results WHERE match_id = ?').bind(body.id), env.DB.prepare('DELETE FROM tapes WHERE match_id = ?').bind(body.id), bumpRev(env)]);
      return json({ ok: true });
    }

    // The tapes (src/tape.js). GET: the finished matches still without one, newest first. POST: { id, left, sets } or { id, none: true }.
    // The pages sometimes come out garbled, so "none" is not final at once: the match stays on the list for a day after the first one.
    if (route === 'GET /api/admin/tape') {
      const league = await loadLeague(env);
      const { results } = await env.DB.prepare("SELECT match_id FROM tapes WHERE legs <> '[]' OR saved_at < ?").bind(new Date(now - 24 * 3600e3).toISOString()).all();
      const has = new Set(results.map(r => r.match_id));
      const missing = league.matches.filter(m => m.done && !has.has(m.id)).sort((a, b) => b.id - a.id);
      return json({ missing: missing.map(m => ({ id: m.id, p1: m.p1, p2: m.p2, n1: playersById[m.p1].name, n2: playersById[m.p2].name, s1: m.s1, s2: m.s2 })) });
    }
    if (route === 'POST /api/admin/tape') {
      const m = (await loadLeague(env)).matches.find(x => x.id === body.id);
      if (!m) return fail('Nie ma meczu o takim id.');
      const { legs, error } = body.none === true ? { legs: [] } : cleanTape(body, m);
      if (error) return fail(error);
      const again = body.none === true ? 'DO NOTHING' : 'DO UPDATE SET legs = excluded.legs, saved_at = excluded.saved_at';
      await env.DB.prepare(`INSERT INTO tapes (match_id, legs, saved_at) VALUES (?, ?, ?) ON CONFLICT(match_id) ${again}`)
        .bind(m.id, JSON.stringify(legs), new Date(now).toISOString()).run();
      return json({ ok: true, legs: legs.length });
    }

    if (route === 'POST /api/admin/settings') {
      if (!body.lock || Number.isNaN(Date.parse(body.lock))) return fail('Podaj poprawną datę blokady składów.');
      await env.DB.batch([env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .bind('lock', new Date(body.lock).toISOString()), bumpRev(env)]);
      return json({ ok: true });
    }

    if (route === 'POST /api/admin/user/delete') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM squads WHERE user_id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM champ_picks WHERE user_id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM cards WHERE user_id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM reactions WHERE user_id = ? OR target IN (SELECT \'c\' || id FROM comments WHERE user_id = ?)').bind(body.id, body.id),
        env.DB.prepare('DELETE FROM comments WHERE user_id = ?').bind(body.id),
        env.DB.prepare('DELETE FROM chat_reads WHERE user_id = ?').bind(body.id),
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

    // After a fix made straight in the database (wrangler d1 execute …): everything is derived again and open pages reload.
    if (route === 'POST /api/admin/refresh') {
      await bumpRev(env).run();
      const snap = await refreshSnapshot(env, now, ctx);
      return json({ ok: true, rev: snap.rev });
    }

    // Special cards against the current data. Stored cards stay even when a correction takes the reason away; this
    // lists such cards ("stale") and the ones earned but not stored yet ("fresh"). Body: { prune: true } deletes the
    // stale ones, { dry: true } only lists.
    if (route === 'POST /api/admin/cards') {
      const league = await loadLeague(env);
      const timeline = timelineOf(league);
      const { fresh, stale } = cardChanges(league, timeline, now);
      const out = { ok: true, fresh: fresh.map(c => ({ user: c.user, kind: c.kind, ref: c.ref })), stale: stale.map(c => ({ user: c.user_id, kind: c.kind, ref: c.ref })) };
      if (body.dry) return json(out);
      await storeCards(env, league, timeline, now, ctx);
      if (body.prune && stale.length) {
        await env.DB.batch([
          ...stale.map(c => env.DB.prepare('DELETE FROM cards WHERE user_id = ? AND kind = ? AND ref = ?').bind(c.user_id, c.kind, c.ref)),
          bumpRev(env),
        ]);
      }
      out.pruned = !!body.prune;
      return json(out);
    }

    // The night editor of the Kurier Dartowy. Body: { day: "2026-12-17", ed: {…} } (see cleanEditorial), or
    // { day, delete: true }. The front page of that day is drawn with it on every phone.
    if (route === 'POST /api/admin/editorial') {
      if (typeof body.day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(body.day)) return fail('Podaj "day" jako RRRR-MM-DD.');
      const key = 'ed:' + body.day;
      if (body.delete) {
        await env.DB.batch([env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key), bumpRev(env)]);
      } else {
        const league = await loadLeague(env);
        const { ed, error } = cleanEditorial(body.ed, league.users);
        if (error) return fail(error);
        await env.DB.batch([env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, JSON.stringify(ed)), bumpRev(env)]);
      }
      await refreshSnapshot(env, now, ctx);
      return json({ ok: true });
    }

    // Everybody's own part of the wrap-up (with the words already written), for the editors who write them.
    if (route === 'GET /api/admin/wrap') {
      const { rev } = await readLive(env);
      const snap = await getSnapshot(env, now, rev, ctx);
      return json({ ready: snap.wrap.ready, users: snap.standings.filter(s => s.hasSquad).map(s => ({ id: s.id, name: s.name, rank: s.rank, total: s.total, wrap: snap.wrapMe[s.id] })) });
    }
    // The words on one manager's wrap-up slides: { user, text: {…} } (see cleanWrapText) or { user, delete: true }.
    if (route === 'POST /api/admin/wrap') {
      const league = await loadLeague(env);
      if (!league.users.some(u => u.id === body.user)) return fail('Nie ma takiego gracza.');
      const key = 'wr:' + body.user;
      if (body.delete) await env.DB.batch([env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key), bumpRev(env)]);
      else {
        const { text, error } = cleanWrapText(body.text, timelineOf(league).days.map(d => d.key));
        if (error) return fail(error);
        await env.DB.batch([env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, JSON.stringify(text)), bumpRev(env)]);
      }
      await refreshSnapshot(env, now, ctx);
      return json({ ok: true });
    }

    // A one-off push to the league: { title, body, url?, tag?, cat? } -> each subscription's push-service status.
    if (route === 'POST /api/admin/push') {
      const { cat, msg, error } = adminMessage(body);
      if (error) return fail(error);
      const sent = (await pushAdmin(env, cat, msg)).filter(Boolean);
      return json({ ok: true, sent });
    }

    // What the "a match has just finished" signal sees right now (src/signal.js), without starting anything.
    if (route === 'GET /api/admin/signal') return json(await probe(env, now));

    // Everything written in the league (the chat and under the matches) between two moments, with names, for the
    // night editor: GET /api/admin/comments?from=<ISO>&to=<ISO>
    if (route === 'GET /api/admin/comments') {
      const from = url.searchParams.get('from'), to = url.searchParams.get('to') || new Date(now).toISOString();
      if (!from || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return fail('Podaj "from" (i ewentualnie "to") jako datę ISO.');
      const { results } = await env.DB.prepare('SELECT c.id, c.match_id, u.name, c.text, c.created_at FROM comments c JOIN users u ON u.id = c.user_id WHERE c.created_at >= ? AND c.created_at < ? ORDER BY c.id LIMIT 1000')
        .bind(new Date(from).toISOString(), new Date(to).toISOString()).all();
      return json({ comments: results.map(c => ({ id: c.id, match: c.match_id, who: c.name, text: c.text, at: c.created_at })) });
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
  // Every minute ("* * * * *"): the "a match has just finished" signal that starts the cloud task entering results
  // (src/signal.js). Every 15 min: keeps the snapshot current, which also gives the cards of a day that is over
  // (manager of the day etc.) when nobody has the page open; then push reminders and the daily summary.
  async scheduled(event, env, ctx) {
    const now = event.scheduledTime || Date.now();
    if (event.cron === SIGNAL_CRON) {
      ctx.waitUntil(signalCron(env, now).then(r => { if (r.fresh?.length || r.fired) console.log('signal', JSON.stringify(r)); }).catch(err => console.error('signal', err)));
      return;
    }
    ctx.waitUntil((async () => {
      const live = await readLive(env);
      const snap = await getSnapshot(env, now, live.rev, ctx);
      await pushCron(env, now, { snap, state: () => JSON.parse(renderState(snap, null, live, now)) });
    })().catch(err => console.error('cron', err)));
  },
};
