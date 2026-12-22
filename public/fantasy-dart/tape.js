// The pictures of a match made from its tape (GET /api/tape): the chance of winning after every visit, and where the
// fantasy points came from, set by set. Pure functions giving numbers and SVG text; index.html loads it when a finished
// match is opened. Side 0 = p1, 1 = p2.
//
// The chance is a simple model, fitted on the first 79 tapes of this championship (1225 legs). During a leg the
// darter who is nearer and throws next is ahead, a little more so on a double. The players differ by two things known at
// that moment: the seeding, and how they have scored in this match so far, pulled hard towards the average.
const START = .53, NEAR = .68, ON_DOUBLE = .28, SEED = .086, FORM = .065, AVG = 97.5, SHRINK = 60;
const chance = x => 1 / (1 + Math.exp(-x));
/** Log-odds that the darter to throw wins the leg against an equal one: x left to him, o left to the other. */
function edge(x, o) {
  const a = Math.max(x, 40), b = Math.max(o, 40);   // from 40 down every score is one double away
  return (2 * START + NEAR * (1 - Math.min(a, b) / 501)) * ((b - a) / 105 + .5) + (x <= 40 ? ON_DOUBLE : 0);
}
/** Chances of side 0 in a race to n from every score a:b with s to start (read with `at`); one[s] = its chance in one
 *  leg or set, last[s] = in the deciding one. `clear`: the deciding set, over with two clear legs from 3 up, or at 6. */
const at = (n, a, b, s) => (a * (n + 1) + b) * 2 + s;
function race(n, one, last, clear) {
  const g = new Float64Array(at(n, n, n, 1) + 1);
  for (let a = n; a >= 0; a--) for (let b = n; b >= 0; b--) for (let s = 0; s < 2; s++) {
    if (a === n || b === n || (clear && Math.max(a, b) >= 3 && Math.abs(a - b) >= 2)) { g[at(n, a, b, s)] = a > b ? 1 : 0; continue; }
    const q = (a === n - 1 && b === n - 1 ? last : one)[s];
    g[at(n, a, b, s)] = q * g[at(n, a + 1, b, 1 - s)] + (1 - q) * g[at(n, a, b + 1, 1 - s)];
  }
  return g;
}

/** legs of the tape, `need` = sets to win the match, `seeds` = [p1, p2], empty for the unseeded → the points of the line:
 *  { p: chance of p1, set, leg, … }. In every round the deciding set needs two clear legs, up to 5:5. */
export function chances(legs, need, seeds = []) {
  const rank = i => Math.log2(seeds[i] || 64), pts = [0, 0], n = [0, 0];
  const form = i => (pts[i] - AVG * n[i]) / (n[i] + SHRINK);   // only visits from above 170: below, a low score is often a lay-up
  const out = [], S = [0, 0], h0 = edge(501, 501);
  let L = [0, 0], start = legs[0].first;
  legs.forEach((g, gi) => {
    if (gi && legs[gi - 1].set !== g.set) { L = [0, 0]; start = g.first; }
    let better, win, lose;   // p1 over p2 in log-odds of a leg; the chance of the match once this leg is won or lost
    const weigh = () => {
      better = SEED * (rank(1) - rank(0)) + FORM * (form(0) - form(1));
      const h = [chance(better + h0), chance(better - h0)], set = race(3, h, h), dec = race(6, h, h, true), match = race(need, set, dec);
      const after = w => {
        const a = L[0] + (w === 0), b = L[1] + (w === 1), q = S[0] === need - 1 && S[1] === need - 1 ? dec[at(6, a, b, 1 - g.first)] : set[at(3, a, b, 1 - g.first)];
        return q * match[at(need, S[0] + 1, S[1], 1 - start)] + (1 - q) * match[at(need, S[0], S[1] + 1, 1 - start)];
      };
      win = after(0); lose = after(1);
    };
    const now = (a, b, next) => lose + (win - lose) * chance(better + (next ? -edge(b, a) : edge(a, b)));
    let left = [501, 501], turn = g.first;
    weigh();
    out.push({ gi, set: g.set, start: true, legs: [...L], p: now(501, 501, turn) });
    for (const v of g.v) {
      const side = turn, sc = left[turn] - v[turn];
      if (left[turn] > 170) { pts[turn] += sc; n[turn]++; weigh(); }
      turn = 1 - turn; left = v; out.push({ gi, set: g.set, side, sc, left: v, p: now(v[0], v[1], turn) });
    }
    const before = [...L]; L[g.w]++;
    const e = { gi, set: g.set, end: true, w: g.w, co: g.co, opp: left[1 - g.w], broke: g.w !== g.first, before, legs: [...L], p: g.w === 0 ? win : lose };
    if (!legs[gi + 1] || legs[gi + 1].set !== g.set) { S[g.w]++; e.sets = [...S]; }
    out.push(e);
  });
  return out;
}

/** The three finishes that moved the chance the most, in the order they happened: { i (index in the line), d }. */
export function moments(line) {
  return line.map((x, i) => (x.end ? { i, d: Math.abs(x.p - line[i - 1].p) } : null)).filter(x => x && x.d >= .02).sort((a, b) => b.d - a.d).slice(0, 3).sort((a, b) => a.i - b.i);
}

/** Where the points of one side came from: a step per set, then what belongs to the whole match. The steps add up to pts.total. */
export function pointSteps(legs, side, pts, P, fmt) {
  const steps = [];
  for (let set = 1; set <= legs[legs.length - 1].set; set++) {
    const L = legs.filter(g => g.set === set), won = L[L.length - 1].w === side, co = L.filter(g => g.w === side).map(g => g.co);
    let n = 0;
    for (const g of L) { let left = 501; for (const v of g.v) { if (left - v[side] === 180) n++; left = v[side]; } }
    const parts = [[won ? 'wygrany set' : 'przegrany set', won ? P.setWon : P.setLost], [`180 ×${n}`, n * P.t180],
      [`zamknięcie ${co.filter(c => c >= 100).join(', ')}`, co.filter(c => c >= 100).length * P.co100 + co.filter(c => c === 170).length * P.co170]].filter(x => x[1]);
    steps.push({ set, d: parts.reduce((s, x) => s + x[1], 0), text: parts.map(([t, v]) => `${t} ${fmt(v)}`).join(' · ') });
  }
  const rest = pts.items.filter(i => !/^(Wygrane sety|Przegrane sety|180 |Checkout )/.test(i.label));
  const d = pts.total - steps.reduce((s, x) => s + x.d, 0);
  if (rest.length || d) steps.push({ set: null, d, text: rest.map(i => `${i.label[0].toLowerCase()}${i.label.slice(1)} ${fmt(i.pts)}`).join(' · ') });
  return steps;
}

const W = 330, H = 190, Y = p => 8 + (1 - p) * (H - 16);
export const xOf = (line, i) => (i * W) / (line.length - 1);
const A = 'var(--tp-a)', B = 'var(--tp-b)';
export const curPath = (line, i) => `M${xOf(line, i).toFixed(1)} 4V${H - 4}`;
export function chanceSvg(line, names, marks, label, at = null) {
  const ends = line.map((x, i) => (x.sets ? i : -1)).filter(i => i >= 0), X = i => xOf(line, i).toFixed(1), path = line.map((x, i) => `${X(i)} ${Y(x.p).toFixed(1)}`).join('L'), mid = Y(.5);
  const half = (id, y, h, c) => `<clipPath id="${id}"><rect x="-4" y="${y}" width="${W + 8}" height="${h}"/></clipPath><g clip-path="url(#${id})"><path d="M0 ${mid}L${path}V${mid}Z" fill="${c}" opacity=".2"/><path d="M${path}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/></g>`;
  return `<svg class="tp-line" viewBox="0 0 ${W} 214" tabindex="0" role="img" aria-label="${label}"><path d="M0 ${mid}H${W}" stroke="#3a414d"/>${ends.slice(0, -1).map(i => `<path d="M${X(i)} 8V${H - 8}" stroke="var(--line)"/>`).join('')}${ends.map((i, k) => `<text x="${((+X(k ? ends[k - 1] : 0) + +X(i)) / 2).toFixed(1)}" y="208" text-anchor="middle">${ends.length > 5 ? k + 1 : `set ${k + 1}`}</text>`).join('')}
    ${half('tp-up', 0, mid, A)}${half('tp-dn', mid, H, B)}<text class="tp-nm" x="2" y="16">${names[0]}</text><text class="tp-nm" x="2" y="${H - 6}">${names[1]}</text>
    ${marks.map(({ i }, k) => `<g><circle cx="${X(i)}" cy="${Y(line[i].p).toFixed(1)}" r="9" fill="#fff" stroke="var(--surface2)" stroke-width="2"/><text class="tp-no" x="${X(i)}" y="${(Y(line[i].p) + 4).toFixed(1)}" text-anchor="middle">${k + 1}</text></g>`).join('')}<path class="tp-cur" d="${at == null ? '' : curPath(line, at)}" stroke="#fff"/></svg>`;
}
/** What kind of match it was, in a few words. A comeback needs the winner to have been in real trouble: hardly any chance
 *  left while behind in sets or in the deciding one. An outsider who was only weaker on paper has made a surprise. */
export function storyOf(line) {
  const last = line[line.length - 1], w = last.w, [a, b] = last.sets, lost = w ? a : b, decider = Math.abs(a - b) === 1, own = x => Math.round((w ? 1 - x.p : x.p) * 100);
  let sets = [0, 0], low = 100, trouble = 100;
  for (const x of line) {
    low = Math.min(low, own(x));
    if (sets[w] < sets[1 - w] || (decider && x.set === last.set)) trouble = Math.min(trouble, own(x));
    if (x.sets) sets = x.sets;
  }
  if (trouble <= 25) return `Powrót z ${Math.max(1, trouble)}% szans`;
  if (own(line[0]) <= 35) return `Niespodzianka z ${own(line[0])}% szans`;
  if (!lost) return 'Bez straty seta';
  return decider ? 'Zdecydował ostatni set' : low >= 40 ? 'Pod pełną kontrolą' : `Od ${low}% szans do wygranej`;
}
/** The same line, small and without words, for the card in the chat; a dot on the point `at`; `fill`: stretched to its box. */
export function miniSvg(line, at, fill) {
  const h = 74, y = p => 5 + (1 - p) * (h - 10), path = line.map((x, i) => `${xOf(line, i).toFixed(1)} ${y(x.p).toFixed(1)}`).join('L');
  return `<svg viewBox="0 0 ${W} ${h}" aria-hidden="true"${fill ? ' preserveAspectRatio="none"' : ''}><path d="M0 ${h / 2}H${W}" stroke="#46505e"/>${[[0, A], [h / 2, B]].map(([t, c]) => `<svg y="${t}" width="${W}" height="${h / 2}" viewBox="0 ${t} ${W} ${h / 2}" style="overflow:hidden"><path d="M0 ${h / 2}L${path}V${h / 2}Z" fill="${c}" opacity=".3"/><path d="M${path}" fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`).join('')}${at == null ? '' : `<circle cx="${xOf(line, at).toFixed(1)}" cy="${y(line[at].p).toFixed(1)}" r="5.5" fill="#fff" stroke="#11161c" stroke-width="2"/>`}</svg>`;
}
export function stepsSvg(steps, total, fmt) {
  let at = 0;
  const bars = steps.map(s => ({ a: at, b: (at += s.d), d: s.d, l: s.set ? (steps.length > 6 ? String(s.set) : `set ${s.set}`) : 'mecz' })).concat({ a: 0, b: total, d: total, l: 'razem', sum: true });
  const lo = Math.min(0, ...bars.map(b => b.b)), hi = Math.max(0, ...bars.map(b => b.b)), y = v => 18 + ((hi - v) / (hi - lo || 1)) * 130, step = W / bars.length, w = Math.min(38, step - 6);
  return `<svg viewBox="0 0 ${W} 186" role="img" aria-label="${bars.map(b => `${b.l} ${fmt(b.d) || 0}`).join(', ')}"><path d="M0 ${y(0).toFixed(1)}H${W}" stroke="#46505e"/>${bars.map((b, i) => {
    const x = i * step + (step - w) / 2, t = y(Math.max(b.a, b.b)), h = Math.max(2, Math.abs(y(b.a) - y(b.b)));
    return `<rect x="${x.toFixed(1)}" y="${t.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(4, h / 2)}" fill="${b.sum ? 'var(--text)' : b.d < 0 ? 'var(--bad)' : 'var(--accent)'}"/><text class="tp-v" x="${(x + w / 2).toFixed(1)}" y="${(b.d < 0 ? t + h + 13 : t - 5).toFixed(1)}" text-anchor="middle">${fmt(b.d) || 0}</text><text x="${(x + w / 2).toFixed(1)}" y="183" text-anchor="middle"${steps.length > 9 ? ' style="font-size:10px"' : ''}>${b.l}</text>`;
  }).join('')}</svg>`;
}
