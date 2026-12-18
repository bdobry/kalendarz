// The "a match has just finished" signal (src/signal.js): reading Flashscore's results page and Wikipedia's schedule,
// and when the Worker starts the results task (once, retries spaced out, nothing outside play hours or without a token).
import { describe, it, expect, beforeEach } from 'vitest';
import { parseFlashscore, parseWikipedia, candidates, signalCron, inPlayHours, retryGap } from './src/signal.js';
import { FakeD1 } from './test/d1.js';

// Littler v Kist is match 101 (first round, session 2026-12-11T19:00Z); their Flashscore participant ids are the
// ends of their `fs` slugs in data.json.
const fsEvent = ({ home = '0URN6Xks', away = 'S0zvtm0H', status = '3', end = '1797030000' } = {}) =>
  `~AA÷x1¬AD÷1797026400¬AB÷${status}¬AC÷${status}¬PX÷${home}¬AE÷Littler L.¬PY÷${away}¬AF÷Kist C.¬AG÷3¬AH÷0¬AO÷${end}¬`;
const fsPage = events => `<html><script>cjs.initialFeeds["summary-results"] = {\n data: \`SA÷14¬~ZA÷WORLD: PDC World Championship¬${events.join('')}\`, allEventsCount: 1 };</script></html>`;
const wikiRow = (no, p1, sc, p2) => `| '''${no}''' || rowspan="4" | 1 || ${p1} || {{dart score|${sc}}} || ${p2} || {{dart score|3|1}} || {{dart score|3|0}} || {{dart score|3|2}} || colspan=2{{n/a}}`;

describe('parseFlashscore', () => {
  it('reads finished matches with our player ids and the end time', () => {
    expect(parseFlashscore(fsPage([fsEvent()]))).toEqual([{ p1: 'luke-littler', p2: 'christian-kist', end: 1797030000000 }]);
  });
  it('skips live matches, unknown players and pages without the feed', () => {
    expect(parseFlashscore(fsPage([fsEvent({ status: '2' }), fsEvent({ home: 'nobody' })]))).toEqual([]);
    expect(parseFlashscore('<html>blocked</html>')).toEqual([]);
  });
});

describe('parseWikipedia', () => {
  const three = () => 3;
  it('takes a row once the final score and both averages are in', () => {
    const text = wikiRow(3, "'''[[Luke Littler]]''' 105.31", '3|0', '[[Christian Kist (darts player)|Christian Kist]] 88.40');
    expect(parseWikipedia(text, three)).toEqual([{ p1: 'luke-littler', p2: 'christian-kist', s1: 3, s2: 0 }]);
  });
  it('reads the {{PDCFlag}} way of writing a player too', () => {
    const text = wikiRow(3, '{{PDCFlag|Luke Littler|avg=105.31|flag=ENG}}', '3|0', '{{PDCFlag|Christian Kist|avg=88.4|b=1}}');
    expect(parseWikipedia(text, three)).toEqual([{ p1: 'luke-littler', p2: 'christian-kist', s1: 3, s2: 0 }]);
    expect(parseWikipedia(wikiRow(3, '{{PDCFlag|Luke Littler|avg=}}', '3|0', '{{PDCFlag|Christian Kist|avg=}}'), three)).toEqual([]);
    const messy = wikiRow(3, '{{PDCFlag|Luke Littler||avg 101.5|b=1}}', '3|0', '{{PDCFlag|Christian Kist |avg=|93.05}}');
    expect(parseWikipedia(messy, three)).toHaveLength(1);
  });
  it('ignores a match in progress (no averages yet, or nobody at the target)', () => {
    expect(parseWikipedia(wikiRow(3, '[[Luke Littler]]', '2|0', '[[Christian Kist]]'), three)).toEqual([]);
    expect(parseWikipedia(wikiRow(3, '[[Luke Littler]] 101.00', '2|1', '[[Christian Kist]] 90.00'), three)).toEqual([]);
    expect(parseWikipedia(wikiRow(3, '[[Luke Littler]] 101.00', '3|0', '[[Christian Kist]] 90.00'), () => null)).toEqual([]);
  });
});

describe('when to look', () => {
  it('only in play hours (13:30–2:30 Warsaw)', () => {
    expect(inPlayHours(Date.parse('2026-12-18T12:00:00Z'))).toBe(false);   // 13:00
    expect(inPlayHours(Date.parse('2026-12-18T12:45:00Z'))).toBe(true);    // 13:45
    expect(inPlayHours(Date.parse('2026-12-19T01:00:00Z'))).toBe(true);    // 2:00
    expect(inPlayHours(Date.parse('2026-12-19T02:00:00Z'))).toBe(false);   // 3:00
  });
  it('a match is a candidate 20 minutes after its session starts, until it has a result', () => {
    const ids = (res, at) => candidates(res, Date.parse(at)).map(m => m.id);
    expect(ids([], '2026-12-11T19:10:00Z')).not.toContain(101);
    expect(ids([], '2026-12-11T19:25:00Z')).toContain(101);
    expect(ids([{ match_id: 101, s1: 3, s2: 0 }], '2026-12-11T19:25:00Z')).not.toContain(101);
  });
  it('retries are spaced 6 minutes, then 20', () => {
    expect(retryGap(0)).toBe(6 * 60e3);
    expect(retryGap(3)).toBe(20 * 60e3);
  });
});

describe('signalCron', () => {
  let env, fires;
  const quiet = async () => ({ rev: null, found: [] });
  const fire = async (e, text) => { fires.push(text); return { outcome: 'ok' }; };
  const run = (iso, deps = {}) => signalCron(env, Date.parse(iso), { wiki: quiet, flashscore: async () => fsPage([]), fire, ...deps });
  const sig = id => JSON.parse(env.DB.sqlite.prepare('SELECT value FROM settings WHERE key = ?').get(`sig:m:${id}`)?.value || 'null');
  beforeEach(() => {
    env = { DB: new FakeD1(), ROUTINE_TOKEN: 't', ROUTINE_ID: 'trig_x' };
    fires = [];
  });

  it('fires once on a Flashscore signal, retries after 6 min while there is no result, stops when there is', async () => {
    const page = async () => fsPage([fsEvent()]);
    const r = await run('2026-12-11T20:03:00Z', { flashscore: page });
    expect(r.fresh).toEqual(['101:flashscore']);
    expect(fires).toHaveLength(1);
    expect(fires[0]).toMatch(/101: Luke Littler – Christian Kist/);
    expect(sig(101)).toMatchObject({ src: 'flashscore', fires: 1 });

    await run('2026-12-11T20:04:00Z', { flashscore: page });
    await run('2026-12-11T20:08:00Z', { flashscore: page });
    expect(fires).toHaveLength(1);                                       // not before 6 minutes
    await run('2026-12-11T20:09:00Z', { flashscore: page });
    expect(fires).toHaveLength(2);
    expect(fires[1]).toMatch(/ponowienie nr 1/);

    env.DB.sqlite.prepare("INSERT INTO results (match_id, s1, s2, stats, updated_at, entered_at) VALUES (101, 3, 0, '{}', 'x', 'x')").run();
    await run('2026-12-11T20:30:00Z', { flashscore: page });
    expect(fires).toHaveLength(2);
  });

  it('a minute that parsed a new revision of the article skips Flashscore (one page per minute)', async () => {
    let fs = 0;
    await run('2026-12-11T20:03:00Z', { wiki: async () => ({ rev: '9', sec: '13', found: [] }), flashscore: async () => { fs++; return fsPage([]); } });
    expect(fs).toBe(0);
    expect(env.DB.sqlite.prepare("SELECT value FROM settings WHERE key = 'sig:wikisec'").get().value).toBe('13');
    await run('2026-12-11T20:04:00Z', { flashscore: async () => { fs++; return fsPage([]); } });
    expect(fs).toBe(1);
  });

  it('a Wikipedia signal fires too; the article is read only when its revision moved', async () => {
    let reads = 0;
    const wiki = async set => { reads++; return set['sig:wikirev'] === '7' ? { rev: null, found: [] } : { rev: '7', found: [{ p1: 'christian-kist', p2: 'luke-littler', s1: 0, s2: 3 }] }; };
    await run('2026-12-11T20:01:00Z', { wiki });
    expect(sig(101)).toMatchObject({ src: 'wikipedia', fires: 1 });
    expect(env.DB.sqlite.prepare("SELECT value FROM settings WHERE key = 'sig:wikirev'").get().value).toBe('7');
    await run('2026-12-11T20:02:00Z', { wiki });
    expect(reads).toBe(2);
    expect(fires).toHaveLength(1);
  });

  it('does nothing outside play hours, without candidates, or without a token (but still records the signal)', async () => {
    expect(await run('2026-12-12T10:00:00Z')).toEqual({ skipped: 'hours' });
    expect(await run('2026-12-11T19:05:00Z')).toEqual({ skipped: 'none' });
    delete env.ROUTINE_TOKEN;
    await run('2026-12-11T20:03:00Z', { flashscore: async () => fsPage([fsEvent()]) });
    expect(fires).toHaveLength(0);
    expect(sig(101)).toMatchObject({ fires: 0 });
  });

  it('reads one of the three Flashscore pages each minute, in turn', async () => {
    const seen = [];
    for (const t of ['20:03', '20:04', '20:05', '20:06']) await run(`2026-12-11T${t}:00Z`, { flashscore: async url => { seen.push(url); return fsPage([]); } });
    expect(new Set(seen.slice(0, 3)).size).toBe(3);
    expect(seen[3]).toBe(seen[0]);
  });

  it('a failing source is skipped, the other still counts', async () => {
    await run('2026-12-11T20:03:00Z', { wiki: async () => { throw new Error('down'); }, flashscore: async () => fsPage([fsEvent()]) });
    expect(fires).toHaveLength(1);
  });

  it('waits out a 429', async () => {
    const page = async () => fsPage([fsEvent()]);
    await run('2026-12-11T20:03:00Z', { flashscore: page, fire: async () => ({ outcome: 'wait', until: Date.parse('2026-12-11T20:20:00Z') }) });
    await run('2026-12-11T20:10:00Z', { flashscore: page });
    expect(fires).toHaveLength(0);
    await run('2026-12-11T20:21:00Z', { flashscore: page });
    expect(fires).toHaveLength(1);
  });
});
