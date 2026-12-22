// The tape of a match: every leg with what was left after each visit, read from Flashscore's throw-by-throw pages by the
// cloud task that enters the results. Only for the pictures in a match (public/fantasy-dart/tape.js), never for points.
// It is stored only when it adds up to the result we already have: sets, 180s, 100+ and 170 checkouts.
import { validSetScore } from './scoring.js';

/** One set as text ("1-0 361:501 361:401 … 1-1 501:401 …": the leg score, then what is left after each visit) → its legs. */
function parseSet(text, set) {
  const legs = [];
  let score = [0, 0], cur = null;
  for (const t of String(text).trim().split(/\s+/)) {
    const m = /^(\d{1,3})([-:])(\d{1,3})$/.exec(t);
    if (!m) throw new Error(`set ${set}: niezrozumiałe "${t.slice(0, 20)}"`);
    const pair = [Number(m[1]), Number(m[3])];
    if (m[2] === '-') {
      const w = pair[0] === score[0] + 1 && pair[1] === score[1] ? 0 : pair[1] === score[1] + 1 && pair[0] === score[0] ? 1 : null;
      if (w === null) throw new Error(`set ${set}: po ${score.join('-')} nie może być ${pair.join('-')}`);
      score = pair; cur = { set, w, v: [] }; legs.push(cur);
    } else if (!cur) throw new Error(`set ${set}: brakuje wyniku w legach`);
    else cur.v.push(pair);
  }
  if (!legs.length) throw new Error(`set ${set}: brak legów`);
  legs.forEach((g, i) => {
    const at = `set ${set}, leg ${i + 1}`;
    // the winner throws last (that visit is not listed), so the number of visits says who started
    g.first = g.v.length % 2 ? 1 - g.w : g.w;
    let left = [501, 501], turn = g.first;
    for (const p of g.v) {
      const sc = left[turn] - p[turn];
      if (p[1 - turn] !== left[1 - turn] || sc < 0 || sc > 180 || p[turn] < 2) throw new Error(`${at}: ${left.join(':')} → ${p.join(':')} się nie zgadza`);
      left = p; turn = 1 - turn;
    }
    g.co = left[g.w];
    if (g.co > 170) throw new Error(`${at}: zamknięcie ${g.co}`);
  });
  return legs;
}

/**
 * body: { left: "<player id of the left column>", sets: ["1-0 361:501 …", …] }, m: the finished match from the league.
 * Returns { legs: [{ set, w, first, co, v: [[p1, p2], …] }] } with 0 = p1, or { error }.
 */
export function cleanTape(body, m) {
  try {
    if (!m?.done) return { error: 'Ten mecz nie ma jeszcze wyniku.' };
    if (body.left !== m.p1 && body.left !== m.p2) return { error: `Pole "left" musi być "${m.p1}" albo "${m.p2}".` };
    if (!Array.isArray(body.sets) || body.sets.length !== m.s1 + m.s2) return { error: `Pole "sets" musi mieć ${m.s1 + m.s2} setów.` };
    let legs = body.sets.flatMap((s, i) => parseSet(s, i + 1));
    if (body.left === m.p2) legs = legs.map(g => ({ ...g, w: 1 - g.w, first: 1 - g.first, v: g.v.map(([a, b]) => [b, a]) }));
    const won = [0, 0];
    body.sets.forEach((_, i) => {
      const L = legs.filter(g => g.set === i + 1), n = [0, 1].map(s => L.filter(g => g.w === s).length), w = L[L.length - 1].w;
      if (n[w] < 3 || n[w] <= n[1 - w]) throw new Error(`set ${i + 1}: ${n.join(':')} w legach to nie koniec seta`);
      won[w]++;
    });
    if (won[0] !== m.s1 || won[1] !== m.s2 || !validSetScore(m.round, ...won)) return { error: `W setach wychodzi ${won.join(':')}, a wynik to ${m.s1}:${m.s2}.` };
    for (const [s, side] of [[0, 'p1'], [1, 'p2']]) {
      const n = { t180: 0, co100: 0, co170: 0 };
      for (const g of legs) {
        let left = 501;
        for (const p of g.v) { if (left - p[s] === 180) n.t180++; left = p[s]; }
        if (g.w === s) { if (g.co >= 100) n.co100++; if (g.co === 170) n.co170++; }
      }
      for (const k of Object.keys(n)) if (m.stats?.[side]?.[k] != null && m.stats[side][k] !== n[k]) return { error: `${m[side]}: ${k} wychodzi ${n[k]}, a w statystykach jest ${m.stats[side][k]}.` };
    }
    return { legs: legs.map(({ set, w, first, co, v }) => ({ set, w, first, co, v })) };
  } catch (e) { return { error: e.message }; }
}
