// The "a match has just finished" signal: every minute during play the Worker looks whether a match that has no
// result yet is over, and if so starts the cloud task that enters results (its API trigger), instead of that task
// waking up on a fixed schedule. The result itself is still read from Flashscore by that task; this only says when.
//
// Two sources, whichever is first:
//   - Flashscore's public results pages: their HTML carries the list of results (status, end time) for the first
//     view. The same data the task reads, so a signal from it is never early. Each page is cached by Flashscore for
//     5–7 min, so three of them (independent caches) are read in turn, one a minute.
//   - Wikipedia's article (MediaWiki API): editors usually add the final score and both averages within a minute or
//     two of the last dart, sometimes much later. Checked only when the article has a new revision.
// State lives in settings rows "sig:*" (loadLeague skips them, they never move `rev`).
import data from './data.json';
import { buildMatches, ROUNDS } from './scoring.js';

export const FS_RESULTS = 'https://www.flashscore.com/darts/world/pdc-world-championship/results/';
// Pages that carry the same results list, each behind its own cache (up to ~7 min old): one of them each minute, in
// turn, so the freshest view comes sooner while each page is still read only every 3rd minute.
export const FS_PAGES = [FS_RESULTS, 'https://www.flashscore.com/darts/world/pdc-world-championship/', 'https://www.flashscore.co.uk/darts/world/pdc-world-championship/results/'];
export const WIKI_TITLE = '2027 PDC World Darts Championship';
const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const WIKI_UA = 'fantasy-dart-league-signal/1.0 (private fantasy league; polls once a minute during play)';
const FS_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MIN = 60e3;
const SINCE_START = 20 * MIN;    // no match is over within 20 minutes of its start
const TZ = 'Europe/Warsaw';

/** Minutes since midnight in Warsaw. */
const warsawMinutes = now => {
  const [h, m] = new Date(now).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number);
  return h * 60 + m;
};
/** Play is from 13:30 (afternoon session) to about 1:00 (evening session, the final); a little margin either side. */
export const inPlayHours = now => { const m = warsawMinutes(now); return m >= 13 * 60 + 30 || m < 2 * 60 + 30; };

/** Wait before firing again for a match that still has no result: 6 min for the first retries, then 20. */
export const retryGap = fires => (fires < 3 ? 6 : 20) * MIN;

const norm = s => String(s || '').replace(/ł/g, 'l').replace(/Ł/g, 'L').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z ]+/g, ' ').trim().replace(/\s+/g, ' ');
const PLAYERS = data.players.map(p => ({ id: p.id, name: norm(p.name), last: norm(p.name).split(' ').pop(), fsId: p.fs ? p.fs.split('-').pop() : null }));
const BY_FS = Object.fromEntries(PLAYERS.filter(p => p.fsId).map(p => [p.fsId, p.id]));

/**
 * Finished matches in the HTML of Flashscore's results page: [{ p1, p2, end }] with our player ids (by the
 * participant id in each player's `fs` slug) and the end time (ms) Flashscore gives, when it does.
 */
export function parseFlashscore(html) {
  const at = html.indexOf('initialFeeds["summary-results"]');
  if (at < 0) return [];
  const open = html.indexOf('`', at), close = html.indexOf('`', open + 1);
  if (open < 0 || close < 0) return [];
  const out = [];
  for (const ev of html.slice(open + 1, close).split('~AA÷').slice(1)) {
    const f = {};
    for (const kv of ev.split('¬')) { const i = kv.indexOf('÷'); if (i > 0) f[kv.slice(0, i)] = kv.slice(i + 1); }
    if (f.AB !== '3') continue;   // 3 = finished
    const p1 = BY_FS[f.PX], p2 = BY_FS[f.PY];
    if (p1 && p2) out.push({ p1, p2, end: f.AO ? Number(f.AO) * 1000 : null });
  }
  return out;
}

/** A player id for a name as written in the article ("[[Gemma Hayter (darts player)|Gemma Hayter]]" cleaned up). */
function playerByName(raw) {
  const n = norm(raw);
  if (!n) return null;
  const exact = PLAYERS.find(p => p.name === n);
  if (exact) return exact.id;
  const last = PLAYERS.filter(p => n.endsWith(' ' + p.last) || n === p.last);
  return last.length === 1 ? last[0].id : null;
}
/**
 * A player cell of a schedule row: { name, avg } (avg null until the match is over). Two ways editors write it:
 * "'''[[Gemma Hayter (darts player)|Gemma Hayter]]''' 72.82" and "{{PDCFlag|Gemma Hayter|avg=72.82|flag=ENG}}".
 */
export function playerCell(cell) {
  const tpl = cell.match(/\{\{\s*PDCFlag\s*\|([^}]*)\}\}/i);
  if (tpl) {
    const parts = tpl[1].split('|').map(x => x.trim());
    const name = parts.find(x => !x.includes('=')) || '';
    // Editors are not tidy ("avg=|93.05", "avg 87.22"): any 2–3 digit number with decimals after the name is the average.
    const avg = parts.slice(parts.indexOf(name) + 1).join('|').match(/(?:^|[^\d.])(\d{2,3}\.\d{1,2})(?![\d.])/);
    return { name: name.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1'), avg: avg ? Number(avg[1]) : null };
  }
  const plain = cell.replace(/'''?/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\{\{[^}]*\}\}/g, '').trim();
  const avg = plain.match(/(\d{2,3}\.\d{1,2})\s*$/);
  return { name: plain.replace(/\d+(?:\.\d+)?/g, '').trim(), avg: avg ? Number(avg[1]) : null };
}

/** A table row split at "||", but not inside {{templates}} (editors write "{{PDCFlag|Kim Huybrechts||avg=86.93}}"). */
function splitCells(row) {
  const cells = [];
  let depth = 0, cur = '';
  for (let i = 0; i < row.length; i++) {
    if (row.startsWith('{{', i)) { depth++; cur += '{{'; i++; continue; }
    if (row.startsWith('}}', i) && depth) { depth--; cur += '}}'; i++; continue; }
    if (!depth && row.startsWith('||', i)) { cells.push(cur); cur = ''; i++; continue; }
    cur += row[i];
  }
  cells.push(cur);
  return cells;
}

/**
 * Matches the article shows as finished: [{ p1, p2, s1, s2 }] for each schedule row whose score cell has a side
 * that reached `target(p1, p2)` sets and both players have an average (added when the match is over).
 * The first {{dart score|a|b}} of a row is the match score; the player cells are the ones around it.
 */
export function parseWikipedia(wikitext, target = () => null) {
  const out = [];
  for (const line of wikitext.split('\n')) {
    if (!/^\|\s*'''\d+'''\s*\|\|/.test(line)) continue;
    const cells = splitCells(line.replace(/^\|/, ''));
    const si = cells.findIndex(c => /\{\{\s*dart score\s*\|/i.test(c));
    if (si < 2 || si + 1 >= cells.length) continue;
    const m = cells[si].match(/dart score\s*\|\s*(\d+)\s*\|\s*(\d+)/i);
    const [c1, c2] = [playerCell(cells[si - 1]), playerCell(cells[si + 1])];
    if (!m || c1.avg == null || c2.avg == null) continue;
    const p1 = playerByName(c1.name), p2 = playerByName(c2.name);
    if (!p1 || !p2) continue;
    const s1 = Number(m[1]), s2 = Number(m[2]), t = target(p1, p2);
    if (t && Math.max(s1, s2) === t && Math.min(s1, s2) < t) out.push({ p1, p2, s1, s2 });
  }
  return out;
}

const samePair = (m, a, b) => (m.p1 === a && m.p2 === b) || (m.p1 === b && m.p2 === a);

/**
 * Matches with both players known, no result and a start at least 20 minutes ago. The start is the session's for the
 * first round and the round's first session later on (single-match times are estimates or placeholders, so a match
 * that started earlier than planned would wait for them); a signal still needs evidence that the match is over.
 */
export function candidates(results, now) {
  const done = Object.fromEntries(results.map(r => [r.match_id, { s1: r.s1, s2: r.s2 }]));
  return buildMatches(data, done).filter(m => m.p1 && m.p2 && !m.done && Date.parse(m.start) <= now - SINCE_START);
}

async function fetchText(url, headers, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
    return await res.text();
  } finally { clearTimeout(timer); }
}

const wikiUrl = params => `${WIKI_API}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`;
const wikiJson = async params => JSON.parse(await fetchText(wikiUrl(params), { 'user-agent': WIKI_UA }));
const SCHEDULE = /^==\s*Schedule\s*==/;
/** The wikitext of the article's "Schedule" section (index `sec` if it still is that section, else looked up). */
async function wikiSchedule(sec) {
  const read = async i => (await wikiJson({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: String(i), titles: WIKI_TITLE }))
    ?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content || '';
  if (sec) { const text = await read(sec); if (SCHEDULE.test(text)) return { sec, text }; }
  const sections = (await wikiJson({ action: 'parse', prop: 'sections', page: WIKI_TITLE }))?.parse?.sections || [];
  const found = sections.find(x => x.level === '2' && /^Schedule$/i.test(x.line));
  if (!found) return { sec: null, text: '' };
  return { sec: String(found.index), text: await read(found.index) };
}
/**
 * The article's latest revision id (a small request), then only when that id has moved the "Schedule" section
 * (a fraction of the article: the CPU limit of a Worker is 10 ms).
 */
async function wikiFinished(set, cands, now) {
  const info = await wikiJson({ action: 'query', prop: 'info', titles: WIKI_TITLE });
  const rev = String(info?.query?.pages?.[0]?.lastrevid || '');
  if (!rev || rev === set['sig:wikirev']) return { rev: null, found: [] };
  const { sec, text } = await wikiSchedule(set['sig:wikisec']);
  const target = (a, b) => { const m = cands.find(c => samePair(c, a, b)); return m ? (ROUNDS[m.round].bestOf + 1) / 2 : null; };
  return { rev, sec, found: parseWikipedia(text, target) };
}

/**
 * A Flashscore page, cut down to its results feed. The body is read in one go (res.text() runs natively; reading it
 * in chunks from JavaScript cost the Worker 2–3× the CPU).
 */
async function fetchFeed(url) {
  const html = await fetchText(url, { 'user-agent': FS_UA, 'accept-language': 'en-GB,en;q=0.9' });
  const at = html.indexOf('initialFeeds["summary-results"]');
  if (at < 0) return '';
  const close = html.indexOf('`', html.indexOf('`', at) + 1);
  return close < 0 ? '' : html.slice(at, close + 1);
}

/** Starts a run of the cloud task. Returns 'ok', 'retry' (try again next minute) or 'stop' (do not hammer). */
export async function fireRoutine(env, text) {
  try {
    const res = await fetch(`https://api.anthropic.com/v1/claude_code/routines/${env.ROUTINE_ID}/fire`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.ROUTINE_TOKEN}`,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'experimental-cc-routine-2026-04-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text }),
    });
    if (res.ok) return { outcome: 'ok' };
    const retryAfter = Number(res.headers.get('retry-after')) || 0;
    console.error('signal fire', res.status, (await res.text()).slice(0, 300));
    if (res.status === 429) return { outcome: 'wait', until: Date.now() + Math.max(retryAfter, 300) * 1000 };
    if (res.status === 503 || (res.status >= 500 && res.status !== 504)) return { outcome: 'retry' };
    return { outcome: 'stop' };
  } catch (err) {
    // A timeout may still have started a run (no idempotency key): count it as fired rather than start two.
    console.error('signal fire', err);
    return { outcome: 'stop' };
  }
}

/** What the signal sees right now, without firing (GET /api/admin/signal): both sources and the stored state. */
export async function probe(env, now) {
  const out = { now: new Date(now).toISOString(), playHours: inPlayHours(now) };
  const { results } = await env.DB.prepare('SELECT match_id, s1, s2 FROM results').all();
  const cands = candidates(results, now);
  out.candidates = cands.map(m => m.id);
  const t0 = Date.now();
  try {
    const html = await fetchFeed(FS_RESULTS);
    const fin = parseFlashscore(html);
    out.flashscore = { ok: true, bytes: html.length, finished: fin.length, ms: Date.now() - t0,
      candidatesFinished: cands.filter(m => fin.some(f => samePair(m, f.p1, f.p2))).map(m => m.id) };
  } catch (err) { out.flashscore = { ok: false, error: String(err.message || err) }; }
  try {
    const w = await wikiFinished({}, cands, now);
    out.wikipedia = { ok: true, rev: w.rev, candidatesFinished: cands.filter(m => w.found.some(f => samePair(m, f.p1, f.p2))).map(m => m.id) };
  } catch (err) { out.wikipedia = { ok: false, error: String(err.message || err) }; }
  out.state = Object.fromEntries((await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'sig:%'").all()).results.map(r => [r.key, r.value]));
  out.token = !!env.ROUTINE_TOKEN;
  return out;
}

const put = (env, key, value) => env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value);
const hm = ms => new Date(ms).toLocaleTimeString('pl-PL', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

/**
 * One minute of the signal (wrangler.toml cron "* * * * *"). `deps` lets tests replace the network.
 * Returns what it did, for the tests and the log.
 */
export async function signalCron(env, now, deps = {}) {
  if (!inPlayHours(now)) return { skipped: 'hours' };
  const [results, sig] = await env.DB.batch([
    env.DB.prepare('SELECT match_id, s1, s2 FROM results'),
    env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'sig:%'"),
  ]);
  const cands = candidates(results.results, now);
  if (!cands.length) return { skipped: 'none' };
  const set = Object.fromEntries(sig.results.map(r => [r.key, r.value]));
  const state = id => { try { return JSON.parse(set[`sig:m:${id}`] || 'null'); } catch { return null; } };
  const writes = [], fresh = [];
  const mark = (m, src, end) => {
    if (state(m.id) || fresh.some(f => f.m.id === m.id)) return;
    fresh.push({ m, src, end });
  };

  const wiki = deps.wiki || wikiFinished;
  let wikiRead = false;
  try {
    const w = await wiki(set, cands, now);
    if (w.rev) { wikiRead = true; writes.push(put(env, 'sig:wikirev', w.rev)); }
    if (w.sec && w.sec !== set['sig:wikisec']) writes.push(put(env, 'sig:wikisec', w.sec));
    for (const f of w.found) { const m = cands.find(c => samePair(c, f.p1, f.p2)); if (m) mark(m, 'wikipedia', null); }
  } catch (err) { console.error('signal wikipedia', err.message || err); }

  // One page to parse per minute (10 ms of CPU): a minute that read a new revision of the article leaves Flashscore
  // to the next one.
  const fsUrl = FS_PAGES[Math.floor(now / MIN) % FS_PAGES.length];
  if (!wikiRead) {
    try {
      const html = await (deps.flashscore || fetchFeed)(fsUrl);
      for (const f of parseFlashscore(html)) { const m = cands.find(c => samePair(c, f.p1, f.p2)); if (m) mark(m, 'flashscore', f.end); }
    } catch (err) { console.error('signal flashscore', fsUrl, err.message || err); }
  }

  for (const { m, src, end } of fresh) {
    const st = { at: new Date(now).toISOString(), src, end: end ? new Date(end).toISOString() : null, fires: 0, last: null };
    set[`sig:m:${m.id}`] = JSON.stringify(st);
    writes.push(put(env, `sig:m:${m.id}`, set[`sig:m:${m.id}`]));
  }

  // Fire when a signalled match is due: never fired, or its last fire is older than the retry gap.
  const signalled = cands.map(m => ({ m, st: state(m.id) })).filter(x => x.st);
  const due = signalled.filter(({ st }) => !st.last || now - Date.parse(st.last) >= retryGap(st.fires));
  let fired = null;
  const waitUntil = Number(set['sig:wait'] || 0);
  if (due.length && env.ROUTINE_TOKEN && env.ROUTINE_ID && now >= waitUntil) {
    const name = id => data.players.find(p => p.id === id)?.name || id;
    const lines = due.map(({ m, st }) => `- ${m.id}: ${name(m.p1)} – ${name(m.p2)} (sygnał: ${st.src}${st.end ? `, koniec wg Flashscore ${hm(Date.parse(st.end))}` : ''}${st.fires ? `, ponowienie nr ${st.fires}` : ''})`);
    const text = `Sygnał z Workera ligi (${hm(now)} czasu polskiego): te mecze najpewniej się zakończyły, a ligi nie ma jeszcze ich wyników:\n${lines.join('\n')}`;
    const r = await (deps.fire || fireRoutine)(env, text);
    fired = r.outcome;
    if (r.outcome === 'wait') writes.push(put(env, 'sig:wait', String(r.until)));
    if (r.outcome === 'ok' || r.outcome === 'stop') {
      // Every signalled match counts as fired: one run enters all of them.
      for (const { m, st } of signalled) writes.push(put(env, `sig:m:${m.id}`, JSON.stringify({ ...st, fires: st.fires + 1, last: new Date(now).toISOString() })));
    }
  }
  if (writes.length) await env.DB.batch(writes);
  return { candidates: cands.map(m => m.id), fresh: fresh.map(f => `${f.m.id}:${f.src}`), due: due.map(d => d.m.id), fired };
}
