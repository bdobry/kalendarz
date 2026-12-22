// The Worker end to end on an in-memory D1 (test/d1.js): the snapshot cache, what invalidates it, the admin tools for
// corrections, the cron, and the cards stored along the way.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./src/push.js', async orig => ({ ...(await orig()), pushLeaderCard: vi.fn(async () => {}), pushSeasonCard: vi.fn(async () => {}), pushResult: vi.fn(async () => {}) }));

import worker from './src/worker.js';
import { pushLeaderCard, pushResult } from './src/push.js';
import { dropL1, storeCards, refreshSnapshot } from './src/snapshot.js';
import { loadLeague, timelineOf, MAX_AGE } from './src/league.js';
import { FakeD1 } from './test/d1.js';
import { SETS, STATS } from './test/tape-sample.js';
import { tournament } from './test/fixture.js';

const H = 3600e3;
const T = s => Date.parse(s);
const f = tournament({ users: 6 });
const KEY = 'test-admin-key';

let env, pending;
const ctx = { waitUntil: p => pending.push(p) };
const settle = async () => { while (pending.length) await pending.shift(); };
async function call(path, { token, body, admin } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (admin) headers['x-admin-key'] = KEY;
  if (body) headers['content-type'] = 'application/json';
  const res = await worker.fetch(new Request(`http://api${path}`, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) }), env, ctx);
  await settle();
  return { status: res.status, data: await res.json() };
}
const state = token => call('/api/state', { token }).then(r => r.data);
/** How many SQL statements a step ran (a recompute reads ~11, a cached answer 2–3). */
async function queries(fn) { const before = env.DB.queries; const out = await fn(); return { n: env.DB.queries - before, out }; }
const rev = () => Number(env.DB.sqlite.prepare("SELECT value FROM settings WHERE key = 'rev'").get().value);
const at = iso => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  pending = [];
  dropL1();
  env = { DB: new FakeD1(), ADMIN_KEY: KEY, CF_VERSION_METADATA: { id: 'v1' } };
  vi.mocked(pushLeaderCard).mockClear();
  vi.mocked(pushResult).mockClear();
});
afterEach(() => vi.useRealTimers());

describe('GET /api/state', () => {
  it('computes once, then answers from the snapshot (memory, then the table in a fresh instance)', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const first = await queries(() => state('tok1'));
    expect(first.n).toBeGreaterThan(8);
    expect(first.out.me.id).toBe(1);
    const again = await queries(() => state('tok1'));
    expect(again.n).toBeLessThanOrEqual(4);   // rev + last_seen + me in one batch, the last_seen touch
    expect(again.out.matches).toEqual(first.out.matches);
    dropL1();   // another Worker instance
    const other = await queries(() => state('tok1'));
    expect(other.n).toBeLessThanOrEqual(5);   // + reading the stored snapshot
    expect(other.out).toEqual(again.out);   // (the first answer had the old "seen" of the asker)
  });

  it('anonymous: no comments, no me; a bad token is anonymous too', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    for (const s of [await state(), await state('nope')]) {
      expect(s.me).toBeNull();
      expect(s.comments).toEqual([]);
      expect(s.standings.length).toBe(6);
    }
  });

  it('every write shows up at once (rev), e.g. a comment', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    await state('tok1');
    const r0 = rev();
    expect((await call('/api/comment', { token: 'tok2', body: { match: 0, text: 'nowy komentarz' } })).status).toBe(200);
    expect(rev()).toBe(r0 + 1);
    const s = await state('tok1');
    expect(s.comments.some(c => c.text === 'nowy komentarz')).toBe(true);
    expect(s.rev).toBe(r0 + 1);
  });

  it('a new deploy recomputes (version), and so does the clock passing a moment that matters', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    await state();
    env.CF_VERSION_METADATA = { id: 'v2' };
    expect((await queries(() => state())).n).toBeGreaterThan(8);
    expect((await queries(() => state())).n).toBeLessThanOrEqual(3);
    vi.setSystemTime(Date.now() + MAX_AGE + 1);
    expect((await queries(() => state())).n).toBeGreaterThan(8);
    // a session starting: the squads used for it become visible (owners of its matches)
    const start = f.all.map(m => T(m.start)).filter(t => t > Date.now()).sort((a, b) => a - b)[0];
    vi.setSystemTime(start - 1000);
    const before = await state();
    vi.setSystemTime(start + 1000);
    const after = await queries(() => state());
    expect(after.n).toBeGreaterThan(8);
    expect(before.matches.filter(m => T(m.start) === start).every(m => m.owners)).toBe(true);
  });
});

describe('results and corrections', () => {
  const post = (m, s1, s2, co170 = 0) => call('/api/admin/result', { admin: true, body: {
    id: m.id, sets: { [m.p1]: s1, [m.p2]: s2 },
    stats: { [m.p1]: { t180: 3, co100: 1, co170, coPct: 40, avg: 95, nine: 0 }, [m.p2]: { t180: 1, co100: 0, co170: 0, coPct: 30, avg: 90, nine: 0 } },
  } });

  it('a result is in the state right away; a correction keeps its match day', async () => {
    at('2026-12-22T10:00:00Z');
    f.seed(env.DB, T('2026-12-21T00:00:00Z'));
    env.DB.sqlite.exec('DELETE FROM schedule');   // no published times: the day comes from the entry
    const s0 = await state('tok1');
    const m = s0.matches.find(x => x.round === 2 && !x.done && x.p1 && x.p2);
    expect((await post(m, 3, 1)).status).toBe(200);
    const s1 = await state('tok1');
    expect(s1.matches.find(x => x.id === m.id)).toMatchObject({ done: true, s1: 3, s2: 1 });
    const day = s1.timeline.days.find(d => d.ids.includes(m.id)).key;
    at('2026-12-24T18:00:00Z');   // corrected two days later
    expect((await post(m, 1, 3)).status).toBe(200);
    const s2 = await state('tok1');
    expect(s2.matches.find(x => x.id === m.id)).toMatchObject({ s1: 1, s2: 3 });
    expect(s2.timeline.days.find(d => d.ids.includes(m.id)).key).toBe(day);
    const row = env.DB.sqlite.prepare('SELECT entered_at, updated_at FROM results WHERE match_id = ?').get(m.id);
    expect(row.entered_at).toBe('2026-12-22T10:00:00.000Z');
    expect(row.updated_at).toBe('2026-12-24T18:00:00.000Z');
  });

  it('a result saved again: the same one is not announced twice, another score or other points go out as a correction', async () => {
    at('2026-12-22T10:00:00Z');
    f.seed(env.DB, T('2026-12-21T00:00:00Z'));
    const m = (await state('tok1')).matches.find(x => x.round === 2 && !x.done && x.p1 && x.p2);
    const how = () => vi.mocked(pushResult).mock.calls.map(c => c[3]);
    await post(m, 3, 1);
    await post(m, 3, 1);
    await post(m, 3, 1, 1);   // the same score, a 170 checkout filled in later
    await post(m, 1, 3, 1);
    expect(how()).toEqual([null, 'same', 'fix', 'fix']);
  });

  it('an answer carries the start of what it answers, only within one thread; a deleted one leaves just its id', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const post = async (token, body) => (await call('/api/comment', { token, body })).data.id;
    const a = await post('tok1', { match: 0, text: 'kto wygra?' });
    const b = await post('tok2', { match: 0, text: 'Littler', reply: a });
    const c = await post('tok2', { match: 101, text: 'zły wątek', reply: a });
    const find = async id => (await state('tok1')).comments.find(x => x.id === id);
    expect((await find(b)).re).toEqual({ id: a, u: 1, t: 'kto wygra?' });
    expect((await find(c)).re).toBeUndefined();
    const page = (await call(`/api/comments?before=${b + 1}`, { token: 'tok1' })).data.comments;
    expect(page[0]).toMatchObject({ id: b, re: { id: a, u: 1 } });
    await call('/api/comment/delete', { token: 'tok1', body: { id: a } });
    expect((await find(b)).re).toEqual({ id: a });
  });

  it('chat reads: move only forward, never past the newest message, without a new rev, for managers only', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const a = (await call('/api/comment', { token: 'tok1', body: { match: 0, text: 'raz' } })).data.id;
    const b = (await call('/api/comment', { token: 'tok1', body: { match: 0, text: 'dwa' } })).data.id;
    const r0 = rev();
    const reads = async () => (await call('/api/rev', { token: 'tok1' })).data.reads;
    expect((await reads())[1].id).toBe(b);   // the author has read it
    await call('/api/chat/read', { token: 'tok2', body: { id: a } });
    expect((await reads())[2]).toEqual({ id: a, at: '2026-12-15T09:00:00.000Z' });
    await call('/api/chat/read', { token: 'tok2', body: { id: 1e9 } });
    expect((await reads())[2].id).toBe(b);
    await call('/api/chat/read', { token: 'tok2', body: { id: a } });
    expect((await reads())[2].id).toBe(b);
    expect(rev()).toBe(r0);
    expect((await state('tok3')).reads[2].id).toBe(b);
    expect((await state()).reads).toEqual({});
    expect((await call('/api/rev')).data.reads).toBeUndefined();
    expect((await call('/api/chat/read', { body: { id: b } })).status).toBe(401);
  });

  it('comments under matches do not fall out of the state after 200', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const ins = env.DB.sqlite.prepare("INSERT INTO comments (match_id, user_id, text, created_at) VALUES (101, 1, ?, '2026-12-15T08:00:00.000Z')");
    for (let i = 0; i < 300; i++) ins.run(`k${i}`);
    expect((await state('tok1')).comments.filter(c => /^k\d+$/.test(c.text))).toHaveLength(300);
  });

  it('the poll answers the revision and touches last_seen in one batch', async () => {
    at('2026-12-22T10:00:00Z');
    f.seed(env.DB, T('2026-12-21T00:00:00Z'));
    const anon = await call('/api/rev');
    expect(anon.data.rev).toBe(rev());
    const mine = await queries(() => call('/api/rev', { token: 'tok1' }));
    expect(mine.n).toBeLessThanOrEqual(4);   // the stand-in counts a write in a batch twice
    expect(mine.out.data).toMatchObject({ rev: rev(), seen: { 1: '2026-12-22T10:00:00.000Z' } });
    expect(Object.keys(mine.out.data.presence)).toHaveLength(6);
  });

  it('a fix made straight in the database shows after POST /api/admin/refresh', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const s0 = await state();
    env.DB.sqlite.exec("UPDATE users SET name = 'Poprawiony' WHERE id = 2");
    expect((await state()).standings.find(s => s.id === 2).name).toBe(s0.standings.find(s => s.id === 2).name);   // cached: no rev bump yet
    expect((await call('/api/admin/refresh', { body: {} })).status).toBe(401);
    const r = await call('/api/admin/refresh', { admin: true, body: {} });
    expect(r.data.ok).toBe(true);
    expect((await state()).standings.find(s => s.id === 2).name).toBe('Poprawiony');
  });

  it('the night editor: POST /api/admin/editorial checks the words, stores them and puts them in the state', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const ed = { kick: 'Szok!', head: 'Jedna 180 wystarczyła na Claytona', hi: 'na Claytona', pid: 'luke-littler', smak: { label: 'Złote dziecko', title: 'Wyczytał go w internecie', body: 'Miał go tylko jeden.', pid: 'luke-littler' }, briefs: [['Rekord', 'Dużo maksów.']], skip: ['t180'] };
    expect((await call('/api/admin/editorial', { body: { day: '2026-12-15', ed } })).status).toBe(401);
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-15', ed: { ...ed, hi: 'Clayton' } } })).data.error).toMatch(/końcówką/);
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-15', ed: { ...ed, skip: ['x'] } } })).status).toBe(400);
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-15', ed: { head: 'x'.repeat(71) } } })).data.error).toMatch(/najwyżej 70/);
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-15', ed: { ...ed, pid: 'nikt' } } })).data.error).toMatch(/"pid"/);
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-15', ed: { smak: { label: 'a', title: 'b', who: 999 } } } })).status).toBe(400);
    const r0 = rev();
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-15', ed } })).data.ok).toBe(true);
    expect(rev()).toBeGreaterThan(r0);   // open pages reload
    expect((await state()).editorial).toEqual({ '2026-12-15': ed });
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-16', ed: { special: { kind: 'tarcza' } } } })).data.error).toMatch(/special.pid/);
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-16', ed: { special: { kind: 'rzepa', uid: 2 } } } })).status).toBe(400);
    expect((await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-16', ed: { special: { kind: 'tarcza', pid: 'luke-littler', text: 'Wytnij i rzucaj.' } } } })).data.ok).toBe(true);
    expect((await state()).editorial['2026-12-16']).toEqual({ special: { kind: 'tarcza', pid: 'luke-littler', text: 'Wytnij i rzucaj.' } });
    await call('/api/admin/editorial', { admin: true, body: { day: '2026-12-15', delete: true } });
    expect(Object.keys((await state()).editorial)).toEqual(['2026-12-16']);
  });

  it('the words of the wrap-up: checked, stored, and sent only to the manager they are about', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const days = (await state()).timeline.days.map(d => d.key);
    expect(days.length).toBeGreaterThan(2);
    const text = { story: { title: 'Z podium do piwnicy', chapters: days.slice(0, 3).map(d => [d, 'Dzień jak co dzień.']) }, turn: { title: 'Opaska', body: 'Zmiana.', from: 'luke-littler', to: 'michael-smith' }, whatif: 'Bez różnicy.', letter: ['Cześć!', 'Do zobaczenia.'] };
    const post = body => call('/api/admin/wrap', { admin: true, body });
    expect((await call('/api/admin/wrap', { body: { user: 1, text } })).status).toBe(401);
    expect((await call('/api/admin/wrap')).status).toBe(401);
    expect((await post({ user: 999, text })).status).toBe(400);
    expect((await post({ user: 1, text: { story: { ...text.story, chapters: [...text.story.chapters].reverse() } } })).data.error).toMatch(/po kolei/);
    expect((await post({ user: 1, text: { turn: { ...text.turn, to: 'nikt' } } })).data.error).toMatch(/turn.to/);
    expect((await post({ user: 1, text: { letter: ['x'.repeat(211)] } })).data.error).toMatch(/najwyżej 210/);
    expect((await post({ user: 1, text })).data.ok).toBe(true);
    expect((await state('tok1')).wrap.me.text).toEqual(text);
    expect((await state('tok2')).wrap.me.text).toBeUndefined();
    expect((await state()).wrap.me).toBe(null);
    const all = await call('/api/admin/wrap', { admin: true });
    expect(all.data.users.find(u => u.id === 1).wrap.text).toEqual(text);
    await post({ user: 1, delete: true });
    expect((await state('tok1')).wrap.me.text).toBeUndefined();
  });

  it('the tape of a match: missing, refused, stored, and dropped with a corrected result', async () => {
    at('2026-12-21T09:00:00Z');
    f.seed(env.DB, Date.now());
    const m = (await state()).matches.find(x => x.done && x.round === 1);
    const sum = { [m.p1]: 2, [m.p2]: 3 }, stats = { [m.p1]: STATS.p1, [m.p2]: STATS.p2 };
    const tape = body => call('/api/admin/tape', { admin: true, body }), get = async () => (await call(`/api/tape?m=${m.id}`)).data.legs;
    const missing = async () => (await call('/api/admin/tape', { admin: true })).data.missing.some(x => x.id === m.id);
    await call('/api/admin/result', { admin: true, body: { id: m.id, sets: sum, stats } });
    expect((await call('/api/admin/tape')).status).toBe(401);
    expect(await missing()).toBe(true);
    expect(await get()).toBe(null);
    expect((await tape({ id: m.id, left: m.p2, sets: SETS })).status).toBe(400);
    expect((await tape({ id: m.id, left: m.p1, sets: SETS })).data).toEqual({ ok: true, legs: 22 });
    expect(await missing()).toBe(false);
    expect((await get()).length).toBe(22);
    await call('/api/admin/result', { admin: true, body: { id: m.id, sets: sum, stats: { ...stats, [m.p1]: { ...STATS.p1, t180: 4 } } } });
    expect(await get()).toBe(null);
    // "none" is tried again for a day (counted from the first one), then left alone; it never wipes legs already stored
    expect((await tape({ id: m.id, none: true })).data.ok).toBe(true);
    expect(await missing()).toBe(true);
    at('2026-12-22T08:00:00Z');
    await tape({ id: m.id, none: true });
    expect(await missing()).toBe(true);
    at('2026-12-22T10:00:00Z');
    expect(await missing()).toBe(false);
    expect(await get()).toBe(null);
    await call('/api/admin/result', { admin: true, body: { id: m.id, sets: sum, stats } });
    await tape({ id: m.id, left: m.p1, sets: SETS });
    await tape({ id: m.id, none: true });
    expect((await get()).length).toBe(22);
  });

  it('GET /api/admin/comments gives the night editor what was written between two moments', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    env.DB.sqlite.exec("INSERT INTO comments (match_id, user_id, text, created_at) VALUES (0, 1, 'wcześniej', '2026-12-15T07:58:00.000Z'), (0, 2, 'nowe', '2026-12-15T08:00:00.000Z')");
    expect((await call('/api/admin/comments?from=2026-12-15T00:00:00Z')).status).toBe(401);
    const r = await call('/api/admin/comments?from=2026-12-15T07:59:00Z&to=2026-12-15T08:01:00Z', { admin: true });
    expect(r.data.comments.map(c => c.text)).toEqual(['nowe']);
    expect(r.data.comments[0]).toMatchObject({ match: 0, at: '2026-12-15T08:00:00.000Z' });
    expect(typeof r.data.comments[0].who).toBe('string');
  });

  it('special cards: stored when earned; a correction leaves them unless pruned (dry run first)', async () => {
    at('2026-12-22T10:00:00Z');
    f.seed(env.DB, T('2026-12-21T00:00:00Z'));
    const s0 = await state('tok1');
    // a 170 by a player someone has: a "fish" card for them
    const own = new Set(s0.standings.flatMap(s => s.squad?.picks || []));
    const m = s0.matches.find(x => x.round === 2 && !x.done && own.has(x.p1) && x.p2);
    await post(m, 3, 0, 1);
    const fishOf = s => Object.values(s.cards).flat().filter(c => c.k === 'fish' && c.ref === `${m.id}:p1`);
    expect(fishOf(await state('tok1')).length).toBeGreaterThan(0);
    await post(m, 3, 0, 0);   // it was not a 170 after all
    expect(fishOf(await state('tok1')).length).toBeGreaterThan(0);   // cards stay by default
    const dry = await call('/api/admin/cards', { admin: true, body: { dry: true } });
    expect(dry.data.stale.some(c => c.kind === 'fish' && c.ref === `${m.id}:p1`)).toBe(true);
    expect(fishOf(await state('tok1')).length).toBeGreaterThan(0);
    const pruned = await call('/api/admin/cards', { admin: true, body: { prune: true } });
    expect(pruned.data.pruned).toBe(true);
    expect(fishOf(await state('tok1')).length).toBe(0);
  });
});

describe('cron and cards of the day', () => {
  it('stores the cards of a day once it is over, without anyone opening the page; idle runs cost little', async () => {
    at('2026-12-14T12:00:00Z');
    f.seed(env.DB, Date.now());
    const day = env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM cards WHERE kind = 'day'").get().n;
    await worker.scheduled({ scheduledTime: Date.now() }, env, ctx); await settle();
    const after = env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM cards WHERE kind = 'day'").get().n;
    expect(after).toBeGreaterThan(day);
    const idle = await queries(async () => { await worker.scheduled({ scheduledTime: Date.now() }, env, ctx); await settle(); });
    expect(idle.n).toBeLessThanOrEqual(3);   // rev + last_seen; no subscriptions, so no push work
  });

  it('reminders and the daily summary come from the snapshot (no extra read of the league)', async () => {
    // VAPID_PRIVATE missing: the cron plans and claims as usual, sending stops at once (nothing leaves the test)
    env.VAPID_PUBLIC = 'x';
    const sub = () => env.DB.sqlite.prepare("INSERT INTO push_subs (user_id, endpoint, p256dh, auth, prefs, created_at) VALUES (1, 'https://push.invalid/1', 'k', 'a', '{}', '2026-12-09T00:00:00Z')").run();
    const claimed = () => env.DB.sqlite.prepare("SELECT key FROM settings WHERE key LIKE 'push:%' ORDER BY key").all().map(r => r.key);
    at('2026-12-12T08:30:00Z');   // 1.5 h before the lock: the lock reminder (manager 3 has no squad)
    f.seed(env.DB, Date.now()); sub();
    await state();
    const run = await queries(async () => { await worker.scheduled({ scheduledTime: Date.now() }, env, ctx); await settle(); });
    expect(claimed()).toContain('push:rem:lock:2026-12-12T10:00:00Z');
    expect(run.n).toBeLessThanOrEqual(8);   // rev, last_seen, any subscription, the claims; not the whole league
    at('2026-12-14T17:00:00Z');   // every match of 13 Dec has its result (some came in the next morning)
    env.DB = new FakeD1(); dropL1(); f.seed(env.DB, Date.now()); sub();
    await worker.scheduled({ scheduledTime: Date.now() }, env, ctx); await settle();
    expect(claimed()).toContain('push:daily:2026-12-13');
  });

  it('a card is announced only by the instance that stored it', async () => {
    at('2026-12-14T12:00:00Z');
    f.seed(env.DB, Date.now());
    const league = await loadLeague(env), tl = timelineOf(league);
    expect(await storeCards(env, league, tl, Date.now())).toBe(true);
    const calls = vi.mocked(pushLeaderCard).mock.calls.length;
    expect(calls).toBe(1);
    const r = rev();
    expect(await storeCards(env, league, tl, Date.now())).toBe(false);   // same stale league: tries again, stores nothing
    expect(rev()).toBe(r);   // nothing stored: rev stays
    expect(vi.mocked(pushLeaderCard).mock.calls.length).toBe(calls);
  });

  it('requests of one instance arriving during a rebuild wait for it instead of rebuilding too', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const cold = () => { dropL1(); env.DB.sqlite.exec('DELETE FROM snapshot'); };
    const one = await queries(() => state());
    const warm = await queries(() => state());
    cold();
    const many = await queries(() => Promise.all([state(), state(), state(), state()]));
    expect(many.n).toBeLessThanOrEqual(one.n + 3 * warm.n);   // one rebuild, the others only their live reads
    expect(many.out[3]).toEqual(many.out[0]);
  });

  it('the stored snapshot: a rebuild of an earlier moment saved late does not replace it; other code always does', async () => {
    at('2026-12-15T09:00:00Z');
    f.seed(env.DB, Date.now());
    const row = () => env.DB.sqlite.prepare('SELECT ver, rev, valid_until FROM snapshot').get();
    const t1 = Date.now(), t2 = (await refreshSnapshot(env, t1)).until;   // the next moment that matters
    env.DB.sqlite.exec('DELETE FROM snapshot');
    const late = await refreshSnapshot(env, t2);
    const early = await refreshSnapshot(env, t1);   // computed earlier, saved later
    expect(early.rev).toBe(late.rev);
    expect(early.until).toBeLessThan(late.until);
    expect(row()).toEqual({ ver: 'v1', rev: late.rev, valid_until: late.until });
    env.CF_VERSION_METADATA = { id: 'v0' };   // an old row never holds back a deploy (nor the other way round)
    await refreshSnapshot(env, t1);
    expect(row()).toEqual({ ver: 'v0', rev: early.rev, valid_until: early.until });
  });
});

describe('input validation', () => {
  it('a champion tip of an inherited key ("constructor") is refused, not stored', async () => {
    at('2026-12-10T09:00:00Z');
    f.seed(env.DB, Date.now());
    for (const player of ['constructor', 'toString', 5, null]) {
      const r = await call('/api/champion', { token: 'tok1', body: { player } });
      expect(r.status).toBe(400);
      expect(r.data.error).toBe('Nieznany zawodnik.');
    }
    expect(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM champ_picks WHERE player IN ('constructor', 'toString')").get().n).toBe(0);
  });

  it('a result with "sets" that is not an object is a 400, not a 500', async () => {
    at('2026-12-22T10:00:00Z');
    f.seed(env.DB, T('2026-12-21T00:00:00Z'));
    const m = (await state('tok1')).matches.find(x => x.round === 2 && !x.done && x.p1 && x.p2);
    for (const sets of ['ab', 7, [3, 1]]) {
      const r = await call('/api/admin/result', { admin: true, body: { id: m.id, sets } });
      expect(r.status).toBe(400);
    }
  });
});
