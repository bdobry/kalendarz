// What the preview of a battle says: everything in it comes from this one match, its two darters and the managers behind
// them, so no two previews read the same. Pure functions giving numbers and plain text (the page escapes and draws them);
// index.html loads it when there is a battle to preview. Side 0 = p1, 1 = p2.
//
// `X` is what they all take: { S: the page's state, tapes: { matchId: { legs, line } }, story: storyOf from tape.js,
// short(pid): the surname, gen(name): its genitive, woman(pid), me: my id }. Managers are never given a gendered verb.

/** Nicknames of the darters who were still in on 29 December (Wikipedia, PDC). */
export const NICK = {
  'luke-littler': 'The Nuke', 'luke-humphries': 'Cool Hand', 'michael-van-gerwen': 'Mighty Mike', 'ross-smith': 'Smudger', 'stephen-bunting': 'The Bullet',
  'martin-schindler': 'The Wall', 'gary-anderson': 'The Flying Scotsman', 'jermaine-wattimena': 'The Machine Gun', 'rob-cross': 'Voltage', 'ryan-joyce': 'Relentless',
  'andrew-gilding': 'Goldfinger', 'daryl-gurney': 'Superchin', 'dave-chisnall': 'Chizzy', 'beau-greaves': 'Beau ’n’ Arrow', 'max-hopp': 'Maximiser', 'alan-soutar': 'Soots',
  'raymond-van-barneveld': 'Barney', 'cam-crabtree': 'Shazam', 'cor-dekker': 'The Sheriff', 'man-lok-leung': 'The Challenger',
};
/** PDC world titles. */
export const TITLES = { 'luke-littler': [2025, 2026], 'luke-humphries': [2024], 'michael-van-gerwen': [2014, 2017, 2019], 'gary-anderson': [2015, 2016], 'rob-cross': [2018], 'raymond-van-barneveld': [2007] };
const STAGE_IN = { 4: '1/8 finału', 5: 'ćwierćfinale', 6: 'półfinale', 7: 'finale' };
/** One thing to know about a darter, for the corner: a world title, or a first in history. */
export function note(pid, round) {
  if (TITLES[pid]) return `mistrz świata ${TITLES[pid].join(', ')}`;
  if (pid === 'beau-greaves' && STAGE_IN[round]) return `pierwsza kobieta w ${STAGE_IN[round]} MŚ`;
  return '';
}

const num = (n, d = 1) => Number(n).toLocaleString('pl-PL', { maximumFractionDigits: d });
export const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n));
const mean = l => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
const sum = l => l.reduce((a, b) => a + b, 0);
const pl = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return n === 1 ? one : b >= 2 && b <= 4 && !(a >= 12 && a <= 14) ? few : many; };
const player = (X, pid) => X.S.players.find(p => p.id === pid);
const user = (X, id) => X.S.standings.find(u => u.id === id);
/** The accusative of a surname: "za Crossa", "za Wattimenę". */
const acc = (X, pid) => { const n = X.short(pid); return X.woman(pid) ? n : /a$/.test(n) ? n.slice(0, -1) + 'ę' : X.gen(n); };
const genOf = (X, pid) => (X.woman(pid) ? X.short(pid) : X.gen(X.short(pid)));
const owners = (m, side) => m.owners?.[side ? 'p2' : 'p1'] || [];
const pidOf = (m, side) => (side ? m.p2 : m.p1);

/** The finished matches of a darter, in order, seen from his side. */
export function road(X, pid) {
  return X.S.matches.filter(m => m.done && (m.p1 === pid || m.p2 === pid)).sort((a, b) => a.round - b.round).map(m => {
    const side = m.p1 === pid ? 0 : 1, k = side ? 'p2' : 'p1', T = X.tapes[m.id], line = T?.line, story = line ? X.story(line) : '';
    return {
      m, side, opp: pidOf(m, 1 - side), won: side ? m.s2 : m.s1, lost: side ? m.s1 : m.s2, st: m.stats?.[k] || {}, pts: m.pts?.[k]?.total ?? null,
      own: line ? line.map(x => (side ? 1 - x.p : x.p)) : null, legs: T?.legs || null, story, back: Number(/^Powrót z (\d+)%/.exec(story)?.[1]) || null,
    };
  });
}

/** The numbers of a darter in this tournament. */
export function profile(X, pid) {
  const R = road(X, pid), of = k => R.map(r => r.st[k]).filter(v => v != null), won = sum(R.map(r => r.won)), lost = sum(R.map(r => r.lost));
  const back = R.filter(r => r.legs).flatMap(r => r.legs.filter(g => g.first !== r.side).map(g => (g.w === r.side ? 1 : 0)));
  return { n: R.length, won, lost, avg: mean(of('avg')), co: mean(of('coPct')), t180: sum(of('t180')), max: won + lost && of('t180').length ? sum(of('t180')) / (won + lost) : null, co100: sum(of('co100')), brk: back.length >= 10 ? mean(back) * 100 : null };
}

// ---------- the headline: each darter's style in a word or two, one against the other ----------
/** What a darter is like, by what he has done here, the most telling first: { k, w (weight), names, line }. */
export function traits(X, pid) {
  const R = road(X, pid), F = profile(X, pid), p = player(X, pid), f = X.woman(pid), out = [];
  const add = (k, w, names, line) => out.push({ k, w, names, line });
  const back = R.filter(r => r.back && r.back <= 25);
  if (back.length) {
    const c = back.map(r => `${r.back}%`);
    add('back', 62 + 14 * back.length + (25 - Math.min(...back.map(r => r.back))) / 2, ['Houdini', 'Kot z dziewięcioma życiami'],
      back.length > 1 ? `${back.length === 2 ? 'dwa' : back.length} powroty: z ${c.slice(0, -1).join(', ')} i ${c[c.length - 1]} szans` : `powrót z ${c[0]} szans w ${back[0].m.round}. rundzie`);
  }
  if (F.n >= 2 && !F.lost) add('clean', 66 + 6 * F.n, ['Walec', 'Czołg'], `${F.won}:0 w setach, bez straty`);
  const big = R.map(r => ({ r, seed: player(X, r.opp)?.seed })).filter(x => x.seed && x.seed <= 8 && !(p.seed && p.seed < x.seed)).sort((a, b) => a.seed - b.seed)[0];
  if (big) add('giant', 64 + (9 - big.seed) * 2, f ? ['Pogromczyni gigantów'] : ['Pogromca gigantów'], `#${big.seed} ${X.short(big.r.opp)} do domu, ${big.r.won}:${big.r.lost}`);
  if (F.n >= 2 && F.avg != null && F.avg >= 99.5) add('ton', 60 + (F.avg - 99.5) * 4, ['Metronom'], `średnia ${num(F.avg)} w całym turnieju`);
  if (F.n >= 2 && F.max != null && F.max >= 1.5) add('max', 56 + (F.max - 1.5) * 20, ['Maszyna do 180', 'Karabin maszynowy'], `${F.t180} ${pl(F.t180, 'maks', 'maksy', 'maksów')} w ${F.won + F.lost} setach`);
  if (F.n >= 2 && F.co != null && F.co >= 45) add('snipe', 56 + (F.co - 45), f ? ['Snajperka'] : ['Snajper'], `${num(F.co, 0)}% skuteczności na doublach`);
  if (F.brk != null && F.brk >= 52) add('thief', 54 + (F.brk - 52) / 2, f ? ['Włamywaczka'] : ['Włamywacz'], `łamie podanie w ${num(F.brk, 0)}% legów`);
  const tight = R.filter(r => r.won - r.lost === 1).length;
  if (tight >= 2) add('tight', 58 + 6 * tight, ['Nerwy ze stali'], `${tight} ${pl(tight, 'mecz', 'mecze', 'meczów')} na pełnym dystansie, komplet wygranych`);
  if (F.avg != null && F.n >= 2 && F.avg < 93) add('ugly', 60 + (93 - F.avg) * 2, f ? ['Cicha zabójczyni'] : ['Cichy zabójca'], `średnia tylko ${num(F.avg)}, a nadal w grze`);
  if (TITLES[pid]) add('champ', 57, TITLES[pid].length > 1 ? [`Mistrz razy ${TITLES[pid].length}`] : ['Mistrz świata'], `tytuł w ${TITLES[pid].join(', ')}`);
  add('seed', 20, p.seed ? (p.seed <= 8 ? ['Faworyt'] : [`Numer ${p.seed}`]) : f ? ['Czarna klacz'] : ['Czarny koń'], p.seed ? `rozstawienie #${p.seed}` : 'bez rozstawienia');
  return out.sort((a, b) => b.w - a.w);
}
/** "Houdini kontra walec": the two styles; never the same one twice, and another word for it in the next match. */
export function versus(X, m) {
  const T = [traits(X, m.p1), traits(X, m.p2)], pick = [T[0][0], T[1][0]];
  if (pick[0].k === pick[1].k) { const i = (T[0][1]?.w || 0) > (T[1][1]?.w || 0) ? 0 : 1; pick[i] = T[i][1] || T[i][0]; }
  return pick.map((t, i) => ({ k: t.k, name: t.names[m.id % t.names.length], line: t.line, pid: pidOf(m, i) }));
}

/** On paper: the numbers side by side, w = who is better (0, 1 or null), and how many each one wins. */
export function paper(X, m) {
  const F = [profile(X, m.p1), profile(X, m.p2)], rows = [];
  const add = (label, k, show, [lo, hi], low) => {
    const v = F.map(f => f[k]);
    if (v.some(x => x == null)) return;
    const s = v.map(show), w = s[0] === s[1] ? null : (v[0] > v[1]) !== !!low ? 0 : 1;
    rows.push({ label, s, w, bar: v.map(x => Math.max(.03, Math.min(1, (x - lo) / ((hi || Math.max(1, ...v)) - lo)))) });
  };
  add('średnia', 'avg', x => num(x), [80, 108]); add('180 na set', 'max', x => num(x), [0, 2.5]); add('checkouty', 'co', x => `${num(x, 0)}%`, [20, 65]);
  add('przełamania', 'brk', x => `${num(x, 0)}%`, [10, 80]); add('zamknięcia 100+', 'co100', x => num(x, 0), [0, 0]); add('stracone sety', 'lost', x => num(x, 0), [0, 0], true);
  return { rows, won: [0, 1].map(i => rows.filter(r => r.w === i).length) };
}

// ---------- the managers ----------
/** Points a player has brought since the round `r` (without anybody's armband). */
const since = (X, pid, r) => sum(road(X, pid).filter(x => x.m.round >= r).map(x => x.pts || 0));
/** Was the player already out when the round `r` began? */
const outBefore = (X, pid, r) => road(X, pid).some(x => x.won < x.lost && x.m.round < r);
const boughtAt = (X, id, pid) => [...(user(X, id)?.moves || [])].reverse().find(v => v.in === pid) || null;
/** "Żałoba po Białeckim": the locative of a Pole's surname. */
const after = (X, pid) => { const n = X.short(pid); return /[sc]ki$/.test(n) ? n + 'm' : n + 'u'; };
/** How far it is to the next place up the table; for the leader, how far behind the next one is. */
function ladder(X, u) {
  const by = [...X.S.standings].sort((a, b) => b.total - a.total), up = by.filter(x => x.total > u.total).pop(), next = by.find(x => x.id !== u.id);
  if (!up && next && next.total === u.total) return 'Remis na prowadzeniu.';
  return up ? `Do ${up.rank}. miejsca: ${num(up.total - u.total)} pkt.` : next ? `Przewaga nad resztą: ${num(u.total - next.total)} pkt.` : '';
}
/** One line about a manager and his darter in this match: how he got here, what it has been worth. */
export function why(X, m, side, o) {
  const pid = pidOf(m, side), opp = pidOf(m, 1 - side), u = user(X, o.id), buy = boughtAt(X, o.id, pid), got = u.byPlayer?.[pid] || 0;
  const band = o.role === 'c' ? 'Kapitan, punkty ×2. ' : o.role === 'v' ? 'Wicekapitan, punkty ×1,5. ' : '';
  let text;
  if (owners(m, 1 - side).some(x => x.id === o.id)) text = `${X.short(opp)} też w składzie.`;
  else if (buy) {
    // the points of the new one stand next to the line, so the swap is counted only when the one sold has scored since
    const pole = player(X, buy.out)?.country === 'POL', gone = outBefore(X, buy.out, buy.r), lost = since(X, buy.out, buy.r), more = since(X, pid, buy.r) - lost;
    text = `${X.short(buy.out)} → ${X.short(pid)} przed ${buy.r}. rundą. ${pole ? (gone ? `Żałoba po ${after(X, buy.out)} zakończona.` : 'Polak oddany bez żalu.') : lost && more ? `Zamiana warta ${signed(more)} pkt.` : ladder(X, u)}`;
  } else if (u.squad && !u.squad.picks.includes(pid)) text = 'Świeży transfer z tego okna.';   // my own, before the round starts
  else {
    const share = u.total > 0 ? Math.round((got / u.total) * 100) : 0, first = road(X, pid)[0], alone = first && owners(first.m, first.side).length === 1;
    text = `W składzie od 1. rundy${alone ? ', wtedy bez konkurencji' : ''}.${share >= 8 ? ` To ${share}% całego dorobku.` : ` ${ladder(X, u)}`}`;
  }
  return { id: o.id, role: o.role, got, text: (band + text).trim() };
}

/** Managers of the two camps who have already met on opposite sides: { a, b, wa, wb, last: the latest such match }, most meetings first. */
export function scores(X, m) {
  const both = new Set(owners(m, 0).map(o => o.id).filter(id => owners(m, 1).some(o => o.id === id))), camp = i => owners(m, i).map(o => o.id).filter(id => !both.has(id));
  const past = X.S.matches.filter(x => x.done && x.id !== m.id).sort((a, b) => Date.parse(a.planned || a.start) - Date.parse(b.planned || b.start) || a.id - b.id);
  return camp(0).flatMap(a => camp(1).map(b => {
    const out = { a, b, wa: 0, wb: 0, last: null };
    for (const x of past) {
      const w = x.s1 > x.s2 ? 0 : 1, W = owners(x, w).map(o => o.id), L = owners(x, 1 - w).map(o => o.id), clear = (p, q) => W.includes(p) && !L.includes(p) && L.includes(q) && !W.includes(q);
      if (clear(a, b)) { out.wa++; out.last = x; } else if (clear(b, a)) { out.wb++; out.last = x; }
    }
    return out;
  })).filter(x => x.last).sort((x, y) => (y.wa + y.wb) - (x.wa + x.wb) || Math.abs(y.wa - y.wb) - Math.abs(x.wa - x.wb));
}

/** The file of the case: up to `n` things true only of this match, the strongest first: { k, w, who: [manager ids], emoji, big, text }. */
export function evidence(X, m, n = 3) {
  const { S } = X, out = [], N = S.standings.length, camp = [0, 1].map(i => owners(m, i)), ids = camp.map(l => l.map(o => o.id));
  const both = ids[0].filter(id => ids[1].includes(id)), only = ids.map(l => l.filter(id => !both.includes(id))), mine = id => id === X.me;
  const add = (k, w, who, emoji, big, text) => out.push({ k, w, who, emoji, big, text });
  for (const id of both) add('both', 90, [id], '🎭', mine(id) ? 'Masz obu' : 'Ma obu', `${X.short(m.p1)} i ${X.short(m.p2)} w jednym składzie. Coś dziś na pewno ${mine(id) ? 'zyskasz' : 'zyska'} i coś na pewno ${mine(id) ? 'stracisz' : 'straci'}.`);
  const rank = r => S.standings.find(u => u.rank === r), r1 = rank(1), r2 = rank(2), last = [...S.standings].sort((a, b) => b.rank - a.rank)[0];
  const at = u => (u ? only.findIndex(l => l.includes(u.id)) : -1), gap = (a, b) => num(Math.abs(a.total - b.total));
  if (r1 && r2 && at(r1) >= 0 && at(r2) >= 0) {
    if (at(r1) === at(r2)) add('top2', 74, [r1.id, r2.id], '🤝', 'Lider i wicelider razem', `Między nimi ${gap(r1, r2)} pkt, a dziś kciuki za to samo nazwisko.`);
    else add('top', 86, [r1.id, r2.id], '👑', 'Lider kontra wicelider', `Między nimi ${gap(r1, r2)} pkt i ten jeden mecz.`);
  }
  if (r1 && last && last !== r1 && last !== r2 && at(r1) >= 0 && at(r1) === at(last)) add('lastlead', 60, [r1.id, last.id], '🛗', 'Penthouse i piwnica', `Lider i ostatni w tabeli w jednym obozie. Między nimi ${gap(r1, last)} pkt.`);
  for (const i of [0, 1]) {
    const pid = pidOf(m, i), opp = pidOf(m, 1 - i), first = road(X, pid)[0], had = first ? owners(first.m, first.side).length : null, now = ids[i].length;
    if (had === 0 && now >= 2) add('band', 80 + now, [], '📈', 'Nikt nie wierzył', `W 1. rundzie ${genOf(X, pid)} nie było w żadnym składzie ligi. Dziś: ${now} z ${N}.`);
    else if (had != null && now - had >= 2) add('band', 62, [], '📈', `Moda na ${acc(X, pid)}`, `W 1. rundzie ${had} ${pl(had, 'skład', 'składy', 'składów')}, dziś ${now} z ${N}.`);
    if (only[i].length === 1 && only[1 - i].length >= 3) add('alone', 78, only[i], '🐺', mine(only[i][0]) ? 'Sam na wszystkich' : 'Jeden na wszystkich', `Po drugiej stronie ${only[1 - i].length} managerów. Albo bohater, albo memy na czacie.`);
    for (const id of only[i]) {
      const u = user(X, id), got = u.byPlayer?.[pid] || 0, buy = boughtAt(X, id, pid), ex = (u.moves || []).find(v => v.out === opp), left = u.squad?.picks.includes(pid) ? u.squad.picks.filter(p => !player(X, p)?.out).length : 0;
      if (buy && player(X, buy.out)?.country === 'POL' && player(X, pid)?.country !== 'POL' && !outBefore(X, buy.out, buy.r)) add('pole', 92, [id], '🇵🇱', `Polak za ${acc(X, pid)}`, `${player(X, buy.out).name} sprzedany przed ${buy.r}. rundą, choć był jeszcze w grze. W zamian ${signed(since(X, pid, buy.r))} pkt.`);
      if (ex) add('ex', 72, [id], '💔', 'Kiedyś w jednym składzie', `${X.short(opp)} ${X.woman(opp) ? 'sprzedana' : 'sprzedany'} przed ${ex.r}. rundą. Dziś stoi po drugiej stronie.`);
      if (left >= 1 && left <= 3) add('left', 100 - left * 12, [id], '⏳', `W grze ${left} z ${u.squad.picks.length}`, `Po porażce ${genOf(X, pid)} ${['', 'nie zostaje już nikt', 'zostaje jeden', 'zostaje dwóch'][left]}.`);
      const share = u.total > 0 ? Math.round((got / u.total) * 100) : 0;
      if (share >= 12) add('share', 44 + Math.min(share, 28), [id], '💼', `${share}% dorobku`, `${num(got)} z ${num(u.total)} pkt to ${X.short(pid)}.`);
    }
  }
  if (camp.every(l => l.some(o => o.role === 'c'))) add('cap', 79, camp.map(l => l.find(o => o.role === 'c').id), '🎖️', 'Kapitan na kapitana', 'Punkty ×2 po obu stronach.');
  const t = only.map(l => sum(l.map(id => user(X, id)?.total || 0)));
  if (only.every(l => l.length) && Math.max(...t) > 0 && Math.min(...t) * 2 <= Math.max(...t)) {
    const u = t[0] < t[1] ? 0 : 1, name = player(X, pidOf(m, u)).name;
    add('goliath', 70, [], '🪨', `Dawid kontra Goliat${name.startsWith('Dawid ') ? '. Dosłownie' : ''}`, `Obóz ${genOf(X, pidOf(m, u))} ma razem ${num(t[u])} pkt, obóz ${genOf(X, pidOf(m, 1 - u))} ${num(t[1 - u])}.`);
  }
  // one card of a kind, and nobody twice while there is somebody else to talk about
  const pick = [], seen = new Set();
  for (const e of out.sort((a, b) => b.w - a.w)) if (!pick.some(p => p.k === e.k) && !(e.who.length === 1 && seen.has(e.who[0]))) { pick.push(e); e.who.forEach(id => seen.add(id)); }
  return pick.slice(0, n);
}

// ---------- the simulation (odds.js): the match itself and what it does to the league ----------
const NTH = { 2: 'drugi', 3: 'trzeci', 4: 'czwarty', 5: 'piąty', 6: 'szósty', 7: 'siódmy', 8: 'ósmy', 9: 'dziewiąty', 10: 'dziesiąty' };
/** The swing of a match (from runOdds) as the slide wants it: every score with its share, the likeliest, who is ahead. */
export function played(X, m, sw, need) {
  const n = sw.win[0] + sw.win[1], share = k => (sw.sets?.[k] || 0) / n, bars = [];
  for (let l = 0; l < need; l++) bars.push({ side: 0, score: `${need}:${l}`, p: share(`${need}:${l}`) });
  for (let l = need - 1; l >= 0; l--) bars.push({ side: 1, score: `${l}:${need}`, p: share(`${l}:${need}`) });
  const p = sw.win[0] / n, fav = p >= .5 ? 0 : 1, weak = Math.min(p, 1 - p), k = Math.round(1 / Math.max(weak, .001)), top = bars.reduce((a, b) => (b.p > a.p ? b : a));
  const text = weak >= .44 ? 'Czyli rzut monetą.' : `${X.short(pidOf(m, 1 - fav))} wygrywa ${NTH[k] ? `co ${NTH[k]} raz` : `raz na ${k}`}.`;
  return { n, bars, p, fav, top, text };
}
/** What a manager plays for in this match: the title, the podium or not being last, whichever is still open and moves the
 *  most: { id, goal, now, p: [chance when p1 wins, when p2 wins] }; the biggest swing first. */
export function stakes(X, m, odds) {
  const sw = odds.swings.find(s => s.id === m.id), N = X.S.standings.length;
  if (!sw?.place) return [];
  const goals = [['tytuł', 1], ['podium', 3], ['ucieczka z dna', N - 1]].filter(([, k], i) => i === 0 || k < N && k > 1).filter(([, k], i, l) => l.findIndex(x => x[1] === k) === i);
  return [...new Set([...owners(m, 0), ...owners(m, 1)].map(o => o.id))].filter(id => odds.users[id]).map(id => {
    const first = (l, k) => sum(l.slice(0, k)), all = goals.map(([goal, k]) => ({ id, goal, now: first(odds.users[id].place, k), p: sw.place[id].map(l => first(l, k)) }));
    // the title when there is a real chance of it, else the goal that is the least settled
    return all[0].now >= .08 ? all[0] : all.reduce((a, b) => (Math.abs(b.now - .5) < Math.abs(a.now - .5) ? b : a));
  }).sort((a, b) => Math.abs(b.p[0] - b.p[1]) * (b.goal === 'tytuł' ? 1.5 : 1) - Math.abs(a.p[0] - a.p[1]) * (a.goal === 'tytuł' ? 1.5 : 1));
}

/** The chance of a darter through a match as a small line, with a dot where it was the lowest. */
export function spark(own, color) {
  const W = 92, H = 34, x = i => (i * W) / (own.length - 1), y = p => 3 + (1 - p) * (H - 6), low = own.indexOf(Math.min(...own)), path = own.map((p, i) => `${x(i).toFixed(1)} ${y(p).toFixed(1)}`).join('L');
  return `<svg viewBox="-3 0 ${W + 6} ${H}" aria-hidden="true"><path d="M0 ${H / 2}H${W}" stroke="rgba(255,255,255,.18)" stroke-dasharray="2 3"/><path d="M${path}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>${own[low] < .4 ? `<circle cx="${x(low).toFixed(1)}" cy="${y(own[low]).toFixed(1)}" r="3" fill="#fff" stroke="#09090c" stroke-width="1.2"/>` : ''}</svg>`;
}
