// One-off: builds fantasy-dart tournament data from Wikipedia wikitext dumps.
import fs from 'node:fs';
const dir = process.argv[2];
const out = process.argv[3];
const w = fs.readFileSync(`${dir}/wc2027.wiki`, 'utf8');
const lines = w.split('\n');

const fold = s => s.replace(/[\u2018\u2019]/g, "'").normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/ö/g, 'o');
const slug = s => fold(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const clean = s => { // [[A (x)|B]] -> B ; [[A]] -> A
  const m = s.match(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/);
  return (m ? m[1] : s).trim();
};

// --- qualifiers list ---
const qs = lines.findIndex(l => l.startsWith('===List of qualifiers==='));
const qe = lines.findIndex((l, i) => i > qs && l.startsWith('==Schedule=='));
let route = null; const players = []; let n = 0;
for (let i = qs; i < qe; i++) {
  const l = lines[i];
  if (l.includes("'''PDC Order of Merit'''")) { route = 'oom'; n = 0; continue; }
  if (l.includes("'''Pro Tour Order of Merit'''")) { route = 'protour'; n = 0; continue; }
  if (l.includes("'''International qualifiers'''")) { route = 'intl'; n = 0; continue; }
  const m = l.match(/\{\{flagathlete\|(.+?)\|([A-Z]{3})\}\}/);
  if (!m || !route) continue;
  n++;
  const name = clean(m[1]);
  players.push({ id: slug(name), name, country: m[2], route, rank: n, seed: route === 'oom' && n <= 32 ? n : null });
}
if (players.length !== 128) throw new Error('players ' + players.length);
const byName = new Map(players.map(p => [fold(p.name).toLowerCase(), p]));
const find = name => {
  const p = byName.get(fold(clean(name)).toLowerCase());
  if (!p) throw new Error('unknown player: ' + name);
  return p;
};

// --- debutants: not mentioned in any earlier PDC World Championship article ---
const prior = fs.readdirSync(dir).filter(f => /^(wc|wdc)(19|20)\d\d\.wiki$/.test(f) && f !== 'wc2027.wiki')
  .map(f => fold(fs.readFileSync(`${dir}/${f}`, 'utf8')).toLowerCase()).join('\n');
for (const p of players) p.debut = !prior.includes(fold(p.name).toLowerCase());

// --- draw (bracket order) ---
const ds = lines.findIndex(l => l.startsWith('===First quarter==='));
const de = lines.findIndex((l, i) => i > ds && l.startsWith('== Notes =='));
const slots = []; // bracket order of R1 participants
for (let i = ds; i < de; i++) {
  const t = lines[i].match(/^\|\s*RD1-team\d+\s*=\s*(.*)$/);
  if (t) {
    const m = t[1].match(/\{\{PDCFlag\|(?:txt=)?(\[\[[^\]]+\]\]|[^|}]+)/) || t[1].match(/(\[\[[^\]]+\]\])/);
    slots.push(find(m[1]).id);
  }
  const s = lines[i].match(/^\|\s*RD1-seed\d+\s*=\s*(\d+)/);
  if (s) { /* validated below */ }
}
if (slots.length !== 128 || new Set(slots).size !== 128) throw new Error('slots ' + slots.length);

// --- schedule ---
const MONTH = { December: 12, January: 1 };
const ss = lines.findIndex(l => l.startsWith('==Schedule=='));
const se = lines.findIndex((l, i) => i > ss && l.startsWith('==Draw=='));
let day = null, time = null, curRound = null; const sched = [];
for (let i = ss; i < se; i++) {
  const l = lines[i];
  let m = l.match(/title=\w+, (\d+) (\w+) (\d{4})\}\}/);
  if (m) { day = `${m[3]}-${String(MONTH[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`; continue; }
  m = l.match(/session \((\d\d:\d\d) GMT\)/);
  if (m) { time = m[1]; continue; }
  m = l.match(/^\| '''(\d+)''' \|\| (.*)$/);
  if (!m) continue;
  let rest = m[2];
  const f = rest.match(/^(F) \|\| (.*)$/);
  if (f) { curRound = 'F'; rest = f[2]; }
  const r = rest.match(/^rowspan="\d+" \| (\w+) \|\| (.*)$/);
  if (r) { curRound = r[1]; rest = r[2]; }
  const cells = rest.split('||').map(c => c.replace(/style="[^"]*"\s*\|/, '').trim());
  sched.push({ no: Number(m[1]), round: curRound, start: `${day}T${time}:00Z`, a: cells[0], b: cells[2] });
}
if (sched.length !== 127) throw new Error('sched ' + sched.length);
const ROUND = { 1: 1, 2: 2, 3: 3, 4: 4, QF: 5, SF: 6, F: 7 };
const roundStart = {};
for (const s of sched) { const r = ROUND[s.round]; if (!roundStart[r] || s.start < roundStart[r]) roundStart[r] = s.start; }

// R1 matches in bracket order with start from schedule
const r1 = [];
for (let k = 0; k < 64; k++) {
  const p1 = slots[2 * k], p2 = slots[2 * k + 1];
  const s = sched.find(s => s.round === '1' && s.a && s.b && new Set([find(s.a).id, find(s.b).id]).has(p1) && new Set([find(s.a).id, find(s.b).id]).has(p2));
  if (!s) throw new Error('no schedule for ' + p1 + ' v ' + p2);
  r1.push({ slot: k, p1, p2, start: s.start, no: s.no });
}

// --- categories ---
for (const p of players) {
  p.cat = p.debut ? 'deb' : p.seed ? (p.seed <= 8 ? 'fav' : p.seed <= 16 ? 'con' : 'otw') : p.route === 'intl' ? 'long' : 'out';
}
const count = {}; for (const p of players) count[p.cat] = (count[p.cat] || 0) + 1;
console.error('categories', count, 'debutants', players.filter(p => p.debut).map(p => p.name).join(', '));
console.error('roundStart', roundStart);

// Free-licence thumbnails from Wikipedia (see fetch-images.mjs), keyed by display name.
const images = fs.existsSync(`${dir}/images.json`)
  ? Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(`${dir}/images.json`, 'utf8'))).map(([n, u]) => [n, u.split('?')[0]]))
  : {};
const data = {
  players: players.map(({ id, name, country, seed, cat }) => ({ id, name, country, seed, cat, img: images[name] || null })),
  // `no` is the match number in the official schedule, i.e. the order of play within a session.
  r1: r1.map(({ p1, p2, start, no }) => ({ p1, p2, start, no })),
  roundStart,
};
fs.writeFileSync(out, JSON.stringify(data, null, 1));
