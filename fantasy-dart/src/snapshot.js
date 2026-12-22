// Where the derived league is kept between requests (see league.js for what a snapshot is and when it holds):
//   L1: in the memory of this Worker instance (free, lives as long as the instance),
//   L2: one row of the `snapshot` table (shared by all instances; a fresh instance reads it instead of recomputing).
// A miss on both recomputes from the tables. Storing the special cards earned meanwhile is part of a recompute,
// so they are given as soon as anyone looks (and by the cron, which looks every 15 minutes).
import { LIVE_SQL, readsOf, loadLeague, buildSnapshot, timelineOf, cardChanges, bumpRev } from './league.js';
import { dayRecaps } from './scoring.js';
import { pushLeaderCard, pushSeasonCard } from './push.js';

// pending: the rebuild this instance is running now ({ key: ver + ':' + rev, p }), so requests arriving meanwhile
// wait for it instead of each recomputing the league (10 ms CPU per request).
const L1 = { snap: null, pending: null };
const MAX_BODY = 1_900_000;   // D1 keeps strings up to 2 MB

/** The deployed version (wrangler.toml [version_metadata]), so a deploy never serves a snapshot of the old code. */
export const codeVersion = env => env.CF_VERSION_METADATA?.id || 'dev';
export const fits = (snap, ver, rev, now) => !!snap && snap.ver === ver && snap.rev === rev && now >= snap.from && now < snap.until;
/** Forgets the snapshot of this instance (tests; the other instances go by `rev`). */
export const dropL1 = () => { L1.snap = null; L1.pending = null; };

/**
 * One round trip for what every request needs: the current rev, everyone's last_seen (online dots) and place in the chat and, with a
 * token, who is asking.
 */
export async function readLive(env, token) {
  const stmts = [
    env.DB.prepare("SELECT value FROM settings WHERE key = 'rev'"),
    env.DB.prepare(LIVE_SQL),
  ];
  if (token) stmts.push(env.DB.prepare('SELECT id, name, avatar, code FROM users WHERE token = ?').bind(token));
  const [rev, users, me] = await env.DB.batch(stmts);
  return {
    rev: Number(rev.results[0]?.value || 0),
    seen: Object.fromEntries(users.results.map(u => [u.id, u.last_seen || null])),
    reads: readsOf(users.results),
    me: me?.results[0] || null,
  };
}

/** The snapshot for `rev` at `now`: from memory, from the table, or computed afresh. */
export async function getSnapshot(env, now, rev, ctx) {
  const ver = codeVersion(env);
  if (fits(L1.snap, ver, rev, now)) return L1.snap;
  const key = ver + ':' + rev;
  const running = L1.pending;
  if (running && running.key === key) {
    // Another request of this instance is rebuilding the same rev: take its result if it holds for this moment
    // (it may be of a newer rev, when the rebuild stored cards; the rebuilding request serves that one too).
    const snap = await running.p.catch(() => null);
    if (snap && snap.ver === ver && snap.rev >= rev && now >= snap.from && now < snap.until) return snap;
  }
  const entry = { key, p: loadSnapshot(env, now, rev, ver, ctx) };
  L1.pending = entry;
  try { return await entry.p; } finally { if (L1.pending === entry) L1.pending = null; }
}

async function loadSnapshot(env, now, rev, ver, ctx) {
  try {
    const row = await env.DB.prepare('SELECT body FROM snapshot WHERE id = 1 AND ver = ? AND rev = ? AND valid_from <= ? AND valid_until > ?')
      .bind(ver, rev, now, now).first();
    if (row) {
      const snap = JSON.parse(row.body);
      if (fits(snap, ver, rev, now)) return (L1.snap = snap);
    }
  } catch (err) { console.error('snapshot read', err); }
  return refreshSnapshot(env, now, ctx);
}

/** Recomputes from the tables (storing newly earned cards first) and keeps the result in both places. */
export async function refreshSnapshot(env, now, ctx) {
  let league = await loadLeague(env);
  let timeline = timelineOf(league), recaps = dayRecaps(timeline, league.matches);
  if (await storeCards(env, league, timeline, now, ctx, recaps)) {
    league = await loadLeague(env);   // read again: the cards, the new rev and anything written meanwhile
    timeline = timelineOf(league); recaps = dayRecaps(timeline, league.matches);
  }
  const snap = buildSnapshot(league, now, { ver: codeVersion(env), timeline, recaps });
  L1.snap = snap;
  const body = JSON.stringify(snap);
  if (body.length <= MAX_BODY) {
    // Replaces the stored row when it is of other code (a deploy is never held back by an old row), of an older rev,
    // or of the same rev but valid for a shorter time (a request that computed earlier and saves later does not put
    // the older window back). valid_until is NOT NULL in the schema; should it ever be NULL it reads as "for ever".
    const save = env.DB.prepare(`INSERT INTO snapshot (id, ver, rev, valid_from, valid_until, body, created_at) VALUES (1, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET ver = excluded.ver, rev = excluded.rev, valid_from = excluded.valid_from, valid_until = excluded.valid_until,
        body = excluded.body, created_at = excluded.created_at
      WHERE excluded.ver != snapshot.ver OR excluded.rev > snapshot.rev
        OR (excluded.rev = snapshot.rev AND snapshot.valid_until IS NOT NULL
          AND (excluded.valid_until IS NULL OR excluded.valid_until > snapshot.valid_until))`)
      .bind(snap.ver, snap.rev, snap.from, snap.until, body, new Date(now).toISOString()).run().catch(err => console.error('snapshot save', err));
    if (ctx) ctx.waitUntil(save); else await save;
  }
  return snap;
}

/**
 * Stores the special cards earned and not stored yet (and the role of old cards that lack it). Returns whether
 * anything changed. The leader's and the season card are announced by push, only by the instance whose insert
 * actually stored them, so two instances storing at once never announce twice.
 */
export async function storeCards(env, league, timeline, now, ctx, recaps) {
  try {
    const { fresh, roles } = cardChanges(league, timeline, now, recaps);
    if (!fresh.length && !roles.length) return false;
    const iso = new Date(now).toISOString();
    const out = await env.DB.batch([
      ...fresh.map(c => env.DB.prepare('INSERT OR IGNORE INTO cards (user_id, kind, ref, day, data, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(c.user, c.kind, c.ref, c.day, JSON.stringify(c.data), iso)),
      ...roles.map(r => env.DB.prepare('UPDATE cards SET data = ? WHERE user_id = ? AND kind = ? AND ref = ?').bind(JSON.stringify(r.data), r.c.user_id, r.c.kind, r.c.ref)),
    ]);
    // rev moves only when a row did (another instance may have stored the same cards a moment earlier).
    const changed = out.some(r => r?.meta?.changes > 0);
    if (changed) await bumpRev(env).run().catch(err => console.error('cards rev', err));
    const stored = fresh.filter((c, i) => out[i]?.meta?.changes === 1);
    const pushes = [];
    const leaders = stored.filter(c => c.kind === 'leader').map(c => c.user);
    if (leaders.length) pushes.push(pushLeaderCard(env, leaders));
    const season = stored.filter(c => c.kind === 'season');
    if (season.length) pushes.push(pushSeasonCard(env, season));
    if (pushes.length) { const all = Promise.all(pushes); if (ctx) ctx.waitUntil(all); else await all; }
    return changed;
  } catch (err) { console.error('cards', err); return false; }
}
