// The chances of the league: plays the rest of the tournament many times and counts who ends where. Runs in a module
// worker (see the end of the file), so the page stays smooth; the functions are exported for the tests.
//
// Everybody must see the same numbers, so the input is only what the whole league sees (squads used so far, never a
// pending transfer of one's own) and the random numbers start from a seed made of that input.

/** What the simulation needs, taken from the page's state. `now` is the server's time (ms). */
export function oddsInput(S, now) {
  // the windows open before rounds 2, 3 and 5 (transfers for the round `r`); only those whose round has not started
  const start = r => Date.parse(S.roundStart[r]);
  return {
    players: S.players.map(p => ({ id: p.id, cat: p.cat, seed: p.seed || 0 })),
    matches: S.matches.map(m => ({
      id: m.id, round: m.round, p1: m.p1, p2: m.p2, done: !!m.done, s1: m.s1, s2: m.s2,
      st: m.done ? ['p1', 'p2'].map(k => ({ avg: m.stats?.[k]?.avg ?? null, t180: m.stats?.[k]?.t180 ?? null })) : null,
    })),
    rounds: Object.fromEntries(Object.entries(S.rounds).map(([r, x]) => [r, { need: (x.bestOf + 1) / 2, n: x.n }])),
    windows: [2, 3, 5].filter(r => now < start(r)),
    points: S.points, champPoints: S.champPoints,
    users: S.standings.filter(u => u.hasSquad && u.squad).map(u => ({
      id: u.id, base: u.total - (u.champBonus || 0), picks: u.squad.picks, c: u.squad.captain, v: u.squad.vice, champ: u.champ || null,
      // whoever has let every window so far pass is taken to go on with the same squad
      trades: now < start(2) || (u.moves || []).length > 0,
    })).sort((a, b) => a.id - b.id),
  };
}

/** A short number that changes with anything the result depends on. */
export function hashOf(input) {
  let h = 2166136261;
  for (const ch of JSON.stringify(input)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
}
const rng = seed => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** How strong a player is, as a three-dart average, and his 180s per set: the seeding, corrected by his matches here. */
export function strengths(input) {
  const seen = {};
  for (const m of input.matches) if (m.done) [m.p1, m.p2].forEach((p, i) => (seen[p] ||= []).push({ ...m.st[i], sets: m.s1 + m.s2 }));
  return Object.fromEntries(input.players.map(p => {
    const prior = p.seed ? 100.5 - 2 * Math.log2(p.seed) : 88.5;
    const avg = (seen[p.id] || []).filter(x => x.avg != null), max = (seen[p.id] || []).filter(x => x.t180 != null);
    return [p.id, {
      avg: (prior * 3 + avg.reduce((t, x) => t + x.avg, 0)) / (3 + avg.length),
      t180: (2 * 1.1 + max.reduce((t, x) => t + x.t180 / x.sets, 0)) / (2 + max.length),
    }];
  }));
}

/** The dice of one run of simulations: a normal and a Poisson number, a match, and what a player scores in it. */
function dice(rand, st, pt) {
  let spare = null;
  const gauss = sd => {
    if (spare != null) { const x = spare; spare = null; return x * sd; }
    const r = Math.sqrt(-2 * Math.log(1 - rand())), a = 2 * Math.PI * rand();
    spare = r * Math.sin(a); return r * Math.cos(a) * sd;
  };
  const poisson = l => { const e = Math.exp(-l); let k = 0, q = rand(); while (q > e) { k++; q *= rand(); } return k; };
  const play = (fa, fb, need) => {
    const day = gauss(3.2), set = 1 / (1 + Math.exp(-0.17 * (fa - fb + day)));
    let x = 0, y = 0;
    while (x < need && y < need) { if (rand() < set) x++; else y++; }
    return { x, y, day };
  };
  // how often a match brings the points of a statistic: measured on the first 80 matches of the tournament
  const score = (p, form, won, lost, day) => {
    const co = rand();
    return (won > lost ? pt.win : 0) + won * pt.setWon + lost * pt.setLost + poisson(st[p].t180 * (won + lost)) * pt.t180 + poisson(0.2 * (won + lost)) * pt.co100
      + (form + gauss(4.2) + day * 0.6 > 99.9 ? pt.avg : 0) + (co < 0.32 ? pt.coPctLow : co > 0.98 ? pt.coPctHigh : 0);
  };
  return { gauss, play, score };
}

/** The expected points (without the armband) of every player still in, together in the given rounds: { playerId: points }. */
export function runForecast(input, only, n = 4000) {
  const st = strengths(input), { gauss, play, score } = dice(rng(hashOf(input)), st, input.points);
  const byId = Object.fromEntries(input.matches.map(m => [m.id, m])), sum = {};
  const rounds = Object.keys(input.rounds).map(Number).sort((a, b) => a - b).filter(r => r <= Math.max(...only));
  for (let run = 0; run < n; run++) {
    const form = {}, W = {};
    for (const p of input.players) form[p.id] = st[p.id].avg + gauss(1.8);
    for (const r of rounds) for (let k = 0; k < input.rounds[r].n; k++) {
      const id = r * 100 + k + 1, m = byId[id];
      if (m.done) { W[id] = m.s1 > m.s2 ? m.p1 : m.p2; continue; }
      const a = m.p1 || W[(r - 1) * 100 + 2 * k + 1], b = m.p2 || W[(r - 1) * 100 + 2 * k + 2];
      const { x, y, day } = play(form[a], form[b], input.rounds[r].need);
      W[id] = x > y ? a : b;
      if (only.includes(r)) { sum[a] = (sum[a] || 0) + score(a, form[a], x, y, day); sum[b] = (sum[b] || 0) + score(b, form[b], y, x, -day); }
    }
  }
  return Object.fromEntries(Object.entries(sum).map(([p, t]) => [p, t / n]));
}

/**
 * { n, users: { id: { place: [share of runs on the 1st, 2nd, … place] } }, swings: [{ id, p1, p2, win: [n1, n2],
 *   title: { userId: [chance when p1 wins, chance when p2 wins] }, sets: { "4:2": runs },
 *   place: { userId: [the shares of the places when p1 wins, when p2 wins] } }] }; swings are the next matches with both
 *   players known.
 */
export function runOdds(input, n = 6000) {
  const { champPoints: cp } = input, st = strengths(input), U = input.users;
  const { gauss, play, score } = dice(rng(hashOf(input)), st, input.points);
  const ids = input.players.map(p => p.id), cat = Object.fromEntries(input.players.map(p => [p.id, p.cat]));
  const byCat = {};
  for (const id of ids) (byCat[cat[id]] ||= []).push(id);
  const rounds = Object.keys(input.rounds).map(Number).sort((a, b) => a - b);
  const byId = Object.fromEntries(input.matches.map(m => [m.id, m]));
  const goneNow = new Set(input.matches.filter(m => m.done).map(m => (m.s1 > m.s2 ? m.p2 : m.p1)));
  const bonus = { 5: cp.semi, 6: cp.final, 7: cp.winner };
  const place = Object.fromEntries(U.map(u => [u.id, Array(U.length).fill(0)]));
  const open = input.matches.filter(m => !m.done && m.p1 && m.p2);
  const sw = Object.fromEntries(open.map(m => [m.id, { win: [0, 0], title: Object.fromEntries(U.map(u => [u.id, [0, 0]])), sets: {}, place: Object.fromEntries(U.map(u => [u.id, [0, 1].map(() => Array(U.length).fill(0))])) }]));

  /** A manager's transfers in a window: up to two players who are out for the best ones left, the bands on the best two. */
  const trade = (q, gone) => {
    const guess = p => st[p].avg + gauss(1.5);
    const bestFor = out => byCat[cat[out]].reduce((b, p) => { if (gone.has(p) || q.picks.has(p)) return b; const g = guess(p); return !b || g > b.g ? { p, g } : b; }, null);
    const outs = [...q.picks].filter(p => gone.has(p)).map(p => ({ p, b: bestFor(p) })).filter(x => x.b).sort((a, b) => b.b.g - a.b.g).slice(0, 2);
    for (const x of outs) { const b = bestFor(x.p); if (b) { q.picks.delete(x.p); q.picks.add(b.p); } }
    const alive = [...q.picks].filter(p => !gone.has(p)).map(p => ({ p, g: guess(p) })).sort((a, b) => b.g - a.g);
    if (alive.length > 1) { q.c = alive[0].p; q.v = alive[1].p; }
  };

  for (let run = 0; run < n; run++) {
    const form = {}, W = {}, reach = {}, gone = new Set(goneNow);
    for (const id of ids) form[id] = st[id].avg + gauss(1.8);   // nobody knows the players' real level
    const sq = U.map(u => ({ total: u.base, picks: new Set(u.picks), c: u.c, v: u.v }));
    for (const r of rounds) {
      if (input.windows.includes(r)) sq.forEach((q, i) => { if (U[i].trades) trade(q, gone); });
      const { need, n: size } = input.rounds[r];
      for (let k = 0; k < size; k++) {
        const id = r * 100 + k + 1, m = byId[id];
        if (m.done) { W[id] = m.s1 > m.s2 ? m.p1 : m.p2; if (bonus[r]) reach[W[id]] = bonus[r]; continue; }
        const a = m.p1 || W[(r - 1) * 100 + 2 * k + 1], b = m.p2 || W[(r - 1) * 100 + 2 * k + 2];
        const { x, y, day } = play(form[a], form[b], need);
        W[id] = x > y ? a : b; gone.add(x > y ? b : a);
        if (sw[id]) { const k = `${x}:${y}`; sw[id].sets[k] = (sw[id].sets[k] || 0) + 1; }
        if (bonus[r]) reach[W[id]] = bonus[r];
        for (const [p, won, lost, sign] of [[a, x, y, 1], [b, y, x, -1]]) {
          let got = null;
          for (const q of sq) {
            if (!q.picks.has(p)) continue;
            if (got == null) got = score(p, form[p], won, lost, sign * day);
            q.total += got * (p === q.c ? 2 : p === q.v ? 1.5 : 1);
          }
        }
      }
    }
    const end = U.map((u, i) => ({ id: u.id, t: sq[i].total + (reach[u.champ] || 0) })).sort((a, b) => b.t - a.t);
    // a tie shares the better place, as in the ranking
    let at = 0;
    end.forEach((e, i) => { if (i && end[i - 1].t !== e.t) at = i; place[e.id][at]++; e.at = at; });
    for (const m of open) {
      const s = sw[m.id], side = W[m.id] === m.p1 ? 0 : 1;
      s.win[side]++;
      for (const e of end) { if (e.at === 0) s.title[e.id][side]++; s.place[e.id][side][e.at]++; }
    }
  }
  return {
    n,
    users: Object.fromEntries(U.map(u => [u.id, { place: place[u.id].map(c => c / n) }])),
    swings: open.map(m => ({
      id: m.id, p1: m.p1, p2: m.p2, win: sw[m.id].win, sets: sw[m.id].sets,
      place: Object.fromEntries(U.map(u => [u.id, sw[m.id].place[u.id].map((l, i) => l.map(c => (sw[m.id].win[i] ? c / sw[m.id].win[i] : 0)))])),
      title: Object.fromEntries(U.map(u => [u.id, sw[m.id].title[u.id].map((c, i) => (sw[m.id].win[i] ? c / sw[m.id].win[i] : 0))])),
    })),
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = e => self.postMessage(e.data.only ? { forecast: runForecast(e.data.input, e.data.only) } : { key: e.data.key, odds: runOdds(e.data.input) });
}
