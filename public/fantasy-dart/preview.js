// What the preview of a battle says: everything in it comes from this one match, its two darters and the managers behind
// them, so no two previews read the same. Pure functions giving numbers and plain text (the page escapes and draws them);
// index.html loads it when there is a battle to preview. Side 0 = p1, 1 = p2.
//
// `X` is what they all take: { S: the page's state, tapes: { matchId: { legs, line } }, story: storyOf from tape.js,
// short(pid): the surname, gen(name): its genitive, woman(pid), me: my id }. Managers are never given a gendered verb.

/** Nicknames of the darters who were still in on 29 December (Wikipedia, PDC); a second one is our league's own. */
export const NICK = {
  'luke-littler': 'The Nuke', 'luke-humphries': 'Cool Hand', 'michael-van-gerwen': 'Mighty Mike', 'ross-smith': 'Smudger', 'stephen-bunting': 'The Bullet',
  'martin-schindler': 'The Wall', 'gary-anderson': 'The Flying Scotsman', 'jermaine-wattimena': 'The Machine Gun', 'rob-cross': 'Voltage', 'ryan-joyce': 'Relentless',
  'andrew-gilding': 'Goldfinger', 'daryl-gurney': 'Superchin', 'dave-chisnall': 'Chizzy', 'beau-greaves': ['Beau ’n’ Arrow', 'Beata'], 'max-hopp': 'Maximiser', 'alan-soutar': 'Soots',
  'raymond-van-barneveld': 'Barney', 'cam-crabtree': 'Shazam', 'cor-dekker': 'The Sheriff', 'man-lok-leung': 'The Challenger',
};
/** PDC world titles. */
export const TITLES = { 'luke-littler': [2025, 2026], 'luke-humphries': [2024], 'michael-van-gerwen': [2014, 2017, 2019], 'gary-anderson': [2015, 2016], 'rob-cross': [2018], 'raymond-van-barneveld': [2007] };
/** The same thing is said another way in the next match: the wordings of a text take turns by the number of the match. */
export const turn = (m, list, k = 0) => list[(m.id + k) % list.length];
const COUNTRY = { ENG: 'Anglii', NED: 'Holandii', SCO: 'Szkocji', WAL: 'Walii', NIR: 'Irlandii Północnej', IRL: 'Irlandii', GER: 'Niemiec', BEL: 'Belgii', AUS: 'Australii', AUT: 'Austrii', POL: 'Polski' };
const STAGE_IN = { 4: '1/8 finału', 5: 'ćwierćfinale', 6: 'półfinale', 7: 'finale' };
/** One thing to know about a darter, for the corner: a world title, or a first in history. */
export function note(pid, round) {
  if (TITLES[pid]) return `mistrz świata ${TITLES[pid].join(', ')}`;
  if (pid === 'beau-greaves' && STAGE_IN[round]) return `pierwsza kobieta w\u00a0${STAGE_IN[round].replace(' ', '\u00a0')} MŚ`;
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
const pct = p => (p > 0 && p < .01 ? '<1%' : p < 1 && p > .99 ? '>99%' : `${Math.round(p * 100)}%`);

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
/** What a darter is like, by what he has done here, the most telling first: { k, w (weight), names (they take turns), line }. */
export function traits(X, pid) {
  const R = road(X, pid), F = profile(X, pid), p = player(X, pid), f = X.woman(pid), out = [];
  const add = (k, w, names, line) => out.push({ k, w, names, line });
  const back = R.filter(r => r.back && r.back <= 25);
  if (back.length) {
    const c = back.map(r => `${r.back}%`);
    add('back', 62 + 14 * back.length + (25 - Math.min(...back.map(r => r.back))) / 2, Math.min(...back.map(r => r.back)) <= 5 ? ['Cud nad tarczą', 'Nie do zabicia', 'Feniks'] : ['Feniks', 'Kot z 9 życiami', 'Houdini', 'Wańka-wstańka'],
      back.length > 1 ? `${back.length === 2 ? 'dwa' : back.length} powroty: z ${c.slice(0, -1).join(', ')} i ${c[c.length - 1]} szans` : `powrót z ${c[0]} szans w ${back[0].m.round}. rundzie`);
  }
  if (F.n >= 2 && !F.lost) add('clean', 66 + 6 * F.n, ['Taran', 'Czołg', 'Walec', 'Lodołamacz'], `${F.won}:0 w setach, bez straty`);
  const big = R.map(r => ({ r, seed: player(X, r.opp)?.seed })).filter(x => x.seed && x.seed <= 8 && !(p.seed && p.seed < x.seed)).sort((a, b) => a.seed - b.seed)[0];
  if (big) add('giant', 64 + (9 - big.seed) * 2, f ? ['Łowczyni głów', 'Postrach faworytów', 'Pogromczyni gigantów'] : ['Łowca głów', 'Postrach faworytów', 'Pogromca gigantów'], `#${big.seed} ${X.short(big.r.opp)} do domu, ${big.r.won}:${big.r.lost}`);
  if (F.n >= 2 && F.avg != null && F.avg >= 99.5) add('ton', 60 + (F.avg - 99.5) * 4, ['Szwajcarski zegarek', 'Tempomat', 'Metronom'], `średnia ${num(F.avg)} w całym turnieju`);
  if (F.n >= 2 && F.max != null && F.max >= 1.5) add('max', 56 + (F.max - 1.5) * 20, ['Karabin maszynowy', 'Fabryka maksów', 'Maszyna do 180', 'Młot pneumatyczny'], `${F.t180} ${pl(F.t180, 'maks', 'maksy', 'maksów')} w ${F.won + F.lost} setach`);
  if (F.n >= 2 && F.co != null && F.co >= 45) add('snipe', 56 + (F.co - 45), ['Skalpel', f ? 'Snajperka' : 'Snajper', 'Zimna krew'], `${num(F.co, 0)}% skuteczności na doublach`);
  if (F.brk != null && F.brk >= 52) add('thief', 54 + (F.brk - 52) / 2, ['Wytrych', f ? 'Włamywaczka' : 'Włamywacz', f ? 'Złodziejka podań' : 'Złodziej podań'], `łamie podanie w ${num(F.brk, 0)}% legów`);
  if (F.co100 >= 5) add('far', 56 + (F.co100 - 5) * 3, ['Długi dystans', f ? 'Egzekutorka' : 'Egzekutor'], `${F.co100} ${pl(F.co100, 'zamknięcie', 'zamknięcia', 'zamknięć')} od 100 w górę`);
  const tight = R.filter(r => r.won - r.lost === 1).length;
  if (tight >= 2) add('tight', 58 + 6 * tight, ['Nerwy ze stali', f ? 'Stalowa dama' : 'Saper'], `${tight} ${pl(tight, 'mecz', 'mecze', 'meczów')} na pełnym dystansie, komplet wygranych`);
  else if (F.lost >= 5) add('long', 57 + F.lost, ['Nadgodziny', 'Maraton'], `${F.won + F.lost} setów w ${F.n} meczach`);
  // the average going one way from match to match
  const A = R.map(r => r.st.avg).filter(a => a != null), step = A.slice(1).map((a, i) => a - A[i]), run = A.map(a => num(a, 0)).join(' → ');
  if (A.length >= 3 && step.every(d => d > 0) && A[A.length - 1] - A[0] >= 5) add('up', 60 + (A[A.length - 1] - A[0]) / 2, ['Lokomotywa', 'Rozpęd', 'Winda w górę'], `średnia rośnie: ${run}`);
  if (A.length >= 3 && step.every(d => d < 0) && A[0] - A[A.length - 1] >= 5) add('down', 60 + (A[0] - A[A.length - 1]) / 2, ['Na oparach', 'Hamulec ręczny'], `średnia spada: ${run}`);
  if (F.avg != null && F.n >= 2 && F.avg < 93) add('ugly', 60 + (93 - F.avg) * 2, [f ? 'Minimalistka' : 'Minimalista', f ? 'Cicha zabójczyni' : 'Cichy zabójca', 'Tryb oszczędny'], `średnia tylko ${num(F.avg)}, a nadal w grze`);
  const T = TITLES[pid];
  if (T) add('champ', 57, T.includes(2026) ? ['Obrona tytułu', 'Panujący mistrz'] : T.length > 1 ? ['Nazwisko z pucharu', `Mistrz razy ${T.length}`] : ['Nazwisko z pucharu', 'Mistrz świata'], `tytuł w ${T.join(', ')}`);
  add('seed', 20, p.seed ? (p.seed <= 8 ? ['Faworyt', `Numer ${p.seed}`] : [`Numer ${p.seed}`]) : [f ? 'Czarna klacz' : 'Czarny koń', 'Bez numeru'], p.seed ? `rozstawienie #${p.seed}` : 'bez rozstawienia');
  return out.sort((a, b) => b.w - a.w);
}
/** "Houdini kontra walec": the two styles; of nearly equal ones the matches take turns, and the two never get the same. */
export function versus(X, m) {
  const T = [traits(X, m.p1), traits(X, m.p2)], pick = T.map(l => turn(m, l.filter(t => t.w >= l[0].w - 5)));
  if (pick[0].k === pick[1].k) {
    const rest = T.map((l, i) => l.find(t => t.k !== pick[i].k)), i = (rest[0]?.w || 0) > (rest[1]?.w || 0) ? 0 : 1;
    pick[i] = rest[i] || pick[i];
  }
  return pick.map((t, i) => ({ k: t.k, name: turn(m, t.names, i && t.k === pick[0].k ? 1 : 0), line: t.line, pid: pidOf(m, i) }));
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
const BETTER = { 'średnia': 'ma wyższą średnią', '180 na set': 'częściej rzuca 180', 'checkouty': 'pewniej kończy na doublach', 'przełamania': 'częściej łamie podanie', 'zamknięcia 100+': 'ma więcej zamknięć od 100 w górę', 'stracone sety': 'ma mniej straconych setów' };
/** What the numbers of `paper` come to: { kick, to: "dla Crossa", text }: who has what, where they are close and where far apart. */
export function paperSay(X, m, { rows, won }) {
  const w = won[0] === won[1] ? null : won[0] > won[1] ? 0 : 1, n = X.short, played = [0, 1].map(i => road(X, pidOf(m, i)).length);
  const far = r => { const [a, b] = r.bar; return Math.abs(a - b) / Math.max(a, b); }, by = [...rows].sort((a, b) => far(a) - far(b)), near = by[0], wide = by[by.length - 1], vs = r => `${r.label}, ${r.s[0]} do ${r.s[1]}`;
  const facts = [];
  if (w != null && won[1 - w] === 1) { const r = rows.find(x => x.w === 1 - w); facts.push(turn(m, [`Jedyny punkt ${genOf(X, pidOf(m, 1 - w))}: ${r.label}.`, `${n(pidOf(m, 1 - w))} ${BETTER[r.label]}. I to tyle.`])); }
  if (w != null && !won[1 - w]) facts.push(`Ani jednej liczby dla ${genOf(X, pidOf(m, 1 - w))}.`);
  if (w == null) facts.push('Papier nie wskazuje nikogo.');
  const more = [near.s[0] === near.s[1] ? `Co do joty tyle samo: ${near.label}.` : `Najbliżej: ${vs(near)}.`, `Największa różnica: ${vs(wide)}.`];
  if (w != null && won[1 - w] > 1) facts.push(turn(m, rows.filter(r => r.w === 1 - w).map(r => `Za to ${n(pidOf(m, 1 - w))} ${BETTER[r.label]}.`)));
  return { kick: turn(m, ['Na papierze', 'W liczbach', played[0] === played[1] ? `Po ${played[0]} ${played[0] === 1 ? 'meczu' : 'meczach'} turnieju` : 'Dotychczasowe mecze']), to: w == null ? 'czyli remis' : `dla ${genOf(X, pidOf(m, w))}`, text: [facts[0], turn(m, more, 1)].filter(Boolean).join(' ') };
}

/** The way both came here, told by one number each: of those that set these two apart, the most striking, or in turns.
 *  → { k, label, v: [text, text], note: [[text, strong], …], R: the two roads } or null before anybody has played. */
export function way(X, m) {
  const R = [m.p1, m.p2].map(pid => road(X, pid)), out = [];
  if (R.some(l => !l.length)) return null;
  const where = r => `${r.m.round}.\u00a0runda, ${X.short(r.opp)}`, end = r => `Skończyło się ${r.won}:${r.lost}.`, most = (l, f) => l.reduce((a, r) => (f(r) > f(a) ? r : a));
  const add = (k, w, label, v, note) => out.push({ k, w, label, v, note, R });
  const L = R.map(l => l.filter(r => r.own));
  if (L.every(l => l.length)) {
    const low = L.map(l => { const r = most(l, x => -Math.min(...x.own)); return { r, v: Math.min(...r.own) }; });
    if (Math.abs(low[0].v - low[1].v) >= .12) add('low', Math.min(low[0].v, low[1].v) <= .15 ? 90 : 62, 'Najgorszy moment', low.map(x => pct(x.v)), low.map(x => [`szans na wygraną, ${where(x.r)}`, end(x.r)]));
  }
  if (L.every((l, i) => l.length === R[i].length)) {   // sums need every match of the way
    const all = L.map(l => l.flatMap(r => r.own)), under = all.map(l => l.filter(p => p < .5).length / l.length), minus = r => r.own.filter(p => p < .5).length;
    if (Math.abs(under[0] - under[1]) >= .15) add('under', 66, 'Droga pod kreską', under.map(pct), L.map((l, i) => (under[i] ? ['z szansami poniżej 50%', `Najdłużej: ${X.short(most(l, minus).opp)}.`] : ['z szansami poniżej 50%', 'Ani jednej wizyty.'])));
    const run = L.map(l => l.reduce((a, r) => a * r.own[0], 1));
    if (Math.max(...run) >= 2 * Math.min(...run)) add('run', 68, 'Szansa na taką serię', run.map(pct), L.map(l => { const r = most(l, x => -x.own[0]); return [`${l.length} ${pl(l.length, 'wygrana', 'wygrane', 'wygranych')} z rzędu`, `Najtrudniej: ${X.short(r.opp)}, ${pct(r.own[0])}.`]; }));
    const legs = L.map(l => sum(l.map(r => r.legs?.length || 0)));
    if (Math.min(...legs) && Math.max(...legs) >= 1.25 * Math.min(...legs)) add('legs', 62, 'Legi po drodze', legs.map(String), L.map(l => { const r = most(l, x => x.legs.length); return [`w ${l.length} ${l.length === 1 ? 'meczu' : 'meczach'}`, `Najdłużej: ${X.short(r.opp)}, ${r.legs.length}.`]; }));
  }
  const top = R.map(l => l.filter(r => r.st.avg != null)).map(l => (l.length ? most(l, r => r.st.avg) : null));
  if (top.every(Boolean) && Math.abs(top[0].st.avg - top[1].st.avg) >= 2.5) add('best', 62, 'Najlepsza średnia', top.map(r => num(r.st.avg)), top.map(r => [where(r), end(r)]));
  add('sets', 10, 'Sety po drodze', R.map(l => `${sum(l.map(r => r.won))}:${sum(l.map(r => r.lost))}`), R.map(l => { const r = most(l, x => x.lost - x.won); return sum(l.map(x => x.lost)) ? [`w ${l.length} ${l.length === 1 ? 'meczu' : 'meczach'}`, `Najciaśniej: ${X.short(r.opp)}, ${r.won}:${r.lost}.`] : [`w ${l.length} ${l.length === 1 ? 'meczu' : 'meczach'}`, 'Bez straty seta.']; }));
  const W = Math.max(...out.map(x => x.w));
  return turn(m, out.filter(x => x.w >= W - 8));
}

// ---------- the managers ----------
/** Points a player has brought since the round `r` (without anybody's armband). */
const since = (X, pid, r) => sum(road(X, pid).filter(x => x.m.round >= r).map(x => x.pts || 0));
/** Was the player already out when the round `r` began? */
const outBefore = (X, pid, r) => road(X, pid).some(x => x.won < x.lost && x.m.round < r);
const boughtAt = (X, id, pid) => [...(user(X, id)?.moves || [])].reverse().find(v => v.in === pid) || null;
/** "Żałoba po Białeckim": the locative of a Pole's surname. */
const after = (X, pid) => { const n = X.short(pid); return /[sc]ki$/.test(n) ? n + 'm' : n + 'u'; };
/** How far it is to the next place up the table; for the leader, how far behind the next one is. `k` changes the wording. */
function ladder(X, u, k = 0) {
  const by = [...X.S.standings].sort((a, b) => b.total - a.total), up = by.filter(x => x.total > u.total).pop(), next = by.find(x => x.id !== u.id);
  if (!up && next && next.total === u.total) return 'Remis na prowadzeniu.';
  return up ? [`Do ${up.rank}. miejsca: ${num(up.total - u.total)} pkt.`, `Do odrobienia: ${num(up.total - u.total)} pkt, miejsce ${up.rank}.`][k % 2] : next ? [`Przewaga nad resztą: ${num(u.total - next.total)} pkt.`, `Nad drugim miejscem: ${num(u.total - next.total)} pkt.`][k % 2] : '';
}
const NTH = { 2: 'drugi', 3: 'trzeci', 4: 'czwarty', 5: 'piąty', 6: 'szósty', 7: 'siódmy', 8: 'ósmy', 9: 'dziewiąty', 10: 'dziesiąty' };
/** One line about a manager and his darter in this match: how he got here, what it has been worth. The managers of a camp
 *  stand one under another, so each gets another wording. */
export function why(X, m, side, o) {
  const pid = pidOf(m, side), opp = pidOf(m, 1 - side), u = user(X, o.id), buy = boughtAt(X, o.id, pid), got = u.byPlayer?.[pid] || 0, k = m.id + Math.max(0, owners(m, side).findIndex(x => x.id === o.id));
  const band = o.role === 'c' ? 'Kapitan, punkty ×2. ' : o.role === 'v' ? 'Wicekapitan, punkty ×1,5. ' : '', say = (list, j = 0) => list[(k + j) % list.length];
  let text;
  if (owners(m, 1 - side).some(x => x.id === o.id)) text = say([`${X.short(opp)} też w składzie.`, `Drugi zakład: ${X.short(opp)}.`]);
  else if (buy) {
    // the points of the new one stand next to the line, so the swap is counted only when the one sold has scored since
    const P = player(X, buy.out), pole = P?.country === 'POL', gone = outBefore(X, buy.out, buy.r), lost = since(X, buy.out, buy.r), more = since(X, pid, buy.r) - lost, s = X.short(buy.out);
    const how = say([`${s} → ${X.short(pid)} przed ${buy.r}. rundą.`, `Od ${buy.r}. rundy, za ${acc(X, buy.out)}.`, `Okno przed ${buy.r}. rundą, z kadry wypada ${s}.`]);
    text = `${how} ${pole ? (gone ? say([`Żałoba po ${after(X, buy.out)} zakończona.`, `${s} już po turnieju.`]) : say(['Polak oddany bez żalu.', 'Flaga zwinięta przed czasem.'], 1)) : lost && more ? `Zamiana warta ${signed(more)} pkt.` : ladder(X, u, k)}`;
  } else if (u.squad && !u.squad.picks.includes(pid)) text = 'Świeży transfer z tego okna.';   // my own, before the round starts
  else {
    const share = u.total > 0 ? Math.round((got / u.total) * 100) : 0, first = road(X, pid)[0], alone = first && owners(first.m, first.side).length === 1, nth = NTH[Math.round(100 / Math.max(share, 1))];
    text = `${say(['W składzie od 1. rundy', 'Ten sam wybór od 1. rundy', 'Od początku turnieju'])}${alone ? ', wtedy bez konkurencji' : ''}.${share >= 8 ? ` ${say([`To ${share}% całego dorobku.`, nth ? `Stąd mniej więcej co ${nth} punkt.` : `To ${share}% całego dorobku.`])}` : ` ${ladder(X, u, k)}`}`;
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

/** The words for old scores: { head, notes } from the rows as they are shown (a stands behind p1, b behind p2). */
export function scoresSay(X, m, rows) {
  const tot = x => x.wa + x.wb, f = rows[0], hi = Math.max(f.wa, f.wb), lo = Math.min(f.wa, f.wb), side = x => (x.wa < x.wb ? 0 : 1);   // side = the one behind
  const head = hi === lo ? turn(m, [`${hi}:${lo}, dziś ktoś odskoczy`, 'Remis do rozstrzygnięcia']) : !lo && hi >= 2 ? turn(m, [`${hi}:0. Pora na rewanż`, 'Dług do spłacenia', 'Seria do przerwania']) : turn(m, ['Stare rachunki', `Starcie numer ${tot(f) + 1}`, 'Znów po dwóch stronach']);
  const notes = rows.map((x, j) => {
    const g = genOf(X, pidOf(m, side(x)));
    return x.wa === x.wb ? turn(m, ['Dziś ktoś wyjdzie na prowadzenie.', 'Dotąd po równo.'], j) : Math.abs(x.wa - x.wb) === 1 ? turn(m, [`Wygrana ${g} wyrównuje.`, `Do remisu brakuje wygranej ${g}.`], j) : !Math.min(x.wa, x.wb) ? turn(m, ['Pora na rewanż.', 'Ani razu w drugą stronę.'], j) : '';
  });
  return { head, notes };
}

/** The file of the case: up to `n` things true only of this match, the strongest first:
 *  { k, w, who: [manager ids], side: whose camp it is about (0, 1 or null), big, text }. */
export function evidence(X, m, n = 3) {
  const { S } = X, out = [], N = S.standings.length, camp = [0, 1].map(i => owners(m, i)), ids = camp.map(l => l.map(o => o.id));
  const both = ids[0].filter(id => ids[1].includes(id)), only = ids.map(l => l.filter(id => !both.includes(id))), mine = id => id === X.me, t = (...l) => turn(m, l);
  const add = (k, w, who, side, big, text) => out.push({ k, w, who, side, big, text });
  for (const id of both) add('both', 90, [id], null, t(mine(id) ? 'Masz obu' : 'Ma obu', 'Szpagat', 'Kciuki na dwie strony'), t(`${X.short(m.p1)} i ${X.short(m.p2)} w jednym składzie. Coś dziś na pewno ${mine(id) ? 'zyskasz' : 'zyska'} i coś na pewno ${mine(id) ? 'stracisz' : 'straci'}.`, `W składzie i ${X.short(m.p1)}, i ${X.short(m.p2)}. Jedno z tych nazwisk dziś kończy turniej.`));
  const rank = r => S.standings.find(u => u.rank === r), r1 = rank(1), r2 = rank(2), last = [...S.standings].sort((a, b) => b.rank - a.rank)[0];
  const at = u => (u ? only.findIndex(l => l.includes(u.id)) : -1), gap = (a, b) => num(Math.abs(a.total - b.total));
  if (r1 && r2 && at(r1) >= 0 && at(r2) >= 0) {
    if (at(r1) === at(r2)) add('top2', 74, [r1.id, r2.id], at(r1), t('Lider i wicelider razem', 'Szczyt tabeli po jednej stronie', 'Rywale w jednym obozie'), t(`Między nimi ${gap(r1, r2)} pkt, a dziś kciuki za to samo nazwisko.`, `Różnica w tabeli: ${gap(r1, r2)} pkt. Dziś punkty z tego samego nazwiska.`));
    else add('top', 86, [r1.id, r2.id], null, t('Lider kontra wicelider', 'Mecz o fotel lidera', 'Pierwsze miejsce na szali'), t(`Między nimi ${gap(r1, r2)} pkt i ten jeden mecz.`, `Różnica w tabeli: ${gap(r1, r2)} pkt.`));
  }
  if (r1 && last && last !== r1 && last !== r2 && at(r1) >= 0 && at(r1) === at(last)) add('lastlead', 60, [r1.id, last.id], at(r1), t('Penthouse i piwnica', 'Pierwszy i ostatni razem'), `Lider i ostatni w tabeli w jednym obozie. Między nimi ${gap(r1, last)} pkt.`);
  // neighbours in the table on opposite sides, near enough to change places soon
  const near = S.standings.filter(u => u.rank > 1).map(u => ({ u, up: rank(u.rank - 1) })).filter(x => x.up && x.up !== r1 && at(x.u) >= 0 && at(x.up) >= 0 && at(x.u) !== at(x.up) && x.up.total - x.u.total <= 25).sort((a, b) => a.up.total - a.u.total - (b.up.total - b.u.total))[0];
  if (near) add('near', 76, [near.up.id, near.u.id], null, t(`${near.up.rank}. kontra ${near.u.rank}. miejsce`, 'Sąsiedzi z tabeli', 'O jedno miejsce'), t(`Różnica w tabeli: ${gap(near.up, near.u)} pkt. Dziś po dwóch stronach tarczy.`, `Wystarczy ${gap(near.up, near.u)} pkt, żeby zamienić miejsca.`));
  for (const i of [0, 1]) {
    const pid = pidOf(m, i), opp = pidOf(m, 1 - i), first = road(X, pid)[0], had = first ? owners(first.m, first.side).length : null, now = ids[i].length, G = genOf(X, pid);
    if (had === 0 && now >= 2) add('band', 80 + now, [], i, t('Nikt nie wierzył', `Od zera do ${now}`, 'Odkrycie turnieju'), t(`W 1. rundzie ${G} nie było w żadnym składzie ligi. Dziś: ${now} z ${N}.`, `${X.short(pid)} w 1. rundzie: 0 składów. Dziś: ${now} z ${N}.`));
    else if (had != null && now - had >= 2) add('band', 62, [], i, t(`Moda na ${acc(X, pid)}`, 'Robi się tłoczno'), `W 1. rundzie ${had} ${pl(had, 'skład', 'składy', 'składów')}, dziś ${now} z ${N}.`);
    if (only[i].length === 1 && only[1 - i].length >= 3) add('alone', 78, only[i], i, mine(only[i][0]) ? t('Sam na wszystkich', 'Kontra reszcie', 'Osobny okop') : t('Jeden na wszystkich', 'Kontra reszcie', 'Samotny okop'), t(`Po drugiej stronie: ${only[1 - i].length} ${pl(only[1 - i].length, 'manager', 'managerów', 'managerów')}. Punkty ${G} idą tylko tutaj.`, `Jedyny skład z tej strony, naprzeciw ${only[1 - i].length} innych.`));
    for (const id of only[i]) {
      const u = user(X, id), got = u.byPlayer?.[pid] || 0, buy = boughtAt(X, id, pid), ex = (u.moves || []).find(v => v.out === opp), left = u.squad?.picks.includes(pid) ? u.squad.picks.filter(p => !player(X, p)?.out).length : 0;
      if (buy && player(X, buy.out)?.country === 'POL' && player(X, pid)?.country !== 'POL' && !outBefore(X, buy.out, buy.r)) add('pole', 92, [id], i, t(`Polak za ${acc(X, pid)}`, 'Transfer bez hymnu', 'Orzeł na sprzedaż'), t(`${player(X, buy.out).name} sprzedany przed ${buy.r}. rundą, choć był jeszcze w grze. W zamian ${signed(since(X, pid, buy.r))} pkt.`, `Przed ${buy.r}. rundą z kadry wypada ${player(X, buy.out).name}, wtedy jeszcze w grze. Od tamtej pory ${X.short(pid)} ma ${signed(since(X, pid, buy.r))} pkt.`));
      else if (buy && buy.r === m.round) add('fresh', 58, [id], i, t('Świeża farba', 'Debiut w składzie', 'Nowe barwy'), `${X.short(pid)} za ${acc(X, buy.out)}, prosto z ostatniego okna. To pierwszy mecz po zmianie.`);
      if (ex) add('ex', 72, [id], i, t('Kiedyś w jednym składzie', 'Po rozstaniu', 'Stara znajomość'), t(`${X.short(opp)} ${X.woman(opp) ? 'sprzedana' : 'sprzedany'} przed ${ex.r}. rundą. Dziś stoi po drugiej stronie.`, `${X.short(opp)} w tym składzie do ${ex.r - 1}. rundy, dziś po drugiej stronie tarczy.`));
      if (left >= 1 && left <= 3) add('left', 100 - left * 12, [id], i, t(`W grze ${left} z ${u.squad.picks.length}`, left === 1 ? 'Ostatnia deska' : 'Krótka ławka', `Zostało ${left}`), `Po porażce ${G} ${['', 'nie zostaje już nikt', 'zostaje jeden', 'zostaje dwóch'][left]}.`);
      if (last && id === last.id && last !== r2) { const up = rank(last.rank - 1); if (up) add('bottom', 48, [id], i, t('Z dna w górę', 'Ostatnie miejsce gra dziś'), `Do ${up.rank}. miejsca: ${gap(up, last)} pkt.`); }
      const share = u.total > 0 ? Math.round((got / u.total) * 100) : 0, nth = NTH[Math.round(100 / Math.max(share, 1))];
      if (share >= 12) add('share', 44 + Math.min(share, 28), [id], i, t(`${share}% dorobku`, 'Żyła złota', nth && share < 45 ? `Co ${nth} punkt` : `${share}% dorobku`), t(`${num(got)} z ${num(u.total)} pkt to ${X.short(pid)}.`, `${X.short(pid)}: ${num(got)} pkt z ${num(u.total)}.`));
    }
  }
  if (camp.every(l => l.some(o => o.role === 'c'))) add('cap', 79, camp.map(l => l.find(o => o.role === 'c').id), null, t('Kapitan na kapitana', 'Dwie opaski, jeden mecz'), t('Punkty ×2 po obu stronach.', 'Podwójne punkty i tu, i tu.'));
  const c = [0, 1].map(i => player(X, pidOf(m, i)).country);
  if (c[0] === c[1] && COUNTRY[c[0]]) add('derby', 46, [], null, t(`Derby ${COUNTRY[c[0]]}`, 'Sami swoi'), STAGE_IN[m.round + 1] ? `Kto by nie wygrał, w ${STAGE_IN[m.round + 1]} będzie ktoś z ${COUNTRY[c[0]]}.` : `Obie strony tarczy z ${COUNTRY[c[0]]}.`);
  const w = only.map(l => sum(l.map(id => user(X, id)?.total || 0)));
  if (only.every(l => l.length) && Math.max(...w) > 0 && Math.min(...w) * 2 <= Math.max(...w)) {
    const u = w[0] < w[1] ? 0 : 1, literal = player(X, pidOf(m, u)).name.startsWith('Dawid ');
    add('goliath', 70, [], u, literal ? 'Dawid kontra Goliat. Dosłownie' : t('Dawid kontra Goliat', 'Waga lekka i ciężka'), `Obóz ${genOf(X, pidOf(m, u))} ma razem ${num(w[u])} pkt, obóz ${genOf(X, pidOf(m, 1 - u))} ${num(w[1 - u])}.`);
  }
  // one card of a kind, and nobody twice while there is somebody else to talk about
  const pick = [], seen = new Set();
  for (const e of out.sort((a, b) => b.w - a.w)) if (!pick.some(p => p.k === e.k) && !(e.who.length === 1 && seen.has(e.who[0]))) { pick.push(e); e.who.forEach(id => seen.add(id)); }
  return pick.slice(0, n);
}

// ---------- the simulation (odds.js): the match itself and what it does to the league ----------
/** The swing of a match (from runOdds) as the slide wants it: every score with its share, the likeliest, who is ahead. */
export function played(X, m, sw, need) {
  const n = sw.win[0] + sw.win[1], share = k => (sw.sets?.[k] || 0) / n, bars = [];
  for (let l = 0; l < need; l++) bars.push({ side: 0, score: `${need}:${l}`, p: share(`${need}:${l}`) });
  for (let l = need - 1; l >= 0; l--) bars.push({ side: 1, score: `${l}:${need}`, p: share(`${l}:${need}`) });
  const p = sw.win[0] / n, fav = p >= .5 ? 0 : 1, weak = Math.min(p, 1 - p), k = Math.round(1 / Math.max(weak, .001)), top = bars.reduce((a, b) => (b.p > a.p ? b : a));
  // the headline by how even it is, and under it who wins how often with what else stands out in the scores
  const F = X.short(pidOf(m, fav)), U = X.short(pidOf(m, 1 - fav)), wins = num(sw.win[fav], 0), G = genOf(X, pidOf(m, fav));
  const full = share(`${need}:${need - 1}`) + share(`${need - 1}:${need}`), zero = share(`${need}:0`) + share(`0:${need}`);
  const head = weak >= .44 ? turn(m, [['Rzut monetą,', 'powtórzony', `${num(n, 0)} razy`], ['Nawet po', `${num(n, 0)} meczach`, 'nie wiadomo']])
    : weak <= .2 ? turn(m, [['Ten mecz', 'już się odbył', `${num(n, 0)} razy`], [`${num(n, 0)} prób`, `i ${wins} razy`, F]])
      : turn(m, [['Ten mecz', 'już się odbył', `${num(n, 0)} razy`], [`${num(n, 0)} wieczorów,`, `${wins} dla`, G], ['Rozegrane', `${num(n, 0)} razy`, 'na sucho']]);
  const text = [weak >= .44 ? `${F} ${wins}, ${U} ${num(sw.win[1 - fav], 0)}.` : `${U} wygrywa ${NTH[k] ? `co ${NTH[k]} raz` : `raz na ${k}`}.`,
    full >= .2 ? turn(m, [`Decydujący set w ${pct(full)} meczów.`, `Pełny dystans: ${pct(full)}.`]) : zero >= .15 ? turn(m, [`Do zera kończy się ${pct(zero)}.`, `Bez straty seta: ${pct(zero)}.`]) : `Najczęściej ${top.score}.`].join(' ');
  return { n, bars, p, fav, top, head, text };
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

const GOAL = { 'tytuł': 'na tytuł ligi', podium: 'na podium ligi', 'ucieczka z dna': 'na ucieczkę z ostatniego miejsca' };
/** The words for the stakes: the reader's own when the match moves them by 8 points or more, else the biggest swing. Said as
 *  "4% or 28%", or in every other match as "8 times". → { x, kick, big: [text, text | null], a, b }: the sentence is a + name + b. */
export function stakesSay(X, m, L) {
  const my = L.find(s => s.id === X.me), x = my && Math.abs(my.p[0] - my.p[1]) >= .08 ? my : L[0], w = x.p[0] >= x.p[1] ? 0 : 1, g = i => genOf(X, pidOf(m, i)), has = x.id === X.me ? 'masz' : 'ma';
  const times = x.p[1 - w] >= .01 ? x.p[w] / x.p[1 - w] : 0, kick = turn(m, ['Stawka', 'Komu na rękę', 'Co to zmieni w lidze']);
  if (times >= 2.5 && m.id % 2) return { x, w, kick, big: [`${num(times, times < 4 ? 1 : 0)}×`, null], a: `Tyle razy większe szanse ${GOAL[x.goal]} ${has} `, b: `, jeśli wygra ${X.short(pidOf(m, w))}: ${pct(x.p[w])} zamiast ${pct(x.p[1 - w])}.` };
  return { x, w, kick, big: x.p.map(pct), a: `Tyle szans ${GOAL[x.goal]} ${has} `, b: `: po wygranej ${g(0)} i po wygranej ${g(1)}.` };
}

/** The chances of a darter through all his matches as one line over the whole width, in a box of 1000 × 1000 that the page
 *  stretches: { d, area, w: the share of the width of every match, dots: the lows he came back from { x, y, p } }, all in %. */
export function wayLine(R) {
  const L = R.filter(r => r.own?.length > 1), n = sum(L.map(r => r.own.length)), dots = [];
  let at = 0, d = '', area = '';
  const w = L.map(r => {
    const W = (1000 * r.own.length) / n, x = i => at + (i * W) / (r.own.length - 1), pts = r.own.map((p, i) => `${x(i).toFixed(1)} ${((1 - p) * 1000).toFixed(1)}`).join('L');
    d += `M${pts}`; area += `M${at.toFixed(1)} 1000L${pts}L${(at + W).toFixed(1)} 1000Z`;
    if (r.back) { const p = Math.min(...r.own), i = r.own.indexOf(p); dots.push({ x: x(i) / 10, y: (1 - p) * 100, p: `${r.back}%` }); }
    at += W;
    return W / 10;
  });
  return { d, area, w, dots, L };
}
